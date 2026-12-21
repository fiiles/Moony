//! The single `sync_state` row (spec §6.2): whether sync is on, this device's identity and the
//! engine's bookkeeping, and turning sync on and off on this device.

use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};

use super::capture;
use super::hlc::DeviceId;
use super::in_savepoint;
use super::registry::keys::{barrier_number, schema_number};
use crate::error::{AppError, Result};
use crate::services::categorization::packs;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncState {
    pub enabled: bool,
    pub device: DeviceId,
    pub next_seq: u64,
    pub last_hash: Option<[u8; 32]>,
    pub cursor: u64,
    pub snapshot_hlc: u64,
    pub barrier: u32,
    pub schema_seen: u32,
    pub barrier_seq: Option<u64>,
    /// The newest relay sequence at which this device skipped an envelope written below its
    /// barrier (migration 031); `None` when nothing is missed.
    pub missed_below_barrier: Option<u64>,
}

/// The engine's own bookkeeping on the `sync_state` row (migration 030), apart from the chain
/// and cursor fields of [`SyncState`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineMarks {
    pub marker_barrier: u32,
    pub capture_broken_at: Option<i64>,
    pub vault_gone_at: Option<i64>,
    pub pulled_bytes: u64,
    pub pulled_bytes_base: u64,
    pub snapshot_uploaded_at: Option<i64>,
    /// When this device last found its snapshot too large to upload (migration 032).
    pub snapshot_too_large_at: Option<i64>,
    pub binding_written: bool,
    pub last_success_at: Option<i64>,
    /// When a round last succeeded with nothing left to send (migration 039).
    pub last_complete_at: Option<i64>,
    pub last_error: Option<String>,
    /// The barrier of the newest snapshot this device uploaded or restored, or the barrier it
    /// started syncing at (migration 033). Below `SyncState::barrier`: the device crossed a
    /// barrier and owes the vault a snapshot at it (ruling T8-2, `needs_forced_snapshot`).
    pub snapshot_barrier: u32,
}

type RawState = (
    bool,
    Vec<u8>,
    i64,
    Option<Vec<u8>>,
    i64,
    i64,
    i64,
    i64,
    Option<i64>,
    Option<i64>,
);

/// The row, or `None` for a profile that never turned sync on. One `SELECT` (G5).
pub fn load(conn: &Connection) -> Result<Option<SyncState>> {
    let raw: Option<RawState> = conn
        .query_row(
            "SELECT enabled, device_id, next_seq, last_hash, cursor, snapshot_hlc, barrier, schema_seen, barrier_seq, \
               missed_below_barrier \
             FROM sync_state WHERE id = 1",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                ))
            },
        )
        .optional()?;
    let Some((
        enabled,
        device,
        next_seq,
        last_hash,
        cursor,
        snapshot_hlc,
        barrier,
        schema_seen,
        barrier_seq,
        missed_below_barrier,
    )) = raw
    else {
        return Ok(None);
    };
    let device: [u8; 16] = device
        .try_into()
        .map_err(|_| AppError::Internal("sync_state.device_id is not 16 bytes".into()))?;
    let last_hash = last_hash
        .map(|h| {
            <[u8; 32]>::try_from(h)
                .map_err(|_| AppError::Internal("sync_state.last_hash is not 32 bytes".into()))
        })
        .transpose()?;
    Ok(Some(SyncState {
        enabled,
        device: DeviceId(device),
        next_seq: unsigned(next_seq, "next_seq")?,
        last_hash,
        cursor: unsigned(cursor, "cursor")?,
        snapshot_hlc: unsigned(snapshot_hlc, "snapshot_hlc")?,
        barrier: unsigned(barrier, "barrier")?,
        schema_seen: unsigned(schema_seen, "schema_seen")?,
        barrier_seq: barrier_seq
            .map(|v| unsigned(v, "barrier_seq"))
            .transpose()?,
        missed_below_barrier: missed_below_barrier
            .map(|v| unsigned(v, "missed_below_barrier"))
            .transpose()?,
    }))
}

/// Whether sync is on for this profile, a row that exists but does not load (a damaged
/// `device_id` or `last_hash`) counting as on: it may be an enabled profile's. `sync::on_open`
/// guards such a profile, so the ways out of it (turning sync off, deleting the synced data, the
/// profile state a build without sync reads) must see it as on too (final review B, minor 1).
pub fn on_or_unreadable(conn: &Connection) -> Result<bool> {
    match load(conn) {
        Ok(sync) => Ok(sync.is_some_and(|s| s.enabled)),
        Err(_) => Ok(conn.query_row("SELECT EXISTS (SELECT 1 FROM sync_state)", [], |r| r.get(0))?),
    }
}

fn unsigned<T: TryFrom<i64>>(value: i64, column: &str) -> Result<T> {
    T::try_from(value)
        .map_err(|_| AppError::Internal(format!("sync_state.{column} is out of range: {value}")))
}

/// Creates the row (enabled, this device, today's schema and barrier) or, when it exists, turns it
/// on for `device`. Never touches the cursor, the snapshot columns, `next_seq` or `last_hash` (E3).
/// A disabled row (an account saved before setup) has crossed no barrier while it was off
/// (`open_capture` skips it), so turning it on raises its barrier to this build's; an enabled row
/// keeps its own, which `chain::cross_barrier` raises at the next open.
pub fn ensure_row(conn: &Connection, device: DeviceId) -> Result<()> {
    conn.execute(
        "INSERT INTO sync_state (id, enabled, device_id, schema_seen, barrier) VALUES (1, 1, ?1, ?2, ?3) \
         ON CONFLICT(id) DO UPDATE SET enabled = 1, device_id = excluded.device_id, \
           barrier = CASE WHEN enabled = 0 THEN MAX(barrier, excluded.barrier) ELSE barrier END",
        params![device.0.to_vec(), schema_number(), barrier_number()],
    )?;
    Ok(())
}

/// Turns sync on for the first device of a vault, in the order of ruling R4: the row, then capture
/// on this connection, then the effective rule-pack keys, so those two keys are clocked and queued.
/// A device that starts at its barrier needs no barrier marker, so its barrier counts as marked
/// (`note_starting_barrier`). Binding a vault (`keys::save_credentials`) before or after leaves
/// the same mark. Setup goes through `binding::enable`, which clears a stale restore marker first.
pub fn enable(conn: &Connection, device: DeviceId) -> Result<()> {
    in_savepoint(conn, "sync_enable", || {
        ensure_row(conn, device)?;
        capture::install(conn, device)?;
        packs::persist_effective(conn)?;
        note_starting_barrier(conn)?;
        // The first device of a vault starts at epoch 0, at relay position 0 (phase 5 §6.1).
        record_epoch(conn, 0, 0, None, 0).map(|_| ())
    })
}

/// What `record_epoch` found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EpochRecord {
    /// A new row.
    Added,
    /// The epoch was recorded with this head already.
    Same,
    /// The epoch is recorded with another head: nothing changed.
    Differs,
}

/// The relay position at which each key epoch started (`sync_epochs`, phase 5 §6.1): epoch 0 at 0,
/// epoch n+1 at the head the relay answered when the token rotated. An epoch with no row has no
/// known head.
pub fn epochs(conn: &Connection) -> Result<BTreeMap<u32, u64>> {
    let mut stmt = conn.prepare_cached("SELECT epoch, rotation_head FROM sync_epochs")?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut heads = BTreeMap::new();
    for (epoch, head) in rows {
        heads.insert(
            unsigned(epoch, "sync_epochs.epoch")?,
            unsigned(head, "sync_epochs.rotation_head")?,
        );
    }
    Ok(heads)
}

/// Records where `epoch` started. A recorded epoch is never changed: the same head is `Same`, another
/// one `Differs` (the caller decides whether that stops what it is doing). `by` is the device that
/// made the key change, when known; `now` the time this device adopted it.
pub fn record_epoch(
    conn: &Connection,
    epoch: u32,
    head: u64,
    by: Option<DeviceId>,
    now: i64,
) -> Result<EpochRecord> {
    let added = conn.execute(
        "INSERT INTO sync_epochs (epoch, rotation_head, adopted_at, by_device) \
         VALUES (?1, ?2, ?3, ?4) ON CONFLICT(epoch) DO NOTHING",
        params![
            epoch,
            signed(head, "rotation_head")?,
            now,
            by.map(|d| d.to_hex())
        ],
    )?;
    if added > 0 {
        return Ok(EpochRecord::Added);
    }
    let held: i64 = conn.query_row(
        "SELECT rotation_head FROM sync_epochs WHERE epoch = ?1",
        [epoch],
        |r| r.get(0),
    )?;
    Ok(if held == signed(head, "rotation_head")? {
        EpochRecord::Same
    } else {
        EpochRecord::Differs
    })
}

/// The device that made the key change starting `epoch`, when `sync_epochs` knows it (`None` for
/// an epoch recorded from a pairing holder's heads or a snapshot's key list, which carry none).
pub fn epoch_signer(conn: &Connection, epoch: u32) -> Result<Option<DeviceId>> {
    let by: Option<Option<String>> = conn
        .query_row(
            "SELECT by_device FROM sync_epochs WHERE epoch = ?1",
            [epoch],
            |r| r.get(0),
        )
        .optional()?;
    Ok(by.flatten().and_then(|hex| DeviceId::from_hex(&hex).ok()))
}

/// Records `by` as the maker of the key change starting `epoch`, where none is recorded yet (a
/// recorded one is never changed).
pub fn set_epoch_signer(conn: &Connection, epoch: u32, by: DeviceId) -> Result<()> {
    conn.execute(
        "UPDATE sync_epochs SET by_device = ?2 WHERE epoch = ?1 AND by_device IS NULL",
        params![epoch, by.to_hex()],
    )?;
    Ok(())
}

/// Marks the key change starting `epoch` as taken over by the one starting `by` (spec
/// 2026-11-21-sync-key-change-takeover-design §2.4). The mark lives in the epoch's `sync_epochs`
/// row and goes with it; an epoch with no row has nothing to mark and is left alone.
pub fn mark_taken_over(conn: &Connection, epoch: u32, by: u32) -> Result<()> {
    conn.execute(
        "UPDATE sync_epochs SET taken_over_by = ?2 WHERE epoch = ?1",
        params![epoch, by],
    )?;
    Ok(())
}

/// The epoch whose key change took over the one starting `epoch`, `None` while it was not taken
/// over (or the epoch has no row).
pub fn taken_over_by(conn: &Connection, epoch: u32) -> Result<Option<u32>> {
    let by: Option<Option<i64>> = conn
        .query_row(
            "SELECT taken_over_by FROM sync_epochs WHERE epoch = ?1",
            [epoch],
            |r| r.get(0),
        )
        .optional()?;
    by.flatten()
        .map(|by| unsigned(by, "sync_epochs.taken_over_by"))
        .transpose()
}

/// A device that starts syncing at its barrier (turned on, or joined from a snapshot) has nothing
/// to mark for it: its barrier counts as marked (`marker_barrier`), so the push seals no empty
/// marker, and as snapshotted (`snapshot_barrier`), so no forced upload follows. Only a device
/// that crosses a barrier later needs either.
pub fn note_starting_barrier(conn: &Connection) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET marker_barrier = MAX(marker_barrier, barrier), \
           snapshot_barrier = MAX(snapshot_barrier, barrier) WHERE id = 1",
        [],
    )?;
    Ok(())
}

/// Turns sync off on this device (§11.6, local part): capture goes, and so does every sync row
/// (the held gaps' Local keys, the trust store and the key epochs included; the `sync_state` row
/// goes whole, with its signing key and any pending key change). Local data stays.
pub fn disable(conn: &Connection) -> Result<()> {
    in_savepoint(conn, "sync_disable", || {
        capture::uninstall(conn)?;
        conn.execute_batch(
            "DELETE FROM sync_state; DELETE FROM sync_clock; DELETE FROM sync_outbox; \
             DELETE FROM sync_heads; DELETE FROM sync_own_log; DELETE FROM sync_unsent; \
             DELETE FROM sync_typed; DELETE FROM sync_blobs; DELETE FROM sync_held_blobs; \
             DELETE FROM sync_trust; DELETE FROM sync_epochs; DELETE FROM sync_trust_seen; \
             DELETE FROM sync_tickets; DELETE FROM sync_range_notes; DELETE FROM sync_seen_ops;",
        )?;
        clear_vault_went_back(conn)?;
        clear_skipped_miss(conn)?;
        clear_overrun_taint(conn)?;
        for key in [
            KEY_CHANGE_NOTICE_KEY,
            UNVERIFIED_EPOCHS_KEY,
            KEY_CHANGE_OVERRUN_KEY,
            REMOVAL_NOT_DONE_KEY,
            KIT_READ_SEEN_KEY,
            AFTER_KIT_JOIN_KEY,
            KIT_EPOCH_FLOOR_KEY,
            super::identity::trust::NEW_DEVICES_KEY,
            super::storage_notice::STORAGE_FULL_KEY,
            super::access_notice::ACCESS_ENDED_KEY,
        ]
        .into_iter()
        .chain(REVIEW_KEYS)
        {
            conn.execute("DELETE FROM app_config WHERE key = ?1", [key])?;
        }
        super::binding::forget_failed_starts(conn)?;
        super::chain::gaps::forget_all(conn)
    })
}

/// Records that this build opened the profile (its schema number), for the barrier logic (§14)
/// and the unlock sweep. The mark never goes down: a mark left by a newer build stays, so going
/// back to that build sweeps no migration it has already seen and crosses no barrier again
/// (`chain::cross_barrier` only compares the mark with this build's barrier).
pub fn note_schema_seen(conn: &Connection) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET schema_seen = MAX(schema_seen, ?1) WHERE id = 1",
        [schema_number()],
    )?;
    Ok(())
}

pub fn record_error(conn: &Connection, message: &str) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET last_error = ?1, last_error_at = unixepoch() WHERE id = 1",
        [message],
    )?;
    Ok(())
}

/// The engine's marks, or `None` for a profile that never turned sync on.
pub fn marks(conn: &Connection) -> Result<Option<EngineMarks>> {
    #[allow(clippy::type_complexity)]
    let raw: Option<(
        i64,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
        Option<i64>,
        Option<i64>,
        bool,
        Option<i64>,
        Option<i64>,
        Option<String>,
        i64,
    )> = conn
        .query_row(
            "SELECT marker_barrier, capture_broken_at, vault_gone_at, pulled_bytes, \
                    pulled_bytes_base, snapshot_uploaded_at, snapshot_too_large_at, \
                    binding_written, last_success_at, last_complete_at, last_error, \
                    snapshot_barrier \
             FROM sync_state WHERE id = 1",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                ))
            },
        )
        .optional()?;
    raw.map(
        |(
            marker_barrier,
            capture_broken_at,
            vault_gone_at,
            pulled_bytes,
            pulled_bytes_base,
            snapshot_uploaded_at,
            snapshot_too_large_at,
            binding_written,
            last_success_at,
            last_complete_at,
            last_error,
            snapshot_barrier,
        )| {
            Ok(EngineMarks {
                marker_barrier: unsigned(marker_barrier, "marker_barrier")?,
                capture_broken_at,
                vault_gone_at,
                pulled_bytes: unsigned(pulled_bytes, "pulled_bytes")?,
                pulled_bytes_base: unsigned(pulled_bytes_base, "pulled_bytes_base")?,
                snapshot_uploaded_at,
                snapshot_too_large_at,
                binding_written,
                last_success_at,
                last_complete_at,
                last_error,
                snapshot_barrier: unsigned(snapshot_barrier, "snapshot_barrier")?,
            })
        },
    )
    .transpose()
}

fn signed(value: u64, column: &str) -> Result<i64> {
    i64::try_from(value)
        .map_err(|_| AppError::Internal(format!("sync_state.{column} is out of range: {value}")))
}

/// Records that change capture could not be installed at `at` (the profile opens without it).
pub fn mark_capture_broken(conn: &Connection, at: i64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET capture_broken_at = ?1 WHERE id = 1",
        [at],
    )?;
    Ok(())
}

pub fn clear_capture_broken(conn: &Connection) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET capture_broken_at = NULL WHERE id = 1",
        [],
    )?;
    Ok(())
}

/// Sets or clears the pause for a vault the relay no longer knows.
pub fn set_vault_gone(conn: &Connection, at: Option<i64>) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET vault_gone_at = ?1 WHERE id = 1",
        [at],
    )?;
    Ok(())
}

/// Advances the pull cursor. Never lowers it.
pub fn set_cursor(conn: &Connection, cursor: u64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET cursor = MAX(cursor, ?1) WHERE id = 1",
        [signed(cursor, "cursor")?],
    )?;
    // The cursor covers the ops handled at or below it: their notes go (rule 9a).
    super::engine::seen::forget_through(conn, cursor)?;
    Ok(())
}

/// Notes the position of a snapshot just restored by a merge (`sync_state.restored_seq`, part of
/// the device's place and of its watermark, `engine::seen`). Raises it, never lowers it.
pub fn set_restored_seq(conn: &Connection, seq: u64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET restored_seq = MAX(COALESCE(restored_seq, 0), ?1) WHERE id = 1",
        [signed(seq, "restored_seq")?],
    )?;
    Ok(())
}

/// A replace puts the device at the snapshot's position, whatever it was before: sets
/// `restored_seq` to exactly `seq` (it can lower it).
pub fn reset_restored_seq(conn: &Connection, seq: u64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET restored_seq = ?1 WHERE id = 1",
        [signed(seq, "restored_seq")?],
    )?;
    Ok(())
}

pub fn add_pulled_bytes(conn: &Connection, bytes: u64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET pulled_bytes = pulled_bytes + ?1 WHERE id = 1",
        [signed(bytes, "pulled_bytes")?],
    )?;
    Ok(())
}

/// The vault's newest snapshot is at `vault_snapshot_seq`: when that differs from the base the
/// pulled bytes are counted from, count from it anew.
pub fn rebase_pulled_bytes(conn: &Connection, vault_snapshot_seq: u64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET pulled_bytes_base = ?1, pulled_bytes = 0 \
         WHERE id = 1 AND pulled_bytes_base <> ?1",
        [signed(vault_snapshot_seq, "pulled_bytes_base")?],
    )?;
    Ok(())
}

pub fn set_barrier_seq(conn: &Connection, seq: Option<u64>) -> Result<()> {
    let seq = seq.map(|s| signed(s, "barrier_seq")).transpose()?;
    conn.execute("UPDATE sync_state SET barrier_seq = ?1 WHERE id = 1", [seq])?;
    Ok(())
}

/// This device skipped an envelope written below its barrier at relay sequence `position`
/// (ruling T8-2); the newest such position is kept.
pub fn note_missed_below_barrier(conn: &Connection, position: u64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET missed_below_barrier = MAX(COALESCE(missed_below_barrier, 0), ?1) \
         WHERE id = 1",
        [signed(position, "missed_below_barrier")?],
    )?;
    Ok(())
}

/// A snapshot that covers every skipped below-barrier envelope was restored.
pub fn clear_missed_below_barrier(conn: &Connection) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET missed_below_barrier = NULL WHERE id = 1",
        [],
    )?;
    Ok(())
}

/// A marker was sealed at `barrier`; the flag never goes back.
pub fn note_sealed_at_barrier(conn: &Connection, barrier: u32) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET marker_barrier = MAX(marker_barrier, ?1) WHERE id = 1",
        [barrier],
    )?;
    Ok(())
}

/// This device uploaded a snapshot covering relay sequence `seq` and clocks up to `max_hlc`; a
/// snapshot found too large earlier no longer holds uploads back.
pub fn record_snapshot_uploaded(conn: &Connection, seq: u64, max_hlc: u64, at: i64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET snapshot_seq = MAX(COALESCE(snapshot_seq, 0), ?1), \
           snapshot_hlc = MAX(snapshot_hlc, ?2), snapshot_uploaded_at = ?3, \
           snapshot_too_large_at = NULL, pulled_bytes = 0, pulled_bytes_base = ?1, \
           snapshot_barrier = MAX(snapshot_barrier, barrier), snapshot_epoch_due = 0 \
         WHERE id = 1",
        params![
            signed(seq, "snapshot_seq")?,
            signed(max_hlc, "snapshot_hlc")?,
            at
        ],
    )?;
    Ok(())
}

/// The newest snapshot sequence this device uploaded or restored (`snapshot_seq`), if any.
pub fn snapshot_seq(conn: &Connection) -> Result<Option<u64>> {
    let seq: Option<Option<i64>> = conn
        .query_row(
            "SELECT snapshot_seq FROM sync_state WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    Ok(seq.flatten().and_then(|seq| u64::try_from(seq).ok()))
}

/// The vault already holds a newer snapshot than the one this device offered at its barrier
/// (`409 snapshot_outdated`): the forced upload after a crossing is done (`snapshot_barrier`), and
/// so is the debt of a snapshot under the new key (`snapshot_epoch_due`), since the vault holds
/// one at least as new as this device's own.
pub fn note_snapshot_barrier(conn: &Connection) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET snapshot_barrier = MAX(snapshot_barrier, barrier), \
           snapshot_epoch_due = 0 WHERE id = 1",
        [],
    )?;
    Ok(())
}

/// Whether this device owes the vault a snapshot under the new key (`snapshot_epoch_due`, rule 10
/// of spec 2026-11-20-sync-audit-2-fixes-design §2.3): every device that verified a key change
/// owes one, not only the remover, until the vault holds a snapshot above that change's head. Its
/// next clean round forces an upload, as after a barrier crossing. An upload clears it
/// (`record_snapshot_uploaded`); so does the vault's info showing a snapshot above the head
/// (`clear_snapshot_owed_if_covered`: the old token cannot upload one, so such a snapshot is
/// sealed under the new key or a later one) and a `409` on the forced upload
/// (`note_snapshot_barrier`). A device holding a key-change overrun owes none (`overrun_tainted`).
pub fn snapshot_epoch_owed(conn: &Connection) -> Result<bool> {
    // A device holding a key-change overrun owes no snapshot (`overrun_tainted`).
    if overrun_tainted(conn)? {
        return Ok(false);
    }
    let due: Option<i64> = conn
        .query_row(
            "SELECT snapshot_epoch_due FROM sync_state WHERE id = 1 AND enabled = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    Ok(due.is_some_and(|epoch| epoch > 0))
}

/// This device holds a verified head for key epoch `epoch` (rule 10, "so that an honest refusal
/// ends"): the vault owes a snapshot under the new key, and every device that verified the key
/// change owes it, not only the remover. Sets `snapshot_epoch_due` to the newest such epoch
/// (`MAX`), unless a snapshot this device uploaded or restored already lies above that head. The
/// vault's own snapshot is looked at with the next info (`clear_snapshot_owed_if_covered`).
pub fn owe_snapshot(conn: &Connection, epoch: u32) -> Result<()> {
    // A device holding a key-change overrun never counts as owing the snapshot.
    if overrun_tainted(conn)? {
        return Ok(());
    }
    let Some(head) = epochs(conn)?.get(&epoch).copied() else {
        return Ok(());
    };
    if snapshot_seq(conn)?.is_some_and(|own| own > head) {
        return Ok(());
    }
    conn.execute(
        "UPDATE sync_state SET snapshot_epoch_due = MAX(snapshot_epoch_due, ?1) WHERE id = 1",
        [epoch],
    )?;
    Ok(())
}

/// The vault's info says its newest snapshot is at `vault_snapshot`: when that lies above the head
/// of the epoch this device owes a snapshot for (`owe_snapshot`), someone uploaded it and nothing
/// is owed any more.
pub fn clear_snapshot_owed_if_covered(
    conn: &Connection,
    vault_snapshot: Option<u64>,
) -> Result<()> {
    let due: Option<i64> = conn
        .query_row(
            "SELECT snapshot_epoch_due FROM sync_state WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let Some(epoch) = due.filter(|epoch| *epoch > 0) else {
        return Ok(());
    };
    let Some(head) = u32::try_from(epoch)
        .ok()
        .and_then(|epoch| epochs(conn).map(|all| all.get(&epoch).copied()).transpose())
    else {
        return Ok(());
    };
    let head = head?;
    if vault_snapshot.is_some_and(|seq| seq > head) {
        conn.execute(
            "UPDATE sync_state SET snapshot_epoch_due = 0 WHERE id = 1",
            [],
        )?;
    }
    Ok(())
}

/// The newest relay rotation whose key change this device has dealt with (`rekey_seen`): adopted,
/// made itself, or passed over because it already held that key.
pub fn rekey_seen(conn: &Connection) -> Result<u32> {
    let seen: Option<i64> = conn
        .query_row("SELECT rekey_seen FROM sync_state WHERE id = 1", [], |r| {
            r.get(0)
        })
        .optional()?;
    unsigned(seen.unwrap_or(0), "rekey_seen")
}

/// Raises `rekey_seen` to `rotation` (never lowers it).
pub fn note_rekey_seen(conn: &Connection, rotation: u32) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET rekey_seen = MAX(rekey_seen, ?1) WHERE id = 1",
        [rotation],
    )?;
    Ok(())
}

/// The Local `app_config` key holding the notice of the newest key change another device made
/// (phase 5 §7.3, `rekey::KeyChangeNotice`): kept until the person dismisses it; turning sync off
/// clears it.
pub const KEY_CHANGE_NOTICE_KEY: &str = "sync.key_change_notice";
/// The Local `app_config` key holding the newest Recovery Kit read the person already knows of
/// (unix seconds): "Vím o tom" on the `kitUsed` notice (revision §2.8,
/// `engine::status::kit_used`).
pub const KIT_READ_SEEN_KEY: &str = "sync.kit_read_seen";

/// The Local `app_config` key holding why sync went off on this device: another device removed
/// it (phase 5 §7.4, `rekey::RemovedNotice`). Unlike every other sync key it survives turning
/// sync off; the person's dismissal clears it, and so does a join (As built R-116).
pub const REMOVED_NOTICE_KEY: &str = "sync.removed_notice";

/// The Local `app_config` key holding the key epochs whose head this device has not verified yet:
/// adopted from another device's change, its own change not signed yet, or held without a bundle
/// (`rekey::head`). Cleared with `sync_epochs`.
pub const UNVERIFIED_EPOCHS_KEY: &str = "sync.epochs_unverified";

/// The Local `app_config` key of a Recovery Kit joiner's push hold (revision §2.6 step 7,
/// `join::AfterKitJoin`): while it exists, rounds pull and push nothing. Only the person lifts it
/// (`join::lift_kit_join_hold`); turning sync off and a join's replace clear it.
pub const AFTER_KIT_JOIN_KEY: &str = "sync.after_kit_join";

/// The Local `app_config` key of a Kit joiner's bound on its newest epoch when the snapshot it
/// restored was sealed under that epoch without naming its head (revision §2.6 step 5,
/// `KitEpochFloor`). Cleared with `sync_epochs`.
pub const KIT_EPOCH_FLOOR_KEY: &str = "sync.kit_epoch_floor";

/// A Kit joiner restored a snapshot at relay position `after` sealed under `epoch`, whose head it
/// does not know: that epoch began at or before `after`, so an op past `after` sealed under an
/// older epoch breaks the epoch rule (`engine::pull::epoch_fits_position`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KitEpochFloor {
    #[serde(rename = "epoch")]
    pub epoch: u32,
    #[serde(rename = "after")]
    pub after: u64,
}

/// The Kit joiner's epoch bound, if any (a value that does not read is none).
pub fn kit_epoch_floor(conn: &Connection) -> Result<Option<KitEpochFloor>> {
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [KIT_EPOCH_FLOOR_KEY],
            |r| r.get(0),
        )
        .optional()?;
    Ok(value.and_then(|v| serde_json::from_str(&v).ok()))
}

pub(crate) fn set_kit_epoch_floor(conn: &Connection, floor: KitEpochFloor) -> Result<()> {
    let json = serde_json::to_string(&floor)
        .map_err(|e| AppError::Internal(format!("sync: the Kit epoch bound: {e}")))?;
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![KIT_EPOCH_FLOOR_KEY, json],
    )?;
    Ok(())
}

/// The Local `app_config` key holding the notice that this device applied changes past a key
/// change the server hid from it (`rekey::KeyChangeOverrun`). Turning sync off clears it.
pub const KEY_CHANGE_OVERRUN_KEY: &str = "sync.key_change_overrun";

/// The Local `app_config` key of the persistent mark behind a key-change overrun: this device
/// applied changes past a key change the server hid from it, so its profile may hold what the
/// removed device wrote. Unlike the notice (`KEY_CHANGE_OVERRUN_KEY`) the person's dismissal does
/// not clear it; only a replace of the profile (`reset_engine_marks`) and turning sync off do.
const OVERRUN_TAINT_KEY: &str = "sync.overrun_taint";

/// This device holds a key-change overrun (written with the notice, `rekey::write_key_change_overrun`).
pub(crate) fn note_overrun_taint(conn: &Connection) -> Result<()> {
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, '1') ON CONFLICT(key) DO NOTHING",
        [OVERRUN_TAINT_KEY],
    )?;
    Ok(())
}

/// Whether this device holds a key-change overrun that no replace of the profile lifted yet. While
/// it does, it uploads no snapshot (`engine::snapshots::ready_to_dump`) and does not count as
/// owing the one under the new key (`owe_snapshot`), so what the removed device wrote cannot
/// travel on in the vault's newest snapshot.
pub fn overrun_tainted(conn: &Connection) -> Result<bool> {
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [OVERRUN_TAINT_KEY],
            |row| row.get(0),
        )
        .optional()?;
    Ok(value.is_some())
}

fn clear_overrun_taint(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM app_config WHERE key = ?1", [OVERRUN_TAINT_KEY])?;
    Ok(())
}

/// The Local `app_config` key holding the notice that a removal the person confirmed was not
/// done (`rekey::RemovalNotDone`). Turning sync off clears it.
pub const REMOVAL_NOT_DONE_KEY: &str = "sync.removal_not_done";

/// The Local `app_config` key saying this device's own key change cannot complete here (review of
/// Task 17, I2): the sync server took it, but the commit failed for good, or its bundle is no
/// longer listed. The pending change is wiped; every round stops with `keyChangeUnverified`
/// ("Připojit znovu") until sync is turned off. Value: the unix time it gave up.
pub const KEY_CHANGE_STUCK_KEY: &str = "sync.key_change_stuck";

/// The Local `app_config` key holding who made the key change this device could not verify
/// (`{"by": "<name>"}`; revision §6.4, `SyncStatus::rejoin_by`): written when a pickup meets a key
/// change signed by a device that may not speak here, cleared by the next key change this device
/// adopts, by turning sync off and by a join's replace.
pub const KEY_CHANGE_UNVERIFIED_KEY: &str = "sync.key_change_unverified";

/// The Local `app_config` key counting database failures of the commit of a key change the sync
/// server took (`rekey::rotate`): three in a row give up (`KEY_CHANGE_STUCK_KEY`).
pub const KEY_CHANGE_COMMIT_FAILURES_KEY: &str = "sync.key_change_commit_failures";

/// The Local `app_config` key holding whether the sync server, when this device last read the
/// vault's info, held a Recovery Kit for the vault (`"1"` / `"0"`; review of Task 17, M1): a
/// removal on a device that has none it can seal to then makes a new one (`ReplacesKit::Missing`).
pub const SERVER_KIT_KEY: &str = "sync.server_kit";

/// The Local `app_config` key saying a trust-store refresh failed and is owed (review of Tasks
/// 20–21, finding 2): every round starts with one until it succeeds.
pub const TRUST_REFRESH_OWED_KEY: &str = "sync.trust_refresh_owed";

/// The Local `app_config` key holding when this device last made an automatic takeover of a key
/// change (`rekey::rotate::take_over_if_due`, unix seconds, written with its commit): no second
/// one within `rotate::TAKEOVER_MIN_GAP_SECS`.
pub const LAST_TAKEOVER_KEY: &str = "sync.last_takeover";

/// The Local `app_config` key holding when an automatic takeover was last tried here and did not
/// happen (unix seconds): the next try is `rotate::TAKEOVER_RETRY_SECS` later.
pub const TAKEOVER_TRIED_KEY: &str = "sync.takeover_tried";

/// The Local `app_config` key holding what this device knows of the head records it signed
/// (`rekey::head::OwnRecord`): for each, the key under which the sync server took it, once it
/// has. A takeover that names a key change whose record the server held in time is refused
/// (`head::withheld_own_record`, ADR 0042).
pub const OWN_RECORDS_KEY: &str = "sync.own_records";

/// The Local `app_config` key holding the former devices the person took off this device's list
/// ("Odstranit ze seznamu", `devices::hide_former_devices`): a JSON array of device IDs (hex).
/// Only the list leaves them out; their rows and trust entries stay, so whatever they send later
/// is still refused (ADR 0032). Not in `APP_CONFIG_SYNCED_KEYS`: each device keeps its own.
pub const HIDDEN_DEVICES_KEY: &str = "sync.hidden_devices";

/// The Local keys every turn-off and every join's replace clear besides those listed before
/// them (review of Tasks 17–21; the hidden former devices since 2026-11-17; the two times of the
/// automatic takeover and the notes of this device's own head records since 2026-12-21).
pub const REVIEW_KEYS: [&str; 10] = [
    LAST_TAKEOVER_KEY,
    TAKEOVER_TRIED_KEY,
    OWN_RECORDS_KEY,
    KEY_CHANGE_UNVERIFIED_KEY,
    KEY_CHANGE_STUCK_KEY,
    KEY_CHANGE_COMMIT_FAILURES_KEY,
    SERVER_KIT_KEY,
    TRUST_REFRESH_OWED_KEY,
    PASS_WAITS_KEY,
    HIDDEN_DEVICES_KEY,
];

/// The Local `app_config` key of the daily pass's wait for a key pickup (`pass_waits`):
/// `"<rotation>:<since>"`.
pub const PASS_WAITS_KEY: &str = "sync.pass_waits";

/// How long the daily pass waits, per rotation the server claims, for its pickup.
pub const PASS_WAIT_SECS: i64 = 86_400;

/// Whether the daily pass of documents and photos waits now (review of Tasks 20–21, minor 8):
/// `pending` is the rotation the vault's info claims above `rekey_seen`, if any. The first time a
/// rotation is claimed the wait starts; it lasts `PASS_WAIT_SECS`, after which the pass runs
/// although the same rotation is still claimed (the info is the server's word). No claim clears
/// the wait.
pub fn pass_waits(conn: &Connection, pending: Option<u32>, now: i64) -> Result<bool> {
    let Some(rotation) = pending else {
        set_config_text(conn, PASS_WAITS_KEY, None)?;
        return Ok(false);
    };
    let started = config_text(conn, PASS_WAITS_KEY)?.and_then(|value| {
        let (claimed, since) = value.split_once(':')?;
        (claimed.parse::<u32>().ok()? == rotation).then(|| since.parse::<i64>().ok())?
    });
    match started {
        Some(since) => Ok(now - since < PASS_WAIT_SECS),
        None => {
            set_config_text(conn, PASS_WAITS_KEY, Some(&format!("{rotation}:{now}")))?;
            Ok(true)
        }
    }
}

/// The text value of a Local `app_config` key, if any.
pub fn config_text(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM app_config WHERE key = ?1", [key], |r| {
            r.get(0)
        })
        .optional()?)
}

/// Sets (`Some`) or clears (`None`) a Local `app_config` key.
pub fn set_config_text(conn: &Connection, key: &str, value: Option<&str>) -> Result<()> {
    match value {
        Some(value) => conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?,
        None => conn.execute("DELETE FROM app_config WHERE key = ?1", [key])?,
    };
    Ok(())
}

/// Whether this device crossed a barrier and has not yet uploaded (or restored, or found newer
/// on the relay) a snapshot at it: its next clean round forces an upload (ruling T8-2), which
/// still waits for `chain::may_upload_snapshot`.
pub fn needs_forced_snapshot(sync: &SyncState, marks: &EngineMarks) -> bool {
    sync.enabled && sync.barrier > marks.snapshot_barrier
}

/// This device found its snapshot too large to upload at `at` (its own limit or the relay's).
pub fn record_snapshot_too_large(conn: &Connection, at: i64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET snapshot_too_large_at = ?1 WHERE id = 1",
        [at],
    )?;
    Ok(())
}

/// A sync round finished: stamp the time and forget the last error.
pub fn record_success(conn: &Connection, at: i64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET last_success_at = ?1, last_error = NULL WHERE id = 1",
        [at],
    )?;
    Ok(())
}

/// A round succeeded and left nothing to send: stamp the time. Overwrites (never `MAX`), so a
/// clock that was ahead is healed by the next complete round.
pub fn record_complete(conn: &Connection, at: i64) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET last_complete_at = ?1 WHERE id = 1",
        [at],
    )?;
    Ok(())
}

pub fn set_binding_written(conn: &Connection, written: bool) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET binding_written = ?1 WHERE id = 1",
        [written],
    )?;
    Ok(())
}

/// Starts this device's own hash chain over: the next message is sequence 1 and the log of what
/// it wrote and what is waiting to be sent is emptied.
pub fn reset_chain(conn: &Connection) -> Result<()> {
    in_savepoint(conn, "sync_reset_chain", || {
        conn.execute(
            "UPDATE sync_state SET next_seq = 1, last_hash = NULL WHERE id = 1",
            [],
        )?;
        conn.execute_batch("DELETE FROM sync_own_log; DELETE FROM sync_unsent;")?;
        Ok(())
    })
}

/// The Local `app_config` key (never synced, never captured) holding when this device first saw
/// the sync server's head below its place: a server that went back, e.g. restored from an older
/// backup (`note_vault_went_back`).
const VAULT_WENT_BACK_KEY: &str = "sync.vault_went_back_at";

/// The sync server went back below this device's place (a pull page's head below it): noted at
/// `at` (unix seconds), the first time kept. Sticky: no round, successful or not, clears it; only a
/// completed replace (`reset_engine_marks`) and turning sync off (`disable`) do. While it is set,
/// the status shows `SyncProblem::ServerWentBack` and every re-sync keeps its backup.
pub fn note_vault_went_back(conn: &Connection, at: i64) -> Result<()> {
    // The notes of rule 9a stay: this verdict rests on a head the server sends unauthenticated,
    // so one lie would wipe them. A replace (or turning sync off) clears them.
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO NOTHING",
        rusqlite::params![VAULT_WENT_BACK_KEY, at.to_string()],
    )?;
    Ok(())
}

/// When the sync server was seen to go back, if it was (`note_vault_went_back`).
pub fn vault_went_back_at(conn: &Connection) -> Result<Option<i64>> {
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [VAULT_WENT_BACK_KEY],
            |row| row.get(0),
        )
        .optional()?;
    // A value that does not parse still says it happened.
    Ok(value.map(|v| v.parse().unwrap_or(0)))
}

fn clear_vault_went_back(conn: &Connection) -> Result<()> {
    conn.execute(
        "DELETE FROM app_config WHERE key = ?1",
        [VAULT_WENT_BACK_KEY],
    )?;
    Ok(())
}

/// The Local `app_config` keys (never synced, never captured) of the miss a skipped change left
/// (`chain::gaps::skip_missing_change`, or inherited from a snapshot whose dumper had one): the
/// newest relay position whose rows this device lacks; and, for skips made on this device only,
/// when the oldest skipped gap was first held and when the newest skip was made (a change held
/// soon after for a parent the skipped one created inherits the first, Task 17 I2, bounded by
/// final review A minor 2).
const SKIPPED_MISS_KEY: &str = "sync.skipped_miss";
const SKIPPED_SINCE_KEY: &str = "sync.skipped_miss_since";
const SKIPPED_AT_KEY: &str = "sync.skipped_miss_at";

/// This device lacks the rows of a skipped change at relay `position` (Task 17, ruling I1), its
/// own skip or one inherited from a snapshot. Unlike a below-barrier miss it never holds a
/// snapshot upload back: the dump writes it into the header (`snapshot::dump`), so no device heals
/// from that snapshot, and a restorer inherits it. The newest position is kept. Cleared by a clean
/// snapshot that heals it, a replace from a clean one and turning sync off.
pub fn note_skipped_miss(conn: &Connection, position: u64) -> Result<()> {
    let position = signed(position, "skipped_miss")?;
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET \
           value = CAST(MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)",
        rusqlite::params![SKIPPED_MISS_KEY, position.to_string()],
    )?;
    Ok(())
}

/// This device skipped a gap first held at `since`, at `at` (`chain::gaps::skip_missing_change`).
/// The earliest `since` and the latest `at` are kept; an inherited miss never writes either.
pub fn note_local_skip(conn: &Connection, since: i64, at: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET \
           value = CAST(MIN(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)",
        rusqlite::params![SKIPPED_SINCE_KEY, since.to_string()],
    )?;
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET \
           value = CAST(MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)",
        rusqlite::params![SKIPPED_AT_KEY, at.to_string()],
    )?;
    Ok(())
}

/// The newest relay position of a skipped change whose rows this device lacks, if any.
pub fn skipped_miss(conn: &Connection) -> Result<Option<u64>> {
    Ok(config_int(conn, SKIPPED_MISS_KEY)?.and_then(|v| u64::try_from(v).ok()))
}

/// While a skipped miss stands and this device made a skip itself (`note_local_skip`): when the
/// oldest gap it skipped was first held, and when it made the newest skip. `None` for a miss only
/// inherited from a snapshot.
pub fn local_skip(conn: &Connection) -> Result<Option<(i64, i64)>> {
    if skipped_miss(conn)?.is_none() {
        return Ok(None);
    }
    Ok(config_int(conn, SKIPPED_SINCE_KEY)?.zip(config_int(conn, SKIPPED_AT_KEY)?))
}

/// A snapshot that heals every miss was restored, or the chain starts over.
pub fn clear_skipped_miss(conn: &Connection) -> Result<()> {
    conn.execute(
        "DELETE FROM app_config WHERE key IN (?1, ?2, ?3)",
        [SKIPPED_MISS_KEY, SKIPPED_SINCE_KEY, SKIPPED_AT_KEY],
    )?;
    Ok(())
}

fn config_int(conn: &Connection, key: &str) -> Result<Option<i64>> {
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [key],
            |row| row.get(0),
        )
        .optional()?;
    Ok(value.and_then(|v| v.parse().ok()))
}

/// Clears the pauses and the counters that belong to one vault binding, the mark of a sync
/// server that went back, the held gaps and the skipped miss (a completed replace starts over
/// from the server's state, and inherits the snapshot's miss, if any, afterwards).
pub fn reset_engine_marks(conn: &Connection) -> Result<()> {
    clear_vault_went_back(conn)?;
    clear_overrun_taint(conn)?;
    super::chain::gaps::forget_all(conn)?;
    clear_skipped_miss(conn)?;
    conn.execute(
        "UPDATE sync_state SET vault_gone_at = NULL, capture_broken_at = NULL, \
           snapshot_uploaded_at = NULL, snapshot_too_large_at = NULL, pulled_bytes = 0, \
           pulled_bytes_base = 0, \
           binding_written = 0 WHERE id = 1",
        [],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::sync::capture;
    use crate::services::sync::hlc::DeviceId;
    use crate::services::sync::registry::keys::{barrier_number, schema_number};
    use crate::services::sync::test_support::migrated;
    use rusqlite::Connection;

    const DEVICE: DeviceId = DeviceId([7; 16]);
    const OTHER: DeviceId = DeviceId([9; 16]);

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).expect(sql)
    }

    fn outbox(conn: &Connection) -> Vec<(String, String)> {
        let mut stmt = conn
            .prepare("SELECT tbl, pk FROM sync_outbox ORDER BY tbl, pk")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    }

    #[test]
    fn enabling_sync_writes_the_effective_rule_packs_and_queues_them() {
        let conn = migrated();
        conn.execute_batch(
            "INSERT INTO user_profile (id, name, surname, email, language) \
               VALUES (1, 'Alex', 'Novak', 'a@b.cz', 'cs'); \
             DELETE FROM app_config WHERE key LIKE 'rule_packs%';",
        )
        .unwrap();

        enable(&conn, DEVICE).unwrap();

        let value = |key: &str| -> String {
            conn.query_row("SELECT value FROM app_config WHERE key = ?1", [key], |r| {
                r.get(0)
            })
            .unwrap()
        };
        assert_eq!(value("rule_packs_enabled"), r#"["global","cz"]"#);
        assert_eq!(value("rule_packs_disabled_rules"), "[]");
        assert_eq!(
            outbox(&conn),
            vec![
                (
                    "app_config".to_string(),
                    "rule_packs_disabled_rules".to_string()
                ),
                ("app_config".to_string(), "rule_packs_enabled".to_string()),
            ]
        );
        let mut stmt = conn
            .prepare("SELECT pk, col, device FROM sync_clock ORDER BY pk, col")
            .unwrap();
        let clocks: Vec<(String, String, Vec<u8>)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(
            clocks,
            vec![
                (
                    "rule_packs_disabled_rules".into(),
                    "*".into(),
                    DEVICE.0.to_vec()
                ),
                ("rule_packs_enabled".into(), "*".into(), DEVICE.0.to_vec()),
            ]
        );
        assert!(capture::is_installed(&conn).unwrap());
        let state = load(&conn).unwrap().expect("row");
        assert!(state.enabled);
        assert_eq!(state.device, DEVICE);
    }

    #[test]
    fn the_schema_mark_rises_but_never_goes_down() {
        let conn = migrated();
        ensure_row(&conn, DEVICE).unwrap();
        conn.execute("UPDATE sync_state SET schema_seen = 2", [])
            .unwrap();
        note_schema_seen(&conn).unwrap();
        assert_eq!(
            load(&conn).unwrap().expect("row").schema_seen,
            schema_number()
        );

        // A newer build opened the profile, then this one: the newer mark stays, so going back
        // to that build sweeps none of the migrations it has already seen.
        conn.execute(
            "UPDATE sync_state SET schema_seen = ?1",
            [schema_number() + 3],
        )
        .unwrap();
        note_schema_seen(&conn).unwrap();
        assert_eq!(
            load(&conn).unwrap().expect("row").schema_seen,
            schema_number() + 3
        );
    }

    #[test]
    fn ensure_row_never_resets_the_cursor_or_snapshot_columns() {
        let conn = migrated();
        assert!(load(&conn).unwrap().is_none());
        ensure_row(&conn, DEVICE).unwrap();
        let fresh = load(&conn).unwrap().expect("row");
        assert!(fresh.enabled);
        assert_eq!(fresh.device, DEVICE);
        assert_eq!(fresh.next_seq, 1);
        assert_eq!(fresh.last_hash, None);
        assert_eq!(fresh.cursor, 0);
        assert_eq!(fresh.snapshot_hlc, 0);
        assert_eq!(fresh.schema_seen, schema_number());
        assert_eq!(fresh.barrier, barrier_number());

        conn.execute(
            "UPDATE sync_state SET enabled = 0, cursor = 7, snapshot_seq = 3, snapshot_hlc = 99, \
               next_seq = 5, last_hash = ?1, schema_seen = 2, barrier = 1",
            [vec![0xab_u8; 32]],
        )
        .unwrap();
        ensure_row(&conn, OTHER).unwrap();

        let kept = load(&conn).unwrap().expect("row");
        assert!(kept.enabled);
        assert_eq!(kept.device, OTHER);
        assert_eq!(kept.cursor, 7);
        assert_eq!(kept.snapshot_hlc, 99);
        assert_eq!(kept.next_seq, 5);
        assert_eq!(kept.last_hash, Some([0xab; 32]));
        assert_eq!(kept.schema_seen, 2);
        assert!(barrier_number() > 1);
        assert_eq!(
            kept.barrier,
            barrier_number(),
            "turning a disabled row on raises its barrier to this build's"
        );
        assert_eq!(count(&conn, "SELECT snapshot_seq FROM sync_state"), 3);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_state"), 1);

        conn.execute("UPDATE sync_state SET barrier = 1", [])
            .unwrap();
        ensure_row(&conn, DEVICE).unwrap();
        assert_eq!(
            load(&conn).unwrap().expect("row").barrier,
            1,
            "an enabled row keeps its barrier until cross_barrier raises it"
        );
    }

    #[test]
    fn turning_sync_off_forgets_the_blob_queue_and_the_held_blobs() {
        let conn = migrated();
        enable(&conn, DEVICE).unwrap();
        conn.execute_batch(
            "INSERT INTO sync_blobs (blob_id, state, queued_at) \
             VALUES ('7c9e6679-7425-40de-944b-e07fc1f90ae7', 'up', 1); \
             INSERT INTO sync_held_blobs (blob_id, held_at) \
             VALUES ('7c9e6679-7425-40de-944b-e07fc1f90ae8', 1);",
        )
        .unwrap();
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_blobs"), 1);

        disable(&conn).unwrap();

        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_blobs"), 0);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_held_blobs"), 0);
    }

    #[test]
    fn the_mark_goes_with_its_epoch_row() {
        let conn = migrated();
        enable(&conn, DEVICE).unwrap();
        record_epoch(&conn, 1, 10, Some(OTHER), 1).unwrap();
        record_epoch(&conn, 2, 20, Some(OTHER), 1).unwrap();
        assert_eq!(taken_over_by(&conn, 1).unwrap(), None, "unmarked");
        assert_eq!(taken_over_by(&conn, 7).unwrap(), None, "no row");
        mark_taken_over(&conn, 1, 2).unwrap();
        assert_eq!(taken_over_by(&conn, 1).unwrap(), Some(2));
        assert_eq!(
            taken_over_by(&conn, 2).unwrap(),
            None,
            "the taker is not marked"
        );
        // The mark is not a row of its own: a row recorded again keeps it, and a missing row
        // has nothing to mark.
        record_epoch(&conn, 1, 10, Some(OTHER), 5).unwrap();
        assert_eq!(taken_over_by(&conn, 1).unwrap(), Some(2));
        mark_taken_over(&conn, 9, 2).unwrap();
        assert_eq!(taken_over_by(&conn, 9).unwrap(), None);

        conn.execute("DELETE FROM sync_epochs WHERE epoch = 1", [])
            .unwrap();
        assert_eq!(taken_over_by(&conn, 1).unwrap(), None, "gone with its row");
        mark_taken_over(&conn, 2, 3).unwrap();
        disable(&conn).unwrap();
        assert_eq!(taken_over_by(&conn, 2).unwrap(), None, "sync off");
    }

    #[test]
    fn turning_sync_off_forgets_the_trust_store_and_the_epochs() {
        let conn = migrated();
        enable(&conn, DEVICE).unwrap();
        conn.execute_batch(
            "UPDATE sync_state SET device_sign_key = x'01', rotation_pending = '{}', \
               rekey_seen = 2, kit_epoch_saved = 1, snapshot_epoch_due = 1; \
             INSERT INTO sync_trust (device, cert, kind, issuer, sign_pub, box_pub, state, \
               pinned_at) VALUES ('d', 'c', 1, 'd', x'01', x'02', 'trusted', 1); \
             INSERT OR IGNORE INTO sync_epochs (epoch, rotation_head, adopted_at) VALUES (0, 0, 1); \
             INSERT INTO sync_trust_seen (device, what, pos) VALUES ('d', 'cert', 4); \
             INSERT INTO sync_tickets (ticket_pub, issuer, pos) VALUES (x'07', 'd', 3); \
             INSERT INTO sync_range_notes (epoch, pos, hash) VALUES (0, 5, x'aa'); \
             INSERT INTO sync_seen_ops (pos, hash) VALUES (9, x'bb'); \
             INSERT INTO app_config (key, value) VALUES ('sync.new_devices', '[]');",
        )
        .unwrap();

        disable(&conn).unwrap();

        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_trust"), 0);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_epochs"), 0);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_trust_seen"), 0);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_tickets"), 0);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_range_notes"), 0);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_seen_ops"), 0);
        assert_eq!(
            count(
                &conn,
                "SELECT COUNT(*) FROM app_config WHERE key = 'sync.new_devices'"
            ),
            0
        );
        assert_eq!(
            count(&conn, "SELECT COUNT(*) FROM sync_state"),
            0,
            "the row and its new columns go"
        );
    }

    #[test]
    fn disable_forgets_the_storage_full_mark() {
        let conn = migrated();
        enable(&conn, DEVICE).unwrap();
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, '1800000000')",
            [super::super::storage_notice::STORAGE_FULL_KEY],
        )
        .unwrap();
        disable(&conn).unwrap();
        assert_eq!(
            count(
                &conn,
                "SELECT COUNT(*) FROM app_config WHERE key = 'sync.storage_full_since'"
            ),
            0
        );
    }

    #[test]
    fn disable_forgets_the_access_ended_mark() {
        let conn = migrated();
        enable(&conn, DEVICE).unwrap();
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, '1800000000')",
            [super::super::access_notice::ACCESS_ENDED_KEY],
        )
        .unwrap();
        disable(&conn).unwrap();
        assert_eq!(
            count(
                &conn,
                "SELECT COUNT(*) FROM app_config WHERE key = 'sync.access_ended_since'"
            ),
            0
        );
    }

    #[test]
    fn disable_removes_triggers_and_every_sync_row() {
        let mut conn = migrated();
        enable(&conn, DEVICE).unwrap();
        conn.execute_batch(
            "INSERT INTO institutions (id, name) VALUES ('i1', 'Bank'); \
             INSERT INTO sync_heads (device, seq, hash) VALUES (x'09', 1, x'00'); \
             INSERT INTO sync_own_log (seq, hash, min_hlc, max_hlc) VALUES (1, x'00', 1, 1); \
             INSERT INTO sync_unsent (seq, envelope) VALUES (1, x'00'); \
             INSERT INTO sync_typed (tbl, pk, col, typed, assigned) VALUES ('stock_tags', 't', 'name', 'A', 'A (2)');",
        )
        .unwrap();
        assert!(count(&conn, "SELECT COUNT(*) FROM sync_clock") > 0);

        disable(&conn).unwrap();

        assert!(!capture::is_installed(&conn).unwrap());
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sqlite_temp_master"), 0);
        for table in [
            "sync_state",
            "sync_clock",
            "sync_outbox",
            "sync_heads",
            "sync_own_log",
            "sync_unsent",
            "sync_typed",
        ] {
            assert_eq!(
                count(&conn, &format!("SELECT COUNT(*) FROM {table}")),
                0,
                "{table}"
            );
        }
        conn.execute_batch("INSERT INTO institutions (id, name) VALUES ('i2', 'Bank 2')")
            .unwrap();
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_clock"), 0);
        assert_eq!(
            count(
                &conn,
                "SELECT COUNT(*) FROM institutions WHERE id IN ('i1', 'i2')"
            ),
            2,
            "local data stays"
        );
        crate::services::sync::on_open(&mut conn);
        assert!(!capture::is_installed(&conn).unwrap());
    }

    #[test]
    fn record_error_stamps_the_message_and_time() {
        let conn = migrated();
        ensure_row(&conn, DEVICE).unwrap();
        record_error(&conn, "relay unreachable").unwrap();
        let (message, at): (String, i64) = conn
            .query_row(
                "SELECT last_error, last_error_at FROM sync_state",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(message, "relay unreachable");
        assert!(at > 1_700_000_000);
    }

    fn row_with_hash(conn: &Connection) {
        ensure_row(conn, DEVICE).unwrap();
    }

    #[test]
    fn set_cursor_never_moves_back() {
        let conn = migrated();
        row_with_hash(&conn);
        set_cursor(&conn, 10).unwrap();
        set_cursor(&conn, 4).unwrap();
        assert_eq!(load(&conn).unwrap().unwrap().cursor, 10);
        set_cursor(&conn, 12).unwrap();
        assert_eq!(load(&conn).unwrap().unwrap().cursor, 12);
    }

    #[test]
    fn pulled_bytes_reset_when_the_vault_snapshot_moves() {
        let conn = migrated();
        row_with_hash(&conn);
        let pulled = |c: &Connection| marks(c).unwrap().unwrap().pulled_bytes;
        rebase_pulled_bytes(&conn, 10).unwrap();
        add_pulled_bytes(&conn, 100).unwrap();
        add_pulled_bytes(&conn, 50).unwrap();
        assert_eq!(pulled(&conn), 150);
        rebase_pulled_bytes(&conn, 10).unwrap();
        assert_eq!(pulled(&conn), 150);
        rebase_pulled_bytes(&conn, 20).unwrap();
        add_pulled_bytes(&conn, 7).unwrap();
        assert_eq!(pulled(&conn), 7);
        assert_eq!(marks(&conn).unwrap().unwrap().pulled_bytes_base, 20);
    }

    #[test]
    fn record_snapshot_uploaded_takes_maxima_and_resets_the_counter() {
        let conn = migrated();
        row_with_hash(&conn);
        add_pulled_bytes(&conn, 99).unwrap();
        record_snapshot_uploaded(&conn, 30, 500, 1_800_000_000).unwrap();
        let snap = |c: &Connection| -> (i64, i64) {
            c.query_row(
                "SELECT snapshot_seq, snapshot_hlc FROM sync_state",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(snap(&conn), (30, 500));
        let m = marks(&conn).unwrap().unwrap();
        assert_eq!(m.snapshot_uploaded_at, Some(1_800_000_000));
        assert_eq!((m.pulled_bytes, m.pulled_bytes_base), (0, 30));

        record_snapshot_uploaded(&conn, 20, 700, 1_800_000_100).unwrap();
        assert_eq!(
            snap(&conn),
            (30, 700),
            "seq keeps the larger, hlc the larger"
        );
        let m = marks(&conn).unwrap().unwrap();
        assert_eq!(m.snapshot_uploaded_at, Some(1_800_000_100));
        assert_eq!(m.pulled_bytes_base, 20);
    }

    #[test]
    fn a_too_large_snapshot_is_remembered_until_an_upload_or_a_reset() {
        let conn = migrated();
        row_with_hash(&conn);
        let too_large = |c: &Connection| marks(c).unwrap().unwrap().snapshot_too_large_at;
        assert_eq!(too_large(&conn), None);
        record_snapshot_too_large(&conn, 1_800_000_000).unwrap();
        assert_eq!(too_large(&conn), Some(1_800_000_000));
        record_snapshot_uploaded(&conn, 3, 3, 1_800_090_000).unwrap();
        assert_eq!(too_large(&conn), None, "an upload clears it");
        record_snapshot_too_large(&conn, 1_800_100_000).unwrap();
        reset_engine_marks(&conn).unwrap();
        assert_eq!(too_large(&conn), None, "another vault binding clears it");
    }

    #[test]
    fn the_marker_flag_never_goes_back() {
        let conn = migrated();
        row_with_hash(&conn);
        note_sealed_at_barrier(&conn, 25).unwrap();
        note_sealed_at_barrier(&conn, 24).unwrap();
        assert_eq!(marks(&conn).unwrap().unwrap().marker_barrier, 25);
    }

    #[test]
    fn reset_chain_empties_the_own_log_and_unsent() {
        let conn = migrated();
        row_with_hash(&conn);
        conn.execute(
            "UPDATE sync_state SET next_seq = 5, last_hash = ?1",
            [vec![1_u8; 32]],
        )
        .unwrap();
        conn.execute_batch(
            "INSERT INTO sync_own_log (seq, hash, min_hlc, max_hlc) VALUES (1, x'00', 1, 1); \
             INSERT INTO sync_unsent (seq, envelope) VALUES (1, x'00');",
        )
        .unwrap();
        reset_chain(&conn).unwrap();
        let state = load(&conn).unwrap().unwrap();
        assert_eq!(state.next_seq, 1);
        assert_eq!(state.last_hash, None);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_own_log"), 0);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_unsent"), 0);
    }

    #[test]
    fn reset_engine_marks_clears_pauses_and_counters() {
        let conn = migrated();
        row_with_hash(&conn);
        mark_capture_broken(&conn, 11).unwrap();
        set_vault_gone(&conn, Some(12)).unwrap();
        add_pulled_bytes(&conn, 5).unwrap();
        record_snapshot_uploaded(&conn, 9, 9, 13).unwrap();
        set_binding_written(&conn, true).unwrap();
        record_success(&conn, 14).unwrap();
        let m = marks(&conn).unwrap().unwrap();
        assert_eq!(m.capture_broken_at, Some(11));
        assert_eq!(m.vault_gone_at, Some(12));
        assert!(m.binding_written);
        assert_eq!(m.last_success_at, Some(14));

        reset_engine_marks(&conn).unwrap();
        let m = marks(&conn).unwrap().unwrap();
        assert_eq!(m.capture_broken_at, None);
        assert_eq!(m.vault_gone_at, None);
        assert_eq!(m.snapshot_uploaded_at, None);
        assert_eq!((m.pulled_bytes, m.pulled_bytes_base), (0, 0));
        assert!(!m.binding_written);
        assert_eq!(
            m.last_success_at,
            Some(14),
            "success stamp is not a binding mark"
        );
    }

    #[test]
    fn record_success_forgets_the_error_and_clear_capture_broken_clears_it() {
        let conn = migrated();
        row_with_hash(&conn);
        record_error(&conn, "relay unreachable").unwrap();
        mark_capture_broken(&conn, 3).unwrap();
        record_success(&conn, 50).unwrap();
        clear_capture_broken(&conn).unwrap();
        set_barrier_seq(&conn, Some(8)).unwrap();
        let m = marks(&conn).unwrap().unwrap();
        assert_eq!(
            (m.last_success_at, m.last_error, m.capture_broken_at),
            (Some(50), None, None)
        );
        assert_eq!(load(&conn).unwrap().unwrap().barrier_seq, Some(8));
        set_barrier_seq(&conn, None).unwrap();
        assert_eq!(load(&conn).unwrap().unwrap().barrier_seq, None);
    }

    #[test]
    fn record_complete_stamps_the_time_and_a_later_one_overwrites_it() {
        // proves: marks() reads the column; a corrected clock heals a time from the future (SET,
        // not MAX)
        let conn = migrated();
        row_with_hash(&conn);
        assert_eq!(marks(&conn).unwrap().unwrap().last_complete_at, None);
        record_complete(&conn, 77).unwrap();
        assert_eq!(marks(&conn).unwrap().unwrap().last_complete_at, Some(77));
        record_complete(&conn, 50).unwrap();
        assert_eq!(marks(&conn).unwrap().unwrap().last_complete_at, Some(50));
        reset_engine_marks(&conn).unwrap();
        assert_eq!(
            marks(&conn).unwrap().unwrap().last_complete_at,
            Some(50),
            "kept across a replace, as last_success_at is"
        );
        disable(&conn).unwrap();
        assert_eq!(marks(&conn).unwrap(), None, "turning sync off forgets it");
    }

    #[test]
    fn the_newest_missed_below_barrier_position_is_kept_until_cleared() {
        let conn = migrated();
        row_with_hash(&conn);
        assert_eq!(load(&conn).unwrap().unwrap().missed_below_barrier, None);
        note_missed_below_barrier(&conn, 7).unwrap();
        note_missed_below_barrier(&conn, 4).unwrap();
        assert_eq!(load(&conn).unwrap().unwrap().missed_below_barrier, Some(7));
        note_missed_below_barrier(&conn, 9).unwrap();
        assert_eq!(load(&conn).unwrap().unwrap().missed_below_barrier, Some(9));
        clear_missed_below_barrier(&conn).unwrap();
        assert_eq!(load(&conn).unwrap().unwrap().missed_below_barrier, None);
    }

    #[test]
    fn a_failed_capture_install_marks_the_profile_capture_broken() {
        let mut conn = migrated();
        ensure_row(&conn, DEVICE).unwrap();
        // Installing reads sync_clock (a missing sync_outbox would not fail: triggers resolve it lazily).
        conn.execute_batch("DROP TABLE sync_clock").unwrap();
        crate::services::sync::on_open(&mut conn);
        let m = marks(&conn).unwrap().unwrap();
        assert!(m.capture_broken_at.is_some_and(|at| at > 1_700_000_000));
        assert_eq!(
            m.last_error.as_deref(),
            Some(crate::services::sync::CAPTURE_BROKEN_REASON),
            "a fixed reason, never the error's text (it may name a path)"
        );
        assert!(load(&conn).unwrap().unwrap().enabled);
    }

    #[test]
    fn a_profile_without_sync_has_no_marks() {
        let conn = migrated();
        assert!(marks(&conn).unwrap().is_none());
    }
}
