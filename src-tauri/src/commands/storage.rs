//! The storage overview (`docs/specs/2026-12-10-storage-overview-design.md` §1): thin wrappers over
//! `services::storage_overview`. The database is held for the attachment rows only; the files are
//! measured after it is released.

use tauri::{AppHandle, State};

use crate::db::Database;
use crate::error::Result;
use crate::models::{SpaceTaker, StorageOverview};
use crate::services::{backup, profile_dir, storage_overview};

/// What the open profile takes on this device, by kind.
#[tauri::command]
pub async fn get_storage_overview(
    app: AppHandle,
    db: State<'_, Database>,
) -> Result<StorageOverview> {
    let dir = profile_dir::open_profile_dir(&app)?;
    let takers = db.with_conn(|conn| storage_overview::space_takers(conn, &dir))?;
    let files = storage_overview::file_totals(&dir, &dir.join(backup::DB_FILE_NAME))?;
    Ok(storage_overview::storage_overview(
        storage_overview::totals_of(&takers),
        files,
    ))
}

/// "Co zabírá místo": the photo groups and documents this device holds, largest first.
#[tauri::command]
pub async fn get_space_takers(app: AppHandle, db: State<'_, Database>) -> Result<Vec<SpaceTaker>> {
    let dir = profile_dir::open_profile_dir(&app)?;
    db.with_conn(|conn| storage_overview::space_takers(conn, &dir))
}
