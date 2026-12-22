//! ADR 0043: a round skips a held change that is due (`gaps::skip_due`), and nobody is asked. It
//! does so only when the round's whole finding is that hold: never under a held device chain, a
//! sync server that went back, a stop, a failed round or the repair's drain, so a server cannot
//! use a skip to move a device past something it should have shown.

use super::gap_skip::{b1_withheld, missed, pull_at, seen_on_three_days, AT, DAY};
use super::gaps::a_fork_beside_a_gap;
use super::runtime::write_and_seal;
use super::*;
use crate::models::sync::SyncProblem;
use crate::services::sync::chain::gaps::held_gaps;
use crate::services::sync::changeset::SqlValue;
use crate::services::sync::engine::snapshots::{dump_sealed, SnapshotPolicy};
use crate::services::sync::engine::{run_round, run_round_into, RoundMode, RoundReport};
use crate::services::sync::hlc::Clock;
use crate::services::sync::registry::keys::schema_number;
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::RelayError;

async fn round_at(vault: &Vault, device: &TestConn, mode: RoundMode, at: i64) -> RoundReport {
    run_round(
        &vault.relay,
        device,
        &mut SnapshotPolicy::default(),
        mode,
        at,
        0,
    )
    .await
    .expect("round")
}

/// `A`'s rounds on the four days from `NOW`; the last one is the first that could skip.
async fn four_days_of_rounds(vault: &Vault) -> Vec<RoundReport> {
    let mut reports = Vec::new();
    for day in 0..=3 {
        reports.push(round_at(vault, &vault.a, RoundMode::Normal, NOW + day * DAY).await);
    }
    reports
}

fn held_authors(device: &TestConn) -> Vec<DeviceId> {
    held_gaps(&device.lock())
        .expect("held gaps")
        .into_iter()
        .map(|gap| gap.device)
        .collect()
}

#[tokio::test]
async fn a_round_skips_a_due_hold_and_the_next_round_applies_what_was_held() {
    let vault = vault().await;
    b1_withheld(&vault).await;

    let reports = four_days_of_rounds(&vault).await;

    for early in &reports[..3] {
        assert!(early.skipped.is_empty(), "{early:?}");
        assert_eq!(early.problem, Some(SyncProblem::Gap));
    }
    assert_eq!(reports[3].skipped, vec![B]);
    assert_eq!(
        reports[3].problem,
        Some(SyncProblem::Gap),
        "the round found the hold; the next one finds it gone"
    );
    assert!(!has_institution(&vault.a.lock(), "b2"));

    let next = round_at(&vault, &vault.a, RoundMode::Normal, AT).await;

    assert_eq!(next.problem, None);
    assert!(next.skipped.is_empty());
    assert_eq!(next.pull.as_ref().map(|pull| pull.applied), Some(1));
    let a = vault.a.lock();
    assert!(has_institution(&a, "b2") && !has_institution(&a, "b1"));
    assert_eq!(missed(&a), Some(2));
    assert_eq!(state::local_skip(&a).expect("local skip"), Some((NOW, AT)));
}

/// Review focus 5: a held device chain appears while a hold is waiting. Nothing is skipped however
/// long it lasts, and the chain's own state shows.
#[tokio::test]
async fn no_skip_while_a_device_chain_is_held() {
    let vault = vault().await;
    a_fork_beside_a_gap(&vault).await;

    let mut reports = four_days_of_rounds(&vault).await;
    reports.push(round_at(&vault, &vault.a, RoundMode::Normal, NOW + 40 * DAY).await);

    for report in &reports {
        assert!(report.skipped.is_empty(), "{report:?}");
        assert_eq!(report.problem, Some(SyncProblem::Quarantined));
    }
    assert_eq!(held_authors(&vault.a), vec![B], "B's hold stands");
    assert_eq!(missed(&vault.a.lock()), None);
}

/// A sync server that stops serving the forked envelopes makes the pull find only the gap. The
/// chain is still held on this device, so nothing is skipped.
#[tokio::test]
async fn no_skip_while_a_held_chain_is_no_longer_served() {
    let vault = vault().await;
    a_fork_beside_a_gap(&vault).await;
    let first = round_at(&vault, &vault.a, RoundMode::Normal, NOW).await;
    assert_eq!(first.problem, Some(SyncProblem::Quarantined));
    vault.relay.drop_op(2);

    let mut last = None;
    for day in [1, 2, 3, 4, 40] {
        let report = round_at(&vault, &vault.a, RoundMode::Normal, NOW + day * DAY).await;
        assert!(report.skipped.is_empty(), "{report:?}");
        last = Some(report);
    }

    let pull = last.and_then(|report| report.pull).expect("pull");
    assert_eq!(
        (pull.held, pull.gaps),
        (0, 1),
        "the pull saw only the gap: {pull:?}"
    );
    let a = vault.a.lock();
    assert_eq!(head(&a, C).map(|h| h.2), Some(true), "C is still held");
    drop(a);
    assert_eq!(held_authors(&vault.a), vec![B]);
    assert_eq!(missed(&vault.a.lock()), None);
}

#[tokio::test]
async fn no_skip_while_the_server_went_back() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    state::note_vault_went_back(&vault.a.lock(), NOW).expect("mark");

    let mut reports = four_days_of_rounds(&vault).await;
    reports.push(round_at(&vault, &vault.a, RoundMode::Normal, NOW + 40 * DAY).await);

    for report in &reports {
        assert!(report.skipped.is_empty(), "{report:?}");
        assert_eq!(report.problem, Some(SyncProblem::ServerWentBack));
    }
    assert_eq!(held_authors(&vault.a), vec![B]);
    assert_eq!(missed(&vault.a.lock()), None);
}

/// A stop outranks the hold (here a change from a newer version of the app): the round shows the
/// stop and skips nothing.
#[tokio::test]
async fn no_skip_while_the_pull_is_stopped() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    let mut newer = changeset(C, 1, None, vec![]);
    newer.schema = schema_number() + 1;
    push(&vault.relay, &vault.creds, &[forge(&vault.creds, &newer)]).await;

    let reports = four_days_of_rounds(&vault).await;

    for report in &reports {
        assert!(report.skipped.is_empty(), "{report:?}");
        assert_eq!(report.problem, Some(SyncProblem::NewerSchema));
    }
    assert_eq!(held_authors(&vault.a), vec![B]);
    assert_eq!(missed(&vault.a.lock()), None);
}

/// Review focus 7: the repair's own rounds never skip.
#[tokio::test]
async fn a_drain_round_never_skips() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_at(&vault, &vault.a, NOW).await;
    seen_on_three_days(&vault, &vault.a).await;

    let report = round_at(&vault, &vault.a, RoundMode::Drain, AT).await;

    assert!(report.skipped.is_empty(), "{report:?}");
    assert_eq!(held_authors(&vault.a), vec![B]);
    assert_eq!(missed(&vault.a.lock()), None);
    assert_eq!(
        round_at(&vault, &vault.a, RoundMode::Normal, AT)
            .await
            .skipped,
        vec![B],
        "an ordinary round does"
    );
}

/// A round that fails after its pull (here the push cannot reach the server) skips nothing: the
/// skip belongs to a round that ran to its end.
#[tokio::test]
async fn a_round_that_fails_skips_nothing() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    pull_at(&vault, &vault.a, NOW).await;
    seen_on_three_days(&vault, &vault.a).await;
    institution(&vault.a.lock(), "a1");
    vault
        .relay
        .fail_next(Route::Push, RelayError::Network("offline".into()));
    let mut report = RoundReport::default();

    let result = run_round_into(
        &vault.relay,
        &vault.a,
        &mut SnapshotPolicy::default(),
        RoundMode::Normal,
        AT,
        0,
        &mut report,
    )
    .await;

    assert!(result.is_err(), "{report:?}");
    assert!(report.skipped.is_empty());
    assert_eq!(held_authors(&vault.a), vec![B]);
    assert_eq!(missed(&vault.a.lock()), None);
}

/// Review focus 8: the miss is filled in by a clean copy without anyone acting. Only rounds run
/// on `A`.
#[tokio::test]
async fn a_skipped_miss_is_healed_by_a_clean_snapshot_without_anyone_asked() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    let reports = four_days_of_rounds(&vault).await;
    assert_eq!(reports[3].skipped, vec![B]);
    round_at(&vault, &vault.a, RoundMode::Normal, AT).await;
    assert_eq!(missed(&vault.a.lock()), Some(2));

    // B wrote b1, so it has no miss: its snapshot dumped past position 2 heals A's. It is dumped
    // past A's own snapshot (a heal never takes this device's own), after one more change of B.
    // b1 never comes back to B (the relay withholds it), so it stays unsent there; the dump waits
    // for an empty `sync_unsent`, which this stand-in for a clean device skips.
    let b3 = write_and_seal(&vault, &vault.b, "b3");
    push(&vault.relay, &vault.creds, &[b3]).await;
    pull_at(&vault, &vault.b, AT).await;
    exec(&vault.b.lock(), "DELETE FROM sync_unsent");
    let sealed = dump_sealed(&vault.b.lock(), &vault.creds).expect("dump B");
    assert!(sealed.seq > 2, "dumped past the position: {}", sealed.seq);
    vault
        .relay
        .put_snapshot(&vault.creds.auth(), sealed.seq, sealed.bytes)
        .await
        .expect("put snapshot");

    let healed = round_at(&vault, &vault.a, RoundMode::Normal, AT).await;

    assert!(healed.restored, "{healed:?}");
    let a = vault.a.lock();
    assert_eq!(missed(&a), None);
    assert!(has_institution(&a, "b1"));
    assert_eq!(state::local_skip(&a).expect("local skip"), None);
}

/// A change built on a skipped one is due at its second sighting (`gap_skip_miss.rs`), but only a
/// round that may skip gives it up: with a held chain beside it, it waits.
#[tokio::test]
async fn a_change_built_on_a_skipped_one_waits_under_a_held_chain() {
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
    assert_eq!(four_days_of_rounds(&vault).await[3].skipped, vec![B]);
    round_at(&vault, &vault.a, RoundMode::Normal, AT).await;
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
    let c1 = forge(&vault.creds, &changeset(C, 1, None, vec![]));
    let c2 = forge(&vault.creds, &changeset(C, 2, Some([9; 32]), vec![]));
    push(&vault.relay, &vault.creds, &[b3, c1, c2]).await;

    round_at(&vault, &vault.a, RoundMode::Normal, AT + DAY).await;
    let held = round_at(&vault, &vault.a, RoundMode::Normal, AT + DAY + 60).await;

    assert_eq!(held.problem, Some(SyncProblem::Quarantined));
    assert!(held.skipped.is_empty(), "{held:?}");
    let gaps = held_gaps(&vault.a.lock()).expect("held gaps");
    assert_eq!(gaps.len(), 1);
    assert!(gaps[0].due(AT + DAY), "due, and waiting for the chain");
}

/// Re-read of 2026-12-21, F1: soon after a skip made on this device, C's change stands on the
/// relay before the change of B's that creates its parent, and A has nothing to send. The round
/// that first meets C's change holds it and does not give it up; the next round applies it.
#[tokio::test]
async fn a_change_whose_parent_comes_later_in_the_pull_is_not_given_up() {
    let vault = vault().await;
    b1_withheld(&vault).await;
    assert_eq!(four_days_of_rounds(&vault).await[3].skipped, vec![B]);
    round_at(&vault, &vault.a, RoundMode::Normal, AT).await;
    let payment = row(
        "bank_transactions",
        "t1",
        Clock {
            hlc: 1_000 << 16,
            device: C,
        },
        &[
            ("bank_account_id", text("acc-late")),
            ("tx_type", text("debit")),
            ("amount", text("-10.00")),
            ("currency", text("CZK")),
            ("booking_date", SqlValue::Integer(1_767_225_600)),
        ],
    );
    let c1 = forge(&vault.creds, &changeset(C, 1, None, vec![payment]));
    let b3 = {
        let b = vault.b.lock();
        exec(
            &b,
            "INSERT INTO bank_accounts (id, name, currency, balance) \
             VALUES ('acc-late', 'Late', 'CZK', '0')",
        );
        seal_from(&b, &vault.creds)
    };
    push(&vault.relay, &vault.creds, &[c1, b3]).await;
    let has_payment = |device: &TestConn| {
        count(
            &device.lock(),
            "SELECT COUNT(*) FROM bank_transactions WHERE id = 't1'",
        ) == 1
    };

    let first = round_at(&vault, &vault.a, RoundMode::Normal, AT + DAY).await;

    assert_eq!(first.problem, Some(SyncProblem::Gap));
    assert!(first.skipped.is_empty(), "{first:?}");
    assert_eq!(held_authors(&vault.a), vec![C]);
    let next = round_at(&vault, &vault.a, RoundMode::Normal, AT + DAY + 60).await;
    assert_eq!(next.problem, None, "{next:?}");
    assert!(
        has_payment(&vault.a),
        "the change applied once its parent was there"
    );
    assert!(held_authors(&vault.a).is_empty());
}
