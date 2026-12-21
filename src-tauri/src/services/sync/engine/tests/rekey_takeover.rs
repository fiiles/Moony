//! The mark of a taken-over key change in the rules that ask for a range or a base (spec
//! `docs/specs/2026-11-21-sync-key-change-takeover-design.md` §2.4, plan task 4), and what a device
//! does when it verifies a takeover (§2.3, plan task 5). The first group of tests builds the mark
//! by hand with `state::mark_taken_over`; the second makes takeover records with `takeover_by`.
//! Rules 6 and 9 are tested as units in `rekey/range.rs`.

use super::pull::write_and_seal;
use super::rekey_audit2::last_seq;
use super::rekey_fixture::*;
use super::*;
use crate::models::sync::SyncProblem;
use crate::services::sync::changeset;
use crate::services::sync::engine::seen;
use crate::services::sync::engine::snapshots::SnapshotPolicy;
use crate::services::sync::engine::snapshots::{snapshot_admissible, Admissible, Taker};
use crate::services::sync::engine::{run_round, RoundMode};
use crate::services::sync::envelope::{open_op, vault_token};
use crate::services::sync::identity;
use crate::services::sync::keys;
use crate::services::sync::pairing::holder;
use crate::services::sync::rekey::head;
use crate::services::sync::rekey::head::{HeadRecord, UnverifiedEpoch};
use crate::services::sync::rekey::range;
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::RelayError;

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

/// Finding F3 of the audit of 2026-12-21: a snapshot under the old key that lies inside the
/// stretch this device looked at would put the profile past that stretch without one op of it
/// being compared with what the device saw there. A holder of the old key can make such a
/// snapshot, a removed device for one. It waits: a snapshot under the new key replaces it.
#[tokio::test]
async fn an_old_key_snapshot_inside_the_looked_stretch_waits() {
    let (three, base, _) = marked_vault().await;
    let conn = three.vault.a.lock();
    seen::raise_looked_through(&conn, base).expect("looked");

    let judged = |seq| snapshot_admissible(&conn, 0, seq, Taker::CatchingUp).expect("judged");
    assert_eq!(judged(base), Admissible::Wait);
    // A snapshot under the newest key is restored as always.
    assert_eq!(
        snapshot_admissible(&conn, 2, base, Taker::CatchingUp).expect("judged"),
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
    // Only the hand-made epoch 2 waits (it has no record): A's record made no entry for epoch 1,
    // verified nothing and refuted nothing.
    assert_eq!(checked, head::HeadCheck::Waiting);
    assert_eq!(entries(&b), vec![2]);
    assert_eq!(range::base_of(&b, 1).expect("base"), None);
    assert_eq!(state::taken_over_by(&b, 1).expect("mark"), Some(2));
}

// ---- Task 5: verifying a takeover ----------------------------------------------------------

/// What stands in for the taker's side until the real path exists (plan task 6, which replaces
/// this helper): `taker`, which waits for an unverified head, makes a second key change that
/// covers the ones named, and signs its record as version 3.
///
/// The key change is the real one: the gate that keeps a device with an unverified head from
/// changing the key is set aside for the call (as `rekey_audit2` does for its second key change),
/// so `rotate::remove` commits it, reads the range from the taker's cursor and signs what it found
/// (`verify_own`). Everything in the record, the base, the count, the digest, the rotation and the
/// head, is therefore exactly what the real taker will sign, since the digest of version 3 is the
/// version-2 digest (spec §2.4). Only two things are done by hand: the record that `verify_own`
/// queued as version 2 is replaced, unsent, by the same fields signed with `over` (`sign_takeover`),
/// and the taker's own entries for the span are removed and marked as the real taker will do in
/// the step that signs. `over: None` keeps the version-2 record and every entry: an ordinary
/// second key change.
pub(super) async fn takeover_by(three: &Three, taker: DeviceId, over: Option<u32>) {
    let device = three.device(taker);
    let before = {
        let conn = device.lock();
        let before = head::unverified_epochs(&conn).expect("entries");
        super::rekey_gate::set_unverified_aside(&conn);
        before
    };
    new_kit(three, taker)
        .await
        .expect("the taker changes the key");
    let conn = device.lock();
    let to = key_epoch(&conn);
    let mut kept = before.clone();
    if let Some(over) = over {
        let queued = head::unsent_records(&conn).expect("records");
        assert_eq!(
            queued.len(),
            1,
            "the taker's own record, signed in the call"
        );
        let v2 = HeadRecord::decode(&queued[0]).expect("decodes");
        assert_eq!((v2.over, v2.to_epoch), (None, to));
        let seed = identity::own_seed(&conn).expect("seed").expect("seed");
        let v3 = HeadRecord::sign_takeover(
            v2.vault_id,
            v2.signer,
            v2.from_epoch,
            v2.to_epoch,
            v2.rotation,
            v2.head,
            v2.base,
            v2.count,
            v2.digest,
            over,
            &seed,
        )
        .expect("over is within bounds");
        replace_queued_record(&conn, &v3);
        for entry in &before {
            if (over..to).contains(&entry.epoch) && !entry.refuted {
                state::mark_taken_over(&conn, entry.epoch, to).expect("mark");
                kept.retain(|e| e.epoch != entry.epoch);
            }
        }
    }
    if !kept.is_empty() {
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2)",
            rusqlite::params![
                state::UNVERIFIED_EPOCHS_KEY,
                serde_json::to_string(&kept).expect("json")
            ],
        )
        .expect("the entries the taker still waits for");
    }
}

/// Replaces the only envelope in `sync_unsent`, the marker that carries a head record, by one
/// carrying `record`, at the same place of the device's chain: the chain goes back to just before
/// it (`sync_own_log`, `next_seq`, `last_hash`), so that the others see no gap.
fn replace_queued_record(conn: &rusqlite::Connection, record: &HeadRecord) {
    let (seq, count): (i64, i64) = conn
        .query_row("SELECT MIN(seq), COUNT(*) FROM sync_unsent", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .expect("queued");
    assert_eq!(count, 1, "the record is the only envelope waiting");
    let last: i64 = conn
        .query_row("SELECT MAX(seq) FROM sync_own_log", [], |r| r.get(0))
        .expect("log");
    assert_eq!(last, seq, "and the last of the chain");
    let prev: Vec<u8> = conn
        .query_row(
            "SELECT hash FROM sync_own_log WHERE seq = ?1 - 1",
            [seq],
            |r| r.get(0),
        )
        .expect("the envelope before it");
    exec(conn, "DELETE FROM sync_unsent");
    conn.execute("DELETE FROM sync_own_log WHERE seq = ?1", [seq])
        .expect("log");
    conn.execute(
        "UPDATE sync_state SET next_seq = ?1, last_hash = ?2 WHERE id = 1",
        rusqlite::params![seq, prev],
    )
    .expect("chain");
    head::requeue_records(conn, &[record.encode()]).expect("queued");
}

/// A makes a new Recovery Kit while its pulls fail: its key change (epoch 1) is committed and its
/// head is not signed. B and C, who stayed, pick it up and wait for A's record, which never
/// comes unless A's round gets to sign it. B wrote a row A has not pulled, so that A's range is
/// not empty (an empty range is read with no pull, and is signed in the call).
pub(super) async fn unfinished_a() -> Three {
    let three = three().await;
    institution(&three.vault.b.lock(), "b-ahead");
    round_of(&three.vault, &three.vault.b).await;
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    new_kit(&three, A).await.expect("A changes the key");
    three.vault.relay.set_failing(Route::Pull, None);
    assert!(head::own_unverified(&three.vault.a.lock()).expect("own"));
    for id in [B, C] {
        round_of(&three.vault, three.device(id)).await;
        assert!(
            unverified_of(&three.device(id).lock(), 1).is_some(),
            "{id:?}"
        );
    }
    three
}

/// A reads its range and signs its head (`verify_own`, as a round or the resolution of a pending
/// change runs it): the record waits in `sync_unsent` and nothing is pushed.
pub(super) async fn sign_without_sending(three: &Three) {
    let signed = head::verify_own(&three.vault.relay, &three.vault.a, NOW)
        .await
        .expect("signs");
    assert_eq!(signed, head::OwnHead::Signed);
    assert_eq!(
        head::unsent_records(&three.vault.a.lock())
            .expect("records")
            .len(),
        1
    );
}

pub(super) fn unverified_of(conn: &rusqlite::Connection, epoch: u32) -> Option<UnverifiedEpoch> {
    head::unverified_epochs(conn)
        .expect("entries")
        .into_iter()
        .find(|e| e.epoch == epoch)
}

/// Rounds of `ids` in turn, `times` times; the problems they report, in order.
pub(super) async fn rounds(
    three: &Three,
    ids: &[DeviceId],
    times: usize,
) -> Vec<Option<SyncProblem>> {
    let mut problems = Vec::new();
    for _ in 0..times {
        for id in ids {
            let report = run_round(
                &three.vault.relay,
                three.device(*id),
                &mut SnapshotPolicy::default(),
                RoundMode::Normal,
                NOW,
                0,
            )
            .await;
            problems.push(report.ok().and_then(|r| r.problem));
        }
    }
    problems
}

/// Every signed head record on the server's log, opened with `device`'s keys.
pub(super) fn records_on_server(three: &Three, device: DeviceId) -> Vec<HeadRecord> {
    let creds = keys::credentials(&three.device(device).lock())
        .expect("creds")
        .expect("bound");
    three
        .vault
        .relay
        .ops()
        .iter()
        .filter_map(|op| {
            let json = open_op(|e| creds.keys.get(e), &creds.vault_id.0, &op.ct).ok()?;
            let cs = changeset::from_json(&json).ok()?;
            HeadRecord::decode(cs.rekey_head.as_deref()?).ok()
        })
        .collect()
}

fn mark_of(three: &Three, id: DeviceId, epoch: u32) -> Option<u32> {
    state::taken_over_by(&three.device(id).lock(), epoch).expect("mark")
}

/// Sets the refuted flag of `epoch`'s entry: the state a signed record that differs leaves
/// (`other_contents_for_another_device_refute_the_head` makes it by a lie of the server).
pub(super) fn refute(conn: &rusqlite::Connection, epoch: u32) {
    let mut entries = head::unverified_epochs(conn).expect("entries");
    for entry in entries.iter_mut().filter(|e| e.epoch == epoch) {
        entry.refuted = true;
    }
    conn.execute(
        "UPDATE app_config SET value = ?2 WHERE key = ?1",
        rusqlite::params![
            state::UNVERIFIED_EPOCHS_KEY,
            serde_json::to_string(&entries).expect("json")
        ],
    )
    .expect("refuted");
}

#[tokio::test]
async fn a_device_that_verifies_a_takeover_drops_the_head_it_waited_for() {
    let three = unfinished_a().await;
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;

    let problems = rounds(&three, &[C], 3).await;

    {
        let c = three.c.lock();
        assert_eq!(key_epoch(&c), 2, "{problems:?}");
        assert_eq!(
            unverified_of(&c, 1),
            None,
            "the entry is gone: {problems:?}"
        );
        assert_eq!(state::taken_over_by(&c, 1).expect("mark"), Some(2));
        assert_eq!(state::taken_over_by(&c, 2).expect("mark"), None);
        assert!(!head::any_unverified(&c).expect("any"), "{problems:?}");
        assert_eq!(
            range::base_of(&c, 1).expect("base"),
            None,
            "the takeover's record is not A's record of epoch 1"
        );
        assert!(range::base_of(&c, 2).expect("base").is_some());
        holder::refuse_while_unverified(&c).expect("pairing is allowed again");
        assert!(holder::announced_payload(&c, NOW)
            .expect("payload")
            .is_some());
    }
    let report = run_round(
        &three.vault.relay,
        &three.c,
        &mut SnapshotPolicy::default(),
        RoundMode::FirstSnapshot,
        NOW,
        0,
    )
    .await
    .expect("round");
    assert!(report.snapshot_uploaded, "{report:?}");
}

#[tokio::test]
async fn an_ordinary_second_key_change_does_not_drop_an_earlier_unverified_head() {
    let three = unfinished_a().await;
    takeover_by(&three, B, None).await;
    assert!(records_on_server(&three, B).is_empty());
    rounds(&three, &[B], 1).await;
    assert_eq!(records_on_server(&three, B)[0].over, None, "version 2");

    let problems = rounds(&three, &[C], 3).await;

    {
        let c = three.c.lock();
        assert_eq!(key_epoch(&c), 2, "{problems:?}");
        assert_eq!(unverified_of(&c, 2), None, "B's record verified epoch 2");
        assert!(
            unverified_of(&c, 1).is_some(),
            "A's head still waits for A's record: {problems:?}"
        );
        assert_eq!(state::taken_over_by(&c, 1).expect("mark"), None);
        assert!(head::any_unverified(&c).expect("any"));
        assert!(holder::announced_payload(&c, NOW).is_err(), "still gated");
    }
    // A signs (it verifies B's ordinary change first), and C verifies both.
    rounds(&three, &[A, B, C], 3).await;
    let c = three.c.lock();
    assert!(!head::any_unverified(&c).expect("any"));
    assert_eq!(state::taken_over_by(&c, 1).expect("mark"), None);
    assert!(range::base_of(&c, 1).expect("base").is_some());
}

#[tokio::test]
async fn a_refuted_head_survives_a_takeover() {
    // `verify_heads` reports a refuted head before it looks at any other, so a device in
    // `keyChangeUnverified` does not verify the takeover either: the refuted entry is never
    // reached by the drop. `head.rs` tests the drop's own refusal of a refuted entry.
    let three = unfinished_a().await;
    refute(&three.c.lock(), 1);
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;

    let problems = rounds(&three, &[C], 3).await;

    let c = three.c.lock();
    assert_eq!(key_epoch(&c), 2);
    assert!(unverified_of(&c, 1).is_some_and(|e| e.refuted));
    assert_eq!(state::taken_over_by(&c, 1).expect("mark"), None);
    assert_eq!(
        problems.last().copied().flatten(),
        Some(SyncProblem::KeyChangeUnverified),
        "{problems:?}"
    );
}

/// The taker's range judges a head only when it lies at or above the head this device holds for
/// the epoch: an entry above the record's head is neither dropped nor marked.
#[tokio::test]
async fn a_takeover_does_not_drop_a_head_above_its_own_head() {
    let three = unfinished_a().await;
    {
        let c = three.c.lock();
        let mut entries = head::unverified_epochs(&c).expect("entries");
        entries[0].head = Some(1_000_000);
        c.execute(
            "UPDATE app_config SET value = ?2 WHERE key = ?1",
            rusqlite::params![
                state::UNVERIFIED_EPOCHS_KEY,
                serde_json::to_string(&entries).expect("json")
            ],
        )
        .expect("a head above the takeover's");
    }
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;

    rounds(&three, &[C], 3).await;

    let c = three.c.lock();
    assert_eq!(unverified_of(&c, 2), None);
    assert!(unverified_of(&c, 1).is_some(), "neither dropped");
    assert_eq!(
        state::taken_over_by(&c, 1).expect("mark"),
        None,
        "nor marked"
    );
}

/// A takeover record whose epochs do not follow each other is refuted before its span is used.
#[tokio::test]
async fn a_takeover_record_that_does_not_follow_its_epoch_drops_nothing() {
    let three = unfinished_a().await;
    takeover_by(&three, B, Some(1)).await;
    {
        let b = three.vault.b.lock();
        let queued = head::unsent_records(&b).expect("records");
        let good = HeadRecord::decode(&queued[0]).expect("decodes");
        let seed = identity::own_seed(&b).expect("seed").expect("seed");
        // `from_epoch` 2 for `to_epoch` 2: `over` 1 is within bounds for it, the numbers are not.
        let bad = HeadRecord::sign_takeover(
            good.vault_id,
            good.signer,
            2,
            good.to_epoch,
            good.rotation,
            good.head,
            good.base,
            good.count,
            good.digest,
            1,
            &seed,
        )
        .expect("signs");
        replace_queued_record(&b, &bad);
    }
    rounds(&three, &[B], 1).await;

    let problems = rounds(&three, &[C], 3).await;

    let c = three.c.lock();
    assert!(
        unverified_of(&c, 2).is_some_and(|e| e.refuted),
        "{problems:?}"
    );
    assert!(unverified_of(&c, 1).is_some(), "nothing dropped");
    assert_eq!(state::taken_over_by(&c, 1).expect("mark"), None);
}

#[tokio::test]
async fn the_device_that_did_not_finish_drops_its_own_head_when_it_verifies_the_takeover_and_signs_nothing(
) {
    let three = unfinished_a().await;
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;
    // A's first read of the round (its range) fails once: it does not sign before it has seen
    // the takeover.
    three
        .vault
        .relay
        .fail_next(Route::Pull, RelayError::Network("once".into()));

    let problems = rounds(&three, &[A], 3).await;

    let a = three.vault.a.lock();
    assert_eq!(key_epoch(&a), 2, "{problems:?}");
    assert_eq!(
        unverified_of(&a, 1),
        None,
        "its own entry is gone: {problems:?}"
    );
    assert!(!head::own_unverified(&a).expect("own"));
    assert_eq!(state::taken_over_by(&a, 1).expect("mark"), Some(2));
    assert!(!head::any_unverified(&a).expect("any"));
    assert!(
        head::unsent_records(&a).expect("records").is_empty(),
        "no signed head is queued"
    );
    drop(a);
    assert!(
        records_on_server(&three, A).iter().all(|r| r.to_epoch != 1),
        "nobody signed epoch 1"
    );
    assert!(!rotation_pending(&three.vault.a.lock()));
}

#[tokio::test]
async fn it_signs_nothing_for_its_own_change_once_it_holds_the_takeover_unverified() {
    let three = unfinished_a().await;
    takeover_by(&three, B, Some(1)).await;
    // The takeover's key change is on the server; its record is still with B.
    three
        .vault
        .relay
        .fail_next(Route::Pull, RelayError::Network("once".into()));
    rounds(&three, &[A], 3).await;
    {
        let a = three.vault.a.lock();
        assert_eq!(key_epoch(&a), 2, "A picked the takeover up");
        assert!(unverified_of(&a, 2).is_some(), "and waits for its record");
        assert!(
            unverified_of(&a, 1).is_some_and(|e| e.own_pending),
            "its own entry is still unsigned"
        );
        assert!(head::unsent_records(&a).expect("records").is_empty());
    }
    assert!(records_on_server(&three, A).is_empty());

    // The record arrives: the takeover verifies and the own entry goes without a signature.
    rounds(&three, &[B, A], 2).await;

    let a = three.vault.a.lock();
    assert!(!head::any_unverified(&a).expect("any"));
    assert_eq!(state::taken_over_by(&a, 1).expect("mark"), Some(2));
    assert!(head::unsent_records(&a).expect("records").is_empty());
}

/// A signs before it has seen the takeover (its range read works): its record for epoch 1 reaches
/// the log after the takeover's. A device that had dropped the head ignores it; one that had not
/// verified the takeover verifies both, and marks nothing.
#[tokio::test]
async fn it_signed_before_it_saw_the_takeover() {
    // Dropped first: C verifies the takeover, then A's record arrives. A signed while the log
    // had no takeover in it (a device that has not seen the takeover cannot read the log any
    // more, its token is retired) and sent its record late.
    let three = unfinished_a().await;
    sign_without_sending(&three).await;
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;
    rounds(&three, &[C], 3).await;
    assert_eq!(mark_of(&three, C, 1), Some(2));
    let problems = rounds(&three, &[A], 3).await;
    {
        let a = three.vault.a.lock();
        assert!(!head::any_unverified(&a).expect("any"), "{problems:?}");
        assert_eq!(
            state::taken_over_by(&a, 1).expect("mark"),
            None,
            "A held epoch 1 as verified: not marked"
        );
    }
    assert!(
        records_on_server(&three, A).iter().any(|r| r.to_epoch == 1),
        "A's record is on the log, after the takeover's"
    );
    let problems = rounds(&three, &[C, B, C], 1).await;
    assert!(problems.iter().all(|p| p.is_none()), "{problems:?}");
    {
        let c = three.c.lock();
        assert_eq!(unverified_of(&c, 1), None);
        assert_eq!(
            state::taken_over_by(&c, 1).expect("mark"),
            Some(2),
            "unchanged"
        );
        assert!(!head::any_unverified(&c).expect("any"));
    }

    // Not yet verified: A's record is on the log before C reads anything of the takeover.
    let three = unfinished_a().await;
    sign_without_sending(&three).await;
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B, A], 1).await;
    assert!(records_on_server(&three, A).iter().any(|r| r.to_epoch == 1));
    let problems = rounds(&three, &[C], 3).await;
    let c = three.c.lock();
    assert!(!head::any_unverified(&c).expect("any"), "{problems:?}");
    assert_eq!(
        state::taken_over_by(&c, 1).expect("mark"),
        None,
        "A's record verified it"
    );
    assert!(
        range::base_of(&c, 1).expect("base").is_some(),
        "with A's range"
    );
}

#[tokio::test]
async fn a_takeover_of_a_takeover_drops_every_named_head() {
    let three = unfinished_a().await;
    takeover_by(&three, B, Some(1)).await;
    // C picks the takeover up and holds both heads; B's record is not on the server.
    three
        .vault
        .relay
        .fail_next(Route::Pull, RelayError::Network("once".into()));
    rounds(&three, &[C], 2).await;
    {
        let c = three.c.lock();
        assert_eq!(key_epoch(&c), 2);
        assert!(unverified_of(&c, 1).is_some() && unverified_of(&c, 2).is_some());
    }
    takeover_by(&three, C, Some(1)).await;
    rounds(&three, &[C], 1).await;
    three
        .vault
        .relay
        .fail_next(Route::Pull, RelayError::Network("once".into()));

    let problems = rounds(&three, &[A], 3).await;

    let a = three.vault.a.lock();
    assert_eq!(key_epoch(&a), 3, "{problems:?}");
    assert!(!head::any_unverified(&a).expect("any"), "{problems:?}");
    assert_eq!(state::taken_over_by(&a, 1).expect("mark"), Some(3));
    assert_eq!(state::taken_over_by(&a, 2).expect("mark"), Some(3));
    assert!(head::unsent_records(&a).expect("records").is_empty());
}

#[tokio::test]
async fn a_joiner_without_the_mark_sets_it_when_it_verifies_the_takeover() {
    let three = three().await;
    institution(&three.vault.b.lock(), "b-ahead");
    round_of(&three.vault, &three.vault.b).await;
    let end = cursor(&three.vault.a.lock());
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    new_kit(&three, A).await.expect("A changes the key");
    three.vault.relay.set_failing(Route::Pull, None);
    round_of(&three.vault, &three.vault.b).await;
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;
    // C holds both keys and both heads, as a join leaves a device, but neither the mark nor the
    // checks: it is behind the heads with nothing noted, and `require_ranges` (which a join and a
    // merge restore run) makes its entries.
    rounds(&three, &[C], 3).await;
    {
        let c = three.c.lock();
        assert_eq!(state::taken_over_by(&c, 1).expect("mark"), Some(2));
        exec(&c, "UPDATE sync_epochs SET taken_over_by = NULL");
        range::forget(&c, 1).expect("forget");
        range::forget(&c, 2).expect("forget");
        exec(
            &c,
            &format!("UPDATE sync_state SET cursor = {end}, restored_seq = NULL"),
        );
        exec(&c, "DELETE FROM sync_seen_ops");
        assert!(!head::any_unverified(&c).expect("any"));
        head::require_ranges(&c, end, false).expect("entries");
        assert!(unverified_of(&c, 1).is_some() && unverified_of(&c, 2).is_some());
        assert_eq!(state::taken_over_by(&c, 1).expect("mark"), None, "no mark");
    }

    let problems = rounds(&three, &[C], 3).await;

    let c = three.c.lock();
    assert!(!head::any_unverified(&c).expect("any"), "{problems:?}");
    assert_eq!(
        state::taken_over_by(&c, 1).expect("mark"),
        Some(2),
        "{problems:?}"
    );
}

/// The token the vault is read with under the key `device` holds now.
fn token_of(three: &Three, device: DeviceId) -> String {
    let creds = keys::credentials(&three.device(device).lock())
        .expect("creds")
        .expect("bound");
    vault_token(creds.keys.current(), &creds.vault_id.0)
}

/// A writes `a-1` and pushes it without a round (so that no device has pulled it), then makes a
/// key change while its pulls fail: A's head is not signed, the stretch of the change is `a-1`.
/// Returns where the log stood before `a-1`.
async fn unfinished_a_over_a_row(three: &Three) -> u64 {
    let end = last_seq(three);
    let sealed = write_and_seal(&three.vault, &three.vault.a, "a-1");
    push(&three.vault.relay, &three.vault.creds, &[sealed]).await;
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    new_kit(three, A).await.expect("A changes the key");
    three.vault.relay.set_failing(Route::Pull, None);
    assert!(head::own_unverified(&three.vault.a.lock()).expect("own"));
    end
}

/// C is shown another op than the one in the stretch at its first look (all it can do is look
/// then: the server decides what a device sees). B's range, read later, has the real one, so the
/// takeover verifies on C, whose pull then meets an op that is not what it first saw.
///
/// Which rule stops it: the position lies above B's base, where rule 6 knows the taker's note of
/// the real op (it would let it through), `awaits_head` no longer speaks (the entries are gone) and
/// rule 9a has nothing handled there. Only the look is left. Without it the pull goes on
/// (recorded in the report).
#[tokio::test]
async fn a_device_shown_something_else_at_its_first_look_than_the_taker_signed_stops() {
    let three = three().await;
    let end = unfinished_a_over_a_row(&three).await;
    let at = end + 1;
    round_of(&three.vault, &three.vault.b).await;
    three.vault.relay.serve_instead(
        &three.vault.creds.vault_id.to_b64(),
        at,
        b"another op".to_vec(),
        Some(&token_of(&three, A)),
    );
    round_of(&three.vault, &three.c).await;
    {
        let c = three.c.lock();
        let entry = unverified_of(&c, 1).expect("waits");
        assert_eq!(entry.look, head::Look::Done);
        let looked: Vec<u64> = c
            .prepare("SELECT pos FROM sync_seen_ops WHERE looked = 1")
            .expect("rows")
            .query_map([], |r| r.get::<_, i64>(0).map(|p| p as u64))
            .expect("rows")
            .map(|p| p.expect("pos"))
            .collect();
        assert_eq!(looked, vec![at]);
    }
    takeover_by(&three, B, Some(1)).await;
    assert_eq!(
        cursor(&three.vault.b.lock()),
        end,
        "the taker's range starts below a-1"
    );
    rounds(&three, &[B], 1).await;

    let problems = rounds(&three, &[C], 3).await;

    let c = three.c.lock();
    assert_eq!(
        state::taken_over_by(&c, 1).expect("mark"),
        Some(2),
        "verified"
    );
    assert!(!head::any_unverified(&c).expect("any"), "{problems:?}");
    assert_eq!(problems[0], Some(SyncProblem::InvalidChain), "{problems:?}");
    assert!(!has_institution(&c, "a-1"));
    assert_eq!(cursor(&c), end, "nothing of the stretch was applied");
}

/// The same stretch for a device that is behind the taker: `a-1` lies at B's base, where no
/// range note is asked for (rule 6 says nothing below the base), and the epoch is marked, so
/// only the look speaks. A device shown what it first saw applies it; shown another op, it stops.
async fn behind_the_takers_cursor(shown_another: bool) -> (Three, u64, Vec<Option<SyncProblem>>) {
    let three = three().await;
    let end = last_seq(&three);
    let sealed = write_and_seal(&three.vault, &three.vault.a, "a-1");
    push(&three.vault.relay, &three.vault.creds, &[sealed]).await;
    round_of(&three.vault, &three.vault.b).await;
    assert_eq!(cursor(&three.vault.b.lock()), end + 1, "B pulled a-1");
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    new_kit(&three, A).await.expect("A changes the key");
    three.vault.relay.set_failing(Route::Pull, None);
    round_of(&three.vault, &three.vault.b).await;
    round_of(&three.vault, &three.c).await;
    assert_eq!(cursor(&three.c.lock()), end, "C is behind");
    takeover_by(&three, B, Some(1)).await;
    {
        let b = three.vault.b.lock();
        assert!(
            range::base_of(&b, 2)
                .expect("base")
                .is_some_and(|base| base > end),
            "a-1 lies at or below the taker's base"
        );
    }
    rounds(&three, &[B], 1).await;
    if shown_another {
        // An op C has applied before, from the start of the log: a valid replay, so nothing but
        // the look refuses it.
        let replay = three.vault.relay.ops()[0].ct.clone();
        three.vault.relay.serve_instead(
            &three.vault.creds.vault_id.to_b64(),
            end + 1,
            replay,
            Some(&token_of(&three, B)),
        );
    }
    let problems = rounds(&three, &[C], 3).await;
    (three, end, problems)
}

#[tokio::test]
async fn a_device_behind_the_takers_cursor_applies_below_it_only_what_it_first_saw() {
    let (three, end, problems) = behind_the_takers_cursor(false).await;
    {
        let c = three.c.lock();
        assert_eq!(
            state::taken_over_by(&c, 1).expect("mark"),
            Some(2),
            "{problems:?}"
        );
        assert!(!head::any_unverified(&c).expect("any"));
        assert!(
            has_institution(&c, "a-1"),
            "what it first saw is applied: {problems:?}"
        );
        assert!(cursor(&c) > end);
    }

    let (three, end, problems) = behind_the_takers_cursor(true).await;

    let c = three.c.lock();
    assert_eq!(
        state::taken_over_by(&c, 1).expect("mark"),
        Some(2),
        "verified: {problems:?}"
    );
    assert!(
        problems.contains(&Some(SyncProblem::InvalidChain)),
        "{problems:?}"
    );
    assert!(!has_institution(&c, "a-1"));
    assert_eq!(cursor(&c), end);
}

// ---- The two findings of the review of Task 5 ---------------------------------------------

/// Rewrites the stored entries of `conn` through `change`.
pub(super) fn change_entries(
    conn: &rusqlite::Connection,
    change: impl Fn(&mut Vec<UnverifiedEpoch>),
) {
    let mut entries = head::unverified_epochs(conn).expect("entries");
    change(&mut entries);
    conn.execute(
        "UPDATE app_config SET value = ?2 WHERE key = ?1",
        rusqlite::params![
            state::UNVERIFIED_EPOCHS_KEY,
            serde_json::to_string(&entries).expect("json")
        ],
    )
    .expect("entries");
}

fn creds_of(three: &Three, id: DeviceId) -> keys::Credentials {
    keys::credentials(&three.device(id).lock())
        .expect("creds")
        .expect("bound")
}

/// A device that had already applied changes past a key change's head when it took the key (the
/// server hid the key change from it) is told so when the head is verified. A head that is dropped
/// as taken over is never verified by its own record, so the drop leaves the same notice.
#[tokio::test]
async fn a_dropped_head_this_device_had_already_passed_leaves_the_overrun_notice() {
    let three = unfinished_a().await;
    let head1 = state::epochs(&three.c.lock()).expect("epochs")[&1];
    change_entries(&three.c.lock(), |entries| {
        entries[0].after = head1 + 2;
    });
    assert_eq!(
        crate::services::sync::rekey::key_change_overrun(&three.c.lock()).expect("notice"),
        None
    );
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;

    let problems = rounds(&three, &[C], 3).await;

    let c = three.c.lock();
    assert_eq!(unverified_of(&c, 1), None, "dropped: {problems:?}");
    assert_eq!(state::taken_over_by(&c, 1).expect("mark"), Some(2));
    let notice = crate::services::sync::rekey::key_change_overrun(&c)
        .expect("notice")
        .expect("the overrun of the dropped head is noted");
    assert_eq!(
        (notice.epoch, notice.head, notice.through),
        (1, head1, head1 + 2)
    );
}

/// C holds A's head (epoch 1) and B's takeover (epoch 2), both unverified, B's version-3 record
/// on the server. `looks` sets the look of each entry by hand, as a read that failed for the
/// network leaves it.
async fn c_holds_both_heads(looks: [head::Look; 2]) -> Three {
    let three = unfinished_a().await;
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;
    crate::services::sync::rekey::pickup::pick_up(&three.vault.relay, &three.c, None, NOW)
        .await
        .expect("C picks the takeover up");
    change_entries(&three.c.lock(), |entries| {
        assert_eq!(
            entries.iter().map(|e| e.epoch).collect::<Vec<_>>(),
            vec![1, 2]
        );
        entries[0].look = looks[0];
        entries[1].look = looks[1];
    });
    three
}

/// A head is dropped as taken over only after this device has had its first look at it: the look
/// is what binds the positions the taker's signature does not cover (spec §2.2, c). A takeover
/// whose record is found while such a look still waits is not verified in that round; the next
/// round looks first.
#[tokio::test]
async fn a_takeover_is_not_verified_while_the_look_of_a_head_it_names_is_pending() {
    let three = c_holds_both_heads([head::Look::Pending, head::Look::Done]).await;

    let checked = head::verify_heads(&three.vault.relay, &three.c, &creds_of(&three, C), NOW)
        .await
        .expect("checked");

    {
        let c = three.c.lock();
        assert_eq!(checked, head::HeadCheck::Waiting);
        assert!(unverified_of(&c, 1).is_some(), "not dropped unlooked");
        assert!(unverified_of(&c, 2).is_some(), "the takeover waits too");
        assert_eq!(state::taken_over_by(&c, 1).expect("mark"), None);
        assert_eq!(range::base_of(&c, 2).expect("base"), None);
    }
    // The next rounds look first, then verify.
    let problems = rounds(&three, &[C], 2).await;
    let c = three.c.lock();
    assert!(!head::any_unverified(&c).expect("any"), "{problems:?}");
    assert_eq!(state::taken_over_by(&c, 1).expect("mark"), Some(2));
}

/// The same for the takeover's own entry: its stretch is looked at before its record is taken.
#[tokio::test]
async fn a_takeover_is_not_verified_while_its_own_look_is_pending() {
    let three = c_holds_both_heads([head::Look::Done, head::Look::Pending]).await;

    let checked = head::verify_heads(&three.vault.relay, &three.c, &creds_of(&three, C), NOW)
        .await
        .expect("checked");

    {
        let c = three.c.lock();
        assert_eq!(checked, head::HeadCheck::Waiting);
        assert!(unverified_of(&c, 1).is_some() && unverified_of(&c, 2).is_some());
        assert_eq!(state::taken_over_by(&c, 1).expect("mark"), None);
    }
    let problems = rounds(&three, &[C], 2).await;
    assert!(
        !head::any_unverified(&three.c.lock()).expect("any"),
        "{problems:?}"
    );
}

/// A look that was given up (a stretch too long or pruned) is no look that is still to come: the
/// takeover verifies, and that device stays where the audit-2 design left it (spec §2.5).
#[tokio::test]
async fn a_given_up_look_does_not_hold_a_takeover_back() {
    let three = c_holds_both_heads([head::Look::None, head::Look::None]).await;

    let checked = head::verify_heads(&three.vault.relay, &three.c, &creds_of(&three, C), NOW)
        .await
        .expect("checked");

    let c = three.c.lock();
    assert_eq!(checked, head::HeadCheck::Clear);
    assert_eq!(state::taken_over_by(&c, 1).expect("mark"), Some(2));
}

// ---- Versions that cannot read a version-3 record (spec §10) -------------------------------

/// A version before this build reads only version-2 records: its look-ahead passes over the
/// takeover's record and remembers how far it read (`scanned`), which is past the record. Updated,
/// the device must find the record all the same: an entry stored without the fields this build
/// writes starts its look-ahead again from where it began.
#[tokio::test]
async fn an_entry_an_older_version_scanned_past_a_takeover_record_finds_it_after_the_update() {
    let three = unfinished_a().await;
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;
    crate::services::sync::rekey::pickup::pick_up(&three.vault.relay, &three.c, None, NOW)
        .await
        .expect("C picks the takeover up");
    let end = last_seq(&three);
    {
        // The entries as the older version stored them: no first look, the look-ahead at the end
        // of the log, nothing noted by a look.
        let c = three.c.lock();
        let stored: String = c
            .query_row(
                "SELECT value FROM app_config WHERE key = ?1",
                [state::UNVERIFIED_EPOCHS_KEY],
                |r| r.get(0),
            )
            .expect("entries");
        let mut entries: Vec<serde_json::Value> = serde_json::from_str(&stored).expect("json");
        assert_eq!(entries.len(), 2);
        for entry in entries.iter_mut() {
            let entry = entry.as_object_mut().expect("object");
            entry.retain(|key, _| {
                matches!(
                    key.as_str(),
                    "epoch" | "head" | "rotation" | "by" | "after" | "scanned" | "refuted" | "own"
                )
            });
            entry.insert("scanned".into(), serde_json::json!(end));
        }
        c.execute(
            "UPDATE app_config SET value = ?2 WHERE key = ?1",
            rusqlite::params![
                state::UNVERIFIED_EPOCHS_KEY,
                serde_json::to_string(&entries).expect("json")
            ],
        )
        .expect("the older version's entries");
        exec(&c, "DELETE FROM sync_seen_ops WHERE looked = 1");
        exec(&c, "UPDATE sync_state SET looked_through = NULL");
    }

    let problems = rounds(&three, &[C], 3).await;

    let c = three.c.lock();
    assert!(
        !head::any_unverified(&c).expect("any"),
        "the record is found: {problems:?}"
    );
    assert_eq!(state::taken_over_by(&c, 1).expect("mark"), Some(2));
    assert_eq!(key_epoch(&c), 2);
}

/// A write placed in a stretch after one device's first look and before the taker's: the taker,
/// shown the vault later, signs it (the stated residual, spec §2.2), and the first device's look
/// at the takeover's own stretch, which lies over the first one, reads the position again. What a
/// device saw first is what binds it: the position was empty then, so the later look adds nothing
/// there, and the pull stops at the op instead of applying it (§2.3, "a device that was shown
/// something else at its own first look stops instead of going along").
#[tokio::test]
async fn a_later_look_adds_nothing_to_a_stretch_already_looked_at() {
    let three = three().await;
    // B wrote a row C has not pulled: C's pull stops there while the head is unverified.
    institution(&three.vault.b.lock(), "b-ahead");
    round_of(&three.vault, &three.vault.b).await;
    let end = last_seq(&three);
    // The server reports a head one above its real end for A's change: one position stays free.
    three.vault.relay.lift_next_rotation_head(1);
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    new_kit(&three, A).await.expect("A changes the key");
    three.vault.relay.set_failing(Route::Pull, None);
    let free = end + 1;
    assert_eq!(
        state::epochs(&three.vault.a.lock()).expect("epochs")[&1],
        free
    );
    // C looks first: B's row is there, the free position is empty.
    round_of(&three.vault, &three.c).await;
    {
        let c = three.c.lock();
        assert_eq!(unverified_of(&c, 1).expect("waits").look, head::Look::Done);
        assert!(seen::looked(&c, end).expect("looked").is_some());
        assert_eq!(seen::looked(&c, free).expect("looked"), None);
        assert_eq!(seen::looked_through(&c).expect("through"), Some(free));
        assert_eq!(cursor(&c), end - 1);
    }
    // An old-key write lands in the free position (a server working with a holder of the old key).
    three.vault.relay.set_accept_retired_writes(true);
    let sealed = write_and_seal(&three.vault, &three.vault.a, "late");
    push(&three.vault.relay, &three.vault.creds, &[sealed]).await;
    assert!(
        three.vault.relay.ops().iter().any(|op| op.seq == free),
        "the write fills the free position"
    );
    // B is shown the key change only now: its first look sees the write, and it takes over.
    round_of(&three.vault, &three.vault.b).await;
    assert!(seen::looked(&three.vault.b.lock(), free)
        .expect("looked")
        .is_some());
    takeover_by(&three, B, Some(1)).await;
    rounds(&three, &[B], 1).await;

    let problems = rounds(&three, &[C], 3).await;

    let c = three.c.lock();
    assert_eq!(
        state::taken_over_by(&c, 1).expect("mark"),
        Some(2),
        "the log is what B signed, so the takeover verifies: {problems:?}"
    );
    assert_eq!(
        seen::looked(&c, free).expect("looked"),
        None,
        "the later look adds nothing where the first found none"
    );
    assert!(
        problems.contains(&Some(SyncProblem::InvalidChain)),
        "{problems:?}"
    );
    assert!(
        has_institution(&c, "b-ahead"),
        "what C first saw is applied"
    );
    assert!(!has_institution(&c, "late"));
    assert_eq!(cursor(&c), end, "the pull stopped before the added write");
}
