//! The first look (takeover design §2.2): a device that learns of a key change whose head it cannot
//! verify yet reads the stretch of the log between its position and that head once, remembers the
//! envelope hash at each position, and from then on its pull accepts in that stretch only what it
//! saw.
//!
//! Which older rule could stop the pull before the look's rule is the question every test that
//! must fail without the look answers in its own comment: `awaits_head` stops the first older-key
//! op past `after` while the head is unverified, rule 6 speaks for positions of a stored range
//! above its base, rule 9a for positions this device handled. The tests that show the look's rule
//! put the pull where none of those speaks.

use rusqlite::Connection;

use super::pull::write_and_seal;
use super::rekey_audit2::{last_seq, push_a_record};
use super::rekey_fixture::*;
use super::*;
use crate::models::sync::SyncProblem;
use crate::services::sync::engine::seen;
use crate::services::sync::engine::snapshots::SnapshotPolicy;
use crate::services::sync::engine::{run_round, RoundMode};
use crate::services::sync::keys;
use crate::services::sync::rekey::head::{self, Look};
use crate::services::sync::rekey::range;
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::RelayError;
use crate::services::sync::state;

fn vault_b64(three: &Three) -> String {
    three.vault.creds.vault_id.to_b64()
}

fn unverified_of(conn: &Connection, epoch: u32) -> Option<head::UnverifiedEpoch> {
    head::unverified_epochs(conn)
        .expect("unverified")
        .into_iter()
        .find(|e| e.epoch == epoch)
}

/// What `conn` saw at each looked position: position and hash, ascending.
fn looked_rows(conn: &Connection) -> Vec<(u64, Vec<u8>)> {
    conn.prepare("SELECT pos, hash FROM sync_seen_ops WHERE looked = 1 ORDER BY pos")
        .expect("rows")
        .query_map([], |r| Ok((r.get::<_, i64>(0)? as u64, r.get(1)?)))
        .expect("rows")
        .map(|row| row.expect("row"))
        .collect()
}

/// The server's ops in `(base, head]`: position and envelope hash.
fn ops_between(three: &Three, base: u64, head: u64) -> Vec<(u64, Vec<u8>)> {
    three
        .vault
        .relay
        .ops()
        .iter()
        .filter(|op| op.seq > base && op.seq <= head)
        .map(|op| (op.seq, envelope_hash(&op.ct).to_vec()))
        .collect()
}

fn pulls(three: &Three) -> usize {
    three
        .vault
        .relay
        .calls()
        .iter()
        .filter(|route| **route == Route::Pull)
        .count()
}

async fn round_ignoring_errors(three: &Three, id: DeviceId) {
    let _ = run_round(
        &three.vault.relay,
        three.device(id),
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        NOW,
        0,
    )
    .await;
}

/// C, removed but holding the old key and token, writes `id`; a server working with it takes it.
async fn write_from_removed_c(three: &Three, id: &str) -> u64 {
    three.vault.relay.set_accept_retired_writes(true);
    let sealed = write_and_seal(&three.vault, &three.c, id);
    let op_id = crate::services::sync::envelope::op_id(&sealed);
    push(&three.vault.relay, &three.vault.creds, &[sealed]).await;
    three
        .vault
        .relay
        .ops()
        .iter()
        .find(|op| op.id == op_id)
        .expect("the server took it")
        .seq
}

fn creds_of(device: &TestConn) -> keys::Credentials {
    keys::credentials(&device.lock())
        .expect("creds")
        .expect("bound")
}

/// A key change of A (C removed) with a stretch of two ops in it (A's `a-1`, C's `c-1`), A's signed
/// record never sent: B, up to date at `end`, has an unverified head for good. Returns `end` and
/// the head.
async fn removal_with_a_stretch(three: &Three) -> (u64, u64) {
    let end = last_seq(three);
    institution(&three.vault.a.lock(), "a-1");
    round_of(&three.vault, &three.vault.a).await;
    institution(&three.c.lock(), "c-1");
    round_of(&three.vault, &three.c).await;
    remove(three, A, &[C]).await.expect("removed");
    let head = *state::epochs(&three.vault.a.lock())
        .expect("epochs")
        .get(&1)
        .expect("the head");
    assert_eq!(head, end + 2);
    (end, head)
}

/// B takes the key, reads the stretch once and notes what it saw, whatever key sealed it. Nothing
/// is applied and the place and the watermark stay where they were.
#[tokio::test]
async fn a_device_looks_at_its_stretch_when_it_takes_a_key() {
    let three = three().await;
    let (end, head) = removal_with_a_stretch(&three).await;

    round_of(&three.vault, &three.vault.b).await;

    let b = three.vault.b.lock();
    assert_eq!(key_epoch(&b), 1, "B took the key");
    let entry = unverified_of(&b, 1).expect("the head is not verified");
    assert_eq!(entry.look, Look::Done);
    let seen_by_b = looked_rows(&b);
    assert_eq!(seen_by_b.len(), 2);
    assert_eq!(seen_by_b, ops_between(&three, end, head));
    assert_eq!(seen::looked_through(&b).expect("through"), Some(head));
    assert_eq!(cursor(&b), end);
    assert_eq!(seen::place(&b).expect("place"), Some(end));
    assert_eq!(seen::watermark(&b).expect("mark"), Some(end));
    assert!(!has_institution(&b, "c-1") && !has_institution(&b, "a-1"));
}

/// The state a verified takeover leaves, by hand: B looked at the stretch (one op, `c-1`, then
/// positions the server lifted the head over and kept free), then its unverified entry is gone and
/// no range is stored, so neither `awaits_head` nor rule 6 speaks. The removed device writes into
/// a free position of the stretch; B saw nothing there, so the pull ends `Invalid`. Without the
/// look the op is applied (an old-key op below the new epoch's start fits its place).
#[tokio::test]
async fn an_op_added_to_a_looked_stretch_stops_the_pull() {
    let three = three().await;
    let end = last_seq(&three);
    institution(&three.c.lock(), "c-1");
    round_of(&three.vault, &three.c).await;
    three.vault.relay.lift_next_rotation_head(3);
    remove(&three, A, &[C]).await.expect("removed");
    round_of(&three.vault, &three.vault.b).await;
    {
        let b = three.vault.b.lock();
        assert_eq!(unverified_of(&b, 1).expect("waiting").look, Look::Done);
        assert_eq!(seen::looked_through(&b).expect("through"), Some(end + 4));
        let rows = looked_rows(&b);
        assert_eq!(
            rows.iter().map(|(pos, _)| *pos).collect::<Vec<_>>(),
            [end + 1]
        );
        assert_eq!(cursor(&b), end, "the pull waited at c-1");
        exec(
            &b,
            &format!(
                "DELETE FROM app_config WHERE key = '{}'",
                state::UNVERIFIED_EPOCHS_KEY
            ),
        );
        assert_eq!(range::base_of(&b, 1).expect("base"), None);
        assert!(head::unverified_epochs(&b).expect("list").is_empty());
    }
    let at = write_from_removed_c(&three, "c-added").await;
    assert_eq!(at, end + 2, "a free position of the stretch");

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(
        report.problem,
        Some(SyncProblem::InvalidChain),
        "{report:?}"
    );
    let b = three.vault.b.lock();
    assert!(!has_institution(&b, "c-added"));
    assert_eq!(cursor(&b), end + 1, "what the look saw was applied");
}

/// B is behind the remover: its stretch (A's `a-1`) lies at or below the remover's base, where no
/// range note applies (rule 6 says nothing there). B looks, then the signed record arrives and the
/// head is verified (`awaits_head` no longer speaks); the server now shows another op, a valid one
/// of C's, at the looked position. Only the look stops it; without it the replacement is applied.
#[tokio::test]
async fn an_op_replaced_in_a_looked_stretch_stops_the_pull() {
    let three = three().await;
    let end = last_seq(&three);
    institution(&three.vault.a.lock(), "a-1");
    round_of(&three.vault, &three.vault.a).await;
    remove(&three, A, &[C]).await.expect("removed");
    let at = end + 1;

    // Round one of B: the record is not on the server yet; B looks and the pull waits.
    round_of(&three.vault, &three.vault.b).await;
    {
        let b = three.vault.b.lock();
        assert_eq!(unverified_of(&b, 1).expect("waiting").look, Look::Done);
        assert_eq!(looked_rows(&b).len(), 1);
        assert_eq!(looked_rows(&b)[0].0, at);
    }
    push_a_record(&three).await;
    let forged = write_and_seal(&three.vault, &three.c, "c-replaces");
    three
        .vault
        .relay
        .serve_instead(&vault_b64(&three), at, forged, None);

    let report = round_of(&three.vault, &three.vault.b).await;

    let b = three.vault.b.lock();
    assert!(
        unverified_of(&b, 1).is_none(),
        "the head was verified, so only the look speaks: {report:?}"
    );
    assert_eq!(
        range::base_of(&b, 1).expect("base"),
        Some(at),
        "at the base"
    );
    assert_eq!(
        report.problem,
        Some(SyncProblem::InvalidChain),
        "{report:?}"
    );
    assert!(!has_institution(&b, "c-replaces"));
}

/// The honest path: the look's notes match what the pull reads, so everything is applied, the
/// notes leave with the cursor, and one round is enough once the record is on the server.
#[tokio::test]
async fn what_the_look_saw_is_applied_once_the_head_is_verified() {
    let three = three().await;
    let (_, head) = removal_with_a_stretch(&three).await;
    round_of(&three.vault, &three.vault.a).await;

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(report.problem, None, "{report:?}");
    let b = three.vault.b.lock();
    assert!(unverified_of(&b, 1).is_none(), "verified in the same round");
    assert!(has_institution(&b, "c-1") && has_institution(&b, "a-1"));
    assert!(cursor(&b) > head);
    assert_eq!(seen::looked_through(&b).expect("through"), None);
    assert!(looked_rows(&b).is_empty());
}

/// A stretch longer than one read gets no look, and is not asked for again.
#[tokio::test]
async fn a_stretch_longer_than_one_read_gets_no_look_and_is_not_asked_again() {
    let three = three().await;
    removal_with_a_stretch(&three).await;
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    round_ignoring_errors(&three, B).await;
    three.vault.relay.set_failing(Route::Pull, None);
    assert_eq!(
        unverified_of(&three.vault.b.lock(), 1)
            .expect("waiting")
            .look,
        Look::Pending
    );
    let creds = creds_of(&three.vault.b);

    // One page is the limit (the real limit is 200 pages of 500: the test makes it small).
    head::look_with(&three.vault.relay, &three.vault.b, &creds, 0)
        .await
        .expect("look");

    {
        let b = three.vault.b.lock();
        assert_eq!(unverified_of(&b, 1).expect("waiting").look, Look::None);
        assert!(looked_rows(&b).is_empty());
        assert_eq!(seen::looked_through(&b).expect("through"), None);
    }
    let before = pulls(&three);
    head::look(&three.vault.relay, &three.vault.b, &creds)
        .await
        .expect("look");
    round_of(&three.vault, &three.vault.b).await;
    assert_eq!(
        unverified_of(&three.vault.b.lock(), 1)
            .expect("waiting")
            .look,
        Look::None
    );
    assert!(looked_rows(&three.vault.b.lock()).is_empty());
    // Two rounds' worth of reads: the look is not among them (the round's own look-ahead and pull
    // are; the direct call above made none).
    let after_look = pulls(&three);
    assert!(after_look > before, "the round reads");
    round_of(&three.vault, &three.vault.b).await;
    assert!(looked_rows(&three.vault.b.lock()).is_empty());
}

/// A stretch the server pruned (`410`) gets no look either.
#[tokio::test]
async fn a_pruned_stretch_gets_no_look() {
    let three = three().await;
    removal_with_a_stretch(&three).await;
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::SnapshotRequired));

    round_ignoring_errors(&three, B).await;

    three.vault.relay.set_failing(Route::Pull, None);
    let b = three.vault.b.lock();
    assert_eq!(unverified_of(&b, 1).expect("waiting").look, Look::None);
    assert!(looked_rows(&b).is_empty());
    assert_eq!(seen::looked_through(&b).expect("through"), None);
}

/// A failure that is not "pruned" or "too long" keeps the look for the next round, and the
/// round goes on without returning it.
#[tokio::test]
async fn a_network_failure_leaves_the_look_pending_and_the_next_round_takes_it() {
    let three = three().await;
    let (end, head) = removal_with_a_stretch(&three).await;
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    round_ignoring_errors(&three, B).await;
    {
        let b = three.vault.b.lock();
        assert_eq!(unverified_of(&b, 1).expect("waiting").look, Look::Pending);
        assert!(looked_rows(&b).is_empty());
    }
    three.vault.relay.set_failing(Route::Pull, None);

    round_of(&three.vault, &three.vault.b).await;

    let b = three.vault.b.lock();
    assert_eq!(unverified_of(&b, 1).expect("waiting").look, Look::Done);
    assert_eq!(looked_rows(&b), ops_between(&three, end, head));
}

/// The look is the first read of the round after the pickup: one failing pull is spent on it (the
/// look stays pending and the round, which does not return that failure, goes on). Were the
/// look-ahead first, the failure would end the round with an error and the look would be taken.
#[tokio::test]
async fn the_look_runs_before_the_heads_are_verified_and_before_the_pull() {
    let three = three().await;
    removal_with_a_stretch(&three).await;
    three
        .vault
        .relay
        .fail_next(Route::Pull, RelayError::Network("once".into()));

    let result = run_round(
        &three.vault.relay,
        &three.vault.b,
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        NOW,
        0,
    )
    .await;

    assert!(result.is_ok(), "the failure fell on the look: {result:?}");
    let b = three.vault.b.lock();
    assert_eq!(key_epoch(&b), 1);
    assert_eq!(
        unverified_of(&b, 1).expect("waiting").look,
        Look::Pending,
        "the look comes first and did not get its read"
    );
}

/// An entry with no head (a Kit joiner that found no bundle) has nothing to look at: no look and
/// no call.
#[tokio::test]
async fn a_kit_joiner_without_a_head_has_no_look() {
    let three = three().await;
    {
        let b = three.vault.b.lock();
        head::note_unverified(&b, 2, None, None, A, 0).expect("entry");
    }
    let creds = creds_of(&three.vault.b);
    let before = three.vault.relay.calls().len();

    head::look(&three.vault.relay, &three.vault.b, &creds)
        .await
        .expect("look");

    assert_eq!(
        unverified_of(&three.vault.b.lock(), 2).expect("entry").look,
        Look::None
    );
    assert_eq!(three.vault.relay.calls().len(), before, "no call");
}

/// An entry made by `require_ranges` (a replace puts a device behind a head it verified) starts
/// with its look pending and takes it like any other.
#[tokio::test]
async fn an_entry_made_after_a_replace_gets_its_look() {
    let three = three().await;
    let (end, head) = removal_with_a_stretch(&three).await;
    round_of(&three.vault, &three.vault.a).await;
    let report = round_of(&three.vault, &three.vault.b).await;
    assert_eq!(report.problem, None, "{report:?}");
    {
        let b = three.vault.b.lock();
        assert!(unverified_of(&b, 1).is_none());
        head::require_ranges(&b, end, true).expect("entry");
        assert_eq!(unverified_of(&b, 1).expect("again").look, Look::Pending);
    }
    let creds = creds_of(&three.vault.b);

    head::look(&three.vault.relay, &three.vault.b, &creds)
        .await
        .expect("look");

    let b = three.vault.b.lock();
    assert_eq!(unverified_of(&b, 1).expect("entry").look, Look::Done);
    assert_eq!(looked_rows(&b), ops_between(&three, end, head));
}
