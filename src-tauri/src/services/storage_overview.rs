//! The storage overview (`docs/specs/2026-12-10-storage-overview-design.md` §1): what this profile
//! takes on this device by kind, the backups Moony made itself, and the list behind "Co zabírá
//! místo". Sizes are of what this device holds: content only on another device or the sync server
//! counts 0 and is not listed. Information only: nothing here deletes anything.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use rusqlite::Connection;

use crate::db::files_schema;
use crate::error::Result;
use crate::models::{
    SpaceTaker, SpaceTakerKind, StorageKindTotal, StorageOverview, StoredBackup, StoredBackupKind,
};
use crate::services::attachments::legacy_photo_path;
use crate::services::backup::{dir_size, DB_FILE_NAME, STORE_FILE_NAME};
use crate::services::sync::backups::{self as sync_backups, BackupMark};

/// The side files SQLite keeps next to a database file, the file itself first.
const SIDE_SUFFIXES: [&str; 4] = ["", "-wal", "-shm", "-journal"];
/// A folder a restore moved the previous data into (`backup::restore_backup`).
const PRE_RESTORE_PREFIX: &str = "pre-restore-";

/// What the attachment tables hold on this device, by kind.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AttachmentTotals {
    pub photos: StorageKindTotal,
    pub real_estate_documents: StorageKindTotal,
    pub insurance_documents: StorageKindTotal,
}

/// The profile's files: the database with its side files, and the backups Moony made, newest
/// first.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FileTotals {
    pub database_bytes: u64,
    pub backups: Vec<StoredBackup>,
}

/// One document table and its owners.
struct DocumentTable {
    kind: SpaceTakerKind,
    table: &'static str,
    owner_column: &'static str,
    owners: &'static str,
    owner_name: &'static str,
}

const REAL_ESTATE_DOCUMENTS: DocumentTable = DocumentTable {
    kind: SpaceTakerKind::RealEstateDocument,
    table: "real_estate_documents",
    owner_column: "real_estate_id",
    owners: "real_estate",
    owner_name: "name",
};

const INSURANCE_DOCUMENTS: DocumentTable = DocumentTable {
    kind: SpaceTakerKind::InsuranceDocument,
    table: "insurance_documents",
    owner_column: "insurance_id",
    owners: "insurance_policies",
    owner_name: "policy_name",
};

/// SQL for the size of the complete blob `column` names (`attachment_store`: an incomplete one,
/// `sha256 = ''`, is absent), or `NULL` without the store.
fn held(column: &str, store: bool) -> String {
    if store {
        format!("(SELECT fb.size FROM files.blobs fb WHERE fb.id = {column} AND fb.sha256 <> '')")
    } else {
        "NULL".to_string()
    }
}

fn bytes_of(size: Option<i64>) -> u64 {
    size.and_then(|n| u64::try_from(n).ok()).unwrap_or(0)
}

fn file_len(path: &Path) -> u64 {
    fs::metadata(path).map(|meta| meta.len()).unwrap_or(0)
}

/// Every photo group and document with content held here, largest first (ties by id).
pub fn space_takers(conn: &Connection, data_dir: &Path) -> Result<Vec<SpaceTaker>> {
    let store = files_schema::is_attached(conn)?;
    let mut takers = photo_groups(conn, data_dir, store)?;
    takers.extend(documents(conn, &REAL_ESTATE_DOCUMENTS, store)?);
    takers.extend(documents(conn, &INSURANCE_DOCUMENTS, store)?);
    takers.retain(|taker| taker.bytes > 0);
    takers.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.id.cmp(&b.id)));
    Ok(takers)
}

/// One photo row with its group, as `photo_groups` reads it.
struct PhotoRow {
    batch: String,
    owner_id: String,
    owner_name: String,
    description: Option<String>,
    date: i64,
    blob_id: Option<String>,
    file_path: Option<String>,
    thumbnail_path: Option<String>,
    full: Option<i64>,
    thumb: Option<i64>,
}

fn photo_groups(conn: &Connection, data_dir: &Path, store: bool) -> Result<Vec<SpaceTaker>> {
    let sql = format!(
        "SELECT b.id, b.real_estate_id, COALESCE(r.name, ''), b.description, b.photo_date, \
                p.blob_id, p.file_path, p.thumbnail_path, {}, {} \
         FROM real_estate_photos p \
         JOIN real_estate_photo_batches b ON b.id = p.batch_id \
         LEFT JOIN real_estate r ON r.id = b.real_estate_id \
         ORDER BY b.id, p.id",
        held("p.blob_id", store),
        held("p.thumb_blob_id", store)
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |r| {
        Ok(PhotoRow {
            batch: r.get(0)?,
            owner_id: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
            owner_name: r.get(2)?,
            description: r.get(3)?,
            date: r.get(4)?,
            blob_id: r.get(5)?,
            file_path: r.get(6)?,
            thumbnail_path: r.get(7)?,
            full: r.get(8)?,
            thumb: r.get(9)?,
        })
    })?;
    let mut groups: BTreeMap<String, SpaceTaker> = BTreeMap::new();
    for row in rows {
        let row = row?;
        let bytes = if row.blob_id.is_some() {
            bytes_of(row.full) + bytes_of(row.thumb)
        } else {
            // A photo from before the store: its files, only inside the photo folder.
            [row.file_path.as_deref(), row.thumbnail_path.as_deref()]
                .into_iter()
                .flatten()
                .filter_map(|rel| legacy_photo_path(data_dir, rel).ok())
                .map(|path| file_len(&path))
                .sum()
        };
        let group = groups
            .entry(row.batch.clone())
            .or_insert_with(|| SpaceTaker {
                id: row.batch.clone(),
                kind: SpaceTakerKind::Photos,
                name: row.description.clone().filter(|d| !d.trim().is_empty()),
                date: row.date,
                bytes: 0,
                photos: 0,
                owner_id: row.owner_id.clone(),
                owner_name: row.owner_name.clone(),
            });
        if bytes > 0 {
            group.bytes += bytes;
            group.photos += 1;
        }
    }
    Ok(groups.into_values().collect())
}

fn documents(conn: &Connection, t: &DocumentTable, store: bool) -> Result<Vec<SpaceTaker>> {
    let sql = format!(
        "SELECT d.id, d.{owner}, COALESCE(o.{name}, ''), d.name, COALESCE(d.uploaded_at, 0), \
                CASE WHEN d.blob_id IS NULL THEN d.file_size ELSE {held} END \
         FROM {table} d LEFT JOIN {owners} o ON o.id = d.{owner}",
        owner = t.owner_column,
        name = t.owner_name,
        held = held("d.blob_id", store),
        table = t.table,
        owners = t.owners,
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |r| {
        Ok(SpaceTaker {
            id: r.get(0)?,
            kind: t.kind,
            name: Some(r.get(3)?),
            date: r.get(4)?,
            bytes: bytes_of(r.get(5)?),
            photos: 0,
            owner_id: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
            owner_name: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

/// The totals by kind of `space_takers`' list.
pub fn totals_of(takers: &[SpaceTaker]) -> AttachmentTotals {
    let mut totals = AttachmentTotals::default();
    for taker in takers {
        let total = match taker.kind {
            SpaceTakerKind::Photos => &mut totals.photos,
            SpaceTakerKind::RealEstateDocument => &mut totals.real_estate_documents,
            SpaceTakerKind::InsuranceDocument => &mut totals.insurance_documents,
        };
        total.bytes = total.bytes.saturating_add(taker.bytes);
        if taker.kind == SpaceTakerKind::Photos {
            total.items += taker.photos;
            total.groups += 1;
        } else {
            total.items += 1;
        }
    }
    totals
}

/// The database at `db_path` with its side files, and the backups Moony made in `data_dir`, newest
/// first.
pub fn file_totals(data_dir: &Path, db_path: &Path) -> Result<FileTotals> {
    let mut backups: Vec<StoredBackup> = sync_backups::list(data_dir)?
        .into_iter()
        .map(|backup| StoredBackup {
            kind: StoredBackupKind::Sync,
            created_at: backup.created_at,
            bytes: backup.bytes,
            kept: backup.mark == BackupMark::Kept,
        })
        .collect();
    backups.extend(update_copies(data_dir));
    backups.extend(restore_folders(data_dir));
    backups.sort_by_key(|b| std::cmp::Reverse(b.created_at));
    Ok(FileTotals {
        database_bytes: with_side_files(db_path),
        backups,
    })
}

fn with_side_files(path: &Path) -> u64 {
    SIDE_SUFFIXES
        .iter()
        .map(|suffix| {
            let mut name = path.as_os_str().to_owned();
            name.push(suffix);
            file_len(Path::new(&name))
        })
        .sum()
}

/// The pre-migration copies (`moony.db.bak-<t>`, `attachments.db.bak-<t>` and their side files),
/// one backup per `<t>`.
fn update_copies(data_dir: &Path) -> Vec<StoredBackup> {
    let Ok(entries) = fs::read_dir(data_dir) else {
        return Vec::new();
    };
    let mut by_time: BTreeMap<i64, u64> = BTreeMap::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(rest) = [DB_FILE_NAME, STORE_FILE_NAME]
            .iter()
            .find_map(|base| name.strip_prefix(*base)?.strip_prefix(".bak-"))
        else {
            continue;
        };
        let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
        let (stamp, tail) = rest.split_at(digits);
        let Ok(at) = stamp.parse::<i64>() else {
            continue;
        };
        if !SIDE_SUFFIXES.contains(&tail) {
            continue;
        }
        let len = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        *by_time.entry(at).or_default() += len;
    }
    by_time
        .into_iter()
        .map(|(created_at, bytes)| StoredBackup {
            kind: StoredBackupKind::Update,
            created_at,
            bytes,
            kept: false,
        })
        .collect()
}

/// The folders a restore moved the previous data into (`pre-restore-<t>/`).
fn restore_folders(data_dir: &Path) -> Vec<StoredBackup> {
    let Ok(entries) = fs::read_dir(data_dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let at = name.strip_prefix(PRE_RESTORE_PREFIX)?.parse::<i64>().ok()?;
            Some(StoredBackup {
                kind: StoredBackupKind::Restore,
                created_at: at,
                bytes: dir_size(&entry.path()),
                kept: false,
            })
        })
        .collect()
}

/// The card's figures: every part once, the total their sum.
pub fn storage_overview(attachments: AttachmentTotals, files: FileTotals) -> StorageOverview {
    let backup_bytes = files
        .backups
        .iter()
        .map(|backup| backup.bytes)
        .fold(0u64, u64::saturating_add);
    let total_bytes = [
        files.database_bytes,
        attachments.photos.bytes,
        attachments.real_estate_documents.bytes,
        attachments.insurance_documents.bytes,
        backup_bytes,
    ]
    .into_iter()
    .fold(0u64, u64::saturating_add);
    StorageOverview {
        total_bytes,
        database_bytes: files.database_bytes,
        photos: attachments.photos,
        real_estate_documents: attachments.real_estate_documents,
        insurance_documents: attachments.insurance_documents,
        backup_bytes,
        backups: files.backups,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::attachment_store;

    fn tables(conn: &Connection) {
        conn.execute_batch(
            r#"
            CREATE TABLE real_estate (id TEXT PRIMARY KEY, name TEXT NOT NULL);
            CREATE TABLE real_estate_photo_batches (
                id TEXT PRIMARY KEY, real_estate_id TEXT, photo_date INTEGER NOT NULL, description TEXT
            );
            CREATE TABLE real_estate_photos (
                id TEXT PRIMARY KEY, batch_id TEXT, file_path TEXT, thumbnail_path TEXT,
                blob_id TEXT, thumb_blob_id TEXT
            );
            CREATE TABLE real_estate_documents (
                id TEXT PRIMARY KEY, real_estate_id TEXT, name TEXT NOT NULL, file_path TEXT,
                blob_id TEXT, file_size INTEGER, uploaded_at INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE insurance_policies (id TEXT PRIMARY KEY, policy_name TEXT NOT NULL);
            CREATE TABLE insurance_documents (
                id TEXT PRIMARY KEY, insurance_id TEXT, name TEXT NOT NULL, file_path TEXT,
                blob_id TEXT, file_size INTEGER, uploaded_at INTEGER NOT NULL DEFAULT 0
            );
            INSERT INTO real_estate (id, name) VALUES ('re-1', 'Byt Vinohrady');
            INSERT INTO insurance_policies (id, policy_name) VALUES ('pol-1', 'Pojištění domácnosti');
            "#,
        )
        .expect("schema");
    }

    /// The main tables with the store attached in memory.
    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute("ATTACH DATABASE ':memory:' AS files", [])
            .expect("attach");
        files_schema::migrate(&conn).expect("files schema");
        tables(&conn);
        conn
    }

    fn put(conn: &Connection, len: usize) -> String {
        attachment_store::put_bytes(conn, &vec![7u8; len])
            .expect("put")
            .id
    }

    fn ids(takers: &[SpaceTaker]) -> Vec<&str> {
        takers.iter().map(|t| t.id.as_str()).collect()
    }

    #[test]
    fn takers_are_what_this_device_holds_largest_first() {
        let conn = setup_test_db();
        let dir = tempfile::tempdir().expect("tempdir");
        let (full_1, thumb_1, full_2, thumb_2) = (
            put(&conn, 300),
            put(&conn, 20),
            put(&conn, 200),
            put(&conn, 10),
        );
        let deed = put(&conn, 1_000);
        let policy = put(&conn, 50);
        conn.execute_batch(&format!(
            "INSERT INTO real_estate_photo_batches VALUES ('b1', 're-1', 1609459200, 'Stav při koupi');
             INSERT INTO real_estate_photo_batches VALUES ('b2', 're-1', 1640995200, '  ');
             INSERT INTO real_estate_photos (id, batch_id, blob_id, thumb_blob_id)
                 VALUES ('p1', 'b1', '{full_1}', '{thumb_1}'), ('p2', 'b1', '{full_2}', '{thumb_2}'),
                        ('p3', 'b2', 'not-here', 'not-here-thumb');
             INSERT INTO real_estate_documents (id, real_estate_id, name, blob_id, uploaded_at)
                 VALUES ('d1', 're-1', 'Kupní smlouva.pdf', '{deed}', 1700000000);
             INSERT INTO real_estate_documents (id, real_estate_id, name, file_path, file_size, uploaded_at)
                 VALUES ('d0', 're-1', 'Starý posudek.pdf', 'real_estate_documents/re-1/x.pdf', 70, 1600000000);
             INSERT INTO insurance_documents (id, insurance_id, name, blob_id, uploaded_at)
                 VALUES ('i1', 'pol-1', 'Pojistná smlouva.pdf', '{policy}', 1700000001);"
        ))
        .expect("rows");

        let takers = space_takers(&conn, dir.path()).expect("takers");
        assert_eq!(
            ids(&takers),
            ["d1", "b1", "d0", "i1"],
            "b2 is not on this device"
        );
        let group = &takers[1];
        assert_eq!(group.kind, SpaceTakerKind::Photos);
        assert_eq!((group.bytes, group.photos), (530, 2));
        assert_eq!(group.name.as_deref(), Some("Stav při koupi"));
        assert_eq!(
            (group.owner_id.as_str(), group.owner_name.as_str()),
            ("re-1", "Byt Vinohrady")
        );
        assert_eq!(group.date, 1_609_459_200);
        let insurance = &takers[3];
        assert_eq!(insurance.kind, SpaceTakerKind::InsuranceDocument);
        assert_eq!(insurance.owner_name, "Pojištění domácnosti");
        assert_eq!(insurance.name.as_deref(), Some("Pojistná smlouva.pdf"));
    }

    #[test]
    fn an_incomplete_blob_counts_as_absent() {
        let conn = setup_test_db();
        let dir = tempfile::tempdir().expect("tempdir");
        conn.execute_batch(
            "INSERT INTO files.blobs (id, data, size, sha256) VALUES ('partial', zeroblob(500), 500, '');
             INSERT INTO real_estate_documents (id, real_estate_id, name, blob_id) VALUES ('d', 're-1', 'x.pdf', 'partial');",
        )
        .expect("rows");
        assert!(space_takers(&conn, dir.path()).expect("takers").is_empty());
    }

    #[test]
    fn without_the_store_only_files_from_before_it_count() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        tables(&conn);
        let dir = tempfile::tempdir().expect("tempdir");
        conn.execute_batch(
            "INSERT INTO insurance_documents (id, insurance_id, name, blob_id) VALUES ('i1', 'pol-1', 'a.pdf', 'blob');
             INSERT INTO insurance_documents (id, insurance_id, name, file_path, file_size) VALUES ('i0', 'pol-1', 'b.pdf', 'insurance_documents/pol-1/b.pdf', 40);",
        )
        .expect("rows");
        let takers = space_takers(&conn, dir.path()).expect("takers");
        assert_eq!(ids(&takers), ["i0"]);
        assert_eq!(takers[0].bytes, 40);
    }

    #[test]
    fn photos_from_before_the_store_count_their_files_inside_the_photo_folder() {
        let conn = setup_test_db();
        let dir = tempfile::tempdir().expect("tempdir");
        let batch = dir.path().join("real_estate_photos/re-1/b1");
        std::fs::create_dir_all(&batch).expect("dirs");
        std::fs::write(batch.join("p.jpg"), b"jpeg").expect("photo");
        std::fs::write(batch.join("p_thumb.jpg"), b"thumb").expect("thumb");
        std::fs::write(dir.path().join("moony.db"), b"secret database").expect("db");
        conn.execute_batch(
            "INSERT INTO real_estate_photo_batches VALUES ('b1', 're-1', 1609459200, NULL);
             INSERT INTO real_estate_photos (id, batch_id, file_path, thumbnail_path)
                 VALUES ('p1', 'b1', 'real_estate_photos/re-1/b1/p.jpg', 'real_estate_photos/re-1/b1/p_thumb.jpg'),
                        ('p2', 'b1', '../moony.db', '../moony.db');",
        )
        .expect("rows");
        let takers = space_takers(&conn, dir.path()).expect("takers");
        assert_eq!(takers.len(), 1);
        assert_eq!(
            (takers[0].bytes, takers[0].photos),
            (9, 1),
            "a path outside counts nothing"
        );
        assert_eq!(takers[0].name, None);
    }

    fn taker(kind: SpaceTakerKind, bytes: u64, photos: u32) -> SpaceTaker {
        SpaceTaker {
            id: format!("{kind:?}-{bytes}"),
            kind,
            name: None,
            date: 0,
            bytes,
            photos,
            owner_id: "o".into(),
            owner_name: "O".into(),
        }
    }

    #[test]
    fn totals_add_up_by_kind() {
        let totals = totals_of(&[
            taker(SpaceTakerKind::Photos, 500, 3),
            taker(SpaceTakerKind::Photos, 100, 1),
            taker(SpaceTakerKind::RealEstateDocument, 70, 0),
            taker(SpaceTakerKind::InsuranceDocument, 40, 0),
            taker(SpaceTakerKind::InsuranceDocument, 10, 0),
        ]);
        assert_eq!(
            totals.photos,
            StorageKindTotal {
                bytes: 600,
                items: 4,
                groups: 2
            }
        );
        assert_eq!(
            totals.real_estate_documents,
            StorageKindTotal {
                bytes: 70,
                items: 1,
                groups: 0
            }
        );
        assert_eq!(
            totals.insurance_documents,
            StorageKindTotal {
                bytes: 50,
                items: 2,
                groups: 0
            }
        );
    }

    #[test]
    fn file_totals_find_the_database_and_every_backup_moony_made() {
        let dir = tempfile::tempdir().expect("tempdir");
        let write = |name: &str, len: usize| {
            std::fs::write(dir.path().join(name), vec![0u8; len]).expect("write");
        };
        write("moony.db", 10);
        write("moony.db-wal", 5);
        write("moony.db.bak-1700000000", 8);
        write("moony.db.bak-1700000000-wal", 2);
        write("attachments.db.bak-1700000000", 4);
        write("moony.db.bak-later", 3);
        write("sync-repair-1700000100.zip", 6);
        write("sync-repair-1700000200-kept.zip", 7);
        write("notes.txt", 100);
        std::fs::create_dir(dir.path().join("pre-restore-1700000300")).expect("dir");
        write("pre-restore-1700000300/salt", 9);

        let files = file_totals(dir.path(), &dir.path().join("moony.db")).expect("files");
        assert_eq!(files.database_bytes, 15);
        let seen: Vec<(StoredBackupKind, i64, u64, bool)> = files
            .backups
            .iter()
            .map(|b| (b.kind, b.created_at, b.bytes, b.kept))
            .collect();
        assert_eq!(
            seen,
            [
                (StoredBackupKind::Restore, 1_700_000_300, 9, false),
                (StoredBackupKind::Sync, 1_700_000_200, 7, true),
                (StoredBackupKind::Sync, 1_700_000_100, 6, false),
                (StoredBackupKind::Update, 1_700_000_000, 14, false),
            ]
        );
    }

    #[test]
    fn the_overview_adds_every_part_once() {
        let attachments = AttachmentTotals {
            photos: StorageKindTotal {
                bytes: 600,
                items: 4,
                groups: 2,
            },
            real_estate_documents: StorageKindTotal {
                bytes: 70,
                items: 1,
                groups: 0,
            },
            insurance_documents: StorageKindTotal::default(),
        };
        let files = FileTotals {
            database_bytes: 15,
            backups: vec![StoredBackup {
                kind: StoredBackupKind::Update,
                created_at: 1,
                bytes: 14,
                kept: false,
            }],
        };
        let overview = storage_overview(attachments, files);
        assert_eq!(overview.total_bytes, 699);
        assert_eq!(overview.backup_bytes, 14);
        assert_eq!(overview.database_bytes, 15);
        assert_eq!(overview.photos.groups, 2);
    }
}
