//! Moony cloud's plans and payments (cloud flows part 2, design §2, §4) against a `FakeRelay` that
//! plays the service: plans only while it sells them, a checkout on the account this profile
//! knows (a new person's account made and kept once), the portal for the connected account only,
//! and every address checked before it would open.

use super::hosted::finish;
use super::join::validation_key;
use super::setup::fresh;
use super::*;
use crate::models::sync::{
    InsertCheckout, SyncAccessPlan, SyncAccessSource, SyncAccessState, SyncBillingInterval,
    SyncPortalFlow,
};
use crate::services::sync::connection_code::{encode_connection_code, parse_connection_code};
use crate::services::sync::error::SyncResult;
use crate::services::sync::hosted;
use crate::services::sync::keys;
use crate::services::sync::payments::{
    self, checkout_page, hosted_plans, portal_page, ALREADY_SUBSCRIBED, PAY_PAGE_REFUSED,
    PLAN_UNKNOWN,
};
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::http::hosted_base_url;
use crate::services::sync::relay::{AccountBilling, PaymentRelay, PlanOffer, RelayError};
use crate::services::sync::setup::connect_own_server;

const OWN: &str = "https://relay.example.org";

fn offer(id: &str, bytes: u64, monthly: u64, yearly: u64, trial_days: u32) -> PlanOffer {
    PlanOffer {
        id: id.into(),
        bytes,
        monthly,
        yearly,
        currency: "EUR".into(),
        trial_days,
    }
}

fn on_sale() -> FakeRelay {
    let fake = FakeRelay::new();
    fake.set_hosted_payments(vec![
        offer("basic", 1_000_000, 100, 1000, 14),
        offer("plus", 5_000_000, 200, 2000, 14),
    ]);
    fake
}

fn key_of<T: std::fmt::Debug>(result: SyncResult<T>) -> String {
    let error = result.expect_err("refused");
    validation_key(&error)
        .map(str::to_string)
        .unwrap_or_else(|| match error.to_app_error() {
            crate::error::AppError::Validation(key) => key,
            other => panic!("not a validation error: {other:?}"),
        })
}

async fn connected(fake: &FakeRelay, device: &TestConn, account: &str, dir: &std::path::Path) {
    let code =
        parse_connection_code(&encode_connection_code(&hosted_base_url(), account)).expect("code");
    connect_own_server(fake, device, &code)
        .await
        .expect("connect");
    finish(fake, device, dir).await;
}

#[tokio::test]
async fn plans_are_offered_only_while_the_server_sells_them() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let none = hosted_plans(&fake).await.expect("plans");
    assert!(!none.checkout);
    assert!(none.plans.is_empty());
    assert!(
        !fake.calls().contains(&Route::Plans),
        "no plans asked without the feature"
    );

    fake.set_hosted_payments(vec![
        offer("basic", 1_000_000, 100, 1000, 14),
        offer("team", 9_000_000, 300, 3000, 0),
    ]);
    let sold = hosted_plans(&fake).await.expect("plans");
    assert!(sold.checkout);
    assert_eq!(sold.plans.len(), 2);
    assert_eq!(sold.plans[0].plan, SyncAccessPlan::Basic);
    assert_eq!(sold.plans[1].plan, SyncAccessPlan::Other);
    assert_eq!(sold.plans[1].plan_id, "team");
    assert_eq!(sold.plans[1].trial_days, 0);

    fake.set_hosted_payments(Vec::new());
    assert!(
        !hosted_plans(&fake).await.expect("plans").checkout,
        "nothing on sale is no offer"
    );

    let own = FakeRelay::new();
    assert!(!hosted_plans(&own).await.expect("own server").checkout);
}

#[tokio::test]
async fn a_new_person_gets_one_account_kept_for_the_next_try() {
    let fake = on_sale();
    let device = fresh();
    let at = hosted_base_url();
    let url = checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly)
        .await
        .expect("page");
    assert!(payments::pay_page_allowed(&url));
    let (stored_at, account) = keys::account(&device.lock())
        .expect("account")
        .expect("stored");
    assert_eq!(stored_at, at);
    checkout_page(&fake, &device, &at, "plus", SyncBillingInterval::Yearly)
        .await
        .expect("again");
    assert_eq!(
        fake.calls()
            .iter()
            .filter(|r| **r == Route::CreateAccount)
            .count(),
        1
    );
    assert_eq!(
        keys::account(&device.lock())
            .expect("account")
            .expect("stored")
            .1,
        account
    );
}

#[tokio::test]
async fn a_kept_account_pays_without_being_stored() {
    let fake = on_sale();
    let device = fresh();
    let account = fake.create_account().await.expect("account");
    hosted::keep_account(&device.lock(), &account).expect("kept");
    let made = |fake: &FakeRelay| {
        fake.calls()
            .iter()
            .filter(|r| **r == Route::CreateAccount)
            .count()
    };
    let before = made(&fake);
    checkout_page(
        &fake,
        &device,
        &hosted_base_url(),
        "basic",
        SyncBillingInterval::Monthly,
    )
    .await
    .expect("page");
    assert_eq!(made(&fake), before, "no second account made");
    assert_eq!(
        fake.calls()
            .iter()
            .filter(|r| **r == Route::Checkout)
            .count(),
        1,
        "the checkout was asked once, for the kept account (the fake knows no other)"
    );
    assert_eq!(keys::account(&device.lock()).expect("account"), None);
}

#[tokio::test]
async fn refusals_have_their_own_words() {
    let fake = on_sale();
    let device = fresh();
    let at = hosted_base_url();
    let account = fake.create_account().await.expect("account");
    hosted::keep_account(&device.lock(), &account).expect("kept");

    assert_eq!(
        key_of(checkout_page(&fake, &device, &at, "team", SyncBillingInterval::Monthly).await),
        PLAN_UNKNOWN
    );
    fake.fail_next(Route::Checkout, RelayError::CheckoutUnavailable);
    assert_eq!(
        key_of(checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly).await),
        "validation.syncCheckoutUnavailable"
    );
    fake.fail_next(Route::Checkout, RelayError::RateLimited);
    assert_eq!(
        key_of(checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly).await),
        hosted::VOUCHER_TOO_MANY
    );
    fake.fail_next(Route::Checkout, RelayError::Network("connect".into()));
    assert_eq!(
        key_of(checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly).await),
        "validation.syncRelayUnreachable"
    );

    fake.pay(
        &account,
        SyncAccessPlan::Basic,
        SyncBillingInterval::Monthly,
        false,
    );
    assert_eq!(
        key_of(checkout_page(&fake, &device, &at, "plus", SyncBillingInterval::Monthly).await),
        ALREADY_SUBSCRIBED
    );

    fake.set_checkout_base("https://evil.example/pay/");
    let other = fresh();
    assert_eq!(
        key_of(checkout_page(&fake, &other, &at, "basic", SyncBillingInterval::Monthly).await),
        PAY_PAGE_REFUSED
    );
}

#[tokio::test]
async fn a_gone_account_is_forgotten_while_sync_is_off() {
    let fake = on_sale();
    let device = fresh();
    hosted::keep_account(&device.lock(), "4999999999999999").expect("kept");
    assert_eq!(
        key_of(
            checkout_page(
                &fake,
                &device,
                &hosted_base_url(),
                "basic",
                SyncBillingInterval::Monthly
            )
            .await
        ),
        hosted::ACCOUNT_GONE
    );
    assert_eq!(hosted::known_account(&device.lock()).expect("known"), None);
}

#[tokio::test]
async fn a_first_checkout_that_fails_keeps_the_new_account_for_the_next_try() {
    let fake = on_sale();
    let device = fresh();
    let at = hosted_base_url();
    fake.fail_next(Route::Checkout, RelayError::CheckoutUnavailable);
    assert_eq!(
        key_of(checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly).await),
        "validation.syncCheckoutUnavailable"
    );
    let account = keys::account(&device.lock())
        .expect("account")
        .expect("stored")
        .1;
    checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly)
        .await
        .expect("second try");
    assert_eq!(
        fake.calls()
            .iter()
            .filter(|r| **r == Route::CreateAccount)
            .count(),
        1,
        "one account in total"
    );
    assert_eq!(
        keys::account(&device.lock())
            .expect("account")
            .expect("stored")
            .1,
        account
    );
}

#[tokio::test]
async fn a_gone_account_is_not_forgotten_while_sync_is_on() {
    let fake = on_sale();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(
        SyncAccessPlan::Basic,
        Some(chrono::Utc::now().timestamp() + 30 * 86_400),
    );
    connected(&fake, &device, &account, dir.path()).await;
    fake.remove_account(&account);
    assert_eq!(
        key_of(
            checkout_page(
                &fake,
                &device,
                &hosted_base_url(),
                "basic",
                SyncBillingInterval::Monthly
            )
            .await
        ),
        hosted::ACCOUNT_GONE
    );
    assert!(hosted::known_account(&device.lock())
        .expect("known")
        .is_some());
    assert!(crate::services::sync::state::load(&device.lock())
        .expect("state")
        .is_some_and(|sync| sync.enabled));
}

#[tokio::test]
async fn an_own_server_profile_cannot_buy_and_has_no_portal() {
    let own = FakeRelay::new();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let person = own.add_person();
    let code = parse_connection_code(&encode_connection_code(OWN, &person)).expect("code");
    connect_own_server(&own, &device, &code)
        .await
        .expect("connect");
    finish(&own, &device, dir.path()).await;
    let fake = on_sale();
    assert_eq!(
        key_of(
            checkout_page(
                &fake,
                &device,
                &hosted_base_url(),
                "basic",
                SyncBillingInterval::Monthly
            )
            .await
        ),
        "validation.syncSetupIncomplete"
    );
    assert_eq!(
        key_of(portal_page(&fake, &device, SyncPortalFlow::Manage).await),
        "validation.syncSetupIncomplete"
    );
    assert!(!fake.calls().contains(&Route::CreateAccount));
}

#[tokio::test]
async fn the_portal_opens_for_the_connected_paying_account() {
    let fake = on_sale();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(
        SyncAccessPlan::Basic,
        Some(chrono::Utc::now().timestamp() + 30 * 86_400),
    );
    connected(&fake, &device, &account, dir.path()).await;
    assert_eq!(
        key_of(portal_page(&fake, &device, SyncPortalFlow::Manage).await),
        "validation.syncHostedNoSubscription"
    );

    fake.pay(
        &account,
        SyncAccessPlan::Basic,
        SyncBillingInterval::Monthly,
        false,
    );
    let url = portal_page(&fake, &device, SyncPortalFlow::ChangePlan)
        .await
        .expect("portal");
    assert!(payments::pay_page_allowed(&url));

    fake.set_billing(
        &account,
        AccountBilling {
            source: SyncAccessSource::Paid,
            plan: Some(SyncAccessPlan::Basic),
            plan_id: Some("basic".into()),
            state: SyncAccessState::Ended,
            interval: Some(SyncBillingInterval::Monthly),
            renews_at: None,
            ends_at: Some(chrono::Utc::now().timestamp() - 86_400),
            retry_until: None,
            deletes_at: None,
        },
    );
    assert_eq!(
        key_of(portal_page(&fake, &device, SyncPortalFlow::ChangePlan).await),
        "validation.syncHostedNoSubscription"
    );
    portal_page(&fake, &device, SyncPortalFlow::Manage)
        .await
        .expect("manage still opens");

    fake.set_portal_base("http://evil.example/p/");
    assert_eq!(
        key_of(portal_page(&fake, &device, SyncPortalFlow::Manage).await),
        PAY_PAGE_REFUSED
    );
}

#[tokio::test]
async fn a_payment_lets_the_kept_account_continue_setup() {
    let fake = on_sale();
    let device = fresh();
    let at = hosted_base_url();
    checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly)
        .await
        .expect("page");
    let account = keys::account(&device.lock())
        .expect("account")
        .expect("stored")
        .1;
    assert_eq!(
        key_of(hosted::hosted_setup(&fake, &device, &at, None).await),
        hosted::NO_ACCESS
    );
    fake.pay(
        &account,
        SyncAccessPlan::Basic,
        SyncBillingInterval::Monthly,
        true,
    );
    let joined = hosted::hosted_setup(&fake, &device, &at, None)
        .await
        .expect("continued");
    assert_eq!(joined.account_number, account);
    let access = hosted::hosted_access(&fake, &device)
        .await
        .expect("access")
        .expect("some");
    assert_eq!(access.state, SyncAccessState::Trialing);
    assert_eq!(access.interval, Some(SyncBillingInterval::Monthly));
    assert!(access.renews_at.is_some());
}

#[test]
fn a_checkout_names_a_plan_id_the_server_could_list() {
    for good in ["basic", "plus", "team_2", "a-b"] {
        assert!(
            InsertCheckout {
                plan_id: good.into(),
                interval: SyncBillingInterval::Monthly
            }
            .validate()
            .is_ok(),
            "{good}"
        );
    }
    for bad in ["", "Basic", "a b", "x".repeat(33).as_str(), "plán"] {
        assert!(
            InsertCheckout {
                plan_id: bad.into(),
                interval: SyncBillingInterval::Yearly
            }
            .validate()
            .is_err(),
            "{bad}"
        );
    }
}

#[tokio::test]
async fn the_fake_refuses_payment_pages_while_payments_are_off() {
    let plain = FakeRelay::new();
    let hosted_without = FakeRelay::new();
    hosted_without.set_hosted();
    for fake in [&plain, &hosted_without] {
        let account = fake.create_account().await.expect("account");
        fake.pay(
            &account,
            SyncAccessPlan::Basic,
            SyncBillingInterval::Monthly,
            false,
        );
        assert_eq!(
            fake.checkout(&account, "basic", SyncBillingInterval::Monthly)
                .await,
            Err(RelayError::CheckoutUnavailable)
        );
        assert_eq!(
            fake.portal(&account, SyncPortalFlow::Manage).await,
            Err(RelayError::CheckoutUnavailable)
        );
        assert!(
            fake.calls().contains(&Route::Checkout),
            "the route is still recorded"
        );
        assert!(fake.calls().contains(&Route::Portal));
    }
}
