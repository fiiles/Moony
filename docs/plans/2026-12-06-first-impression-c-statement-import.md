# First impression C: statement import (help, unknown CSV, ending, balance history): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The statement import tells a newcomer where to get the file, reads an unknown CSV without a mapping form when it is sure, ends on one line and "Podívat se, kam šly peníze", and — from a CSV with a balance column — draws the account's balance for every day of the statement, never over a hand-entered value and taken back with the import.

**Architecture:** One new Rust service, `services/statement_balances.rs`, owns the "day's closing line" rule (shared with the import's closing balance), plans and writes balance records marked `statement` and tied to the batch in one transaction, and removes them when the batch is undone. A thin command `record_statement_balances` queues the history rebuild from the first written day, as a single balance record does today. No migration: `bank_balance_records.source` / `source_batch_id` and `bank_transactions.import_line` / `row_balance` already hold everything. The frontend moves every decision into pure functions (`column-guess.ts`, `import-ending.ts`, `import-balance-choice.ts`, `cashflow-link.ts`, `balance-records.ts`, `balance-line.ts`, `scrub.ts`); the dialog and the sheet only draw them. The balance write runs once, when the person leaves the last step, through one mutation with rule 7's contract.

**Tech Stack:** Rust (rusqlite, specta), React 19 + TypeScript, TanStack Query, wouter, react-i18next (ten locales), Vitest.

**Spec:** `docs/specs/2026-12-06-first-impression-design.md`, package **C** (C1–C4), Testing ("C"), Rollout, Open points 1, 2 and 10. Prototype scenes: desktop scene 4 "Import výpisu" (`renderImport()` in `docs/specs/2026-12-06-first-impression-desktop-prototype.html`), phone scene 4 (`importSheet()` "pick" and "Done" in `docs/specs/2026-12-06-first-impression-mobile-prototype.html`). The spec wins where they disagree.

## Global Constraints

- Rules 1–10 of `AGENTS.md`. `invoke()` only in `src/lib/tauri-api.ts`. Mutations follow rule 7: domain keys + `["portfolio-metrics"]` + `["cashflow-report"]`, then `recordSnapshot()` and `["portfolio-history"]` (here through `refreshMoneyFlows`, `src/lib/money-flow-refresh.ts`, which lists all of them).
- Rule 2 / 3: the seven-step procedure of `docs/standards/type-contract.md` for the new command and the changed `CsvImportResult`; per-field `#[serde(rename = "camelCase")]`; types registered in `src-tauri/src/bindings.rs`; `shared/generated-types.ts` regenerated with `cd src-tauri && cargo test generate_bindings -- --ignored` and committed.
- Rule 4 / 5: logic in `src-tauri/src/services/`, taking `&Connection`, returning `AppError`; `InsertStatementBalances::validate()` is called by the command before any DB work; no `.unwrap()` outside tests.
- Rule 6: no migration is needed or allowed in this package (today's columns suffice; see Task 1).
- Rule 8: every new or changed string in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`); `src/i18n/locales.test.ts` passes; a removed key is deleted from all ten. The plan gives `cs` and `en`; the implementer writes the other eight in the same task (natural translations, the tone of the existing file, `docs/standards/i18n-glossary.md`). Czech plurals `_one` / `_few` / `_other`; Polish `_one` / `_few` / `_many` / `_other`; es / it add `_many`; ja / zh `_other` only.
- Rule 9: `docs/DEPRECATED.md` checked; nothing here copies a listed pattern (`useRecordBalance` and `NextSteps` are deleted, not extended).
- Rule 10: amounts stay TEXT; every record is in the account's currency; nothing converts.
- No balance is ever computed from movements, interpolated between days or estimated; a hand-entered record is never replaced (anti-goals of the spec).
- One writer in the worktree at a time. Commits with explicit paths, never `--no-verify`, never push, never touch `main`.
- Gates before every commit: `npm run lint && npm run typecheck && npm run format:check && npm test`; when Rust changed also `cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings` and the touched modules' tests (`cargo test --lib <module path>`). The full `cargo test` runs once at the end of the package (Task 9), in the background (about 30 minutes); never pipe it through `head`.
- Commit messages: Conventional Commits, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- UI: tokens and components of `docs/design-system/README.md` (desktop §6, phone §13); no hex colours; long German and CJK labels wrap, never ellipsize a sentence.

## File map

| File | Change |
|---|---|
| `src-tauri/src/services/statement_balances.rs` (new) | `StatementLine`, `newest_first`, `closing_line_of_day`, `plan_statement_balances`, `record_statement_balances`, `remove_batch_records`, tests |
| `src-tauri/src/services/mod.rs` | `pub mod statement_balances;` |
| `src-tauri/src/services/bank_accounts.rs` | `ensure_balance_anchor` extracted from `record_balance` (shared) |
| `src-tauri/src/services/csv_import/mod.rs` | `statement_balance_row` uses the shared rule; `row_balance_days` counted; `undo_import_batch` (+ `delete_import_batch` wrapper) removes the batch's statement records |
| `src-tauri/src/services/csv_import/types.rs` | `CsvImportResult.row_balance_days`; `ImportBatchUndo` |
| `src-tauri/src/services/csv_import/test_support.rs` | full `bank_accounts` columns and `bank_balance_records` in the test schema |
| `src-tauri/src/services/csv_import/tests.rs` | `row_balance_days` test |
| `src-tauri/src/models/bank_accounts.rs` | `StatementClosingBalance`, `InsertStatementBalances` (+ `validate`), `StatementBalancesOutcome`, test |
| `src-tauri/src/commands/bank_accounts.rs` | `record_statement_balances`; `delete_import_batch` queues the history rebuild |
| `src-tauri/src/lib.rs` | handler registered |
| `src-tauri/src/bindings.rs`, `shared/generated-types.ts` | three new types, regenerated |
| `shared/schema.ts` | `StatementClosingBalance`, `InsertStatementBalances`, `StatementBalancesOutcome`, `CsvImportResult.rowBalanceDays` |
| `src/lib/tauri-api.ts` | `bankAccountsApi.recordStatementBalances` |
| `src/hooks/use-balance-records.ts` | `useRecordStatementBalances` |
| `src/components/bank-accounts/csv-import/column-guess.ts` (+ test, new) | `mappingFromInferred` (moved), `guessColumns`, `columnStepView`, `guessRows` |
| `src/mobile/lib/recognition.ts` | re-exports the moved `mappingFromInferred` |
| `src/components/bank-accounts/csv-import/ColumnSummary.tsx` (new) | the C2 summary |
| `src/components/bank-accounts/csv-import/WhereToGetFile.tsx` (new) | C1 fold-out (desktop) |
| `src/components/bank-accounts/csv-import/FileSelectStep.tsx` | renders `WhereToGetFile` |
| `src/components/bank-accounts/csv-import/import-ending.ts` (+ test, new) | `importEnding`, `balanceOffer`, `initialBalanceChoice`, `withClosing`, `statementBalancesInput`, `closingEffect`, `choiceToRemember` |
| `src/utils/import-balance-choice.ts` (+ test, new) | remembered checkbox states per device |
| `src/utils/cashflow-link.ts` (+ test, new) | `cashflowMonthPath`, `monthFromSearch` |
| `src/components/bank-accounts/csv-import/use-statement-balance-choice.ts` (new) | the checkbox state + the one write on leaving |
| `src/components/bank-accounts/csv-import/BalanceOptions.tsx` (new) | the two checkboxes (desktop) |
| `src/components/bank-accounts/csv-import/ImportResultStep.tsx` | one-line ending, rule pack row, balance box |
| `src/components/bank-accounts/csv-import/NextSteps.tsx` | deleted |
| `src/components/bank-accounts/csv-import/import-config.ts` (+ test) | `nextStepsFor` and its types deleted |
| `src/components/bank-accounts/csv-import/use-csv-import-mutations.ts` | `useRecordBalance` deleted |
| `src/components/bank-accounts/StatementImportDialog.tsx` | content guess on first read, summary view, ending footer, write on leave, Cashflow link |
| `src/pages/Cashflow.tsx` | honours `?month=YYYY-MM` |
| `src/mobile/components/import/WhereToGetFile.tsx` (new) | C1 fold-out (phone) |
| `src/mobile/components/import/StageBodies.tsx` | `PickBody`: share sentence + fold-out |
| `src/mobile/components/import/BalanceSwitches.tsx` (new) | the two switches (phone) |
| `src/mobile/components/import/DoneStep.tsx` | one-line ending, two buttons, switches |
| `src/mobile/sheets/ImportSheet.tsx` | write on leave, Cashflow link |
| `src/mobile/lib/cashflow-period.ts` (+ test) | `monthCashflowSearch` |
| `src/utils/balance-records.ts` (+ test) | `markedRecords`, `statementSpan` |
| `src/mobile/lib/balance-line.ts` (+ test) | `dashedUntil`, marks via `markedRecords` |
| `src/mobile/lib/scrub.ts` (+ test) | `splitDerived` |
| `src/mobile/components/ScrubChart.tsx`, `src/mobile/components/Hero.tsx` | `dashedUntil` prop |
| `src/mobile/pages/finance/AccountDetail.tsx` | dashed statement line + legend |
| `src/components/bank-accounts/BalanceSection.tsx`, `BalanceHistoryDialog.tsx` | marks via `markedRecords`; quiet source text |
| `src/hooks/use-statement-history.ts` (new) | `useStatementHistorySpan` |
| `src/pages/Dashboard.tsx`, `src/mobile/pages/Overview.tsx` | the note under the chart |
| `src/i18n/locales/*/{bank_accounts,mobile,dashboard,common}.json` | new and removed keys, ten locales |
| `docs/architecture/decisions/0038-balance-history-from-statement-balances.md` (new) + `README.md` index | ADR |
| `docs/architecture/database.md`, `docs/design-system/README.md`, `README.md`, `CHANGELOG.md` | docs |

## Dependencies

- **A** (built before C) edits the Cashflow opening rule on both platforms, the desktop Overview chart (range, fill) and the phone chart fill in `ScrubChart.tsx`. C rebases on A: the desktop `?month=` check goes in front of A's default-start block in `src/pages/Cashflow.tsx`; the phone uses the existing `chosen` path of `openingState` (`?o=` in the URL), which A must keep winning over its default. C's edits to `Dashboard.tsx` (one note line after the legend) and `ScrubChart.tsx` (one prop, one `Line`) are kept small for the merge.
- **B** (built before C) opens `StatementImportDialog` from the checklist and owns the empty states. C keeps the dialog's props (`open`, `onOpenChange`, `accountId`, `institutionId`, `onImported`, `onReviewUncategorized`, `onAutoCategorize`) unchanged; B's checklist step "import" keeps working because batches are still the done-rule's input.
- **G** (built after C) adds the phone account's "Importovat výpis" entry; it opens the same `ImportSheet` with an `ImportRequest`. C owns everything inside the sheet.
- **H** (built after C) redraws Finance and Majetek cards; C touches only the account detail hero (`AccountDetail.tsx` `BalanceHero`) and the Overview hero's children. If H moves those, the `dashedUntil` prop and the note line move with them.
- **D** removes the wizard's import offer (open point 11); nothing in C depends on it.
- Nothing is left to another package: C4's backend, wire, both UIs and the docs are all here.

---

### Task 1: The statement-balance service (per-day records, never over a hand-entered one)

**Files:**
- Create: `src-tauri/src/services/statement_balances.rs`
- Modify: `src-tauri/src/services/mod.rs` (next to `pub mod bank_accounts;`, line 16)
- Modify: `src-tauri/src/services/bank_accounts.rs:603-668` (`record_balance`) — extract `ensure_balance_anchor`
- Modify: `src-tauri/src/services/csv_import/mod.rs:419-484` (`last_balance`, `statement_balance_row`, `balance_chain_newest_first`)
- Modify: `src-tauri/src/models/bank_accounts.rs` (after `InsertBalanceRecord`, line ~410)
- Modify: `src-tauri/src/services/csv_import/test_support.rs:20-84` (test schema)

**Interfaces:**
- Consumes: `bank_accounts::{get_account_by_id, refresh_balance_columns, balance_record_id}`; `InsertBalanceRecord::validate`; `csv_import::import_transactions` (tests only).
- Produces (Rust):
  - `pub struct StatementLine { pub line: i64, pub day: i64, pub amount: Option<f64>, pub balance: Option<f64> }`
  - `pub fn newest_first(lines: &[StatementLine]) -> Option<bool>`
  - `pub fn closing_line_of_day(lines: &[StatementLine], day: i64, newest_first: bool) -> Option<usize>`
  - `pub struct PlannedRecord { pub as_of: i64, pub amount: String }`, `pub struct StatementBalancePlan { pub records: Vec<PlannedRecord>, pub kept_manual: usize }`
  - `pub fn plan_statement_balances(conn: &Connection, account_id: &str, data: &InsertStatementBalances, today: i64) -> Result<StatementBalancePlan>`
  - `pub fn record_statement_balances(conn: &Connection, account_id: &str, data: &InsertStatementBalances, today: i64) -> Result<StatementBalancesOutcome>`
  - `pub(crate) fn ensure_balance_anchor(conn: &Connection, account: &BankAccount, confirmed: bool) -> Result<()>` in `bank_accounts.rs`
  - models: `StatementClosingBalance { amount, currency, as_of ("asOf"), confirm_unknown_as_of ("confirmUnknownAsOf", default) }`, `InsertStatementBalances { batch_id ("batchId"), closing: Option<StatementClosingBalance> (default), history: bool (default) }` with `validate()`, `StatementBalancesOutcome { account: BankAccount, written: usize, kept_manual ("keptManual"), first_day ("firstDay"): Option<i64> }`.

Why no migration: per-row balances are stored with every imported CSV row (`bank_transactions.row_balance`, `import_line`, migration 014 era), records already carry `source` (`manual` | `statement`) and `source_batch_id`. A record the person edits is re-recorded through `record_balance`, which already writes `source = 'manual'` and clears `source_batch_id` (`bank_accounts.rs:640-653`), so "an edited one counts as hand-entered" holds with today's columns.

The rule for "a day with rows" is read from the stored rows of the batch, in `import_line` order. A day is written only when every transaction the account has on that day belongs to this batch: a row skipped as a duplicate of an earlier import (not stored in this batch) may have been the day's last line, so such a day is left alone rather than given a balance from the middle of the day. Zero-amount lines are never stored but do not move the balance; error and filtered lines do not count for today's closing rule either.

- [ ] **Step 1: Models and their validation test**

In `src-tauri/src/models/bank_accounts.rs`, after `impl InsertBalanceRecord`:

```rust
/// The statement's closing balance in `InsertStatementBalances` ("Zapsat zůstatek z výpisu").
#[derive(Debug, Clone, Deserialize, Type)]
pub struct StatementClosingBalance {
    pub amount: String,
    pub currency: String,
    #[serde(rename = "asOf")]
    pub as_of: i64,
    /// As in `InsertBalanceRecord`: needed only while the account has no dated record and an
    /// undated nonzero balance.
    #[serde(rename = "confirmUnknownAsOf", default)]
    pub confirm_unknown_as_of: bool,
}

impl StatementClosingBalance {
    /// The same record as a single balance write would take, tied to the batch.
    pub fn as_record(&self, batch_id: &str) -> InsertBalanceRecord {
        InsertBalanceRecord {
            amount: self.amount.clone(),
            currency: self.currency.clone(),
            as_of: self.as_of,
            confirm_unknown_as_of: self.confirm_unknown_as_of,
            source_batch_id: Some(batch_id.to_string()),
        }
    }
}

/// Input of `record_statement_balances` (spec 2026-12-06 C4, ADR 0038): what the last step of an
/// import writes. `closing` is the first checkbox, `history` the second; the history needs the
/// closing balance, so the account's current balance only ever changes through the first one.
#[derive(Debug, Clone, Deserialize, Type)]
pub struct InsertStatementBalances {
    #[serde(rename = "batchId")]
    pub batch_id: String,
    #[serde(default)]
    pub closing: Option<StatementClosingBalance>,
    #[serde(default)]
    pub history: bool,
}

impl InsertStatementBalances {
    pub fn validate(&self) -> Result<()> {
        if self.batch_id.trim().is_empty() {
            return Err(AppError::Validation(
                "validation.balanceBatchMismatch".into(),
            ));
        }
        match &self.closing {
            Some(closing) => closing.as_record(&self.batch_id).validate(),
            None if self.history => Err(AppError::Validation(
                "validation.statementHistoryNeedsClosing".into(),
            )),
            None => Ok(()),
        }
    }
}

/// What `record_statement_balances` wrote.
#[derive(Debug, Clone, Serialize, Type)]
pub struct StatementBalancesOutcome {
    /// The account with its balance mirrored from the newest record.
    pub account: BankAccount,
    /// Records written or replaced (earlier statements' ones).
    pub written: usize,
    /// Days a hand-entered record kept.
    #[serde(rename = "keptManual")]
    pub kept_manual: usize,
    /// The earliest day written; `None` when nothing was.
    #[serde(rename = "firstDay")]
    pub first_day: Option<i64>,
}
```

Add to the `#[cfg(test)]` module of the same file:

```rust
    #[test]
    fn statement_balances_need_a_batch_and_the_closing_for_a_history() {
        let closing = StatementClosingBalance {
            amount: "2820".into(),
            currency: "CZK".into(),
            as_of: 1_764_806_400,
            confirm_unknown_as_of: false,
        };
        let ok = InsertStatementBalances { batch_id: "b".into(), closing: Some(closing.clone()), history: true };
        assert!(ok.validate().is_ok());
        let no_batch = InsertStatementBalances { batch_id: " ".into(), ..ok.clone() };
        assert!(matches!(no_batch.validate(), Err(AppError::Validation(k)) if k == "validation.balanceBatchMismatch"));
        let history_only = InsertStatementBalances { closing: None, ..ok.clone() };
        assert!(matches!(history_only.validate(), Err(AppError::Validation(k)) if k == "validation.statementHistoryNeedsClosing"));
        let bad_day = InsertStatementBalances {
            closing: Some(StatementClosingBalance { as_of: 1_764_806_401, ..closing }),
            ..ok
        };
        assert!(bad_day.validate().is_err());
    }
```

(Derive `Clone` is already on both structs; `AppError` is in scope in that test module — add `use crate::error::AppError;` if not.)

- [ ] **Step 2: Test schema for import tests**

In `test_support.rs` `setup_import_db`, replace the `bank_accounts` table with the full column set `get_account_by_id` reads, and add the records table (existing inserts keep working through the defaults):

```sql
CREATE TABLE bank_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'checking',
    iban TEXT, bban TEXT,
    currency TEXT NOT NULL DEFAULT 'CZK',
    balance TEXT NOT NULL DEFAULT '0', balance_as_of INTEGER,
    institution_id TEXT, external_account_id TEXT,
    data_source TEXT NOT NULL DEFAULT 'manual',
    last_synced_at INTEGER, interest_rate TEXT,
    has_zone_designation INTEGER NOT NULL DEFAULT 0,
    termination_date INTEGER, interest_rate_valid_until INTEGER,
    exclude_from_balance INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
);
```

and after `bank_transactions`:

```sql
CREATE TABLE bank_balance_records (
    id TEXT PRIMARY KEY,
    bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL,
    as_of INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    source_batch_id TEXT REFERENCES csv_import_batches(id) ON DELETE SET NULL,
    recorded_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (bank_account_id, as_of)
);
```

Run `cd src-tauri && cargo test --lib services::csv_import` — expected: PASS (schema only).

- [ ] **Step 3: Write the failing service tests**

Create `src-tauri/src/services/statement_balances.rs` with only the module doc, the `use` lines and this test module (the functions come in Step 5):

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::bank_accounts::{InsertBalanceRecord, StatementClosingBalance};
    use crate::services::bank_accounts::record_balance;
    use crate::services::csv_import::{self, test_support::setup_import_db, CsvImportConfig, CsvImportResult};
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
        StatementLine { line, day, amount: Some(amount), balance: Some(balance) }
    }

    fn st(day: i64, amount: &str) -> (i64, String, String) {
        (day, amount.to_string(), "statement".to_string())
    }

    #[test]
    fn the_order_comes_from_the_dates_then_from_the_balance_chain() {
        assert_eq!(newest_first(&[line(1, D1, -1.0, 99.0), line(2, D1 + DAY, -1.0, 98.0)]), Some(false));
        assert_eq!(newest_first(&[line(1, D1 + DAY, -1.0, 98.0), line(2, D1, -1.0, 99.0)]), Some(true));
        assert_eq!(newest_first(&[line(1, D1, -1.0, 99.0)]), Some(false));
        // One day: only the running balance tells the order
        assert_eq!(newest_first(&[line(1, D1, -1.0, 99.0), line(2, D1, -2.0, 97.0)]), Some(false));
        assert_eq!(newest_first(&[line(1, D1, -2.0, 97.0), line(2, D1, -1.0, 99.0)]), Some(true));
        assert_eq!(newest_first(&[line(1, D1, -1.0, 50.0), line(2, D1, -2.0, 10.0)]), None);
        assert_eq!(newest_first(&[]), None);
        let lines = [line(1, D1, -1.0, 9.0), line(2, D1, -1.0, 8.0), line(3, D1 + DAY, -1.0, 7.0)];
        assert_eq!(closing_line_of_day(&lines, D1, false), Some(1));
        assert_eq!(closing_line_of_day(&lines, D1, true), Some(0));
        assert_eq!(closing_line_of_day(&lines, D1 + 5 * DAY, false), None);
    }

    #[test]
    fn history_writes_each_days_last_balance_in_an_oldest_first_file() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome = record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        // 2 December has no rows: no record
        assert_eq!(records(&conn), vec![st(D1, "850"), st(D1 + 2 * DAY, "2850"), st(D1 + 3 * DAY, "2820")]);
        assert_eq!((outcome.written, outcome.kept_manual, outcome.first_day), (3, 0, Some(D1)));
        assert_eq!(outcome.account.balance, "2820");
        let batch: Option<String> = conn
            .query_row("SELECT DISTINCT source_batch_id FROM bank_balance_records", [], |r| r.get(0))
            .unwrap();
        assert_eq!(batch.as_deref(), Some(result.statement_balance.unwrap().batch_id.as_str()));
    }

    #[test]
    fn history_follows_a_newest_first_file() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, NEWEST_FIRST);
        record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        assert_eq!(records(&conn), vec![st(D1, "850"), st(D1 + 2 * DAY, "2850"), st(D1 + 3 * DAY, "2820")]);
    }

    #[test]
    fn the_closing_alone_writes_one_record() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome = record_statement_balances(&conn, "acc-1", &input(&result, false), TODAY).unwrap();
        assert_eq!(records(&conn), vec![st(D1 + 3 * DAY, "2820")]);
        assert_eq!(outcome.first_day, Some(D1 + 3 * DAY));
    }

    #[test]
    fn a_hand_entered_record_is_never_replaced_and_keeps_the_current_balance() {
        let mut conn = setup_import_db();
        manual(&conn, D1 + 2 * DAY, "3000");
        manual(&conn, TODAY - 5 * DAY, "5000");
        let result = import(&mut conn, OLDEST_FIRST);
        let outcome = record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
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
        let outcome = record_statement_balances(&conn, "acc-1", &input(&result, true), TODAY).unwrap();
        assert_eq!(records(&conn)[1], st(D1 + 2 * DAY, "2850"));
        assert_eq!(outcome.kept_manual, 0);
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
        let outcome = record_statement_balances(&conn, "acc-1", &input(&second, true), TODAY).unwrap();
        let all = records(&conn);
        assert_eq!(all[2], st(D1 + 3 * DAY, "2820"), "the first import's 4 December stays");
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
        conn.execute("UPDATE bank_transactions SET currency = 'EUR' WHERE description = 'D'", []).unwrap();
        let data = InsertStatementBalances { closing: None, ..input(&result, true) };
        let plan = plan_statement_balances(&conn, "acc-1", &data, TODAY).unwrap();
        assert_eq!(plan.records, vec![PlannedRecord { as_of: D1 + DAY, amount: "840".into() }]);
    }

    #[test]
    fn no_day_after_today_is_planned() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let data = InsertStatementBalances { closing: None, ..input(&result, true) };
        let plan = plan_statement_balances(&conn, "acc-1", &data, D1 + 2 * DAY).unwrap();
        assert_eq!(plan.records.iter().map(|r| r.as_of).collect::<Vec<_>>(), vec![D1, D1 + 2 * DAY]);
    }

    #[test]
    fn a_foreign_batch_or_a_history_without_closing_writes_nothing() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let history_only = InsertStatementBalances { closing: None, ..input(&result, true) };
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
}
```

(Check the field and description names against `CsvImportResult` / `StatementBalance` in `csv_import/types.rs` — `statement_balance`, `batch_id`, `as_of`; the description column feeds `bank_transactions.description`. If `test_support` is not reachable from another module, change `pub(crate) mod test_support;` in `csv_import/mod.rs` — it already is `pub(crate)` under `#[cfg(test)]`.)

- [ ] **Step 4: Run them; expect a compile failure**

Run: `cd src-tauri && cargo test --lib services::statement_balances`
Expected: FAIL to compile (`newest_first`, `record_statement_balances`, … not found).

- [ ] **Step 5: Implement**

`bank_accounts.rs`: extract the anchor check from `record_balance` (lines 616-627) into

```rust
/// A first dated record replaces an undated nonzero balance only when the person confirmed it
/// (`confirm_unknown_as_of`); an account that has records, or a zero balance, needs nothing.
pub(crate) fn ensure_balance_anchor(
    conn: &rusqlite::Connection,
    account: &BankAccount,
    confirmed: bool,
) -> Result<()> {
    let has_dated: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM bank_balance_records WHERE bank_account_id = ?1)",
        [&account.id],
        |r| r.get(0),
    )?;
    let undated_nonzero = account.balance_as_of.is_none()
        && super::dedup::canonical_amount(&account.balance) != super::dedup::canonical_amount("0");
    if !has_dated && undated_nonzero && !confirmed {
        return Err(AppError::Validation("validation.balanceAnchorUnknown".into()));
    }
    Ok(())
}
```

and call `ensure_balance_anchor(&tx, &existing, data.confirm_unknown_as_of)?;` in its place (the existing `undated_nonzero_balance_needs_confirmation_only_before_the_first_record` test guards it).

`statement_balances.rs`:

```rust
//! Balance records from a statement's own balances (spec 2026-12-06 C4, ADR 0038).
//!
//! A statement that carries the balance after each line (a CSV balance column, stored per row in
//! `bank_transactions.row_balance`) states the balance at the end of every day it has lines. These
//! are written as balance records marked `statement` and tied to the import batch: the day's last
//! line in the statement's own order (`newest_first`, the rule the import's closing balance uses),
//! never computed from movements, never interpolated, never over a hand-entered record. The
//! closing balance of the first checkbox goes through the same write; undoing the import removes
//! the records it wrote that are still marked `statement` (`remove_batch_records`).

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
    let close = |a: f64, b: f64| (a - b).abs() < 0.005;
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
    let mut of_day = lines.iter().enumerate().filter(|(_, l)| l.day == day).map(|(i, _)| i);
    if newest_first {
        of_day.next()
    } else {
        of_day.last()
    }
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
        let signed = magnitude.map(|a| if tx_type.eq_ignore_ascii_case("debit") { -a } else { a });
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
fn day_has_other_rows(conn: &Connection, account_id: &str, batch_id: &str, day: i64) -> Result<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM bank_transactions
           WHERE bank_account_id = ?1 AND booking_date = ?2
             AND (import_batch_id IS NULL OR import_batch_id <> ?3))",
        params![account_id, day, batch_id],
        |r| r.get(0),
    )?)
}

/// The balance after each day of the batch's stored rows, oldest first.
fn daily_records(
    conn: &Connection,
    account_id: &str,
    batch_id: &str,
    account_currency: &str,
    today: i64,
) -> Result<Vec<PlannedRecord>> {
    let stored = stored_lines(conn, account_id, batch_id)?;
    let lines: Vec<StatementLine> = stored.iter().map(|s| s.line).collect();
    let Some(order) = newest_first(&lines) else {
        return Ok(Vec::new());
    };
    let days: BTreeSet<i64> = lines.iter().map(|l| l.day).collect();
    let mut out = Vec::new();
    for day in days {
        if day > today || day_has_other_rows(conn, account_id, batch_id, day)? {
            continue;
        }
        let Some(closing) = closing_line_of_day(&lines, day, order).and_then(|i| stored.get(i)) else {
            continue;
        };
        let (Some(text), Some(_)) = (&closing.balance_text, closing.line.balance) else {
            continue;
        };
        if !closing.currency.eq_ignore_ascii_case(account_currency) {
            continue;
        }
        out.push(PlannedRecord { as_of: day, amount: text.clone() });
    }
    Ok(out)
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
    if data.history {
        for record in daily_records(conn, account_id, &data.batch_id, &account.currency, today)? {
            by_day.insert(record.as_of, record.amount);
        }
    }
    if let Some(closing) = &data.closing {
        by_day.insert(closing.as_of, closing.amount.clone());
    }
    let mut plan = StatementBalancePlan::default();
    for (as_of, amount) in by_day {
        let source: Option<String> = conn
            .query_row(
                "SELECT source FROM bank_balance_records WHERE bank_account_id = ?1 AND as_of = ?2",
                params![account_id, as_of],
                |r| r.get(0),
            )
            .optional()?;
        match source.as_deref() {
            Some(source) if source != "statement" => plan.kept_manual += 1,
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
        return Err(AppError::Validation("validation.balanceBatchMismatch".into()));
    }
    if let Some(closing) = &data.closing {
        if !account.currency.eq_ignore_ascii_case(&closing.currency) {
            return Err(AppError::Validation("validation.balanceCurrencyMismatch".into()));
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
    refresh_balance_columns(&tx, account_id)?;
    let account = get_account_by_id(&tx, account_id)?;
    tx.commit()?;
    Ok(StatementBalancesOutcome {
        account,
        written: plan.records.len(),
        kept_manual: plan.kept_manual,
        first_day: plan.records.first().map(|r| r.as_of),
    })
}
```

`csv_import/mod.rs`: delete `balance_chain_newest_first` and rewrite `statement_balance_row` on the shared rule (the closing balance and the history now share one definition):

```rust
/// Newest booking day's closing row, by `statement_balances::newest_first`: newest-first files
/// take the first row of that day, oldest-first files the last.
fn statement_balance_row(rows: &[ParsedRow]) -> Option<&ParsedRow> {
    let dated: Vec<(&ParsedRow, StatementLine)> = rows
        .iter()
        .filter(|r| matches!(r.state, RowState::Candidate(_) | RowState::SkippedZero(_)))
        .filter_map(|r| {
            Some((
                r,
                StatementLine {
                    line: r.line as i64,
                    day: r.booking_date?,
                    amount: r.signed_amount.as_deref().and_then(|a| a.parse::<f64>().ok()),
                    balance: r.balance,
                },
            ))
        })
        .collect();
    let lines: Vec<StatementLine> = dated.iter().map(|(_, line)| *line).collect();
    let latest = lines.iter().map(|l| l.day).max()?;
    let order = statement_balances::newest_first(&lines)?;
    let index = statement_balances::closing_line_of_day(&lines, latest, order)?;
    dated.get(index).map(|(row, _)| *row)
}
```

with `use crate::services::statement_balances::{self, StatementLine};` at the top. `services/mod.rs`: `pub mod statement_balances;`.

- [ ] **Step 6: Run the tests; expect PASS**

Run: `cd src-tauri && cargo test --lib services::statement_balances && cargo test --lib services::csv_import && cargo test --lib services::bank_accounts && cargo test --lib models::bank_accounts`
Expected: PASS, including the existing `last_balance_follows_the_latest_date_in_either_file_order` and `single_day_statement_order_comes_from_the_balance_chain` (the refactor changes no closing balance).

- [ ] **Step 7: Gates and commit**

```bash
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cd ..
npm run lint && npm run typecheck && npm run format:check && npm test
git add src-tauri/src/services/statement_balances.rs src-tauri/src/services/mod.rs src-tauri/src/services/bank_accounts.rs src-tauri/src/services/csv_import/mod.rs src-tauri/src/services/csv_import/test_support.rs src-tauri/src/models/bank_accounts.rs
git commit -m "feat(import): balance records from a statement's own balances

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: Undo removes the import's statement records; the result says whether rows carried balances

**Files:**
- Modify: `src-tauri/src/services/statement_balances.rs` (add `remove_batch_records` + tests)
- Modify: `src-tauri/src/services/csv_import/mod.rs:525-681` (`import_rows`), `:791-810` (`delete_import_batch`)
- Modify: `src-tauri/src/services/csv_import/types.rs:295-334` (`CsvImportResult`)
- Modify: `src-tauri/src/services/csv_import/tests.rs` (after `last_balance_follows_the_latest_date_in_either_file_order`, line ~1555)

**Interfaces:**
- Consumes: Task 1's `record_statement_balances`, `refresh_balance_columns`.
- Produces: `pub struct RemovedStatementRecords { pub account_id: String, pub earliest_day: i64, pub count: usize }`; `pub fn remove_batch_records(conn: &Connection, batch_id: &str) -> Result<Option<RemovedStatementRecords>>`; `pub struct ImportBatchUndo { pub transactions: usize, pub records: Option<RemovedStatementRecords> }` (in `csv_import/types.rs`, re-exported like the other types); `pub fn undo_import_batch(conn: &Connection, batch_id: &str) -> Result<ImportBatchUndo>`; `delete_import_batch` keeps `-> Result<usize>` (MCP tests and the sync convergence op call it); `CsvImportResult.row_balance_days: usize` (`"rowBalanceDays"`).

- [ ] **Step 1: Failing tests**

Add to the `statement_balances` test module:

```rust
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
        assert_eq!((removed.account_id.as_str(), removed.earliest_day, removed.count), ("acc-1", D1, 3));
        assert_eq!(records(&conn), vec![(D1 - 10 * DAY, "700".into(), "manual".into())]);
        let balance: (String, Option<i64>) = conn
            .query_row("SELECT balance, balance_as_of FROM bank_accounts WHERE id = 'acc-1'", [], |r| Ok((r.get(0)?, r.get(1)?)))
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
        assert_eq!(records(&conn), vec![(D1 + 2 * DAY, "2900".into(), "manual".into())]);
    }

    #[test]
    fn undo_of_an_import_without_records_removes_only_its_rows() {
        let mut conn = setup_import_db();
        let result = import(&mut conn, OLDEST_FIRST);
        let batch = result.statement_balance.as_ref().unwrap().batch_id.clone();
        let undo = csv_import::undo_import_batch(&conn, &batch).unwrap();
        assert_eq!((undo.transactions, undo.records.is_none()), (4, true));
        assert_eq!(csv_import::delete_import_batch(&conn, &batch).ok(), None, "gone");
    }
```

Add to `csv_import/tests.rs`:

```rust
#[test]
fn row_balance_days_counts_the_days_whose_rows_carry_a_balance() {
    let config = CsvImportConfig {
        delimiter: ",".into(),
        date_column: "Date".into(),
        date_format: "%Y-%m-%d".into(),
        amount_column: Some("Amount".into()),
        balance_column: Some("Balance".into()),
        ..Default::default()
    };
    let mut conn = setup_import_db();
    let content = "Date,Amount,Balance\n2026-09-01,-1,99\n2026-09-01,-1,98\n2026-09-03,-1,\n2026-09-04,-1,96\n";
    assert_eq!(import(&mut conn, content, &config).row_balance_days, 2);
    let mut conn = setup_import_db();
    let without = CsvImportConfig { balance_column: None, ..config };
    assert_eq!(import(&mut conn, "Date,Amount\n2026-09-01,-1\n", &without).row_balance_days, 0);
}
```

Run: `cd src-tauri && cargo test --lib services::statement_balances` (and `cargo test --lib row_balance_days`)
Expected: FAIL to compile (`undo_import_batch`, `row_balance_days` missing).

- [ ] **Step 2: Implement**

`statement_balances.rs`:

```rust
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
pub fn remove_batch_records(conn: &Connection, batch_id: &str) -> Result<Option<RemovedStatementRecords>> {
    let found: Option<(String, i64, i64)> = conn
        .query_row(
            "SELECT bank_account_id, MIN(as_of), COUNT(*) FROM bank_balance_records
             WHERE source_batch_id = ?1 AND source = 'statement' GROUP BY bank_account_id",
            [batch_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((account_id, earliest_day, count)) = found else {
        return Ok(None);
    };
    conn.execute(
        "DELETE FROM bank_balance_records WHERE source_batch_id = ?1 AND source = 'statement'",
        [batch_id],
    )?;
    refresh_balance_columns(conn, &account_id)?;
    Ok(Some(RemovedStatementRecords { account_id, earliest_day, count: count as usize }))
}
```

`csv_import/types.rs`: add to `CsvImportResult` after `suggested_rule_pack`:

```rust
    /// Days of the statement whose written rows carry their balance (a CSV balance column);
    /// 0 = "Dokreslit i zůstatek za celé období výpisu" is not offered (ADR 0038).
    #[serde(rename = "rowBalanceDays")]
    pub row_balance_days: usize,
```

and

```rust
/// What undoing an import removed (`undo_import_batch`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportBatchUndo {
    pub transactions: usize,
    pub records: Option<crate::services::statement_balances::RemovedStatementRecords>,
}
```

`csv_import/mod.rs` `import_rows`: `let mut balance_days: HashSet<i64> = HashSet::new();` next to `imported_ibans`; right after the `UPDATE bank_transactions SET import_line=…` statement add `if row.balance.is_some() { balance_days.insert(insert.booking_date); }`; in the result `row_balance_days: balance_days.len(),`. Replace `delete_import_batch` with:

```rust
/// Take an import back: its transactions, the balance records it wrote that are still marked
/// `statement` (ADR 0038), then the batch row; one transaction.
pub fn undo_import_batch(conn: &Connection, batch_id: &str) -> Result<ImportBatchUndo> {
    let tx = conn.unchecked_transaction()?;
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM csv_import_batches WHERE id=?1)",
        [batch_id],
        |r| r.get(0),
    )?;
    if !exists {
        return Err(AppError::NotFound(format!("Import batch not found: {batch_id}")));
    }
    let records = super::statement_balances::remove_batch_records(&tx, batch_id)?;
    let transactions = tx.execute("DELETE FROM bank_transactions WHERE import_batch_id=?1", [batch_id])?;
    tx.execute("DELETE FROM csv_import_batches WHERE id=?1", [batch_id])?;
    tx.commit()?;
    Ok(ImportBatchUndo { transactions, records })
}

/// `undo_import_batch`, counting the transactions removed (the MCP and the sync convergence ops).
pub fn delete_import_batch(conn: &Connection, batch_id: &str) -> Result<usize> {
    undo_import_batch(conn, batch_id).map(|undo| undo.transactions)
}
```

Check that every test schema that reaches `delete_import_batch` has `bank_balance_records` (the MCP one at `services/mcp/bank_accounts.rs:939` does; `test_support` has it since Task 1; the sync convergence ops run on the migrated schema).

- [ ] **Step 3: Run; expect PASS**

Run: `cd src-tauri && cargo test --lib services::statement_balances && cargo test --lib services::csv_import && cargo test --lib services::mcp::bank_accounts && cargo test --lib services::statement_import`
Expected: PASS.

- [ ] **Step 4: Gates and commit**

```bash
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cd ..
npm run lint && npm run typecheck && npm run format:check && npm test
git add src-tauri/src/services/statement_balances.rs src-tauri/src/services/csv_import/mod.rs src-tauri/src/services/csv_import/types.rs src-tauri/src/services/csv_import/tests.rs
git commit -m "feat(import): undo removes the import's statement balances; result counts row-balance days

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

(The wire side of `rowBalanceDays` — `bindings.rs` regeneration and `shared/schema.ts` — is Task 3's; no frontend reads it before then. If the pre-commit hook diffs `generated-types.ts`, run Task 3 Step 2's `generate_bindings` here and add the file to this commit.)

---

### Task 3: Command, wire types, API wrapper, mutation, ADR

**Files:**
- Modify: `src-tauri/src/commands/bank_accounts.rs:656-708`
- Modify: `src-tauri/src/lib.rs:643-645` (handler list)
- Modify: `src-tauri/src/bindings.rs:194-199`
- Regenerate: `shared/generated-types.ts`
- Modify: `shared/schema.ts:2160-2191` (`CsvImportResult`, last field `statementBalance`), `:3762-3770` (after `InsertBalanceRecord`)
- Modify: `src/lib/tauri-api.ts:1450-1455` (`bankAccountsApi`)
- Modify: `src/hooks/use-balance-records.ts`
- Modify: TS fixtures typed `CsvImportResult` (`src/components/bank-accounts/csv-import/import-config.test.ts:562,601,621`, `src/mobile/lib/import-flow.test.ts` if it builds one): add `rowBalanceDays: 0`
- Modify: `src/i18n/locales/*/common.json` (`validation`)
- Create: `docs/architecture/decisions/0038-balance-history-from-statement-balances.md`; modify `docs/architecture/decisions/README.md`, `docs/architecture/database.md:207`

**Interfaces:**
- Consumes: Task 1 / 2 services and models.
- Produces: command `record_statement_balances(account_id: String, data: InsertStatementBalances) -> StatementBalancesOutcome`; `delete_import_batch` unchanged on the wire (`batchId` → `number`) but now queues the history rebuild; TS `StatementClosingBalance`, `InsertStatementBalances`, `StatementBalancesOutcome`, `CsvImportResult.rowBalanceDays: number`; `bankAccountsApi.recordStatementBalances(accountId: string, data: InsertStatementBalances): Promise<StatementBalancesOutcome>`; `useRecordStatementBalances(accountId: string | undefined)` (a `useMutation` over `InsertStatementBalances`).

- [ ] **Step 1: Commands**

```rust
/// Balance records from an imported statement (spec 2026-12-06 C4, ADR 0038): the closing
/// balance and, when asked, the balance after every day with rows, in one transaction. The
/// history is rebuilt from the first day written, read before the write as for a single record;
/// the command returns without waiting for it.
#[tauri::command]
pub async fn record_statement_balances(
    app: AppHandle,
    db: State<'_, Database>,
    recalc: State<'_, HistoryRecalc>,
    account_id: String,
    data: crate::models::bank_accounts::InsertStatementBalances,
) -> Result<crate::models::bank_accounts::StatementBalancesOutcome> {
    data.validate()?;
    let today = chrono::Utc::now().timestamp().div_euclid(86_400) * 86_400;
    let (outcome, job) = db.with_conn(|conn| {
        let first = statement_balances::plan_statement_balances(conn, &account_id, &data, today)?
            .records
            .first()
            .map(|r| r.as_of);
        let job = match first {
            Some(day) => history_plan::balance_record_job(conn, &account_id, day)?,
            None => None,
        };
        let outcome = statement_balances::record_statement_balances(conn, &account_id, &data, today)?;
        Ok((outcome, job))
    })?;
    portfolio::schedule_history_rebuild(&app, &db, &recalc, job.into_iter().collect());
    Ok(outcome)
}
```

Replace `delete_import_batch`:

```rust
/// Take an import back; the balance records it wrote go with it and the history is rebuilt from
/// the earliest of them (read after the delete, as for a deleted record).
#[tauri::command]
pub async fn delete_import_batch(
    app: AppHandle,
    db: State<'_, Database>,
    recalc: State<'_, HistoryRecalc>,
    batch_id: String,
) -> Result<usize> {
    let (transactions, job) = db.with_conn(|conn| {
        let undo = csv_import::undo_import_batch(conn, &batch_id)?;
        let job = match &undo.records {
            Some(removed) => history_plan::balance_record_job(conn, &removed.account_id, removed.earliest_day)?,
            None => None,
        };
        Ok((undo.transactions, job))
    })?;
    portfolio::schedule_history_rebuild(&app, &db, &recalc, job.into_iter().collect());
    Ok(transactions)
}
```

Add `use crate::services::statement_balances;` to the imports. `lib.rs`: `commands::bank_accounts::record_statement_balances,` after `record_bank_account_balance`.

- [ ] **Step 2: Bindings and schema**

`bindings.rs` after `InsertBalanceRecord`:

```rust
    types.register::<crate::models::bank_accounts::StatementClosingBalance>();
    types.register::<crate::models::bank_accounts::InsertStatementBalances>();
    types.register::<crate::models::bank_accounts::StatementBalancesOutcome>();
```

Run `cd src-tauri && cargo test generate_bindings -- --ignored` and read the diff of `shared/generated-types.ts`: three new types and `rowBalanceDays: number` on `CsvImportResult`.

`shared/schema.ts`, in `CsvImportResult` after `statementBalance`:

```ts
  /**
   * Days of the statement whose written rows carry their balance (a CSV balance column); 0 = the
   * balance history is not offered (ADR 0038).
   */
  rowBalanceDays: number;
```

after `InsertBalanceRecord`:

```ts
/** The statement's closing balance in `InsertStatementBalances` ("Zapsat zůstatek z výpisu"). */
export interface StatementClosingBalance {
  amount: string;
  currency: string;
  asOf: number;
  confirmUnknownAsOf?: boolean;
}

/**
 * Input of `record_statement_balances` (spec 2026-12-06 C4, ADR 0038): the closing balance (first
 * checkbox) and whether to draw every day with rows (second; needs the first).
 */
export interface InsertStatementBalances {
  batchId: string;
  closing: StatementClosingBalance | null;
  history: boolean;
}

/** What `record_statement_balances` wrote. */
export interface StatementBalancesOutcome {
  account: BankAccount;
  /** Records written or replaced (earlier statements' ones). */
  written: number;
  /** Days a hand-entered record kept. */
  keptManual: number;
  /** The earliest day written (UTC day start); null when nothing was. */
  firstDay: number | null;
}
```

- [ ] **Step 3: API wrapper and mutation**

`tauri-api.ts` in `bankAccountsApi` after `deleteBalanceRecord`:

```ts
  /** Balance records from an imported statement: the closing balance and, asked, every day with rows. */
  recordStatementBalances: (accountId: string, data: InsertStatementBalances) =>
    tauriInvoke<StatementBalancesOutcome>('record_statement_balances', { accountId, data }),
```

(import both types from `@shared/schema`). `use-balance-records.ts`:

```ts
/**
 * Balance records from an imported statement (spec 2026-12-06 C4): one call writes the closing
 * balance and, when asked, the balance of every day with rows. Rule 7 through
 * `refreshAccountThenTheRest`: the account's own queries are fresh when it resolves; the snapshot,
 * the history and every other money-flow query follow without holding the import's last step.
 * No toast of its own: the caller says what was kept.
 */
export function useRecordStatementBalances(accountId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: InsertStatementBalances) => {
      if (!accountId) throw new Error('validation.accountRequired');
      return bankAccountsApi.recordStatementBalances(accountId, data);
    },
    onSuccess: () => refreshAccountThenTheRest(queryClient),
  });
}
```

- [ ] **Step 4: i18n (`common`, ten locales)**

`validation.statementHistoryNeedsClosing` — cs: "Historii zůstatku z výpisu lze zapsat jen spolu se zůstatkem z výpisu." en: "The balance history from a statement can only be recorded together with the statement balance."

- [ ] **Step 5: ADR 0038 and the database catalog**

Check `docs/architecture/decisions/README.md` for the next free number (0038 unless another package took it first; then use the next). Write `0038-balance-history-from-statement-balances.md` (house template: Date 2026-12-06, Status Accepted; builds on 0016):

- **Context:** a first-day profile ends with one dot after a year of statements is imported; the bank states a balance after every line in many CSVs and we store it per row; balance records are one per account and day (`manual` / `statement`), and a new record for a day replaced the old whatever its source; undoing an import left its record behind with the link cleared. Alternatives rejected: balances computed from movements (a number the bank never stated; anti-goal), interpolation, using CAMT/MT940/OFX/QIF opening balances (deferred, open point 1), a migration with a per-day table (records already carry source and batch).
- **Decision:** (1) A second way a record comes to exist: from a statement's own balances, one per day with rows, the balance after the day's last line in the statement's order (`statement_balances::newest_first`, the rule the import's closing balance uses), in the account's currency, `source = 'statement'`, `source_batch_id` = the batch. (2) Which one wins: a hand-entered record is never replaced by a statement; a statement record is replaced by a later statement on the same day; editing a record by hand makes it `manual`. (3) A day is written only when all the account's transactions of that day came from this import. (4) The closing balance (first checkbox) goes through the same write and the same rule; the history needs it, so the current balance changes only through it. (5) Undo removes the batch's records still marked `statement`, refreshes the account and rebuilds the history from the earliest removed day (open point 10). (6) The history rebuild covers the days from the first written record on (`history_plan::balance_record_job`), queued; the UI does not wait. (7) Only per-row balances count in this version.
- **Consequences:** a year-long CSV with a balance column draws a year on the Overview; the account history can hold hundreds of `statement` records (the desktop and phone mark only each import's newest one and draw the rest as a line; the phone draws it dashed); sync: records are plain synced rows with natural ids, two devices importing the same statement write the same ids; an undo on one device and a hand edit of the same record on another meet as a delete and an update under the engine's row rules (no rewrite relative to stored values, rule 11 does not apply); a day shared with another import keeps its earlier record.

Add the index row to `README.md` ("Balance history from a statement's own balances | 2026-12-06 | Accepted; adds a record source to 0016"). In `docs/architecture/database.md` amend the `bank_balance_records` row's sentence "recording the same day replaces the row" to: "recording the same day by hand replaces the row; a statement write (`statement_balances`, ADR 0038) never replaces a `manual` row and replaces a `statement` one; undoing an import deletes its `statement` rows".

- [ ] **Step 6: Gates and commit**

```bash
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test --lib services::statement_balances && cd ..
npm run lint && npm run typecheck && npm run format:check && npm test
git add src-tauri/src/commands/bank_accounts.rs src-tauri/src/lib.rs src-tauri/src/bindings.rs shared/generated-types.ts shared/schema.ts src/lib/tauri-api.ts src/hooks/use-balance-records.ts src/components/bank-accounts/csv-import/import-config.test.ts src/i18n/locales/*/common.json docs/architecture/decisions/0038-balance-history-from-statement-balances.md docs/architecture/decisions/README.md docs/architecture/database.md
git commit -m "feat(import): record_statement_balances command, undo rebuilds history, ADR 0038

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

(Add `src/mobile/lib/import-flow.test.ts` to `git add` if its fixture changed.)

---

### Task 4: Unknown CSV on the desktop: the content guess and the summary (C2)

**Files:**
- Create: `src/components/bank-accounts/csv-import/column-guess.ts`, `column-guess.test.ts`, `ColumnSummary.tsx`
- Modify: `src/mobile/lib/recognition.ts:44-80` (move `mappingFromInferred` out, re-export it)
- Modify: `src/components/bank-accounts/StatementImportDialog.tsx` (`inspectFile` :184-233, the `onCsvFile` callback :172, body :502-525, footer :600-613)
- Modify: `src/i18n/locales/*/bank_accounts.json`

**Interfaces:**
- Consumes: `bankAccountsApi.inferCsvColumns(filePath, { delimiter, headerRow, encoding, country })`; `mappingFromInspection`, `isMappingComplete`, `uniqueHeaders`, `EMPTY_MAPPING`, `AUTO_VALUE`, `MappingState` from `import-config.ts`; `ConfidenceMark` from `ColumnSelect.tsx`; `useCsvPreview`'s `preview.rows`.
- Produces: `SURE_CONFIDENCE = 0.9`; `mappingFromInferred(inferred, inspection): MappingState` (moved, unchanged); `type GuessField = 'date' | 'amount' | 'debit' | 'credit' | 'balance' | 'currency' | 'counterparty' | 'counterpartyIban' | 'transactionId'`; `interface ColumnGuess { mapping: MappingState; confidence: Partial<Record<GuessField, number>>; fromContent: GuessField[] }`; `guessColumns(inspection: CsvPreviewResult, inferred: InferredColumns): ColumnGuess`; `type ColumnStepView = 'summary' | 'form'`; `columnStepView(guess, inspection, inferred): ColumnStepView`; `interface GuessRow { field: GuessField | 'description'; columns: string[]; confidence: number | null }`; `guessRows(guess: ColumnGuess): GuessRow[]`; component `ColumnSummary({ rows, previewRows, previewLoading, accountCurrency, locale })`.

The rule (spec C2): columns come from the headers and, where a header says nothing, from the content (the existing `infer_csv_columns`, no second guesser). The summary shows when no preset matched, the mapping is complete, the date and the amount (or both sides of a pair) are sure (≥ 0.9, the same "sure" tier the form's confidence marks use), the date's day/month order is known, and the running balance did not prove the amounts' signs reversed. Anything else opens today's full form, prefilled with the same guess. A content date whose day and month cannot be told is not taken (the form then asks for the date, as the phone does).

- [ ] **Step 1: Failing tests** — `column-guess.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { CsvPreviewResult, InferredColumns, InferredField } from '@shared/schema';
import { columnStepView, guessColumns, guessRows, SURE_CONFIDENCE } from './column-guess';

const field = (column: string, confidence = 0.95): InferredField => ({ column, confidence });
const HEADERS = ['Kdy', 'Kolik', 'Komu', 'Zpráva', 'Stav účtu'];

const inspection = (patch: Partial<CsvPreviewResult> = {}): CsvPreviewResult => ({
  headers: HEADERS,
  sampleRows: [['01.12.2025', '-842,00', 'Albert', 'nákup', '47 912,00']],
  totalRows: 453,
  delimiter: ';',
  suggestedMappings: {},
  headerRow: 0,
  detectedPresetId: null,
  dateFormat: '%d.%m.%Y',
  dateFormatAmbiguous: false,
  decimalSeparator: ',',
  encoding: 'UTF-8',
  suggestedDescriptionColumns: [],
  suggestedRowFilter: null,
  ...patch,
});

const inferred = (patch: Partial<InferredColumns> = {}): InferredColumns => ({
  date: field('Kdy'),
  dateFormat: '%d.%m.%Y',
  dateAmbiguous: false,
  amount: field('Kolik'),
  debit: null,
  credit: null,
  balance: field('Stav účtu', 0.9),
  signCheck: 'verified',
  currency: null,
  counterpartyIban: null,
  counterparty: field('Komu', 0.8),
  transactionId: null,
  description: ['Zpráva'],
  decimalSeparator: ',',
  ...patch,
});

describe('guessColumns', () => {
  it('fills from the content where the headers say nothing', () => {
    const guess = guessColumns(inspection(), inferred());
    expect(guess.mapping.dateColumn).toBe('Kdy');
    expect(guess.mapping.amountColumn).toBe('Kolik');
    expect(guess.mapping.balanceColumn).toBe('Stav účtu');
    expect(guess.mapping.descriptionColumns).toEqual(['Zpráva']);
    expect(guess.fromContent).toContain('date');
    expect(guess.confidence.amount).toBe(0.95);
  });

  it('keeps a header guess and its confidence over the content', () => {
    const guess = guessColumns(
      inspection({ suggestedMappings: { amount: ['Stav účtu', 0.7] } }),
      inferred()
    );
    expect(guess.mapping.amountColumn).toBe('Stav účtu');
    expect(guess.confidence.amount).toBe(0.7);
    // The content's balance is the column the header took: it is not used twice
    expect(guess.mapping.balanceColumn).toBe('');
  });

  it('does not take a content date whose day and month cannot be told', () => {
    const guess = guessColumns(inspection(), inferred({ dateAmbiguous: true }));
    expect(guess.mapping.dateColumn).toBe('');
  });

  it('takes a content pair whole', () => {
    const guess = guessColumns(
      inspection(),
      inferred({ amount: null, debit: field('Kolik'), credit: field('Komu') })
    );
    expect([guess.mapping.debitColumn, guess.mapping.creditColumn]).toEqual(['Kolik', 'Komu']);
  });
});

describe('columnStepView', () => {
  const view = (insp = inspection(), inf = inferred()) =>
    columnStepView(guessColumns(insp, inf), insp, inf);

  it('shows the summary when the date and the amount are sure', () => {
    expect(SURE_CONFIDENCE).toBe(0.9);
    expect(view()).toBe('summary');
  });

  it('opens the form when a required column is not sure or missing', () => {
    expect(view(inspection(), inferred({ date: field('Kdy', 0.85) }))).toBe('form');
    expect(view(inspection(), inferred({ amount: null }))).toBe('form');
    expect(
      view(inspection(), inferred({ amount: null, debit: field('Kolik'), credit: field('Komu', 0.8) }))
    ).toBe('form');
  });

  it('opens the form when the date order is open or the signs are reversed', () => {
    expect(view(inspection(), inferred({ dateAmbiguous: true }))).toBe('form');
    const headerDate = inspection({
      suggestedMappings: { date: ['Kdy', 0.95] },
      dateFormatAmbiguous: true,
    });
    expect(view(headerDate)).toBe('form');
    expect(view(inspection(), inferred({ signCheck: 'inverted' }))).toBe('form');
  });

  it('never replaces a matched preset', () => {
    expect(view(inspection({ detectedPresetId: 'cz-fio' }))).toBe('form');
  });
});

describe('guessRows', () => {
  it('lists what was found, required fields first', () => {
    const rows = guessRows(guessColumns(inspection(), inferred()));
    expect(rows.map((r) => r.field)).toEqual(['date', 'amount', 'counterparty', 'description', 'balance']);
    expect(rows[0]).toEqual({ field: 'date', columns: ['Kdy'], confidence: 0.95 });
    expect(rows[3]).toEqual({ field: 'description', columns: ['Zpráva'], confidence: null });
  });
});
```

Run: `npx vitest run src/components/bank-accounts/csv-import/column-guess.test.ts` — Expected: FAIL (`./column-guess` missing).

- [ ] **Step 2: Implement `column-guess.ts`**

Move `mappingFromInferred` (with its doc comment) from `src/mobile/lib/recognition.ts` verbatim; in `recognition.ts` replace it with `export { mappingFromInferred } from '@/components/bank-accounts/csv-import/column-guess';` and import it from there where `recognition.ts` uses it. Then:

```ts
/** "Sure" in the form's confidence marks (`suggestionConfidence`): only then a column goes unasked. */
export const SURE_CONFIDENCE = 0.9;

export type GuessField =
  | 'date' | 'amount' | 'debit' | 'credit' | 'balance' | 'currency'
  | 'counterparty' | 'counterpartyIban' | 'transactionId';

type ColumnKey = Exclude<
  keyof MappingState,
  'descriptionColumns' | 'dateFormat' | 'decimalSeparator' | 'rowFilterEnabled'
>;

const FIELD_COLUMN: Record<GuessField, ColumnKey> = {
  date: 'dateColumn', amount: 'amountColumn', debit: 'debitColumn', credit: 'creditColumn',
  balance: 'balanceColumn', currency: 'currencyColumn', counterparty: 'counterpartyColumn',
  counterpartyIban: 'counterpartyIbanColumn', transactionId: 'transactionIdColumn',
};

/** The `suggestedMappings` role of each field (the headers' guess). */
const HEADER_ROLE: Record<GuessField, string> = {
  date: 'date', amount: 'amount', debit: 'debit', credit: 'credit', balance: 'balance',
  currency: 'currency', counterparty: 'counterparty', counterpartyIban: 'counterparty_iban',
  transactionId: 'transactionId',
};

export interface ColumnGuess {
  mapping: MappingState;
  /** 0..1 per filled field, from the source that filled it. */
  confidence: Partial<Record<GuessField, number>>;
  /** Fields the content filled because the headers said nothing. */
  fromContent: GuessField[];
}

const amountFilled = (m: MappingState) =>
  m.amountColumn !== '' || (m.debitColumn !== '' && m.creditColumn !== '');

/**
 * Spec 2026-12-06 C2: the columns of a CSV from its headers (`suggestedMappings`) and, where a
 * header says nothing, from its content (`infer_csv_columns`). A column is used once; the amount
 * comes whole from one source (a single column or both sides of a pair); a content date whose day
 * and month cannot be told is left for the person.
 */
export function guessColumns(inspection: CsvPreviewResult, inferred: InferredColumns): ColumnGuess {
  const headers = mappingFromInspection(inspection);
  const content = mappingFromInferred(inferred, inspection);
  let mapping: MappingState = { ...headers };
  const confidence: Partial<Record<GuessField, number>> = {};
  const fromContent: GuessField[] = [];
  for (const field of Object.keys(FIELD_COLUMN) as GuessField[]) {
    if (mapping[FIELD_COLUMN[field]] !== '') {
      confidence[field] = inspection.suggestedMappings[HEADER_ROLE[field]]?.[1] ?? 0;
    }
  }
  const used = () =>
    new Set<string>(
      [...(Object.values(FIELD_COLUMN) as ColumnKey[]).map((k) => mapping[k]), ...mapping.descriptionColumns]
        .filter((c) => c !== '')
    );
  const take = (field: GuessField) => {
    const column = content[FIELD_COLUMN[field]];
    if (column === '' || mapping[FIELD_COLUMN[field]] !== '' || used().has(column)) return;
    mapping = { ...mapping, [FIELD_COLUMN[field]]: column };
    confidence[field] = inferred[field]?.confidence ?? 0;
    fromContent.push(field);
  };
  if (!inferred.dateAmbiguous) {
    take('date');
    if (fromContent.includes('date')) mapping = { ...mapping, dateFormat: content.dateFormat };
  }
  if (!amountFilled(headers)) {
    if (content.amountColumn !== '') take('amount');
    else if (content.debitColumn !== '' && content.creditColumn !== '') {
      take('debit');
      take('credit');
    }
  }
  for (const field of ['balance', 'currency', 'counterparty', 'counterpartyIban', 'transactionId'] as const) {
    take(field);
  }
  if (mapping.descriptionColumns.length === 0) {
    const taken = used();
    mapping = { ...mapping, descriptionColumns: content.descriptionColumns.filter((c) => !taken.has(c)) };
  }
  return { mapping, confidence, fromContent };
}

export type ColumnStepView = 'summary' | 'form';

/**
 * Spec 2026-12-06 C2: the short summary for a file no preset describes when the date and the
 * amount (or both sides of a pair) are sure, the date's day/month order is known and the running
 * balance did not prove the amounts' signs reversed; else today's full form.
 */
export function columnStepView(
  guess: ColumnGuess,
  inspection: Pick<CsvPreviewResult, 'detectedPresetId' | 'dateFormatAmbiguous'>,
  inferred: Pick<InferredColumns, 'signCheck' | 'amount' | 'debit' | 'credit'>
): ColumnStepView {
  const { mapping, confidence, fromContent } = guess;
  if (inspection.detectedPresetId !== null || !isMappingComplete(mapping)) return 'form';
  const sure = (field: GuessField) => (confidence[field] ?? 0) >= SURE_CONFIDENCE;
  if (!sure('date')) return 'form';
  if (mapping.amountColumn !== '' ? !sure('amount') : !(sure('debit') && sure('credit'))) return 'form';
  if (!fromContent.includes('date') && inspection.dateFormatAmbiguous) return 'form';
  const checked =
    (mapping.amountColumn !== '' && mapping.amountColumn === inferred.amount?.column) ||
    (mapping.amountColumn === '' &&
      mapping.debitColumn === inferred.debit?.column &&
      mapping.creditColumn === inferred.credit?.column);
  if (checked && inferred.signCheck === 'inverted') return 'form';
  return 'summary';
}

export interface GuessRow {
  field: GuessField | 'description';
  columns: string[];
  /** null where no single confidence applies (the description columns). */
  confidence: number | null;
}

/** The summary's lines: date, the amount or its pair, then the optional fields that were found. */
export function guessRows({ mapping, confidence }: ColumnGuess): GuessRow[] {
  const one = (field: GuessField): GuessRow[] => {
    const column = mapping[FIELD_COLUMN[field]];
    return column === '' ? [] : [{ field, columns: [column], confidence: confidence[field] ?? null }];
  };
  const amount = mapping.amountColumn !== '' ? one('amount') : [...one('debit'), ...one('credit')];
  const description: GuessRow[] =
    mapping.descriptionColumns.length > 0
      ? [{ field: 'description', columns: [...mapping.descriptionColumns], confidence: null }]
      : [];
  return [
    ...one('date'), ...amount, ...one('counterparty'), ...one('counterpartyIban'),
    ...description, ...one('balance'), ...one('currency'), ...one('transactionId'),
  ];
}
```

Note: the test fixture's `inferred()` has no IBAN, so `counterpartyIban` does not appear in the expected list. Run Step 1's command; expect PASS; also `npx vitest run src/mobile/lib/recognition.test.ts` (the move) — PASS.

- [ ] **Step 3: The dialog**

In `StatementImportDialog.tsx`:

- New state: `const [columnView, setColumnView] = useState<ColumnStepView>('form');` and `const [guess, setGuess] = useState<ColumnGuess | null>(null);` (reset both in `reset()`).
- `inspectFile(path, options, { guess = false } = {})`: after `parsed` arrives (and the request is still the latest), when `guess && !parsed.detectedPresetId`, call `bankAccountsApi.inferCsvColumns(path, { delimiter: parsed.delimiter, headerRow: parsed.headerRow, encoding: parsed.encoding, country })` inside its own `try` (a failure keeps today's header mapping and the form). With an answer: `const g = guessColumns(parsed, inferred); const view = columnStepView(g, parsed, inferred);` set `mapping` to `g.mapping`, `dateConfirmed` to `g.fromContent.includes('date') || !parsed.dateFormatAmbiguous`, `setGuess(g)`, `setColumnView(view)`; the step is `'mapping'`. Without a guess, today's code runs unchanged and `columnView` is `'form'`.
- Only the first read of a file guesses: `onCsvFile: (path) => void inspectFile(path, { presetId: explicitPresetId }, { guess: true })`. Re-reads from the form (layout, encoding, preset) keep `guess: false`, so the form stays.
- Body for `step === 'mapping'`: `columnView === 'summary' && guess` → `<ColumnSummary rows={guessRows(guess)} previewRows={csvPreview.preview?.rows ?? []} previewLoading={csvPreview.isLoadingFirst} accountCurrency={account?.currency} locale={getLocale()} />`; else today's `<MappingStep … />`.
- Footer for `step === 'mapping'` and the summary: a ghost `Button` with `className="mr-auto"` "Upravit sloupce" (`csvImport.editColumns`, exists) → `setColumnView('form')`; ghost "Zpět" (`handleBack`); primary "Vypadá to dobře" (`csvImport.guess.looksRight`) → `setStep('preview')`, `disabled={!canPreview}`, `loading={isInspecting}`. The form's footer is unchanged. Back from the preview returns to the view that was shown (the state is kept).

`ColumnSummary.tsx` (named export), structure after the prototype's "map" step:

- A done line: `grid size-11 place-items-center rounded-full bg-gain-soft text-gain` with `Check` (as `ImportResultStep`'s head), beside it `<b className="text-body font-650 text-ink">{t('csvImport.guess.title')}</b>` and `<small className="block text-caption text-ink-3">{t('csvImport.guess.lead')}</small>`.
- A list (`<dl>`), one row per `GuessRow`: `grid grid-cols-[140px_minmax(0,1fr)_auto] items-center gap-3 border-b border-line-soft py-2 text-table`; `<dt className="text-ink-3">{t(`csvImport.guess.fields.${row.field}`)}</dt>`, `<dd className="min-w-0 font-600 text-ink [overflow-wrap:anywhere]">„{columns joined with ", "}“</dd>` (the quotes come from the locale: key `csvImport.guess.column` `„{{column}}“` cs / `"{{column}}"` en), and `<ConfidenceMark confidence={…} />` from `ColumnSelect.tsx` with `{ level: c >= 0.9 ? 'high' : 'medium', percent: Math.round(c * 100) }` when `confidence >= 0.7`, nothing otherwise.
- "Prvních pár řádků" (`csvImport.guess.rows`, `text-caption font-700 text-ink-2 mt-4 mb-1.5`), then the first three `previewRows` with `status === 'ok'` in a small table (`rounded-r3 border border-line`, rows `grid grid-cols-[90px_minmax(0,1fr)_auto] gap-3 px-3 py-2 text-table`): `fmt.day(row.bookingDate)`, `row.counterparty ?? row.description`, the amount through `formatPreviewAmount` (`import-config.ts`) with `num`, `text-gain` for income. While `previewLoading`, three `skeleton h-4` rows.

i18n (`bank_accounts`, ten locales): `csvImport.guess.title` cs "Sloupce jsme poznali" / en "We recognised the columns"; `csvImport.guess.lead` cs "Tuhle banku Moony nezná, ale podle hlaviček a obsahu souboru to vypadá takhle. Zkontrolujte pár řádků pod tím." / en "Moony does not know this bank, but from the headers and the content of the file it looks like this. Check the few rows below."; `csvImport.guess.fields.date` "Datum" / "Date"; `.amount` "Částka" / "Amount"; `.debit` "Výdaje" / "Money out"; `.credit` "Příjmy" / "Money in"; `.counterparty` "Protistrana" / "Counterparty"; `.counterpartyIban` "Účet protistrany" / "Counterparty account"; `.description` "Zpráva" / "Message"; `.balance` "Zůstatek" / "Balance"; `.currency` "Měna" / "Currency"; `.transactionId` "ID pohybu" / "Transaction ID"; `csvImport.guess.column` cs "„{{column}}“" / en "“{{column}}”"; `csvImport.guess.rows` cs "Prvních pár řádků" / en "The first few rows"; `csvImport.guess.looksRight` cs "Vypadá to dobře" / en "Looks good".

- [ ] **Step 4: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/components/bank-accounts/csv-import/column-guess.ts src/components/bank-accounts/csv-import/column-guess.test.ts src/components/bank-accounts/csv-import/ColumnSummary.tsx src/components/bank-accounts/StatementImportDialog.tsx src/mobile/lib/recognition.ts src/i18n/locales/*/bank_accounts.json
git commit -m "feat(import): unknown CSV opens on a summary when its columns are sure

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 5: "Kde ten soubor vezmu?" on both platforms (C1)

**Files:**
- Create: `src/components/bank-accounts/csv-import/WhereToGetFile.tsx`, `src/mobile/components/import/WhereToGetFile.tsx`
- Modify: `src/components/bank-accounts/csv-import/FileSelectStep.tsx:82-101`, `src/mobile/components/import/StageBodies.tsx:23-37` (`PickBody`)
- Modify: `src/i18n/locales/*/bank_accounts.json`, `src/i18n/locales/*/mobile.json`

**Interfaces:**
- Consumes: nothing new.
- Produces: `WhereToGetFile()` (desktop), `WhereToGetFileFold()` (phone); the five help lines live once in `bank_accounts:csvImport.where.*`.

- [ ] **Step 1: Desktop fold-out**

`WhereToGetFile` renders a native `<details>` (keyboard and screen readers for free) under the drop zone's format line in `FileSelectStep` (right column, after the `statementImport.supportedFormats` paragraph): `<details className="mt-4 rounded-r3 border border-line bg-paper px-4 py-3 text-caption">`, `<summary className="cursor-pointer font-600 text-ink">` with `t('csvImport.where.summary')`, then a `<dl className="mt-2 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5">` with five pairs: `<dt className="text-ink-4">` label, `<dd className="m-0 text-ink-2">` text, for `where`, `look`, `format`, `period`, `tip`. No bank names anywhere (owner decision 10).

- [ ] **Step 2: Phone fold-out and the share sentence**

`PickBody`: after `t('import.pick.lead')` and before `ReadsLine`, the share sentence as `ImportNote` (`tone="info"`, `Share2` icon is not part of `ImportNote`; keep its `Info` icon): `t('import.pick.share')`. After `ReadsLine` and the bank guide (when there is one), `<WhereToGetFileFold />`: a full-width row button (`min-h-11 w-full flex items-center justify-between px-1 text-m-body text-ink`, `aria-expanded`, `ChevronDown` rotating 180° when open) labelled `tb('csvImport.where.summary')`; open, it shows the same five pairs stacked (label `text-m-caption text-ink-4`, text `text-m-sub text-ink-2`, `mb-2`), wrapping, never truncated.

- [ ] **Step 3: i18n**

`bank_accounts` (ten locales): `csvImport.where.summary` cs "Kde ten soubor vezmu?" / en "Where do I get the file?"; `csvImport.where.whereLabel` "Kde" / "Where"; `csvImport.where.whereText` cs "V internetovém bankovnictví otevřete historii plateb svého účtu" / en "In your online banking, open the payment history of your account"; `csvImport.where.lookLabel` "Co hledat" / "What to look for"; `csvImport.where.lookText` cs "Tlačítko „Export“, „Stáhnout“ nebo „Výpis“" / en "A button called “Export”, “Download” or “Statement”"; `csvImport.where.formatLabel` "Formát" / "Format"; `csvImport.where.formatText` cs "CSV, případně CAMT.053, MT940, OFX nebo QIF" / en "CSV, otherwise CAMT.053, MT940, OFX or QIF"; `csvImport.where.periodLabel` "Období" / "Period"; `csvImport.where.periodText` cs "Co nejdelší, klidně celý rok" / en "As long as you can, a whole year is fine"; `csvImport.where.tipLabel` "Tip" / "Tip"; `csvImport.where.tipText` cs "Mobilní aplikace bank export často nemají; zkuste web banky" / en "Banking apps on phones often have no export; try your bank's website". Translators keep "Export / Download / Statement" as the words a bank in that language would use.

`mobile` (ten locales): `import.pick.share` cs "Nebo otevřete výpis v bankovní aplikaci a nasdílejte ho do Moony." / en "Or open the statement in your banking app and share it to Moony."

- [ ] **Step 4: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/components/bank-accounts/csv-import/WhereToGetFile.tsx src/components/bank-accounts/csv-import/FileSelectStep.tsx src/mobile/components/import/WhereToGetFile.tsx src/mobile/components/import/StageBodies.tsx src/i18n/locales/*/bank_accounts.json src/i18n/locales/*/mobile.json
git commit -m "feat(import): generic help for getting a statement file

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 6: The ending and the balance checkboxes, shared rules and the desktop (C3, C4 UI)

**Files:**
- Create: `src/components/bank-accounts/csv-import/import-ending.ts`, `import-ending.test.ts`, `use-statement-balance-choice.ts`, `BalanceOptions.tsx`
- Create: `src/utils/import-balance-choice.ts`, `import-balance-choice.test.ts`, `src/utils/cashflow-link.ts`, `cashflow-link.test.ts`
- Modify: `src/components/bank-accounts/csv-import/ImportResultStep.tsx` (rewrite of the body), `src/components/bank-accounts/StatementImportDialog.tsx` (done footer, `handleClose`, `handleShowImported`, `handleReviewUncategorized`)
- Delete: `src/components/bank-accounts/csv-import/NextSteps.tsx`
- Modify: `src/components/bank-accounts/csv-import/import-config.ts:566-612` + test (delete `NextStepId`, `NextStepContext`, `nextStepsFor`; `balanceDiffers` too when nothing else imports it), `use-csv-import-mutations.ts:74-82` (delete `useRecordBalance`)
- Modify: `src/pages/Cashflow.tsx:110-128`
- Modify: `src/i18n/locales/*/bank_accounts.json`

**Interfaces:**
- Consumes: `useRecordStatementBalances` (Task 3), `useBankAccount`, `useAuth().isDemo`, `useEnableRulePack`, `readSetting` / `writeSetting` / `deviceStorage` (`src/utils/device-storage.ts`), `monthOffsetOf` (`src/utils/period.ts`).
- Produces:
  - `src/utils/import-balance-choice.ts`: `interface BalanceChoice { closing: boolean; history: boolean }`, `interface StoredBalanceChoice { closing: boolean | null; history: boolean | null }`, `IMPORT_BALANCE_CLOSING_KEY = 'moony-import-balance-closing'`, `IMPORT_BALANCE_HISTORY_KEY = 'moony-import-balance-history'`, `readBalanceChoice(storage?: ReadableStorage | null): StoredBalanceChoice`, `rememberBalanceChoice(choice: Partial<BalanceChoice>, storage?: WritableStorage | null): void`.
  - `import-ending.ts`: `interface ImportEnding { cashflowDay: number | null; uncategorized: number; categorized: number; duplicates: number; errors: number; promoted: number }`, `importEnding(result: CsvImportResult): ImportEnding`, `interface BalanceOffer { closing: boolean; history: boolean }`, `balanceOffer(result: Pick<CsvImportResult, 'statementBalance' | 'rowBalanceDays'>, accountCurrency: string | null | undefined): BalanceOffer`, `initialBalanceChoice(offer: BalanceOffer, stored: StoredBalanceChoice): BalanceChoice`, `withClosing(choice: BalanceChoice, on: boolean): BalanceChoice`, `statementBalancesInput(result: CsvImportResult, accountBalanceAsOf: number | null, offer: BalanceOffer, choice: BalanceChoice): InsertStatementBalances | null`, `closingEffect(statementAsOf: number, accountBalanceAsOf: number | null): 'current' | 'history'`, `choiceToRemember(offer: BalanceOffer, choice: BalanceChoice): Partial<BalanceChoice>`.
  - `cashflow-link.ts`: `cashflowMonthPath(day: number): string` (`/reports/cashflow?month=YYYY-MM`), `monthFromSearch(search: string): number | null`.
  - `use-statement-balance-choice.ts`: `useStatementBalanceChoice({ result, accountId }: { result: CsvImportResult | null; accountId: string | undefined }): StatementBalanceChoice` where `interface StatementBalanceChoice { offer: BalanceOffer; choice: BalanceChoice; account: BankAccount | null | undefined; setClosing(on: boolean): void; setHistory(on: boolean): void; commit(): Promise<boolean>; isCommitting: boolean }`.
  - `BalanceOptions({ balance, result, locale })` (desktop checkboxes).

- [ ] **Step 1: Failing tests**

`src/utils/import-balance-choice.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  IMPORT_BALANCE_CLOSING_KEY,
  IMPORT_BALANCE_HISTORY_KEY,
  readBalanceChoice,
  rememberBalanceChoice,
} from './import-balance-choice';

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
};

describe('remembered balance choice', () => {
  it('reads nothing on a fresh device', () => {
    expect(readBalanceChoice(memory())).toEqual({ closing: null, history: null });
  });

  it('writes and reads back each checkbox on its own', () => {
    const storage = memory();
    rememberBalanceChoice({ closing: false }, storage);
    expect(readBalanceChoice(storage)).toEqual({ closing: false, history: null });
    rememberBalanceChoice({ history: true }, storage);
    expect(readBalanceChoice(storage)).toEqual({ closing: false, history: true });
    expect(storage.data.get(IMPORT_BALANCE_HISTORY_KEY)).toBe('1');
  });

  it('treats an unknown stored value as not remembered and survives a missing storage', () => {
    const storage = memory();
    storage.setItem(IMPORT_BALANCE_CLOSING_KEY, 'yes');
    expect(readBalanceChoice(storage).closing).toBeNull();
    expect(readBalanceChoice(null)).toEqual({ closing: null, history: null });
    expect(() => rememberBalanceChoice({ closing: true }, null)).not.toThrow();
  });
});
```

`import-ending.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { CsvImportResult } from '@shared/schema';
import {
  balanceOffer,
  choiceToRemember,
  closingEffect,
  importEnding,
  initialBalanceChoice,
  statementBalancesInput,
  withClosing,
} from './import-ending';

const D_TO = Date.UTC(2026, 10, 30) / 1000;
const result = (patch: Partial<CsvImportResult> = {}): CsvImportResult => ({
  importedCount: 453,
  promotedCount: 0,
  statementBalance: { amount: '47912', currency: 'CZK', asOf: D_TO, line: 454, batchId: 'b1' },
  duplicateCount: 0,
  errorCount: 0,
  errors: [],
  duplicates: [],
  skippedDuplicates: [],
  skippedZero: 0,
  skippedFiltered: 0,
  dateRange: { from: Date.UTC(2025, 11, 1) / 1000, to: D_TO },
  uncategorizedCount: 27,
  lastBalance: '47912',
  suggestedRulePack: null,
  rowBalanceDays: 300,
  ...patch,
});

describe('importEnding', () => {
  it('leads to the newest month of the period and counts what is open', () => {
    expect(importEnding(result())).toEqual({
      cashflowDay: D_TO, uncategorized: 27, categorized: 426, duplicates: 0, errors: 0, promoted: 0,
    });
  });
  it('has no Cashflow lead when nothing was written', () => {
    expect(importEnding(result({ importedCount: 0, dateRange: null })).cashflowDay).toBeNull();
  });
});

describe('balanceOffer', () => {
  it('offers the closing balance in the account currency and the history only with row balances', () => {
    expect(balanceOffer(result(), 'czk')).toEqual({ closing: true, history: true });
    expect(balanceOffer(result({ rowBalanceDays: 0 }), 'CZK')).toEqual({ closing: true, history: false });
    expect(balanceOffer(result(), 'EUR')).toEqual({ closing: false, history: false });
    expect(balanceOffer(result({ statementBalance: null }), 'CZK')).toEqual({ closing: false, history: false });
  });
});

describe('initialBalanceChoice', () => {
  const all = { closing: true, history: true };
  it('starts with the closing on and the history off on a fresh device', () => {
    expect(initialBalanceChoice(all, { closing: null, history: null })).toEqual({ closing: true, history: false });
  });
  it('starts the way the last import left it', () => {
    expect(initialBalanceChoice(all, { closing: true, history: true })).toEqual(all);
    expect(initialBalanceChoice(all, { closing: false, history: true })).toEqual({ closing: false, history: false });
  });
  it('never starts an option that is not offered', () => {
    expect(initialBalanceChoice({ closing: true, history: false }, { closing: true, history: true }))
      .toEqual({ closing: true, history: false });
  });
  it('turning the closing off turns the history off', () => {
    expect(withClosing(all, false)).toEqual({ closing: false, history: false });
    expect(withClosing({ closing: false, history: false }, true)).toEqual({ closing: true, history: false });
  });
});

describe('statementBalancesInput', () => {
  it('sends the closing balance and the history when both are chosen', () => {
    expect(statementBalancesInput(result(), null, { closing: true, history: true }, { closing: true, history: true }))
      .toEqual({
        batchId: 'b1',
        closing: { amount: '47912', currency: 'CZK', asOf: D_TO, confirmUnknownAsOf: true },
        history: true,
      });
  });
  it('writes nothing without the closing balance', () => {
    expect(statementBalancesInput(result(), D_TO, { closing: true, history: true }, { closing: false, history: false }))
      .toBeNull();
  });
  it('never asks for a history that was not offered', () => {
    expect(statementBalancesInput(result(), D_TO, { closing: true, history: false }, { closing: true, history: true })?.history)
      .toBe(false);
  });
});

describe('closingEffect and choiceToRemember', () => {
  it('says whether the statement becomes the current balance', () => {
    expect(closingEffect(D_TO, null)).toBe('current');
    expect(closingEffect(D_TO, D_TO)).toBe('current');
    expect(closingEffect(D_TO, D_TO + 86400)).toBe('history');
  });
  it('remembers only what was shown', () => {
    expect(choiceToRemember({ closing: true, history: false }, { closing: false, history: false }))
      .toEqual({ closing: false });
    expect(choiceToRemember({ closing: false, history: false }, { closing: false, history: false })).toEqual({});
  });
});
```

`src/utils/cashflow-link.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { cashflowMonthPath, monthFromSearch } from './cashflow-link';

describe('cashflow month link', () => {
  it('names the month of a day and reads it back as the month start', () => {
    const day = Date.UTC(2026, 10, 30) / 1000;
    expect(cashflowMonthPath(day)).toBe('/reports/cashflow?month=2026-11');
    expect(monthFromSearch('?month=2026-11')).toBe(Date.UTC(2026, 10, 1) / 1000);
  });
  it('ignores a missing or unreadable month', () => {
    expect(monthFromSearch('')).toBeNull();
    expect(monthFromSearch('?month=2026-13')).toBeNull();
    expect(monthFromSearch('?month=nov')).toBeNull();
  });
});
```

Run: `npx vitest run src/utils/import-balance-choice.test.ts src/utils/cashflow-link.test.ts src/components/bank-accounts/csv-import/import-ending.test.ts`
Expected: FAIL (modules missing).

- [ ] **Step 2: Implement the pure modules**

`src/utils/import-balance-choice.ts`:

```ts
/**
 * The two balance checkboxes of an import's last step (spec 2026-12-06 C4), remembered per device:
 * the next import starts the way the last one was left. A per-device convenience in
 * `localStorage` through `device-storage.ts`; `null` means never chosen on this device.
 */
import { deviceStorage, readSetting, writeSetting, type ReadableStorage, type WritableStorage } from './device-storage';

export interface BalanceChoice {
  /** "Zapsat zůstatek z výpisu". */
  closing: boolean;
  /** "Dokreslit i zůstatek za celé období výpisu". */
  history: boolean;
}

export interface StoredBalanceChoice {
  closing: boolean | null;
  history: boolean | null;
}

export const IMPORT_BALANCE_CLOSING_KEY = 'moony-import-balance-closing';
export const IMPORT_BALANCE_HISTORY_KEY = 'moony-import-balance-history';

const flag = (value: string | null): boolean | null => (value === '1' ? true : value === '0' ? false : null);

/** `null` = no usable storage (the tests' "blocked site data"); omitted = this device's. */
export function readBalanceChoice(
  storage: ReadableStorage | null = deviceStorage() ?? null
): StoredBalanceChoice {
  const store = storage ?? undefined;
  return {
    closing: flag(readSetting(IMPORT_BALANCE_CLOSING_KEY, store)),
    history: flag(readSetting(IMPORT_BALANCE_HISTORY_KEY, store)),
  };
}

export function rememberBalanceChoice(
  choice: Partial<BalanceChoice>,
  storage: WritableStorage | null = deviceStorage() ?? null
): void {
  const store = storage ?? undefined;
  if (choice.closing !== undefined) {
    writeSetting(IMPORT_BALANCE_CLOSING_KEY, choice.closing ? '1' : '0', store);
  }
  if (choice.history !== undefined) {
    writeSetting(IMPORT_BALANCE_HISTORY_KEY, choice.history ? '1' : '0', store);
  }
}
```

(A default parameter replaces an explicit `undefined`, which is why "no storage" is `null`: `readSetting` / `writeSetting` then get `undefined` and fall back without touching `localStorage`.)

`import-ending.ts`:

```ts
/**
 * The import's last step (spec 2026-12-06 C3 and C4), pure: what the one-line ending says, where
 * "Podívat se, kam šly peníze" leads, which balance options are offered and how they start, and the
 * write the step sends when the person leaves it.
 */
import type { CsvImportResult, InsertStatementBalances } from '@shared/schema';
import type { BalanceChoice, StoredBalanceChoice } from '@/utils/import-balance-choice';

export interface ImportEnding {
  /** A day of the newest month of the imported period; null when nothing was written. */
  cashflowDay: number | null;
  uncategorized: number;
  categorized: number;
  /** Shown only when not zero. */
  duplicates: number;
  errors: number;
  promoted: number;
}

export function importEnding(result: CsvImportResult): ImportEnding {
  const written = result.importedCount + result.promotedCount > 0;
  return {
    cashflowDay: written && result.dateRange ? result.dateRange.to : null,
    uncategorized: result.uncategorizedCount,
    categorized: Math.max(0, result.importedCount - result.uncategorizedCount),
    duplicates: result.skippedDuplicates.length,
    errors: result.errorCount,
    promoted: result.promotedCount,
  };
}

export interface BalanceOffer {
  /** The statement states a closing balance in the account's currency. */
  closing: boolean;
  /** Its rows carried their balance too (only a CSV with a balance column today). */
  history: boolean;
}

export function balanceOffer(
  result: Pick<CsvImportResult, 'statementBalance' | 'rowBalanceDays'>,
  accountCurrency: string | null | undefined
): BalanceOffer {
  const statement = result.statementBalance;
  const closing =
    statement != null &&
    accountCurrency != null &&
    statement.currency.toUpperCase() === accountCurrency.toUpperCase();
  return { closing, history: closing && result.rowBalanceDays > 0 };
}

/**
 * The closing balance starts on (open point 2) unless this device last left it off; the history
 * starts off unless this device last left it on (owner decision 5). An option not offered is off,
 * and the history needs the closing balance.
 */
export function initialBalanceChoice(offer: BalanceOffer, stored: StoredBalanceChoice): BalanceChoice {
  const closing = offer.closing && (stored.closing ?? true);
  return { closing, history: offer.history && closing && (stored.history ?? false) };
}

/** The first checkbox; off, it takes the second with it. */
export function withClosing(choice: BalanceChoice, on: boolean): BalanceChoice {
  return { closing: on, history: on ? choice.history : false };
}

export function statementBalancesInput(
  result: CsvImportResult,
  accountBalanceAsOf: number | null,
  offer: BalanceOffer,
  choice: BalanceChoice
): InsertStatementBalances | null {
  const statement = result.statementBalance;
  if (!statement || !offer.closing || !choice.closing) return null;
  return {
    batchId: statement.batchId,
    closing: {
      amount: statement.amount,
      currency: statement.currency,
      asOf: statement.asOf,
      confirmUnknownAsOf: accountBalanceAsOf == null,
    },
    history: offer.history && choice.history,
  };
}

/** Whether the statement balance becomes the account's current one or goes into its history. */
export function closingEffect(statementAsOf: number, accountBalanceAsOf: number | null): 'current' | 'history' {
  return accountBalanceAsOf != null && statementAsOf < accountBalanceAsOf ? 'history' : 'current';
}

/** What the device remembers: only the checkboxes that were shown. */
export function choiceToRemember(offer: BalanceOffer, choice: BalanceChoice): Partial<BalanceChoice> {
  return {
    ...(offer.closing && { closing: choice.closing }),
    ...(offer.history && { history: choice.history }),
  };
}
```

`src/utils/cashflow-link.ts`:

```ts
/** The desktop Cashflow on one month (`?month=YYYY-MM`), e.g. the import's "kam šly peníze". */
export function cashflowMonthPath(day: number): string {
  const date = new Date(day * 1000);
  const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  return `/reports/cashflow?month=${month}`;
}

/** UTC midnight of the first day of `?month=YYYY-MM`; null when absent or unreadable. */
export function monthFromSearch(search: string): number | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(new URLSearchParams(search).get('month') ?? '');
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, 1) / 1000 : null;
}
```

Run Step 1's command; expect PASS.

- [ ] **Step 3: The hook**

`use-statement-balance-choice.ts`:

- `const { account } = useBankAccount(accountId); const { isDemo } = useAuth(); const [stored] = useState(readBalanceChoice);`
- `const offer = result ? balanceOffer(result, account?.currency) : { closing: false, history: false };`
- The person's picks are kept per batch so a new import starts fresh: `const batchId = result?.statementBalance?.batchId ?? null; const [picked, setPicked] = useState<{ batchId: string | null; choice: BalanceChoice } | null>(null); const choice = picked && picked.batchId === batchId ? picked.choice : initialBalanceChoice(offer, stored);`
- `setClosing(on)` → `setPicked({ batchId, choice: withClosing(choice, on) })`; `setHistory(on)` → `setPicked({ batchId, choice: { ...choice, history: on && choice.closing } })`.
- `const write = useRecordStatementBalances(accountId); const committed = useRef<string | null>(null);`
- `commit()`: returns `true` at once when `!result` or `committed.current === batchId`. Else builds `statementBalancesInput(result, account?.balanceAsOf ?? null, offer, choice)`; when it is not null, `await write.mutateAsync(input)` inside `try`; on success, when `outcome.keptManual > 0`, `toast(t('csvImport.balance.keptManual', { count: outcome.keptManual }))`; on error `toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) })` and `return false`. Then `if (!isDemo) rememberBalanceChoice(choiceToRemember(offer, choice));`, `committed.current = batchId`, `return true`.
- `isCommitting: write.isPending`.

- [ ] **Step 4: Desktop result step and dialog**

`ImportResultStep` props become `{ kind, accountId, importedAccountId, result, account, locale, manualCount, balance: StatementBalanceChoice, onAutoCategorize?, onClose }` (`fileName`, `onShowImported`, `onReviewUncategorized` go; the footer owns the two actions). One column, top to bottom:

1. The done line (prototype `.done-line`): the existing `size-11` gain-soft circle with `Check`, then `<b className="text-[18px] font-650 tracking-[-0.03em] text-ink">` `t('csvImport.ending.imported', { count: result.importedCount })` (or `csvImport.done.nothing` when nothing was written), and under it one `<p className="m-0 mt-1 text-caption text-ink-3">` joining with ` · `: `csvImport.ending.period` (`from`/`to` via `fmt.day`), `csvImport.ending.categorized` (count `ending.categorized`, only when > 0), `csvImport.ending.promoted` (only when > 0), then either `csvImport.ending.clean` (duplicates and errors both 0) or `csvImport.ending.duplicates` / `csvImport.ending.errors` (each only when > 0). `readiness.oneTimeChoices` follows as today when `manualCount > 0`.
2. "Open {account}" (`statementImport.openAccount`) as today when the import went to another account.
3. The quiet notes (`forcedDuplicatesNote`, `skippedZeroNote`, `skippedFilteredNote`) and the two `MessageList`s (duplicate details, error details), unchanged.
4. The suggested rule pack, when `result.suggestedRulePack` and not another account: one row `flex items-center gap-3 border-y border-line-soft py-[11px] text-table` with `csvImport.next.rulePack` / `csvImport.next.rulePackHint` and an outline `sm` button `csvImport.nextRows.rulePackAction` (the `handleRulePack` of `NextSteps.tsx`, moved here with `useEnableRulePack`; done → `Check` and muted text).
5. `<BalanceOptions balance={balance} result={result} locale={locale} />` when `result.statementBalance` is not null.

`BalanceOptions` (prototype `.opt-box`): `rounded-r3 border border-line bg-paper` box, head `px-4 pt-3 text-caption font-700 text-ink-2` `csvImport.balance.title`. Two `<label>` rows `flex items-start gap-3 px-4 py-3` with the shadcn `Checkbox` (`ui/checkbox.tsx`):
- Closing (only when `balance.offer.closing`): `<b className="block font-600 text-ink">` `csvImport.balance.closing` with `balance` = `formatBalance(statement.amount, statement.currency, locale, currencyCode)` and `date` = `fmt.day(statement.asOf)`; `<small className="block text-micro text-ink-4">` `csvImport.balance.closingCurrent` or, for `closingEffect(...) === 'history'`, `csvImport.balance.closingHistory` with the account's current balance (`formatBalance(account.balance, account.currency, …)`) and `fmt.day(account.balanceAsOf)`. When the statement's currency differs from the account's, the row is replaced by the sentence `readiness.balanceBlocked` (kept key).
- History (only when `balance.offer.history`): label `csvImport.balance.history` with `from`/`to` = `fmt.day` of `result.dateRange`; hint `csvImport.balance.historyHint`. Disabled and `opacity-45` while the closing is off (prototype `is-off`).

`StatementImportDialog`:

- `const [, setLocation] = useLocation();` (wouter); `const balance = useStatementBalanceChoice({ result, accountId: importedAccountId ?? undefined });`
- `const leave = async (next?: () => void) => { if (isImporting || balance.isCommitting) return; if (step === 'done' && !(await balance.commit())) return; reset(); onOpenChange(false); next?.(); };` `handleClose = () => void leave();` — the Dialog's `onOpenChange(false)`, the X and Escape all go through it, so leaving by any way writes the chosen balances once; a failed write keeps the dialog open.
- `handleReviewUncategorized = () => void leave(() => onReviewUncategorized?.())`; `handleCashflow = () => { const day = ending.cashflowDay; if (day !== null) void leave(() => setLocation(cashflowMonthPath(day))); }` with `const ending = result ? importEnding(result) : null`.
- Delete `handleShowImported` (the page already filters to the import when it finishes, `onImported`).
- Done footer: a ghost `Button className="mr-auto"` `csvImport.ending.review` (`count` = `ending.uncategorized`) when `ending.uncategorized > 0`, `onReviewUncategorized` is set and the import went to the page's account; `Button variant="ghost"` `tc('buttons.close')` → `handleClose`; primary `csvImport.ending.cashflow` → `handleCashflow` when `ending.cashflowDay !== null` (else the close button is the primary). Both show `loading` while `balance.isCommitting`.

`src/pages/Cashflow.tsx` (on top of package A's opening rule): `const search = useSearch();` `const requestedMonth = monthFromSearch(search);` and before the latest-transaction block: `if (!startPicked && requestedMonth !== null) { setStartPicked(true); setOffset(() => monthOffsetOf(requestedMonth)); }` (the existing render-time pattern), the latest-transaction block becoming its `else`.

Delete `NextSteps.tsx`, `nextStepsFor` / `NextStepId` / `NextStepContext` (+ their tests in `import-config.test.ts`), `balanceDiffers` when nothing imports it, and `useRecordBalance`. Grep and delete, in all ten locales, every key that no longer has a use: `csvImport.done.imported`, `csvImport.done.duplicates`, `csvImport.done.errors`, `csvImport.done.whatNext`, `csvImport.next.review`, `csvImport.next.reviewHint`, `csvImport.next.setBalance`, `csvImport.next.setBalanceHint`, `csvImport.nextRows.showAction`, `csvImport.nextRows.reviewAction`, `csvImport.nextRows.setBalanceHint`, `csvImport.nextRows.setBalanceAction`, `readiness.confirmBalance`, `readiness.balanceConfirmDescription`, `readiness.balanceOlderDescription`, `readiness.statementAsOf`, `readiness.promoted`, `readiness.resultCategorized`. Keep `csvImport.next.show`, `csvImport.nextRows.showHint`, `csvImport.next.title`, `csvImport.next.done`, `csvImport.next.rulePack*`, `csvImport.nextRows.rulePackAction`, `csvImport.done.statementBalance`, `readiness.balanceBlocked`, `readiness.unknownDate` (the phone or other screens use them; the phone task removes its own).

- [ ] **Step 5: i18n (`bank_accounts`, ten locales)**

| Key | cs | en |
|---|---|---|
| `csvImport.ending.imported_one/_few/_other` | "Naimportována {{count}} transakce" / "Naimportovány {{count}} transakce" / "Naimportováno {{count}} transakcí" | "Imported {{count}} transaction" / — / "Imported {{count}} transactions" |
| `csvImport.ending.period` | "Období {{from}} – {{to}}" | "Period {{from}} – {{to}}" |
| `csvImport.ending.categorized_one/_few/_other` | "{{count}} zařazena do kategorie" / "{{count}} zařazeny do kategorií" / "{{count}} zařazeno do kategorií" | "{{count}} categorized" (one and other) |
| `csvImport.ending.promoted_one/_few/_other` | "{{count}} čekající platba zaúčtována" / "{{count}} čekající platby zaúčtovány" / "{{count}} čekajících plateb zaúčtováno" | "{{count}} pending payment booked" / "{{count}} pending payments booked" |
| `csvImport.ending.clean` | "bez duplicit a chyb" | "no duplicates or errors" |
| `csvImport.ending.duplicates_one/_few/_other` | "{{count}} duplicita přeskočena" / "{{count}} duplicity přeskočeny" / "{{count}} duplicit přeskočeno" | "{{count}} duplicate skipped" / "{{count}} duplicates skipped" |
| `csvImport.ending.errors_one/_few/_other` | "{{count}} chyba" / "{{count}} chyby" / "{{count}} chyb" | "{{count}} error" / "{{count}} errors" |
| `csvImport.ending.cashflow` | "Podívat se, kam šly peníze" | "See where the money went" |
| `csvImport.ending.review_one/_few/_other` | "Zařadit {{count}} nezařazenou" / "Zařadit {{count}} nezařazené" / "Zařadit {{count}} nezařazených" | "Categorize {{count}} uncategorized" (one and other) |
| `csvImport.balance.title` | "Zůstatek účtu" | "Account balance" |
| `csvImport.balance.closing` | "Zapsat zůstatek z výpisu: {{balance}} k {{date}}" | "Record the statement balance: {{balance}} as of {{date}}" |
| `csvImport.balance.closingCurrent` | "Stane se aktuálním zůstatkem účtu." | "It becomes the account's current balance." |
| `csvImport.balance.closingHistory` | "Uloží se do historie účtu. Aktuální zůstatek {{balance}} k {{date}} zůstává." | "It goes into the account's history. The current balance of {{balance}} as of {{date}} stays." |
| `csvImport.balance.history` | "Dokreslit i zůstatek za celé období výpisu ({{from}} – {{to}})" | "Also draw the balance for the whole statement period ({{from}} – {{to}})" |
| `csvImport.balance.historyHint` | "Výpis má zůstatek u každé platby: Moony z něj zapíše zůstatek ke každému dni s platbami. Nic se neodhaduje a zůstatky zadané ručně mají vždy přednost." | "The statement gives the balance after every payment: Moony records it for each day with payments. Nothing is estimated, and balances you enter by hand always win." |
| `csvImport.balance.keptManual_one/_few/_other` | "{{count}} den s ručně zadaným zůstatkem zůstal beze změny." / "{{count}} dny s ručně zadaným zůstatkem zůstaly beze změny." / "{{count}} dní s ručně zadaným zůstatkem zůstalo beze změny." | "{{count}} day with a balance you entered by hand was left as it is." / "{{count}} days with a balance you entered by hand were left as they are." |

- [ ] **Step 6: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/import-balance-choice.ts src/utils/import-balance-choice.test.ts src/utils/cashflow-link.ts src/utils/cashflow-link.test.ts src/components/bank-accounts/csv-import/import-ending.ts src/components/bank-accounts/csv-import/import-ending.test.ts src/components/bank-accounts/csv-import/use-statement-balance-choice.ts src/components/bank-accounts/csv-import/BalanceOptions.tsx src/components/bank-accounts/csv-import/ImportResultStep.tsx src/components/bank-accounts/csv-import/NextSteps.tsx src/components/bank-accounts/csv-import/import-config.ts src/components/bank-accounts/csv-import/import-config.test.ts src/components/bank-accounts/csv-import/use-csv-import-mutations.ts src/components/bank-accounts/StatementImportDialog.tsx src/pages/Cashflow.tsx src/i18n/locales/*/bank_accounts.json
git commit -m "feat(import): one-line ending, Cashflow lead and statement balance checkboxes

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 7: The phone's ending and switches (C3, C4 UI on the phone)

**Files:**
- Create: `src/mobile/components/import/BalanceSwitches.tsx`
- Modify: `src/mobile/components/import/DoneStep.tsx` (rewrite), `src/mobile/sheets/ImportSheet.tsx:66-72,195-201,255-321`
- Modify: `src/mobile/lib/cashflow-period.ts` (+ `cashflow-period.test.ts`)
- Modify: `src/mobile/lib/import-flow.ts:131-156` (`importFacts` — delete when unused) + its test
- Modify: `src/i18n/locales/*/mobile.json`

**Interfaces:**
- Consumes: Task 6's `useStatementBalanceChoice`, `importEnding`, `closingEffect`; `SwitchRow` (`src/mobile/components/SwitchRow.tsx`); `ImportNote` (`tone="ok"`); `leaveAfterSheet`; `routes.cashflow`, `cashflowSearch`, `selectMonth`, `DEFAULT_CASHFLOW_STATE`.
- Produces: `monthCashflowSearch(day: number, now?: Date): string`; `DoneStep` props `{ result, accountId, fileName, remembered, balance: StatementBalanceChoice, onCashflow, onQueue, onShow }`; `BalanceSwitches({ balance, result })`.

- [ ] **Step 1: Failing test** in `src/mobile/lib/cashflow-period.test.ts`:

```ts
describe('monthCashflowSearch', () => {
  it('opens the month of a day as a chosen period', () => {
    const now = new Date(Date.UTC(2026, 11, 6));
    expect(monthCashflowSearch(Date.UTC(2026, 10, 30) / 1000, now)).toBe('?o=-1');
    expect(monthCashflowSearch(Date.UTC(2026, 11, 2) / 1000, now)).toBe('?o=0');
    expect(periodChosen(monthCashflowSearch(Date.UTC(2026, 11, 2) / 1000, now))).toBe(true);
  });
});
```

Run: `npx vitest run src/mobile/lib/cashflow-period.test.ts` — Expected: FAIL (not exported).

- [ ] **Step 2: Implement**

```ts
/**
 * The Cashflow tab on the month of `day` (the import's "Podívat se, kam šly peníze"): a chosen
 * monthly period, so the tab's own opening rule does not move it.
 */
export function monthCashflowSearch(day: number, now?: Date): string {
  return cashflowSearch({ ...DEFAULT_CASHFLOW_STATE, ...selectMonth(day, now) }, { chosen: true });
}
```

Run Step 1's command; expect PASS.

- [ ] **Step 3: DoneStep and the sheet**

`DoneStep`, top to bottom (prototype phone scene 4, "Done"):

1. `<ImportNote tone="ok">` with `tb('csvImport.ending.imported', { count })` followed by `, ` and the not-zero counters (`csvImport.ending.duplicates`, `csvImport.ending.errors`) or `tb('csvImport.ending.clean')` when both are zero (one sentence; replaces the `StatRow`).
2. The facts block (`mx-1 mb-3.5 grid gap-1.5 text-m-sub text-ink-3`) as today: the statement balance sentence (`csvImport.done.statementBalance`) or the last balance (`import.done.lastBalance`), the categorization sentence (`import.done.categorized` / `open` / `allSorted`), `import.done.promoted`, the learned-format line.
3. Primary block button (`Button` `className="mb-2.5 h-auto min-h-12 w-full whitespace-normal rounded-[10px] py-2 text-center text-m-row"`, `BarChart3` icon) `tb('csvImport.ending.cashflow')` → `onCashflow`, only when `ending.cashflowDay !== null`.
4. Secondary block button (`variant="secondary"`, same classes, `mb-3.5`) `t('import.done.queue', { count })` → `onQueue`, only when `ending.uncategorized > 0`.
5. `<BalanceSwitches balance={balance} result={result} />` when `result.statementBalance` is not null: a section head `text-m-section text-ink mx-1 mt-1.5 mb-1` `tb('csvImport.balance.title')`, then `SwitchRow id="import-balance-closing"` with `label` `tb('csvImport.balance.closing', …)` (money through `exactMoneyText(useMoneyText(), …)`) and `sub` the `closingCurrent` / `closingHistory` sentence; then, when `balance.offer.history`, `SwitchRow id="import-balance-history"` (`label` `tb('csvImport.balance.history', …)`, `sub` `tb('csvImport.balance.historyHint')`, `disabled={!balance.choice.closing}`). A currency mismatch shows `tb('readiness.balanceBlocked')` as `text-m-sub text-ink-3` instead of the switches.
6. "Další kroky" (`tb('csvImport.next.title')`) with `EntityRows`: "Zobrazit importované" (`csvImport.next.show`, hint `csvImport.nextRows.showHint`) → `onShow`, and the rule pack row (as today). The balance row and its confirm `Sheet` are gone.

`ImportSheet`:

- `const balance = useStatementBalanceChoice({ result: stage === 'done' ? flow.result : null, accountId: flow.importedId ?? undefined });`
- `const leave = async (go?: () => void) => { if (stage === 'importing' || balance.isCommitting) return; if (stage === 'done' && !(await balance.commit())) return; if (go) leaveAfterSheet(close, go); else close(); };`
- The `Sheet`'s `onOpenChange={(next) => !next && void leave()}`; the done footer "Hotovo" → `void leave()`; `toQueue`, `toAccount` and the new `toCashflow = (day: number) => void leave(() => setLocation(routes.cashflow + monthCashflowSearch(day), { state }))` use `leave`. Pass `balance`, `onCashflow={() => { const day = importEnding(result).cashflowDay; if (day !== null) toCashflow(day); }}` to `DoneStep`.

Delete `importFacts` / `ImportFacts` (and their test) when nothing else uses them. Grep and delete, in all ten locales, unused `mobile` keys `stat.imported`, `stat.duplicates`, `stat.errors`, and the `bank_accounts` keys this frees (`readiness.balanceBlocked` stays — still used here; re-run the grep list of Task 6 for keys the phone was the last user of, e.g. `readiness.unknownDate` stays because the account pages use it).

- [ ] **Step 4: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/mobile/components/import/BalanceSwitches.tsx src/mobile/components/import/DoneStep.tsx src/mobile/sheets/ImportSheet.tsx src/mobile/lib/cashflow-period.ts src/mobile/lib/cashflow-period.test.ts src/mobile/lib/import-flow.ts src/mobile/lib/import-flow.test.ts src/i18n/locales/*/mobile.json src/i18n/locales/*/bank_accounts.json
git commit -m "feat(mobile-import): one-line ending, Cashflow lead and balance switches

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 8: Statement records in the balance views and the Overview note

**Files:**
- Modify: `src/utils/balance-records.ts` (+ `balance-records.test.ts`)
- Modify: `src/mobile/lib/balance-line.ts` (+ test), `src/mobile/lib/scrub.ts` (+ test)
- Modify: `src/mobile/components/ScrubChart.tsx:38-60,139-142,280-320`, `src/mobile/components/Hero.tsx:21-61,88,195`
- Modify: `src/mobile/pages/finance/AccountDetail.tsx:645-712` (`BalanceHero`)
- Modify: `src/components/bank-accounts/BalanceSection.tsx:54-64`, `src/components/bank-accounts/BalanceHistoryDialog.tsx:103-111`
- Create: `src/hooks/use-statement-history.ts`
- Modify: `src/pages/Dashboard.tsx:212-229`, `src/mobile/pages/Overview.tsx:211-219`
- Modify: `src/i18n/locales/*/dashboard.json`, `src/i18n/locales/*/bank_accounts.json`

**Interfaces:**
- Consumes: `BankBalanceRecord` (`source`, `sourceBatchId`), `useBankAccounts`, `bankAccountsApi.getBalanceRecords` via `useQueries`.
- Produces: `markedRecords<T extends MarkableRecord>(records: readonly T[]): T[]` with `interface MarkableRecord { asOf: number; source?: string; sourceBatchId?: string | null }`; `statementSpan(recordLists: readonly (readonly { asOf: number; source?: string }[])[], chartStart: number | null): { from: number; to: number } | null`; `balanceLine(...)` now returns `{ points, marks, dashedUntil: number | undefined }`; `splitDerived(points, dashedUntil): SplitReading[]` (rows get `derived?: number`); `ScrubChart` / `Hero` prop `dashedUntil?: number`; `useStatementHistorySpan(chartStart: number | null): { from: number; to: number } | null`.

- [ ] **Step 1: Failing tests**

`src/utils/balance-records.test.ts`:

```ts
describe('markedRecords', () => {
  const r = (asOf: number, source: string, sourceBatchId: string | null = null) => ({ id: `${asOf}`, asOf, amount: '1', source, sourceBatchId });
  it('marks every hand-entered record and the newest record of each import', () => {
    const records = [r(1, 'statement', 'a'), r(2, 'statement', 'a'), r(3, 'manual'), r(4, 'statement', 'b'), r(5, 'statement', null)];
    expect(markedRecords(records).map((x) => x.asOf)).toEqual([2, 3, 4, 5]);
  });
});

describe('statementSpan', () => {
  const s = (asOf: number, source = 'statement') => ({ asOf, source });
  it('spans the statement records of every account', () => {
    expect(statementSpan([[s(10), s(30), s(40, 'manual')], [s(20)]], null)).toEqual({ from: 10, to: 30 });
  });
  it('is null without a drawn statement or when it ends before the chart', () => {
    expect(statementSpan([[s(40, 'manual')]], null)).toBeNull();
    expect(statementSpan([[s(10)]], null)).toBeNull();
    expect(statementSpan([[s(10), s(30)]], 31)).toBeNull();
  });
});
```

`src/mobile/lib/balance-line.test.ts`:

```ts
  it('draws the statement part dashed until a record by hand takes over, with one mark per import', () => {
    const records = [
      { ...rec(40, '100', 'a'), source: 'statement', sourceBatchId: 'b' },
      { ...rec(30, '120', 'b'), source: 'statement', sourceBatchId: 'b' },
      { ...rec(10, '150', 'c'), source: 'manual', sourceBatchId: null },
    ];
    const { marks, dashedUntil } = balanceLine(records, TODAY, undefined);
    expect(dashedUntil).toBe(TODAY - 10 * DAY);
    expect(marks.map((m) => m.id)).toEqual(['b', 'c']);
  });
  it('dashes to today when a statement is the newest and not at all without one', () => {
    const newest = [{ ...rec(30, '120', 'b'), source: 'statement', sourceBatchId: 'b' }];
    expect(balanceLine(newest, TODAY, undefined).dashedUntil).toBe(TODAY);
    expect(balanceLine([rec(10, '150')], TODAY, undefined).dashedUntil).toBeUndefined();
  });
```

`src/mobile/lib/scrub.test.ts`:

```ts
describe('splitDerived', () => {
  const pts = [{ t: 0, value: 1 }, { t: 10, value: 2 }, { t: 20, value: 3 }];
  it('puts the readings up to the split on the dashed line and the rest on the solid one', () => {
    expect(splitDerived(pts, 10)).toEqual([
      { t: 0, value: 1, derived: 1, actual: undefined },
      { t: 10, value: 2, derived: 2, actual: 2 },
      { t: 20, value: 3, derived: undefined, actual: 3 },
    ]);
  });
  it('is all solid without a split', () => {
    expect(splitDerived(pts, undefined).every((p) => p.actual === p.value && p.derived === undefined)).toBe(true);
  });
});
```

Run: `npx vitest run src/utils/balance-records.test.ts src/mobile/lib/balance-line.test.ts src/mobile/lib/scrub.test.ts` — Expected: FAIL.

- [ ] **Step 2: Implement the pure functions**

`balance-records.ts`:

```ts
export interface MarkableRecord {
  asOf: number;
  source?: string;
  sourceBatchId?: string | null;
}

/**
 * The records a chart marks with a ○ (spec 2026-12-06 C4): every record entered by hand, and of
 * the records a statement wrote (one per day with rows) only each import's newest, its closing
 * balance. A year drawn from a statement is a line, not 365 rings.
 */
export function markedRecords<T extends MarkableRecord>(records: readonly T[]): T[] {
  const newest = new Map<string, T>();
  for (const r of records) {
    if (r.source !== 'statement' || !r.sourceBatchId) continue;
    const seen = newest.get(r.sourceBatchId);
    if (!seen || r.asOf > seen.asOf) newest.set(r.sourceBatchId, r);
  }
  return records.filter(
    (r) => r.source !== 'statement' || !r.sourceBatchId || newest.get(r.sourceBatchId) === r
  );
}

/**
 * The days the accounts' balances come from statements (the Overview's note): the first and last
 * statement record over all accounts; null when no statement drew more than one day, or when the
 * span ends before the chart starts.
 */
export function statementSpan(
  recordLists: readonly (readonly { asOf: number; source?: string }[])[],
  chartStart: number | null
): { from: number; to: number } | null {
  let from = Infinity;
  let to = -Infinity;
  for (const list of recordLists) {
    for (const r of list) {
      if (r.source !== 'statement') continue;
      from = Math.min(from, r.asOf);
      to = Math.max(to, r.asOf);
    }
  }
  if (!Number.isFinite(from) || from === to) return null;
  if (chartStart !== null && to < chartStart) return null;
  return { from, to };
}
```

`balance-line.ts`: extend `BalanceRecordPoint` with `source?: string; sourceBatchId?: string | null;` (absent = hand-entered), return type `{ points; marks; dashedUntil: number | undefined }`; marks `markedRecords(inside).map((r) => ({ id: r.id, t: r.asOf }))`; and

```ts
  // The statement's part of the line (C4): up to the record after the newest statement record, or
  // to today when that record is the newest; nothing to dash when it ends before the window
  const lastStatement = sorted.map((r) => r.source).lastIndexOf('statement');
  const until =
    lastStatement < 0 ? undefined : (sorted[lastStatement + 1]?.asOf ?? todayDay);
  const dashedUntil =
    until === undefined || (start !== undefined && until <= start) ? undefined : until;
```

Update the doc comment ("statement records draw dashed; the marks are `markedRecords`").

`scrub.ts`:

```ts
/**
 * The rows of a line whose first part comes from a statement (spec 2026-12-06 C4): readings at
 * or before `dashedUntil` carry `derived` (drawn dashed), readings at or after it carry `actual`,
 * so the two lines share the reading on the split. Without `dashedUntil` the whole line is
 * `actual`. `dashedUntil` is a reading's `t` (a record's day or today), so no reading is added.
 */
export function splitDerived(
  points: readonly Reading[],
  dashedUntil: number | undefined
): SplitReading[] {
  if (dashedUntil === undefined) return points.map((p) => ({ ...p, actual: p.value }));
  return points.map((p) => ({
    ...p,
    derived: p.t <= dashedUntil ? p.value : undefined,
    actual: p.t >= dashedUntil ? p.value : undefined,
  }));
}
```

and add `derived?: number;` to `SplitReading`. Run Step 1's command; expect PASS.

- [ ] **Step 3: Charts, history list, Overview note**

- `ScrubChart`: prop `dashedUntil?: number` (doc: "Up to this time the line comes from a statement and is drawn dashed; the area stays under the whole line."); `rows = dashedUntil !== undefined ? splitDerived(points, dashedUntil) : splitProjected(points, projectedFrom)`; when `dashedUntil` is set the `Area` uses `dataKey="value"` and a second `Line` `dataKey="derived"` with `stroke={tk.line}`, `strokeWidth={1.5}`, `strokeDasharray="4 4"` (the `projected` line's style) is drawn. `Hero` passes `dashedUntil` through.
- `AccountDetail.tsx` `BalanceHero`: pass `dashedUntil: line.dashedUntil` in the chart props; as `Hero` children, when `line.dashedUntil !== undefined`, a `ScaledChartLegend` with `[{ label: tb('balanceHero.fromStatement'), swatch: { kind: 'dash' } }, { label: tb('balanceHero.record'), swatch: { kind: 'event', type: 'mark' } }]`.
- `BalanceSection.tsx`: the `events` come from `markedRecords(records)` (mapped onto `series` as today), so a drawn statement shows one mark per import.
- `BalanceHistoryDialog.tsx`: the source cell becomes quiet text instead of the outline `Badge`: `<span className={cn('text-micro', r.source === 'statement' ? 'text-ink-4' : 'text-ink-3')}>` with the same two keys. Records keep their delete; recording a day again by hand (the existing "Zaznamenat zůstatek" dialog) makes it hand-entered.
- `src/hooks/use-statement-history.ts`:

```ts
/**
 * Where the past of the Overview chart comes from (spec 2026-12-06 C4): the span of the balance
 * records statements wrote over every account that counts in the balance, once it reaches into the
 * chart. Reads each account's records under their own query key, shared with the account page.
 */
export function useStatementHistorySpan(chartStart: number | null) {
  const { accounts } = useBankAccounts();
  const counted = accounts.filter((a) => !a.excludeFromBalance);
  const lists = useQueries({
    queries: counted.map((a) => ({
      queryKey: ['bank-balance-records', a.id],
      queryFn: () => bankAccountsApi.getBalanceRecords(a.id),
    })),
  });
  const records = lists.map((q) => q.data ?? []);
  return statementSpan(records, chartStart);
}
```

- `Dashboard.tsx`: `const statementHistory = useStatementHistorySpan(points[0]?.t ?? null);` and inside the hero's `chart` fragment, after the jumps legend: `{statementHistory && <p className="m-0 mt-2 text-micro text-ink-4">{t('statementHistory', { from: fmt.day(statementHistory.from), to: fmt.day(statementHistory.to) })}</p>}`.
- `Overview.tsx` (phone): same hook with `overview.points[0]?.t ?? null`; inside the `Hero` children after the legend: `<p className="mx-1 mb-0 mt-2 text-m-caption text-ink-3">` with `td('statementHistory', …)`.

- [ ] **Step 4: i18n (ten locales)**

`dashboard`: `statementHistory` cs "Zůstatky účtů od {{from}} do {{to}} pocházejí z výpisu z banky." / en "Account balances from {{from}} to {{to}} come from your bank statement."
`bank_accounts`: `balanceHero.fromStatement` cs "Zůstatek z výpisu" / en "Balance from the statement".

- [ ] **Step 5: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/balance-records.ts src/utils/balance-records.test.ts src/mobile/lib/balance-line.ts src/mobile/lib/balance-line.test.ts src/mobile/lib/scrub.ts src/mobile/lib/scrub.test.ts src/mobile/components/ScrubChart.tsx src/mobile/components/Hero.tsx src/mobile/pages/finance/AccountDetail.tsx src/components/bank-accounts/BalanceSection.tsx src/components/bank-accounts/BalanceHistoryDialog.tsx src/hooks/use-statement-history.ts src/pages/Dashboard.tsx src/mobile/pages/Overview.tsx src/i18n/locales/*/dashboard.json src/i18n/locales/*/bank_accounts.json
git commit -m "feat(balances): statement records drawn as a line, the Overview says where the past comes from

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 9: Live check, docs, full Rust suite

**Files:**
- Modify: `README.md:44-46` (Bank accounts bullet), `CHANGELOG.md` (`[Unreleased]`), `docs/design-system/README.md` (§13 "Import sheet", "Import done", "Hero" rows; §6 or §12 a line for the desktop import's last step)
- Test fixtures (not committed): two CSVs in the scratchpad

**Interfaces:** none new.

- [ ] **Step 1: Full Rust suite in the background**

`cd src-tauri && cargo test > "$SCRATCH/cargo-test.log" 2>&1` with `run_in_background`; read the tail of the log when it finishes (about 30 minutes; never `| head`). Expected: all pass.

- [ ] **Step 2: Test files**

In the scratchpad write `year-with-balance.csv`: header `Datum;Částka;Protistrana;Zpráva;Zůstatek po pohybu` (headers no preset knows), one row per weekday from 1. 12. 2025 to 30. 11. 2026, newest first, a salary on the 10th, rent on the 15th, a few card payments, the balance column consistent with the amounts and ending at 47 912,00; and `year-without-balance.csv`: the same without the last column. (A short Python or Node script in the scratchpad generates both.)

- [ ] **Step 3: Desktop walk — fresh profile** (`docs/standards/testing.md` UI verification: en, cs, de, ja; light and dark). Use a worktree demo run per memory (port 1421/1422, never the owner's real DB; a fresh profile created with a test password recorded in the scratchpad). Expected:
  1. Create a bank account "Běžný účet" (CZK) and record a balance of 48 500 Kč dated today by hand.
  2. Open "Importovat výpis": the file step shows "Kde ten soubor vezmu?" folded; open it — five lines, no bank names.
  3. Pick `year-with-balance.csv`: the columns step opens on the summary "Sloupce jsme poznali" with Datum, Částka, Protistrana, Zpráva, Zůstatek, each with a sure mark, and three parsed rows. "Upravit sloupce" opens today's full form with the same columns; "Zpět" in the preview returns to it.
  4. Import: the last step reads "Naimportováno N transakcí" and one line "Období 1. 12. 2025 – 30. 11. 2026 · M zařazeno do kategorií · bez duplicit a chyb". The box "Zůstatek účtu" shows "Zapsat zůstatek z výpisu: 47 912 Kč k 30. 11. 2026" checked with "Uloží se do historie účtu. Aktuální zůstatek 48 500 Kč k {dnes} zůstává.", and "Dokreslit i zůstatek za celé období výpisu (1. 12. 2025 – 30. 11. 2026)" unchecked. Unchecking the first greys the second.
  5. Check the second, click "Podívat se, kam šly peníze": the dialog closes at once, Cashflow opens on listopad 2026. The Overview's line starts in December 2025 (after the background rebuild), with the note "Zůstatky účtů od 1. 12. 2025 do 30. 11. 2026 pocházejí z výpisu z banky."; the account still shows 48 500 Kč; its hero line runs a year with two marks (30. 11. and today); "Historie zůstatku" lists the days with a quiet "z výpisu".
  6. Undo the import (Historie importů): the statement records vanish, the account keeps 48 500 Kč, the Overview starts today again after the rebuild.
  7. Import again with the second box on, edit one day's record by hand (Zaznamenat zůstatek on that day), undo: that day stays, marked "ručně".
  8. Import `year-without-balance.csv` into a second account: the summary shows no Zůstatek line; the last step offers only "Zapsat zůstatek z výpisu" — or nothing when the file has no balance at all — and never the history option.
  9. A new import starts with the boxes as the last import left them.
- [ ] **Step 4: Desktop walk — sample profile:** import a small CAMT.053 or OFX fixture from `src-tauri/src/services/statement_import` tests into a demo account: no history option (statement formats carry no per-row balance); the ending, the Cashflow lead and "Zařadit N nezařazených" work; the choice is not remembered from the demo.
- [ ] **Step 5: Phone shell** (memory "Phone shell from the browser pane": the simulator debug build + Vite with `TAURI_ENV_PLATFORM=ios`; drag-drop emit recipe for imports; 320 pt width; en, cs, de, ja; light and dark). Expected: the pick stage shows the share sentence and the "Kde ten soubor vezmu?" fold-out; after an import of `year-with-balance.csv`, the done stage has the one-line note, "Podívat se, kam šly peníze" (→ Cashflow on listopad 2026) and "Zařadit N plateb" as block buttons, the two switches with the history switch off, "Další kroky" with "Zobrazit importované"; with the history on, the account hero draws the year dashed up to today's hand-entered record, with the legend "Zůstatek z výpisu · Záznam zůstatku"; the Overview shows the note under the chart. Swipe-closing the done sheet writes the chosen balances once.
- [ ] **Step 6: Docs**
  - `README.md` Bank accounts bullet: after "one-click undo" add "; the balance from the statement can be recorded for its last day and, from a CSV with a balance column, for every day of the statement (never over a balance you entered)".
  - `CHANGELOG.md` `[Unreleased]` → `### Added`: "**Balance history from a statement.** The import's last step can record the statement's balance and, for a CSV with a balance column, the balance of every day of the statement, so the Overview starts at the statement's first day. Balances you entered by hand are never replaced, and undoing the import removes what it wrote." and "**Unknown CSV files** open on a short summary of the recognised columns when Moony is sure of them; **the import ends** on one line and "See where the money went"; the file step says where to get a statement." `### Changed`: "Undoing an import now also removes the balance it recorded."
  - `docs/design-system/README.md` §13: "Import sheet" — the pick stage's share note and the fold-out; "Import done" — rewrite to: one ok note, the facts sentences, the primary "Podívat se, kam šly peníze" and the secondary "Zařadit M plateb" as block buttons, the "Zůstatek účtu" switches (`SwitchRow`; the history switch only for a statement with row balances, off until turned on, remembered per device), "Další kroky" rows; "Hero" — `dashedUntil` (a statement's part of a balance line, dashed; area under the whole line). Add one line for the desktop import's last step (done line, the `.opt-box` balance box, footer: link left, Zavřít and the primary right) where the desktop dialogs are described.
  - In-app Help: Moony has no Help page (verified: no help namespace or component); the explanation lives in the checkbox and switch sentences (`csvImport.balance.closing*`, `historyHint`) and in README. Nothing else to change.
- [ ] **Step 7: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add README.md CHANGELOG.md docs/design-system/README.md
git commit -m "docs: statement import help, ending and balance history

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

Before a release that carries C (spec Rollout): a dry run on a copy of the owner's real profile — import a statement with the option on and off, undo it, check the account history and the Overview before and after. That is the owner's, not this package's.

---

## Self-review

- C1 → Task 5 (desktop fold-out, phone fold-out + share sentence). C2 → Task 4 (content guess, rule as a pure function of the confidences, summary, form on "Upravit sloupce" or when not sure). C3 → Task 6 (desktop) and Task 7 (phone), Cashflow lead on the newest month of the period on both. C4 → Task 1 (service: one record per day with rows, the day's last line in the statement's order for oldest- and newest-first files, account currency, `statement` + batch, never over hand-entered, earlier statement replaced, one transaction), Task 2 (undo removes the import's still-`statement` records, edited survives, account refreshed; `rowBalanceDays` for the offer), Task 3 (thin command, wire, wrapper, mutation with rule 7, rebuild from the first written day without waiting, ADR), Tasks 6–7 (two checkboxes / switches, offer rule, remembered per device), Task 8 (quiet "z výpisu", dashed phone line, the Overview note). Spec Testing for C: the rule (Task 4), the service cases (Tasks 1–2). Live check and docs: Task 9.
- Left out, on purpose: opening/closing balances of CAMT.053 / MT940 / OFX / QIF and offering the history for statements imported before this feature (open point 1, deferred by the spec); a sync convergence op for the new write (the existing record and batch ops cover the row kinds it touches).
