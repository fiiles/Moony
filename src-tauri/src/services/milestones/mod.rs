//! Milestones gathered from every domain (spec 2026-10-05-milestones-design): contract
//! dates, payments, data upkeep and crossed watchlist targets. Each domain has a builder;
//! this module gives dated items their stage, drops the occurrences the user hid (done or
//! still snoozed) and the kinds the user muted, and orders the list for the dashboard card
//! and the top-bar indicator.

mod accounts;
mod bonds;
mod insurance;
mod loans;
mod stock_splits;
#[cfg(test)]
pub(crate) mod test_support;
mod upkeep;
mod watchlist;

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, Result};
use crate::models::sync::SyncStatus;
use crate::models::{Milestone, MILESTONE_KINDS, MILESTONE_STATE_DONE, MILESTONE_STATE_SNOOZED};

pub use insurance::effective_notice_days as effective_insurance_notice_days;
pub(crate) use upkeep::sync_protects;

pub(crate) const DAY: i64 = 86_400;
/// `soon` covers events up to this many days ahead.
const SOON_HORIZON_DAYS: i64 = 90;
/// "Odložit" hides an occurrence for a week.
const SNOOZE_DAYS: i64 = 7;
/// Upkeep is snoozed for a month: a weekly reminder to revalue a flat is noise.
const UPKEEP_SNOOZE_DAYS: i64 = 30;
/// Data-upkeep kinds: snoozed for a month; their keys carry the date of their data.
const UPKEEP_KINDS: [&str; 6] = [
    "backup_stale",
    "balances_stale",
    "valuation_stale",
    "loan_balance_check",
    "loan_fixation_expired",
    "sync_stalled",
];
/// `app_config` key holding the muted kinds as a JSON array.
const MUTED_KINDS_KEY: &str = "milestones.mutedKinds";

pub(crate) const STAGE_NOW: &str = "now";
pub(crate) const STAGE_SOON: &str = "soon";
pub(crate) const TONE_ACTION: &str = "action";
pub(crate) const TONE_INFO: &str = "info";

type Builder<'a> = &'a dyn Fn(&Connection, i64) -> Result<Vec<Milestone>>;

/// Stage of a dated item: `now` from `remind_from` on, `soon` while the event is at most
/// 90 days away, otherwise None (not shown yet).
pub(crate) fn dated_stage(today: i64, due_day: i64, remind_from: i64) -> Option<&'static str> {
    if today >= remind_from {
        Some(STAGE_NOW)
    } else if due_day <= today + SOON_HORIZON_DAYS * DAY {
        Some(STAGE_SOON)
    } else {
        None
    }
}

/// A milestone with every optional field empty: `now`, `action`.
pub(crate) fn milestone(
    kind: &str,
    key: String,
    source_id: Option<&str>,
    title: &str,
) -> Milestone {
    Milestone {
        key,
        kind: kind.to_string(),
        stage: STAGE_NOW.to_string(),
        tone: TONE_ACTION.to_string(),
        source_id: source_id.map(str::to_string),
        title: title.to_string(),
        due_day: None,
        action_day: None,
        since_day: None,
        amount: None,
        currency: None,
        reference_amount: None,
        direction: None,
        count: None,
    }
}

/// A dated milestone keyed `<kind>:<source_id>:<due_day>`; None while it is too far ahead.
pub(crate) fn dated(
    kind: &str,
    source_id: &str,
    title: &str,
    due_day: i64,
    remind_from: i64,
    today: i64,
) -> Option<Milestone> {
    let stage = dated_stage(today, due_day, remind_from)?;
    let mut m = milestone(
        kind,
        format!("{kind}:{source_id}:{due_day}"),
        Some(source_id),
        title,
    );
    m.stage = stage.to_string();
    m.due_day = Some(due_day);
    Some(m)
}

/// Money as TEXT with two decimals (ADR 0001).
pub(crate) fn money_text(value: f64) -> String {
    format!("{:.2}", (value * 100.0).round() / 100.0)
}

/// Every milestone as of the first second of `today` (UTC day): `list_milestones_at` there.
pub fn list_milestones(
    conn: &Connection,
    today: i64,
    sync: Option<&SyncStatus>,
) -> Result<Vec<Milestone>> {
    list_milestones_at(conn, today, sync)
}

/// Every milestone as of the instant `now` (unix seconds), without the occurrences marked done or
/// still snoozed and without the muted kinds, in display order. The dated reminders read the UTC
/// day of `now`; the sync reminder reads the instant (`upkeep::sync_stalled`: an internal error's
/// first day, the end of Moony cloud access).
pub fn list_milestones_at(
    conn: &Connection,
    now: i64,
    sync: Option<&SyncStatus>,
) -> Result<Vec<Milestone>> {
    let today = crate::services::loan_amortization::day_floor(now);
    let builders: [(&str, Builder<'_>); 7] = [
        ("insurance", &insurance::build),
        ("loans", &loans::build),
        ("bonds", &bonds::build),
        ("accounts", &accounts::build),
        ("upkeep", &|c, t| upkeep::build(c, t, sync)),
        ("watchlist", &watchlist::build),
        ("stock_splits", &stock_splits::build),
    ];
    let mut all = Vec::new();
    for (name, build) in builders {
        match build(conn, today) {
            Ok(items) => all.extend(items),
            // One broken record must not hide every other reminder.
            Err(e) => log::warn!("[MILESTONES] {name} skipped: {e}"),
        }
    }
    all.extend(sync.and_then(|s| upkeep::sync_stalled(now, s)));
    let muted = muted_kinds(conn)?;
    all.retain(|m| !muted.contains(&m.kind));
    let mut states = load_states(conn)?;
    // A failed carry-over must not hide the agenda; the item merely shows again.
    if let Err(e) = carry_legacy_balances_state(conn, today, &all, &mut states) {
        log::warn!("[MILESTONES] stale balances state not carried over: {e}");
    }
    all.retain(|m| match states.get(&m.key) {
        Some((state, _)) if state == MILESTONE_STATE_DONE => false,
        Some((_, Some(until))) => *until <= today,
        _ => true,
    });
    all.sort_by(|a, b| {
        sort_key(a)
            .cmp(&sort_key(b))
            .then_with(|| a.title.cmp(&b.title))
    });
    Ok(all)
}

/// `now` first: dated items by deadline (else event day), then targets, then upkeep;
/// `soon` items by event day.
fn sort_key(m: &Milestone) -> (u8, u8, i64) {
    if m.stage == STAGE_SOON {
        return (1, 0, m.due_day.unwrap_or(i64::MAX));
    }
    let group = if m.due_day.is_some() {
        0
    } else if m.kind == "watch_target" || m.kind == "stock_split" {
        1
    } else {
        2
    };
    (0, group, m.action_day.or(m.due_day).unwrap_or(i64::MAX))
}

fn load_states(conn: &Connection) -> Result<HashMap<String, (String, Option<i64>)>> {
    let mut stmt = conn.prepare("SELECT key, state, until_day FROM milestone_states")?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            (r.get::<_, String>(1)?, r.get::<_, Option<i64>>(2)?),
        ))
    })?;
    Ok(rows.collect::<std::result::Result<HashMap<_, _>, _>>()?)
}

/// Until 2026-12 an account without a balance record was dated by `updated_at`, a column that
/// stays on its device, so the stale-balances key differed between devices and changed with the
/// new rule (`accounts::legacy_stale_key`). A done or still-snoozed state on the key the old rule
/// gives today moves once to today's key, written like any other state so that sync carries it to
/// the other devices: the item the person hid stays hidden.
fn carry_legacy_balances_state(
    conn: &Connection,
    today: i64,
    all: &[Milestone],
    states: &mut HashMap<String, (String, Option<i64>)>,
) -> Result<()> {
    let Some(current) = all.iter().find(|m| m.kind == "balances_stale") else {
        return Ok(());
    };
    if states.contains_key(&current.key) {
        return Ok(());
    }
    let Some(legacy) = accounts::legacy_stale_key(conn, today)? else {
        return Ok(());
    };
    let Some((state, until)) = states.get(&legacy).cloned() else {
        return Ok(());
    };
    if state != MILESTONE_STATE_DONE && !until.is_some_and(|u| u > today) {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO milestone_states (key, state, until_day, updated_at)
         VALUES (?1, ?2, ?3, unixepoch())
         ON CONFLICT(key) DO NOTHING",
        params![current.key, state, until],
    )?;
    states.insert(current.key.clone(), (state, until));
    Ok(())
}

/// Last day an occurrence is still worth showing, read from its key
/// (`<kind>:<source_id>:<due_day>`): the notice deadline of an insurance anniversary while it
/// can be met, otherwise the due day. None for upkeep (its key carries the date of its data)
/// and for keys without a day (`watch_target:…:below`). `insurance_notice` is the profile's
/// effective notice period (None = no notice, so the anniversary itself is the last day).
fn last_shown_day(key: &str, today: i64, insurance_notice: Option<i64>) -> Option<i64> {
    let kind = key.split(':').next().unwrap_or_default();
    if UPKEEP_KINDS.contains(&kind) {
        return None;
    }
    let due: i64 = key.rsplit(':').next()?.parse().ok()?;
    if kind == "insurance_anniversary" {
        // Without a notice period the anniversary itself is the last day that is shown.
        let Some(notice) = insurance_notice else {
            return Some(due);
        };
        let notice_deadline = due - notice * DAY;
        // Past the notice deadline the anniversary is information until its own day.
        return Some(if notice_deadline >= today {
            notice_deadline
        } else {
            due
        });
    }
    Some(due)
}

/// Mark one occurrence done (hidden for good) or snoozed (hidden for a week from `today`, a
/// month for upkeep kinds, never past the item's last day). Callers validate the arguments
/// first (`validate_milestone_state`).
pub fn set_milestone_state(conn: &Connection, key: &str, state: &str, today: i64) -> Result<()> {
    let key = key.trim();
    let kind = key.split(':').next().unwrap_or_default();
    let days = if UPKEEP_KINDS.contains(&kind) {
        UPKEEP_SNOOZE_DAYS
    } else {
        SNOOZE_DAYS
    };
    // The notice caps a snooze only; done and dismissed states do not need the profile.
    let until = if state == MILESTONE_STATE_SNOOZED {
        let notice = insurance::profile_notice_days(conn)?;
        let until = today + days * DAY;
        Some(last_shown_day(key, today, notice).map_or(until, |last| until.min(last)))
    } else {
        None
    };
    conn.execute(
        "INSERT INTO milestone_states (key, state, until_day, updated_at)
         VALUES (?1, ?2, ?3, unixepoch())
         ON CONFLICT(key) DO UPDATE SET state = excluded.state, until_day = excluded.until_day,
             updated_at = excluded.updated_at",
        params![key, state, until],
    )?;
    Ok(())
}

/// Forget the state of one occurrence (the toast's "Vrátit"); an unknown key is fine.
pub fn clear_milestone_state(conn: &Connection, key: &str) -> Result<()> {
    conn.execute("DELETE FROM milestone_states WHERE key = ?1", [key.trim()])?;
    Ok(())
}

/// Kinds the user turned off ("Nepřipomínat …"), sorted; empty when none or unreadable.
pub fn muted_kinds(conn: &Connection) -> Result<Vec<String>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [MUTED_KINDS_KEY],
            |r| r.get(0),
        )
        .optional()?;
    let mut kinds: Vec<String> = match raw {
        None => Vec::new(),
        Some(json) => serde_json::from_str(&json).unwrap_or_else(|e| {
            log::warn!("[MILESTONES] muted kinds unreadable: {e}");
            Vec::new()
        }),
    };
    // A kind this version does not emit (an older or newer build wrote it) mutes nothing.
    kinds.retain(|k| MILESTONE_KINDS.contains(&k.as_str()));
    Ok(kinds)
}

/// Replace the muted kinds (callers validate them first). Stored trimmed, sorted and without
/// duplicates; an empty list removes the setting. Returns what was stored.
pub fn set_muted_kinds(conn: &Connection, kinds: &[String]) -> Result<Vec<String>> {
    let mut kinds: Vec<String> = kinds.iter().map(|k| k.trim().to_string()).collect();
    kinds.sort();
    kinds.dedup();
    if kinds.is_empty() {
        conn.execute("DELETE FROM app_config WHERE key = ?1", [MUTED_KINDS_KEY])?;
    } else {
        let json = serde_json::to_string(&kinds)
            .map_err(|e| AppError::Internal(format!("muted kinds: {e}")))?;
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![MUTED_KINDS_KEY, json],
        )?;
    }
    Ok(kinds)
}

#[cfg(test)]
mod tests {
    use super::test_support::{day, setup as setup_without_profile};
    use super::*;

    /// The one profile row (replacing any other): country and the stored notice (`None` = the
    /// country default). Created in 2100 so that no data-upkeep reminder (backup) appears.
    fn profile(conn: &Connection, country: Option<&str>, notice: Option<i64>) {
        conn.execute("DELETE FROM user_profile", []).unwrap();
        conn.execute(
            "INSERT INTO user_profile (name, created_at, country, insurance_notice_days)
             VALUES ('F', ?1, ?2, ?3)",
            params![day(2100, 1, 1), country, notice],
        )
        .unwrap();
    }

    /// The database most tests use: a Czech profile with the six-week (43-day) notice.
    fn setup() -> Connection {
        let conn = setup_without_profile();
        profile(&conn, Some("CZ"), Some(43));
        conn
    }

    fn policy(
        conn: &Connection,
        id: &str,
        start: i64,
        end: Option<i64>,
        frequency: &str,
        payment: &str,
    ) {
        conn.execute(
            "INSERT INTO insurance_policies (id, policy_name, start_date, end_date, payment_frequency, regular_payment)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![id, format!("Pojistka {id}"), start, end, frequency, payment],
        )
        .expect("policy");
    }

    fn kinds(list: &[Milestone]) -> Vec<&str> {
        list.iter().map(|m| m.kind.as_str()).collect()
    }

    #[test]
    fn dated_stage_boundaries() {
        let today = day(2026, 10, 5);
        assert_eq!(dated_stage(today, today + 10 * DAY, today), Some(STAGE_NOW));
        assert_eq!(
            dated_stage(today, today + 10 * DAY, today + DAY),
            Some(STAGE_SOON)
        );
        assert_eq!(
            dated_stage(today, today + 90 * DAY, today + 50 * DAY),
            Some(STAGE_SOON)
        );
        assert_eq!(dated_stage(today, today + 91 * DAY, today + 50 * DAY), None);
    }

    #[test]
    fn an_anniversary_reminds_ten_weeks_ahead_with_the_notice_deadline() {
        let conn = setup();
        // Anniversary 24 Dec 2026; the insurance period ends 23 Dec, so the last safe
        // delivery day of the notice is 11 Nov (43 days earlier); reminder from 14 Oct.
        policy(&conn, "p1", day(2020, 12, 24), None, "monthly", "300");
        let before = list_milestones(&conn, day(2026, 10, 13), None).unwrap();
        assert_eq!(kinds(&before), vec!["insurance_anniversary"]);
        assert_eq!(before[0].stage, STAGE_SOON);
        let on = list_milestones(&conn, day(2026, 10, 14), None).unwrap();
        assert_eq!(on[0].stage, STAGE_NOW);
        assert_eq!(on[0].tone, TONE_ACTION);
        assert_eq!(on[0].due_day, Some(day(2026, 12, 24)));
        assert_eq!(on[0].action_day, Some(day(2026, 11, 11)));
        assert_eq!(
            on[0].key,
            format!("insurance_anniversary:p1:{}", day(2026, 12, 24))
        );
        let last_day = list_milestones(&conn, day(2026, 11, 11), None).unwrap();
        assert_eq!(
            last_day[0].tone, TONE_ACTION,
            "the deadline day itself is safe"
        );
        let late = list_milestones(&conn, day(2026, 11, 12), None).unwrap();
        assert_eq!(late[0].tone, TONE_INFO, "the notice period has passed");
    }

    #[test]
    fn a_one_time_policy_has_no_anniversary_but_keeps_its_end() {
        let conn = setup();
        // The notice-to-period-end rule applies to regular premiums only.
        policy(&conn, "o", day(2020, 12, 24), None, "one_time", "0");
        assert!(list_milestones(&conn, day(2026, 10, 20), None)
            .unwrap()
            .is_empty());
        policy(
            &conn,
            "oe",
            day(2020, 12, 24),
            Some(day(2027, 1, 5)),
            "one_time",
            "0",
        );
        let list = list_milestones(&conn, day(2026, 10, 20), None).unwrap();
        assert_eq!(kinds(&list), vec!["insurance_end"]);
    }

    #[test]
    fn monthly_payments_are_routine_but_yearly_ones_remind_two_weeks_ahead() {
        let conn = setup();
        policy(&conn, "m", day(2025, 3, 20), None, "monthly", "300");
        policy(&conn, "y", day(2025, 10, 20), None, "annually", "4200");
        let list = list_milestones(&conn, day(2026, 10, 6), None).unwrap();
        let payment: Vec<_> = list
            .iter()
            .filter(|m| m.kind == "insurance_payment")
            .collect();
        assert_eq!(payment.len(), 1);
        assert_eq!(payment[0].source_id.as_deref(), Some("y"));
        assert_eq!(payment[0].stage, STAGE_NOW);
        assert_eq!(payment[0].amount.as_deref(), Some("4200"));
        assert_eq!(payment[0].currency.as_deref(), Some("CZK"));
    }

    #[test]
    fn an_ending_contract_reminds_sixty_days_ahead_and_has_no_anniversary_after_it() {
        let conn = setup();
        policy(
            &conn,
            "e",
            day(2024, 1, 15),
            Some(day(2026, 12, 1)),
            "one_time",
            "0",
        );
        let list = list_milestones(&conn, day(2026, 10, 5), None).unwrap();
        assert_eq!(kinds(&list), vec!["insurance_end"]);
        assert_eq!(list[0].stage, STAGE_NOW);
    }

    #[test]
    fn ended_and_inactive_policies_are_skipped() {
        let conn = setup();
        policy(
            &conn,
            "old",
            day(2020, 1, 1),
            Some(day(2026, 1, 1)),
            "annually",
            "100",
        );
        policy(&conn, "off", day(2020, 11, 1), None, "annually", "100");
        conn.execute(
            "UPDATE insurance_policies SET status = 'cancelled' WHERE id = 'off'",
            [],
        )
        .unwrap();
        assert!(list_milestones(&conn, day(2026, 10, 5), None)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn anniversaries_clamp_to_the_month_end() {
        let conn = setup();
        // Started 29 Feb 2024: the 2027 anniversary is 28 Feb.
        policy(&conn, "leap", day(2024, 2, 29), None, "monthly", "100");
        let list = list_milestones(&conn, day(2026, 12, 20), None).unwrap();
        assert_eq!(list[0].due_day, Some(day(2027, 2, 28)));
    }

    #[test]
    fn done_hides_for_good_and_snooze_for_a_week() {
        let conn = setup();
        policy(&conn, "p1", day(2020, 12, 24), None, "monthly", "300");
        let today = day(2026, 10, 20);
        let key = list_milestones(&conn, today, None).unwrap()[0].key.clone();

        set_milestone_state(&conn, &key, MILESTONE_STATE_SNOOZED, today).unwrap();
        assert!(list_milestones(&conn, today + 6 * DAY, None)
            .unwrap()
            .is_empty());
        assert_eq!(
            list_milestones(&conn, today + 7 * DAY, None).unwrap().len(),
            1
        );

        set_milestone_state(&conn, &key, MILESTONE_STATE_DONE, today).unwrap();
        assert!(list_milestones(&conn, today + 30 * DAY, None)
            .unwrap()
            .is_empty());

        clear_milestone_state(&conn, &key).unwrap();
        assert_eq!(list_milestones(&conn, today, None).unwrap().len(), 1);
    }

    #[test]
    fn now_items_come_first_by_deadline_then_soon_items() {
        let conn = setup();
        policy(&conn, "b", day(2020, 12, 24), None, "monthly", "1"); // now, deadline 11 Nov
        policy(&conn, "a", day(2020, 12, 10), None, "monthly", "1"); // now, deadline 28 Oct
        policy(&conn, "c", day(2021, 1, 2), None, "monthly", "1"); // soon (remind from 23 Oct)
        let list = list_milestones(&conn, day(2026, 10, 20), None).unwrap();
        let ids: Vec<_> = list.iter().map(|m| m.source_id.clone().unwrap()).collect();
        assert_eq!(ids, vec!["a", "b", "c"]);
    }

    #[test]
    fn now_items_are_ordered_dated_then_watch_target_then_upkeep() {
        let conn = setup();
        let today = day(2026, 10, 20);
        // Anniversary 24 Dec 2026 is inside its reminder window (from 14 Oct).
        policy(&conn, "p1", day(2020, 12, 24), None, "monthly", "300");
        // A crossed watch target and a profile that never made a backup.
        conn.execute(
            "INSERT INTO watched_stocks (id, ticker, target_price, target_direction)
             VALUES ('w', 'DIP', '600', 'below')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO stock_data (id, ticker, original_price, currency) VALUES ('w', 'DIP', '598', 'USD')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO user_profile (name, created_at) VALUES ('F', ?1)",
            [day(2026, 1, 1)],
        )
        .unwrap();
        let list = list_milestones(&conn, today, None).unwrap();
        assert_eq!(
            kinds(&list),
            vec!["insurance_anniversary", "watch_target", "backup_stale"]
        );
        assert!(list.iter().all(|m| m.stage == STAGE_NOW));
    }

    #[test]
    fn hiding_an_upkeep_item_lasts_until_the_data_changes() {
        let conn = setup();
        conn.execute(
            "INSERT INTO user_profile (name, created_at) VALUES ('F', ?1)",
            [day(2026, 1, 1)],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES ('backup.lastCreatedAt', ?1)",
            [day(2026, 8, 1).to_string()],
        )
        .unwrap();
        let today = day(2026, 10, 5);
        let first = list_milestones(&conn, today, None).unwrap();
        assert_eq!(first[0].key, format!("backup_stale:{}", day(2026, 8, 1)));
        set_milestone_state(&conn, &first[0].key, MILESTONE_STATE_DONE, today).unwrap();
        assert!(list_milestones(&conn, today, None).unwrap().is_empty());
        // A newer backup that grows old again is a new occurrence.
        conn.execute(
            "UPDATE app_config SET value = ?1 WHERE key = 'backup.lastCreatedAt'",
            [day(2026, 8, 20).to_string()],
        )
        .unwrap();
        let again = list_milestones(&conn, today, None).unwrap();
        assert_eq!(again.len(), 1);
        assert_eq!(again[0].key, format!("backup_stale:{}", day(2026, 8, 20)));
    }

    #[test]
    fn upkeep_snoozes_for_a_month_and_dates_for_a_week() {
        let conn = setup();
        let today = day(2026, 10, 5);
        let dated = format!("insurance_end:p1:{}", day(2026, 11, 1));
        set_milestone_state(&conn, "backup_stale:never", MILESTONE_STATE_SNOOZED, today).unwrap();
        set_milestone_state(&conn, &dated, MILESTONE_STATE_SNOOZED, today).unwrap();
        let until = |key: &str| -> i64 {
            conn.query_row(
                "SELECT until_day FROM milestone_states WHERE key = ?1",
                [key],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_eq!(until("backup_stale:never"), today + 30 * DAY);
        assert_eq!(until(&dated), today + 7 * DAY);
    }

    fn snoozed_until(conn: &Connection, key: &str) -> i64 {
        conn.query_row(
            "SELECT until_day FROM milestone_states WHERE key = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap()
    }

    #[test]
    fn a_snooze_never_outlives_the_deadline() {
        let conn = setup();
        let today = day(2026, 10, 5);
        let snooze = |key: &str| {
            set_milestone_state(&conn, key, MILESTONE_STATE_SNOOZED, today).unwrap();
            snoozed_until(&conn, key)
        };

        // A contract end three days away: visible again on its last day.
        let end = format!("insurance_end:p1:{}", today + 3 * DAY);
        assert_eq!(snooze(&end), today + 3 * DAY);

        // An anniversary: the notice deadline (43 days before it) is the last actionable day.
        let anniversary = format!("insurance_anniversary:p1:{}", today + (43 + 3) * DAY);
        assert_eq!(snooze(&anniversary), today + 3 * DAY);

        // Past the notice deadline the anniversary itself is the last day that is shown.
        let passed = format!("insurance_anniversary:p2:{}", today + 20 * DAY);
        assert_eq!(snooze(&passed), today + 7 * DAY);
        let passed_soon = format!("insurance_anniversary:p3:{}", today + 5 * DAY);
        assert_eq!(snooze(&passed_soon), today + 5 * DAY);

        // Far-off items keep the full week; upkeep keys (their last part is the data's date,
        // in the past) and keys without a day are not capped.
        let far = format!("loan_fixation_end:l1:{}", today + 60 * DAY);
        assert_eq!(snooze(&far), today + 7 * DAY);
        let upkeep = format!("valuation_stale:r1:{}", today - 100 * DAY);
        assert_eq!(snooze(&upkeep), today + 30 * DAY);
        assert_eq!(snooze("watch_target:AAPL:600:below"), today + 7 * DAY);
    }

    #[test]
    fn sync_stalled_is_listed_with_a_status_and_can_be_muted() {
        use crate::models::sync::{SyncPhase, SyncProblem, SyncStatus};
        let conn = setup();
        let today = day(2026, 11, 14);
        let stalled = SyncStatus {
            phase: SyncPhase::Error,
            problem: Some(SyncProblem::Unauthorized),
            last_success_at: Some(today),
            pending_changes: 0,
            held_devices: 0,
            refused_rows: 0,
            paid_until: None,
            deletes_at: None,
            clock_ahead_until: None,
            own_server: false,
            server_address: None,
            server_insecure: false,
            enabled_at: None,
            attachments: Default::default(),
            last_complete_at: None,
            protects_data: false,
            ..Default::default()
        };
        let count = |sync: Option<&SyncStatus>| {
            list_milestones(&conn, today, sync)
                .unwrap()
                .iter()
                .filter(|m| m.kind == "sync_stalled")
                .count()
        };
        assert_eq!(count(Some(&stalled)), 1);
        assert_eq!(count(None), 0);
        set_muted_kinds(&conn, &["sync_stalled".to_string()]).unwrap();
        assert_eq!(count(Some(&stalled)), 0);
    }

    #[test]
    fn the_sync_reminder_reads_the_instant_not_only_the_day() {
        use crate::models::sync::{SyncPhase, SyncProblem, SyncStatus};
        // An internal error is waited out for a day counted in seconds: the list as of an
        // afternoon asks once the day is over, where the day's first second would not yet.
        let conn = setup_without_profile();
        let today = day(2026, 11, 14);
        let now = today + 15 * 3_600;
        let internal = |since: i64| SyncStatus {
            phase: SyncPhase::Error,
            problem: Some(SyncProblem::Internal),
            last_success_at: Some(today - 2 * DAY),
            problem_since: Some(since),
            ..Default::default()
        };
        let count = |at: i64, sync: &SyncStatus| {
            list_milestones_at(&conn, at, Some(sync))
                .unwrap()
                .iter()
                .filter(|m| m.kind == "sync_stalled")
                .count()
        };
        let since = today - DAY + 12 * 3_600;
        assert_eq!(count(now, &internal(since)), 1);
        assert_eq!(count(today, &internal(since)), 0);
        assert_eq!(
            list_milestones(&conn, today, Some(&internal(since)))
                .unwrap()
                .iter()
                .filter(|m| m.kind == "sync_stalled")
                .count(),
            0
        );
        assert_eq!(count(now, &internal(now - 3_600)), 0);
    }

    #[test]
    fn the_backup_reminder_reads_the_sync_status() {
        use crate::models::sync::{SyncPhase, SyncProblem, SyncStatus};
        // An old profile without a backup: a healthy sync keeps the reminder away, a sync stalled
        // for 40 days brings it back (beside its own stall reminder), and muting still hides it.
        let conn = setup_without_profile();
        conn.execute(
            "INSERT INTO user_profile (name, created_at) VALUES ('F', ?1)",
            [day(2026, 1, 1)],
        )
        .unwrap();
        let today = day(2026, 11, 14);
        let status = |phase, problem, last_complete: i64| SyncStatus {
            phase,
            problem,
            last_success_at: Some(last_complete),
            pending_changes: 0,
            held_devices: 0,
            refused_rows: 0,
            paid_until: None,
            deletes_at: None,
            clock_ahead_until: None,
            own_server: false,
            server_address: None,
            server_insecure: false,
            enabled_at: None,
            attachments: Default::default(),
            last_complete_at: Some(last_complete),
            protects_data: false,
            ..Default::default()
        };
        let healthy = status(SyncPhase::Idle, None, today);
        let stalled = status(
            SyncPhase::Paused,
            Some(SyncProblem::Offline),
            today - 40 * DAY,
        );
        let backups = |sync: Option<&SyncStatus>| {
            list_milestones(&conn, today, sync)
                .unwrap()
                .into_iter()
                .filter(|m| m.kind == "backup_stale")
                .count()
        };
        assert_eq!(backups(None), 1);
        assert_eq!(backups(Some(&healthy)), 0);
        assert_eq!(backups(Some(&stalled)), 1);
        set_muted_kinds(&conn, &["backup_stale".to_string()]).unwrap();
        assert_eq!(backups(Some(&stalled)), 0);
    }

    #[test]
    fn muted_kinds_are_left_out_and_round_trip() {
        let conn = setup();
        policy(&conn, "y", day(2025, 10, 20), None, "annually", "4200");
        let today = day(2026, 10, 6);
        assert!(list_milestones(&conn, today, None)
            .unwrap()
            .iter()
            .any(|m| m.kind == "insurance_payment"));
        let stored = set_muted_kinds(
            &conn,
            &[
                "insurance_payment".to_string(),
                " insurance_payment ".to_string(),
            ],
        )
        .unwrap();
        assert_eq!(stored, vec!["insurance_payment".to_string()]);
        assert_eq!(muted_kinds(&conn).unwrap(), stored);
        assert!(list_milestones(&conn, today, None)
            .unwrap()
            .iter()
            .all(|m| m.kind != "insurance_payment"));
        assert!(set_muted_kinds(&conn, &[]).unwrap().is_empty());
        assert!(muted_kinds(&conn).unwrap().is_empty());
    }

    #[test]
    fn unknown_stored_muted_kinds_are_dropped_on_read() {
        let conn = setup();
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES ('milestones.mutedKinds', ?1)",
            [r#"["watch_target","gone"]"#],
        )
        .unwrap();
        assert_eq!(
            muted_kinds(&conn).unwrap(),
            vec!["watch_target".to_string()]
        );
    }

    #[test]
    fn unreadable_muted_kinds_mute_nothing() {
        let conn = setup();
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES ('milestones.mutedKinds', 'not json')",
            [],
        )
        .unwrap();
        assert!(muted_kinds(&conn).unwrap().is_empty());
    }

    #[test]
    fn the_effective_notice_is_the_stored_value_else_50_days() {
        assert_eq!(effective_insurance_notice_days(None), Some(50));
        assert_eq!(effective_insurance_notice_days(Some(0)), None);
        assert_eq!(effective_insurance_notice_days(Some(60)), Some(60));
    }

    #[test]
    fn a_profile_without_its_own_notice_gets_the_50_day_default() {
        let conn = setup_without_profile();
        profile(&conn, Some("US"), None);
        policy(&conn, "p1", day(2020, 12, 24), None, "monthly", "300");
        let list = list_milestones(&conn, day(2026, 10, 20), None).unwrap();
        assert_eq!(kinds(&list), vec!["insurance_anniversary"]);
        assert_eq!(list[0].action_day, Some(day(2026, 12, 24) - 50 * DAY));
    }

    #[test]
    fn the_anniversary_reminder_follows_the_profile_notice() {
        let conn = setup_without_profile();
        policy(&conn, "p1", day(2020, 12, 24), None, "monthly", "300");
        let today = day(2026, 10, 20);
        let anniversaries = |conn: &Connection| {
            list_milestones(conn, today, None)
                .unwrap()
                .into_iter()
                .filter(|m| m.kind == "insurance_anniversary")
                .collect::<Vec<_>>()
        };
        // No profile row yet: nothing to remind about.
        assert!(anniversaries(&conn).is_empty());
        // Its own notice period sets the deadline.
        profile(&conn, Some("US"), Some(30));
        let list = anniversaries(&conn);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].action_day, Some(day(2026, 12, 24) - 30 * DAY));
        // 0 turns it off.
        profile(&conn, Some("CZ"), Some(0));
        assert!(anniversaries(&conn).is_empty());
    }

    #[test]
    fn without_a_notice_period_an_anniversary_snooze_is_capped_by_the_anniversary_itself() {
        let conn = setup_without_profile();
        profile(&conn, Some("US"), Some(0));
        let today = day(2026, 10, 5);
        let snooze = |due: i64| {
            let key = format!("insurance_anniversary:p1:{due}");
            set_milestone_state(&conn, &key, MILESTONE_STATE_SNOOZED, today).unwrap();
            snoozed_until(&conn, &key)
        };
        // The anniversary three days away is the last day that is shown.
        assert_eq!(snooze(today + 3 * DAY), today + 3 * DAY);
        // 45 days away: there is no notice deadline to cap the snooze (a 43-day one would be
        // two days ahead and cut it short), so it keeps the full week.
        assert_eq!(snooze(today + 45 * DAY), today + 7 * DAY);
    }

    /// A record-less account added on `created` and last edited on this device on `updated`.
    fn record_less_account(conn: &Connection, id: &str, created: i64, updated: i64) {
        conn.execute(
            "INSERT INTO bank_accounts (id, name, created_at, updated_at) VALUES (?1, ?1, ?2, ?3)",
            params![id, created, updated],
        )
        .unwrap();
    }

    fn state_of(conn: &Connection, key: &str) -> Option<(String, Option<i64>)> {
        conn.query_row(
            "SELECT state, until_day FROM milestone_states WHERE key = ?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .unwrap()
    }

    fn stale_items(conn: &Connection, today: i64) -> usize {
        list_milestones(conn, today, None)
            .unwrap()
            .iter()
            .filter(|m| m.kind == "balances_stale")
            .count()
    }

    #[test]
    fn a_stale_balances_item_hidden_under_the_old_rule_stays_hidden_and_reaches_the_other_device() {
        let today = day(2026, 12, 5);
        let created = day(2026, 6, 1);
        let mac = setup();
        record_less_account(&mac, "a", created, day(2026, 8, 1));
        // Hidden on the Mac before the fix, under the key the last edit gave it.
        let old_key = format!("balances_stale:{}", day(2026, 8, 1));
        set_milestone_state(&mac, &old_key, MILESTONE_STATE_DONE, day(2026, 9, 10)).unwrap();

        assert_eq!(stale_items(&mac, today), 0, "still hidden on the Mac");
        let new_key = format!("balances_stale:{created}");
        let carried = state_of(&mac, &new_key).expect("state moved to today's key");
        assert_eq!(carried, (MILESTONE_STATE_DONE.to_string(), None));

        // The phone holds the same synced rows and its own insert time; the carried state syncs.
        let phone = setup();
        record_less_account(&phone, "a", created, today - DAY);
        assert_eq!(stale_items(&phone, today), 1);
        phone
            .execute(
                "INSERT INTO milestone_states (key, state, until_day) VALUES (?1, ?2, NULL)",
                params![new_key, carried.0],
            )
            .unwrap();
        assert_eq!(stale_items(&phone, today), 0);
    }

    #[test]
    fn a_snooze_under_the_old_rule_carries_its_end_and_an_expired_one_is_not_carried() {
        let today = day(2026, 12, 5);
        let created = day(2026, 6, 1);
        let new_key = format!("balances_stale:{created}");
        let old_key = format!("balances_stale:{}", day(2026, 8, 1));

        let snoozed = setup();
        record_less_account(&snoozed, "a", created, day(2026, 8, 1));
        set_milestone_state(
            &snoozed,
            &old_key,
            MILESTONE_STATE_SNOOZED,
            today - 10 * DAY,
        )
        .unwrap();
        assert_eq!(stale_items(&snoozed, today), 0);
        assert_eq!(
            state_of(&snoozed, &new_key),
            Some((MILESTONE_STATE_SNOOZED.to_string(), Some(today + 20 * DAY)))
        );
        // The month runs out on the same day as it would have.
        assert_eq!(stale_items(&snoozed, today + 20 * DAY), 1);

        let expired = setup();
        record_less_account(&expired, "a", created, day(2026, 8, 1));
        set_milestone_state(
            &expired,
            &old_key,
            MILESTONE_STATE_SNOOZED,
            today - 40 * DAY,
        )
        .unwrap();
        assert_eq!(stale_items(&expired, today), 1);
        assert_eq!(state_of(&expired, &new_key), None);
    }

    #[test]
    fn a_state_on_today_s_key_wins_over_the_old_rule_s() {
        let today = day(2026, 12, 5);
        let created = day(2026, 6, 1);
        let conn = setup();
        record_less_account(&conn, "a", created, day(2026, 8, 1));
        let new_key = format!("balances_stale:{created}");
        let old_key = format!("balances_stale:{}", day(2026, 8, 1));
        set_milestone_state(&conn, &old_key, MILESTONE_STATE_DONE, today).unwrap();
        set_milestone_state(&conn, &new_key, MILESTONE_STATE_SNOOZED, today - 40 * DAY).unwrap();
        // The person's own (expired) snooze of today's item stands: it shows, nothing is copied.
        assert_eq!(stale_items(&conn, today), 1);
        assert_eq!(
            state_of(&conn, &new_key).map(|(s, _)| s),
            Some(MILESTONE_STATE_SNOOZED.to_string())
        );
    }
}
