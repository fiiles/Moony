//! Balance records from a statement's own balances (spec 2026-12-06 C4, ADR 0038).
//!
//! A statement that carries the balance after each line (a CSV balance column, stored per row in
//! `bank_transactions.row_balance`) states the balance at the end of every day it has lines. These
//! are written as balance records marked `statement` and tied to the import batch: the day's last
//! line in the statement's own order (`newest_first`, the rule the import's closing balance uses),
//! only when the file's days run in that order (`days_in_order`), never computed from movements,
//! never interpolated, never over a hand-entered record, and a day a statement already holds with
//! the same balance is left alone. The closing balance of the first checkbox goes through the same
//! write; undoing the import removes the records it wrote that are still marked `statement`, but
//! never the account's last one (`remove_batch_records`).

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, Result};
use crate::models::bank_accounts::{InsertStatementBalances, StatementBalancesOutcome};
use crate::services::bank_accounts::{
    balance_record_id, ensure_balance_anchor, get_account_by_id, refresh_balance_columns,
};

/// One statement line as the closing-balance rule reads it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StatementLine {
    /// Position in the file (the CSV line, or the stored `import_line`).
    pub line: i64,
    /// UTC day start of the booking date.
    pub day: i64,
    /// Signed amount; `None` when it could not be read.
    pub amount: Option<f64>,
    /// Balance after the line; `None` when the file gave none.
    pub balance: Option<f64>,
}

/// Whether the lines (in file order) list the newest first. Statements come oldest-first
/// (Revolut) or newest-first (most Czech banks): over several days the first line's day after the
/// last line's decides; on one day a single line reads as oldest-first and several need the
/// running balance to prove an order (`None` when it proves neither).
pub fn newest_first(lines: &[StatementLine]) -> Option<bool> {
    let (first, last) = (lines.first()?, lines.last()?);
    if first.day != last.day {
        return Some(first.day > last.day);
    }
    if lines.len() == 1 {
        return Some(false);
    }
    balance_chain_newest_first(lines)
}

/// `Some(false)` when each balance is the previous one plus the line's amount, `Some(true)` when
/// it is the next one plus the line's amount, `None` when the balances prove neither.
fn balance_chain_newest_first(lines: &[StatementLine]) -> Option<bool> {
    let mut values = Vec::with_capacity(lines.len());
    for line in lines {
        values.push((line.amount?, line.balance?));
    }
    let close = balances_close;
    let oldest_first = values.windows(2).all(|w| close(w[1].1, w[0].1 + w[1].0));
    let newest_first = values.windows(2).all(|w| close(w[0].1, w[1].1 + w[0].0));
    match (oldest_first, newest_first) {
        (true, _) => Some(false),
        (false, true) => Some(true),
        (false, false) => None,
    }
}

/// Index of the line that closes `day`: its first line in a newest-first statement, its last
/// otherwise; `None` when the day has no line.
pub fn closing_line_of_day(lines: &[StatementLine], day: i64, newest_first: bool) -> Option<usize> {
    let mut of_day = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| l.day == day)
        .map(|(i, _)| i);
    if newest_first {
        of_day.next()
    } else {
        of_day.next_back()
    }
}

/// Whether the lines' days run one way in the detected order (several lines on one day are
/// fine). A file whose date column is not the posting date can list a day after a later one; the
/// balance after "a day's last line" is then not that day's balance, and no day is written.
pub fn days_in_order(lines: &[StatementLine], newest_first: bool) -> bool {
    lines.windows(2).all(|w| {
        if newest_first {
            w[0].day >= w[1].day
        } else {
            w[0].day <= w[1].day
        }
    })
}

/// One record the write would put down.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedRecord {
    pub as_of: i64,
    pub amount: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct StatementBalancePlan {
    /// Oldest first; days a hand-entered record holds are left out.
    pub records: Vec<PlannedRecord>,
    pub kept_manual: usize,
    /// The closing balance's own day is held by a hand-entered record.
    pub closing_kept: bool,
    /// Days of the history left out as not proven: the next stored line does not chain to the
    /// day's closing line, no stored line follows the day (the closing's own day excepted), or
    /// the file's days are out of order (then every day but the closing's own).
    pub skipped_unproven: usize,
}

/// The balance chain, as a check only: the line after the day's closing line in time order must
/// state the closing balance plus its own amount. A line the import did not store (a duplicate
/// matched to a row of another date, a repeated bank ID, an error or filtered line) that moved
/// the balance after the closing line breaks it, and the day is then not proven to end there.
fn chains_to_next(lines: &[StatementLine], closing: usize, newest_first: bool) -> Option<bool> {
    let next = if newest_first {
        closing.checked_sub(1)
    } else {
        Some(closing + 1).filter(|i| *i < lines.len())
    };
    let Some(next) = next.and_then(|i| lines.get(i)) else {
        // Nothing follows: not proven (the caller exempts the closing's own day)
        return None;
    };
    let (Some(closing_balance), Some(amount), Some(balance)) =
        (lines[closing].balance, next.amount, next.balance)
    else {
        return Some(false);
    };
    Some(balances_close(balance, closing_balance + amount))
}

fn balances_close(a: f64, b: f64) -> bool {
    (a - b).abs() < 0.005
}

fn same_amount(a: &str, b: &str) -> bool {
    match (a.trim().parse::<f64>(), b.trim().parse::<f64>()) {
        (Ok(a), Ok(b)) => balances_close(a, b),
        _ => false,
    }
}

/// A stored row of the batch, in file order.
struct StoredLine {
    line: StatementLine,
    balance_text: Option<String>,
    currency: String,
}

fn stored_lines(conn: &Connection, account_id: &str, batch_id: &str) -> Result<Vec<StoredLine>> {
    let mut stmt = conn.prepare(
        "SELECT import_line, booking_date, tx_type, amount, currency, row_balance
         FROM bank_transactions
         WHERE import_batch_id = ?1 AND bank_account_id = ?2 AND import_line IS NOT NULL
         ORDER BY import_line",
    )?;
    let rows = stmt.query_map(params![batch_id, account_id], |r| {
        let tx_type: String = r.get(2)?;
        let amount: String = r.get(3)?;
        let balance_text: Option<String> = r.get(5)?;
        let magnitude = amount.parse::<f64>().ok().map(f64::abs);
        let signed = magnitude.map(|a| {
            if tx_type.eq_ignore_ascii_case("debit") {
                -a
            } else {
                a
            }
        });
        Ok(StoredLine {
            line: StatementLine {
                line: r.get(0)?,
                day: r.get(1)?,
                amount: signed,
                balance: balance_text.as_deref().and_then(|b| b.parse::<f64>().ok()),
            },
            balance_text,
            currency: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
}

/// Whether the account has a transaction on `day` that this batch did not write (a duplicate it
/// skipped, a promoted pending payment, a payment entered by hand): the batch's rows are then not
/// the whole day, and its last stored line need not be the day's last.
fn day_has_other_rows(
    conn: &Connection,
    account_id: &str,
    batch_id: &str,
    day: i64,
) -> Result<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM bank_transactions
           WHERE bank_account_id = ?1 AND booking_date = ?2
             AND (import_batch_id IS NULL OR import_batch_id <> ?3))",
        params![account_id, day, batch_id],
        |r| r.get(0),
    )?)
}

/// The balance after each day of the batch's stored rows, oldest first, and how many days the
/// balance-chain check left out.
fn daily_records(
    conn: &Connection,
    account_id: &str,
    batch_id: &str,
    account_currency: &str,
    last_day: i64,
    closing_day: Option<i64>,
) -> Result<(Vec<PlannedRecord>, usize)> {
    let stored = stored_lines(conn, account_id, batch_id)?;
    let lines: Vec<StatementLine> = stored.iter().map(|s| s.line).collect();
    let Some(order) = newest_first(&lines) else {
        return Ok((Vec::new(), 0));
    };
    let in_order = days_in_order(&lines, order);
    let days: BTreeSet<i64> = lines.iter().map(|l| l.day).collect();
    let mut out = Vec::new();
    let mut skipped_unproven = 0;
    for day in days {
        // The closing balance writes its own day (and wins there): nothing to prove or count
        if day > last_day
            || Some(day) == closing_day
            || day_has_other_rows(conn, account_id, batch_id, day)?
        {
            continue;
        }
        // Days out of order: the balance follows posting order, so no line closes a day
        if !in_order {
            skipped_unproven += 1;
            continue;
        }
        let Some(index) = closing_line_of_day(&lines, day, order) else {
            continue;
        };
        let Some(closing) = stored.get(index) else {
            continue;
        };
        let (Some(text), Some(_)) = (&closing.balance_text, closing.line.balance) else {
            continue;
        };
        if !closing.currency.eq_ignore_ascii_case(account_currency) {
            continue;
        }
        // No stored line after the day proves nothing: lines that were not stored (duplicates,
        // zero lines, a closing dated later) may follow it. Only the closing's own day is exempt
        if chains_to_next(&lines, index, order) != Some(true) {
            skipped_unproven += 1;
            continue;
        }
        out.push(PlannedRecord {
            as_of: day,
            amount: text.clone(),
        });
    }
    Ok((out, skipped_unproven))
}

/// What `record_statement_balances` would write: the history's days (when asked), then the
/// closing balance on its day (it wins there), without the days a hand-entered record holds.
pub fn plan_statement_balances(
    conn: &Connection,
    account_id: &str,
    data: &InsertStatementBalances,
    today: i64,
) -> Result<StatementBalancePlan> {
    let account = get_account_by_id(conn, account_id)?;
    let mut by_day: BTreeMap<i64, String> = BTreeMap::new();
    let mut plan = StatementBalancePlan::default();
    if data.history {
        // No day after today and none after the closing's own day
        let last_day = data.closing.as_ref().map_or(today, |c| c.as_of.min(today));
        let (records, skipped) = daily_records(
            conn,
            account_id,
            &data.batch_id,
            &account.currency,
            last_day,
            data.closing.as_ref().map(|c| c.as_of),
        )?;
        plan.skipped_unproven = skipped;
        for record in records {
            by_day.insert(record.as_of, record.amount);
        }
    }
    if let Some(closing) = &data.closing {
        by_day.insert(closing.as_of, closing.amount.clone());
    }
    for (as_of, amount) in by_day {
        let existing: Option<(String, String, String)> = conn
            .query_row(
                "SELECT source, amount, currency FROM bank_balance_records
                 WHERE bank_account_id = ?1 AND as_of = ?2",
                params![account_id, as_of],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        match existing {
            Some((source, _, _)) if source != "statement" => {
                plan.kept_manual += 1;
                plan.closing_kept |= data.closing.as_ref().is_some_and(|c| c.as_of == as_of);
            }
            // A statement already states this balance for the day (the same statement imported
            // again): left alone, so the day stays tied to the import that wrote it
            Some((_, held, currency))
                if currency.eq_ignore_ascii_case(&account.currency)
                    && same_amount(&held, &amount) => {}
            _ => plan.records.push(PlannedRecord { as_of, amount }),
        }
    }
    Ok(plan)
}

/// Write the planned records in one transaction and mirror the newest record into the account.
pub fn record_statement_balances(
    conn: &Connection,
    account_id: &str,
    data: &InsertStatementBalances,
    today: i64,
) -> Result<StatementBalancesOutcome> {
    data.validate()?;
    let tx = conn.unchecked_transaction()?;
    let account = get_account_by_id(&tx, account_id)?;
    let belongs: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM csv_import_batches WHERE id = ?1 AND bank_account_id = ?2)",
        params![data.batch_id, account_id],
        |r| r.get(0),
    )?;
    if !belongs {
        return Err(AppError::Validation(
            "validation.balanceBatchMismatch".into(),
        ));
    }
    if let Some(closing) = &data.closing {
        if !account.currency.eq_ignore_ascii_case(&closing.currency) {
            return Err(AppError::Validation(
                "validation.balanceCurrencyMismatch".into(),
            ));
        }
        ensure_balance_anchor(&tx, &account, closing.confirm_unknown_as_of)?;
    }
    let plan = plan_statement_balances(&tx, account_id, data, today)?;
    for record in &plan.records {
        // Same natural id and same-day upsert as a single record (§7.3 U1); the WHERE keeps a
        // hand-entered record even if one appeared between the plan and the write
        tx.execute(
            "INSERT INTO bank_balance_records
                (id, bank_account_id, amount, currency, as_of, source, source_batch_id, recorded_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'statement', ?6, unixepoch())
             ON CONFLICT(bank_account_id, as_of) DO UPDATE SET
                amount = excluded.amount, currency = excluded.currency, source = 'statement',
                source_batch_id = excluded.source_batch_id, recorded_at = unixepoch()
             WHERE bank_balance_records.source = 'statement'",
            params![
                balance_record_id(account_id, record.as_of),
                account_id,
                record.amount,
                account.currency,
                record.as_of,
                data.batch_id,
            ],
        )?;
    }
    if !plan.records.is_empty() {
        // Nothing written: leave the account row (and its sync state) alone
        refresh_balance_columns(&tx, account_id)?;
    }
    let account = get_account_by_id(&tx, account_id)?;
    tx.commit()?;
    Ok(StatementBalancesOutcome {
        account,
        written: plan.records.len(),
        kept_manual: plan.kept_manual,
        closing_kept: plan.closing_kept,
        skipped_unproven: plan.skipped_unproven,
        first_day: plan.records.first().map(|r| r.as_of),
    })
}

/// What undoing an import removed besides its transactions.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemovedStatementRecords {
    pub account_id: String,
    /// The earliest removed day: the history is rebuilt from it.
    pub earliest_day: i64,
    pub count: usize,
}

/// Delete the batch's records that are still marked `statement` (a record the person edited is
/// `manual` now and stays) and mirror the newest remaining record into the account. Runs before
/// the batch row goes: its `ON DELETE SET NULL` would otherwise cut the link first.
///
/// An account that had records is never left with none: when the batch's records are all it
/// has, the newest of them stays, untied from the batch, and the current balance stays with it
/// (ADR 0038, undo). `None` when nothing was removed.
pub fn remove_batch_records(
    conn: &Connection,
    batch_id: &str,
) -> Result<Option<RemovedStatementRecords>> {
    let found: Option<(String, i64)> = conn
        .query_row(
            "SELECT bank_account_id, MAX(as_of) FROM bank_balance_records
             WHERE source_batch_id = ?1 AND source = 'statement' GROUP BY bank_account_id",
            [batch_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((account_id, newest_day)) = found else {
        return Ok(None);
    };
    let others: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM bank_balance_records WHERE bank_account_id = ?1
           AND NOT (source_batch_id IS ?2 AND source = 'statement'))",
        params![account_id, batch_id],
        |r| r.get(0),
    )?;
    if !others {
        conn.execute(
            "UPDATE bank_balance_records SET source_batch_id = NULL
             WHERE bank_account_id = ?1 AND as_of = ?2",
            params![account_id, newest_day],
        )?;
    }
    let earliest_day: Option<i64> = conn.query_row(
        "SELECT MIN(as_of) FROM bank_balance_records WHERE source_batch_id = ?1 AND source = 'statement'",
        [batch_id],
        |r| r.get(0),
    )?;
    let Some(earliest_day) = earliest_day else {
        return Ok(None);
    };
    let count = conn.execute(
        "DELETE FROM bank_balance_records WHERE source_batch_id = ?1 AND source = 'statement'",
        [batch_id],
    )?;
    refresh_balance_columns(conn, &account_id)?;
    Ok(Some(RemovedStatementRecords {
        account_id,
        earliest_day,
        count,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::bank_accounts::{InsertBalanceRecord, StatementClosingBalance};
    use crate::services::bank_accounts::record_balance;
    use crate::services::csv_import::{
        self, test_support::setup_import_db, CsvImportConfig, CsvImportResult,
    };
    use rusqlite::Connection;

    const DAY: i64 = 86_400;
    const D1: i64 = 1_764_547_200; // 2025-12-01
    const TODAY: i64 = 1_796_515_200; // 2026-12-06

    const OLDEST_FIRST: &str = "Date,Amount,Balance,Note\n\
        2025-12-01,-100,900,Albert\n2025-12-01,-50,850,Lidl\n\
        2025-12-03,2000,2850,Mzda\n2025-12-04,-30,2820,Kava\n";
    const NEWEST_FIRST: &str = "Date,Amount,Balance,Note\n\
        2025-12-04,-30,2820,Kava\n2025-12-03,2000,2850,Mzda\n\
        2025-12-01,-50,850,Lidl\n2025-12-01,-100,900,Albert\n";

    fn config() -> CsvImportConfig {
        CsvImportConfig {
            delimiter: ",".into(),
            date_column: "Date".into(),
            date_format: "%Y-%m-%d".into(),
            amount_column: Some("Amount".into()),
            balance_column: Some("Balance".into()),
            description_columns: Some(vec!["Note".into()]),
            ..Default::default()
        }
    }

    fn import(conn: &mut Connection, content: &str) -> CsvImportResult {
        csv_import::import_transactions(conn, "acc-1", "statement.csv", content, &config(), None)
            .expect("import")
    }

    fn input(result: &CsvImportResult, history: bool) -> InsertStatementBalances {
        let closing = result.statement_balance.as_ref().expect("closing balance");
        InsertStatementBalances {
            batch_id: closing.batch_id.clone(),
            closing: Some(StatementClosingBalance {
                amount: closing.amount.clone(),
                currency: closing.currency.clone(),
                as_of: closing.as_of,
                confirm_unknown_as_of: false,
            }),
            history,
        }
    }

    /// (day, amount, source) of acc-1's records, oldest first.
    fn records(conn: &Connection) -> Vec<(i64, String, String)> {
        let mut stmt = conn
            .prepare("SELECT as_of, amount, source FROM bank_balance_records WHERE bank_account_id = 'acc-1' ORDER BY as_of")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap()
    }

    fn manual(conn: &Connection, as_of: i64, amount: &str) {
        let data = InsertBalanceRecord {
            amount: amount.into(),
            currency: "CZK".into(),
            as_of,
            confirm_unknown_as_of: false,
            source_batch_id: None,
        };
        record_balance(conn, "acc-1", &data).expect("manual record");
    }

    fn line(line: i64, day: i64, amount: f64, balance: f64) -> StatementLine {
        StatementLine {
            line,
            day,
            amount: Some(amount),
            balance: Some(balance),
        }
    }

    fn st(day: i64, amount: &str) -> (i64, String, String) {
        (day, amount.to_string(), "statement".to_string())
    }

    #[test]
    fn the_order_comes_from_the_dates_then_from_the_balance_chain() {
        assert_eq!(
            newest_first(&[line(1, D1, -1.0, 99.0), line(2, D1 + DAY, -1.0, 98.0)]),
            Some(false)
        );
        assert_eq!(
            newest_first(&[line(1, D1 + DAY, -1.0, 98.0), line(2, D1, -1.0, 99.0)]),
            Some(true)
        );
        assert_eq!(newest_first(&[line(1, D1, -1.0, 99.0)]), Some(false));
        // One day: only the running balance tells the order
        assert_eq!(
            newest_first(&[line(1, D1, -1.0, 99.0), line(2, D1, -2.0, 97.0)]),
            Some(false)
        );
        assert_eq!(
            newest_first(&[line(1, D1, -2.0, 97.0), line(2, D1, -1.0, 99.0)]),
            Some(true)
        );
        assert_eq!(
            newest_first(&[line(1, D1, -1.0, 50.0), line(2, D1, -2.0, 10.0)]),
            None
        );
        assert_eq!(newest_first(&[]), None);
        let lines = [
            line(1, D1, -1.0, 9.0),
            line(2, D1, -1.0, 8.0),
            line(3, D1 + DAY, -1.0, 7.0),
        ];
        assert_eq!(closing_line_of_day(&lines, D1, false), Some(1));
        assert_eq!(closing_line_of_day(&lines, D1, true), Some(0));
        assert_eq!(closing_line_of_day(&lines, D1 + 5 * DAY, false), None);
    }

    #[test]
    fn history_writes_each_days_last_balance_in_an_oldest_first_file() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        // 2 December has no rows: no record
        assert_eq!(
            records(&conn),
            vec![
                st(D1, "850"),
                st(D1 + 2 * DAY, "2850"),
                st(D1 + 3 * DAY, "2820")
            ]
        );
        assert_eq!(
            (outcome.written, outcome.kept_manual, outcome.first_day),
            (3, 0, Some(D1))
        );
        assert_eq!(outcome.account.balance, "2820");
        let batch: Option<String> = conn
            .query_row(
                "SELECT DISTINCT source_batch_id FROM bank_balance_records",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(
            batch.as_deref(),
            Some(result.statement_balance.unwrap().batch_id.as_str())
        );
    }

    #[test]
    fn history_follows_a_newest_first_file() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, NEWEST_FIRST);
        record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        assert_eq!(
            records(&conn),
            vec![
                st(D1, "850"),
                st(D1 + 2 * DAY, "2850"),
                st(D1 + 3 * DAY, "2820")
            ]
        );
    }

    #[test]
    fn the_closing_alone_writes_one_record() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&result, false), TODAY).unwrap();
        assert_eq!(records(&conn), vec![st(D1 + 3 * DAY, "2820")]);
        assert_eq!(outcome.first_day, Some(D1 + 3 * DAY));
    }

    #[test]
    fn a_hand_entered_record_is_never_replaced_and_keeps_the_current_balance() {
        let mut conn = setup_import_db();
        manual(&conn, D1 + 2 * DAY, "3000");
        manual(&conn, TODAY - 5 * DAY, "5000");
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        assert_eq!(
            records(&conn),
            vec![
                st(D1, "850"),
                (D1 + 2 * DAY, "3000".into(), "manual".into()),
                st(D1 + 3 * DAY, "2820"),
                (TODAY - 5 * DAY, "5000".into(), "manual".into()),
            ]
        );
        assert_eq!((outcome.written, outcome.kept_manual), (2, 1));
        assert_eq!(outcome.account.balance, "5000");
    }

    #[test]
    fn an_earlier_statements_record_of_the_same_day_is_replaced() {
        let mut conn = setup_import_db();
        conn.execute_batch(
            "INSERT INTO csv_import_batches (id, bank_account_id, file_name) VALUES ('old', 'acc-1', 'old.xml');
             INSERT INTO bank_balance_records (id, bank_account_id, amount, currency, as_of, source, source_batch_id)
               VALUES ('r-old', 'acc-1', '2700', 'CZK', 1764720000, 'statement', 'old');",
        )
        .unwrap();
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        assert_eq!(records(&conn)[1], st(D1 + 2 * DAY, "2850"));
        assert_eq!(outcome.kept_manual, 0);
        let batch: Option<String> = conn
            .query_row(
                "SELECT source_batch_id FROM bank_balance_records WHERE as_of = ?1",
                [D1 + 2 * DAY],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(
            batch.as_deref(),
            Some(result.statement_balance.unwrap().batch_id.as_str())
        );
    }

    #[test]
    fn a_day_that_holds_rows_of_another_import_is_left_alone() {
        let mut conn = setup_import_db();
        let first = import(&mut conn, OLDEST_FIRST);
        record_statement_balances(&conn, "acc-1", &input(&first, true), TODAY).unwrap();
        // 4 December: "Kava" is a duplicate of the first file (skipped, not in this batch), so the
        // second file's rows do not show that day whole
        let second = import(
            &mut conn,
            "Date,Amount,Balance,Note\n2025-12-04,-30,2820,Kava\n2025-12-04,-20,2800,Pekarna\n2025-12-05,-10,2790,Trafika\n",
        );
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&second, true), TODAY).unwrap();
        let all = records(&conn);
        assert_eq!(
            all[2],
            st(D1 + 3 * DAY, "2820"),
            "the first import's 4 December stays"
        );
        assert_eq!(all[3], st(D1 + 4 * DAY, "2790"));
        assert_eq!(outcome.written, 1);
    }

    #[test]
    fn a_day_whose_closing_line_has_no_balance_or_another_currency_is_skipped() {
        let mut conn = setup_import_db();
        let result = import(
            &mut conn,
            "Date,Amount,Balance,Note\n2025-12-01,-100,900,A\n2025-12-01,-50,,B\n2025-12-02,-10,840,C\n2025-12-03,-10,830,D\n",
        );
        conn.execute(
            "UPDATE bank_transactions SET currency = 'EUR' WHERE description = 'D'",
            [],
        )
        .unwrap();
        let data = InsertStatementBalances {
            closing: None,
            ..input(&result, true)
        };
        let plan = plan_statement_balances(&conn, "acc-1", &data, TODAY).unwrap();
        assert_eq!(
            plan.records,
            vec![PlannedRecord {
                as_of: D1 + DAY,
                amount: "840".into()
            }]
        );
    }

    #[test]
    fn no_day_after_today_is_planned() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let data = InsertStatementBalances {
            closing: None,
            ..input(&result, true)
        };
        let plan = plan_statement_balances(&conn, "acc-1", &data, D1 + 2 * DAY).unwrap();
        assert_eq!(
            plan.records.iter().map(|r| r.as_of).collect::<Vec<_>>(),
            vec![D1, D1 + 2 * DAY]
        );
    }

    #[test]
    fn a_foreign_batch_or_a_history_without_closing_writes_nothing() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let history_only = InsertStatementBalances {
            closing: None,
            ..input(&result, true)
        };
        assert!(matches!(
            record_statement_balances(&conn, "acc-1", &history_only, TODAY),
            Err(AppError::Validation(k)) if k == "validation.statementHistoryNeedsClosing"
        ));
        // The batch belongs to acc-1, not to the euro account
        assert!(matches!(
            record_statement_balances(&conn, "acc-eur", &input(&result, true), TODAY),
            Err(AppError::Validation(k)) if k == "validation.balanceBatchMismatch"
        ));
        assert!(records(&conn).is_empty());
    }

    #[test]
    fn undo_removes_exactly_the_imports_records_and_refreshes_the_balance() {
        let mut conn = setup_import_db();
        manual(&conn, D1 - 10 * DAY, "700");
        let result = import(&mut conn, OLDEST_FIRST);
        let batch = result.statement_balance.as_ref().unwrap().batch_id.clone();
        record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        let undo = csv_import::undo_import_batch(&conn, &batch).unwrap();
        assert_eq!(undo.transactions, 4);
        let removed = undo.records.expect("records removed");
        assert_eq!(
            (
                removed.account_id.as_str(),
                removed.earliest_day,
                removed.count
            ),
            ("acc-1", D1, 3)
        );
        assert_eq!(
            records(&conn),
            vec![(D1 - 10 * DAY, "700".into(), "manual".into())]
        );
        let balance: (String, Option<i64>) = conn
            .query_row(
                "SELECT balance, balance_as_of FROM bank_accounts WHERE id = 'acc-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(balance, ("700".into(), Some(D1 - 10 * DAY)));
    }

    #[test]
    fn an_edited_record_survives_the_undo() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let batch = result.statement_balance.as_ref().unwrap().batch_id.clone();
        record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        // Editing a record is recording its day again by hand: it becomes hand-entered
        manual(&conn, D1 + 2 * DAY, "2900");
        let undo = csv_import::undo_import_batch(&conn, &batch).unwrap();
        assert_eq!(undo.records.map(|r| r.count), Some(2));
        assert_eq!(
            records(&conn),
            vec![(D1 + 2 * DAY, "2900".into(), "manual".into())]
        );
    }

    #[test]
    fn undo_of_an_import_without_records_removes_only_its_rows() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let batch = result.statement_balance.as_ref().unwrap().batch_id.clone();
        let undo = csv_import::undo_import_batch(&conn, &batch).unwrap();
        assert_eq!((undo.transactions, undo.records.is_none()), (4, true));
        assert_eq!(
            csv_import::delete_import_batch(&conn, &batch).ok(),
            None,
            "gone"
        );
    }

    fn import_with_ids(conn: &mut Connection, content: &str) -> CsvImportResult {
        let config = CsvImportConfig {
            transaction_id_column: Some("Id".into()),
            ..config()
        };
        csv_import::import_transactions(conn, "acc-1", "statement.csv", content, &config, None)
            .expect("import")
    }

    fn history_input(result: &CsvImportResult) -> InsertStatementBalances {
        input(result, true)
    }

    #[test]
    fn a_duplicate_of_another_date_at_the_end_of_a_day_leaves_that_day_out() {
        let mut conn = setup_import_db();
        import_with_ids(
            &mut conn,
            "Date,Amount,Balance,Note,Id\n2025-12-01,-100,900,A,t1\n",
        );
        // t1 again on 3 December: skipped as the same bank ID, though booked on another date
        let second = import_with_ids(
            &mut conn,
            "Date,Amount,Balance,Note,Id\n2025-12-02,-50,850,B,t2\n2025-12-03,-20,830,C,t3\n\
             2025-12-03,-10,820,D,t1\n2025-12-04,-5,815,E,t5\n",
        );
        let outcome =
            record_statement_balances(&conn, "acc-1", &history_input(&second), TODAY).unwrap();
        assert_eq!(
            records(&conn),
            vec![st(D1 + DAY, "850"), st(D1 + 3 * DAY, "815")]
        );
        assert_eq!((outcome.written, outcome.skipped_unproven), (2, 1));
    }

    #[test]
    fn an_error_line_at_the_end_of_a_day_leaves_that_day_out_in_either_order() {
        for content in [
            "Date,Amount,Balance,Note\n2025-12-01,-100,900,A\n2025-12-02,-50,850,B\n\
             2025-12-02,abc,800,C\n2025-12-03,-10,790,D\n",
            "Date,Amount,Balance,Note\n2025-12-03,-10,790,D\n2025-12-02,abc,800,C\n\
             2025-12-02,-50,850,B\n2025-12-01,-100,900,A\n",
        ] {
            let mut conn = setup_import_db();
            let result = import(&mut conn, content);
            let outcome =
                record_statement_balances(&conn, "acc-1", &history_input(&result), TODAY).unwrap();
            assert_eq!(
                records(&conn),
                vec![st(D1, "900"), st(D1 + 2 * DAY, "790")],
                "{content}"
            );
            assert_eq!(outcome.skipped_unproven, 1);
        }
    }

    #[test]
    fn zero_lines_and_gaps_do_not_break_the_chain() {
        let mut conn = setup_import_db();
        let result = import(
            &mut conn,
            "Date,Amount,Balance,Note\n2025-12-01,-100,900,A\n2025-12-02,0,900,Z\n\
             2025-12-09,-10,890,B\n",
        );
        let outcome =
            record_statement_balances(&conn, "acc-1", &history_input(&result), TODAY).unwrap();
        assert_eq!(records(&conn), vec![st(D1, "900"), st(D1 + 8 * DAY, "890")]);
        assert_eq!(outcome.skipped_unproven, 0);
    }

    #[test]
    fn history_stops_at_an_earlier_closing_day() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let mut data = input(&result, true);
        data.closing = Some(StatementClosingBalance {
            amount: "2850".into(),
            as_of: D1 + 2 * DAY,
            ..data.closing.unwrap()
        });
        record_statement_balances(&conn, "acc-1", &data, TODAY).unwrap();
        assert_eq!(
            records(&conn),
            vec![st(D1, "850"), st(D1 + 2 * DAY, "2850")]
        );
    }

    #[test]
    fn a_hand_entered_record_on_the_closing_day_keeps_it_and_the_account_alone() {
        let mut conn = setup_import_db();
        manual(&conn, D1 + 3 * DAY, "3000");
        conn.execute("UPDATE bank_accounts SET updated_at = 5", [])
            .unwrap();
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&result, false), TODAY).unwrap();
        assert_eq!(
            records(&conn),
            vec![(D1 + 3 * DAY, "3000".into(), "manual".into())]
        );
        assert_eq!(
            (outcome.written, outcome.kept_manual, outcome.closing_kept),
            (0, 1, true)
        );
        assert_eq!(outcome.first_day, None);
        assert_eq!(outcome.account.balance, "3000");
        let updated: i64 = conn
            .query_row(
                "SELECT updated_at FROM bank_accounts WHERE id = 'acc-1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(updated, 5, "nothing written, the account row is untouched");
    }

    #[test]
    fn a_hand_entered_transaction_on_a_day_leaves_that_day_out() {
        let mut conn = setup_import_db();
        conn.execute(
            "INSERT INTO bank_transactions (id, bank_account_id, tx_type, amount, currency, booking_date)
             VALUES ('hand', 'acc-1', 'debit', '12', 'CZK', ?1)",
            [D1 + 2 * DAY],
        )
        .unwrap();
        let result = import(&mut conn, OLDEST_FIRST);
        record_statement_balances(&conn, "acc-1", &history_input(&result), TODAY).unwrap();
        assert_eq!(
            records(&conn),
            vec![st(D1, "850"), st(D1 + 3 * DAY, "2820")]
        );
    }

    #[test]
    fn a_day_followed_only_by_unstored_days_is_not_written_without_proof() {
        let mut conn = setup_import_db();
        import_with_ids(
            &mut conn,
            "Date,Amount,Balance,Note,Id\n2025-12-04,-5,815,E,t5\n2025-12-04,-6,809,F,t6\n",
        );
        // 3 December: a stored line, then an unstored one (error) moving the balance; 4 December
        // holds only duplicates of the earlier import
        let second = import_with_ids(
            &mut conn,
            "Date,Amount,Balance,Note,Id\n2025-12-02,-50,850,B,t2\n2025-12-03,-20,830,C,t3\n\
             2025-12-03,abc,820,D,t4\n2025-12-04,-5,815,E,t5\n2025-12-04,-6,809,F,t6\n",
        );
        let data = InsertStatementBalances {
            closing: None,
            ..history_input(&second)
        };
        let plan = plan_statement_balances(&conn, "acc-1", &data, TODAY).unwrap();
        assert_eq!(
            plan.records,
            vec![PlannedRecord {
                as_of: D1 + DAY,
                amount: "850".into()
            }]
        );
        assert_eq!(plan.skipped_unproven, 1);
    }

    #[test]
    fn a_closing_dated_after_the_last_row_skips_that_day_and_writes_on_its_own_date() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let mut data = input(&result, true);
        data.closing = Some(StatementClosingBalance {
            amount: "2800".into(),
            as_of: D1 + 6 * DAY,
            ..data.closing.unwrap()
        });
        let outcome = record_statement_balances(&conn, "acc-1", &data, TODAY).unwrap();
        assert_eq!(
            records(&conn),
            vec![
                st(D1, "850"),
                st(D1 + 2 * DAY, "2850"),
                st(D1 + 6 * DAY, "2800")
            ]
        );
        assert_eq!(
            outcome.skipped_unproven, 1,
            "4 December has no later line to prove it"
        );
    }

    #[test]
    fn the_closing_day_is_not_counted_as_skipped() {
        // The closing is on the last row's day, which has no line after it: counted, it would
        // read as one skipped day
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        assert_eq!(
            result.statement_balance.as_ref().map(|c| c.as_of),
            Some(D1 + 3 * DAY)
        );
        assert_eq!((outcome.written, outcome.skipped_unproven), (3, 0));
    }

    #[test]
    fn a_day_with_no_line_after_it_is_skipped_in_a_newest_first_file() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, NEWEST_FIRST);
        let mut data = input(&result, true);
        data.closing = Some(StatementClosingBalance {
            amount: "2800".into(),
            as_of: D1 + 6 * DAY,
            ..data.closing.unwrap()
        });
        let outcome = record_statement_balances(&conn, "acc-1", &data, TODAY).unwrap();
        assert_eq!(
            records(&conn),
            vec![
                st(D1, "850"),
                st(D1 + 2 * DAY, "2850"),
                st(D1 + 6 * DAY, "2800")
            ]
        );
        assert_eq!(
            outcome.skipped_unproven, 1,
            "4 December, the file's first line, has no later line to prove it"
        );
    }

    /// Oldest first by position, but the date column is a transaction date: 3 December is posted
    /// before 2 December, so the balance after "a day's last line" is not that day's balance.
    const OUT_OF_ORDER: &str = "Date,Amount,Balance,Note\n\
        2025-12-01,-100,900,A\n2025-12-03,-50,850,B\n\
        2025-12-02,-20,830,C\n2025-12-04,-10,820,D\n";
    const OUT_OF_ORDER_NEWEST_FIRST: &str = "Date,Amount,Balance,Note\n\
        2025-12-04,-10,820,D\n2025-12-02,-20,830,C\n\
        2025-12-03,-50,850,B\n2025-12-01,-100,900,A\n";

    #[test]
    fn a_file_whose_days_are_out_of_order_writes_no_history_in_either_order() {
        for content in [OUT_OF_ORDER, OUT_OF_ORDER_NEWEST_FIRST] {
            let mut conn = setup_import_db();
            let result = import(&mut conn, content);
            let outcome =
                record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
            // Only the closing checkbox's record: the file's last line in posting order
            assert_eq!(records(&conn), vec![st(D1 + 3 * DAY, "820")], "{content}");
            assert_eq!(
                (outcome.written, outcome.skipped_unproven),
                (1, 3),
                "1, 2 and 3 December are counted as not proven: {content}"
            );
        }
    }

    #[test]
    fn a_monotone_newest_first_file_with_two_lines_on_one_day_is_written_whole() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, NEWEST_FIRST);
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        assert_eq!((outcome.written, outcome.skipped_unproven), (3, 0));
    }

    fn batch_of(conn: &Connection, as_of: i64) -> Option<String> {
        conn.query_row(
            "SELECT source_batch_id FROM bank_balance_records WHERE bank_account_id = 'acc-1' AND as_of = ?1",
            [as_of],
            |r| r.get(0),
        )
        .unwrap()
    }

    #[test]
    fn importing_the_same_statement_again_writes_nothing_and_keeps_the_ties() {
        let mut conn = setup_import_db();
        let first = import(&mut conn, OLDEST_FIRST);
        let first_batch = first.statement_balance.as_ref().unwrap().batch_id.clone();
        record_statement_balances(&conn, "acc-1", &input(&first, true), TODAY).unwrap();
        let before = records(&conn);
        // Every row is a duplicate: nothing stored, the closing balance is the same
        let second = import(&mut conn, OLDEST_FIRST);
        let second_batch = second.statement_balance.as_ref().unwrap().batch_id.clone();
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&second, true), TODAY).unwrap();
        assert_eq!((outcome.written, outcome.first_day), (0, None));
        assert_eq!(records(&conn), before);
        for day in [D1, D1 + 2 * DAY, D1 + 3 * DAY] {
            assert_eq!(batch_of(&conn, day).as_deref(), Some(first_batch.as_str()));
        }
        let undo = csv_import::undo_import_batch(&conn, &second_batch).unwrap();
        assert!(undo.records.is_none());
        assert_eq!(records(&conn), before);
    }

    #[test]
    fn an_earlier_statements_record_with_the_same_amount_is_left_alone() {
        let mut conn = setup_import_db();
        conn.execute_batch(
            "INSERT INTO csv_import_batches (id, bank_account_id, file_name) VALUES ('old', 'acc-1', 'old.xml');
             INSERT INTO bank_balance_records (id, bank_account_id, amount, currency, as_of, source, source_batch_id)
               VALUES ('r-old', 'acc-1', '2850.00', 'CZK', 1764720000, 'statement', 'old');",
        )
        .unwrap();
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome =
            record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        assert_eq!(outcome.written, 2, "1 and 4 December");
        assert_eq!(batch_of(&conn, D1 + 2 * DAY).as_deref(), Some("old"));
        assert_eq!(records(&conn)[1], st(D1 + 2 * DAY, "2850.00"));
    }

    #[test]
    fn undoing_a_later_import_removes_a_retied_day_whose_amount_differs() {
        let mut conn = setup_import_db();
        manual(&conn, D1 - 10 * DAY, "700");
        conn.execute_batch(
            "INSERT INTO csv_import_batches (id, bank_account_id, file_name) VALUES ('old', 'acc-1', 'old.xml');
             INSERT INTO bank_balance_records (id, bank_account_id, amount, currency, as_of, source, source_batch_id)
               VALUES ('r-old', 'acc-1', '2700', 'CZK', 1764720000, 'statement', 'old');",
        )
        .unwrap();
        let result = import(&mut conn, OLDEST_FIRST);
        let batch = result.statement_balance.as_ref().unwrap().batch_id.clone();
        record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        assert_eq!(
            batch_of(&conn, D1 + 2 * DAY).as_deref(),
            Some(batch.as_str())
        );
        csv_import::undo_import_batch(&conn, &batch).unwrap();
        // The earlier statement's 2700 is not restored
        assert_eq!(
            records(&conn),
            vec![(D1 - 10 * DAY, "700".into(), "manual".into())]
        );
    }

    #[test]
    fn undo_keeps_the_newest_record_when_the_import_wrote_the_accounts_only_ones() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let batch = result.statement_balance.as_ref().unwrap().batch_id.clone();
        record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        let undo = csv_import::undo_import_batch(&conn, &batch).unwrap();
        let removed = undo.records.expect("records removed");
        assert_eq!((removed.earliest_day, removed.count), (D1, 2));
        assert_eq!(records(&conn), vec![st(D1 + 3 * DAY, "2820")]);
        assert_eq!(batch_of(&conn, D1 + 3 * DAY), None, "no longer tied");
        let balance: (String, Option<i64>) = conn
            .query_row(
                "SELECT balance, balance_as_of FROM bank_accounts WHERE id = 'acc-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(balance, ("2820".into(), Some(D1 + 3 * DAY)));
    }

    #[test]
    fn undo_of_a_lone_closing_record_keeps_it() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let batch = result.statement_balance.as_ref().unwrap().batch_id.clone();
        record_statement_balances(&conn, "acc-1", &input(&result, false), TODAY).unwrap();
        let undo = csv_import::undo_import_batch(&conn, &batch).unwrap();
        assert!(undo.records.is_none(), "nothing removed");
        assert_eq!(records(&conn), vec![st(D1 + 3 * DAY, "2820")]);
        assert_eq!(batch_of(&conn, D1 + 3 * DAY), None);
    }

    #[test]
    fn undo_removes_every_record_of_the_import_when_another_import_holds_a_day() {
        let mut conn = setup_import_db();
        conn.execute_batch(
            "INSERT INTO csv_import_batches (id, bank_account_id, file_name) VALUES ('old', 'acc-1', 'old.xml');
             INSERT INTO bank_balance_records (id, bank_account_id, amount, currency, as_of, source, source_batch_id)
               VALUES ('r-old', 'acc-1', '600', 'CZK', 1763683200, 'statement', 'old');",
        )
        .unwrap();
        let result = import(&mut conn, OLDEST_FIRST);
        let batch = result.statement_balance.as_ref().unwrap().batch_id.clone();
        record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        let undo = csv_import::undo_import_batch(&conn, &batch).unwrap();
        assert_eq!(undo.records.map(|r| r.count), Some(3));
        assert_eq!(records(&conn), vec![st(D1 - 10 * DAY, "600")]);
    }

    #[test]
    fn a_bank_id_repeated_in_the_file_at_the_end_of_a_day_leaves_that_day_out() {
        let mut conn = setup_import_db();
        let result = import_with_ids(
            &mut conn,
            "Date,Amount,Balance,Note,Id\n2025-12-01,-100,900,A,t1\n2025-12-02,-50,850,B,t2\n\
             2025-12-02,-10,840,C,t2\n2025-12-03,-5,835,D,t3\n",
        );
        let outcome =
            record_statement_balances(&conn, "acc-1", &history_input(&result), TODAY).unwrap();
        assert_eq!(records(&conn), vec![st(D1, "900"), st(D1 + 2 * DAY, "835")]);
        assert_eq!(outcome.skipped_unproven, 1);
    }
}
