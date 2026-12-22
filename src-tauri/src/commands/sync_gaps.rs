//! Changes from another device that this device holds because something they need never arrived
//! (audit M3's way out, Task 17): the list Settings shows. Thin: the flag and
//! `services::sync::chain::gaps`. Nothing here skips a held change: a sync round does, by itself,
//! once the hold is due (ADR 0043).
//!
//! Every command starts with `require_feature()`. No command logs its arguments.

use tauri::State;

use super::sync::require_feature;
use crate::db::Database;
use crate::error::Result;
use crate::models::sync::HeldGapView;
use crate::services::sync::chain::gaps;

/// The changes held because something they need has not arrived, the oldest first, each with its
/// author's name and the earliest moment a round skips it.
#[tauri::command]
pub async fn sync_held_gaps(db: State<'_, Database>) -> Result<Vec<HeldGapView>> {
    require_feature()?;
    db.with_conn(gaps::held_gap_views)
}
