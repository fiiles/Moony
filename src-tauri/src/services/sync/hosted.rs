//! Moony cloud in the app (cloud flows part 1, `docs/specs/2026-12-11-cloud-flows-part-1-design.md`):
//! the account a profile keeps after sync goes off, and the refusals of an account that may not
//! write. Moony cloud is the stored address `relay::http::is_hosted_address` names; nothing here
//! asks the server what it is.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension};

use super::engine::status::is_real_end;
use super::engine::{self, ConnAccess};
use super::error::{SyncError, SyncResult, Transient};
use super::keys;
use super::relay::http::{is_hosted_address, normalize_base_url};
use super::relay::{AccountBilling, AccountStatus, Relay, RelayError};
use super::setup::{self, on_db, on_db_mut};
use super::state;
use crate::error::{AppError, Result};
use crate::models::sync::{InsertVoucher, SyncAccessState, SyncAccount, SyncHostedAccess};

/// The Moony cloud account number kept after sync went off on this device (design §1 D). A Local
/// `app_config` key, never synced (not in `registry::APP_CONFIG_SYNCED_KEYS`): the next setup on
/// this device offers to continue with it. `state::disable` leaves it; deleting the account forgets
/// it.
pub const KEPT_ACCOUNT_KEY: &str = "sync.hosted_account";

/// The account already has its synced profile on the server (a hosted account holds one): the
/// way back in is joining it, not a first-device setup.
pub const PROFILE_EXISTS: &str = "validation.syncHostedProfileExists";
/// The account never had access (a new account, or one whose voucher was refused).
pub const NO_ACCESS: &str = "validation.syncHostedNoAccess";
/// The account's access ended (its server copy stays readable until the deletion date).
pub const ACCESS_ENDED: &str = "validation.syncHostedAccessEnded";
/// Access was given but the sync server does not apply it yet (the hosted service writes it there
/// within a minute).
pub const NOT_READY: &str = "validation.syncHostedNotReady";

/// The Moony cloud account this profile knows: the one stored for sync (`connected`: on or being
/// set up), else the one kept after sync went off.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnownAccount {
    pub account: String,
    pub connected: bool,
}

/// Before sync goes off (`setup::turn_off_keeping_binding_file`): a Moony cloud account stored for
/// this profile is kept; an own server's account is not.
pub fn remember_account(conn: &Connection) -> Result<()> {
    let Some((url, account)) = keys::account(conn)? else {
        return Ok(());
    };
    if !is_hosted_address(&url) {
        return Ok(());
    }
    keep_account(conn, &account)
}

/// Keeps `account` (a Moony cloud account number) as the one this profile continues with: after
/// turning sync off, and after setup refused an account that may not write yet (so a voucher
/// reuses it instead of making another).
pub fn keep_account(conn: &Connection, account: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![KEPT_ACCOUNT_KEY, account],
    )?;
    Ok(())
}

/// `keep_account` for an account setup refused, in the database step itself: nothing is kept when
/// sync is on by now (the refusal was read before the network call).
pub fn keep_account_while_off(conn: &Connection, account: &str) -> Result<()> {
    if state::load(conn)?.is_some_and(|sync| sync.enabled) {
        return Ok(());
    }
    keep_account(conn, account)
}

/// Stores `account` at `url` for setup, in the database step itself: `validation.syncAlreadyEnabled`
/// and nothing stored when sync is on by now (setup read that before the network call).
pub fn store_account_while_off(conn: &Connection, url: &str, account: &str) -> Result<()> {
    if state::load(conn)?.is_some_and(|sync| sync.enabled) {
        return Err(AppError::Validation(ALREADY_ENABLED.into()));
    }
    keys::save_account(conn, url, account)
}

/// The kept account number; a value that is not 16 digits reads as none.
pub fn kept_account(conn: &Connection) -> Result<Option<String>> {
    let value = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [KEPT_ACCOUNT_KEY],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    Ok(value.filter(|v| v.len() == 16 && v.bytes().all(|b| b.is_ascii_digit())))
}

pub fn forget_account(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM app_config WHERE key = ?1", [KEPT_ACCOUNT_KEY])?;
    Ok(())
}

/// The stored account when it is Moony cloud's (`connected`); none when the profile uses an own
/// server; else the kept one.
pub fn known_account(conn: &Connection) -> Result<Option<KnownAccount>> {
    match keys::account(conn)? {
        Some((url, account)) if is_hosted_address(&url) => Ok(Some(KnownAccount {
            account,
            connected: true,
        })),
        Some(_) => Ok(None),
        None => Ok(kept_account(conn)?.map(|account| KnownAccount {
            account,
            connected: false,
        })),
    }
}

/// Why a Moony cloud account may not write, by its `billing`.
pub fn inactive_key(billing: Option<&AccountBilling>) -> &'static str {
    match billing.map(|b| b.state) {
        Some(SyncAccessState::None) => NO_ACCESS,
        Some(SyncAccessState::Ended) => ACCESS_ENDED,
        _ => NOT_READY,
    }
}

/// The account this profile knew is gone on the server: forgotten here, the next try starts anew.
pub const ACCOUNT_GONE: &str = "validation.syncHostedAccountGone";
/// The server's limit on redemptions per client was reached.
pub const VOUCHER_TOO_MANY: &str = "validation.syncVoucherTooManyTries";
const ALREADY_ENABLED: &str = "validation.syncAlreadyEnabled";
pub(crate) const SETUP_INCOMPLETE: &str = "validation.syncSetupIncomplete";

fn refused(key: &str) -> SyncError {
    SyncError::Local(AppError::Validation(key.into()))
}

/// The trimmed code of a voucher typed by a person, validated before any network or database work
/// (`InsertVoucher::validate`); `None` stays `None`.
fn checked_voucher(code: Option<&str>) -> Result<Option<&str>> {
    let Some(code) = code else {
        return Ok(None);
    };
    let voucher = InsertVoucher {
        code: code.to_string(),
    };
    voucher.validate()?;
    Ok(Some(code.trim()))
}

/// A refused redemption in the person's words: the rate limit is the voucher limit, not a busy
/// server.
fn voucher_error(error: RelayError) -> SyncError {
    match error {
        RelayError::RateLimited => refused(VOUCHER_TOO_MANY),
        other => other.into(),
    }
}

/// The access row's facts from an account answer (design §3–4); `None` without a `billing`. Dates
/// are unix seconds.
pub fn access_of(status: &AccountStatus, connected: bool) -> Option<SyncHostedAccess> {
    let billing = status.billing.as_ref()?;
    Some(SyncHostedAccess {
        connected,
        source: billing.source,
        plan: billing.plan,
        plan_id: billing.plan_id.clone(),
        state: billing.state,
        ends_at: billing.ends_at.filter(|at| is_real_end(*at)),
        deletes_at: billing.deletes_at.filter(|at| is_real_end(*at)),
        interval: billing.interval,
        renews_at: billing.renews_at.filter(|at| is_real_end(*at)),
        retry_until: billing.retry_until.filter(|at| is_real_end(*at)),
        quota_bytes: status.usage.and_then(|usage| usage.quota_bytes),
    })
}

/// What the Moony cloud account this profile knows (`known_account`) may do, asked on demand;
/// `None` without one, or from a server that sends no `billing`. A kept account the server no
/// longer knows is forgotten and answers `None`. The database is released before the server is
/// asked.
pub async fn hosted_access<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
) -> SyncResult<Option<SyncHostedAccess>> {
    let Some(known) = on_db(db, known_account).await? else {
        return Ok(None);
    };
    match relay.account_status(&known.account).await {
        Ok(status) => Ok(access_of(&status, known.connected)),
        Err(RelayError::AccountNotFound) if !known.connected => {
            on_db(db, forget_account).await?;
            Ok(None)
        }
        Err(error) => Err(error.into()),
    }
}

/// Setup's way into Moony cloud without a connection code (design §1 C, D). `relay` is Moony
/// cloud, `hosted_base` its address:
/// 1. sync on: `validation.syncAlreadyEnabled`;
/// 2. the account this profile knows (stored or kept), else with a voucher a new one
///    (`POST /v1/accounts`), else `NO_ACCESS`;
/// 3. the account is stored for setup before the voucher is tried, so a mistyped code is tried
///    again on the same account;
/// 4. the voucher is redeemed, or without one the account is asked for its status; an account the
///    server no longer knows is forgotten here (`ACCOUNT_GONE`); one that may not write is refused
///    with `inactive_key`;
/// 5. a known account that already has its profile on the server (a hosted account holds one) is
///    refused with `PROFILE_EXISTS` after the voucher, if any, was redeemed: the way back in is
///    joining that profile.
pub async fn hosted_setup<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    hosted_base: &str,
    voucher: Option<&str>,
) -> SyncResult<SyncAccount> {
    let voucher = checked_voucher(voucher)?;
    let base = normalize_base_url(hosted_base)?;
    let (known, on) = on_db(db, |conn| {
        Ok((
            known_account(conn)?,
            state::load(conn)?.is_some_and(|sync| sync.enabled),
        ))
    })
    .await?;
    if on {
        return Err(refused(ALREADY_ENABLED));
    }
    let had_account = known.is_some();
    let only_kept = known.as_ref().is_some_and(|known| !known.connected);
    let account = match (known, voucher) {
        (Some(known), _) => known.account,
        (None, Some(_)) => {
            let created = relay.create_account().await?;
            log::info!("[SYNC] Created a Moony cloud account");
            created
        }
        (None, None) => return Err(refused(NO_ACCESS)),
    };
    // A kept account is stored only once nothing refuses it (a refusal leaves just the kept row).
    let (url, number) = (base, account.clone());
    if !only_kept {
        let (url, number) = (url.clone(), number.clone());
        on_db(db, move |conn| store_account_while_off(conn, &url, &number)).await?;
    }
    let answer = match voucher {
        Some(code) => relay.redeem_voucher(&account, code).await,
        None => relay.account_status(&account).await,
    };
    let status = match answer {
        Ok(status) => status,
        Err(RelayError::AccountNotFound) => {
            // Deleted, or removed for never having access: nothing of it stays here.
            on_db(db, |conn| {
                forget_account(conn)?;
                state::disable(conn)
            })
            .await?;
            return Err(refused(ACCOUNT_GONE));
        }
        Err(error) if voucher.is_some() => return Err(voucher_error(error)),
        Err(error) => return Err(error.into()),
    };
    if !status.active {
        return Err(refused(inactive_key(status.billing.as_ref())));
    }
    if had_account && status.vaults > 0 {
        return Err(refused(PROFILE_EXISTS));
    }
    if only_kept {
        on_db(db, move |conn| store_account_while_off(conn, &url, &number)).await?;
    }
    Ok(SyncAccount {
        account_number: account,
        active: true,
        paid_until: status.paid_until,
    })
}

/// "Uplatnit poukaz" on the Moony cloud account this profile syncs with (design §1 C): the access
/// after it. Without a connected Moony cloud account, `validation.syncSetupIncomplete`.
pub async fn redeem<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    code: &str,
) -> SyncResult<SyncHostedAccess> {
    let code = checked_voucher(Some(code))?.unwrap_or_default();
    let known = on_db(db, known_account)
        .await?
        .filter(|known| known.connected)
        .ok_or_else(|| refused(SETUP_INCOMPLETE))?;
    let status = relay
        .redeem_voucher(&known.account, code)
        .await
        .map_err(voucher_error)?;
    log::info!("[SYNC] Redeemed a voucher on Moony cloud");
    access_of(&status, true).ok_or(SyncError::Transient(Transient::Relay))
}

/// "Smazat data v Moony cloudu" (design §1 D; the command checks the device password first):
/// under the round lock, `DELETE /v1/accounts/me` with this profile's current token deletes the
/// account, its profile and its files for every device (an account the server no longer knows
/// counts as deleted); then sync goes off here (`setup::turn_off`: sync state, device list and
/// vault keys go, the local finance data and attachments stay) and the kept account is forgotten.
/// Any other answer is returned and nothing changes here. Without a Moony cloud profile,
/// `validation.syncSetupIncomplete`.
pub async fn delete_account<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    data_dir: &Path,
) -> SyncResult<()> {
    let _no_round = engine::exclusive(db).await;
    let creds = on_db(db, keys::credentials)
        .await?
        .filter(|creds| is_hosted_address(&creds.relay_url))
        .ok_or_else(|| refused(SETUP_INCOMPLETE))?;
    match relay.delete_account(&creds.account, &creds.auth()).await {
        Ok(()) | Err(RelayError::AccountNotFound) => {}
        Err(error) => return Err(error.into()),
    }
    log::info!("[SYNC] Deleted the Moony cloud account and its synced data");
    let dir = data_dir.to_path_buf();
    on_db_mut(db, move |conn| {
        setup::turn_off(conn, &dir)?;
        forget_account(conn)
    })
    .await
}
