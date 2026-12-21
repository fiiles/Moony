//! Task 17 fix round 1. I1: a skipped change's miss never holds a snapshot upload back; it travels
//! in the header, so no device heals from that snapshot and a restorer inherits it, and a clean
//! device's snapshot heals every device. I2: while a skip's miss stands, a change newly held for
//! a parent is due once a second pull finds it standing. I3: the view says how many changes a skip
//! gives up.

use super::gap_skip::{b1_withheld, missed, pull_at, seen_on_three_days, skipped_at, DAY};
use super::runtime::write_and_seal;
use super::*;
use crate::models::sync::HeldGapKind;
use crate::services::sync::chain::gaps::{
    self, held_gap_views, held_gaps, GapKind, HeldGap, GAP_SKIP_AFTER_DAYS, GAP_SKIP_AFTER_SECS,
    PARENT_INHERITS_SECS,
};
use crate::services::sync::chain::{may_upload_snapshot, EnvelopeMeta};
use crate::services::sync::engine::pull::pull_all;
use crate::services::sync::engine::snapshots::{dump_sealed, heal_missed, SnapshotPolicy};
use crate::services::sync::engine::{run_round, RoundMode};
use crate::services::sync::registry::keys::{barrier_number, schema_number};
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::VaultInfo;
use crate::services::sync::snapshot::{read_record, Record};

/// A fourth device, joined later from a snapshot.
const D: DeviceId = DeviceId([4; 16]);

const AT: i64 = NOW + GAP_SKIP_AFTER_SECS;

/// `(below-barrier miss, skipped miss)` in the header of `plain`, and the raw text.
fn header_misses(plain: &[u8]) -> (Option<u64>, Option<u64>) {
    let mut input = plain;
    let Some(Record::Devices(devs)) = read_record(&mut input, &[]).expect("devs") else {
        panic!("no devs record");
    };
    match read_record(&mut input, &devs).expect("header") {
        Some(Record::Header {
            missed_below_barrier,
            missed_skipped,
            ..
        }) => (missed_below_barrier, missed_skipped),
        other => panic!("no header: {other:?}"),
    }
}

fn plain_dump(conn: &Connection) -> Vec<u8> {
    let seq = cursor(conn);
    let mut out = Vec::new();
    snapshot::dump(conn, seq, &mut out).expect("dump");
    out
}

async fn info(vault: &Vault) -> VaultInfo {
    vault
        .relay
        .vault_info(&vault.creds.auth())
        .await
        .expect("vault info")
}

/// `A` held B's `b2` (its `b1` is withheld) and skipped it at `AT`; its next pull applied `b2`.
async fn skipped_on_a(vault: &Vault) {
    b1_withheld(vault).await;
    pull_at(vault, &vault.a, NOW).await;
    seen_on_three_days(vault, &vault.a).await;
    assert_eq!(skipped_at(&vault.a, AT), vec![B]);
    assert!(pull_at(vault, &vault.a, AT).await.done());
}

#[tokio::test]
async fn a_skipper_uploads_with_the_miss_and_only_a_clean_snapshot_heals() {
    let vault = vault().await;
    skipped_on_a(&vault).await;
    assert_eq!(missed(&vault.a.lock()), Some(2));
    assert!(may_upload_snapshot(
        &state::load(&vault.a.lock()).expect("load").expect("row")
    ));

    // No device is clean yet: the skipper uploads anyway, the miss in the header.
    let report = run_round(
        &vault.relay,
        &vault.a,
        &mut SnapshotPolicy::default(),
        RoundMode::FirstSnapshot,
        AT,
        0,
    )
    .await
    .expect("round");
    assert!(report.snapshot_uploaded, "{report:?}");
    let plain = plain_dump(&vault.a.lock());
    assert_eq!(header_misses(&plain), (None, Some(2)));
    let text = String::from_utf8_lossy(&plain);
    assert!(
        text.contains(r#""missedBelowBarrier":2"#),
        "older readers see a miss"
    );
    assert!(text.contains(r#""missedSkipped":2"#));

    // A device joining from it inherits the miss, as a skipped one: it may upload too.
    let j = {
        let conn = crate::services::sync::test_support::migrated();
        keys::save_credentials(&conn, &vault.creds).expect("credentials");
        snapshot::join(&conn, D, &mut plain.as_slice(), AT).expect("join");
        TestConn::new(conn)
    };
    {
        let j = j.lock();
        assert_eq!(missed(&j), Some(2), "inherited");
        assert!(!has_institution(&j, "b1"));
        assert!(may_upload_snapshot(
            &state::load(&j).expect("load").expect("row")
        ));
    }

    // That device is not healed by the skipper's snapshot: it lacks the change too.
    let healed = heal_missed(
        &vault.relay,
        &j,
        &vault.creds,
        &mut SnapshotPolicy::default(),
        &info(&vault).await,
        AT,
    )
    .await
    .expect("heal");
    assert!(healed.is_none());
    assert_eq!(missed(&j.lock()), Some(2));

    // B wrote b1 and has no miss: its later snapshot heals both.
    let c1 = forge(&vault.creds, &changeset(C, 1, None, vec![]));
    push(&vault.relay, &vault.creds, &[c1]).await;
    pull_all(&vault.relay, &vault.b, &vault.creds, AT)
        .await
        .expect("B pulls");
    // b1 never comes back to B either; the dump waits for an empty `sync_unsent`.
    exec(&vault.b.lock(), "DELETE FROM sync_unsent");
    let sealed = dump_sealed(&vault.b.lock(), &vault.creds).expect("dump B");
    assert_eq!(sealed.seq, 3);
    vault
        .relay
        .put_snapshot(&vault.creds.auth(), sealed.seq, sealed.bytes)
        .await
        .expect("put snapshot");
    for device in [&vault.a, &j] {
        let healed = heal_missed(
            &vault.relay,
            device,
            &vault.creds,
            &mut SnapshotPolicy::default(),
            &info(&vault).await,
            AT,
        )
        .await
        .expect("heal");
        assert!(healed.is_some());
        let conn = device.lock();
        assert_eq!(missed(&conn), None, "healed");
        assert!(has_institution(&conn, "b1"));
    }
}

/// Final review A, minor 3: a device never downloads its own newest snapshot to heal a miss: the
/// snapshot carries that very miss and cannot heal it.
#[tokio::test]
async fn a_skipper_does_not_download_its_own_snapshot_to_heal() {
    let vault = vault().await;
    skipped_on_a(&vault).await;
    let report = run_round(
        &vault.relay,
        &vault.a,
        &mut SnapshotPolicy::default(),
        RoundMode::FirstSnapshot,
        AT,
        0,
    )
    .await
    .expect("round");
    assert!(report.snapshot_uploaded, "{report:?}");
    let info = info(&vault).await;
    let from = vault.relay.calls().len();

    let healed = heal_missed(
        &vault.relay,
        &vault.a,
        &vault.creds,
        &mut SnapshotPolicy::default(),
        &info,
        AT,
    )
    .await
    .expect("heal");

    assert!(healed.is_none());
    assert!(
        !vault.relay.calls()[from..].contains(&Route::GetSnapshot),
        "its own snapshot is not fetched"
    );
    assert_eq!(missed(&vault.a.lock()), Some(2));
}

#[tokio::test]
async fn a_merge_inherits_a_skipped_miss_above_its_cursor() {
    let vault = vault().await;
    skipped_on_a(&vault).await;
    let plain = plain_dump(&vault.a.lock());

    // B's cursor is still 0: the merge moves it past position 2, so B now lacks what A lacks.
    snapshot::restore_merge(&vault.b.lock(), &mut plain.as_slice(), AT).expect("merge");

    let b = vault.b.lock();
    assert_eq!(missed(&b), Some(2));
    assert_eq!(
        state::local_skip(&b).expect("local skip"),
        None,
        "B skipped nothing itself"
    );
}

/// A Parent hold of `device`'s first envelope at relay position 9.
fn parent_meta(device: DeviceId) -> EnvelopeMeta {
    EnvelopeMeta {
        device,
        seq: 1,
        prev: None,
        hash: [7; 32],
        schema: schema_number(),
        barrier: barrier_number(),
        position: 9,
    }
}

fn hold_of(conn: &Connection, device: DeviceId) -> HeldGap {
    held_gaps(conn)
        .expect("held gaps")
        .into_iter()
        .find(|gap| gap.device == device)
        .expect("held")
}

/// Final review A, minor 2 (ruling): a miss inherited from a snapshot never makes a Parent hold
/// due at once. Some days after a join, an unrelated author whose parent is merely late still
/// waits its own time.
#[tokio::test]
async fn an_inherited_miss_leaves_a_parent_hold_its_own_wait() {
    let vault = vault().await;
    skipped_on_a(&vault).await;
    let plain = plain_dump(&vault.a.lock());
    snapshot::restore_merge(&vault.b.lock(), &mut plain.as_slice(), AT).expect("merge");
    let later = AT + DAY;
    let b = vault.b.lock();

    gaps::note_held_gap(&b, &parent_meta(C), GapKind::Parent, later).expect("hold");

    let hold = hold_of(&b, C);
    assert_eq!((hold.since, hold.days_seen), (later, 1));
    assert!(!hold.due(later));
    assert!(gaps::skip_due(&b, later).expect("skip due").is_empty());
}

/// Final review A, minor 2 (ruling): a Parent hold a second pull finds standing is due only when
/// it was noted within 14 days of a skip made on this device; a later one waits its own time, and
/// so does one noted by a clock that went back before the skip.
#[tokio::test]
async fn a_parent_hold_soon_after_a_skip_is_due_at_its_second_sighting() {
    let vault = vault().await;
    skipped_on_a(&vault).await;
    let a = vault.a.lock();
    let within = AT + PARENT_INHERITS_SECS;
    let after = within + 1;
    let e = DeviceId([5; 16]);

    for _pull in 0..2 {
        gaps::note_held_gap(&a, &parent_meta(C), GapKind::Parent, within).expect("hold C");
        gaps::note_held_gap(&a, &parent_meta(D), GapKind::Parent, after).expect("hold D");
        gaps::note_held_gap(&a, &parent_meta(e), GapKind::Parent, AT - 1).expect("hold E");
    }

    let c = hold_of(&a, C);
    assert_eq!(
        (c.since, c.days_seen),
        (NOW, GAP_SKIP_AFTER_DAYS),
        "the skipped gap's first time, and its days"
    );
    assert!(c.due(within));
    let d = hold_of(&a, D);
    assert_eq!((d.since, d.days_seen), (after, 1));
    assert!(!d.due(after));
    assert_eq!(
        (hold_of(&a, e).since, hold_of(&a, e).days_seen),
        (AT - 1, 1)
    );
    assert_eq!(gaps::skip_due(&a, within).expect("skip due"), vec![C]);
    assert_eq!(held_gaps(&a).expect("held gaps").len(), 2, "D and E wait");
}

/// Re-read of 2026-12-21, F1: the pull that first holds a change for a parent never makes it due,
/// also within 14 days of a skip made on this device. Its parent may stand later in the same pull;
/// only a later pull that still finds it held (everything the relay had was handled) does.
#[tokio::test]
async fn the_pull_that_first_holds_a_change_for_a_parent_does_not_make_it_due() {
    let vault = vault().await;
    skipped_on_a(&vault).await;
    let a = vault.a.lock();
    let first = AT + 60;

    gaps::note_held_gap(&a, &parent_meta(C), GapKind::Parent, first).expect("hold C");

    let hold = hold_of(&a, C);
    assert_eq!((hold.since, hold.days_seen), (first, 1));
    assert!(!hold.due(first));
    assert!(gaps::skip_due(&a, first).expect("skip due").is_empty());
    // The next pull meets it again: now it is due.
    gaps::note_held_gap(&a, &parent_meta(C), GapKind::Parent, first + 60).expect("hold C again");
    let hold = hold_of(&a, C);
    assert_eq!((hold.since, hold.days_seen), (NOW, GAP_SKIP_AFTER_DAYS));
    assert_eq!(gaps::skip_due(&a, first + 60).expect("skip due"), vec![C]);
}

/// Re-read of 2026-12-21, F1: the same for a hold that takes the place of another (audit A2). C's
/// envelope 4 waited for a missing one when its envelope 3 arrives and waits for a parent, soon
/// after a skip made on this device: the new hold is not due in that pull, and a later envelope
/// of C's met behind it is no second sighting.
#[tokio::test]
async fn a_parent_hold_that_replaces_another_is_not_due_in_that_pull() {
    let vault = vault().await;
    skipped_on_a(&vault).await;
    let a = vault.a.lock();
    let first = AT + 60;
    let meta = |seq: u64, position: u64| EnvelopeMeta {
        seq,
        prev: Some([seq as u8; 32]),
        position,
        ..parent_meta(C)
    };
    gaps::note_held_gap(&a, &meta(4, 9), GapKind::Missing, first).expect("missing");

    gaps::note_held_gap(&a, &meta(3, 12), GapKind::Parent, first).expect("parent");
    gaps::note_held_gap(&a, &meta(5, 13), GapKind::Missing, first).expect("behind it");

    let hold = hold_of(&a, C);
    assert_eq!((hold.kind, hold.held_seq), (GapKind::Parent, 3));
    assert_eq!((hold.since, hold.days_seen), (first, 1));
    assert!(gaps::skip_due(&a, first).expect("skip due").is_empty());
}

/// Only a change held for a parent inherits: a missing change noted right after a skip waits its
/// own time.
#[tokio::test]
async fn a_missing_change_soon_after_a_skip_waits_its_own_time() {
    let vault = vault().await;
    skipped_on_a(&vault).await;
    let a = vault.a.lock();
    let mut meta = parent_meta(C);
    meta.seq = 2;
    meta.prev = Some([6; 32]);

    gaps::note_held_gap(&a, &meta, GapKind::Missing, AT + 60).expect("hold C");

    let hold = hold_of(&a, C);
    assert_eq!((hold.since, hold.days_seen), (AT + 60, 1));
    assert!(gaps::skip_due(&a, AT + 60).expect("skip due").is_empty());
}

#[tokio::test]
async fn turning_sync_off_or_a_clean_replace_forgets_a_skipped_miss() {
    let vault = vault().await;
    let clean = plain_dump(&vault.a.lock());
    skipped_on_a(&vault).await;

    snapshot::restore_replace(&vault.a.lock(), &mut clean.as_slice(), AT).expect("replace");
    assert_eq!(
        missed(&vault.a.lock()),
        None,
        "a replace from a clean snapshot"
    );

    state::note_skipped_miss(&vault.a.lock(), 2).expect("miss");
    state::note_local_skip(&vault.a.lock(), NOW, AT).expect("skip");
    state::disable(&vault.a.lock()).expect("disable");
    assert_eq!(state::skipped_miss(&vault.a.lock()).expect("miss"), None);
    assert_eq!(state::local_skip(&vault.a.lock()).expect("skip"), None);
}

/// Ruling I2: after a skip, B's later change under the account the skipped one created waits for
/// a parent that is not coming; it is due once a second pull finds it standing (re-read of
/// 2026-12-21, F1). C's unrelated gap waits its own time.
#[tokio::test]
async fn a_change_built_on_a_skipped_one_is_due_at_its_second_sighting() {
    let vault = vault().await;
    let b1 = {
        let b = vault.b.lock();
        exec(
            &b,
            "INSERT INTO bank_accounts (id, name, currency, balance) \
             VALUES ('acc-x', 'Main', 'CZK', '0')",
        );
        seal_from(&b, &vault.creds)
    };
    let b2 = write_and_seal(&vault, &vault.b, "b2");
    push(&vault.relay, &vault.creds, &[b1, b2]).await;
    vault.relay.drop_op(1);
    pull_at(&vault, &vault.a, NOW).await;
    seen_on_three_days(&vault, &vault.a).await;
    assert_eq!(skipped_at(&vault.a, AT), vec![B]);
    pull_at(&vault, &vault.a, AT).await;

    let b3 = {
        let b = vault.b.lock();
        exec(
            &b,
            "INSERT INTO bank_transactions \
               (id, bank_account_id, tx_type, amount, currency, booking_date) \
             VALUES ('t1', 'acc-x', 'debit', '-10.00', 'CZK', 1767225600)",
        );
        seal_from(&b, &vault.creds)
    };
    let c2 = forge(&vault.creds, &changeset(C, 2, Some([5; 32]), vec![]));
    push(&vault.relay, &vault.creds, &[b3, c2]).await;
    let later = AT + DAY;
    pull_all(&vault.relay, &vault.a, &vault.creds, later)
        .await
        .expect("pull");
    let first = hold_of(&vault.a.lock(), B);
    assert_eq!((first.kind, first.since), (GapKind::Parent, later));
    assert!(
        skipped_at(&vault.a, later).is_empty(),
        "not by its first pull"
    );
    pull_all(&vault.relay, &vault.a, &vault.creds, later)
        .await
        .expect("second pull");

    let gaps = held_gaps(&vault.a.lock()).expect("held gaps");
    let of = |device| gaps.iter().find(|g| g.device == device).expect("gap");
    assert_eq!((of(B).kind, of(B).since), (GapKind::Parent, NOW));
    assert_eq!((of(C).kind, of(C).since), (GapKind::Missing, later));
    let views = held_gap_views(&vault.a.lock()).expect("views");
    let b_view = views.iter().find(|v| v.device_id == B.to_hex()).expect("B");
    assert_eq!(
        (b_view.kind, b_view.missing_changes),
        (HeldGapKind::Parent, 1)
    );

    assert_eq!(skipped_at(&vault.a, later), vec![B], "B now, C waits");
    let left = held_gaps(&vault.a.lock()).expect("held gaps");
    assert_eq!(left.len(), 1);
    assert_eq!((left[0].device, left[0].days_seen), (C, 1));
}

/// Ruling I3: a skip of a missing range gives up every change between the head and the held one.
#[tokio::test]
async fn the_view_counts_the_changes_a_skip_gives_up() {
    let vault = vault().await;
    let cts: Vec<Vec<u8>> = ["b1", "b2", "b3"]
        .iter()
        .map(|id| write_and_seal(&vault, &vault.b, id))
        .collect();
    push(&vault.relay, &vault.creds, &cts).await;
    vault.relay.drop_op(1);
    vault.relay.drop_op(2);
    pull_all(&vault.relay, &vault.a, &vault.creds, NOW)
        .await
        .expect("pull");

    let views = held_gap_views(&vault.a.lock()).expect("views");

    assert_eq!(views.len(), 1);
    assert_eq!(
        (views[0].kind, views[0].missing_changes),
        (HeldGapKind::Missing, 2)
    );
}
