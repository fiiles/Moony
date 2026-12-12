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
