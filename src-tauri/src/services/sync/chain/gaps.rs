//! Held gaps (audit M3's way out, Task 17; ADR 0043): an author whose envelopes wait for one that
//! never arrives, for a parent no envelope brings, or for the date of a change stamped more than
//! ten years ahead (audit M6, `chain::too_far_ahead`), is noted with the time this device first
//! held it and the days it was seen standing.
//! While it is held the cursor stays before the held envelope, so every pull fetches again from
//! there (up to `pull::MAX_PULL_PAGES`) and this device uploads no snapshot. The sync server prunes
//! by age and by the newest snapshot alone, whatever a device holds.
//!
//! Nobody is asked about a hold. A sync round gives it up by itself (`skip_due`, called by
//! `engine::run_round_into` when `engine::may_skip` allows) once it is due (`HeldGap::due`): it has
//! stood `GAP_SKIP_AFTER_SECS` **and** a pull found it standing on `GAP_SKIP_AFTER_DAYS` distinct
//! days of this device's clock. The second test is what one jump of the clock does not pass by
//! itself: a jump adds one day, so a hold seen on one day needs two jumps, and one already seen on
//! two days needs one (an accepted limit, ADR 0043: nothing on the device tells a jump from days
//! that passed). A clock set back counts nothing. A device opened once a week skips at its third
//! opening. The skip moves the author's head past what is missing, so the held envelopes apply at
//! the next pull and the cursor is released, and the miss is recorded as a skipped one
//! (`state::note_skipped_miss`, ruling I1). This device still uploads snapshots, with the miss in
//! their header, so no device heals from them and a restorer inherits it; a snapshot from a device
//! that has the change heals it (`chain::snapshot_heals_missed`), again without anyone asked. A
//! change newly held for a parent within `PARENT_INHERITS_SECS` of a skip made on this device (its
//! parent may be a row the skipped one created) is due as soon as a second pull finds it standing
//! (ruling I2; never by the pull that first held it, whose later envelopes may bring the parent:
//! re-read of 2026-12-21, F1); a miss only inherited from a snapshot never does that (final review
//! A, minor 2).
//!
//! One record per author, in the Local `app_config` key `sync.held_gap.<device hex>` (JSON; never
//! synced, never captured; no migration): the lowest held sequence of that author, kept with the
//! first time any of them was held, how many days it was seen (`days`) and the last day counted
//! (`day`). A record written before the days were counted has neither: it reads as seen on one
//! day, the day a pull next holds it. Forgotten when the author's head passes it
//! (`forget_healed_gaps`), when a pull reaches the relay's end with nothing waiting
//! (`forget_all`), when sync is turned off and when a replace starts the chain over.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::{head_of, set_head, EnvelopeMeta};
use crate::error::{AppError, Result};
use crate::models::sync::{HeldGapKind, HeldGapView};
use crate::services::sync::engine::status::MAX_DISPLAY_SECS;
use crate::services::sync::hlc::{unpack, DeviceId};
use crate::services::sync::{devices, in_savepoint, state};

/// How long a hold stands, at the least, before a round skips it.
pub const GAP_SKIP_AFTER_SECS: i64 = 3 * 86_400;

/// On how many distinct days of this device's clock a pull must have found the hold standing
/// before a round skips it. One jump of the clock adds one day, never three.
pub const GAP_SKIP_AFTER_DAYS: u32 = 3;

/// How long after a skip made on this device a change newly held for a parent is due at once.
pub const PARENT_INHERITS_SECS: i64 = 14 * 86_400;

const DAY_SECS: i64 = 86_400;

/// The number of the day `now` falls on (days since the epoch, by this device's clock).
fn day_of(now: i64) -> i64 {
    now.div_euclid(DAY_SECS)
}

/// The prefix of the Local `app_config` keys, followed by the author's device ID in hex.
const KEY_PREFIX: &str = "sync.held_gap.";

/// What an author's held envelope waits for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum GapKind {
    /// An earlier envelope of the author has not arrived (`Verdict::Gap`). Skipping moves the
    /// head to just before the held envelope, which then applies.
    #[serde(rename = "missing")]
    Missing,
    /// The held envelope is the author's next one, but a row it changes references a parent row
    /// no envelope has brought (`StopReason::MissingParent`). Skipping skips the envelope itself.
    #[serde(rename = "parent")]
    Parent,
    /// The held envelope is the author's next one, but its newest clock is more than ten years
    /// past this device's time (`chain::too_far_ahead`). Skipping skips the envelope itself; the
    /// author's later envelopes, held behind it as ordinary gaps, then apply.
    #[serde(rename = "ahead")]
    Ahead,
}

/// One author's held gap.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeldGap {
    pub device: DeviceId,
    pub kind: GapKind,
    /// The author's lowest held envelope: its sequence, `prev` (`None` only for a first envelope,
    /// which can wait only for a parent), hash and relay position.
    pub held_seq: u64,
    pub held_prev: Option<[u8; 32]>,
    pub held_hash: [u8; 32],
    pub position: u64,
    /// When this device first held an envelope of this author (kept when the gap is met again).
    pub since: i64,
    /// `Ahead`: the physical part (ms) of the held envelope's newest clock, the date it carries.
    pub dated_ms: Option<u64>,
    /// On how many distinct days a pull found the hold standing (at least one).
    pub days_seen: u32,
    /// The number of the last day that was counted (`day_of`). `None` in a record written before
    /// the days were counted: the next pull that holds it makes that day its first.
    pub seen_day: Option<i64>,
}

impl HeldGap {
    /// The earliest moment the hold can be due.
    pub fn skips_at(&self) -> i64 {
        self.since.saturating_add(GAP_SKIP_AFTER_SECS)
    }

    /// Due: held for `GAP_SKIP_AFTER_SECS` and found standing on `GAP_SKIP_AFTER_DAYS` distinct
    /// days. A clock set forward passes the first test at once and adds one day to the second, so
    /// a hold already seen on two days is due after one jump.
    pub fn due(&self, now: i64) -> bool {
        now >= self.skips_at() && self.days_seen >= GAP_SKIP_AFTER_DAYS
    }

    /// A pull found the hold standing on day `today`. Counts the day when it is later than the
    /// last one counted; a clock that went back counts nothing. Says whether the record changed.
    fn seen_on(&mut self, today: i64) -> bool {
        match self.seen_day {
            None => {
                self.seen_day = Some(today);
                true
            }
            Some(day) if today > day => {
                self.days_seen = self.days_seen.saturating_add(1);
                self.seen_day = Some(today);
                true
            }
            Some(_) => false,
        }
    }

    /// The head the author has once this gap is filled or skipped: just before the held envelope
    /// (`Missing`), or the held envelope itself (`Parent`).
    fn head_past(&self) -> Result<(u64, [u8; 32])> {
        match self.kind {
            GapKind::Missing => match (self.held_seq.checked_sub(1), self.held_prev) {
                (Some(seq @ 1..), Some(prev)) => Ok((seq, prev)),
                _ => Err(AppError::Internal(
                    "sync gaps: a missing envelope's record has no earlier link".into(),
                )),
            },
            GapKind::Parent | GapKind::Ahead => Ok((self.held_seq, self.held_hash)),
        }
    }

    /// How many changes a skip gives up, with the author's head at `head_seq`: every sequence
    /// between the head and the held envelope (`Missing`, at least one), or the held envelope
    /// itself (`Parent`).
    fn missing_changes(&self, head_seq: Option<u64>) -> u64 {
        match self.kind {
            GapKind::Missing => self
                .held_seq
                .saturating_sub(head_seq.unwrap_or(0))
                .saturating_sub(1)
                .max(1),
            GapKind::Parent | GapKind::Ahead => 1,
        }
    }

    /// The author's head reached the gap (or passed it): it is filled.
    fn healed_by(&self, head_seq: u64) -> bool {
        match self.kind {
            GapKind::Missing => head_seq.saturating_add(1) >= self.held_seq,
            GapKind::Parent | GapKind::Ahead => head_seq >= self.held_seq,
        }
    }
}

/// The stored form (hex for the hashes).
#[derive(Serialize, Deserialize)]
struct Stored {
    kind: GapKind,
    seq: u64,
    prev: Option<String>,
    hash: String,
    position: u64,
    since: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    dated_ms: Option<u64>,
    /// `HeldGap::days_seen`; a record from before the count reads as one day.
    #[serde(default = "one")]
    days: u32,
    /// `HeldGap::seen_day`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    day: Option<i64>,
}

fn one() -> u32 {
    1
}

fn key_of(device: DeviceId) -> String {
    format!("{KEY_PREFIX}{}", device.to_hex())
}

fn hash_of(hex_text: &str) -> Option<[u8; 32]> {
    hex::decode(hex_text).ok()?.try_into().ok()
}

fn parse(device: DeviceId, value: &str) -> Option<HeldGap> {
    let stored: Stored = serde_json::from_str(value).ok()?;
    let held_prev = match stored.prev {
        Some(prev) => Some(hash_of(&prev)?),
        None => None,
    };
    Some(HeldGap {
        device,
        kind: stored.kind,
        held_seq: stored.seq,
        held_prev,
        held_hash: hash_of(&stored.hash)?,
        position: stored.position,
        since: stored.since,
        dated_ms: stored.dated_ms,
        days_seen: stored.days.max(1),
        seen_day: stored.day,
    })
}

fn write(conn: &Connection, gap: &HeldGap) -> Result<()> {
    let stored = Stored {
        kind: gap.kind,
        seq: gap.held_seq,
        prev: gap.held_prev.map(hex::encode),
        hash: hex::encode(gap.held_hash),
        position: gap.position,
        since: gap.since,
        dated_ms: gap.dated_ms,
        days: gap.days_seen,
        day: gap.seen_day,
    };
    let value = serde_json::to_string(&stored)
        .map_err(|e| AppError::Internal(format!("sync gaps: the record does not encode: {e}")))?;
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key_of(gap.device), value],
    )?;
    Ok(())
}

fn forget(conn: &Connection, device: DeviceId) -> Result<()> {
    conn.execute("DELETE FROM app_config WHERE key = ?1", [key_of(device)])?;
    Ok(())
}

/// `device`'s held gap; a record that does not parse counts as none (the next hold writes it again).
fn held_gap(conn: &Connection, device: DeviceId) -> Result<Option<HeldGap>> {
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [key_of(device)],
            |r| r.get(0),
        )
        .optional()?;
    Ok(value.and_then(|value| parse(device, &value)))
}

/// The pull held `meta` (`kind` says why) at `now`. The author's record keeps its lowest held
/// sequence, which a lower one replaces, and its first time, which a lower one held for the same
/// reason keeps (the same envelope is still missing); a day later than the last one counted adds
/// one to the days it was seen. A lower envelope held for another reason (the missing one arrived
/// and now waits for a parent, or is dated too far ahead) is a new hold: its record starts as a
/// new one does and does not take over the age of the one it replaces (audit of 2026-12-21, A2).
/// Every new record starts at `now` with one day. A `Parent` record that a later pull finds
/// standing (the same envelope, still without its parent) and that was first noted within
/// `PARENT_INHERITS_SECS` after a skip made on this device then takes the skipped gap's first time
/// and all its days (`inherit`, ruling I2): its parent may be a row the skipped change created,
/// which is not coming, so it is due. An `Ahead` record is written with `note_held_ahead`, which
/// keeps the date it carries.
pub fn note_held_gap(
    conn: &Connection,
    meta: &EnvelopeMeta,
    kind: GapKind,
    now: i64,
) -> Result<()> {
    note(conn, meta, kind, None, now)
}

/// The pull held `meta`, the author's next envelope, at `now` because its newest clock
/// (`newest_hlc`) is more than ten years ahead (audit M6): an `Ahead` record (`note_held_gap`'s
/// rules), with the date it carries. The author's later envelopes are judged `Gap` behind it; their
/// higher sequences leave this record as it is, and when the relay served one first its `Missing`
/// record gives way to this lower one, which starts its own time.
pub fn note_held_ahead(
    conn: &Connection,
    meta: &EnvelopeMeta,
    newest_hlc: u64,
    now: i64,
) -> Result<()> {
    note(conn, meta, GapKind::Ahead, Some(unpack(newest_hlc).0), now)
}

fn note(
    conn: &Connection,
    meta: &EnvelopeMeta,
    kind: GapKind,
    dated_ms: Option<u64>,
    now: i64,
) -> Result<()> {
    let today = day_of(now);
    if let Some(mut gap) = held_gap(conn, meta.device)? {
        let lower = meta.seq < gap.held_seq;
        // A lower envelope held for another reason is another hold (audit of 2026-12-21, A2): it
        // is noted below as a new record, with its own time and days, in place of this one.
        if !(lower && kind != gap.kind) {
            let counted = gap.seen_on(today);
            if lower {
                gap.held_seq = meta.seq;
                gap.held_prev = meta.prev;
                gap.held_hash = meta.hash;
                gap.position = meta.position;
                gap.dated_ms = dated_ms;
            }
            // The held envelope itself, met again by a later pull and still without its parent.
            let again = meta.seq == gap.held_seq && kind == GapKind::Parent;
            let inherited = again && inherit(conn, &mut gap)?;
            if counted || lower || inherited {
                write(conn, &gap)?;
            }
            return Ok(());
        }
    }
    write(
        conn,
        &HeldGap {
            device: meta.device,
            kind,
            held_seq: meta.seq,
            held_prev: meta.prev,
            held_hash: meta.hash,
            position: meta.position,
            since: now,
            dated_ms,
            days_seen: 1,
            seen_day: Some(today),
        },
    )
}

/// The parent rule (ruling I2), for a `Parent` hold a later pull found standing: when the hold was
/// first noted within `PARENT_INHERITS_SECS` after a skip made on this device, it takes the
/// skipped gap's first time and all its days, so it is due. Only a skip made on this device (an
/// inherited miss never does this, final review A, minor 2), and not for a hold noted before the
/// skip or by a clock that stood before it. Never by the pull that first noted the hold (re-read
/// of 2026-12-21, F1): the parent may stand later in that pull, and a round with nothing to send
/// does not pull a second time. Says whether the record changed; a hold that has inherited does
/// not again (its time is then before the skip).
fn inherit(conn: &Connection, gap: &mut HeldGap) -> Result<bool> {
    let Some((skipped, at)) = state::local_skip(conn)? else {
        return Ok(false);
    };
    if !(0..=PARENT_INHERITS_SECS).contains(&gap.since.saturating_sub(at)) {
        return Ok(false);
    }
    gap.since = skipped.min(gap.since);
    gap.days_seen = gap.days_seen.max(GAP_SKIP_AFTER_DAYS);
    Ok(true)
}

/// Every held gap, the oldest first. Records that do not parse are left out.
pub fn held_gaps(conn: &Connection) -> Result<Vec<HeldGap>> {
    let mut stmt = conn
        .prepare("SELECT key, value FROM app_config WHERE substr(key, 1, ?2) = ?1 ORDER BY key")?;
    let rows = stmt.query_map(params![KEY_PREFIX, KEY_PREFIX.len() as i64], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    let mut gaps = Vec::new();
    for row in rows {
        let (key, value) = row?;
        let Ok(device) = DeviceId::from_hex(&key[KEY_PREFIX.len()..]) else {
            continue;
        };
        if let Some(gap) = parse(device, &value) {
            gaps.push(gap);
        }
    }
    gaps.sort_by_key(|gap| gap.since);
    Ok(gaps)
}

/// The held gaps as Settings shows them (`held_gaps`, with each author's name from the device
/// list).
pub fn held_gap_views(conn: &Connection) -> Result<Vec<HeldGapView>> {
    held_gaps(conn)?
        .into_iter()
        .map(|gap| {
            Ok(HeldGapView {
                device_id: gap.device.to_hex(),
                device_name: devices::device_row(conn, gap.device)?.map(|(name, _)| name),
                kind: match gap.kind {
                    GapKind::Missing => HeldGapKind::Missing,
                    GapKind::Parent => HeldGapKind::Parent,
                    GapKind::Ahead => HeldGapKind::Ahead,
                },
                missing_changes: gap.missing_changes(head_of(conn, gap.device)?.map(|h| h.seq)),
                since: gap.since,
                skips_at: gap.skips_at(),
                dated_at: gap
                    .dated_ms
                    .and_then(|ms| i64::try_from(ms / 1000).ok())
                    .filter(|at| (0..=MAX_DISPLAY_SECS).contains(at)),
            })
        })
        .collect()
}

/// Forgets the gaps whose author's head reached them (the missing envelope arrived, the parent
/// came and the held envelope applied, or a snapshot restore moved the head on) and those of a
/// quarantined author (its envelopes are held for the fork, which is shown instead). Returns how
/// many were forgotten.
pub fn forget_healed_gaps(conn: &Connection) -> Result<usize> {
    let mut forgotten = 0;
    for gap in held_gaps(conn)? {
        let healed = head_of(conn, gap.device)?
            .is_some_and(|head| head.quarantined || gap.healed_by(head.seq));
        if healed {
            forget(conn, gap.device)?;
            forgotten += 1;
        }
    }
    Ok(forgotten)
}

/// Forgets every held gap: a pull reached the relay's end with nothing waiting, sync was turned
/// off, or a replace started the chain over. Deletes only when a record exists (read first): a
/// guard that closed all of `app_config` refuses every write there, and the repair's drain, whose
/// clean pulls end here, must not fail on a write with nothing to do (final review A minor 4).
pub fn forget_all(conn: &Connection) -> Result<()> {
    let any: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM app_config WHERE substr(key, 1, ?2) = ?1)",
        params![KEY_PREFIX, KEY_PREFIX.len() as i64],
        |r| r.get(0),
    )?;
    if any {
        conn.execute(
            "DELETE FROM app_config WHERE substr(key, 1, ?2) = ?1",
            params![KEY_PREFIX, KEY_PREFIX.len() as i64],
        )?;
    }
    Ok(())
}

/// Skips every hold that is due at `now` (`HeldGap::due`), each in its own savepoint, and returns
/// the devices whose hold was skipped. The caller decides whether a round may skip at all
/// (`engine::may_skip`); nothing here looks at the round.
///
/// A skip moves the author's head past what is missing (`HeldGap::head_past`), so the held
/// envelopes apply at the next pull and release the cursor; records the miss at the held
/// envelope's position (`state::note_skipped_miss`), so a later snapshot from a device that has
/// the change heals it; records the skip itself, with the hold's first time and `now`
/// (`state::note_local_skip`); and forgets the record. A hold whose author's head reached it
/// meanwhile, or whose author is held for a fork, is forgotten and not counted: nothing was
/// skipped.
pub fn skip_due(conn: &Connection, now: i64) -> Result<Vec<DeviceId>> {
    let mut skipped = Vec::new();
    for gap in held_gaps(conn)? {
        if gap.due(now) && skip(conn, &gap, now)? {
            skipped.push(gap.device);
        }
    }
    Ok(skipped)
}

fn skip(conn: &Connection, gap: &HeldGap, now: i64) -> Result<bool> {
    in_savepoint(conn, "sync_skip_due", || {
        let head = head_of(conn, gap.device)?;
        let healed = head.as_ref().is_some_and(|head| head.quarantined)
            || gap.healed_by(head.map_or(0, |head| head.seq));
        if !healed {
            let (seq, hash) = gap.head_past()?;
            set_head(conn, gap.device, seq, hash)?;
            state::note_skipped_miss(conn, gap.position)?;
            state::note_local_skip(conn, gap.since, now)?;
            log::info!("[SYNC] Skipped a change that never arrived; it is recorded as missed");
        }
        forget(conn, gap.device)?;
        Ok(!healed)
    })
}
