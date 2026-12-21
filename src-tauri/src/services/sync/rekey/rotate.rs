//! Removing devices on this device, which always changes the key (phase 5 spec §6.4, §10;
//! revision §2.5, §2.7, §4).
//!
//! `plan` lists what a removal would do (who gets the new key, who does not and why, which devices
//! the removed ones added, whether the Recovery Kit is replaced) and a consent hash over it;
//! `remove` rebuilds the plan, refuses one that changed (`validation.syncRemovalPlanChanged`) and
//! carries it out under `engine::exclusive`: a new key, the bundle (sealed to every recipient's
//! pinned box key, a notice to every removed device and to every device that left or was removed
//! without a cut-off, the vault's Kit named in it), the Kit envelope (every key, sealed to the
//! Kit that holds after the change: a new one when it is replaced), and the pending change
//! (`sync_state.rotation_pending`) stored before anything is sent; then any pairing in progress
//! is given up and the token rotates with the bundle and the envelope in one call. `200` commits
//! in one savepoint (`commit`); a lost race (`403 token_read_only`), `409 too_many_rotations`
//! and any other refusal wipe the pending change; no answer at all (the network, a timeout, a
//! server error, a rate limit) keeps it. A key change that removes no device makes a new Kit
//! ("Vytvořit novou sadu"), or is the automatic takeover below.
//!
//! A removal has two preconditions besides the person's consent. No key change may be pending, and
//! no head may be unverified, this device's own or another's (`check`:
//! `validation.syncChangeInProgress` for a change of this device, `validation.syncWaitingForDevice`
//! for another device's head; the same refusals cover a new Kit; one given up is
//! `validation.syncKeyRotated`), with one exception: a change that takes the unverified heads
//! over (next paragraph). And the range between
//! this device's cursor and the server's head must be one it can read to its end (spec
//! 2026-11-20-sync-audit-2-fixes-design §2.3 step 1, `range_is_readable`): the server's floor is
//! not above the cursor, and its head is not more than `REMOVAL_MAX_BEHIND` above it, else the
//! removal is refused before anything is written (`validation.syncRemovalNeedsSync`; a normal
//! round restores first). A longer range could never be read, so nobody would verify the head,
//! and the device being removed could make it that long by pushing while the remover does not
//! pull. The head is the server's and unauthenticated: a lie can only refuse. The vault's newest
//! snapshot is no precondition: the device being removed could keep moving it.
//!
//! **The takeover** (spec 2026-11-21-sync-key-change-takeover-design §2.3, ADR 0042). A key change
//! whose maker never signs its head would hold every other device for good. A device that waits
//! finishes it by making a key change of its own whose signed head (record version 3) names every
//! epoch it held unverified (`Plan::takeover`, `PendingChange::over`, `head::verify_own`). Two
//! requests may do it. The person's removal of the device that did not finish, the maker of the
//! newest unverified head (`removal_takeover`): at once, with the usual plan and consent, which
//! says that it takes over and from which epoch. And the automatic takeover in a round
//! (`take_over_if_due`), which removes nobody, makes no Kit, asks nobody and shows nothing: after
//! every unverified head has waited `view::WAITING_AFTER_SECS` and this device's own delay
//! (`takeover_delay`, up to six hours, so the waiting devices do not all start together), not
//! within `TAKEOVER_MIN_GAP_SECS` of this device's last one, and an hour after a try that did not
//! happen. Both need this device's first look of every head done (`head::look`), no refuted head,
//! no change of its own in progress, and every key change from the lowest unverified one up to
//! the current key unverified here (`takeable_entries`: the record names them all, and a head
//! this device verified must not be dropped elsewhere on its word); both read the looked
//! stretches again before the rotation is sent (`preflight`) and send nothing when the server
//! shows there anything but what the look saw (`validation.syncTakeoverServerChanged` for the
//! removal). A removal that cannot take over
//! from here answers `validation.syncTakeoverNotHere`. The automatic takeover refuses a change
//! that would have to make a new Kit, leaves no notice when it does not happen, and after a lost
//! race leaves the winner's change to its round.
//!
//! The pending change records the base, this device's cursor when it was first sent (version 3 of
//! the stored value): the range its signed head binds starts there, and a lost answer commits with
//! the same base. A takeover is stored as version 4, with the lowest epoch it takes over; one
//! that did not land is sent again only while it still stands (`takeover_still_stands`, after a
//! fresh look for the records and the same fresh read of the looked stretches), else dropped. A
//! stored version-2 value, written before the base existed, is not resolved: it is wiped with the
//! notice that the removal was not done.
//!
//! A pending change is resolved at every engine start and at the start of every round, before
//! anything else and with no person needed (the consent was given): the new token reads the vault
//! → the change landed, commit it with the head of its bundle; the new token is unknown (`401`) →
//! it did not land, send it again (its Kit part unchanged); a retired token then (`403`) → its own
//! bundle on the server means it landed after all (commit), else another device changed the key
//! first. A change a resolution ends without it happening leaves a notice
//! (`rekey::RemovalNotDone`).
//!
//! The commit is provisional about the head: it makes the new key current and records the head as
//! not verified (`head::note_own_unverified`) and queues nothing. Straight after it,
//! `finish_own_head` reads the range and signs what it found (`head::verify_own`); when that
//! cannot finish the device holds still, and every round tries again. While the change is pending,
//! or its head is unsigned, no round pushes, seals again or uploads a snapshot. The pending JSON
//! holds the new key and the new Kit's token (never its seed): it is written and read only here,
//! in wiped buffers, and never logged.
//!
//! What the remover had not sent is sealed again under the new key by its next round
//! (`reseal`), once its pull has passed the rotation point and its own head is signed; a crash
//! after the commit leaves that to the first round.

use std::collections::BTreeSet;
use std::fmt;
use std::path::Path;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use super::bundle::{self, BundleInput, KitPart, Notice, OldKey, Reason, Recipient};
use super::kit::{self, KitStorage, NewKit};
use super::pickup::{self, Pickup};
use super::range::{self, RangeRead};
use super::{device_name, head, write_removal_not_done, RemovalNotDone};
use crate::error::{AppError, Result};
use crate::services::sync::capture::guard;
use crate::services::sync::engine::pull::{MAX_PULL_PAGES, PULL_PAGE};
use crate::services::sync::engine::{self, ConnAccess};
use crate::services::sync::envelope::vault_token;
use crate::services::sync::error::{SyncError, SyncResult};
use crate::services::sync::hlc::DeviceId;
use crate::services::sync::identity::trust::{self, TrustEntry, TrustState};
use crate::services::sync::identity::{self, CertKind, Certificate, Record, RecordType};
use crate::services::sync::in_savepoint;
use crate::services::sync::keys::{self, Credentials, SecretString, VaultAuth};
use crate::services::sync::relay::{KitRotation, Relay, RelayError, Rotated, MAX_REKEY_PAGE};
use crate::services::sync::state::{self, EpochRecord};
use crate::services::sync::view::{adopted_at, WAITING_AFTER_SECS};

/// How long after this device first verified a device it counts as recently added (30 days,
/// inclusive), spec §5.1, owner decision D3.
pub const RECENT_ADDED_SECS: i64 = 30 * 24 * 60 * 60;
pub const PLAN_CHANGED: &str = "validation.syncRemovalPlanChanged";
pub const ROTATION_RACED: &str = "validation.syncRotationRaced";
pub const TOO_MANY_KEY_CHANGES: &str = "validation.syncTooManyKeyChanges";
pub const REMOVAL_UNSUPPORTED: &str = "validation.syncRemovalUnsupported";
pub const REMOVE_THIS_DEVICE: &str = "validation.syncRemoveThisDevice";
/// The range between this device's cursor and the server's head cannot be read to its end (the
/// server no longer keeps it, or it is too long): a normal round catches up or restores first
/// (spec 2026-11-20-sync-audit-2-fixes-design §2.3 step 1).
pub const REMOVAL_NEEDS_SYNC: &str = "validation.syncRemovalNeedsSync";
/// How far the server's head may lie above this device's cursor for a removal: half of what one
/// read of the range returns (`MAX_PULL_PAGES` pages of `PULL_PAGE`). A longer range could never
/// be read to its end, so nobody would verify the head.
pub const REMOVAL_MAX_BEHIND: u64 = (MAX_PULL_PAGES as u64 * PULL_PAGE as u64) / 2;
/// Another device's key change waits for its signed head, and this request is not the takeover
/// of it (takeover design §3): it finishes by itself, the person is told to try again then.
pub const WAITING_FOR_DEVICE: &str = "validation.syncWaitingForDevice";
/// The removal of the device that did not finish cannot take its key change over from this
/// device: a first look is pending, given up or was not possible, the device is too far behind,
/// or it holds a head it refuted.
pub const TAKEOVER_NOT_HERE: &str = "validation.syncTakeoverNotHere";
/// The server's log no longer holds what this device first saw in the stretch of that key change.
pub const TAKEOVER_SERVER_CHANGED: &str = "validation.syncTakeoverServerChanged";
/// The most a device's own delay before an automatic takeover can be (takeover design §2.3).
pub const TAKEOVER_DELAY_MAX_SECS: i64 = 6 * 3600;
/// The least time between two automatic takeovers of one device.
pub const TAKEOVER_MIN_GAP_SECS: i64 = 7 * 86_400;
/// The least time between two tries of an automatic takeover that did not happen (the server
/// refused or did not answer, the looked stretches differ, the device is too far behind).
pub const TAKEOVER_RETRY_SECS: i64 = 3600;
const CHANGES_PAUSED: &str = "validation.syncChangesPaused";
const NOT_SET_UP: &str = "validation.syncSetupIncomplete";
const IN_PROGRESS: &str = "validation.syncChangeInProgress";
const KEY_ROTATED: &str = "validation.syncKeyRotated";

/// Whether, and why, a removal replaces the Recovery Kit (revision §2.7, §4.2; the wire's
/// `replacesKit`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReplacesKit {
    /// The Kit stays (or the vault has none and none is asked for).
    No,
    /// The Kit was copied or saved to a file on a device being removed: its creator.
    CreatorRemoved,
    /// The Kit is in a folder that syncs to a cloud, and a device is being removed.
    Cloud,
    /// The person asked for a new Kit ("Vytvořit novou sadu").
    Asked,
    /// This device has no Kit it can seal to, but the sync server holds one for the vault (or a
    /// Kit is `trusted` here that cannot be sealed to: silenced for its creator, or one of two):
    /// the change makes a new Kit, which replaces the server's (review of Task 17, M1; a setup
    /// whose Kit the server refused, `setup::FinishSetup::KitNotRegistered`, ends here too).
    Missing,
}

impl ReplacesKit {
    fn as_u8(self) -> u8 {
        match self {
            ReplacesKit::No => 0,
            ReplacesKit::CreatorRemoved => 1,
            ReplacesKit::Cloud => 2,
            ReplacesKit::Asked => 3,
            ReplacesKit::Missing => 4,
        }
    }
}

/// What a removal would do, as the person confirms it (revision §4.2, §4.3).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plan {
    /// This device's key epoch.
    pub epoch: u32,
    /// The devices removed, ascending (those asked for and the ticked ones).
    pub removing: Vec<DeviceId>,
    /// Who gets the new key (this device included), each sealed to its pinned box key.
    pub recipients: Vec<TrustEntry>,
    /// Every other device with its reason.
    pub excluded: Vec<(DeviceId, trust::ExclusionReason)>,
    /// Every `trusted` descendant of the removed devices through issuer links, at any depth (a
    /// device a removed one paired, what that one paired, …), Kit-joined ones included when the
    /// path runs through a Kit being replaced; not the devices asked for, nor this one. The
    /// person may tick them too ("Odebrat také"), which makes another plan.
    pub added_by_removing: Vec<DeviceId>,
    /// The members of `added_by_removing` that this device first verified (`pinned_at`, its own
    /// clock, never the certificate's date) within `RECENT_ADDED_SECS`, ascending; the dialog
    /// starts with these ticked. Not part of the consent: it covers the devices removed.
    pub recently_added: Vec<DeviceId>,
    /// The vault's Kit as it stands (sealed to when it stays, removed when it is replaced).
    pub kit: Option<TrustEntry>,
    pub replaces_kit: ReplacesKit,
    /// Other `trusted` Kits a change that makes a new Kit removes too (silenced for their
    /// creator, or a second one), so the new Kit is the only one (review of Task 17, I2); empty
    /// when the Kit stays.
    pub retired_kits: Vec<DeviceId>,
    /// The change carries no Kit part at all (no Kit here, none on the server as far as this
    /// device knows, none asked for): "Tímto odebráním se záchranná sada neaktualizuje" (R-31,
    /// review of Task 17, M1).
    pub kit_not_updated: bool,
    /// The lowest epoch of the unverified key changes this change takes over (the removal of the
    /// device that did not finish, `removal_takeover`; the automatic takeover); `None` for an
    /// ordinary change. Part of the consent.
    pub takeover: Option<u32>,
    /// Hex SHA-256 over the epoch, the removed devices, each recipient with its certificate's
    /// hash, the current Kit's certificate hash and `replaces_kit`.
    pub consent: String,
}

/// What `remove` (and `resolve_pending`) did. A new Kit (`kit`) is there only for the person who
/// made the change, once; a background resolution never has one (the seed was never stored).
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// The key changed to `epoch`.
    Changed {
        epoch: u32,
        removed: Vec<DeviceId>,
        kit: Option<NewKit>,
    },
    /// The sync server did not answer: the change is pending and completes by itself (a new Kit
    /// starts working then).
    Pending { kit: Option<NewKit> },
    /// Another device changed the key first and had already removed every device asked for
    /// (`by` its name).
    AlreadyRemoved { by: String },
    /// Another device changed the key first (`by` its name, when this device picked its change
    /// up); the person checks the new list and confirms again (O12).
    Raced { by: Option<String> },
    /// Another device changed the key first and removed this one: sync is off here.
    RemovedHere,
    /// The sync server took this device's change but it cannot complete here (its commit failed
    /// for good, or its bundle is no longer listed): the change is wiped and sync stays paused
    /// with `keyChangeUnverified` until it is turned off and joined again (review of Task 17, I2).
    Stuck,
}

/// The person's request: the devices removed (the ones asked for and the ticked ones), whether a
/// new Kit is asked for, and the plan's consent.
#[derive(Clone, Copy, Debug)]
pub struct Removal<'a> {
    pub removing: &'a [DeviceId],
    pub new_kit: bool,
    pub consent: &'a str,
}

fn validation(key: &str) -> AppError {
    AppError::Validation(key.to_string())
}

fn not_set_up() -> AppError {
    validation(NOT_SET_UP)
}

fn sorted(devices: &[DeviceId]) -> Vec<DeviceId> {
    let mut out = devices.to_vec();
    out.sort();
    out.dedup();
    out
}

/// Whether a key change of this device is pending (`sync_state.rotation_pending`).
pub fn pending(conn: &Connection) -> Result<bool> {
    let pending: Option<bool> = conn
        .query_row(
            "SELECT rotation_pending IS NOT NULL FROM sync_state WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    Ok(pending.unwrap_or(false))
}

/// The devices this device's pending key change removes (none when nothing is pending; a value
/// that does not read removes nobody here, `resolve_pending` reports it).
pub(crate) fn pending_removals(conn: &Connection) -> Result<Vec<DeviceId>> {
    Ok(load_pending(conn)
        .unwrap_or(None)
        .map(|change| change.removed_devices())
        .unwrap_or_default())
}

/// The plan for removing `removing` and the ticked `also_remove`, and for a new Kit when
/// `new_kit` (revision §4.2). Refuses: sync off (`syncSetupIncomplete`); capture broken
/// (`syncChangesPaused`); a vault set up before phase 5 or this device no longer trusted
/// (`syncRemovalUnsupported`); a key change pending or this device's own head not verified yet
/// (`syncChangeInProgress`), another device's head not verified yet (`syncWaitingForDevice`); removing this device (`syncRemoveThisDevice`: that is turning sync
/// off); nobody removed and no new Kit, a device the list does not know, or a Kit
/// (`syncRemovalPlanChanged`); more than 64 recipients (`syncTooManyDevices`).
pub fn plan(
    conn: &Connection,
    removing: &[DeviceId],
    also_remove: &[DeviceId],
    new_kit: bool,
    now: i64,
) -> Result<Plan> {
    let all = sorted(&[removing, also_remove].concat());
    plan_under(
        conn,
        Gate::Removal(&all),
        removing,
        also_remove,
        new_kit,
        now,
    )
}

/// `plan` for a request of the kind `gate` says. The automatic takeover (`Gate::Automatic`)
/// removes nobody and makes no new Kit, and refuses a change that would have to make one.
fn plan_under(
    conn: &Connection,
    gate: Gate<'_>,
    removing: &[DeviceId],
    also_remove: &[DeviceId],
    new_kit: bool,
    now: i64,
) -> Result<Plan> {
    let (me, takeover) = check(conn, gate, now)?;
    // Who gets the new key is read from a store brought up to date first (review of Tasks 20–21,
    // finding 2): a `left` or removal record merged while a refresh failed must not leave its
    // device a recipient. A refresh that fails refuses the plan. A record naming this device is
    // the next round's (`rekey::refresh_trust`); the plan goes on, and the sync server refuses a
    // removed device's change anyway.
    let refreshed = trust::refresh(conn, now)?;
    if !refreshed.about_me.is_empty() {
        log::warn!("[SYNC] A record names this device; the next round acts on it");
    }
    state::set_config_text(conn, state::TRUST_REFRESH_OWED_KEY, None)?;
    let asked = sorted(removing);
    let removing = sorted(&[removing, also_remove].concat());
    if removing.contains(&me) {
        return Err(validation(REMOVE_THIS_DEVICE));
    }
    let automatic = matches!(gate, Gate::Automatic);
    if removing.is_empty() && !new_kit && !automatic {
        return Err(validation(PLAN_CHANGED));
    }
    let store = trust::entries(conn)?;
    for device in &removing {
        let listed: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM sync_devices WHERE id = ?1)",
            [device.to_hex()],
            |r| r.get(0),
        )?;
        let pinned = store.iter().find(|e| e.device == *device);
        if (!listed && pinned.is_none()) || pinned.is_some_and(|e| e.kind == CertKind::Kit) {
            return Err(validation(PLAN_CHANGED));
        }
    }
    let epoch = keys::vault_keys(conn)?
        .ok_or_else(not_set_up)?
        .current_epoch();
    let recipients = trust::recipients(conn, &removing)?;
    let others = trust::other_trusted_kits(conn, recipients.kit.as_ref().map(|k| k.device))?;
    let missing = kit::server_has_kit(conn)? || !others.is_empty();
    let replaces_kit = replaces_kit(conn, recipients.kit.as_ref(), &removing, new_kit, missing)?;
    if automatic && replaces_kit != ReplacesKit::No {
        // A takeover nobody is asked about makes no new Recovery Kit: nobody would be shown it.
        // This device has no Kit it can seal to while the vault has one; another device takes
        // the change over.
        return Err(validation(TAKEOVER_NOT_HERE));
    }
    let replaced = recipients
        .kit
        .as_ref()
        .filter(|_| replaces_kit != ReplacesKit::No)
        .map(|k| k.device);
    let retired_kits = if replaces_kit == ReplacesKit::No {
        Vec::new()
    } else {
        others
    };
    let added_by_removing = descendants(&store, &asked, replaced, me);
    let recently_added = added_by_removing
        .iter()
        .copied()
        .filter(|device| {
            store
                .iter()
                .find(|e| e.device == *device)
                .is_some_and(|e| e.pinned_at >= now - RECENT_ADDED_SECS)
        })
        .collect();
    let kit_not_updated = recipients.kit.is_none() && replaces_kit == ReplacesKit::No;
    let mut plan = Plan {
        epoch,
        removing,
        recipients: recipients.included,
        excluded: recipients.excluded,
        added_by_removing,
        recently_added,
        kit: recipients.kit,
        replaces_kit,
        retired_kits,
        kit_not_updated,
        takeover,
        consent: String::new(),
    };
    plan.consent = consent(&plan);
    Ok(plan)
}

/// Whether the removal replaces the Kit `kit` (revision §2.7): asked for; the Kit was copied or
/// saved to a file and its creator is removed; the Kit is in a cloud folder and any device is
/// removed. A Kit printed, or with nothing done, stays. With no Kit this device can seal to, a new
/// one when asked, or when the server holds one or another Kit is `trusted` here (`missing`:
/// `ReplacesKit::Missing`, else the server refuses the change, `kit_required`); otherwise none.
fn replaces_kit(
    conn: &Connection,
    kit: Option<&TrustEntry>,
    removing: &[DeviceId],
    new_kit: bool,
    missing: bool,
) -> Result<ReplacesKit> {
    if new_kit {
        return Ok(ReplacesKit::Asked);
    }
    let Some(kit) = kit else {
        return Ok(if missing {
            ReplacesKit::Missing
        } else {
            ReplacesKit::No
        });
    };
    let storage = kit::storage(conn, kit.device)?;
    let creator_removed = removing.contains(&kit.issuer);
    Ok(match storage {
        Some(KitStorage::Copied | KitStorage::File | KitStorage::Cloud) if creator_removed => {
            ReplacesKit::CreatorRemoved
        }
        Some(KitStorage::Cloud) if !removing.is_empty() => ReplacesKit::Cloud,
        _ => ReplacesKit::No,
    })
}

/// Every `trusted` entry other than `me` that descends from `asked` (or from the Kit
/// `replaced_kit`) through issuer links, at any depth and through entries of any state; the
/// ticked ones stay listed. A Kit is followed only when it is `replaced_kit`: a Kit that stays is
/// not a removed issuer.
fn descendants(
    store: &[TrustEntry],
    asked: &[DeviceId],
    replaced_kit: Option<DeviceId>,
    me: DeviceId,
) -> Vec<DeviceId> {
    let mut gone: BTreeSet<DeviceId> = asked.iter().copied().chain(replaced_kit).collect();
    let mut out = BTreeSet::new();
    loop {
        let mut grew = false;
        for entry in store {
            let issued = matches!(
                entry.kind,
                CertKind::Paired | CertKind::Rejoin | CertKind::RecoveryKit
            );
            if !issued || gone.contains(&entry.device) || !gone.contains(&entry.issuer) {
                continue;
            }
            gone.insert(entry.device);
            grew = true;
            if entry.state == TrustState::Trusted && entry.device != me {
                out.insert(entry.device);
            }
        }
        if !grew {
            return out.into_iter().collect();
        }
    }
}

/// What asks for a key change, for `check`.
#[derive(Clone, Copy)]
enum Gate<'a> {
    /// The person's removal of `.0` (everything asked for and ticked; empty for a new Kit alone).
    Removal(&'a [DeviceId]),
    /// The takeover no person asked for (`take_over_if_due`).
    Automatic,
}

/// The preconditions of every key change; this device's ID, and the lowest epoch the change
/// takes over (`Some` only for a takeover).
///
/// While no head is unverified nothing more is asked of a removal. While one is (takeover design
/// §2.3, §3):
/// - this device's own pending change or its own unsigned head: `validation.syncChangeInProgress`,
///   as before;
/// - a head this device refuted: `validation.syncTakeoverNotHere` (it is never taken over, and
///   does not finish by itself);
/// - the automatic takeover: only when `takeover_state` is `Ready`;
/// - a removal that names the maker of the newest unverified head (`removal_takeover`): `Ready`
///   lets it through as a takeover, `NotHere` answers `validation.syncTakeoverNotHere`;
/// - any other removal and a new Kit: `validation.syncWaitingForDevice`.
fn check(conn: &Connection, gate: Gate<'_>, now: i64) -> Result<(DeviceId, Option<u32>)> {
    let sync = state::load(conn)?
        .filter(|s| s.enabled)
        .ok_or_else(not_set_up)?;
    let marks = state::marks(conn)?.ok_or_else(not_set_up)?;
    if marks.capture_broken_at.is_some() || guard::changes_paused(conn) {
        return Err(validation(CHANGES_PAUSED));
    }
    let own = trust::entry(conn, sync.device)?;
    if !own.is_some_and(|e| e.state == TrustState::Trusted) {
        return Err(validation(REMOVAL_UNSUPPORTED));
    }
    if identity::own_seed(conn)?.is_none() {
        return Err(validation(REMOVAL_UNSUPPORTED));
    }
    // A head not verified yet, this device's own or another's: no removal, no new Kit (spec
    // 2026-11-20-sync-audit-2-fixes-design §2.3 step 5), unless the change takes that head over.
    // This device's own change is a change in progress here.
    if pending(conn)? || head::own_unverified(conn)? {
        return Err(validation(IN_PROGRESS));
    }
    let unverified = head::unverified_epochs(conn)?;
    let mut over = None;
    if unverified.iter().any(|e| e.refuted) {
        return Err(validation(TAKEOVER_NOT_HERE));
    }
    if !unverified.is_empty() {
        let state = match gate {
            Gate::Automatic => Some(takeover_state(conn, now)?),
            Gate::Removal(removing) => removal_takeover(conn, removing)?,
        };
        match state {
            Some(Takeover::Ready { over: lowest }) => over = Some(lowest),
            Some(Takeover::NotHere) => return Err(validation(TAKEOVER_NOT_HERE)),
            _ => return Err(validation(WAITING_FOR_DEVICE)),
        }
    } else if matches!(gate, Gate::Automatic) {
        // Nothing to take over.
        return Err(validation(WAITING_FOR_DEVICE));
    }
    if stuck(conn)? {
        return Err(validation(KEY_ROTATED));
    }
    Ok((sync.device, over))
}

/// What a device may do about the unverified heads it holds (takeover design §2.3).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Takeover {
    /// Nothing to take over: no unverified head, or one is refuted, or one is this device's own
    /// unsigned one, or a change of its own is pending or given up.
    Nothing,
    /// Not yet: a head has waited less than a day plus this device's own delay, this device made
    /// an automatic takeover less than seven days ago, or its last try is less than an hour old.
    NotYet,
    /// Not from here: a first look is pending, given up, or was not possible.
    NotHere,
    /// Ready: `over` is the lowest unverified epoch.
    Ready { over: u32 },
}

/// A device's own delay before it takes the key change of `epoch` over, 0 to
/// `TAKEOVER_DELAY_MAX_SECS`, fixed per device and epoch, so that the waiting devices do not all
/// start in the same minute: the first 8 bytes (big-endian) of
/// `SHA-256("moony takeover delay v1" ‖ device ‖ epoch (u32, big-endian))` modulo the maximum.
pub fn takeover_delay(device: DeviceId, epoch: u32) -> i64 {
    let mut hash = Sha256::new();
    hash.update(b"moony takeover delay v1");
    hash.update(device.0);
    hash.update(epoch.to_be_bytes());
    let digest = hash.finalize();
    let mut first = [0u8; 8];
    first.copy_from_slice(&digest[..8]);
    (u64::from_be_bytes(first) % TAKEOVER_DELAY_MAX_SECS as u64) as i64
}

/// The unverified heads this device could take over: all of them, when none is refuted, none is
/// its own unsigned one, no change of its own is pending or given up, and they are every key
/// change from the lowest of them up to the key this device holds; else none.
fn takeable_heads(conn: &Connection) -> Result<Vec<head::UnverifiedEpoch>> {
    if pending(conn)? || stuck(conn)? {
        return Ok(Vec::new());
    }
    takeable_entries(conn)
}

/// `takeable_heads` without the question of this device's own pending change (which
/// `resolve_pending` asks about the very change it holds).
///
/// A takeover record names every epoch from its `over` up to its own (`HeadRecord::over`), and
/// every other device drops what it holds unverified in that span. So the taker must hold every
/// one of those epochs unverified itself: one it has verified (its maker signed, and this device
/// checked the signed range) would be dropped elsewhere without that check (audit of 2026-12-21,
/// F2).
fn takeable_entries(conn: &Connection) -> Result<Vec<head::UnverifiedEpoch>> {
    let entries = head::unverified_epochs(conn)?;
    if entries.iter().any(|e| e.refuted || e.own_pending) {
        return Ok(Vec::new());
    }
    let Some(lowest) = entries.iter().map(|e| e.epoch).min() else {
        return Ok(Vec::new());
    };
    let Some(current) = keys::vault_keys(conn)?.map(|keys| keys.current_epoch()) else {
        return Ok(Vec::new());
    };
    let held: BTreeSet<u32> = entries.iter().map(|e| e.epoch).collect();
    if current < lowest || !(lowest..=current).all(|epoch| held.contains(&epoch)) {
        return Ok(Vec::new());
    }
    Ok(entries)
}

/// Whether the stored takeover `over` is still one this device may send (again): the heads it
/// would take over are still there, from that epoch on, each with its look done.
fn takeover_still_stands(conn: &Connection, over: u32) -> Result<bool> {
    let entries = takeable_entries(conn)?;
    Ok(entries.iter().map(|e| e.epoch).min() == Some(over)
        && entries.iter().all(|e| e.look == head::Look::Done))
}

fn config_time(conn: &Connection, key: &str) -> Result<Option<i64>> {
    Ok(state::config_text(conn, key)?.and_then(|v| v.parse::<i64>().ok()))
}

/// `Takeover` for the automatic takeover at `now` (takeover design §2.3). The first look is asked
/// before the times, so that a device that could never take over from here says `NotHere` whatever
/// the clock (the waiting panel's last resort, `view`). What the server has to say (how far behind
/// this device is, its limit of key changes) is not known here: `take_over_if_due` meets it.
pub fn takeover_state(conn: &Connection, now: i64) -> Result<Takeover> {
    let entries = takeable_heads(conn)?;
    let Some(over) = entries.iter().map(|e| e.epoch).min() else {
        return Ok(Takeover::Nothing);
    };
    if entries.iter().any(|e| e.look != head::Look::Done) {
        return Ok(Takeover::NotHere);
    }
    let me = state::load(conn)?.ok_or_else(not_set_up)?.device;
    for entry in &entries {
        // Every head has waited its day and this device's own delay since it was recorded here.
        // A head with no time recorded has not.
        let Some(since) = adopted_at(conn, entry.epoch)? else {
            return Ok(Takeover::NotYet);
        };
        if now.saturating_sub(since) < WAITING_AFTER_SECS + takeover_delay(me, entry.epoch) {
            return Ok(Takeover::NotYet);
        }
    }
    let within = |key: &str, gap: i64| -> Result<bool> {
        Ok(config_time(conn, key)?.is_some_and(|at| now.saturating_sub(at) < gap))
    };
    if within(state::LAST_TAKEOVER_KEY, TAKEOVER_MIN_GAP_SECS)?
        || within(state::TAKEOVER_TRIED_KEY, TAKEOVER_RETRY_SECS)?
    {
        return Ok(Takeover::NotYet);
    }
    Ok(Takeover::Ready { over })
}

/// `Some(..)` when `removing` names the maker of the newest unverified head: the removal of the
/// device that did not finish, which takes the change over at once (takeover design §2.3: the
/// day's wait and the seven days do not apply to it, the first look does). `Ready`, with the
/// lowest unverified epoch, or `NotHere`. `None` for any other removal, and while nothing can be
/// taken over (`takeable_heads`) or the maker is not known here.
pub fn removal_takeover(conn: &Connection, removing: &[DeviceId]) -> Result<Option<Takeover>> {
    let entries = takeable_heads(conn)?;
    let Some(newest) = entries.iter().max_by_key(|e| e.epoch) else {
        return Ok(None);
    };
    let Ok(maker) = DeviceId::from_hex(&newest.by) else {
        return Ok(None);
    };
    if !removing.contains(&maker) {
        return Ok(None);
    }
    let over = entries
        .iter()
        .map(|e| e.epoch)
        .min()
        .unwrap_or(newest.epoch);
    Ok(Some(
        if entries.iter().any(|e| e.look != head::Look::Done) {
            Takeover::NotHere
        } else {
            Takeover::Ready { over }
        },
    ))
}

/// Hex SHA-256 over a canonical encoding of what the person confirms.
pub fn consent(plan: &Plan) -> String {
    let mut hash = Sha256::new();
    hash.update(b"moony removal consent v4\0");
    hash.update(plan.epoch.to_be_bytes());
    hash.update((plan.removing.len() as u64).to_be_bytes());
    for device in &plan.removing {
        hash.update(device.0);
    }
    hash.update((plan.recipients.len() as u64).to_be_bytes());
    for entry in &plan.recipients {
        hash.update(entry.device.0);
        hash.update(entry.cert.hash());
    }
    match &plan.kit {
        Some(kit) => {
            hash.update([1u8]);
            hash.update(kit.cert.hash());
        }
        None => hash.update([0u8]),
    }
    hash.update([plan.replaces_kit.as_u8()]);
    hash.update((plan.retired_kits.len() as u64).to_be_bytes());
    for kit in &plan.retired_kits {
        hash.update(kit.0);
    }
    match plan.takeover {
        Some(over) => {
            hash.update([1u8]);
            hash.update(over.to_be_bytes());
        }
        None => hash.update([0u8]),
    }
    hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// The Kit part of a pending change: the envelope, and for a new Kit its token, its certificate
/// and the removal of the Kit it replaces (none for a vault's first Kit). Never printed (the
/// token reads the envelope).
struct PendingKit {
    envelope: Vec<u8>,
    token: Option<Zeroizing<String>>,
    cert: Option<Certificate>,
    replaces: Option<Record>,
    /// The removals of every other `trusted` Kit (`Plan::retired_kits`), which travel in the
    /// bundle's `removed` list.
    retired: Vec<Record>,
}

/// A key change signed and sealed, not yet committed. Never printed (it holds the new key).
struct PendingChange {
    from: u32,
    to: u32,
    /// This device's cursor when the change was first sent: where the range its signed head binds
    /// starts (spec §2.3 step 2). Kept here so a lost answer commits with the same base.
    base: u64,
    /// The lowest epoch this change takes over (`Plan::takeover`): its signed head will be a
    /// version-3 record naming the epochs from `over` up to `to`. Stored as version 4.
    over: Option<u32>,
    /// Read from a version-2 value (written before the base existed): the change is not resolved,
    /// it is wiped with the notice that the removal was not done.
    legacy: bool,
    key: Zeroizing<[u8; 32]>,
    bundle: Vec<u8>,
    removed: Vec<Record>,
    /// Every recipient (this device included) and the Kit sealed to: `confirmed` at the commit.
    confirm: Vec<DeviceId>,
    kit: Option<PendingKit>,
}

impl fmt::Debug for PendingChange {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PendingChange")
            .field("from", &self.from)
            .field("to", &self.to)
            .field("key", &"<redacted>")
            .field("kit", &self.kit.is_some())
            .finish_non_exhaustive()
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PendingIn {
    v: u32,
    from: u32,
    to: u32,
    #[serde(default)]
    base: Option<u64>,
    #[serde(default)]
    over: Option<u32>,
    key: SecretString,
    bundle: String,
    removed: Vec<String>,
    confirm: Vec<String>,
    #[serde(default)]
    kit: Option<PendingKitIn>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PendingKitIn {
    envelope: String,
    #[serde(default)]
    token: Option<SecretString>,
    #[serde(default)]
    cert: Option<String>,
    #[serde(default)]
    replaces: Option<String>,
    #[serde(default)]
    retired: Vec<String>,
}

const PENDING_VERSION: u32 = 3;
/// A change that takes others over (`over`) is stored as version 4; every other as version 3.
const TAKEOVER_PENDING_VERSION: u32 = 4;
/// The version before the base: still read, so it can be wiped with its notice.
const LEGACY_PENDING_VERSION: u32 = 2;

fn push_list<T>(json: &mut String, items: &[T], each: impl Fn(&T) -> String) {
    for (i, item) in items.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        json.push('"');
        json.push_str(&each(item));
        json.push('"');
    }
}

impl PendingChange {
    /// `{"v":3,"from":n,"to":n,"base":n,("over":n,)?"key":"<b64url>","bundle":"<b64url>",
    /// "removed":["<record>"],"confirm":["<hex>"],"kit":{"envelope":"<b64url>","token":"<43>"?,
    /// "cert":"<b64>"?,"replaces":"<record b64>"?,"retired":["<record b64>"]?}?}`, built in one
    /// wiped buffer reserved up front. A takeover is `"v":4` with `"over"`.
    fn to_json(&self) -> Zeroizing<String> {
        let kit_len = self.kit.as_ref().map_or(0, |k| {
            k.envelope.len().div_ceil(3) * 4
                + 160
                + k.cert.as_ref().map_or(0, |_| 400)
                + 300
                + 160 * k.retired.len()
        });
        let mut json = Zeroizing::new(String::with_capacity(
            180 + self.bundle.len().div_ceil(3) * 4
                + 160 * self.removed.len()
                + 40 * self.confirm.len()
                + kit_len,
        ));
        let version = match self.over {
            Some(_) => TAKEOVER_PENDING_VERSION,
            None => PENDING_VERSION,
        };
        json.push_str(&format!(
            "{{\"v\":{version},\"from\":{},\"to\":{},\"base\":{},",
            self.from, self.to, self.base
        ));
        if let Some(over) = self.over {
            json.push_str(&format!("\"over\":{over},"));
        }
        json.push_str("\"key\":\"");
        URL_SAFE_NO_PAD.encode_string(self.key.as_slice(), &mut json);
        json.push_str("\",\"bundle\":\"");
        URL_SAFE_NO_PAD.encode_string(&self.bundle, &mut json);
        json.push_str("\",\"removed\":[");
        push_list(&mut json, &self.removed, Record::to_b64);
        json.push_str("],\"confirm\":[");
        push_list(&mut json, &self.confirm, DeviceId::to_hex);
        json.push(']');
        if let Some(kit) = &self.kit {
            json.push_str(",\"kit\":{\"envelope\":\"");
            URL_SAFE_NO_PAD.encode_string(&kit.envelope, &mut json);
            json.push('"');
            if let Some(token) = &kit.token {
                json.push_str(",\"token\":\"");
                json.push_str(token);
                json.push('"');
            }
            if let Some(cert) = &kit.cert {
                json.push_str(",\"cert\":\"");
                json.push_str(&cert.to_b64());
                json.push('"');
            }
            if let Some(record) = &kit.replaces {
                json.push_str(",\"replaces\":\"");
                json.push_str(&record.to_b64());
                json.push('"');
            }
            if !kit.retired.is_empty() {
                json.push_str(",\"retired\":[");
                push_list(&mut json, &kit.retired, Record::to_b64);
                json.push(']');
            }
            json.push('}');
        }
        json.push('}');
        json
    }

    fn from_json(json: &str) -> Result<Self> {
        let corrupt = || AppError::Internal("sync_state.rotation_pending is not valid".into());
        // The serde error may quote the value, so it is dropped.
        let raw: PendingIn = serde_json::from_str(json).map_err(|_| corrupt())?;
        let legacy = raw.v == LEGACY_PENDING_VERSION && raw.base.is_none();
        let current = raw.v == PENDING_VERSION && raw.base.is_some() && raw.over.is_none();
        // What a takeover record may name (`HeadRecord::sign_takeover`): `1 <= over <= from`.
        let takeover = raw.v == TAKEOVER_PENDING_VERSION
            && raw.base.is_some()
            && raw.over.is_some_and(|over| over >= 1 && over <= raw.from);
        if !(legacy || current || takeover) || raw.from.checked_add(1) != Some(raw.to) {
            return Err(corrupt());
        }
        let decoded = Zeroizing::new(
            URL_SAFE_NO_PAD
                .decode(raw.key.0.as_bytes())
                .map_err(|_| corrupt())?,
        );
        if decoded.len() != 32 {
            return Err(corrupt());
        }
        let mut key = Zeroizing::new([0u8; 32]);
        key.copy_from_slice(&decoded);
        let kit = raw
            .kit
            .map(|kit| -> Result<PendingKit> {
                let cert = kit
                    .cert
                    .map(|c| Certificate::from_b64(&c))
                    .transpose()
                    .map_err(|_| corrupt())?;
                let token = kit.token.map(|t| Zeroizing::new(t.0.to_string()));
                // A new Kit comes with its token and certificate; a Kit that stays with neither.
                if token.is_some() != cert.is_some()
                    || cert.as_ref().is_some_and(|c| c.body.kind != CertKind::Kit)
                    || (cert.is_none() && !kit.retired.is_empty())
                {
                    return Err(corrupt());
                }
                Ok(PendingKit {
                    envelope: URL_SAFE_NO_PAD
                        .decode(kit.envelope.as_bytes())
                        .map_err(|_| corrupt())?,
                    token,
                    cert,
                    replaces: kit
                        .replaces
                        .map(|r| Record::from_b64(&r))
                        .transpose()
                        .map_err(|_| corrupt())?,
                    retired: kit
                        .retired
                        .iter()
                        .map(|r| Record::from_b64(r))
                        .collect::<Result<_>>()
                        .map_err(|_| corrupt())?,
                })
            })
            .transpose()?;
        Ok(PendingChange {
            from: raw.from,
            to: raw.to,
            base: raw.base.unwrap_or(0),
            over: raw.over,
            legacy,
            key,
            bundle: URL_SAFE_NO_PAD
                .decode(raw.bundle.as_bytes())
                .map_err(|_| corrupt())?,
            removed: raw
                .removed
                .iter()
                .map(|r| Record::from_b64(r))
                .collect::<Result<_>>()
                .map_err(|_| corrupt())?,
            confirm: raw
                .confirm
                .iter()
                .map(|d| DeviceId::from_hex(d))
                .collect::<Result<_>>()
                .map_err(|_| corrupt())?,
            kit,
        })
    }

    fn removed_devices(&self) -> Vec<DeviceId> {
        self.removed.iter().map(|r| r.subject).collect()
    }

    /// The automatic takeover: it takes others over, removes nobody and makes no new Kit. No
    /// person asked for it, so none is told when it is not done.
    fn silent(&self) -> bool {
        self.over.is_some() && self.removed.is_empty() && !self.new_kit()
    }

    /// Whether the change makes a new Kit.
    fn new_kit(&self) -> bool {
        self.kit.as_ref().is_some_and(|k| k.cert.is_some())
    }

    /// The token the new key gives the vault.
    fn new_auth(&self, creds: &Credentials) -> VaultAuth {
        VaultAuth {
            vault_id: creds.vault_id.to_b64(),
            token: Zeroizing::new(vault_token(&self.key, &creds.vault_id.0)),
        }
    }
}

fn store_pending(conn: &Connection, change: &PendingChange) -> Result<()> {
    let json = change.to_json();
    let stored = conn.execute(
        "UPDATE sync_state SET rotation_pending = ?1 WHERE id = 1 AND rotation_pending IS NULL",
        [json.as_str()],
    )?;
    if stored != 1 {
        return Err(validation(IN_PROGRESS));
    }
    Ok(())
}

fn load_pending(conn: &Connection) -> Result<Option<PendingChange>> {
    let stored: Option<Option<String>> = conn
        .query_row(
            "SELECT rotation_pending FROM sync_state WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    stored
        .flatten()
        .map(|json| PendingChange::from_json(&Zeroizing::new(json)))
        .transpose()
}

fn wipe_pending(conn: &Connection) -> Result<()> {
    conn.execute(
        "UPDATE sync_state SET rotation_pending = NULL WHERE id = 1",
        [],
    )?;
    Ok(())
}

/// Whether the range from `cursor` to the server's head can be read by this device: the floor is
/// not above the cursor, and the head is not more than `REMOVAL_MAX_BEHIND` above it. The head is
/// the server's, unauthenticated: a lie can only refuse the removal.
fn range_is_readable(floor: u64, head: u64, cursor: u64) -> bool {
    floor <= cursor && head.saturating_sub(cursor) <= REMOVAL_MAX_BEHIND
}

/// Carries out the removal the person confirmed (revision §4.2), under `engine::exclusive` (no
/// round runs). The command checks the password first. A vault whose key changed since this
/// device last looked (`rotation` above `rekey_seen`) is picked up first, so the plan is rebuilt
/// on the newest key and list; then a range this device cannot read to its end is refused
/// (`validation.syncRemovalNeedsSync`), and a plan whose consent differs is refused
/// (`validation.syncRemovalPlanChanged`), both with nothing written. `forget_pairing` gives up any
/// pairing in progress (a holder must not hand out the old key mid-change); it is called once the
/// pending change is stored, before the token rotates. `data_dir` is the binding file's folder,
/// for a race that turns out to have removed this device. A lost race answers
/// `validation.syncRotationRaced` with the other device's name, or `Outcome::AlreadyRemoved` when
/// it removed every device asked for (O12). A new Kit comes back in `Changed` or `Pending`, for
/// the person to see once. `Changed` is answered once the range is read and the head signed, or
/// with the head still unsigned when that read could not finish (`finish_own_head`).
pub async fn remove<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    request: Removal<'_>,
    data_dir: &Path,
    forget_pairing: &(dyn Fn() + Sync),
    now: i64,
) -> SyncResult<Outcome> {
    let _no_round = engine::exclusive(db).await;
    let asked = sorted(request.removing);
    let (creds, seen) = db.with_conn(|conn| {
        check(conn, Gate::Removal(&asked), now)?;
        Ok((
            keys::credentials(conn)?.ok_or_else(not_set_up)?,
            state::rekey_seen(conn)?,
        ))
    })?;
    // A key change needs this device's epoch to be the vault's (§6.4 step 1).
    let info = relay.vault_info(&creds.auth()).await?;
    db.with_conn(|conn| kit::note_server_kit(conn, info.kit.is_some()))?;
    if info.rotation > seen {
        match pickup::pick_up(relay, db, Some(data_dir), now).await? {
            Pickup::Nothing | Pickup::Adopted { .. } => {}
            Pickup::RemovedHere { .. } => return Ok(Outcome::RemovedHere),
            Pickup::NotGiven | Pickup::Unverified => {
                return Err(SyncError::Local(validation(KEY_ROTATED)))
            }
        }
    }
    // Spec §2.3 step 1: what lies between this device's cursor and the end of the log must still
    // be on the server and short enough to read in one go, so the range can be signed.
    // Not the vault's newest snapshot: the device being removed could keep it moving.
    let (cursor, takes_over) = db.with_conn(|conn| {
        Ok((
            state::load(conn)?.map_or(0, |sync| sync.cursor),
            removal_takeover(conn, &asked)?.is_some(),
        ))
    })?;
    if !range_is_readable(info.floor, info.head, cursor) {
        // A device that waits for the head it would take over is not caught up by waiting: its
        // pull stands in the stretch. Another device can do it.
        return Err(SyncError::Local(validation(if takes_over {
            TAKEOVER_NOT_HERE
        } else {
            REMOVAL_NEEDS_SYNC
        })));
    }
    let (plan, creds) = db.with_conn(|conn| {
        let plan = plan(conn, request.removing, &[], request.new_kit, now)?;
        if plan.consent != request.consent {
            return Err(validation(PLAN_CHANGED));
        }
        let creds = keys::credentials(conn)?.ok_or_else(not_set_up)?;
        Ok((plan, creds))
    })?;
    // A removal that takes a key change over reads the looked stretches again first: what the
    // server shows now must be what this device first saw (takeover design §2.3).
    if plan.takeover.is_some() {
        match preflight(relay, db, &creds).await? {
            Preflight::Same => {}
            Preflight::Differs => {
                return Err(SyncError::Local(validation(TAKEOVER_SERVER_CHANGED)))
            }
            Preflight::Unreadable => return Err(SyncError::Local(validation(TAKEOVER_NOT_HERE))),
        }
    }
    let (change, new_kit) =
        db.with_conn(|conn| prepare(conn, &creds, &plan, Gate::Removal(&plan.removing), now))?;
    forget_pairing();
    match send(relay, db, &creds, &change, Some(data_dir), false, now).await? {
        Sent::Done(Outcome::Raced { by: Some(name) }) => Err(SyncError::Local(
            AppError::validation_with(ROTATION_RACED, serde_json::json!({ "name": name })),
        )),
        Sent::Done(Outcome::Raced { by: None }) => Err(SyncError::Local(validation(KEY_ROTATED))),
        Sent::Done(Outcome::Stuck) => Err(SyncError::Local(AppError::Internal(
            "sync: the sync server took the key change, but it could not complete here".into(),
        ))),
        Sent::Done(Outcome::Changed { epoch, removed, .. }) => Ok(Outcome::Changed {
            epoch,
            removed,
            kit: new_kit,
        }),
        Sent::Done(outcome) => Ok(outcome),
        Sent::Pending(error) => {
            log::info!("[SYNC] The key change waits for the sync server: {error}");
            Ok(Outcome::Pending { kit: new_kit })
        }
    }
}

/// What the taker's fresh read of the stretches it looked at found.
enum Preflight {
    /// Every stretch is what this device saw: nothing added, nothing missing, nothing changed.
    Same,
    /// A stretch differs from the look.
    Differs,
    /// A stretch can no longer be read to its end (pruned, or longer than one read).
    Unreadable,
}

/// Before a takeover's rotation is sent (takeover design §2.3): reads every looked stretch again
/// (`head::looked_stretches`, from where the stretch starts now to its head) and compares it with
/// what the look noted. A relay failure is the error.
async fn preflight<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
) -> SyncResult<Preflight> {
    let stretches = db.with_conn(head::looked_stretches)?;
    let auth = creds.auth();
    for stretch in stretches {
        match range::read_range(relay, &auth, stretch.after, stretch.head, MAX_PULL_PAGES).await {
            Ok(RangeRead::Complete(notes)) => {
                if !stretch.agrees_with(&notes, 0) {
                    return Ok(Preflight::Differs);
                }
            }
            Ok(RangeRead::More { .. }) | Err(SyncError::SnapshotRequired) => {
                return Ok(Preflight::Unreadable)
            }
            Err(error) => return Err(error),
        }
    }
    Ok(Preflight::Same)
}

/// How a try of the automatic takeover ended.
enum Tried {
    /// The key changed here (signed or not yet).
    Done,
    /// Nothing was tried that is worth waiting an hour for: another key change is picked up
    /// first, or the change waits for the server's answer (it is pending).
    Later,
    /// It did not happen: the next try is `TAKEOVER_RETRY_SECS` later.
    NotNow,
}

/// The automatic takeover (takeover design §2.3), in a round, under the round lock: when
/// `takeover_state` is `Ready`, this device makes a key change that removes nobody and makes no
/// new Kit, through the same `prepare`, rotation and `commit` as a removal, and its signed head
/// (version 3) names every epoch it held unverified. Nobody is asked and nothing is shown.
/// `true` when the key changed here; every refusal and every relay failure on the way is one log
/// line and `false`, and the round goes on. A locked profile is the only error.
pub async fn take_over_if_due<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    now: i64,
) -> SyncResult<bool> {
    let ready =
        db.with_conn(|conn| Ok(matches!(takeover_state(conn, now)?, Takeover::Ready { .. })))?;
    if !ready {
        return Ok(false);
    }
    let tried = match try_take_over(relay, db, now).await {
        Ok(tried) => tried,
        Err(error @ SyncError::Local(AppError::Auth(_))) => return Err(error),
        Err(error) => {
            log::info!("[SYNC] No takeover of the unfinished key change now: {error}");
            Tried::NotNow
        }
    };
    match tried {
        Tried::Done => Ok(true),
        Tried::Later => Ok(false),
        Tried::NotNow => {
            db.with_conn(|conn| {
                state::set_config_text(conn, state::TAKEOVER_TRIED_KEY, Some(&now.to_string()))
            })?;
            Ok(false)
        }
    }
}

async fn try_take_over<R: Relay, D: ConnAccess>(relay: &R, db: &D, now: i64) -> SyncResult<Tried> {
    let (creds, seen) = db.with_conn(|conn| {
        Ok((
            keys::credentials(conn)?.ok_or_else(not_set_up)?,
            state::rekey_seen(conn)?,
        ))
    })?;
    let info = relay.vault_info(&creds.auth()).await?;
    db.with_conn(|conn| kit::note_server_kit(conn, info.kit.is_some()))?;
    if info.rotation > seen {
        // Another key change (a takeover by another device, perhaps): the round picks it up.
        return Ok(Tried::Later);
    }
    let cursor = db.with_conn(|conn| Ok(state::load(conn)?.map_or(0, |sync| sync.cursor)))?;
    if !range_is_readable(info.floor, info.head, cursor) {
        log::info!("[SYNC] This device is too far behind to take the key change over");
        return Ok(Tried::NotNow);
    }
    let plan = db.with_conn(|conn| plan_under(conn, Gate::Automatic, &[], &[], false, now))?;
    match preflight(relay, db, &creds).await? {
        Preflight::Same => {}
        Preflight::Differs => {
            log::warn!(
                "[SYNC] The sync server no longer shows what this device first saw below an \
                 unfinished key change: it is not taken over"
            );
            return Ok(Tried::NotNow);
        }
        Preflight::Unreadable => return Ok(Tried::NotNow),
    }
    let (change, _) = db.with_conn(|conn| prepare(conn, &creds, &plan, Gate::Automatic, now))?;
    match send(relay, db, &creds, &change, None, true, now).await? {
        Sent::Done(Outcome::Changed { .. }) => {
            log::info!("[SYNC] This device took an unfinished key change over");
            Ok(Tried::Done)
        }
        Sent::Done(_) => Ok(Tried::NotNow),
        Sent::Pending(error) => {
            log::info!("[SYNC] The takeover waits for the sync server: {error}");
            Ok(Tried::Later)
        }
    }
}

/// Writes `record` into its subject's row (write-once: an earlier record stays) and marks the row
/// removed; captured, so it syncs.
fn write_removal(conn: &Connection, record: &Record) -> Result<()> {
    conn.execute(
        "UPDATE sync_devices SET removal_record = COALESCE(removal_record, ?1), removed = 1 \
         WHERE id = ?2",
        params![record.to_b64(), record.subject.to_hex()],
    )?;
    Ok(())
}

/// Spec §6.4 step 4 up to the call: the new key, the removal records, the Kit's part (a new Kit
/// when `plan.replaces_kit`, the removal of the one it replaces, the envelope), the bundle and the
/// pending change, stored in one statement. The new Kit's seed is returned, never stored.
fn prepare(
    conn: &Connection,
    creds: &Credentials,
    plan: &Plan,
    gate: Gate<'_>,
    now: i64,
) -> Result<(PendingChange, Option<NewKit>)> {
    let (me, over) = check(conn, gate, now)?;
    if over != plan.takeover {
        return Err(validation(PLAN_CHANGED));
    }
    let base = state::load(conn)?.ok_or_else(not_set_up)?.cursor;
    let seed = identity::own_seed(conn)?.ok_or_else(|| validation(REMOVAL_UNSUPPORTED))?;
    let own = trust::entry(conn, me)?.ok_or_else(|| validation(REMOVAL_UNSUPPORTED))?;
    let from = creds.keys.current_epoch();
    let to = from
        .checked_add(1)
        .ok_or_else(|| AppError::Internal("sync: the key epoch is at its last value".into()))?;
    let vault = creds.vault_id.0;
    let mut key = Zeroizing::new([0u8; 32]);
    keys::os_random(&mut key[..])?;
    let removed = plan
        .removing
        .iter()
        .map(|device| Record::sign(RecordType::Removed, vault, *device, me, now, from, &seed))
        .collect::<Result<Vec<_>>>()?;
    let recipients: Vec<Recipient> = plan
        .recipients
        .iter()
        .map(|e| Recipient {
            box_pub: e.box_pub,
            cert: e.cert.clone(),
        })
        .collect();
    // A notice to each removed device this one has pinned, then to every device that left or
    // was removed from the list and still knows the key (harmless to one that left: its box
    // secret went with its sync state).
    let store = trust::entries(conn)?;
    let mut notices: Vec<Notice> = removed
        .iter()
        .filter_map(|record| {
            store
                .iter()
                .find(|e| e.device == record.subject)
                .map(|e| Notice {
                    box_pub: e.box_pub,
                    record: record.clone(),
                })
        })
        .collect();
    notices.extend(
        store
            .iter()
            .filter(|e| {
                e.kind != CertKind::Kit
                    && matches!(e.state, TrustState::Left | TrustState::Removed)
                    && e.cut_off_epoch.is_none()
                    && !plan.removing.contains(&e.device)
            })
            .filter_map(|e| {
                e.state_record.as_ref().map(|record| Notice {
                    box_pub: e.box_pub,
                    record: record.clone(),
                })
            }),
    );
    notices.truncate(bundle::MAX_NOTICE_ENTRIES);
    // The Kit after the change: a new one (with the removal of the one it replaces and of every
    // other `trusted` Kit), or the current one, or none.
    let mut new_kit = None;
    let mut retired: Vec<Record> = Vec::new();
    let kit_part = match (plan.replaces_kit, &plan.kit) {
        (ReplacesKit::No, None) => None,
        (ReplacesKit::No, Some(current)) => Some(KitPart {
            cert: current.cert.clone(),
            replaces: None,
        }),
        (_, current) => {
            let (secret, keys, cert) = kit::create(me, &seed, &vault, now)?;
            let replaces = current
                .as_ref()
                .map(|old| {
                    Record::sign(RecordType::Removed, vault, old.device, me, now, from, &seed)
                })
                .transpose()?;
            retired = plan
                .retired_kits
                .iter()
                .map(|old| Record::sign(RecordType::Removed, vault, *old, me, now, from, &seed))
                .collect::<Result<Vec<_>>>()?;
            new_kit = Some((
                NewKit {
                    secret,
                    id: keys.id(),
                    created_at: now,
                },
                Zeroizing::new(keys.token().to_string()),
            ));
            Some(KitPart { cert, replaces })
        }
    };
    let mut confirm: Vec<DeviceId> = plan.recipients.iter().map(|e| e.device).collect();
    let pending_kit = match &kit_part {
        None => None,
        Some(part) => {
            confirm.push(part.cert.body.device);
            let replaced: Vec<DeviceId> = part
                .replaces
                .iter()
                .chain(&retired)
                .map(|r| r.subject)
                .collect();
            let confirmed = kit::confirmed_after(
                &store,
                &plan.recipients,
                &plan.removing,
                &replaced,
                &part.cert,
            );
            let next = creds.keys.with_next(Zeroizing::new(*key))?;
            let envelope = kit::seal(conn, &next, &part.cert, &seed, &own.cert, &confirmed, now)?;
            Some(PendingKit {
                envelope,
                token: new_kit.as_ref().map(|(_, token)| token.clone()),
                cert: new_kit.as_ref().map(|_| part.cert.clone()),
                replaces: part.replaces.clone(),
                retired: retired.clone(),
            })
        }
    };
    // Only heads this device verified travel (a provisional one is the server's word).
    let heads = head::verified_epochs(conn)?;
    let older: Vec<OldKey> = creds
        .keys
        .epochs()
        .map(|(epoch, key)| OldKey {
            epoch,
            key,
            head: heads.get(&epoch).copied().or((epoch == 0).then_some(0)),
        })
        .collect();
    // The other Kits' removals travel with the device removals; receivers apply them alike.
    let bundle_removed: Vec<Record> = removed.iter().chain(&retired).cloned().collect();
    let bytes = bundle::build(
        &BundleInput {
            vault_id: vault,
            from_epoch: from,
            to_epoch: to,
            new_key: &key,
            recipients: &recipients,
            notices: &notices,
            signer: &seed,
            signer_cert: &own.cert,
            at: now,
            reason: if removed.is_empty() {
                Reason::Rotate
            } else {
                Reason::Remove
            },
            removed: &bundle_removed,
            keys: &older,
            kit: kit_part.as_ref(),
        },
        &mut bundle::os_fill,
    )?;
    let change = PendingChange {
        from,
        to,
        base,
        over: plan.takeover,
        legacy: false,
        key,
        bundle: bytes,
        removed,
        confirm,
        kit: pending_kit,
    };
    store_pending(conn, &change)?;
    Ok((change, new_kit.map(|(kit, _)| kit)))
}

/// How sending a pending change ended.
enum Sent {
    Done(Outcome),
    /// No answer: the change stays pending (the error, for the caller to show or log).
    Pending(SyncError),
}

/// The token call (spec §6.4 step 4) and what its answer does (step 5), with the Kit's part
/// whenever the change has one (always, on a vault with a Kit: the server refuses a rotation
/// without it). `background`: a resolution no person is waiting for (`resolve_pending`), which
/// leaves a notice when the change the person confirmed does not happen
/// (`rekey::RemovalNotDone`; none for the automatic takeover, which nobody confirmed).
/// A lost race picks the winner's change up here (`raced`); the automatic takeover
/// (`PendingChange::silent`) leaves that to its round.
///
/// A retired token (`403`) is first checked against the bundles on the server: one with this
/// change's bytes means it landed after all (an answer lost, then a `401` for the new token that
/// was wrong), and it commits as this device's own. Otherwise another device changed the key
/// first: its change is picked up while this one is still stored (so a signer it removes is
/// refused), and only then is this one wiped, so a failure in between keeps it for the next
/// resolution.
async fn send<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    creds: &Credentials,
    change: &PendingChange,
    data_dir: Option<&Path>,
    background: bool,
    now: i64,
) -> SyncResult<Sent> {
    let new_token = change.new_auth(creds).token;
    let answer = match &change.kit {
        Some(kit) => {
            relay
                .rotate_token_with_kit(
                    &creds.auth(),
                    &new_token,
                    &change.bundle,
                    KitRotation {
                        envelope: &kit.envelope,
                        token: kit.token.as_ref().map(|t| t.as_str()),
                    },
                )
                .await
        }
        None => {
            relay
                .rotate_token(&creds.auth(), &new_token, &change.bundle)
                .await
        }
    };
    match answer {
        Ok(rotated) => {
            let Some(epoch) = commit_taken(db, change, rotated, now)? else {
                return Ok(Sent::Done(Outcome::Stuck));
            };
            finish_own_head(relay, db, now).await;
            log::info!("[SYNC] The sync key changed to epoch {epoch}");
            Ok(Sent::Done(Outcome::Changed {
                epoch,
                removed: change.removed_devices(),
                kit: None,
            }))
        }
        Err(RelayError::TokenReadOnly) => {
            // The listing is the server's word, trusted as the `200`'s rotation and head are.
            let seen = db.with_conn(state::rekey_seen)?;
            if let Some(rotated) = own_rotation(relay, &creds.auth(), seen, &change.bundle).await? {
                let Some(epoch) = commit_taken(db, change, rotated, now)? else {
                    return Ok(Sent::Done(Outcome::Stuck));
                };
                finish_own_head(relay, db, now).await;
                log::info!("[SYNC] A key change of this device had landed: the key is at {epoch}");
                return Ok(Sent::Done(Outcome::Changed {
                    epoch,
                    removed: change.removed_devices(),
                    kit: None,
                }));
            }
            log::info!("[SYNC] Another device changed the sync key first");
            if change.silent() {
                // The automatic takeover, in a round: nothing is adopted here. The round's own
                // pull meets the retired token and picks the winner's change up as usual.
                db.with_conn(|conn| wipe_not_done(conn, change, background, None))?;
                return Ok(Sent::Done(Outcome::Raced { by: None }));
            }
            let outcome = raced(relay, db, change, data_dir, now).await?;
            if outcome != Outcome::RemovedHere {
                let by = match &outcome {
                    Outcome::Raced { by } => by.clone(),
                    Outcome::AlreadyRemoved { by } => Some(by.clone()),
                    _ => None,
                };
                db.with_conn(|conn| wipe_not_done(conn, change, background, by))?;
            }
            Ok(Sent::Done(outcome))
        }
        Err(RelayError::TooManyRotations) => {
            db.with_conn(|conn| wipe_not_done(conn, change, background, None))?;
            Err(SyncError::Local(validation(TOO_MANY_KEY_CHANGES)))
        }
        Err(RelayError::BadRequest(code)) => {
            db.with_conn(|conn| wipe_not_done(conn, change, background, None))?;
            Err(SyncError::Local(AppError::Internal(format!(
                "sync: the sync server refused a key change: {code}"
            ))))
        }
        Err(
            error @ (RelayError::Network(_)
            | RelayError::Server(_)
            | RelayError::Protocol(_)
            | RelayError::RateLimited
            | RelayError::InsufficientStorage),
        ) => Ok(Sent::Pending(error.into())),
        Err(error) => {
            db.with_conn(|conn| wipe_not_done(conn, change, background, None))?;
            Err(error.into())
        }
    }
}

/// Wipes the pending change, and in the background leaves the notice that it was not done: `by`
/// changed the key first (when known), whether every device it meant to remove is removed here
/// anyway, and whether the new Kit it made never started working. In one hold, so the notice is
/// there whenever the change is gone.
fn wipe_not_done(
    conn: &Connection,
    change: &PendingChange,
    background: bool,
    by: Option<String>,
) -> Result<()> {
    wipe_pending(conn)?;
    if !background || change.silent() {
        return Ok(());
    }
    let devices = change
        .removed
        .iter()
        .map(|record| device_name(conn, record.subject))
        .collect::<Result<Vec<_>>>()?;
    let already_removed = !change.removed.is_empty()
        && change.removed.iter().all(|record| {
            trust::entry(conn, record.subject)
                .ok()
                .flatten()
                .is_some_and(|e| e.state == TrustState::Removed)
        });
    log::warn!("[SYNC] A confirmed removal or new Recovery Kit was not done");
    write_removal_not_done(
        conn,
        &RemovalNotDone {
            by,
            devices,
            already_removed,
            kit_replaced: change.new_kit(),
        },
    )
}

/// A `200` (spec §6.4 step 5), in one savepoint: the new key current, its epoch's start, the
/// removal records written to the rows and applied to the store (cut off at the new epoch, as is
/// every left or list-removed device that still knew the key), a replaced Kit removed the same
/// way and the new one's row written and pinned by this device (R-28), every recipient and the
/// Kit confirmed, the pending change cleared, `rekey_seen` at this rotation and a snapshot under
/// the new key due. The signed head is not queued here: `finish_own_head` does it.
fn commit(conn: &Connection, change: &PendingChange, rotated: Rotated, now: i64) -> Result<u32> {
    let creds = keys::credentials(conn)?.ok_or_else(not_set_up)?;
    let me = state::load(conn)?.ok_or_else(not_set_up)?.device;
    if creds.keys.current_epoch() != change.from {
        return Err(AppError::Internal(
            "sync: a pending key change does not follow this device's epoch".into(),
        ));
    }
    let next = creds.keys.with_next(Zeroizing::new(*change.key))?;
    in_savepoint(conn, "sync_commit_key_change", || {
        keys::store_key_change(conn, &next)?;
        if state::record_epoch(conn, change.to, rotated.head, Some(me), now)?
            == EpochRecord::Differs
        {
            return Err(AppError::Internal(
                "sync: the new epoch is recorded with another start".into(),
            ));
        }
        // The head is the server's word until this device has read the range below it and signed
        // what it found (`head::verify_own`, §2.3 step 2): recorded as not verified, the base
        // being the cursor of the first send.
        head::note_own_unverified(
            conn,
            change.to,
            rotated.head,
            rotated.rotation,
            me,
            change.base,
            change.over,
        )?;
        if change.silent() {
            // When this device last took a key change over by itself: none again within
            // `TAKEOVER_MIN_GAP_SECS`.
            state::set_config_text(conn, state::LAST_TAKEOVER_KEY, Some(&now.to_string()))?;
        }
        let replaced = change.kit.as_ref().and_then(|k| k.replaces.as_ref());
        let retired = change.kit.iter().flat_map(|k| &k.retired);
        for record in change.removed.iter().chain(replaced).chain(retired) {
            write_removal(conn, record)?;
            trust::mark_removed(conn, record, Some(change.to))?;
        }
        if let Some(cert) = change.kit.as_ref().and_then(|k| k.cert.as_ref()) {
            kit::write_row(conn, cert, None, now)?;
            trust::pin_created_kit(conn, cert, now)?;
        }
        trust::cut_off_all_pending(conn, change.to)?;
        // Every recipient still trusted here, and the Kit, is confirmed (revision §3.1; one that
        // left meanwhile is passed over).
        trust::mark_confirmed(conn, &change.confirm)?;
        conn.execute(
            "UPDATE sync_state SET rotation_pending = NULL, \
               rekey_seen = MAX(rekey_seen, ?1), snapshot_epoch_due = ?2 WHERE id = 1",
            params![rotated.rotation, change.to],
        )?;
        Ok(change.to)
    })
}

/// Right after a commit: reads the range and signs the head (`head::verify_own`). Whatever keeps
/// it from finishing (the server, the profile) is no failure of a change that is committed: the
/// head stays unverified, the device holds still, and every round tries again.
async fn finish_own_head<R: Relay, D: ConnAccess>(relay: &R, db: &D, now: i64) {
    match head::verify_own(relay, db, now).await {
        Ok(head::OwnHead::Waiting) => {
            log::info!("[SYNC] The removal is finishing: the head is signed in a later round");
        }
        Ok(_) => {}
        Err(error) => {
            log::warn!("[SYNC] The head of the key change could not be signed yet: {error}");
        }
    }
}

/// Database failures in a row of the commit of a change the sync server took before it is given
/// up (`give_up`).
const MAX_COMMIT_FAILURES: i64 = 3;

/// Commits a change the sync server took (`commit`). A locked profile keeps it pending; a database
/// failure too, up to `MAX_COMMIT_FAILURES` in a row; any other failure is for good (a refusal of
/// the trust store, an epoch that does not follow): the change is given up (`give_up`) and
/// `Ok(None)` returned, so a round never retries it for ever (review of Task 17, I2).
fn commit_taken<D: ConnAccess>(
    db: &D,
    change: &PendingChange,
    rotated: Rotated,
    now: i64,
) -> SyncResult<Option<u32>> {
    match db.with_conn(|conn| commit(conn, change, rotated, now)) {
        Ok(epoch) => {
            db.with_conn(|conn| {
                state::set_config_text(conn, state::KEY_CHANGE_COMMIT_FAILURES_KEY, None)
            })?;
            Ok(Some(epoch))
        }
        Err(error @ AppError::Auth(_)) => Err(error.into()),
        Err(error @ AppError::Database(_)) => {
            let failures = db.with_conn(|conn| {
                let failures = state::config_text(conn, state::KEY_CHANGE_COMMIT_FAILURES_KEY)?
                    .and_then(|v| v.parse::<i64>().ok())
                    .unwrap_or(0)
                    + 1;
                state::set_config_text(
                    conn,
                    state::KEY_CHANGE_COMMIT_FAILURES_KEY,
                    Some(&failures.to_string()),
                )?;
                Ok(failures)
            })?;
            if failures < MAX_COMMIT_FAILURES {
                log::warn!("[SYNC] A key change the sync server took did not commit; tried again");
                return Err(error.into());
            }
            log::warn!("[SYNC] A key change the sync server took keeps failing to commit");
            log::debug!("[SYNC] The key change's commit failed: {error}");
            db.with_conn(|conn| give_up(conn, now))?;
            Ok(None)
        }
        Err(error) => {
            log::warn!("[SYNC] A key change the sync server took cannot be committed here");
            log::debug!("[SYNC] The key change's commit failed: {error}");
            db.with_conn(|conn| give_up(conn, now))?;
            Ok(None)
        }
    }
}

/// A key change the sync server took that cannot complete here: the pending change (the new key,
/// a new Kit's token) is wiped, and `state::KEY_CHANGE_STUCK_KEY` makes every round stop with
/// `keyChangeUnverified` ("Toto zařízení je potřeba připojit znovu": turn sync off, join again).
/// The other devices pick the change up as usual. One savepoint.
fn give_up(conn: &Connection, now: i64) -> Result<()> {
    in_savepoint(conn, "sync_key_change_given_up", || {
        wipe_pending(conn)?;
        state::set_config_text(conn, state::KEY_CHANGE_COMMIT_FAILURES_KEY, None)?;
        state::set_config_text(conn, state::KEY_CHANGE_STUCK_KEY, Some(&now.to_string()))
    })
}

/// Whether this device gave up a key change of its own (`give_up`): until sync is turned off,
/// nothing syncs here.
pub fn stuck(conn: &Connection) -> Result<bool> {
    Ok(state::config_text(conn, state::KEY_CHANGE_STUCK_KEY)?.is_some())
}

/// A lost race (`403 token_read_only`, spec §10.1): this device picks the other change up and
/// tells whether it already removed every device this one meant to.
async fn raced<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    change: &PendingChange,
    data_dir: Option<&Path>,
    now: i64,
) -> SyncResult<Outcome> {
    match pickup::pick_up(relay, db, data_dir, now).await? {
        Pickup::RemovedHere { .. } => Ok(Outcome::RemovedHere),
        Pickup::Adopted { by, .. } => Ok(db.with_conn(|conn| {
            let by = device_name(conn, by)?;
            let all_removed = change.removed.iter().all(|record| {
                trust::entry(conn, record.subject)
                    .ok()
                    .flatten()
                    .is_some_and(|e| e.state == TrustState::Removed)
            });
            Ok(if all_removed && !change.removed.is_empty() {
                Outcome::AlreadyRemoved { by }
            } else {
                Outcome::Raced { by: Some(by) }
            })
        })?),
        Pickup::Nothing | Pickup::NotGiven | Pickup::Unverified => Ok(Outcome::Raced { by: None }),
    }
}

/// Resolves this device's pending key change, if any (spec §6.4 step 6), with no person needed:
/// the new token reads the vault → it landed, committed with the head of its bundle; the new token
/// is unknown (`401`) → sent again, with `send`'s outcomes. `Ok(None)` when nothing was pending.
/// No answer leaves it pending and returns the error, so the caller pushes nothing.
pub async fn resolve_pending<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    data_dir: Option<&Path>,
    now: i64,
) -> SyncResult<Option<Outcome>> {
    let loaded = db.with_conn(|conn| {
        let Some(change) = load_pending(conn)? else {
            return Ok(None);
        };
        if change.legacy {
            // Stored before the base existed: it cannot be committed with a range.
            log::warn!("[SYNC] A pending key change of an older format is dropped");
            wipe_not_done(conn, &change, true, None)?;
            return Ok(None);
        }
        let creds = keys::credentials(conn)?.ok_or_else(not_set_up)?;
        if creds.keys.current_epoch() != change.from {
            // The key moved on without it (a commit clears it in the same savepoint): another
            // device's change was picked up first. Nothing to send.
            log::warn!("[SYNC] A pending key change no longer fits this device's key: dropped");
            wipe_not_done(conn, &change, true, None)?;
            return Ok(None);
        }
        Ok(Some((change, creds, state::rekey_seen(conn)?)))
    })?;
    let Some((change, creds, seen)) = loaded else {
        return Ok(None);
    };
    let new_auth = change.new_auth(&creds);
    match relay.vault_info(&new_auth).await {
        Ok(_) => {
            // The new token reads the vault, so the server took the change; a bundle no longer
            // listed (they go after 30 days) cannot be committed with its head: given up.
            let Some(rotated) = own_rotation(relay, &new_auth, seen, &change.bundle).await? else {
                log::warn!("[SYNC] A key change the sync server took is no longer listed");
                db.with_conn(|conn| give_up(conn, now))?;
                return Ok(Some(Outcome::Stuck));
            };
            let Some(epoch) = commit_taken(db, &change, rotated, now)? else {
                return Ok(Some(Outcome::Stuck));
            };
            finish_own_head(relay, db, now).await;
            log::info!("[SYNC] A pending key change had landed: the key is at epoch {epoch}");
            Ok(Some(Outcome::Changed {
                epoch,
                removed: change.removed_devices(),
                kit: None,
            }))
        }
        Err(RelayError::Unauthorized) => {
            // It did not land. A takeover is sent again only while it is still one this device
            // may make and the server still shows what the first look saw (audit of 2026-12-21,
            // F6): the head may have been verified or refuted since, and the first try's fresh
            // read is as old as the wait. Else it is dropped as not done (silently when nobody
            // asked for it), and whatever still waits is judged afresh.
            if let Some(over) = change.over {
                // The records are looked for first: this runs before the round's own look-ahead.
                head::verify_heads(relay, db, &creds, now).await?;
                let stands = db.with_conn(|conn| takeover_still_stands(conn, over))?
                    && matches!(preflight(relay, db, &creds).await?, Preflight::Same);
                if !stands {
                    log::info!("[SYNC] A stored takeover no longer stands: it is not sent again");
                    db.with_conn(|conn| wipe_not_done(conn, &change, true, None))?;
                    return Ok(None);
                }
            }
            match send(relay, db, &creds, &change, data_dir, true, now).await? {
                Sent::Done(outcome) => Ok(Some(outcome)),
                Sent::Pending(error) => Err(error),
            }
        }
        Err(error) => Err(error.into()),
    }
}

/// The rotation and head of the bundle this device stored, if the server lists it (read with
/// `auth`, a token that reads the vault). Rotations must go up from page to page, and the walk
/// takes at most `pickup::MAX_BUNDLES_PER_WALK` bundles: a server paging for ever is refused. The
/// rotation and head it finds are the server's word, trusted as those of a `200` are.
async fn own_rotation<R: Relay>(
    relay: &R,
    auth: &VaultAuth,
    seen: u32,
    bundle: &[u8],
) -> SyncResult<Option<Rotated>> {
    let mut after = seen;
    let mut walked = 0usize;
    loop {
        let page = relay.rekeys(auth, after, MAX_REKEY_PAGE).await?;
        for rekey in &page.rekeys {
            walked += 1;
            if rekey.rotation <= after || walked > pickup::MAX_BUNDLES_PER_WALK {
                return Err(SyncError::from(RelayError::Protocol(
                    "the list of key changes does not end".into(),
                )));
            }
            after = rekey.rotation;
            if rekey.bundle == bundle {
                return Ok(Some(Rotated {
                    rotation: rekey.rotation,
                    head: rekey.head,
                }));
            }
        }
        if !page.more || page.rekeys.is_empty() {
            return Ok(None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::sync::identity::new_sign_seed;

    #[test]
    fn a_range_longer_than_half_a_read_is_not_readable() {
        assert!(range_is_readable(0, 100, 100));
        assert!(range_is_readable(5, 5 + REMOVAL_MAX_BEHIND, 5));
        assert!(!range_is_readable(5, 6 + REMOVAL_MAX_BEHIND, 5));
        assert!(!range_is_readable(6, 10, 5), "the floor above the cursor");
        assert!(
            range_is_readable(0, 3, 9),
            "a head below the cursor refuses nothing here"
        );
        assert!(REMOVAL_MAX_BEHIND < MAX_PULL_PAGES as u64 * PULL_PAGE as u64);
    }

    fn change() -> PendingChange {
        let seed = new_sign_seed().expect("seed");
        let record = Record::sign(
            RecordType::Removed,
            [0x22; 16],
            DeviceId([3; 16]),
            DeviceId([1; 16]),
            1_700_000_000,
            4,
            &seed,
        )
        .expect("record");
        PendingChange {
            from: 4,
            to: 5,
            base: 77,
            over: None,
            legacy: false,
            key: Zeroizing::new([0x5a; 32]),
            bundle: vec![1, 2, 3, 250],
            removed: vec![record],
            confirm: vec![DeviceId([7; 16])],
            kit: None,
        }
    }

    /// A pending change that makes a new Kit replacing another.
    fn kit_change() -> PendingChange {
        let seed = new_sign_seed().expect("seed");
        let keys =
            crate::services::sync::identity::KitSecret::from_bytes(Zeroizing::new([0x44; 32]))
                .derive(&[0x22; 16]);
        let cert = crate::services::sync::identity::cert::issue_kit(
            &seed,
            DeviceId([1; 16]),
            &keys,
            1_700_000_000,
        )
        .expect("Kit");
        let replaces = Record::sign(
            RecordType::Removed,
            [0x22; 16],
            DeviceId([9; 16]),
            DeviceId([1; 16]),
            1_700_000_000,
            4,
            &seed,
        )
        .expect("record");
        PendingChange {
            kit: Some(PendingKit {
                envelope: vec![9, 8, 7],
                token: Some(Zeroizing::new(keys.token().to_string())),
                cert: Some(cert),
                replaces: Some(replaces.clone()),
                retired: vec![replaces],
            }),
            ..change()
        }
    }

    #[test]
    fn the_pending_change_round_trips_and_is_never_printed() {
        let change = change();
        let json = change.to_json();

        let back = PendingChange::from_json(&json).expect("parses");

        assert_eq!((back.from, back.to, back.base), (4, 5, 77));
        assert!(!back.legacy);
        assert!(
            json.contains("\"v\":3,\"from\":4,\"to\":5,\"base\":77,"),
            "{}",
            json.as_str()
        );
        assert_eq!(*back.key, [0x5a; 32]);
        assert_eq!(back.bundle, change.bundle);
        assert_eq!(back.removed, change.removed);
        assert_eq!(back.confirm, change.confirm);
        assert!(back.kit.is_none());
        let printed = format!("{change:?}");
        assert!(printed.contains("<redacted>"), "{printed}");
        assert!(!printed.contains("5a5a"), "{printed}");
        assert!(!printed.contains("90"), "{printed}");
    }

    #[test]
    fn a_pending_change_that_does_not_read_is_refused() {
        let json = change().to_json();
        for broken in [
            json.replace("\"v\":3", "\"v\":1"),
            json.replace("\"v\":3", "\"v\":4"),
            // version 3 without its base, version 2 with one
            json.replace(",\"base\":77", ""),
            json.replace("\"v\":3", "\"v\":2"),
            json.replace("\"to\":5", "\"to\":6"),
            json.replace("]}", "],\"extra\":1}"),
            json.replace("\"key\":\"", "\"key\":\"AA"),
        ] {
            assert!(PendingChange::from_json(&broken).is_err(), "{broken}");
        }
    }

    #[test]
    fn a_takeover_is_stored_as_version_4_with_the_epoch_it_takes_over() {
        let change = PendingChange {
            over: Some(3),
            ..change()
        };
        let json = change.to_json();

        assert!(
            json.contains("\"v\":4,\"from\":4,\"to\":5,\"base\":77,\"over\":3,"),
            "{}",
            json.as_str()
        );
        let back = PendingChange::from_json(&json).expect("parses");
        assert_eq!(back.over, Some(3));
        assert_eq!((back.from, back.to, back.base), (4, 5, 77));
        assert!(!back.silent(), "it removes a device: a person asked for it");
        let alone = PendingChange {
            over: Some(3),
            removed: Vec::new(),
            ..self::change()
        };
        assert!(alone.silent());
        assert!(!self::change().silent(), "no takeover is never silent");
    }

    #[test]
    fn a_stored_takeover_that_names_what_no_record_may_is_refused() {
        let json = PendingChange {
            over: Some(3),
            ..change()
        }
        .to_json();
        for broken in [
            // the epochs a takeover record may name: 1 <= over <= from
            json.replace("\"over\":3", "\"over\":0"),
            json.replace("\"over\":3", "\"over\":5"),
            // a version and an `over` that do not belong together
            json.replace("\"over\":3,", ""),
            json.replace("\"v\":4", "\"v\":3"),
            json.replace(",\"base\":77", ""),
        ] {
            assert!(PendingChange::from_json(&broken).is_err(), "{broken}");
        }
        let lowest = json.replace("\"over\":3", "\"over\":1");
        assert_eq!(
            PendingChange::from_json(&lowest).expect("parses").over,
            Some(1)
        );
        let highest = json.replace("\"over\":3", "\"over\":4");
        assert_eq!(
            PendingChange::from_json(&highest).expect("parses").over,
            Some(4)
        );
    }

    #[test]
    fn a_version_2_pending_change_reads_as_legacy_with_no_base() {
        let json = change()
            .to_json()
            .replace("\"v\":3", "\"v\":2")
            .replace(",\"base\":77", "");

        let back = PendingChange::from_json(&json).expect("a version 2 value is still read");

        assert!(back.legacy);
        assert_eq!((back.from, back.to), (4, 5));
        assert_eq!(back.removed_devices(), change().removed_devices());
    }

    #[test]
    fn the_kit_part_round_trips_and_its_token_is_never_printed() {
        let change = kit_change();
        let token = change
            .kit
            .as_ref()
            .and_then(|k| k.token.as_ref())
            .expect("token")
            .to_string();
        let json = change.to_json();

        let back = PendingChange::from_json(&json).expect("parses");

        let (kit, original) = (
            back.kit.as_ref().expect("kit"),
            change.kit.as_ref().expect("kit"),
        );
        assert_eq!(kit.envelope, original.envelope);
        assert_eq!(
            kit.token.as_deref().map(String::as_str),
            Some(token.as_str())
        );
        assert_eq!(kit.cert, original.cert);
        assert_eq!(kit.replaces, original.replaces);
        assert_eq!(kit.retired, original.retired);
        assert!(back.new_kit());
        assert!(!format!("{change:?}").contains(&token));
        // A Kit that stays: the envelope alone.
        let staying = PendingChange {
            kit: Some(PendingKit {
                envelope: vec![1],
                token: None,
                cert: None,
                replaces: None,
                retired: Vec::new(),
            }),
            ..self::change()
        };
        let back = PendingChange::from_json(&staying.to_json()).expect("parses");
        assert!(!back.new_kit());
        // A token without a certificate (or the other way round) is not a Kit part.
        let broken = json.replacen(",\"token\":\"", ",\"x\":\"", 1);
        assert!(PendingChange::from_json(&broken).is_err());
    }
}
