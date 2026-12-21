//! Snapshots in the engine (spec §8; rulings P4, P6, P14, T8-2, T8-6, T8-7): the sealed dump and
//! its upload policy, opening a downloaded snapshot, the restore by merge after
//! `410 snapshot_required`, and the restore by merge that heals a below-barrier miss.
//!
//! A snapshot travels as the phase 1 record stream (`snapshot::dump`), raw-deflated, then sealed as
//! one STREAM object whose object ID is its relay sequence `S` (`envelope::stream`). Both sides
//! are bounded: the dump stops writing once the record stream passes `MAX_SNAPSHOT_PLAIN` or what
//! goes into the sealer passes the upload limit, and a download over `MAX_SNAPSHOT_BYTES` is
//! refused before it is opened, its inflated stream again capped at `MAX_SNAPSHOT_PLAIN`.
//!
//! The dump holds the session mutex for its whole run (exclusive use, phase 1) inside one read
//! transaction, off the async runtime (`spawn_blocking`); the upload and the download never hold
//! it. `S` is the cursor this device has applied, read in the dump's transaction: the caller dumps
//! only after a pull that ended done (`PullReport::may_snapshot`), and the dump itself refuses a
//! profile with anything in `sync_outbox` or `sync_unsent`.
//!
//! **Which snapshot is restored (rule 10, spec 2026-11-20-sync-audit-2-fixes-design §2.3).** A
//! snapshot is sealed under one key epoch, which `open_owned` reads from the stream header the
//! open authenticated, never from anything the server sends beside it. One sealed under the newest
//! key this device holds is restored as always. One sealed under an older key must fit its
//! position (`snapshot_admissible`), judged by who takes it (`Taker`): a device catching up from
//! behind (the restore after `410`, the heal of a miss) takes it above its place and at or below
//! the base of the key change that ended that key; a device that replaces its profile while it
//! holds the heads (repair, re-sync) takes it at or below that base; a device joining the vault
//! (pairing, the Recovery Kit, a join by replace) takes it at or below the head, which is checked
//! afterwards, because nothing in this design binds what a join restores (spec §4.2). Where the
//! answer can still change (the base is not known yet, or the snapshot lies between base and head,
//! which an honest device that was ahead of the remover can produce) the device waits for one
//! under the new key (`SyncError::SnapshotWaiting`, shown as `keyChangeWaiting`; a repair or
//! re-sync answers `validation.syncSnapshotWaiting`). The snapshot a restore or a heal found
//! waiting is remembered in `SnapshotPolicy::waiting_snapshot` with its position and seal epoch,
//! and is not downloaded again while the vault's newest snapshot is still that one and the rule
//! still does not say yes. A key change that was taken over (`state::taken_over_by`: its maker
//! never signed it, a later change's record named it) has no base of its own; the rule uses the
//! lower of the base of the change that took it over and its own head (`snapshot_admissible`).
//!
//! **Who uploads.** Every device that has verified a key change owes the vault a snapshot under
//! the new key until the vault holds one above that change's head (`state::owe_snapshot`; an
//! upload, or the vault's info showing one, clears the debt:
//! `state::clear_snapshot_owed_if_covered`), and a round with the debt runs as a forced one
//! (`RoundMode::FirstSnapshot`). `ready_to_dump` holds every upload back while anything waits to
//! go out, a below-barrier miss is pending, the server went back, any head is unverified, or the
//! device holds a key-change overrun (`state::overrun_tainted`: it may hold what the removed
//! device wrote, so it neither uploads nor owes a snapshot until a replace of the profile lifts
//! the mark).

use std::io::{self, Write};

use flate2::write::DeflateEncoder;
use flate2::{Compression, Decompress, FlushDecompress, Status};
use rusqlite::Connection;
use zeroize::Zeroizing;

use super::{ConnAccess, PullEnd, PullReport};
use crate::error::{AppError, Result};
use crate::services::sync::blobs::policy::BlobPolicy;
use crate::services::sync::chain;
use crate::services::sync::envelope::stream::{open_stream, snapshot_object_id, StreamSealer};
use crate::services::sync::error::{SyncError, SyncResult, TooLarge};
use crate::services::sync::keys::Credentials;
use crate::services::sync::relay::{Relay, RelayError, SnapshotBlob, VaultInfo};
use crate::services::sync::snapshot::{self, read_record, DumpStats, Record, RestoreReport};
use crate::services::sync::state::{self, EngineMarks, SyncState};

/// Envelopes since the vault's newest snapshot that make an upload due.
pub const SNAPSHOT_ENVELOPES: u64 = 2_000;
/// Bytes pulled since the vault's newest snapshot that make an upload due.
pub const SNAPSHOT_BYTES: u64 = 8 * 1024 * 1024;
/// A device uploads at most once a day.
pub const SNAPSHOT_MIN_INTERVAL: i64 = 86_400;
/// The longest random delay before a due upload (seconds).
pub const SNAPSHOT_MAX_DELAY: i64 = 3_600;
/// The policy asks for the vault's info at most this often (seconds), unless a schedule falls due.
pub const POLICY_CHECK_INTERVAL: i64 = 3_600;
/// The relay's per-request limit, and the largest download this device opens.
pub const MAX_SNAPSHOT_BYTES: usize = 104_857_600;
/// The largest record stream a dump writes and a download inflates to.
pub const MAX_SNAPSHOT_PLAIN: usize = 512 * 1024 * 1024;

/// A relay that answers `410 snapshot_required` is restored from at most once in this many seconds
/// (audit L2): a relay that says it every round cannot make every round download and merge a
/// snapshot.
pub const RESTORE_BACKOFF_SECS: i64 = 6 * 3600;
/// Pulls in a row that end unfinished (the page limit) before the round pushes anyway and reports a
/// relay error (audit L3): a pull that is never done must not hold this device's changes back for
/// good.
pub const UNFINISHED_BEFORE_PUSH: u32 = 3;

/// The fixed `last_error` of a restore that stopped; the reason is logged only at `debug` (it may
/// name a row).
const RESTORE_STOPPED: &str = "snapshot restore stopped";

/// The key of a snapshot written by a newer schema than this build knows.
const NEWER_SCHEMA: &str = "validation.syncSnapshotNewerSchema";

/// A dump, sealed for relay sequence `seq`.
pub struct SealedSnapshot {
    pub seq: u64,
    pub bytes: Vec<u8>,
    pub stats: DumpStats,
}

impl std::fmt::Debug for SealedSnapshot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SealedSnapshot")
            .field("seq", &self.seq)
            .field("bytes", &self.bytes.len())
            .field("stats", &self.stats)
            .finish()
    }
}

/// Dumps and seals this profile at `S` = its cursor, in one read transaction (`BEGIN DEFERRED …
/// COMMIT`): `snapshot::dump` writes through raw deflate into a `StreamSealer`. Call with
/// exclusive use of the connection. A dump over `MAX_SNAPSHOT_BYTES` sealed is
/// `validation.syncSnapshotTooLarge`; a profile with anything waiting to go out is
/// `validation.syncSnapshotPending` (`snapshot::dump`).
pub fn dump_sealed(conn: &Connection, creds: &Credentials) -> Result<SealedSnapshot> {
    dump_sealed_capped(conn, creds, MAX_SNAPSHOT_BYTES, MAX_SNAPSHOT_PLAIN)?
        .ok_or_else(|| AppError::Validation("validation.syncSnapshotTooLarge".into()))
}

/// `dump_sealed` with its two bounds: `None` once the record stream passes `max_plain` bytes or
/// the sealed stream passes `max_bytes`. Writing stops at the first byte over either bound, so a
/// dump never holds more than about `max_bytes` sealed.
pub(crate) fn dump_sealed_capped(
    conn: &Connection,
    creds: &Credentials,
    max_bytes: usize,
    max_plain: usize,
) -> Result<Option<SealedSnapshot>> {
    let tx = conn.unchecked_transaction()?;
    let seq = loaded(&tx)?.cursor;
    let sealer = StreamSealer::new(
        creds.keys.current_epoch(),
        creds.keys.current(),
        &creds.vault_id.0,
        &snapshot_object_id(seq),
    );
    // What enters the sealer is never more than what leaves it.
    let deflate = DeflateEncoder::new(Capped::new(sealer, max_bytes), Compression::default());
    let mut plain = Capped::new(deflate, max_plain);
    let over = |plain: &Capped<DeflateEncoder<Capped<StreamSealer>>>| {
        plain.over || plain.inner.get_ref().over
    };
    let stats = match snapshot::dump(&tx, seq, &mut plain) {
        Ok(stats) => stats,
        Err(_) if over(&plain) => return Ok(None),
        Err(error) => return Err(error),
    };
    if let Err(error) = plain.inner.try_finish() {
        return if over(&plain) {
            Ok(None)
        } else {
            Err(deflate_error(error))
        };
    }
    let sealer = plain.inner.finish().map_err(deflate_error)?.inner;
    let bytes = sealer.finish()?;
    tx.commit()?;
    if bytes.len() > max_bytes {
        return Ok(None);
    }
    Ok(Some(SealedSnapshot { seq, bytes, stats }))
}

/// Opens a downloaded snapshot to its record stream: refused over `MAX_SNAPSHOT_BYTES` before it
/// is opened, opened as the STREAM object of `blob.seq` (a snapshot served under another sequence
/// does not authenticate), inflated up to `MAX_SNAPSHOT_PLAIN`, and its header must name the same
/// sequence. Too large → `TooLarge(Body)`; anything else wrong → `validation.syncSnapshotInvalid`.
///
/// The decrypted bytes are wiped when dropped, the deflated ones here and the record stream by the
/// caller (`Zeroizing`). What a restore parses out of the stream (`snapshot::restore_merge`) is
/// not: it ends up in the profile anyway.
pub fn open_sealed(creds: &Credentials, blob: &SnapshotBlob) -> SyncResult<Zeroizing<Vec<u8>>> {
    open_sealed_capped(creds, blob, MAX_SNAPSHOT_PLAIN)
}

/// `open_sealed` with the inflated stream capped at `max_plain` bytes.
pub(crate) fn open_sealed_capped(
    creds: &Credentials,
    blob: &SnapshotBlob,
    max_plain: usize,
) -> SyncResult<Zeroizing<Vec<u8>>> {
    let deflated = decrypt(creds, blob)?;
    inflated(&deflated, blob.seq, max_plain)
}

/// `open_sealed` taking the download by value: its sealed bytes are dropped as soon as they are
/// decrypted, before the inflate, so a 100 MiB download is not held next to its record stream.
/// Returns the record stream and the key epoch it was sealed under, read from the stream header
/// the open authenticated with that epoch's key (rule 10), never from anything the server sends
/// beside it.
fn open_owned(creds: &Credentials, blob: SnapshotBlob) -> SyncResult<(Zeroizing<Vec<u8>>, u32)> {
    let seq = blob.seq;
    let deflated = decrypt(creds, &blob)?;
    let epoch = sealed_epoch(&blob.bytes).ok_or_else(invalid_snapshot)?;
    drop(blob);
    Ok((inflated(&deflated, seq, MAX_SNAPSHOT_PLAIN)?, epoch))
}

/// The key epoch a sealed stream names in its header. Only meaningful for a stream that opened:
/// the epoch selects the key, so a header naming another epoch than the one sealed under does not
/// authenticate.
fn sealed_epoch(sealed: &[u8]) -> Option<u32> {
    sealed
        .get(4..8)
        .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
}

/// What a device may do with a snapshot at relay position `seq` sealed under `sealed_epoch`
/// (`snapshot_admissible`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Admissible {
    /// Restore it.
    Yes,
    /// Not yet: it may be honest, but this device cannot tell until it knows more or a snapshot
    /// under the new key exists.
    Wait,
    /// Never: it does not fit the key of its position.
    No,
}

/// Who takes a snapshot (`snapshot_admissible`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Taker {
    /// A device that catches up from behind (the restore after `410`, the heal): it has a place.
    CatchingUp,
    /// A device that already holds the vault's heads and replaces its profile with the snapshot
    /// (repair, re-sync): the snapshot becomes its place, so there is no place to test, but it has
    /// the heads and, when it verified them from behind, a base.
    Replacing,
    /// A device joining the vault (pairing, the Recovery Kit, a join by replace): no place, and
    /// its heads come from the holder or the Kit, if any.
    Joining,
}

/// Rule 10 (spec 2026-11-20-sync-audit-2-fixes-design §2.3): a snapshot must fit the key of its
/// position. One sealed under the newest key this device holds is restored as always. One sealed
/// under an older key `e` is judged against the key change that ended it, the one that starts the
/// lowest epoch above `e` this device holds a head for (head `H`, base `B` of its range):
///
/// - `Joining`: `Yes` when `seq <= H` (the head is checked afterwards), `No` above it; with no
///   head known, `Yes` (the check that follows settles it; a joiner's data is not bound by this
///   design, spec §4.2. This is also the case of `join_by_replace`, which wipes the heads);
/// - `Replacing`: `Yes` when `seq <= B`; `Wait` when `B` is not known (a device that verified at
///   or past the head stored none) or `B < seq <= H`; `No` above `H`. No place test: the replace
///   sets the place;
/// - `CatchingUp`: `No` when `seq` is at or below this device's place (a `410` the server made
///   up, or the heal of a change the device is past) or above `H`; `Yes` when `seq <= B`; `Wait`
///   when `B` is not known yet or `B < seq <= H` (an honest snapshot can sit above the base when
///   another device was ahead of the remover).
///
/// A key change marked as taken over (`state::taken_over_by`) with no base of its own has the
/// lower of the base of the change that took it over and its own head.
///
/// A catching-up device that has looked at the stretch below an unverified head (`head::look`)
/// waits with every old-key snapshot at or below the end of that stretch
/// (`seen::looked_through`), whatever the base: the look binds ops, and a snapshot would pass
/// them unseen (audit of 2026-12-21, F3).
///
/// A catching-up device that verified a head while at or past it has no base: for it every
/// old-key snapshot is `No` by the place test alone.
pub fn snapshot_admissible(
    conn: &Connection,
    sealed_epoch: u32,
    seq: u64,
    taker: Taker,
) -> Result<Admissible> {
    let newest = crate::services::sync::keys::vault_keys(conn)?
        .ok_or_else(not_set_up)?
        .current_epoch();
    if sealed_epoch >= newest {
        return Ok(Admissible::Yes);
    }
    let epochs = state::epochs(conn)?;
    let ending = epochs
        .range(sealed_epoch.saturating_add(1)..)
        .next()
        .map(|(epoch, head)| (*epoch, *head));
    if taker == Taker::Joining {
        return Ok(match ending {
            Some((_, head)) if seq > head => Admissible::No,
            _ => Admissible::Yes,
        });
    }
    if taker == Taker::CatchingUp {
        let place = super::seen::place(conn)?.unwrap_or(0);
        if seq <= place {
            return Ok(Admissible::No);
        }
        // Inside the stretch this device looked at (takeover design §2.2): restoring it would
        // put the profile past ops the look noted without one of them being compared, and a
        // holder of the old key, a removed device for one, can make such a snapshot. A snapshot
        // under the new key replaces it (every device that verified the key change owes one).
        if super::seen::looked_through(conn)?.is_some_and(|end| seq <= end) {
            return Ok(Admissible::Wait);
        }
    }
    let Some((epoch, head)) = ending else {
        return Ok(Admissible::Wait);
    };
    if seq > head {
        return Ok(Admissible::No);
    }
    // A key change taken over by another has the taker's base, but never above its own head.
    let own = crate::services::sync::rekey::range::base_of(conn, epoch)?;
    let base = match own {
        Some(base) => Some(base),
        None => crate::services::sync::rekey::range::effective_base(conn, epoch)?
            .map(|taker| taker.min(head)),
    };
    Ok(match base {
        Some(base) if seq <= base => Admissible::Yes,
        _ => Admissible::Wait,
    })
}

/// The size check and `open_stream`: the raw deflate stream.
fn decrypt(creds: &Credentials, blob: &SnapshotBlob) -> SyncResult<Zeroizing<Vec<u8>>> {
    if blob.bytes.len() > MAX_SNAPSHOT_BYTES {
        log::warn!(
            "[SYNC] The vault's snapshot is {} bytes, over the limit",
            blob.bytes.len()
        );
        return Err(SyncError::TooLarge(TooLarge::Body));
    }
    let deflated = open_stream(
        |epoch| creds.keys.get(epoch),
        &creds.vault_id.0,
        &snapshot_object_id(blob.seq),
        &blob.bytes,
    )
    .map_err(|error| {
        log::warn!("[SYNC] The vault's snapshot does not open: {error}");
        invalid_snapshot()
    })?;
    Ok(Zeroizing::new(deflated))
}

/// The inflate (capped at `max_plain`) and the header's sequence check against `seq`.
fn inflated(deflated: &[u8], seq: u64, max_plain: usize) -> SyncResult<Zeroizing<Vec<u8>>> {
    let plain = inflate_capped(deflated, max_plain)?;
    if header_of(&plain)?.seq != seq {
        log::warn!("[SYNC] The vault's snapshot names another sequence than it is stored under");
        return Err(invalid_snapshot());
    }
    Ok(plain)
}

/// Inflates a raw deflate stream into a buffer that is wiped when dropped, `TooLarge(Body)` past
/// `max_plain` bytes. The buffer grows by copying into a new one and wiping the old (a `Vec`'s own
/// reallocation would leave copies behind); a stream that does not inflate, or ends before its
/// final block, is `validation.syncSnapshotInvalid`.
pub(crate) fn inflate_capped(deflated: &[u8], max_plain: usize) -> SyncResult<Zeroizing<Vec<u8>>> {
    // One byte over the cap tells "at the cap" from "over it".
    let limit = max_plain.saturating_add(1);
    let mut inflater = Decompress::new(false);
    let mut plain = Zeroizing::new(Vec::with_capacity(
        deflated.len().saturating_mul(4).clamp(1, limit),
    ));
    loop {
        if plain.len() == plain.capacity() {
            if plain.len() >= limit {
                break;
            }
            let mut grown = Zeroizing::new(Vec::with_capacity(
                plain.capacity().saturating_mul(2).min(limit),
            ));
            grown.extend_from_slice(&plain);
            plain = grown;
        }
        let consumed = usize::try_from(inflater.total_in()).map_err(|_| invalid_snapshot())?;
        let written = inflater.total_out();
        let status = inflater
            .decompress_vec(&deflated[consumed..], &mut plain, FlushDecompress::None)
            .map_err(|_| {
                log::warn!("[SYNC] The vault's snapshot does not inflate");
                invalid_snapshot()
            })?;
        if status == Status::StreamEnd {
            break;
        }
        let stalled = inflater.total_in() as usize == consumed && inflater.total_out() == written;
        if stalled && plain.len() < plain.capacity() {
            // Input exhausted with room to write: the stream ends without its final block.
            log::warn!("[SYNC] The vault's snapshot is cut short");
            return Err(invalid_snapshot());
        }
    }
    if plain.len() > max_plain {
        log::warn!("[SYNC] The vault's snapshot inflates past the limit");
        return Err(SyncError::TooLarge(TooLarge::Body));
    }
    Ok(plain)
}

/// Restores an opened record stream by merge (`snapshot::restore_merge`): rows by their clocks,
/// the cursor `MAX(cursor, S)`, the outbox kept, the below-barrier miss healed or recorded.
pub fn restore_sealed(conn: &Connection, plain: &[u8], now: i64) -> Result<RestoreReport> {
    snapshot::restore_merge(conn, &mut &plain[..], now)
}

/// When an upload is due.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Due {
    No,
    Now,
    /// Due, after the random delay: at this time.
    At(i64),
}

/// The upload policy's memory, per engine and in memory only (a restart starts it over). A
/// snapshot found too large is remembered in `sync_state` instead (`snapshot_too_large_at`), so a
/// restart does not dump it again.
#[derive(Debug, Clone, Default)]
pub struct SnapshotPolicy {
    /// When `decide` last saw the vault's info.
    pub checked_at: Option<i64>,
    /// When a due upload goes (after the random delay).
    pub scheduled_at: Option<i64>,
    /// The newest snapshot a heal fetched that did not heal (or did not restore): not fetched
    /// again until the vault has a newer one.
    pub examined_seq: Option<u64>,
    /// When a restore after `410` last went ahead (`note_restore`).
    pub restored_at: Option<i64>,
    /// The vault's snapshot a restore after `410` found waiting for one under the new key (rule
    /// 10): its position and seal epoch (`restore_after_410_tracked`, `heal_missed`). The vault's
    /// info carries no epoch, so a different snapshot at the same position (a server that
    /// replaced it) is not told apart: the stored epoch stays what the first download read.
    pub waiting_snapshot: Option<(u64, u32)>,
    /// The run of consecutive unfinished pulls (`note_pull`).
    unfinished_pulls: u32,
    /// What the round's upload step shares with the transfer lanes of the same engine (ADR 0030):
    /// the lane locks, the server's blob routes, the attachments problem.
    pub blobs: BlobPolicy,
}

impl SnapshotPolicy {
    /// Whether a restore after `410` may go ahead: none went ahead in the last
    /// `RESTORE_BACKOFF_SECS`. A clock that went back counts as inside the back-off.
    pub fn restore_allowed(&self, now: i64) -> bool {
        self.restored_at
            .is_none_or(|at| now.saturating_sub(at) >= RESTORE_BACKOFF_SECS)
    }

    /// Records a restore that succeeded or came back with a verdict on the snapshot's bytes (a
    /// stop). A restore that failed for the network, a rate limit or a local failure is not
    /// recorded, so the next round may try again.
    pub fn note_restore(&mut self, now: i64) {
        self.restored_at = Some(now);
    }

    /// The run of consecutive unfinished pulls, this one included (0 after any other end).
    pub fn note_pull(&mut self, report: &PullReport) -> u32 {
        self.unfinished_pulls = if report.end() == PullEnd::Unfinished {
            self.unfinished_pulls.saturating_add(1)
        } else {
            0
        };
        self.unfinished_pulls
    }

    /// Whether the caller should fetch the vault's info for `decide`: never checked, checked
    /// `POLICY_CHECK_INTERVAL` ago or longer, or a schedule fell due.
    pub fn wants_info(&self, now: i64) -> bool {
        self.checked_at
            .is_none_or(|at| now - at >= POLICY_CHECK_INTERVAL)
            || self.scheduled_at.is_some_and(|at| now >= at)
    }

    /// Whether an upload is due (spec §8). A vault with no snapshot needs one now. Otherwise one is
    /// due once `SNAPSHOT_ENVELOPES` envelopes or `SNAPSHOT_BYTES` pulled bytes have piled up since
    /// the vault's newest snapshot, and this device uploaded none in the last
    /// `SNAPSHOT_MIN_INTERVAL`; it is then scheduled `jitter` seconds later (`0..=
    /// SNAPSHOT_MAX_DELAY`, drawn by the caller) and returned as `At` until that time. A schedule
    /// stays put until it is used or the upload is no longer due.
    pub fn decide(&mut self, info: &VaultInfo, marks: &EngineMarks, now: i64, jitter: i64) -> Due {
        self.checked_at = Some(now);
        let due = match info.snapshot_seq {
            None => {
                self.scheduled_at = None;
                return Due::Now;
            }
            Some(seq) => {
                let piled_up = info.head.saturating_sub(seq) >= SNAPSHOT_ENVELOPES
                    || marks.pulled_bytes >= SNAPSHOT_BYTES;
                let rested = marks
                    .snapshot_uploaded_at
                    .is_none_or(|at| now - at >= SNAPSHOT_MIN_INTERVAL);
                piled_up && rested
            }
        };
        if !due {
            self.scheduled_at = None;
            return Due::No;
        }
        let at = *self
            .scheduled_at
            .get_or_insert(now + jitter.clamp(0, SNAPSHOT_MAX_DELAY));
        if now >= at {
            Due::Now
        } else {
            Due::At(at)
        }
    }
}

/// Restores after `410 snapshot_required` (§8): fetches the vault's newest snapshot, opens it off
/// the runtime without the lock, then restores it by merge under the lock (the cursor becomes
/// `MAX(cursor, S)`, the outbox stays and is pushed afterwards). A restore that stops (a merge
/// stop, a snapshot below this device's barrier or from a newer schema) writes
/// `"snapshot restore stopped"` to `last_error` and returns `validation.syncSnapshotNewerSchema`
/// for a newer schema (the person updates the app), `validation.syncSnapshotInvalid` otherwise. A
/// local failure (`AppError::Database`, `Internal`, …) is returned as it is, noted nowhere, so the
/// round backs off. A snapshot that does not open writes nothing.
///
/// Rule 10 (`snapshot_admissible`): a snapshot sealed under an older key than the newest this
/// device holds is restored only when its position fits; one that never fits is
/// `validation.syncSnapshotInvalid` (noted like any stopped restore), one that may fit later is
/// `SyncError::SnapshotWaiting` (nothing written, nothing recorded: the next round tries again).
pub async fn restore_after_410<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    now: i64,
) -> SyncResult<RestoreReport> {
    match restore_inner(relay, db, creds, now).await? {
        Restored::Done(report) => Ok(report),
        Restored::Waiting { .. } => Err(SyncError::SnapshotWaiting),
    }
}

/// `restore_after_410` for the round: a snapshot that waits (rule 10) is remembered in `policy`
/// (its position and seal epoch), and while the vault's newest snapshot is still that one and the
/// rule still says wait (or no), it is not downloaded again; the answer is asked of the stored
/// epoch and this device's state alone.
pub async fn restore_after_410_tracked<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    policy: &mut SnapshotPolicy,
    now: i64,
) -> SyncResult<RestoreReport> {
    if let Some((seq, epoch)) = policy.waiting_snapshot {
        let info = relay.vault_info(&creds.auth()).await?;
        let still = info.snapshot_seq == Some(seq)
            && db.with_conn(|conn| {
                Ok(snapshot_admissible(conn, epoch, seq, Taker::CatchingUp)? != Admissible::Yes)
            })?;
        if still {
            log::info!("[SYNC] The vault's snapshot still waits for one under the new key");
            return Err(SyncError::SnapshotWaiting);
        }
        policy.waiting_snapshot = None;
    }
    match restore_inner(relay, db, creds, now).await? {
        Restored::Done(report) => {
            policy.waiting_snapshot = None;
            Ok(report)
        }
        Restored::Waiting { seq, epoch } => {
            policy.waiting_snapshot = Some((seq, epoch));
            Err(SyncError::SnapshotWaiting)
        }
    }
}

enum Restored {
    Done(RestoreReport),
    Waiting { seq: u64, epoch: u32 },
}

async fn restore_inner<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    now: i64,
) -> SyncResult<Restored> {
    let blob = relay.get_snapshot(&creds.auth()).await?;
    let seq = blob.seq;
    let (plain, epoch) = open_off_thread(creds, blob).await?;
    let db = db.clone();
    match off_thread(move || {
        db.with_conn(|conn| restore_fitting(conn, &plain, epoch, seq, now, Refusal::Invalid))
    })
    .await?
    {
        Restore::Done(report) => Ok(Restored::Done(report)),
        Restore::Stopped(key) => Err(stopped(key)),
        Restore::Waiting { .. } => Ok(Restored::Waiting { seq, epoch }),
    }
}

/// Heals a below-barrier miss (rulings T8-2, T8-6) or a skipped change's (`state::skipped_miss`,
/// Task 17 I1): when this device has either set and the vault's newest snapshot (by `info`) is at
/// or past the newer of them, fetches and opens that snapshot and, when it heals the misses
/// (`chain::snapshot_heals_missed` on its header: a dumper with no miss of either kind, at this
/// device's barrier or later), restores it by merge, which clears both marks. The vault's newest
/// snapshot is not fetched when it is this device's own (`state::snapshot_seq`: uploaded or
/// restored here already). A snapshot that does not heal is not restored, and not fetched again
/// (`SnapshotPolicy::examined_seq`) until the vault has a newer one; neither is a snapshot whose
/// restore stopped or that does not open (both are verdicts on its bytes). A transient or local
/// failure leaves `examined_seq` alone, so the next round tries again. A restore that stops is
/// noted and returned as `restore_after_410` does. `None` when nothing was restored.
pub async fn heal_missed<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    policy: &mut SnapshotPolicy,
    info: &VaultInfo,
    now: i64,
) -> SyncResult<Option<RestoreReport>> {
    let Some(newest) = info.snapshot_seq else {
        return Ok(None);
    };
    let (missed, own) = db.with_conn(|conn| {
        let missed = loaded(conn)?
            .missed_below_barrier
            .max(state::skipped_miss(conn)?);
        Ok((missed, state::snapshot_seq(conn)?))
    })?;
    let Some(missed) = missed else {
        return Ok(None);
    };
    // This device's own snapshot (one it uploaded or already restored) carries its miss and
    // heals nothing: not downloaded (final review A, minor 3).
    if newest < missed || policy.examined_seq == Some(newest) || own == Some(newest) {
        return Ok(None);
    }
    // A snapshot already found waiting (rule 10) is not downloaded again while it is still the
    // vault's newest and the rule still does not say yes for its stored seal epoch.
    if let Some((waiting, epoch)) = policy.waiting_snapshot.filter(|(seq, _)| *seq == newest) {
        let fits = db.with_conn(|conn| {
            Ok(snapshot_admissible(conn, epoch, waiting, Taker::CatchingUp)? == Admissible::Yes)
        })?;
        if !fits {
            return Err(SyncError::SnapshotWaiting);
        }
        policy.waiting_snapshot = None;
    }
    let blob = relay.get_snapshot(&creds.auth()).await?;
    let seq = blob.seq;
    let (plain, epoch) = match open_off_thread(creds, blob).await {
        Ok(opened) => opened,
        Err(error) => {
            if is_verdict(&error) {
                policy.examined_seq = Some(seq);
            }
            return Err(error);
        }
    };
    let header = header_of(&plain)?;
    let db = db.clone();
    let outcome = off_thread(move || {
        db.with_conn(|conn| {
            let sync = loaded(conn)?;
            let skipped = state::skipped_miss(conn)?;
            if !chain::snapshot_heals_missed(
                &sync,
                skipped,
                header.barrier,
                header.seq,
                header.missed,
            ) {
                return Ok(Heal::NotHealing);
            }
            // A snapshot that does not fit its position (rule 10) is waited out here, never
            // refused as invalid: the heal is optional, and the vault's next snapshot under the
            // new key heals it.
            Ok(
                match restore_fitting(conn, &plain, epoch, seq, now, Refusal::Waits)? {
                    Restore::Done(report) => Heal::Restored(report),
                    Restore::Stopped(key) => Heal::Stopped(key),
                    Restore::Waiting { settled } => Heal::Waiting { settled },
                },
            )
        })
    })
    .await?;
    match outcome {
        Heal::Restored(report) => {
            policy.waiting_snapshot = None;
            log::info!(
                "[SYNC] A snapshot restored what this device missed (below its barrier or skipped)"
            );
            Ok(Some(report))
        }
        Heal::NotHealing => {
            log::info!("[SYNC] The vault's newest snapshot does not heal this device's miss");
            policy.examined_seq = Some(seq);
            Ok(None)
        }
        Heal::Stopped(key) => {
            policy.examined_seq = Some(seq);
            Err(stopped(key))
        }
        Heal::Waiting { settled } => {
            log::info!("[SYNC] The vault's newest snapshot is sealed under an older key: waiting");
            // Only a snapshot that can never fit is not looked at again; one that waits for more
            // to be known (a base) may fit a round later.
            if settled {
                policy.examined_seq = Some(seq);
            }
            // Remembered with its seal epoch, as the restore after `410` does: asked again
            // without a download until the answer can have changed.
            policy.waiting_snapshot = Some((seq, epoch));
            Err(SyncError::SnapshotWaiting)
        }
    }
}

/// `maybe_upload_with` under the relay's limit, `MAX_SNAPSHOT_BYTES`.
#[allow(clippy::too_many_arguments)]
pub async fn maybe_upload<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    policy: &mut SnapshotPolicy,
    info: &VaultInfo,
    now: i64,
    jitter: i64,
    force: bool,
) -> SyncResult<bool> {
    maybe_upload_with(
        relay,
        db,
        creds,
        policy,
        info,
        now,
        jitter,
        force,
        MAX_SNAPSHOT_BYTES,
    )
    .await
}

/// `upload_if_due`; `true` when a snapshot was uploaded.
#[allow(clippy::too_many_arguments)]
pub async fn maybe_upload_with<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    policy: &mut SnapshotPolicy,
    info: &VaultInfo,
    now: i64,
    jitter: i64,
    force: bool,
    max_bytes: usize,
) -> SyncResult<bool> {
    let upload = upload_if_due(
        relay, db, creds, policy, info, now, jitter, force, max_bytes,
    )
    .await?;
    Ok(upload == Upload::Uploaded)
}

/// What `upload_if_due` came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Upload {
    /// Nothing was sent: not due, not ready (something waits to go out, a below-barrier miss, a
    /// sync server that went back), or a snapshot was found too large less than a day ago.
    Skipped,
    Uploaded,
    /// The relay already holds a newer snapshot (`409 snapshot_outdated`): nothing to do.
    Outdated,
}

/// Uploads a snapshot when one is due. The caller (`run_round`) fetches `info` and calls this only
/// after a pull for which `PullReport::may_snapshot` holds (rulings P4, P14).
///
/// The pulled bytes are counted from the vault's newest snapshot (`rebase_pulled_bytes`). Nothing
/// is uploaded while `sync_outbox` or `sync_unsent` holds anything, by a device with a pending
/// below-barrier miss (`chain::may_upload_snapshot`, ruling T8-6: the forced upload included) or
/// that saw the sync server go back (`ready_to_dump`), or within a day of a snapshot found too
/// large (`snapshot_too_large_at`). With `force` (the first clean round after
/// crossing a barrier, ruling T8-2) the upload is due now; otherwise `SnapshotPolicy::decide`
/// says when.
///
/// The dump runs off the runtime holding the session mutex for its whole run, never across the
/// upload, and checks the outbox, `sync_unsent` and the miss again under that lock. A sealed dump
/// over `max_bytes`, or one the relay finds too large, is `TooLarge(Snapshot)` and is not tried
/// again for a day. A snapshot the relay already has a newer one of (`409 snapshot_outdated`)
/// drops the schedule quietly. Success records the upload (`record_snapshot_uploaded`).
#[allow(clippy::too_many_arguments)]
pub async fn upload_if_due<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    policy: &mut SnapshotPolicy,
    info: &VaultInfo,
    now: i64,
    jitter: i64,
    force: bool,
    max_bytes: usize,
) -> SyncResult<Upload> {
    let marks = db.with_conn(|conn| {
        state::rebase_pulled_bytes(conn, info.snapshot_seq.unwrap_or(0))?;
        if !ready_to_dump(conn)? {
            return Ok(None);
        }
        state::marks(conn)?.map(Some).ok_or_else(not_set_up)
    })?;
    let Some(marks) = marks else {
        return Ok(Upload::Skipped);
    };
    if marks
        .snapshot_too_large_at
        .is_some_and(|at| now - at < SNAPSHOT_MIN_INTERVAL)
    {
        return Ok(Upload::Skipped);
    }
    if !force && policy.decide(info, &marks, now, jitter) != Due::Now {
        return Ok(Upload::Skipped);
    }

    let (dumper, dump_creds) = (db.clone(), creds.clone());
    let dumped = off_thread(move || {
        dumper.with_conn(|conn| {
            if !ready_to_dump(conn)? {
                return Ok(Dumped::NotReady);
            }
            Ok(
                match dump_sealed_capped(conn, &dump_creds, max_bytes, MAX_SNAPSHOT_PLAIN)? {
                    Some(sealed) => Dumped::Sealed(sealed),
                    None => Dumped::TooLarge,
                },
            )
        })
    })
    .await?;
    let sealed = match dumped {
        Dumped::NotReady => return Ok(Upload::Skipped),
        Dumped::TooLarge => {
            log::warn!("[SYNC] This profile's snapshot is over the upload limit");
            return Err(too_large(db, policy, now));
        }
        Dumped::Sealed(sealed) => sealed,
    };

    let (seq, stats) = (sealed.seq, sealed.stats);
    match relay.put_snapshot(&creds.auth(), seq, sealed.bytes).await {
        Ok(()) => {}
        Err(RelayError::SnapshotOutdated) => {
            log::info!("[SYNC] The vault already has a newer snapshot");
            policy.scheduled_at = None;
            return Ok(Upload::Outdated);
        }
        Err(RelayError::SnapshotTooLarge) => {
            log::warn!("[SYNC] The relay refused this profile's snapshot as too large");
            return Err(too_large(db, policy, now));
        }
        // Any other answer keeps the schedule, so the next round dumps and uploads again. That
        // is bounded by the round's back-off on the transient classes (`SyncError::backs_off`)
        // and by the round stopping on the others; it never loops within a round.
        Err(error) => return Err(error.into()),
    }
    db.with_conn(|conn| state::record_snapshot_uploaded(conn, seq, stats.max_hlc, now))?;
    policy.scheduled_at = None;
    log::info!("[SYNC] Uploaded a snapshot at relay sequence {seq}");
    Ok(Upload::Uploaded)
}

/// The snapshot is too large: noted in `sync_state` (no upload for a day, across restarts) and the
/// schedule dropped. A failure to note it is returned instead.
fn too_large<D: ConnAccess>(db: &D, policy: &mut SnapshotPolicy, now: i64) -> SyncError {
    policy.scheduled_at = None;
    match db.with_conn(|conn| state::record_snapshot_too_large(conn, now)) {
        Ok(()) => SyncError::TooLarge(TooLarge::Snapshot),
        Err(error) => error.into(),
    }
}

enum Dumped {
    NotReady,
    TooLarge,
    Sealed(SealedSnapshot),
}

enum Heal {
    NotHealing,
    /// The snapshot heals but does not fit the key of its position (rule 10); `settled` as for
    /// `Restore::Waiting`.
    Waiting {
        settled: bool,
    },
    Restored(RestoreReport),
    /// The restore stopped with this validation key (`restore_or_note`).
    Stopped(String),
}

/// What `restore_or_note` did.
enum Restore {
    Done(RestoreReport),
    /// Rule 10: nothing was written. `settled`: the answer cannot change for this snapshot
    /// (`No`); otherwise (`Wait`) it can, once more is known.
    Waiting {
        settled: bool,
    },
    /// Stopped on the snapshot: the `validation.*` key the restore answered.
    Stopped(String),
}

/// Nothing waits to go out, no below-barrier miss is pending, and the sync server has not gone
/// back (`state::vault_went_back_at`, final review A I1): a server restored from an older backup
/// may have renumbered another device's change below this device's cursor, so a snapshot at the
/// cursor could claim a change this device never saw. Until a replace clears the mark, no
/// snapshot leaves this device, the forced one included (its round keeps asking for the vault's
/// info). Nor does one leave while any key-change head is not verified yet
/// (`head::any_unverified`, spec 2026-11-20-sync-audit-2-fixes-design §2.3 step 5). Nor does one
/// while the device holds a key-change overrun (`state::overrun_tainted`): it may hold what the
/// removed device wrote, and a snapshot sealed under the new key would carry that on; only a
/// replace of the profile lifts it, not dismissing the notice.
fn ready_to_dump(conn: &Connection) -> Result<bool> {
    let pending: i64 = conn.query_row(
        "SELECT (SELECT COUNT(*) FROM sync_outbox) + (SELECT COUNT(*) FROM sync_unsent)",
        [],
        |r| r.get(0),
    )?;
    Ok(pending == 0
        && chain::may_upload_snapshot(&loaded(conn)?)
        && state::vault_went_back_at(conn)?.is_none()
        && !crate::services::sync::rekey::head::any_unverified(conn)?
        && !state::overrun_tainted(conn)?)
}

/// What a snapshot that does not fit its position (rule 10) comes to for a caller.
#[derive(Clone, Copy)]
enum Refusal {
    /// `No` is `validation.syncSnapshotInvalid` (the restore after `410`: the server asked for a
    /// restore this device's position cannot take).
    Invalid,
    /// `No` waits like `Wait` (the heal).
    Waits,
}

/// `restore_or_note` once the snapshot fits the key of its position (`snapshot_admissible`, not
/// joining: this device has a place), in the same hold of the connection.
fn restore_fitting(
    conn: &Connection,
    plain: &[u8],
    epoch: u32,
    seq: u64,
    now: i64,
    refusal: Refusal,
) -> Result<Restore> {
    match snapshot_admissible(conn, epoch, seq, Taker::CatchingUp)? {
        Admissible::Yes => restore_or_note(conn, plain, now),
        Admissible::Wait => Ok(Restore::Waiting { settled: false }),
        Admissible::No => match refusal {
            Refusal::Waits => Ok(Restore::Waiting { settled: true }),
            Refusal::Invalid => {
                log::warn!("[SYNC] The vault's snapshot does not fit the key of its position");
                state::record_error(conn, RESTORE_STOPPED)?;
                Ok(Restore::Stopped("validation.syncSnapshotInvalid".into()))
            }
        },
    }
}

/// Restores `plain` by merge. A restore that stops on the snapshot (a validation answer: a merge
/// stop, a stream that does not parse, a snapshot below the barrier or from a newer schema) is
/// logged at `debug`, noted with the fixed text in `last_error` and returned as `Stopped`; any
/// other error (the database, an internal failure) is returned as it is.
fn restore_or_note(conn: &Connection, plain: &[u8], now: i64) -> Result<Restore> {
    match restore_sealed(conn, plain, now) {
        Ok(report) => Ok(Restore::Done(report)),
        Err(AppError::Validation(key)) => {
            log::debug!("[SYNC] A snapshot restore stopped: {key}");
            log::warn!("[SYNC] A snapshot restore stopped");
            state::record_error(conn, RESTORE_STOPPED)?;
            Ok(Restore::Stopped(key))
        }
        Err(error) => Err(error),
    }
}

/// The error a stopped restore returns: a newer schema says so (the person updates the app), and
/// so does a snapshot dated more than ten years ahead (`snapshot::CLOCK_AHEAD_KEY`, shown as a
/// failed verification, audit M6); every other stop is one key, a damaged snapshot (phase 1 note
/// L142).
fn stopped(key: String) -> SyncError {
    if key == NEWER_SCHEMA || key == snapshot::CLOCK_AHEAD_KEY {
        SyncError::Local(AppError::Validation(key))
    } else {
        invalid_snapshot()
    }
}

/// Whether an open failure is a verdict on the snapshot's bytes (they do not open, or are too
/// large), not a passing failure.
fn is_verdict(error: &SyncError) -> bool {
    matches!(
        error,
        SyncError::Local(AppError::Validation(_)) | SyncError::TooLarge(TooLarge::Body)
    )
}

/// What a heal reads from a snapshot's header.
struct Header {
    barrier: u32,
    seq: u64,
    missed: Option<u64>,
}

/// The header of a record stream (`devs` comes first, then `header`).
fn header_of(plain: &[u8]) -> SyncResult<Header> {
    let mut input = plain;
    let Some(Record::Devices(devs)) =
        read_record(&mut input, &[]).map_err(|_| invalid_snapshot())?
    else {
        return Err(invalid_snapshot());
    };
    match read_record(&mut input, &devs).map_err(|_| invalid_snapshot())? {
        Some(Record::Header {
            barrier,
            seq,
            missed_below_barrier,
            missed_skipped,
            ..
        }) => Ok(Header {
            barrier,
            seq,
            // Either kind of miss means the dumper lacks something: no heal from it.
            missed: missed_below_barrier.max(missed_skipped),
        }),
        _ => Err(invalid_snapshot()),
    }
}

/// Opens `blob` on a blocking thread, without the connection lock; its sealed bytes are dropped
/// once decrypted (`open_owned`).
async fn open_off_thread(
    creds: &Credentials,
    blob: SnapshotBlob,
) -> SyncResult<(Zeroizing<Vec<u8>>, u32)> {
    let creds = creds.clone();
    off_thread(move || open_owned(&creds, blob)).await
}

/// Runs `f` on tokio's blocking pool (a dump, an open or a restore can take seconds).
pub(crate) async fn off_thread<T, E>(
    f: impl FnOnce() -> std::result::Result<T, E> + Send + 'static,
) -> SyncResult<T>
where
    T: Send + 'static,
    E: Into<SyncError> + Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|_| {
            SyncError::Local(AppError::Internal(
                "sync snapshot: a background task failed".into(),
            ))
        })?
        .map_err(Into::into)
}

/// A writer that refuses the first write that would take it past `limit` bytes.
struct Capped<W> {
    inner: W,
    written: usize,
    limit: usize,
    over: bool,
}

impl<W> Capped<W> {
    fn new(inner: W, limit: usize) -> Self {
        Self {
            inner,
            written: 0,
            limit,
            over: false,
        }
    }
}

impl<W: Write> Write for Capped<W> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        if data.len() > self.limit - self.written {
            self.over = true;
            return Err(io::Error::other("sync snapshot: over the size limit"));
        }
        let taken = self.inner.write(data)?;
        self.written += taken;
        Ok(taken)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

fn loaded(conn: &Connection) -> Result<SyncState> {
    state::load(conn)?.ok_or_else(not_set_up)
}

fn not_set_up() -> AppError {
    AppError::Internal("sync snapshot: sync is not set up".into())
}

fn deflate_error(error: io::Error) -> AppError {
    AppError::Internal(format!("sync snapshot: deflate: {error}"))
}

fn invalid_snapshot() -> SyncError {
    SyncError::Local(AppError::Validation(
        "validation.syncSnapshotInvalid".into(),
    ))
}
