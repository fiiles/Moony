//! The taker (spec `docs/specs/2026-11-21-sync-key-change-takeover-design.md` §2.3, plan task 6):
//! a device that waits for a key change its maker never finished takes it over by itself in a
//! round, after a day and a delay of its own; and the ordinary removal of the device that did not
//! finish takes the change over at once. What the others do with the taker's record is in
//! `rekey_takeover.rs`.

use super::pull::write_and_seal;
use super::rekey_audit2::{last_seq, push_a_record};
use super::rekey_fixture::*;
use super::rekey_takeover::{
    change_entries, records_on_server, refute, rounds, sign_without_sending, takeover_by,
    unfinished_a, unverified_of,
};
use super::*;
use crate::error::AppError;
use crate::models::sync::SyncProblem;
use crate::services::sync::engine::snapshots::SnapshotPolicy;
use crate::services::sync::engine::{run_round, RoundMode, RoundReport};
use crate::services::sync::envelope::op_id;
use crate::services::sync::error::SyncError;
use crate::services::sync::pairing::holder;
use crate::services::sync::rekey;
use crate::services::sync::rekey::head::{self, HeadRecord};
use crate::services::sync::rekey::range;
use crate::services::sync::rekey::rotate::{self, Outcome, Takeover};
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::{Relay, RelayError};

const DAY: i64 = 86_400;
/// When the day and the own delay of every device that adopted a head at `NOW` are over.
const DUE: i64 = NOW + DAY + rotate::TAKEOVER_DELAY_MAX_SECS;

async fn round_at(three: &Three, id: DeviceId, now: i64) -> RoundReport {
    run_round(
        &three.vault.relay,
        three.device(id),
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        now,
        0,
    )
    .await
    .expect("round")
}

/// A round whose error (a push that fails) is not the test's subject.
async fn round_at_ignoring(three: &Three, id: DeviceId, now: i64) {
    let _ = run_round(
        &three.vault.relay,
        three.device(id),
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        now,
        0,
    )
    .await;
}

fn calls_of(three: &Three, route: Route) -> usize {
    three
        .vault
        .relay
        .calls()
        .iter()
        .filter(|r| **r == route)
        .count()
}

fn rotations(three: &Three) -> usize {
    calls_of(three, Route::RotateToken)
}

fn refusal(error: &SyncError) -> Option<String> {
    match error {
        SyncError::Local(error) => plan_refusal(error),
        _ => None,
    }
}

fn plan_refusal(error: &AppError) -> Option<String> {
    match error {
        AppError::Validation(detail) => {
            Some(detail.split('|').next().unwrap_or_default().to_string())
        }
        _ => None,
    }
}

fn entries(conn: &rusqlite::Connection) -> Vec<u32> {
    head::unverified_epochs(conn)
        .expect("entries")
        .iter()
        .map(|e| e.epoch)
        .collect()
}

fn mark(conn: &rusqlite::Connection, epoch: u32) -> Option<u32> {
    state::taken_over_by(conn, epoch).expect("mark")
}

/// The automatic takeover, as the round calls it.
async fn try_takeover(three: &Three, id: DeviceId, now: i64) -> bool {
    rotate::take_over_if_due(&three.vault.relay, three.device(id), now)
        .await
        .expect("no error")
}

/// The head records `device` can read on the server, by signer.
fn signers(three: &Three, reader: DeviceId) -> Vec<(DeviceId, Option<u32>, u32)> {
    records_on_server(three, reader)
        .iter()
        .map(|r| (r.signer, r.over, r.to_epoch))
        .collect()
}

/// A's unfinished key change (a new Recovery Kit whose head A never signs) with a stretch that
/// holds B's pull and has room: B wrote `b-ahead`, C pulled it and wrote `c-ahead`, which B has
/// not pulled; the server reports a head one above its real end, so the last position of the
/// stretch stays free. B and C have picked the change up and looked.
struct Held {
    three: Three,
    /// The position of `c-ahead`.
    c_ahead: u64,
    /// The free position: the head of A's change.
    free: u64,
}

async fn held() -> Held {
    let three = three().await;
    institution(&three.vault.b.lock(), "b-ahead");
    round_of(&three.vault, &three.vault.b).await;
    institution(&three.c.lock(), "c-ahead");
    round_of(&three.vault, &three.c).await;
    let c_ahead = last_seq(&three);
    three.vault.relay.lift_next_rotation_head(1);
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    new_kit(&three, A).await.expect("A changes the key");
    three.vault.relay.set_failing(Route::Pull, None);
    let free = c_ahead + 1;
    assert_eq!(
        state::epochs(&three.vault.a.lock()).expect("epochs")[&1],
        free
    );
    for id in [B, C] {
        round_of(&three.vault, three.device(id)).await;
        let conn = three.device(id).lock();
        assert_eq!(
            unverified_of(&conn, 1).expect("waits").look,
            head::Look::Done,
            "{id:?}"
        );
    }
    {
        let b = three.vault.b.lock();
        assert!(cursor(&b) < c_ahead, "B's pull is held below C's row");
        assert!(!has_institution(&b, "c-ahead"));
    }
    Held {
        three,
        c_ahead,
        free,
    }
}

/// An old-key write (A's chain, the key and token of before A's change) that a server working
/// with a holder of the old key takes after the key change: it lands in the free position.
async fn place_late(three: &Three) -> u64 {
    three.vault.relay.set_accept_retired_writes(true);
    let sealed = write_and_seal(&three.vault, &three.vault.a, "late");
    let id = op_id(&sealed);
    push(&three.vault.relay, &three.vault.creds, &[sealed]).await;
    three
        .vault
        .relay
        .ops()
        .iter()
        .find(|op| op.id == id)
        .expect("the server took it")
        .seq
}

/// Review focus 1 and 2, and the first test of the spec's §5: nobody calls anything, nobody sees
/// anything. Before the wait is over nothing happens; after it one device takes over in a plain
/// round, every device verifies, C (whose pull was stopped in the stretch) applies it, and the
/// device that did not finish comes back with a change it never sent, signs nothing for its own
/// key change, and its change reaches the others. Pairing, snapshot upload and a removal work
/// again.
#[tokio::test]
async fn a_remover_that_never_signs_is_taken_over_by_itself_after_a_day() {
    let three = unfinished_a().await;
    assert!(
        !has_institution(&three.c.lock(), "b-ahead"),
        "C's pull is stopped in the stretch"
    );
    let before = rotations(&three);
    // When each device was told of A's change.
    let notices: std::collections::HashMap<[u8; 16], i64> = [B, C]
        .into_iter()
        .map(|id| {
            let notice = rekey::key_change_notice(&three.device(id).lock())
                .expect("notice")
                .expect("A's change");
            (id.0, notice.at)
        })
        .collect();
    round_at(&three, B, NOW + DAY - 1).await;
    let report = round_at(&three, C, NOW + DAY - 1).await;
    assert_eq!(report.problem, Some(SyncProblem::KeyChangeWaiting));
    assert_eq!(rotations(&three), before, "nothing before the wait is over");

    round_at(&three, B, DUE).await;

    assert_eq!(rotations(&three), before + 1, "B took the change over");
    assert_eq!(key_epoch(&three.vault.b.lock()), 2);
    for _ in 0..3 {
        for id in [B, C] {
            round_at(&three, id, DUE).await;
        }
    }
    assert_eq!(rotations(&three), before + 1, "one takeover");
    for id in [B, C] {
        let conn = three.device(id).lock();
        assert_eq!(entries(&conn), Vec::<u32>::new(), "{id:?}");
        assert_eq!(key_epoch(&conn), 2, "{id:?}");
        assert_eq!(mark(&conn, 1), Some(2), "{id:?}");
        assert_eq!(rekey::removal_not_done(&conn).expect("notice"), None);
        // The notice of A's own change (a new Recovery Kit) stays; the takeover adds none.
        let notice = rekey::key_change_notice(&conn)
            .expect("notice")
            .expect("A's change");
        assert_eq!(notice.at, notices[&id.0], "{id:?}");
    }
    assert!(
        has_institution(&three.c.lock(), "b-ahead"),
        "C applied the stretch"
    );
    assert_eq!(signers(&three, B), vec![(B, Some(1), 2)]);

    // The device that did not finish comes online with a change it never sent.
    institution(&three.vault.a.lock(), "a-unsent");
    for _ in 0..3 {
        for id in [A, B, C] {
            round_at(&three, id, DUE).await;
        }
    }
    {
        let a = three.vault.a.lock();
        assert_eq!(entries(&a), Vec::<u32>::new());
        assert_eq!(key_epoch(&a), 2);
        assert_eq!(mark(&a, 1), Some(2), "its own change was taken over");
        assert_eq!(
            rekey::key_change_notice(&a).expect("notice"),
            None,
            "a takeover is no key change to tell a person about"
        );
    }
    assert_eq!(
        signers(&three, B),
        vec![(B, Some(1), 2)],
        "A signed nothing for its own change"
    );
    for id in [B, C] {
        assert!(
            has_institution(&three.device(id).lock(), "a-unsent"),
            "{id:?}"
        );
    }
    assert_eq!(rotations(&three), before + 1);

    // The gates of an unverified head are open again.
    {
        let b = three.vault.b.lock();
        assert!(holder::announced_payload(&b, DUE)
            .expect("payload")
            .is_some());
        rotate::plan(&b, &[C], &[], false, DUE).expect("a plan again");
    }
    let report = run_round(
        &three.vault.relay,
        &three.vault.b,
        &mut SnapshotPolicy::default(),
        RoundMode::FirstSnapshot,
        DUE,
        0,
    )
    .await
    .expect("round");
    assert!(report.snapshot_uploaded, "{report:?}");
}

/// Frozen values (computed outside this code from SHA-256("moony takeover delay v1" ‖ device ‖
/// epoch, big-endian), the first 8 bytes as a big-endian number, modulo 21 600).
#[test]
fn the_delay_is_fixed_per_device_and_epoch_and_below_six_hours() {
    assert_eq!(rotate::takeover_delay(DeviceId([0x11; 16]), 7), 12_760);
    assert_eq!(rotate::takeover_delay(DeviceId([0x11; 16]), 8), 5_594);
    assert_eq!(rotate::takeover_delay(DeviceId([0x22; 16]), 7), 10_929);
    for epoch in 1..200 {
        for device in [A, B, C] {
            let delay = rotate::takeover_delay(device, epoch);
            assert!((0..rotate::TAKEOVER_DELAY_MAX_SECS).contains(&delay));
            assert_eq!(delay, rotate::takeover_delay(device, epoch));
        }
    }
}

/// The wait counts from when this device recorded the head, plus its own delay; before it the
/// state is `NotYet` whatever else holds.
#[tokio::test]
async fn a_head_is_taken_over_only_after_its_day_and_the_devices_own_delay() {
    let three = unfinished_a().await;
    let b = three.vault.b.lock();
    let delay = rotate::takeover_delay(B, 1);

    assert_eq!(
        rotate::takeover_state(&b, NOW + DAY + delay - 1).expect("state"),
        Takeover::NotYet
    );
    assert_eq!(
        rotate::takeover_state(&b, NOW + DAY + delay).expect("state"),
        Takeover::Ready { over: 1 }
    );
}

/// A server that keeps withholding signatures cannot make one device change the key every day:
/// B took a change over; the next unfinished change waits for another device, or for seven days.
#[tokio::test]
async fn no_second_automatic_takeover_within_seven_days() {
    let three = unfinished_a().await;
    round_at(&three, B, DUE).await;
    for _ in 0..3 {
        for id in [A, B, C] {
            round_at(&three, id, DUE).await;
        }
    }
    assert_eq!(key_epoch(&three.vault.a.lock()), 2);
    assert_eq!(entries(&three.vault.a.lock()), Vec::<u32>::new());
    // A leaves a second key change unfinished.
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    new_kit(&three, A).await.expect("A changes the key again");
    three.vault.relay.set_failing(Route::Pull, None);
    for id in [B, C] {
        round_at(&three, id, DUE).await;
        assert_eq!(entries(&three.device(id).lock()), vec![3], "{id:?}");
    }
    let before = rotations(&three);
    let again = DUE + DAY + rotate::TAKEOVER_DELAY_MAX_SECS;

    assert_eq!(
        rotate::takeover_state(&three.vault.b.lock(), again).expect("state"),
        Takeover::NotYet
    );
    round_at(&three, B, again).await;
    assert_eq!(rotations(&three), before, "B does not take over again");
    assert_eq!(
        rotate::takeover_state(&three.vault.b.lock(), DUE + rotate::TAKEOVER_MIN_GAP_SECS)
            .expect("state"),
        Takeover::Ready { over: 3 },
        "after seven days it may"
    );
    // C made none: it takes this one over.
    assert_eq!(
        rotate::takeover_state(&three.c.lock(), again).expect("state"),
        Takeover::Ready { over: 3 }
    );
    round_at(&three, C, again).await;
    assert_eq!(rotations(&three), before + 1);
    assert_eq!(key_epoch(&three.c.lock()), 4);
}

/// Review focus 4, with the two waiting devices this vault has: both are ready, one takes over,
/// the other picks its change up and waits for its signature; a takeover that loses the race for
/// the rotation leaves nothing behind.
#[tokio::test]
async fn the_ready_devices_make_one_takeover() {
    let three = unfinished_a().await;
    let before = rotations(&three);
    // B takes over; its signed record does not get out (its push fails).
    three
        .vault
        .relay
        .set_failing(Route::Push, Some(RelayError::Network("offline".into())));
    round_at_ignoring(&three, B, DUE).await;
    three.vault.relay.set_failing(Route::Push, None);
    assert_eq!(rotations(&three), before + 1);
    assert_eq!(key_epoch(&three.vault.b.lock()), 2);

    // C is ready by what it holds, and has not seen B's change. Called on its own, the takeover
    // sees the vault's newer key change and leaves it to the round.
    assert_eq!(
        rotate::takeover_state(&three.c.lock(), DUE).expect("state"),
        Takeover::Ready { over: 1 }
    );
    assert!(!try_takeover(&three, C, DUE).await);
    assert_eq!(rotations(&three), before + 1, "no rotation was sent");
    // The race itself: C believes it has seen every key change, and a server that still lets its
    // retired token read lets it get as far as the rotation, which the server refuses.
    exec(&three.c.lock(), "UPDATE sync_state SET rekey_seen = 2");
    exec(
        &three.c.lock(),
        "DELETE FROM app_config WHERE key = 'sync.takeover_tried'",
    );
    three.vault.relay.set_accept_retired_reads(true);
    assert!(!try_takeover(&three, C, DUE).await);
    three.vault.relay.set_accept_retired_reads(false);
    assert_eq!(rotations(&three), before + 2, "C's rotation was refused");
    {
        let c = three.c.lock();
        assert!(!rotation_pending(&c));
        assert_eq!(key_epoch(&c), 1);
        assert_eq!(rekey::removal_not_done(&c).expect("notice"), None);
        exec(&c, "UPDATE sync_state SET rekey_seen = 1");
    }

    // In a round C picks B's change up and waits for B's signature.
    let report = round_at(&three, C, DUE).await;
    assert_eq!(report.problem, Some(SyncProblem::KeyChangeWaiting));
    assert_eq!(entries(&three.c.lock()), vec![1, 2]);
    assert_eq!(rotations(&three), before + 2);
    for _ in 0..2 {
        for id in [B, C] {
            round_at(&three, id, DUE).await;
        }
    }
    let c = three.c.lock();
    assert_eq!(entries(&c), Vec::<u32>::new());
    assert_eq!((mark(&c, 1), key_epoch(&c)), (Some(2), 2));
    assert_eq!(rotations(&three), before + 2);
}

/// What the person confirms says whether the change takes others over, and from which epoch: a
/// consent given for an ordinary removal is not one for a takeover.
#[tokio::test]
async fn the_consent_binds_the_takeover() {
    let three = unfinished_a().await;
    let mut plan = rotate::plan(&three.vault.b.lock(), &[A], &[], false, NOW).expect("a plan");
    assert_eq!(plan.takeover, Some(1));
    let given = plan.consent.clone();
    assert_eq!(rotate::consent(&plan), given);
    plan.takeover = None;
    assert_ne!(rotate::consent(&plan), given);
    plan.takeover = Some(2);
    assert_ne!(rotate::consent(&plan), given);
}

/// The person removes the device that did not finish: no day's wait, the usual plan and consent.
/// The removal is a takeover (`Plan::takeover`, part of the consent), its record names the
/// unfinished change, and the removed device learns it was removed.
#[tokio::test]
async fn removing_the_unfinished_device_takes_the_change_over_at_once() {
    let three = unfinished_a().await;
    {
        let b = three.vault.b.lock();
        let plan = rotate::plan(&b, &[A], &[], false, NOW).expect("plan");
        assert_eq!(plan.takeover, Some(1));
        let ordinary = rotate::Plan {
            takeover: None,
            ..plan.clone()
        };
        assert_ne!(
            rotate::consent(&ordinary),
            plan.consent,
            "the takeover is part of what is confirmed"
        );
    }

    let outcome = remove(&three, B, &[A]).await.expect("removed");

    assert!(
        matches!(outcome, Outcome::Changed { epoch: 2, .. }),
        "{outcome:?}"
    );
    {
        let b = three.vault.b.lock();
        assert_eq!(entries(&b), Vec::<u32>::new(), "signed in the call");
        assert_eq!(mark(&b, 1), Some(2));
        let queued = head::unsent_records(&b).expect("records");
        assert_eq!(queued.len(), 1);
        let record = HeadRecord::decode(&queued[0]).expect("decodes");
        assert_eq!(
            (record.over, record.to_epoch, record.signer),
            (Some(1), 2, B)
        );
    }
    for _ in 0..2 {
        for id in [B, C] {
            round_of(&three.vault, three.device(id)).await;
        }
    }
    {
        let c = three.c.lock();
        assert_eq!(entries(&c), Vec::<u32>::new());
        assert_eq!((mark(&c, 1), key_epoch(&c)), (Some(2), 2));
        assert!(has_institution(&c, "b-ahead"));
    }
    rounds(&three, &[A], 2).await;
    assert!(!sync_on(&three.vault.a.lock()), "A learns it was removed");
}

/// Everything else stays closed while a head is unverified, and says what is true: the change
/// finishes by itself.
#[tokio::test]
async fn removing_another_device_while_waiting_answers_waiting_for_device() {
    let three = unfinished_a().await;
    {
        let b = three.vault.b.lock();
        for (removing, new_kit) in [(vec![C], false), (vec![], true)] {
            let error = rotate::plan(&b, &removing, &[], new_kit, NOW).expect_err("refused");
            assert_eq!(
                plan_refusal(&error).as_deref(),
                Some(rotate::WAITING_FOR_DEVICE),
                "{removing:?} {new_kit}"
            );
        }
    }
    let before = rotations(&three);
    for (removing, new_kit) in [(vec![C], false), (vec![], true)] {
        let error = rotate::remove(
            &three.vault.relay,
            &three.vault.b,
            rotate::Removal {
                removing: &removing,
                new_kit,
                consent: "not read",
            },
            three.dir.path(),
            &|| {},
            NOW,
        )
        .await
        .expect_err("refused");
        assert_eq!(
            refusal(&error).as_deref(),
            Some(rotate::WAITING_FOR_DEVICE),
            "{error:?}"
        );
    }
    assert_eq!(rotations(&three), before);
    assert_eq!(key_epoch(&three.vault.b.lock()), 1);
}

/// A write added to the stretch after the taker's first look: the taker's fresh read before the
/// rotation differs from what it saw. The automatic takeover does not happen and says nothing; the
/// removal of the unfinished device answers that the server changed.
#[tokio::test]
async fn a_write_placed_in_the_stretch_after_the_look_stops_the_takeover_before_the_rotation() {
    let Held { three, free, .. } = held().await;
    assert_eq!(place_late(&three).await, free);
    let before = rotations(&three);

    assert!(!try_takeover(&three, B, DUE).await);

    {
        let b = three.vault.b.lock();
        assert!(!rotation_pending(&b));
        assert_eq!(key_epoch(&b), 1);
        assert_eq!(rekey::removal_not_done(&b).expect("notice"), None);
    }
    let error = remove(&three, B, &[A]).await.expect_err("refused");
    assert_eq!(
        refusal(&error).as_deref(),
        Some(rotate::TAKEOVER_SERVER_CHANGED)
    );
    let b = three.vault.b.lock();
    assert!(!rotation_pending(&b));
    assert_eq!(key_epoch(&b), 1);
    assert_eq!(rotations(&three), before, "no rotation was sent");
}

/// The same write placed after the rotation and before the taker reads its range (here: the
/// server took the rotation, its answer was lost, and the write came before the next round):
/// the taker has changed the key and does not sign. It holds still like any device whose own
/// head is unsigned, and after its own wait another device takes its change over.
#[tokio::test]
async fn a_write_placed_in_the_stretch_after_the_rotation_is_not_signed() {
    let Held { three, free, .. } = held().await;
    three.vault.relay.lose_next_answer(Route::RotateToken);
    assert!(!try_takeover(&three, B, DUE).await);
    assert!(rotation_pending(&three.vault.b.lock()), "the change waits");
    assert_eq!(place_late(&three).await, free);
    let pushes = calls_of(&three, Route::Push);

    round_at_ignoring(&three, B, DUE).await;

    {
        let b = three.vault.b.lock();
        assert_eq!(key_epoch(&b), 2, "the server took the change");
        assert!(
            head::own_unverified(&b).expect("own"),
            "and B does not sign"
        );
        assert_eq!(entries(&b), vec![1, 2]);
        assert_eq!(mark(&b, 1), None);
        assert!(head::unsent_records(&b).expect("records").is_empty());
        assert!(!has_institution(&b, "late"));
    }
    assert_eq!(calls_of(&three, Route::Push), pushes, "B holds still");
    assert_eq!(
        rotate::takeover_state(&three.vault.b.lock(), DUE + 30 * DAY).expect("state"),
        Takeover::Nothing,
        "a device whose own head is unsigned takes nothing over"
    );

    // C, which is past the stretch, picks B's change up, waits its day and takes it over.
    round_at(&three, C, DUE).await;
    assert_eq!(entries(&three.c.lock()), vec![1, 2]);
    assert!(cursor(&three.c.lock()) >= free, "C is past the stretch");
    let later = DUE + DAY + rotate::TAKEOVER_DELAY_MAX_SECS;
    let before = rotations(&three);
    round_at(&three, C, later).await;
    assert_eq!(rotations(&three), before + 1);
    {
        let c = three.c.lock();
        assert_eq!(key_epoch(&c), 3);
        assert_eq!(entries(&c), Vec::<u32>::new());
        assert_eq!((mark(&c, 1), mark(&c, 2)), (Some(3), Some(3)));
    }
    round_at(&three, C, later).await;
    assert_eq!(signers(&three, C), vec![(C, Some(1), 3)]);
    // B drops its own unsigned head when it verifies C's takeover; what it did not see at its
    // first look it still does not apply.
    rounds(&three, &[B], 3).await;
    let b = three.vault.b.lock();
    assert_eq!(entries(&b), Vec::<u32>::new());
    assert_eq!((mark(&b, 1), mark(&b, 2)), (Some(3), Some(3)));
    assert!(!has_institution(&b, "late"));
}

/// An op the look saw that the server no longer serves is a difference like any other.
#[tokio::test]
async fn an_op_the_look_saw_that_is_missing_later_is_a_difference() {
    let Held { three, c_ahead, .. } = held().await;
    three.vault.relay.drop_op(c_ahead);
    let before = rotations(&three);

    assert!(!try_takeover(&three, B, DUE).await);
    let error = remove(&three, B, &[A]).await.expect_err("refused");

    assert_eq!(
        refusal(&error).as_deref(),
        Some(rotate::TAKEOVER_SERVER_CHANGED)
    );
    let b = three.vault.b.lock();
    assert!(!rotation_pending(&b));
    assert_eq!(key_epoch(&b), 1);
    assert_eq!(rotations(&three), before);
}

/// A takeover that did not happen is not tried again in every round: the next try is an hour
/// later.
#[tokio::test]
async fn a_takeover_that_did_not_happen_is_tried_again_after_an_hour() {
    let Held { three, c_ahead, .. } = held().await;
    three.vault.relay.drop_op(c_ahead);
    assert!(!try_takeover(&three, B, DUE).await);
    let pulls = calls_of(&three, Route::Pull);

    assert!(!try_takeover(&three, B, DUE + 60).await);

    assert_eq!(calls_of(&three, Route::Pull), pulls, "nothing was read");
    let b = three.vault.b.lock();
    assert_eq!(
        rotate::takeover_state(&b, DUE + rotate::TAKEOVER_RETRY_SECS - 1).expect("state"),
        Takeover::NotYet
    );
    assert_eq!(
        rotate::takeover_state(&b, DUE + rotate::TAKEOVER_RETRY_SECS).expect("state"),
        Takeover::Ready { over: 1 }
    );
}

/// The stated residual (spec §2.2, §2.5): a write placed in the stretch before any device's first
/// look is what every device first saw. The taker signs it and every device applies it. Nothing
/// short of the remover's own signature closes this; the test records that it is so.
#[tokio::test]
async fn a_write_placed_before_every_first_look_is_signed() {
    let three = three().await;
    institution(&three.vault.b.lock(), "b-ahead");
    round_of(&three.vault, &three.vault.b).await;
    three.vault.relay.lift_next_rotation_head(1);
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    new_kit(&three, A).await.expect("A changes the key");
    three.vault.relay.set_failing(Route::Pull, None);
    let free = place_late(&three).await;
    assert_eq!(
        free,
        state::epochs(&three.vault.a.lock()).expect("epochs")[&1]
    );
    for id in [B, C] {
        round_of(&three.vault, three.device(id)).await;
    }

    for _ in 0..3 {
        for id in [B, C] {
            round_at(&three, id, DUE).await;
        }
    }

    for id in [B, C] {
        let conn = three.device(id).lock();
        assert_eq!(entries(&conn), Vec::<u32>::new(), "{id:?}");
        assert_eq!(mark(&conn, 1), Some(2), "{id:?}");
        assert!(has_institution(&conn, "late"), "{id:?}");
    }
}

/// A refuted head is never taken over, by itself or through a removal, and the removal's answer
/// does not promise that the change finishes by itself.
#[tokio::test]
async fn no_takeover_with_a_refuted_head() {
    let three = unfinished_a().await;
    refute(&three.vault.b.lock(), 1);
    let before = rotations(&three);

    assert_eq!(
        rotate::takeover_state(&three.vault.b.lock(), DUE).expect("state"),
        Takeover::Nothing
    );
    assert!(!try_takeover(&three, B, DUE).await);
    let error = rotate::plan(&three.vault.b.lock(), &[A], &[], false, NOW).expect_err("refused");
    assert_eq!(
        plan_refusal(&error).as_deref(),
        Some(rotate::TAKEOVER_NOT_HERE)
    );
    assert_eq!(rotations(&three), before);
    assert_eq!(entries(&three.vault.b.lock()), vec![1]);
}

/// The device whose own head is unsigned takes nothing over (decision T5): what keeps it from
/// signing would keep its takeover from signing too.
#[tokio::test]
async fn no_takeover_from_the_remover() {
    let three = unfinished_a().await;
    let before = rotations(&three);

    assert_eq!(
        rotate::takeover_state(&three.vault.a.lock(), DUE + 30 * DAY).expect("state"),
        Takeover::Nothing
    );
    assert!(!try_takeover(&three, A, DUE + 30 * DAY).await);
    assert_eq!(rotations(&three), before);
}

/// Without a first look of every head (pending or given up) a device takes nothing over, and the
/// removal of the unfinished device says it cannot be done from here.
#[tokio::test]
async fn no_takeover_with_the_look_not_done_or_given_up() {
    for look in [head::Look::Pending, head::Look::None] {
        let three = unfinished_a().await;
        change_entries(&three.vault.b.lock(), |entries| entries[0].look = look);
        let before = rotations(&three);

        assert_eq!(
            rotate::takeover_state(&three.vault.b.lock(), DUE).expect("state"),
            Takeover::NotHere,
            "{look:?}"
        );
        assert!(!try_takeover(&three, B, DUE).await);
        let error =
            rotate::plan(&three.vault.b.lock(), &[A], &[], false, NOW).expect_err("refused");
        assert_eq!(
            plan_refusal(&error).as_deref(),
            Some(rotate::TAKEOVER_NOT_HERE),
            "{look:?}"
        );
        assert_eq!(rotations(&three), before);
    }
}

/// A device that cannot read from its cursor to the end of the log (the server no longer keeps
/// it, or it is more than `REMOVAL_MAX_BEHIND` long) could not sign its range: no takeover, and
/// the removal of the unfinished device says it cannot be done from here.
#[tokio::test]
async fn no_takeover_from_a_device_too_far_behind() {
    let Held { three, .. } = held().await;
    let end = last_seq(&three);
    let creds = keys::credentials(&three.c.lock())
        .expect("creds")
        .expect("bound");
    three
        .vault
        .relay
        .put_snapshot(&creds.auth(), end, vec![7; 64])
        .await
        .expect("a snapshot");
    three.vault.relay.prune_to(end);
    assert!(cursor(&three.vault.b.lock()) < end);
    let before = rotations(&three);

    assert!(!try_takeover(&three, B, DUE).await);
    let error = remove(&three, B, &[A]).await.expect_err("refused");

    assert_eq!(refusal(&error).as_deref(), Some(rotate::TAKEOVER_NOT_HERE));
    assert_eq!(rotations(&three), before);
    assert!(!rotation_pending(&three.vault.b.lock()));
}

/// A takeover whose record never comes is taken over in turn, after its own day, by a record that
/// names every epoch still unverified.
#[tokio::test]
async fn a_takeover_of_a_takeover_waits_its_own_day() {
    let three = unfinished_a().await;
    three
        .vault
        .relay
        .set_failing(Route::Push, Some(RelayError::Network("offline".into())));
    round_at_ignoring(&three, B, DUE).await;
    three.vault.relay.set_failing(Route::Push, None);
    assert_eq!(key_epoch(&three.vault.b.lock()), 2);
    round_at(&three, C, DUE).await;
    assert_eq!(entries(&three.c.lock()), vec![1, 2]);
    let before = rotations(&three);

    assert_eq!(
        rotate::takeover_state(&three.c.lock(), DUE + DAY - 1).expect("state"),
        Takeover::NotYet,
        "the takeover has its own day, whatever the first head has waited"
    );
    round_at(&three, C, DUE + DAY - 1).await;
    assert_eq!(rotations(&three), before);
    let later = DUE + DAY + rotate::TAKEOVER_DELAY_MAX_SECS;
    round_at(&three, C, later).await;

    assert_eq!(rotations(&three), before + 1);
    {
        let c = three.c.lock();
        assert_eq!(key_epoch(&c), 3);
        assert_eq!(entries(&c), Vec::<u32>::new());
        assert_eq!((mark(&c, 1), mark(&c, 2)), (Some(3), Some(3)));
    }
    round_at(&three, C, later).await;
    assert!(
        signers(&three, C).contains(&(C, Some(1), 3)),
        "the record names every epoch that was unverified"
    );
}

/// Review focus 5: the app is closed or the network drops at each point of an automatic takeover.
/// The next round finishes it; there is no second takeover and nothing is told to anyone.
#[tokio::test]
async fn a_quit_at_every_await_point_of_a_takeover() {
    // The change is stored, the rotation never reached the server.
    let three = unfinished_a().await;
    let before = rotations(&three);
    three
        .vault
        .relay
        .fail_next(Route::RotateToken, RelayError::Network("offline".into()));
    assert!(!try_takeover(&three, B, DUE).await);
    assert!(rotation_pending(&three.vault.b.lock()));
    assert_eq!(key_epoch(&three.vault.b.lock()), 1);
    round_at(&three, B, DUE).await;
    assert_finished(&three, before + 2);

    // The server took the rotation, its answer was lost.
    let three = unfinished_a().await;
    let before = rotations(&three);
    three.vault.relay.lose_next_answer(Route::RotateToken);
    assert!(!try_takeover(&three, B, DUE).await);
    assert!(rotation_pending(&three.vault.b.lock()));
    round_at(&three, B, DUE).await;
    assert_finished(&three, before + 1);

    // The change is committed, its range is not read (between the commit and the signature):
    // B's pull is held in the stretch, so its range is not empty. The first read is the taker's
    // fresh look before the rotation, the second the range of its own change.
    let Held { three, .. } = held().await;
    let before = rotations(&three);
    three
        .vault
        .relay
        .fail_after(Route::Pull, 1, RelayError::Network("offline".into()));
    assert!(try_takeover(&three, B, DUE).await, "the key changed");
    {
        let b = three.vault.b.lock();
        assert_eq!(key_epoch(&b), 2);
        assert!(head::own_unverified(&b).expect("own"));
        assert_eq!(entries(&b), vec![1, 2]);
    }
    round_at(&three, B, DUE).await;
    assert_finished(&three, before + 1);
}

/// B's takeover is done: one key change, signed, and nothing was told to anyone.
fn assert_finished(three: &Three, rotation_calls: usize) {
    let b = three.vault.b.lock();
    assert_eq!(key_epoch(&b), 2);
    assert_eq!(entries(&b), Vec::<u32>::new());
    assert_eq!(mark(&b, 1), Some(2));
    assert!(!rotation_pending(&b));
    assert_eq!(rekey::removal_not_done(&b).expect("notice"), None);
    assert_eq!(rotations(three), rotation_calls);
    assert_eq!(
        rotate::takeover_state(&b, DUE + 30 * DAY).expect("state"),
        Takeover::Nothing
    );
}

// ---- The adversarial reading of 2026-12-21 (ADR 0042) -------------------------------------

/// Finding F2: a takeover record names every epoch from `over` up to its own, so a device may
/// take over only when it holds every one of them unverified. One that holds epoch 1 unverified
/// and epoch 2 verified would otherwise sign a record that makes the other devices drop epoch 2
/// without ever checking the range its maker signed.
#[tokio::test]
async fn no_takeover_over_a_key_change_the_device_has_verified() {
    let three = unfinished_a().await;
    // B makes an ordinary second key change (its gate set aside) and C verifies it: C holds
    // epoch 1 unverified and epoch 2 verified.
    takeover_by(&three, B, None).await;
    rounds(&three, &[B], 1).await;
    rounds(&three, &[C], 3).await;
    {
        let c = three.c.lock();
        assert_eq!(entries(&c), vec![1]);
        assert_eq!(key_epoch(&c), 2);
        assert_eq!(
            rotate::takeover_state(&c, DUE + 30 * DAY).expect("state"),
            Takeover::Nothing
        );
        assert_eq!(rotate::removal_takeover(&c, &[A]).expect("state"), None);
        let error = rotate::plan(&c, &[A], &[], false, NOW).expect_err("refused");
        assert_eq!(
            plan_refusal(&error).as_deref(),
            Some(rotate::WAITING_FOR_DEVICE)
        );
    }
    let before = rotations(&three);

    round_at(&three, C, DUE + 30 * DAY).await;

    assert_eq!(rotations(&three), before, "no rotation");
    assert_eq!(key_epoch(&three.c.lock()), 2);
}

/// Finding F5: the device that did not finish is removed by the takeover, and then, with a
/// server that still takes its writes, puts a record for its own change on the server. The
/// record sits above the head of the change that removed it, in an envelope sealed under the
/// key of before that change: no honest device writes there with that key. A device that has
/// picked the removal up and not verified it yet does not take that record; the takeover
/// settles the epoch.
#[tokio::test]
async fn a_record_placed_by_the_removed_maker_after_its_removal_verifies_nothing() {
    let three = unfinished_a().await;
    // A signs its own change and never sends the record.
    sign_without_sending(&three).await;
    remove(&three, B, &[A]).await.expect("removed");
    rounds(&three, &[B], 1).await;
    three.vault.relay.set_accept_retired_writes(true);
    push_a_record(&three).await;
    three.vault.relay.set_accept_retired_writes(false);

    // C picks B's change up. The records are looked for in the order of their epochs, so A's
    // is met first.
    rounds(&three, &[C], 3).await;

    let c = three.c.lock();
    assert_eq!(key_epoch(&c), 2);
    assert_eq!(
        range::base_of(&c, 1).expect("base"),
        None,
        "A's late record verified nothing"
    );
    assert_eq!(entries(&c), Vec::<u32>::new());
    assert_eq!(mark(&c, 1), Some(2), "the takeover settles the epoch");
}

/// Finding F6: a taker that refuted a head it names, between its commit and its signature,
/// signs nothing: the others must not be made to drop a head this device found to be false.
#[tokio::test]
async fn a_taker_that_refuted_a_head_it_names_signs_nothing() {
    let Held { three, .. } = held().await;
    // The rotation lands, the range read fails: B's takeover is committed and unsigned.
    three
        .vault
        .relay
        .fail_after(Route::Pull, 1, RelayError::Network("offline".into()));
    assert!(try_takeover(&three, B, DUE).await, "the key changed");
    refute(&three.vault.b.lock(), 1);

    let signed = head::verify_own(&three.vault.relay, &three.vault.b, DUE)
        .await
        .expect("no error");

    assert_ne!(signed, head::OwnHead::Signed);
    let b = three.vault.b.lock();
    assert!(head::own_unverified(&b).expect("own"));
    assert!(head::unsent_records(&b).expect("records").is_empty());
    assert_eq!(mark(&b, 1), None);
}

/// Finding F6, second half: a takeover whose answer was lost is sent again only while it is
/// still one this device may make. Here the original record arrived meanwhile and verified the
/// head, so there is nothing left to take over: the stored change is dropped, with no notice.
#[tokio::test]
async fn a_stored_takeover_is_not_sent_again_once_its_head_is_verified() {
    let three = unfinished_a().await;
    let before = rotations(&three);
    // The rotation call fails before the server takes it: the change stays pending.
    three
        .vault
        .relay
        .fail_next(Route::RotateToken, RelayError::Network("offline".into()));
    assert!(!try_takeover(&three, B, DUE).await);
    assert!(rotation_pending(&three.vault.b.lock()));
    // A comes back and signs; its record reaches the server.
    rounds(&three, &[A], 2).await;

    round_at(&three, B, DUE).await;
    round_at(&three, B, DUE).await;

    let b = three.vault.b.lock();
    assert!(!rotation_pending(&b), "the stored takeover is dropped");
    assert_eq!(key_epoch(&b), 1, "no second key change");
    assert_eq!(entries(&b), Vec::<u32>::new(), "A's record verified it");
    assert_eq!(mark(&b, 1), None);
    assert_eq!(rekey::removal_not_done(&b).expect("notice"), None);
    assert_eq!(rotations(&three), before + 1, "only the call that failed");
}

/// Finding F6, second half, the other reason: a write placed in the stretch between the try
/// that failed and the next one. The first try's fresh read is as old as the wait; the stored
/// takeover is read against the look again and dropped.
#[tokio::test]
async fn a_stored_takeover_is_not_sent_again_when_the_stretch_changed() {
    let Held { three, free, .. } = held().await;
    let before = rotations(&three);
    three
        .vault
        .relay
        .fail_next(Route::RotateToken, RelayError::Network("offline".into()));
    assert!(!try_takeover(&three, B, DUE).await);
    assert!(rotation_pending(&three.vault.b.lock()));
    assert_eq!(place_late(&three).await, free);

    round_at_ignoring(&three, B, DUE).await;

    let b = three.vault.b.lock();
    assert!(!rotation_pending(&b), "the stored takeover is dropped");
    assert_eq!(key_epoch(&b), 1);
    assert!(!has_institution(&b, "late"));
    assert_eq!(rekey::removal_not_done(&b).expect("notice"), None);
    assert_eq!(rotations(&three), before + 1, "only the call that failed");
}

/// Finding F1 of the audit of 2026-12-21, and what answers it (ADR 0042).
///
/// The remover is alive and has signed, and the server took its record. A server that works with
/// the removed device hides everything the remover wrote since from the other devices, lets the
/// removed device write into the room below a lifted head, and only then shows the others the key
/// change. Each of them first sees the stretch with that write in it, one of them takes the
/// change over after a day, and they apply the write: with the remover hidden, they cannot tell
/// it from a remover that is gone. That much the takeover gives up, and this test says so.
///
/// What it does not give up: the remover knows. It holds the range it signed, and the taker's
/// range, which it has to read to verify the takeover, holds below the head of its own change a
/// write it did not sign there (`head::signed_ranges_stand`). The takeover is refused on the
/// remover's device, which reports the key change as not verified instead of going along in
/// silence.
#[tokio::test]
async fn a_takeover_of_a_removal_whose_record_the_server_hid_is_refuted_by_the_remover() {
    let three = three().await;
    three.vault.relay.lift_next_rotation_head(1);
    remove(&three, A, &[C]).await.expect("removed");
    assert!(
        !head::own_unverified(&three.vault.a.lock()).expect("own"),
        "A signed in the call"
    );
    let free = state::epochs(&three.vault.a.lock()).expect("epochs")[&1];
    // A sends its record; its pull passes the free position while that is empty.
    round_of(&three.vault, &three.vault.a).await;
    assert_eq!(records_on_server(&three, A).len(), 1, "the server took it");
    // The server hides everything the remover wrote since.
    for seq in free + 1..=last_seq(&three) {
        three.vault.relay.drop_op(seq);
    }
    // The removed device writes into the room below the head.
    three.vault.relay.set_accept_retired_writes(true);
    let sealed = write_and_seal(&three.vault, &three.c, "from-removed");
    let id = op_id(&sealed);
    push(&three.vault.relay, &three.vault.creds, &[sealed]).await;
    three.vault.relay.set_accept_retired_writes(false);
    let placed = three
        .vault
        .relay
        .ops()
        .iter()
        .find(|op| op.id == id)
        .expect("the server took it")
        .seq;
    assert_eq!(placed, free);

    // B is shown the key change only now, looks, waits its day and takes over.
    round_of(&three.vault, &three.vault.b).await;
    assert_eq!(
        unverified_of(&three.vault.b.lock(), 1).expect("waits").look,
        head::Look::Done
    );
    assert!(!has_institution(&three.vault.b.lock(), "from-removed"));
    for _ in 0..3 {
        round_at(&three, B, DUE).await;
    }
    {
        let b = three.vault.b.lock();
        assert_eq!(key_epoch(&b), 2, "B took the change over");
        assert_eq!(entries(&b), Vec::<u32>::new());
        assert!(
            has_institution(&b, "from-removed"),
            "the stated cost: the write B first saw there is applied"
        );
        assert_eq!(rekey::key_change_overrun(&b).expect("notice"), None);
    }

    // The remover is shown the takeover and refuses it.
    let mut problems = Vec::new();
    for _ in 0..3 {
        problems.push(round_at(&three, A, DUE).await.problem);
    }
    let a = three.vault.a.lock();
    assert_eq!(
        problems.last(),
        Some(&Some(SyncProblem::KeyChangeUnverified)),
        "{problems:?}"
    );
    assert!(unverified_of(&a, 2).expect("held").refuted);
    assert_eq!(mark(&a, 1), None, "its own signed change stands");
    assert!(!has_institution(&a, "from-removed"));
}

/// The honest case the takeover exists for, seen from the device that did not finish: it signed
/// its change, never sent the record, and comes back after another device took the change over.
/// The stretch the taker signed is the one it signed itself: it verifies the takeover, sends its
/// late record under the new key, and reports nothing.
#[tokio::test]
async fn the_maker_that_signed_and_never_sent_goes_along_with_the_takeover() {
    let three = unfinished_a().await;
    sign_without_sending(&three).await;
    assert!(range::base_of(&three.vault.a.lock(), 1)
        .expect("base")
        .is_some());
    for _ in 0..3 {
        for id in [B, C] {
            round_at(&three, id, DUE).await;
        }
    }
    assert_eq!(mark(&three.vault.b.lock(), 1), Some(2), "taken over");

    let mut problems = Vec::new();
    for _ in 0..3 {
        for id in [A, B, C] {
            problems.push(round_at(&three, id, DUE).await.problem);
        }
    }

    assert!(problems.iter().all(Option::is_none), "{problems:?}");
    let a = three.vault.a.lock();
    assert_eq!(key_epoch(&a), 2);
    assert_eq!(entries(&a), Vec::<u32>::new());
    assert!(head::unsent_records(&a).expect("records").is_empty());
    let creds = keys::credentials(&a).expect("creds").expect("bound");
    drop(a);
    let late: Vec<Option<u32>> = three
        .vault
        .relay
        .ops()
        .iter()
        .filter_map(|op| {
            let json = crate::services::sync::envelope::open_op(
                |e| creds.keys.get(e),
                &creds.vault_id.0,
                &op.ct,
            )
            .ok()?;
            let changes = crate::services::sync::changeset::from_json(&json).ok()?;
            let record = HeadRecord::decode(changes.rekey_head.as_deref()?).ok()?;
            (record.signer == A && record.to_epoch == 1)
                .then(|| crate::services::sync::envelope::envelope_epoch(&op.ct))
        })
        .collect();
    assert_eq!(
        late,
        vec![Some(2)],
        "the late record went out once, under the takeover's key"
    );
}

/// The maker's record reaches the server after the taker last looked for it and before the
/// taker's rotation. The taker looks once more after its rotation and before it signs: it finds
/// the record, verifies the change by it like any device, and its own change takes nothing over.
#[tokio::test]
async fn a_record_that_lands_just_before_the_rotation_is_found_and_nothing_is_taken_over() {
    let three = unfinished_a().await;
    // A signs and its record reaches the server; B has not looked since.
    round_of(&three.vault, &three.vault.a).await;
    assert_eq!(records_on_server(&three, A).len(), 1);

    assert!(try_takeover(&three, B, DUE).await, "the rotation was sent");

    {
        let b = three.vault.b.lock();
        assert_eq!(key_epoch(&b), 2);
        assert_eq!(entries(&b), Vec::<u32>::new(), "both are settled");
        assert_eq!(mark(&b, 1), None, "A's change is verified by A's record");
        let queued = head::unsent_records(&b).expect("records");
        let record = HeadRecord::decode(&queued[0]).expect("decodes");
        assert_eq!(
            (record.over, record.to_epoch),
            (None, 2),
            "an ordinary record"
        );
    }
    let mut problems = Vec::new();
    for _ in 0..3 {
        for id in [A, B, C] {
            problems.push(round_at(&three, id, DUE).await.problem);
        }
    }
    assert!(problems.iter().all(Option::is_none), "{problems:?}");
    for id in [A, B, C] {
        let conn = three.device(id).lock();
        assert_eq!(key_epoch(&conn), 2, "{id:?}");
        assert_eq!(entries(&conn), Vec::<u32>::new(), "{id:?}");
        assert_eq!(mark(&conn, 1), None, "{id:?}");
    }
}

/// The maker signed while a position below its head was empty; the server then let a holder of
/// the old key write there, showed the others the stretch with that write, held the maker's
/// record back, and releases it only when the taker has sent its rotation. The taker's look after
/// the rotation finds the record, whose signed range does not hold the write: the head is
/// refuted, nothing is signed for the takeover, and the write is not applied.
#[tokio::test]
async fn a_record_released_after_the_rotation_over_a_changed_stretch_stops_the_taker() {
    let three = three().await;
    institution(&three.vault.b.lock(), "b-ahead");
    round_of(&three.vault, &three.vault.b).await;
    three.vault.relay.lift_next_rotation_head(1);
    three
        .vault
        .relay
        .set_failing(Route::Pull, Some(RelayError::Network("offline".into())));
    new_kit(&three, A).await.expect("A changes the key");
    three.vault.relay.set_failing(Route::Pull, None);
    // A signs the stretch as it is, the free position empty; the record is not on the server.
    sign_without_sending(&three).await;
    place_late(&three).await;
    for id in [B, C] {
        round_of(&three.vault, three.device(id)).await;
    }
    // The record is released: B has not looked for it since. (A's queue also holds an envelope
    // the server already has, so the count of newly taken ones is not asserted.)
    let (creds, queued) = {
        let a = three.vault.a.lock();
        let queued: Vec<Vec<u8>> = a
            .prepare("SELECT envelope FROM sync_unsent ORDER BY seq")
            .expect("unsent")
            .query_map([], |r| r.get(0))
            .expect("rows")
            .map(|row| row.expect("row"))
            .collect();
        (
            keys::credentials(&a).expect("creds").expect("bound"),
            queued,
        )
    };
    let ops: Vec<crate::services::sync::relay::OutgoingOp> = queued
        .iter()
        .map(|ct| crate::services::sync::relay::OutgoingOp {
            id: op_id(ct),
            ct: ct.clone(),
        })
        .collect();
    three
        .vault
        .relay
        .push(&creds.auth(), &ops)
        .await
        .expect("the server takes A's record");
    assert_eq!(records_on_server(&three, A).len(), 1);

    assert!(try_takeover(&three, B, DUE).await, "the rotation was sent");

    let report = round_at(&three, B, DUE).await;
    let b = three.vault.b.lock();
    assert_eq!(report.problem, Some(SyncProblem::KeyChangeUnverified));
    assert!(unverified_of(&b, 1).expect("held").refuted);
    assert!(head::own_unverified(&b).expect("own"), "nothing is signed");
    assert!(head::unsent_records(&b).expect("records").is_empty());
    assert!(!has_institution(&b, "late"));
}

/// A's removal of C, signed and sent with room below its head, whose record the server hides
/// from B. B takes
/// the change over after a day at the server's head, which A has read up to: A stands past the
/// head of B's key change when it is shown the takeover. `forged` puts a write of the removed
/// device into the room below A's head before B's first look. Returns the head of B's change.
async fn taken_over_past_its_maker(three: &Three, forged: bool) -> u64 {
    three.vault.relay.lift_next_rotation_head(1);
    remove(three, A, &[C]).await.expect("removed");
    let free = state::epochs(&three.vault.a.lock()).expect("epochs")[&1];
    round_of(&three.vault, &three.vault.a).await;
    {
        let a = three.vault.a.lock();
        assert!(range::base_of(&a, 1).expect("base").is_some());
    }
    for seq in free + 1..=last_seq(three) {
        three.vault.relay.drop_op(seq);
    }
    if forged {
        three.vault.relay.set_accept_retired_writes(true);
        let sealed = write_and_seal(&three.vault, &three.c, "from-removed");
        push(&three.vault.relay, &three.vault.creds, &[sealed]).await;
        three.vault.relay.set_accept_retired_writes(false);
    }
    // Whatever B sends while it waits, A reads before B rotates.
    round_of(&three.vault, &three.vault.b).await;
    round_of(&three.vault, &three.vault.a).await;
    for _ in 0..3 {
        round_at(three, B, DUE).await;
    }
    let b = three.vault.b.lock();
    assert_eq!(key_epoch(&b), 2, "B took the change over");
    assert_eq!(has_institution(&b, "from-removed"), forged);
    let head2 = state::epochs(&b).expect("epochs")[&2];
    assert!(
        cursor(&three.vault.a.lock()) >= head2,
        "A is past that head"
    );
    head2
}

/// The attack on a removal, seen by a remover that stands past the head of the takeover and so
/// had nothing to read before. It holds the range it signed. Shown the takeover, it reads
/// the taker's range all the same, and finds below the head of its own change something it did
/// not sign there: the takeover is refuted.
#[tokio::test]
async fn a_takeover_over_a_stretch_its_maker_signed_otherwise_is_refuted_by_the_maker() {
    let three = three().await;
    taken_over_past_its_maker(&three, true).await;

    let mut problems = Vec::new();
    for _ in 0..3 {
        problems.push(round_at(&three, A, DUE).await.problem);
    }

    let a = three.vault.a.lock();
    assert_eq!(
        problems.last(),
        Some(&Some(SyncProblem::KeyChangeUnverified)),
        "{problems:?}"
    );
    assert!(unverified_of(&a, 2).expect("held").refuted);
    assert!(!has_institution(&a, "from-removed"));
}

/// The same takeover over an untouched stretch: the maker goes along. A test that nothing is
/// refuted by mistake; it does not show that the comparison ran (B's range is empty here and is
/// read without a call), which the test above and
/// `a_maker_that_cannot_read_the_takers_range_goes_along` do.
#[tokio::test]
async fn a_takeover_over_the_stretch_its_maker_signed_is_verified_by_the_maker() {
    let three = three().await;
    taken_over_past_its_maker(&three, false).await;

    let mut problems = Vec::new();
    for _ in 0..3 {
        problems.push(round_at(&three, A, DUE).await.problem);
    }

    let a = three.vault.a.lock();
    assert_eq!(problems, vec![None, None, None]);
    assert_eq!(key_epoch(&a), 2);
    assert_eq!(entries(&a), Vec::<u32>::new());
}

/// The maker, past the takeover's head, cannot read the taker's range (the server pruned it, or
/// says so): it verifies the takeover as a device past the head always did, with no check of the
/// stretch. Stated, not wanted: an honest server prunes only what a snapshot covers and is older
/// than 30 days.
#[tokio::test]
async fn a_maker_that_cannot_read_the_takers_range_goes_along() {
    let three = three().await;
    let head2 = taken_over_past_its_maker(&three, true).await;
    // A picks the takeover's key up in a round that is not shown B's record yet.
    let above: Vec<u64> = (head2 + 1..=last_seq(&three)).collect();
    for seq in &above {
        three.vault.relay.drop_op(*seq);
    }
    round_at(&three, A, DUE).await;
    assert_eq!(entries(&three.vault.a.lock()), vec![2], "A waits for it");
    for seq in &above {
        three.vault.relay.show_op(*seq);
    }
    let creds = keys::credentials(&three.vault.a.lock())
        .expect("creds")
        .expect("bound");
    // The first read is the look-ahead that finds B's record, the second the read of B's range,
    // which A makes though it is past the head: that one is answered as pruned.
    let reads = calls_of(&three, Route::Pull);
    three
        .vault
        .relay
        .fail_after(Route::Pull, 1, RelayError::SnapshotRequired);

    let checked = head::verify_heads(&three.vault.relay, &three.vault.a, &creds, DUE)
        .await
        .expect("checked");

    assert_eq!(calls_of(&three, Route::Pull) - reads, 2, "it tried to read");
    assert_eq!(checked, head::HeadCheck::Clear);
    assert_eq!(entries(&three.vault.a.lock()), Vec::<u32>::new());
}

/// A made two key changes one after the other, signed both, and the server showed B neither
/// record. Returns the vault with B waiting for both, and the last position below the second
/// change's rotation: the record of the second change lies above it.
///
/// With `room`, A writes a row between its two changes, which B is shown (so B's pull stops
/// below it and B's place stays below the second change), and the server reports the head of
/// the second change one position above its log: the position at that head stays empty.
async fn two_changes_hidden_from_b(room: bool) -> (Three, u64) {
    let three = three().await;
    let start = last_seq(&three);
    new_kit(&three, A).await.expect("the first change");
    round_of(&three.vault, &three.vault.a).await;
    let first = last_seq(&three);
    if room {
        institution(&three.vault.a.lock(), "a-between");
        round_of(&three.vault, &three.vault.a).await;
        three.vault.relay.lift_next_rotation_head(1);
    }
    let between = last_seq(&three);
    new_kit(&three, A).await.expect("the second change");
    round_of(&three.vault, &three.vault.a).await;
    assert_eq!(records_on_server(&three, A).len(), 2);
    for seq in (start + 1..=first).chain(between + 1..=last_seq(&three)) {
        three.vault.relay.drop_op(seq);
    }
    round_of(&three.vault, &three.vault.b).await;
    assert_eq!(entries(&three.vault.b.lock()), vec![1, 2]);
    (three, between)
}

/// `two_changes_hidden_from_b` after B's takeover of both has rotated and before B has signed
/// its head: the first read after the rotation fails.
async fn rotated_and_unsigned(room: bool) -> (Three, u64) {
    // How many reads B's takeover makes before it rotates.
    let (dry, _) = two_changes_hidden_from_b(room).await;
    let from = dry.vault.relay.calls().len();
    assert!(try_takeover(&dry, B, DUE).await);
    let calls = dry.vault.relay.calls();
    let rotated = calls[from..]
        .iter()
        .position(|route| *route == Route::RotateToken)
        .expect("it rotated");
    let reads = calls[from..from + rotated]
        .iter()
        .filter(|route| **route == Route::Pull)
        .count();

    let (three, first) = two_changes_hidden_from_b(room).await;
    three
        .vault
        .relay
        .fail_after(Route::Pull, reads, RelayError::Network("timeout".into()));
    assert!(try_takeover(&three, B, DUE).await);
    {
        let b = three.vault.b.lock();
        assert_eq!(key_epoch(&b), 3);
        assert!(head::own_unverified(&b).expect("own"), "not signed yet");
    }
    (three, first)
}

/// The second look settles the upper of two changes a takeover names and not the lower (the
/// server shows the taker that one record after its rotation). The takeover still names the
/// lower one: left out, it would stay unverified on every device that holds the upper one
/// verified, and none of them could ever take it over (audit of the second look, G6).
#[tokio::test]
async fn a_takeover_still_names_a_change_below_one_its_second_look_settled() {
    let (three, first) = rotated_and_unsigned(false).await;
    // The server now shows B the record of A's second change, and never the first.
    for seq in first + 1..=last_seq(&three) {
        three.vault.relay.show_op(seq);
    }

    for _ in 0..2 {
        round_at(&three, B, DUE).await;
    }

    {
        let b = three.vault.b.lock();
        assert_eq!(entries(&b), Vec::<u32>::new(), "nothing is left unverified");
        assert_eq!(mark(&b, 1), Some(3), "the lower change is taken over");
        assert_eq!(
            mark(&b, 2),
            None,
            "the upper one was verified by its maker's record"
        );
    }
    assert!(
        signers(&three, B).contains(&(B, Some(1), 3)),
        "{:?}",
        signers(&three, B)
    );
    // C, shown the same, verifies the upper change by its maker's record and drops the lower
    // one on B's word. (Its pull then stops: the server shows C envelopes below B's head that
    // B, shown nothing before it rotated, did not sign. That is rule 6, not this test's
    // subject.)
    for _ in 0..3 {
        round_at(&three, C, DUE).await;
    }
    let c = three.c.lock();
    assert_eq!(key_epoch(&c), 3);
    assert_eq!(entries(&c), Vec::<u32>::new());
    assert_eq!((mark(&c, 1), mark(&c, 2)), (Some(3), None));
}

/// The other way round: the second look settles the lower of the two changes and not the upper.
/// The takeover then names the upper one only.
#[tokio::test]
async fn a_takeover_stops_naming_a_change_its_second_look_settled_below_the_rest() {
    let (three, first) = rotated_and_unsigned(false).await;
    // The server now shows B the record of A's first change, and never the second.
    let start = unverified_of(&three.vault.b.lock(), 1).expect("held").after;
    for seq in start + 1..=first {
        three.vault.relay.show_op(seq);
    }

    for _ in 0..2 {
        round_at(&three, B, DUE).await;
    }

    let b = three.vault.b.lock();
    assert_eq!(entries(&b), Vec::<u32>::new(), "nothing is left unverified");
    assert_eq!(mark(&b, 1), None, "verified by its maker's record");
    assert_eq!(mark(&b, 2), Some(3), "the upper change is taken over");
    drop(b);
    assert!(
        signers(&three, B).contains(&(B, Some(2), 3)),
        "{:?}",
        signers(&three, B)
    );
}

/// The same run with room below the head of the upper change. B verifies that change by its
/// maker's record, with the room empty, and stores the range its maker signed. Before B reads
/// its own range the server lets a retired token write into the room. B's range now holds, below
/// the head of a change it holds verified and still names, something that change's maker did not
/// sign: B signs nothing (second reading of the audit, finding 1).
#[tokio::test]
async fn a_taker_signs_nothing_over_a_verified_change_whose_stretch_changed() {
    let (three, first) = rotated_and_unsigned(true).await;
    let (room, own_head) = {
        let epochs = state::epochs(&three.vault.b.lock()).expect("epochs");
        (epochs[&2], epochs[&3])
    };
    assert!(
        cursor(&three.vault.b.lock()) < room,
        "B's range will hold it"
    );
    // The server now shows B the record of A's second change, and never the first.
    for seq in first + 1..=own_head {
        three.vault.relay.show_op(seq);
    }
    // B verifies the upper change like any device (the second look runs the same `settle`).
    let creds = keys::credentials(&three.vault.b.lock())
        .expect("creds")
        .expect("bound");
    head::verify_heads(&three.vault.relay, &three.vault.b, &creds, DUE)
        .await
        .expect("checked");
    {
        let b = three.vault.b.lock();
        assert_eq!(entries(&b), vec![1, 3], "the upper change is verified");
        assert!(range::base_of(&b, 2).expect("base").is_some());
    }
    // The write into the room.
    three.vault.relay.set_accept_retired_writes(true);
    let sealed = write_and_seal(&three.vault, &three.c, "into-the-room");
    let id = op_id(&sealed);
    push(&three.vault.relay, &three.vault.creds, &[sealed]).await;
    three.vault.relay.set_accept_retired_writes(false);
    let placed = three
        .vault
        .relay
        .ops()
        .iter()
        .find(|op| op.id == id)
        .expect("the server took it")
        .seq;
    assert_eq!(placed, room);

    for _ in 0..2 {
        round_at_ignoring(&three, B, DUE).await;
    }

    let b = three.vault.b.lock();
    assert!(head::own_unverified(&b).expect("own"), "nothing is signed");
    assert_eq!(entries(&b), vec![1, 3]);
    assert!(head::unsent_records(&b).expect("records").is_empty());
    drop(b);
    assert!(
        !signers(&three, B).iter().any(|(signer, ..)| *signer == B),
        "{:?}",
        signers(&three, B)
    );
}
