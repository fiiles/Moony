//! Moony cloud (cloud flows part 1, design §1 A–D) against a `FakeRelay` that plays it: a
//! connection code is checked and adopted, an account without access is refused with its reason,
//! turning sync off keeps the account.

use super::join::{validation_key, XorNative};
use super::setup::{fresh, printed_kit};
use super::*;
use crate::models::sync::SyncAccessPlan;
use crate::services::sync::connection_code::{
    encode_connection_code, parse_connection_code, ConnectionCode,
};
use crate::services::sync::error::SyncResult;
use crate::services::sync::hosted::{self, kept_account, known_account, KnownAccount};
use crate::services::sync::keys;
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::http::hosted_base_url;
use crate::services::sync::relay::Relay;
use crate::services::sync::server::check_server;
use crate::services::sync::setup::{
    connect_own_server, finish_setup, prepare_kit, turn_off_between_rounds,
};

const OWN: &str = "https://relay.example.org";

fn code_at(server: &str, account: &str) -> ConnectionCode {
    parse_connection_code(&encode_connection_code(server, account)).expect("code")
}

/// The `validation.*` key of a refusal made on this device.
fn key_of<T: std::fmt::Debug>(result: SyncResult<T>) -> String {
    let error = result.expect_err("refused");
    validation_key(&error)
        .unwrap_or_else(|| panic!("not a local validation error: {error:?}"))
        .to_string()
}

pub(super) async fn finish(relay: &FakeRelay, device: &TestConn, dir: &std::path::Path) {
    prepare_kit(&device.lock(), None, NOW).expect("kit");
    let kit = printed_kit(&device.lock());
    finish_setup(relay, device, "Laptop", &kit, dir, &XorNative, NOW)
        .await
        .expect("finish");
}

#[tokio::test]
async fn moony_cloud_passes_the_check_only_at_its_address() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let check = check_server(&fake, &at).await.expect("hosted");
    assert!(check.hosted);
    assert_eq!(check.address, at);
    assert_eq!(
        validation_key(&check_server(&fake, OWN).await.expect_err("not here")),
        Some("validation.syncServerNotOwn")
    );

    let own = FakeRelay::new();
    assert!(!check_server(&own, OWN).await.expect("own").hosted);
    assert_eq!(
        validation_key(&check_server(&own, &at).await.expect_err("not here")),
        Some("validation.syncServerNotOwn")
    );
}

#[tokio::test]
async fn a_moony_cloud_code_adopts_its_account() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(SyncAccessPlan::Plus, None);

    let adopted = connect_own_server(&fake, &device, &code_at(&at, &account))
        .await
        .expect("connect");
    assert_eq!(adopted.account_number, account);
    assert!(adopted.active);
    assert_eq!(fake.calls(), [Route::ServerInfo, Route::AccountStatus]);
    assert_eq!(
        keys::account(&device.lock()).expect("account"),
        Some((at.clone(), account.clone()))
    );
    finish(&fake, &device, dir.path()).await;
}

#[tokio::test]
async fn a_moony_cloud_account_that_may_not_write_is_refused_with_its_reason() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let device = fresh();
    let never = fake.create_account().await.expect("account");
    assert_eq!(
        key_of(connect_own_server(&fake, &device, &code_at(&at, &never)).await),
        hosted::NO_ACCESS
    );
    let ended = fake.add_given_account(SyncAccessPlan::Basic, None);
    fake.end_access(&ended, NOW - 60);
    assert_eq!(
        key_of(connect_own_server(&fake, &device, &code_at(&at, &ended)).await),
        hosted::ACCESS_ENDED
    );
    // Nothing is stored for sync, but the last refused account is kept for a voucher (ruling H4).
    assert_eq!(keys::account(&device.lock()).expect("account"), None);
    assert_eq!(kept_account(&device.lock()).expect("kept"), Some(ended));
}

#[tokio::test]
async fn turning_sync_off_keeps_a_moony_cloud_account_and_never_an_own_one() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    connect_own_server(&fake, &device, &code_at(&at, &account))
        .await
        .expect("connect");
    finish(&fake, &device, dir.path()).await;
    assert_eq!(
        known_account(&device.lock()).expect("known"),
        Some(KnownAccount {
            account: account.clone(),
            connected: true
        })
    );

    turn_off_between_rounds(&device, dir.path())
        .await
        .expect("off");
    assert_eq!(
        kept_account(&device.lock()).expect("kept"),
        Some(account.clone())
    );
    assert_eq!(
        known_account(&device.lock()).expect("known"),
        Some(KnownAccount {
            account,
            connected: false
        })
    );

    let own = FakeRelay::new();
    let other = fresh();
    let person = own.add_person();
    connect_own_server(&own, &other, &code_at(OWN, &person))
        .await
        .expect("own");
    finish(&own, &other, dir.path()).await;
    turn_off_between_rounds(&other, dir.path())
        .await
        .expect("off");
    assert_eq!(kept_account(&other.lock()).expect("kept"), None);
    assert_eq!(known_account(&other.lock()).expect("known"), None);
}

#[test]
fn the_kept_account_never_syncs() {
    assert!(!crate::services::sync::registry::APP_CONFIG_SYNCED_KEYS
        .contains(&hosted::KEPT_ACCOUNT_KEY));
}
