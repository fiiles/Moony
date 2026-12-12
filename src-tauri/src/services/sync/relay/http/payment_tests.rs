//! How `HttpRelay` speaks Moony cloud's payment routes (cloud flows part 2, design §3): the plans,
//! the checkout and the portal, and the `checkout` feature.

use super::tests::{json_answer, serve_once};
use super::*;
use crate::models::sync::{SyncBillingInterval, SyncPortalFlow};

const ACCOUNT: &str = "1234567890123456";

fn relay(base: &str) -> HttpRelay {
    HttpRelay::new(base).expect("relay")
}

#[tokio::test]
async fn the_plans_are_read_and_entries_outside_the_contract_left_out() {
    let body = r#"[
        {"id":"basic","bytes":1000000,"monthly":100,"yearly":1000,"currency":"EUR","trialDays":14},
        {"id":"plus","bytes":5000000,"monthly":200,"yearly":2000,"currency":"EUR"},
        {"id":"Bad Id","bytes":1,"monthly":1,"yearly":1,"currency":"EUR"},
        {"id":"zero","bytes":0,"monthly":1,"yearly":1,"currency":"EUR"},
        {"id":"cur","bytes":1,"monthly":1,"yearly":1,"currency":"eur"},
        {"id":"neg","bytes":1,"monthly":-1,"yearly":1,"currency":"EUR"},
        {"id":"trial","bytes":1,"monthly":1,"yearly":1,"currency":"EUR","trialDays":400},
        "not an object"
    ]"#;
    let (base, server) = serve_once(json_answer("200 OK", body));
    let plans = relay(&base).plans().await.expect("plans");
    assert_eq!(
        plans,
        vec![
            PlanOffer {
                id: "basic".into(),
                bytes: 1_000_000,
                monthly: 100,
                yearly: 1000,
                currency: "EUR".into(),
                trial_days: 14
            },
            PlanOffer {
                id: "plus".into(),
                bytes: 5_000_000,
                monthly: 200,
                yearly: 2000,
                currency: "EUR".into(),
                trial_days: 0
            },
        ]
    );
    let request = server.join().expect("server");
    assert_eq!(request.request_line(), "GET /v1/plans HTTP/1.1");
    assert_eq!(request.header("moony-account"), None);

    let (base, server) = serve_once(json_answer("200 OK", r#"{"plans":[]}"#));
    assert_eq!(
        relay(&base).plans().await.expect_err("not a list"),
        RelayError::Protocol("unexpected answer".into())
    );
    server.join().expect("server");
}

#[tokio::test]
async fn at_most_sixteen_plans_are_kept() {
    let entry = r#"{"id":"p","bytes":1,"monthly":1,"yearly":1,"currency":"EUR"}"#;
    let body = format!("[{}]", vec![entry; 20].join(","));
    let (base, server) = serve_once(json_answer("200 OK", &body));
    assert_eq!(relay(&base).plans().await.expect("plans").len(), MAX_PLANS);
    server.join().expect("server");
}

#[tokio::test]
async fn checkout_posts_the_plan_and_the_interval_and_returns_the_address_as_written() {
    // The address is checked by `payments::pay_page_allowed` before it opens, not here.
    let (base, server) = serve_once(json_answer(
        "200 OK",
        r#"{"url":"http://127.0.0.1:8789/pay/x"}"#,
    ));
    let url = relay(&base)
        .checkout(ACCOUNT, "plus", SyncBillingInterval::Yearly)
        .await
        .expect("checkout");
    assert_eq!(url, "http://127.0.0.1:8789/pay/x");
    let request = server.join().expect("server");
    assert_eq!(
        request.request_line(),
        "POST /v1/accounts/me/checkout HTTP/1.1"
    );
    assert_eq!(request.header("moony-account").as_deref(), Some(ACCOUNT));
    assert_eq!(request.header("authorization"), None);
    let body: serde_json::Value = serde_json::from_slice(&request.body).expect("json");
    assert_eq!(
        body,
        serde_json::json!({ "plan": "plus", "interval": "yearly" })
    );
}

#[tokio::test]
async fn portal_posts_the_flow() {
    for (flow, wire) in [
        (SyncPortalFlow::Manage, "manage"),
        (SyncPortalFlow::ChangePlan, "change_plan"),
    ] {
        let (base, server) =
            serve_once(json_answer("200 OK", r#"{"url":"https://example.org/p"}"#));
        relay(&base).portal(ACCOUNT, flow).await.expect("portal");
        let request = server.join().expect("server");
        assert_eq!(
            request.request_line(),
            "POST /v1/accounts/me/portal HTTP/1.1"
        );
        let body: serde_json::Value = serde_json::from_slice(&request.body).expect("json");
        assert_eq!(body, serde_json::json!({ "flow": wire }));
    }
}

#[tokio::test]
async fn the_payment_routes_name_their_refusals() {
    for (status, code, expected) in [
        (
            "502 Bad Gateway",
            "bad_gateway",
            RelayError::CheckoutUnavailable,
        ),
        (
            "503 Service Unavailable",
            "unavailable",
            RelayError::CheckoutUnavailable,
        ),
        (
            "409 Conflict",
            "already_subscribed",
            RelayError::AlreadySubscribed,
        ),
        (
            "409 Conflict",
            "no_subscription",
            RelayError::NoSubscription,
        ),
        (
            "404 Not Found",
            "account_not_found",
            RelayError::AccountNotFound,
        ),
        (
            "400 Bad Request",
            "invalid_plan",
            RelayError::BadRequest("invalid_plan".into()),
        ),
        (
            "429 Too Many Requests",
            "rate_limited",
            RelayError::RateLimited,
        ),
    ] {
        let body = format!(r#"{{"error":"{code}"}}"#);
        let (base, server) = serve_once(json_answer(status, &body));
        let error = relay(&base)
            .checkout(ACCOUNT, "basic", SyncBillingInterval::Monthly)
            .await
            .expect_err(status);
        assert_eq!(error, expected, "{status} {code}");
        server.join().expect("server");
        let (base, server) = serve_once(json_answer(status, &body));
        let error = relay(&base)
            .portal(ACCOUNT, SyncPortalFlow::Manage)
            .await
            .expect_err(status);
        assert_eq!(error, expected, "portal {status} {code}");
        server.join().expect("server");
    }
    for body in [
        r#"{"url":""}"#.to_string(),
        format!(r#"{{"url":"{}"}}"#, "a".repeat(2049)),
        r#"{}"#.to_string(),
    ] {
        let (base, server) = serve_once(json_answer("200 OK", &body));
        assert!(matches!(
            relay(&base)
                .checkout(ACCOUNT, "basic", SyncBillingInterval::Monthly)
                .await,
            Err(RelayError::Protocol(_))
        ));
        server.join().expect("server");
    }
}

#[tokio::test]
async fn the_checkout_feature_is_read_from_the_server_answer() {
    for (features, expected) in [
        (r#"["usage","billing","vouchers","checkout"]"#, true),
        (r#"["usage","billing","vouchers"]"#, false),
        ("null", false),
    ] {
        let body = format!(
            r#"{{"name":"moony-sync","version":"1.1.0","protocol":3,"mode":"cloud","features":{features}}}"#
        );
        let (base, server) = serve_once(json_answer("200 OK", &body));
        assert_eq!(
            relay(&base).server_info().await.expect("info").checkout,
            expected,
            "{features}"
        );
        server.join().expect("server");
    }
}

fn plan_json(id: &str, bytes: &str, monthly: &str, currency: &str, trial: Option<&str>) -> String {
    let trial = trial.map_or(String::new(), |t| format!(r#","trialDays":{t}"#));
    format!(
        r#"{{"id":{id},"bytes":{bytes},"monthly":{monthly},"yearly":1,"currency":{currency}{trial}}}"#
    )
}

async fn kept_ids(entries: &[String]) -> Vec<String> {
    let body = format!("[{}]", entries.join(","));
    let (base, server) = serve_once(json_answer("200 OK", &body));
    let plans = relay(&base).plans().await.expect("plans");
    server.join().expect("server");
    plans.into_iter().map(|plan| plan.id).collect()
}

#[tokio::test]
async fn each_field_of_a_plan_is_read_strictly_and_one_bad_entry_drops_only_itself() {
    let eur = r#""EUR""#;
    let id = |text: &str| format!("\"{text}\"");
    let mut entries = Vec::new();
    // trialDays: null, 366 are kept; -1, 1.5, "x", 367 are not.
    for (name, trial) in [
        ("t-null", "null"),
        ("t-neg", "-1"),
        ("t-frac", "1.5"),
        ("t-str", r#""x""#),
        ("t-max", "366"),
        ("t-over", "367"),
    ] {
        entries.push(plan_json(&id(name), "1", "1", eur, Some(trial)));
    }
    // ids
    for text in [
        "".to_string(),
        "a".repeat(32),
        "a".repeat(33),
        "Upper".to_string(),
        "pl\u{e1}n".to_string(),
    ] {
        entries.push(plan_json(&id(&text), "1", "1", eur, None));
    }
    // currencies, amounts
    entries.push(plan_json(&id("c-two"), "1", "1", r#""EU""#, None));
    entries.push(plan_json(&id("c-four"), "1", "1", r#""EURO""#, None));
    entries.push(plan_json(&id("m-text"), "1", r#""12""#, eur, None));
    // JavaScript's largest safe integer is kept, one more is not (bytes and amounts)
    entries.push(plan_json(
        &id("safe"),
        "9007199254740991",
        "9007199254740991",
        eur,
        None,
    ));
    entries.push(plan_json(&id("b-big"), "9007199254740992", "1", eur, None));
    entries.push(plan_json(&id("m-big"), "1", "9007199254740992", eur, None));
    entries.push(
        r#"{"id":"y-big","bytes":1,"monthly":1,"yearly":9007199254740992,"currency":"EUR"}"#
            .to_string(),
    );
    let kept = kept_ids(&entries).await;
    assert_eq!(
        kept,
        vec![
            "t-null".to_string(),
            "t-max".to_string(),
            "a".repeat(32),
            "safe".to_string()
        ]
    );
}

#[tokio::test]
async fn sixteen_valid_plans_are_kept_when_invalid_ones_come_first() {
    let mut entries: Vec<String> = (0..5)
        .map(|n| plan_json(&format!("\"Bad{n}\""), "1", "1", r#""EUR""#, None))
        .collect();
    entries.extend((0..16).map(|n| plan_json(&format!("\"ok{n}\""), "1", "1", r#""EUR""#, None)));
    entries.push(plan_json(r#""late""#, "1", "1", r#""EUR""#, None));
    let kept = kept_ids(&entries).await;
    assert_eq!(kept.len(), 16);
    assert_eq!(kept[0], "ok0");
    assert_eq!(kept[15], "ok15");
}

#[tokio::test]
async fn too_many_requests_for_the_plans_is_rate_limited() {
    let (base, server) = serve_once(json_answer(
        "429 Too Many Requests",
        r#"{"error":"rate_limited"}"#,
    ));
    assert_eq!(
        relay(&base).plans().await.expect_err("limited"),
        RelayError::RateLimited
    );
    server.join().expect("server");
}

#[tokio::test]
async fn a_pay_page_address_of_the_maximum_length_is_kept_and_one_more_is_refused_unspoken() {
    let exact = format!("https://example.org/{}", "a".repeat(MAX_PAY_URL_CHARS - 20));
    assert_eq!(exact.chars().count(), MAX_PAY_URL_CHARS);
    let (base, server) = serve_once(json_answer("200 OK", &format!(r#"{{"url":"{exact}"}}"#)));
    let url = relay(&base)
        .checkout(ACCOUNT, "basic", SyncBillingInterval::Monthly)
        .await
        .expect("kept");
    assert_eq!(url, exact);
    server.join().expect("server");

    let longer = format!("{exact}a");
    let (base, server) = serve_once(json_answer("200 OK", &format!(r#"{{"url":"{longer}"}}"#)));
    let error = relay(&base)
        .portal(ACCOUNT, SyncPortalFlow::Manage)
        .await
        .expect_err("too long");
    assert!(matches!(error, RelayError::Protocol(_)));
    assert!(!format!("{error:?} {error}").contains("example.org"));
    server.join().expect("server");
}
