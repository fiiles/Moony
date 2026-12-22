//! Notes of the ops this device has handled above its stored cursor (spec
//! 2026-11-20-sync-audit-2-fixes-design §2.3, rule 9a): the envelope hash by relay position, in
//! `sync_seen_ops` (Local). An op that is held (a gap in its author's chain, a quarantined
//! author, a date too far ahead) leaves the cursor before it while later ops are handled, so
//! those positions are read again in every pull, and nothing else ties a position to what was
//! found there the first time. The rule does not depend on a key change.
//!
//! Two positions say where a device stands. The watermark (`watermark`) is the position below
//! which it has handled every position: the higher of its stored cursor and the last snapshot it
//! restored. The place (`place`) is the highest of the watermark and any noted position: where the
//! device has been. A held op above the cursor raises the place and not the watermark, because it
//! says nothing of the positions between. The place judges a snapshot (`snapshot_admissible`,
//! rule 10); any check that skips a range because the device is past it uses the watermark (the
//! head's check, rule 7).
//!
//! The pull notes an op it handled without moving the cursor past it, in the same transaction as
//! the handling, and refuses a different op at a noted position (`PullStop::Invalid`). A position
//! above the cursor that has no note (a crash came between) is noted when it is next read.
//!
//! The first look of a key change (spec 2026-11-21-sync-key-change-takeover-design §2.2) keeps its
//! notes in the same table, told apart by `looked = 1`: a hash seen at a position, not an op
//! handled. The place ignores them, and so does the watermark (it never reads the table). The end
//! of the furthest looked stretch is `sync_state.looked_through`. A later look, whose stretch lies
//! over an earlier one, notes nothing at or below that end (`head::set_look`): what the device saw
//! there first stands, and an op the server shows there later was not seen. The taker of a key
//! change compares these notes with what the server shows before and after its rotation
//! (`noted_between`, `head::looked_stretches`). They leave on the same terms as
//! the handled notes: the cursor passing them, a replace, sync turned off; a re-join under a new
//! ID and a server found to have gone back leave them alone.
//!
//! Notes go as the cursor passes them (`forget_through`, from `state::set_cursor`), as a merge
//! restore covers them (through the snapshot's position), all of them when the profile is replaced
//! and when sync is turned off. Two things leave them alone on purpose. A re-join under a new ID:
//! the notes are hashes by position, neither the cursor nor the held positions change with the
//! device ID, and a member can make a device re-join by claiming its ID, so wiping them there
//! would let a handled position be refilled. A server found to have gone back
//! (`state::note_vault_went_back`): that verdict rests on a number the server sends
//! unauthenticated, and one lie would wipe them. A device in that state replaces nothing by a
//! repair or a re-sync (`join::refuse_went_back`); turning sync off clears the notes with the
//! mark. The state keeps its own message.

use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, Result};
use crate::services::sync::rekey::range::signed;

/// Notes the hash of the op handled at `pos`; a position noted again keeps the newest hash. A
/// note the look made at `pos` is handled now: it becomes a handled note.
pub fn note(conn: &Connection, pos: u64, hash: &[u8; 32]) -> Result<()> {
    conn.execute(
        "INSERT INTO sync_seen_ops (pos, hash, looked) VALUES (?1, ?2, 0) \
         ON CONFLICT(pos) DO UPDATE SET hash = excluded.hash, looked = 0",
        params![signed(pos, "seen position")?, hash],
    )?;
    Ok(())
}

/// Notes the hash the first look saw at `pos` (spec 2026-11-21-sync-key-change-takeover-design
/// §2.2): not an op handled, so it moves neither the place nor the watermark. A handled note at
/// `pos` stays as it is (its hash, `looked = 0`); a look noted again keeps the FIRST hash: the
/// stretches of two key changes overlap (a takeover's stretch lies over the one it takes over),
/// and what a device saw first is what binds it, not what the server showed it later.
pub fn note_looked(conn: &Connection, pos: u64, hash: &[u8; 32]) -> Result<()> {
    conn.execute(
        "INSERT INTO sync_seen_ops (pos, hash, looked) VALUES (?1, ?2, 1) \
         ON CONFLICT(pos) DO NOTHING",
        params![signed(pos, "seen position")?, hash],
    )?;
    Ok(())
}

/// The hash of the row at `pos`, looked or handled (a looked row is a hash this device saw there),
/// if any.
pub fn noted(conn: &Connection, pos: u64) -> Result<Option<[u8; 32]>> {
    let hash: Option<Vec<u8>> = conn
        .query_row(
            "SELECT hash FROM sync_seen_ops WHERE pos = ?1",
            [signed(pos, "seen position")?],
            |r| r.get(0),
        )
        .optional()?;
    hash.map(|h| {
        <[u8; 32]>::try_from(h.as_slice())
            .map_err(|_| AppError::Internal("sync_seen_ops.hash is not 32 bytes".into()))
    })
    .transpose()
}

/// What this device saw at `pos`: the same read as `noted`, under the name the look's rules use.
pub fn looked(conn: &Connection, pos: u64) -> Result<Option<[u8; 32]>> {
    noted(conn, pos)
}

/// The rows (looked or handled) at positions above `after` and up to `head`, ascending: what this
/// device saw or handled there.
pub fn noted_between(conn: &Connection, after: u64, head: u64) -> Result<Vec<(u64, [u8; 32])>> {
    let mut stmt = conn
        .prepare("SELECT pos, hash FROM sync_seen_ops WHERE pos > ?1 AND pos <= ?2 ORDER BY pos")?;
    let rows = stmt
        .query_map(
            params![
                signed(after, "seen position")?,
                signed(head, "seen position")?
            ],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)),
        )?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    rows.into_iter()
        .map(|(pos, hash)| {
            Ok((
                u64::try_from(pos)
                    .map_err(|_| AppError::Internal("sync_seen_ops.pos is negative".into()))?,
                <[u8; 32]>::try_from(hash.as_slice())
                    .map_err(|_| AppError::Internal("sync_seen_ops.hash is not 32 bytes".into()))?,
            ))
        })
        .collect()
}

/// The end of the furthest stretch this device has looked at (`sync_state.looked_through`), `None`
/// while there is none (or no `sync_state` row).
pub fn looked_through(conn: &Connection) -> Result<Option<u64>> {
    let through: Option<Option<i64>> = conn
        .query_row(
            "SELECT looked_through FROM sync_state WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    through
        .flatten()
        .map(|end| {
            u64::try_from(end).map_err(|_| {
                AppError::Internal(format!("sync: looked_through is out of range: {end}"))
            })
        })
        .transpose()
}

/// Raises the end of the looked stretch to `end`; never lowers it.
pub fn raise_looked_through(conn: &Connection, end: u64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET looked_through = MAX(COALESCE(looked_through, 0), ?1) WHERE id = 1",
        [signed(end, "looked_through")?],
    )?;
    Ok(())
}

/// Drops the notes at or below `cursor`: the cursor covers them. The end of the looked stretch
/// goes too once the cursor has reached it.
pub fn forget_through(conn: &Connection, cursor: u64) -> Result<()> {
    let cursor = signed(cursor, "cursor")?;
    conn.execute("DELETE FROM sync_seen_ops WHERE pos <= ?1", [cursor])?;
    conn.execute(
        "UPDATE sync_state SET looked_through = NULL WHERE id = 1 AND looked_through <= ?1",
        [cursor],
    )?;
    Ok(())
}

/// Drops every note (the look's too). Tests only: the replace and turning sync off clear the table
/// and `looked_through` with their own statements, and a re-join under a new ID keeps them.
#[cfg(test)]
pub fn forget_all(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM sync_seen_ops", [])?;
    Ok(())
}

/// A device's place: the highest of its stored cursor, the highest noted position and the
/// position of the last snapshot it restored. `None` while sync is not set up (no `sync_state`
/// row).
pub fn place(conn: &Connection) -> Result<Option<u64>> {
    let row: Option<(i64, Option<i64>)> = conn
        .query_row(
            "SELECT cursor, restored_seq FROM sync_state WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((cursor, restored)) = row else {
        return Ok(None);
    };
    let highest: Option<i64> = conn.query_row(
        "SELECT MAX(pos) FROM sync_seen_ops WHERE looked = 0",
        [],
        |r| r.get(0),
    )?;
    let place = [restored, highest]
        .into_iter()
        .flatten()
        .fold(cursor, i64::max);
    u64::try_from(place)
        .map(Some)
        .map_err(|_| AppError::Internal(format!("sync: the place is out of range: {place}")))
}

/// The watermark: the position below which this device has handled EVERY position, the higher of
/// its stored cursor and the position of the last snapshot it restored. Unlike `place` it does
/// not count a held op above the cursor, which says nothing of the positions between the two; a
/// check that skips a range because the device is "past" it (spec §2.3 rule 7) must use this one.
/// `None` while sync is not set up.
pub fn watermark(conn: &Connection) -> Result<Option<u64>> {
    let row: Option<(i64, Option<i64>)> = conn
        .query_row(
            "SELECT cursor, restored_seq FROM sync_state WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((cursor, restored)) = row else {
        return Ok(None);
    };
    let mark = restored.map_or(cursor, |r| r.max(cursor));
    u64::try_from(mark)
        .map(Some)
        .map_err(|_| AppError::Internal(format!("sync: the watermark is out of range: {mark}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::sync::hlc::DeviceId;
    use crate::services::sync::state;
    use crate::services::sync::test_support::migrated;

    fn set_up() -> Connection {
        let conn = migrated();
        state::ensure_row(&conn, DeviceId::random()).expect("row");
        conn
    }

    #[test]
    fn a_noted_hash_round_trips_and_a_second_note_replaces_it() {
        let conn = set_up();
        assert_eq!(noted(&conn, 5).expect("none"), None);
        note(&conn, 5, &[1; 32]).expect("note");
        assert_eq!(noted(&conn, 5).expect("noted"), Some([1; 32]));
        note(&conn, 5, &[2; 32]).expect("again");
        assert_eq!(noted(&conn, 5).expect("noted"), Some([2; 32]));
        assert_eq!(noted(&conn, 6).expect("other"), None);
        assert!(note(&conn, u64::MAX, &[3; 32]).is_err());
    }

    #[test]
    fn forgetting_through_the_cursor_keeps_only_what_is_above_it() {
        let conn = set_up();
        for pos in [3, 4, 5, 9] {
            note(&conn, pos, &[pos as u8; 32]).expect("note");
        }
        forget_through(&conn, 4).expect("forget");
        assert_eq!(noted(&conn, 4).expect("gone"), None);
        assert_eq!(noted(&conn, 5).expect("kept"), Some([5; 32]));
        forget_all(&conn).expect("all");
        assert_eq!(noted(&conn, 9).expect("gone"), None);
    }

    #[test]
    fn the_place_is_the_highest_of_the_cursor_the_noted_and_the_restored() {
        let conn = set_up();
        assert_eq!(place(&conn).expect("place"), Some(0), "a fresh row");
        state::set_cursor(&conn, 10).expect("cursor");
        assert_eq!(place(&conn).expect("place"), Some(10));
        note(&conn, 14, &[1; 32]).expect("note");
        note(&conn, 12, &[1; 32]).expect("note");
        assert_eq!(place(&conn).expect("place"), Some(14), "a held op above");
        state::set_restored_seq(&conn, 30).expect("restored");
        state::set_restored_seq(&conn, 20).expect("a merge never lowers it");
        assert_eq!(
            place(&conn).expect("place"),
            Some(30),
            "a restored snapshot"
        );
        forget_all(&conn).expect("forget");
        state::set_cursor(&conn, 40).expect("cursor");
        assert_eq!(place(&conn).expect("place"), Some(40));
    }

    #[test]
    fn the_watermark_ignores_a_held_op_above_the_cursor() {
        let conn = set_up();
        state::set_cursor(&conn, 10).expect("cursor");
        note(&conn, 14, &[1; 32]).expect("a held op above");
        assert_eq!(place(&conn).expect("place"), Some(14));
        assert_eq!(watermark(&conn).expect("mark"), Some(10));
        state::set_restored_seq(&conn, 30).expect("restored");
        assert_eq!(
            watermark(&conn).expect("mark"),
            Some(30),
            "a restored snapshot"
        );
        assert_eq!(watermark(&migrated()).expect("mark"), None, "no sync row");
    }

    #[test]
    fn a_replace_sets_the_place_to_the_snapshots_position_even_when_that_is_lower() {
        let conn = set_up();
        state::set_cursor(&conn, 50).expect("cursor");
        state::set_restored_seq(&conn, 60).expect("restored");
        note(&conn, 70, &[1; 32]).expect("note");
        assert_eq!(place(&conn).expect("place"), Some(70));
        // What a replace at 25 leaves: the notes wiped, the cursor and the restored position set.
        forget_all(&conn).expect("wipe");
        conn.execute("UPDATE sync_state SET cursor = 25", [])
            .expect("cursor");
        state::reset_restored_seq(&conn, 25).expect("reset");
        assert_eq!(place(&conn).expect("place"), Some(25));
    }

    #[test]
    fn the_place_is_none_while_sync_is_not_set_up() {
        let conn = migrated();
        assert_eq!(place(&conn).expect("place"), None);
        note(&conn, 5, &[1; 32]).expect("note");
        assert_eq!(
            place(&conn).expect("place"),
            None,
            "notes alone are no place"
        );
    }

    #[test]
    fn the_looks_notes_do_not_move_the_place_or_the_watermark() {
        // Also the answer of `snapshot_admissible` (rule 10): it reads the place only.
        let conn = set_up();
        state::set_cursor(&conn, 10).expect("cursor");
        note(&conn, 14, &[1; 32]).expect("handled above");
        note_looked(&conn, 20, &[2; 32]).expect("looked");
        note_looked(&conn, 16, &[3; 32]).expect("looked");
        assert_eq!(
            place(&conn).expect("place"),
            Some(14),
            "looked rows are not handled"
        );
        assert_eq!(watermark(&conn).expect("mark"), Some(10));
        assert_eq!(looked(&conn, 20).expect("looked"), Some([2; 32]));
        assert_eq!(
            noted(&conn, 20).expect("noted"),
            Some([2; 32]),
            "any row at the position"
        );
        assert_eq!(looked(&conn, 14).expect("handled"), Some([1; 32]));
        assert_eq!(looked(&conn, 15).expect("none"), None);
        let only_looked = set_up();
        note_looked(&only_looked, 30, &[4; 32]).expect("looked");
        assert_eq!(place(&only_looked).expect("place"), Some(0));
        assert!(note_looked(&only_looked, u64::MAX, &[4; 32]).is_err());
    }

    #[test]
    fn a_handled_op_at_a_looked_position_becomes_handled() {
        let conn = set_up();
        note_looked(&conn, 8, &[1; 32]).expect("looked");
        note(&conn, 8, &[1; 32]).expect("handled");
        assert_eq!(place(&conn).expect("place"), Some(8), "it is handled now");
        // A look over a handled row neither changes its hash nor makes it a look again.
        note_looked(&conn, 8, &[9; 32]).expect("look again");
        assert_eq!(noted(&conn, 8).expect("noted"), Some([1; 32]));
        assert_eq!(place(&conn).expect("place"), Some(8));
        // A look noted again keeps the first hash and stays a look.
        note_looked(&conn, 12, &[2; 32]).expect("looked");
        note_looked(&conn, 12, &[3; 32]).expect("again");
        assert_eq!(looked(&conn, 12).expect("looked"), Some([2; 32]));
        assert_eq!(place(&conn).expect("place"), Some(8));
    }

    #[test]
    fn looked_through_goes_when_the_cursor_reaches_it() {
        let conn = set_up();
        assert_eq!(looked_through(&conn).expect("none"), None);
        raise_looked_through(&conn, 20).expect("raise");
        raise_looked_through(&conn, 15).expect("never lowers");
        assert_eq!(looked_through(&conn).expect("through"), Some(20));
        raise_looked_through(&conn, 25).expect("raise");
        for pos in [18, 22, 30] {
            note_looked(&conn, pos, &[1; 32]).expect("looked");
        }
        state::set_cursor(&conn, 24).expect("cursor");
        assert_eq!(
            looked_through(&conn).expect("through"),
            Some(25),
            "not reached"
        );
        assert_eq!(looked(&conn, 22).expect("gone"), None);
        assert_eq!(looked(&conn, 30).expect("kept"), Some([1; 32]));
        state::set_cursor(&conn, 25).expect("cursor");
        assert_eq!(looked_through(&conn).expect("through"), None, "reached");
        assert_eq!(looked(&conn, 30).expect("kept"), Some([1; 32]));
        assert!(raise_looked_through(&conn, u64::MAX).is_err());
        assert_eq!(looked_through(&migrated()).expect("no row"), None);
    }

    #[test]
    fn the_looks_notes_survive_a_rejoin_and_a_server_that_went_back_and_go_on_sync_off() {
        let conn = set_up();
        note_looked(&conn, 40, &[5; 32]).expect("looked");
        raise_looked_through(&conn, 45).expect("through");

        crate::services::sync::engine::pull::rejoin_as_new_device(&conn, None, 1_800_000_000)
            .expect("re-join");
        assert_eq!(looked(&conn, 40).expect("kept"), Some([5; 32]));
        assert_eq!(looked_through(&conn).expect("kept"), Some(45));

        state::note_vault_went_back(&conn, 1_800_000_001).expect("went back");
        assert_eq!(looked(&conn, 40).expect("kept"), Some([5; 32]));
        assert_eq!(looked_through(&conn).expect("kept"), Some(45));

        state::disable(&conn).expect("sync off");
        assert_eq!(looked(&conn, 40).expect("gone"), None);
        assert_eq!(looked_through(&conn).expect("gone"), None);
    }
}
