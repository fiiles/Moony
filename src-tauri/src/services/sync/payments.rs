//! Moony cloud's plans and payments in the app (cloud flows part 2,
//! `docs/specs/2026-12-12-cloud-flows-part-2-design.md`, ADR 0041): which plans are on sale
//! (`hosted_plans`), the payment page for a plan (`checkout_page`) and the subscription page of the
//! connected account (`portal_page`). A page is opened only through `checked_pay_page`, which
//! hands back the very address it checked.

use reqwest::Url;

use super::engine::ConnAccess;
use super::error::{SyncError, SyncResult};
use super::feature;
use super::hosted;
use super::relay::http::normalize_base_url;
use super::relay::{PaymentRelay, PlanOffer, Relay, RelayError, ServerMode};
use super::setup::on_db;
use super::state;
use crate::error::AppError;
use crate::models::sync::{
    SyncAccessPlan, SyncBillingInterval, SyncHostedPlan, SyncHostedPlans, SyncPortalFlow,
};

/// The account already has a plan (a running subscription, or a gift without an end).
pub const ALREADY_SUBSCRIBED: &str = "validation.syncHostedAlreadySubscribed";
/// The server offered a page outside `PAY_HOSTS` (decision 5): not opened.
pub const PAY_PAGE_REFUSED: &str = "validation.syncPayPageRefused";
/// The server does not sell the plan asked for.
pub const PLAN_UNKNOWN: &str = "validation.syncPlanUnknown";

fn refused(key: &str) -> SyncError {
    SyncError::Local(AppError::Validation(key.into()))
}

/// A refusal of the checkout or portal route in the person's words; `AccountNotFound` is the
/// caller's (it decides what is forgotten).
fn payment_error(error: RelayError) -> SyncError {
    match error {
        RelayError::AlreadySubscribed => refused(ALREADY_SUBSCRIBED),
        RelayError::RateLimited => refused(hosted::VOUCHER_TOO_MANY),
        RelayError::BadRequest(code) if code == "invalid_plan" => refused(PLAN_UNKNOWN),
        // CheckoutUnavailable → syncCheckoutUnavailable, NoSubscription → syncHostedNoSubscription,
        // Network → syncRelayUnreachable (`SyncError::to_app_error`)
        other => other.into(),
    }
}

/// The address a payment route answered, when it may open; otherwise `PAY_PAGE_REFUSED` and a
/// warning that never carries the address.
fn checked_page(url: String) -> SyncResult<String> {
    if let Some(page) = checked_pay_page(&url) {
        Ok(page)
    } else {
        log::warn!(
            "[SYNC] Moony cloud offered a payment page outside the allowed hosts: not opened"
        );
        Err(refused(PAY_PAGE_REFUSED))
    }
}

fn plan_of(offer: PlanOffer) -> SyncHostedPlan {
    SyncHostedPlan {
        plan: SyncAccessPlan::from_id(&offer.id),
        plan_id: offer.id,
        bytes: offer.bytes,
        monthly: offer.monthly,
        yearly: offer.yearly,
        currency: offer.currency,
        trial_days: offer.trial_days,
    }
}

/// Whether Moony cloud sells plans now, and which (design §4): `GET /v1/server`, and only when it
/// is Moony cloud listing `checkout`, `GET /v1/plans`. No plan that passes the checks is no offer.
pub async fn hosted_plans<R: Relay + PaymentRelay>(relay: &R) -> SyncResult<SyncHostedPlans> {
    let info = relay.server_info().await?;
    if info.mode != ServerMode::Cloud || !info.checkout {
        return Ok(SyncHostedPlans {
            checkout: false,
            plans: Vec::new(),
        });
    }
    let plans: Vec<SyncHostedPlan> = relay.plans().await?.into_iter().map(plan_of).collect();
    Ok(SyncHostedPlans {
        checkout: !plans.is_empty(),
        plans,
    })
}

/// The payment page for `plan_id` / `interval` on the account this profile knows (design §4):
/// the stored or kept account; with none and sync off a new account, stored for setup before the
/// page is asked for (as a voucher's), so another try reuses it; with sync on at an own server,
/// `validation.syncSetupIncomplete`. An account the server no longer knows is forgotten here while
/// sync is off (`ACCOUNT_GONE`). The database is never held across a network call.
pub async fn checkout_page<R: Relay + PaymentRelay, D: ConnAccess>(
    relay: &R,
    db: &D,
    hosted_base: &str,
    plan_id: &str,
    interval: SyncBillingInterval,
) -> SyncResult<String> {
    let base = normalize_base_url(hosted_base)?;
    let (known, on) = on_db(db, |conn| {
        Ok((
            hosted::known_account(conn)?,
            state::load(conn)?.is_some_and(|sync| sync.enabled),
        ))
    })
    .await?;
    let account = match known {
        Some(known) => known.account,
        None if on => return Err(refused(hosted::SETUP_INCOMPLETE)),
        None => {
            let created = relay.create_account().await?;
            log::info!("[SYNC] Created a Moony cloud account");
            let number = created.clone();
            on_db(db, move |conn| {
                hosted::store_account_while_off(conn, &base, &number)
            })
            .await?;
            created
        }
    };
    match relay.checkout(&account, plan_id, interval).await {
        Ok(url) => checked_page(url),
        Err(RelayError::AccountNotFound) => {
            if !on {
                on_db(db, |conn| {
                    hosted::forget_account(conn)?;
                    state::disable(conn)
                })
                .await?;
            }
            Err(refused(hosted::ACCOUNT_GONE))
        }
        Err(error) => Err(payment_error(error)),
    }
}

/// The subscription page of the account this profile syncs with (`flow`: manage, or change the
/// plan); `validation.syncSetupIncomplete` without one.
pub async fn portal_page<R: PaymentRelay, D: ConnAccess>(
    relay: &R,
    db: &D,
    flow: SyncPortalFlow,
) -> SyncResult<String> {
    let known = on_db(db, hosted::known_account)
        .await?
        .filter(|known| known.connected)
        .ok_or_else(|| refused(hosted::SETUP_INCOMPLETE))?;
    match relay.portal(&known.account, flow).await {
        Ok(url) => checked_page(url),
        Err(RelayError::AccountNotFound) => Err(refused(hosted::ACCOUNT_GONE)),
        Err(error) => Err(payment_error(error)),
    }
}

/// The payment provider's registrable domain: a payment or subscription page is opened only on it
/// or a subdomain of it (design §2.5). The one place the app names the provider.
pub const PAY_HOSTS: &[&str] = &["stripe.com"];

/// Whether `raw` may be opened as a payment or subscription page; see `checked_pay_page`.
pub fn pay_page_allowed(raw: &str) -> bool {
    checked_pay_page(raw).is_some()
}

/// The address to open for `raw`, or `None`. Refused before parsing when `raw` holds ASCII
/// whitespace or a control character (the parser would drop them silently, so what is opened would
/// differ from what was read); then the parsed address must be `https`, on the default port, free
/// of user info, with a host in `PAY_HOSTS` (or a subdomain); in a debug build also exactly the
/// origin of a loopback `MOONY_HOSTED_PAY_ORIGIN`. Parsed, never prefix-matched. The answer is the
/// parser's own serialisation: the address that was checked is the address that is opened.
pub fn checked_pay_page(raw: &str) -> Option<String> {
    checked_with(raw, feature::dev_pay_origin().as_deref())
}

/// A development origin counts only on a loopback host: never a name or an address that someone
/// else's machine could answer.
fn dev_origin_usable(origin: &str) -> bool {
    Url::parse(origin)
        .ok()
        .and_then(|url| url.host_str().map(str::to_owned))
        .is_some_and(|host| matches!(host.as_str(), "127.0.0.1" | "[::1]" | "localhost"))
}

fn checked_with(raw: &str, dev_origin: Option<&str>) -> Option<String> {
    if raw
        .chars()
        .any(|c| c.is_ascii_whitespace() || c.is_ascii_control())
    {
        return None;
    }
    let parsed = Url::parse(raw).ok()?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    let on_dev_origin = dev_origin
        .filter(|origin| dev_origin_usable(origin))
        .and_then(|origin| Url::parse(origin).ok())
        .is_some_and(|dev| parsed.origin() == dev.origin());
    let on_provider = parsed.host_str().is_some_and(|host| {
        PAY_HOSTS
            .iter()
            .any(|allowed| host == *allowed || host.ends_with(&format!(".{allowed}")))
    });
    let on_provider = parsed.scheme() == "https" && parsed.port().is_none() && on_provider;
    (on_dev_origin || on_provider).then(|| parsed.as_str().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed_with(url: &str, dev: Option<&str>) -> bool {
        checked_with(url, dev).is_some()
    }

    fn at(host_prefix: &str, rest: &str) -> String {
        format!("https://{host_prefix}{}{rest}", PAY_HOSTS[0])
    }

    #[test]
    fn a_payment_page_is_https_on_the_providers_domain_only() {
        for allowed in [
            at("checkout.", "/c/pay/cs_test_a1"),
            at("billing.", "/p/session/x"),
            at("", "/x"),
            at("CHECKOUT.", "/x"),
        ] {
            assert!(allowed_with(&allowed, None), "{allowed}");
        }
        let refused = [
            format!("http://checkout.{}/x", PAY_HOSTS[0]),
            format!("https://checkout.{}:8443/x", PAY_HOSTS[0]),
            format!("https://user@checkout.{}/x", PAY_HOSTS[0]),
            format!("https://user:pw@checkout.{}/x", PAY_HOSTS[0]),
            format!("https://{}.evil.example/x", PAY_HOSTS[0]),
            format!("https://checkout.{}.evil.example/x", PAY_HOSTS[0]),
            format!("https://evil{}/x", PAY_HOSTS[0]),
            format!("https://checkout.{}./x", PAY_HOSTS[0]),
            "https://127.0.0.1/x".to_string(),
            "https://[::1]/x".to_string(),
            "javascript:alert(1)".to_string(),
            "file:///etc/passwd".to_string(),
            "moony://open".to_string(),
            "not a url".to_string(),
            String::new(),
        ];
        for url in refused {
            assert!(!allowed_with(&url, None), "{url}");
        }
    }

    #[test]
    fn a_debug_origin_admits_exactly_that_origin() {
        let dev = Some("http://127.0.0.1:8789");
        assert!(allowed_with("http://127.0.0.1:8789/pay/x", dev));
        assert!(!allowed_with("http://127.0.0.1:8790/pay/x", dev));
        assert!(!allowed_with("http://localhost:8789/pay/x", dev));
        assert!(!allowed_with("http://user@127.0.0.1:8789/pay/x", dev));
        assert!(!allowed_with(
            "http://127.0.0.1:8789/pay/x",
            Some("not a url")
        ));
        assert!(!allowed_with("http://127.0.0.1:8789/pay/x", None));
        // The provider's pages stay allowed beside it.
        assert!(allowed_with(&at("checkout.", "/x"), dev));
    }

    fn checked(raw: &str) -> Option<String> {
        checked_with(raw, None)
    }

    #[test]
    fn the_address_opened_is_the_address_checked() {
        // Whitespace and control characters are refused before parsing: the parser would drop
        // them silently and the browser would be handed something else.
        for raw in [
            format!(" {}", at("checkout.", "/x")),
            format!("{}\n", at("checkout.", "/x")),
            format!("{}\t", at("checkout.", "/x")),
            at("check\tout.", "/x"),
            at("checkout.", "/x\ny"),
            format!("{}\u{7}", at("checkout.", "/x")),
            format!("{} ", at("checkout.", "/x")),
        ] {
            assert_eq!(checked(&raw), None, "{raw:?}");
        }
        // A backslash is a path separator to the parser for https; the host it reads is checked.
        let userinfo_trick = format!("https://{}\\@evil.example/", PAY_HOSTS[0]);
        let parsed = Url::parse(&userinfo_trick).expect("parses");
        assert_eq!(parsed.host_str(), Some(PAY_HOSTS[0]));
        assert_eq!(checked(&userinfo_trick).as_deref(), Some(parsed.as_str()));
        let reversed = format!("https://evil.example\\@{}/", PAY_HOSTS[0]);
        let parsed = Url::parse(&reversed).expect("parses");
        assert_eq!(parsed.host_str(), Some("evil.example"));
        assert_eq!(checked(&reversed), None);
        for raw in [&userinfo_trick, &reversed] {
            if let Some(opened) = checked(raw) {
                let host = Url::parse(&opened)
                    .expect("url")
                    .host_str()
                    .map(str::to_owned);
                assert_eq!(host.as_deref(), Some(PAY_HOSTS[0]));
            }
        }
    }

    #[test]
    fn the_returned_address_is_the_parsers_serialisation() {
        let upper = format!("HTTPS://checkout.{}/x", PAY_HOSTS[0]);
        let opened = checked(&upper).expect("allowed");
        assert_eq!(opened, format!("https://checkout.{}/x", PAY_HOSTS[0]));
        assert_eq!(opened, Url::parse(&upper).expect("url").as_str());
        let default_port = format!("https://checkout.{}:443/x", PAY_HOSTS[0]);
        assert_eq!(
            checked(&default_port).as_deref(),
            Some(format!("https://checkout.{}/x", PAY_HOSTS[0]).as_str())
        );
        assert!(pay_page_allowed(&upper));
        assert!(!pay_page_allowed(&format!(" {upper}")));
    }

    #[test]
    fn a_look_alike_host_is_refused() {
        for raw in [
            format!("https://xn--{}/x", PAY_HOSTS[0].replace('.', "-")),
            format!("https://xn--checkout-{}/x", PAY_HOSTS[0]),
            format!("https://checkout.xn--{}/x", PAY_HOSTS[0].replace('.', "-")),
            format!("https://x\u{0443}{}/x", PAY_HOSTS[0]),
        ] {
            assert_eq!(checked(&raw), None, "{raw}");
        }
    }

    #[test]
    fn a_debug_origin_counts_only_on_a_loopback_host() {
        assert!(dev_origin_usable("http://127.0.0.1:8789"));
        assert!(dev_origin_usable("http://localhost:8789"));
        assert!(dev_origin_usable("http://[::1]:8789"));
        for other in [
            "http://evil.example:8789",
            "https://evil.example",
            "http://192.168.1.2:8789",
            "http://127.0.0.1.evil.example:8789",
            "not a url",
        ] {
            assert!(!dev_origin_usable(other), "{other}");
            let page = format!("{}/pay/x", other.trim_end_matches('/'));
            assert_eq!(checked_with(&page, Some(other)), None, "{page}");
        }
        assert!(
            checked_with("http://127.0.0.1:8789/pay/x", Some("http://127.0.0.1:8789")).is_some()
        );
    }
}
