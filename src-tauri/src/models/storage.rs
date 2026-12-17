//! The storage overview (`docs/specs/2026-12-10-storage-overview-design.md` §1): what this profile
//! takes on this device, and the list behind "Co zabírá místo".

use serde::{Deserialize, Serialize};
use specta::Type;

/// One kind of attachment on this device.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct StorageKindTotal {
    /// The bytes this device holds.
    #[serde(rename = "bytes")]
    pub bytes: u64,
    /// Photos, or documents, held here.
    #[serde(rename = "items")]
    pub items: u32,
    /// Photo groups with a photo held here; 0 for documents.
    #[serde(rename = "groups")]
    pub groups: u32,
}

/// Why Moony made a backup by itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum StoredBackupKind {
    /// Before a join, repair or re-sync replaced the data (`sync-repair-*.zip`).
    #[serde(rename = "sync")]
    Sync,
    /// Before a migration (`moony.db.bak-*`, `attachments.db.bak-*`).
    #[serde(rename = "update")]
    Update,
    /// The data a restore moved aside (the `pre-restore` folders).
    #[serde(rename = "restore")]
    Restore,
}

/// A backup Moony made by itself, in the data folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct StoredBackup {
    #[serde(rename = "kind")]
    pub kind: StoredBackupKind,
    /// When it was made (unix seconds).
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "bytes")]
    pub bytes: u64,
    /// A sync backup holding something found nowhere else.
    #[serde(rename = "kept")]
    pub kept: bool,
}

/// What this profile takes on this device (`get_storage_overview`). `totalBytes` is the sum of the
/// other figures.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct StorageOverview {
    #[serde(rename = "totalBytes")]
    pub total_bytes: u64,
    #[serde(rename = "databaseBytes")]
    pub database_bytes: u64,
    #[serde(rename = "photos")]
    pub photos: StorageKindTotal,
    #[serde(rename = "realEstateDocuments")]
    pub real_estate_documents: StorageKindTotal,
    #[serde(rename = "insuranceDocuments")]
    pub insurance_documents: StorageKindTotal,
    #[serde(rename = "backupBytes")]
    pub backup_bytes: u64,
    /// Newest first.
    #[serde(rename = "backups")]
    pub backups: Vec<StoredBackup>,
}

/// What a "Co zabírá místo" row is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SpaceTakerKind {
    /// A group of a property's photos (one `real_estate_photo_batches` row).
    #[serde(rename = "photos")]
    Photos,
    #[serde(rename = "realEstateDocument")]
    RealEstateDocument,
    #[serde(rename = "insuranceDocument")]
    InsuranceDocument,
}

/// One row of "Co zabírá místo" (`get_space_takers`): content this device holds, with the place it
/// belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SpaceTaker {
    /// The photo group's id, or the document's.
    #[serde(rename = "id")]
    pub id: String,
    #[serde(rename = "kind")]
    pub kind: SpaceTakerKind,
    /// The document's name, or the photo group's description (`None` when it has none).
    #[serde(rename = "name")]
    pub name: Option<String>,
    /// The photo group's date (UTC midnight) or when the document was added (unix seconds).
    #[serde(rename = "date")]
    pub date: i64,
    #[serde(rename = "bytes")]
    pub bytes: u64,
    /// Photos of the group held here; 0 for a document.
    #[serde(rename = "photos")]
    pub photos: u32,
    /// The property's or the policy's id.
    #[serde(rename = "ownerId")]
    pub owner_id: String,
    /// The property's name or the policy's name; empty when the owner row is missing.
    #[serde(rename = "ownerName")]
    pub owner_name: String,
}
