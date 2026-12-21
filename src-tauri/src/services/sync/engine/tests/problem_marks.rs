//! The two marks of a problem in the running engine (`problem_marks`; design of 2026-11-21 §2.4
//! and §2.6): the loop records what each round ended with, a repair is remembered for a problem
//! of incoming changes, and the status says when that repair did not help.

use super::join::snapshot_of_a;
use super::quarantine_exit::b_holds_a_chain_a_never_saw_fork;
use super::runtime_loop::{rounds, start_plain, Running};
use super::*;
use crate::models::sync::{SyncProblem, SyncStatus};
use crate::services::sync::binding::NoBinding;
use crate::services::sync::join::{repair_device, RepairStep};
use crate::services::sync::problem_marks::{PROBLEM_SINCE_KEY, REPAIRED_FOR_KEY};
use crate::services::sync::state::{self, config_text};

/// One round of `device`'s engine, as the app runs it; the status it published last.
async fn one_round(vault: &Vault, device: &TestConn) -> SyncStatus {
    let running = start_plain(vault, device);
    rounds(&running, 1).await;
    let Running { handle, seen, .. } = running;
    handle.stopped().await;
    seen.last()
}

async fn repair(vault: &Vault, device: &TestConn) {
    let dir = tempfile::tempdir().expect("dir");
    let step = repair_device(&vault.relay, device, None, dir.path(), &NoBinding, NOW)
        .await
        .expect("the repair");
    assert!(matches!(step, RepairStep::Done(_)), "{step:?}");
}

fn mark(device: &TestConn, key: &str) -> Option<String> {
    config_text(&device.lock(), key).expect("config")
}

#[tokio::test]
async fn the_loop_records_since_when_a_problem_has_lasted() {
    let vault = vault().await;
    b_holds_a_chain_a_never_saw_fork(&vault).await;

    let first = one_round(&vault, &vault.b).await;
    assert_eq!(first.problem, Some(SyncProblem::Quarantined));
    let since = first.problem_since.expect("since when");
    assert!(!first.repair_did_not_help);

    // Another start of the app: the problem is the same one, and so is its beginning.
    let second = one_round(&vault, &vault.b).await;
    assert_eq!(second.problem_since, Some(since));
}

#[tokio::test]
async fn a_clean_round_leaves_no_mark() {
    let vault = vault().await;

    let status = one_round(&vault, &vault.a).await;

    assert_eq!(status.problem, None);
    assert_eq!(status.problem_since, None);
    assert_eq!(mark(&vault.a, PROBLEM_SINCE_KEY), None);
}

/// Once every device holds the forked chain, no clean copy lies above the fork: the repair
/// replaces from below it and the next round holds the chain again (`quarantine_exit`). The
/// status then says the repair did not help, so the screen stops offering it.
#[tokio::test]
async fn a_repair_that_did_not_help_is_said_by_the_status() {
    let vault = vault().await;
    snapshot_of_a(&vault, "a1").await;
    let c1 = forge(&vault.creds, &changeset(C, 1, None, vec![]));
    let c2x = forge(&vault.creds, &changeset(C, 2, Some([9; 32]), vec![]));
    push(&vault.relay, &vault.creds, &[c1, c2x]).await;
    let before = one_round(&vault, &vault.b).await;
    assert_eq!(before.problem, Some(SyncProblem::Quarantined));

    repair(&vault, &vault.b).await;
    assert!(
        mark(&vault.b, REPAIRED_FOR_KEY).is_some(),
        "the replace keeps this device's own marks"
    );

    let after = one_round(&vault, &vault.b).await;
    assert_eq!(after.problem, Some(SyncProblem::Quarantined));
    assert!(after.repair_did_not_help);
}

/// A copy taken above the fork by a device that never saw it: the repair helps, the next round
/// ends clean and nothing is remembered.
#[tokio::test]
async fn a_repair_that_helped_is_forgotten_by_the_next_clean_round() {
    let vault = vault().await;
    b_holds_a_chain_a_never_saw_fork(&vault).await;
    let before = one_round(&vault, &vault.b).await;
    assert_eq!(before.problem, Some(SyncProblem::Quarantined));

    repair(&vault, &vault.b).await;

    let after = one_round(&vault, &vault.b).await;
    assert_eq!(after.problem, None, "{after:?}");
    assert!(!after.repair_did_not_help);
    assert_eq!(mark(&vault.b, REPAIRED_FOR_KEY), None);
    assert_eq!(mark(&vault.b, PROBLEM_SINCE_KEY), None);
}

#[tokio::test]
async fn turning_sync_off_forgets_both_marks() {
    let vault = vault().await;
    b_holds_a_chain_a_never_saw_fork(&vault).await;
    one_round(&vault, &vault.b).await;
    repair(&vault, &vault.b).await;
    one_round(&vault, &vault.b).await;

    for key in [PROBLEM_SINCE_KEY, REPAIRED_FOR_KEY] {
        assert!(state::REVIEW_KEYS.contains(&key), "{key}");
    }
    state::disable(&vault.b.lock()).expect("turn off");

    assert_eq!(mark(&vault.b, PROBLEM_SINCE_KEY), None);
    assert_eq!(mark(&vault.b, REPAIRED_FOR_KEY), None);
}
