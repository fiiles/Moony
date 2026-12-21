//! The signed head of a key change (spec 2026-11-20-sync-audit-2-fixes-design §2.3, steps 2 to 8).
//!
//! The relay position at which an epoch starts (`sync_epochs`) is what the epoch rule (§6.1)
//! checks every op against, and the server reports it. A server colluding with a removed device
//! (which keeps the old key) could take that device's pushes after the rotation and tell another
//! device a head above them: the old-key ops would then fit. So the head is signed, and the
//! signature binds what lies below it as well as the number. A `HeadRecord` (version 2) carries
//! the head, the base the remover's range starts at, the number of ops in the range `(base, head]`
//! and a digest over their positions and envelope hashes (`range::range_digest`). It travels in
//! the remover's first envelope under the new key, through `sync_unsent` like any envelope, so a
//! crash cannot lose it; only a device holding the signer's signing key can make one. A device
//! takes a head as verified only after it has read the range itself and found the signed count and
//! digest.
//!
//! **The remover signs what it found, not the server's word.** `rotate::commit` makes the new key
//! current and records the head as not verified (`note_own_unverified`: signer this device,
//! `own_pending`, `after` the base, which is the cursor the change was first sent from; the
//! pending change keeps it so a lost answer commits with the same one) and queues nothing.
//! `verify_own` then reads the range above the base up to the head with the new token
//! (`range::read_range`: nothing applied, nothing opened, a position with nothing in it simply not
//! noted, and no waiting for one to fill, which would let the server fill it with the removed
//! device's writes). In one savepoint it stores the notes and the base (`range::store_notes`),
//! queues the record with the base, the number of ops found and their digest, removes the entry
//! and records that the vault is owed a snapshot under the new key (`state::owe_snapshot`): the
//! head counts as verified from that moment, not when the record comes back. The record is sealed
//! under the current key, which is a later one when another key change was adopted while the head
//! was unsigned; a record is searched for in envelopes sealed under its epoch or later.
//! `verify_own` runs inside the removal call, in the resolution of a pending change and at the
//! start of every round while the entry exists. A read that cannot finish (a refusal, the network,
//! `410`, more pages than one pull reads) leaves the entry, nothing of it is kept, and the next
//! round starts again from the base. `verify_heads` and `after_restore` leave own entries alone:
//! only `verify_own` settles them.
//!
//! **While a head is not verified the device hands nothing on.** With its own head unsigned a
//! device holds still: `engine::round_pass` pulls but sends nothing (`keyChangeWaiting`), nothing
//! is sealed again (`reseal::may_reseal`), the attachment upload lane waits, and repair and
//! re-sync are refused (`join.rs`), since a new device ID would leave the other devices waiting
//! for a record signed by the old one. With any head unverified, the device's own or another's, it
//! uploads no snapshot (`snapshots::ready_to_dump`), shows no pairing code and seals no key as the
//! holder (`pairing::holder`), and starts no removal or new Kit (`rotate::check`; the one
//! exception is a key change that takes the unverified heads over, below), and what it
//! vouches for leaves the provisional heads out (`verified_epochs`: what a holder hands a joiner,
//! a snapshot's key list, a bundle's older keys). The pull stops before any op sealed under an
//! older epoch past the cursor the device had when it adopted the key (`awaits_head`,
//! `PullStop::KeyChangeUnconfirmed`, shown as `keyChangeWaiting`).
//!
//! **Every other device checks the range before it takes the head.** The head the server reports
//! with the bundle is recorded as provisional (`note_unverified`: an entry of the Local
//! `app_config` key `state::UNVERIFIED_EPOCHS_KEY`, with where this device's cursor stood when it
//! adopted the key). Each round looks ahead past it with ordinary pull reads, applying nothing
//! (`verify_heads`), for the signed record of the bundle's signer; a refuted entry is reported
//! before any other is looked at. Once `look_ahead` finds the record, `settle` compares it with
//! the entry: the numbers must agree (the epoch follows, the base is not above the head, the head
//! and the rotation are the bundle's), else the head is refuted (`keyChangeUnverified`, in every
//! round, nothing past the cursor applied). Then:
//!
//! - a device whose watermark (`seen::watermark`: the cursor or the last restored snapshot, below
//!   which it has handled every position) is at or past the head has nothing to check; it makes no
//!   notes, and never needs any unless a replace puts it back below the head;
//! - any other reads the range `(record.base, record.head]` with its own token, from the base of
//!   the signed record and never the server's, and takes the head only if the number of ops and
//!   their digest are the signed ones. In one savepoint the notes and the base then go into the
//!   store (`range::store_notes`, the footing of rule 6 in the pull) and the entry goes. A
//!   different count or digest refutes the head and nothing of the range is applied. A read that
//!   cannot finish (the relay, more pages than a pull reads, `410`) keeps the entry and the round
//!   waits; with `410` a snapshot under the new key that names the head and lies at or past it
//!   settles it (`after_restore`).
//!
//! The watermark decides "nothing to read", not the place of rule 9a (`seen::place`), which also
//! counts a held op above the cursor: such an op says nothing of the positions between the cursor
//! and itself, and a device that skipped the check for them would apply what the server put there.
//!
//! **Where an entry's signer comes from.** The bundle's maker for an entry made by the pickup; for
//! one made without a bundle (below) `sync_epochs.by_device` when recorded, else the maker of the
//! server's bundle for that epoch (`signer_from_bundle`): it opens with the key this device holds
//! for the epoch, its signature verifies under a certificate pinned here for a device that may
//! speak and is not known to be gone, and nothing is adopted from it. The signer is recorded for
//! next time. With none the entry waits; the server lists a bundle for 30 days only.
//!
//! **Heads held without a bundle.** A device that holds a head from somewhere else than a bundle it
//! picked up (a pairing holder's heads, a snapshot's key list, an earlier epoch before a replace)
//! and whose watermark is below it gets an entry for that epoch too (`require_ranges`: no
//! rotation, the head from `sync_epochs`, `after` and `scanned` at the watermark), which finds the
//! signed record and settles like any other. It runs after a join and after a merge restore (only
//! for epochs with neither an entry nor a stored range) and after a replace (`snapshot::finish`:
//! for every epoch whose head lies above the snapshot's position the stored range goes and the
//! check starts again). The look-ahead starts at `scanned`: the bundle's head for a pickup entry,
//! the watermark for the other kind, and it advances over an unbroken run of positions only, so
//! that one withheld page cannot hide the record for good; a `410` makes it jump to the server's
//! floor, never below the watermark.
//!
//! **A re-join under a new device ID** (`pull::rejoin_as_new_device`) leaves the checks as they
//! are with two changes. An entry this device made itself and has not signed is released
//! (`release_own_pending`): the new identity never signs a change the old one made, so the entry
//! waits for the original's record like any other device's. Signed head records still waiting in
//! `sync_unsent` are queued again as marker envelopes of the new ID (`unsent_records`,
//! `requeue_records`); the record's own signature, the old ID's, is what the others check, never
//! the envelope's author. If the original is gone for good nobody signs that change; another
//! device finishes it by a takeover (below).
//!
//! An entry made by `rotate::commit` (`own_pending`) is settled only by `verify_own`; one made by
//! `require_ranges` for an epoch this device signed before a replace (the replace gives it another
//! ID) is settled like any other device's, by finding the record in the log.
//!
//! **A takeover** (spec 2026-11-21-sync-key-change-takeover-design §2.3, §2.4): a record of
//! version 3 names the key changes it takes over (`over..to_epoch`). It is found and verified
//! exactly like a version-2 one, for the entry of its own `to_epoch` only (never as the record of
//! an epoch it merely names), and `plan_of` has checked that its epochs follow each other before
//! its span is used. In the same savepoint `commit` then drops (`drop_taken_over`) every
//! unverified entry of this device in the span, its own unsigned one included, and marks the epoch
//! as taken over by the record's `to_epoch` (`state::mark_taken_over`), except a refuted entry, an
//! entry whose head is above the record's, and an epoch this device holds as verified or not at
//! all. While a device holds an unverified entry for a later epoch `verify_own` signs nothing for
//! its own earlier one: the later change may take it over (then the entry is dropped and nothing
//! is ever signed), or verify as an ordinary change (then it is signed afterwards). A record the
//! device signed before it saw the takeover, and which reaches the log later, is ignored by a
//! device that dropped the head (it has no entry any more) and verifies the head on one that had
//! not verified the takeover yet, when its envelope's key fits its position (`key_fits_position`:
//! an envelope sealed under a key older than a later key change this device holds, above that
//! change's head, carries no record; a maker the takeover removed can place one only there).
//! `after_restore` is unchanged: a snapshot's key list names only
//! heads its dumper had verified, a dropped one included, and settles an entry whose head it names
//! as before; it carries no mark.
//!
//! A takeover record is not verified while the first look (`look`) of its own entry, or of an
//! entry it would drop, is still to come on this device (`takeover_waits_for_a_look`: nothing is
//! dropped unlooked; a look that was given up does not hold it back). A dropped entry whose head
//! this device had already passed leaves the same overrun notice its own verification would have
//! left. The stretches of the two changes overlap, and the later look notes nothing at or below
//! the end of the earlier one (`set_look`).
//!
//! **The taker's side** (`rotate`, spec §2.3). Its own entry carries the lowest epoch it takes
//! over (`UnverifiedEpoch::over`, from the pending change), and that is every epoch from there
//! up to its own key: a device that holds one of them verified takes nothing over
//! (`rotate::takeable_entries`), since the record would make others drop a head whose signed
//! range they never checked. `verify_own` then signs a version-3 record, and only when no entry
//! it names was refuted meanwhile, every entry it names has had its look and the range it read holds,
//! inside every stretch this device looked at (`looked_stretches`, `Stretch::agrees_with`),
//! exactly what the look noted: nothing added, nothing missing, nothing changed. Otherwise
//! nothing is signed, the device is an ordinary remover with an unsigned head, and another device
//! takes its change over after its own wait. On success the same step drops and marks every entry
//! the record names.
//!
//! **A takeover of a change whose record the server held** (audit of 2026-12-21, finding F1;
//! ADR 0042). A server working with a removed device can hide the remover's record from the
//! others for the day, put the removed device's write into room it left below the head, and so
//! have an honest device take the removal over and sign that write in. Three checks stand
//! against it; none closes it, each makes the server do more, and each is stated with the way
//! around it:
//!
//! - **The taker looks again** (`look_again`, in `verify_own` before the range is read): with
//!   its new token it reads on for the record of every change it is about to name, from where
//!   each look-ahead stood up to its own head. A record that is there is settled like any other
//!   and is no longer named (`over` is worked out again from the entries that are left; with
//!   none left the record is an ordinary version-2 one). A record that verifies over a stretch
//!   other than the one this device looked at refutes that entry, and nothing is signed. A read
//!   the server cuts short keeps the head unsigned. The server gets around it by never showing
//!   the record to the taker at all.
//! - **The maker remembers that its record was taken** (`OwnRecord`, Local): a note is made when
//!   a record is queued, and closed with the key the envelope is sealed under when the push
//!   that carried it is answered (`note_records_taken`) or the envelope comes back in a pull
//!   (`note_record_held`). A takeover that names a change whose record was taken under a key
//!   older than the takeover's is refuted (`withheld_own_record`, in `commit`): the server held
//!   the record before the taker rotated and did not show it. The server gets around it by
//!   never taking the maker's pushes, which the maker cannot tell from being offline.
//! - **What was signed below a head stands** (`signed_ranges_named`, `signed_ranges_stand`, in
//!   `settle`): a device that holds the signed range of a change a takeover names (it signed
//!   it, or verified it by reading) reads the taker's range even from past its head, and the
//!   two must hold the same positions with the same hashes below that change's head; else the
//!   takeover is refuted. The server gets around it by answering that read with `410` (a range
//!   that cannot be read from past the head is verified as before), and it does nothing on a
//!   device that holds no range for the change.
//!
//! A refuted takeover shows `keyChangeUnverified` on the device that refuted it, for good. It
//! does not undo what the other devices applied.
//!
//! **An entry stored by a version from before the takeover** (1.4.1 to 1.6.0) has no format mark
//! (`UnverifiedEpoch::format`). Such a version could not read a version-3 record, so its
//! look-ahead passed one and remembered a place above it; `restart_older_scans` starts the
//! look-ahead of such an entry again from where it began, once (spec §10).
//!
//! A device that had already applied ops past the verified head (the server hid the key change
//! from it) learns it here and keeps a notice (`rekey::KeyChangeOverrun`); nothing is undone.
//! Every device that verifies a head owes the vault a snapshot under the new key (rule 10,
//! `state::owe_snapshot`), unless it holds that overrun.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::bundle;
use super::range::{self, RangeRead};
use super::{write_config, KeyChangeOverrun};
use crate::error::{AppError, Result};
use crate::services::sync::changeset;
use crate::services::sync::engine::pull::{MAX_PULL_PAGES, PULL_PAGE};
use crate::services::sync::engine::push::seal_into_unsent;
use crate::services::sync::engine::{seen, ConnAccess};
use crate::services::sync::envelope::{envelope_epoch, open_op};
use crate::services::sync::error::{SyncError, SyncResult};
use crate::services::sync::hlc::DeviceId;
use crate::services::sync::identity::{self, trust, verify_sig, SignSeed};
use crate::services::sync::in_savepoint;
use crate::services::sync::journal::build_marker;
use crate::services::sync::keys::{self, Credentials};
use crate::services::sync::relay::{PulledOp, Relay, RelayError, Rotated, MAX_REKEY_PAGE};
use crate::services::sync::state;

const HEAD_DOMAIN: &[u8; 19] = b"moony rekey head v2";
const SIGNED_LEN: usize = 19 + 16 + 16 + 4 + 4 + 4 + 8 + 8 + 4 + 32;
const HEAD_LEN: usize = SIGNED_LEN + 64;
/// Version 3 (takeover design §2.4): the domain's last byte is `3` and `over (u32)` follows the
/// digest.
const HEAD_DOMAIN_V3: &[u8; 19] = b"moony rekey head v3";
const SIGNED_LEN_V3: usize = SIGNED_LEN + 4;
const HEAD_LEN_V3: usize = SIGNED_LEN_V3 + 64;

/// Pages of ops one look-ahead reads at most per epoch and round (it goes on from there next
/// round).
pub const MAX_LOOKAHEAD_PAGES: usize = 4;

/// Ops per look-ahead page: a pull page, a few in tests (so a test reaches the page cap).
const LOOKAHEAD_PAGE: u32 = if cfg!(test) { 4 } else { PULL_PAGE };

/// `"moony rekey head v2" ‖ vault_id (16) ‖ signer (16) ‖ from_epoch (u32) ‖ to_epoch (u32) ‖
/// rotation (u32) ‖ head (u64) ‖ base (u64) ‖ count (u32) ‖ digest (32) ‖ sig (64)`, `sig`
/// Ed25519 by the signer over every byte before it. `base`, `count` and `digest` bind the range
/// of the server's log above `base` up to `head` (see `range::range_digest`).
///
/// Version 3 (`over` is `Some`): domain `"moony rekey head v3"` and `over (u32)` between `digest`
/// and `sig` (183 bytes). `over` is the lowest epoch the record takes over, every epoch from
/// `over` up to, not including, `to_epoch`; `1 <= over <= from_epoch`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HeadRecord {
    pub vault_id: [u8; 16],
    pub signer: DeviceId,
    pub from_epoch: u32,
    pub to_epoch: u32,
    pub rotation: u32,
    pub head: u64,
    pub base: u64,
    pub count: u32,
    pub digest: [u8; 32],
    /// `None` is a version-2 record.
    pub over: Option<u32>,
    pub sig: [u8; 64],
}

fn invalid() -> AppError {
    AppError::Internal("sync: a key change's signed head is not valid".into())
}

impl HeadRecord {
    #[allow(clippy::too_many_arguments)]
    pub fn sign(
        vault_id: [u8; 16],
        signer: DeviceId,
        from_epoch: u32,
        to_epoch: u32,
        rotation: u32,
        head: u64,
        base: u64,
        count: u32,
        digest: [u8; 32],
        key: &SignSeed,
    ) -> Self {
        let mut record = HeadRecord {
            vault_id,
            signer,
            from_epoch,
            to_epoch,
            rotation,
            head,
            base,
            count,
            digest,
            over: None,
            sig: [0; 64],
        };
        record.sig = key.sign(&record.signed_bytes());
        record
    }

    /// A version-3 record. `over` outside `1..=from_epoch` is refused (the same bound `decode`
    /// holds), so a record no device would accept is never made.
    #[allow(clippy::too_many_arguments)]
    pub fn sign_takeover(
        vault_id: [u8; 16],
        signer: DeviceId,
        from_epoch: u32,
        to_epoch: u32,
        rotation: u32,
        head: u64,
        base: u64,
        count: u32,
        digest: [u8; 32],
        over: u32,
        key: &SignSeed,
    ) -> Result<Self> {
        if over == 0 || over > from_epoch {
            return Err(invalid());
        }
        let mut record = HeadRecord {
            vault_id,
            signer,
            from_epoch,
            to_epoch,
            rotation,
            head,
            base,
            count,
            digest,
            over: Some(over),
            sig: [0; 64],
        };
        record.sig = key.sign(&record.signed_bytes());
        Ok(record)
    }

    /// The epochs this record takes over (`over..to_epoch`); `None` for version 2.
    pub fn takes_over(&self) -> Option<std::ops::Range<u32>> {
        self.over.map(|over| over..self.to_epoch)
    }

    fn signed_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(HEAD_LEN_V3);
        out.extend_from_slice(if self.over.is_some() {
            HEAD_DOMAIN_V3
        } else {
            HEAD_DOMAIN
        });
        out.extend_from_slice(&self.vault_id);
        out.extend_from_slice(&self.signer.0);
        out.extend_from_slice(&self.from_epoch.to_be_bytes());
        out.extend_from_slice(&self.to_epoch.to_be_bytes());
        out.extend_from_slice(&self.rotation.to_be_bytes());
        out.extend_from_slice(&self.head.to_be_bytes());
        out.extend_from_slice(&self.base.to_be_bytes());
        out.extend_from_slice(&self.count.to_be_bytes());
        out.extend_from_slice(&self.digest);
        if let Some(over) = self.over {
            out.extend_from_slice(&over.to_be_bytes());
        }
        out
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut out = self.signed_bytes();
        out.extend_from_slice(&self.sig);
        out
    }

    pub fn decode(bytes: &[u8]) -> Result<Self> {
        // the version is the domain and the length together; neither alone is enough
        let v3 = match bytes.get(..HEAD_DOMAIN.len()) {
            Some(d) if d == HEAD_DOMAIN && bytes.len() == HEAD_LEN => false,
            Some(d) if d == HEAD_DOMAIN_V3 && bytes.len() == HEAD_LEN_V3 => true,
            _ => return Err(invalid()),
        };
        let mut at = HEAD_DOMAIN.len();
        let mut take = |n: usize| {
            let part = &bytes[at..at + n];
            at += n;
            part
        };
        let mut array16 = [0u8; 16];
        array16.copy_from_slice(take(16));
        let vault_id = array16;
        array16.copy_from_slice(take(16));
        let signer = DeviceId(array16);
        let u32_of = |b: &[u8]| u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        let from_epoch = u32_of(take(4));
        let to_epoch = u32_of(take(4));
        let rotation = u32_of(take(4));
        let mut head = [0u8; 8];
        head.copy_from_slice(take(8));
        let mut base = [0u8; 8];
        base.copy_from_slice(take(8));
        let count = u32_of(take(4));
        let mut digest = [0u8; 32];
        digest.copy_from_slice(take(32));
        let over = if v3 {
            let over = u32_of(take(4));
            if over == 0 || over > from_epoch {
                return Err(invalid());
            }
            Some(over)
        } else {
            None
        };
        let mut sig = [0u8; 64];
        sig.copy_from_slice(take(64));
        Ok(HeadRecord {
            vault_id,
            signer,
            from_epoch,
            to_epoch,
            rotation,
            head: u64::from_be_bytes(head),
            base: u64::from_be_bytes(base),
            count,
            digest,
            over,
            sig,
        })
    }

    /// The signature is by `signer_pub` (the caller looks the signer's pinned key up).
    pub fn verify(&self, signer_pub: &[u8; 32]) -> Result<()> {
        verify_sig(signer_pub, &self.signed_bytes(), &self.sig).map_err(|_| invalid())
    }
}

/// An epoch whose head this device has not verified yet: one adopted from another device's key
/// change, one this device committed itself and has not signed (`own_pending`), or one held
/// without a bundle (`require_ranges`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UnverifiedEpoch {
    #[serde(rename = "epoch")]
    pub epoch: u32,
    /// The head the server reported with the bundle (also in `sync_epochs`); `None` for a Kit
    /// joiner that found no bundle (revision §2.6 step 5): the signed head's own is taken then.
    #[serde(rename = "head")]
    pub head: Option<u64>,
    /// The rotation of that bundle, when there was one.
    #[serde(rename = "rotation")]
    pub rotation: Option<u32>,
    /// The bundle's signer (hex), whose signed head confirms it; empty while this device does
    /// not know it (an epoch it holds a head for without a bundle: `require_ranges`).
    #[serde(rename = "by")]
    pub by: String,
    /// Where this device stood: its cursor when it adopted the key (what it had pulled before the
    /// key change), the base of the range for its own change, its watermark for an entry made by
    /// `require_ranges`. An op under an older epoch is waited for only above it (`awaits_head`).
    #[serde(rename = "after")]
    pub after: u64,
    /// How far the look-ahead has read.
    #[serde(rename = "scanned")]
    pub scanned: u64,
    /// The signed head was found and differs: `keyChangeUnverified` for good.
    #[serde(rename = "refuted", default)]
    pub refuted: bool,
    /// This device's own key change, committed and not signed yet: only `rotate::commit` sets
    /// it, only `verify_own` settles it. `by == me` says nothing of the kind: a replace gives
    /// this device another ID, and an entry for an epoch it signed before is settled like any
    /// other device's.
    #[serde(rename = "own", default)]
    pub own_pending: bool,
    /// Where the first look of this key change's stretch stands (takeover design §2.2). An entry
    /// stored before the look existed reads as `Pending`.
    #[serde(rename = "look", default)]
    pub look: Look,
    /// The format the entry was stored in: `ENTRY_FORMAT` for one this build wrote, 0 for one a
    /// version before the takeover wrote (it has no such field). `restart_older_scans` reads it.
    #[serde(rename = "v", default)]
    pub format: u8,
    /// For this device's own key change that takes others over (`rotate`, takeover design §2.3):
    /// the lowest epoch its signed record will name (`HeadRecord::over`). Set by `rotate::commit`
    /// from the pending change, read by `verify_own`.
    #[serde(rename = "over", default, skip_serializing_if = "Option::is_none")]
    pub over: Option<u32>,
}

/// The entry format of a build that reads a takeover record (version 3 of the signed head).
const ENTRY_FORMAT: u8 = 1;

/// How far the first look of a key change's stretch has come.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Look {
    /// Not taken yet.
    #[default]
    Pending,
    /// Taken: the hashes of the stretch are noted.
    Done,
    /// None can be taken (the stretch is too long, pruned, or has no bundle).
    None,
}

/// The epochs whose head is not verified yet: empty when there is no row. A row that exists and
/// does not read is an error, never "nothing unverified": every key-change gate reads this, and
/// a value that cannot be read must keep them closed (audit-2 final review, I2).
pub fn unverified_epochs(conn: &Connection) -> Result<Vec<UnverifiedEpoch>> {
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [state::UNVERIFIED_EPOCHS_KEY],
            |r| r.get(0),
        )
        .optional()?;
    match value {
        None => Ok(Vec::new()),
        Some(value) => serde_json::from_str(&value).map_err(|e| {
            AppError::Internal(format!(
                "sync: the list of unverified key-change heads does not read ({:?})",
                e.classify()
            ))
        }),
    }
}

fn store(conn: &Connection, epochs: &[UnverifiedEpoch]) -> Result<()> {
    if epochs.is_empty() {
        conn.execute(
            "DELETE FROM app_config WHERE key = ?1",
            [state::UNVERIFIED_EPOCHS_KEY],
        )?;
        return Ok(());
    }
    write_config(conn, state::UNVERIFIED_EPOCHS_KEY, &epochs)
}

/// The pickup adopted `epoch` at the server's `head` (rotation `rotation`, signed by `by`), with
/// this device's cursor at `after`: the head is provisional until verified. A Kit joiner with no
/// bundle to read them from passes neither (revision §2.6 step 5): the signed head of `by` then
/// gives them, once its signature verifies, and until then every op under an older epoch past
/// `after` waits.
pub(crate) fn note_unverified(
    conn: &Connection,
    epoch: u32,
    head: Option<u64>,
    rotation: Option<u32>,
    by: DeviceId,
    after: u64,
) -> Result<()> {
    note(conn, epoch, head, rotation, by.to_hex(), after, None)
}

/// `rotate::commit`: this device's own key change is committed and its head not signed yet
/// (`verify_own`), `after` being the base. `over`: the lowest epoch the change takes over, when it
/// is a takeover (its signed record will be version 3).
pub(crate) fn note_own_unverified(
    conn: &Connection,
    epoch: u32,
    head: u64,
    rotation: u32,
    me: DeviceId,
    base: u64,
    over: Option<u32>,
) -> Result<()> {
    note(
        conn,
        epoch,
        Some(head),
        Some(rotation),
        me.to_hex(),
        base,
        Some(over),
    )
}

/// `own`: `Some` for this device's own change (with the `over` of a takeover), `None` for
/// another device's.
fn note(
    conn: &Connection,
    epoch: u32,
    head: Option<u64>,
    rotation: Option<u32>,
    by: String,
    after: u64,
    own: Option<Option<u32>>,
) -> Result<()> {
    let mut epochs = unverified_epochs(conn)?;
    epochs.retain(|e| e.epoch != epoch);
    epochs.push(UnverifiedEpoch {
        epoch,
        head,
        rotation,
        by,
        after,
        scanned: head.unwrap_or(after),
        refuted: false,
        own_pending: own.is_some(),
        look: Look::default(),
        format: ENTRY_FORMAT,
        over: own.flatten(),
    });
    epochs.sort_by_key(|e| e.epoch);
    store(conn, &epochs)
}

/// Whether this device holds a head it signs itself that is not verified yet (its own key
/// change, committed provisionally, whose range it has not read: `verify_own`).
pub fn own_unverified(conn: &Connection) -> Result<bool> {
    Ok(unverified_epochs(conn)?.iter().any(|e| e.own_pending))
}

/// Whether any head, this device's own or another's, is not verified yet.
pub fn any_unverified(conn: &Connection) -> Result<bool> {
    Ok(!unverified_epochs(conn)?.is_empty())
}

/// A re-join under a new device ID (`pull::rejoin_as_new_device`, in its savepoint): this device's
/// own unsigned head stays noted as signed by the OLD ID (`by`, which `note_own_unverified` set),
/// but is no longer "own": the new identity never signs a change the old one made. From then on
/// it waits for the original's signed record like any other device's head (`after` and `scanned`
/// stay: the record lies above the head, which is where the look-ahead reads from).
pub(crate) fn release_own_pending(conn: &Connection) -> Result<()> {
    let mut epochs = unverified_epochs(conn)?;
    if epochs.iter().any(|e| e.own_pending) {
        for entry in epochs.iter_mut() {
            entry.own_pending = false;
        }
        store(conn, &epochs)?;
    }
    Ok(())
}

/// Every signed head record waiting in `sync_unsent`, by ascending epoch (a re-join under a new
/// ID collects them before `chain::rejoin` empties the queue). The record's signature is the
/// signer's, not the envelope author's.
pub(crate) fn unsent_records(conn: &Connection) -> Result<Vec<Vec<u8>>> {
    let Some(creds) = keys::credentials(conn)? else {
        return Ok(Vec::new());
    };
    let rows: Vec<Vec<u8>> = conn
        .prepare("SELECT envelope FROM sync_unsent ORDER BY seq")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()
        .map_err(|_| AppError::Internal("sync: the unsent envelopes do not read".into()))?;
    let mut records = Vec::new();
    for envelope in rows {
        let json = open_op(|epoch| creds.keys.get(epoch), &creds.vault_id.0, &envelope)
            .map_err(|_| AppError::Internal("sync: an unsent envelope does not open".into()))?;
        let changes = changeset::from_json(&json).map_err(|_| {
            AppError::Internal("sync: an unsent envelope does not hold a change set".into())
        })?;
        if let Some(bytes) = changes.rekey_head {
            let epoch = HeadRecord::decode(&bytes)
                .map_err(|_| {
                    AppError::Internal("sync: an unsent head record does not decode".into())
                })?
                .to_epoch;
            records.push((epoch, bytes));
        }
    }
    records.sort_by_key(|(epoch, _)| *epoch);
    Ok(records.into_iter().map(|(_, bytes)| bytes).collect())
}

/// Queues each of `records` again as the marker envelope of this device's current ID, under the
/// current key, with the record's bytes as they were (the look-ahead checks the record's signer
/// and signature, never the envelope's author).
pub(crate) fn requeue_records(conn: &Connection, records: &[Vec<u8>]) -> Result<()> {
    if records.is_empty() {
        return Ok(());
    }
    let creds = keys::credentials(conn)?
        .ok_or_else(|| AppError::Internal("sync: the signed head has no credentials".into()))?;
    for record in records {
        let mut built = build_marker(conn)?;
        built.changeset.rekey_head = Some(record.clone());
        seal_into_unsent(conn, &creds, &built)?;
    }
    let sync =
        state::load(conn)?.ok_or_else(|| AppError::Internal("sync: sync is not set up".into()))?;
    state::note_sealed_at_barrier(conn, sync.barrier)
}

/// `sync_epochs` without the heads not verified yet: what this device vouches for (re-sealing,
/// what a holder hands a joiner, a snapshot's `Keys` record, a bundle's older keys).
pub fn verified_epochs(conn: &Connection) -> Result<BTreeMap<u32, u64>> {
    let mut heads = state::epochs(conn)?;
    for unverified in unverified_epochs(conn)? {
        heads.remove(&unverified.epoch);
    }
    Ok(heads)
}

/// Whether an op sealed under `epoch` at relay `position` needs a head not verified yet: an
/// epoch above it whose provisional head it would be judged against, past where this device's
/// cursor stood when it adopted that epoch.
pub(crate) fn awaits_head(conn: &Connection, epoch: u32, position: u64) -> Result<bool> {
    Ok(unverified_epochs(conn)?
        .iter()
        .any(|e| epoch < e.epoch && position > e.after))
}

/// The remover's signature (`verify_own`, in its savepoint): its next envelope, with no rows,
/// carries the signed head of the change, sealed into `sync_unsent` under the current key (the
/// new one, or a later one adopted meanwhile) so it goes out with the next push, a crash or not.
/// The record binds the range `(base, head]` as `notes` found it: their number and digest. With
/// `over` it is a takeover record (version 3) naming the epochs from `over` up to `to`. The record
/// is returned.
#[allow(clippy::too_many_arguments)]
pub(crate) fn queue_signed_head(
    conn: &Connection,
    me: DeviceId,
    from: u32,
    to: u32,
    rotated: Rotated,
    base: u64,
    notes: &[range::RangeNote],
    over: Option<u32>,
) -> Result<HeadRecord> {
    let creds = keys::credentials(conn)?
        .ok_or_else(|| AppError::Internal("sync: the key change has no credentials".into()))?;
    // Sealed under the current key: a later key change adopted while the head was unsigned makes
    // that a key above `to`, which `signed_head_in` accepts (an envelope of the record's epoch or
    // later). A current key below `to` cannot be.
    if creds.keys.current_epoch() < to {
        return Err(AppError::Internal(
            "sync: the signed head is sealed under an older key".into(),
        ));
    }
    let seed = identity::own_seed(conn)?
        .ok_or_else(|| AppError::Internal("sync: no signing key for the signed head".into()))?;
    let count = u32::try_from(notes.len())
        .map_err(|_| AppError::Internal("sync: the range of a key change is too long".into()))?;
    let digest = range::range_digest(&creds.vault_id.0, to, base, rotated.head, notes)?;
    let record = match over {
        None => HeadRecord::sign(
            creds.vault_id.0,
            me,
            from,
            to,
            rotated.rotation,
            rotated.head,
            base,
            count,
            digest,
            &seed,
        ),
        Some(over) => HeadRecord::sign_takeover(
            creds.vault_id.0,
            me,
            from,
            to,
            rotated.rotation,
            rotated.head,
            base,
            count,
            digest,
            over,
            &seed,
        )?,
    };
    let mut built = build_marker(conn)?;
    built.changeset.rekey_head = Some(record.encode());
    seal_into_unsent(conn, &creds, &built)?;
    note_own_record(conn, to)?;
    let sync =
        state::load(conn)?.ok_or_else(|| AppError::Internal("sync: sync is not set up".into()))?;
    state::note_sealed_at_barrier(conn, sync.barrier)?;
    Ok(record)
}

/// What this device knows of a head record it signed (Local, `state::OWN_RECORDS_KEY`).
///
/// A takeover stands in for a record that never came. When the record did come, the taker finds
/// it: before its rotation by the look-ahead, and after it by the second look `verify_own` takes
/// before it signs. So a takeover that names a key change whose record the server took while an
/// older key than the takeover's was current, when a retired token's writes are refused and the
/// record therefore stands below the takeover's head, means the server kept the record from the
/// taker. `withheld_own_record` refuses such a takeover on the signer's device (audit of
/// 2026-12-21, finding F1; ADR 0042).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OwnRecord {
    /// The key epoch the record starts (`HeadRecord::to_epoch`).
    pub epoch: u32,
    /// The current key of this device when the server first took the envelope that carries the
    /// record (`note_records_taken`, from the push); `None` while it has not.
    pub under: Option<u32>,
}

/// The notes of this device's own head records, by epoch.
pub fn own_records(conn: &Connection) -> Result<Vec<OwnRecord>> {
    match state::config_text(conn, state::OWN_RECORDS_KEY)? {
        None => Ok(Vec::new()),
        Some(value) => serde_json::from_str(&value).map_err(|e| {
            AppError::Internal(format!(
                "sync: the notes of this device's head records do not read ({:?})",
                e.classify()
            ))
        }),
    }
}

fn store_own_records(conn: &Connection, records: &[OwnRecord]) -> Result<()> {
    let value = serde_json::to_string(records)
        .map_err(|_| AppError::Internal("sync: the head record notes do not serialise".into()))?;
    state::set_config_text(conn, state::OWN_RECORDS_KEY, Some(&value))
}

/// Notes that this device signed the record of `epoch` (in the savepoint that queues it). A note
/// that says the server already took it stays: a record queued again (a re-join under a new ID)
/// is the same record.
fn note_own_record(conn: &Connection, epoch: u32) -> Result<()> {
    let mut records = own_records(conn)?;
    if records.iter().any(|r| r.epoch == epoch) {
        return Ok(());
    }
    records.push(OwnRecord { epoch, under: None });
    records.sort_by_key(|r| r.epoch);
    store_own_records(conn, &records)
}

/// After a push the server answered: an envelope of the push that carries a record of this
/// device not yet noted as taken notes the key it is sealed under, which is the current one, the
/// one whose token the push used (nothing sealed under an older key goes out). Envelopes are
/// opened only while such a record waits.
pub(crate) fn note_records_taken<'a>(
    conn: &Connection,
    creds: &Credentials,
    envelopes: impl Iterator<Item = &'a [u8]>,
) -> Result<()> {
    if own_records(conn)?.iter().all(|r| r.under.is_some()) {
        return Ok(());
    }
    for envelope in envelopes {
        let Ok(json) = open_op(|e| creds.keys.get(e), &creds.vault_id.0, envelope) else {
            continue;
        };
        let Ok(changes) = changeset::from_json(&json) else {
            continue;
        };
        note_record_held(
            conn,
            changes.rekey_head.as_deref(),
            envelope_epoch(envelope),
        )?;
    }
    Ok(())
}

/// The server holds an envelope of this device, sealed under `sealed`, that carries `record`
/// (the push was answered, or the envelope came back in a pull): a record of this device not yet
/// noted as taken is noted with that key. The first note stands.
pub(crate) fn note_record_held(
    conn: &Connection,
    record: Option<&[u8]>,
    sealed: Option<u32>,
) -> Result<()> {
    let (Some(record), Some(sealed)) = (record.and_then(|b| HeadRecord::decode(b).ok()), sealed)
    else {
        return Ok(());
    };
    let mut records = own_records(conn)?;
    let mut changed = false;
    for note in records
        .iter_mut()
        .filter(|r| r.epoch == record.to_epoch && r.under.is_none())
    {
        note.under = Some(sealed);
        changed = true;
    }
    if changed {
        store_own_records(conn, &records)?;
    }
    Ok(())
}

/// Whether `record`, a takeover, names a key change whose record this device signed and the
/// server took while a key older than the takeover's was current (`OwnRecord`): the server kept
/// that record from the taker.
fn withheld_own_record(conn: &Connection, record: &HeadRecord) -> Result<bool> {
    let Some(span) = record.takes_over() else {
        return Ok(false);
    };
    Ok(own_records(conn)?.iter().any(|note| {
        span.contains(&note.epoch) && note.under.is_some_and(|under| under < record.to_epoch)
    }))
}

/// The stretch of an unverified head this device has looked at, with what it noted there, for the
/// taker's two comparisons (takeover design §2.3): its fresh read before the rotation
/// (`rotate::preflight`) and its range read after it (`verify_own`).
pub(crate) struct Stretch {
    /// Where the stretch starts now: the entry's `after`, or this device's cursor when that is
    /// higher (the notes at or below the cursor are gone: the pull judged those positions as it
    /// passed them).
    pub after: u64,
    pub head: u64,
    seen: Vec<(u64, [u8; 32])>,
}

impl Stretch {
    /// Whether `notes` (what the server shows now, ascending) are what this device saw at the
    /// positions of the stretch above `floor`: the same positions with the same hashes, none
    /// added, none missing.
    pub fn agrees_with(&self, notes: &[range::RangeNote], floor: u64) -> bool {
        let lo = self.after.max(floor);
        let seen = self.seen.iter().filter(|(pos, _)| *pos > lo).copied();
        let read = notes
            .iter()
            .filter(|n| n.pos > lo && n.pos <= self.head)
            .map(|n| (n.pos, n.hash));
        seen.eq(read)
    }
}

/// The looked stretches of every unverified head that is not this device's own (look `Done`, a
/// stretch not empty and not passed by the cursor).
pub(crate) fn looked_stretches(conn: &Connection) -> Result<Vec<Stretch>> {
    let cursor = state::load(conn)?.map_or(0, |sync| sync.cursor);
    let mut out = Vec::new();
    for entry in unverified_epochs(conn)? {
        let Some(head) = entry.head else { continue };
        if entry.own_pending || entry.look != Look::Done {
            continue;
        }
        let after = entry.after.max(cursor);
        if after >= head {
            continue;
        }
        out.push(Stretch {
            after,
            head,
            seen: seen::noted_between(conn, after, head)?,
        });
    }
    Ok(out)
}

/// What `verify_own` found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OwnHead {
    /// No head of this device's own is waiting.
    None,
    /// The range was read and the head is signed and queued (verified from now on).
    Signed,
    /// The range could not be read to its end (or the server's head is below this device's
    /// cursor): the head stays unverified, and the next call starts again from the base.
    Waiting,
}

/// Settles this device's own unverified heads (module doc): for each, reads the range with the
/// new token, then, in one savepoint, stores the notes, queues the signed record and removes the
/// entry. A read that cannot finish, whatever the reason (the relay refused, the network, `410`,
/// more pages than a pull reads), is `Waiting`: nothing is kept of a partial read, and the round's
/// pull meets the same error and names it. A local failure is the error. Under the round lock or
/// `engine::exclusive`.
pub async fn verify_own<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    now: i64,
) -> SyncResult<OwnHead> {
    let loaded = db.with_conn(|conn| {
        let Some(me) = state::load(conn)?.map(|sync| sync.device) else {
            return Ok(None);
        };
        let mine: Vec<UnverifiedEpoch> = unverified_epochs(conn)?
            .into_iter()
            .filter(|e| e.own_pending)
            .collect();
        if mine.is_empty() {
            return Ok(None);
        }
        let creds = keys::credentials(conn)?.ok_or_else(|| {
            AppError::Internal("sync: the credentials went during a key change".into())
        })?;
        Ok(Some((me, mine, creds)))
    })?;
    let Some((me, mine, creds)) = loaded else {
        return Ok(OwnHead::None);
    };
    let mut waited = false;
    for entry in mine {
        // A later key change this device holds unverified may take this one over (takeover
        // design §2.3): nothing is signed for the earlier one while it is there. When the later
        // one verifies as an ordinary change this entry is still here and is signed afterwards;
        // when it verifies as a takeover naming this epoch, `commit` drops this entry.
        if db.with_conn(|conn| holds_later(conn, entry.epoch))? {
            waited = true;
            continue;
        }
        let (Some(head), Some(rotation)) = (entry.head, entry.rotation) else {
            log::warn!("[SYNC] This device's own key change has no head recorded");
            return Ok(OwnHead::Waiting);
        };
        if head < entry.after {
            log::warn!(
                "[SYNC] The sync server's head for this device's key change is below its place"
            );
            return Ok(OwnHead::Waiting);
        }
        if let Some(over) = entry.over {
            // A takeover: one more look for the records of the changes it names (`look_again`).
            match look_again(relay, db, &creds, over, &entry, now).await {
                Ok(true) => {}
                Ok(false) => {
                    log::info!("[SYNC] This device's takeover waits for its second look");
                    return Ok(OwnHead::Waiting);
                }
                Err(SyncError::Local(error)) => return Err(SyncError::Local(error)),
                Err(error) => {
                    log::info!("[SYNC] The second look of this device's takeover waits: {error}");
                    return Ok(OwnHead::Waiting);
                }
            }
        }
        let notes = match range::read_range(relay, &creds.auth(), entry.after, head, MAX_PULL_PAGES)
            .await
        {
            Ok(RangeRead::Complete(notes)) => notes,
            Ok(RangeRead::More { scanned }) => {
                log::info!(
                    "[SYNC] The range of this device's key change is longer than one read ({scanned})"
                );
                return Ok(OwnHead::Waiting);
            }
            Err(error) => {
                log::info!("[SYNC] The range of this device's key change was not read: {error}");
                return Ok(OwnHead::Waiting);
            }
        };
        let signed = db.with_conn(|conn| {
            in_savepoint(conn, "sync_sign_own_head", || {
                let mut epochs = unverified_epochs(conn)?;
                let before = epochs.len();
                epochs.retain(|e| !(e.epoch == entry.epoch && e.own_pending));
                if epochs.len() == before {
                    // Settled meanwhile: nothing to sign twice.
                    return Ok(true);
                }
                if epochs.iter().any(|e| e.epoch > entry.epoch) {
                    // A later key change arrived while the range was read.
                    return Ok(false);
                }
                // What the takeover still names after the second look: the run of key changes
                // still unverified here that ends just below this one. A change the second look
                // settled by its maker's record is not taken over; with none left the record is
                // an ordinary one.
                let named_at_start = entry.over;
                let over = named_at_start.and_then(|over| {
                    let mut lowest = None;
                    let mut epoch = entry.epoch;
                    while epoch > over && epochs.iter().any(|e| e.epoch == epoch - 1) {
                        epoch -= 1;
                        lowest = Some(epoch);
                    }
                    lowest
                });
                if let Some(first) = named_at_start {
                    // A head this device found to be false since it started, by the second look
                    // too: the others must not be made to drop it on this device's word, and
                    // nothing is signed (audit F6).
                    let named = |e: &&UnverifiedEpoch| (first..entry.epoch).contains(&e.epoch);
                    if epochs.iter().filter(named).any(|e| e.refuted) {
                        log::warn!(
                            "[SYNC] This device refuted a key change its takeover names: \
                             nothing is signed"
                        );
                        return Ok(false);
                    }
                }
                if let Some(over) = over {
                    // A takeover (design §2.3): the range, inside the stretches this device
                    // looked at, must hold what it saw there; else nothing is signed, and this
                    // device is an ordinary remover with an unsigned head (taken over in turn
                    // after its own wait). Every head it names must have had its look: nothing
                    // is dropped unlooked.
                    let named = |e: &&UnverifiedEpoch| (over..entry.epoch).contains(&e.epoch);
                    if epochs.iter().filter(named).any(|e| e.look != Look::Done) {
                        log::info!("[SYNC] This device's takeover waits for a first look");
                        return Ok(false);
                    }
                    if !looked_stretches(conn)?
                        .iter()
                        .all(|stretch| stretch.agrees_with(&notes, entry.after))
                    {
                        log::warn!(
                            "[SYNC] The range of this device's takeover is not what it first \
                             saw: nothing is signed"
                        );
                        return Ok(false);
                    }
                }
                range::store_notes(conn, entry.epoch, entry.after, &notes)?;
                let record = queue_signed_head(
                    conn,
                    me,
                    entry.epoch.saturating_sub(1),
                    entry.epoch,
                    Rotated { rotation, head },
                    entry.after,
                    &notes,
                    over,
                )?;
                // A takeover's record drops, in this step, every head it names (and marks it).
                drop_taken_over(conn, &mut epochs, &record)?;
                store(conn, &epochs)?;
                state::owe_snapshot(conn, entry.epoch)?;
                log::info!(
                    "[SYNC] This device signed the start of key epoch {} with {} changes below it",
                    entry.epoch,
                    notes.len()
                );
                Ok(true)
            })
        })?;
        waited |= !signed;
    }
    Ok(if waited {
        OwnHead::Waiting
    } else {
        OwnHead::Signed
    })
}

/// Whether this device holds an unverified head for an epoch above `epoch`.
fn holds_later(conn: &Connection, epoch: u32) -> Result<bool> {
    Ok(unverified_epochs(conn)?.iter().any(|e| e.epoch > epoch))
}

/// The first look (takeover design §2.2): for every unverified entry whose look is `Pending`,
/// reads the stretch `(after, head]` of the server's log once, with this device's token, and
/// remembers the envelope hash at each position (`seen::note_looked`), applying nothing. From
/// then on the pull accepts in that stretch only what it saw. Where the stretch lies over one
/// looked at before, the earlier look stands: nothing is noted at or below its end (`set_look`). `Complete` stores the notes and the
/// end of the stretch in one savepoint (`Done`); a stretch longer than one read, or pruned, gets
/// no look (`Look::None`, never asked again); an entry with no known head has none to read
/// (`Look::None`); an empty stretch is `Done` with no read. Any other relay failure leaves the
/// entry `Pending` and is not returned: the round's own pull meets the same failure.
pub async fn look<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
) -> SyncResult<()> {
    look_with(relay, db, creds, MAX_PULL_PAGES).await
}

/// `look` with the page limit of one read as a parameter (tests make "longer than one read" small).
pub(crate) async fn look_with<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    max_pages: usize,
) -> SyncResult<()> {
    let pending: Vec<UnverifiedEpoch> = db.with_conn(|conn| {
        Ok(unverified_epochs(conn)?
            .into_iter()
            .filter(|e| e.look == Look::Pending)
            .collect())
    })?;
    let auth = creds.auth();
    for entry in pending {
        let epoch = entry.epoch;
        let Some(head) = entry.head else {
            db.with_conn(|conn| set_look(conn, epoch, Look::None, None))?;
            continue;
        };
        if entry.after >= head {
            db.with_conn(|conn| set_look(conn, epoch, Look::Done, None))?;
            continue;
        }
        match range::read_range(relay, &auth, entry.after, head, max_pages).await {
            Ok(range::RangeRead::Complete(notes)) => {
                db.with_conn(|conn| set_look(conn, epoch, Look::Done, Some((head, &notes))))?
            }
            Ok(range::RangeRead::More { .. }) | Err(SyncError::SnapshotRequired) => {
                db.with_conn(|conn| set_look(conn, epoch, Look::None, None))?
            }
            Err(error) => {
                log::info!("[SYNC] The first look at a key change's stretch waits: {error}");
            }
        }
    }
    Ok(())
}

/// Settles the look of the entry of `epoch` (when it still waits for one), and with `stretch`
/// notes what was seen and raises the end of the looked stretch, all in one savepoint.
fn set_look(
    conn: &Connection,
    epoch: u32,
    look: Look,
    stretch: Option<(u64, &[range::RangeNote])>,
) -> Result<()> {
    in_savepoint(conn, "sync_first_look", || {
        let mut epochs = unverified_epochs(conn)?;
        let Some(entry) = epochs
            .iter_mut()
            .find(|e| e.epoch == epoch && e.look == Look::Pending)
        else {
            return Ok(());
        };
        entry.look = look;
        if let Some((head, notes)) = stretch {
            // The stretches of two key changes overlap (a takeover's lies over the one it takes
            // over). Up to the end of what was looked at before, this device has had its first
            // sight: an op the server shows there now, at a position that was empty then, is not
            // something it saw, and gets no note (the pull refuses it, `looked_through`).
            let before = seen::looked_through(conn)?;
            for note in notes {
                if before.is_some_and(|through| note.pos <= through) {
                    continue;
                }
                seen::note_looked(conn, note.pos, &note.hash)?;
            }
            seen::raise_looked_through(conn, head)?;
        }
        store(conn, &epochs)
    })
}

/// What `verify_heads` found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HeadCheck {
    /// No head waits for its signature.
    Clear,
    /// A head waits: its signed head is not on the server yet (or not readable).
    Waiting,
    /// A signed head differs from what the server reported (`keyChangeUnverified`).
    Refuted,
}

/// The look-ahead (module doc): for each provisional head of another device's change, reads ops
/// past it (from where the last look-ahead stopped, at most `MAX_LOOKAHEAD_PAGES` pages),
/// applying nothing, until it finds the signed head of the entry's signer, and then settles it
/// (`settle`). An entry already refuted is reported before any other is looked at. This device's
/// own entry is skipped: only `verify_own` settles it. A relay failure is returned as its
/// `SyncError` (the round's pull would meet it too), except `410` (the ops were pruned), which
/// only waits.
pub async fn verify_heads<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    now: i64,
) -> SyncResult<HeadCheck> {
    db.with_conn(restart_older_scans)?;
    let pending = db.with_conn(unverified_epochs)?;
    if pending.iter().any(|e| e.refuted) {
        return Ok(HeadCheck::Refuted);
    }
    for entry in pending {
        // This device's own head has no signed record to look for yet: only `verify_own`
        // settles it.
        if entry.own_pending {
            continue;
        }
        match look_ahead(relay, db, creds, &entry).await? {
            Found::Record(record) => match settle(relay, db, creds, &entry, &record, now).await? {
                Settled::Verified | Settled::Waiting => {}
                Settled::Refuted => return Ok(HeadCheck::Refuted),
            },
            Found::NotYet { stored, .. } => {
                db.with_conn(|conn| note_scanned(conn, entry.epoch, stored))?;
            }
        }
    }
    let left = db.with_conn(unverified_epochs)?;
    Ok(if left.is_empty() {
        HeadCheck::Clear
    } else if left.iter().any(|e| e.refuted) {
        HeadCheck::Refuted
    } else {
        HeadCheck::Waiting
    })
}

/// An entry stored by a version from before the takeover (1.4.1 to 1.6.0) is looked for again
/// from where its look-ahead began, once: that version could not read a takeover record, so its
/// look-ahead passed one and remembered a place above it (`scanned`), and this build would never
/// find the record (takeover design §10). Where a look-ahead begins: the bundle's head for an
/// entry made by the pickup, else where the device stood (`note`, `require_ranges`).
fn restart_older_scans(conn: &Connection) -> Result<()> {
    let mut epochs = unverified_epochs(conn)?;
    if epochs.iter().all(|e| e.format >= ENTRY_FORMAT) {
        return Ok(());
    }
    for entry in epochs.iter_mut().filter(|e| e.format < ENTRY_FORMAT) {
        let start = match entry.rotation {
            Some(_) => entry.head.unwrap_or(entry.after),
            None => entry.after,
        };
        entry.scanned = entry.scanned.min(start);
        entry.format = ENTRY_FORMAT;
    }
    store(conn, &epochs)
}

/// Remembers how far the look-ahead of `epoch`'s entry read.
fn note_scanned(conn: &Connection, epoch: u32, scanned: u64) -> Result<()> {
    let mut epochs = unverified_epochs(conn)?;
    for e in epochs.iter_mut().filter(|e| e.epoch == epoch) {
        e.scanned = e.scanned.max(scanned);
    }
    store(conn, &epochs)
}

/// The taker's second look (ADR 0042): after its rotation and before it signs, it looks once more
/// for the record of every key change it would take over, to the end of what the server serves or
/// past its own head. The record of a maker that came back in the moments before the rotation is
/// below that head, so it is found here: the change is then settled by it like on any device
/// (verified, or refuted when the stretch is not what its maker signed) and the takeover no longer
/// names it. `false` while a look could not be finished; nothing is signed until one is.
///
/// This is what lets the signer of a record judge a takeover (`withheld_own_record`): a record the
/// server held in time is one an honest taker found.
async fn look_again<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    over: u32,
    own: &UnverifiedEpoch,
    now: i64,
) -> SyncResult<bool> {
    let named: Vec<UnverifiedEpoch> = db
        .with_conn(unverified_epochs)?
        .into_iter()
        .filter(|e| !e.own_pending && !e.refuted && (over..own.epoch).contains(&e.epoch))
        .collect();
    for entry in named {
        match look_ahead(relay, db, creds, &entry).await? {
            Found::Record(record) => {
                if matches!(
                    settle(relay, db, creds, &entry, &record, now).await?,
                    Settled::Waiting
                ) {
                    return Ok(false);
                }
            }
            Found::NotYet {
                stored,
                through,
                ended,
            } => {
                db.with_conn(|conn| note_scanned(conn, entry.epoch, stored))?;
                if !ended && own.head.is_none_or(|head| through < head) {
                    return Ok(false);
                }
            }
        }
    }
    Ok(true)
}

enum Found {
    Record(HeadRecord),
    /// No record yet. `stored` is what the next look-ahead starts from, `through` the highest
    /// position this one read, and `ended` whether the server said there was nothing more (or
    /// the entry has no signer whose record could be recognised).
    NotYet {
        stored: u64,
        through: u64,
        ended: bool,
    },
}

async fn look_ahead<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    entry: &UnverifiedEpoch,
) -> SyncResult<Found> {
    // `scanned` is where the last look-ahead stopped: the bundle's head for an entry made by the
    // pickup, this device's watermark for one made by `require_ranges` (the record may sit below
    // the head a lying server reported, so it is looked for from there, never below the floor).
    let mut after = entry.scanned;
    // What the look-ahead remembers advances only over an unbroken run of positions: a server
    // that withholds one op, the signed record perhaps, must not make the next rounds start above
    // it. Positions up to the entry's head may have holes (the server lifts the head for a
    // removal and nothing sits in the free range), and no record lies there.
    let mut stored = entry.scanned;
    let free_to = entry.head.unwrap_or(entry.scanned);
    let mut broken = false;
    let nobody = Found::NotYet {
        stored,
        through: stored,
        ended: true,
    };
    let Some(by) = signer_of(relay, db, creds, entry).await? else {
        return Ok(nobody);
    };
    let Some(signer_pub) = db
        .with_conn(|conn| trust::entry(conn, by))?
        .map(|e| e.sign_pub)
    else {
        return Ok(nobody);
    };
    // The heads this device holds, verified or not: a record counts only from an envelope whose
    // key fits its position (`key_fits_position`).
    let heads = db.with_conn(state::epochs)?;
    let auth = creds.auth();
    let mut ended = false;
    for _ in 0..MAX_LOOKAHEAD_PAGES {
        let page = match relay.pull(&auth, after, LOOKAHEAD_PAGE).await {
            Ok(page) => page,
            Err(RelayError::SnapshotRequired) => {
                // Pruned below a snapshot: go on from the server's floor (and never below this
                // device's place), where the next read is allowed.
                let floor = relay.vault_info(&auth).await?.floor;
                let mark = db.with_conn(|conn| Ok(seen::watermark(conn)?.unwrap_or(0)))?;
                log::info!("[SYNC] The ops after a key change were pruned: looking past them");
                after = after.max(floor).max(mark);
                if !broken {
                    stored = stored.max(after);
                }
                continue;
            }
            Err(error) => return Err(error.into()),
        };
        let mut contract = true;
        for op in &page.ops {
            if op.seq <= after {
                contract = false;
                break;
            }
            after = op.seq;
            if !broken && (op.seq <= free_to || op.seq == stored.max(free_to) + 1) {
                stored = op.seq;
            } else {
                broken = true;
            }
            if let Some(record) = signed_head_in(creds, op, entry.epoch) {
                if key_fits_position(&heads, envelope_epoch(&op.ct), op.seq)
                    && record.signer == by
                    && record.vault_id == creds.vault_id.0
                    && record.to_epoch == entry.epoch
                    && record.verify(&signer_pub).is_ok()
                {
                    return Ok(Found::Record(record));
                }
            }
        }
        if !contract {
            break;
        }
        if !page.more || page.ops.is_empty() {
            ended = true;
            break;
        }
    }
    Ok(Found::NotYet {
        stored,
        through: after,
        ended,
    })
}

/// Who signs the record of `entry`: the entry's signer when it has one (the bundle's maker, or
/// what `sync_epochs` recorded); else the maker of the server's bundle for that epoch that
/// verifies under a certificate pinned here, recorded for next time; else nobody yet and the
/// entry waits (the server lists a bundle for 30 days only). Never "any pinned device": a device
/// that was a member at that epoch and was removed later could pose as the signer to a joiner if
/// a dishonest server listed its bundle, which spec §4.2 accepts for a join.
async fn signer_of<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    entry: &UnverifiedEpoch,
) -> SyncResult<Option<DeviceId>> {
    if let Ok(by) = DeviceId::from_hex(&entry.by) {
        return Ok(Some(by));
    }
    if let Some(by) = db.with_conn(|conn| state::epoch_signer(conn, entry.epoch))? {
        return Ok(Some(by));
    }
    let Some(by) = signer_from_bundle(relay, db, creds, entry.epoch).await? else {
        return Ok(None);
    };
    db.with_conn(|conn| {
        state::set_epoch_signer(conn, entry.epoch, by)?;
        let mut epochs = unverified_epochs(conn)?;
        for e in epochs
            .iter_mut()
            .filter(|e| e.epoch == entry.epoch && e.by.is_empty())
        {
            e.by = by.to_hex();
        }
        store(conn, &epochs)
    })?;
    Ok(Some(by))
}

/// The maker of the bundle the server lists for `epoch`: the bundle opens with the key this device
/// holds for that epoch and its signature verifies with the key of the certificate it names, which
/// this store has pinned for a device that speaks and is not known to be gone (as the pickup
/// checks a bundle). Nothing is adopted from it: this device holds every key it carries.
async fn signer_from_bundle<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    epoch: u32,
) -> SyncResult<Option<DeviceId>> {
    let Some(key) = creds.keys.get(epoch) else {
        return Ok(None);
    };
    let (mut after, mut walked) = (0u32, 0usize);
    loop {
        let page = relay
            .rekeys(&creds.auth(), after, MAX_REKEY_PAGE)
            .await
            .map_err(SyncError::from)?;
        for rekey in &page.rekeys {
            walked += 1;
            if walked > super::pickup::MAX_BUNDLES_PER_WALK || rekey.rotation <= after {
                return Ok(None);
            }
            after = rekey.rotation;
            let Ok(header) = bundle::peek(&rekey.bundle, &creds.vault_id.0) else {
                continue;
            };
            if header.to_epoch != epoch {
                continue;
            }
            let Ok(opened) = bundle::open_body_with_key(&rekey.bundle, &creds.vault_id.0, &key)
            else {
                continue;
            };
            let cert = opened.signer().clone();
            // As the pickup checks a bundle's signer: pinned with this certificate, trusted and
            // not left out for its issuer (`trust::speaker`), and not known here to be gone.
            let by = cert.body.device;
            let pinned = db.with_conn(|conn| {
                if super::pickup::known_gone(conn, by)? {
                    return Ok(None);
                }
                trust::speaker(conn, &cert)
            })?;
            if let Some(pinned) = pinned {
                if opened.verify(&pinned.sign_pub).is_ok() {
                    return Ok(Some(by));
                }
            }
        }
        if !page.more || page.rekeys.is_empty() {
            return Ok(None);
        }
    }
}

/// Whether an envelope sealed under `sealed` may sit at `position`, by the heads this device
/// holds: not above the head of a later key change. An honest device above that head writes
/// under the later key, and the server takes no write with a retired token; so a record found
/// there under an older key was placed by a device that key change cut off, a maker removed by
/// the takeover of its own change for one (audit of 2026-12-21, F5). A head the server lied
/// about can only make this say no, and the entry waits.
fn key_fits_position(heads: &BTreeMap<u32, u64>, sealed: Option<u32>, position: u64) -> bool {
    let Some(sealed) = sealed else {
        return false;
    };
    !heads
        .iter()
        .any(|(epoch, head)| *epoch > sealed && position > *head)
}

/// The signed head an op carries, if it is sealed under `epoch` or later, opens with a key this
/// device holds and holds a changeset with one.
fn signed_head_in(creds: &Credentials, op: &PulledOp, epoch: u32) -> Option<HeadRecord> {
    if envelope_epoch(&op.ct).is_none_or(|sealed| sealed < epoch) {
        return None;
    }
    let json = open_op(|e| creds.keys.get(e), &creds.vault_id.0, &op.ct).ok()?;
    let cs = changeset::from_json(&json).ok()?;
    HeadRecord::decode(cs.rekey_head.as_deref()?).ok()
}

/// `entry`'s head is verified at `head`: a cursor that had already passed it when the key was
/// adopted is reported (the server hid the key change from this device).
fn note_verified(conn: &Connection, entry: &UnverifiedEpoch, head: u64) -> Result<()> {
    log::info!("[SYNC] The start of key epoch {} is verified", entry.epoch);
    if entry.after > head {
        log::warn!(
            "[SYNC] This device applied changes past the start of key epoch {}: the server hid \
             the key change from it",
            entry.epoch
        );
        super::write_key_change_overrun(
            conn,
            &KeyChangeOverrun {
                epoch: entry.epoch,
                head,
                through: entry.after,
            },
        )?;
    }
    Ok(())
}

/// After a snapshot restore at relay position `seq` (in its savepoint): a provisional head the
/// snapshot's `Keys` record names alike is verified when the snapshot lies at or past it (only a
/// holder of that epoch's key can name it there, since the record carries the key, a dumper names
/// only heads it verified, and a device at or past the head has no range to check); the look-ahead
/// of every other one starts at `seq`, below which the server pruned the ops.
pub(crate) fn after_restore(conn: &Connection, seq: u64, heads: &[(u32, u64)]) -> Result<()> {
    let epochs = unverified_epochs(conn)?;
    if epochs.is_empty() {
        return Ok(());
    }
    let mut left = Vec::new();
    for mut entry in epochs {
        // Only `verify_own` settles this device's own head: it has to sign it.
        if entry.own_pending {
            left.push(entry);
            continue;
        }
        let named = heads
            .iter()
            .find(|(epoch, head)| *epoch == entry.epoch && entry.head.is_none_or(|h| h == *head));
        if let Some((_, head)) = named.filter(|(_, head)| !entry.refuted && seq >= *head) {
            note_verified(conn, &entry, *head)?;
            continue;
        }
        entry.scanned = entry.scanned.max(seq);
        left.push(entry);
    }
    store(conn, &left)
}

/// What `settle` made of a signed record.
enum Settled {
    Verified,
    Refuted,
    /// The range could not be read to its end: the entry stays.
    Waiting,
}

/// What a found record asks of this device.
enum Plan {
    Refute,
    /// This device's watermark is at or past the head: nothing to read.
    PastHead,
    /// Read the range `(record.base, record.head]` and compare it.
    ReadRange,
}

/// The numbers of `record` against `entry` and this device's watermark (no network).
fn plan_of(conn: &Connection, entry: &UnverifiedEpoch, record: &HeadRecord) -> Result<Plan> {
    let mut matches = record.from_epoch.checked_add(1) == Some(record.to_epoch)
        && record.base <= record.head
        && entry.head.is_none_or(|head| head == record.head)
        && entry
            .rotation
            .is_none_or(|rotation| rotation == record.rotation);
    if matches && entry.head.is_none() {
        // A Kit joiner takes the record's head; one recorded here differently refutes it.
        matches = state::epochs(conn)?
            .get(&entry.epoch)
            .is_none_or(|held| *held == record.head);
    }
    if !matches {
        return Ok(Plan::Refute);
    }
    // The watermark, not the place: a held op above the head says nothing of the positions
    // between the cursor and it.
    let mark = seen::watermark(conn)?.unwrap_or(0);
    Ok(if mark >= record.head {
        Plan::PastHead
    } else {
        Plan::ReadRange
    })
}

/// A signed head found for `entry` (module doc): its numbers match and the range, read by this
/// device from the signed base, has the signed count and digest (the entry goes, with the notes
/// stored), or not (the entry is refuted and nothing of the range is applied). A device whose
/// watermark is at or past the head reads nothing. The read is a network call, made outside any
/// connection hold; notes, base and the entry's removal go in one savepoint only after count and
/// digest matched.
async fn settle<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    entry: &UnverifiedEpoch,
    record: &HeadRecord,
    now: i64,
) -> SyncResult<Settled> {
    let refuted = || {
        log::warn!(
            "[SYNC] The sync server reported another start for key epoch {} than its signer",
            entry.epoch
        );
        db.with_conn(|conn| mark_refuted(conn, entry.epoch))
            .map(|()| Settled::Refuted)
            .map_err(SyncError::from)
    };
    let (plan, waits, signed) = db.with_conn(|conn| {
        let plan = plan_of(conn, entry, record)?;
        let waits = !matches!(plan, Plan::Refute)
            && takeover_waits_for_a_look(conn, &unverified_epochs(conn)?, record)?;
        Ok((plan, waits, signed_ranges_named(conn, record)?))
    })?;
    // A takeover that names a key change whose signed range this device holds is read even from
    // past its head: what its maker signed below that head is what the taker's range must hold
    // there (`signed_ranges_stand`). A device that cannot read it (pruned, too long) goes on as
    // one past the head always did.
    let witness = matches!(plan, Plan::PastHead) && !signed.is_empty();
    let notes = match (plan, waits) {
        (Plan::Refute, _) => return refuted(),
        (_, true) => {
            log::info!("[SYNC] A takeover waits for this device's first look");
            return Ok(Settled::Waiting);
        }
        (Plan::PastHead, _) if !witness => None,
        (Plan::PastHead | Plan::ReadRange, _) => {
            let read = range::read_range(
                relay,
                &creds.auth(),
                record.base,
                record.head,
                MAX_PULL_PAGES,
            )
            .await;
            match read {
                Ok(RangeRead::Complete(notes)) => {
                    let fits = u32::try_from(notes.len()).is_ok_and(|n| n == record.count)
                        && range::range_digest(
                            &creds.vault_id.0,
                            record.to_epoch,
                            record.base,
                            record.head,
                            &notes,
                        )
                        .is_ok_and(|digest| digest == record.digest);
                    if !fits {
                        log::warn!(
                            "[SYNC] The changes below the start of key epoch {} are not the ones its signer saw",
                            entry.epoch
                        );
                        return refuted();
                    }
                    if !db.with_conn(|conn| signed_ranges_stand(conn, &signed, record, &notes))? {
                        log::warn!(
                            "[SYNC] A takeover holds, below the start of a key change it names, \
                             other changes than that key change's maker signed: it is refused"
                        );
                        return refuted();
                    }
                    // A device past the head keeps no range, as ever.
                    (!witness).then_some(notes)
                }
                Ok(RangeRead::More { .. }) | Err(SyncError::SnapshotRequired) if witness => {
                    log::info!(
                        "[SYNC] The range of a takeover could not be read from past its head: \
                         it is verified without that check"
                    );
                    None
                }
                Ok(RangeRead::More { scanned }) => {
                    log::info!(
                        "[SYNC] The range of key epoch {} is longer than one read ({scanned})",
                        entry.epoch
                    );
                    return Ok(Settled::Waiting);
                }
                // The server pruned above the base: a snapshot under the new key that names the
                // head settles it (`after_restore`).
                Err(SyncError::SnapshotRequired) => {
                    log::info!("[SYNC] The range of key epoch {} was pruned", entry.epoch);
                    return Ok(Settled::Waiting);
                }
                Err(error) => return Err(error),
            }
        }
    };
    db.with_conn(|conn| commit(conn, entry, record, notes.as_deref(), now))
        .map_err(SyncError::from)
}

/// The key changes `record`, a takeover, names whose signed range this device holds (it signed
/// the change itself, or verified it by reading the range): `(epoch, base, head)`.
fn signed_ranges_named(conn: &Connection, record: &HeadRecord) -> Result<Vec<(u32, u64, u64)>> {
    let Some(span) = record.takes_over() else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for (epoch, head) in state::epochs(conn)?.range(span) {
        if let Some(base) = range::base_of(conn, *epoch)? {
            out.push((*epoch, base, *head));
        }
    }
    Ok(out)
}

/// Whether the range of a takeover (`notes`, as read from `record.base`) holds, below the head of
/// every key change in `signed`, exactly what this device holds as signed there: the same
/// positions with the same hashes. The log at or below a key change's head does not change on an
/// honest server once the key has changed, so anything else there was put in, taken out or
/// replaced after its maker signed (audit of 2026-12-21, finding F1; ADR 0042).
fn signed_ranges_stand(
    conn: &Connection,
    signed: &[(u32, u64, u64)],
    record: &HeadRecord,
    notes: &[range::RangeNote],
) -> Result<bool> {
    for &(epoch, base, head) in signed {
        let lo = base.max(record.base);
        let hi = head.min(record.head);
        if lo >= hi {
            continue;
        }
        let theirs = notes.iter().filter(|n| n.pos > lo && n.pos <= hi);
        if !theirs.eq(range::notes_between(conn, epoch, lo, hi)?.iter()) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Marks `epoch`'s entry refuted: `keyChangeUnverified` for good.
fn mark_refuted(conn: &Connection, epoch: u32) -> Result<()> {
    let mut epochs = unverified_epochs(conn)?;
    for e in epochs.iter_mut().filter(|e| e.epoch == epoch) {
        e.refuted = true;
    }
    store(conn, &epochs)
}

/// The head of `entry` is verified (`notes`: the range this device read, `None` when it was at or
/// past the head): in one savepoint the epoch's start is recorded (a Kit joiner's has none yet),
/// the notes and base stored, the signer recorded and the entry removed. `Refuted` when the
/// record's head contradicts one recorded meanwhile: the entry is refuted then. `Waiting`, with
/// nothing written, when the record is a takeover and a first look it depends on is still to come
/// (`takeover_waits_for_a_look`).
fn commit(
    conn: &Connection,
    entry: &UnverifiedEpoch,
    record: &HeadRecord,
    notes: Option<&[range::RangeNote]>,
    now: i64,
) -> Result<Settled> {
    in_savepoint(conn, "sync_settle_head", || {
        let mut epochs = unverified_epochs(conn)?;
        let waiting = |e: &UnverifiedEpoch| e.epoch == entry.epoch && !e.own_pending;
        if !epochs.iter().any(waiting) {
            // Settled meanwhile.
            return Ok(Settled::Verified);
        }
        if takeover_waits_for_a_look(conn, &epochs, record)? {
            return Ok(Settled::Waiting);
        }
        if withheld_own_record(conn, record)? {
            // The server held this device's record for a key change the takeover names, in time
            // for the taker to find it, and the taker did not: the server kept it back.
            log::warn!(
                "[SYNC] A takeover names a key change this device signed and the sync server \
                 held its record: the takeover is refused"
            );
            mark_refuted(conn, entry.epoch)?;
            return Ok(Settled::Refuted);
        }
        let recorded =
            state::record_epoch(conn, entry.epoch, record.head, Some(record.signer), now)?;
        if recorded == state::EpochRecord::Differs {
            mark_refuted(conn, entry.epoch)?;
            return Ok(Settled::Refuted);
        }
        state::set_epoch_signer(conn, entry.epoch, record.signer)?;
        if let Some(notes) = notes {
            range::store_notes(conn, entry.epoch, record.base, notes)?;
        }
        epochs.retain(|e| !waiting(e));
        drop_taken_over(conn, &mut epochs, record)?;
        store(conn, &epochs)?;
        note_verified(conn, entry, record.head)?;
        // Every device that verified a key change owes the vault a snapshot under the new key
        // when the vault has none above its head (rule 10).
        state::owe_snapshot(conn, entry.epoch)?;
        Ok(Settled::Verified)
    })
}

/// A verified takeover (`record` takes over `over..to_epoch`, takeover design §2.3, in the
/// savepoint of `commit`): every unverified entry of this device for an epoch in that span is
/// removed, its own unsigned one included, and the epoch is marked as taken over by the record's
/// `to_epoch` (`state::mark_taken_over`). Left alone: a refuted entry (the device stays in
/// `keyChangeUnverified`), an epoch this device holds as verified or not at all (it has no entry),
/// and an entry whose head, as this device holds it (the entry's, else `sync_epochs`'), is above
/// the record's head or unknown: the record is not a takeover of that change, whatever `over`
/// says. A version-2 record takes nothing over.
fn drop_taken_over(
    conn: &Connection,
    epochs: &mut Vec<UnverifiedEpoch>,
    record: &HeadRecord,
) -> Result<()> {
    let Some(span) = record.takes_over() else {
        return Ok(());
    };
    let held = state::epochs(conn)?;
    let mut taken = Vec::new();
    epochs.retain(|e| match taken_head(e, &span, &held, record) {
        Some(head) => {
            taken.push((e.clone(), head));
            false
        }
        None => true,
    });
    for (entry, head) in taken {
        state::mark_taken_over(conn, entry.epoch, record.to_epoch)?;
        // As its own verification would have (`note_verified`): a cursor that had passed the
        // dropped head when the key was taken means the server hid that key change from this
        // device, and the person is told (`KeyChangeOverrun`). The entry of this device's own
        // change starts at its base, which is never above its head.
        note_verified(conn, &entry, head)?;
        log::info!(
            "[SYNC] The start of key epoch {} was taken over by key epoch {}",
            entry.epoch,
            record.to_epoch
        );
    }
    Ok(())
}

/// The head of `entry` when the takeover `record` (span `span`) drops it, else `None`: the entry's
/// own head, else the one in `sync_epochs`, at or below the record's head; never a refuted entry.
fn taken_head(
    entry: &UnverifiedEpoch,
    span: &std::ops::Range<u32>,
    held: &BTreeMap<u32, u64>,
    record: &HeadRecord,
) -> Option<u64> {
    if !span.contains(&entry.epoch) || entry.refuted {
        return None;
    }
    entry
        .head
        .or_else(|| held.get(&entry.epoch).copied())
        .filter(|head| *head <= record.head)
}

/// Whether the takeover `record` has to wait for a first look of this device (review of plan
/// task 5): the look of its own entry, or of an entry it would drop, is still `Pending`. The look
/// is what binds the positions of a stretch that the taker's signature does not cover (takeover
/// design §2.2, c), and an entry that is gone is never looked at, so nothing is dropped unlooked:
/// the record is not taken in this round, and the next round looks first (`look` runs before
/// `verify_heads`). A look that was given up (`Look::None`) is no look to wait for. A version-2
/// record never waits.
fn takeover_waits_for_a_look(
    conn: &Connection,
    epochs: &[UnverifiedEpoch],
    record: &HeadRecord,
) -> Result<bool> {
    let Some(span) = record.takes_over() else {
        return Ok(false);
    };
    let held = state::epochs(conn)?;
    Ok(epochs.iter().any(|e| {
        e.look == Look::Pending
            && !e.own_pending
            && (e.epoch == record.to_epoch || taken_head(e, &span, &held, record).is_some())
    }))
}

/// A device that holds a head for an epoch without a range stored for it and whose watermark
/// (`mark`, `seen::watermark`) is below that head has not checked what lies between (spec §2.3
/// step 8): it gets an entry for the epoch (no rotation, the head from `sync_epochs`, `after` and
/// `scanned` at the watermark) that finds the signed record and settles like any other.
///
/// An epoch marked as taken over (`state::taken_over_by`) gets no entry, whatever `replaced` is.
/// An epoch whose entry is refuted or is this device's own is left alone. With `replaced` false
/// (a join, a merge restore) so is one that has an entry or a stored range. With `replaced` true
/// (the profile was replaced, spec §2.3 step 6) every epoch whose head lies above `mark` starts
/// again: the range stored before goes (`range::forget`), and a waiting entry is made anew at the
/// new place.
pub(crate) fn require_ranges(conn: &Connection, mark: u64, replaced: bool) -> Result<()> {
    let mut epochs = unverified_epochs(conn)?;
    let mut changed = false;
    for (epoch, head) in state::epochs(conn)? {
        if epoch == 0 || head <= mark {
            continue;
        }
        if state::taken_over_by(conn, epoch)?.is_some() {
            continue;
        }
        let existing = epochs.iter().find(|e| e.epoch == epoch);
        if existing.is_some_and(|e| e.refuted || e.own_pending) {
            continue;
        }
        if existing.is_some() && !replaced {
            continue;
        }
        if !replaced && range::base_of(conn, epoch)?.is_some() {
            continue;
        }
        range::forget(conn, epoch)?;
        epochs.retain(|e| e.epoch != epoch);
        epochs.push(UnverifiedEpoch {
            epoch,
            head: Some(head),
            rotation: None,
            by: state::epoch_signer(conn, epoch)?
                .map(|by| by.to_hex())
                .unwrap_or_default(),
            after: mark,
            scanned: mark,
            refuted: false,
            own_pending: false,
            look: Look::default(),
            format: ENTRY_FORMAT,
            over: None,
        });
        changed = true;
    }
    if changed {
        epochs.sort_by_key(|e| e.epoch);
        store(conn, &epochs)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::sync::identity::{new_sign_seed, sign_pub};
    use range::RangeNote;

    /// The real digest of the two-note range, tied to the frozen constant of `range.rs`.
    fn two_note_digest() -> [u8; 32] {
        let notes = [
            RangeNote {
                pos: 11,
                hash: [0xaa; 32],
            },
            RangeNote {
                pos: 13,
                hash: [0xbb; 32],
            },
        ];
        let digest = range::range_digest(&[0x22; 16], 4, 10, 13, &notes).expect("digest");
        assert_eq!(hex(&digest), range::FROZEN_TWO_NOTE_DIGEST);
        digest
    }

    fn sample(seed: &SignSeed) -> HeadRecord {
        HeadRecord::sign(
            [0x22; 16],
            DeviceId([1; 16]),
            3,
            4,
            9,
            13,
            10,
            2,
            two_note_digest(),
            seed,
        )
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn the_signed_head_is_frozen_byte_for_byte() {
        let seed = SignSeed::from_bytes(zeroize::Zeroizing::new([0x77; 32]));
        let record = sample(&seed);
        let signed = record.signed_bytes();
        assert_eq!(signed.len(), SIGNED_LEN);
        assert_eq!(signed[83..115], two_note_digest());
        assert_eq!(
            hex(&signed),
            "6d6f6f6e792072656b657920686561642076322222222222222222222222222222222201010101010101010101010101010101000000030000000400000009000000000000000d000000000000000a000000020c4975dbc30e2f9866ff89c16bdd9d42330faf65f2e5e009a7b2ddd98b08e870"
        );
        assert_eq!(
            hex(&record.encode()),
            "6d6f6f6e792072656b657920686561642076322222222222222222222222222222222201010101010101010101010101010101000000030000000400000009000000000000000d000000000000000a000000020c4975dbc30e2f9866ff89c16bdd9d42330faf65f2e5e009a7b2ddd98b08e870ac8071ec7de095282ab9578ff132bfeed6dc43fb646fb8fd8492bdcb32dde5ababe67e57dc0abb264debd694dedb58253a9e63210661ea155883288e43233a00"
        );
    }

    fn takeover_sample(seed: &SignSeed, over: u32) -> HeadRecord {
        HeadRecord::sign_takeover(
            [0x22; 16],
            DeviceId([1; 16]),
            3,
            4,
            9,
            13,
            10,
            2,
            two_note_digest(),
            over,
            seed,
        )
        .expect("over within bounds")
    }

    /// Version 3 layout (offsets in the 119 signed bytes): domain "moony rekey head v3" 0..19,
    /// vault_id 0x22*16 19..35, signer 0x01*16 35..51, from_epoch 3 51..55, to_epoch 4 55..59,
    /// rotation 9 59..63, head 13 63..71, base 10 71..79, count 2 79..83, digest 83..115 (the
    /// version-2 digest), over 3 115..119 (`00000003`); then the 64-byte signature, 183 in all.
    /// It is the version-2 vector with the domain's last byte `32` -> `33` and `over` appended.
    #[test]
    fn the_takeover_record_is_frozen_byte_for_byte() {
        let seed = SignSeed::from_bytes(zeroize::Zeroizing::new([0x77; 32]));
        let record = takeover_sample(&seed, 3);
        let signed = record.signed_bytes();
        assert_eq!(signed.len(), SIGNED_LEN_V3);
        assert_eq!(signed.len(), 119);
        assert_eq!(signed[83..115], two_note_digest());
        assert_eq!(signed[115..119], [0, 0, 0, 3]);
        assert_eq!(
            hex(&signed),
            "6d6f6f6e792072656b657920686561642076332222222222222222222222222222222201010101010101010101010101010101000000030000000400000009000000000000000d000000000000000a000000020c4975dbc30e2f9866ff89c16bdd9d42330faf65f2e5e009a7b2ddd98b08e87000000003"
        );
        let encoded = record.encode();
        assert_eq!(encoded.len(), 183);
        assert_eq!(encoded.len(), HEAD_LEN_V3);
        assert_eq!(
            hex(&encoded),
            "6d6f6f6e792072656b657920686561642076332222222222222222222222222222222201010101010101010101010101010101000000030000000400000009000000000000000d000000000000000a000000020c4975dbc30e2f9866ff89c16bdd9d42330faf65f2e5e009a7b2ddd98b08e870000000030d7f3707ff16f4c7b58ad221566959d09f4c30f134c31139c2bce24f5bb43f93d1346e55f9f0f629dfdf3c90381841972c56e9eb7504f3008671d41ce165540a"
        );
    }

    #[test]
    fn a_version_2_record_still_decodes_and_verifies() {
        let seed = new_sign_seed().expect("seed");
        let record = sample(&seed);
        assert_eq!(record.over, None);
        assert_eq!(record.takes_over(), None);
        let bytes = record.encode();
        assert_eq!(bytes.len(), 179);
        let back = HeadRecord::decode(&bytes).expect("decodes");
        assert_eq!(back, record);
        back.verify(&sign_pub(&seed)).expect("verifies");
    }

    #[test]
    fn a_takeover_record_round_trips() {
        let seed = new_sign_seed().expect("seed");
        for over in 1..=3 {
            let record = takeover_sample(&seed, over);
            assert_eq!(record.over, Some(over));
            assert_eq!(record.takes_over(), Some(over..4));
            let back = HeadRecord::decode(&record.encode()).expect("decodes");
            assert_eq!(back, record);
            back.verify(&sign_pub(&seed)).expect("verifies");
        }
        let other = new_sign_seed().expect("seed");
        assert!(takeover_sample(&seed, 2).verify(&sign_pub(&other)).is_err());
    }

    #[test]
    fn over_out_of_bounds_is_refused() {
        let seed = new_sign_seed().expect("seed");
        let sign = |over| {
            HeadRecord::sign_takeover(
                [0x22; 16],
                DeviceId([1; 16]),
                3,
                4,
                9,
                13,
                10,
                2,
                two_note_digest(),
                over,
                &seed,
            )
        };
        assert!(sign(0).is_err());
        assert!(sign(4).is_err());
        assert!(sign(3).is_ok());
        // a record carrying such an `over` with a valid signature is refused by decode too
        for over in [0u32, 4, u32::MAX] {
            let mut record = takeover_sample(&seed, 3);
            record.over = Some(over);
            record.sig = seed.sign(&record.signed_bytes());
            assert!(HeadRecord::decode(&record.encode()).is_err(), "over {over}");
        }
    }

    #[test]
    fn a_flipped_byte_anywhere_in_a_takeover_record_fails() {
        let seed = new_sign_seed().expect("seed");
        let bytes = takeover_sample(&seed, 2).encode();
        assert_eq!(bytes.len(), HEAD_LEN_V3);
        for at in 0..HEAD_LEN_V3 {
            let mut changed = bytes.clone();
            changed[at] ^= 1;
            match HeadRecord::decode(&changed) {
                Err(_) => {}
                Ok(decoded) => {
                    assert!(decoded.verify(&sign_pub(&seed)).is_err(), "byte {at}")
                }
            }
        }
        // the four bytes of `over` in particular: a decodable change must not verify
        let mut changed = bytes.clone();
        changed[118] ^= 3; // 2 -> 1, still within bounds
        let decoded = HeadRecord::decode(&changed).expect("in bounds");
        assert!(decoded.verify(&sign_pub(&seed)).is_err());
    }

    #[test]
    fn a_version_2_record_cannot_be_read_as_version_3() {
        let seed = new_sign_seed().expect("seed");
        // version-2 bytes under the version-3 domain: wrong length
        let mut v2 = sample(&seed).encode();
        v2[18] = b'3';
        assert!(HeadRecord::decode(&v2).is_err());
        // version-2 bytes padded to the version-3 length under the version-2 domain
        let mut padded = sample(&seed).encode();
        padded.extend_from_slice(&[0; 4]);
        assert!(HeadRecord::decode(&padded).is_err());
    }

    #[test]
    fn a_version_3_record_cannot_be_read_as_version_2() {
        let seed = new_sign_seed().expect("seed");
        // version-3 bytes under the version-2 domain: wrong length
        let mut v3 = takeover_sample(&seed, 2).encode();
        v3[18] = b'2';
        assert!(HeadRecord::decode(&v3).is_err());
        // truncated to the version-2 length under the version-3 domain
        let mut cut = takeover_sample(&seed, 2).encode();
        cut.truncate(HEAD_LEN);
        assert!(HeadRecord::decode(&cut).is_err());
        // a version-2 signature never verifies a version-3 body and the reverse
        let v2 = sample(&seed);
        let mut as_v3 = v2.clone();
        as_v3.over = Some(2);
        assert!(as_v3.verify(&sign_pub(&seed)).is_err());
        let mut as_v2 = takeover_sample(&seed, 2);
        as_v2.over = None;
        assert!(as_v2.verify(&sign_pub(&seed)).is_err());
    }

    #[test]
    fn a_signed_head_v2_round_trips_and_a_changed_byte_does_not_verify() {
        let seed = new_sign_seed().expect("seed");
        let record = sample(&seed);
        let bytes = record.encode();
        assert_eq!(bytes.len(), HEAD_LEN);
        let back = HeadRecord::decode(&bytes).expect("decodes");
        assert_eq!(back, record);
        back.verify(&sign_pub(&seed)).expect("verifies");
        // every signed byte (the domain ones do not even decode) and every signature byte
        for at in 0..HEAD_LEN {
            let mut changed = bytes.clone();
            changed[at] ^= 1;
            match HeadRecord::decode(&changed) {
                Err(_) => assert!(at < HEAD_DOMAIN.len(), "byte {at} must decode"),
                Ok(decoded) => {
                    assert!(decoded.verify(&sign_pub(&seed)).is_err(), "byte {at}")
                }
            }
        }
        assert!(HeadRecord::decode(&bytes[1..]).is_err());
        let mut longer = bytes.clone();
        longer.push(0);
        assert!(HeadRecord::decode(&longer).is_err());
        let other = new_sign_seed().expect("seed");
        assert!(back.verify(&sign_pub(&other)).is_err());
    }

    fn entry_of(
        epoch: u32,
        head: Option<u64>,
        refuted: bool,
        own_pending: bool,
    ) -> UnverifiedEpoch {
        UnverifiedEpoch {
            epoch,
            head,
            rotation: None,
            by: String::new(),
            after: 0,
            scanned: 0,
            refuted,
            own_pending,
            look: Look::Pending,
            format: ENTRY_FORMAT,
            over: None,
        }
    }

    /// The takeover (`takeover_sample`: `to_epoch` 4, head 13) names epochs 1 to 3. A refused
    /// entry stays and stays unmarked: a refuted one (1), one whose head is above the record's,
    /// one with no head known, and any outside the span. The own unsigned entry (2) and one whose
    /// head is only in `sync_epochs` (3) go and are marked.
    #[test]
    fn a_takeover_drops_what_it_may_and_leaves_the_rest() {
        let conn = crate::services::sync::test_support::migrated();
        for (epoch, head) in [(1u32, 5u64), (2, 8), (3, 9), (4, 13)] {
            state::record_epoch(&conn, epoch, head, None, 1).expect("epoch");
        }
        let seed = new_sign_seed().expect("seed");
        let record = takeover_sample(&seed, 1);
        let mut epochs = vec![
            entry_of(1, Some(5), true, false),
            entry_of(2, Some(8), false, true),
            entry_of(3, None, false, false),
        ];
        drop_taken_over(&conn, &mut epochs, &record).expect("dropped");
        let left: Vec<(u32, bool)> = epochs.iter().map(|e| (e.epoch, e.refuted)).collect();
        assert_eq!(left, vec![(1, true)], "the refuted one stays");
        assert_eq!(state::taken_over_by(&conn, 1).expect("mark"), None);
        assert_eq!(state::taken_over_by(&conn, 2).expect("mark"), Some(4));
        assert_eq!(state::taken_over_by(&conn, 3).expect("mark"), Some(4));

        // A head above the record's, an unknown head and an epoch outside the span stay.
        let conn = crate::services::sync::test_support::migrated();
        state::record_epoch(&conn, 1, 40, None, 1).expect("epoch");
        let mut epochs = vec![
            entry_of(1, Some(40), false, false),
            entry_of(2, None, false, false),
            entry_of(4, Some(13), false, false),
        ];
        drop_taken_over(&conn, &mut epochs, &record).expect("dropped");
        assert_eq!(epochs.len(), 3);
        assert_eq!(state::taken_over_by(&conn, 1).expect("mark"), None);

        // A version-2 record takes nothing over.
        let mut epochs = vec![entry_of(2, Some(8), false, true)];
        drop_taken_over(&conn, &mut epochs, &sample(&seed)).expect("dropped");
        assert_eq!(epochs.len(), 1);
    }

    #[test]
    fn a_version_1_record_does_not_decode() {
        let seed = new_sign_seed().expect("seed");
        let mut bytes = sample(&seed).encode();
        bytes[18] = b'1';
        assert!(HeadRecord::decode(&bytes).is_err());
        // a real version-1 record: shorter, other domain
        let mut v1 = b"moony rekey head v1".to_vec();
        v1.extend_from_slice(&[0u8; 16 + 16 + 4 + 4 + 4 + 8 + 64]);
        assert!(HeadRecord::decode(&v1).is_err());
    }
}
