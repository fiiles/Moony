//! What is news in the device list (design of 2026-11-21 §5): a device this device learned of
//! other than by adding it itself, a device another device removed, and a recovery kit another
//! device made. The list is the record of these; a row that is news carries a mark until the
//! person has had the list in front of them (`shown`: Settings → Sync was on screen with the
//! device list loaded; only the rows that were on screen count) and for `NEWS_MARK_SECS` after
//! that. Nothing dismisses news by hand.
//!
//! One Local `app_config` key (`NEWS_KEY`, never synced: each device keeps its own), a JSON array
//! of `News`. Written where the notices of the same events are written (`trust::refresh`,
//! `rekey::pickup`), read by `devices::list_devices` and `view::extras`. All times are this
//! device's clock. A value that does not read is no news. Reading never writes: entries past
//! their time are dropped the next time the store is written.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::hlc::DeviceId;
use super::state;
use crate::error::{AppError, Result};

/// The Local `app_config` key of the news. Cleared when sync is turned off and by a join's
/// replace (`state::REVIEW_KEYS`).
pub const NEWS_KEY: &str = "sync.list_news";

/// How long a row stays marked after the list was first shown with it.
pub const NEWS_MARK_SECS: i64 = 7 * 86_400;

/// The most entries kept; past it the oldest shown ones go first, then the oldest unseen (`note`).
pub const MAX_NEWS: usize = 64;

/// What kind of news an entry is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum NewsKind {
    /// A device this device pinned that it did not add itself.
    #[serde(rename = "added")]
    Added,
    /// A device another device removed.
    #[serde(rename = "removed")]
    Removed,
    /// A recovery kit another device made.
    #[serde(rename = "kit")]
    Kit,
}

/// One piece of news.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct News {
    #[serde(rename = "kind")]
    pub kind: NewsKind,
    /// The device's hex ID; `None` for the kit.
    #[serde(rename = "device")]
    pub device: Option<String>,
    /// When this device learned of it.
    #[serde(rename = "at")]
    pub at: i64,
    /// When the list was first shown with it.
    #[serde(rename = "shownAt", default)]
    pub shown_at: Option<i64>,
}

impl News {
    /// Still marked at `now`: unseen, or shown less than `NEWS_MARK_SECS` ago. A `shown_at`
    /// ahead of `now` (the clock was set back) counts as shown now.
    fn marked(&self, now: i64) -> bool {
        match self.shown_at {
            None => true,
            Some(shown) => now.saturating_sub(shown) <= NEWS_MARK_SECS,
        }
    }
}

fn stored(conn: &Connection) -> Result<Vec<News>> {
    Ok(state::config_text(conn, NEWS_KEY)?
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default())
}

fn store(conn: &Connection, news: &[News]) -> Result<()> {
    if news.is_empty() {
        return state::set_config_text(conn, NEWS_KEY, None);
    }
    let json = serde_json::to_string(news)
        .map_err(|e| AppError::Internal(format!("sync: the list's news: {e}")))?;
    state::set_config_text(conn, NEWS_KEY, Some(&json))
}

/// Records news at `now`; an entry of the same kind and device is replaced (unseen again). Entries
/// past their time go, and past `MAX_NEWS` the oldest shown ones go first, then the oldest unseen
/// added devices, and an unseen removal or kit last (re-read of 2026-12-21, F3).
pub fn note(conn: &Connection, kind: NewsKind, device: Option<DeviceId>, now: i64) -> Result<()> {
    let device = device.map(|d| d.to_hex());
    let mut news = stored(conn)?;
    news.retain(|n| n.marked(now) && !(n.kind == kind && n.device == device));
    news.push(News {
        kind,
        device,
        at: now,
        shown_at: None,
    });
    while news.len() > MAX_NEWS {
        // 0: shown; 1: an unseen added device; 2: an unseen removal or kit, which the line about
        // another device's key change waits for (`view::list_shown`).
        let rank = |n: &News| match (n.shown_at, n.kind) {
            (Some(_), _) => 0,
            (None, NewsKind::Added) => 1,
            (None, NewsKind::Removed | NewsKind::Kit) => 2,
        };
        let Some(index) = news
            .iter()
            .enumerate()
            .min_by_key(|(_, n)| (rank(n), n.at))
            .map(|(index, _)| index)
        else {
            break;
        };
        news.remove(index);
    }
    store(conn, &news)
}

/// The list was on screen at `now` with the rows of `devices` (hex IDs, shown as connected or
/// under "Zkontrolujte"), the rows of `former` (shown among the former devices) and, with `kit`,
/// the recovery kit's row: stamps their unseen entries as shown, and drops the entries past their
/// time. An entry whose row was not on screen stays unseen. A removal is read on a former row
/// only: one that arrived between the list's load and this call, while its row was still shown as
/// connected, is not taken as read (audit of 2026-12-21, B1). Returns how many it stamped.
pub fn shown(
    conn: &Connection,
    now: i64,
    devices: &[String],
    former: &[String],
    kit: bool,
) -> Result<usize> {
    let mut news = stored(conn)?;
    let before = news.len();
    news.retain(|n| n.marked(now));
    let mut stamped = 0;
    for entry in news.iter_mut().filter(|n| n.shown_at.is_none()) {
        let on_screen = match (&entry.device, entry.kind) {
            (None, _) => kit,
            (Some(device), NewsKind::Removed) => former.contains(device),
            (Some(device), _) => devices.contains(device) || former.contains(device),
        };
        if on_screen {
            entry.shown_at = Some(now);
            stamped += 1;
        }
    }
    if stamped > 0 || news.len() != before {
        store(conn, &news)?;
    }
    Ok(stamped)
}

/// Keeps only the entries whose device is in `listed` (hex IDs; the kit's entry always stays): a
/// device that is no longer a row has nothing to mark.
pub fn keep_listed(conn: &Connection, listed: &[String]) -> Result<()> {
    let mut news = stored(conn)?;
    let before = news.len();
    news.retain(|n| {
        n.device
            .as_ref()
            .is_none_or(|device| listed.contains(device))
    });
    if news.len() != before {
        store(conn, &news)?;
    }
    Ok(())
}

/// The entries still marked at `now` (unseen, or shown less than `NEWS_MARK_SECS` ago). Reads only.
pub fn current(conn: &Connection, now: i64) -> Result<Vec<News>> {
    let mut news = stored(conn)?;
    news.retain(|n| n.marked(now));
    Ok(news)
}

/// Whether `news` (from `current`) marks this kind and device.
pub fn is_news(news: &[News], kind: NewsKind, device: Option<&str>) -> bool {
    news.iter()
        .any(|n| n.kind == kind && n.device.as_deref() == device)
}

/// Whether `news` holds this kind and device and the list was not shown with it yet.
pub fn is_unseen(news: &[News], kind: NewsKind, device: Option<&str>) -> bool {
    news.iter()
        .any(|n| n.kind == kind && n.device.as_deref() == device && n.shown_at.is_none())
}

/// Drops the entries of `device` (it left the list for good).
pub fn forget(conn: &Connection, device: DeviceId) -> Result<()> {
    let hex = device.to_hex();
    let mut news = stored(conn)?;
    let before = news.len();
    news.retain(|n| n.device.as_deref() != Some(hex.as_str()));
    if news.len() != before {
        store(conn, &news)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::sync::registry::APP_CONFIG_SYNCED_KEYS;
    use crate::services::sync::test_support::migrated;

    const NOW: i64 = 1_794_816_000;
    const DAY: i64 = 86_400;
    const B: DeviceId = DeviceId([2; 16]);
    const C: DeviceId = DeviceId([3; 16]);

    fn hex(device: DeviceId) -> String {
        device.to_hex()
    }

    #[test]
    fn news_is_marked_until_shown_and_seven_days_after() {
        let conn = migrated();
        note(&conn, NewsKind::Added, Some(B), NOW).unwrap();
        // Unseen for forty days: still news.
        let later = NOW + 40 * DAY;
        let news = current(&conn, later).unwrap();
        assert!(is_news(&news, NewsKind::Added, Some(&hex(B))));
        assert!(is_unseen(&news, NewsKind::Added, Some(&hex(B))));

        assert_eq!(shown(&conn, later, &[hex(B)], &[], false).unwrap(), 1);
        let news = current(&conn, later + 6 * DAY).unwrap();
        assert!(is_news(&news, NewsKind::Added, Some(&hex(B))));
        assert!(!is_unseen(&news, NewsKind::Added, Some(&hex(B))));
        assert!(is_news(
            &current(&conn, later + 7 * DAY).unwrap(),
            NewsKind::Added,
            Some(&hex(B))
        ));
        assert!(current(&conn, later + 7 * DAY + 1).unwrap().is_empty());

        // The next write drops what is past its time: the key goes with the last entry.
        assert_eq!(
            shown(&conn, later + 7 * DAY + 1, &[], &[], false).unwrap(),
            0
        );
        assert_eq!(state::config_text(&conn, NEWS_KEY).unwrap(), None);
    }

    #[test]
    fn showing_stamps_only_what_was_unseen() {
        let conn = migrated();
        note(&conn, NewsKind::Removed, Some(B), NOW).unwrap();
        assert_eq!(shown(&conn, NOW + DAY, &[], &[hex(B)], false).unwrap(), 1);
        assert_eq!(
            shown(&conn, NOW + 2 * DAY, &[], &[hex(B)], false).unwrap(),
            0
        );
        assert_eq!(
            current(&conn, NOW + 2 * DAY).unwrap()[0].shown_at,
            Some(NOW + DAY)
        );
    }

    #[test]
    fn the_same_device_and_kind_is_one_entry() {
        let conn = migrated();
        note(&conn, NewsKind::Added, Some(B), NOW).unwrap();
        shown(&conn, NOW, &[hex(B)], &[], false).unwrap();
        note(&conn, NewsKind::Added, Some(B), NOW + DAY).unwrap();
        let news = current(&conn, NOW + DAY).unwrap();
        assert_eq!(news.len(), 1);
        assert_eq!(news[0].at, NOW + DAY);
        assert_eq!(news[0].shown_at, None);
        // Another kind for the same device is its own entry.
        note(&conn, NewsKind::Removed, Some(B), NOW + DAY).unwrap();
        assert_eq!(current(&conn, NOW + DAY).unwrap().len(), 2);
    }

    #[test]
    fn the_kit_is_news_without_a_device() {
        let conn = migrated();
        note(&conn, NewsKind::Kit, None, NOW).unwrap();
        let news = current(&conn, NOW).unwrap();
        assert!(is_news(&news, NewsKind::Kit, None));
        assert!(!is_news(&news, NewsKind::Added, None));
        assert!(!is_news(&news, NewsKind::Kit, Some(&hex(B))));
    }

    #[test]
    fn past_the_cap_shown_entries_go_before_unseen_ones() {
        let conn = migrated();
        let device = |n: usize| DeviceId([n as u8 + 10; 16]);
        // The two oldest are shown; the rest stay unseen.
        note(&conn, NewsKind::Added, Some(device(0)), NOW).unwrap();
        note(&conn, NewsKind::Added, Some(device(1)), NOW + 1).unwrap();
        shown(
            &conn,
            NOW + 2,
            &[hex(device(0)), hex(device(1))],
            &[],
            false,
        )
        .unwrap();
        for n in 2..MAX_NEWS {
            note(&conn, NewsKind::Added, Some(device(n)), NOW + 2 + n as i64).unwrap();
        }
        assert_eq!(current(&conn, NOW + 100).unwrap().len(), MAX_NEWS);
        note(&conn, NewsKind::Removed, Some(B), NOW + 100).unwrap();
        let news = current(&conn, NOW + 100).unwrap();
        assert_eq!(news.len(), MAX_NEWS);
        // The oldest shown one went; every unseen one stayed.
        assert!(!is_news(&news, NewsKind::Added, Some(&hex(device(0)))));
        assert!(is_news(&news, NewsKind::Added, Some(&hex(device(1)))));
        assert!(is_news(&news, NewsKind::Added, Some(&hex(device(2)))));
        assert!(is_news(&news, NewsKind::Removed, Some(&hex(B))));
    }

    /// Re-read of 2026-12-21, F3: a removal nobody has seen is the last to go. It stays unseen
    /// until its row was shown among the former devices, so it is often the oldest unseen entry,
    /// and with it the line about the key change would go.
    #[test]
    fn past_the_cap_an_unseen_removal_goes_last() {
        let conn = migrated();
        let device = |n: usize| DeviceId([n as u8 + 10; 16]);
        note(&conn, NewsKind::Removed, Some(B), NOW).unwrap();
        for n in 0..MAX_NEWS {
            note(&conn, NewsKind::Added, Some(device(n)), NOW + 1 + n as i64).unwrap();
        }
        let news = current(&conn, NOW + 100).unwrap();
        assert_eq!(news.len(), MAX_NEWS);
        assert!(is_unseen(&news, NewsKind::Removed, Some(&hex(B))));
        assert!(!is_news(&news, NewsKind::Added, Some(&hex(device(0)))));
        assert!(is_news(&news, NewsKind::Added, Some(&hex(device(1)))));
    }

    #[test]
    fn only_what_was_on_screen_is_stamped() {
        let conn = migrated();
        note(&conn, NewsKind::Added, Some(B), NOW).unwrap();
        note(&conn, NewsKind::Removed, Some(C), NOW).unwrap();
        note(&conn, NewsKind::Kit, None, NOW).unwrap();
        // The list was on screen with B only, and no kit row.
        assert_eq!(shown(&conn, NOW + 1, &[hex(B)], &[], false).unwrap(), 1);
        let news = current(&conn, NOW + 1).unwrap();
        assert!(!is_unseen(&news, NewsKind::Added, Some(&hex(B))));
        assert!(is_unseen(&news, NewsKind::Removed, Some(&hex(C))));
        assert!(is_unseen(&news, NewsKind::Kit, None));
        assert_eq!(shown(&conn, NOW + 2, &[], &[hex(C)], true).unwrap(), 2);
    }

    /// Audit of 2026-12-21, B1: the list was loaded with `B` still connected, and another device's
    /// removal of it arrived before the report did. The removal was not on screen: it stays
    /// unseen until `B`'s row was shown among the former devices.
    #[test]
    fn a_removal_is_stamped_only_when_its_row_was_shown_as_former() {
        let conn = migrated();
        note(&conn, NewsKind::Added, Some(B), NOW).unwrap();
        note(&conn, NewsKind::Removed, Some(B), NOW + 1).unwrap();

        assert_eq!(shown(&conn, NOW + 2, &[hex(B)], &[], false).unwrap(), 1);

        let news = current(&conn, NOW + 2).unwrap();
        assert!(!is_unseen(&news, NewsKind::Added, Some(&hex(B))));
        assert!(is_unseen(&news, NewsKind::Removed, Some(&hex(B))));
        assert_eq!(shown(&conn, NOW + 3, &[], &[hex(B)], false).unwrap(), 1);
        assert!(!is_unseen(
            &current(&conn, NOW + 3).unwrap(),
            NewsKind::Removed,
            Some(&hex(B))
        ));
    }

    /// A device's `Added` entry does not outlive its row's move to the former devices unseen.
    #[test]
    fn an_added_entry_is_stamped_on_a_former_row_too() {
        let conn = migrated();
        note(&conn, NewsKind::Added, Some(B), NOW).unwrap();
        assert_eq!(shown(&conn, NOW + 1, &[], &[hex(B)], false).unwrap(), 1);
    }

    #[test]
    fn a_device_that_is_no_longer_a_row_has_no_news() {
        let conn = migrated();
        note(&conn, NewsKind::Added, Some(B), NOW).unwrap();
        note(&conn, NewsKind::Added, Some(C), NOW).unwrap();
        note(&conn, NewsKind::Kit, None, NOW).unwrap();
        keep_listed(&conn, &[hex(C)]).unwrap();
        let news = current(&conn, NOW).unwrap();
        assert_eq!(news.len(), 2);
        assert!(is_news(&news, NewsKind::Added, Some(&hex(C))));
        assert!(is_news(&news, NewsKind::Kit, None));
    }

    #[test]
    fn forgetting_a_device_drops_its_entries_only() {
        let conn = migrated();
        note(&conn, NewsKind::Added, Some(B), NOW).unwrap();
        note(&conn, NewsKind::Removed, Some(B), NOW).unwrap();
        note(&conn, NewsKind::Added, Some(C), NOW).unwrap();
        note(&conn, NewsKind::Kit, None, NOW).unwrap();
        forget(&conn, B).unwrap();
        let news = current(&conn, NOW).unwrap();
        assert_eq!(news.len(), 2);
        assert!(is_news(&news, NewsKind::Added, Some(&hex(C))));
        assert!(is_news(&news, NewsKind::Kit, None));
    }

    #[test]
    fn a_value_that_does_not_read_is_no_news() {
        let conn = migrated();
        state::set_config_text(&conn, NEWS_KEY, Some("not json")).unwrap();
        assert!(current(&conn, NOW).unwrap().is_empty());
        // And the next piece of news replaces it.
        note(&conn, NewsKind::Kit, None, NOW).unwrap();
        assert_eq!(current(&conn, NOW).unwrap().len(), 1);
    }

    #[test]
    fn turning_sync_off_forgets_the_news() {
        let conn = migrated();
        state::enable(&conn, DeviceId([1; 16])).unwrap();
        note(&conn, NewsKind::Added, Some(B), NOW).unwrap();
        state::disable(&conn).unwrap();
        assert_eq!(state::config_text(&conn, NEWS_KEY).unwrap(), None);
    }

    #[test]
    fn the_news_is_never_synced() {
        assert!(!APP_CONFIG_SYNCED_KEYS.contains(&NEWS_KEY));
    }
}
