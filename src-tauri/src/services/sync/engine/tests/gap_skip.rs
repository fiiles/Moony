//! Audit M3's way out (Task 17): a held gap is noted with the time this device first held it and
//! the days it was seen standing, is forgotten once its author's head passes it, and is due once it
//! has stood `GAP_SKIP_AFTER_SECS` and was seen on `GAP_SKIP_AFTER_DAYS` distinct days
//! (`gaps::skip_due`; a round calls it, `gap_skip_round.rs`). The skip moves the author's head so
//! the held envelopes apply at the next pull, records the miss (a clean snapshot heals it), and so
//! releases the cursor that held the refetch tail. A change whose parent never arrives is held and
//! skipped the same way, the envelope itself skipped.

use super::gaps::withhold_one_of_a;
use super::runtime::write_and_seal;
use super::*;
use crate::models::sync::{SyncPhase, SyncProblem};
use crate::services::sync::chain::gaps::{
    forget_healed_gaps, held_gaps, note_held_gap, skip_due, GapKind, HeldGap, GAP_SKIP_AFTER_SECS,
};
use crate::services::sync::chain::EnvelopeMeta;
use crate::services::sync::changeset::SqlValue;
use crate::services::sync::engine::pull::{pull_all, pull_pages, PULL_PAGE};
use crate::services::sync::engine::snapshots::{dump_sealed, SnapshotPolicy};
use crate::services::sync::engine::status::{problem_of_pull, status, Runtime};
use crate::services::sync::engine::{run_round, PullEnd, PullReport, RoundMode};
use crate::services::sync::hlc::Clock;

pub(super) const DAY: i64 = 86_400;

/// The skipped change's miss (`state::skipped_miss`); a skip never sets the below-barrier one.
pub(super) fn missed(conn: &Connection) -> Option<u64> {
    let sync = state::load(conn).expect("state").expect("row");
    assert_eq!(
        sync.missed_below_barrier, None,
        "a skip is no below-barrier miss"
    );
    state::skipped_miss(conn).expect("skipped miss")
}

/// `B` writes `b1` and `b2`; the relay withholds `b1` (op 1), so `A` holds `b2` (op 2) as a gap.
pub(super) async fn b1_withheld(vault: &Vault) {
    let b1 = write_and_seal(vault, &vault.b, "b1");
    let b2 = write_and_seal(vault, &vault.b, "b2");
    push(&vault.relay, &vault.creds, &[b1, b2]).await;
    vault.relay.drop_op(1);
}

/// The first moment a hold first seen at `NOW` can be due.
pub(super) const AT: i64 = NOW + GAP_SKIP_AFTER_SECS;

pub(super) async fn pull_at(vault: &Vault, device: &TestConn, at: i64) -> PullReport {
    pull_all(&vault.relay, device, &vault.creds, at)
        .await
        .expect("pull")
}

/// `device` pulls on the two days after `NOW`: what it first held at `NOW` was then seen standing
/// on three days.
pub(super) async fn seen_on_three_days(vault: &Vault, device: &TestConn) {
    for day in 1..=2 {
        pull_at(vault, device, NOW + day * DAY).await;
    }
}

pub(super) fn skipped_at(device: &TestConn, at: i64) -> Vec<DeviceId> {
    skip_due(&device.lock(), at).expect("skip due")
}

fn days_seen(device: &TestConn, author: DeviceId) -> u32 {
    held_gaps(&device.lock())
        .expect("held gaps")
        .into_iter()
        .find(|gap| gap.device == author)
        .expect("held")
        .days_seen
}

fn meta_of(device: DeviceId, seq: u64, position: u64) -> EnvelopeMeta {
    EnvelopeMeta {
        device,
        seq,
        prev: Some([1; 32]),
        hash: [2; 32],
        schema: 0,
        barrier: 0,
        position,
    }
}

#[tokio::test]
async fn a_held_gap_is_noted_once_with_its_first_time() {
    let vault = vault().await;
    b1_withheld(&vault).await;

    let first = pull_all(&vault.relay, &vault.a, &vault.creds, NOW)
        .await
        .expect("first pull");
    let later = NOW + 3 * DAY;
    let second = pull_all(&vault.relay, &vault.a, &vault.creds, later)
        .await
        .expect("second pull");

    assert_eq!(
        (first.end(), second.end()),
        (PullEnd::Waiting, PullEnd::Waiting)
    );
    let gaps = held_gaps(&vault.a.lock()).expect("held gaps");
    assert_eq!(gaps.len(), 1, "{gaps:?}");
    let gap = &gaps[0];
    assert_eq!(gap.device, B);
    assert_eq!(gap.kind, GapKind::Missing);
    assert_eq!((gap.held_seq, gap.position), (2, 2));
    assert!(gap.held_prev.is_some());
    assert_eq!(gap.since, NOW, "the first time is kept");
}

#[tokio::test]
async fn a_lower_held_envelope_of_the_same_author_takes_its_place_and_keeps_the_time() {
    let vault = vault().await;
    let a = vault.a.lock();
    let meta = |seq: u64, position: u64| EnvelopeMeta {
        device: B,
        seq,
        prev: Some([seq as u8; 32]),
        hash: [9; 32],
        schema: 0,
        barrier: 0,
        position,
    };
    note_held_gap(&a, &meta(4, 3), GapKind::Missing, NOW).expect("note 4");
    note_held_gap(&a, &meta(3, 7), GapKind::Missing, NOW + DAY).expect("note 3");
    note_held_gap(&a, &meta(5, 9), GapKind::Missing, NOW + 2 * DAY).expect("note 5");

    let gaps = held_gaps(&a).expect("held gaps");
    assert_eq!(
        gaps,
        vec![HeldGap {
            device: B,
            kind: GapKind::Missing,
            held_seq: 3,
            held_prev: Some([3; 32]),
            held_hash: [9; 32],
            position: 7,
            since: NOW,
            dated_ms: None,
            days_seen: 3,
            seen_day: Some((NOW + 2 * DAY).div_euclid(DAY)),
        }]
    );
}

/// Audit of 2026-12-21, A2: a lower envelope held for another reason is another hold. `B`'s
/// envelope 4 waited four days for a missing one when its envelope 3 arrives and waits for a
/// parent: that hold starts its own time and days and does not take over the four days, so the
/// round that first met it does not give it up and a later pull can still apply it.
#[tokio::test]
async fn a_lower_envelope_held_for_another_reason_starts_its_own_time() {
    let vault = vault().await;
    let a = vault.a.lock();
    for day in 0..=3 {
        note_held_gap(&a, &meta_of(B, 4, 3), GapKind::Missing, NOW + day * DAY).expect("missing");
    }
    let later = NOW + 3 * DAY + 60;
    assert!(held_gaps(&a).expect("held gaps")[0].due(later));

    note_held_gap(&a, &meta_of(B, 3, 7), GapKind::Parent, later).expect("parent");

    let gaps = held_gaps(&a).expect("held gaps");
    assert_eq!(gaps.len(), 1, "{gaps:?}");
    let gap = &gaps[0];
    assert_eq!(
        (gap.kind, gap.held_seq, gap.position),
        (GapKind::Parent, 3, 7)
    );
    assert_eq!((gap.since, gap.days_seen), (later, 1), "its own time");
    assert!(!gap.due(later));
    assert!(skip_due(&a, later).expect("skip due").is_empty());
}

#[tokio::test]
async fn a_hold_is_not_due_before_three_days() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_at(&vault, &vault.a, NOW).await;
    seen_on_three_days(&vault, &vault.a).await;
    let before = sync_rows(&vault.a.lock());
    let gaps_before = held_gaps(&vault.a.lock()).expect("held gaps");
    assert!(!gaps_before[0].due(AT - 1) && gaps_before[0].due(AT));
    assert_eq!(gaps_before[0].skips_at(), AT);

    let skipped = skipped_at(&vault.a, AT - 1);

    assert!(skipped.is_empty(), "one second before: {skipped:?}");
    let a = vault.a.lock();
    assert_eq!(sync_rows(&a), before, "nothing changed");
    assert_eq!(held_gaps(&a).expect("held gaps"), gaps_before);
    assert_eq!(missed(&a), None);
}

#[tokio::test]
async fn a_hold_seen_on_three_days_is_skipped_after_three_days() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    let first = pull_at(&vault, &vault.a, NOW).await;
    assert!(!first.may_snapshot());
    seen_on_three_days(&vault, &vault.a).await;

    assert_eq!(skipped_at(&vault.a, AT), vec![B]);
    {
        let a = vault.a.lock();
        assert!(held_gaps(&a).expect("held gaps").is_empty());
        assert_eq!(missed(&a), Some(2), "the miss is the held position");
        assert_eq!(head(&a, B).map(|h| h.0), Some(1));
        assert_eq!(
            state::local_skip(&a).expect("local skip"),
            Some((NOW, AT)),
            "the hold's first time and when it was skipped"
        );
    }
    let next = pull_at(&vault, &vault.a, AT).await;

    assert!(next.done(), "{next:?}");
    assert_eq!(next.applied, 1);
    assert!(next.may_snapshot(), "the gap no longer holds the pull");
    let a = vault.a.lock();
    assert_eq!(cursor(&a), 2, "the cursor moved past the held envelope");
    assert!(has_institution(&a, "b2"));
    assert!(
        !has_institution(&a, "b1"),
        "the skipped change stays missing"
    );
    assert_eq!(head(&a, B).map(|h| h.0), Some(2));
    assert_eq!(missed(&a), Some(2), "until a clean snapshot heals it");
    assert!(held_gaps(&a).expect("held gaps").is_empty());
}

/// Review focus 1: the device's clock is set a month forward after a change was first held. The
/// time has passed, but the hold was seen on two days only: no skip in that round, nor in another
/// on the same new day. The day after, it is.
#[tokio::test]
async fn a_forward_jump_of_the_clock_does_not_skip() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_at(&vault, &vault.a, NOW).await;
    let jumped = NOW + 30 * DAY;

    pull_at(&vault, &vault.a, jumped).await;
    assert!(skipped_at(&vault.a, jumped).is_empty());
    pull_at(&vault, &vault.a, jumped + 60).await;
    assert!(skipped_at(&vault.a, jumped + 60).is_empty());

    assert_eq!(days_seen(&vault.a, B), 2);
    assert_eq!(missed(&vault.a.lock()), None);
    pull_at(&vault, &vault.a, jumped + DAY).await;
    assert_eq!(skipped_at(&vault.a, jumped + DAY), vec![B]);
}

/// Audit of 2026-12-21, A1, an accepted limit (ADR 0043): a jump adds one day, so a hold already
/// seen on two days is due after one jump of three days or more. Nothing on the device tells such
/// a jump from days that passed.
#[tokio::test]
async fn one_forward_jump_is_enough_for_a_hold_seen_on_two_days() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_at(&vault, &vault.a, NOW).await;
    pull_at(&vault, &vault.a, NOW + DAY).await;
    assert!(skipped_at(&vault.a, NOW + DAY).is_empty());
    let jumped = NOW + 4 * DAY;

    pull_at(&vault, &vault.a, jumped).await;

    assert_eq!(days_seen(&vault.a, B), 3);
    assert_eq!(skipped_at(&vault.a, jumped), vec![B]);
}

#[tokio::test]
async fn a_second_round_on_the_same_day_counts_nothing() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    let midnight = NOW - NOW.rem_euclid(DAY);

    for at in [midnight, midnight + 3_600, midnight + DAY - 1] {
        pull_at(&vault, &vault.a, at).await;
    }

    assert_eq!(days_seen(&vault.a, B), 1);
    pull_at(&vault, &vault.a, midnight + DAY).await;
    assert_eq!(days_seen(&vault.a, B), 2, "the next day counts");
}

/// Review focus 3: the clock is set back after the first sighting. Nothing is counted, and the
/// hold stays however often it is seen.
#[tokio::test]
async fn a_clock_set_back_counts_nothing_and_holds() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_at(&vault, &vault.a, NOW).await;

    for day in [5, 4, 3] {
        pull_at(&vault, &vault.a, NOW - day * DAY).await;
        assert!(skipped_at(&vault.a, NOW - day * DAY).is_empty());
    }

    assert_eq!(days_seen(&vault.a, B), 1);
    let gaps = held_gaps(&vault.a.lock()).expect("held gaps");
    assert_eq!((gaps.len(), gaps[0].since), (1, NOW));
    assert_eq!(missed(&vault.a.lock()), None);
}

/// Review focus 2: a phone opened once a week skips at its third opening, not before.
#[tokio::test]
async fn a_device_opened_once_a_week_skips_at_its_third_opening() {
    let vault = vault().await;
    b1_withheld(&vault).await;

    pull_at(&vault, &vault.a, NOW).await;
    assert!(skipped_at(&vault.a, NOW).is_empty());
    pull_at(&vault, &vault.a, NOW + 7 * DAY).await;
    assert!(
        skipped_at(&vault.a, NOW + 7 * DAY).is_empty(),
        "seen on two days"
    );
    pull_at(&vault, &vault.a, NOW + 14 * DAY).await;

    assert_eq!(skipped_at(&vault.a, NOW + 14 * DAY), vec![B]);
}

/// Review focus 6: a record written before the days were counted has no count in its JSON. It
/// reads as seen on one day, the day it is next seen, and waits its three days from then.
#[tokio::test]
async fn a_record_from_before_the_day_count_reads_as_one_day() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_at(&vault, &vault.a, NOW).await;
    let old = NOW - 20 * DAY;
    {
        let a = vault.a.lock();
        let key = format!("sync.held_gap.{}", B.to_hex());
        let value: String = a
            .query_row("SELECT value FROM app_config WHERE key = ?1", [&key], |r| {
                r.get(0)
            })
            .expect("record");
        let mut json: serde_json::Value = serde_json::from_str(&value).expect("json");
        let fields = json.as_object_mut().expect("object");
        assert!(fields.remove("days").is_some() && fields.remove("day").is_some());
        fields.insert("since".into(), old.into());
        a.execute(
            "UPDATE app_config SET value = ?2 WHERE key = ?1",
            params![key, json.to_string()],
        )
        .expect("write the old form");
    }
    assert_eq!(days_seen(&vault.a, B), 1);
    assert!(
        skipped_at(&vault.a, NOW).is_empty(),
        "held for twenty days, seen on one"
    );

    pull_at(&vault, &vault.a, NOW).await;
    assert_eq!(days_seen(&vault.a, B), 1, "today is its first day");
    pull_at(&vault, &vault.a, NOW + DAY).await;
    assert!(skipped_at(&vault.a, NOW + DAY).is_empty());
    pull_at(&vault, &vault.a, NOW + 2 * DAY).await;

    assert_eq!(skipped_at(&vault.a, NOW + 2 * DAY), vec![B]);
    assert_eq!(
        state::local_skip(&vault.a.lock()).expect("local skip"),
        Some((old, NOW + 2 * DAY)),
        "its first time is kept"
    );
}

/// Review focus 4: two devices' holds become due together. Both are skipped by one call, and both
/// devices' later changes apply at the next pull.
#[tokio::test]
async fn two_due_holds_are_skipped_in_one_call() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    let c2 = forge(&vault.creds, &changeset(C, 2, Some([5; 32]), vec![]));
    push(&vault.relay, &vault.creds, &[c2]).await;
    let first = pull_at(&vault, &vault.a, NOW).await;
    assert_eq!(first.gaps, 2);
    seen_on_three_days(&vault, &vault.a).await;

    let mut skipped = skipped_at(&vault.a, AT);
    skipped.sort_by_key(|device| device.0);

    assert_eq!(skipped, vec![B, C]);
    let next = pull_at(&vault, &vault.a, AT).await;
    assert!(next.done(), "{next:?}");
    assert_eq!(next.applied, 2);
    let a = vault.a.lock();
    assert_eq!(head(&a, B).map(|h| h.0), Some(2));
    assert_eq!(head(&a, C).map(|h| h.0), Some(2));
    assert_eq!(missed(&a), Some(3), "the newest held position");
    assert!(held_gaps(&a).expect("held gaps").is_empty());
}

/// A hold whose author's head reached it before the skip ran is forgotten, not skipped: nothing is
/// recorded as missed. Nor is anything skipped of an author with no hold.
#[tokio::test]
async fn a_hold_that_healed_meanwhile_is_forgotten_not_skipped() {
    let vault = vault().await;
    {
        let a = vault.a.lock();
        for day in 0..3 {
            note_held_gap(&a, &meta_of(B, 3, 5), GapKind::Missing, NOW + day * DAY).expect("B");
        }
        a.execute(
            "INSERT INTO sync_heads (device, seq, hash) VALUES (?1, 2, ?2)",
            params![B.0.to_vec(), vec![1u8; 32]],
        )
        .expect("B's head reached the gap");
    }
    let before = head(&vault.a.lock(), B);

    assert!(skipped_at(&vault.a, AT).is_empty());

    let a = vault.a.lock();
    assert!(
        held_gaps(&a).expect("held gaps").is_empty(),
        "the record goes"
    );
    assert_eq!(head(&a, B), before, "the head is left where it was");
    assert_eq!(missed(&a), None);
    assert_eq!(state::local_skip(&a).expect("local skip"), None);
}

/// The missing envelope arrives before the hold is due: the pull forgets the record, and nothing
/// is left to skip when its time comes.
#[tokio::test]
async fn a_change_that_arrived_is_never_skipped() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_at(&vault, &vault.a, NOW).await;
    vault.relay.replay_op(1);
    seen_on_three_days(&vault, &vault.a).await;
    let before = sync_rows(&vault.a.lock());

    assert!(skipped_at(&vault.a, AT).is_empty());

    let a = vault.a.lock();
    assert_eq!(sync_rows(&a), before);
    assert_eq!(missed(&a), None);
    assert!(has_institution(&a, "b1") && has_institution(&a, "b2"));
}

#[tokio::test]
async fn a_gap_that_heals_forgets_its_record() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_all(&vault.relay, &vault.a, &vault.creds, NOW)
        .await
        .expect("pull");
    assert_eq!(held_gaps(&vault.a.lock()).expect("held gaps").len(), 1);

    // The relay serves the missing envelope after all (at a later position).
    vault.relay.replay_op(1);
    let first = pull_all(&vault.relay, &vault.a, &vault.creds, NOW + DAY)
        .await
        .expect("pull");
    assert_eq!(
        first.end(),
        PullEnd::Waiting,
        "b2 waited before b1's replay"
    );
    assert!(
        held_gaps(&vault.a.lock()).expect("held gaps").is_empty(),
        "b1 applied: the head reached the gap"
    );
    let second = pull_all(&vault.relay, &vault.a, &vault.creds, NOW + DAY)
        .await
        .expect("pull");

    assert!(second.done(), "{second:?}");
    let a = vault.a.lock();
    assert!(has_institution(&a, "b1") && has_institution(&a, "b2"));
    assert!(held_gaps(&a).expect("held gaps").is_empty());
    assert_eq!(missed(&a), None);
}

#[test]
fn forget_healed_gaps_drops_only_authors_whose_head_reached_the_gap() {
    let conn = crate::services::sync::test_support::migrated();
    state::enable(&conn, A).expect("enable");
    let meta = |device, seq: u64| EnvelopeMeta {
        device,
        seq,
        prev: Some([1; 32]),
        hash: [2; 32],
        schema: 0,
        barrier: 0,
        position: 5,
    };
    note_held_gap(&conn, &meta(B, 3), GapKind::Missing, NOW).expect("B");
    note_held_gap(&conn, &meta(C, 3), GapKind::Missing, NOW).expect("C");
    conn.execute(
        "INSERT INTO sync_heads (device, seq, hash) VALUES (?1, 2, ?2), (?3, 1, ?2)",
        params![B.0.to_vec(), vec![1u8; 32], C.0.to_vec()],
    )
    .expect("heads");

    assert_eq!(forget_healed_gaps(&conn).expect("forget"), 1);

    let left: Vec<DeviceId> = held_gaps(&conn)
        .expect("held gaps")
        .into_iter()
        .map(|g| g.device)
        .collect();
    assert_eq!(left, vec![C]);
}

#[tokio::test]
async fn a_clean_snapshot_heals_a_skipped_change() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_at(&vault, &vault.a, NOW).await;
    seen_on_three_days(&vault, &vault.a).await;
    let at = AT;
    assert_eq!(skipped_at(&vault.a, at), vec![B]);
    pull_at(&vault, &vault.a, at).await;
    assert_eq!(missed(&vault.a.lock()), Some(2));

    // B wrote b1, so it has no miss: its snapshot dumped past position 2 heals A's.
    pull_all(&vault.relay, &vault.b, &vault.creds, at)
        .await
        .expect("B pulls its own echo");
    // b1 never comes back to B either (the relay withholds it), so it stays unsent there; the
    // dump waits for an empty `sync_unsent`, which this stand-in for a clean device skips.
    exec(&vault.b.lock(), "DELETE FROM sync_unsent");
    let sealed = dump_sealed(&vault.b.lock(), &vault.creds).expect("dump B");
    assert!(sealed.seq >= 2, "dumped past the position: {}", sealed.seq);
    vault
        .relay
        .put_snapshot(&vault.creds.auth(), sealed.seq, sealed.bytes)
        .await
        .expect("put snapshot");

    let report = run_round(
        &vault.relay,
        &vault.a,
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        at,
        0,
    )
    .await
    .expect("round");

    assert!(report.restored, "{report:?}");
    let a = vault.a.lock();
    assert_eq!(missed(&a), None, "healed");
    assert!(
        has_institution(&a, "b1"),
        "the skipped change came with the snapshot"
    );
}

/// A change whose parent never arrives waits like a gap; once due, the change itself is skipped
/// (its author's later envelopes then apply) and recorded as missed.
#[tokio::test]
async fn a_change_whose_parent_never_arrives_is_skipped_itself() {
    let vault = vault().await;
    let g = Clock {
        hlc: 1_000 << 16,
        device: C,
    };
    let payment = row(
        "bank_transactions",
        "t1",
        g,
        &[
            ("bank_account_id", text("acc-gone")),
            ("tx_type", text("debit")),
            ("amount", text("-10.00")),
            ("currency", text("CZK")),
            ("booking_date", SqlValue::Integer(1_767_225_600)),
        ],
    );
    let c1_cs = changeset(C, 1, None, vec![payment]);
    let c1 = forge(&vault.creds, &c1_cs);
    let c1_hash = crate::services::sync::envelope::envelope_hash(&c1);
    let c2 = forge(&vault.creds, &changeset(C, 2, Some(c1_hash), vec![]));
    push(&vault.relay, &vault.creds, &[c1, c2]).await;

    let first = pull_all(&vault.relay, &vault.a, &vault.creds, NOW)
        .await
        .expect("pull");
    assert_eq!(first.end(), PullEnd::Waiting);
    assert_eq!(first.gaps, 2, "C1 waits for its parent, C2 for C1");
    let gaps = held_gaps(&vault.a.lock()).expect("held gaps");
    assert_eq!(gaps.len(), 1, "{gaps:?}");
    assert_eq!(
        (
            gaps[0].device,
            gaps[0].kind,
            gaps[0].held_seq,
            gaps[0].position
        ),
        (C, GapKind::Parent, 1, 1)
    );

    seen_on_three_days(&vault, &vault.a).await;
    assert!(skipped_at(&vault.a, AT - 1).is_empty(), "early");
    let at = AT;
    assert_eq!(skipped_at(&vault.a, at), vec![C]);
    let next = pull_at(&vault, &vault.a, at).await;

    assert!(next.done(), "{next:?}");
    let a = vault.a.lock();
    assert_eq!(cursor(&a), 2);
    assert_eq!(
        head(&a, C).map(|h| h.0),
        Some(2),
        "C2 applied after the skip"
    );
    assert_eq!(
        count(&a, "SELECT COUNT(*) FROM bank_transactions WHERE id = 't1'"),
        0
    );
    assert_eq!(missed(&a), Some(1), "the skipped change is the miss");
    assert!(held_gaps(&a).expect("held gaps").is_empty());
}

/// Task 15 review (minor 8): while a gap is held, every pull fetches again from the held envelope;
/// a tail past the page limit ends the pull unfinished, which must not read as "up to date".
#[tokio::test]
async fn an_unfinished_pull_behind_a_gap_shows_the_gap() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    // More than one page after the held envelope, of C's.
    let mut prev = None;
    let mut cts = Vec::new();
    for seq in 1..=(PULL_PAGE as u64 + 5) {
        let ct = forge(&vault.creds, &changeset(C, seq, prev, vec![]));
        prev = Some(crate::services::sync::envelope::envelope_hash(&ct));
        cts.push(ct);
    }
    push(&vault.relay, &vault.creds, &cts).await;

    let pull = pull_pages(&vault.relay, &vault.a, &vault.creds, NOW, 1)
        .await
        .expect("pull");

    assert_eq!(pull.end(), PullEnd::Unfinished);
    assert!(pull.gaps > 0);
    assert_eq!(problem_of_pull(&pull), Some(SyncProblem::Gap));
    let runtime = Runtime {
        problem: problem_of_pull(&pull),
        ..Runtime::default()
    };
    let shown = status(&vault.a.lock(), &runtime).expect("status");
    assert_eq!(shown.phase, SyncPhase::Waiting);
    assert_eq!(
        cursor(&vault.a.lock()),
        0,
        "the held envelope keeps the cursor"
    );

    // Skipping releases it: the next full pull reaches the head.
    for day in 1..=2 {
        pull_pages(&vault.relay, &vault.a, &vault.creds, NOW + day * DAY, 1)
            .await
            .expect("pull");
    }
    let at = AT;
    assert_eq!(skipped_at(&vault.a, at), vec![B]);
    let next = pull_at(&vault, &vault.a, at).await;
    assert!(next.done(), "{next:?}");
    assert_eq!(cursor(&vault.a.lock()), PULL_PAGE as u64 + 7);
}

/// A pull that reaches the relay's end with nothing waiting leaves no gap behind, even one whose
/// author's head never moved (the relay no longer serves anything held).
#[tokio::test]
async fn a_pull_with_nothing_waiting_forgets_every_gap() {
    let vault = vault().await;
    withhold_one_of_a(&vault).await;
    pull_all(&vault.relay, &vault.b, &vault.creds, NOW)
        .await
        .expect("pull");
    assert_eq!(held_gaps(&vault.b.lock()).expect("held gaps").len(), 1);
    let last = vault.relay.ops().last().expect("ops").seq;
    vault.relay.forget_op(last);

    let pull = pull_all(&vault.relay, &vault.b, &vault.creds, NOW)
        .await
        .expect("pull");

    assert!(pull.done(), "{pull:?}");
    assert!(held_gaps(&vault.b.lock()).expect("held gaps").is_empty());
}

/// Turning sync off forgets the held gaps with the rest of the sync rows.
#[tokio::test]
async fn turning_sync_off_forgets_held_gaps() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_all(&vault.relay, &vault.a, &vault.creds, NOW)
        .await
        .expect("pull");

    state::disable(&vault.a.lock()).expect("disable");

    assert!(held_gaps(&vault.a.lock()).expect("held gaps").is_empty());
}

/// A completed replace starts the chain over: the held gaps go with the other engine marks.
#[tokio::test]
async fn a_replace_forgets_held_gaps() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_all(&vault.relay, &vault.a, &vault.creds, NOW)
        .await
        .expect("pull");

    state::reset_engine_marks(&vault.a.lock()).expect("reset");

    assert!(held_gaps(&vault.a.lock()).expect("held gaps").is_empty());
}

/// Settings sees the author's name and the earliest day the hold is skipped.
#[tokio::test]
async fn the_view_names_the_device_and_the_day_it_will_be_skipped() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_all(&vault.relay, &vault.a, &vault.creds, NOW)
        .await
        .expect("pull");
    exec(
        &vault.a.lock(),
        &format!(
            "INSERT INTO sync_devices (id, name, platform, app_version, joined_at) \
             VALUES ('{}', 'Work laptop', 'macos', '1.3.0', 0)",
            B.to_hex()
        ),
    );

    let views = crate::services::sync::chain::gaps::held_gap_views(&vault.a.lock()).expect("views");

    assert_eq!(views.len(), 1);
    let view = &views[0];
    assert_eq!(view.device_id, B.to_hex());
    assert_eq!(view.device_name.as_deref(), Some("Work laptop"));
    assert_eq!(view.kind, crate::models::sync::HeldGapKind::Missing);
    assert_eq!((view.since, view.skips_at), (NOW, NOW + 3 * DAY));
}

/// Final review A, minor 4: a drain round whose pull ends clean writes no held-gap record when
/// there is none, so a guard that closed all of `app_config` (its triggers failed) does not fail
/// the repair's drain.
#[tokio::test]
async fn a_clean_drain_round_writes_nothing_to_a_closed_app_config() {
    let vault = vault().await;
    vault
        .a
        .lock()
        .authorizer(Some(|ctx: rusqlite::hooks::AuthContext<'_>| {
            crate::services::sync::capture::guard::decide(&ctx.action, ctx.database_name, true)
        }))
        .expect("authorizer");

    let report = run_round(
        &vault.relay,
        &vault.a,
        &mut SnapshotPolicy::default(),
        RoundMode::Drain,
        NOW,
        0,
    )
    .await
    .expect("the drain round runs");

    assert!(report.pull.as_ref().is_some_and(|p| p.done()), "{report:?}");
    assert_eq!(report.problem, None);
}
