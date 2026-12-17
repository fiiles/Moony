//! Moony cloud (cloud flows part 1, design §1 A–D) against a `FakeRelay` that plays it: a
//! connection code is checked and adopted, an account without access is refused with its reason,
//! turning sync off keeps the account.

use super::join::{validation_key, XorNative};
use super::setup::{enabled, fresh, printed_kit};
use super::*;
use crate::models::sync::{SyncAccessPlan, SyncAccessSource, SyncAccessState, SyncHostedAccess};
use crate::services::sync::connection_code::{
    encode_connection_code, parse_connection_code, ConnectionCode,
};
use crate::services::sync::error::{SyncError, SyncResult};
use crate::services::sync::hosted::{
    self, delete_account, hosted_access, hosted_setup, kept_account, known_account, redeem,
    KnownAccount,
};
use crate::services::sync::keys;
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::http::hosted_base_url;
use crate::services::sync::relay::{Relay, RelayError, ServerInfo, ServerMode};
use crate::services::sync::server::check_server;
use crate::services::sync::setup::{
    connect_own_server, finish_setup, prepare_kit, turn_off_between_rounds,
};

const OWN: &str = "https://relay.example.org";

fn code_at(server: &str, account: &str) -> ConnectionCode {
    parse_connection_code(&encode_connection_code(server, account)).expect("code")
}

/// The `validation.*` key a refusal reaches the person with, whether this device or the server
/// made it.
fn app_key(error: &SyncError) -> String {
    match error.to_app_error() {
        crate::error::AppError::Validation(key) => key,
        other => panic!("not a validation error: {other:?}"),
    }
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

const VOUCHER: &str = "MOONY-AB23-CD45";

fn kept_row(device: &TestConn, account: &str) {
    device
        .lock()
        .execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params![hosted::KEPT_ACCOUNT_KEY, account],
        )
        .expect("kept");
}

#[tokio::test]
async fn a_voucher_is_a_way_in_and_a_mistyped_one_keeps_the_new_account() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    fake.add_voucher(VOUCHER, SyncAccessPlan::Basic, 30);
    let at = hosted_base_url();
    let device = fresh();

    let unknown = hosted_setup(&fake, &device, &at, Some("MOONY-ZZZZ-ZZZZ"))
        .await
        .expect_err("unknown voucher");
    assert_eq!(app_key(&unknown), "validation.syncVoucherNotFound");
    let stored = keys::account(&device.lock())
        .expect("account")
        .expect("stored");
    assert_eq!(stored.0, at);

    let account = hosted_setup(&fake, &device, &at, Some(VOUCHER))
        .await
        .expect("redeemed");
    assert_eq!(
        account.account_number, stored.1,
        "the same account, not a second one"
    );
    assert!(account.active);
    assert_eq!(
        fake.calls()
            .iter()
            .filter(|route| **route == Route::CreateAccount)
            .count(),
        1
    );
}

#[tokio::test]
async fn without_a_voucher_setup_continues_with_the_kept_account_only() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let device = fresh();
    assert_eq!(
        key_of(hosted_setup(&fake, &device, &at, None).await),
        hosted::NO_ACCESS
    );

    let account = fake.add_given_account(SyncAccessPlan::Plus, None);
    kept_row(&device, &account);
    let again = hosted_setup(&fake, &device, &at, None)
        .await
        .expect("continued");
    assert_eq!(again.account_number, account);
    assert!(!fake.calls().contains(&Route::CreateAccount));

    fake.end_access(&account, NOW - 60);
    assert_eq!(
        key_of(hosted_setup(&fake, &device, &at, None).await),
        hosted::ACCESS_ENDED
    );
}

#[tokio::test]
async fn an_account_the_server_forgot_is_forgotten_here() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let device = fresh();
    kept_row(&device, "4999999999999999");
    assert_eq!(hosted_access(&fake, &device).await.expect("access"), None);
    assert_eq!(kept_account(&device.lock()).expect("kept"), None);

    kept_row(&device, "4999999999999999");
    assert_eq!(
        key_of(hosted_setup(&fake, &device, &at, None).await),
        hosted::ACCOUNT_GONE
    );
    assert_eq!(known_account(&device.lock()).expect("known"), None);
    assert_eq!(keys::account(&device.lock()).expect("account"), None);
}

#[tokio::test]
async fn the_access_answer_has_the_plan_its_size_and_its_dates() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let end = chrono::Utc::now().timestamp() + 400 * 86_400;
    let account = fake.add_given_account(SyncAccessPlan::Plus, Some(end));
    fake.set_person_quota(&account, Some(5_368_709_120));
    connect_own_server(&fake, &device, &code_at(&at, &account))
        .await
        .expect("connect");
    finish(&fake, &device, dir.path()).await;

    let access = hosted_access(&fake, &device)
        .await
        .expect("access")
        .expect("some");
    assert_eq!(
        access,
        SyncHostedAccess {
            connected: true,
            source: SyncAccessSource::Gift,
            plan: Some(SyncAccessPlan::Plus),
            plan_id: Some("plus".into()),
            state: SyncAccessState::Active,
            ends_at: Some(end),
            deletes_at: None,
            interval: None,
            renews_at: None,
            retry_until: None,
            quota_bytes: Some(5_368_709_120),
        }
    );
    assert!(access.plan_id.is_some(), "the plan id travels as text");

    // An own server has no access row.
    let own = FakeRelay::new();
    let other = fresh();
    let person = own.add_person();
    connect_own_server(&own, &other, &code_at(OWN, &person))
        .await
        .expect("own");
    assert_eq!(hosted_access(&own, &other).await.expect("access"), None);
}

#[tokio::test]
async fn a_voucher_extends_the_connected_account() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let end = chrono::Utc::now().timestamp() + 5 * 86_400;
    let account = fake.add_given_account(SyncAccessPlan::Basic, Some(end));
    connect_own_server(&fake, &device, &code_at(&at, &account))
        .await
        .expect("connect");
    finish(&fake, &device, dir.path()).await;
    fake.add_voucher(VOUCHER, SyncAccessPlan::Basic, 30);

    let access = redeem(&fake, &device, VOUCHER).await.expect("redeemed");
    assert!(access.connected);
    assert_eq!(access.ends_at, Some(end + 30 * 86_400));

    fake.fail_next(Route::RedeemVoucher, RelayError::RateLimited);
    assert_eq!(
        key_of(redeem(&fake, &device, VOUCHER).await),
        hosted::VOUCHER_TOO_MANY
    );
}

#[tokio::test]
async fn a_voucher_needs_a_connected_account() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    assert_eq!(
        key_of(redeem(&fake, &device, VOUCHER).await),
        "validation.syncSetupIncomplete"
    );
    assert_eq!(fake.calls(), []);
}

fn auth(id: char, token: char) -> keys::VaultAuth {
    keys::VaultAuth {
        vault_id: id.to_string().repeat(22),
        token: zeroize::Zeroizing::new(token.to_string().repeat(43)),
    }
}

#[tokio::test]
async fn deleting_the_account_turns_sync_off_and_forgets_it() {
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

    fake.set_self_delete(false);
    let refused = delete_account(&fake, &device, dir.path())
        .await
        .expect_err("managed");
    assert_eq!(app_key(&refused), "validation.syncHostedDeleteManaged");
    assert!(enabled(&device.lock()), "nothing changed here");
    assert!(fake.has_account(&account));

    fake.set_self_delete(true);
    delete_account(&fake, &device, dir.path())
        .await
        .expect("deleted");
    assert!(!fake.has_account(&account));
    assert!(!enabled(&device.lock()));
    assert_eq!(known_account(&device.lock()).expect("known"), None);
    assert_eq!(kept_account(&device.lock()).expect("kept"), None);
    assert_eq!(keys::account(&device.lock()).expect("account"), None);

    // The server forgot the account meanwhile: counts as deleted.
    let again = fresh();
    let second = fake.add_given_account(SyncAccessPlan::Basic, None);
    connect_own_server(&fake, &again, &code_at(&at, &second))
        .await
        .expect("connect");
    finish(&fake, &again, dir.path()).await;
    fake.fail_next(Route::DeleteAccount, RelayError::AccountNotFound);
    delete_account(&fake, &again, dir.path())
        .await
        .expect("gone counts");
    assert!(!enabled(&again.lock()));
}

#[tokio::test]
async fn deleting_with_other_profiles_is_refused_and_changes_nothing() {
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
    fake.set_vault_limit(5);
    fake.create_vault(&account, &auth('Q', 'R'))
        .await
        .expect("a second profile");

    let refused = delete_account(&fake, &device, dir.path())
        .await
        .expect_err("other profiles");
    assert_eq!(
        app_key(&refused),
        "validation.syncHostedDeleteOtherProfiles"
    );
    assert!(enabled(&device.lock()));
    assert!(fake.has_account(&account));
}

#[tokio::test]
async fn a_wrong_token_is_refused_and_an_account_without_a_profile_goes_when_it_has_no_access() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    fake.create_vault(&account, &auth('A', 'B'))
        .await
        .expect("vault");
    assert!(matches!(
        fake.delete_account(&account, &auth('A', 'C')).await,
        Err(RelayError::Unauthorized)
    ));
    assert!(fake.has_account(&account));

    // No profile: refused while access runs, deleted once it has none.
    let bare = fake.add_given_account(SyncAccessPlan::Basic, None);
    assert!(matches!(
        fake.delete_account(&bare, &auth('A', 'B')).await,
        Err(RelayError::Unauthorized)
    ));
    fake.end_access(&bare, NOW - 60);
    fake.delete_account(&bare, &auth('A', 'B'))
        .await
        .expect("deleted");
    assert!(!fake.has_account(&bare));
    let never = fake.create_account().await.expect("account");
    fake.delete_account(&never, &auth('A', 'B'))
        .await
        .expect("deleted");
    assert!(!fake.has_account(&never));
}

#[tokio::test]
async fn access_not_yet_applied_is_not_ready_and_an_own_servers_block_keeps_nothing() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let device = fresh();
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    fake.set_paid(&account, false);
    assert_eq!(
        key_of(connect_own_server(&fake, &device, &code_at(&at, &account)).await),
        hosted::NOT_READY
    );

    let own = FakeRelay::new();
    let other = fresh();
    let person = own.add_person();
    own.set_paid(&person, false);
    assert_eq!(
        key_of(connect_own_server(&own, &other, &code_at(OWN, &person)).await),
        "validation.syncAccountBlocked"
    );
    assert_eq!(kept_account(&other.lock()).expect("kept"), None);
    assert_eq!(keys::account(&other.lock()).expect("account"), None);
}

#[tokio::test]
async fn adopting_an_own_server_forgets_a_kept_moony_cloud_account() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let kept = fake.add_given_account(SyncAccessPlan::Basic, None);
    kept_row(&device, &kept);

    let own = FakeRelay::new();
    let person = own.add_person();
    connect_own_server(&own, &device, &code_at(OWN, &person))
        .await
        .expect("own");
    assert_eq!(kept_account(&device.lock()).expect("kept"), None);
    finish(&own, &device, dir.path()).await;
    turn_off_between_rounds(&device, dir.path())
        .await
        .expect("off");
    assert_eq!(known_account(&device.lock()).expect("known"), None);
}

#[tokio::test]
async fn a_refusal_while_sync_is_on_keeps_nothing() {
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
    fake.end_access(&account, NOW - 60);
    assert_eq!(
        key_of(connect_own_server(&fake, &device, &code_at(&at, &account)).await),
        hosted::ACCESS_ENDED
    );
    assert_eq!(kept_account(&device.lock()).expect("kept"), None);

    // The database step itself re-checks that sync is off.
    hosted::keep_account_while_off(&device.lock(), &account).expect("step");
    assert_eq!(kept_account(&device.lock()).expect("kept"), None);
    turn_off_between_rounds(&device, dir.path())
        .await
        .expect("off");
    forget_hosted(&device);
    hosted::keep_account_while_off(&device.lock(), &account).expect("step");
    assert_eq!(kept_account(&device.lock()).expect("kept"), Some(account));
}

fn forget_hosted(device: &TestConn) {
    hosted::forget_account(&device.lock()).expect("forget");
}

#[tokio::test]
async fn an_invalid_voucher_makes_no_relay_call_and_no_account() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let at = hosted_base_url();
    let device = fresh();
    for bad in ["", "   ", "MOONY-AB23-CD45!"] {
        assert_eq!(
            key_of(hosted_setup(&fake, &device, &at, Some(bad)).await),
            "validation.syncVoucherInvalid"
        );
    }
    assert_eq!(fake.calls(), []);
    assert_eq!(keys::account(&device.lock()).expect("account"), None);

    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    connect_own_server(&fake, &device, &code_at(&at, &account))
        .await
        .expect("connect");
    finish(&fake, &device, dir.path()).await;
    let before = fake.calls().len();
    assert_eq!(
        key_of(redeem(&fake, &device, "  ").await),
        "validation.syncVoucherInvalid"
    );
    assert_eq!(fake.calls().len(), before);
}

#[tokio::test]
async fn storing_the_account_for_setup_re_checks_that_sync_is_off() {
    let at = hosted_base_url();
    let device = fresh();
    hosted::store_account_while_off(&device.lock(), &at, "1234567890123456").expect("off");
    assert!(keys::account(&device.lock()).expect("account").is_some());

    let fake = FakeRelay::new();
    fake.set_hosted();
    let on = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    connect_own_server(&fake, &on, &code_at(&at, &account))
        .await
        .expect("connect");
    finish(&fake, &on, dir.path()).await;
    let error = hosted::store_account_while_off(&on.lock(), &at, "6543210987654321")
        .expect_err("sync is on");
    assert!(matches!(
        error,
        crate::error::AppError::Validation(ref key) if key == "validation.syncAlreadyEnabled"
    ));
    assert_eq!(
        keys::account(&on.lock()).expect("account").expect("kept").1,
        account,
        "nothing was stored"
    );
}

#[test]
fn an_end_of_zero_or_less_is_no_end() {
    let status = |ends_at, deletes_at| crate::services::sync::relay::AccountStatus {
        paid_until: None,
        active: true,
        vaults: 1,
        usage: None,
        billing: Some(crate::services::sync::relay::AccountBilling {
            source: SyncAccessSource::Gift,
            plan: Some(SyncAccessPlan::Basic),
            plan_id: Some("basic".into()),
            state: SyncAccessState::Active,
            interval: None,
            renews_at: None,
            ends_at,
            retry_until: None,
            deletes_at,
        }),
    };
    let access = hosted::access_of(&status(Some(0), Some(-5)), true).expect("some");
    assert_eq!((access.ends_at, access.deletes_at), (None, None));
    let access = hosted::access_of(&status(Some(1_800_000_000), None), true).expect("some");
    assert_eq!(access.ends_at, Some(1_800_000_000));
}

#[tokio::test]
async fn an_unknown_server_mode_is_refused_at_an_own_address_and_at_the_hosted_one() {
    let fake = FakeRelay::new();
    fake.set_server_info(Some(ServerInfo {
        version: "9.9.9".into(),
        protocol: 3,
        mode: ServerMode::Other,
        blobs: true,
        kit: true,
        usage: true,
        checkout: false,
    }));
    for address in [OWN.to_string(), hosted_base_url()] {
        assert_eq!(
            validation_key(
                &check_server(&fake, &address)
                    .await
                    .expect_err("unknown mode")
            ),
            Some("validation.syncServerNotOwn"),
            "{address}"
        );
    }
}

#[tokio::test]
async fn an_own_server_profile_never_asks_the_hosted_address_about_a_kept_account() {
    let hosted_fake = FakeRelay::new();
    hosted_fake.set_hosted();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let own = FakeRelay::new();
    let person = own.add_person();
    connect_own_server(&own, &device, &code_at(OWN, &person))
        .await
        .expect("own");
    finish(&own, &device, dir.path()).await;
    // A kept Moony cloud account turns up beside the own-server profile
    kept_row(&device, "1234567890123456");

    assert_eq!(
        hosted_access(&hosted_fake, &device).await.expect("access"),
        None
    );
    assert!(hosted_fake.calls().is_empty(), "no call to Moony cloud");
}

#[tokio::test]
async fn a_refused_or_lost_delete_changes_nothing_and_a_gone_account_finishes_it() {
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
    let stored = keys::account(&device.lock()).expect("account");
    let kept = kept_account(&device.lock()).expect("kept");
    assert!(stored.is_some());

    for error in [
        RelayError::Unauthorized,
        RelayError::Network("connection lost".into()),
    ] {
        fake.fail_next(Route::DeleteAccount, error);
        delete_account(&fake, &device, dir.path())
            .await
            .expect_err("refused");
        assert!(enabled(&device.lock()), "still on");
        assert_eq!(keys::account(&device.lock()).expect("account"), stored);
        assert_eq!(kept_account(&device.lock()).expect("kept"), kept);
    }

    // The retry finds the account gone: that finishes the delete
    fake.fail_next(Route::DeleteAccount, RelayError::AccountNotFound);
    delete_account(&fake, &device, dir.path())
        .await
        .expect("gone counts");
    assert!(!enabled(&device.lock()));
    assert_eq!(keys::account(&device.lock()).expect("account"), None);
    assert_eq!(kept_account(&device.lock()).expect("kept"), None);
}

async fn with_profile(fake: &FakeRelay, account: &str) {
    let created = fake.create_vault(account, &auth('p', 'q')).await;
    assert_eq!(created, Ok(true));
}

#[tokio::test]
async fn first_device_setup_on_an_account_with_a_profile_is_refused_by_the_server() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.add_given_account(SyncAccessPlan::Plus, None);
    with_profile(&fake, &account).await;
    assert_eq!(
        fake.create_vault(&account, &auth('x', 'y')).await,
        Err(RelayError::VaultLimitReached)
    );
}

#[tokio::test]
async fn a_kept_account_with_a_profile_is_joined_not_set_up_again() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.add_given_account(SyncAccessPlan::Plus, None);
    with_profile(&fake, &account).await;
    let at = hosted_base_url();
    let device = fresh();
    kept_row(&device, &account);
    assert_eq!(
        key_of(hosted_setup(&fake, &device, &at, None).await),
        hosted::PROFILE_EXISTS
    );
    assert_eq!(
        kept_account(&device.lock()).expect("kept"),
        Some(account.clone())
    );
    let creates = fake
        .calls()
        .iter()
        .filter(|route| **route == Route::CreateVault)
        .count();
    assert_eq!(creates, 1, "only the test's own profile");
    assert_eq!(keys::account(&device.lock()).expect("account"), None);
}

#[tokio::test]
async fn a_voucher_on_an_account_with_a_profile_is_redeemed_before_the_refusal() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    fake.add_voucher(VOUCHER, SyncAccessPlan::Plus, 30);
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    with_profile(&fake, &account).await;
    let at = hosted_base_url();
    let device = fresh();
    kept_row(&device, &account);
    assert_eq!(
        key_of(hosted_setup(&fake, &device, &at, Some(VOUCHER)).await),
        hosted::PROFILE_EXISTS
    );
    let access = hosted_access_after(&fake, &account).await;
    assert_eq!(access, Some(SyncAccessPlan::Plus));
    assert_eq!(
        kept_account(&device.lock()).expect("kept"),
        Some(account.clone())
    );
}

async fn hosted_access_after(fake: &FakeRelay, account: &str) -> Option<SyncAccessPlan> {
    fake.account_status(account)
        .await
        .expect("status")
        .billing
        .and_then(|b| b.plan)
}

#[tokio::test]
async fn a_kept_account_without_a_profile_still_proceeds() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.add_given_account(SyncAccessPlan::Plus, None);
    let at = hosted_base_url();
    let device = fresh();
    kept_row(&device, &account);
    let again = hosted_setup(&fake, &device, &at, None)
        .await
        .expect("proceeds");
    assert_eq!(again.account_number, account);
}
