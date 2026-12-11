//! The proposed price of a stock purchase (spec 2026-12-06, package E): the close of the
//! purchase day or the nearest earlier one, and the newest known price for "today's value".
//!
//! Where the prices come from (no new price source):
//! 1. Stored history first: the ticker's finished days in `stock_value_history` (`is_stale = 0`,
//!    before today; ADR 0033 settles finished days to Yahoo's daily closes) and the price the app
//!    values a position at today (`pricing::resolve_stock_price`: the price cache or a newer
//!    manual price). The history has a row for every held day, a weekend or a holiday carrying
//!    the previous close (as the settled bar, or as the live quote the app wrote that day), so a
//!    stored price is that close only on the day it was first seen, and only when the day before
//!    that is stored too (otherwise when it was first seen is unknown).
//! 2. Then one fetch, when the stored history lacks the exact day's close or a current price (a
//!    fresh ticker has neither), and always for a Saturday or a Sunday: Yahoo's daily closes from
//!    `LOOKBACK_DAYS` before the day until now, through
//!    `price_api::get_historical_stock_prices_yahoo_strict`, the history rebuild's own request.
//!    When it answers with a close for the day, that close is the proposal. The command makes the
//!    request; this module only decides.
//!
//! Every price stays in the currency its source states; nothing is converted (ADR 0012).

use chrono::{Datelike, Weekday};
use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, Result};
use crate::models::{DayClose, PurchasePriceProposal};
use crate::services::backfill::{price_at_or_before, SECONDS_PER_DAY};
use crate::services::history_plan;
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

/// A proposed price as decimal TEXT: rounded to four decimals from 1 up, six below 1, trailing
/// zeros dropped down to two decimals. Drops the float noise of Yahoo's closes (141.18 held as a
/// 32-bit float arrives as 141.17999267578125; from 1024 up the noise reaches the fourth decimal,
/// 1234.56005859375, so a float32 value is read from its shortest text first) and keeps a
/// pence-scaled price (4.4365, 0.000123).
pub fn price_text(price: f64) -> String {
    // A daily bar is a float32 widened to f64 (1234.56 arrives as 1234.56005859375): start from the
    // float32's shortest text, which is the close the exchange published. Display never writes an
    // exponent, and the parse of a float32's text cannot fail; a price that is no float32 (a stored
    // quote, a hand-entered price) is read as it is.
    let price = if f64::from(price as f32) == price {
        (price as f32).to_string().parse::<f64>().unwrap_or(price)
    } else {
        price
    };
    let decimals = if price.abs() >= 1.0 { 4 } else { 6 };
    let mut text = format!("{price:.decimals$}");
    while text.ends_with('0')
        && text
            .split_once('.')
            .is_some_and(|(_, fraction)| fraction.len() > 2)
    {
        text.pop();
    }
    // A negative zero (or a negative that rounds to zero) is plain zero.
    if text.starts_with('-') && text.chars().all(|c| matches!(c, '-' | '0' | '.')) {
        text.remove(0);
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
    /// The latest settled close for the day (a finished day at or before the settled-through mark).
    pub close: Option<DayClose>,
    /// A finished day's row the settle has not reached: maybe a mid-session price. A fallback only.
    pub unsettled: Option<DayClose>,
    pub latest: Option<DayClose>,
    /// The currency the profile holds the ticker in (`stock_investments`), upper case.
    pub held_currency: Option<String>,
}

/// How much further back than the look-back the stored history is read, so that a run of carried
/// rows (a weekend, a holiday, a halted stock) that began before the look-back is seen to have
/// begun there.
const RUN_READ_BACK_SECONDS: i64 = 7 * SECONDS_PER_DAY;

/// Two stored prices of consecutive days are the same price when they read the same as a proposal
/// (`price_text`), or when they are one float32 value. Yahoo's daily bars are float32 widened to
/// f64 (`141.17999267578125`), while the live snapshot writes the quote at display precision
/// (`141.18`). `price_text` reads a float32 bar from its shortest text, but from 1024 up one
/// float32 step is wider than its four decimals, so a quote written at another precision than the
/// bar's shortest text (`1234.5601` against the bar `1234.56005859375`) can still read
/// differently; within the source's own resolution they are one price.
fn same_price(a: f64, b: f64) -> bool {
    price_text(a) == price_text(b) || (a as f32) == (b as f32)
}

/// A run of one price in a stored history: its first row, and whether the calendar day before
/// that row is among the rows read (else the day the price was first seen is unknown).
struct Run {
    first: HistoricalPrice,
    beginning_seen: bool,
}

/// The runs of equal prices in a stored history (oldest first). The history writes a row for every
/// held day, and a day without its own close (a weekend, a holiday) carries the previous one:
/// as the settled bar (`plan_ticker_history` priced with `price_at_or_before`, the f64 as
/// `to_string` writes it) or as the quote the live snapshot wrote that day
/// (`record_current_values`, e.g. `141.18` after a settled `141.17999267578125`). Two rows are the
/// same price when `same_price` says so and the currency is the same, and only on consecutive
/// days: a gap (a day not held, a stale day) begins a new run. A carried row is no
/// close of its own day; its run's first row is the day the price was first seen. Two trading
/// days with the same close read as one run too: the earlier day is named, the price is still
/// true.
fn runs(rows: Vec<HistoricalPrice>) -> Vec<Run> {
    let mut runs: Vec<Run> = Vec::new();
    let mut previous: Option<(i64, f64, String)> = None;
    for row in rows {
        let row_day = day_start(row.timestamp);
        let follows = previous
            .as_ref()
            .is_some_and(|(day, _, _)| *day + SECONDS_PER_DAY == row_day);
        let carried = follows
            && previous.as_ref().is_some_and(|(_, price, currency)| {
                same_price(*price, row.price) && *currency == row.currency
            });
        previous = Some((row_day, row.price, row.currency.clone()));
        if !carried {
            runs.push(Run {
                first: row,
                beginning_seen: follows,
            });
        }
    }
    runs
}

/// The stored close for `day` (finished, not stale days of `stock_value_history` within the
/// look-back) and the price the app values the ticker at today. A stored row is a close only on
/// the day its price was first seen (`runs`), and the look-back applies to that day. A run whose
/// beginning cannot be seen (the first row read, the first row after a gap or a stale day: a
/// position opened on a weekend starts with a row carrying Friday's price) is no close, and no
/// earlier run is proposed through it: the nearest earlier close may lie inside it. Only runs that
/// began up to the settled-through mark are closes (ADR 0033: until the settle has run, a
/// finished day's row may still be a mid-session price; no mark means nothing is settled). A later
/// one is returned as `unsettled`, a fallback that never spares the fetch.
pub fn stored_facts(conn: &Connection, ticker: &str, day: i64, now: i64) -> Result<StoredFacts> {
    let day = day_start(day);
    let today = day_start(now);
    let until = (day + SECONDS_PER_DAY).min(today);
    let mark = history_plan::stored_settled_through(conn)?;
    let mut stmt = conn.prepare(
        "SELECT recorded_at, price, currency FROM stock_value_history
         WHERE ticker = ?1 AND is_stale = 0 AND recorded_at >= ?2 AND recorded_at < ?3
         ORDER BY recorded_at",
    )?;
    let from = day - LOOKBACK_SECONDS - RUN_READ_BACK_SECONDS;
    let rows = stmt
        .query_map(params![ticker, from, until], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    // An unreadable stored price is no price: this is a proposal, never money math.
    let mut readable = Vec::new();
    for (timestamp, price, currency) in rows {
        let Ok(price) = price.trim().parse::<f64>() else {
            log::debug!(
                "[PURCHASE PRICE] {ticker}: dropped a history row with an unreadable price"
            );
            continue;
        };
        readable.push(HistoricalPrice {
            timestamp,
            price,
            currency,
        });
    }
    let runs = runs(readable);
    // Every row read lies at or before `day`; the runs after the last one whose beginning is
    // unknown are the ones a close may come from.
    let known_from = runs
        .iter()
        .rposition(|run| !run.beginning_seen)
        .map_or(0, |unknown| unknown + 1);
    let all: Vec<HistoricalPrice> = runs
        .into_iter()
        .skip(known_from)
        .map(|run| run.first)
        .collect();
    // The settled rows are the oldest ones, so a run that began up to the mark is settled.
    let settled: Vec<HistoricalPrice> = all
        .iter()
        .filter(|row| mark.is_some_and(|mark| day_start(row.timestamp) <= mark))
        .cloned()
        .collect();
    let latest = pricing::resolve_stock_price(conn, ticker)
        .filter(|resolved| resolved.price.is_finite() && resolved.price > 0.0)
        .map(|resolved| DayClose {
            price: price_text(resolved.price),
            day: day_start(resolved.fetched_at.unwrap_or(now)),
            currency: resolved.currency,
        });
    let close = select_close(&settled, day);
    let unsettled =
        select_close(&all, day).filter(|any| close.as_ref().is_none_or(|c| any.day > c.day));
    let held_currency = conn
        .query_row(
            "SELECT currency FROM stock_investments WHERE ticker = ?1",
            [ticker],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .map(|currency| currency.trim().to_ascii_uppercase());
    Ok(StoredFacts {
        close,
        unsettled,
        latest,
        held_currency,
    })
}

/// A request is needed unless the stored history has the exact day's close and a current price,
/// and always for a Saturday or a Sunday (UTC day): a stored row of such a day is never taken as
/// its own close without asking (a weekend row may be a quote the live snapshot wrote; the bars
/// then decide, see `proposal`). This guards the request only, not what counts as a close.
pub fn needs_fetch(stored: &StoredFacts, day: i64) -> bool {
    let day = day_start(day);
    let weekend = chrono::DateTime::from_timestamp(day, 0)
        .is_some_and(|at| matches!(at.weekday(), Weekday::Sat | Weekday::Sun));
    let exact = stored.close.as_ref().is_some_and(|close| close.day == day);
    weekend || !(exact && stored.latest.is_some())
}

/// The proposal from the stored facts and the fetch's outcome (`None` when nothing was fetched).
/// When the source answered with a close for the day (its own, else the nearest earlier one within
/// the look-back), that close is the proposal, whatever the stored history says: a stored row on a
/// later day than that bar is a day the exchange had no session as far as the source says (a
/// weekend row written from a stale quote, a manual price). Otherwise (nothing fetched, the fetch
/// failed, or no usable close came back) the stored close stands, and an unsettled stored row is a
/// fallback used only when it is a later day than the stored close, then `close_unconfirmed`. The
/// stored current price wins over the newest fetched close; a failed fetch sets `source_failed`.
/// `today` is the UTC day start of "now": bars of today are in progress and never the close (they
/// may still be the newest price). For a held ticker (`held_currency`) a close or newest price in
/// another currency is left out, and `currency_withheld` says so.
pub fn proposal(
    ticker: &str,
    day: i64,
    today: i64,
    stored: StoredFacts,
    fetched: Option<Result<Vec<HistoricalPrice>>>,
) -> PurchasePriceProposal {
    let day = day_start(day);
    let today = day_start(today);
    let (prices, source_failed) = match fetched {
        None => (Vec::new(), false),
        Some(Ok(prices)) => (prices, false),
        Some(Err(error)) => {
            log::debug!("[PURCHASE PRICE] {ticker}: price source failed: {error}");
            (Vec::new(), true)
        }
    };
    // Today has no finished close: an in-progress bar may feed `latest`, never `close`.
    let finished: Vec<HistoricalPrice> = prices
        .iter()
        .filter(|price| day_start(price.timestamp) < today)
        .cloned()
        .collect();
    // A ticker the profile holds takes purchases only in the currency it is held in (the create
    // refuses any other): a price in another currency is never proposed for it.
    let held = stored.held_currency;
    let mut currency_withheld = false;
    let mut in_held = |price: Option<DayClose>| {
        let price = price?;
        if held
            .as_deref()
            .is_none_or(|held| held.eq_ignore_ascii_case(&price.currency))
        {
            Some(price)
        } else {
            currency_withheld = true;
            None
        }
    };
    let fetched_close = in_held(select_close(&finished, day));
    let stored_close = in_held(stored.close);
    let unsettled = in_held(stored.unsettled);
    let (close, close_unconfirmed) = match (fetched_close, stored_close, unsettled) {
        // the source answered with a bar at or before the day: the bars decide
        (Some(fetched), _, _) => (Some(fetched), false),
        (None, Some(confirmed), Some(unsettled)) if unsettled.day <= confirmed.day => {
            (Some(confirmed), false)
        }
        // an unsettled row is a fallback, said to be unconfirmed
        (None, _, Some(unsettled)) => (Some(unsettled), true),
        (None, confirmed, None) => (confirmed, false),
    };
    let latest = match in_held(stored.latest) {
        Some(latest) => Some(latest),
        None => in_held(newest_close(&prices)),
    };
    PurchasePriceProposal {
        ticker: ticker.to_string(),
        day,
        close,
        latest,
        source_failed,
        close_unconfirmed,
        held_currency: held,
        currency_withheld,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{TimeZone, Utc};
    use rusqlite::Connection;

    const DAY: i64 = SECONDS_PER_DAY;
    const TODAY: i64 = 1_796_515_200; // 2026-12-06 UTC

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
            CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE stock_investments (
                id TEXT PRIMARY KEY, ticker TEXT NOT NULL UNIQUE, company_name TEXT NOT NULL,
                quantity TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'CZK'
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

    /// The settled-through mark (`history_plan`'s `history_settled_through`).
    fn settle_through(conn: &Connection, day: i64) {
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES ('history_settled_through', ?1)",
            [day.to_string()],
        )
        .expect("mark");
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
        assert_eq!(
            validation_key(validate_request("  ", now, now)),
            "validation.tickerRequired"
        );
        assert_eq!(
            validation_key(validate_request("ABCDEFGHIJK", now, now)),
            "validation.tickerTooLong"
        );
        assert_eq!(
            validation_key(validate_request("^GSPC", now, now)),
            "validation.tickerInvalid"
        );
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
        assert_eq!(
            select_close(&week(), edge).map(|c| c.day),
            Some(day(2026, 9, 29))
        );
        assert_eq!(select_close(&week(), edge + DAY), None);
    }

    #[test]
    fn prices_drop_float_noise_and_keep_at_least_two_decimals() {
        assert_eq!(price_text(103.430_000_305_175_78), "103.43");
        assert_eq!(price_text(5.2345), "5.2345");
        assert_eq!(price_text(0.123_456_7), "0.123457");
        assert_eq!(price_text(42.0), "42.00");
    }

    #[test]
    fn a_float32_bar_reads_as_the_close_the_exchange_published() {
        // a daily bar is a float32 widened to f64: its shortest float32 text is the close
        assert_eq!(price_text(1_234.560_058_593_75), "1234.56");
        assert_eq!(price_text(4_436.700_195_312_5), "4436.70");
        assert_eq!(price_text(141.179_992_675_781_25), "141.18");
        assert_eq!(price_text(12_345.669_921_875), "12345.67");
        // the existing rules still apply to it
        assert_eq!(price_text(f64::from(1.234_567_8_f32)), "1.2346");
        assert_eq!(price_text(f64::from(0.123_456_f32)), "0.123456");
        assert_eq!(price_text(f64::from(0.000_123_f32)), "0.000123");
        assert_eq!(price_text(f64::from(-0.0_f32)), "0.00");
    }

    #[test]
    fn a_price_that_is_no_float32_reads_as_before() {
        assert_eq!(price_text(141.18), "141.18");
        assert_eq!(price_text(1234.5678), "1234.5678");
        assert_eq!(price_text(1_234.567_89), "1234.5679");
        assert_eq!(price_text(0.123_456_7), "0.123457");
    }

    #[test]
    fn a_price_never_reads_in_scientific_notation() {
        for price in [
            f64::from(f32::MIN_POSITIVE),
            f64::from(1e-10_f32),
            f64::from(1e-7_f32),
            f64::from(1e20_f32),
            f64::from(f32::MAX),
            1e-300,
            1e20,
        ] {
            let text = price_text(price);
            assert!(
                text.chars().all(|c| c.is_ascii_digit() || c == '.'),
                "{price:e} reads {text}"
            );
        }
    }

    #[test]
    fn a_price_of_one_or_more_keeps_four_decimals_a_smaller_one_six() {
        assert_eq!(price_text(141.179_992_675_781_25), "141.18");
        assert_eq!(price_text(143.679_993), "143.68");
        assert_eq!(price_text(4.4365), "4.4365");
        assert_eq!(price_text(182.5), "182.50");
        assert_eq!(price_text(12.0), "12.00");
        assert_eq!(price_text(0.000_123), "0.000123");
        assert_eq!(price_text(0.5), "0.50");
        assert_eq!(price_text(1234.56789), "1234.5679");
        assert_eq!(price_text(-0.0), "0.00");
    }

    #[test]
    fn the_newest_close_skips_bad_prices() {
        let mut prices = week();
        prices.push(bar(2026, 9, 30, 0.0));
        assert_eq!(
            newest_close(&prices),
            Some(close(day(2026, 9, 29), "120.00"))
        );
        assert_eq!(newest_close(&[]), None);
    }

    // ---- stored facts ------------------------------------------------

    #[test]
    fn stored_history_gives_a_finished_days_close_and_the_current_price() {
        let conn = setup_test_db();
        let now = day(2026, 12, 6) + 3600;
        store(&conn, "a", "VWCE.DE", day(2026, 9, 25), "100.5", 0);
        store(&conn, "sat", "VWCE.DE", day(2026, 9, 26), "100.5", 0);
        store(&conn, "sun", "VWCE.DE", day(2026, 9, 27), "100.5", 0);
        store(&conn, "b", "VWCE.DE", day(2026, 9, 28), "110.25", 0);
        store(&conn, "x", "OTHER", day(2026, 9, 28), "1", 0);
        settle_through(&conn, day(2026, 12, 5));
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
        store(&conn, "thu", "VWCE.DE", day(2026, 9, 24), "99", 0);
        store(&conn, "a", "VWCE.DE", day(2026, 9, 25), "100", 0);
        store(&conn, "b", "VWCE.DE", day(2026, 9, 28), "999", 1);
        store(&conn, "c", "VWCE.DE", day(2026, 9, 29), "120", 0);
        settle_through(&conn, day(2026, 9, 28));

        let monday = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), now).expect("facts");
        assert_eq!(
            monday.close.map(|c| c.day),
            Some(day(2026, 9, 25)),
            "stale Monday skipped"
        );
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
        assert_eq!(facts.latest.map(|c| c.price), Some("12.50".to_string()));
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
        assert!(!needs_fetch(
            &StoredFacts {
                close: exact.clone(),
                latest: latest.clone(),
                ..Default::default()
            },
            monday
        ));
        assert!(needs_fetch(
            &StoredFacts {
                close: exact,
                latest: None,
                ..Default::default()
            },
            monday
        ));
        assert!(needs_fetch(
            &StoredFacts {
                close: Some(close(day(2026, 9, 25), "100.00")),
                latest,
                ..Default::default()
            },
            monday
        ));
        assert!(needs_fetch(&StoredFacts::default(), monday));
    }

    #[test]
    fn a_fresh_ticker_takes_the_close_and_the_newest_price_from_the_fetch() {
        let proposed = proposal(
            "VWCE.DE",
            day(2026, 9, 27) + 500,
            TODAY,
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
                close_unconfirmed: false,
                held_currency: None,
                currency_withheld: false,
            }
        );
    }

    #[test]
    fn a_fetched_close_wins_and_an_answer_without_one_keeps_the_stored_close() {
        let friday = StoredFacts {
            close: Some(close(day(2026, 9, 25), "100.00")),
            latest: None,
            ..Default::default()
        };
        let fetched = proposal(
            "X",
            day(2026, 9, 28),
            TODAY,
            friday.clone(),
            Some(Ok(week())),
        );
        assert_eq!(fetched.close, Some(close(day(2026, 9, 28), "110.00")));
        let empty = proposal("X", day(2026, 9, 28), TODAY, friday, Some(Ok(vec![])));
        assert_eq!(empty.close, Some(close(day(2026, 9, 25), "100.00")));
    }

    #[test]
    fn a_failed_fetch_keeps_what_is_stored_and_says_so() {
        let friday = StoredFacts {
            close: Some(close(day(2026, 9, 25), "100.00")),
            latest: None,
            ..Default::default()
        };
        let offline = || Some(Err(AppError::ExternalApi("offline".into())));
        let kept = proposal("X", day(2026, 9, 28), TODAY, friday, offline());
        assert!(kept.source_failed);
        assert_eq!(kept.close.map(|c| c.day), Some(day(2026, 9, 25)));
        let nothing = proposal(
            "X",
            day(2026, 9, 28),
            TODAY,
            StoredFacts::default(),
            offline(),
        );
        assert_eq!(
            (nothing.close, nothing.latest, nothing.source_failed),
            (None, None, true)
        );
    }

    #[test]
    fn the_stored_current_price_wins_over_the_newest_fetched_close() {
        let stored = StoredFacts {
            close: None,
            latest: Some(close(day(2026, 12, 6), "140.00")),
            ..Default::default()
        };
        let proposed = proposal("X", day(2026, 9, 28), TODAY, stored, Some(Ok(week())));
        assert_eq!(proposed.latest, Some(close(day(2026, 12, 6), "140.00")));
    }

    #[test]
    fn without_a_fetch_the_stored_facts_are_the_proposal() {
        let stored = StoredFacts {
            close: Some(close(day(2026, 9, 28), "110.00")),
            latest: Some(close(day(2026, 12, 6), "140.00")),
            ..Default::default()
        };
        let proposed = proposal("X", day(2026, 9, 28), TODAY, stored.clone(), None);
        assert_eq!(
            (proposed.close, proposed.latest, proposed.source_failed),
            (stored.close, stored.latest, false)
        );
    }

    // ---- fix round 1 -------------------------------------------------

    #[test]
    fn a_row_after_the_settled_through_mark_is_not_a_confirmed_close() {
        let conn = setup_test_db();
        let now = day(2026, 9, 29) + 600;
        store(&conn, "sun", "VWCE.DE", day(2026, 9, 27), "100", 0);
        store(&conn, "a", "VWCE.DE", day(2026, 9, 28), "110", 0);
        conn.execute(
            "INSERT INTO stock_data (ticker, original_price, currency, fetched_at)
             VALUES ('VWCE.DE', '120', 'EUR', ?1)",
            [now],
        )
        .expect("quote");
        settle_through(&conn, day(2026, 9, 25));

        let facts = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), now).expect("facts");
        assert_eq!(facts.close, None);
        assert_eq!(facts.unsettled, Some(close(day(2026, 9, 28), "110.00")));
        assert!(
            needs_fetch(&facts, day(2026, 9, 28)),
            "a current price does not skip the fetch"
        );
    }

    #[test]
    fn without_a_mark_nothing_is_settled() {
        let conn = setup_test_db();
        let now = day(2026, 9, 29) + 600;
        store(&conn, "sun", "VWCE.DE", day(2026, 9, 27), "100", 0);
        store(&conn, "a", "VWCE.DE", day(2026, 9, 28), "110", 0);
        let facts = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), now).expect("facts");
        assert_eq!(facts.close, None);
        assert_eq!(facts.unsettled.map(|c| c.day), Some(day(2026, 9, 28)));
    }

    #[test]
    fn a_settled_exact_row_with_a_current_price_needs_no_fetch() {
        let conn = setup_test_db();
        let now = day(2026, 9, 29) + 600;
        store(&conn, "sun", "VWCE.DE", day(2026, 9, 27), "100", 0);
        store(&conn, "a", "VWCE.DE", day(2026, 9, 28), "110", 0);
        conn.execute(
            "INSERT INTO stock_data (ticker, original_price, currency, fetched_at)
             VALUES ('VWCE.DE', '120', 'EUR', ?1)",
            [now],
        )
        .expect("quote");
        settle_through(&conn, day(2026, 9, 28));
        let facts = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), now).expect("facts");
        assert!(!needs_fetch(&facts, day(2026, 9, 28)));
        assert_eq!(facts.unsettled, None);
    }

    #[test]
    fn a_fetched_close_beats_an_unsettled_row_of_the_same_day() {
        let stored = StoredFacts {
            unsettled: Some(close(day(2026, 9, 28), "105.00")),
            ..Default::default()
        };
        let proposed = proposal("X", day(2026, 9, 28), TODAY, stored, Some(Ok(week())));
        assert_eq!(proposed.close, Some(close(day(2026, 9, 28), "110.00")));
    }

    #[test]
    fn a_failed_fetch_falls_back_to_the_unsettled_row() {
        let stored = StoredFacts {
            close: Some(close(day(2026, 9, 25), "100.00")),
            unsettled: Some(close(day(2026, 9, 28), "105.00")),
            ..Default::default()
        };
        let proposed = proposal(
            "X",
            day(2026, 9, 28),
            TODAY,
            stored,
            Some(Err(AppError::ExternalApi("offline".into()))),
        );
        assert!(proposed.source_failed);
        assert_eq!(proposed.close, Some(close(day(2026, 9, 28), "105.00")));
    }

    #[test]
    fn a_purchase_today_never_takes_todays_bar_as_the_close() {
        let mut prices = week();
        prices.push(bar(2026, 9, 30, 130.0));
        let today = day(2026, 9, 30);
        let proposed = proposal("X", today, today, StoredFacts::default(), Some(Ok(prices)));
        assert_eq!(proposed.close, Some(close(day(2026, 9, 29), "120.00")));
        assert_eq!(
            proposed.latest,
            Some(close(today, "130.00")),
            "without a cached price the newest bar is the latest"
        );
    }

    #[test]
    fn a_purchase_yesterday_never_takes_todays_bar_either() {
        let mut prices = week();
        prices.push(bar(2026, 9, 30, 130.0));
        let proposed = proposal(
            "X",
            day(2026, 9, 29),
            day(2026, 9, 30),
            StoredFacts::default(),
            Some(Ok(prices)),
        );
        assert_eq!(proposed.close, Some(close(day(2026, 9, 29), "120.00")));
    }

    // ---- final fix wave: carried rows (M1) ----------------------------

    /// Rows as production writes them: one per held day (`plan_ticker_history`), each priced with
    /// `price_at_or_before`, so a weekend or a holiday carries the previous close as its own row.
    fn store_days(conn: &Connection, ticker: &str, rows: &[(i64, &str)]) {
        for (i, (at, price)) in rows.iter().enumerate() {
            store(conn, &format!("{ticker}-{i}"), ticker, *at, price, 0);
        }
    }

    /// Thu 24 Sep 99, Fri 25 Sep 100, Sat 26 and Sun 27 carrying Friday's 100, Mon 28 Sep 110;
    /// settled through Monday.
    fn production_weekend(conn: &Connection) {
        store_days(
            conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 24), "99"),
                (day(2026, 9, 25), "100"),
                (day(2026, 9, 26), "100"),
                (day(2026, 9, 27), "100"),
                (day(2026, 9, 28), "110"),
            ],
        );
        settle_through(conn, day(2026, 9, 28));
    }

    fn stored_close(conn: &Connection, purchase: i64) -> Option<DayClose> {
        stored_facts(conn, "VWCE.DE", purchase, TODAY)
            .expect("facts")
            .close
    }

    #[test]
    fn a_saturday_carrying_fridays_close_proposes_friday_as_an_earlier_day() {
        let conn = setup_test_db();
        production_weekend(&conn);
        let saturday = day(2026, 9, 26);
        let facts = stored_facts(&conn, "VWCE.DE", saturday, TODAY).expect("facts");
        assert_eq!(facts.close, Some(close(day(2026, 9, 25), "100.00")));
        assert_eq!(facts.unsettled, None);
        assert!(
            needs_fetch(&facts, saturday),
            "the stored history has no close of Saturday itself"
        );
    }

    #[test]
    fn a_sunday_also_proposes_fridays_close() {
        let conn = setup_test_db();
        production_weekend(&conn);
        assert_eq!(
            stored_close(&conn, day(2026, 9, 27)),
            Some(close(day(2026, 9, 25), "100.00"))
        );
    }

    #[test]
    fn monday_and_friday_keep_their_own_close() {
        let conn = setup_test_db();
        production_weekend(&conn);
        assert_eq!(
            stored_close(&conn, day(2026, 9, 28)),
            Some(close(day(2026, 9, 28), "110.00"))
        );
        assert_eq!(
            stored_close(&conn, day(2026, 9, 25)),
            Some(close(day(2026, 9, 25), "100.00"))
        );
    }

    #[test]
    fn a_holiday_mid_week_proposes_the_session_before() {
        let conn = setup_test_db();
        store_days(
            &conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 28), "110"),
                (day(2026, 9, 29), "120"),
                (day(2026, 9, 30), "120"),
                (day(2026, 10, 1), "125"),
            ],
        );
        settle_through(&conn, day(2026, 10, 1));
        assert_eq!(
            stored_close(&conn, day(2026, 9, 30)),
            Some(close(day(2026, 9, 29), "120.00"))
        );
        assert_eq!(
            stored_close(&conn, day(2026, 10, 1)),
            Some(close(day(2026, 10, 1), "125.00"))
        );
    }

    /// One row per day from `first` through `last`, all at `price`.
    fn flat_run(conn: &Connection, first: i64, last: i64, price: &str) {
        let mut at = first;
        while at <= last {
            store(conn, &format!("flat-{at}"), "VWCE.DE", at, price, 0);
            at += DAY;
        }
    }

    #[test]
    fn a_run_that_started_more_than_the_look_back_ago_has_no_close() {
        let purchase = day(2026, 9, 20);
        let conn = setup_test_db();
        flat_run(&conn, day(2026, 9, 1), purchase, "50");
        settle_through(&conn, purchase);
        let facts = stored_facts(&conn, "VWCE.DE", purchase, TODAY).expect("facts");
        assert_eq!((facts.close, facts.unsettled), (None, None));

        // a run reaching back past every row read is older still
        let conn = setup_test_db();
        flat_run(&conn, day(2026, 8, 1), purchase, "50");
        settle_through(&conn, purchase);
        assert_eq!(stored_close(&conn, purchase), None);
    }

    #[test]
    fn a_run_that_started_within_the_look_back_is_dated_at_its_start() {
        let purchase = day(2026, 9, 20);
        let conn = setup_test_db();
        store(&conn, "before", "VWCE.DE", day(2026, 9, 5), "49", 0);
        flat_run(&conn, purchase - LOOKBACK_SECONDS, purchase, "50");
        settle_through(&conn, purchase);
        assert_eq!(
            stored_close(&conn, purchase),
            Some(close(purchase - LOOKBACK_SECONDS, "50.00"))
        );
    }

    #[test]
    fn two_trading_days_with_the_same_close_show_the_earlier_day() {
        let conn = setup_test_db();
        store_days(
            &conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 27), "100"),
                (day(2026, 9, 28), "110"),
                (day(2026, 9, 29), "110"),
            ],
        );
        settle_through(&conn, day(2026, 9, 29));
        let tuesday = day(2026, 9, 29);
        let facts = stored_facts(&conn, "VWCE.DE", tuesday, TODAY).expect("facts");
        assert_eq!(facts.close, Some(close(day(2026, 9, 28), "110.00")));
        assert!(needs_fetch(&facts, tuesday));
        // the provider then names Tuesday's own close
        let fetched = vec![bar(2026, 9, 28, 110.0), bar(2026, 9, 29, 110.0)];
        let proposed = proposal("VWCE.DE", tuesday, TODAY, facts, Some(Ok(fetched)));
        assert_eq!(proposed.close, Some(close(tuesday, "110.00")));
    }

    #[test]
    fn a_position_opened_on_a_saturday_has_no_stored_close_for_its_first_days() {
        // the position was opened on Saturday: its first row already carries Friday's close, but
        // the history cannot say which day that price was first seen (R2)
        let conn = setup_test_db();
        store_days(
            &conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 26), "100"),
                (day(2026, 9, 27), "100"),
                (day(2026, 9, 28), "110"),
            ],
        );
        settle_through(&conn, day(2026, 9, 28));
        let saturday = day(2026, 9, 26);
        let facts = stored_facts(&conn, "VWCE.DE", saturday, TODAY).expect("facts");
        assert_eq!((facts.close.clone(), facts.unsettled.clone()), (None, None));
        assert!(needs_fetch(&facts, saturday));
        assert_eq!(stored_close(&conn, day(2026, 9, 27)), None);
        // the source names the day: Friday's close, an earlier day
        let fetched = vec![bar(2026, 9, 24, 99.0), bar(2026, 9, 25, 100.0)];
        let proposed = proposal("VWCE.DE", saturday, TODAY, facts, Some(Ok(fetched)));
        assert_eq!(proposed.close, Some(close(day(2026, 9, 25), "100.00")));
        assert!(!proposed.close_unconfirmed);
        // Monday follows a stored Sunday: its own close
        assert_eq!(
            stored_close(&conn, day(2026, 9, 28)),
            Some(close(day(2026, 9, 28), "110.00"))
        );
    }

    #[test]
    fn an_unsettled_row_carrying_the_settled_close_is_no_later_fallback() {
        // Monday's row was written before the open with Friday's price and is not settled yet
        let conn = setup_test_db();
        store_days(
            &conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 24), "99"),
                (day(2026, 9, 25), "100"),
                (day(2026, 9, 26), "100"),
                (day(2026, 9, 27), "100"),
                (day(2026, 9, 28), "100"),
            ],
        );
        settle_through(&conn, day(2026, 9, 27));
        let facts = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), TODAY).expect("facts");
        assert_eq!(facts.close, Some(close(day(2026, 9, 25), "100.00")));
        assert_eq!(facts.unsettled, None);
    }

    #[test]
    fn a_saturday_with_the_fetch_proposes_fridays_close() {
        let conn = setup_test_db();
        production_weekend(&conn);
        let saturday = day(2026, 9, 26);
        let facts = stored_facts(&conn, "VWCE.DE", saturday, TODAY).expect("facts");
        let proposed = proposal("VWCE.DE", saturday, TODAY, facts, Some(Ok(week())));
        assert_eq!(proposed.close, Some(close(day(2026, 9, 25), "100.00")));
        assert!(!proposed.source_failed);
    }

    // ---- final fix wave: an unconfirmed fallback (S5) -----------------

    #[test]
    fn an_answered_fetch_without_the_day_still_marks_the_unsettled_fallback_unconfirmed() {
        let stored = StoredFacts {
            close: Some(close(day(2026, 9, 25), "100.00")),
            unsettled: Some(close(day(2026, 9, 28), "105.00")),
            ..Default::default()
        };
        let proposed = proposal("X", day(2026, 9, 28), TODAY, stored, Some(Ok(vec![])));
        assert_eq!(proposed.close, Some(close(day(2026, 9, 28), "105.00")));
        assert!(!proposed.source_failed);
        assert!(proposed.close_unconfirmed);
    }

    #[test]
    fn a_failed_fetch_marks_the_unsettled_fallback_unconfirmed_too() {
        let stored = StoredFacts {
            unsettled: Some(close(day(2026, 9, 28), "105.00")),
            ..Default::default()
        };
        let offline = Some(Err(AppError::ExternalApi("offline".into())));
        let proposed = proposal("X", day(2026, 9, 28), TODAY, stored, offline);
        assert!(proposed.source_failed && proposed.close_unconfirmed);
    }

    #[test]
    fn a_confirmed_close_is_never_marked_unconfirmed() {
        let fetched_wins = proposal(
            "X",
            day(2026, 9, 28),
            TODAY,
            StoredFacts {
                unsettled: Some(close(day(2026, 9, 28), "105.00")),
                ..Default::default()
            },
            Some(Ok(week())),
        );
        assert_eq!(fetched_wins.close, Some(close(day(2026, 9, 28), "110.00")));
        assert!(!fetched_wins.close_unconfirmed);
        let stored = proposal(
            "X",
            day(2026, 9, 28),
            TODAY,
            StoredFacts {
                close: Some(close(day(2026, 9, 28), "110.00")),
                ..Default::default()
            },
            None,
        );
        assert!(!stored.close_unconfirmed);
        let none = proposal("X", day(2026, 9, 28), TODAY, StoredFacts::default(), None);
        assert!(!none.close_unconfirmed);
    }

    // ---- final fix wave: a ticker held in another currency (S3) -------

    fn hold(conn: &Connection, ticker: &str, currency: &str) {
        conn.execute(
            "INSERT INTO stock_investments (id, ticker, company_name, quantity, currency)
             VALUES (?1, ?1, 'Held', '1', ?2)",
            params![ticker, currency],
        )
        .expect("position");
    }

    fn close_in(d: i64, price: &str, currency: &str) -> DayClose {
        DayClose {
            price: price.to_string(),
            day: d,
            currency: currency.to_string(),
        }
    }

    #[test]
    fn stored_facts_say_which_currency_a_held_ticker_is_held_in() {
        let conn = setup_test_db();
        hold(&conn, "CSPX.L", "gbp");
        let held = stored_facts(&conn, "CSPX.L", day(2026, 9, 28), TODAY).expect("facts");
        assert_eq!(held.held_currency.as_deref(), Some("GBP"));
        let fresh = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), TODAY).expect("facts");
        assert_eq!(fresh.held_currency, None);
    }

    #[test]
    fn a_held_ticker_is_never_proposed_a_price_in_another_currency() {
        let usd_bars: Vec<HistoricalPrice> = week()
            .into_iter()
            .map(|bar| HistoricalPrice {
                currency: "USD".to_string(),
                ..bar
            })
            .collect();
        let stored = StoredFacts {
            close: Some(close_in(day(2026, 9, 25), "100.00", "USD")),
            unsettled: Some(close_in(day(2026, 9, 28), "105.00", "USD")),
            latest: Some(close_in(day(2026, 12, 6), "140.00", "USD")),
            held_currency: Some("GBP".to_string()),
        };
        for fetched in [None, Some(Ok(usd_bars.clone()))] {
            let proposed = proposal("CSPX.L", day(2026, 9, 28), TODAY, stored.clone(), fetched);
            assert_eq!(
                (proposed.close, proposed.latest, proposed.close_unconfirmed),
                (None, None, false)
            );
            assert_eq!(proposed.held_currency.as_deref(), Some("GBP"));
            assert!(proposed.currency_withheld);
        }
    }

    #[test]
    fn a_held_ticker_keeps_prices_in_its_own_currency() {
        let stored = StoredFacts {
            close: Some(close(day(2026, 9, 28), "110.00")),
            latest: Some(close(day(2026, 12, 6), "140.00")),
            held_currency: Some("EUR".to_string()),
            ..Default::default()
        };
        let proposed = proposal("VWCE.DE", day(2026, 9, 28), TODAY, stored, None);
        assert_eq!(proposed.close, Some(close(day(2026, 9, 28), "110.00")));
        assert_eq!(proposed.latest, Some(close(day(2026, 12, 6), "140.00")));
        assert_eq!(proposed.held_currency.as_deref(), Some("EUR"));
        assert!(!proposed.currency_withheld);
    }

    #[test]
    fn a_held_ticker_takes_the_fetched_close_in_its_currency_over_a_stored_one_in_another() {
        // a stored row in another currency than the position is passed over, never proposed
        let stored = StoredFacts {
            close: Some(close_in(day(2026, 9, 28), "1.00", "GBP")),
            held_currency: Some("EUR".to_string()),
            ..Default::default()
        };
        let fetched = vec![bar(2026, 9, 25, 100.0)];
        let proposed = proposal(
            "VWCE.DE",
            day(2026, 9, 28),
            TODAY,
            stored,
            Some(Ok(fetched)),
        );
        assert_eq!(proposed.close, Some(close(day(2026, 9, 25), "100.00")));
        assert_eq!(proposed.latest, Some(close(day(2026, 9, 25), "100.00")));
        assert!(
            proposed.currency_withheld,
            "the stored close in GBP was left out"
        );
    }

    // ---- fix round 2: rows as the running app writes them (R1) -------

    /// Thu 24 Sep a settled bar, Fri 25 Sep a settled bar as `f64::to_string` writes Yahoo's
    /// 32-bit close, Sat 26 and Sun 27 the quote's `regularMarketPrice` written by the live
    /// snapshot, Mon 28 Sep its own bar; settled through Monday, a current price stored.
    fn app_written_weekend(conn: &Connection) {
        store_days(
            conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 24), "140.52000427246094"),
                (day(2026, 9, 25), "141.17999267578125"),
                (day(2026, 9, 26), "141.18"),
                (day(2026, 9, 27), "141.18"),
                (day(2026, 9, 28), "142.30999755859375"),
            ],
        );
        settle_through(conn, day(2026, 9, 28));
        conn.execute(
            "INSERT INTO stock_data (ticker, original_price, currency, fetched_at)
             VALUES ('VWCE.DE', '150', 'EUR', ?1)",
            [TODAY],
        )
        .expect("quote");
    }

    #[test]
    fn a_weekend_quote_row_equal_as_shown_carries_fridays_settled_close() {
        let conn = setup_test_db();
        app_written_weekend(&conn);
        let friday = close(day(2026, 9, 25), "141.18");
        for weekend in [day(2026, 9, 26), day(2026, 9, 27)] {
            let facts = stored_facts(&conn, "VWCE.DE", weekend, TODAY).expect("facts");
            assert_eq!(facts.close, Some(friday.clone()), "an earlier day, Friday");
            assert_eq!(facts.unsettled, None);
            assert!(needs_fetch(&facts, weekend));
        }
        let monday = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), TODAY).expect("facts");
        assert_eq!(monday.close, Some(close(day(2026, 9, 28), "142.31")));
        assert!(
            !needs_fetch(&monday, day(2026, 9, 28)),
            "Monday's own close"
        );
        let fri = stored_facts(&conn, "VWCE.DE", day(2026, 9, 25), TODAY).expect("facts");
        assert_eq!(fri.close, Some(friday));
        assert!(!needs_fetch(&fri, day(2026, 9, 25)), "Friday's own close");
    }

    // ---- fix round 3: float32 bars of 1024 and up (I1) ----------------

    #[test]
    fn a_price_is_the_same_as_shown_or_within_the_sources_float32_resolution() {
        // only the float32 comparison matches: one float32 step is wider than four decimals, so a
        // quote row at four decimals can read differently from the bar it rounds to
        assert_ne!(price_text(1_234.560_058_593_75), price_text(1234.5601));
        assert!(same_price(1_234.560_058_593_75, 1234.5601));
        // the production pairs (both checks match since a float32 bar reads from its own text)
        assert!(same_price(1_234.560_058_593_75, 1234.56));
        assert!(same_price(4_436.700_195_312_5, 4436.7));
        assert!(same_price(12_345.669_921_875, 12_345.67));
        // only the shown text matches
        assert_ne!(141.180_01_f64 as f32, 141.18_f64 as f32);
        assert!(same_price(141.180_01, 141.18));
        assert_ne!(0.500_000_4_f64 as f32, 0.5_f64 as f32);
        assert!(same_price(0.500_000_4, 0.5));
        // below 1: six decimals, as before
        assert!(same_price(0.123_456_001_281_738_28, 0.123456));
        assert!(!same_price(0.123456, 0.123457));
        // two closes one float32 step apart at a low price stay two prices
        assert!(!same_price(141.18, 141.19));
        assert!(!same_price(141.179_992_675_781_25, 141.190_002_441_406_25));
    }

    /// Thu a settled bar, Fri `friday` settled (a float32 bar widened to f64), Sat and Sun `quote`
    /// written by the live snapshot, Mon its own bar; settled through Monday, a current price stored.
    fn app_written_weekend_at(
        conn: &Connection,
        thursday: &str,
        friday: &str,
        quote: &str,
        monday: &str,
    ) {
        store_days(
            conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 24), thursday),
                (day(2026, 9, 25), friday),
                (day(2026, 9, 26), quote),
                (day(2026, 9, 27), quote),
                (day(2026, 9, 28), monday),
            ],
        );
        settle_through(conn, day(2026, 9, 28));
        conn.execute(
            "INSERT INTO stock_data (ticker, original_price, currency, fetched_at)
             VALUES ('VWCE.DE', '20000', 'EUR', ?1)",
            [TODAY],
        )
        .expect("quote");
    }

    #[test]
    fn a_weekend_quote_row_of_a_price_from_1024_up_carries_fridays_float32_close() {
        for (thursday, friday, quote, monday) in [
            (
                "1220.1099853515625",
                "1234.56005859375",
                "1234.56",
                "1240.3800048828125",
            ),
            (
                "4401.2998046875",
                "4436.7001953125",
                "4436.7",
                "4450.10009765625",
            ),
            ("12300.1201171875", "12345.669921875", "12345.67", "12400.5"),
        ] {
            let conn = setup_test_db();
            app_written_weekend_at(&conn, thursday, friday, quote, monday);
            let friday_close = close(day(2026, 9, 25), &price_text(friday.parse().expect("f64")));
            for weekend in [day(2026, 9, 26), day(2026, 9, 27)] {
                let facts = stored_facts(&conn, "VWCE.DE", weekend, TODAY).expect("facts");
                assert_eq!(
                    facts.close,
                    Some(friday_close.clone()),
                    "{quote}: Friday, an earlier day"
                );
                assert_eq!(facts.unsettled, None);
            }
            let mon = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), TODAY).expect("facts");
            assert_eq!(
                mon.close,
                Some(close(
                    day(2026, 9, 28),
                    &price_text(monday.parse().expect("f64"))
                )),
                "{quote}: Monday's own close"
            );
            assert!(!needs_fetch(&mon, day(2026, 9, 28)));
        }
    }

    #[test]
    fn closes_one_float32_step_apart_at_a_low_price_are_two_runs() {
        let conn = setup_test_db();
        store_days(
            &conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 28), "140"),
                (day(2026, 9, 29), "141.17999267578125"),
                (day(2026, 9, 30), "141.19000244140625"),
            ],
        );
        settle_through(&conn, day(2026, 9, 30));
        assert_eq!(
            stored_close(&conn, day(2026, 9, 30)),
            Some(close(day(2026, 9, 30), "141.19"))
        );
    }

    #[test]
    fn a_price_below_one_still_matches_at_six_decimals() {
        let conn = setup_test_db();
        store_days(
            &conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 24), "0.12"),
                (day(2026, 9, 25), "0.12345600128173828"),
                (day(2026, 9, 26), "0.123456"),
            ],
        );
        settle_through(&conn, day(2026, 9, 26));
        assert_eq!(
            stored_close(&conn, day(2026, 9, 26)),
            Some(close(day(2026, 9, 25), "0.123456"))
        );
    }

    // ---- fix round 2: a run whose beginning cannot be seen (R2) --------

    #[test]
    fn a_re_buy_after_a_gap_has_no_stored_close_until_a_day_follows_a_stored_one() {
        let conn = setup_test_db();
        store_days(
            &conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 7), "100"),
                (day(2026, 9, 8), "104"),
                // not held Wed 9 – Fri 11; bought again on Saturday at the price before the gap
                (day(2026, 9, 12), "104"),
                (day(2026, 9, 13), "104"),
                (day(2026, 9, 14), "106"),
            ],
        );
        settle_through(&conn, day(2026, 9, 14));
        for weekend in [day(2026, 9, 12), day(2026, 9, 13)] {
            let facts = stored_facts(&conn, "VWCE.DE", weekend, TODAY).expect("facts");
            assert_eq!(
                (facts.close, facts.unsettled),
                (None, None),
                "the closes of the gap are not known"
            );
        }
        assert_eq!(
            stored_close(&conn, day(2026, 9, 14)),
            Some(close(day(2026, 9, 14), "106.00")),
            "Monday follows a stored Sunday"
        );
        assert_eq!(
            stored_close(&conn, day(2026, 9, 8)),
            Some(close(day(2026, 9, 8), "104.00")),
            "Tuesday before the gap follows a stored Monday"
        );
    }

    #[test]
    fn a_stale_day_before_a_run_hides_its_beginning() {
        let conn = setup_test_db();
        store(&conn, "thu", "VWCE.DE", day(2026, 9, 24), "99", 0);
        store(&conn, "fri", "VWCE.DE", day(2026, 9, 25), "100", 0);
        store(&conn, "sat", "VWCE.DE", day(2026, 9, 26), "100", 1);
        store(&conn, "sun", "VWCE.DE", day(2026, 9, 27), "100", 0);
        store(&conn, "mon", "VWCE.DE", day(2026, 9, 28), "110", 0);
        settle_through(&conn, day(2026, 9, 28));
        assert_eq!(stored_close(&conn, day(2026, 9, 27)), None);
        assert_eq!(
            stored_close(&conn, day(2026, 9, 25)),
            Some(close(day(2026, 9, 25), "100.00"))
        );
    }

    // ---- fix round 2: the bars decide (R3) ----------------------------

    #[test]
    fn a_fetched_close_beats_a_later_stored_settled_row() {
        // Saturday's row was written from a mid-session quote and survives behind the mark
        let conn = setup_test_db();
        store_days(
            &conn,
            "VWCE.DE",
            &[
                (day(2026, 9, 24), "99"),
                (day(2026, 9, 25), "100"),
                (day(2026, 9, 26), "100.37"),
            ],
        );
        settle_through(&conn, day(2026, 9, 26));
        let saturday = day(2026, 9, 26);
        let facts = stored_facts(&conn, "VWCE.DE", saturday, TODAY).expect("facts");
        assert_eq!(facts.close, Some(close(saturday, "100.37")));
        assert!(needs_fetch(&facts, saturday));
        let fetched = vec![bar(2026, 9, 24, 99.0), bar(2026, 9, 25, 100.0)];
        let proposed = proposal("VWCE.DE", saturday, TODAY, facts, Some(Ok(fetched)));
        assert_eq!(proposed.close, Some(close(day(2026, 9, 25), "100.00")));
        assert!(!proposed.close_unconfirmed && !proposed.source_failed);
    }

    #[test]
    fn a_fetched_close_beats_a_later_unsettled_row() {
        let stored = StoredFacts {
            unsettled: Some(close(day(2026, 9, 26), "100.37")),
            ..Default::default()
        };
        let fetched = vec![bar(2026, 9, 25, 100.0)];
        let proposed = proposal("X", day(2026, 9, 26), TODAY, stored, Some(Ok(fetched)));
        assert_eq!(proposed.close, Some(close(day(2026, 9, 25), "100.00")));
        assert!(!proposed.close_unconfirmed);
    }

    #[test]
    fn the_stored_close_stands_when_the_source_has_no_close_for_the_day() {
        let stored = StoredFacts {
            close: Some(close(day(2026, 9, 28), "110.00")),
            ..Default::default()
        };
        let empty = proposal(
            "X",
            day(2026, 9, 28),
            TODAY,
            stored.clone(),
            Some(Ok(vec![])),
        );
        assert_eq!(
            (empty.close, empty.close_unconfirmed, empty.source_failed),
            (stored.close.clone(), false, false)
        );
        let offline = proposal(
            "X",
            day(2026, 9, 28),
            TODAY,
            stored.clone(),
            Some(Err(AppError::ExternalApi("offline".into()))),
        );
        assert_eq!(
            (
                offline.close,
                offline.close_unconfirmed,
                offline.source_failed
            ),
            (stored.close, false, true)
        );
    }

    #[test]
    fn bars_only_after_the_day_leave_the_unsettled_row_unconfirmed() {
        let stored = StoredFacts {
            unsettled: Some(close(day(2026, 9, 28), "105.00")),
            ..Default::default()
        };
        let later = vec![bar(2026, 10, 1, 130.0), bar(2026, 10, 2, 131.0)];
        let proposed = proposal("X", day(2026, 9, 28), TODAY, stored, Some(Ok(later)));
        assert_eq!(proposed.close, Some(close(day(2026, 9, 28), "105.00")));
        assert!(proposed.close_unconfirmed && !proposed.source_failed);
    }

    // ---- fix round 2: a weekend day always asks (R4) -------------------

    #[test]
    fn a_weekend_day_asks_even_with_an_exact_stored_close_and_a_current_price() {
        let latest = Some(close(day(2026, 12, 6), "140.00"));
        let exact = |d: i64| StoredFacts {
            close: Some(close(d, "100.00")),
            latest: latest.clone(),
            ..Default::default()
        };
        let (saturday, sunday, monday) = (day(2026, 9, 26), day(2026, 9, 27), day(2026, 9, 28));
        assert!(needs_fetch(&exact(saturday), saturday + 600));
        assert!(needs_fetch(&exact(sunday), sunday));
        assert!(!needs_fetch(&exact(monday), monday));
    }

    // ---- fix round 2: a withheld price is said (R5) --------------------

    #[test]
    fn a_held_ticker_quoted_in_its_own_currency_withholds_nothing() {
        // held in EUR, quoted in EUR, offline, bought before the first stored day
        let stored = StoredFacts {
            latest: Some(close(day(2026, 12, 6), "140.00")),
            held_currency: Some("EUR".to_string()),
            ..Default::default()
        };
        let offline = Some(Err(AppError::ExternalApi("offline".into())));
        let proposed = proposal("VWCE.DE", day(2026, 1, 5), TODAY, stored, offline);
        assert_eq!(proposed.close, None);
        assert!(proposed.source_failed);
        assert!(!proposed.currency_withheld);
    }

    #[test]
    fn a_newest_fetched_price_in_another_currency_is_withheld() {
        let stored = StoredFacts {
            held_currency: Some("GBP".to_string()),
            ..Default::default()
        };
        // only today's bar: no close, and the newest price is in EUR
        let today_bar = vec![HistoricalPrice {
            timestamp: TODAY + 3600,
            price: 1.0,
            currency: "EUR".to_string(),
        }];
        let proposed = proposal(
            "CSPX.L",
            day(2026, 9, 28),
            TODAY,
            stored,
            Some(Ok(today_bar)),
        );
        assert_eq!((proposed.close, proposed.latest), (None, None));
        assert!(proposed.currency_withheld);
    }
}
