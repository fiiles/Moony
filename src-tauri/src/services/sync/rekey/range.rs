//! The range of a key change and the two rules of the pull that read it (spec
//! 2026-11-20-sync-audit-2-fixes-design §2.3, rules 6 and 9).
//!
//! A key change's signed head (version 2 of `head::HeadRecord`) binds a range of the server's log:
//! every op above `base` up to and including `head`, as the remover read it, noted by position and
//! envelope hash. `range_digest` is the digest the record carries and `read_range` reads a range
//! without applying or opening anything.
//!
//! A device that has verified a head keeps the range as notes: `sync_range_notes` (epoch,
//! position, hash) and, on that epoch's `sync_epochs` row, the base and the number of notes.
//! `store_notes` writes the two together and `forget` drops them together, so notes and base are
//! one unit. The remover stores them when it signs (`head::verify_own`), every other device when
//! it has read the range itself and found the signed count and digest (`head::settle`). A device
//! that was at or past the head makes none: its base stays empty, and rule 6 skips that range.
//! The notes go when a replace puts the device behind the head again (`head::require_ranges`
//! forgets the range and checks anew), when sync is turned off and when the device joins a vault.
//! They stay when the cursor passes the head: nothing consults them above it (a lower place
//! arises only through a replace), so what they cost is storage.
//!
//! Rule 6 (`range_verdict`) is the one the pull applies to an op sealed under an older key: it
//! must be the op that was signed at its position. Rule 9 (`must_follow_directly`) keeps the
//! server from skipping a position where nothing is signed: below the base, or up to the head while
//! the base is not known yet. What lies below the base is not bound by anything else (residual R4,
//! spec §2.4); rule 9 and the notes of handled positions (`engine::seen`, rule 9a) only keep the
//! server from replacing ops this device has not seen yet.
//!
//! `read_range` is also how a device takes its first look at the stretch below an unverified head
//! (`head::look`) and how the taker of an unfinished key change reads the looked stretches again
//! before it sends its rotation (`rotate::preflight`); the range of a takeover, read after the
//! rotation, must hold inside those stretches exactly what the look noted (`head::verify_own`),
//! else nothing is signed (spec 2026-11-21-sync-key-change-takeover-design §2.3).

use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};

use crate::error::{AppError, Result};
use crate::services::sync::engine::pull::{check_page, PULL_PAGE};
use crate::services::sync::envelope::envelope_hash;
use crate::services::sync::error::SyncResult;
use crate::services::sync::in_savepoint;
use crate::services::sync::keys::VaultAuth;
use crate::services::sync::relay::{Relay, RelayError};
use crate::services::sync::state;

const RANGE_DOMAIN: &[u8] = b"moony rekey range v1";

/// One noted op of the range: where it stands and the envelope hash over its whole sealed bytes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RangeNote {
    pub pos: u64,
    pub hash: [u8; 32],
}

/// `SHA-256("moony rekey range v1" ‖ vault_id ‖ to_epoch (u32) ‖ base (u64) ‖ head (u64) ‖
/// count (u32) ‖ for each note in ascending position: position (u64) ‖ hash (32))`, integers
/// big-endian. Refuses notes that are not strictly ascending or lie outside `(base, head]`.
pub fn range_digest(
    vault_id: &[u8; 16],
    to_epoch: u32,
    base: u64,
    head: u64,
    notes: &[RangeNote],
) -> Result<[u8; 32]> {
    let bad = || AppError::Internal("sync: the range of a key change is not valid".into());
    let count = u32::try_from(notes.len()).map_err(|_| bad())?;
    if base > head {
        return Err(bad());
    }
    let mut previous = base;
    for note in notes {
        if note.pos <= previous || note.pos > head {
            return Err(bad());
        }
        previous = note.pos;
    }
    let mut hasher = Sha256::new();
    hasher.update(RANGE_DOMAIN);
    hasher.update(vault_id);
    hasher.update(to_epoch.to_be_bytes());
    hasher.update(base.to_be_bytes());
    hasher.update(head.to_be_bytes());
    hasher.update(count.to_be_bytes());
    for note in notes {
        hasher.update(note.pos.to_be_bytes());
        hasher.update(note.hash);
    }
    Ok(hasher.finalize().into())
}

pub(crate) fn signed(value: u64, what: &str) -> Result<i64> {
    i64::try_from(value)
        .map_err(|_| AppError::Internal(format!("sync: {what} is out of range: {value}")))
}

/// Replaces the notes of `epoch` with `notes` and records the `base` and the number of notes on
/// that epoch's `sync_epochs` row, in one savepoint. An epoch without a row is an error: notes
/// are never stored for an epoch this device does not know.
pub fn store_notes(conn: &Connection, epoch: u32, base: u64, notes: &[RangeNote]) -> Result<()> {
    let base = signed(base, "range base")?;
    let count = signed(notes.len() as u64, "range count")?;
    in_savepoint(conn, "sync_store_range_notes", || {
        let marked = conn.execute(
            "UPDATE sync_epochs SET range_base = ?2, range_count = ?3 WHERE epoch = ?1",
            params![epoch, base, count],
        )?;
        if marked == 0 {
            return Err(AppError::Internal(format!(
                "sync: no epoch {epoch} to store a range for"
            )));
        }
        conn.execute("DELETE FROM sync_range_notes WHERE epoch = ?1", [epoch])?;
        let mut insert = conn.prepare_cached(
            "INSERT INTO sync_range_notes (epoch, pos, hash) VALUES (?1, ?2, ?3)",
        )?;
        for note in notes {
            insert.execute(params![
                epoch,
                signed(note.pos, "note position")?,
                note.hash
            ])?;
        }
        Ok(())
    })
}

/// The base of the range stored for `epoch`; `None` while none is stored.
pub fn base_of(conn: &Connection, epoch: u32) -> Result<Option<u64>> {
    let base: Option<Option<i64>> = conn
        .query_row(
            "SELECT range_base FROM sync_epochs WHERE epoch = ?1",
            [epoch],
            |r| r.get(0),
        )
        .optional()?;
    base.flatten()
        .map(|b| {
            u64::try_from(b).map_err(|_| {
                AppError::Internal(format!("sync_epochs.range_base is out of range: {b}"))
            })
        })
        .transpose()
}

/// The hash noted for `pos` in the range stored for `epoch`.
pub fn noted(conn: &Connection, epoch: u32, pos: u64) -> Result<Option<[u8; 32]>> {
    let hash: Option<Vec<u8>> = conn
        .query_row(
            "SELECT hash FROM sync_range_notes WHERE epoch = ?1 AND pos = ?2",
            params![epoch, signed(pos, "note position")?],
            |r| r.get(0),
        )
        .optional()?;
    hash.map(|h| {
        <[u8; 32]>::try_from(h.as_slice())
            .map_err(|_| AppError::Internal("sync_range_notes.hash is not 32 bytes".into()))
    })
    .transpose()
}

/// The notes of the range stored for `epoch` at the positions above `lo` up to and including
/// `hi`, ascending.
pub fn notes_between(conn: &Connection, epoch: u32, lo: u64, hi: u64) -> Result<Vec<RangeNote>> {
    let mut stmt = conn.prepare_cached(
        "SELECT pos, hash FROM sync_range_notes \
         WHERE epoch = ?1 AND pos > ?2 AND pos <= ?3 ORDER BY pos",
    )?;
    let rows = stmt.query_map(
        params![
            epoch,
            signed(lo, "note position")?,
            signed(hi, "note position")?
        ],
        |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)),
    )?;
    let mut out = Vec::new();
    for row in rows {
        let (pos, hash) = row?;
        out.push(RangeNote {
            pos: u64::try_from(pos).map_err(|_| {
                AppError::Internal(format!("sync_range_notes.pos is out of range: {pos}"))
            })?,
            hash: <[u8; 32]>::try_from(hash.as_slice())
                .map_err(|_| AppError::Internal("sync_range_notes.hash is not 32 bytes".into()))?,
        });
    }
    Ok(out)
}

/// Drops the range stored for `epoch`: its notes, base and count.
pub fn forget(conn: &Connection, epoch: u32) -> Result<()> {
    in_savepoint(conn, "sync_forget_range_notes", || {
        conn.execute("DELETE FROM sync_range_notes WHERE epoch = ?1", [epoch])?;
        conn.execute(
            "UPDATE sync_epochs SET range_base = NULL, range_count = NULL WHERE epoch = ?1",
            [epoch],
        )?;
        Ok(())
    })
}

/// What `verdict` finds for an op of an older key at a position of a key change's range.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RangeVerdict {
    /// No range this device has stored covers the position: nothing to compare with.
    NotInARange,
    /// Every stored range that covers the position noted exactly this op.
    Matches,
    /// A stored range covers the position and noted no op there, or another one.
    Wrong,
}

/// Rule 6 of the key-change design (spec 2026-11-20-sync-audit-2-fixes-design §2.3): an op sealed
/// under `epoch_of_op` at relay position `pos`, whose envelope hash is `hash`, is checked against
/// every key change above that epoch whose range this device stored (`range_base` set) and that
/// covers the position (`range_base < pos <= head`): the note for that position must exist and
/// be this hash, in each of them, so where two ranges overlap an op must match in both. An op
/// sealed under the newest epoch has no later key change to be checked against. An epoch whose
/// range this device has not stored (its base is NULL: the head is not verified here yet, or the
/// device was at or past it) is skipped; so is an epoch marked as taken over that has none of its
/// own: the range of the epoch that took it over covers the ops wherever it reaches (a marked epoch
/// that has notes of its own keeps them); while a head is unverified the pull waits for it instead
/// (`head::awaits_head`).
pub fn range_verdict(
    conn: &Connection,
    epoch_of_op: u32,
    pos: u64,
    hash: &[u8; 32],
) -> Result<RangeVerdict> {
    let at = signed(pos, "op position")?;
    let ranges: Vec<(u32, i64, i64)> = conn
        .prepare_cached(
            "SELECT epoch, range_base, rotation_head FROM sync_epochs \
             WHERE epoch > ?1 AND range_base IS NOT NULL ORDER BY epoch",
        )?
        .query_map([epoch_of_op], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut verdict = RangeVerdict::NotInARange;
    for (epoch, base, head) in ranges {
        if at <= base || at > head {
            continue;
        }
        match noted(conn, epoch, pos)? {
            Some(found) if &found == hash => verdict = RangeVerdict::Matches,
            _ => return Ok(RangeVerdict::Wrong),
        }
    }
    Ok(verdict)
}

/// The base that stands for the range of the key change starting `epoch`: its own when this device
/// stored one, else, for an epoch marked as taken over (`state::taken_over_by`), that of the epoch
/// that took it over, following a chain of marks (a takeover of a takeover) to the first epoch
/// with a base (spec 2026-11-21-sync-key-change-takeover-design §2.4). `None` while none is
/// known: no base stored on the way, the chain ends unmarked, or it is longer than the number of
/// epochs (a mark that points back on itself is corrupt, never a loop).
pub fn effective_base(conn: &Connection, epoch: u32) -> Result<Option<u64>> {
    let mut at = epoch;
    // The number of epochs bounds a chain of marks; it is read only when a mark is followed.
    let mut bound: Option<usize> = None;
    for hop in 0usize.. {
        if let Some(base) = base_of(conn, at)? {
            return Ok(Some(base));
        }
        let Some(by) = state::taken_over_by(conn, at)? else {
            return Ok(None);
        };
        let limit = match bound {
            Some(limit) => limit,
            None => *bound.insert(state::epochs(conn)?.len()),
        };
        if hop >= limit {
            return Ok(None);
        }
        at = by;
    }
    Ok(None)
}

/// Rule 9 of the key-change design (spec 2026-11-20-sync-audit-2-fixes-design §2.3): whether an op
/// at relay position `pos` must follow the position before it directly. It must when a key change
/// this device holds has its head at or above `pos` and `pos` is at or below that change's base
/// or the base is not stored (this device has not verified the range, or was at or past the head):
/// an honest server assigns positions densely, and below the base nothing else (rule 6) checks
/// what the server serves. Inside the range a missing position is no error: rule 6 decides there.
/// A key change marked as taken over with no base of its own has the base of the one that took it
/// over (`effective_base`).
pub fn must_follow_directly(conn: &Connection, pos: u64) -> Result<bool> {
    let at = signed(pos, "op position")?;
    let held: Vec<u32> = conn
        .prepare_cached("SELECT epoch FROM sync_epochs WHERE rotation_head >= ?1")?
        .query_map([at], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for epoch in held {
        match effective_base(conn, epoch)? {
            Some(base) if pos > base => {}
            _ => return Ok(true),
        }
    }
    Ok(false)
}

/// How `read_range` ended.
#[derive(Debug, PartialEq, Eq)]
pub enum RangeRead {
    /// The server has nothing more in the range: every op found in it, ascending.
    Complete(Vec<RangeNote>),
    /// The page limit came first (`scanned`: how far the read got). Nothing is kept: the caller
    /// starts again from the base.
    More { scanned: u64 },
}

/// Reads the range `(base, head]` of the server's log with `auth`, applying nothing and opening
/// nothing: each op found is noted by position and envelope hash. It ends at a page that says
/// there is no more, at the first position above `head`, or after `max_pages` pages of
/// `PULL_PAGE`. A position with nothing in it is simply not noted: the reader never waits for one
/// to fill. A page outside the pull contract is `RelayError::Protocol`; `410` and every other
/// refusal come back as their `SyncError`. An empty range (`head <= base`) reads nothing.
pub async fn read_range<R: Relay>(
    relay: &R,
    auth: &VaultAuth,
    base: u64,
    head: u64,
    max_pages: usize,
) -> SyncResult<RangeRead> {
    let mut notes = Vec::new();
    let mut after = base;
    for _ in 0..max_pages {
        if after >= head {
            return Ok(RangeRead::Complete(notes));
        }
        let page = relay.pull(auth, after, PULL_PAGE).await?;
        check_page(&page, after, PULL_PAGE)
            .map_err(|reason| RelayError::Protocol(reason.to_string()))?;
        for op in &page.ops {
            if op.seq > head {
                return Ok(RangeRead::Complete(notes));
            }
            notes.push(RangeNote {
                pos: op.seq,
                hash: envelope_hash(&op.ct),
            });
            after = op.seq;
        }
        if !page.more {
            return Ok(RangeRead::Complete(notes));
        }
    }
    if after >= head {
        return Ok(RangeRead::Complete(notes));
    }
    Ok(RangeRead::More { scanned: after })
}

/// The frozen digest of the two-note range of the tests (vault `[0x22; 16]`, epoch 4, base 10,
/// head 13, notes at 11 `[0xaa; 32]` and 13 `[0xbb; 32]`); `head`'s frozen record reuses it.
#[cfg(test)]
pub(super) const FROZEN_TWO_NOTE_DIGEST: &str =
    "0c4975dbc30e2f9866ff89c16bdd9d42330faf65f2e5e009a7b2ddd98b08e870";

#[cfg(test)]
mod tests {
    use super::*;

    use crate::services::sync::test_support::migrated;

    const VAULT: [u8; 16] = [0x22; 16];

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).expect("count")
    }

    fn with_epochs() -> Connection {
        let conn = migrated();
        state::record_epoch(&conn, 0, 0, None, 1).expect("epoch 0");
        state::record_epoch(&conn, 1, 10, None, 2).expect("epoch 1");
        conn
    }

    #[test]
    fn stored_notes_round_trip_and_a_second_store_replaces_the_first() {
        let conn = with_epochs();
        assert_eq!(base_of(&conn, 1).expect("base"), None);
        store_notes(&conn, 1, 10, &notes()).expect("store");
        assert_eq!(base_of(&conn, 1).expect("base"), Some(10));
        assert_eq!(base_of(&conn, 0).expect("other"), None);
        assert_eq!(noted(&conn, 1, 11).expect("note"), Some([0xaa; 32]));
        assert_eq!(noted(&conn, 1, 13).expect("note"), Some([0xbb; 32]));
        assert_eq!(noted(&conn, 1, 12).expect("note"), None);
        assert_eq!(noted(&conn, 0, 11).expect("other epoch"), None);
        let count_of: i64 = count(&conn, "SELECT range_count FROM sync_epochs WHERE epoch = 1");
        assert_eq!(count_of, 2);

        let fresh = [RangeNote {
            pos: 20,
            hash: [0xcc; 32],
        }];
        store_notes(&conn, 1, 15, &fresh).expect("replace");
        assert_eq!(base_of(&conn, 1).expect("base"), Some(15));
        assert_eq!(noted(&conn, 1, 11).expect("old"), None);
        assert_eq!(noted(&conn, 1, 20).expect("new"), Some([0xcc; 32]));
        assert_eq!(
            count(&conn, "SELECT range_count FROM sync_epochs WHERE epoch = 1"),
            1
        );
        store_notes(&conn, 1, 20, &[]).expect("empty range");
        assert_eq!(base_of(&conn, 1).expect("base"), Some(20));
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_range_notes"), 0);
    }

    #[test]
    fn notes_for_an_unknown_epoch_are_refused_and_leave_nothing() {
        let conn = with_epochs();
        let error = store_notes(&conn, 7, 10, &notes()).expect_err("no such epoch");
        assert!(matches!(error, AppError::Internal(_)));
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_range_notes"), 0);
    }

    #[test]
    fn a_position_above_the_integer_range_is_refused_and_keeps_the_old_notes() {
        let conn = with_epochs();
        store_notes(&conn, 1, 10, &notes()).expect("store");
        let huge = [RangeNote {
            pos: u64::MAX,
            hash: [1; 32],
        }];
        assert!(store_notes(&conn, 1, 10, &huge).is_err());
        assert_eq!(noted(&conn, 1, 11).expect("kept"), Some([0xaa; 32]));
        assert_eq!(base_of(&conn, 1).expect("base"), Some(10));
        assert!(store_notes(&conn, 1, u64::MAX, &[]).is_err());
    }

    #[test]
    fn forget_drops_one_epochs_range_only() {
        let conn = with_epochs();
        store_notes(&conn, 0, 0, &notes()).expect("store 0");
        store_notes(&conn, 1, 10, &notes()).expect("store 1");
        forget(&conn, 1).expect("forget");
        assert_eq!(base_of(&conn, 1).expect("base"), None);
        assert_eq!(noted(&conn, 1, 11).expect("note"), None);
        assert_eq!(
            count(
                &conn,
                "SELECT COUNT(*) FROM sync_epochs WHERE epoch = 1 AND range_count IS NULL"
            ),
            1
        );
        assert_eq!(base_of(&conn, 0).expect("base"), Some(0));
        assert_eq!(noted(&conn, 0, 13).expect("note"), Some([0xbb; 32]));
        forget(&conn, 9).expect("an unknown epoch is nothing to forget");
    }

    fn note_at(pos: u64, byte: u8) -> RangeNote {
        RangeNote {
            pos,
            hash: [byte; 32],
        }
    }

    #[test]
    fn a_verdict_compares_an_older_op_with_every_stored_range_that_covers_it() {
        let conn = with_epochs();
        // Epoch 1's range is not stored on this device: nothing to compare with.
        assert_eq!(
            range_verdict(&conn, 0, 5, &[1; 32]).expect("verdict"),
            RangeVerdict::NotInARange
        );
        store_notes(&conn, 1, 3, &[note_at(5, 1), note_at(8, 2)]).expect("range 1");
        let verdict = |epoch: u32, pos: u64, byte: u8| {
            range_verdict(&conn, epoch, pos, &[byte; 32]).expect("verdict")
        };
        assert_eq!(verdict(0, 5, 1), RangeVerdict::Matches);
        assert_eq!(verdict(0, 5, 9), RangeVerdict::Wrong, "another op there");
        assert_eq!(
            verdict(0, 6, 1),
            RangeVerdict::Wrong,
            "nothing was noted there"
        );
        assert_eq!(verdict(0, 3, 1), RangeVerdict::NotInARange, "at the base");
        assert_eq!(
            verdict(0, 10, 1),
            RangeVerdict::Wrong,
            "at the head, no note"
        );
        assert_eq!(
            verdict(0, 11, 1),
            RangeVerdict::NotInARange,
            "above the head"
        );
        assert_eq!(
            verdict(1, 5, 9),
            RangeVerdict::NotInARange,
            "not older than the change"
        );

        // A second change whose range overlaps: an op must match in both.
        state::record_epoch(&conn, 2, 20, None, 3).expect("epoch 2");
        store_notes(&conn, 2, 7, &[note_at(8, 2), note_at(15, 3)]).expect("range 2");
        assert_eq!(verdict(0, 8, 2), RangeVerdict::Matches);
        assert_eq!(verdict(0, 8, 1), RangeVerdict::Wrong);
        assert_eq!(
            verdict(0, 5, 1),
            RangeVerdict::Matches,
            "range 2 starts above it"
        );
        assert_eq!(
            verdict(1, 15, 3),
            RangeVerdict::Matches,
            "only range 2 covers it"
        );
        assert_eq!(
            verdict(0, 9, 1),
            RangeVerdict::Wrong,
            "range 1 noted nothing at 9"
        );
        assert_eq!(verdict(2, 8, 1), RangeVerdict::NotInARange);
    }

    #[test]
    fn a_range_that_was_forgotten_judges_nothing() {
        let conn = with_epochs();
        store_notes(&conn, 1, 3, &[note_at(5, 1)]).expect("range");
        assert_eq!(
            range_verdict(&conn, 0, 6, &[1; 32]).expect("verdict"),
            RangeVerdict::Wrong
        );
        forget(&conn, 1).expect("forget");
        assert_eq!(
            range_verdict(&conn, 0, 6, &[1; 32]).expect("verdict"),
            RangeVerdict::NotInARange
        );
    }

    /// Epochs 0, 1 (head 10) and 2 (head 20); the key change of epoch 1 was taken over by epoch 2,
    /// whose range has base 3 and notes at 5 and 8.
    fn taken_over() -> Connection {
        let conn = with_epochs();
        state::record_epoch(&conn, 2, 20, None, 3).expect("epoch 2");
        store_notes(&conn, 2, 3, &[note_at(5, 1), note_at(8, 2)]).expect("range 2");
        state::mark_taken_over(&conn, 1, 2).expect("mark");
        conn
    }

    #[test]
    fn an_old_key_op_in_a_taken_over_stretch_is_judged_by_the_takers_range() {
        let conn = taken_over();
        let verdict = |epoch: u32, pos: u64, byte: u8| {
            range_verdict(&conn, epoch, pos, &[byte; 32]).expect("verdict")
        };
        assert_eq!(verdict(0, 5, 1), RangeVerdict::Matches, "the taker's note");
        assert_eq!(verdict(0, 5, 9), RangeVerdict::Wrong, "another op there");
        assert_eq!(verdict(0, 6, 1), RangeVerdict::Wrong, "no note there");
        assert_eq!(
            verdict(0, 3, 1),
            RangeVerdict::NotInARange,
            "below the taker's base no note is asked for"
        );
        // A marked epoch with notes of its own keeps them: the mark matters only where it has none.
        store_notes(&conn, 1, 4, &[note_at(6, 7)]).expect("own range");
        assert_eq!(
            verdict(0, 6, 7),
            RangeVerdict::Wrong,
            "taker noted nothing at 6"
        );
        assert_eq!(
            verdict(0, 5, 1),
            RangeVerdict::Wrong,
            "own range noted nothing at 5"
        );
    }

    #[test]
    fn no_skipped_position_below_the_takers_base_for_a_marked_epoch() {
        let conn = taken_over();
        // Epoch 1 (head 10) has no base; the taker's is 3.
        assert!(must_follow_directly(&conn, 3).expect("below"));
        assert!(!must_follow_directly(&conn, 4).expect("above the taker's base"));
        assert!(!must_follow_directly(&conn, 10).expect("at the marked head"));
        // Without the mark the unknown base holds every position up to the head.
        let plain = with_epochs();
        assert!(must_follow_directly(&plain, 4).expect("unmarked"));
        // The taker has no base yet: unknown.
        let waiting = with_epochs();
        state::record_epoch(&waiting, 2, 20, None, 3).expect("epoch 2");
        state::mark_taken_over(&waiting, 1, 2).expect("mark");
        assert!(must_follow_directly(&waiting, 9).expect("unknown"));
        assert_eq!(effective_base(&waiting, 1).expect("base"), None);
        // The taker's base, once it has one, is the marked epoch's: a position above it is free
        // (were the mark ignored, the marked epoch's own unknown base would still hold it).
        store_notes(&waiting, 2, 3, &[]).expect("range 2");
        assert_eq!(effective_base(&waiting, 1).expect("base"), Some(3));
        assert!(!must_follow_directly(&waiting, 9).expect("above the taker's base"));
    }

    #[test]
    fn a_chain_of_marks_is_followed_to_the_first_base_and_cannot_loop() {
        let conn = with_epochs();
        state::record_epoch(&conn, 2, 20, None, 3).expect("epoch 2");
        state::record_epoch(&conn, 3, 30, None, 4).expect("epoch 3");
        state::mark_taken_over(&conn, 1, 2).expect("1 by 2");
        state::mark_taken_over(&conn, 2, 3).expect("2 by 3");
        assert_eq!(
            effective_base(&conn, 1).expect("base"),
            None,
            "none on the way"
        );
        store_notes(&conn, 3, 12, &[]).expect("range 3");
        assert_eq!(effective_base(&conn, 1).expect("base"), Some(12));
        assert_eq!(effective_base(&conn, 2).expect("base"), Some(12));
        assert_eq!(effective_base(&conn, 3).expect("base"), Some(12));
        assert!(!must_follow_directly(&conn, 13).expect("above"));
        assert!(must_follow_directly(&conn, 12).expect("at"));
        // A corrupt self-reference ends as unknown.
        let looped = with_epochs();
        state::mark_taken_over(&looped, 1, 1).expect("self");
        assert_eq!(effective_base(&looped, 1).expect("base"), None);
        state::mark_taken_over(&looped, 0, 1).expect("0 by 1");
        state::mark_taken_over(&looped, 1, 0).expect("1 by 0");
        assert_eq!(effective_base(&looped, 0).expect("base"), None);
    }

    fn notes() -> Vec<RangeNote> {
        vec![
            RangeNote {
                pos: 11,
                hash: [0xaa; 32],
            },
            RangeNote {
                pos: 13,
                hash: [0xbb; 32],
            },
        ]
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn the_range_digest_matches_the_frozen_vector() {
        let two = range_digest(&VAULT, 4, 10, 13, &notes()).expect("digest");
        let empty = range_digest(&VAULT, 4, 13, 13, &[]).expect("digest");
        assert_eq!(hex(&two), FROZEN_TWO_NOTE_DIGEST);
        assert_eq!(
            hex(&empty),
            "eb3fb1176f17d5054b36bc1a56ec7cc143283c12f9295db531502e5fa38e8a11"
        );
    }

    #[test]
    fn a_digest_changes_with_every_field_and_with_the_order_of_notes_refused() {
        let base = range_digest(&VAULT, 4, 10, 13, &notes()).expect("digest");
        let mut other = notes();
        other[1].hash[0] ^= 1;
        let mut moved = notes();
        moved[0].pos = 12;
        let variants = [
            range_digest(&[0x23; 16], 4, 10, 13, &notes()),
            range_digest(&VAULT, 5, 10, 13, &notes()),
            range_digest(&VAULT, 4, 9, 13, &notes()),
            range_digest(&VAULT, 4, 10, 14, &notes()),
            range_digest(&VAULT, 4, 10, 13, &notes()[..1]),
            range_digest(&VAULT, 4, 10, 13, &other),
            range_digest(&VAULT, 4, 10, 13, &moved),
        ];
        for (i, v) in variants.iter().enumerate() {
            assert_ne!(v.as_ref().expect("digest"), &base, "variant {i}");
        }
        let swapped = vec![notes()[1], notes()[0]];
        assert!(range_digest(&VAULT, 4, 10, 13, &swapped).is_err());
        let twice = vec![notes()[0], notes()[0]];
        assert!(range_digest(&VAULT, 4, 10, 13, &twice).is_err());
        assert!(
            range_digest(&VAULT, 4, 11, 13, &notes()).is_err(),
            "at the base"
        );
        assert!(
            range_digest(&VAULT, 4, 10, 12, &notes()).is_err(),
            "above the head"
        );
        assert!(
            range_digest(&VAULT, 4, 14, 13, &[]).is_err(),
            "inverted, empty"
        );
        assert!(
            range_digest(&VAULT, 4, 14, 13, &notes()).is_err(),
            "inverted, with notes"
        );
        assert!(
            range_digest(&VAULT, 4, 13, 13, &[]).is_ok(),
            "empty at the head"
        );
    }
}
