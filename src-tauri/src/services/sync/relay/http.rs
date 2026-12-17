//! `HttpRelay`: the relay contract over HTTPS (ruling P7). Every URL is built from one parsed
//! base, every request goes through `services::http::no_redirect_client()`, so the
//! `Moony-Account` header and the bearer token never reach another origin; every body is read
//! under a cap; every error is typed and carries no URL or body.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use reqwest::header::{HeaderValue, AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE};
use reqwest::{Body, Method, RequestBuilder, Response, Url};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zeroize::Zeroizing;

use super::{
    check_blob_page, check_rekey_page, is_blob_size, AccountBilling, AccountStatus, AccountUsage,
    BlobBody, BlobPage, BlobSink, Delivery, KitInfo, KitRead, KitRotation, Mailbox, OutgoingOp,
    PaymentRelay, PlanOffer, PullPage, PulledOp, PushReceipt, Rekey, RekeyPage, Relay, RelayError,
    RelayResult, RemoteBlob, Rotated, ServerInfo, ServerMode, SinkFlow, SnapshotBlob, VaultInfo,
    VaultUsage, MAX_BLOB_PAGE, MAX_KIT_ENVELOPE, MAX_PLANS, MAX_REKEY_BUNDLE, MAX_REKEY_PAGE,
    MAX_SLOT_BYTES,
};
use crate::error::{AppError, Result};
use crate::models::sync::{
    SyncAccessPlan, SyncAccessSource, SyncAccessState, SyncBillingInterval, SyncPortalFlow,
};
use crate::services::http::{no_redirect_client, no_redirect_download_client};
use crate::services::sync::envelope::blob::MAX_BLOB_SEALED;
use crate::services::sync::keys::VaultAuth;

/// The Moony cloud address, the one constant every build knows it by (`is_hosted_address`).
/// PLACEHOLDER: the owner has not confirmed the production address yet (cloud flows part 1, open
/// question 1). It must be final before the first connection code is handed out: a Recovery Kit made on
/// this server does not carry the address (`setup::kit_view`), so changing it strands those Kits.
pub const DEFAULT_RELAY_URL: &str = "https://sync.moonyfinance.com";
/// The host of `DEFAULT_RELAY_URL`: the Moony cloud, the one server plain http never reaches.
pub const DEFAULT_RELAY_HOST: &str = "sync.moonyfinance.com";
/// The longest relay address accepted, as typed and once normalized (it rides in the Recovery
/// Kit's QR, ruling SH-2).
pub const MAX_RELAY_URL_CHARS: usize = 256;
/// Account, vault and push answers, and every error answer.
pub const MAX_JSON_BODY: usize = 64 * 1024;
/// A pull page: the relay cuts a page at ~4 MiB of ciphertext, which base64 makes ~5.4 MiB.
pub const MAX_PULL_BODY: usize = 6 * 1024 * 1024;
/// A sealed snapshot: the relay's 100 MiB upload limit.
pub const MAX_SNAPSHOT_BODY: usize = 104_857_600;
/// One snapshot upload or download, end to end.
pub const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(600);
/// One push or pull, end to end: a full pull page (~5.4 MiB) or push (~3 MiB) must finish on a
/// slow link, which the shared 15 s bound would never allow. Other calls keep that bound.
pub const OPS_TIMEOUT: Duration = Duration::from_secs(120);
/// One blob upload or download, end to end: 100 MiB on a slow link.
pub const BLOB_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// A Kit answer: an envelope of at most 256 KiB, which base64 makes ~342 KiB, plus the JSON.
const MAX_KIT_BODY: usize = 512 * 1024;
/// A blob listing: at most `MAX_BLOB_PAGE` entries of ~80 bytes each.
const MAX_BLOB_LIST_BODY: usize = 256 * 1024;
/// The most a body buffer reserves up front, whatever length the answer announces.
const MAX_PREALLOCATION: usize = 1024 * 1024;

const ACCOUNT_HEADER: &str = "moony-account";
const SNAPSHOT_SEQ_HEADER: &str = "moony-snapshot-seq";
/// The error code of a blob route's answer, also on a `HEAD`, which has no body.
const ERROR_CODE_HEADER: &str = "moony-error";
/// A blob's stored size, sent with `HEAD` and `GET` besides `Content-Length`.
const BLOB_SIZE_HEADER: &str = "moony-blob-size";

/// The dev sync server of a debug build (`feature::dev_relay_base`: `MOONY_RELAY_URL` at run
/// time, else as the binary was built; an iPhone app has no environment), else
/// `DEFAULT_RELAY_URL`. Release builds never read the variable.
pub fn default_base_url() -> String {
    super::super::feature::dev_relay_base().unwrap_or_else(|| DEFAULT_RELAY_URL.to_string())
}

/// A relay base URL: `https`, or `http` for any host but the Moony cloud (a person's own server,
/// spec §9.2; see `is_insecure_address` for the warning); no user, password, query or fragment; no
/// path but `/`; at most `MAX_RELAY_URL_CHARS` characters. Parsed, never prefix-matched.
pub fn validate_base_url(url: &str) -> Result<()> {
    parse_base_url(url).map(|_| ())
}

/// A valid relay base URL (`validate_base_url`) in one spelling: `scheme://host[:port]` with the
/// host in lowercase, no default port and no trailing `/`. Setup stores this form, so equal
/// addresses compare equal.
pub fn normalize_base_url(url: &str) -> Result<String> {
    let parsed = parse_base_url(url)?;
    Ok(parsed.as_str().trim_end_matches('/').to_string())
}

/// Whether `url` is the default relay (`DEFAULT_RELAY_URL`), however it is spelled. An invalid
/// address is not.
pub fn is_default_relay(url: &str) -> bool {
    normalize_base_url(url).is_ok_and(|normal| normal == DEFAULT_RELAY_URL)
}

/// The Moony cloud address this process uses: `DEFAULT_RELAY_URL`, or in a debug build
/// `MOONY_HOSTED_URL` (`feature::dev_hosted_base`). A release build never reads the variable.
pub fn hosted_base_url() -> String {
    super::super::feature::dev_hosted_base().unwrap_or_else(|| DEFAULT_RELAY_URL.to_string())
}

/// Whether `url` is Moony cloud (`hosted_base_url`), however it is spelled. An address that does
/// not normalise is not. The only test of "is this Moony cloud" in the app (design §4).
pub fn is_hosted_address(url: &str) -> bool {
    match (
        normalize_base_url(url),
        normalize_base_url(&hosted_base_url()),
    ) {
        (Ok(url), Ok(hosted)) => url == hosted,
        _ => false,
    }
}

/// `https` for any host; `http` for any host but the Moony cloud (`DEFAULT_RELAY_HOST`), in every
/// build. The same rule in debug and release: a person's own server may sit on a home network
/// without a certificate, and `is_insecure_address` is what asks the person to be sure.
fn scheme_allowed(scheme: &str, host: Option<&str>) -> bool {
    let Some(host) = host.filter(|host| !host.is_empty()) else {
        return false;
    };
    match scheme {
        "https" => true,
        "http" => host != DEFAULT_RELAY_HOST,
        _ => false,
    }
}

/// Whether a normalized address is plain http to a host other than `localhost` / `127.0.0.1`,
/// the one condition the app warns about. An address that does not parse is not.
pub fn is_insecure_address(normalized: &str) -> bool {
    Url::parse(normalized).is_ok_and(|url| {
        url.scheme() == "http" && !matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
    })
}

/// `host[:port]` of an address, for showing which server is meant; `None` when it does not parse.
pub fn display_host(url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    let host = url.host_str()?;
    Some(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    })
}

fn parse_base_url(url: &str) -> Result<Url> {
    let invalid = || AppError::Validation("validation.syncRelayUrlInvalid".into());
    if url.chars().count() > MAX_RELAY_URL_CHARS {
        return Err(invalid());
    }
    let mut parsed = Url::parse(url).map_err(|_| invalid())?;
    // `sync.moonyfinance.com.` is the same host as `sync.moonyfinance.com`: every trailing dot of
    // a domain goes (`..` too, or the cloud host would slip past the http refusal), so all
    // spellings compare as one address.
    if let Some(domain) = parsed.domain().filter(|d| d.ends_with('.')) {
        let bare = domain.trim_end_matches('.').to_string();
        parsed.set_host(Some(&bare)).map_err(|_| invalid())?;
    }
    // Parsing can lengthen an address (an international domain becomes punycode): the stored and
    // QR-borne form stays within the cap too.
    if parsed.as_str().trim_end_matches('/').len() > MAX_RELAY_URL_CHARS {
        return Err(invalid());
    }
    let host_allowed = scheme_allowed(parsed.scheme(), parsed.host_str());
    let bare = parsed.username().is_empty()
        && parsed.password().is_none()
        && parsed.query().is_none()
        && parsed.fragment().is_none()
        && parsed.path() == "/";
    if host_allowed && bare {
        Ok(parsed)
    } else {
        Err(invalid())
    }
}

#[derive(Clone)]
pub struct HttpRelay {
    base: Url,
}

impl std::fmt::Debug for HttpRelay {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HttpRelay")
            .field("base", &self.base.origin().ascii_serialization())
            .finish()
    }
}

impl HttpRelay {
    pub fn new(base: &str) -> Result<Self> {
        Ok(HttpRelay {
            base: parse_base_url(base)?,
        })
    }

    /// `path` joined to the base; anything that would leave the base's origin is refused.
    fn url(&self, path: &str) -> RelayResult<Url> {
        let url = self
            .base
            .join(path)
            .map_err(|_| RelayError::Protocol("url".into()))?;
        if url.origin() != self.base.origin() {
            return Err(RelayError::Protocol("url".into()));
        }
        Ok(url)
    }

    fn account_request(
        &self,
        method: Method,
        path: &str,
        account: &str,
    ) -> RelayResult<RequestBuilder> {
        Ok(no_redirect_client()
            .request(method, self.url(path)?)
            .header(ACCOUNT_HEADER, account_header(account)?))
    }

    fn vault_url(&self, vault: &VaultAuth, suffix: &str) -> RelayResult<Url> {
        if !is_base64url(&vault.vault_id, 22) {
            return Err(RelayError::BadRequest("invalid_vault_id".into()));
        }
        self.url(&format!("v1/vaults/{}{suffix}", vault.vault_id))
    }

    /// A blob's URL: its ID in lowercase hyphenated form, the only form the server takes.
    fn blob_url(&self, vault: &VaultAuth, blob: Uuid) -> RelayResult<Url> {
        self.vault_url(vault, &format!("/blobs/{}", blob.hyphenated()))
    }

    fn vault_request(
        &self,
        method: Method,
        url: Url,
        vault: &VaultAuth,
    ) -> RelayResult<RequestBuilder> {
        Ok(no_redirect_client()
            .request(method, url)
            .header(AUTHORIZATION, bearer(vault)?))
    }

    /// The pairing URL of `mailbox` (and `slot`), after the argument checks. The ID never leaves
    /// this URL: it is in no error and no log.
    fn pairing_url(&self, mailbox: &str, slot: Option<u8>) -> RelayResult<Url> {
        if !is_base64url(mailbox, 22) {
            return Err(RelayError::BadRequest("bad_mailbox".into()));
        }
        match slot {
            None => self.url(&format!("v1/pairing/{mailbox}")),
            Some(1..=3) => self.url(&format!("v1/pairing/{mailbox}/{}", slot.unwrap_or(0))),
            Some(_) => Err(RelayError::BadRequest("bad_slot".into())),
        }
    }

    /// `POST /v1/vaults/:id/token`, with the Kit's part when there is one.
    async fn rotate(
        &self,
        vault: &VaultAuth,
        new_token: &str,
        bundle: &[u8],
        kit: Option<KitRotation<'_>>,
    ) -> RelayResult<Rotated> {
        let url = self.vault_url(vault, "/token")?;
        if !is_base64url(new_token, 43) {
            return Err(RelayError::BadRequest("invalid_token".into()));
        }
        if bundle.is_empty() {
            return Err(RelayError::BadRequest("invalid_rekey".into()));
        }
        if bundle.len() > MAX_REKEY_BUNDLE {
            return Err(RelayError::BadRequest("rekey_too_large".into()));
        }
        if let Some(kit) = &kit {
            check_kit_envelope(kit.envelope)?;
            if kit.token.is_some_and(|token| !is_base64url(token, 43)) {
                return Err(RelayError::BadRequest("invalid_kit_token".into()));
            }
        }
        // Standard base64 with padding: the server checks `length % 4`.
        let body = RotateWire {
            token: new_token,
            rekey: STANDARD.encode(bundle),
            kit: kit.map(|kit| RotateKitWire {
                envelope: STANDARD.encode(kit.envelope),
                token: kit.token,
            }),
        };
        let request = self.vault_request(Method::POST, url, vault)?.json(&body);
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: RotatedWire = read_json(response, MAX_JSON_BODY).await?;
        Ok(Rotated {
            rotation: answer.rotation,
            head: answer.head,
        })
    }

    /// `POST /v1/vaults/:id/ops` with the ops as standard padded base64.
    fn push_request(&self, vault: &VaultAuth, ops: &[OutgoingOp]) -> RelayResult<RequestBuilder> {
        let url = self.vault_url(vault, "/ops")?;
        let body = PushWire {
            ops: ops
                .iter()
                .map(|op| PushOpWire {
                    id: &op.id,
                    ct: STANDARD.encode(&op.ct),
                })
                .collect(),
        };
        Ok(self
            .vault_request(Method::POST, url, vault)?
            .json(&body)
            .timeout(OPS_TIMEOUT))
    }

    /// `GET /v1/vaults/:id/ops?after=&limit=`.
    fn pull_request(
        &self,
        vault: &VaultAuth,
        after: u64,
        limit: u32,
    ) -> RelayResult<RequestBuilder> {
        let mut url = self.vault_url(vault, "/ops")?;
        url.query_pairs_mut()
            .append_pair("after", &after.to_string())
            .append_pair("limit", &limit.to_string());
        Ok(self
            .vault_request(Method::GET, url, vault)?
            .timeout(OPS_TIMEOUT))
    }
}

/// `n` characters of the base64url alphabet: a vault ID (22) or a vault token (43).
fn is_base64url(text: &str, n: usize) -> bool {
    text.len() == n
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_account_number(text: &str) -> bool {
    text.len() == 16 && text.bytes().all(|b| b.is_ascii_digit())
}

/// The `Moony-Account` value, marked sensitive so it never shows in a header dump.
fn account_header(account: &str) -> RelayResult<HeaderValue> {
    let invalid = || RelayError::BadRequest("missing_account".into());
    if !is_account_number(account) {
        return Err(invalid());
    }
    let mut value = HeaderValue::from_str(account).map_err(|_| invalid())?;
    value.set_sensitive(true);
    Ok(value)
}

/// `Bearer <token>`, built in a wiped buffer and marked sensitive.
fn bearer(vault: &VaultAuth) -> RelayResult<HeaderValue> {
    bearer_of(&vault.token, "invalid_token")
}

/// `bearer` for any 43-character token; `code` is the `BadRequest` of one that is not.
fn bearer_of(token: &str, code: &str) -> RelayResult<HeaderValue> {
    let invalid = || RelayError::BadRequest(code.into());
    if !is_base64url(token, 43) {
        return Err(invalid());
    }
    let mut text = Zeroizing::new(String::with_capacity(7 + token.len()));
    text.push_str("Bearer ");
    text.push_str(token);
    let mut value = HeaderValue::from_str(&text).map_err(|_| invalid())?;
    value.set_sensitive(true);
    Ok(value)
}

/// A transport failure as a fixed reason; the error's URL and text are dropped.
fn network(error: reqwest::Error) -> RelayError {
    let error = error.without_url();
    let reason = if error.is_timeout() {
        "timeout"
    } else if error.is_connect() {
        "connect"
    } else if error.is_body() || error.is_decode() {
        "body"
    } else if error.is_request() {
        "request"
    } else {
        "other"
    };
    RelayError::Network(reason.into())
}

async fn send(request: RequestBuilder) -> RelayResult<Response> {
    request.send().await.map_err(network)
}

/// The whole body, or `Protocol("body too large")` as soon as it passes `cap`: an announced
/// length over the cap is refused before a byte is read.
async fn read_capped(mut response: Response, cap: usize) -> RelayResult<Vec<u8>> {
    let too_large = || RelayError::Protocol("body too large".into());
    let announced = response.content_length().unwrap_or(0);
    if announced > cap as u64 {
        return Err(too_large());
    }
    // The announced length is the relay's word: reserve at most 1 MiB and let the rest grow.
    let mut body = Vec::with_capacity((announced as usize).min(MAX_PREALLOCATION));
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if chunk.len() > cap - body.len() {
            return Err(too_large());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// The response when its status is one of `expected`, else the typed error of the answer.
async fn expect_status(response: Response, expected: &[u16]) -> RelayResult<Response> {
    let status = response.status().as_u16();
    if expected.contains(&status) {
        return Ok(response);
    }
    if response.status().is_success() {
        return Err(RelayError::Protocol("unexpected status".into()));
    }
    Err(match read_capped(response, MAX_JSON_BODY).await {
        Ok(body) => RelayError::from_response(status, &body),
        Err(RelayError::Network(reason)) => RelayError::Network(reason),
        // An error page over the cap is judged by its status alone.
        Err(_) => RelayError::from_response(status, b""),
    })
}

/// `expect_status` for a blob route: an error answer's code is read from its `Moony-Error`
/// header when there is one (a `HEAD` answer has no body), else from its body.
async fn expect_blob_status(response: Response, expected: &[u16]) -> RelayResult<Response> {
    let status = response.status().as_u16();
    if !expected.contains(&status) && !response.status().is_success() {
        if let Some(code) = error_code(&response) {
            return Err(RelayError::from_code(status, code));
        }
    }
    expect_status(response, expected).await
}

fn error_code(response: &Response) -> Option<&str> {
    response
        .headers()
        .get(ERROR_CODE_HEADER)
        .and_then(|value| value.to_str().ok())
}

/// The `Content-Length` header as sent (digits only). Read from the header, not the body: a
/// `HEAD` answer's body is empty whatever length it announces.
fn announced_length(response: &Response) -> Option<u64> {
    digits_header(response, CONTENT_LENGTH.as_str())
}

/// A header of digits only, as a number.
fn digits_header(response: &Response, name: &str) -> Option<u64> {
    response
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .filter(|text| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|text| text.parse::<u64>().ok())
}

/// A blob body on its way up, held to the length it announced: a piece that runs past it, or an
/// end before it, becomes an error that stops the upload, and `mismatch` records why.
struct Measured {
    body: BlobBody,
    left: u64,
    mismatch: Arc<AtomicBool>,
    done: bool,
}

impl Measured {
    fn length_error(&self) -> std::io::Error {
        self.mismatch.store(true, Ordering::SeqCst);
        std::io::Error::other("blob length")
    }

    /// What the source still holds once the announced length is reached: nothing (or only empty
    /// pieces) is fine; more bytes are a length error, a read error stays an error.
    fn check_rest(&mut self) -> std::io::Result<()> {
        loop {
            match self.body.next() {
                None => return Ok(()),
                Some(Ok(piece)) if piece.is_empty() => {}
                Some(Ok(_)) => return Err(self.length_error()),
                Some(Err(error)) => return Err(error),
            }
        }
    }
}

impl Iterator for Measured {
    type Item = std::io::Result<Vec<u8>>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.done {
            return None;
        }
        let item = match self.body.next() {
            Some(Ok(piece)) if piece.len() as u64 <= self.left => {
                self.left -= piece.len() as u64;
                if self.left > 0 {
                    return Some(Ok(piece));
                }
                // The announced length is reached, and the transport never polls the body
                // again once it has written that much: the rest of the source is checked now,
                // before the last piece goes out, or extra bytes would be cut off unseen.
                Some(self.check_rest().map(|()| piece))
            }
            Some(Err(error)) => Some(Err(error)),
            None if self.left == 0 => None,
            // Longer than announced, or ended short.
            Some(Ok(_)) | None => Some(Err(self.length_error())),
        };
        self.done = true;
        item
    }
}

async fn read_json<T: DeserializeOwned>(response: Response, cap: usize) -> RelayResult<T> {
    let body = read_capped(response, cap).await?;
    serde_json::from_slice(&body).map_err(|_| RelayError::Protocol("not json".into()))
}

fn decode_ct(ct: &str) -> RelayResult<Vec<u8>> {
    STANDARD
        .decode(ct)
        .map_err(|_| RelayError::Protocol("bad base64".into()))
}

#[derive(Deserialize)]
struct NewAccountWire {
    #[serde(rename = "account")]
    account: String,
}

#[derive(Deserialize)]
struct AccountStatusWire {
    #[serde(rename = "paidUntil")]
    paid_until: Option<i64>,
    #[serde(rename = "active")]
    active: bool,
    #[serde(rename = "vaults")]
    vaults: u32,
    /// Read loosely (`read_account_usage`): a server without the feature sends none, and a broken
    /// one never makes the account status unreadable.
    #[serde(rename = "usage", default)]
    usage: Option<serde_json::Value>,
    /// Read loosely (`read_account_billing`), as `usage`.
    #[serde(rename = "billing", default)]
    billing: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct ServerInfoWire {
    #[serde(rename = "name")]
    name: String,
    #[serde(rename = "version")]
    version: String,
    #[serde(rename = "protocol")]
    protocol: u32,
    #[serde(rename = "mode")]
    mode: String,
    /// Optional capabilities, read loosely: a missing field, `null`, anything but an array, and
    /// any element that is not a string all mean no feature, never an unreadable answer.
    #[serde(rename = "features", default)]
    features: Option<serde_json::Value>,
}

/// The feature a server lists when it has the blob routes.
const BLOBS_FEATURE: &str = "blobs";
/// The feature a server lists when it has the Recovery Kit routes.
const KIT_FEATURE: &str = "kit";
/// The feature a server lists when the account and the vault report what they store.
const USAGE_FEATURE: &str = "usage";
/// The feature a server lists when it sells plans (Moony cloud, cloud flows part 2).
const CHECKOUT_FEATURE: &str = "checkout";

/// What `GET /v1/server` answers as `name`.
const SERVER_NAME: &str = "moony-sync";

/// 1–32 characters of `[0-9A-Za-z.+-]`.
fn is_server_version(text: &str) -> bool {
    (1..=32).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'+' | b'-'))
}

/// A size or limit of the usage fields: a non-negative integer, or `null` / absent for "no limit".
/// `Err(())` for anything else.
fn optional_size(value: Option<&serde_json::Value>) -> std::result::Result<Option<u64>, ()> {
    match value {
        None | Some(serde_json::Value::Null) => Ok(None),
        Some(value) => value.as_u64().map(Some).ok_or(()),
    }
}

/// The account's `usage`: three non-negative integers whose sum holds (`usedBytes` =
/// `attachmentBytes` + `dataBytes`) and a `quotaBytes` that is one or `null`. Anything else is
/// `None`: the card then shows this device's part only.
fn read_account_usage(value: Option<&serde_json::Value>) -> Option<AccountUsage> {
    let usage = value?.as_object()?;
    let size = |name: &str| usage.get(name).and_then(serde_json::Value::as_u64);
    let used_bytes = size("usedBytes")?;
    let attachment_bytes = size("attachmentBytes")?;
    let data_bytes = size("dataBytes")?;
    let quota_bytes = optional_size(usage.get("quotaBytes")).ok()?;
    (attachment_bytes.checked_add(data_bytes) == Some(used_bytes)).then_some(AccountUsage {
        used_bytes,
        attachment_bytes,
        data_bytes,
        quota_bytes,
    })
}

/// The account's `billing` (Moony cloud, design §3): a string `source` (any but "none" and "gift"
/// is paid), a documented `state` (none, trialing, active, past_due, canceling, ended), a `plan`
/// that is a string or `null`, an `interval` (monthly or yearly; any other value is no interval),
/// `renewsAt`, `endsAt`, `retryUntil` and `deletesAt` that are non-negative integers or
/// `null`/absent. Anything else is `None`: the access row is then
/// not shown, and the account answer stays readable. An unknown plan keeps its ID in `plan_id`.
fn read_account_billing(value: Option<&serde_json::Value>) -> Option<AccountBilling> {
    let billing = value?.as_object()?;
    let source = match billing.get("source")?.as_str()? {
        "none" => SyncAccessSource::None,
        "gift" => SyncAccessSource::Gift,
        _ => SyncAccessSource::Paid,
    };
    let state = match billing.get("state")?.as_str()? {
        "none" => SyncAccessState::None,
        "ended" => SyncAccessState::Ended,
        "trialing" => SyncAccessState::Trialing,
        "active" => SyncAccessState::Active,
        "past_due" => SyncAccessState::PastDue,
        "canceling" => SyncAccessState::Canceling,
        _ => return None,
    };
    let (plan, plan_id) = match billing.get("plan") {
        None | Some(serde_json::Value::Null) => (None, None),
        Some(value) => {
            let id = value.as_str()?;
            (Some(SyncAccessPlan::from_id(id)), Some(id.to_string()))
        }
    };
    let time = |name: &str| -> Option<Option<i64>> {
        match billing.get(name) {
            None | Some(serde_json::Value::Null) => Some(None),
            Some(value) => value.as_i64().filter(|at| *at >= 0).map(Some),
        }
    };
    // Read loosely: a period this app does not know shows no price; it never hides the access.
    let interval = match billing.get("interval").and_then(serde_json::Value::as_str) {
        Some("monthly") => Some(SyncBillingInterval::Monthly),
        Some("yearly") => Some(SyncBillingInterval::Yearly),
        _ => None,
    };
    Some(AccountBilling {
        source,
        plan,
        plan_id,
        state,
        interval,
        renews_at: time("renewsAt")?,
        ends_at: time("endsAt")?,
        retry_until: time("retryUntil")?,
        deletes_at: time("deletesAt")?,
    })
}

/// The account answer of `GET /v1/accounts/me` and of a redemption.
fn account_status_of(answer: AccountStatusWire) -> AccountStatus {
    AccountStatus {
        paid_until: answer.paid_until,
        active: answer.active,
        vaults: answer.vaults,
        usage: read_account_usage(answer.usage.as_ref()),
        billing: read_account_billing(answer.billing.as_ref()),
    }
}

#[derive(Serialize)]
struct RedeemWire<'a> {
    #[serde(rename = "code")]
    code: &'a str,
}

/// The vault's `attachmentBytes` (required) and `attachmentQuotaBytes` (a size or none).
fn read_vault_usage(
    bytes: Option<&serde_json::Value>,
    quota: Option<&serde_json::Value>,
) -> Option<VaultUsage> {
    Some(VaultUsage {
        attachment_bytes: bytes?.as_u64()?,
        attachment_quota_bytes: optional_size(quota).ok()?,
    })
}

/// The longest payment or subscription page address accepted.
const MAX_PAY_URL_CHARS: usize = 2048;
/// JavaScript's largest safe integer (`Number.MAX_SAFE_INTEGER`).
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Serialize)]
struct CheckoutWire<'a> {
    #[serde(rename = "plan")]
    plan: &'a str,
    #[serde(rename = "interval")]
    interval: &'static str,
}

#[derive(Serialize)]
struct PortalWire {
    #[serde(rename = "flow")]
    flow: &'static str,
}

#[derive(Deserialize)]
struct PayPageWire {
    #[serde(rename = "url")]
    url: String,
}

/// One entry of `GET /v1/plans`, or `None` outside the contract (design §3): an id of 1–32
/// characters of `a-z 0-9 _ -`, a size above 0, two non-negative amounts, a currency of three
/// capital letters, and `trialDays` absent, `null` or 0–366.
fn read_plan(value: &serde_json::Value) -> Option<PlanOffer> {
    let plan = value.as_object()?;
    let id = plan.get("id")?.as_str()?;
    let id_ok = (1..=32).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
    let currency = plan.get("currency")?.as_str()?;
    let currency_ok = currency.len() == 3 && currency.bytes().all(|b| b.is_ascii_uppercase());
    let bytes = plan.get("bytes")?.as_u64().filter(|bytes| *bytes > 0)?;
    let monthly = plan.get("monthly")?.as_u64()?;
    let yearly = plan.get("yearly")?.as_u64()?;
    // These reach the web view as numbers: nothing above JavaScript's largest safe integer.
    if [bytes, monthly, yearly]
        .iter()
        .any(|n| *n > MAX_SAFE_INTEGER)
    {
        return None;
    }
    let trial_days = match plan.get("trialDays") {
        None | Some(serde_json::Value::Null) => 0,
        Some(days) => u32::try_from(days.as_u64()?)
            .ok()
            .filter(|days| *days <= 366)?,
    };
    (id_ok && currency_ok).then(|| PlanOffer {
        id: id.to_string(),
        bytes,
        monthly,
        yearly,
        currency: currency.to_string(),
        trial_days,
    })
}

/// The answer of the checkout and portal routes: `{"url"}`, returned as written (1 to
/// `MAX_PAY_URL_CHARS` characters; `payments::pay_page_allowed` decides whether it opens). A `502`
/// or `503` of these routes is `CheckoutUnavailable`: payments cannot be reached now.
async fn pay_page_answer(response: Response) -> RelayResult<String> {
    if matches!(response.status().as_u16(), 502 | 503) {
        return Err(RelayError::CheckoutUnavailable);
    }
    let response = expect_status(response, &[200]).await?;
    let answer: PayPageWire = read_json(response, MAX_JSON_BODY).await?;
    if answer.url.is_empty() || answer.url.chars().count() > MAX_PAY_URL_CHARS {
        return Err(RelayError::Protocol("unexpected answer".into()));
    }
    Ok(answer.url)
}

#[derive(Deserialize)]
struct CreatedWire {
    #[serde(rename = "created")]
    created: bool,
}

#[derive(Deserialize)]
struct VaultInfoWire {
    #[serde(rename = "head")]
    head: u64,
    #[serde(rename = "floor")]
    floor: u64,
    #[serde(rename = "snapshotSeq")]
    snapshot_seq: Option<u64>,
    #[serde(rename = "paidUntil")]
    paid_until: i64,
    #[serde(rename = "bytes")]
    bytes: u64,
    #[serde(rename = "rotation")]
    rotation: u32,
    /// A server from before the Kit sends no field: no Kit.
    #[serde(rename = "kit", default)]
    kit: Option<KitInfoWire>,
    /// Sync server 1.1; read loosely (`read_vault_usage`). JSON `null` and a missing field are
    /// both `None` here.
    #[serde(rename = "attachmentBytes", default)]
    attachment_bytes: Option<serde_json::Value>,
    #[serde(rename = "attachmentQuotaBytes", default)]
    attachment_quota_bytes: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct KitInfoWire {
    #[serde(rename = "since")]
    since: i64,
    #[serde(rename = "lastRead")]
    last_read: Option<i64>,
}

#[derive(Serialize)]
struct PushWire<'a> {
    #[serde(rename = "ops")]
    ops: Vec<PushOpWire<'a>>,
}

#[derive(Serialize)]
struct PushOpWire<'a> {
    #[serde(rename = "id")]
    id: &'a str,
    #[serde(rename = "ct")]
    ct: String,
}

#[derive(Deserialize)]
struct PushAnswerWire {
    #[serde(rename = "head")]
    head: u64,
    #[serde(rename = "accepted")]
    accepted: u32,
}

#[derive(Deserialize)]
struct PullWire {
    #[serde(rename = "ops")]
    ops: Vec<PullOpWire>,
    #[serde(rename = "head")]
    head: u64,
    #[serde(rename = "more")]
    more: bool,
}

#[derive(Deserialize)]
struct BlobListWire {
    #[serde(rename = "blobs")]
    blobs: Vec<BlobWire>,
    #[serde(rename = "more")]
    more: bool,
    /// The server's clock; read loosely, since an answer without a usable one is still a page.
    #[serde(rename = "now", default)]
    now: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct BlobWire {
    #[serde(rename = "id")]
    id: String,
    #[serde(rename = "size")]
    size: u64,
    #[serde(rename = "createdAt")]
    created_at: i64,
}

/// A blob ID as the server must write it: a UUID in lowercase hyphenated form, nothing else.
fn canonical_blob_id(text: &str) -> Option<Uuid> {
    Uuid::try_parse(text)
        .ok()
        .filter(|id| id.hyphenated().to_string() == text)
}

#[derive(Serialize)]
struct RotateWire<'a> {
    #[serde(rename = "token")]
    token: &'a str,
    #[serde(rename = "rekey")]
    rekey: String,
    #[serde(rename = "kit", skip_serializing_if = "Option::is_none")]
    kit: Option<RotateKitWire<'a>>,
}

#[derive(Serialize)]
struct RotateKitWire<'a> {
    #[serde(rename = "envelope")]
    envelope: String,
    #[serde(rename = "token", skip_serializing_if = "Option::is_none")]
    token: Option<&'a str>,
}

#[derive(Serialize)]
struct PutKitWire<'a> {
    #[serde(rename = "token")]
    token: &'a str,
    #[serde(rename = "envelope")]
    envelope: String,
}

#[derive(Deserialize)]
struct KitReadWire {
    #[serde(rename = "envelope")]
    envelope: String,
    #[serde(rename = "since")]
    since: i64,
    #[serde(rename = "updatedAt")]
    updated_at: i64,
}

/// The argument checks before a Kit envelope is sent (the server judges the same).
fn check_kit_envelope(envelope: &[u8]) -> RelayResult<()> {
    if envelope.is_empty() {
        return Err(RelayError::BadRequest("invalid_kit".into()));
    }
    if envelope.len() > MAX_KIT_ENVELOPE {
        return Err(RelayError::BadRequest("kit_too_large".into()));
    }
    Ok(())
}

#[derive(Deserialize)]
struct RotatedWire {
    #[serde(rename = "rotation")]
    rotation: u32,
    #[serde(rename = "head")]
    head: u64,
}

#[derive(Deserialize)]
struct RekeyListWire {
    #[serde(rename = "rekeys")]
    rekeys: Vec<RekeyWire>,
    #[serde(rename = "more")]
    more: bool,
}

#[derive(Deserialize)]
struct RekeyWire {
    #[serde(rename = "rotation")]
    rotation: u32,
    #[serde(rename = "head")]
    head: u64,
    #[serde(rename = "at")]
    at: i64,
    #[serde(rename = "rekey")]
    rekey: String,
}

#[derive(Deserialize)]
struct PullOpWire {
    #[serde(rename = "seq")]
    seq: u64,
    #[serde(rename = "id")]
    id: String,
    #[serde(rename = "ct")]
    ct: String,
}

impl Relay for HttpRelay {
    async fn server_info(&self) -> RelayResult<ServerInfo> {
        // No account header: the question is asked before there is an account.
        let request = no_redirect_client().get(self.url("v1/server")?);
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: ServerInfoWire = read_json(response, MAX_JSON_BODY).await?;
        if answer.name != SERVER_NAME {
            return Err(RelayError::Protocol("not a sync server".into()));
        }
        if !is_server_version(&answer.version) {
            return Err(RelayError::Protocol("version".into()));
        }
        let mode = match answer.mode.as_str() {
            "self_hosted" => ServerMode::SelfHosted,
            "cloud" => ServerMode::Cloud,
            _ => ServerMode::Other,
        };
        let has_feature = |name: &str| {
            answer
                .features
                .as_ref()
                .and_then(serde_json::Value::as_array)
                .is_some_and(|features| {
                    features
                        .iter()
                        .any(|feature| feature.as_str() == Some(name))
                })
        };
        let blobs = has_feature(BLOBS_FEATURE);
        let kit = has_feature(KIT_FEATURE);
        let usage = has_feature(USAGE_FEATURE);
        let checkout = has_feature(CHECKOUT_FEATURE);
        Ok(ServerInfo {
            version: answer.version,
            protocol: answer.protocol,
            mode,
            blobs,
            kit,
            usage,
            checkout,
        })
    }

    async fn create_account(&self) -> RelayResult<String> {
        let request = no_redirect_client().post(self.url("v1/accounts")?);
        let response = expect_status(send(request).await?, &[201]).await?;
        let answer: NewAccountWire = read_json(response, MAX_JSON_BODY).await?;
        if !is_account_number(&answer.account) {
            return Err(RelayError::Protocol("unexpected answer".into()));
        }
        Ok(answer.account)
    }

    async fn account_status(&self, account: &str) -> RelayResult<AccountStatus> {
        let request = self.account_request(Method::GET, "v1/accounts/me", account)?;
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: AccountStatusWire = read_json(response, MAX_JSON_BODY).await?;
        Ok(account_status_of(answer))
    }

    async fn redeem_voucher(&self, account: &str, code: &str) -> RelayResult<AccountStatus> {
        let request = self
            .account_request(Method::POST, "v1/accounts/me/redeem", account)?
            .json(&RedeemWire { code });
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: AccountStatusWire = read_json(response, MAX_JSON_BODY).await?;
        Ok(account_status_of(answer))
    }

    async fn delete_account(&self, account: &str, vault: &VaultAuth) -> RelayResult<()> {
        let request = self
            .account_request(Method::DELETE, "v1/accounts/me", account)?
            .header(AUTHORIZATION, bearer(vault)?);
        expect_status(send(request).await?, &[204]).await?;
        Ok(())
    }

    async fn create_vault(&self, account: &str, vault: &VaultAuth) -> RelayResult<bool> {
        let url = self.vault_url(vault, "")?;
        let request = self
            .vault_request(Method::PUT, url, vault)?
            .header(ACCOUNT_HEADER, account_header(account)?);
        let response = expect_status(send(request).await?, &[200, 201]).await?;
        let created = response.status().as_u16() == 201;
        let answer: CreatedWire = read_json(response, MAX_JSON_BODY).await?;
        if answer.created != created {
            return Err(RelayError::Protocol("unexpected answer".into()));
        }
        Ok(created)
    }

    async fn vault_info(&self, vault: &VaultAuth) -> RelayResult<VaultInfo> {
        let url = self.vault_url(vault, "")?;
        let request = self.vault_request(Method::GET, url, vault)?;
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: VaultInfoWire = read_json(response, MAX_JSON_BODY).await?;
        Ok(VaultInfo {
            head: answer.head,
            floor: answer.floor,
            snapshot_seq: answer.snapshot_seq,
            paid_until: answer.paid_until,
            bytes: answer.bytes,
            rotation: answer.rotation,
            kit: answer.kit.map(|kit| KitInfo {
                since: kit.since,
                last_read: kit.last_read,
            }),
            usage: read_vault_usage(
                answer.attachment_bytes.as_ref(),
                answer.attachment_quota_bytes.as_ref(),
            ),
        })
    }

    async fn push(&self, vault: &VaultAuth, ops: &[OutgoingOp]) -> RelayResult<PushReceipt> {
        let request = self.push_request(vault, ops)?;
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: PushAnswerWire = read_json(response, MAX_JSON_BODY).await?;
        Ok(PushReceipt {
            head: answer.head,
            accepted: answer.accepted,
        })
    }

    async fn pull(&self, vault: &VaultAuth, after: u64, limit: u32) -> RelayResult<PullPage> {
        let request = self.pull_request(vault, after, limit)?;
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: PullWire = read_json(response, MAX_PULL_BODY).await?;
        let ops = answer
            .ops
            .into_iter()
            .map(|op| {
                Ok(PulledOp {
                    seq: op.seq,
                    id: op.id,
                    ct: decode_ct(&op.ct)?,
                })
            })
            .collect::<RelayResult<Vec<_>>>()?;
        Ok(PullPage {
            ops,
            head: answer.head,
            more: answer.more,
        })
    }

    async fn put_snapshot(&self, vault: &VaultAuth, seq: u64, bytes: Vec<u8>) -> RelayResult<()> {
        let mut url = self.vault_url(vault, "/snapshot")?;
        url.query_pairs_mut().append_pair("seq", &seq.to_string());
        let request = self
            .vault_request(Method::PUT, url, vault)?
            .header(CONTENT_TYPE, "application/octet-stream")
            .timeout(SNAPSHOT_TIMEOUT)
            .body(bytes);
        expect_status(send(request).await?, &[201]).await?;
        Ok(())
    }

    async fn get_snapshot(&self, vault: &VaultAuth) -> RelayResult<SnapshotBlob> {
        let url = self.vault_url(vault, "/snapshot")?;
        let request = self
            .vault_request(Method::GET, url, vault)?
            .timeout(SNAPSHOT_TIMEOUT);
        let response = expect_status(send(request).await?, &[200]).await?;
        let seq = response
            .headers()
            .get(SNAPSHOT_SEQ_HEADER)
            .and_then(|value| value.to_str().ok())
            .filter(|text| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|text| text.parse::<u64>().ok())
            .ok_or_else(|| RelayError::Protocol("snapshot seq".into()))?;
        let bytes = read_capped(response, MAX_SNAPSHOT_BODY).await?;
        Ok(SnapshotBlob { seq, bytes })
    }

    async fn delete_vault(&self, vault: &VaultAuth) -> RelayResult<()> {
        let url = self.vault_url(vault, "")?;
        let request = self.vault_request(Method::DELETE, url, vault)?;
        expect_status(send(request).await?, &[204]).await?;
        Ok(())
    }

    async fn rotate_token(
        &self,
        vault: &VaultAuth,
        new_token: &str,
        bundle: &[u8],
    ) -> RelayResult<Rotated> {
        self.rotate(vault, new_token, bundle, None).await
    }

    async fn rotate_token_with_kit(
        &self,
        vault: &VaultAuth,
        new_token: &str,
        bundle: &[u8],
        kit: KitRotation<'_>,
    ) -> RelayResult<Rotated> {
        self.rotate(vault, new_token, bundle, Some(kit)).await
    }

    async fn put_kit(
        &self,
        vault: &VaultAuth,
        kit_token: &str,
        envelope: &[u8],
    ) -> RelayResult<bool> {
        let url = self.vault_url(vault, "/kit")?;
        if !is_base64url(kit_token, 43) {
            return Err(RelayError::BadRequest("invalid_kit_token".into()));
        }
        check_kit_envelope(envelope)?;
        let body = PutKitWire {
            token: kit_token,
            envelope: STANDARD.encode(envelope),
        };
        let request = self.vault_request(Method::PUT, url, vault)?.json(&body);
        let response = expect_status(send(request).await?, &[200, 201]).await?;
        let created = response.status().as_u16() == 201;
        let answer: CreatedWire = read_json(response, MAX_JSON_BODY).await?;
        if answer.created != created {
            return Err(RelayError::Protocol("unexpected answer".into()));
        }
        Ok(created)
    }

    async fn get_kit(&self, vault_id: &str, kit_token: &str) -> RelayResult<KitRead> {
        // The Kit token is the bearer, never a vault token: a `VaultAuth` is not built for it.
        if !is_base64url(vault_id, 22) {
            return Err(RelayError::BadRequest("invalid_vault_id".into()));
        }
        let url = self.url(&format!("v1/vaults/{vault_id}/kit"))?;
        let request = no_redirect_client()
            .request(Method::GET, url)
            .header(AUTHORIZATION, bearer_of(kit_token, "invalid_kit_token")?);
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: KitReadWire = read_json(response, MAX_KIT_BODY).await?;
        let envelope = decode_ct(&answer.envelope)?;
        if check_kit_envelope(&envelope).is_err() || answer.since < 0 || answer.updated_at < 0 {
            return Err(RelayError::Protocol("unexpected answer".into()));
        }
        Ok(KitRead {
            envelope,
            since: answer.since,
            updated_at: answer.updated_at,
        })
    }

    async fn rekeys(&self, vault: &VaultAuth, after: u32, limit: u32) -> RelayResult<RekeyPage> {
        if limit == 0 || limit > MAX_REKEY_PAGE {
            return Err(RelayError::BadRequest("invalid_limit".into()));
        }
        let mut url = self.vault_url(vault, "/rekey")?;
        url.query_pairs_mut()
            .append_pair("after", &after.to_string())
            .append_pair("limit", &limit.to_string());
        let request = self.vault_request(Method::GET, url, vault)?;
        let response = expect_status(send(request).await?, &[200]).await?;
        // Up to 4 MiB of bundles, which base64 makes ~5.4 MiB, plus the JSON around them.
        let answer: RekeyListWire = read_json(response, MAX_PULL_BODY).await?;
        let rekeys = answer
            .rekeys
            .into_iter()
            .map(|rekey| {
                Ok(Rekey {
                    rotation: rekey.rotation,
                    head: rekey.head,
                    at: rekey.at,
                    bundle: decode_ct(&rekey.rekey)?,
                })
            })
            .collect::<RelayResult<Vec<_>>>()?;
        let page = RekeyPage {
            rekeys,
            more: answer.more,
        };
        check_rekey_page(&page, after, limit)?;
        Ok(page)
    }

    async fn put_blob(
        &self,
        vault: &VaultAuth,
        blob: Uuid,
        sealed_len: u64,
        body: BlobBody,
    ) -> RelayResult<()> {
        let url = self.blob_url(vault, blob)?;
        if sealed_len > MAX_BLOB_SEALED {
            return Err(RelayError::Protocol("body too large".into()));
        }
        // Streamed piece by piece under the announced length; never one buffer for the blob.
        let mismatch = Arc::new(AtomicBool::new(false));
        let measured = Measured {
            body,
            left: sealed_len,
            mismatch: Arc::clone(&mismatch),
            done: false,
        };
        let request = self
            .vault_request(Method::PUT, url, vault)?
            .header(CONTENT_TYPE, "application/octet-stream")
            .header(CONTENT_LENGTH, sealed_len)
            .timeout(BLOB_TIMEOUT)
            .body(Body::wrap_stream(futures_util::stream::iter(measured)));
        let sent = send(request).await;
        if mismatch.load(Ordering::SeqCst) {
            return Err(RelayError::BadRequest("length_required".into()));
        }
        let response = expect_blob_status(sent?, &[200, 201]).await?;
        // `201 {"created":true}`, or `200 {"created":false}` for a blob the server already has.
        let created = response.status().as_u16() == 201;
        let answer: CreatedWire = read_json(response, MAX_JSON_BODY).await?;
        if answer.created != created {
            return Err(RelayError::Protocol("unexpected answer".into()));
        }
        Ok(())
    }

    async fn head_blob(&self, vault: &VaultAuth, blob: Uuid) -> RelayResult<Option<u64>> {
        let url = self.blob_url(vault, blob)?;
        let response = send(self.vault_request(Method::HEAD, url, vault)?).await?;
        // A HEAD answer has no body: a 404 without a code is a missing blob.
        if response.status().as_u16() == 404 && error_code(&response).is_none() {
            return Ok(None);
        }
        let response = match expect_blob_status(response, &[200]).await {
            Ok(response) => response,
            Err(RelayError::BlobNotFound) => return Ok(None),
            Err(error) => return Err(error),
        };
        // A proxy may drop `Content-Length` from a HEAD answer; the server's own header stays.
        let size = announced_length(&response)
            .or_else(|| digits_header(&response, BLOB_SIZE_HEADER))
            .ok_or_else(|| RelayError::Protocol("length".into()))?;
        if !is_blob_size(size) {
            return Err(RelayError::Protocol("unexpected answer".into()));
        }
        Ok(Some(size))
    }

    async fn get_blob(
        &self,
        vault: &VaultAuth,
        blob: Uuid,
        sink: &mut (dyn BlobSink + Send),
    ) -> RelayResult<Delivery> {
        let url = self.blob_url(vault, blob)?;
        // The download client: a stalled body fails after a minute without a byte, not at the
        // end of `BLOB_TIMEOUT`.
        let request = no_redirect_download_client()
            .get(url)
            .header(AUTHORIZATION, bearer(vault)?)
            .timeout(BLOB_TIMEOUT);
        let mut response = expect_blob_status(send(request).await?, &[200]).await?;
        let sealed_len =
            announced_length(&response).ok_or_else(|| RelayError::Protocol("length".into()))?;
        if sealed_len > MAX_BLOB_SEALED {
            return Err(RelayError::Protocol("body too large".into()));
        }
        if sink.begin(sealed_len) == SinkFlow::Stop {
            return Ok(Delivery::Stopped);
        }
        // Each piece goes to the sink as it arrives; the transport holds the body to its
        // announced length (a short body is a `Network` error).
        while let Some(piece) = response.chunk().await.map_err(network)? {
            if sink.piece(&piece) == SinkFlow::Stop {
                return Ok(Delivery::Stopped);
            }
        }
        Ok(Delivery::Complete)
    }

    async fn list_blobs(
        &self,
        vault: &VaultAuth,
        after: Option<Uuid>,
        limit: u32,
    ) -> RelayResult<BlobPage> {
        if !(1..=MAX_BLOB_PAGE).contains(&limit) {
            return Err(RelayError::Protocol("limit".into()));
        }
        let mut url = self.vault_url(vault, "/blobs")?;
        {
            let mut query = url.query_pairs_mut();
            if let Some(after) = after {
                query.append_pair("after", &after.hyphenated().to_string());
            }
            query.append_pair("limit", &limit.to_string());
        }
        let request = self.vault_request(Method::GET, url, vault)?;
        let response = expect_blob_status(send(request).await?, &[200]).await?;
        let answer: BlobListWire = read_json(response, MAX_BLOB_LIST_BODY).await?;
        let blobs = answer
            .blobs
            .into_iter()
            .map(|blob| {
                Ok(RemoteBlob {
                    id: canonical_blob_id(&blob.id)
                        .ok_or_else(|| RelayError::Protocol("unexpected answer".into()))?,
                    size: blob.size,
                    created_at: blob.created_at,
                })
            })
            .collect::<RelayResult<Vec<_>>>()?;
        // An integer is the server's clock (a negative one is refused below); anything else, or
        // no field, is no clock.
        let server_now = answer.now.as_ref().and_then(serde_json::Value::as_i64);
        let page = BlobPage {
            blobs,
            more: answer.more,
            server_now,
        };
        check_blob_page(&page, after)?;
        Ok(page)
    }

    async fn delete_blob(&self, vault: &VaultAuth, blob: Uuid) -> RelayResult<()> {
        let url = self.blob_url(vault, blob)?;
        let request = self.vault_request(Method::DELETE, url, vault)?;
        match expect_blob_status(send(request).await?, &[204]).await {
            // The server answers 204 for a missing blob too; a 404 for it means the same.
            Ok(_) | Err(RelayError::BlobNotFound) => Ok(()),
            Err(error) => Err(error),
        }
    }
}

impl PaymentRelay for HttpRelay {
    async fn plans(&self) -> RelayResult<Vec<PlanOffer>> {
        let request = no_redirect_client().get(self.url("v1/plans")?);
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: serde_json::Value = read_json(response, MAX_JSON_BODY).await?;
        let entries = answer
            .as_array()
            .ok_or_else(|| RelayError::Protocol("unexpected answer".into()))?;
        Ok(entries
            .iter()
            .filter_map(read_plan)
            .take(MAX_PLANS)
            .collect())
    }

    async fn checkout(
        &self,
        account: &str,
        plan: &str,
        interval: SyncBillingInterval,
    ) -> RelayResult<String> {
        let request = self
            .account_request(Method::POST, "v1/accounts/me/checkout", account)?
            .json(&CheckoutWire {
                plan,
                interval: interval.as_wire(),
            });
        pay_page_answer(send(request).await?).await
    }

    async fn portal(&self, account: &str, flow: SyncPortalFlow) -> RelayResult<String> {
        let request = self
            .account_request(Method::POST, "v1/accounts/me/portal", account)?
            .json(&PortalWire {
                flow: flow.as_wire(),
            });
        pay_page_answer(send(request).await?).await
    }
}

impl Mailbox for HttpRelay {
    async fn put_slot(&self, mailbox: &str, slot: u8, bytes: &[u8]) -> RelayResult<()> {
        let url = self.pairing_url(mailbox, Some(slot))?;
        if bytes.is_empty() {
            return Err(RelayError::BadRequest("empty_body".into()));
        }
        if bytes.len() > MAX_SLOT_BYTES {
            return Err(RelayError::BadRequest("body_too_large".into()));
        }
        // No account header and no token: the mailbox takes no credentials.
        let request = no_redirect_client()
            .put(url)
            .header(CONTENT_TYPE, "application/octet-stream")
            .body(bytes.to_vec());
        expect_status(send(request).await?, &[204]).await?;
        Ok(())
    }

    async fn take_slot(&self, mailbox: &str, slot: u8) -> RelayResult<Option<Vec<u8>>> {
        let url = self.pairing_url(mailbox, Some(slot))?;
        let response = match expect_status(send(no_redirect_client().get(url)).await?, &[200]).await
        {
            Ok(response) => response,
            Err(RelayError::SlotEmpty) => return Ok(None),
            Err(error) => return Err(error),
        };
        let bytes = read_capped(response, MAX_SLOT_BYTES).await?;
        if bytes.is_empty() {
            return Err(RelayError::Protocol("unexpected answer".into()));
        }
        Ok(Some(bytes))
    }

    async fn burn_mailbox(&self, mailbox: &str) -> RelayResult<()> {
        let url = self.pairing_url(mailbox, None)?;
        expect_status(send(no_redirect_client().delete(url)).await?, &[204]).await?;
        Ok(())
    }
}

// These talk to one-shot servers on 127.0.0.1 over plain http, which every build accepts for a
// server that is not the Moony cloud (`scheme_allowed`). They stay in debug test builds, the ones
// `cargo test` makes, so a release test run needs no loopback port.
#[cfg(all(test, debug_assertions))]
mod blob_tests;
#[cfg(all(test, debug_assertions))]
mod hosted_tests;
#[cfg(all(test, debug_assertions))]
mod kit_tests;
#[cfg(all(test, debug_assertions))]
mod mailbox_tests;
#[cfg(all(test, debug_assertions))]
mod payment_tests;
#[cfg(test)]
mod scheme_tests;
#[cfg(all(test, debug_assertions))]
mod tests;
#[cfg(all(test, debug_assertions))]
mod usage_tests;
