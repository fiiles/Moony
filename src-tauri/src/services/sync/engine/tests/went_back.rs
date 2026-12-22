//! A sync server that went back (Task 16 review, round 2): a page whose head is below this
//! device's place marks it (`sync.vault_went_back_at`), sticky through every round until a
//! join or turning sync off; meanwhile the status shows `ServerWentBack`, and neither the repair
//! nor its confirmed replace puts the server's older data over this device's (audit of
//! 2026-12-22, F1).

use super::join::{break_capture, device_of, repair_backups, snapshot_of_a, validation_key};
use super::pull::{write_and_seal, Mangled};
use super::*;
use crate::models::sync::{SyncPhase, SyncProblem};
use crate::services::sync::backups;
use crate::services::sync::binding::NoBinding;
use crate::services::sync::engine::snapshots::SnapshotPolicy;
use crate::services::sync::engine::status::{status, Runtime};
use crate::services::sync::engine::{run_round, RoundMode, RoundReport};
use crate::services::sync::impact::SERVER_WENT_BACK;
use crate::services::sync::join::{repair_capture, repair_device, resync_by_replace};
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::{PullPage, RelayError};
use crate::services::sync::setup;

async fn round(vault: &Vault, device: &TestConn) -> RoundReport {
    run_round(
        &vault.relay,
        device,
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        NOW,
        0,
    )
    .await
    .expect("round")
}

fn went_back_at(device: &TestConn) -> Option<i64> {
    state::vault_went_back_at(&device.lock()).expect("mark")
}

/// `B` syncs, then meets a sync server whose head is below its cursor (restored from an older
/// backup).
async fn went_back(vault: &Vault) -> RoundReport {
    snapshot_of_a(vault, "a1").await;
    round(vault, &vault.b).await;
    assert!(cursor(&vault.b.lock()) > 0);
    let restored = Mangled {
        inner: vault.relay.clone(),
        mangle: |_, mut page: PullPage| {
            page.head = 0;
            page
        },
    };
    run_round(
        &restored,
        &vault.b,
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        NOW,
        0,
    )
    .await
    .expect("round")
}

fn shown(device: &TestConn, report: Option<&RoundReport>) -> (SyncPhase, Option<SyncProblem>) {
    let mut runtime = Runtime::default();
    if let Some(report) = report {
        runtime.after_round(report);
    }
    let status = status(&device.lock(), &runtime).expect("status");
    (status.phase, status.problem)
}

#[tokio::test]
async fn a_head_below_the_cursor_marks_the_server_as_gone_back() {
    let vault = vault().await;

    let report = went_back(&vault).await;

    assert_eq!(went_back_at(&vault.b), Some(NOW));
    assert_eq!(report.problem, Some(SyncProblem::ServerWentBack));
    assert_eq!(
        shown(&vault.b, Some(&report)),
        (SyncPhase::Error, Some(SyncProblem::ServerWentBack))
    );
    // A fresh engine (no round yet) shows it too.
    assert_eq!(shown(&vault.b, None).1, Some(SyncProblem::ServerWentBack));
    assert_eq!(went_back_at(&vault.a), None, "A never saw it");
}

#[tokio::test]
async fn the_status_shows_the_server_went_back_after_the_device_resumes() {
    let vault = vault().await;
    went_back(&vault).await;

    // The head is past B's place again: B syncs on, and still says what happened.
    let report = round(&vault, &vault.b).await;

    assert!(report.pull.as_ref().is_some_and(|p| p.done()), "{report:?}");
    assert_eq!(report.problem, Some(SyncProblem::ServerWentBack));
    assert_eq!(
        shown(&vault.b, Some(&report)),
        (SyncPhase::Error, Some(SyncProblem::ServerWentBack))
    );
}

/// Final review A, I1: while the mark stands this device uploads no snapshot, the forced one after
/// a barrier crossing included. The restored server may have renumbered a change below this
/// device's cursor, so a snapshot at its cursor could claim a change it never saw. A forced round
/// still asks for the vault's info, and keeps asking.
#[tokio::test]
async fn a_device_that_saw_the_server_go_back_uploads_no_snapshot() {
    let vault = vault().await;
    went_back(&vault).await;
    // The head passes B's place again, so B's pull ends done.
    let a2 = write_and_seal(&vault, &vault.a, "a2");
    push(&vault.relay, &vault.creds, &[a2]).await;
    let before = vault.relay.snapshot_seq();
    let from = vault.relay.calls().len();

    let report = run_round(
        &vault.relay,
        &vault.b,
        &mut SnapshotPolicy::default(),
        RoundMode::FirstSnapshot,
        NOW,
        0,
    )
    .await
    .expect("round");

    assert!(report.pull.as_ref().is_some_and(|p| p.done()), "{report:?}");
    assert!(!report.snapshot_uploaded, "{report:?}");
    let calls = vault.relay.calls()[from..].to_vec();
    assert!(calls.contains(&Route::VaultInfo), "{calls:?}");
    assert!(!calls.contains(&Route::PutSnapshot), "{calls:?}");
    assert_eq!(vault.relay.snapshot_seq(), before);
}

#[tokio::test]
async fn the_mark_survives_a_gap_round_and_an_offline_round_and_a_resync_replaces_nothing() {
    let vault = vault().await;
    went_back(&vault).await;
    // A gap: the relay withholds A's next envelope, so B waits for it.
    let cts = vec![
        write_and_seal(&vault, &vault.a, "a2"),
        write_and_seal(&vault, &vault.a, "a3"),
    ];
    push(&vault.relay, &vault.creds, &cts).await;
    let withheld = vault.relay.ops().last().expect("ops").seq - 1;
    vault.relay.drop_op(withheld);

    let gap = round(&vault, &vault.b).await;

    assert!(gap.pull.as_ref().is_some_and(|p| p.gaps > 0), "{gap:?}");
    assert_eq!(
        gap.problem,
        Some(SyncProblem::ServerWentBack),
        "outranks the gap"
    );
    assert_eq!(went_back_at(&vault.b), Some(NOW));

    vault
        .relay
        .fail_next(Route::Pull, RelayError::Network("offline".into()));
    let offline = run_round(
        &vault.relay,
        &vault.b,
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        NOW,
        0,
    )
    .await;
    assert!(offline.is_err());
    assert_eq!(went_back_at(&vault.b), Some(NOW));

    let consent = agreed(&vault.b);
    let dir = tempfile::tempdir().expect("dir");
    let refused = resync_by_replace(&vault.relay, &vault.b, consent, dir.path(), &NoBinding, NOW)
        .await
        .expect_err("the server holds older data: nothing replaces");

    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
    assert!(
        backups::list(dir.path()).expect("list").is_empty(),
        "refused before any backup"
    );
    assert_eq!(went_back_at(&vault.b), Some(NOW), "the mark stands");
}

/// `B` has `a2`; the sync server is then restored from a backup that ends before it, and still
/// holds the snapshot taken at `a1`.
async fn b_is_ahead_of_a_restored_server(vault: &Vault) {
    snapshot_of_a(vault, "a1").await;
    round(vault, &vault.b).await;
    let a2 = write_and_seal(vault, &vault.a, "a2");
    push(&vault.relay, &vault.creds, &[a2]).await;
    round(vault, &vault.b).await;
    assert!(has_institution(&vault.b.lock(), "a2"));
    let head = cursor(&vault.b.lock());
    vault
        .relay
        .roll_back_head(&vault.creds.vault_id.to_b64(), head - 1);
}

/// Audit of 2026-12-22, F1: the repair's own drain is what first meets the restored server. With
/// nothing of this device pending it used to replace, and took the device back to the snapshot.
#[tokio::test]
async fn a_repair_whose_drain_meets_a_server_that_went_back_replaces_nothing() {
    let vault = vault().await;
    b_is_ahead_of_a_restored_server(&vault).await;
    break_capture(&vault.b);
    assert_eq!(went_back_at(&vault.b), None, "not seen before the repair");
    let dir = tempfile::tempdir().expect("dir");

    let refused = repair_capture(&vault.relay, &vault.b, dir.path(), &NoBinding, NOW)
        .await
        .expect_err("the server holds older data: nothing replaces");

    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    assert!(
        has_institution(&vault.b.lock(), "a2"),
        "what the server lost is still here"
    );
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
    assert_eq!(went_back_at(&vault.b), Some(NOW), "the drain noted it");
    assert_eq!(
        repair_backups(dir.path()),
        vec![format!("sync-repair-{NOW}-unused.zip")],
        "the backup of a repair that replaced nothing"
    );
}

#[tokio::test]
async fn a_repair_replaces_nothing_while_the_mark_stands() {
    let vault = vault().await;
    went_back(&vault).await;
    institution(&vault.b.lock(), "b1");
    break_capture(&vault.b);
    let dir = tempfile::tempdir().expect("dir");

    let refused = repair_capture(&vault.relay, &vault.b, dir.path(), &NoBinding, NOW)
        .await
        .expect_err("the mark stands: nothing replaces");

    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
    assert!(has_institution(&vault.b.lock(), "b1"));
    assert_eq!(went_back_at(&vault.b), Some(NOW));
    assert!(
        repair_backups(dir.path()).is_empty(),
        "refused before the backup"
    );
}

/// The question about unsent changes offers a replace: it is not asked while the answer could
/// only be refused.
#[tokio::test]
async fn a_repair_that_cannot_send_does_not_ask_while_the_server_went_back() {
    let vault = vault().await;
    went_back(&vault).await;
    institution(&vault.b.lock(), "b1");
    break_capture(&vault.b);
    super::repair::fail_every_round(&vault, Route::Push, || {
        RelayError::Network("offline".into())
    });
    let dir = tempfile::tempdir().expect("dir");

    let refused = repair_device(&vault.relay, &vault.b, None, dir.path(), &NoBinding, NOW)
        .await
        .expect_err("refused, not asked");

    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
}

/// Re-read of the fix, finding 2: a held change keeps the cursor before it while later positions
/// are handled and noted, so the device's place is above its cursor. `B` waits for `a2` at 2 and
/// has noted `a3` at 3; the server is then restored to a head between the two.
async fn b_is_past_its_cursor_and_the_server_is_between(vault: &Vault) {
    snapshot_of_a(vault, "a1").await;
    round(vault, &vault.b).await;
    let cts = vec![
        write_and_seal(vault, &vault.a, "a2"),
        write_and_seal(vault, &vault.a, "a3"),
    ];
    push(&vault.relay, &vault.creds, &cts).await;
    let last = vault.relay.ops().last().expect("ops").seq;
    vault.relay.drop_op(last - 1);
    round(vault, &vault.b).await;
    let (at, place) = {
        let b = vault.b.lock();
        (
            cursor(&b),
            crate::services::sync::engine::seen::place(&b)
                .expect("place")
                .expect("set up"),
        )
    };
    assert_eq!((at, place), (last - 2, last), "held before a2, a3 noted");
    vault
        .relay
        .roll_back_head(&vault.creds.vault_id.to_b64(), last - 1);
    assert_eq!(went_back_at(&vault.b), None);
}

#[tokio::test]
async fn a_head_between_the_cursor_and_the_place_marks_the_server_as_gone_back() {
    let vault = vault().await;
    b_is_past_its_cursor_and_the_server_is_between(&vault).await;

    let report = round(&vault, &vault.b).await;

    assert_eq!(report.problem, Some(SyncProblem::ServerWentBack));
    assert_eq!(went_back_at(&vault.b), Some(NOW));
}

/// The change of the server's address asks the same question of the server it is given.
#[tokio::test]
async fn a_server_below_the_place_is_refused_as_a_new_address() {
    let vault = vault().await;
    b_is_past_its_cursor_and_the_server_is_between(&vault).await;
    let relay = vault.relay.clone();

    let refused = crate::services::sync::server::change_server_address(
        |_| Ok(relay),
        &vault.b,
        "http://192.168.1.21:8787",
    )
    .await
    .expect_err("an older copy of the server");

    assert_eq!(
        validation_key(&refused),
        Some("validation.syncServerAddressWentBack")
    );
}

#[tokio::test]
async fn a_repair_replaces_nothing_when_the_server_is_below_the_place() {
    let vault = vault().await;
    b_is_past_its_cursor_and_the_server_is_between(&vault).await;
    break_capture(&vault.b);
    let dir = tempfile::tempdir().expect("dir");

    let refused = repair_capture(&vault.relay, &vault.b, dir.path(), &NoBinding, NOW)
        .await
        .expect_err("the server holds older data: nothing replaces");

    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
    assert_eq!(went_back_at(&vault.b), Some(NOW));
}

/// Re-read of the fix, finding 1: no pull of the drain gets an answer, so none can meet the
/// restored server. The repair reads the server's head itself before it replaces.
#[tokio::test]
async fn a_repair_whose_pulls_all_fail_still_meets_a_server_that_went_back() {
    let vault = vault().await;
    b_is_ahead_of_a_restored_server(&vault).await;
    break_capture(&vault.b);
    super::repair::fail_every_round(&vault, Route::Pull, || {
        RelayError::Network("offline".into())
    });
    let dir = tempfile::tempdir().expect("dir");

    let refused = repair_capture(&vault.relay, &vault.b, dir.path(), &NoBinding, NOW)
        .await
        .expect_err("the server holds older data: nothing replaces");

    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    assert!(has_institution(&vault.b.lock(), "a2"));
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
    assert_eq!(went_back_at(&vault.b), Some(NOW), "the reading noted it");
}

/// Re-read of the fix, finding 1: the server is restored between the repair's question and its
/// answer. The confirmed replace runs no pull; it reads the head before it sends or replaces.
#[tokio::test]
async fn a_confirmed_repair_meets_a_server_restored_since_the_question() {
    let vault = vault().await;
    snapshot_of_a(&vault, "a1").await;
    round(&vault, &vault.b).await;
    let a2 = write_and_seal(&vault, &vault.a, "a2");
    push(&vault.relay, &vault.creds, &[a2]).await;
    round(&vault, &vault.b).await;
    institution(&vault.b.lock(), "b1");
    break_capture(&vault.b);
    super::repair::fail_every_round(&vault, Route::Push, || {
        RelayError::Network("offline".into())
    });
    let dir = tempfile::tempdir().expect("dir");
    let asked = repair_device(&vault.relay, &vault.b, None, dir.path(), &NoBinding, NOW)
        .await
        .expect("asked");
    let crate::services::sync::join::RepairStep::Unsent(impact) = asked else {
        panic!("replaced: {asked:?}");
    };
    assert_eq!(went_back_at(&vault.b), None, "an honest server so far");
    let head = cursor(&vault.b.lock());
    vault
        .relay
        .roll_back_head(&vault.creds.vault_id.to_b64(), head - 1);

    let refused = repair_device(
        &vault.relay,
        &vault.b,
        Some(impact.consent()),
        dir.path(),
        &NoBinding,
        NOW,
    )
    .await
    .expect_err("the server holds older data: nothing replaces");

    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    assert!(has_institution(&vault.b.lock(), "a2"));
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
    assert_eq!(went_back_at(&vault.b), Some(NOW));
}

/// The reading comes before the push: what this device sends raises the head, here from one
/// below its place to its place.
#[tokio::test]
async fn a_confirmed_repair_reads_the_head_before_it_sends() {
    let vault = vault().await;
    snapshot_of_a(&vault, "a1").await;
    round(&vault, &vault.b).await;
    let a2 = write_and_seal(&vault, &vault.a, "a2");
    push(&vault.relay, &vault.creds, &[a2]).await;
    round(&vault, &vault.b).await;
    institution(&vault.b.lock(), "b1");
    break_capture(&vault.b);
    vault
        .relay
        .set_failing(Route::Push, Some(RelayError::Network("offline".into())));
    let dir = tempfile::tempdir().expect("dir");
    let asked = repair_device(&vault.relay, &vault.b, None, dir.path(), &NoBinding, NOW)
        .await
        .expect("asked");
    let crate::services::sync::join::RepairStep::Unsent(impact) = asked else {
        panic!("replaced: {asked:?}");
    };
    vault.relay.set_failing(Route::Push, None);
    let head = cursor(&vault.b.lock());
    vault
        .relay
        .roll_back_head(&vault.creds.vault_id.to_b64(), head - 1);
    let on_server = vault.relay.ops().len();

    let refused = repair_device(
        &vault.relay,
        &vault.b,
        Some(impact.consent()),
        dir.path(),
        &NoBinding,
        NOW,
    )
    .await
    .expect_err("read before the push could raise the head");

    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    assert_eq!(vault.relay.ops().len(), on_server, "nothing was sent");
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
}

/// The second reading, with every round held off: the server is restored during the drain, whose
/// pulls get no answer that shows it (a page outside the contract, its head still high).
#[tokio::test]
async fn a_repair_reads_the_head_again_after_its_drain() {
    let vault = vault().await;
    snapshot_of_a(&vault, "a1").await;
    round(&vault, &vault.b).await;
    let a2 = write_and_seal(&vault, &vault.a, "a2");
    push(&vault.relay, &vault.creds, &[a2]).await;
    round(&vault, &vault.b).await;
    break_capture(&vault.b);
    let head = cursor(&vault.b.lock());
    let (inner, id) = (vault.relay.clone(), vault.creds.vault_id.to_b64());
    let restored_during_the_drain = Mangled {
        inner: vault.relay.clone(),
        mangle: move |_, mut page: PullPage| {
            inner.roll_back_head(&id, head - 1);
            page.head = head;
            page.ops.clear();
            page.more = true;
            page
        },
    };
    let dir = tempfile::tempdir().expect("dir");

    let refused = repair_capture(
        &restored_during_the_drain,
        &vault.b,
        dir.path(),
        &NoBinding,
        NOW,
    )
    .await
    .expect_err("the server holds older data: nothing replaces");

    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    assert!(has_institution(&vault.b.lock(), "a2"));
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
}

/// A head that cannot be read is no head: the repair stops with the relay's error.
#[tokio::test]
async fn a_repair_replaces_nothing_when_the_head_cannot_be_read() {
    let vault = vault().await;
    snapshot_of_a(&vault, "a1").await;
    round(&vault, &vault.b).await;
    break_capture(&vault.b);
    vault
        .relay
        .fail_next(Route::VaultInfo, RelayError::Network("offline".into()));
    let dir = tempfile::tempdir().expect("dir");

    let refused = repair_capture(&vault.relay, &vault.b, dir.path(), &NoBinding, NOW)
        .await
        .expect_err("no head, no replace");

    assert!(
        matches!(
            refused,
            crate::services::sync::error::SyncError::Transient(_)
        ),
        "{refused:?}"
    );
    assert_eq!(device_of(&vault.b.lock()), B, "not replaced");
    assert_eq!(went_back_at(&vault.b), None, "nothing was learnt");
}

#[tokio::test]
async fn turning_sync_off_clears_the_mark() {
    let vault = vault().await;
    went_back(&vault).await;
    let dir = tempfile::tempdir().expect("dir");

    setup::turn_off(&mut vault.b.lock(), dir.path()).expect("turn off");

    assert_eq!(went_back_at(&vault.b), None);
}

/// Rule 9a and the server that went back: the verdict rests on a head the server sends
/// unauthenticated, so the notes of what this device handled stay (one lie must not wipe them).
/// A restored backup that reuses a noted position with another op therefore stops the pull there,
/// nothing of it is applied and the status keeps the server's own message. A replace by the
/// person is refused too, and leaves the notes and the mark: turning sync off clears both.
#[tokio::test]
async fn a_server_that_went_back_keeps_the_notes_and_its_own_message() {
    let vault = vault().await;
    snapshot_of_a(&vault, "a0").await;
    round(&vault, &vault.b).await;
    assert_eq!(cursor(&vault.b.lock()), 1);
    let a1 = write_and_seal(&vault, &vault.a, "a1");
    let a2 = write_and_seal(&vault, &vault.a, "a2");
    push(&vault.relay, &vault.creds, &[a1, a2]).await;
    vault.relay.drop_op(2);
    round(&vault, &vault.b).await;
    {
        let b = vault.b.lock();
        assert_eq!(cursor(&b), 1, "B holds its cursor before the withheld op");
        assert_eq!(
            count(&b, "SELECT COUNT(*) FROM sync_seen_ops"),
            1,
            "a2 at 3 is noted"
        );
    }

    // The server is restored from a backup older than B's cursor; the log then fills again.
    vault
        .relay
        .roll_back_head(&vault.creds.vault_id.to_b64(), 0);
    let first = round(&vault, &vault.b).await;
    assert_eq!(first.problem, Some(SyncProblem::ServerWentBack));
    assert_eq!(
        count(&vault.b.lock(), "SELECT COUNT(*) FROM sync_seen_ops"),
        1,
        "the notes stay with the mark"
    );
    let c1 = forge(&vault.creds, &changeset(C, 1, None, vec![]));
    let c2 = forge(
        &vault.creds,
        &changeset(C, 2, Some(envelope_hash(&c1)), vec![]),
    );
    let c3 = forge(
        &vault.creds,
        &changeset(C, 3, Some(envelope_hash(&c2)), vec![]),
    );
    push(&vault.relay, &vault.creds, &[c1, c2, c3]).await;

    let second = round(&vault, &vault.b).await;

    assert_eq!(
        second.pull.as_ref().and_then(|pull| pull.stop.clone()),
        Some(crate::services::sync::engine::PullStop::Invalid),
        "the pull stops at the reused position: {second:?}"
    );
    assert_eq!(
        second.problem,
        Some(SyncProblem::ServerWentBack),
        "{second:?}"
    );
    {
        let b = vault.b.lock();
        assert!(head(&b, C).is_none(), "nothing of the refilled log applied");
        assert_eq!(cursor(&b), 1);
    }

    let noted = count(&vault.b.lock(), "SELECT COUNT(*) FROM sync_seen_ops");
    assert!(noted > 0);
    let consent = agreed(&vault.b);
    let dir = tempfile::tempdir().expect("dir");
    let refused = resync_by_replace(&vault.relay, &vault.b, consent, dir.path(), &NoBinding, NOW)
        .await
        .expect_err("nothing replaces");
    assert_eq!(validation_key(&refused), Some(SERVER_WENT_BACK));
    {
        let b = vault.b.lock();
        assert_eq!(count(&b, "SELECT COUNT(*) FROM sync_seen_ops"), noted);
        assert_eq!(state::vault_went_back_at(&b).expect("mark"), Some(NOW));
    }

    setup::turn_off(&mut vault.b.lock(), dir.path()).expect("turn off");

    let b = vault.b.lock();
    assert_eq!(count(&b, "SELECT COUNT(*) FROM sync_seen_ops"), 0);
    assert_eq!(state::vault_went_back_at(&b).expect("mark"), None);
}
