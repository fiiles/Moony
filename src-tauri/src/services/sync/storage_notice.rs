//! One system notification when documents and photos start waiting for room on the sync server and
//! one when nothing waits any more (`docs/specs/2026-12-10-storage-overview-design.md` §3), once
//! per episode and per device. The mark is a Local `app_config` key (never synced: not in
//! `registry::APP_CONFIG_SYNCED_KEYS`): what waits is this device's own uploads, so each device
//! tells its person once. Turning sync off forgets it (`state::disable`).

use rusqlite::{Connection, OptionalExtension};

use crate::error::Result;
use crate::models::sync::{SyncAttachmentsProblem, SyncPhase, SyncStatus, SyncStorageNoticeKind};

/// When this device told its person that documents and photos wait for room (unix seconds); absent
/// outside such an episode.
pub const STORAGE_FULL_KEY: &str = "sync.storage_full_since";

/// The edge `status` makes, recorded at `now`:
/// - full (`noRoom` with something waiting to upload, the UI's `shownProblem` rule) without the
///   mark: the mark is set, `Filled`;
/// - the mark set and nothing waiting to upload any more: the mark goes, `Cleared`;
/// - sync off or being set up: the mark goes, silently;
/// - anything else (still full; uploads waiting while the problem is not known yet after a start,
///   which the next upload settles): nothing.
pub fn storage_edge(
    conn: &Connection,
    status: &SyncStatus,
    now: i64,
) -> Result<Option<SyncStorageNoticeKind>> {
    let marked = read_mark(conn, STORAGE_FULL_KEY)?.is_some();
    if matches!(status.phase, SyncPhase::Off | SyncPhase::SettingUp) {
        if marked {
            forget(conn)?;
        }
        return Ok(None);
    }
    let waiting = status.attachments.waiting_upload;
    let full = status.attachments.problem == Some(SyncAttachmentsProblem::NoRoom) && waiting > 0;
    if full && !marked {
        set_mark(conn, STORAGE_FULL_KEY, now)?;
        return Ok(Some(SyncStorageNoticeKind::Filled));
    }
    if marked && waiting == 0 {
        forget(conn)?;
        return Ok(Some(SyncStorageNoticeKind::Cleared));
    }
    Ok(None)
}

fn forget(conn: &Connection) -> Result<()> {
    clear_mark(conn, STORAGE_FULL_KEY)
}

/// The device-local episode mark `key` holds (the time it was set), if any. Shared with
/// `access_notice`: both notices keep one `app_config` mark per episode.
pub(super) fn read_mark(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM app_config WHERE key = ?1", [key], |r| {
            r.get::<_, String>(0)
        })
        .optional()?)
}

/// Sets the episode mark `key` to `now`.
pub(super) fn set_mark(conn: &Connection, key: &str, now: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![key, now.to_string()],
    )?;
    Ok(())
}

/// Removes the episode mark `key`.
pub(super) fn clear_mark(conn: &Connection, key: &str) -> Result<()> {
    conn.execute("DELETE FROM app_config WHERE key = ?1", [key])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::sync::{SyncAttachments, SyncAttachmentsProblem, SyncPhase, SyncStatus};

    const NOW: i64 = 1_800_000_000;

    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch("CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);")
            .expect("schema");
        conn
    }

    fn status(
        phase: SyncPhase,
        problem: Option<SyncAttachmentsProblem>,
        waiting: u32,
    ) -> SyncStatus {
        SyncStatus {
            phase,
            attachments: SyncAttachments {
                waiting_upload: waiting,
                problem,
                ..SyncAttachments::default()
            },
            ..SyncStatus::default()
        }
    }

    fn full(waiting: u32) -> SyncStatus {
        status(
            SyncPhase::Idle,
            Some(SyncAttachmentsProblem::NoRoom),
            waiting,
        )
    }

    fn marked(conn: &Connection) -> bool {
        conn.query_row(
            "SELECT COUNT(*) FROM app_config WHERE key = ?1",
            [STORAGE_FULL_KEY],
            |r| r.get::<_, i64>(0),
        )
        .expect("count")
            > 0
    }

    #[test]
    fn a_full_store_is_told_once_and_its_end_once() {
        let conn = setup_test_db();
        assert_eq!(
            storage_edge(&conn, &full(3), NOW).unwrap(),
            Some(SyncStorageNoticeKind::Filled)
        );
        assert!(marked(&conn));
        assert_eq!(storage_edge(&conn, &full(5), NOW + 60).unwrap(), None);
        // Uploads went up but others still wait: no end yet.
        assert_eq!(
            storage_edge(&conn, &status(SyncPhase::Syncing, None, 2), NOW + 120).unwrap(),
            None
        );
        assert_eq!(
            storage_edge(&conn, &status(SyncPhase::Idle, None, 0), NOW + 180).unwrap(),
            Some(SyncStorageNoticeKind::Cleared)
        );
        assert!(!marked(&conn));
        assert_eq!(
            storage_edge(&conn, &status(SyncPhase::Idle, None, 0), NOW + 240).unwrap(),
            None
        );
    }

    #[test]
    fn a_restart_while_full_does_not_tell_it_cleared_or_filled_again() {
        let conn = setup_test_db();
        assert_eq!(
            storage_edge(&conn, &full(3), NOW).unwrap(),
            Some(SyncStorageNoticeKind::Filled)
        );
        // A new engine has not met the full server yet: the problem reads None, uploads still wait.
        assert_eq!(
            storage_edge(&conn, &status(SyncPhase::Idle, None, 3), NOW + 60).unwrap(),
            None
        );
        assert_eq!(storage_edge(&conn, &full(3), NOW + 120).unwrap(), None);
    }

    #[test]
    fn no_room_with_nothing_waiting_is_not_full() {
        let conn = setup_test_db();
        assert_eq!(storage_edge(&conn, &full(0), NOW).unwrap(), None);
        assert!(!marked(&conn));
    }

    #[test]
    fn turning_sync_off_ends_the_episode_silently() {
        let conn = setup_test_db();
        storage_edge(&conn, &full(2), NOW).unwrap();
        for phase in [SyncPhase::Off, SyncPhase::SettingUp] {
            conn.execute(
                "INSERT INTO app_config (key, value) VALUES (?1, '1') ON CONFLICT(key) DO NOTHING",
                [STORAGE_FULL_KEY],
            )
            .unwrap();
            assert_eq!(
                storage_edge(&conn, &status(phase, None, 0), NOW + 60).unwrap(),
                None
            );
            assert!(!marked(&conn), "{phase:?}");
        }
        assert_eq!(
            storage_edge(&conn, &full(2), NOW + 120).unwrap(),
            Some(SyncStorageNoticeKind::Filled)
        );
    }

    #[test]
    fn the_mark_never_syncs() {
        assert!(
            !crate::services::sync::registry::APP_CONFIG_SYNCED_KEYS.contains(&STORAGE_FULL_KEY)
        );
    }
}
