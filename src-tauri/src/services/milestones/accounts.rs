//! Bank account milestones: a term account ending, a promotional rate ending, and one
//! reminder for balances nobody recorded for a month.

use rusqlite::Connection;

use super::{dated, milestone, DAY};
use crate::error::Result;
use crate::models::Milestone;
use crate::services::loan_amortization::day_floor;

const TERMINATION_LEAD_DAYS: i64 = 28;
const RATE_END_LEAD_DAYS: i64 = 14;
/// The phone's Údržba lists the stale accounts by this rule too (`src/mobile/lib/upkeep.ts`); a test
/// there pins its copy to this value.
const STALE_BALANCE_DAYS: i64 = 30;

struct AccountRow {
    id: String,
    name: String,
    termination: Option<i64>,
    rate_end: Option<i64>,
    excluded: bool,
    created_at: i64,
    updated_at: i64,
    balance_as_of: Option<i64>,
}

impl AccountRow {
    /// The day the balance dates from: the recorded one, else the day the account was added. Both
    /// columns travel with sync, so every device dates the account alike; `updated_at` stays on its
    /// device (a joined device holds its own insert time) and must not decide this.
    fn balance_day(&self) -> i64 {
        day_floor(self.balance_as_of.unwrap_or(self.created_at))
    }

    /// The rule before 2026-12: without a record, the last edit on this device.
    fn legacy_balance_day(&self) -> i64 {
        day_floor(self.balance_as_of.unwrap_or(self.updated_at))
    }

    fn closed_before(&self, today: i64) -> bool {
        self.termination.map(day_floor).is_some_and(|t| t < today)
    }
}

fn load(conn: &Connection) -> Result<Vec<AccountRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, termination_date, interest_rate_valid_until, exclude_from_balance,
                created_at, updated_at, balance_as_of
         FROM bank_accounts ORDER BY name",
    )?;
    let accounts = stmt
        .query_map([], |r| {
            Ok(AccountRow {
                id: r.get(0)?,
                name: r.get(1)?,
                termination: r.get(2)?,
                rate_end: r.get(3)?,
                excluded: r.get::<_, i32>(4)? != 0,
                created_at: r.get(5)?,
                updated_at: r.get(6)?,
                balance_as_of: r.get(7)?,
            })
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    Ok(accounts)
}

/// How many open accounts in the balance date from more than a month ago, and the oldest such
/// day; None when there are none.
fn stale(
    accounts: &[AccountRow],
    today: i64,
    day_of: fn(&AccountRow) -> i64,
) -> Option<(i64, i64)> {
    let days: Vec<i64> = accounts
        .iter()
        .filter(|a| !a.excluded && !a.closed_before(today))
        .map(day_of)
        .filter(|d| *d < today - STALE_BALANCE_DAYS * DAY)
        .collect();
    let oldest = days.iter().copied().min()?;
    Some((days.len() as i64, oldest))
}

fn stale_key(oldest_day: i64) -> String {
    format!("balances_stale:{oldest_day}")
}

/// The key the stale-balances item had under the pre-2026-12 rule on this device, when it
/// differs from today's key: a state hidden under it is carried over (`list_milestones`).
pub(super) fn legacy_stale_key(conn: &Connection, today: i64) -> Result<Option<String>> {
    let accounts = load(conn)?;
    let current = stale(&accounts, today, AccountRow::balance_day);
    let legacy = stale(&accounts, today, AccountRow::legacy_balance_day);
    Ok(match (current, legacy) {
        (Some((_, now)), Some((_, before))) if now != before => Some(stale_key(before)),
        _ => None,
    })
}

pub(super) fn build(conn: &Connection, today: i64) -> Result<Vec<Milestone>> {
    let accounts = load(conn)?;
    let mut out = Vec::new();
    for a in accounts.iter().filter(|a| !a.closed_before(today)) {
        let termination = a.termination.map(day_floor);
        if let Some(t) = termination {
            if let Some(m) = dated(
                "account_termination",
                &a.id,
                &a.name,
                t,
                t - TERMINATION_LEAD_DAYS * DAY,
                today,
            ) {
                out.push(m);
            }
        }
        if let Some(r) = a
            .rate_end
            .map(day_floor)
            .filter(|r| *r >= today && !termination.is_some_and(|t| t < *r))
        {
            if let Some(m) = dated(
                "savings_rate_end",
                &a.id,
                &a.name,
                r,
                r - RATE_END_LEAD_DAYS * DAY,
                today,
            ) {
                out.push(m);
            }
        }
    }
    if let Some((count, oldest_day)) = stale(&accounts, today, AccountRow::balance_day) {
        let mut m = milestone("balances_stale", stale_key(oldest_day), None, "");
        m.count = Some(count);
        m.since_day = Some(oldest_day);
        out.push(m);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::super::test_support::{day, setup};
    use super::super::STAGE_NOW;
    use super::*;
    use rusqlite::params;

    fn account(
        conn: &Connection,
        id: &str,
        termination: Option<i64>,
        rate_end: Option<i64>,
        exclude: bool,
        added: i64,
    ) {
        conn.execute(
            "INSERT INTO bank_accounts (id, name, termination_date, interest_rate_valid_until, exclude_from_balance, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![id, format!("Účet {id}"), termination, rate_end, exclude as i32, added],
        )
        .expect("account");
    }

    /// One device's copy of a synced account without a balance record: `created_at` travels,
    /// `updated_at` stays on the device (sync registry) and differs per device.
    fn synced_account(conn: &Connection, id: &str, created: i64, updated: i64, as_of: Option<i64>) {
        conn.execute(
            "INSERT INTO bank_accounts (id, name, created_at, updated_at, balance_as_of)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, format!("Účet {id}"), created, updated, as_of],
        )
        .expect("account");
    }

    #[test]
    fn two_devices_with_the_same_synced_rows_agree_on_stale_balances() {
        let today = day(2026, 12, 5);
        let created = day(2026, 6, 1);
        // The Mac edited the record-less account in August; the phone joined yesterday, so its
        // copy of the row was inserted (and `updated_at` set) then.
        let mac = setup();
        synced_account(&mac, "no-records", created, day(2026, 8, 1), None);
        synced_account(
            &mac,
            "recorded",
            created,
            day(2026, 10, 1),
            Some(day(2026, 10, 1)),
        );
        let phone = setup();
        synced_account(&phone, "no-records", created, today - DAY, None);
        synced_account(
            &phone,
            "recorded",
            created,
            today - DAY,
            Some(day(2026, 10, 1)),
        );

        let on_mac = build(&mac, today).unwrap();
        let on_phone = build(&phone, today).unwrap();
        assert_eq!(on_mac.len(), 1);
        assert_eq!(on_mac[0].key, on_phone[0].key);
        assert_eq!(on_mac[0].count, on_phone[0].count);
        // Without a balance record the account dates from the day it was added.
        assert_eq!(on_mac[0].count, Some(2));
        assert_eq!(on_mac[0].key, format!("balances_stale:{created}"));
    }

    #[test]
    fn termination_and_promo_rate_end_remind_ahead() {
        let conn = setup();
        let today = day(2026, 10, 5);
        account(&conn, "t", Some(day(2026, 10, 30)), None, false, today);
        account(&conn, "r", None, Some(day(2026, 10, 15)), false, today);
        let list = build(&conn, today).unwrap();
        let mut kinds: Vec<_> = list.iter().map(|m| m.kind.as_str()).collect();
        kinds.sort_unstable();
        assert_eq!(kinds, vec!["account_termination", "savings_rate_end"]);
        assert!(list.iter().all(|m| m.stage == STAGE_NOW));
    }

    #[test]
    fn stale_balances_are_one_item_without_excluded_or_terminated_accounts() {
        let conn = setup();
        let today = day(2026, 10, 5);
        account(&conn, "a", None, None, false, day(2026, 8, 1));
        account(&conn, "b", None, None, false, day(2026, 7, 1));
        account(&conn, "fresh", None, None, false, day(2026, 9, 20));
        account(&conn, "excluded", None, None, true, day(2026, 1, 1));
        account(
            &conn,
            "closed",
            Some(day(2026, 5, 1)),
            None,
            false,
            day(2026, 1, 1),
        );
        let list = build(&conn, today).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].kind, "balances_stale");
        assert_eq!(list[0].count, Some(2));
        assert_eq!(list[0].since_day, Some(day(2026, 7, 1)));
        assert_eq!(list[0].key, format!("balances_stale:{}", day(2026, 7, 1)));
    }

    #[test]
    fn a_fresh_balance_record_keeps_an_otherwise_old_account_out_of_stale() {
        let conn = setup();
        let today = day(2026, 8, 1);
        // Added two days ago, balance recorded a week ago: fresh
        account(&conn, "acc-old-edit", None, None, false, today - 2 * DAY);
        conn.execute(
            "UPDATE bank_accounts SET balance_as_of = ?1 WHERE id = 'acc-old-edit'",
            params![today - 7 * DAY],
        )
        .unwrap();
        // Added yesterday, but the balance dates from two months ago: stale
        account(&conn, "acc-stale", None, None, false, today - DAY);
        conn.execute(
            "UPDATE bank_accounts SET balance_as_of = ?1 WHERE id = 'acc-stale'",
            params![today - 60 * DAY],
        )
        .unwrap();
        let list = build(&conn, today).unwrap();
        let stale: Vec<_> = list.iter().filter(|m| m.kind == "balances_stale").collect();
        assert_eq!(stale.len(), 1);
        assert_eq!(stale[0].count, Some(1));
        assert_eq!(stale[0].since_day, Some(today - 60 * DAY));
    }
}
