//! The proposed price of a stock purchase (spec 2026-12-06, package E): the close of the
//! purchase day or the nearest earlier one, and the newest known price for "today's value".
//!
//! Where the prices come from (no new price source):
//! 1. Stored history first: the ticker's finished days in `stock_value_history` (`is_stale = 0`,
//!    before today; ADR 0033 settles finished days to Yahoo's daily closes) and the price the app
//!    values a position at today (`pricing::resolve_stock_price`: the price cache or a newer
//!    manual price). The history has a row for every held day, a weekend or a holiday carrying
//!    the previous close, so a stored price is that close only on the day it was first seen.
//! 2. Then one fetch, only when the stored history lacks the exact day's close or a current price
//!    (a fresh ticker has neither): Yahoo's daily closes from `LOOKBACK_DAYS` before the day until
//!    now, through `price_api::get_historical_stock_prices_yahoo_strict`, the history rebuild's own
//!    request. The command makes the request; this module only decides.
//!
//! Every price stays in the currency its source states; nothing is converted (ADR 0012).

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
/// 32-bit float arrives as 141.17999267578125) and keeps a pence-scaled price (4.4365, 0.000123).
pub fn price_text(price: f64) -> String {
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

/// The rows of a stored history (oldest first) that start a run of equal prices: the history
/// writes a row for every held day, and a day without its own close (a weekend, a holiday)
/// carries the previous one (`plan_ticker_history` priced with `price_at_or_before`). A carried
/// row is no close of its own day; its run's first row is the day the price was first seen. Two
/// trading days with the same close read as one run too: the earlier day is named, the price is
/// still true.
fn run_starts(rows: Vec<HistoricalPrice>) -> Vec<HistoricalPrice> {
    let mut starts: Vec<HistoricalPrice> = Vec::new();
    let mut previous: Option<(f64, String)> = None;
    for row in rows {
        let carried = previous
            .as_ref()
            .is_some_and(|(price, currency)| *price == row.price && *currency == row.currency);
        previous = Some((row.price, row.currency.clone()));
        if !carried {
            starts.push(row);
        }
    }
    starts
}

/// The stored close for `day` (finished, not stale days of `stock_value_history` within the
/// look-back) and the price the app values the ticker at today. A stored row is a close only on
/// the day its price was first seen (`run_starts`), and the look-back applies to that day. Only
/// runs that began up to the settled-through mark are closes (ADR 0033: until the settle has run,
/// a finished day's row may still be a mid-session price; no mark means nothing is settled). A
/// later one is returned as `unsettled`, a fallback that never spares the fetch.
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
    // The settled rows are the oldest ones, so a run that began up to the mark is settled.
    let all = run_starts(readable);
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
/// fetched close; a failed fetch keeps the stored facts and sets `source_failed`. `today` is the
/// UTC day start of "now": bars of today are in progress and never the close (they may still be the
/// newest price). An unsettled stored row is only a fallback, used when it is a later day than
/// every confirmed close (so a fetched close of the same day wins), and then `close_unconfirmed`.
/// For a held ticker (`held_currency`) a close or newest price in another currency is left out.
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
    let in_held = |price: &DayClose| {
        held.as_deref()
            .is_none_or(|held| held.eq_ignore_ascii_case(&price.currency))
    };
    let stored_close = stored.close.filter(|c| in_held(c));
    let fetched_close = select_close(&finished, day).filter(|c| in_held(c));
    let close = match (stored_close, fetched_close) {
        (Some(stored), Some(fetched)) if stored.day > fetched.day => Some(stored),
        (stored, fetched) => fetched.or(stored),
    };
    // An unsettled row is a fallback: used only when it is a later day than any confirmed close,
    // and then said to be unconfirmed whether or not the fetch was answered.
    let (close, close_unconfirmed) = match (close, stored.unsettled.filter(|c| in_held(c))) {
        (Some(confirmed), Some(unsettled)) if unsettled.day <= confirmed.day => {
            (Some(confirmed), false)
        }
        (_, Some(unsettled)) => (Some(unsettled), true),
        (confirmed, None) => (confirmed, false),
    };
    let latest = stored
        .latest
        .filter(|c| in_held(c))
        .or_else(|| newest_close(&prices).filter(|c| in_held(c)));
    PurchasePriceProposal {
        ticker: ticker.to_string(),
        day,
        close,
        latest,
        source_failed,
        close_unconfirmed,
        held_currency: held,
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
            }
        );
    }

    #[test]
    fn the_later_of_the_stored_and_the_fetched_close_wins() {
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
        store(&conn, "a", "VWCE.DE", day(2026, 9, 28), "110", 0);
        let facts = stored_facts(&conn, "VWCE.DE", day(2026, 9, 28), now).expect("facts");
        assert_eq!(facts.close, None);
        assert_eq!(facts.unsettled.map(|c| c.day), Some(day(2026, 9, 28)));
    }

    #[test]
    fn a_settled_exact_row_with_a_current_price_needs_no_fetch() {
        let conn = setup_test_db();
        let now = day(2026, 9, 29) + 600;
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
            &[(day(2026, 9, 28), "110"), (day(2026, 9, 29), "110")],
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
    fn a_run_beginning_at_the_first_stored_row_is_dated_as_far_back_as_the_rows_go() {
        // the position was opened on Saturday: its first row already carries Friday's close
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
        assert_eq!(
            stored_close(&conn, day(2026, 9, 27)),
            Some(close(day(2026, 9, 26), "100.00"))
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
    }
}
