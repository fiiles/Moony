//! Two things this device remembers about the problem its sync rounds end with, so the status can
//! tell a person something true about it (design of 2026-11-21 §2.4 and §2.6, ADR 0043):
//!
//! - **since when** the present problem has lasted (`PROBLEM_SINCE_KEY`): an internal error that
//!   is an hour old is waited out; one that has lasted a day is offered the repair;
//! - **that it repaired, and for which problem** (`REPAIRED_FOR_KEY`): a repair for incoming
//!   changes that could not be used here (`REPAIRABLE_INCOMING`) is remembered. When the first
//!   round that gets as far as that problem ends with it again, the repair did not help, the
//!   fault lies in the synced data on the server, and the repair is not offered a second time.
//!
//! Both are Local `app_config` keys: never synced, cleared by turning sync off and by a join's
//! replace (`state::REVIEW_KEYS`), kept by a repair's replace (the mark is written after it).
//! Neither is a check: nothing is applied, refused or skipped because of them. A mark that cannot
//! be read counts as none.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::state::{config_text, set_config_text};
use crate::error::Result;
use crate::models::sync::SyncProblem;

/// The Local `app_config` key of the problem the last round ended with and since when:
/// `{"problem","since"}`.
pub const PROBLEM_SINCE_KEY: &str = "sync.problem_since";

/// The Local `app_config` key of the repair this device made for a problem of incoming changes:
/// `{"problem","at","again"}`.
pub const REPAIRED_FOR_KEY: &str = "sync.repaired_for";

/// The problems of incoming changes a repair is remembered for: changes of another device that
/// could not be opened, could not be verified, or whose chain forked. A repair for broken change
/// tracking or an internal error is not remembered: their cause is on this device, and "the fault
/// is in the synced data on the server" would be untrue of them.
pub const REPAIRABLE_INCOMING: [SyncProblem; 3] = [
    SyncProblem::Undecryptable,
    SyncProblem::InvalidChain,
    SyncProblem::Quarantined,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct Since {
    problem: SyncProblem,
    since: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct Repaired {
    problem: SyncProblem,
    at: i64,
    /// The problem ended a round again after the repair.
    again: bool,
}

fn read<T: for<'de> Deserialize<'de>>(conn: &Connection, key: &str) -> Result<Option<T>> {
    Ok(config_text(conn, key)?.and_then(|text| serde_json::from_str(&text).ok()))
}

fn write<T: Serialize>(conn: &Connection, key: &str, value: Option<&T>) -> Result<()> {
    let text = value.and_then(|value| serde_json::to_string(value).ok());
    set_config_text(conn, key, text.as_deref())
}

/// A round that got through its pull without one of `REPAIRABLE_INCOMING`: it ended clean, or
/// only holds a change it waits for (those rank below a held chain, `status.rs`).
fn went_through(problem: Option<SyncProblem>) -> bool {
    matches!(
        problem,
        None | Some(SyncProblem::Gap | SyncProblem::ClockAhead)
    )
}

/// Takes in the problem a sync round ended with (`None`: it ended clean), at `now`.
///
/// The time the problem began stays while the same problem lasts, starts over with another
/// problem and goes with none. The mark of a repair: the same problem again means the repair did
/// not help (`again`); a round that went through without it clears the mark; any other problem
/// (the server out of reach, a pause) says nothing about it and leaves it.
pub fn note_round(conn: &Connection, problem: Option<SyncProblem>, now: i64) -> Result<()> {
    let since: Option<Since> = read(conn, PROBLEM_SINCE_KEY)?;
    match problem {
        None if since.is_some() => write::<Since>(conn, PROBLEM_SINCE_KEY, None)?,
        Some(problem) if since.map(|s| s.problem) != Some(problem) => write(
            conn,
            PROBLEM_SINCE_KEY,
            Some(&Since {
                problem,
                since: now,
            }),
        )?,
        _ => {}
    }
    let Some(repaired) = read::<Repaired>(conn, REPAIRED_FOR_KEY)? else {
        return Ok(());
    };
    if problem == Some(repaired.problem) {
        if !repaired.again {
            write(
                conn,
                REPAIRED_FOR_KEY,
                Some(&Repaired {
                    again: true,
                    ..repaired
                }),
            )?;
        }
    } else if went_through(problem) {
        write::<Repaired>(conn, REPAIRED_FOR_KEY, None)?;
    }
    Ok(())
}

/// The problem the last round ended with, as `note_round` recorded it.
pub fn last_problem(conn: &Connection) -> Result<Option<SyncProblem>> {
    Ok(read::<Since>(conn, PROBLEM_SINCE_KEY)?.map(|since| since.problem))
}

/// Records a repair that replaced this device's data at `now`, made while the last round's
/// problem was `before`: remembered for `REPAIRABLE_INCOMING`, and any earlier mark forgotten
/// otherwise. The time the problem began goes either way: the next round says what stands now.
pub fn note_repaired(conn: &Connection, before: Option<SyncProblem>, now: i64) -> Result<()> {
    let repaired = before
        .filter(|problem| REPAIRABLE_INCOMING.contains(problem))
        .map(|problem| Repaired {
            problem,
            at: now,
            again: false,
        });
    write(conn, REPAIRED_FOR_KEY, repaired.as_ref())?;
    write::<Since>(conn, PROBLEM_SINCE_KEY, None)
}

/// What the status says about `shown`, the problem it reports: since when it has lasted (`None`
/// when the rounds recorded another problem, or none), and whether a repair made for exactly
/// this problem did not help. Both speak only for the problem they were recorded for: any other
/// problem shows as itself.
pub fn for_status(conn: &Connection, shown: Option<SyncProblem>) -> Result<(Option<i64>, bool)> {
    let Some(shown) = shown else {
        return Ok((None, false));
    };
    let since = read::<Since>(conn, PROBLEM_SINCE_KEY)?
        .filter(|since| since.problem == shown)
        .map(|since| since.since);
    let did_not_help = read::<Repaired>(conn, REPAIRED_FOR_KEY)?
        .is_some_and(|repaired| repaired.again && repaired.problem == shown);
    Ok((since, did_not_help))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::sync::test_support::migrated;

    const NOW: i64 = 1_800_000_000;
    const HOUR: i64 = 3_600;

    #[test]
    fn a_problem_keeps_the_time_it_began_while_it_lasts() {
        let conn = migrated();
        note_round(&conn, Some(SyncProblem::Internal), NOW).expect("note");
        note_round(&conn, Some(SyncProblem::Internal), NOW + 5 * HOUR).expect("note");

        assert_eq!(
            for_status(&conn, Some(SyncProblem::Internal)).expect("status"),
            (Some(NOW), false)
        );
        assert_eq!(
            last_problem(&conn).expect("last"),
            Some(SyncProblem::Internal)
        );
    }

    #[test]
    fn another_problem_starts_its_own_time_and_none_clears_it() {
        let conn = migrated();
        note_round(&conn, Some(SyncProblem::Internal), NOW).expect("note");
        note_round(&conn, Some(SyncProblem::Offline), NOW + HOUR).expect("note");

        assert_eq!(
            for_status(&conn, Some(SyncProblem::Offline)).expect("status"),
            (Some(NOW + HOUR), false)
        );
        assert_eq!(
            for_status(&conn, Some(SyncProblem::Internal)).expect("status"),
            (None, false),
            "the time speaks only for the problem it was recorded for"
        );

        note_round(&conn, Some(SyncProblem::Internal), NOW + 2 * HOUR).expect("note");
        assert_eq!(
            for_status(&conn, Some(SyncProblem::Internal)).expect("status"),
            (Some(NOW + 2 * HOUR), false),
            "it began again"
        );

        note_round(&conn, None, NOW + 3 * HOUR).expect("note");
        assert_eq!(last_problem(&conn).expect("last"), None);
        assert_eq!(config_text(&conn, PROBLEM_SINCE_KEY).expect("config"), None);
    }

    #[test]
    fn a_repair_is_remembered_only_for_incoming_changes() {
        for problem in REPAIRABLE_INCOMING {
            let conn = migrated();
            note_repaired(&conn, Some(problem), NOW).expect("repaired");
            assert!(
                config_text(&conn, REPAIRED_FOR_KEY)
                    .expect("config")
                    .is_some(),
                "{problem:?}"
            );
        }
        for before in [
            Some(SyncProblem::CaptureBroken),
            Some(SyncProblem::Internal),
            Some(SyncProblem::Gap),
            Some(SyncProblem::Offline),
            None,
        ] {
            let conn = migrated();
            // An earlier repair's mark goes with a repair made for something else.
            note_repaired(&conn, Some(SyncProblem::Quarantined), NOW - HOUR).expect("repaired");
            note_repaired(&conn, before, NOW).expect("repaired");
            assert_eq!(
                config_text(&conn, REPAIRED_FOR_KEY).expect("config"),
                None,
                "{before:?}"
            );
        }
    }

    #[test]
    fn a_repair_forgets_when_the_problem_began() {
        let conn = migrated();
        note_round(&conn, Some(SyncProblem::Internal), NOW).expect("note");

        note_repaired(&conn, Some(SyncProblem::Internal), NOW + HOUR).expect("repaired");

        assert_eq!(last_problem(&conn).expect("last"), None);
    }

    #[test]
    fn the_same_problem_after_the_repair_means_it_did_not_help() {
        let conn = migrated();
        note_round(&conn, Some(SyncProblem::Quarantined), NOW).expect("note");
        note_repaired(&conn, Some(SyncProblem::Quarantined), NOW + HOUR).expect("repaired");
        assert_eq!(
            for_status(&conn, Some(SyncProblem::Quarantined)).expect("status"),
            (None, false),
            "no round has run since the repair"
        );

        note_round(&conn, Some(SyncProblem::Quarantined), NOW + 2 * HOUR).expect("note");

        assert_eq!(
            for_status(&conn, Some(SyncProblem::Quarantined)).expect("status"),
            (Some(NOW + 2 * HOUR), true)
        );
        // It stays said for as long as the problem stands.
        note_round(&conn, Some(SyncProblem::Quarantined), NOW + 3 * HOUR).expect("note");
        assert_eq!(
            for_status(&conn, Some(SyncProblem::Quarantined)).expect("status"),
            (Some(NOW + 2 * HOUR), true)
        );
    }

    #[test]
    fn the_mark_speaks_only_for_the_problem_it_was_set_for() {
        let conn = migrated();
        note_repaired(&conn, Some(SyncProblem::Quarantined), NOW).expect("repaired");
        note_round(&conn, Some(SyncProblem::Quarantined), NOW + HOUR).expect("note");

        for other in [
            SyncProblem::Undecryptable,
            SyncProblem::InvalidChain,
            SyncProblem::CaptureBroken,
            SyncProblem::Offline,
        ] {
            assert!(
                !for_status(&conn, Some(other)).expect("status").1,
                "{other:?}"
            );
        }
        assert!(!for_status(&conn, None).expect("status").1);
    }

    #[test]
    fn a_round_that_never_got_to_the_problem_leaves_the_mark() {
        for unrelated in [
            SyncProblem::Offline,
            SyncProblem::RelayError,
            SyncProblem::RateLimited,
            SyncProblem::Lapsed,
            SyncProblem::Undecryptable,
        ] {
            let conn = migrated();
            note_repaired(&conn, Some(SyncProblem::Quarantined), NOW).expect("repaired");

            note_round(&conn, Some(unrelated), NOW + HOUR).expect("note");
            note_round(&conn, Some(SyncProblem::Quarantined), NOW + 2 * HOUR).expect("note");

            assert!(
                for_status(&conn, Some(SyncProblem::Quarantined))
                    .expect("status")
                    .1,
                "{unrelated:?}"
            );
        }
    }

    #[test]
    fn a_round_that_went_through_without_the_problem_clears_the_mark() {
        for through in [None, Some(SyncProblem::Gap), Some(SyncProblem::ClockAhead)] {
            let conn = migrated();
            note_repaired(&conn, Some(SyncProblem::Quarantined), NOW).expect("repaired");
            note_round(&conn, Some(SyncProblem::Quarantined), NOW + HOUR).expect("note");

            note_round(&conn, through, NOW + 2 * HOUR).expect("note");

            assert_eq!(
                config_text(&conn, REPAIRED_FOR_KEY).expect("config"),
                None,
                "{through:?}"
            );
            // The problem coming back later is a new one: the repair is offered for it.
            note_round(&conn, Some(SyncProblem::Quarantined), NOW + 3 * HOUR).expect("note");
            assert!(
                !for_status(&conn, Some(SyncProblem::Quarantined))
                    .expect("status")
                    .1,
                "{through:?}"
            );
        }
    }

    #[test]
    fn a_mark_that_cannot_be_read_counts_as_none() {
        let conn = migrated();
        set_config_text(
            &conn,
            PROBLEM_SINCE_KEY,
            Some("{\"problem\":\"fromANewerBuild\"}"),
        )
        .expect("set");
        set_config_text(&conn, REPAIRED_FOR_KEY, Some("not json")).expect("set");

        assert_eq!(last_problem(&conn).expect("last"), None);
        assert_eq!(
            for_status(&conn, Some(SyncProblem::Quarantined)).expect("status"),
            (None, false)
        );
        // And the next round writes over it.
        note_round(&conn, Some(SyncProblem::Quarantined), NOW).expect("note");
        assert_eq!(
            for_status(&conn, Some(SyncProblem::Quarantined)).expect("status"),
            (Some(NOW), false)
        );
    }
}
