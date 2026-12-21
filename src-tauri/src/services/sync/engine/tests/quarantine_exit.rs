//! What gets a device past a held device chain (`quarantined`; design of 2026-11-21 §2.6 and §10).
//! These tests record what the code does, so the text behind "Details" can say it truthfully
//! (ADR 0043):
//!
//! - the hold is a mark on the author's head, and the envelope that forked the chain stays above
//!   this device's cursor: every pull meets it again;
//! - a repair helps only from a snapshot taken above the forking envelope by a device that never
//!   saw the fork, and only until the forked device writes on the other branch;
//! - a device that holds the chain uploads no snapshot, so once every device holds it a repair
//!   brings the hold back at the next pull;
//! - removing the device whose chain forked does not end the hold on a device that already holds
//!   it.
//!
//! So the way out the screen names is the last resort (`details.lastResort`): sync off on every
//! device and on again from the one with the most complete data.

use super::join::snapshot_of_a;
use super::rekey_fixture::{remove, round_of, three};
use super::*;
use crate::models::sync::SyncProblem;
use crate::services::sync::binding::NoBinding;
use crate::services::sync::engine::RoundMode;
use crate::services::sync::join::resync_by_replace;
use crate::services::sync::relay::fake::FakeRelay;

async fn round(vault: &Vault, device: &TestConn) -> crate::services::sync::engine::RoundReport {
    super::join::round(vault, device, RoundMode::Normal).await
}

fn held_chain(conn: &Connection, device: DeviceId) -> bool {
    head(conn, device).is_some_and(|(_, _, quarantined)| quarantined)
}

/// The hash of the envelope at relay position `seq`.
fn hash_at(relay: &FakeRelay, seq: u64) -> [u8; 32] {
    let ops = relay.ops();
    let op = ops.iter().find(|op| op.seq == seq).expect("the op");
    envelope_hash(&op.ct)
}

async fn repair(vault: &Vault, device: &TestConn) {
    let dir = tempfile::tempdir().expect("dir");
    let consent = agreed(device);
    resync_by_replace(&vault.relay, device, consent, dir.path(), &NoBinding, NOW)
        .await
        .expect("the repair's replace");
}

/// `C` writes c1; then two second envelopes of `C` exist, c2 (position 2) and c2x (position 3).
/// `A` never sees c2x before its snapshot; `B` sees both and holds `C`'s chain.
pub(super) async fn b_holds_a_chain_a_never_saw_fork(vault: &Vault) -> u64 {
    let c1 = forge(&vault.creds, &changeset(C, 1, None, vec![]));
    push(&vault.relay, &vault.creds, &[c1]).await;
    let c1_hash = hash_at(&vault.relay, 1);
    let c2 = forge(&vault.creds, &changeset(C, 2, Some(c1_hash), vec![]));
    let c2x = forge(&vault.creds, &changeset(C, 2, Some([9; 32]), vec![]));
    push(&vault.relay, &vault.creds, &[c2, c2x]).await;
    vault.relay.drop_op(3);
    let snapshot = snapshot_of_a(vault, "a1").await;
    assert!(!held_chain(&vault.a.lock(), C), "A never saw the fork");
    vault.relay.undrop_op(3);
    let report = round(vault, &vault.b).await;
    assert_eq!(report.problem, Some(SyncProblem::Quarantined), "{report:?}");
    assert!(held_chain(&vault.b.lock(), C));
    assert_eq!(cursor(&vault.b.lock()), 2, "before the forking envelope");
    snapshot
}

#[tokio::test]
async fn a_repair_from_a_copy_whose_maker_held_no_chain_ends_the_hold_until_c_writes_on_the_other_branch(
) {
    let vault = vault().await;
    let snapshot = b_holds_a_chain_a_never_saw_fork(&vault).await;
    assert!(snapshot > 3, "the snapshot lies above the forking envelope");

    repair(&vault, &vault.b).await;

    let after = round(&vault, &vault.b).await;
    assert_eq!(after.problem, None, "{after:?}");
    assert!(!held_chain(&vault.b.lock(), C), "the hold is gone");

    // C goes on from the branch the snapshot's maker never saw.
    let c2x_hash = hash_at(&vault.relay, 3);
    let c3x = forge(&vault.creds, &changeset(C, 3, Some(c2x_hash), vec![]));
    push(&vault.relay, &vault.creds, &[c3x]).await;

    let again = round(&vault, &vault.b).await;
    assert_eq!(again.problem, Some(SyncProblem::Quarantined), "{again:?}");
    assert!(held_chain(&vault.b.lock(), C), "held again");
    let maker = round(&vault, &vault.a).await;
    assert_eq!(maker.problem, Some(SyncProblem::Quarantined), "{maker:?}");
}

/// A device that holds a chain uploads no snapshot (its round never ends clean), so once every
/// device holds it the vault's newest snapshot is one from before the fork: a repair puts the
/// cursor back below the forking envelope, and the next pull holds the chain again.
#[tokio::test]
async fn a_repair_does_not_help_once_every_device_holds_the_chain() {
    let vault = vault().await;
    let snapshot = snapshot_of_a(&vault, "a1").await;
    let c1 = forge(&vault.creds, &changeset(C, 1, None, vec![]));
    let c2x = forge(&vault.creds, &changeset(C, 2, Some([9; 32]), vec![]));
    push(&vault.relay, &vault.creds, &[c1, c2x]).await;
    for device in [&vault.a, &vault.b] {
        let report = round(&vault, device).await;
        assert_eq!(report.problem, Some(SyncProblem::Quarantined), "{report:?}");
    }
    institution(&vault.a.lock(), "a2");
    let forced = super::join::round(&vault, &vault.a, RoundMode::FirstSnapshot).await;
    assert!(!forced.snapshot_uploaded, "{forced:?}");
    assert_eq!(vault.relay.snapshot_seq(), Some(snapshot));

    repair(&vault, &vault.b).await;

    assert!(!held_chain(&vault.b.lock(), C), "the replace starts clean");
    let after = round(&vault, &vault.b).await;
    assert_eq!(after.problem, Some(SyncProblem::Quarantined), "{after:?}");
    assert!(held_chain(&vault.b.lock(), C), "and holds the chain again");
}

/// The fork of a real device `C` in the three-device vault, as `A` and `B` both see it.
async fn c_forks(three: &super::rekey_fixture::Three) {
    let (seq, _, _) = head(&three.vault.a.lock(), C).expect("A's head for C");
    let seq = u64::try_from(seq).expect("seq") + 1;
    let forked = forge(
        &three.vault.creds,
        &changeset(C, seq, Some([9; 32]), vec![]),
    );
    push(&three.vault.relay, &three.vault.creds, &[forked]).await;
    for device in [&three.vault.a, &three.vault.b] {
        let report = round_of(&three.vault, device).await;
        assert_eq!(report.problem, Some(SyncProblem::Quarantined), "{report:?}");
    }
}

#[tokio::test]
async fn removing_c_does_not_end_the_hold_on_a() {
    let three = three().await;
    c_forks(&three).await;

    // B holds the chain too and may still remove C.
    remove(&three, B, &[C]).await.expect("the removal");

    for _ in 0..3 {
        round_of(&three.vault, &three.vault.b).await;
        round_of(&three.vault, &three.vault.a).await;
    }
    let a = round_of(&three.vault, &three.vault.a).await;
    assert_eq!(
        a.problem,
        Some(SyncProblem::Quarantined),
        "the forking envelope still lies above A's cursor: {a:?}"
    );
    assert!(held_chain(&three.vault.a.lock(), C));
}
