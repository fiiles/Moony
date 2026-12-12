//! How `HttpRelay` reads Moony cloud (cloud flows part 1, design §3): the `billing` of the account
//! answer, redeeming a voucher and deleting one's own account.

use super::tests::{answer, json_answer, serve_once};
use super::*;
use crate::models::sync::{SyncAccessPlan, SyncAccessSource, SyncAccessState, SyncBillingInterval};

const ACCOUNT: &str = "1234567890123456";
const VAULT_ID: &str = "AAECAwQFBgcICQoLDA0ODw";
const TOKEN: &str = "dG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9";

fn relay(base: &str) -> HttpRelay {
    HttpRelay::new(base).expect("relay")
}

fn auth() -> VaultAuth {
    VaultAuth {
        vault_id: VAULT_ID.into(),
        token: Zeroizing::new(TOKEN.into()),
    }
}

fn billing(
    source: SyncAccessSource,
    plan: Option<(SyncAccessPlan, &str)>,
    state: SyncAccessState,
    ends_at: Option<i64>,
    deletes_at: Option<i64>,
) -> AccountBilling {
    AccountBilling {
        source,
        plan: plan.map(|(plan, _)| plan),
        plan_id: plan.map(|(_, id)| id.to_string()),
        state,
        interval: None,
        renews_at: None,
        ends_at,
        retry_until: None,
        deletes_at,
    }
}

#[tokio::test]
async fn account_status_reads_the_billing_and_ignores_a_broken_one() {
    use SyncAccessPlan as P;
    use SyncAccessSource as S;
    use SyncAccessState as St;
    let cases = [
        (
            r#","billing":{"source":"gift","plan":"plus","interval":null,"state":"active","renewsAt":null,"endsAt":1800000000,"retryUntil":null,"deletesAt":null}"#,
            Some(billing(
                S::Gift,
                Some((P::Plus, "plus")),
                St::Active,
                Some(1_800_000_000),
                None,
            )),
        ),
        (
            r#","billing":{"source":"none","plan":null,"state":"none","endsAt":null,"deletesAt":null}"#,
            Some(billing(S::None, None, St::None, None, None)),
        ),
        (
            r#","billing":{"source":"elsewhere","plan":"basic","state":"canceling","endsAt":1800000000,"deletesAt":null}"#,
            Some(billing(
                S::Paid,
                Some((P::Basic, "basic")),
                St::Canceling,
                Some(1_800_000_000),
                None,
            )),
        ),
        (
            r#","billing":{"source":"gift","plan":"huge","state":"ended","endsAt":1700000000,"deletesAt":1707776000}"#,
            Some(billing(
                S::Gift,
                Some((P::Other, "huge")),
                St::Ended,
                Some(1_700_000_000),
                Some(1_707_776_000),
            )),
        ),
        ("", None),
        (
            r#","billing":{"source":"gift","plan":"plus","state":"paused","endsAt":null}"#,
            None,
        ),
        (
            r#","billing":{"source":"gift","plan":"plus","state":"active","endsAt":-5}"#,
            None,
        ),
        (
            r#","billing":{"source":"gift","plan":7,"state":"active"}"#,
            None,
        ),
        (
            r#","billing":{"source":7,"plan":"plus","state":"active"}"#,
            None,
        ),
        (r#","billing":"lots""#, None),
    ];
    for (field, expected) in cases {
        let (base, server) = serve_once(json_answer(
            "200 OK",
            &format!(r#"{{"paidUntil":1800000000,"active":true,"vaults":1{field}}}"#),
        ));
        let status = relay(&base).account_status(ACCOUNT).await.expect("status");
        assert_eq!(status.billing, expected, "{field}");
        server.join().expect("server");
    }
}

#[tokio::test]
async fn the_whole_billing_is_read_and_an_unknown_interval_only_loses_the_interval() {
    use SyncAccessPlan as P;
    use SyncAccessSource as S;
    use SyncAccessState as St;
    let full = |state: &str, interval: &str| {
        format!(
            r#","billing":{{"source":"card","plan":"basic","interval":{interval},"state":"{state}","renewsAt":1800000000,"endsAt":1810000000,"retryUntil":1805000000,"deletesAt":null}}"#
        )
    };
    for (state, expected) in [
        ("trialing", St::Trialing),
        ("active", St::Active),
        ("past_due", St::PastDue),
        ("canceling", St::Canceling),
        ("ended", St::Ended),
    ] {
        let (base, server) = serve_once(json_answer(
            "200 OK",
            &format!(
                r#"{{"paidUntil":1800000000,"active":true,"vaults":1{}}}"#,
                full(state, r#""yearly""#)
            ),
        ));
        let billing = relay(&base)
            .account_status(ACCOUNT)
            .await
            .expect("status")
            .billing
            .expect("billing");
        assert_eq!(billing.source, S::Paid, "{state}");
        assert_eq!(billing.plan, Some(P::Basic), "{state}");
        assert_eq!(billing.state, expected, "{state}");
        assert_eq!(
            billing.interval,
            Some(SyncBillingInterval::Yearly),
            "{state}"
        );
        assert_eq!(billing.renews_at, Some(1_800_000_000), "{state}");
        assert_eq!(billing.retry_until, Some(1_805_000_000), "{state}");
        assert_eq!(billing.ends_at, Some(1_810_000_000), "{state}");
        server.join().expect("server");
    }
    // A period this app does not know: no interval, the rest stays readable.
    let (base, server) = serve_once(json_answer(
        "200 OK",
        &format!(
            r#"{{"paidUntil":1800000000,"active":true,"vaults":1{}}}"#,
            full("active", r#""weekly""#)
        ),
    ));
    let billing = relay(&base)
        .account_status(ACCOUNT)
        .await
        .expect("status")
        .billing
        .expect("billing");
    assert_eq!(billing.interval, None);
    assert_eq!(billing.state, St::Active);
    server.join().expect("server");
    // A renewal that is not a time makes the billing unreadable, as an end does (part 1).
    let (base, server) = serve_once(json_answer(
        "200 OK",
        r#"{"paidUntil":1800000000,"active":true,"vaults":1,"billing":{"source":"card","plan":"basic","state":"active","renewsAt":"soon","endsAt":null,"deletesAt":null}}"#,
    ));
    assert_eq!(
        relay(&base)
            .account_status(ACCOUNT)
            .await
            .expect("status")
            .billing,
        None
    );
    server.join().expect("server");
}

#[tokio::test]
async fn a_voucher_is_redeemed_on_the_account() {
    let (base, server) = serve_once(json_answer(
        "200 OK",
        r#"{"paidUntil":1800000000,"active":true,"vaults":0,"billing":{"source":"gift","plan":"basic","state":"active","endsAt":1800000000,"deletesAt":null}}"#,
    ));
    let status = relay(&base)
        .redeem_voucher(ACCOUNT, "moony-ab23-cd45")
        .await
        .expect("redeemed");
    assert!(status.active);
    assert_eq!(
        status.billing.map(|b| b.state),
        Some(SyncAccessState::Active)
    );
    let request = server.join().expect("server");
    assert_eq!(
        request.request_line(),
        "POST /v1/accounts/me/redeem HTTP/1.1"
    );
    assert_eq!(request.header("moony-account").as_deref(), Some(ACCOUNT));
    let body: serde_json::Value = serde_json::from_slice(&request.body).expect("json");
    assert_eq!(body, serde_json::json!({ "code": "moony-ab23-cd45" }));
}

#[tokio::test]
async fn a_refused_voucher_names_why() {
    for (status, code, expected) in [
        (
            "404 Not Found",
            "voucher_not_found",
            RelayError::VoucherNotFound,
        ),
        ("410 Gone", "voucher_spent", RelayError::VoucherSpent),
        (
            "409 Conflict",
            "already_subscribed",
            RelayError::AlreadySubscribed,
        ),
        (
            "404 Not Found",
            "account_not_found",
            RelayError::AccountNotFound,
        ),
        (
            "429 Too Many Requests",
            "rate_limited",
            RelayError::RateLimited,
        ),
    ] {
        let (base, server) = serve_once(json_answer(status, &format!(r#"{{"error":"{code}"}}"#)));
        let error = relay(&base)
            .redeem_voucher(ACCOUNT, "MOONY-AB23-CD45")
            .await
            .expect_err("refused");
        assert_eq!(error, expected, "{code}");
        server.join().expect("server");
    }
}

#[tokio::test]
async fn deleting_the_account_sends_the_account_and_the_profiles_token() {
    let (base, server) = serve_once(answer("204 No Content", &[], b""));
    relay(&base)
        .delete_account(ACCOUNT, &auth())
        .await
        .expect("deleted");
    let request = server.join().expect("server");
    assert_eq!(request.request_line(), "DELETE /v1/accounts/me HTTP/1.1");
    assert_eq!(request.header("moony-account").as_deref(), Some(ACCOUNT));
    assert!(request
        .header("authorization")
        .is_some_and(|value| value.starts_with("Bearer ")));
}

#[tokio::test]
async fn a_refused_deletion_names_why() {
    for (status, code, expected) in [
        ("401 Unauthorized", "unauthorized", RelayError::Unauthorized),
        (
            "403 Forbidden",
            "managed_by_operator",
            RelayError::ManagedByOperator,
        ),
        (
            "409 Conflict",
            "other_profiles_exist",
            RelayError::OtherProfilesExist,
        ),
        (
            "404 Not Found",
            "account_not_found",
            RelayError::AccountNotFound,
        ),
    ] {
        let (base, server) = serve_once(json_answer(status, &format!(r#"{{"error":"{code}"}}"#)));
        let error = relay(&base)
            .delete_account(ACCOUNT, &auth())
            .await
            .expect_err("refused");
        assert_eq!(error, expected, "{code}");
        server.join().expect("server");
    }
}
