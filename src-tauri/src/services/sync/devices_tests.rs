//! The device list's verdicts (revision §4.1, §6.1, §6.5) over a profile with a real trust
//! store: certificates and records from the issuers of `identity`, rows as sync writes them.

use rusqlite::{params, Connection};
use zeroize::Zeroizing;

use super::devices::{hide_former_devices, list_devices, FORMER_LISTED_SECS};
use super::hlc::{pack, DeviceId};
use super::identity::cert::{self, CertFields, CertKind, Certificate, TicketSecret};
use super::identity::trust::{self, SeenWhat, TrustState};
use super::identity::{sign_pub, KitKeys, KitSecret, Record, RecordType, SignSeed};
use super::keys::VaultId;
use super::news::{self, NewsKind};
use super::registry::APP_CONFIG_SYNCED_KEYS;
use super::state;
use super::test_support::migrated;
use crate::models::sync::{
    SyncCheckReason, SyncDevice, SyncDeviceStatus, SyncFormerReason, SyncJoinedVia,
};

const VAULT: [u8; 16] = [0x11; 16];
const NOW: i64 = 1_794_816_000;
const DAY: i64 = 86_400;

#[derive(Clone, Copy)]
struct Dev(u8);

impl Dev {
    fn id(self) -> DeviceId {
        DeviceId([self.0; 16])
    }
    fn seed(self) -> SignSeed {
        SignSeed::from_bytes(Zeroizing::new([self.0; 32]))
    }
    fn fields(self, at: i64) -> CertFields {
        CertFields {
            vault_id: VAULT,
            device: self.id(),
            box_pub: [self.0 ^ 0xb0; 32],
            issued_at: at,
        }
    }
    fn genesis(self) -> Certificate {
        cert::issue_self(CertKind::Genesis, &self.fields(NOW), &self.seed()).expect("genesis")
    }
    fn paired_by(self, holder: Dev, ticket: u8) -> Certificate {
        let (secret, ticket) = cert::ticket_from_secret(
            TicketSecret::from_bytes(Zeroizing::new([ticket; 32])),
            &holder.seed(),
            VAULT,
            holder.id(),
            NOW,
        );
        cert::issue_paired(
            &secret,
            &ticket,
            holder.id(),
            &sign_pub(&holder.seed()),
            &self.fields(NOW),
            &self.seed(),
        )
        .expect("paired")
    }
    fn rejoin_of(self, old: Dev, at: i64) -> Certificate {
        cert::issue_rejoin(&old.seed(), old.id(), &self.fields(at), &self.seed()).expect("rejoin")
    }
    fn left_at(self, at: i64) -> Record {
        Record::sign(
            RecordType::Left,
            VAULT,
            self.id(),
            self.id(),
            at,
            0,
            &self.seed(),
        )
        .expect("left")
    }
    fn removes_at(self, subject: Dev, at: i64) -> Record {
        Record::sign(
            RecordType::Removed,
            VAULT,
            subject.id(),
            self.id(),
            at,
            0,
            &self.seed(),
        )
        .expect("removed")
    }
}

const ME: Dev = Dev(0x01);
const B: Dev = Dev(0x02);
const C: Dev = Dev(0x03);
const D: Dev = Dev(0x04);
const E: Dev = Dev(0x05);

fn the_kit() -> KitKeys {
    KitSecret::from_bytes(Zeroizing::new([0x0c; 32])).derive(&VAULT)
}

/// A sync-enabled profile of `ME`; with `phase5`, its genesis certificate pinned.
fn profile(phase5: bool) -> Connection {
    let conn = migrated();
    state::enable(&conn, ME.id()).expect("enable");
    conn.execute(
        "UPDATE sync_state SET vault_id = ?1",
        [VaultId(VAULT).to_b64()],
    )
    .expect("vault");
    row(&conn, ME, phase5.then(|| ME.genesis()).as_ref());
    if phase5 {
        trust::seed_own(&conn, &ME.genesis(), NOW).expect("seed own");
    }
    conn
}

fn row(conn: &Connection, dev: Dev, cert: Option<&Certificate>) {
    conn.execute(
        "INSERT INTO sync_devices (id, public_key, name, platform, app_version, joined_at, cert) \
         VALUES (?1, ?2, ?3, 'macos', '1.0', ?5, ?4) \
         ON CONFLICT(id) DO UPDATE SET cert = excluded.cert",
        params![
            dev.id().to_hex(),
            "PK",
            format!("Device {}", dev.0),
            cert.map(Certificate::to_b64),
            NOW - 100 * DAY
        ],
    )
    .expect("row");
}

fn set_record(conn: &Connection, dev: Dev, column: &str, record: &Record) {
    conn.execute(
        &format!("UPDATE sync_devices SET {column} = ?1 WHERE id = ?2"),
        params![record.to_b64(), dev.id().to_hex()],
    )
    .expect("record");
}

fn clock(conn: &Connection, dev: Dev, secs: i64) {
    conn.execute(
        "INSERT INTO sync_clock (tbl, pk, col, hlc, device) VALUES ('x', ?1, 'c', ?2, ?3)",
        params![
            format!("{:02x}-{secs}", dev.0),
            pack(u64::try_from(secs).unwrap() * 1000, 0) as i64,
            dev.id().0.to_vec()
        ],
    )
    .expect("clock");
}

fn listed(conn: &Connection) -> Vec<SyncDevice> {
    list_devices(conn, NOW).expect("list")
}

fn of(list: &[SyncDevice], dev: Dev) -> &SyncDevice {
    list.iter()
        .find(|d| d.id == dev.id().to_hex())
        .unwrap_or_else(|| panic!("device {} is listed", dev.0))
}

fn listed_ids(list: &[SyncDevice]) -> Vec<String> {
    list.iter().map(|d| d.name.clone()).collect()
}

#[test]
fn a_vault_from_before_phase_5_lists_every_row_as_active() {
    let conn = profile(false);
    row(&conn, B, None);
    row(&conn, C, None);
    conn.execute(
        "UPDATE sync_devices SET removed = 1 WHERE id = ?1",
        [C.id().to_hex()],
    )
    .unwrap();

    let list = listed(&conn);

    assert_eq!(of(&list, B).status, SyncDeviceStatus::Active);
    assert_eq!(of(&list, B).joined_via, SyncJoinedVia::Unknown);
    assert_eq!(of(&list, B).check_reason, None);
    assert!(
        list.iter().all(|d| d.id != C.id().to_hex()),
        "a removed row with no record and no time would never age out: not listed"
    );
    assert!(of(&list, ME).this_device);
    assert_eq!(list[0].id, ME.id().to_hex(), "this device first");
}

#[test]
fn active_check_and_former_rows_are_told_apart() {
    let conn = profile(true);
    row(&conn, B, Some(&B.paired_by(ME, 0x70)));
    row(&conn, C, None); // a key but no certificate: not verified
    row(&conn, D, Some(&D.paired_by(ME, 0x71)));
    row(&conn, E, Some(&E.paired_by(ME, 0x72)));
    set_record(&conn, D, "left_record", &D.left_at(NOW - 5 * DAY));
    set_record(&conn, E, "removal_record", &ME.removes_at(E, NOW - 2 * DAY));
    trust::refresh(&conn, NOW).unwrap();

    let list = listed(&conn);

    let me = of(&list, ME);
    assert_eq!(me.status, SyncDeviceStatus::Active);
    assert_eq!(me.joined_via, SyncJoinedVia::Created);
    let b = of(&list, B);
    assert_eq!(b.status, SyncDeviceStatus::Active);
    assert_eq!(b.joined_via, SyncJoinedVia::Paired);
    assert_eq!(b.added_by.as_deref(), Some("Device 1"));
    let c = of(&list, C);
    assert_eq!(c.status, SyncDeviceStatus::Check);
    assert_eq!(c.check_reason, Some(SyncCheckReason::Unverified));
    assert_eq!(c.joined_via, SyncJoinedVia::Unknown);
    let d = of(&list, D);
    assert_eq!(d.status, SyncDeviceStatus::Former);
    assert_eq!(d.former_reason, Some(SyncFormerReason::Left));
    assert_eq!(d.state_at, Some(NOW - 5 * DAY));
    assert_eq!(d.state_by, None);
    let e = of(&list, E);
    assert_eq!(e.former_reason, Some(SyncFormerReason::Removed));
    assert_eq!(e.state_at, Some(NOW - 2 * DAY));
    assert_eq!(e.state_by.as_deref(), Some("Device 1"));
    // Active before check before former, this device first.
    assert_eq!(
        listed_ids(&list),
        vec!["Device 1", "Device 2", "Device 3", "Device 4", "Device 5"]
    );
}

#[test]
fn a_former_device_is_listed_for_thirty_days() {
    let conn = profile(true);
    row(&conn, B, Some(&B.paired_by(ME, 0x70)));
    row(&conn, C, Some(&C.paired_by(ME, 0x71)));
    set_record(
        &conn,
        B,
        "left_record",
        &B.left_at(NOW - FORMER_LISTED_SECS + 10),
    );
    set_record(
        &conn,
        C,
        "left_record",
        &C.left_at(NOW - FORMER_LISTED_SECS - 10),
    );
    trust::refresh(&conn, NOW).unwrap();

    let list = listed(&conn);

    assert!(list.iter().any(|d| d.id == B.id().to_hex()));
    assert!(
        !list.iter().any(|d| d.id == C.id().to_hex()),
        "the rows and entries stay, only the list leaves it out"
    );
    assert!(trust::entry(&conn, C.id()).unwrap().is_some());
}

#[test]
fn a_device_a_removed_device_added_is_marked_check_and_cannot_be_kept() {
    let conn = profile(true);
    row(&conn, B, Some(&B.paired_by(ME, 0x70)));
    row(&conn, C, Some(&C.paired_by(B, 0x71)));
    trust::refresh(&conn, NOW).unwrap();
    assert_eq!(of(&listed(&conn), C).status, SyncDeviceStatus::Active);
    set_record(&conn, B, "removal_record", &ME.removes_at(B, NOW + 100));
    trust::refresh(&conn, NOW + 200).unwrap();

    let list = list_devices(&conn, NOW + 200).unwrap();

    assert_eq!(of(&list, B).former_reason, Some(SyncFormerReason::Removed));
    let c = of(&list, C);
    assert_eq!(c.status, SyncDeviceStatus::Check);
    assert_eq!(c.check_reason, Some(SyncCheckReason::IssuerRemoved));
    assert_eq!(c.added_by.as_deref(), Some("Device 2"));

    // Only a late vouch is the person's to keep (final review M-1).
    assert!(!trust::keep(&conn, C.id()).unwrap());
    let list = list_devices(&conn, NOW + 200).unwrap();
    assert_eq!(of(&list, C).status, SyncDeviceStatus::Check);
}

#[test]
fn a_certificate_seen_after_its_issuer_left_is_a_late_vouch() {
    let conn = profile(true);
    row(&conn, B, Some(&B.paired_by(ME, 0x70)));
    trust::refresh(&conn, NOW).unwrap();
    row(&conn, C, Some(&C.paired_by(B, 0x71)));
    set_record(&conn, B, "left_record", &B.left_at(NOW + 10));
    trust::note_seen(&conn, B.id(), SeenWhat::Left, 5).unwrap();
    trust::note_seen(&conn, C.id(), SeenWhat::Cert, 9).unwrap();
    trust::refresh(&conn, NOW + 20).unwrap();

    let list = list_devices(&conn, NOW + 20).unwrap();

    assert_eq!(of(&list, B).former_reason, Some(SyncFormerReason::Left));
    let c = of(&list, C);
    assert_eq!(c.status, SyncDeviceStatus::Check);
    assert_eq!(c.check_reason, Some(SyncCheckReason::LateVouch));
}

#[test]
fn an_old_id_that_still_writes_is_a_copy_and_a_quiet_one_is_not_listed() {
    let conn = profile(true);
    row(&conn, B, Some(&B.paired_by(ME, 0x70)));
    row(&conn, C, Some(&C.paired_by(ME, 0x71)));
    trust::refresh(&conn, NOW).unwrap();
    // B and C each connected again under a new ID (D and E).
    row(&conn, D, Some(&D.rejoin_of(B, NOW + 10)));
    row(&conn, E, Some(&E.rejoin_of(C, NOW + 10)));
    trust::refresh(&conn, NOW + 20).unwrap();
    // B kept writing after its successor appeared; C did not.
    clock(&conn, B, NOW + 5_000);

    let list = list_devices(&conn, NOW + 6_000).unwrap();

    let b = of(&list, B);
    assert_eq!(b.status, SyncDeviceStatus::Check);
    assert_eq!(b.check_reason, Some(SyncCheckReason::Copy));
    assert!(
        !list.iter().any(|d| d.id == C.id().to_hex()),
        "a quiet superseded ID is hidden"
    );
    assert_eq!(of(&list, D).joined_via, SyncJoinedVia::Rejoined);
    assert_eq!(of(&list, D).status, SyncDeviceStatus::Active);
}

#[test]
fn the_recovery_kits_row_is_never_listed() {
    let conn = profile(true);
    let kit = the_kit();
    let kit_cert = cert::issue_kit(&ME.seed(), ME.id(), &kit, NOW - 100).unwrap();
    conn.execute(
        "INSERT INTO sync_devices (id, public_key, name, platform, app_version, joined_at, cert) \
         VALUES (?1, 'KITPK', '', 'recoveryKit', '1.0', 1, ?2)",
        params![kit.id().to_hex(), kit_cert.to_b64()],
    )
    .unwrap();
    trust::refresh(&conn, NOW).unwrap();
    assert!(trust::entry(&conn, kit.id()).unwrap().is_some(), "pinned");

    let list = listed(&conn);

    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, ME.id().to_hex());
}

#[test]
fn an_active_device_unseen_for_thirty_days_says_how_long() {
    let conn = profile(true);
    row(&conn, B, Some(&B.paired_by(ME, 0x70)));
    row(&conn, C, Some(&C.paired_by(ME, 0x71)));
    trust::refresh(&conn, NOW).unwrap();
    clock(&conn, B, NOW - 45 * DAY - 100);
    clock(&conn, C, NOW - 29 * DAY);

    let list = listed(&conn);

    assert_eq!(of(&list, B).inactive_days, Some(45));
    assert_eq!(of(&list, C).inactive_days, None);
    assert_eq!(
        of(&list, ME).inactive_days,
        None,
        "this device is never idle"
    );
}

#[test]
fn a_device_row_of_a_vault_with_no_state_row_lists_nothing() {
    assert!(list_devices(&migrated(), NOW).unwrap().is_empty());
}

/// A profile with B active, D left and E removed by this device (all paired by it).
fn with_former_devices() -> Connection {
    let conn = profile(true);
    row(&conn, B, Some(&B.paired_by(ME, 0x70)));
    row(&conn, D, Some(&D.paired_by(ME, 0x71)));
    row(&conn, E, Some(&E.paired_by(ME, 0x72)));
    set_record(&conn, D, "left_record", &D.left_at(NOW - 5 * DAY));
    set_record(&conn, E, "removal_record", &ME.removes_at(E, NOW - 2 * DAY));
    trust::refresh(&conn, NOW).unwrap();
    conn
}

fn hidden_value(conn: &Connection) -> Option<String> {
    state::config_text(conn, state::HIDDEN_DEVICES_KEY).unwrap()
}

#[test]
fn a_hidden_former_device_leaves_the_list_and_nothing_else() {
    let conn = with_former_devices();
    let e_cert = E.paired_by(ME, 0x72);
    assert!(trust::speaker(&conn, &B.paired_by(ME, 0x70))
        .unwrap()
        .is_some());

    let hidden = hide_former_devices(&conn, &[E.id()], NOW).unwrap();

    assert_eq!(hidden, 1);
    let list = listed(&conn);
    assert!(
        !list.iter().any(|d| d.id == E.id().to_hex()),
        "off the list"
    );
    assert_eq!(
        of(&list, D).status,
        SyncDeviceStatus::Former,
        "D was not asked for"
    );
    assert_eq!(of(&list, B).status, SyncDeviceStatus::Active);
    // The row, its removal record and the trust entry stay: E's later records are still refused.
    let removal: Option<String> = conn
        .query_row(
            "SELECT removal_record FROM sync_devices WHERE id = ?1",
            [E.id().to_hex()],
            |r| r.get(0),
        )
        .unwrap();
    assert!(removal.is_some(), "the row keeps its removal record");
    let entry = trust::entry(&conn, E.id()).unwrap().expect("still pinned");
    assert_eq!(entry.state, TrustState::Removed);
    assert_eq!(entry.cert, e_cert, "the pinned certificate stays");
    assert!(
        trust::speaker(&conn, &e_cert).unwrap().is_none(),
        "a hidden removed device still may not speak"
    );
    let recipients = trust::recipients(&conn, &[]).unwrap();
    assert!(
        recipients.included.iter().all(|r| r.device != E.id()),
        "the next key change still leaves it out"
    );
    // A refresh (as every sync round runs) brings nothing back and changes no state.
    trust::refresh(&conn, NOW + 10).unwrap();
    assert!(!listed(&conn).iter().any(|d| d.id == E.id().to_hex()));
    assert_eq!(
        trust::entry(&conn, E.id()).unwrap().unwrap().state,
        TrustState::Removed
    );
}

#[test]
fn only_former_devices_can_be_hidden_and_the_key_is_local() {
    let conn = with_former_devices();
    let stranger = Dev(0x09);

    // "Odstranit vše" sends the whole group; an active device or an unknown ID is passed over.
    let hidden = hide_former_devices(
        &conn,
        &[D.id(), E.id(), B.id(), ME.id(), stranger.id()],
        NOW,
    )
    .unwrap();

    assert_eq!(hidden, 2);
    assert_eq!(
        listed_ids(&listed(&conn)),
        vec!["Device 1", "Device 2"],
        "the former group is gone, B and this device stay"
    );
    let mut expected = vec![D.id().to_hex(), E.id().to_hex()];
    expected.sort();
    assert_eq!(
        hidden_value(&conn),
        Some(serde_json::to_string(&expected).unwrap())
    );
    // Again: nothing new comes off.
    assert_eq!(hide_former_devices(&conn, &[D.id()], NOW).unwrap(), 0);
    // A Local key: outside the allowlist the journal and the snapshot never send it.
    assert!(!APP_CONFIG_SYNCED_KEYS.contains(&state::HIDDEN_DEVICES_KEY));
}

#[test]
fn a_hidden_id_shows_again_when_it_is_not_former() {
    let conn = with_former_devices();
    // A stored set naming an active device (written by hand: the service never stores one).
    state::set_config_text(
        &conn,
        state::HIDDEN_DEVICES_KEY,
        Some(&serde_json::to_string(&[B.id().to_hex()]).unwrap()),
    )
    .unwrap();
    assert_eq!(of(&listed(&conn), B).status, SyncDeviceStatus::Active);

    // The removed device connects again under a new ID: listed as a new device.
    hide_former_devices(&conn, &[E.id()], NOW).unwrap();
    row(&conn, C, Some(&C.paired_by(ME, 0x73)));
    trust::refresh(&conn, NOW + 10).unwrap();
    let list = listed(&conn);
    assert_eq!(of(&list, C).status, SyncDeviceStatus::Active);
    assert!(!list.iter().any(|d| d.id == E.id().to_hex()));
    // Writing again drops what is no longer former (B) from the stored set.
    hide_former_devices(&conn, &[], NOW).unwrap();
    assert_eq!(
        hidden_value(&conn),
        Some(serde_json::to_string(&[E.id().to_hex()]).unwrap())
    );
}

#[test]
fn hidden_devices_age_out_of_the_set_with_the_former_group() {
    let conn = with_former_devices();
    hide_former_devices(&conn, &[D.id(), E.id()], NOW).unwrap();

    // Past the 30 days the former rows leave the list anyway; the next write forgets them.
    let later = NOW + FORMER_LISTED_SECS + DAY;
    hide_former_devices(&conn, &[], later).unwrap();

    assert_eq!(hidden_value(&conn), None);
    assert!(
        trust::entry(&conn, D.id()).unwrap().is_some(),
        "the trust store keeps them"
    );
    assert!(trust::entry(&conn, E.id()).unwrap().is_some());
}

#[test]
fn turning_sync_off_forgets_the_hidden_devices() {
    let conn = with_former_devices();
    hide_former_devices(&conn, &[E.id()], NOW).unwrap();
    assert!(hidden_value(&conn).is_some());

    state::disable(&conn).unwrap();

    assert_eq!(hidden_value(&conn), None);
}

#[test]
fn a_hidden_value_that_does_not_read_hides_nothing() {
    let conn = with_former_devices();
    state::set_config_text(&conn, state::HIDDEN_DEVICES_KEY, Some("not json")).unwrap();

    let list = listed(&conn);

    assert_eq!(of(&list, D).status, SyncDeviceStatus::Former);
    assert_eq!(of(&list, E).status, SyncDeviceStatus::Former);
    assert_eq!(hide_former_devices(&conn, &[D.id()], NOW).unwrap(), 1);
    assert_eq!(
        hidden_value(&conn),
        Some(serde_json::to_string(&[D.id().to_hex()]).unwrap())
    );
}

// ── The list is the record (design of 2026-11-21 §5) ────────────────────────────────────────

#[test]
fn the_list_marks_an_added_device_as_news_and_carries_when_it_was_first_verified() {
    let conn = profile(true);
    row(&conn, B, Some(&B.paired_by(ME, 0x70)));
    trust::refresh(&conn, NOW).unwrap();
    // C was added by B: this device verified it five days after it joined.
    row(&conn, C, Some(&C.paired_by(B, 0x71)));
    trust::refresh(&conn, NOW + 5 * DAY).unwrap();

    let list = list_devices(&conn, NOW + 5 * DAY).unwrap();

    let c = of(&list, C);
    assert!(c.is_news);
    assert_eq!(c.added_at, Some(NOW + 5 * DAY));
    assert_ne!(
        c.added_at,
        Some(c.joined_at),
        "not the date the device wrote"
    );
    // A device added here is no news, and still carries its first-verified date.
    let b = of(&list, B);
    assert!(!b.is_news);
    assert_eq!(b.added_at, Some(NOW));
    assert!(!of(&list, ME).is_news);
}

#[test]
fn a_row_without_a_pinned_certificate_has_no_added_date() {
    let conn = profile(true);
    row(&conn, B, None);
    let list = listed(&conn);
    assert_eq!(of(&list, B).added_at, None);
    assert!(!of(&list, B).is_news);
}

/// E was removed 40 days ago by another device and this device only learned of it now.
fn with_an_old_removal_as_news() -> Connection {
    let conn = profile(true);
    row(&conn, B, Some(&B.paired_by(ME, 0x70)));
    row(&conn, E, Some(&E.paired_by(ME, 0x72)));
    trust::refresh(&conn, NOW - 50 * DAY).unwrap();
    set_record(&conn, E, "removal_record", &B.removes_at(E, NOW - 40 * DAY));
    trust::refresh(&conn, NOW).unwrap();
    news::note(&conn, NewsKind::Removed, Some(E.id()), NOW).unwrap();
    conn
}

#[test]
fn a_former_row_that_is_news_outlives_thirty_days() {
    let conn = with_an_old_removal_as_news();
    let list = listed(&conn);
    let e = of(&list, E);
    assert_eq!(e.status, SyncDeviceStatus::Former);
    assert!(e.is_news);
    // Unseen for another sixty days: still listed.
    let later = list_devices(&conn, NOW + 60 * DAY).unwrap();
    assert!(of(&later, E).is_news);
}

#[test]
fn a_former_row_goes_seven_days_after_it_was_shown() {
    let conn = with_an_old_removal_as_news();
    news::shown(&conn, NOW + DAY, &[], &[E.id().to_hex()], false).unwrap();
    let list = list_devices(&conn, NOW + 8 * DAY).unwrap();
    assert!(of(&list, E).is_news, "seven days after it was shown");
    let list = list_devices(&conn, NOW + 8 * DAY + 1).unwrap();
    assert!(
        !list.iter().any(|d| d.id == E.id().to_hex()),
        "its thirty days were over long ago"
    );
}

#[test]
fn an_added_entry_does_not_mark_a_former_row_nor_a_removed_one_an_active_row() {
    let conn = with_former_devices();
    news::note(&conn, NewsKind::Added, Some(E.id()), NOW).unwrap();
    news::note(&conn, NewsKind::Removed, Some(B.id()), NOW).unwrap();
    let list = listed(&conn);
    assert!(!of(&list, E).is_news);
    assert!(!of(&list, B).is_news);
}

/// Re-read of 2026-12-21, F2: D turned sync off and the person took its row off the list; then
/// another device removes D. The removal is news, and the list is its record: the row comes back
/// with its mark, so the news is not dropped unread.
#[test]
fn a_hidden_former_device_another_device_removes_comes_back_as_news() {
    let conn = with_former_devices();
    assert_eq!(hide_former_devices(&conn, &[D.id()], NOW).unwrap(), 1);
    assert!(!listed(&conn).iter().any(|d| d.id == D.id().to_hex()));

    news::note(&conn, NewsKind::Removed, Some(D.id()), NOW).unwrap();

    let list = listed(&conn);
    assert!(of(&list, D).is_news);
    assert_eq!(of(&list, D).status, SyncDeviceStatus::Former);
    // Unseen, it cannot be taken off; once the list was shown with it, it can, for good.
    assert_eq!(hide_former_devices(&conn, &[D.id()], NOW).unwrap(), 0);
    news::shown(&conn, NOW, &[], &[D.id().to_hex()], false).unwrap();
    assert!(of(&listed(&conn), D).is_news, "its mark stands seven days");
    assert_eq!(hide_former_devices(&conn, &[D.id()], NOW).unwrap(), 1);
    assert!(!listed(&conn).iter().any(|d| d.id == D.id().to_hex()));
    assert!(news::current(&conn, NOW).unwrap().is_empty());
}

#[test]
fn an_unseen_former_row_is_not_hidden_by_hide_all() {
    let conn = with_former_devices();
    news::note(&conn, NewsKind::Removed, Some(E.id()), NOW).unwrap();

    let hidden = hide_former_devices(&conn, &[D.id(), E.id()], NOW).unwrap();

    assert_eq!(hidden, 1, "only D came off");
    let list = listed(&conn);
    assert!(list.iter().any(|d| d.id == E.id().to_hex()));
    assert!(!list.iter().any(|d| d.id == D.id().to_hex()));
    // Once the list was shown with it, the person may take it off, and its news goes with it.
    news::shown(&conn, NOW, &[], &[E.id().to_hex()], false).unwrap();
    assert_eq!(hide_former_devices(&conn, &[E.id()], NOW).unwrap(), 1);
    assert!(!listed(&conn).iter().any(|d| d.id == E.id().to_hex()));
    assert!(news::current(&conn, NOW).unwrap().is_empty());
}
