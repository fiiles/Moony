//! The fake as Moony cloud (cloud flows part 1): what the app's hosted service relies on.

use super::*;
use crate::models::sync::{SyncAccessPlan, SyncAccessSource, SyncAccessState};
use crate::services::sync::keys::VaultAuth;
use zeroize::Zeroizing;

const VAULT: &str = "AAECAwQFBgcICQoLDA0ODw";
const TOKEN: &str = "dG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9";

fn auth() -> VaultAuth {
    VaultAuth {
        vault_id: VAULT.into(),
        token: Zeroizing::new(TOKEN.into()),
    }
}

#[tokio::test]
async fn a_new_account_has_no_access_until_a_voucher() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.create_account().await.expect("account");
    let status = fake.account_status(&account).await.expect("status");
    assert!(!status.active);
    assert_eq!(status.billing.map(|b| b.state), Some(SyncAccessState::None));
    assert_eq!(
        fake.create_vault(&account, &auth()).await,
        Err(RelayError::PaymentRequired)
    );

    fake.add_voucher("MOONY-AB23-CD45", SyncAccessPlan::Basic, 30);
    let after = fake
        .redeem_voucher(&account, " moony-ab23-cd45 ")
        .await
        .expect("redeemed");
    assert!(after.active);
    let billing = after.billing.expect("billing");
    assert_eq!(billing.source, SyncAccessSource::Gift);
    assert_eq!(billing.plan, Some(SyncAccessPlan::Basic));
    assert_eq!(billing.plan_id.as_deref(), Some("basic"));
    assert!(billing.ends_at.is_some());
    assert!(fake.create_vault(&account, &auth()).await.expect("vault"));
}

#[tokio::test]
async fn a_voucher_is_spent_by_its_first_account_and_repeats_for_it() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    fake.add_voucher("MOONY-AB23-CD45", SyncAccessPlan::Plus, 30);
    let first = fake.create_account().await.expect("account");
    let second = fake.create_account().await.expect("account");
    let once = fake
        .redeem_voucher(&first, "MOONY-AB23-CD45")
        .await
        .expect("first");
    let again = fake
        .redeem_voucher(&first, "MOONY-AB23-CD45")
        .await
        .expect("repeat");
    assert_eq!(once.billing, again.billing);
    assert_eq!(
        fake.redeem_voucher(&second, "MOONY-AB23-CD45").await,
        Err(RelayError::VoucherSpent)
    );
    assert_eq!(
        fake.redeem_voucher(&second, "MOONY-ZZZZ-ZZZZ").await,
        Err(RelayError::VoucherNotFound)
    );
    fake.set_paid_subscription(&second);
    fake.add_voucher("MOONY-EF67-GH89", SyncAccessPlan::Basic, 30);
    assert_eq!(
        fake.redeem_voucher(&second, "MOONY-EF67-GH89").await,
        Err(RelayError::AlreadySubscribed)
    );
}

#[tokio::test]
async fn a_voucher_extends_running_access_and_keeps_the_larger_plan() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let end = now() + 10 * 86_400;
    let account = fake.add_given_account(SyncAccessPlan::Plus, Some(end));
    fake.add_voucher("MOONY-AB23-CD45", SyncAccessPlan::Basic, 30);
    let billing = fake
        .redeem_voucher(&account, "MOONY-AB23-CD45")
        .await
        .expect("redeemed")
        .billing
        .expect("billing");
    assert_eq!(billing.plan, Some(SyncAccessPlan::Plus));
    assert_eq!(billing.ends_at, Some(end + 30 * 86_400));
}

#[tokio::test]
async fn deleting_ones_own_account_needs_the_current_token_and_one_profile() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    assert!(fake.create_vault(&account, &auth()).await.expect("vault"));
    let stranger = VaultAuth {
        vault_id: VAULT.into(),
        token: Zeroizing::new("x".repeat(43)),
    };
    assert_eq!(
        fake.delete_account(&account, &stranger).await,
        Err(RelayError::Unauthorized)
    );
    fake.set_self_delete(false);
    assert_eq!(
        fake.delete_account(&account, &auth()).await,
        Err(RelayError::ManagedByOperator)
    );
    fake.set_self_delete(true);
    fake.delete_account(&account, &auth())
        .await
        .expect("deleted");
    assert!(!fake.has_account(&account));
    assert_eq!(
        fake.account_status(&account).await,
        Err(RelayError::AccountNotFound)
    );
}

#[tokio::test]
async fn a_hosted_account_holds_one_profile() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    assert!(fake.create_vault(&account, &auth()).await.expect("first"));
    let second = VaultAuth {
        vault_id: "AAECAwQFBgcICQoLDA0ODg".into(),
        token: Zeroizing::new(TOKEN.into()),
    };
    assert_eq!(
        fake.create_vault(&account, &second).await,
        Err(RelayError::VaultLimitReached)
    );
    assert_eq!(
        fake.account_status(&account).await.expect("status").vaults,
        1
    );
}

fn paid_billing(state: SyncAccessState) -> AccountBilling {
    AccountBilling {
        source: SyncAccessSource::Paid,
        plan: Some(SyncAccessPlan::Basic),
        plan_id: Some("basic".into()),
        state,
        interval: None,
        renews_at: None,
        ends_at: None,
        retry_until: None,
        deletes_at: None,
    }
}

#[tokio::test]
async fn a_voucher_is_refused_while_a_paid_subscription_runs_in_any_running_state() {
    for state in [SyncAccessState::PastDue, SyncAccessState::Canceling] {
        let fake = FakeRelay::new();
        fake.set_hosted();
        fake.add_voucher("MOONY-AB23-CD45", SyncAccessPlan::Basic, 30);
        let account = fake.add_person();
        fake.set_billing(&account, paid_billing(state));
        assert_eq!(
            fake.redeem_voucher(&account, "MOONY-AB23-CD45").await,
            Err(RelayError::AlreadySubscribed),
            "{state:?}"
        );
    }
}

#[tokio::test]
async fn an_account_without_a_profile_is_deleted_only_once_its_access_no_longer_runs() {
    for state in [SyncAccessState::PastDue, SyncAccessState::Canceling] {
        let fake = FakeRelay::new();
        fake.set_hosted();
        let account = fake.add_person();
        fake.set_billing(&account, paid_billing(state));
        assert_eq!(
            fake.delete_account(&account, &auth()).await,
            Err(RelayError::Unauthorized),
            "{state:?}"
        );
        assert!(fake.has_account(&account), "{state:?}");
    }
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.add_person();
    fake.set_billing(&account, paid_billing(SyncAccessState::Ended));
    fake.delete_account(&account, &auth())
        .await
        .expect("deleted");
    assert!(!fake.has_account(&account));
}
