//! Picking up another device's key change (phase 5 spec §7.1–§7.5): the three triggers, the walk
//! over several key changes, re-sealing what was not sent, the removed device, and the bundles
//! that only pause sync (`keyNotGiven`, `keyChangeUnverified`).

use zeroize::Zeroizing;

use super::pull::write_and_seal;
use super::rekey_fixture::*;
use super::*;
use crate::models::sync::SyncProblem;
use crate::services::sync::engine::snapshots::SnapshotPolicy;
use crate::services::sync::engine::{run_round, RoundMode};
use crate::services::sync::envelope::vault_token;
use crate::services::sync::identity::cert::{self, CertFields};
use crate::services::sync::identity::trust;
use crate::services::sync::identity::KitSecret;
use crate::services::sync::identity::{self, CertKind};
use crate::services::sync::news::{self, NewsKind};
use crate::services::sync::rekey::bundle::{self, BundleInput, OldKey, Reason, Recipient};
use crate::services::sync::rekey::envelope;
use crate::services::sync::rekey::head;
use crate::services::sync::rekey::kit::KitStorage;
use crate::services::sync::rekey::pickup::{self, Pickup};
use crate::services::sync::rekey::rotate::Outcome;
use crate::services::sync::rekey::{self, KeyChangeNotice, RemovedNotice};
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::Relay;
use crate::services::sync::relay::RelayError;

/// A key change no honest device made: signed by `signer` (with its certificate), sealing a new
/// key to `to` only, stored on the relay with the vault's current token.
async fn rotate_by_hand(
    three: &Three,
    signer: &identity::SignSeed,
    signer_cert: &identity::Certificate,
    to: &[DeviceId],
) {
    let (creds, bytes, key) = {
        let a = three.vault.a.lock();
        let creds = keys::credentials(&a).expect("creds").expect("bound");
        let recipients: Vec<Recipient> = to
            .iter()
            .map(|device| {
                let entry = trust::entry(&a, *device).expect("entry").expect("pinned");
                Recipient {
                    box_pub: entry.box_pub,
                    cert: entry.cert,
                }
            })
            .collect();
        let key = Zeroizing::new([0x77; 32]);
        let older = [OldKey {
            epoch: 0,
            key: Zeroizing::new(*creds.keys.current()),
            head: Some(0),
        }];
        let bytes = bundle::build(
            &BundleInput {
                vault_id: creds.vault_id.0,
                from_epoch: 0,
                to_epoch: 1,
                new_key: &key,
                recipients: &recipients,
                notices: &[],
                signer,
                signer_cert,
                at: NOW,
                reason: Reason::Rotate,
                removed: &[],
                keys: &older,
                kit: None,
            },
            &mut bundle::os_fill,
        )
        .expect("bundle");
        (creds, bytes, key)
    };
    three
        .vault
        .relay
        .rotate_token(&creds.auth(), &vault_token(&key, &creds.vault_id.0), &bytes)
        .await
        .expect("rotated");
}

fn notice(conn: &rusqlite::Connection) -> Option<KeyChangeNotice> {
    rekey::key_change_notice(conn).expect("notice")
}

fn device_removed(conn: &rusqlite::Connection, device: DeviceId) -> bool {
    conn.query_row(
        "SELECT removed = 1 FROM sync_devices WHERE id = ?1",
        [device.to_hex()],
        |r| r.get(0),
    )
    .expect("row")
}

/// A removes C with a key change; B notices it at the op A sealed under the new key, picks the
/// key up and goes on; C opens only its notice and turns sync off, keeping its data.
#[tokio::test]
async fn the_others_pick_the_key_up_and_the_removed_device_turns_off() {
    let three = three().await;
    institution(&three.c.lock(), "c-unsent");
    let outcome = remove(&three, A, &[C]).await.expect("removed");
    assert!(matches!(outcome, Outcome::Changed { epoch: 1, .. }));
    // A's next round sends the removal record under the new key.
    let report = round_of(&three.vault, &three.vault.a).await;
    assert_eq!(report.problem, None, "{report:?}");

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(report.problem, None, "{report:?}");
    {
        let b = three.vault.b.lock();
        assert_eq!(key_epoch(&b), 1);
        assert_eq!(state::rekey_seen(&b).expect("seen"), 1);
        assert!(
            device_removed(&b, C),
            "A's change applied under the new key"
        );
        assert_eq!(
            notice(&b),
            Some(KeyChangeNotice {
                by: "Mac".into(),
                at: NOW,
                removed: vec!["iPad".into()],
                kit_replaced: false,
            })
        );
        // The device list is the record of it: C's former row is news on B, unseen.
        let news = news::current(&b, NOW).expect("news");
        assert!(news::is_unseen(&news, NewsKind::Removed, Some(&C.to_hex())));
        assert!(!news::is_news(&news, NewsKind::Kit, None));
        let entry = trust::entry(&b, C).expect("entry").expect("pinned");
        assert_eq!(entry.state, trust::TrustState::Removed);
        assert_eq!(entry.cut_off_epoch, Some(1));
    }

    let report = round_of(&three.vault, &three.c).await;

    assert!(report.removed_here, "{report:?}");
    let c = three.c.lock();
    assert!(!sync_on(&c));
    assert!(has_institution(&c, "c-unsent"), "local data stays");
    assert_eq!(
        rekey::removed_notice(&c).expect("notice"),
        Some(RemovedNotice {
            by: "Mac".into(),
            at: NOW,
            unsent: 1,
            left: false,
        })
    );
    assert_eq!(
        count(&c, "SELECT COUNT(*) FROM sync_devices"),
        0,
        "the device list went with sync; no leave record was signed"
    );
}

/// The second trigger: B's push meets the retired token (`403`), B picks the key up, seals its
/// change again under it and pushes; A applies it.
#[tokio::test]
async fn a_push_refused_by_the_retired_token_picks_the_key_up_and_sends_again() {
    let three = three().await;
    new_kit(&three, A).await.expect("changed");
    institution(&three.vault.b.lock(), "b-after");

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(report.problem, None, "{report:?}");
    assert!(three.vault.relay.calls().contains(&Route::Rekeys));
    assert_eq!(key_epoch(&three.vault.b.lock()), 1);
    assert!(unsent_epochs(&three.vault.b.lock()).is_empty(), "echoed");
    let report = round_of(&three.vault, &three.vault.a).await;
    assert_eq!(report.problem, None, "{report:?}");
    assert!(has_institution(&three.vault.a.lock(), "b-after"));
}

/// §7.2: of B's two unsent envelopes the relay took one before the key change. The pull through
/// the rotation point acknowledges it; only the other is sealed again, chained to it, and every
/// other device applies both in order.
#[tokio::test]
async fn only_what_never_reached_the_server_is_sealed_again_and_the_chain_holds() {
    let three = three().await;
    let creds = three.vault.creds.clone();
    let first = write_and_seal(&three.vault, &three.vault.b, "b1");
    write_and_seal(&three.vault, &three.vault.b, "b2");
    push(&three.vault.relay, &creds, &[first]).await;
    assert_eq!(unsent_epochs(&three.vault.b.lock()).len(), 2);
    new_kit(&three, A).await.expect("changed");
    // A sends its signed head, which B waits for before it applies b1's place (As built 62–63).
    round_of(&three.vault, &three.vault.a).await;
    let ops_before = three.vault.relay.ops().len();

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(report.problem, None, "{report:?}");
    // b2 sealed again, and the key change's rows B writes as every receiver does (the new Kit's
    // row, As built R-74); b1 is not sent twice.
    assert_eq!(
        three.vault.relay.ops().len(),
        ops_before + 2,
        "only b2 was sent again"
    );
    assert!(unsent_epochs(&three.vault.b.lock()).is_empty());
    for device in [A, C] {
        let report = round_of(&three.vault, three.device(device)).await;
        assert_eq!(report.problem, None, "{device:?}: {report:?}");
        let conn = three.device(device).lock();
        assert!(has_institution(&conn, "b1") && has_institution(&conn, "b2"));
        assert_eq!(head(&conn, B).map(|h| h.2), Some(false), "no quarantine");
    }
}

/// A device behind by two key changes walks both bundles and ends with every key.
#[tokio::test]
async fn a_device_behind_by_two_key_changes_walks_both() {
    let three = three().await;
    new_kit(&three, A).await.expect("first");
    round_of(&three.vault, &three.vault.a).await;
    new_kit(&three, A).await.expect("second");
    institution(&three.vault.a.lock(), "a-at-2");
    round_of(&three.vault, &three.vault.a).await;

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(report.problem, None, "{report:?}");
    let b = three.vault.b.lock();
    let keys = keys::vault_keys(&b).expect("keys").expect("bound");
    assert_eq!(keys.current_epoch(), 2);
    assert!(keys.get(0).is_some() && keys.get(1).is_some());
    assert_eq!(
        state::epochs(&b)
            .expect("epochs")
            .keys()
            .copied()
            .collect::<Vec<_>>(),
        vec![0, 1, 2]
    );
    assert!(has_institution(&b, "a-at-2"));
}

/// The third trigger: the vault's `rotation` above `rekey_seen` (`pick_up` directly, as the round
/// calls it when its vault info says so).
#[tokio::test]
async fn a_rotation_above_what_was_seen_is_picked_up() {
    let three = three().await;
    new_kit(&three, A).await.expect("changed");
    let info = three
        .vault
        .relay
        .vault_info(&three.vault.creds.auth())
        .await
        .expect("info");
    assert!(info.rotation > state::rekey_seen(&three.vault.b.lock()).expect("seen"));

    let picked = pickup::pick_up(&three.vault.relay, &three.vault.b, None, NOW)
        .await
        .expect("pickup");

    assert_eq!(picked, Pickup::Adopted { epoch: 1, by: A });
    let again = pickup::pick_up(&three.vault.relay, &three.vault.b, None, NOW)
        .await
        .expect("pickup");
    assert_eq!(again, Pickup::Nothing, "nothing new");
}

/// §7.2 step 1: unsent changes wait until the pull has reached the rotation point; a pull stopped
/// before it seals nothing again and pushes nothing.
#[tokio::test]
async fn nothing_is_sealed_again_or_pushed_before_the_pull_reaches_the_key_change() {
    let three = three().await;
    // C's envelope that does not open sits before the key change.
    let mut tampered = write_and_seal(&three.vault, &three.c, "c-broken");
    *tampered.last_mut().expect("tag") ^= 1;
    push(&three.vault.relay, &three.vault.creds, &[tampered]).await;
    write_and_seal(&three.vault, &three.vault.b, "b-waits");
    new_kit(&three, A).await.expect("changed");
    pickup::pick_up(&three.vault.relay, &three.vault.b, None, NOW)
        .await
        .expect("pickup");
    let ops_before = three.vault.relay.ops().len();

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(
        report.problem,
        Some(SyncProblem::Undecryptable),
        "{report:?}"
    );
    let unsent = unsent_epochs(&three.vault.b.lock());
    assert_eq!(unsent.len(), 1);
    assert_eq!(unsent[0].1, 0, "still under the old key");
    assert_eq!(three.vault.relay.ops().len(), ops_before, "nothing pushed");
}

/// §7.2: a gap held before the rotation point does not stop the pull, which still acknowledges
/// this device's own envelopes past it: B seals again and pushes.
#[tokio::test]
async fn a_gap_before_the_key_change_does_not_hold_the_reseal() {
    let three = three().await;
    let _c1 = write_and_seal(&three.vault, &three.c, "c1");
    let c2 = write_and_seal(&three.vault, &three.c, "c2");
    // C's second envelope arrives without its first: a gap on every other device.
    push(&three.vault.relay, &three.vault.creds, &[c2]).await;
    institution(&three.vault.b.lock(), "b-later");
    new_kit(&three, A).await.expect("changed");
    // A sends its signed head, which B waits for before it handles c2's place (As built 62–63).
    round_of(&three.vault, &three.vault.a).await;

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(report.problem, Some(SyncProblem::Gap), "{report:?}");
    assert_eq!(key_epoch(&three.vault.b.lock()), 1);
    assert!(
        unsent_epochs(&three.vault.b.lock()).is_empty(),
        "sent and echoed"
    );
    round_of(&three.vault, &three.vault.a).await;
    assert!(has_institution(&three.vault.a.lock(), "b-later"));
}

/// A key change that seals nothing to this device and carries no notice for it: paused, never
/// turned off, nothing deleted.
#[tokio::test]
async fn a_key_change_that_gave_this_device_nothing_pauses_sync() {
    let three = three().await;
    let seed = identity::own_seed(&three.vault.a.lock())
        .expect("seed")
        .expect("A's key");
    let a_cert = trust::entry(&three.vault.a.lock(), A)
        .expect("entry")
        .expect("pinned")
        .cert;
    rotate_by_hand(&three, &seed, &a_cert, &[A]).await;
    institution(&three.vault.b.lock(), "b-kept");

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(report.problem, Some(SyncProblem::KeyNotGiven), "{report:?}");
    let b = three.vault.b.lock();
    assert!(sync_on(&b));
    assert_eq!(key_epoch(&b), 0);
    assert!(has_institution(&b, "b-kept"));
    assert_eq!(rekey::removed_notice(&b).expect("notice"), None);
}

/// A bundle signed by a device this one never verified: paused (`keyChangeUnverified`).
#[tokio::test]
async fn a_key_change_signed_by_an_unknown_device_is_not_taken() {
    let three = three().await;
    let stranger = identity::new_sign_seed().expect("seed");
    let stranger_cert = cert::issue_self(
        CertKind::Genesis,
        &CertFields {
            vault_id: three.vault.creds.vault_id.0,
            device: DeviceId([9; 16]),
            box_pub: [0x42; 32],
            issued_at: NOW,
        },
        &stranger,
    )
    .expect("cert");
    rotate_by_hand(&three, &stranger, &stranger_cert, &[A, B]).await;
    institution(&three.vault.b.lock(), "b-pushes");

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(
        report.problem,
        Some(SyncProblem::KeyChangeUnverified),
        "{report:?}"
    );
    let b = three.vault.b.lock();
    assert!(sync_on(&b));
    assert_eq!(key_epoch(&b), 0);
    assert_eq!(state::rekey_seen(&b).expect("seen"), 0);
    // The status says who made the change this device does not know (R-35: its ID, no row).
    let shown = crate::services::sync::engine::status::status_at(
        &b,
        &crate::services::sync::engine::status::Runtime::default(),
        NOW,
    )
    .expect("status");
    assert_eq!(shown.rejoin_by.as_deref(), Some("09090909"));
}

/// A key change signed by a device this one trusts but leaves out for its issuer (revision §3.1;
/// review of Tasks 13–15, finding 1): C was paired by A; here A left before C's certificate was
/// seen (a late vouch), or A was removed (its issuer removed). C's key change is not taken
/// (`keyChangeUnverified`) until the person keeps C ("Je moje"), which only a late vouch can be
/// (final review M-1): a device whose issuer was removed is never kept.
#[tokio::test]
async fn a_key_change_by_a_device_left_out_for_its_issuer_is_not_taken_until_it_is_kept() {
    for removed in [false, true] {
        let three = three().await;
        let vault = three.vault.creds.vault_id.0;
        {
            let b = three.vault.b.lock();
            if removed {
                let b_seed = identity::own_seed(&b).expect("seed").expect("B's key");
                let record = identity::Record::sign(
                    identity::RecordType::Removed,
                    vault,
                    A,
                    B,
                    NOW,
                    0,
                    &b_seed,
                )
                .expect("removal");
                trust::mark_removed(&b, &record, None).expect("A removed here");
            } else {
                let a_seed = identity::own_seed(&three.vault.a.lock())
                    .expect("seed")
                    .expect("A's key");
                let record = identity::Record::sign(
                    identity::RecordType::Left,
                    vault,
                    A,
                    A,
                    NOW,
                    0,
                    &a_seed,
                )
                .expect("left");
                trust::mark_left(&b, &record).expect("A left here");
                // A's `left` record was seen before C's certificate.
                trust::note_seen(&b, A, trust::SeenWhat::Left, 0).expect("seen");
            }
            assert!(trust::recipients(&b, &[])
                .expect("recipients")
                .excluded
                .iter()
                .any(|(device, _)| *device == C));
        }
        let (c_seed, c_cert) = {
            let c = three.c.lock();
            let seed = identity::own_seed(&c).expect("seed").expect("C's key");
            let cert = trust::entry(&c, C).expect("entry").expect("pinned").cert;
            (seed, cert)
        };
        rotate_by_hand(&three, &c_seed, &c_cert, &[A, B, C]).await;

        let report = round_of(&three.vault, &three.vault.b).await;

        assert_eq!(
            report.problem,
            Some(SyncProblem::KeyChangeUnverified),
            "removed: {removed}: {report:?}"
        );
        assert_eq!(key_epoch(&three.vault.b.lock()), 0);
        assert!(
            !trust::entry(&three.vault.b.lock(), C)
                .expect("entry")
                .expect("pinned")
                .confirmed
        );

        // The status names the device whose change is not taken (its row's name).
        assert_eq!(
            state::config_text(&three.vault.b.lock(), state::KEY_CHANGE_UNVERIFIED_KEY)
                .expect("key")
                .as_deref(),
            Some(r#"{"by":"iPad"}"#)
        );

        if removed {
            assert!(!trust::keep(&three.vault.b.lock(), C).expect("not kept"));
            let report = round_of(&three.vault, &three.vault.b).await;
            assert_eq!(report.problem, Some(SyncProblem::KeyChangeUnverified));
            assert_eq!(key_epoch(&three.vault.b.lock()), 0);
            continue;
        }
        assert!(trust::keep(&three.vault.b.lock(), C).expect("kept"));
        let report = round_of(&three.vault, &three.vault.b).await;
        assert_eq!(report.problem, None, "removed: {removed}: {report:?}");
        assert_eq!(key_epoch(&three.vault.b.lock()), 1);
        assert_eq!(
            state::config_text(&three.vault.b.lock(), state::KEY_CHANGE_UNVERIFIED_KEY)
                .expect("key"),
            None,
            "the change taken clears who it could not be verified from"
        );
    }
}

/// Junk the server stores as a bundle: nothing opens (`keyNotGiven`).
#[tokio::test]
async fn a_junk_bundle_pauses_sync() {
    let three = three().await;
    three
        .vault
        .relay
        .rotate_token(
            &three.vault.creds.auth(),
            &vault_token(&[0x31; 32], &three.vault.creds.vault_id.0),
            b"not a bundle at all",
        )
        .await
        .expect("rotated");
    institution(&three.vault.b.lock(), "b-pushes");

    let report = round_of(&three.vault, &three.vault.b).await;

    assert_eq!(report.problem, Some(SyncProblem::KeyNotGiven), "{report:?}");
    assert!(sync_on(&three.vault.b.lock()));
}

/// Coordinator's ruling 2 on Tasks 7–8: a sync server restored from a backup made after a key
/// change, below this device's place, reissues positions under the new epoch. The head below the
/// cursor is caught before any op is judged (`state::note_vault_went_back`); once the head passes
/// the cursor again the pull goes on, and the epoch rule never stops it for good.
#[tokio::test]
async fn a_server_that_went_back_after_a_key_change_does_not_stop_the_pull_for_good() {
    let three = three().await;
    new_kit(&three, A).await.expect("changed");
    let rotation_head = *state::epochs(&three.vault.a.lock())
        .expect("epochs")
        .get(&1)
        .expect("head");
    for id in ["a1", "a2", "a3"] {
        institution(&three.vault.a.lock(), id);
        round_of(&three.vault, &three.vault.a).await;
    }
    round_of(&three.vault, &three.vault.b).await;
    let cursor_b = cursor(&three.vault.b.lock());
    assert!(cursor_b > rotation_head + 1, "{cursor_b} {rotation_head}");
    // Restored from a backup made after the key change, below B's place.
    three
        .vault
        .relay
        .roll_back_head(&three.vault.creds.vault_id.to_b64(), rotation_head + 1);

    let report = round_of(&three.vault, &three.vault.b).await;
    assert_eq!(
        report.problem,
        Some(SyncProblem::ServerWentBack),
        "{report:?}"
    );

    // C, whose place is below the restored head (it last synced before the key change), writes
    // on until the head passes B's place: it picks the new key up, and the reissued positions
    // are under the new epoch, past the rotation head. (A, past the restored head like B, waits
    // like B for the head to come back.)
    for n in 0..20 {
        institution(&three.c.lock(), &format!("again-{n}"));
        round_of(&three.vault, &three.c).await;
        if three.vault.relay.ops().last().map_or(0, |op| op.seq) > cursor_b {
            break;
        }
    }
    assert!(three.vault.relay.ops().last().map_or(0, |op| op.seq) > cursor_b);
    let report = round_of(&three.vault, &three.vault.b).await;
    let pull = report.pull.as_ref().expect("pulled");
    // Nothing stops the pull: C's envelopes the restore renumbered below B's place are a gap
    // (the server going back lost them for B, as before key changes), and the mark stays.
    assert_eq!(pull.stop, None, "{report:?}");
    assert!(pull.through > cursor_b, "{report:?}");
    assert_eq!(
        report.problem,
        Some(SyncProblem::ServerWentBack),
        "{report:?}"
    );
}

/// `KeyRotated` stays while a pickup cannot finish: a retired token with no key change to pick
/// up yet.
#[tokio::test]
async fn a_retired_token_without_a_key_change_stays_key_rotated() {
    let three = three().await;
    three
        .vault
        .relay
        .fail_next(Route::Push, RelayError::TokenReadOnly);
    institution(&three.vault.b.lock(), "b-refused");

    let report = run_round(
        &three.vault.relay,
        &three.vault.b,
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        NOW,
        0,
    )
    .await
    .expect("round");

    assert_eq!(report.problem, Some(SyncProblem::KeyRotated), "{report:?}");
    assert!(three.vault.relay.calls().contains(&Route::Rekeys));
}

/// The third trigger in the engine itself: a new engine's first round reads the vault's info, and
/// a `rotation` above `rekey_seen` is picked up although no op and no push met the new key; a
/// removed device turns sync off there and its loop ends.
#[tokio::test]
async fn the_engine_picks_a_key_change_up_in_its_first_round() {
    use super::runtime_loop::{start, until};
    use crate::services::sync::binding::NoBinding;
    let three = three().await;
    remove(&three, A, &[C]).await.expect("removed");

    let b = start(
        &three.vault,
        &three.vault.b,
        tempfile::tempdir().expect("dir"),
        Box::new(NoBinding),
    );
    let c = start(
        &three.vault,
        &three.c,
        tempfile::tempdir().expect("dir"),
        Box::new(NoBinding),
    );

    until("B holds the new key", || {
        key_epoch(&three.vault.b.lock()) == 1
    })
    .await;
    until("C turned sync off", || !sync_on(&three.c.lock())).await;
    until("C's loop ended", || !c.handle.is_running()).await;
    assert!(rekey::removed_notice(&three.c.lock())
        .expect("notice")
        .is_some());
    b.handle.stop();
}

/// Re-sealing twice changes nothing the second time.
#[tokio::test]
async fn sealing_again_is_idempotent() {
    let three = three().await;
    write_and_seal(&three.vault, &three.vault.b, "b1");
    write_and_seal(&three.vault, &three.vault.b, "b2");
    new_kit(&three, A).await.expect("changed");
    pickup::pick_up(&three.vault.relay, &three.vault.b, None, NOW)
        .await
        .expect("pickup");
    let b = three.vault.b.lock();
    let creds = keys::credentials(&b).expect("creds").expect("bound");

    assert_eq!(
        crate::services::sync::rekey::reseal::reseal_unsent(&b, &creds).expect("reseal"),
        2
    );
    let first = sync_rows(&b);
    assert_eq!(
        crate::services::sync::rekey::reseal::reseal_unsent(&b, &creds).expect("reseal"),
        0
    );
    assert_eq!(sync_rows(&b), first);
    assert_eq!(
        unsent_epochs(&b),
        vec![(first_seq(&b), 1), (first_seq(&b) + 1, 1)]
    );
}

fn first_seq(conn: &rusqlite::Connection) -> i64 {
    count(conn, "SELECT MIN(seq) FROM sync_unsent")
}

// ── Revision §2.5 (As built R-28): the bundle's Kit ─────────────────────────────────────────

/// A device that picks up a new-Kit change pins the new Kit and confirms it, removes the old one
/// (before the rows arrive) and tells the person; its own next key change seals to the new Kit.
#[tokio::test]
async fn a_pickup_pins_the_bundles_kit_and_the_next_change_seals_to_it() {
    let three = three().await;
    let old = with_kit(&three, A, Some(KitStorage::Paper)).await;
    let old_id = kit_keys(&three, &old).id();
    let Outcome::Changed { kit: Some(new), .. } = new_kit(&three, A).await.expect("changed") else {
        panic!("a new Kit");
    };

    let picked = pickup::pick_up(&three.vault.relay, &three.vault.b, None, NOW)
        .await
        .expect("pickup");

    assert_eq!(picked, Pickup::Adopted { epoch: 1, by: A });
    {
        let b = three.vault.b.lock();
        let entry = trust::entry(&b, new.id).expect("entry").expect("pinned");
        assert_eq!(entry.state, trust::TrustState::Trusted);
        assert!(entry.confirmed);
        let old_entry = trust::entry(&b, old_id).expect("entry").expect("pinned");
        assert_eq!(old_entry.state, trust::TrustState::Removed);
        assert_eq!(old_entry.cut_off_epoch, Some(1));
        let notice = notice(&b).expect("notice");
        assert!(notice.kit_replaced, "{notice:?}");
        assert!(notice.removed.is_empty());
        // The kit's row is news on B; no device is.
        let news = news::current(&b, NOW).expect("news");
        assert!(news::is_unseen(&news, NewsKind::Kit, None));
        assert!(!news.iter().any(|n| n.kind == NewsKind::Removed));
    }
    {
        // The device that made the kit picks nothing up: no news of its own change.
        let a = three.vault.a.lock();
        let news = news::current(&a, NOW).expect("news");
        assert!(!news::is_news(&news, NewsKind::Kit, None));
    }

    // A's signed head reaches B (a device with an unverified head starts no change of its own),
    // then B removes C: the envelope is the new Kit's (R-28 regression: before the bundle's Kit
    // reached `import_bundle`, nothing pinned the replacement here).
    for _ in 0..2 {
        round_of(&three.vault, &three.vault.a).await;
        round_of(&three.vault, &three.vault.b).await;
    }
    assert!(
        !crate::services::sync::rekey::head::any_unverified(&three.vault.b.lock()).expect("any")
    );
    remove(&three, B, &[C]).await.expect("removed");

    let keys = kit_keys(&three, &new.secret);
    let read = three
        .vault
        .relay
        .get_kit(&three.vault.creds.vault_id.to_b64(), keys.token())
        .await
        .expect("reads");
    let opened = envelope::open(&read.envelope, &keys).expect("the new Kit opens it");
    assert_eq!(opened.header.epoch, 2);
    assert_eq!(opened.by, B);
}

/// A bundle naming a second Kit with no removal of the first is refused whole.
#[tokio::test]
async fn a_bundle_naming_a_second_kit_is_not_taken() {
    let three = three().await;
    with_kit(&three, A, Some(KitStorage::Paper)).await;
    let (seed, cert) = {
        let c = three.c.lock();
        let seed = identity::own_seed(&c).expect("seed").expect("seed");
        let cert = trust::entry(&c, C).expect("entry").expect("pinned").cert;
        (seed, cert)
    };
    let rogue = KitSecret::generate()
        .expect("seed")
        .derive(&three.vault.creds.vault_id.0);
    let rogue_cert = cert::issue_kit(&seed, C, &rogue, NOW).expect("Kit");
    let creds = three.vault.creds.clone();
    let recipients: Vec<Recipient> = [A, B, C]
        .iter()
        .map(|d| {
            let e = trust::entry(&three.vault.b.lock(), *d)
                .expect("entry")
                .expect("pinned");
            Recipient {
                box_pub: e.box_pub,
                cert: e.cert,
            }
        })
        .collect();
    let key = Zeroizing::new([0x71; 32]);
    let older = [OldKey {
        epoch: 0,
        key: Zeroizing::new(*creds.keys.current()),
        head: Some(0),
    }];
    let part = bundle::KitPart {
        cert: rogue_cert,
        replaces: None,
    };
    let bytes = bundle::build(
        &BundleInput {
            vault_id: creds.vault_id.0,
            from_epoch: 0,
            to_epoch: 1,
            new_key: &key,
            recipients: &recipients,
            notices: &[],
            signer: &seed,
            signer_cert: &cert,
            at: NOW,
            reason: Reason::Rotate,
            removed: &[],
            keys: &older,
            kit: Some(&part),
        },
        &mut bundle::os_fill,
    )
    .expect("bundle");
    let envelope_token = KitSecret::generate()
        .expect("seed")
        .derive(&creds.vault_id.0);
    three
        .vault
        .relay
        .rotate_token_with_kit(
            &creds.auth(),
            &vault_token(&key, &creds.vault_id.0),
            &bytes,
            crate::services::sync::relay::KitRotation {
                envelope: &[1, 2, 3],
                token: Some(envelope_token.token()),
            },
        )
        .await
        .expect("C rotates");

    let picked = pickup::pick_up(&three.vault.relay, &three.vault.b, None, NOW)
        .await
        .expect("pickup");

    assert_eq!(picked, Pickup::Unverified);
    let b = three.vault.b.lock();
    assert_eq!(key_epoch(&b), 0);
    assert!(trust::entry(&b, part.cert.body.device)
        .expect("entry")
        .is_none());
}

/// §2.3 step 8: a device paired right after a removal gets the key change's head from its holder,
/// restores a snapshot from before the removal, and so stands below that head with no range
/// checked. It waits for the signed record of the maker of the server's bundle (nothing says who
/// that was), finds it, reads the range from the signed base and only then applies what lies in it.
#[tokio::test]
async fn a_device_paired_right_after_a_removal_finds_the_record_first() {
    use crate::services::sync::binding::NoBinding;
    use crate::services::sync::join::{join_new_device, JoinIdentity};
    use crate::services::sync::pairing::holder;
    use crate::services::sync::rekey::range;

    let three = three().await;
    let place = super::join::snapshot_of_a(&three.vault, "a-first").await;
    institution(&three.c.lock(), "c-before");
    round_of(&three.vault, &three.c).await;
    remove(&three, A, &[C]).await.expect("removed");
    let head = *state::epochs(&three.vault.a.lock())
        .expect("epochs")
        .get(&1)
        .expect("A's head");
    assert!(head > place);
    // The holder is A, whose snapshot is the one from before the removal: it owes none yet.
    let payload = holder::announced_payload(&three.vault.a.lock(), NOW)
        .expect("payload")
        .expect("sync is on");
    assert_eq!(
        payload.heads.get(&1),
        Some(&head),
        "the holder hands the head over"
    );
    let joiner = TestConn::new(migrated());
    let crate::services::sync::pairing::SlotPayload {
        creds,
        heads,
        identity,
    } = payload;
    join_new_device(
        &three.vault.relay,
        &joiner,
        creds,
        "Tablet",
        agreed(&joiner),
        JoinIdentity::Paired(identity.expect("identity"), heads),
        three.dir.path(),
        &NoBinding,
        NOW,
    )
    .await
    .expect("joined");
    {
        let conn = joiner.lock();
        assert_eq!(cursor(&conn), place, "from the snapshot before the removal");
        let entry = head::unverified_epochs(&conn)
            .expect("unverified")
            .into_iter()
            .find(|e| e.epoch == 1)
            .expect("the head is not checked yet");
        assert_eq!(
            (entry.head, entry.after, entry.own_pending, entry.refuted),
            (Some(head), place, false, false)
        );
        assert!(entry.by.is_empty(), "nobody told it who signs");
        assert_eq!(range::base_of(&conn, 1).expect("base"), None);
    }

    // A's record is not on the server yet: the joiner waits and applies nothing of the range.
    let report = round_of(&three.vault, &joiner).await;
    assert_eq!(
        report.problem,
        Some(SyncProblem::KeyChangeWaiting),
        "{report:?}"
    );
    assert!(!has_institution(&joiner.lock(), "c-before"));

    round_of(&three.vault, &three.vault.a).await;
    let report = round_of(&three.vault, &joiner).await;

    assert_eq!(report.problem, None, "{report:?}");
    let conn = joiner.lock();
    assert!(head::unverified_epochs(&conn)
        .expect("unverified")
        .is_empty());
    assert_eq!(range::base_of(&conn, 1).expect("base"), Some(place));
    let notes: Vec<(i64, Vec<u8>)> = conn
        .prepare("SELECT pos, hash FROM sync_range_notes WHERE epoch = 1 ORDER BY pos")
        .expect("notes")
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .expect("rows")
        .map(|row| row.expect("row"))
        .collect();
    let a_notes: Vec<(i64, Vec<u8>)> = three
        .vault
        .a
        .lock()
        .prepare("SELECT pos, hash FROM sync_range_notes WHERE epoch = 1 ORDER BY pos")
        .expect("notes")
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .expect("rows")
        .map(|row| row.expect("row"))
        .collect();
    assert!(!notes.is_empty());
    assert_eq!(notes, a_notes, "the notes A signed");
    assert!(has_institution(&conn, "c-before"));
    assert_eq!(state::epoch_signer(&conn, 1).expect("signer"), Some(A));
}

// ── The device list's news (design of 2026-11-21 §5) ────────────────────────────────────────

/// The remover learns nothing new from its own removal; two removals another device made before
/// the person looked are two entries, not one overwritten slot.
#[tokio::test]
async fn two_removals_before_looking_are_two_entries_and_none_on_the_remover() {
    let three = three().await;
    remove(&three, A, &[C]).await.expect("removed C");
    {
        let a = three.vault.a.lock();
        let news = news::current(&a, NOW).expect("news");
        assert!(!news.iter().any(|n| n.kind == NewsKind::Removed));
    }
    let report = round_of(&three.vault, &three.vault.a).await;
    assert_eq!(report.problem, None, "{report:?}");
    let report = round_of(&three.vault, &three.vault.b).await;
    assert_eq!(report.problem, None, "{report:?}");
    let b = three.vault.b.lock();
    let news = news::current(&b, NOW).expect("news");
    assert!(news::is_unseen(&news, NewsKind::Removed, Some(&C.to_hex())));
    // A second piece of news of another kind and device stands beside it.
    news::note(&b, NewsKind::Removed, Some(DeviceId([9; 16])), NOW).expect("note");
    let news = news::current(&b, NOW).expect("news");
    assert_eq!(
        news.iter().filter(|n| n.kind == NewsKind::Removed).count(),
        2
    );
}
