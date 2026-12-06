# First investment (package E): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The "Přidat investici" dialog asks for one thing to find the investment ("Název nebo ticker"), asks the purchase date plainly, proposes that day's closing price (marked "navržená cena" until typed over), shows today's value and the gain since purchase, links to the broker import, and still works by hand when prices cannot be loaded.

**Architecture:** One new thin command `get_purchase_price_proposal(ticker, day)` over what the backend already has: stored history first (finished days of `stock_value_history`, settled to Yahoo's daily closes by ADR 0033, and the current price from `pricing::resolve_stock_price`), then, only when those lack the day's close or a current price, one Yahoo daily-history request through `price_api::get_historical_stock_prices_yahoo_strict` (the history rebuild's own request). The selection rule (exact day, nearest earlier day within 14 days, none) is `backfill::price_at_or_before` wrapped in a new service `services/purchase_price.rs`. Prices travel as decimal TEXT with their own currency; nothing is converted (rule 10). The dialog's rules (typed ticker, which hint, when a proposal may replace the price, the summary numbers) are pure functions in `src/utils/add-investment.ts`.

**Tech Stack:** Rust (Tauri 2, rusqlite, specta), React 19 + TypeScript, react-hook-form + zod, TanStack Query, react-i18next (ten locales), Vitest.

**Spec:** `docs/specs/2026-12-06-first-impression-design.md`, package **E** (item 14, audit O8). Prototype: `docs/specs/2026-12-06-first-impression-desktop-prototype.html`, scene 8 "První investice", the dialog only (`renderInvest`, the `#m-invest` markup, `NOTES.invest`). The empty Stocks page of scene 8 is package B's.

## Global Constraints

- Rules 1–10 of `AGENTS.md`. `invoke()` only in `src/lib/tauri-api.ts`. The new command is read-only, so rule 7 does not apply to it; the dialog's existing create mutation keeps its invalidation (`useRefreshAfterStockTransaction`) unchanged.
- Rule 2 / 3 / 4: the command follows `docs/playbooks/add-tauri-command.md` in full: service function with tests, thin command, wire types with per-field `#[serde(rename = "…")]`, registered in `bindings.rs`, regenerated `shared/generated-types.ts`, hand-mirrored into `shared/schema.ts`, typed wrapper in `tauri-api.ts`. `AppError` only; no `.unwrap()` outside tests.
- Rule 8: every new or changed string in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`); `src/i18n/locales.test.ts` passes; removed keys are deleted from all ten. Natural translations in the tone of each existing file; the `cs` and `en` texts below are exact.
- Rule 9: `docs/DEPRECATED.md` lists "`AddInvestmentModal` `onImportCsv`" as removed (import moved to the Stocks page head). The spec brings a link back on purpose; it is a new prop (`onOpenImport`) that opens the page's existing `StockImportDialog`, the head button stays, and Task 5 updates that row. Nothing is restored from history.
- Rule 10: the proposal states the currency of every price; the dialog shows today's value and the gain in that native currency and never converts.
- Logging: tickers only at `log::debug!` (rust-backend rule 8).
- One writer in the worktree at a time. Commits with explicit paths, never `--no-verify`, never push, never touch `main`.
- Gates before every commit: `npm run lint && npm run typecheck && npm run format:check && npm test`; when Rust changed also `cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test --lib services::purchase_price`. The full `cargo test` runs once at the end of the package (Task 6), in the background (about 30 minutes); never pipe it through `head`.
- Commit messages: Conventional Commits, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Frontend tests cover pure functions only (Vitest `environment: "node"`); components and the command handler are not tested (`docs/standards/testing.md`).

## File map

| File | Change |
|---|---|
| `src-tauri/src/services/purchase_price.rs` | new: request validation, selection rule, stored facts, fetch decision, proposal assembly (+ tests) |
| `src-tauri/src/services/mod.rs` | `pub mod purchase_price;` |
| `src-tauri/src/models/investments.rs` | new wire types `DayClose`, `PurchasePriceProposal` |
| `src-tauri/src/commands/investments.rs` | new thin command `get_purchase_price_proposal` |
| `src-tauri/src/lib.rs` | register the command under the investments group |
| `src-tauri/src/bindings.rs` | register `DayClose`, `PurchasePriceProposal` |
| `shared/generated-types.ts` | regenerated |
| `shared/schema.ts` | `DayClose`, `PurchasePriceProposal` |
| `src/lib/tauri-api.ts` | `investmentsApi.getPurchasePriceProposal(ticker, day)` |
| `src/utils/add-investment.ts` (+ `.test.ts`) | new: `typedTicker`, `resolveInstrument`, `proposalHint`, `nextPrice`, `isProposedPrice`, `purchaseSummary` |
| `src/components/stocks/AddInvestmentModal.tsx` | one instrument field, picked row, date not prefilled, proposed price, summary, import link |
| `src/pages/Stocks.tsx` | pass `onOpenImport` to the dialog (one line) |
| `src/i18n/locales/*/stocks.json` | `modal.add.*` keys added, two changed, five removed (ten locales) |
| `src/i18n/locales/*/common.json` | `validation.instrumentRequired` (ten locales) |
| `docs/DEPRECATED.md` | the `onImportCsv` row says what replaced it now |
| `docs/design-system/README.md` | Field row: the "proposed" marker |
| `PRIVACY.md` | Yahoo row: when the purchase-price lookup is sent |
| `CHANGELOG.md` | Unreleased entry |

## Dependencies

- **Needs nothing from A–D** to build. It is built after A, B, C and D in the same worktree, so re-read `src/pages/Stocks.tsx` and `src/i18n/locales/*/stocks.json` before editing: B rebuilds the empty Stocks page (faded rows, "Přidat investici" and "Importovat od brokera") in the same file and may add `stocks:empty.*` keys. E's edit of `Stocks.tsx` is one prop on the existing `<AddInvestmentModal … />` line; its `stocks.json` edits stay inside `modal.add`.
- **B (checklist):** the "Přidat investici" step opens this dialog. If B mounts `AddInvestmentModal` outside the Stocks page (e.g. on the Overview), that caller passes no `onOpenImport`, so the import link is simply not shown there; E does not edit B's caller. B may pass `onOpenImport` later if it can open the stock import from where it mounts the dialog.
- **D (wizard, open point 12):** `get_purchase_price_proposal` reads the profile's database (stored history first), so it needs an unlocked profile; it cannot serve a form inside the wizard before the profile exists. Instrument search (`search_stock_tickers`) needs no database. If D opens this dialog right after the wizard, everything here works unchanged.
- **The phone:** the dialog is shared. `src/mobile/components/wealth/AddAssetMenu.tsx`, `src/mobile/pages/Stocks.tsx` and `src/mobile/pages/WatchDetail.tsx` mount it too, so the phone gets the same dialog with its next store build (no import link there: they pass no `onOpenImport`). G and H do not change it. Task 6 includes a short phone-shell look.
- **Other callers, unchanged:** `src/pages/StockMonitor.tsx:221` and `src/pages/StockMonitorDetail.tsx:787` pass `initial` ("Koupit do portfolia"); they keep today's behaviour of a date prefilled with today and the watched instrument already chosen (now shown as the picked row and with a proposed price). `BuyInvestmentModal`, `SellInvestmentModal` and `EditTransactionModal` share no component or key with this dialog except `stocks:modal.fee`, `stocks:table.unit` and `common:validation.*`, none of which change. The `['stock-ticker-search', query]` query key is shared with the import's `InstrumentEditor.tsx` and stays as it is.
- **Leaves to others:** nothing.

---

### Task 1: Purchase-price service (selection rule, stored facts, proposal)

**Files:**
- Create: `src-tauri/src/services/purchase_price.rs`
- Modify: `src-tauri/src/services/mod.rs` (add `pub mod purchase_price;` between `pub mod projection_math;` and `pub mod quote_unit;`, alphabetical)
- Modify: `src-tauri/src/models/investments.rs` (append the two wire types after `TickerValueHistoryReport`, before the `// Input validation at trust boundary` block)

**Interfaces:**
- Consumes: `crate::services::backfill::{price_at_or_before, SECONDS_PER_DAY}`; `crate::services::price_api::HistoricalPrice { timestamp: i64, price: f64, currency: String }`; `crate::services::pricing::resolve_stock_price(conn, ticker) -> Option<ResolvedPrice>` (`original_price: String`, `price: f64`, `currency: String`, `fetched_at: Option<i64>`).
- Produces (all `pub` in `services::purchase_price`):
  - `const LOOKBACK_DAYS: i64 = 14; const LOOKBACK_SECONDS: i64`
  - `fn day_start(ts: i64) -> i64`
  - `fn validate_request(ticker: &str, day: i64, now: i64) -> Result<(String, i64)>`
  - `fn price_text(price: f64) -> String`
  - `fn select_close(prices: &[HistoricalPrice], day: i64) -> Option<DayClose>`
  - `fn newest_close(prices: &[HistoricalPrice]) -> Option<DayClose>`
  - `struct StoredFacts { pub close: Option<DayClose>, pub latest: Option<DayClose> }` (`Debug, Clone, Default, PartialEq`)
  - `fn stored_facts(conn: &Connection, ticker: &str, day: i64, now: i64) -> Result<StoredFacts>`
  - `fn needs_fetch(stored: &StoredFacts, day: i64) -> bool`
  - `fn proposal(ticker: &str, day: i64, stored: StoredFacts, fetched: Option<Result<Vec<HistoricalPrice>>>) -> PurchasePriceProposal`
  - Models (`crate::models::{DayClose, PurchasePriceProposal}`, re-exported by `pub use investments::*;`).

Where the price comes from, decided here: a fresh ticker has no stored history (`stock_value_history` rows exist only for days a position is held, written by the history rebuild after a write) and usually no cached quote, so the command fetches Yahoo's daily closes from 14 days before the day until now: one request gives both the day's close and the newest price. A held or watched ticker answers from stored history without a request when the exact day's close and a current price are stored (offline too). Today's row of `stock_value_history` is the live price, not a close, and stale rows are carried prices, so both are skipped.

- [ ] **Step 1: The wire types.** Append to `src-tauri/src/models/investments.rs`:

```rust
/// A daily close (or the current price) of a ticker, in the currency its source states (Yahoo's
/// minor units already scaled to the major currency by `quote_unit`). Never converted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct DayClose {
    /// Decimal TEXT, two to six decimals.
    #[serde(rename = "price")]
    pub price: String,
    /// The UTC day start (unix seconds) the price belongs to.
    #[serde(rename = "day")]
    pub day: i64,
    #[serde(rename = "currency")]
    pub currency: String,
}

/// What the Přidat investici dialog proposes for a purchase (`get_purchase_price_proposal`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct PurchasePriceProposal {
    /// The validated ticker (upper case).
    #[serde(rename = "ticker")]
    pub ticker: String,
    /// The requested purchase day (UTC day start).
    #[serde(rename = "day")]
    pub day: i64,
    /// The close of `day`, else the nearest earlier close at most 14 days before it; `null` when
    /// none is known.
    #[serde(rename = "close")]
    pub close: Option<DayClose>,
    /// The newest price: the one the app values the ticker at (price cache or a newer manual
    /// price), else the newest fetched close; `null` when none is known.
    #[serde(rename = "latest")]
    pub latest: Option<DayClose>,
    /// The price source was asked and failed (offline, provider error).
    #[serde(rename = "sourceFailed")]
    pub source_failed: bool,
}
```

- [ ] **Step 2: Write the failing tests.** Create `src-tauri/src/services/purchase_price.rs` with only the module doc, the `use` lines, the constant and the function signatures returning `todo!()` (so it compiles), plus this test module:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{TimeZone, Utc};
    use rusqlite::Connection;

    const DAY: i64 = SECONDS_PER_DAY;

    fn day(y: i32, m: u32, d: u32) -> i64 {
        Utc.with_ymd_and_hms(y, m, d, 0, 0, 0)
            .single()
            .expect("valid day")
            .timestamp()
    }

    /// A 14:30 UTC daily bar.
    fn bar(y: i32, m: u32, d: u32, price: f64) -> HistoricalPrice {
        HistoricalPrice {
            timestamp: day(y, m, d) + 14 * 3600 + 1800,
            price,
            currency: "EUR".to_string(),
        }
    }

    /// Fri 25 Sep 100, Mon 28 Sep 110, Tue 29 Sep 120.
    fn week() -> Vec<HistoricalPrice> {
        vec![
            bar(2026, 9, 25, 100.0),
            bar(2026, 9, 28, 110.0),
            bar(2026, 9, 29, 120.0),
        ]
    }

    fn close(d: i64, price: &str) -> DayClose {
        DayClose {
            price: price.to_string(),
            day: d,
            currency: "EUR".to_string(),
        }
    }

    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch(
            r#"
            CREATE TABLE stock_value_history (
                id TEXT PRIMARY KEY, ticker TEXT NOT NULL, recorded_at INTEGER NOT NULL,
                quantity TEXT NOT NULL, price TEXT NOT NULL, currency TEXT NOT NULL,
                is_stale INTEGER NOT NULL DEFAULT 0, UNIQUE(ticker, recorded_at)
            );
            CREATE TABLE stock_data (
                ticker TEXT PRIMARY KEY, original_price TEXT NOT NULL,
                currency TEXT NOT NULL DEFAULT 'USD', fetched_at INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE stock_price_overrides (
                ticker TEXT PRIMARY KEY, price TEXT NOT NULL,
                currency TEXT NOT NULL DEFAULT 'USD', updated_at INTEGER NOT NULL DEFAULT 0
            );
            "#,
        )
        .expect("schema");
        conn
    }

    fn store(conn: &Connection, id: &str, ticker: &str, at: i64, price: &str, stale: i64) {
        conn.execute(
            "INSERT INTO stock_value_history (id, ticker, recorded_at, quantity, price, currency, is_stale)
             VALUES (?1, ?2, ?3, '1', ?4, 'EUR', ?5)",
            params![id, ticker, at, price, stale],
        )
        .expect("history row");
    }

    fn validation_key(result: Result<(String, i64)>) -> String {
        match result {
            Err(AppError::Validation(key)) => key,
            other => panic!("expected a validation error, got {other:?}"),
        }
    }

    // ---- request -----------------------------------------------------

    #[test]
    fn a_request_is_trimmed_upper_cased_and_dated_at_its_day_start() {
        let now = day(2026, 12, 6) + 3600;
        assert_eq!(
            validate_request(" vwce.de ", day(2026, 9, 28) + 50_000, now).expect("valid"),
            ("VWCE.DE".to_string(), day(2026, 9, 28))
        );
        assert!(
            validate_request("AAPL", day(2026, 12, 6) + 7200, now).is_ok(),
            "today itself is a purchase day"
        );
    }

    #[test]
    fn a_bad_ticker_or_a_future_day_is_refused_with_its_key() {
        let now = day(2026, 12, 6);
        assert_eq!(validation_key(validate_request("  ", now, now)), "validation.tickerRequired");
        assert_eq!(
            validation_key(validate_request("ABCDEFGHIJK", now, now)),
            "validation.tickerTooLong"
        );
        assert_eq!(validation_key(validate_request("^GSPC", now, now)), "validation.tickerInvalid");
        assert_eq!(
            validation_key(validate_request("AAPL", day(2026, 12, 7), now)),
            "validation.purchaseDateInFuture"
        );
    }

    // ---- selection rule ----------------------------------------------

    #[test]
    fn a_trading_day_proposes_its_own_close() {
        assert_eq!(
            select_close(&week(), day(2026, 9, 28)),
            Some(close(day(2026, 9, 28), "110.00"))
        );
    }

    #[test]
    fn a_day_without_trading_proposes_the_nearest_earlier_close_with_its_day() {
        assert_eq!(
            select_close(&week(), day(2026, 9, 27)),
            Some(close(day(2026, 9, 25), "100.00"))
        );
    }

    #[test]
    fn a_day_before_the_first_close_has_no_proposal() {
        assert_eq!(select_close(&week(), day(2026, 9, 24)), None);
        assert_eq!(select_close(&[], day(2026, 9, 25)), None);
    }

    #[test]
    fn a_close_older_than_the_look_back_is_not_proposed() {
        let edge = day(2026, 9, 29) + LOOKBACK_SECONDS;
        assert_eq!(select_close(&week(), edge).map(|c| c.day), Some(day(2026, 9, 29)));
        assert_eq!(select_close(&week(), edge + DAY), None);
    }

    #[test]
    fn prices_keep_two_to_six_decimals_without_float_noise() {
        assert_eq!(price_text(103.430_000_305_175_78), "103.43");
        assert_eq!(price_text(5.2345), "5.2345");
        assert_eq!(price_text(0.123_456_7), "0.123457");
        assert_eq!(price_text(42.0), "42.00");
    }

    #[test]
    fn the_newest_close_skips_bad_prices() {
        let mut prices = week();
        prices.push(bar(2026, 9, 30, 0.0));
        assert_eq!(newest_close(&prices), Some(close(day(2026, 9, 29), "120.00")));
        assert_eq!(newest_close(&[]), None);
    }

    // ---- stored facts ------------------------------------------------

    #[test]
    fn stored_history_gives_a_finished_days_close_and_the_current_price() {
        let conn = setup_test_db();
        let now = day(2026, 12, 6) + 3600;
        store(&conn, "a", "VWCE.DE", day(2026, 9, 25), "100.5", 0);
        store(&conn, "b", "VWCE.DE", day(2026, 9, 28), "110.25", 0);
        store(&conn, "x", "OTHER", day(2026, 9, 28), "1", 0);
        conn.execute(
            "INSERT INTO stock_data (ticker, original_price, currency, fetched_at)
             VALUES ('VWCE.DE', '140.10', 'EUR', ?1)",
            [now],
        )
        .expect("quote");

        let facts = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), now).expect("facts");
        assert_eq!(facts.close, Some(close(day(2026, 9, 28), "110.25")));
        assert_eq!(facts.latest, Some(close(day(2026, 12, 6), "140.10")));
    }

    #[test]
    fn stale_rows_and_todays_live_row_are_not_closes() {
        let conn = setup_test_db();
        let now = day(2026, 9, 29) + 3600;
        store(&conn, "a", "VWCE.DE", day(2026, 9, 25), "100", 0);
        store(&conn, "b", "VWCE.DE", day(2026, 9, 28), "999", 1);
        store(&conn, "c", "VWCE.DE", day(2026, 9, 29), "120", 0);

        let monday = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), now).expect("facts");
        assert_eq!(monday.close.map(|c| c.day), Some(day(2026, 9, 25)), "stale Monday skipped");
        let tuesday = stored_facts(&conn, "VWCE.DE", day(2026, 9, 29), now).expect("facts");
        assert_eq!(
            tuesday.close.map(|c| c.day),
            Some(day(2026, 9, 25)),
            "today's row is the live price, not a close"
        );
        assert_eq!(tuesday.latest, None, "no quote cached");
    }

    #[test]
    fn a_newer_manual_price_is_the_current_price() {
        let conn = setup_test_db();
        conn.execute_batch(
            "INSERT INTO stock_data (ticker, original_price, currency, fetched_at)
                 VALUES ('ABC', '10', 'EUR', 100);
             INSERT INTO stock_price_overrides (ticker, price, currency, updated_at)
                 VALUES ('ABC', '12.5', 'EUR', 200);",
        )
        .expect("prices");
        let facts = stored_facts(&conn, "ABC", day(2026, 9, 28), day(2026, 12, 6)).expect("facts");
        assert_eq!(facts.latest.map(|c| c.price), Some("12.5".to_string()));
    }

    #[test]
    fn a_fresh_ticker_has_no_stored_facts() {
        let conn = setup_test_db();
        let facts = stored_facts(&conn, "NEW", day(2026, 9, 28), day(2026, 12, 6)).expect("facts");
        assert_eq!(facts, StoredFacts::default());
    }

    // ---- fetch decision and proposal ---------------------------------

    #[test]
    fn only_an_exact_stored_close_with_a_current_price_skips_the_fetch() {
        let monday = day(2026, 9, 28);
        let latest = Some(close(day(2026, 12, 6), "140.00"));
        let exact = Some(close(monday, "110.00"));
        assert!(!needs_fetch(&StoredFacts { close: exact.clone(), latest: latest.clone() }, monday));
        assert!(needs_fetch(&StoredFacts { close: exact, latest: None }, monday));
        assert!(needs_fetch(
            &StoredFacts { close: Some(close(day(2026, 9, 25), "100.00")), latest },
            monday
        ));
        assert!(needs_fetch(&StoredFacts::default(), monday));
    }

    #[test]
    fn a_fresh_ticker_takes_the_close_and_the_newest_price_from_the_fetch() {
        let proposed = proposal(
            "VWCE.DE",
            day(2026, 9, 27) + 500,
            StoredFacts::default(),
            Some(Ok(week())),
        );
        assert_eq!(
            proposed,
            PurchasePriceProposal {
                ticker: "VWCE.DE".to_string(),
                day: day(2026, 9, 27),
                close: Some(close(day(2026, 9, 25), "100.00")),
                latest: Some(close(day(2026, 9, 29), "120.00")),
                source_failed: false,
            }
        );
    }

    #[test]
    fn the_later_of_the_stored_and_the_fetched_close_wins() {
        let friday = StoredFacts { close: Some(close(day(2026, 9, 25), "100.00")), latest: None };
        let fetched = proposal("X", day(2026, 9, 28), friday.clone(), Some(Ok(week())));
        assert_eq!(fetched.close, Some(close(day(2026, 9, 28), "110.00")));
        let empty = proposal("X", day(2026, 9, 28), friday, Some(Ok(vec![])));
        assert_eq!(empty.close, Some(close(day(2026, 9, 25), "100.00")));
    }

    #[test]
    fn a_failed_fetch_keeps_what_is_stored_and_says_so() {
        let friday = StoredFacts { close: Some(close(day(2026, 9, 25), "100.00")), latest: None };
        let offline = || Some(Err(AppError::ExternalApi("offline".into())));
        let kept = proposal("X", day(2026, 9, 28), friday, offline());
        assert!(kept.source_failed);
        assert_eq!(kept.close.map(|c| c.day), Some(day(2026, 9, 25)));
        let nothing = proposal("X", day(2026, 9, 28), StoredFacts::default(), offline());
        assert_eq!((nothing.close, nothing.latest, nothing.source_failed), (None, None, true));
    }

    #[test]
    fn the_stored_current_price_wins_over_the_newest_fetched_close() {
        let stored = StoredFacts { close: None, latest: Some(close(day(2026, 12, 6), "140.00")) };
        let proposed = proposal("X", day(2026, 9, 28), stored, Some(Ok(week())));
        assert_eq!(proposed.latest, Some(close(day(2026, 12, 6), "140.00")));
    }

    #[test]
    fn without_a_fetch_the_stored_facts_are_the_proposal() {
        let stored = StoredFacts {
            close: Some(close(day(2026, 9, 28), "110.00")),
            latest: Some(close(day(2026, 12, 6), "140.00")),
        };
        let proposed = proposal("X", day(2026, 9, 28), stored.clone(), None);
        assert_eq!(
            (proposed.close, proposed.latest, proposed.source_failed),
            (stored.close, stored.latest, false)
        );
    }
}
```

- [ ] **Step 3: Run; expect failures.**

Run: `cd src-tauri && cargo test --lib services::purchase_price`
Expected: FAIL — every test panics with `not yet implemented` (the `todo!()` bodies).

- [ ] **Step 4: Implement.** Replace the stubs with:

```rust
//! The proposed price of a stock purchase (spec 2026-12-06, package E): the close of the
//! purchase day or the nearest earlier one, and the newest known price for "today's value".
//!
//! Where the prices come from (no new price source):
//! 1. Stored history first: the ticker's finished days in `stock_value_history` (`is_stale = 0`,
//!    before today; ADR 0033 settles finished days to Yahoo's daily closes) and the price the app
//!    values a position at today (`pricing::resolve_stock_price`: the price cache or a newer
//!    manual price).
//! 2. Then one fetch, only when the stored history lacks the exact day's close or a current price
//!    (a fresh ticker has neither): Yahoo's daily closes from `LOOKBACK_DAYS` before the day until
//!    now, through `price_api::get_historical_stock_prices_yahoo_strict`, the history rebuild's own
//!    request. The command makes the request; this module only decides.
//!
//! Every price stays in the currency its source states; nothing is converted (ADR 0012).

use rusqlite::{params, Connection};

use crate::error::{AppError, Result};
use crate::models::{DayClose, PurchasePriceProposal};
use crate::services::backfill::{price_at_or_before, SECONDS_PER_DAY};
use crate::services::price_api::HistoricalPrice;
use crate::services::pricing;

/// How far back a close may lie and still be proposed for a day (holidays, a halted day).
pub const LOOKBACK_DAYS: i64 = 14;
pub const LOOKBACK_SECONDS: i64 = LOOKBACK_DAYS * SECONDS_PER_DAY;
/// The longest ticker a stock position accepts (`InsertStockInvestment::validate`).
const MAX_TICKER_LEN: usize = 10;

/// The start of the UTC day `ts` falls on.
pub fn day_start(ts: i64) -> i64 {
    ts.div_euclid(SECONDS_PER_DAY) * SECONDS_PER_DAY
}

/// The ticker as a stock position stores it (trimmed, upper case, the characters
/// `InsertStockInvestment::validate` accepts) and the purchase day's start, which may not lie
/// after today.
pub fn validate_request(ticker: &str, day: i64, now: i64) -> Result<(String, i64)> {
    let ticker = ticker.trim().to_ascii_uppercase();
    if ticker.is_empty() {
        return Err(AppError::Validation("validation.tickerRequired".into()));
    }
    if ticker.len() > MAX_TICKER_LEN {
        return Err(AppError::Validation("validation.tickerTooLong".into()));
    }
    if !ticker
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err(AppError::Validation("validation.tickerInvalid".into()));
    }
    let day = day_start(day);
    if day > day_start(now) {
        return Err(AppError::Validation(
            "validation.purchaseDateInFuture".into(),
        ));
    }
    Ok((ticker, day))
}

/// A proposed price as decimal TEXT: six decimals, trailing zeros dropped down to two. Drops the
/// float noise of Yahoo's closes (103.43000030517578) and keeps a pence-scaled price (5.2345).
pub fn price_text(price: f64) -> String {
    let mut text = format!("{price:.6}");
    while text.ends_with('0')
        && text
            .split_once('.')
            .is_some_and(|(_, decimals)| decimals.len() > 2)
    {
        text.pop();
    }
    text
}

fn day_close(price: &HistoricalPrice) -> DayClose {
    DayClose {
        price: price_text(price.price),
        day: day_start(price.timestamp),
        currency: price.currency.clone(),
    }
}

/// The close proposed for `day`: its own close, else the nearest earlier one (its day is said),
/// at most `LOOKBACK_DAYS` back; `None` without one. The rule is `price_at_or_before`.
pub fn select_close(prices: &[HistoricalPrice], day: i64) -> Option<DayClose> {
    let day = day_start(day);
    price_at_or_before(prices, day)
        .filter(|price| day_start(price.timestamp) >= day - LOOKBACK_SECONDS)
        .map(day_close)
}

/// The newest valid close of a series.
pub fn newest_close(prices: &[HistoricalPrice]) -> Option<DayClose> {
    prices
        .iter()
        .filter(|price| price.price.is_finite() && price.price > 0.0)
        .max_by_key(|price| price.timestamp)
        .map(day_close)
}

/// What the profile already knows about a ticker for a purchase day.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct StoredFacts {
    pub close: Option<DayClose>,
    pub latest: Option<DayClose>,
}

/// The stored close for `day` (finished, not stale days of `stock_value_history` within the
/// look-back) and the price the app values the ticker at today.
pub fn stored_facts(conn: &Connection, ticker: &str, day: i64, now: i64) -> Result<StoredFacts> {
    let day = day_start(day);
    let today = day_start(now);
    let until = (day + SECONDS_PER_DAY).min(today);
    let mut stmt = conn.prepare(
        "SELECT recorded_at, price, currency FROM stock_value_history
         WHERE ticker = ?1 AND is_stale = 0 AND recorded_at >= ?2 AND recorded_at < ?3",
    )?;
    let rows = stmt
        .query_map(params![ticker, day - LOOKBACK_SECONDS, until], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    // An unreadable stored price is no price: this is a proposal, never money math.
    let prices: Vec<HistoricalPrice> = rows
        .into_iter()
        .filter_map(|(timestamp, price, currency)| {
            price.trim().parse::<f64>().ok().map(|price| HistoricalPrice {
                timestamp,
                price,
                currency,
            })
        })
        .collect();
    let latest = pricing::resolve_stock_price(conn, ticker)
        .filter(|resolved| resolved.price.is_finite() && resolved.price > 0.0)
        .map(|resolved| DayClose {
            price: resolved.original_price,
            day: day_start(resolved.fetched_at.unwrap_or(now)),
            currency: resolved.currency,
        });
    Ok(StoredFacts {
        close: select_close(&prices, day),
        latest,
    })
}

/// A request is needed unless the stored history has the exact day's close and a current price.
pub fn needs_fetch(stored: &StoredFacts, day: i64) -> bool {
    let exact = stored
        .close
        .as_ref()
        .is_some_and(|close| close.day == day_start(day));
    !(exact && stored.latest.is_some())
}

/// The proposal from the stored facts and the fetch's outcome (`None` when nothing was fetched).
/// The later close wins (the fetched one on a tie); the stored current price wins over the newest
/// fetched close; a failed fetch keeps the stored facts and sets `source_failed`.
pub fn proposal(
    ticker: &str,
    day: i64,
    stored: StoredFacts,
    fetched: Option<Result<Vec<HistoricalPrice>>>,
) -> PurchasePriceProposal {
    let day = day_start(day);
    let (prices, source_failed) = match fetched {
        None => (Vec::new(), false),
        Some(Ok(prices)) => (prices, false),
        Some(Err(error)) => {
            log::debug!("[PURCHASE PRICE] {ticker}: price source failed: {error}");
            (Vec::new(), true)
        }
    };
    let close = match (stored.close, select_close(&prices, day)) {
        (Some(stored), Some(fetched)) if stored.day > fetched.day => Some(stored),
        (stored, fetched) => fetched.or(stored),
    };
    let latest = stored.latest.or_else(|| newest_close(&prices));
    PurchasePriceProposal {
        ticker: ticker.to_string(),
        day,
        close,
        latest,
        source_failed,
    }
}
```

- [ ] **Step 5: Run; expect green.**

Run: `cd src-tauri && cargo test --lib services::purchase_price`
Expected: PASS, 18 tests. Then `cargo fmt --check && cargo clippy -- -D warnings`.

- [ ] **Step 6: Commit.**

```bash
git add src-tauri/src/services/purchase_price.rs src-tauri/src/services/mod.rs src-tauri/src/models/investments.rs
git commit -m "feat(stocks): purchase price proposal service (stored closes first, then a fetch)" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: Command, wire contract and wrapper

**Files:**
- Modify: `src-tauri/src/commands/investments.rs` (new command after `get_stock_benchmark`, `:556-581`; add `use crate::models::PurchasePriceProposal;` to the existing `crate::models::{…}` import and `use crate::services::purchase_price;`)
- Modify: `src-tauri/src/lib.rs:434` (register after `commands::investments::get_stock_benchmark,`)
- Modify: `src-tauri/src/bindings.rs:110` (register after `TickerValueHistoryReport`)
- Modify: `shared/generated-types.ts` (regenerated)
- Modify: `shared/schema.ts` (after `TickerValueHistoryReport`, `:2729-2734`)
- Modify: `src/lib/tauri-api.ts` (type import list `:120-135`; `investmentsApi` after `getStockBenchmark`, `:741-747`)

**Interfaces:**
- Consumes: Task 1's `purchase_price::{validate_request, stored_facts, needs_fetch, proposal, LOOKBACK_SECONDS}`; `price_api::get_historical_stock_prices_yahoo_strict(tickers: &[String], start: i64, end: i64) -> Result<HashMap<String, Vec<HistoricalPrice>>>`.
- Produces: command `get_purchase_price_proposal(ticker: String, day: i64) -> Result<PurchasePriceProposal>`; TS `DayClose`, `PurchasePriceProposal` in `@shared/schema`; `investmentsApi.getPurchasePriceProposal(ticker: string, day: number): Promise<PurchasePriceProposal>`.

- [ ] **Step 1: The command.**

```rust
/// The proposed price of a purchase of `ticker` on `day` (any time of that UTC day) and the
/// ticker's newest price, for the Přidat investici dialog (`services::purchase_price`): stored
/// history first, then one Yahoo request when it lacks the day's close or a current price. The
/// database lock is not held during the request. Offline or with the provider failing, the
/// proposal says `sourceFailed` instead of returning an error.
#[tauri::command]
pub async fn get_purchase_price_proposal(
    db: State<'_, Database>,
    ticker: String,
    day: i64,
) -> Result<PurchasePriceProposal> {
    let now = chrono::Utc::now().timestamp();
    let (ticker, day) = purchase_price::validate_request(&ticker, day, now)?;
    let stored = db.with_conn(|conn| purchase_price::stored_facts(conn, &ticker, day, now))?;
    let fetched = if purchase_price::needs_fetch(&stored, day) {
        Some(
            price_api::get_historical_stock_prices_yahoo_strict(
                std::slice::from_ref(&ticker),
                day - purchase_price::LOOKBACK_SECONDS,
                now,
            )
            .await
            .map(|mut by_ticker| by_ticker.remove(&ticker).unwrap_or_default()),
        )
    } else {
        None
    };
    Ok(purchase_price::proposal(&ticker, day, stored, fetched))
}
```

- [ ] **Step 2: Register** `commands::investments::get_purchase_price_proposal,` in `lib.rs` right after `commands::investments::get_stock_benchmark,`; in `bindings.rs` add `types.register::<crate::models::DayClose>();` and `types.register::<crate::models::PurchasePriceProposal>();` after `TickerValueHistoryReport`.

- [ ] **Step 3: Regenerate the drift detector.**

Run: `cd src-tauri && cargo test generate_bindings -- --ignored`
Expected: PASS; `git diff shared/generated-types.ts` shows exactly the two new types.

- [ ] **Step 4: Mirror into `shared/schema.ts`** after `TickerValueHistoryReport`:

```ts
/**
 * A daily close (or the current price) of a ticker, in the currency its source states. Never
 * converted.
 */
export interface DayClose {
  /** Decimal TEXT, two to six decimals. */
  price: string;
  /** The UTC day start (unix seconds) the price belongs to. */
  day: number;
  currency: string;
}

/** What the Přidat investici dialog proposes for a purchase (`get_purchase_price_proposal`). */
export interface PurchasePriceProposal {
  /** The validated ticker (upper case). */
  ticker: string;
  /** The requested purchase day (UTC day start). */
  day: number;
  /** The close of `day`, else the nearest earlier close at most 14 days before it. */
  close: DayClose | null;
  /** The newest price: the one the app values the ticker at, else the newest fetched close. */
  latest: DayClose | null;
  /** The price source was asked and failed (offline, provider error). */
  sourceFailed: boolean;
}
```

- [ ] **Step 5: The wrapper.** Add `PurchasePriceProposal,` to the `@shared/schema` type import of `tauri-api.ts` (next to `StockBenchmark`), and to `investmentsApi` after `getStockBenchmark`:

```ts
  /**
   * The proposed price of a purchase of `ticker` on `day` (UTC day start, unix seconds) and its
   * newest price, each with its own currency. Stored history first, then Yahoo; offline the
   * result has `sourceFailed` set instead of throwing.
   */
  getPurchasePriceProposal: (ticker: string, day: number) =>
    tauriInvoke<PurchasePriceProposal>('get_purchase_price_proposal', { ticker, day }),
```

- [ ] **Step 6: Gates and commit.**

```bash
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test --lib services::purchase_price && cd ..
npm run lint && npm run typecheck && npm run format:check && npm test
git add src-tauri/src/commands/investments.rs src-tauri/src/lib.rs src-tauri/src/bindings.rs shared/generated-types.ts shared/schema.ts src/lib/tauri-api.ts
git commit -m "feat(stocks): get_purchase_price_proposal command and wire types" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 3: The dialog's pure rules

**Files:**
- Create: `src/utils/add-investment.ts`, `src/utils/add-investment.test.ts`

**Interfaces:**
- Consumes: `DayClose`, `PurchasePriceProposal` from `@shared/schema`; `currencyCodeSchema`, `CurrencyCode` from `@shared/currencies`.
- Produces:
  - `typedTicker(text: string): string | null`
  - `resolveInstrument(entry: { ticker: string; companyName: string; query: string }): { ticker: string; companyName: string } | null`
  - `type ProposalHint = { kind: 'loading' } | { kind: 'exact'; close: DayClose } | { kind: 'earlier'; close: DayClose } | { kind: 'none' } | { kind: 'unavailable' }`
  - `proposalHint(state: { day: number | null; proposal: PurchasePriceProposal | undefined; loading: boolean; failed: boolean }): ProposalHint | null`
  - `type PriceStep = { action: 'set'; price: number; currency: CurrencyCode } | { action: 'clear' } | { action: 'keep' }`
  - `nextPrice(current: unknown, lastApplied: string | null, close: DayClose | null): PriceStep`
  - `isProposedPrice(current: unknown, currency: string, close: DayClose | null): boolean`
  - `interface PurchaseSummary { value: number; gain: number; ratio: number; currency: string; day: number }`
  - `purchaseSummary(input: { quantity: unknown; price: unknown; fee: unknown; currency: string; latest: DayClose | null }): PurchaseSummary | null`

- [ ] **Step 1: Write the failing tests** `src/utils/add-investment.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { DayClose, PurchasePriceProposal } from '@shared/schema';
import {
  isProposedPrice,
  nextPrice,
  proposalHint,
  purchaseSummary,
  resolveInstrument,
  typedTicker,
} from './add-investment';

const DAY = 86_400;
const MON = 20_360 * DAY; // Monday 2025-09-29
const FRI = MON - 3 * DAY;
const close = (day: number, price: string, currency = 'EUR'): DayClose => ({ price, day, currency });
const proposal = (over: Partial<PurchasePriceProposal> = {}): PurchasePriceProposal => ({
  ticker: 'VWCE.DE',
  day: MON,
  close: null,
  latest: null,
  sourceFailed: false,
  ...over,
});

describe('typedTicker', () => {
  it('takes a ticker as typed, trimmed and upper-cased', () => {
    expect(typedTicker(' vwce.de ')).toBe('VWCE.DE');
    expect(typedTicker('BRK-B')).toBe('BRK-B');
  });

  it('refuses what a stock position would refuse', () => {
    expect(typedTicker('')).toBeNull();
    expect(typedTicker('Apple Inc')).toBeNull();
    expect(typedTicker('ABCDEFGHIJK')).toBeNull();
    expect(typedTicker('^GSPC')).toBeNull();
  });
});

describe('resolveInstrument', () => {
  it('prefers the chosen search result', () => {
    expect(resolveInstrument({ ticker: 'AAPL', companyName: 'Apple Inc.', query: 'x' })).toEqual({
      ticker: 'AAPL',
      companyName: 'Apple Inc.',
    });
  });

  it('falls back to the typed ticker as both values (offline)', () => {
    expect(resolveInstrument({ ticker: '', companyName: '', query: 'vwce.de' })).toEqual({
      ticker: 'VWCE.DE',
      companyName: 'VWCE.DE',
    });
  });

  it('has nothing for a name that is not a ticker', () => {
    expect(resolveInstrument({ ticker: '', companyName: '', query: 'Vanguard All-World' })).toBeNull();
  });
});

describe('proposalHint', () => {
  const base = { day: MON, proposal: undefined, loading: false, failed: false };

  it('says nothing without a day or an instrument', () => {
    expect(proposalHint({ ...base, day: null, loading: true })).toBeNull();
    expect(proposalHint(base)).toBeNull();
  });

  it('is loading while the request runs', () => {
    expect(proposalHint({ ...base, loading: true })).toEqual({ kind: 'loading' });
  });

  it("names the day's own close", () => {
    const own = close(MON, '110.00');
    expect(proposalHint({ ...base, proposal: proposal({ close: own }) })).toEqual({
      kind: 'exact',
      close: own,
    });
  });

  it('names the nearest earlier close and its day', () => {
    const friday = close(FRI, '100.00');
    expect(proposalHint({ ...base, proposal: proposal({ close: friday }) })).toEqual({
      kind: 'earlier',
      close: friday,
    });
  });

  it('says none when no close is known, and unavailable when the source failed', () => {
    expect(proposalHint({ ...base, proposal: proposal() })).toEqual({ kind: 'none' });
    expect(proposalHint({ ...base, proposal: proposal({ sourceFailed: true }) })).toEqual({
      kind: 'unavailable',
    });
    expect(proposalHint({ ...base, failed: true })).toEqual({ kind: 'unavailable' });
  });

  it('ignores a proposal for another day', () => {
    expect(proposalHint({ ...base, proposal: proposal({ day: FRI }) })).toBeNull();
  });
});

describe('nextPrice', () => {
  const monday = close(MON, '110.5');

  it('fills a blank field with the close and its currency', () => {
    expect(nextPrice(0, null, monday)).toEqual({ action: 'set', price: 110.5, currency: 'EUR' });
    expect(nextPrice('', null, monday)).toEqual({ action: 'set', price: 110.5, currency: 'EUR' });
  });

  it('replaces its own earlier proposal', () => {
    expect(nextPrice('100', '100.00', monday)).toEqual({
      action: 'set',
      price: 110.5,
      currency: 'EUR',
    });
  });

  it('never replaces a price the person typed', () => {
    expect(nextPrice('99', '100.00', monday)).toEqual({ action: 'keep' });
    expect(nextPrice(99, null, monday)).toEqual({ action: 'keep' });
  });

  it('empties its own earlier proposal when the new day has no close', () => {
    expect(nextPrice(100, '100.00', null)).toEqual({ action: 'clear' });
    expect(nextPrice(0, null, null)).toEqual({ action: 'keep' });
  });

  it('treats a close in an unknown currency as no close', () => {
    expect(nextPrice(0, null, close(MON, '5', 'XXX'))).toEqual({ action: 'keep' });
  });
});

describe('isProposedPrice', () => {
  it('holds while the field shows the close in its currency', () => {
    const monday = close(MON, '110.50');
    expect(isProposedPrice(110.5, 'EUR', monday)).toBe(true);
    expect(isProposedPrice('110.5', 'EUR', monday)).toBe(true);
    expect(isProposedPrice(110, 'EUR', monday)).toBe(false);
    expect(isProposedPrice(110.5, 'USD', monday)).toBe(false);
    expect(isProposedPrice(110.5, 'EUR', null)).toBe(false);
  });
});

describe('purchaseSummary', () => {
  const latest = close(MON + 60 * DAY, '120');

  it("computes today's value and the gain including the fee", () => {
    expect(
      purchaseSummary({ quantity: 10, price: 100, fee: '5', currency: 'EUR', latest })
    ).toEqual({ value: 1200, gain: 195, ratio: 195 / 1005, currency: 'EUR', day: MON + 60 * DAY });
  });

  it('reads a blank fee as none', () => {
    expect(purchaseSummary({ quantity: 2, price: 100, fee: '', currency: 'EUR', latest })?.gain).toBe(
      40
    );
  });

  it('is null until it can be computed, and never across currencies', () => {
    expect(purchaseSummary({ quantity: 0, price: 100, fee: '', currency: 'EUR', latest })).toBeNull();
    expect(purchaseSummary({ quantity: 1, price: '', fee: '', currency: 'EUR', latest })).toBeNull();
    expect(purchaseSummary({ quantity: 1, price: 100, fee: '-1', currency: 'EUR', latest })).toBeNull();
    expect(purchaseSummary({ quantity: 1, price: 100, fee: '', currency: 'USD', latest })).toBeNull();
    expect(
      purchaseSummary({ quantity: 1, price: 100, fee: '', currency: 'EUR', latest: null })
    ).toBeNull();
  });
});
```

- [ ] **Step 2: Run; expect failure.**

Run: `npx vitest run src/utils/add-investment.test.ts`
Expected: FAIL — `Failed to resolve import "./add-investment"`.

- [ ] **Step 3: Implement** `src/utils/add-investment.ts`:

```ts
/**
 * The rules of the Přidat investici dialog (spec 2026-12-06, package E): which instrument is
 * added, what the price field says about the proposed price, when a proposal may fill the field,
 * and the "today's value" line. Prices stay in their own currency; nothing is converted.
 */
import type { DayClose, PurchasePriceProposal } from '@shared/schema';
import { currencyCodeSchema, type CurrencyCode } from '@shared/currencies';

/** What a stock position accepts (`InsertStockInvestment::validate`): 1–10 of A–Z, 0–9, `.`, `-`. */
const TICKER = /^[A-Z0-9.-]{1,10}$/;

/** The text of the instrument field as a ticker, or null when it cannot be one. */
export function typedTicker(text: string): string | null {
  const ticker = text.trim().toUpperCase();
  return TICKER.test(ticker) ? ticker : null;
}

/**
 * The ticker and name to store: the chosen search result, else the typed text as both (offline,
 * or an instrument the search does not know). Null when there is neither.
 */
export function resolveInstrument(entry: {
  ticker: string;
  companyName: string;
  query: string;
}): { ticker: string; companyName: string } | null {
  if (entry.ticker) return { ticker: entry.ticker, companyName: entry.companyName || entry.ticker };
  const ticker = typedTicker(entry.query);
  return ticker ? { ticker, companyName: ticker } : null;
}

export type ProposalHint =
  | { kind: 'loading' }
  | { kind: 'exact'; close: DayClose }
  | { kind: 'earlier'; close: DayClose }
  | { kind: 'none' }
  | { kind: 'unavailable' };

/**
 * What the price field says about the proposal for `day`: loading, the day's own close, the
 * nearest earlier close (its day is said), none known, or prices unavailable. Null while there is
 * no day or no instrument to ask about.
 */
export function proposalHint(state: {
  day: number | null;
  proposal: PurchasePriceProposal | undefined;
  loading: boolean;
  failed: boolean;
}): ProposalHint | null {
  const { day, proposal, loading, failed } = state;
  if (day === null) return null;
  if (loading) return { kind: 'loading' };
  if (failed) return { kind: 'unavailable' };
  if (!proposal || proposal.day !== day) return null;
  if (proposal.close) {
    return { kind: proposal.close.day === day ? 'exact' : 'earlier', close: proposal.close };
  }
  return proposal.sourceFailed ? { kind: 'unavailable' } : { kind: 'none' };
}

export type PriceStep =
  | { action: 'set'; price: number; currency: CurrencyCode }
  | { action: 'clear' }
  | { action: 'keep' };

/** Blank, zero (the form's default) or not a number. */
function isBlank(value: unknown): boolean {
  if (value === '' || value === null || value === undefined) return true;
  const amount = Number(value);
  return !Number.isFinite(amount) || amount === 0;
}

function samePrice(value: unknown, price: string | null): boolean {
  return price !== null && !isBlank(value) && Number(value) === Number(price);
}

/**
 * What a newly arrived close does to the price field. It fills a blank field or replaces the
 * proposal it put there before (`lastApplied`); a price the person typed is never replaced. A
 * field still holding an earlier proposal is emptied when there is no usable close now.
 */
export function nextPrice(
  current: unknown,
  lastApplied: string | null,
  close: DayClose | null
): PriceStep {
  const ours = samePrice(current, lastApplied);
  if (!ours && !isBlank(current)) return { action: 'keep' };
  const currency = close ? currencyCodeSchema.safeParse(close.currency) : null;
  if (close && currency?.success) {
    return { action: 'set', price: Number(close.price), currency: currency.data };
  }
  return ours ? { action: 'clear' } : { action: 'keep' };
}

/** The field still shows the proposed close in its currency ("navržená cena"). */
export function isProposedPrice(
  current: unknown,
  currency: string,
  close: DayClose | null
): boolean {
  return close !== null && close.currency === currency && samePrice(current, close.price);
}

export interface PurchaseSummary {
  /** Quantity × the newest price. */
  value: number;
  /** `value` − (quantity × price + fee). */
  gain: number;
  /** `gain` ÷ the cost. */
  ratio: number;
  currency: string;
  /** The day of the newest price. */
  day: number;
}

/**
 * Today's value and the gain since purchase, in the purchase currency. Null until quantity and
 * price are positive, the fee is blank or non-negative, and the newest price is in that currency.
 */
export function purchaseSummary(input: {
  quantity: unknown;
  price: unknown;
  fee: unknown;
  currency: string;
  latest: DayClose | null;
}): PurchaseSummary | null {
  const { latest, currency } = input;
  if (!latest || latest.currency !== currency) return null;
  const quantity = Number(input.quantity);
  const price = isBlank(input.price) ? NaN : Number(input.price);
  const fee = typeof input.fee === 'string' && input.fee.trim() === '' ? 0 : Number(input.fee ?? 0);
  const latestPrice = Number(latest.price);
  const numbers = [quantity, price, fee, latestPrice];
  if (!numbers.every(Number.isFinite) || quantity <= 0 || price <= 0 || fee < 0 || latestPrice <= 0) {
    return null;
  }
  const cost = quantity * price + fee;
  const value = quantity * latestPrice;
  const gain = value - cost;
  return { value, gain, ratio: gain / cost, currency, day: latest.day };
}
```

- [ ] **Step 4: Run; expect green.**

Run: `npx vitest run src/utils/add-investment.test.ts`
Expected: PASS (all describe blocks).

- [ ] **Step 5: Gates and commit.**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/add-investment.ts src/utils/add-investment.test.ts
git commit -m "feat(stocks): pure rules of the add-investment dialog (ticker, proposal, summary)" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 4: One instrument field and a plain purchase date

**Files:**
- Modify: `src/components/stocks/AddInvestmentModal.tsx` (form schema `:37-45`, defaults `:72-97`, search state `:99-147`, the two fields and the suggestions `:212-317`, the date field `:319-332`, `mutationFn` `:150-165`)
- Modify: `src/i18n/locales/*/stocks.json` (`modal.add`), `src/i18n/locales/*/common.json` (`validation`), ten locales each

**Interfaces:**
- Consumes: `typedTicker`, `resolveInstrument` (Task 3); `priceApi.searchStockTickers`; `exchangeName`, `currencyForExchange`, `resolveTickerCurrency` (`@/utils/exchange-names`); `todayIsoUtc` (`@/utils/period`); `isoDayToUnix` (`@/utils/stock-splits`); `InputWrap` with `icon` (`@/components/ui/input`).
- Produces: unchanged props `{ open, onOpenChange, initial? }`; form values `{ query: string; ticker: string; companyName: string; date: string; quantity: number; pricePerUnit: number; currency: CurrencyCode; fee?: string }`; component state `picked: PickedInstrument | null` with `interface PickedInstrument { symbol: string; name: string; exchange: string | null; currency: string | null }`. Task 5 builds on these names.

- [ ] **Step 1: Strings.** In `stocks.json`, `modal.add`, all ten locales. Before removing a key, run `grep -rn "modal.add.<key>" src --exclude-dir=locales` and confirm the only hit was `AddInvestmentModal.tsx` (crypto, real estate and the others use their own namespaces).

New (cs / en):

```json
"instrument": "Název nebo ticker",
"instrumentPlaceholder": "např. Vanguard, Apple, VWCE",
"instrumentHint": "Hledá se při psaní, podle názvu i tickeru. Nenajde-li se, napište ticker.",
"noResults": "Nic nenalezeno. Zkuste jiný název, nebo napište ticker.",
"change": "Změnit",
"purchaseDateHint": "Stačí přibližně. Od toho dne se počítá výkonnost."
```

```json
"instrument": "Name or ticker",
"instrumentPlaceholder": "e.g. Vanguard, Apple, VWCE",
"instrumentHint": "Searches as you type, by name or ticker. If nothing is found, type the ticker.",
"noResults": "Nothing found. Try another name, or type the ticker.",
"change": "Change",
"purchaseDateHint": "Roughly is fine. Performance counts from that day."
```

Changed (all ten): `purchaseDate` cs "Kdy jste nakoupili?" / en "When did you buy?"; `searchError` cs "Hledání a ceny teď nejsou dostupné. Napište ticker a cenu vyplňte sami." / en "Search and prices are unavailable right now. Type the ticker and enter the price yourself."

Removed (all ten): `modal.add.ticker`, `modal.add.companyName`, `modal.add.search`, `modal.add.searchHint`, `modal.add.noTickerFound`. (The other unused keys of `modal.add` — `companyDetails`, `financialDetails`, `selectTicker`, `multipleResults`, `selected`, `searchByName`, `searchByTicker` — are not this package's; leave them.)

In `common.json`, `validation`, all ten: `instrumentRequired` cs "Vyberte investici z nabídky, nebo napište její ticker." / en "Pick an investment from the list, or type its ticker."

- [ ] **Step 2: Form schema.**

```ts
const formSchema = z
  .object({
    /** The instrument field's text while nothing is chosen. */
    query: z.string(),
    /** Set by choosing a search result (or `initial`); empty while only typed. */
    ticker: z.string(),
    companyName: z.string(),
    quantity: requiredNumber('validation.quantityRequired').positive('validation.quantityPositive'),
    pricePerUnit: requiredNumber('validation.priceRequired').positive('validation.pricePositive'),
    currency: currencyCodeSchema,
    fee: optionalFee(),
    date: z
      .string()
      .min(1, 'validation.dateRequired')
      .refine((iso) => iso <= todayIsoUtc(), 'validation.purchaseDateInFuture'),
  })
  .superRefine((values, ctx) => {
    if (!resolveInstrument(values)) {
      ctx.addIssue({ code: 'custom', path: ['query'], message: 'validation.instrumentRequired' });
    }
  });
```

(An object refinement as in `BudgetGoalDialog.tsx`; zod 4 runs it once the fields themselves pass, so the instrument message may follow the other field errors. The `FormMessage` of the `query` field shows it.)

Defaults: `{ query: '', ticker: '', companyName: '', quantity: 0, pricePerUnit: 0, currency: 'USD', fee: '', date: '' }` (the date is no longer prefilled). The `initial` effect resets to `{ query: '', ticker: initial.ticker, companyName: initial.companyName ?? initial.ticker, quantity: 0, pricePerUnit: 0, currency: (initial.currency as CurrencyCode | null) ?? 'USD', fee: '', date: todayIsoUtc() }` (a watchlist buy is a purchase made now, so it keeps today's date as before) and calls `setPicked({ symbol: initial.ticker, name: initial.companyName ?? initial.ticker, exchange: null, currency: initial.currency ?? null })`.

`mutationFn`: `const instrument = resolveInstrument(values) ?? { ticker: values.ticker, companyName: values.companyName };` then build `investmentData` and `initialTransaction` from `instrument`, with `transactionDate: isoDayToUnix(values.date) ?? Math.floor(Date.now() / 1000)`. `onSuccess` additionally calls `setPicked(null)` and `closeSuggestions()` after `form.reset()`.

- [ ] **Step 3: Search state.** Keep `SEARCH_DEBOUNCE_MS`, `MIN_AUTO_SEARCH_CHARS`, `SEARCH_STALE_MS`, `typedQuery`, `forcedQuery`, the `['stock-ticker-search', queryText]` query and `closeSuggestions` as they are. Remove the search button (and its `Search`-in-a-button markup); its "search now" stays reachable with Enter in the field: `onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); searchNow(e.currentTarget.value); } }}`. `selectTicker(result)` sets `ticker` = `result.symbol`, `companyName` = `result.shortname || result.symbol`, `currency` = `resolveTickerCurrency(result.exchange).currency` (all `shouldValidate: true`), `query` = `''`, then `setPicked({ symbol: result.symbol, name: result.shortname || result.symbol, exchange: result.exchange, currency: currencyForExchange(result.exchange) })` and closes the suggestions. A new `changeInstrument()` sets `ticker`, `companyName` and `query` to `''`, `setPicked(null)`; the input mounts again and its `autoFocus` puts the cursor in it. Task 5 adds the price clean-up to it.

- [ ] **Step 4: Markup of the instrument field** (replaces the two-column `ticker` / `companyName` grid). One full-width `FormField name="query"`:
  - `FormLabel`: `t('modal.add.instrument')`.
  - Nothing picked: `InputWrap icon={waiting && showSuggestions ? <Loader2 className="animate-spin" /> : <Search />}` around `<Input placeholder={t('modal.add.instrumentPlaceholder')} autoFocus autoComplete="off" {...field} onChange={(e) => { field.onChange(e); handleSearchTyping(e.target.value); }} onKeyDown={…} />`. Under it `FormDescription` with `t('modal.add.instrumentHint')` while the suggestions are closed, and `FormMessage` (shows `validation.instrumentRequired`).
  - Picked: instead of the input, a row `div.flex.items-center.gap-3.rounded-r3.border.border-line.px-3.py-2.5` holding `div.min-w-0.flex-1` with `<b className="block truncate text-table font-650 text-ink">{picked.name}</b>` and `<small className="block truncate text-micro font-500 text-ink-4 num">{[picked.symbol, exchangeName(picked.exchange), picked.currency].filter(Boolean).join(' · ')}</small>`, then `<Button type="button" variant="link" size="sm" onClick={changeInstrument}>{t('modal.add.change')}</Button>`.
  - Suggestions panel: as today (`rounded-r3 border border-line-strong bg-paper shadow-pop`, `aria-live="polite"`), shown under the input while nothing is picked. Each row button keeps symbol (`w-16 shrink-0 font-650 num`) and name (`min-w-0 flex-1 truncate text-ink-2`); the right-hand span becomes `{[exchangeName(result.exchange), currencyForExchange(result.exchange)].filter(Boolean).join(' · ')}` (`shrink-0 text-micro font-500 text-ink-4`). Empty result: `t('modal.add.noResults')`; failure: `t('modal.add.searchError')` (`text-loss`); waiting: `t('modal.add.searching')`.
  - The search returns no currency; the row's currency is the exchange's usual one (`currencyForExchange`), and Task 5's proposal replaces it with the currency Yahoo states for the prices.

- [ ] **Step 5: The date field** (first cell of the date | quantity row): `FormLabel` `t('modal.add.purchaseDate')` ("Kdy jste nakoupili?"); `<Input type="date" max={todayIsoUtc()} {...field} />`; `FormDescription` `t('modal.add.purchaseDateHint')`; `FormMessage`. No default value (empty until chosen), except with `initial`.

- [ ] **Step 6: Check by hand in the dev app** (desktop Stocks → Přidat investici): one field; typing "van" lists Vanguard funds with exchange · currency; choosing one shows the picked row with Změnit; Změnit returns to an empty, focused field; Enter on a one-letter query searches; submitting with "Vanguard All-World" typed and nothing chosen shows "Vyberte investici z nabídky, nebo napište její ticker."; a future date shows "Datum koupě nemůže být v budoucnosti"; an empty date shows "Datum je povinné"; Stock Monitor → Koupit do portfolia opens with the watched instrument picked and today's date.

- [ ] **Step 7: Gates and commit.**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/components/stocks/AddInvestmentModal.tsx src/i18n/locales/*/stocks.json src/i18n/locales/*/common.json
git commit -m "feat(stocks): one Název nebo ticker field and an unfilled purchase date" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 5: Proposed price, today's value and the broker-import link

**Files:**
- Modify: `src/components/stocks/AddInvestmentModal.tsx` (props, the proposal query and effect, the price field, the summary, the link)
- Modify: `src/pages/Stocks.tsx` (the `<AddInvestmentModal open={addOpen} … />` line, `:344` before B)
- Modify: `src/i18n/locales/*/stocks.json` (`modal.add`, ten locales)
- Modify: `docs/DEPRECATED.md:51`

**Interfaces:**
- Consumes: `investmentsApi.getPurchasePriceProposal` (Task 2); `proposalHint`, `nextPrice`, `isProposedPrice`, `purchaseSummary` (Task 3); Task 4's form values and `picked`/`changeInstrument`; `useFormat` (`@/lib/use-format`: `money`, `day`); `ChangeBadge` (`@/components/common/ChangeBadge`); `isoDayToUnix`.
- Produces: new optional prop `onOpenImport?: () => void` on `AddInvestmentModal` ("Máte víc obchodů? …" is shown only when it is passed); query key `['purchase-price-proposal', ticker, day]`.

- [ ] **Step 1: Strings.** `stocks.json`, `modal.add`, all ten locales (cs / en):

```json
"proposedMark": "navržená cena",
"proposedExact": "Zavírací cena z {{date}}. Přepište ji, pokud jste platili jinak.",
"proposedEarlier": "Pro ten den zavírací cenu nemáme, toto je cena z {{date}}. Přepište ji, pokud jste platili jinak.",
"proposedNone": "Cenu pro tento den neznáme. Vyplňte ji sami.",
"priceUnavailable": "Ceny se nepodařilo načíst. Cenu za kus vyplňte sami.",
"priceLoading": "Hledám cenu z {{date}}…",
"restoreProposed": "Vrátit cenu z {{date}}",
"summary": "Dnes má hodnotu {{value}} · od nákupu {{gain}}",
"summaryPriceDate": "Podle ceny z {{date}}.",
"importLink": "Máte víc obchodů? Importovat výpis od brokera"
```

```json
"proposedMark": "proposed price",
"proposedExact": "Closing price on {{date}}. Type over it if you paid a different price.",
"proposedEarlier": "There is no close for that day; this is the price of {{date}}. Type over it if you paid a different price.",
"proposedNone": "No price is known for that day. Enter it yourself.",
"priceUnavailable": "Prices could not be loaded. Enter the price per share yourself.",
"priceLoading": "Looking up the price on {{date}}…",
"restoreProposed": "Use the price from {{date}}",
"summary": "Worth {{value}} today · {{gain}} since purchase",
"summaryPriceDate": "Based on the price of {{date}}.",
"importLink": "More trades? Import a broker statement"
```

- [ ] **Step 2: The proposal query and the effect.** New imports: `useRef` (react), `Upload` (lucide-react), `investmentsApi` beside `priceApi` (`@/lib/tauri-api`), `type PurchasePriceProposal` (`@shared/schema`), `useFormat` (`@/lib/use-format`), `ChangeBadge` (`@/components/common/ChangeBadge`), and Task 3's `isProposedPrice`, `nextPrice`, `proposalHint`, `purchaseSummary`. `const fmt = useFormat();`

```ts
const ticker = form.watch('ticker');
const date = form.watch('date');
const day = isoDayToUnix(date);
const proposalQuery = useQuery<PurchasePriceProposal>({
  queryKey: ['purchase-price-proposal', ticker, day],
  queryFn: () => investmentsApi.getPurchasePriceProposal(ticker, day as number),
  // Only a chosen instrument (search result or `initial`); a hand-typed ticker gets no proposal
  enabled: open && ticker !== '' && day !== null,
  staleTime: 5 * 60 * 1000,
});
const close = proposalQuery.data?.day === day ? (proposalQuery.data?.close ?? null) : null;
const latest = proposalQuery.data?.day === day ? (proposalQuery.data?.latest ?? null) : null;
/** The price this dialog last put into the field (null when the person owns the field). */
const lastApplied = useRef<string | null>(null);

useEffect(() => {
  if (!proposalQuery.data || proposalQuery.data.day !== day) return;
  const step = nextPrice(form.getValues('pricePerUnit'), lastApplied.current, proposalQuery.data.close);
  if (step.action === 'set') {
    form.setValue('pricePerUnit', step.price, { shouldValidate: true });
    form.setValue('currency', step.currency, { shouldValidate: true });
    lastApplied.current = proposalQuery.data.close?.price ?? null;
  } else if (step.action === 'clear') {
    form.setValue('pricePerUnit', 0);
    lastApplied.current = null;
  }
}, [proposalQuery.data, day, form]);
```

`changeInstrument()` (Task 4) gains: `if (nextPrice(form.getValues('pricePerUnit'), lastApplied.current, null).action === 'clear') { form.setValue('pricePerUnit', 0); lastApplied.current = null; }`. `onSuccess` and the `initial` effect set `lastApplied.current = null`.

- [ ] **Step 3: The price field** (first cell of the price | currency row):
  - `const price = form.watch('pricePerUnit'); const proposed = isProposedPrice(price, currency, close);`
  - `const hint = proposalHint({ day, proposal: proposalQuery.data, loading: proposalQuery.isFetching, failed: proposalQuery.isError });`
  - `FormLabel className="flex justify-between"`: `<span>{t('modal.add.pricePerShare')}</span>` and, when `proposed`, `<span className="font-500 text-ink-5">{t('modal.add.proposedMark')}</span>` (the inline marker the design system uses for "nepovinné").
  - Input as today (`InputWrap unit={currency}`, `type="number" step="any"`).
  - Under it, `FormDescription` by `hint` (dates through `fmt.day(hint.close.day)` / `fmt.day(day)`; `day` is never null while `hint` is not):
    - `loading` → `t('modal.add.priceLoading', { date: fmt.day(day) })`;
    - `exact` and `proposed` → `t('modal.add.proposedExact', { date })`; `earlier` and `proposed` → `t('modal.add.proposedEarlier', { date })` (date of `hint.close.day`);
    - `exact` / `earlier` and not `proposed` → `<Button type="button" variant="link" size="sm" onClick={restore}>{t('modal.add.restoreProposed', { date })}</Button>`, where `restore` sets `pricePerUnit` = `Number(hint.close.price)`, `currency` = the close's currency when `currencyCodeSchema.safeParse` accepts it, and `lastApplied.current = hint.close.price`;
    - `none` → `t('modal.add.proposedNone')`; `unavailable` → `t('modal.add.priceUnavailable')`;
    - `null` → nothing. `FormMessage` replaces the description on an error, as for every field.

- [ ] **Step 4: Today's value.** After the fee field:

```tsx
const summary = purchaseSummary({
  quantity: form.watch('quantity'),
  price,
  fee: form.watch('fee'),
  currency,
  latest,
});
// …
{summary && (
  <div className="rounded-r3 bg-well px-3 py-2.5" aria-live="polite">
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-table text-ink-2">
      <span>
        {t('modal.add.summary', {
          value: fmt.money(summary.value, summary.currency),
          gain: fmt.money(summary.gain, summary.currency, { signed: true }),
        })}
      </span>
      <ChangeBadge ratio={summary.ratio} />
    </p>
    <p className="mt-0.5 text-micro font-500 text-ink-4">
      {t('modal.add.summaryPriceDate', { date: fmt.day(summary.day) })}
    </p>
  </div>
)}
```

Native currency only (rule 10): the line shows nothing when the newest price is in another currency than the purchase.

- [ ] **Step 5: The broker-import link.** Props: `onOpenImport?: () => void` (doc comment: "Opens the page's broker import; the link is shown only when given."). As the last child of the `<form>`, when `onOpenImport` is set:

```tsx
<div className="flex justify-start">
  <Button
    type="button"
    variant="link"
    size="sm"
    onClick={() => {
      onOpenChange(false);
      onOpenImport();
    }}
  >
    <Upload />
    {t('modal.add.importLink')}
  </Button>
</div>
```

It sits at the bottom left of the body, not in the footer: the design system keeps the footer to ghost "Zrušit" left and the primary right. In `src/pages/Stocks.tsx` change the dialog line to `<AddInvestmentModal open={addOpen} onOpenChange={setAddOpen} onOpenImport={() => setImportOpen(true)} />` (re-read the file first: package B edits the same page).

- [ ] **Step 6: `docs/DEPRECATED.md:51`.** Replace the row's "Use instead" cell with: "The page-head "Importovat CSV" button; since 2026-12-06 (spec first impression, E) also the dialog's `onOpenImport` link, which opens the page's `StockImportDialog` and never imports inside the dialog".

- [ ] **Step 7: Check by hand** (desktop Stocks, sample profile): choose VWCE.DE, date 2025-11-18 → the price fills with "navržená cena" and "Zavírací cena z 18. 11. 2025…"; a Saturday → Friday's close and "Pro ten den zavírací cenu nemáme…"; type another price → the marker goes, "Vrátit cenu z …" brings it back; quantity 12 → the summary line in EUR with a green or red badge; a date before the fund existed → the field empties and "Cenu pro tento den neznáme."; the import link closes the dialog and opens the broker import.

- [ ] **Step 8: Gates and commit.**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/components/stocks/AddInvestmentModal.tsx src/pages/Stocks.tsx src/i18n/locales/*/stocks.json docs/DEPRECATED.md
git commit -m "feat(stocks): proposed purchase price, today's value and the broker-import link" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 6: Live check and docs

**Files:**
- Modify: `docs/design-system/README.md:262` (Field row)
- Modify: `PRIVACY.md:73` (Yahoo Finance row, "When" column)
- Modify: `CHANGELOG.md` (`## [Unreleased]`)

- [ ] **Step 1: Docs.**
  - Design system, Field row, after "optional marker inline;": "a value Moony proposes (the purchase price in Přidat investici) carries "navržená cena" in the same place until it is typed over, with the source and day in the hint;".
  - `PRIVACY.md`, Yahoo row, "When" column: after "when you add or import stock transactions", insert "(choosing an investment and a purchase day in Přidat investici asks for its daily closes from two weeks before that day until today, to propose the price)". The "What" column already names ticker symbols, search text and date ranges; no change there.
  - `CHANGELOG.md`, `## [Unreleased]`, `### Added` (create the heading if the section is still empty; other packages may have added it): "- **Adding an investment.** One "Name or ticker" field finds shares and ETFs as you type. Pick the day you bought and Moony proposes that day's closing price (or the nearest earlier one, with its date), marked until you type over it, and shows what the position is worth today and the gain since purchase. Offline, type the ticker and the price yourself. A link leads to the broker import."
  - Commit: `git add docs/design-system/README.md PRIVACY.md CHANGELOG.md` and `git commit -m "docs(stocks): proposed purchase price in the design system, privacy and changelog" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`.

- [ ] **Step 2: Full Rust suite, in the background.** `cd src-tauri && cargo test` (about 30 minutes; do not pipe through `head`). Expected: green. Meanwhile do the walk.

- [ ] **Step 3: Walk-through on the desktop** (`npm run tauri dev` from the worktree; another session may hold port 1420, so use the worktree's own port as the other first-impression packages do). Light and dark, and the dialog once each in English, Czech, German and Japanese (`docs/standards/testing.md` UI verification: no cut-off label, no text under a button).
  1. **Sample profile**, Akcie → Přidat investici. Expect: title and one sentence; one field "Název nebo ticker" with the search icon and the placeholder; the hint under it; no date in "Kdy jste nakoupili?"; price 0 without a marker; no summary; "Máte víc obchodů? Importovat výpis od brokera" bottom left; footer Zrušit left, Přidat investici right.
  2. Type "van": after the pause the list shows Vanguard funds with name, ticker, exchange · currency. Choose the FTSE All-World on Xetra (VWCE.DE). Expect the picked row "VWCE.DE · Frankfurt / Xetra · EUR" with Změnit; currency EUR.
  3. Date 2025-11-18 (a Tuesday). Expect "Hledám cenu z 18. 11. 2025…", then the price filled, "navržená cena" beside the label, hint "Zavírací cena z 18. 11. 2025. Přepište ji…".
  4. Date 2025-11-15 (a Saturday). Expect Friday's close, hint "Pro ten den zavírací cenu nemáme, toto je cena z 14. 11. 2025…".
  5. Type 100 into the price. Expect the marker gone and "Vrátit cenu z 14. 11. 2025"; click it; the close and the marker are back. Change the date again: a typed price is never replaced, a proposed one is.
  6. Quantity 12, fee 2. Expect "Dnes má hodnotu … EUR · od nákupu +… EUR" with a green or red badge and "Podle ceny z {today or the last trading day}.".
  7. Date 2001-01-02 (before the fund existed). Expect the price emptied to 0 and "Cenu pro tento den neznáme. Vyplňte ji sami.", no summary.
  8. Save with a valid day. Expect the toast, the row in the table, the history rebuild afterwards (as before this package).
  9. Přidat investici → the import link. Expect the add dialog to close and the broker import to open.
  10. Stock Monitor → a watched stock → Koupit do portfolia (list and detail). Expect the watched instrument already picked, today's date, a proposed price (today's close or the last trading day's, with its date) and the summary; no import link.
  11. Offline (Wi-Fi off). Přidat investici, type "AAPL": the list says "Hledání a ceny teď nejsou dostupné…"; press Přidat investici with a date, quantity and a typed price: the position is created with ticker and name AAPL. From Stock Monitor offline: "Ceny se nepodařilo načíst. Cenu za kus vyplňte sami.", unless the stored history already holds that day's close and a current price.
  12. Validation: nothing chosen and "Vanguard All-World" typed → "Vyberte investici z nabídky, nebo napište její ticker."; no date → "Datum je povinné"; tomorrow → "Datum koupě nemůže být v budoucnosti".
  13. Open Nákup, Prodej and Upravit transakci on a position once each: unchanged.
- [ ] **Step 4: Fresh profile.** Create a new profile with investments switched on (wizard as package D left it). Akcie → Přidat investici → the same steps 2–8 on a ticker nobody holds (for example CSPX.L, quoted in USD on London: expect the proposal to switch the currency from the exchange's GBP to USD). Expect the price proposed from the fetch, the summary in USD, and after saving the position valued at the next price refresh.
- [ ] **Step 5: Phone shell look** (the dialog is shared): open the phone layout per the project's phone-shell recipe, Majetek → + → Investice, at 320 pt width, light and dark. Expect the same fields, nothing cut off, no import link.
- [ ] **Step 6: Report** what was not checked (Windows/Linux, a real iPhone; native review of the eight AI translations) and the full `cargo test` result.

---

## Self-review

- Spec E bullets → tasks: one field, search while typing by name and ticker, rows with name, ticker, exchange and currency, both stored values filled (Task 4); shares and ETFs as today (search unchanged, Task 4); date asked plainly, not prefilled (Task 4); proposed close marked "navržená cena", removed by typing over, nearest earlier close with its date, empty with none (Tasks 1, 3, 5); today's value and gain under the fields (Tasks 3, 5); link to the broker import bottom left (Task 5); one new thin command over the existing lookup, no new price source (Tasks 1, 2); offline and failing source: typed ticker, price by hand, "could not be loaded" (Tasks 3, 4, 5); testing "exact day, nearest earlier day, none" (Task 1 in Rust, Task 3 for the hint).
- Left out on purpose: the empty Stocks page of scene 8 (package B); the prototype's "Co" picked-row logo (no logo exists for a ticker not yet held; the row shows name and meta only); a prefilled empty date for watchlist buys (they keep today, the purchase is made now); the link in the footer (design system footer rule; it sits at the bottom left of the body).
