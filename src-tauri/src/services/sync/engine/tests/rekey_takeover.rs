//! The mark of a taken-over key change in the rules that ask for a range or a base (spec
//! `docs/specs/2026-11-21-sync-key-change-takeover-design.md` §2.4, plan task 4). Nothing sets the
//! mark in product code yet: the state is built by hand with `state::mark_taken_over`. Rules 6
//! and 9 are tested as units in `rekey/range.rs`.

use super::rekey_fixture::*;
use super::*;
use crate::services::sync::engine::snapshots::{snapshot_admissible, Admissible, Taker};
use crate::services::sync::keys;
use crate::services::sync::rekey::head;
use crate::services::sync::rekey::range;

/// A and B sync until the key change is picked up and verified.
async fn stayers_sync(three: &Three) {
    for _ in 0..3 {
        for id in [A, B] {
            round_of(&three.vault, three.device(id)).await;
        }
    }
}

/// A's key change removing C (epoch 1) and a second one (epoch 2, a new Kit), verified on A. A's
/// range for epoch 1 is forgotten and epoch 1 is marked as taken over by epoch 2, whose base is
/// epoch 1's old base; A's cursor goes back to 0. Returns that base and the head of epoch 1.
async fn marked_vault() -> (Three, u64, u64) {
    let three = three().await;
    remove(&three, A, &[C]).await.expect("removed");
    stayers_sync(&three).await;
    new_kit(&three, A).await.expect("a second key change");
    stayers_sync(&three).await;
    let conn = three.vault.a.lock();
    assert_eq!(key_epoch(&conn), 2);
    let head1 = state::epochs(&conn).expect("epochs")[&1];
    assert!(
        range::base_of(&conn, 1).expect("base").is_some(),
        "A read it"
    );
    assert!(head1 >= 2, "{head1}");
    // The taker's base lies just below the marked epoch's head.
    let base = head1 - 1;
    range::forget(&conn, 1).expect("forget");
    range::store_notes(&conn, 2, base, &[]).expect("the taker's range");
    state::mark_taken_over(&conn, 1, 2).expect("mark");
    exec(
        &conn,
        "UPDATE sync_state SET cursor = 0, restored_seq = NULL",
    );
    exec(&conn, "DELETE FROM sync_seen_ops");
    drop(conn);
    (three, base, head1)
}

#[tokio::test]
async fn an_old_key_snapshot_below_the_takers_base_is_restored_by_a_device_catching_up() {
    let (three, base, _) = marked_vault().await;
    let conn = three.vault.a.lock();

    assert_eq!(
        snapshot_admissible(&conn, 0, base, Taker::CatchingUp).expect("judged"),
        Admissible::Yes
    );
    assert_eq!(
        snapshot_admissible(&conn, 0, 1, Taker::Replacing).expect("judged"),
        Admissible::Yes
    );
}

#[tokio::test]
async fn an_old_key_snapshot_above_the_takers_base_waits() {
    let (three, base, head1) = marked_vault().await;
    let conn = three.vault.a.lock();

    let judged = |seq| snapshot_admissible(&conn, 0, seq, Taker::CatchingUp).expect("judged");
    assert_eq!(judged(base + 1), Admissible::Wait);
    assert_eq!(judged(head1), Admissible::Wait, "at the marked head");
    assert_eq!(judged(head1 + 1), Admissible::No, "above it");
    // The taker has no base: unknown, as ever.
    range::forget(&conn, 2).expect("forget");
    assert_eq!(judged(base), Admissible::Wait);
}

/// A device with epochs 1 (head 10, marked as taken over by 2) and 2 (head 20), watermark 0.
async fn two_heads() -> Vault {
    let vault = vault().await;
    {
        let a = vault.a.lock();
        state::record_epoch(&a, 1, 10, None, NOW).expect("epoch 1");
        state::record_epoch(&a, 2, 20, None, NOW).expect("epoch 2");
        state::mark_taken_over(&a, 1, 2).expect("mark");
    }
    vault
}

fn entries(conn: &rusqlite::Connection) -> Vec<u32> {
    head::unverified_epochs(conn)
        .expect("entries")
        .iter()
        .map(|e| e.epoch)
        .collect()
}

#[tokio::test]
async fn a_merge_restore_makes_no_entry_for_a_marked_epoch() {
    let vault = two_heads().await;
    let a = vault.a.lock();

    head::require_ranges(&a, 0, false).expect("required");

    assert_eq!(entries(&a), vec![2], "the taker's, not the marked epoch's");
}

#[tokio::test]
async fn a_replace_neither() {
    let vault = two_heads().await;
    let a = vault.a.lock();

    head::require_ranges(&a, 0, true).expect("required");

    assert_eq!(
        entries(&a),
        vec![2],
        "one for the taking epoch, which has no stored range and a head above the watermark"
    );
    // The same replace above the marked head makes none for it either.
    head::require_ranges(&a, 10, true).expect("required");
    assert_eq!(entries(&a), vec![2]);
}

#[tokio::test]
async fn a_late_record_of_the_original_remover_for_a_marked_epoch_changes_nothing() {
    let three = three().await;
    remove(&three, A, &[C]).await.expect("removed");
    // B picks the key change up; A's record is not on the server yet.
    round_of(&three.vault, &three.vault.b).await;
    {
        let b = three.vault.b.lock();
        assert_eq!(entries(&b), vec![1], "B waits for A's record");
        // The takeover, as the next task makes it: the entry goes, the mark is set.
        let head1 = state::epochs(&b).expect("epochs")[&1];
        state::record_epoch(&b, 2, head1 + 5, None, NOW).expect("epoch 2");
        state::mark_taken_over(&b, 1, 2).expect("mark");
        exec(
            &b,
            "DELETE FROM app_config WHERE key = 'sync.epochs_unverified'",
        );
    }
    // A's record for epoch 1 arrives late.
    super::rekey_audit2::push_a_record(&three).await;
    let creds = {
        let b = three.vault.b.lock();
        keys::credentials(&b).expect("creds").expect("bound")
    };

    head::require_ranges(&three.vault.b.lock(), 0, false).expect("required");
    assert!(
        !entries(&three.vault.b.lock()).contains(&1),
        "no entry is made"
    );
    let checked = head::verify_heads(&three.vault.relay, &three.vault.b, &creds, NOW)
        .await
        .expect("checked");

    let b = three.vault.b.lock();
    assert_ne!(checked, head::HeadCheck::Refuted);
    assert!(!entries(&b).contains(&1), "{:?}", entries(&b));
    assert_eq!(range::base_of(&b, 1).expect("base"), None);
    assert_eq!(state::taken_over_by(&b, 1).expect("mark"), Some(2));
}
