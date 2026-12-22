//! What the UI is told about device sync beyond the engine's phase (revision §6.4, §6.5): the
//! status fields that read the trust store, the key-change notices and the recovery kit, a
//! removal plan and its outcome as wire types. Everything here is read-only except the dismissals
//! and `list_shown` (the device list was on screen);
//! the decisions live in `identity::trust`, `rekey` and `setup`.

use rusqlite::{Connection, OptionalExtension};

use super::engine::status::{self, Runtime};
use super::hlc::DeviceId;
use super::identity::trust::{self, ExclusionReason, TrustState};
use super::identity::CertKind;
use super::news::{self, NewsKind};
use super::rekey::kit::{self, KitStorage};
use super::rekey::rotate::{self, Plan, ReplacesKit};
use super::rekey::{self, head};
use super::{devices, join, state};
use crate::error::Result;
use crate::models::sync::{
    KitCheck, KitCheckResult, RemovalDroppingOut, RemovalPlan, RemovalPlanDevice,
    SyncAfterKitDevice, SyncAfterKitJoin, SyncCheckReason, SyncKeyChangeOverrun, SyncKitInfo,
    SyncKitStorage, SyncMissedChanges, SyncNewDevice, SyncNoticeKind, SyncRemovalNotDone,
    SyncRemovalNotice, SyncRemovedNotice, SyncWaitingForRemover,
};
use crate::models::ReplacesKit as ReplacesKitView;
use crate::services::sync::setup;

/// A signed key change that has not come for this long is waited for by a device that takes it
/// over by itself (`rotate::takeover_state`).
pub const WAITING_AFTER_SECS: i64 = 86_400;

/// The waiting panel shows when the newest unverified head has waited this long: two days, one
/// more than the automatic takeover, which had its chance first.
pub const WAITING_PANEL_AFTER_SECS: i64 = 2 * WAITING_AFTER_SECS;

/// The status fields of an enabled profile that are read from its stores.
#[derive(Debug, Default)]
pub struct Extras {
    pub removal_supported: bool,
    pub removal_pending: bool,
    pub own_change_finishing: bool,
    pub removal_notice: Option<SyncRemovalNotice>,
    pub removal_not_done: Option<SyncRemovalNotDone>,
    pub key_change_overrun: Option<SyncKeyChangeOverrun>,
    pub rejoin_by: Option<String>,
    pub waiting_for_remover: Option<SyncWaitingForRemover>,
    pub new_devices: Vec<SyncNewDevice>,
    pub recovery_kit: Option<SyncKitInfo>,
    pub kit_used: Option<i64>,
    pub after_kit_join: Option<SyncAfterKitJoin>,
    pub syncing_since: Option<i64>,
    pub first_upload: bool,
    pub missed_changes: Option<SyncMissedChanges>,
}

/// Why sync is off on this device, when another device removed it and the person has not
/// dismissed it. Readable with sync off.
pub fn removed_notice(conn: &Connection) -> Result<Option<SyncRemovedNotice>> {
    Ok(rekey::removed_notice(conn)?.map(|n| SyncRemovedNotice {
        by: n.by,
        at: n.at,
        unsent: n.unsent,
        left: n.left,
    }))
}

fn name_of_hex(conn: &Connection, hex: &str) -> Result<Option<String>> {
    match DeviceId::from_hex(hex) {
        Ok(device) => Ok(Some(rekey::device_name(conn, device)?)),
        Err(_) => Ok(None),
    }
}

/// When this device adopted `epoch` (unix seconds), if it recorded it.
pub(crate) fn adopted_at(conn: &Connection, epoch: u32) -> Result<Option<i64>> {
    Ok(conn
        .query_row(
            "SELECT adopted_at FROM sync_epochs WHERE epoch = ?1",
            [epoch],
            |r| r.get(0),
        )
        .optional()?)
}

fn kit_storage_view(storage: KitStorage) -> SyncKitStorage {
    match storage {
        KitStorage::Paper => SyncKitStorage::Paper,
        KitStorage::Copied => SyncKitStorage::Copied,
        KitStorage::File => SyncKitStorage::File,
        KitStorage::Cloud => SyncKitStorage::Cloud,
    }
}

/// The notice of who made a key change this device could not verify (`rejoinBy`).
fn rejoin_by(conn: &Connection) -> Result<Option<String>> {
    let Some(value) = state::config_text(conn, state::KEY_CHANGE_UNVERIFIED_KEY)? else {
        return Ok(None);
    };
    Ok(serde_json::from_str::<serde_json::Value>(&value)
        .ok()
        .and_then(|v| v.get("by").and_then(|by| by.as_str().map(str::to_owned))))
}

/// The waiting panel's data: the NEWEST unverified head (not refuted) once it has waited
/// `WAITING_PANEL_AFTER_SECS`. Never on a device whose own head is unsigned (the remover, or a
/// taker whose takeover is unsigned). `by` is the maker's name here (`None` when it has no row
/// here); `removable` is the maker's ID when it has a row and removing it from here would take
/// the change over;
/// `last_resort` when it is not removable and this device could not take over either.
fn waiting_for_remover(conn: &Connection, now: i64) -> Result<Option<SyncWaitingForRemover>> {
    let epochs = head::unverified_epochs(conn)?;
    if epochs.iter().any(|e| e.own_pending) {
        return Ok(None);
    }
    let Some(newest) = epochs.iter().max_by_key(|e| e.epoch) else {
        return Ok(None);
    };
    if newest.refuted {
        return Ok(None);
    }
    let Some(since) = adopted_at(conn, newest.epoch)? else {
        return Ok(None);
    };
    if now.saturating_sub(since) < WAITING_PANEL_AFTER_SECS {
        return Ok(None);
    }
    let maker = DeviceId::from_hex(&newest.by).ok();
    let by = match maker {
        Some(device) => devices::device_row(conn, device)?.map(|(name, _)| name),
        None => None,
    };
    // Only a maker with a row here can be removed from here: the removal dialog opens for a
    // device of the list (takeover design §3).
    let removable = match maker.filter(|_| by.is_some()) {
        Some(device) => match rotate::removal_takeover(conn, &[device])? {
            Some(rotate::Takeover::Ready { .. }) => Some(device.to_hex()),
            _ => None,
        },
        None => None,
    };
    let last_resort = removable.is_none()
        && matches!(
            rotate::takeover_state(conn, now)?,
            rotate::Takeover::NotHere
        );
    Ok(Some(SyncWaitingForRemover {
        by,
        since,
        removable,
        last_resort,
    }))
}

/// The status fields of an enabled profile (`Extras`), at `now`.
pub fn extras(conn: &Connection, runtime: &Runtime, now: i64) -> Result<Extras> {
    let removal_notice = rekey::key_change_notice(conn)?.map(|n| SyncRemovalNotice {
        by: n.by,
        at: n.at,
        removed: n.removed,
        kit_replaced: n.kit_replaced,
    });
    // A removal another device finished meanwhile is read from the removed devices' rows
    // (design of 2026-11-21 §5.3): no notice. One that was to make a new recovery kit still is.
    let removal_not_done = rekey::removal_not_done(conn)?
        .filter(|n| !n.already_removed || n.kit_replaced)
        .map(|n| SyncRemovalNotDone {
            by: n.by,
            devices: n.devices,
            already_removed: n.already_removed,
            kit_replaced: n.kit_replaced,
        });
    let key_change_overrun = match rekey::key_change_overrun(conn)? {
        Some(overrun) => Some(SyncKeyChangeOverrun {
            at: adopted_at(conn, overrun.epoch)?,
        }),
        None => None,
    };
    let waiting_for_remover = waiting_for_remover(conn, now)?;

    let notices = trust::new_devices(conn)?;
    let mut new_devices = Vec::new();
    if !notices.is_empty() {
        let late: Vec<DeviceId> = match trust::recipients(conn, &[]) {
            Ok(r) => r
                .excluded
                .into_iter()
                .filter(|(_, reason)| *reason == ExclusionReason::LateVouch)
                .map(|(device, _)| device)
                .collect(),
            Err(error) => {
                // The status still shows the list; only the "left out until kept" mark is lost.
                log::warn!(
                    "[SYNC] The recipients could not be read for the new-device list: {error}"
                );
                Vec::new()
            }
        };
        for notice in notices {
            let Ok(device) = DeviceId::from_hex(&notice.device) else {
                continue;
            };
            // A device that is gone (removed, left) or never pinned is no news any more.
            let Some(entry) = trust::entry(conn, device)? else {
                continue;
            };
            if entry.state != TrustState::Trusted {
                continue;
            }
            new_devices.push(SyncNewDevice {
                name: rekey::device_name(conn, device)?,
                by: if notice.via_kit || entry.kind == CertKind::RecoveryKit {
                    String::new()
                } else {
                    name_of_hex(conn, &notice.by)?.unwrap_or_default()
                },
                at: notice.at,
                via_kit: notice.via_kit,
                late_vouch: late.contains(&device),
                id: notice.device,
            });
        }
    }

    let recovery_kit = match kit::current(conn)? {
        Some(current) => Some(SyncKitInfo {
            created_at: current.created_at,
            created_by: devices::device_row(conn, current.created_by)?.map(|(name, _)| name),
            storage: current.storage.map(kit_storage_view),
            last_read_at: runtime.kit_last_read,
            is_news: news::is_news(&news::current(conn, now)?, NewsKind::Kit, None),
        }),
        None => None,
    };
    let after_kit_join = match join::after_kit_join(conn)? {
        Some(hold) => {
            let mut devices = Vec::new();
            for hex in &hold.devices {
                if let Some(name) = name_of_hex(conn, hex)? {
                    devices.push(SyncAfterKitDevice {
                        id: hex.clone(),
                        name,
                    });
                }
            }
            Some(SyncAfterKitJoin {
                devices,
                newest_change_at: hold.newest_change_at,
            })
        }
        None => None,
    };
    Ok(Extras {
        removal_supported: trust::is_supported(conn)?,
        removal_pending: rotate::pending(conn)?,
        own_change_finishing: head::own_unverified(conn)?,
        removal_notice,
        removal_not_done,
        key_change_overrun,
        rejoin_by: rejoin_by(conn)?,
        waiting_for_remover,
        new_devices,
        recovery_kit,
        kit_used: status::kit_used(conn, runtime.kit_last_read, now)?,
        after_kit_join,
        syncing_since: if runtime.running_round {
            runtime.round_started_at
        } else {
            None
        },
        first_upload: state::snapshot_seq(conn)?.is_none()
            && state::marks(conn)?.is_some_and(|marks| marks.snapshot_uploaded_at.is_none()),
        missed_changes: missed_changes(conn)?,
    })
}

/// The miss a skipped change left, while it stands (`state::skipped_miss`): with when this device
/// made its newest skip, or without a time when the miss only came with a snapshot
/// (`state::local_skip`). Gone once a clean snapshot heals it.
fn missed_changes(conn: &Connection) -> Result<Option<SyncMissedChanges>> {
    if state::skipped_miss(conn)?.is_none() {
        return Ok(None);
    }
    Ok(Some(SyncMissedChanges {
        skipped_at: state::local_skip(conn)?.map(|(_, at)| at),
    }))
}

/// Settings → Sync was on screen at `now` with the device rows `shown` (hex IDs of the rows shown
/// as connected or under "Zkontrolujte"), the rows `former` (shown among the former devices) and,
/// with `kit`, the recovery kit's row (design of 2026-11-21 §5.3): their news is stamped as shown
/// (a removal only on a former row, `news::shown`), and the
/// information-only notices the top bar's popover still reads end, since the list is where they
/// are read now. Nothing here needs a password or the server, and no notice a person has to act
/// on is touched: a device that joined with the recovery kit, the kit that was used, changes after
/// a removal and a removal that did not happen keep their boxes and their stores.
///
/// * the news of `shown`, of `former` and of the kit is stamped; news of a device that is no
///   longer a row goes;
/// * the notice of another device's key change goes once no removal or kit news is unseen;
/// * the new-device notices of `shown` go, except a device that joined with the recovery kit;
/// * a removal of this device's that another device finished meanwhile goes.
pub fn list_shown(
    conn: &Connection,
    shown: &[String],
    former: &[String],
    kit: bool,
    now: i64,
) -> Result<()> {
    super::in_savepoint(conn, "sync_list_shown", || {
        let listed: Vec<String> = devices::list_devices(conn, now)?
            .into_iter()
            .map(|d| d.id)
            .collect();
        news::keep_listed(conn, &listed)?;
        news::shown(conn, now, shown, former, kit)?;
        let unseen = news::current(conn, now)?
            .iter()
            .any(|n| n.shown_at.is_none() && n.kind != NewsKind::Added);
        if !unseen {
            state::set_config_text(conn, state::KEY_CHANGE_NOTICE_KEY, None)?;
        }
        let plain: Vec<String> = trust::new_devices(conn)?
            .into_iter()
            .filter(|n| !n.via_kit && (shown.contains(&n.device) || former.contains(&n.device)))
            .map(|n| n.device)
            .collect();
        if !plain.is_empty() {
            trust::dismiss_new_devices(conn, Some(&plain))?;
        }
        if rekey::removal_not_done(conn)?.is_some_and(|n| n.already_removed && !n.kit_replaced) {
            state::set_config_text(conn, state::REMOVAL_NOT_DONE_KEY, None)?;
        }
        Ok(())
    })
}

/// "Zavřít", "Rozumím", "Vím o tom": dismisses a notice. Each is a Local `app_config` key (the
/// new-device list and the Kit read mark included); `kit_read` is the minute `kitUsed` shows.
/// `devices` (the IDs of `newDevices` the person saw) limits the new-device dismissal to those
/// entries; `None` clears the list. Other kinds ignore it.
pub fn dismiss_notice(
    conn: &Connection,
    kind: SyncNoticeKind,
    devices: Option<&[String]>,
    runtime: &Runtime,
    now: i64,
) -> Result<()> {
    let delete = |key: &str| -> Result<()> {
        conn.execute("DELETE FROM app_config WHERE key = ?1", [key])?;
        Ok(())
    };
    match kind {
        SyncNoticeKind::Removed => delete(state::REMOVED_NOTICE_KEY),
        SyncNoticeKind::RemovalNotDone => delete(state::REMOVAL_NOT_DONE_KEY),
        SyncNoticeKind::KeyChangeOverrun => delete(state::KEY_CHANGE_OVERRUN_KEY),
        SyncNoticeKind::NewDevices => trust::dismiss_new_devices(conn, devices),
        SyncNoticeKind::KitUsed => {
            if let Some(read) = status::kit_used(conn, runtime.kit_last_read, now)? {
                status::dismiss_kit_used(conn, read)?;
            }
            Ok(())
        }
    }
}

fn plan_device(
    conn: &Connection,
    device: DeviceId,
    this: DeviceId,
) -> Result<Option<RemovalPlanDevice>> {
    let row: Option<(String, String, i64)> = conn
        .query_row(
            "SELECT name, platform, joined_at FROM sync_devices WHERE id = ?1",
            [device.to_hex()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((name, platform, joined_at)) = row else {
        return Ok(None);
    };
    // "Added" is when this device first verified it, never the certificate's date.
    let entry = trust::entry(conn, device)?;
    let added_by = match &entry {
        Some(entry) if entry.kind == CertKind::Paired => {
            devices::device_row(conn, entry.issuer)?.map(|(name, _)| name)
        }
        _ => None,
    };
    Ok(Some(RemovalPlanDevice {
        id: device.to_hex(),
        name,
        platform,
        joined_at,
        this_device: device == this,
        added_at: entry.map(|e| e.pinned_at),
        added_by,
    }))
}

fn replaces_kit_view(replaces: ReplacesKit) -> ReplacesKitView {
    match replaces {
        ReplacesKit::No => ReplacesKitView::No,
        ReplacesKit::CreatorRemoved => ReplacesKitView::CreatorRemoved,
        ReplacesKit::Cloud => ReplacesKitView::Cloud,
        ReplacesKit::Asked => ReplacesKitView::Asked,
        ReplacesKit::Missing => ReplacesKitView::Missing,
    }
}

/// A removal plan as the dialog shows it: the devices (with the names, platforms and dates the
/// list has) that go, that stay, that drop out with them and why (only rows the list shows as
/// active or "Zkontrolujte"), and the ones a removed device added. A device the list does not
/// know is left out of the lists (it has no name to show).
pub fn plan_view(conn: &Connection, plan: &Plan, now: i64) -> Result<RemovalPlan> {
    let this = state::load(conn)?
        .map(|sync| sync.device)
        .unwrap_or(DeviceId([0; 16]));
    let listed = devices::list_devices(conn, now)?;
    let shown = |device: &DeviceId| {
        listed
            .iter()
            .find(|d| d.id == device.to_hex())
            .map(|d| d.status)
    };
    let mut removing = Vec::new();
    for device in &plan.removing {
        removing.extend(plan_device(conn, *device, this)?);
    }
    let mut staying = Vec::new();
    for entry in &plan.recipients {
        staying.extend(plan_device(conn, entry.device, this)?);
    }
    let mut dropping_out = Vec::new();
    for (device, reason) in &plan.excluded {
        let reason = match reason {
            ExclusionReason::IssuerRemoved => SyncCheckReason::IssuerRemoved,
            ExclusionReason::LateVouch => SyncCheckReason::LateVouch,
            ExclusionReason::IssuerUnknown
            | ExclusionReason::Unverified
            | ExclusionReason::NoKey => SyncCheckReason::Unverified,
            // Gone already, being removed now, or not shown at all.
            ExclusionReason::Removing
            | ExclusionReason::Left
            | ExclusionReason::Removed
            | ExclusionReason::SupersededQuiet => continue,
        };
        if shown(device).is_none_or(|status| status == crate::models::SyncDeviceStatus::Former) {
            continue;
        }
        if let Some(device) = plan_device(conn, *device, this)? {
            dropping_out.push(RemovalDroppingOut { device, reason });
        }
    }
    let mut added = Vec::new();
    for device in &plan.added_by_removing {
        added.extend(plan_device(conn, *device, this)?);
    }
    // Only devices the dialog lists can start ticked.
    let ticked_by_default = plan
        .recently_added
        .iter()
        .map(DeviceId::to_hex)
        .filter(|id| added.iter().any(|d| d.id == *id))
        .collect();
    Ok(RemovalPlan {
        removing,
        staying,
        dropping_out,
        added_by_removing: added,
        ticked_by_default,
        replaces_kit: replaces_kit_view(plan.replaces_kit),
        kit_not_updated: plan.kit_not_updated,
        consent: plan.consent.clone(),
    })
}

/// "Ověřit sadu"'s answer as the wire type.
pub fn kit_check_view(check: setup::KitCheck) -> KitCheck {
    match check {
        setup::KitCheck::Valid => KitCheck {
            result: KitCheckResult::Valid,
            replaced_at: None,
            current_created_at: None,
        },
        setup::KitCheck::Replaced {
            at,
            current_created_at,
        } => KitCheck {
            result: KitCheckResult::Replaced,
            replaced_at: at,
            current_created_at,
        },
        setup::KitCheck::OtherSync => KitCheck {
            result: KitCheckResult::OtherSync,
            replaced_at: None,
            current_created_at: None,
        },
        setup::KitCheck::Unknown => KitCheck {
            result: KitCheckResult::Unknown,
            replaced_at: None,
            current_created_at: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::AppError;
    use crate::models::sync::{SyncPhase, SyncProblem};
    use crate::services::sync::engine::status::{status_at, Runtime};
    use crate::services::sync::identity::cert::{self, CertFields, CertKind, TicketSecret};
    use crate::services::sync::identity::{sign_pub, KitSecret, SignSeed};
    use crate::services::sync::keys::VaultId;
    use crate::services::sync::rekey::{
        write_key_change_notice, write_key_change_overrun, write_removal_not_done, KeyChangeNotice,
        KeyChangeOverrun, RemovalNotDone,
    };
    use crate::services::sync::test_support::migrated;
    use rusqlite::params;
    use zeroize::Zeroizing;

    const VAULT: [u8; 16] = [0x11; 16];
    const NOW: i64 = 1_794_816_000;
    const DAY: i64 = 86_400;
    const ME: DeviceId = DeviceId([1; 16]);
    const B: DeviceId = DeviceId([2; 16]);

    fn seed(device: DeviceId) -> SignSeed {
        SignSeed::from_bytes(Zeroizing::new([device.0[0]; 32]))
    }

    fn fields(device: DeviceId) -> CertFields {
        CertFields {
            vault_id: VAULT,
            device,
            box_pub: [device.0[0] ^ 0xb0; 32],
            issued_at: NOW,
        }
    }

    /// An enabled profile of `ME` with its genesis pinned and rows for `ME` and `B` (paired).
    fn enabled() -> Connection {
        let conn = migrated();
        state::enable(&conn, ME).unwrap();
        conn.execute(
            "UPDATE sync_state SET vault_id = ?1",
            [VaultId(VAULT).to_b64()],
        )
        .unwrap();
        let genesis = cert::issue_self(CertKind::Genesis, &fields(ME), &seed(ME)).unwrap();
        trust::seed_own(&conn, &genesis, NOW).unwrap();
        insert_row(&conn, ME, "MacBook", Some(&genesis));
        let (secret, ticket) = cert::ticket_from_secret(
            TicketSecret::from_bytes(Zeroizing::new([0x70; 32])),
            &seed(ME),
            VAULT,
            ME,
            NOW,
        );
        let paired = cert::issue_paired(
            &secret,
            &ticket,
            ME,
            &sign_pub(&seed(ME)),
            &fields(B),
            &seed(B),
        )
        .unwrap();
        insert_row(&conn, B, "iPhone", Some(&paired));
        trust::refresh(&conn, NOW).unwrap();
        // Pinning B wrote a new-device notice; the tests start without news.
        conn.execute(
            "DELETE FROM app_config WHERE key = ?1",
            [trust::NEW_DEVICES_KEY],
        )
        .unwrap();
        conn
    }

    fn insert_row(
        conn: &Connection,
        device: DeviceId,
        name: &str,
        cert: Option<&crate::services::sync::identity::Certificate>,
    ) {
        conn.execute(
            "INSERT INTO sync_devices (id, public_key, name, platform, app_version, joined_at, cert) \
             VALUES (?1, 'PK', ?2, 'macos', '1.0', 1, ?3)",
            params![device.to_hex(), name, cert.map(|c| c.to_b64())],
        )
        .unwrap();
    }

    fn status(conn: &Connection, runtime: &Runtime) -> crate::models::SyncStatus {
        status_at(conn, runtime, NOW).unwrap()
    }

    #[test]
    fn why_sync_is_off_shows_while_sync_is_off() {
        let conn = migrated();
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2)",
            params![
                state::REMOVED_NOTICE_KEY,
                r#"{"by":"iPhone","at":1790000000,"unsent":3,"left":false}"#
            ],
        )
        .unwrap();

        let shown = status(&conn, &Runtime::default());

        assert_eq!(shown.phase, SyncPhase::Off);
        assert_eq!(
            shown.removed_notice,
            Some(SyncRemovedNotice {
                by: "iPhone".into(),
                at: 1_790_000_000,
                unsent: 3,
                left: false
            })
        );
        assert!(!shown.removal_supported);

        dismiss_notice(
            &conn,
            SyncNoticeKind::Removed,
            None,
            &Runtime::default(),
            NOW,
        )
        .unwrap();
        assert_eq!(status(&conn, &Runtime::default()).removed_notice, None);
    }

    #[test]
    fn a_phase_5_vault_supports_removal_and_a_plain_status_is_quiet() {
        let conn = enabled();

        let shown = status(&conn, &Runtime::default());

        assert!(shown.removal_supported);
        assert!(!shown.removal_pending);
        assert_eq!(shown.removal_notice, None);
        assert_eq!(shown.removal_not_done, None);
        assert_eq!(shown.key_change_overrun, None);
        assert_eq!(shown.rejoin_by, None);
        assert_eq!(shown.waiting_for_remover, None);
        assert!(shown.new_devices.is_empty());
        assert_eq!(shown.recovery_kit, None);
        assert_eq!(shown.kit_used, None);
        assert_eq!(shown.after_kit_join, None);
        assert_eq!(shown.syncing_since, None);
        assert!(shown.first_upload, "no snapshot uploaded or restored yet");
        conn.execute("UPDATE sync_state SET snapshot_seq = 4", [])
            .unwrap();
        conn.execute("UPDATE sync_state SET snapshot_uploaded_at = 5", [])
            .unwrap();
        assert!(!status(&conn, &Runtime::default()).first_upload);
        assert_eq!(shown.missed_changes, None);
    }

    #[test]
    fn a_skipped_miss_shows_in_the_status_with_when_it_was_skipped() {
        let conn = enabled();
        state::note_skipped_miss(&conn, 7).unwrap();
        state::note_local_skip(&conn, NOW - 5 * 86_400, NOW - 86_400).unwrap();
        state::note_local_skip(&conn, NOW - 4 * 86_400, NOW).unwrap();

        let shown = status(&conn, &Runtime::default());

        assert_eq!(
            shown.missed_changes,
            Some(SyncMissedChanges {
                skipped_at: Some(NOW)
            }),
            "the newest skip made here"
        );
    }

    #[test]
    fn an_inherited_miss_shows_without_a_time() {
        let conn = enabled();
        state::note_skipped_miss(&conn, 7).unwrap();

        let shown = status(&conn, &Runtime::default());

        assert_eq!(
            shown.missed_changes,
            Some(SyncMissedChanges { skipped_at: None })
        );
    }

    #[test]
    fn a_healed_miss_is_gone_from_the_status() {
        let conn = enabled();
        state::note_skipped_miss(&conn, 7).unwrap();
        state::note_local_skip(&conn, NOW - 5 * 86_400, NOW).unwrap();

        state::clear_skipped_miss(&conn).unwrap();

        assert_eq!(status(&conn, &Runtime::default()).missed_changes, None);
    }

    #[test]
    fn a_profile_with_sync_off_shows_no_miss() {
        let conn = enabled();
        state::note_skipped_miss(&conn, 7).unwrap();
        state::disable(&conn).unwrap();

        assert_eq!(status(&conn, &Runtime::default()).missed_changes, None);
    }

    #[test]
    fn the_notices_read_and_dismiss_one_by_one() {
        let conn = enabled();
        write_key_change_notice(
            &conn,
            &KeyChangeNotice {
                by: "iPhone".into(),
                at: NOW - 60,
                removed: vec!["iPad".into()],
                kit_replaced: true,
            },
        )
        .unwrap();
        write_removal_not_done(
            &conn,
            &RemovalNotDone {
                by: Some("iPhone".into()),
                devices: vec!["iPad".into()],
                already_removed: false,
                kit_replaced: false,
            },
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sync_epochs (epoch, rotation_head, adopted_at) VALUES (1, 10, ?1)",
            [NOW - 3600],
        )
        .unwrap();
        write_key_change_overrun(
            &conn,
            &KeyChangeOverrun {
                epoch: 1,
                head: 10,
                through: 12,
            },
        )
        .unwrap();

        let shown = status(&conn, &Runtime::default());

        assert_eq!(
            shown.removal_notice,
            Some(SyncRemovalNotice {
                by: "iPhone".into(),
                at: NOW - 60,
                removed: vec!["iPad".into()],
                kit_replaced: true
            })
        );
        assert_eq!(
            shown.removal_not_done.as_ref().map(|n| n.devices.clone()),
            Some(vec!["iPad".to_string()])
        );
        assert_eq!(
            shown.key_change_overrun,
            Some(SyncKeyChangeOverrun {
                at: Some(NOW - 3600)
            })
        );

        for kind in [
            SyncNoticeKind::RemovalNotDone,
            SyncNoticeKind::KeyChangeOverrun,
        ] {
            dismiss_notice(&conn, kind, None, &Runtime::default(), NOW).unwrap();
        }
        let shown = status(&conn, &Runtime::default());
        assert!(
            shown.removal_notice.is_some(),
            "nothing dismisses another device's removal by hand"
        );
        assert_eq!(shown.removal_not_done, None);
        assert_eq!(shown.key_change_overrun, None);
        // Showing the list ends it.
        list_shown(&conn, &[], &[], false, NOW).unwrap();
        assert_eq!(status(&conn, &Runtime::default()).removal_notice, None);
    }

    // ── The device list is the record (design of 2026-11-21 §5) ──────────────────────────────

    fn new_device_notices(conn: &Connection, notices: serde_json::Value) {
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2)",
            params![trust::NEW_DEVICES_KEY, notices.to_string()],
        )
        .unwrap();
    }

    #[test]
    fn showing_the_list_clears_the_plain_notices_and_keeps_the_kit_join_one() {
        let conn = enabled();
        let c = DeviceId([3; 16]);
        new_device_notices(
            &conn,
            serde_json::json!([
                {"device": B.to_hex(), "by": ME.to_hex(), "at": NOW - 10, "viaKit": false},
                {"device": c.to_hex(), "by": ME.to_hex(), "at": NOW - 5, "viaKit": true}
            ]),
        );
        write_key_change_notice(
            &conn,
            &KeyChangeNotice {
                by: "iPhone".into(),
                at: NOW - 60,
                removed: vec!["iPad".into()],
                kit_replaced: false,
            },
        )
        .unwrap();
        news::note(&conn, NewsKind::Added, Some(B), NOW - 10).unwrap();

        list_shown(
            &conn,
            &[ME.to_hex(), B.to_hex(), c.to_hex()],
            &[],
            true,
            NOW,
        )
        .unwrap();

        assert_eq!(rekey::key_change_notice(&conn).unwrap(), None);
        let left = trust::new_devices(&conn).unwrap();
        assert_eq!(left.len(), 1, "the kit join keeps its box until answered");
        assert!(left[0].via_kit);
        let current = news::current(&conn, NOW).unwrap();
        assert!(news::is_news(&current, NewsKind::Added, Some(&B.to_hex())));
        assert!(!news::is_unseen(
            &current,
            NewsKind::Added,
            Some(&B.to_hex())
        ));
    }

    #[test]
    fn news_that_was_not_on_screen_keeps_its_line() {
        let conn = enabled();
        let c = DeviceId([3; 16]);
        insert_row(&conn, c, "iPad", None);
        new_device_notices(
            &conn,
            serde_json::json!([
                {"device": B.to_hex(), "by": ME.to_hex(), "at": NOW - 10, "viaKit": false}
            ]),
        );
        write_key_change_notice(
            &conn,
            &KeyChangeNotice {
                by: "iPhone".into(),
                at: NOW - 60,
                removed: vec!["iPad".into()],
                kit_replaced: false,
            },
        )
        .unwrap();
        news::note(&conn, NewsKind::Removed, Some(c), NOW - 1).unwrap();

        // The list was on screen before either arrived: this device only.
        list_shown(&conn, &[ME.to_hex()], &[], false, NOW).unwrap();

        assert!(rekey::key_change_notice(&conn).unwrap().is_some());
        assert_eq!(trust::new_devices(&conn).unwrap().len(), 1);
        assert!(news::is_unseen(
            &news::current(&conn, NOW).unwrap(),
            NewsKind::Removed,
            Some(&c.to_hex())
        ));
        // The removed device's row was still shown as connected when its removal arrived (the
        // list was loaded before it): the removal is not read yet (audit of 2026-12-21, B1).
        list_shown(&conn, &[ME.to_hex(), c.to_hex()], &[], false, NOW).unwrap();
        assert!(rekey::key_change_notice(&conn).unwrap().is_some());
        assert!(news::is_unseen(
            &news::current(&conn, NOW).unwrap(),
            NewsKind::Removed,
            Some(&c.to_hex())
        ));
        // With the row on screen among the former devices both end.
        list_shown(&conn, &[ME.to_hex(), B.to_hex()], &[c.to_hex()], false, NOW).unwrap();
        assert_eq!(rekey::key_change_notice(&conn).unwrap(), None);
        assert!(trust::new_devices(&conn).unwrap().is_empty());
    }

    #[test]
    fn news_of_a_device_that_is_no_longer_a_row_goes_when_the_list_is_shown() {
        let conn = enabled();
        news::note(&conn, NewsKind::Added, Some(DeviceId([9; 16])), NOW).unwrap();
        list_shown(&conn, &[ME.to_hex(), B.to_hex()], &[], false, NOW).unwrap();
        assert!(news::current(&conn, NOW).unwrap().is_empty());
    }

    #[test]
    fn a_removal_someone_else_finished_is_not_a_notice() {
        let conn = enabled();
        let not_done = |already_removed, kit_replaced| RemovalNotDone {
            by: Some("iPhone".into()),
            devices: vec!["iPad".into()],
            already_removed,
            kit_replaced,
        };
        write_removal_not_done(&conn, &not_done(true, false)).unwrap();
        assert_eq!(status(&conn, &Runtime::default()).removal_not_done, None);
        list_shown(&conn, &[], &[], false, NOW).unwrap();
        assert_eq!(rekey::removal_not_done(&conn).unwrap(), None);

        // One that was to make a new recovery kit, or that did not happen, stays a notice, and
        // showing the list does not end it.
        for notice in [not_done(true, true), not_done(false, false)] {
            write_removal_not_done(&conn, &notice).unwrap();
            assert!(status(&conn, &Runtime::default())
                .removal_not_done
                .is_some());
            list_shown(&conn, &[], &[], false, NOW).unwrap();
            assert!(rekey::removal_not_done(&conn).unwrap().is_some());
        }
    }

    #[test]
    fn showing_the_list_leaves_the_notices_a_person_has_to_act_on() {
        let conn = enabled();
        conn.execute(
            "INSERT INTO sync_epochs (epoch, rotation_head, adopted_at) VALUES (1, 10, ?1)",
            [NOW - 3600],
        )
        .unwrap();
        write_key_change_overrun(
            &conn,
            &KeyChangeOverrun {
                epoch: 1,
                head: 10,
                through: 12,
            },
        )
        .unwrap();
        list_shown(&conn, &[ME.to_hex(), B.to_hex()], &[], true, NOW).unwrap();
        assert!(status(&conn, &Runtime::default())
            .key_change_overrun
            .is_some());
    }

    #[test]
    fn a_new_kit_by_another_device_marks_the_kit() {
        let conn = enabled();
        let keys = KitSecret::from_bytes(Zeroizing::new([0x0c; 32])).derive(&VAULT);
        let kit = cert::issue_kit(&seed(ME), ME, &keys, NOW - DAY).unwrap();
        trust::pin_created_kit(&conn, &kit, NOW).unwrap();
        let is_news = |at: i64| {
            status_at(&conn, &Runtime::default(), at)
                .unwrap()
                .recovery_kit
                .expect("a kit")
                .is_news
        };
        assert!(!is_news(NOW), "a kit made here is no news");
        news::note(&conn, NewsKind::Kit, None, NOW).unwrap();
        assert!(is_news(NOW));
        list_shown(&conn, &[], &[], true, NOW + DAY).unwrap();
        assert!(is_news(NOW + 8 * DAY));
        assert!(!is_news(NOW + 8 * DAY + 1));
    }

    #[test]
    fn who_made_a_key_change_this_device_cannot_verify_is_shown() {
        let conn = enabled();
        state::set_config_text(
            &conn,
            state::KEY_CHANGE_UNVERIFIED_KEY,
            Some(r#"{"by":"Stranger"}"#),
        )
        .unwrap();

        assert_eq!(
            status(&conn, &Runtime::default()).rejoin_by.as_deref(),
            Some("Stranger")
        );
        // Not a JSON object with a name: nothing to show.
        state::set_config_text(&conn, state::KEY_CHANGE_UNVERIFIED_KEY, Some("junk")).unwrap();
        assert_eq!(status(&conn, &Runtime::default()).rejoin_by, None);
    }

    const C: DeviceId = DeviceId([3; 16]);

    /// Rewrites the stored unverified heads (the first look and the refutation are set by the
    /// engine's pulls; these tests only read them).
    fn edit_heads(conn: &Connection, edit: impl Fn(&mut head::UnverifiedEpoch)) {
        let mut epochs = head::unverified_epochs(conn).unwrap();
        epochs.iter_mut().for_each(edit);
        conn.execute(
            "UPDATE app_config SET value = ?2 WHERE key = ?1",
            params![
                state::UNVERIFIED_EPOCHS_KEY,
                serde_json::to_string(&epochs).unwrap()
            ],
        )
        .unwrap();
    }

    fn looked(conn: &Connection) {
        edit_heads(conn, |e| e.look = head::Look::Done);
    }

    fn waiting(conn: &Connection) -> Option<SyncWaitingForRemover> {
        status(conn, &Runtime::default()).waiting_for_remover
    }

    /// The profile holds the vault key of `epoch`, as the pickup of a key change leaves it: what
    /// this device could take over is judged against the key it holds (`rotate::takeable_entries`).
    fn hold_key(conn: &Connection, epoch: u32) {
        let creds = crate::services::sync::keys::Credentials {
            relay_url: "https://relay.test".into(),
            account: "account".into(),
            vault_id: VaultId(VAULT),
            keys: crate::services::sync::keys::VaultKeys::single(epoch, Zeroizing::new([0x33; 32])),
        };
        crate::services::sync::keys::save_credentials(conn, &creds).unwrap();
    }

    #[test]
    fn a_head_that_has_not_come_for_two_days_is_waiting_for_the_remover() {
        let conn = enabled();
        hold_key(&conn, 1);
        // Adopted 49 hours ago from B; its signed head has not been seen.
        state::record_epoch(&conn, 1, 10, Some(B), NOW - 49 * 3600).unwrap();
        head::note_unverified(&conn, 1, Some(10), Some(1), B, 4).unwrap();
        looked(&conn);

        let shown = waiting(&conn).expect("waiting after 48 hours");

        assert_eq!(shown.by.as_deref(), Some("iPhone"));
        assert_eq!(shown.since, NOW - 49 * 3600);
        assert_eq!(shown.removable, Some(B.to_hex()));
        assert!(!shown.last_resort);
        // Younger than two days (a day is no longer enough): nothing yet.
        conn.execute("UPDATE sync_epochs SET adopted_at = ?1", [NOW - 25 * 3600])
            .unwrap();
        assert_eq!(waiting(&conn), None);
    }

    #[test]
    fn the_panel_names_the_maker_of_the_newest_head_and_waits_for_its_own_two_days() {
        let conn = enabled();
        hold_key(&conn, 2);
        insert_row(&conn, C, "iPad", None);
        state::record_epoch(&conn, 1, 10, Some(B), NOW - 60 * 3600).unwrap();
        head::note_unverified(&conn, 1, Some(10), Some(1), B, 4).unwrap();
        state::record_epoch(&conn, 2, 20, Some(C), NOW - 3 * 3600).unwrap();
        head::note_unverified(&conn, 2, Some(20), Some(2), C, 10).unwrap();
        looked(&conn);

        // The older head has waited long, the newest only three hours: no panel.
        assert_eq!(waiting(&conn), None);

        conn.execute(
            "UPDATE sync_epochs SET adopted_at = ?1 WHERE epoch = 2",
            [NOW - 50 * 3600],
        )
        .unwrap();
        let shown = waiting(&conn).unwrap();
        assert_eq!(shown.by.as_deref(), Some("iPad"));
        assert_eq!(shown.since, NOW - 50 * 3600);
        assert_eq!(shown.removable, Some(C.to_hex()));
    }

    #[test]
    fn a_head_whose_maker_has_no_name_here_has_a_null_by() {
        let conn = enabled();
        hold_key(&conn, 1);
        // C has no row on this device.
        state::record_epoch(&conn, 1, 10, Some(C), NOW - 49 * 3600).unwrap();
        head::note_unverified(&conn, 1, Some(10), Some(1), C, 4).unwrap();
        looked(&conn);

        let shown = waiting(&conn).unwrap();

        assert_eq!(shown.by, None);
        assert_eq!(shown.since, NOW - 49 * 3600);
        // No row here, so nothing the removal dialog could be opened for (takeover design §3):
        // the texts without a name, and no button.
        assert_eq!(shown.removable, None);
        assert!(!shown.last_resort, "this device can take over by itself");
    }

    #[test]
    fn a_maker_that_is_not_known_by_id_is_neither_named_nor_removable() {
        let conn = enabled();
        hold_key(&conn, 1);
        state::record_epoch(&conn, 1, 10, None, NOW - 49 * 3600).unwrap();
        head::note_unverified(&conn, 1, Some(10), Some(1), B, 4).unwrap();
        edit_heads(&conn, |e| {
            e.by = String::new();
            e.look = head::Look::Done;
        });

        let shown = waiting(&conn).unwrap();

        assert_eq!(shown.by, None);
        assert_eq!(shown.removable, None);
        // The look is done, so this device could take over by itself: not the last resort.
        assert!(!shown.last_resort);
    }

    #[test]
    fn the_unfinished_device_is_removable_only_where_the_removal_would_be_allowed() {
        let conn = enabled();
        hold_key(&conn, 1);
        state::record_epoch(&conn, 1, 10, Some(B), NOW - 49 * 3600).unwrap();
        head::note_unverified(&conn, 1, Some(10), Some(1), B, 4).unwrap();

        // The first look is pending: the removal answers "not from here", and so would a takeover.
        let shown = waiting(&conn).unwrap();
        assert_eq!(shown.by.as_deref(), Some("iPhone"));
        assert_eq!(shown.removable, None);
        assert!(shown.last_resort);

        // The look could not be taken (given up): the same.
        edit_heads(&conn, |e| e.look = head::Look::None);
        let shown = waiting(&conn).unwrap();
        assert_eq!(shown.removable, None);
        assert!(shown.last_resort);

        // Looked: the removal is allowed, and nothing is a last resort.
        looked(&conn);
        let shown = waiting(&conn).unwrap();
        assert_eq!(shown.removable, Some(B.to_hex()));
        assert!(!shown.last_resort);
    }

    #[test]
    fn a_refuted_newest_head_is_no_waiting_state() {
        let conn = enabled();
        state::record_epoch(&conn, 1, 10, Some(B), NOW - 49 * 3600).unwrap();
        head::note_unverified(&conn, 1, Some(10), Some(1), B, 4).unwrap();
        edit_heads(&conn, |e| e.refuted = true);

        assert_eq!(waiting(&conn), None);
    }

    #[test]
    fn nothing_waits_on_the_device_whose_own_head_is_unsigned() {
        let conn = enabled();
        // This device's own committed change (a remover, or a taker whose takeover is unsigned).
        state::record_epoch(&conn, 1, 10, Some(ME), NOW - 49 * 3600).unwrap();
        head::note_own_unverified(&conn, 1, 10, 1, ME, 4, None).unwrap();
        assert_eq!(waiting(&conn), None);

        // The same with a takeover (`over` set), beside another device's older head.
        state::record_epoch(&conn, 2, 20, Some(ME), NOW - 49 * 3600).unwrap();
        head::note_unverified(&conn, 0, Some(5), Some(0), B, 1).unwrap();
        state::record_epoch(&conn, 0, 5, Some(B), NOW - 60 * 3600).unwrap();
        head::note_own_unverified(&conn, 2, 20, 2, ME, 10, Some(0)).unwrap();
        assert_eq!(waiting(&conn), None);
    }

    #[test]
    fn a_device_pinned_outside_a_join_is_news_until_dismissed() {
        let conn = enabled();
        let json = serde_json::json!([
            {"device": B.to_hex(), "by": ME.to_hex(), "at": NOW - 10, "viaKit": false},
            {"device": DeviceId([9; 16]).to_hex(), "by": ME.to_hex(), "at": NOW - 5, "viaKit": false}
        ]);
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2)",
            params![trust::NEW_DEVICES_KEY, json.to_string()],
        )
        .unwrap();

        let shown = status(&conn, &Runtime::default());

        assert_eq!(
            shown.new_devices,
            vec![SyncNewDevice {
                id: B.to_hex(),
                name: "iPhone".into(),
                by: "MacBook".into(),
                at: NOW - 10,
                via_kit: false,
                late_vouch: false
            }],
            "a device this store never pinned is no news"
        );
        // Only what the person saw goes: a device noticed after stays.
        dismiss_notice(
            &conn,
            SyncNoticeKind::NewDevices,
            Some(&[DeviceId([9; 16]).to_hex()]),
            &Runtime::default(),
            NOW,
        )
        .unwrap();
        assert_eq!(status(&conn, &Runtime::default()).new_devices.len(), 1);
        dismiss_notice(
            &conn,
            SyncNoticeKind::NewDevices,
            Some(&[B.to_hex()]),
            &Runtime::default(),
            NOW,
        )
        .unwrap();
        assert!(trust::new_devices(&conn).unwrap().is_empty());
    }

    #[test]
    fn dismissing_new_devices_without_ids_clears_the_list() {
        let conn = enabled();
        let json = serde_json::json!([
            {"device": B.to_hex(), "by": ME.to_hex(), "at": NOW - 10, "viaKit": false}
        ]);
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2)",
            params![trust::NEW_DEVICES_KEY, json.to_string()],
        )
        .unwrap();
        dismiss_notice(
            &conn,
            SyncNoticeKind::NewDevices,
            None,
            &Runtime::default(),
            NOW,
        )
        .unwrap();
        assert!(trust::new_devices(&conn).unwrap().is_empty());
    }

    #[test]
    fn the_recovery_kit_is_the_one_this_device_can_seal_to() {
        let conn = enabled();
        let keys = KitSecret::from_bytes(Zeroizing::new([0x0c; 32])).derive(&VAULT);
        let kit = cert::issue_kit(&seed(ME), ME, &keys, NOW - DAY).unwrap();
        trust::pin_created_kit(&conn, &kit, NOW).unwrap();
        let runtime = Runtime {
            kit_last_read: Some(NOW - 10 * DAY),
            ..Runtime::default()
        };

        // The row is not written yet ("neuložená"); the status still names the Kit.
        let shown = status(&conn, &runtime);
        assert_eq!(
            shown.recovery_kit,
            Some(SyncKitInfo {
                created_at: NOW - DAY,
                created_by: Some("MacBook".into()),
                storage: None,
                last_read_at: Some(NOW - 10 * DAY),
                is_news: false,
            })
        );

        kit::write_row(&conn, &kit, Some(KitStorage::Cloud), NOW).unwrap();
        let shown = status(&conn, &runtime);
        assert_eq!(
            shown.recovery_kit.and_then(|k| k.storage),
            Some(SyncKitStorage::Cloud)
        );
        // A read nobody explains is news; "Vím o tom" quiets it.
        assert_eq!(shown.kit_used, Some(NOW - 10 * DAY));
        dismiss_notice(&conn, SyncNoticeKind::KitUsed, None, &runtime, NOW).unwrap();
        assert_eq!(status(&conn, &runtime).kit_used, None);
    }

    #[test]
    fn the_hold_after_a_kit_join_lists_the_devices_by_name() {
        let conn = enabled();
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2)",
            params![
                state::AFTER_KIT_JOIN_KEY,
                serde_json::json!({"devices": [B.to_hex(), "zz"], "newestChangeAt": NOW - 5})
                    .to_string()
            ],
        )
        .unwrap();

        assert_eq!(
            status(&conn, &Runtime::default()).after_kit_join,
            Some(SyncAfterKitJoin {
                devices: vec![SyncAfterKitDevice {
                    id: B.to_hex(),
                    name: "iPhone".into()
                }],
                newest_change_at: Some(NOW - 5)
            })
        );
    }

    #[test]
    fn the_hold_after_a_kit_join_is_lifted_only_when_the_removal_is_done() {
        let hold = |conn: &Connection| {
            conn.execute(
                "INSERT OR REPLACE INTO app_config (key, value) VALUES (?1, ?2)",
                params![
                    state::AFTER_KIT_JOIN_KEY,
                    serde_json::json!({"devices": [B.to_hex()], "newestChangeAt": null})
                        .to_string()
                ],
            )
            .unwrap();
        };
        let held = |conn: &Connection| join::after_kit_join(conn).unwrap().is_some();

        // "Odebrat je" while the device is still active: refused, the hold stays.
        let conn = enabled();
        hold(&conn);
        let error = join::decide_kit_join(&conn, true).expect_err("still active");
        assert!(matches!(error, AppError::Validation(key) if key == join::REMOVAL_PENDING));
        assert!(held(&conn));
        // "Mám je" keeps them: lifted.
        join::decide_kit_join(&conn, false).unwrap();
        assert!(!held(&conn));

        // Once the device is gone, "Odebrat je" lifts it.
        hold(&conn);
        conn.execute(
            "UPDATE sync_devices SET removed = 1 WHERE id = ?1",
            [B.to_hex()],
        )
        .unwrap();
        join::decide_kit_join(&conn, true).unwrap();
        assert!(!held(&conn));

        // A key change of this device pending: neither answer lifts it.
        hold(&conn);
        conn.execute("UPDATE sync_state SET rotation_pending = '{}'", [])
            .unwrap();
        for remove_them in [false, true] {
            assert!(join::decide_kit_join(&conn, remove_them).is_err());
            assert!(held(&conn));
        }
    }

    #[test]
    fn a_running_round_says_since_when() {
        let conn = enabled();
        let running = Runtime {
            running_round: true,
            round_started_at: Some(NOW - 70),
            ..Runtime::default()
        };
        let shown = status(&conn, &running);
        assert_eq!(shown.phase, SyncPhase::Syncing);
        assert_eq!(shown.syncing_since, Some(NOW - 70));
        let idle = Runtime {
            round_started_at: Some(NOW - 70),
            problem: Some(SyncProblem::Offline),
            ..Runtime::default()
        };
        assert_eq!(status(&conn, &idle).syncing_since, None);
    }

    #[test]
    fn the_kit_check_has_four_answers() {
        assert_eq!(
            kit_check_view(setup::KitCheck::Valid).result,
            KitCheckResult::Valid
        );
        let replaced = kit_check_view(setup::KitCheck::Replaced {
            at: Some(1),
            current_created_at: Some(2),
        });
        assert_eq!(replaced.result, KitCheckResult::Replaced);
        assert_eq!(
            (replaced.replaced_at, replaced.current_created_at),
            (Some(1), Some(2))
        );
        assert_eq!(
            kit_check_view(setup::KitCheck::OtherSync).result,
            KitCheckResult::OtherSync
        );
        assert_eq!(
            kit_check_view(setup::KitCheck::Unknown).result,
            KitCheckResult::Unknown
        );
    }
}
