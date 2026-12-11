//! One system notification when Moony cloud access ends and one when sync runs again (cloud flows
//! part 1, design §1 B), once per episode and per device, as `storage_notice` does for a full
//! server. The mark is a Local `app_config` key (never synced: each device tells its person once).
//! Turning sync off forgets it (`state::disable`). The decision reads only the stored mark and the
//! current status, so it holds across a restart.

use rusqlite::Connection;

use super::engine::status::is_real_end;
use super::storage_notice::{clear_mark, read_mark, set_mark};
use crate::error::Result;
use crate::models::sync::{SyncAccessNoticeKind, SyncPhase, SyncProblem, SyncStatus};

/// When this device told its person that Moony cloud access ended (unix seconds); absent outside
/// such an episode.
pub const ACCESS_ENDED_KEY: &str = "sync.access_ended_since";

/// Whether a Moony cloud profile's access has ended: a write met `402` (`Lapsed`), or the vault's
/// end as the last round read it is past. An own server: never (its operator blocks instead).
pub fn access_ended(status: &SyncStatus, now: i64) -> bool {
    !status.own_server
        && (status.problem == Some(SyncProblem::Lapsed)
            || status
                .paid_until
                .is_some_and(|until| is_real_end(until) && until <= now))
}

/// The edge `status` makes, recorded at `now`:
/// - sync off, being set up, or an own server: the mark goes, silently;
/// - access ended without the mark: the mark is set, `Ended`;
/// - the mark set, access not ended, the vault's end known and ahead, and a round succeeded after
///   the mark: the mark goes, `Restored`;
/// - anything else: nothing (after a restart the vault's end is unknown until a round reads it,
///   so neither edge can fire falsely).
pub fn access_edge(
    conn: &Connection,
    status: &SyncStatus,
    now: i64,
) -> Result<Option<SyncAccessNoticeKind>> {
    let since = read_mark(conn, ACCESS_ENDED_KEY)?.map(|value| value.parse::<i64>().unwrap_or(0));
    if matches!(status.phase, SyncPhase::Off | SyncPhase::SettingUp) || status.own_server {
        if since.is_some() {
            clear_mark(conn, ACCESS_ENDED_KEY)?;
        }
        return Ok(None);
    }
    let ended = access_ended(status, now);
    match since {
        None if ended => {
            set_mark(conn, ACCESS_ENDED_KEY, now)?;
            Ok(Some(SyncAccessNoticeKind::Ended))
        }
        Some(since)
            if !ended
                && status.paid_until.is_some_and(|until| until > now)
                && status.last_success_at.is_some_and(|at| at > since) =>
        {
            clear_mark(conn, ACCESS_ENDED_KEY)?;
            Ok(Some(SyncAccessNoticeKind::Restored))
        }
        _ => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::sync::{SyncPhase, SyncProblem, SyncStatus};

    const NOW: i64 = 1_800_000_000;
    const DAY: i64 = 86_400;

    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch("CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);")
            .expect("schema");
        conn
    }

    fn hosted(
        phase: SyncPhase,
        problem: Option<SyncProblem>,
        paid_until: Option<i64>,
        last_success_at: Option<i64>,
    ) -> SyncStatus {
        SyncStatus {
            phase,
            problem,
            paid_until,
            last_success_at,
            own_server: false,
            ..SyncStatus::default()
        }
    }

    /// A write met 402.
    fn lapsed() -> SyncStatus {
        hosted(
            SyncPhase::Paused,
            Some(SyncProblem::Lapsed),
            Some(NOW - DAY),
            Some(NOW - 2 * DAY),
        )
    }

    fn marked(conn: &Connection) -> bool {
        conn.query_row(
            "SELECT COUNT(*) FROM app_config WHERE key = ?1",
            [ACCESS_ENDED_KEY],
            |r| r.get::<_, i64>(0),
        )
        .expect("count")
            > 0
    }

    #[test]
    fn an_ended_access_is_told_once_and_its_return_once() {
        let conn = setup_test_db();
        assert_eq!(
            access_edge(&conn, &lapsed(), NOW).unwrap(),
            Some(SyncAccessNoticeKind::Ended)
        );
        assert!(marked(&conn));
        assert_eq!(access_edge(&conn, &lapsed(), NOW + 60).unwrap(), None);
        // A redeemed voucher: the vault's end moved and the next round succeeded.
        let back = hosted(SyncPhase::Idle, None, Some(NOW + 30 * DAY), Some(NOW + 120));
        assert_eq!(
            access_edge(&conn, &back, NOW + 121).unwrap(),
            Some(SyncAccessNoticeKind::Restored)
        );
        assert!(!marked(&conn));
        assert_eq!(access_edge(&conn, &back, NOW + 180).unwrap(), None);
    }

    #[test]
    fn a_device_that_only_reads_learns_it_from_the_vaults_end() {
        let conn = setup_test_db();
        // Nothing to send: reads are still allowed, no 402, but the vault's end is past.
        let reading = hosted(SyncPhase::Idle, None, Some(NOW - 60), Some(NOW - 30));
        assert!(access_ended(&reading, NOW));
        assert_eq!(
            access_edge(&conn, &reading, NOW).unwrap(),
            Some(SyncAccessNoticeKind::Ended)
        );
        // Rounds keep succeeding (reads) while the end is past: no "restored".
        let later = hosted(SyncPhase::Idle, None, Some(NOW - 60), Some(NOW + 600));
        assert_eq!(access_edge(&conn, &later, NOW + 601).unwrap(), None);
    }

    #[test]
    fn an_end_of_zero_is_no_end_and_the_end_itself_is_ended() {
        let at = |until| hosted(SyncPhase::Idle, None, Some(until), Some(NOW));
        assert!(!access_ended(&at(0), NOW));
        assert!(!access_ended(&at(-5), NOW));
        assert!(access_ended(&at(NOW), NOW));
        assert!(!access_ended(&at(NOW + 1), NOW));
    }

    #[test]
    fn an_access_that_ends_again_is_told_again() {
        let conn = setup_test_db();
        access_edge(&conn, &lapsed(), NOW).unwrap();
        let back = hosted(SyncPhase::Idle, None, Some(NOW + 30 * DAY), Some(NOW + 120));
        assert_eq!(
            access_edge(&conn, &back, NOW + 121).unwrap(),
            Some(SyncAccessNoticeKind::Restored)
        );
        assert_eq!(
            access_edge(&conn, &lapsed(), NOW + 40 * DAY).unwrap(),
            Some(SyncAccessNoticeKind::Ended)
        );
    }

    #[test]
    fn a_restart_tells_neither() {
        let conn = setup_test_db();
        access_edge(&conn, &lapsed(), NOW).unwrap();
        // A new engine has read nothing yet: no problem, no vault end, even a newer success.
        for success in [Some(NOW - 2 * DAY), Some(NOW + 60)] {
            let restarted = hosted(SyncPhase::Idle, None, None, success);
            assert_eq!(access_edge(&conn, &restarted, NOW + 120).unwrap(), None);
        }
        assert!(marked(&conn));
    }

    #[test]
    fn runs_again_fires_once_after_a_restart_from_the_stored_mark_alone() {
        // Episode marked by an earlier process; this "process" has only the database. Whenever
        // it is first asked with access running again, it tells once, then nothing.
        let conn = setup_test_db();
        access_edge(&conn, &lapsed(), NOW).unwrap();
        let running = hosted(SyncPhase::Idle, None, Some(NOW + 30 * DAY), Some(NOW + 600));
        assert_eq!(
            access_edge(&conn, &running, NOW + 700).unwrap(),
            Some(SyncAccessNoticeKind::Restored)
        );
        assert_eq!(access_edge(&conn, &running, NOW + 760).unwrap(), None);
        assert!(!marked(&conn));
    }

    #[test]
    fn an_own_server_or_sync_off_ends_the_episode_silently() {
        let conn = setup_test_db();
        let own = SyncStatus {
            own_server: true,
            ..lapsed()
        };
        assert!(!access_ended(&own, NOW));
        assert_eq!(access_edge(&conn, &own, NOW).unwrap(), None);
        assert!(!marked(&conn));
        access_edge(&conn, &lapsed(), NOW).unwrap();
        for phase in [SyncPhase::Off, SyncPhase::SettingUp] {
            assert_eq!(
                access_edge(&conn, &hosted(phase, None, None, None), NOW + 60).unwrap(),
                None
            );
            assert!(!marked(&conn), "{phase:?}");
            access_edge(&conn, &lapsed(), NOW).unwrap();
        }
    }

    #[test]
    fn the_mark_never_syncs() {
        assert!(
            !crate::services::sync::registry::APP_CONFIG_SYNCED_KEYS.contains(&ACCESS_ENDED_KEY)
        );
    }
}
