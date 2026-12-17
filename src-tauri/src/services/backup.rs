//! Backup, restore, full export, integrity check and data location.
//!
//! Archive layout (flat, whitelisted): `manifest.json`, `moony.db` and
//! `attachments.db` (`VACUUM INTO` snapshots, still SQLCipher-encrypted), `salt`,
//! `key.enc`, `recovery.enc`, and the legacy attachment directories only while
//! some plain files of earlier versions are not converted yet (format 2,
//! ADR 0017). Format 1 archives (plain attachment directories, no store) stay
//! restorable; the conversion after unlock moves their files into the store.
//! Restore never deletes the current data: it is moved into
//! `pre-restore-<ts>/` first and moved back if anything goes wrong.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

use rusqlite::types::ValueRef;
use rusqlite::Connection;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::error::{AppError, Result};
use crate::models::{
    BackupFileEntry, BackupInspection, BackupManifest, DataLocation, ExportSummary, IntegrityReport,
};

pub const BACKUP_FORMAT: u32 = 2;
pub const MANIFEST_NAME: &str = "manifest.json";
pub const DB_FILE_NAME: &str = "moony.db";
/// The encrypted attachments store next to the database.
pub const STORE_FILE_NAME: &str = crate::db::files_schema::FILE_NAME;
/// Files at the root of the data directory that make up an account.
pub const KEY_FILES: [&str; 4] = [DB_FILE_NAME, "salt", "key.enc", "recovery.enc"];
/// Directories with the plain-file attachments of earlier versions.
pub const ATTACHMENT_DIRS: [&str; 3] = crate::services::attachments::LEGACY_DIRS;

/// Tables that are never part of the JSON export: migration bookkeeping,
/// app-local configuration (API keys) and SQLite's own sequence table.
const EXPORT_DENYLIST: [&str; 4] = [
    "_migrations",
    "app_config",
    "sqlite_sequence",
    "asset_logos",
];
/// Prefix of every device-sync bookkeeping table. None of them is exported: `sync_state` holds
/// the vault keys, this device's private key and the account number.
const EXPORT_SYNC_PREFIX: &str = "sync_";
/// Columns stripped from every exported row.
const EXPORT_COLUMN_DENYLIST: [&str; 1] = ["mcp_server_token"];

fn io_err(context: &str, e: impl std::fmt::Display) -> AppError {
    AppError::Database(format!("{context}: {e}"))
}

fn zip_err(context: &str, e: impl std::fmt::Display) -> AppError {
    AppError::Database(format!("{context}: {e}"))
}

/// Seconds since the Unix epoch, the stamp of a manifest and of the last-backup flag.
pub fn unix_now() -> i64 {
    chrono::Utc::now().timestamp()
}

// ========================== Phone export ==========================

/// Whether `name` is exactly `moony-backup-YYYY-MM-DD.zip` or `moony-sync-backup-YYYY-MM-DD.zip`
/// (digits only, nothing before or after): the names the phone stages a backup, or a copy of a
/// sync backup (`commands::sync_backups`), under in Documents before the Files picker exports it.
pub fn is_export_file_name(name: &str) -> bool {
    ["moony-backup-", "moony-sync-backup-"]
        .iter()
        .any(|prefix| {
            name.strip_prefix(prefix)
                .and_then(|rest| rest.strip_suffix(".zip"))
                .is_some_and(is_date_stamp)
        })
}

/// Whether `stamp` is shaped `YYYY-MM-DD` (ASCII digits and the two dashes, nothing else).
fn is_date_stamp(stamp: &str) -> bool {
    stamp.len() == 10
        && stamp.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
}

/// Whether `path` is a staged export: directly inside `document_dir` (compared as paths, nothing
/// normalised, so a `..` or a subfolder never matches) and named like one.
pub fn is_staged_export_path(document_dir: &Path, path: &Path) -> bool {
    path.parent() == Some(document_dir)
        && path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(is_export_file_name)
}

/// The JSON of every user-data table (Nastavení → Záloha a přenos, `export_all_data`) as the phone
/// stages it for the Files export: a fixed name, like the CSVs.
pub const DATA_EXPORT_FILE_NAME: &str = "moony-export.json";

/// The text files the phone may stage in Documents for the Files export: the recovery key's text,
/// the CSV of each class page (stocks, crypto, bonds, other assets — the name stays fixed, the
/// dated one the export command returns is only the desktop's) and of Finance's loans and policies,
/// the Cashflow tab's report, the
/// JSON of all data (`DATA_EXPORT_FILE_NAME`) and the Sync Recovery Kit as text and as a page. A
/// fixed list, so the command that writes one can never be pointed at another file. The one other
/// name is the new key of a password change (`is_dated_recovery_key_file_name`).
const TEXT_EXPORT_FILE_NAMES: [&str; 11] = [
    "moony-recovery-key.txt",
    "moony-sync-recovery-kit.txt",
    "moony-sync-recovery-kit.html",
    "moony-stock-transactions.csv",
    "moony-crypto-transactions.csv",
    "moony-bonds.csv",
    "moony-other-assets.csv",
    "moony-loans.csv",
    "moony-insurance-policies.csv",
    "moony-cashflow.csv",
    DATA_EXPORT_FILE_NAME,
];

/// Whether `name` is one of the text files that may be staged (`TEXT_EXPORT_FILE_NAMES`, or the
/// dated recovery key of a password change).
pub fn is_text_export_file_name(name: &str) -> bool {
    TEXT_EXPORT_FILE_NAMES.contains(&name) || is_dated_recovery_key_file_name(name)
}

/// Whether `name` is exactly `moony-recovery-key-YYYY-MM-DD-HHmm.txt`: the phone's password change
/// saves its new key under the local day and time of the attempt, so it never replaces the first
/// run's file, which holds the key that stays valid when the change is not finished, and two
/// changes on one day do not share a name. The day-only `moony-recovery-key-YYYY-MM-DD.txt` of
/// older builds stays accepted, so a file such a build staged and never finished is still swept.
fn is_dated_recovery_key_file_name(name: &str) -> bool {
    name.strip_prefix("moony-recovery-key-")
        .and_then(|rest| rest.strip_suffix(".txt"))
        .is_some_and(|stamp| is_date_stamp(stamp) || is_date_time_stamp(stamp))
}

/// Whether `stamp` is `YYYY-MM-DD-HHmm`: a day stamp, a hyphen and four digits.
fn is_date_time_stamp(stamp: &str) -> bool {
    stamp.len() == 15
        && stamp.get(..10).is_some_and(is_date_stamp)
        && stamp.bytes().skip(10).enumerate().all(|(i, b)| {
            if i == 0 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
}

/// Whether `path` is a staged text export: directly inside `document_dir` (nothing normalised) and
/// named on the allow-list.
pub fn is_staged_text_export_path(document_dir: &Path, path: &Path) -> bool {
    path.parent() == Some(document_dir)
        && path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(is_text_export_file_name)
}

/// Write `contents` to `document_dir/<file_name>` (an existing file is replaced) for the Files
/// export to pick up; only an allow-listed name is accepted. A write that fails half way leaves
/// nothing behind. The contents (the recovery key, or a CSV export) are never logged.
pub fn write_text_export(document_dir: &Path, file_name: &str, contents: &str) -> Result<PathBuf> {
    if !is_text_export_file_name(file_name) {
        return Err(AppError::Validation(
            "validation.backupExportInvalid".into(),
        ));
    }
    let dest = document_dir.join(file_name);
    if let Err(e) = fs::write(&dest, contents) {
        let _ = fs::remove_file(&dest);
        return Err(io_err("Failed to stage the text export", e));
    }
    Ok(dest)
}

/// Remove a staged file; one that is already gone is fine.
pub fn remove_staged_file(path: &Path) -> Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(AppError::Internal(format!(
            "Failed to remove the staged file: {e}"
        ))),
        _ => Ok(()),
    }
}

/// Remove what an interrupted export left in `document_dir`: every file directly inside it whose
/// name is an export name (`is_export_file_name`, `is_text_export_file_name`). The app can be killed
/// while the Files picker is open; the staged archive and the recovery key's text would stay. A file
/// that cannot be removed is logged and skipped; a missing folder is an empty sweep. Returns how
/// many files went.
pub fn sweep_staged_exports(document_dir: &Path) -> Result<usize> {
    let entries = match fs::read_dir(document_dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(io_err("Failed to list the documents folder", e)),
    };
    let mut removed = 0;
    for entry in entries {
        let entry = entry.map_err(|e| io_err("Failed to list the documents folder", e))?;
        let is_file = entry.file_type().is_ok_and(|kind| kind.is_file());
        let is_export = entry
            .file_name()
            .to_str()
            .is_some_and(|name| is_export_file_name(name) || is_text_export_file_name(name));
        if !(is_file && is_export) {
            continue;
        }
        match fs::remove_file(entry.path()) {
            Ok(()) => removed += 1,
            Err(e) => log::warn!("[BACKUP] Could not remove a leftover staged export: {e}"),
        }
    }
    Ok(removed)
}

// ========================== Create ==========================

/// Snapshot the open database with `VACUUM INTO`, then zip it together with
/// the key files and attachment directories into `dest`.
pub fn create_backup(
    conn: &Connection,
    data_dir: &Path,
    dest: &Path,
    app_version: &str,
) -> Result<BackupManifest> {
    // The demo's synthetic data never leaves the device in an archive (ADR 0037).
    crate::services::profile_dir::ensure_not_demo()?;
    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            return Err(AppError::Validation(
                "validation.backupDestinationMissing".into(),
            ));
        }
    }

    let snapshot = vacuum_into_temp(conn, "main", "Failed to snapshot the database")?;
    // The store: an encrypted snapshot when attached; when it is not (D11) the file is copied as it
    // is, so a damaged store is never lost by a backup.
    let store_snapshot = if crate::db::files_schema::is_attached(conn)? {
        match vacuum_into_temp(conn, "files", "Failed to snapshot the attachments store") {
            Ok(path) => Some(path),
            Err(e) => {
                let _ = fs::remove_file(&snapshot);
                return Err(e);
            }
        }
    } else {
        None
    };
    let store_source = store_snapshot.clone().or_else(|| {
        let raw = data_dir.join(STORE_FILE_NAME);
        raw.is_file().then_some(raw)
    });

    let result = write_archive(
        conn,
        data_dir,
        &snapshot,
        store_source.as_deref(),
        dest,
        app_version,
    );
    let _ = fs::remove_file(&snapshot);
    if let Some(path) = store_snapshot {
        let _ = fs::remove_file(path);
    }
    result
}

/// `VACUUM <schema> INTO` a fresh temp file (still encrypted with the main key).
fn vacuum_into_temp(conn: &Connection, schema: &str, context: &str) -> Result<PathBuf> {
    let path = std::env::temp_dir().join(format!("moony-backup-{}.db", uuid::Uuid::new_v4()));
    let path_str = path
        .to_str()
        .ok_or_else(|| AppError::Internal("Temp path is not valid UTF-8".into()))?;
    conn.execute(&format!("VACUUM {schema} INTO ?1"), [path_str])
        .map_err(|e| io_err(context, e))?;
    Ok(path)
}

/// Attachment rows (documents and photos) in the database, when its schema has them.
fn attachment_row_count(conn: &Connection) -> Option<u32> {
    conn.query_row(
        "SELECT (SELECT count(*) FROM insurance_documents)
              + (SELECT count(*) FROM real_estate_documents)
              + (SELECT count(*) FROM real_estate_photos)",
        [],
        |r| r.get::<_, i64>(0),
    )
    .ok()
    .map(|n| n as u32)
}

fn write_archive(
    conn: &Connection,
    data_dir: &Path,
    snapshot: &Path,
    store: Option<&Path>,
    dest: &Path,
    app_version: &str,
) -> Result<BackupManifest> {
    let file = File::create(dest).map_err(|e| io_err("Failed to create backup file", e))?;
    let mut writer = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut files: Vec<BackupFileEntry> = Vec::new();

    // Database snapshot (named like the live file so restore is a plain extract).
    files.push(add_file(
        &mut writer,
        database_options(snapshot),
        snapshot,
        DB_FILE_NAME,
    )?);

    if let Some(store) = store {
        files.push(add_file(
            &mut writer,
            database_options(store),
            store,
            STORE_FILE_NAME,
        )?);
    }

    // Key files
    for name in KEY_FILES.iter().skip(1) {
        let path = data_dir.join(name);
        if path.is_file() {
            files.push(add_file(&mut writer, options, &path, name)?);
        }
    }

    // Plain attachment files of earlier versions that are not converted yet (recursive). Without
    // the attachment tables (a database older than migration 021) every file is kept.
    let referenced =
        crate::services::attachment_conversion::referenced_legacy_files(conn, data_dir).ok();
    for dir_name in ATTACHMENT_DIRS {
        let dir = data_dir.join(dir_name);
        if dir.is_dir() {
            let mut entries = Vec::new();
            collect_files(&dir, &mut entries)?;
            entries.sort();
            for entry in entries {
                // Only files a row still points at: a plain file nothing references (left by an
                // earlier version's delete) is not data any more and never goes into a backup.
                if referenced.as_ref().is_some_and(|r| !r.contains(&entry)) {
                    continue;
                }
                let relative = entry
                    .strip_prefix(data_dir)
                    .map_err(|e| io_err("Attachment outside data dir", e))?;
                let archive_name = relative
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                files.push(add_file(&mut writer, options, &entry, &archive_name)?);
            }
        }
    }

    let manifest = BackupManifest {
        format: BACKUP_FORMAT,
        app_version: app_version.to_string(),
        created_at: unix_now(),
        migrations: crate::db::applied_migration_names(conn)?,
        files,
        attachment_count: attachment_row_count(conn),
    };
    let manifest_json = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| AppError::Internal(format!("Failed to serialize manifest: {e}")))?;
    writer
        .start_file(MANIFEST_NAME, options)
        .map_err(|e| zip_err("Failed to write manifest", e))?;
    writer
        .write_all(&manifest_json)
        .map_err(|e| io_err("Failed to write manifest", e))?;
    writer
        .finish()
        .map_err(|e| zip_err("Failed to finish backup archive", e))?;

    Ok(manifest)
}

/// Encrypted database files do not compress, so they are stored; one over 4 GiB needs ZIP64.
fn database_options(source: &Path) -> SimpleFileOptions {
    let size = fs::metadata(source).map(|m| m.len()).unwrap_or(0);
    SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .large_file(size > u64::from(u32::MAX))
}

fn add_file(
    writer: &mut ZipWriter<File>,
    options: SimpleFileOptions,
    source: &Path,
    archive_name: &str,
) -> Result<BackupFileEntry> {
    let mut input = File::open(source)
        .map_err(|e| io_err(&format!("Failed to read {}", source.display()), e))?;
    writer
        .start_file(archive_name, options)
        .map_err(|e| zip_err("Failed to add file to backup", e))?;
    let bytes = io::copy(&mut input, writer)
        .map_err(|e| io_err(&format!("Failed to copy {}", source.display()), e))?;
    Ok(BackupFileEntry {
        path: archive_name.to_string(),
        bytes,
    })
}

fn collect_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    for entry in fs::read_dir(dir).map_err(|e| io_err("Failed to list attachments", e))? {
        let entry = entry.map_err(|e| io_err("Failed to list attachments", e))?;
        let path = entry.path();
        if path.is_dir() {
            collect_files(&path, out)?;
        } else if path.is_file() {
            out.push(path);
        }
    }
    Ok(())
}

// ========================== Inspect ==========================

/// Validate the archive layout and read its manifest. Rejects any entry that
/// is not in the whitelist or that escapes the target directory.
pub fn inspect_backup(archive_path: &Path, known_migrations: &[&str]) -> Result<BackupInspection> {
    let file = File::open(archive_path).map_err(|e| io_err("Failed to open backup archive", e))?;
    let archive_bytes = file
        .metadata()
        .map(|m| m.len())
        .map_err(|e| io_err("Failed to read backup archive", e))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|_| AppError::Validation("validation.backupInvalidArchive".into()))?;

    let mut manifest: Option<BackupManifest> = None;
    let mut attachment_count = 0u32;
    let mut has_db = false;
    let mut names: Vec<String> = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|_| AppError::Validation("validation.backupInvalidArchive".into()))?;
        let Some(safe) = entry.enclosed_name() else {
            return Err(AppError::Validation(
                "validation.backupInvalidArchive".into(),
            ));
        };
        if !entry.is_dir() {
            names.push(
                safe.components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/"),
            );
        }
        match classify(&safe) {
            EntryKind::Manifest => {
                let mut json = String::new();
                entry
                    .read_to_string(&mut json)
                    .map_err(|_| AppError::Validation("validation.backupInvalidArchive".into()))?;
                manifest =
                    Some(serde_json::from_str(&json).map_err(|_| {
                        AppError::Validation("validation.backupInvalidArchive".into())
                    })?);
            }
            EntryKind::Database => has_db = true,
            EntryKind::KeyFile | EntryKind::Store => {}
            EntryKind::Attachment => {
                if !entry.is_dir() {
                    attachment_count += 1;
                }
            }
            EntryKind::Unknown => {
                return Err(AppError::Validation(
                    "validation.backupInvalidArchive".into(),
                ))
            }
        }
    }

    let manifest = match (manifest, has_db) {
        (Some(m), true) if m.format <= BACKUP_FORMAT => m,
        _ => {
            return Err(AppError::Validation(
                "validation.backupInvalidArchive".into(),
            ))
        }
    };
    // Format 2 lists every file it carries: a missing one (the store, typically) means a
    // truncated or tampered archive.
    if manifest.format >= 2 && manifest.files.iter().any(|f| !names.contains(&f.path)) {
        return Err(AppError::Validation(
            "validation.backupInvalidArchive".into(),
        ));
    }
    let attachment_count = manifest.attachment_count.unwrap_or(attachment_count);
    let newer_than_app = manifest
        .migrations
        .iter()
        .any(|m| !known_migrations.contains(&m.as_str()));

    Ok(BackupInspection {
        manifest,
        archive_path: archive_path.to_string_lossy().into_owned(),
        archive_bytes,
        attachment_count,
        newer_than_app,
    })
}

enum EntryKind {
    Manifest,
    Database,
    Store,
    KeyFile,
    Attachment,
    Unknown,
}

fn classify(path: &Path) -> EntryKind {
    let mut components = path.components();
    let Some(Component::Normal(first)) = components.next() else {
        return EntryKind::Unknown;
    };
    let first = first.to_string_lossy();
    let is_root = components.next().is_none();
    if is_root {
        if first == MANIFEST_NAME {
            return EntryKind::Manifest;
        }
        if first == DB_FILE_NAME {
            return EntryKind::Database;
        }
        if first == STORE_FILE_NAME {
            return EntryKind::Store;
        }
        if KEY_FILES.contains(&first.as_ref()) {
            return EntryKind::KeyFile;
        }
    }
    if ATTACHMENT_DIRS.contains(&first.as_ref()) {
        return EntryKind::Attachment;
    }
    EntryKind::Unknown
}

// ========================== Restore ==========================

/// Replace the account in `data_dir` with the archive's contents. The
/// database connection must already be closed. The previous files are kept
/// in `data_dir/pre-restore-<ts>/`; on any failure they are moved back.
pub fn restore_backup(
    data_dir: &Path,
    archive_path: &Path,
    known_migrations: &[&str],
) -> Result<PathBuf> {
    // A restore replaces the real profile; never while the demo is the open profile (ADR 0037).
    crate::services::profile_dir::ensure_not_demo()?;
    restore_backup_with(
        data_dir,
        archive_path,
        known_migrations,
        crate::services::sync::binding::write_rejoin_marker,
    )
}

/// [`restore_backup`] with the marker write passed in, so a test can make it fail.
fn restore_backup_with(
    data_dir: &Path,
    archive_path: &Path,
    known_migrations: &[&str],
    write_marker: impl FnOnce(&Path) -> io::Result<()>,
) -> Result<PathBuf> {
    let inspection = inspect_backup(archive_path, known_migrations)?;
    if inspection.newer_than_app {
        return Err(AppError::Validation("validation.backupNewerThanApp".into()));
    }

    fs::create_dir_all(data_dir).map_err(|e| io_err("Failed to create data dir", e))?;
    let pre_restore = data_dir.join(format!("pre-restore-{}", chrono::Utc::now().timestamp()));
    fs::create_dir_all(&pre_restore)
        .map_err(|e| io_err("Failed to create pre-restore folder", e))?;

    // 1. Move the current account aside (never delete).
    for name in managed_names() {
        let current = data_dir.join(name);
        if current.exists() {
            fs::rename(&current, pre_restore.join(name))
                .map_err(|e| io_err(&format!("Failed to move {name} aside"), e))?;
        }
    }

    // 2. Extract; roll back on failure.
    if let Err(e) = extract_archive(data_dir, archive_path) {
        rollback(data_dir, &pre_restore);
        return Err(e);
    }

    // 3. The restored database opens only with the archive's key, so this cannot edit its
    //    `sync_state`: a marker tells the next unlock to re-join under a new device ID (spec
    //    §11.4). Every restore leaves it; the unlock clears it when the profile has no sync. A
    //    restore the marker would not follow is rolled back, and a marker the failed write may
    //    have created (the file exists, the flush failed) goes too, so it never outlives the
    //    restore it belongs to.
    if let Err(e) = write_marker(data_dir) {
        let _ = crate::services::sync::binding::clear_rejoin_marker(data_dir);
        rollback(data_dir, &pre_restore);
        return Err(io_err("Failed to write the restore marker", e));
    }

    Ok(pre_restore)
}

/// Everything restore replaces: the key files, both databases with their side files, the
/// legacy attachment folders and the conversion's quarantine. Not the sync binding and restore
/// marker (`services::sync::binding`): they belong to this machine and must survive a restore.
fn managed_names() -> Vec<&'static str> {
    let mut names: Vec<&'static str> = KEY_FILES.to_vec();
    names.extend(["moony.db-wal", "moony.db-shm", "moony.db-journal"]);
    names.extend([
        STORE_FILE_NAME,
        "attachments.db-wal",
        "attachments.db-shm",
        "attachments.db-journal",
        crate::services::attachment_conversion::QUARANTINE_DIR,
    ]);
    names.extend(ATTACHMENT_DIRS);
    names
}

fn extract_archive(data_dir: &Path, archive_path: &Path) -> Result<()> {
    let file = File::open(archive_path).map_err(|e| io_err("Failed to open backup archive", e))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|_| AppError::Validation("validation.backupInvalidArchive".into()))?;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|_| AppError::Validation("validation.backupInvalidArchive".into()))?;
        let Some(safe) = entry.enclosed_name() else {
            return Err(AppError::Validation(
                "validation.backupInvalidArchive".into(),
            ));
        };
        match classify(&safe) {
            EntryKind::Manifest | EntryKind::Unknown => continue,
            EntryKind::Database | EntryKind::Store | EntryKind::KeyFile | EntryKind::Attachment => {
            }
        }
        let target = data_dir.join(&safe);
        if entry.is_dir() {
            fs::create_dir_all(&target).map_err(|e| io_err("Failed to create folder", e))?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| io_err("Failed to create folder", e))?;
        }
        let mut out = File::create(&target)
            .map_err(|e| io_err(&format!("Failed to write {}", target.display()), e))?;
        io::copy(&mut entry, &mut out)
            .map_err(|e| io_err(&format!("Failed to write {}", target.display()), e))?;
    }
    // Extracted key files carry the process umask; make them owner-only.
    crate::services::crypto::restrict_key_file_permissions(data_dir);
    Ok(())
}

fn rollback(data_dir: &Path, pre_restore: &Path) {
    for name in managed_names() {
        let target = data_dir.join(name);
        if target.is_dir() {
            let _ = fs::remove_dir_all(&target);
        } else if target.exists() {
            let _ = fs::remove_file(&target);
        }
        let saved = pre_restore.join(name);
        if saved.exists() {
            let _ = fs::rename(&saved, &target);
        }
    }
    let _ = fs::remove_dir(pre_restore);
}

// ========================== Export ==========================

/// Dump every user-data table as JSON objects keyed by column name.
pub fn export_all_data(conn: &Connection, dest: &Path, app_version: &str) -> Result<ExportSummary> {
    let tables: Vec<String> = {
        let mut stmt =
            conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        rows.filter_map(|r| r.ok())
            .filter(|name| {
                !name.starts_with("sqlite_")
                    && !name.starts_with(EXPORT_SYNC_PREFIX)
                    && !EXPORT_DENYLIST.contains(&name.as_str())
            })
            .collect()
    };

    let mut dump: BTreeMap<String, Vec<serde_json::Value>> = BTreeMap::new();
    let mut row_count = 0u64;
    for table in &tables {
        let mut stmt = conn.prepare(&format!("SELECT * FROM \"{table}\""))?;
        let columns: Vec<String> = stmt.column_names().map(str::to_string).collect();
        let rows = stmt.query_map([], |row| {
            let mut obj = serde_json::Map::new();
            for (i, column) in columns.iter().enumerate() {
                if EXPORT_COLUMN_DENYLIST.contains(&column.as_str()) {
                    continue;
                }
                obj.insert(column.clone(), json_value(row.get_ref(i)?));
            }
            Ok(serde_json::Value::Object(obj))
        })?;
        let rows: Vec<serde_json::Value> = rows.filter_map(|r| r.ok()).collect();
        row_count += rows.len() as u64;
        dump.insert(table.clone(), rows);
    }

    let document = serde_json::json!({
        "format": BACKUP_FORMAT,
        "appVersion": app_version,
        "exportedAt": chrono::Utc::now().timestamp(),
        "tables": dump,
    });
    let json = serde_json::to_vec_pretty(&document)
        .map_err(|e| AppError::Internal(format!("Failed to serialize export: {e}")))?;
    fs::write(dest, json).map_err(|e| io_err("Failed to write export file", e))?;

    Ok(ExportSummary {
        path: dest.to_string_lossy().into_owned(),
        table_count: tables.len() as u32,
        row_count,
    })
}

fn json_value(value: ValueRef<'_>) -> serde_json::Value {
    match value {
        ValueRef::Null => serde_json::Value::Null,
        ValueRef::Integer(i) => serde_json::Value::from(i),
        ValueRef::Real(f) => serde_json::Value::from(f),
        ValueRef::Text(t) => serde_json::Value::from(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => serde_json::Value::from(hex::encode(b)),
    }
}

// ========================== Verify ==========================

/// `PRAGMA quick_check`, plus `PRAGMA cipher_integrity_check` when the
/// build supports it. `ok` is true only when every check reports nothing.
pub fn verify_database(conn: &Connection) -> Result<IntegrityReport> {
    let mut messages: Vec<String> = Vec::new();

    let mut stmt = conn.prepare("PRAGMA quick_check")?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
    for row in rows.filter_map(|r| r.ok()) {
        if row != "ok" {
            messages.push(row);
        }
    }

    // SQLCipher-only pragma: silently skipped on plain SQLite (tests).
    if let Ok(mut stmt) = conn.prepare("PRAGMA cipher_integrity_check") {
        if let Ok(rows) = stmt.query_map([], |row| row.get::<_, String>(0)) {
            for row in rows.filter_map(|r| r.ok()) {
                messages.push(row);
            }
        }
    }

    // The attachments store, when attached (an unavailable store shows in the attachments row).
    if crate::db::files_schema::is_attached(conn)? {
        let mut stmt = conn.prepare("PRAGMA files.quick_check")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows.filter_map(|r| r.ok()) {
            if row != "ok" {
                messages.push(format!("attachments: {row}"));
            }
        }
        if let Ok(mut stmt) = conn.prepare("PRAGMA files.cipher_integrity_check") {
            if let Ok(rows) = stmt.query_map([], |row| row.get::<_, String>(0)) {
                for row in rows.filter_map(|r| r.ok()) {
                    messages.push(format!("attachments: {row}"));
                }
            }
        }
        // A structurally sound store can still lack content its rows point at.
        if let Ok(n) = crate::services::attachment_store::rows_without_content(conn) {
            if n > 0 {
                messages.push(format!(
                    "attachments: {n} attachment(s) have no content in the store"
                ));
            }
        }
    }

    Ok(IntegrityReport {
        ok: messages.is_empty(),
        messages,
    })
}

// ========================== Location ==========================

pub fn data_location(data_dir: &Path, db_path: &Path) -> Result<DataLocation> {
    Ok(DataLocation {
        data_dir: data_dir.to_string_lossy().into_owned(),
        db_path: db_path.to_string_lossy().into_owned(),
        total_bytes: dir_size(data_dir),
    })
}

pub(crate) fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .filter_map(|e| e.ok())
        .map(|e| {
            let path = e.path();
            if path.is_dir() {
                dir_size(&path)
            } else {
                e.metadata().map(|m| m.len()).unwrap_or(0)
            }
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    const KNOWN: [&str; 2] = ["001_initial_schema", "002_example"];

    /// A plain-SQLite "account" in a temp data dir: db with two tables and
    /// migration rows, key files, one attachment.
    fn seed_account(dir: &Path) -> Connection {
        let db_path = dir.join(DB_FILE_NAME);
        let conn = Connection::open(&db_path).expect("open db");
        conn.execute_batch(
            r#"
            CREATE TABLE _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, applied_at INTEGER NOT NULL DEFAULT (unixepoch()));
            INSERT INTO _migrations (name) VALUES ('001_initial_schema'), ('002_example');
            CREATE TABLE user_profile (id INTEGER PRIMARY KEY, name TEXT NOT NULL, mcp_server_token TEXT);
            INSERT INTO user_profile (id, name, mcp_server_token) VALUES (1, 'Test', 'secret-token');
            CREATE TABLE loans (id TEXT PRIMARY KEY, principal TEXT NOT NULL, note BLOB);
            INSERT INTO loans (id, principal, note) VALUES ('l1', '1000.50', X'0102');
            CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO app_config (key, value) VALUES ('some_other_setting', 'x');
            CREATE TABLE asset_logos (id INTEGER PRIMARY KEY, ticker TEXT NOT NULL, image BLOB);
            INSERT INTO asset_logos (ticker, image) VALUES ('AAPL', X'89504E47');
            "#,
        )
        .expect("schema");
        fs::write(dir.join("salt"), b"saltsaltsaltsalt").expect("salt");
        fs::write(dir.join("key.enc"), b"key").expect("key");
        fs::write(dir.join("recovery.enc"), b"recovery").expect("recovery");
        fs::create_dir_all(dir.join("real_estate_photos/batch1")).expect("photos dir");
        fs::write(dir.join("real_estate_photos/batch1/a.jpg"), b"jpeg").expect("photo");
        conn
    }

    #[test]
    fn backup_round_trip_restores_every_file_into_an_empty_data_dir() {
        let src = tempfile::tempdir().expect("src");
        let conn = seed_account(src.path());
        let archive = src.path().join("out.zip");

        let manifest = create_backup(&conn, src.path(), &archive, "9.9.9").expect("backup");
        assert_eq!(manifest.format, BACKUP_FORMAT);
        assert_eq!(manifest.app_version, "9.9.9");
        assert_eq!(
            manifest.migrations,
            vec!["001_initial_schema", "002_example"]
        );
        let names: Vec<&str> = manifest.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "moony.db",
                "salt",
                "key.enc",
                "recovery.enc",
                "real_estate_photos/batch1/a.jpg"
            ]
        );

        let inspection = inspect_backup(&archive, &KNOWN).expect("inspect");
        assert_eq!(inspection.attachment_count, 1);
        assert!(!inspection.newer_than_app);
        assert!(inspection.archive_bytes > 0);

        let dst = tempfile::tempdir().expect("dst");
        let pre = restore_backup(dst.path(), &archive, &KNOWN).expect("restore");
        assert!(pre.exists());
        assert_eq!(
            fs::read(dst.path().join("salt")).expect("salt"),
            b"saltsaltsaltsalt"
        );
        assert_eq!(
            fs::read(dst.path().join("real_estate_photos/batch1/a.jpg")).expect("photo"),
            b"jpeg"
        );
        assert!(
            !dst.path().join(MANIFEST_NAME).exists(),
            "manifest stays in the archive"
        );
        let restored = Connection::open(dst.path().join(DB_FILE_NAME)).expect("restored db");
        let principal: String = restored
            .query_row("SELECT principal FROM loans WHERE id = 'l1'", [], |r| {
                r.get(0)
            })
            .expect("row survives VACUUM INTO");
        assert_eq!(principal, "1000.50");
    }

    /// key files extracted from an archive are owner-only, whatever the umask.
    #[cfg(unix)]
    #[test]
    fn restored_key_files_are_owner_only() {
        use std::os::unix::fs::PermissionsExt;

        let src = tempfile::tempdir().expect("src");
        let conn = seed_account(src.path());
        let archive = src.path().join("out.zip");
        create_backup(&conn, src.path(), &archive, "9.9.9").expect("backup");

        let dst = tempfile::tempdir().expect("dst");
        restore_backup(dst.path(), &archive, &KNOWN).expect("restore");
        for name in crate::services::crypto::SECRET_FILE_NAMES {
            let mode = fs::metadata(dst.path().join(name))
                .expect("restored key file")
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600, "{name}");
        }
    }

    #[test]
    fn restore_keeps_the_previous_account_in_a_pre_restore_folder() {
        let src = tempfile::tempdir().expect("src");
        let conn = seed_account(src.path());
        let archive = src.path().join("out.zip");
        create_backup(&conn, src.path(), &archive, "1.0.0").expect("backup");

        let dst = tempfile::tempdir().expect("dst");
        fs::write(dst.path().join("salt"), b"OLD-SALT").expect("old salt");
        fs::create_dir_all(dst.path().join("insurance_documents")).expect("old dir");
        fs::write(dst.path().join("insurance_documents/old.pdf"), b"old").expect("old doc");

        let pre = restore_backup(dst.path(), &archive, &KNOWN).expect("restore");

        assert_eq!(
            fs::read(dst.path().join("salt")).expect("new salt"),
            b"saltsaltsaltsalt"
        );
        assert_eq!(fs::read(pre.join("salt")).expect("saved salt"), b"OLD-SALT");
        assert_eq!(
            fs::read(pre.join("insurance_documents/old.pdf")).expect("saved doc"),
            b"old"
        );
        assert!(!dst.path().join("insurance_documents/old.pdf").exists());
    }

    #[test]
    fn restore_backup_leaves_a_rejoin_marker() {
        let src = tempfile::tempdir().expect("src");
        let conn = seed_account(src.path());
        let archive = src.path().join("out.zip");
        create_backup(&conn, src.path(), &archive, "1.0.0").expect("backup");

        let dst = tempfile::tempdir().expect("dst");
        fs::write(dst.path().join("sync-binding.bin"), b"sealed").expect("binding");

        let pre = restore_backup(dst.path(), &archive, &KNOWN).expect("restore");

        assert!(
            dst.path().join("sync-rejoin.marker").is_file(),
            "the next unlock decides whether the restored profile re-joins"
        );
        assert_eq!(
            fs::read(dst.path().join("sync-binding.bin")).expect("binding stays"),
            b"sealed",
            "the binding is not replaced by a restore"
        );
        assert!(!pre.join("sync-binding.bin").exists());
        assert!(!archive_names(&archive)
            .iter()
            .any(|name| name.starts_with("sync-")));
    }

    #[test]
    fn a_failed_restore_leaves_no_rejoin_marker() {
        let src = tempfile::tempdir().expect("src");
        let archive = src.path().join("bad.zip");
        write_zip(
            &archive,
            &[(MANIFEST_NAME, &manifest_json(&KNOWN)), ("../escape", b"x")],
        );

        let dst = tempfile::tempdir().expect("dst");
        assert!(restore_backup(dst.path(), &archive, &KNOWN).is_err());
        assert!(!dst.path().join("sync-rejoin.marker").exists());
    }

    #[test]
    fn a_marker_write_that_fails_after_creating_the_file_rolls_the_restore_back() {
        let src = tempfile::tempdir().expect("src");
        let conn = seed_account(src.path());
        let archive = src.path().join("out.zip");
        create_backup(&conn, src.path(), &archive, "1.0.0").expect("backup");

        let dst = tempfile::tempdir().expect("dst");
        fs::write(dst.path().join("salt"), b"OLD-SALT").expect("old salt");

        let error = restore_backup_with(dst.path(), &archive, &KNOWN, |dir| {
            fs::write(dir.join("sync-rejoin.marker"), b"").expect("marker created");
            Err(io::Error::other("flush failed"))
        })
        .expect_err("the restore fails");

        assert!(
            error
                .to_string()
                .contains("Failed to write the restore marker"),
            "{error}"
        );
        assert!(!dst.path().join("sync-rejoin.marker").exists());
        assert_eq!(
            fs::read(dst.path().join("salt")).expect("salt"),
            b"OLD-SALT",
            "the previous account is back"
        );
        assert!(!dst.path().join("key.enc").exists());
        let leftovers: Vec<String> = fs::read_dir(dst.path())
            .expect("dir")
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(leftovers, vec!["salt"], "no pre-restore folder is left");
    }

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut writer = ZipWriter::new(File::create(path).expect("zip"));
        for (name, bytes) in entries {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .expect("entry");
            writer.write_all(bytes).expect("bytes");
        }
        writer.finish().expect("finish");
    }

    fn manifest_json(migrations: &[&str]) -> Vec<u8> {
        serde_json::to_vec(&BackupManifest {
            format: BACKUP_FORMAT,
            app_version: "1.0.0".into(),
            created_at: 0,
            migrations: migrations.iter().map(|m| m.to_string()).collect(),
            files: vec![],
            attachment_count: None,
        })
        .expect("json")
    }

    #[test]
    fn archives_with_unknown_or_escaping_entries_are_rejected() {
        let dir = tempfile::tempdir().expect("dir");

        let evil = dir.path().join("evil.zip");
        write_zip(
            &evil,
            &[
                (MANIFEST_NAME, &manifest_json(&KNOWN)),
                (DB_FILE_NAME, b"db"),
                ("../outside.txt", b"x"),
            ],
        );
        assert!(matches!(
            inspect_backup(&evil, &KNOWN),
            Err(AppError::Validation(k)) if k == "validation.backupInvalidArchive"
        ));

        let stray = dir.path().join("stray.zip");
        write_zip(
            &stray,
            &[
                (MANIFEST_NAME, &manifest_json(&KNOWN)),
                (DB_FILE_NAME, b"db"),
                ("notes.txt", b"x"),
            ],
        );
        assert!(inspect_backup(&stray, &KNOWN).is_err());

        let no_manifest = dir.path().join("nomanifest.zip");
        write_zip(&no_manifest, &[(DB_FILE_NAME, b"db")]);
        assert!(inspect_backup(&no_manifest, &KNOWN).is_err());

        let not_zip = dir.path().join("plain.txt");
        fs::write(&not_zip, b"hello").expect("write");
        assert!(inspect_backup(&not_zip, &KNOWN).is_err());
    }

    #[test]
    fn backups_from_a_newer_app_are_flagged_and_not_restored() {
        let dir = tempfile::tempdir().expect("dir");
        let archive = dir.path().join("newer.zip");
        write_zip(
            &archive,
            &[
                (
                    MANIFEST_NAME,
                    &manifest_json(&["001_initial_schema", "099_future"]),
                ),
                (DB_FILE_NAME, b"db"),
            ],
        );
        let inspection = inspect_backup(&archive, &KNOWN).expect("inspect");
        assert!(inspection.newer_than_app);

        let dst = tempfile::tempdir().expect("dst");
        fs::write(dst.path().join("salt"), b"keep").expect("salt");
        let err = restore_backup(dst.path(), &archive, &KNOWN).expect_err("must refuse");
        assert!(matches!(err, AppError::Validation(k) if k == "validation.backupNewerThanApp"));
        assert_eq!(
            fs::read(dst.path().join("salt")).expect("untouched"),
            b"keep"
        );
        assert!(fs::read_dir(dst.path())
            .expect("dir")
            .filter_map(|e| e.ok())
            .all(|e| !e.file_name().to_string_lossy().starts_with("pre-restore-")));
    }

    #[test]
    fn export_skips_every_sync_table() {
        use crate::services::sync::{hlc::DeviceId, state, test_support::migrated};

        let conn = migrated();
        state::enable(&conn, DeviceId([7; 16])).expect("enable sync");
        conn.execute_batch(
            "UPDATE sync_state SET account_number = 'ACCT-1234-5678', vault_id = 'VAULT-ID-XYZ', \
                 vault_keys = 'VAULT-KEYS-SECRET', device_secret_key = X'DEADBEEFCAFE0001';
             INSERT INTO sync_heads (device, seq, hash) VALUES (X'AA11BB22CC33DD44AA11BB22CC33DD44', 5, X'0102030405060708');
             INSERT INTO sync_own_log (seq, hash, min_hlc, max_hlc) VALUES (1, X'0A0B0C0D0E0F0102', 11, 22);
             INSERT INTO sync_unsent (seq, envelope) VALUES (1, X'FEEDFACE12345678');
             INSERT INTO sync_typed (tbl, pk, col, typed) VALUES ('t', 'pk', 'col', 'TYPED-DISTINCT-VALUE');
             INSERT INTO sync_devices (id, public_key, name, platform, app_version, joined_at, cert)
                 VALUES ('0707070707070707070707070707070b', 'PUBKEY-DISTINCT', 'DEVICE-NAME-DISTINCT', 'mac', '9.9.9', 1, 'CERT-DISTINCT');
             UPDATE sync_state SET device_sign_key = X'5EED5EED5EED0002', rotation_pending = 'PENDING-SECRET';
             INSERT INTO sync_trust (device, cert, kind, issuer, sign_pub, box_pub, state, pinned_at)
                 VALUES ('TRUSTED-DEVICE', 'TRUST-CERT-DISTINCT', 1, 'TRUSTED-DEVICE', X'01', X'02', 'trusted', 1);
             INSERT INTO sync_epochs (epoch, rotation_head, adopted_at, by_device) VALUES (1, 77, 1, 'EPOCH-BY-DISTINCT');
             INSERT INTO sync_trust_seen (device, what, pos) VALUES ('SEEN-DEVICE-DISTINCT', 'cert', 1);
             INSERT INTO sync_tickets (ticket_pub, issuer, pos) VALUES (X'7171', 'TICKET-ISSUER-DISTINCT', 1);
             INSERT INTO sync_range_notes (epoch, pos, hash) VALUES (1, 41, X'A1B2C3D4E5F60718');
             INSERT INTO sync_seen_ops (pos, hash) VALUES (42, X'B2C3D4E5F6071829');",
        )
        .expect("sync rows");
        let sync_tables: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name LIKE 'sync\\_%' ESCAPE '\\'",
                [],
                |r| r.get(0),
            )
            .expect("count");
        assert_eq!(sync_tables, 16);

        let dir = tempfile::tempdir().expect("dir");
        let dest = dir.path().join("export.json");
        export_all_data(&conn, &dest, "1.0.0").expect("export");

        let raw = fs::read_to_string(&dest).expect("read");
        let doc: serde_json::Value = serde_json::from_str(&raw).expect("json");
        let tables = doc["tables"].as_object().expect("tables");
        let leaked: Vec<&String> = tables.keys().filter(|k| k.starts_with("sync_")).collect();
        assert!(leaked.is_empty(), "sync tables exported: {leaked:?}");
        assert!(tables.contains_key("bank_accounts"));
        assert!(tables.contains_key("user_profile"));
        for secret in [
            "ACCT-1234-5678",
            "VAULT-ID-XYZ",
            "VAULT-KEYS-SECRET",
            "deadbeefcafe0001",
            "DEADBEEFCAFE0001",
            "TYPED-DISTINCT-VALUE",
            "PUBKEY-DISTINCT",
            "DEVICE-NAME-DISTINCT",
            "feedface12345678",
            "CERT-DISTINCT",
            "5eed5eed5eed0002",
            "5EED5EED5EED0002",
            "PENDING-SECRET",
            "TRUSTED-DEVICE",
            "EPOCH-BY-DISTINCT",
            "SEEN-DEVICE-DISTINCT",
            "TICKET-ISSUER-DISTINCT",
            "a1b2c3d4e5f60718",
            "A1B2C3D4E5F60718",
            "b2c3d4e5f6071829",
            "B2C3D4E5F6071829",
            "sync_state",
        ] {
            assert!(!raw.contains(secret), "export leaks {secret}");
        }
    }

    #[test]
    fn export_dumps_user_tables_and_strips_secrets() {
        let dir = tempfile::tempdir().expect("dir");
        let conn = seed_account(dir.path());
        let dest = dir.path().join("export.json");

        let summary = export_all_data(&conn, &dest, "1.0.0").expect("export");
        assert_eq!(summary.table_count, 2); // user_profile + loans
        assert_eq!(summary.row_count, 2);

        let doc: serde_json::Value =
            serde_json::from_slice(&fs::read(&dest).expect("read")).expect("json");
        let tables = doc["tables"].as_object().expect("tables");
        assert!(tables.contains_key("loans"));
        assert!(tables.contains_key("user_profile"));
        assert!(
            !tables.contains_key("app_config"),
            "API keys are not exported"
        );
        assert!(
            !tables.contains_key("_migrations"),
            "migration bookkeeping is not exported"
        );
        assert!(
            !tables.contains_key("asset_logos"),
            "the logo cache is not exported"
        );
        let profile = &tables["user_profile"][0];
        assert_eq!(profile["name"], "Test");
        assert!(
            profile.get("mcp_server_token").is_none(),
            "token is stripped"
        );
        assert_eq!(tables["loans"][0]["principal"], "1000.50");
        assert_eq!(tables["loans"][0]["note"], "0102", "blobs are hex-encoded");
    }

    #[test]
    fn verify_database_reports_ok_for_a_healthy_file() {
        let dir = tempfile::tempdir().expect("dir");
        let conn = seed_account(dir.path());
        let report = verify_database(&conn).expect("verify");
        assert!(report.ok, "{:?}", report.messages);
    }

    #[test]
    fn data_location_sums_the_folder_size() {
        let dir = tempfile::tempdir().expect("dir");
        let _conn = seed_account(dir.path());
        let location = data_location(dir.path(), &dir.path().join(DB_FILE_NAME)).expect("loc");
        assert!(location.total_bytes >= 16 + 3 + 8 + 4);
        assert!(location.db_path.ends_with(DB_FILE_NAME));
    }

    /// `seed_account` plus an attached store holding one converted document, and one legacy
    /// photo that is not converted yet.
    fn seed_account_with_store(dir: &Path) -> (Connection, String) {
        let conn = seed_account(dir);
        let store = dir.join(STORE_FILE_NAME);
        crate::db::files_schema::attach(&conn, &store).expect("attach");
        conn.execute_batch(
            r#"
            CREATE TABLE insurance_documents (id TEXT PRIMARY KEY, blob_id TEXT, file_path TEXT);
            CREATE TABLE real_estate_documents (id TEXT PRIMARY KEY, blob_id TEXT, file_path TEXT);
            CREATE TABLE real_estate_photos (id TEXT PRIMARY KEY, blob_id TEXT, thumb_blob_id TEXT,
                file_path TEXT, thumbnail_path TEXT);
            CREATE TABLE sync_blobs (blob_id TEXT PRIMARY KEY, state TEXT NOT NULL, last_error TEXT);
            INSERT INTO real_estate_photos (id, file_path, thumbnail_path)
                VALUES ('legacy', 'real_estate_photos/batch1/a.jpg', 'real_estate_photos/batch1/a.jpg');
            "#,
        )
        .expect("attachment tables");
        let blob = crate::services::attachment_store::put_bytes(&conn, b"%PDF encrypted")
            .expect("blob")
            .id;
        conn.execute(
            "INSERT INTO insurance_documents (id, blob_id) VALUES ('doc', ?1)",
            [&blob],
        )
        .expect("doc row");
        (conn, blob)
    }

    fn archive_names(archive: &Path) -> Vec<String> {
        let mut zip = ZipArchive::new(File::open(archive).expect("open")).expect("zip");
        (0..zip.len())
            .map(|i| {
                zip.by_index(i)
                    .expect("entry")
                    .enclosed_name()
                    .expect("safe name")
                    .to_string_lossy()
                    .into_owned()
            })
            .collect()
    }

    #[test]
    fn a_format_2_backup_carries_the_store_and_restores_it() {
        let src = tempfile::tempdir().expect("src");
        let (conn, blob) = seed_account_with_store(src.path());
        // A converted original waiting in the quarantine is not part of the backup.
        let quarantined = src
            .path()
            .join(crate::services::attachment_conversion::QUARANTINE_DIR)
            .join("insurance_documents/pol/old.pdf");
        fs::create_dir_all(quarantined.parent().expect("parent")).expect("mkdir");
        fs::write(&quarantined, b"plain original").expect("quarantined");
        let archive = src.path().join("out.zip");

        let manifest = create_backup(&conn, src.path(), &archive, "9.9.9").expect("backup");
        assert_eq!(manifest.format, 2);
        assert_eq!(manifest.attachment_count, Some(2));
        let names = archive_names(&archive);
        assert!(names.contains(&STORE_FILE_NAME.to_string()));
        assert!(
            names.contains(&"real_estate_photos/batch1/a.jpg".to_string()),
            "an unconverted legacy file is still backed up"
        );
        assert!(
            !names.iter().any(|n| n.contains("attachments-converted")),
            "the quarantine is not backed up"
        );

        let inspection = inspect_backup(&archive, &KNOWN).expect("inspect");
        assert_eq!(inspection.attachment_count, 2);

        let dst = tempfile::tempdir().expect("dst");
        restore_backup(dst.path(), &archive, &KNOWN).expect("restore");
        let restored = Connection::open(dst.path().join(STORE_FILE_NAME)).expect("store");
        let data: Vec<u8> = restored
            .query_row("SELECT data FROM blobs WHERE id = ?1", [&blob], |r| {
                r.get(0)
            })
            .expect("blob survives VACUUM files INTO");
        assert_eq!(data, b"%PDF encrypted".to_vec());
    }

    #[test]
    fn restore_moves_the_current_store_and_quarantine_aside() {
        let src = tempfile::tempdir().expect("src");
        let conn = seed_account(src.path());
        let archive = src.path().join("out.zip");
        create_backup(&conn, src.path(), &archive, "1.0.0").expect("backup");

        let dst = tempfile::tempdir().expect("dst");
        fs::write(dst.path().join(STORE_FILE_NAME), b"current store").expect("store");
        let q = dst
            .path()
            .join(crate::services::attachment_conversion::QUARANTINE_DIR);
        fs::create_dir_all(&q).expect("quarantine");
        fs::write(q.join("x.pdf"), b"q").expect("quarantined");

        let pre = restore_backup(dst.path(), &archive, &KNOWN).expect("restore");
        assert!(!dst.path().join(STORE_FILE_NAME).exists());
        assert!(!q.exists());
        assert_eq!(
            fs::read(pre.join(STORE_FILE_NAME)).expect("saved store"),
            b"current store"
        );
        assert!(pre
            .join(crate::services::attachment_conversion::QUARANTINE_DIR)
            .join("x.pdf")
            .exists());
    }

    #[test]
    fn a_detached_store_is_copied_as_it_is() {
        let src = tempfile::tempdir().expect("src");
        let conn = seed_account(src.path());
        fs::write(src.path().join(STORE_FILE_NAME), b"damaged store bytes").expect("store");
        let archive = src.path().join("out.zip");
        create_backup(&conn, src.path(), &archive, "1.0.0").expect("backup");
        let mut zip = ZipArchive::new(File::open(&archive).expect("open")).expect("zip");
        let mut copied = Vec::new();
        zip.by_name(STORE_FILE_NAME)
            .expect("store entry")
            .read_to_end(&mut copied)
            .expect("read");
        assert_eq!(copied, b"damaged store bytes".to_vec());
    }

    #[test]
    fn a_format_2_archive_missing_a_listed_file_is_invalid() {
        let dir = tempfile::tempdir().expect("dir");
        let archive = dir.path().join("truncated.zip");
        let manifest = serde_json::to_vec(&BackupManifest {
            format: 2,
            app_version: "1.0.0".into(),
            created_at: 0,
            migrations: KNOWN.iter().map(|m| m.to_string()).collect(),
            files: vec![
                BackupFileEntry {
                    path: DB_FILE_NAME.into(),
                    bytes: 2,
                },
                BackupFileEntry {
                    path: STORE_FILE_NAME.into(),
                    bytes: 5,
                },
            ],
            attachment_count: Some(1),
        })
        .expect("json");
        write_zip(
            &archive,
            &[(MANIFEST_NAME, &manifest), (DB_FILE_NAME, b"db")],
        );
        assert!(matches!(
            inspect_backup(&archive, &KNOWN),
            Err(AppError::Validation(k)) if k == "validation.backupInvalidArchive"
        ));
    }

    #[test]
    fn a_format_1_archive_still_restores_its_plain_attachments() {
        let dir = tempfile::tempdir().expect("dir");
        let archive = dir.path().join("v1.zip");
        let manifest = serde_json::to_vec(&serde_json::json!({
            "format": 1,
            "appVersion": "0.12.2",
            "createdAt": 0,
            "migrations": KNOWN,
            "files": [{ "path": "moony.db", "bytes": 2 }]
        }))
        .expect("json");
        write_zip(
            &archive,
            &[
                (MANIFEST_NAME, &manifest),
                (DB_FILE_NAME, b"db"),
                ("salt", b"saltsaltsaltsalt"),
                ("insurance_documents/pol/x_Smlouva.pdf", b"%PDF plain"),
            ],
        );
        let inspection = inspect_backup(&archive, &KNOWN).expect("inspect");
        assert_eq!(inspection.manifest.format, 1);
        assert_eq!(inspection.attachment_count, 1);

        let dst = tempfile::tempdir().expect("dst");
        restore_backup(dst.path(), &archive, &KNOWN).expect("restore");
        assert_eq!(
            fs::read(dst.path().join("insurance_documents/pol/x_Smlouva.pdf")).expect("doc"),
            b"%PDF plain"
        );
        assert!(!dst.path().join(STORE_FILE_NAME).exists());
    }

    #[test]
    fn verify_database_checks_the_attached_store_too() {
        let dir = tempfile::tempdir().expect("dir");
        let (conn, _) = seed_account_with_store(dir.path());
        let report = verify_database(&conn).expect("verify");
        assert!(report.ok, "{:?}", report.messages);
    }

    #[test]
    fn a_plain_file_no_row_points_at_is_not_backed_up() {
        let src = tempfile::tempdir().expect("src");
        let (conn, _) = seed_account_with_store(src.path());
        fs::create_dir_all(src.path().join("insurance_documents/deleted")).expect("dir");
        fs::write(
            src.path().join("insurance_documents/deleted/orphan.pdf"),
            b"orphan",
        )
        .expect("orphan");
        let archive = src.path().join("out.zip");
        create_backup(&conn, src.path(), &archive, "1.0.0").expect("backup");
        let names = archive_names(&archive);
        assert!(names.contains(&"real_estate_photos/batch1/a.jpg".to_string()));
        assert!(!names.iter().any(|n| n.contains("orphan")));
        // The databases are stored, not deflated.
        let mut zip = ZipArchive::new(File::open(&archive).expect("open")).expect("zip");
        assert_eq!(
            zip.by_name(STORE_FILE_NAME).expect("store").compression(),
            CompressionMethod::Stored
        );
    }

    #[test]
    fn verify_database_reports_attachments_without_content() {
        let dir = tempfile::tempdir().expect("dir");
        let (conn, _) = seed_account_with_store(dir.path());
        conn.execute(
            "INSERT INTO real_estate_documents (id, blob_id) VALUES ('lost', 'no-such-blob')",
            [],
        )
        .expect("row");
        let report = verify_database(&conn).expect("verify");
        assert!(!report.ok);
        assert_eq!(
            report.messages,
            vec!["attachments: 1 attachment(s) have no content in the store".to_string()]
        );
    }

    /// Content the device-sync queue expects to download is still not in the store: the check
    /// reports it (the content may exist nowhere).
    #[test]
    fn verify_database_reports_content_that_is_only_on_its_way() {
        let dir = tempfile::tempdir().expect("dir");
        let (conn, _) = seed_account_with_store(dir.path());
        conn.execute_batch(
            "INSERT INTO real_estate_documents (id, blob_id) VALUES ('coming', 'coming-blob');
             INSERT INTO sync_blobs (blob_id, state) VALUES ('coming-blob', 'down');",
        )
        .expect("rows");
        let report = verify_database(&conn).expect("verify");
        assert!(!report.ok);
        assert_eq!(
            report.messages,
            vec!["attachments: 1 attachment(s) have no content in the store".to_string()]
        );
    }

    #[test]
    fn export_file_name_accepts_only_the_dated_pattern() {
        assert!(is_export_file_name("moony-backup-2026-10-17.zip"));
        for bad in [
            "moony-backup-2026-10-17.zip.txt",
            "../moony-backup-2026-10-17.zip",
            "moony-backup-20261017.zip",
            "other.zip",
            "",
        ] {
            assert!(!is_export_file_name(bad), "{bad}");
        }
    }

    #[test]
    fn a_sync_backup_copy_has_an_export_name() {
        assert!(is_export_file_name("moony-sync-backup-2026-11-12.zip"));
        for bad in [
            "moony-sync-backup-x.zip",
            "moony-sync-backup-2026-11-12.zip.partial",
            "moony-sync-backup-20261112.zip",
            "sync-repair-1800000000.zip",
        ] {
            assert!(!is_export_file_name(bad), "{bad}");
        }
        assert!(is_staged_export_path(
            Path::new("/c/Documents"),
            Path::new("/c/Documents/moony-sync-backup-2026-11-12.zip")
        ));
    }

    #[test]
    fn staged_export_path_must_sit_directly_in_documents() {
        let dir = Path::new("/c/Documents");
        assert!(is_staged_export_path(
            dir,
            Path::new("/c/Documents/moony-backup-2026-10-17.zip")
        ));
        assert!(!is_staged_export_path(
            dir,
            Path::new("/c/Documents/sub/moony-backup-2026-10-17.zip")
        ));
        assert!(!is_staged_export_path(
            dir,
            Path::new("/c/Documents/moony.db")
        ));
        assert!(!is_staged_export_path(
            dir,
            Path::new("/c/moony-backup-2026-10-17.zip")
        ));
        // Nothing is normalised: a `..` in the path never matches, and neither does a bare name
        assert!(!is_staged_export_path(
            dir,
            Path::new("/c/Documents/../Documents/moony-backup-2026-10-17.zip")
        ));
        assert!(!is_staged_export_path(
            dir,
            Path::new("moony-backup-2026-10-17.zip")
        ));
    }

    #[test]
    fn text_export_file_name_is_on_the_allow_list_only() {
        // The recovery key's text and the Cashflow tab's CSV (`cashflow-export.ts`; the class
        // pages' names have their own test below)
        for good in [
            "moony-recovery-key.txt",
            "moony-cashflow.csv",
            "moony-export.json",
        ] {
            assert!(is_text_export_file_name(good), "{good}");
        }
        for bad in [
            "moony-recovery-key.txt.zip",
            "../moony-recovery-key.txt",
            "Moony-recovery-key.txt",
            "cashflow.csv",
            "moony-cashflow.csv.txt",
            "../moony-cashflow.csv",
            "Moony-cashflow.csv",
            "moony.db",
            "",
        ] {
            assert!(!is_text_export_file_name(bad), "{bad}");
        }
    }

    /// The phone's password change saves its new key under the local day and time of the attempt
    /// (`moony-recovery-key-YYYY-MM-DD-HHmm.txt`), so it never replaces the first run's file, which
    /// holds the key that stays valid when the change is not finished, and two changes on one day
    /// do not share a name. Exactly that shape, nothing else.
    #[test]
    fn a_dated_recovery_key_is_on_the_allow_list_in_exactly_that_shape() {
        let dated = "moony-recovery-key-2026-10-25-1742.txt";
        assert!(is_text_export_file_name(dated));
        for bad in [
            "moony-recovery-key-2026-10-25-1742.txt.zip",
            "../moony-recovery-key-2026-10-25-1742.txt",
            "moony-recovery-key-20261025-1742.txt",
            "moony-recovery-key-2026-10-2x-1742.txt",
            "moony-recovery-key-2026_10_25-1742.txt",
            "moony-recovery-key-2026-10-25-1.txt",
            "moony-recovery-key-2026-10-25-174.txt",
            "moony-recovery-key-2026-10-25-17420.txt",
            "moony-recovery-key-2026-10-25-17:42.txt",
            "moony-recovery-key-2026-10-25-17x2.txt",
            "moony-recovery-key-2026-10-25_1742.txt",
            "moony-recovery-key-2026-10-25-.txt",
            "moony-recovery-key-.txt",
            "Moony-recovery-key-2026-10-25-1742.txt",
            "moony-recovery-key-2026-10-25-1742.TXT",
        ] {
            assert!(!is_text_export_file_name(bad), "{bad}");
        }

        let dir = tempfile::tempdir().expect("dir");
        let path = write_text_export(dir.path(), dated, "key").expect("write");
        assert!(is_staged_text_export_path(dir.path(), &path));
        // A leftover from an interrupted export goes with the sweep, as the first run's file does
        assert_eq!(sweep_staged_exports(dir.path()).expect("sweep"), 1);
        assert!(!path.exists());
    }

    /// Builds before the time was added named the key by the day only
    /// (`moony-recovery-key-YYYY-MM-DD.txt`): that name stays on the list, so a file such a build
    /// staged and never finished is still swept.
    #[test]
    fn an_older_builds_day_only_recovery_key_is_still_swept() {
        let day_only = "moony-recovery-key-2026-10-25.txt";
        assert!(is_text_export_file_name(day_only));

        let dir = tempfile::tempdir().expect("dir");
        let path = dir.path().join(day_only);
        fs::write(&path, "key").expect("write");
        assert_eq!(sweep_staged_exports(dir.path()).expect("sweep"), 1);
        assert!(!path.exists());
    }

    #[test]
    fn the_class_pages_csv_exports_are_on_the_allow_list() {
        // The names the phone's class pages and Finance stage (`use-class-export.ts`), one per page
        for good in [
            "moony-stock-transactions.csv",
            "moony-crypto-transactions.csv",
            "moony-bonds.csv",
            "moony-other-assets.csv",
            "moony-loans.csv",
            "moony-insurance-policies.csv",
        ] {
            assert!(is_text_export_file_name(good), "{good}");
        }
        // The backend's own dated file name is not one of them, nor is a path or another case
        for bad in [
            "../moony-bonds.csv",
            "moony-bonds-2026-10-24.csv",
            "Moony-bonds.csv",
            "moony-bonds.csv.txt",
            "moony-real-estate.csv",
            "bonds.csv",
        ] {
            assert!(!is_text_export_file_name(bad), "{bad}");
        }
    }

    /// The Sync Recovery Kit's two files (Settings → Sync → Show Recovery Kit on the phone,
    /// `SYNC_KIT_TEXT_FILE` / `SYNC_KIT_PAGE_FILE` in `export-file.ts`): staged, and swept when an
    /// export was interrupted, like the recovery key's text.
    #[test]
    fn the_sync_recovery_kit_files_are_on_the_allow_list() {
        for good in [
            "moony-sync-recovery-kit.txt",
            "moony-sync-recovery-kit.html",
        ] {
            assert!(is_text_export_file_name(good), "{good}");
        }
        for bad in [
            "../moony-sync-recovery-kit.txt",
            "Moony-sync-recovery-kit.txt",
            "moony-sync-recovery-kit.htm",
            "moony-sync-recovery-kit.html.zip",
            "moony-sync-recovery-kit-2026-11-10.txt",
            "moony-sync-recovery-kit.pdf",
        ] {
            assert!(!is_text_export_file_name(bad), "{bad}");
        }

        let dir = tempfile::tempdir().expect("dir");
        let text =
            write_text_export(dir.path(), "moony-sync-recovery-kit.txt", "kit").expect("txt");
        let page = write_text_export(dir.path(), "moony-sync-recovery-kit.html", "<p>kit</p>")
            .expect("html");
        assert!(is_staged_text_export_path(dir.path(), &text));
        assert!(is_staged_text_export_path(dir.path(), &page));
        assert_eq!(sweep_staged_exports(dir.path()).expect("sweep"), 2);
        assert!(!text.exists());
        assert!(!page.exists());
    }

    #[test]
    fn a_class_csv_export_is_written_to_the_documents_folder() {
        let dir = tempfile::tempdir().expect("dir");
        let path = write_text_export(dir.path(), "moony-bonds.csv", "name;value\n").expect("write");
        assert_eq!(path, dir.path().join("moony-bonds.csv"));
        assert_eq!(fs::read_to_string(&path).expect("read"), "name;value\n");
        let err = write_text_export(dir.path(), "../moony-bonds.csv", "x").expect_err("path");
        assert!(matches!(err, AppError::Validation(k) if k == "validation.backupExportInvalid"));
    }

    #[test]
    fn staged_text_export_path_must_sit_directly_in_documents() {
        let dir = Path::new("/c/Documents");
        assert!(is_staged_text_export_path(
            dir,
            Path::new("/c/Documents/moony-recovery-key.txt")
        ));
        for bad in [
            "/c/Documents/sub/moony-recovery-key.txt",
            "/c/Documents/moony-backup-2026-10-17.zip",
            "/c/Documents/moony.db",
            "/c/moony-recovery-key.txt",
            "/c/Documents/../Documents/moony-recovery-key.txt",
            "moony-recovery-key.txt",
        ] {
            assert!(!is_staged_text_export_path(dir, Path::new(bad)), "{bad}");
        }
    }

    #[test]
    fn a_text_export_is_written_to_the_documents_folder_and_overwritten() {
        let dir = tempfile::tempdir().expect("dir");
        for name in ["moony-recovery-key.txt", "moony-cashflow.csv"] {
            let path = write_text_export(dir.path(), name, "first").expect("write");
            assert_eq!(path, dir.path().join(name));
            assert_eq!(fs::read_to_string(&path).expect("read"), "first");
            write_text_export(dir.path(), name, "second").expect("overwrite");
            assert_eq!(fs::read_to_string(&path).expect("read"), "second");
        }
    }

    #[test]
    fn a_text_export_under_another_name_is_refused_and_writes_nothing() {
        let dir = tempfile::tempdir().expect("dir");
        for bad in ["moony.db", "../moony-recovery-key.txt", "notes.txt", ""] {
            let err = write_text_export(dir.path(), bad, "secret").expect_err(bad);
            assert!(
                matches!(err, AppError::Validation(k) if k == "validation.backupExportInvalid"),
                "{bad}"
            );
        }
        assert_eq!(fs::read_dir(dir.path()).expect("list").count(), 0);
    }

    #[test]
    fn removing_a_staged_file_tolerates_one_that_is_gone() {
        let dir = tempfile::tempdir().expect("dir");
        let file = dir.path().join("moony-recovery-key.txt");
        fs::write(&file, b"key").expect("write");
        remove_staged_file(&file).expect("remove");
        assert!(!file.exists());
        remove_staged_file(&file).expect("a second removal is fine");
    }

    #[test]
    fn the_sweep_removes_leftover_exports_and_nothing_else() {
        let dir = tempfile::tempdir().expect("dir");
        let root = dir.path();
        for gone in [
            "moony-backup-2026-10-17.zip",
            "moony-backup-2026-10-18.zip",
            "moony-recovery-key.txt",
        ] {
            fs::write(root.join(gone), b"x").expect(gone);
        }
        let kept = [
            "notes.txt",
            "moony-backup-old.zip",
            "moony-backup-2026-10-17.zip.txt",
            "moony-backup-2026-10-17.ZIP.bak",
        ];
        for name in kept {
            fs::write(root.join(name), b"x").expect(name);
        }
        // A folder with a matching name, and a matching file one level down, are not exports
        fs::create_dir(root.join("moony-backup-2026-10-19.zip")).expect("dir named like one");
        fs::create_dir(root.join("sub")).expect("sub");
        fs::write(root.join("sub/moony-backup-2026-10-17.zip"), b"x").expect("nested");

        assert_eq!(sweep_staged_exports(root).expect("sweep"), 3);

        let mut left: Vec<String> = fs::read_dir(root)
            .expect("list")
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        let mut expected: Vec<String> = kept.iter().map(|s| s.to_string()).collect();
        expected.push("moony-backup-2026-10-19.zip".into());
        expected.push("sub".into());
        expected.sort();
        assert_eq!(left, expected);
        assert!(root.join("sub/moony-backup-2026-10-17.zip").exists());
        // Nothing left to sweep the second time
        assert_eq!(sweep_staged_exports(root).expect("sweep again"), 0);
    }

    #[test]
    fn the_sweep_of_a_missing_folder_is_empty() {
        let dir = tempfile::tempdir().expect("dir");
        assert_eq!(
            sweep_staged_exports(&dir.path().join("not-there")).expect("sweep"),
            0
        );
    }

    #[test]
    fn backups_and_restores_are_refused_while_the_demo_is_open() {
        let src = tempfile::tempdir().expect("src");
        let conn = seed_account(src.path());
        let archive = src.path().join("out.zip");
        let dst = tempfile::tempdir().expect("dst");
        fs::write(dst.path().join("salt"), b"OLD-SALT").expect("old salt");
        let refused = |result: Result<()>| match result {
            Err(AppError::Auth(key)) => {
                assert_eq!(key, crate::services::profile_dir::NOT_IN_DEMO)
            }
            other => panic!("expected the demo gate, got {other:?}"),
        };
        {
            let _demo = crate::services::profile_dir::demo_flag_for_test(true);
            refused(create_backup(&conn, src.path(), &archive, "1.0.0").map(|_| ()));
            assert!(!archive.exists(), "no archive was written");
        }
        create_backup(&conn, src.path(), &archive, "1.0.0").expect("backup once closed");
        {
            let _demo = crate::services::profile_dir::demo_flag_for_test(true);
            refused(restore_backup(dst.path(), &archive, &KNOWN).map(|_| ()));
            assert_eq!(
                fs::read(dst.path().join("salt")).expect("salt"),
                b"OLD-SALT"
            );
        }
        restore_backup(dst.path(), &archive, &KNOWN).expect("restore once closed");
        assert_eq!(
            fs::read(dst.path().join("salt")).expect("salt"),
            b"saltsaltsaltsalt"
        );
    }
}
