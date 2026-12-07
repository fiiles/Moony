//! External API services for price fetching
//!
//! - Yahoo Finance for stock prices, dividends and history (via the yahoo_finance_api crate)
//! - Yahoo Finance for cryptocurrency prices and history (the same chart requests, by the
//!   holding's Yahoo symbol) and the coin search (the `v1/finance/search` endpoint directly)

use crate::db::Database;
use crate::error::{AppError, Result};
use crate::models::stock_monitor::StockPricePoint;
use crate::services::crypto_symbols::{self, CryptoSearchResult, Resolved};
use crate::services::quote_unit::{quote_unit, unit_changed as quote_unit_changed, QuoteUnit};
use crate::services::stock_dividends::{self, DividendEvent};
use crate::services::stock_splits::{self, DetectedSplit, StockSplitSource};
use rusqlite::OptionalExtension;
use serde::Serialize;
use std::collections::HashMap;
use yahoo_finance_api::{YResponse, YahooError};

/// Get current Unix timestamp. Uses expect() because system clock
/// being before Unix epoch indicates a fundamentally broken system.
fn unix_timestamp_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("System clock is before Unix epoch")
        .as_secs() as i64
}

/// Bounded Yahoo connector: the crate's default reqwest client has NO timeout,
/// which can hang commands indefinitely on dead networks. 15 s bounds every call.
fn yahoo_connector(
) -> std::result::Result<yahoo_finance_api::YahooConnector, yahoo_finance_api::YahooError> {
    yahoo_finance_api::YahooConnector::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
}

// ============================================================================
// Reading a Yahoo chart response
// ============================================================================
//
// Every price in a response is in the unit its metadata names (`quote_unit`), not the one the
// ticker's suffix suggests; the readers below turn them into the stored unit in one place.

/// The unit of a chart response: the currency its metadata reports, else the suffix guess.
fn unit_of(response: &YResponse, ticker: &str) -> QuoteUnit {
    let reported = response.metadata().ok().and_then(|meta| meta.currency);
    quote_unit(reported.as_deref(), ticker)
}

/// The currency a chart response reports for its prices, as it came (`GBp`, `USD`), trimmed;
/// `None` when it names none.
fn reported_currency(response: &YResponse) -> Option<String> {
    response
        .metadata()
        .ok()
        .and_then(|meta| meta.currency)
        .map(|code| code.trim().to_string())
        .filter(|code| !code.is_empty())
}

/// What a 1d chart response says about the latest price, in the quote's own unit.
#[derive(Debug, PartialEq)]
struct ChartQuote {
    price: f64,
    previous_close: Option<f64>,
    /// `meta.currency` as Yahoo reported it (`GBp`, `USD`); `None` when the response names none.
    currency: Option<String>,
    /// When the market set the price (Yahoo's regularMarketTime, unix seconds); None when the
    /// response names none.
    market_time: Option<i64>,
}

/// The latest price (the metadata's regular market price, else the last quote's close), the
/// previous session's close and the reported currency; `None` without a positive price.
fn read_chart_quote(response: &YResponse) -> Option<ChartQuote> {
    // Prefer regular_market_price from metadata (reflects current price), fall back to
    // last_quote().close if metadata price is unavailable.
    let meta = response.metadata().ok();
    let price = meta
        .as_ref()
        .and_then(|m| m.regular_market_price)
        .filter(|&p| p > 0.0)
        .or_else(|| {
            response
                .last_quote()
                .ok()
                .map(|q| q.close)
                .filter(|&p| p > 0.0)
        })?;
    // Yesterday's close for the day-change calc (spec D4).
    let previous_close = meta
        .as_ref()
        .and_then(|m| m.previous_close.or(m.chart_previous_close))
        .filter(|&p| p > 0.0);
    let market_time = meta
        .as_ref()
        .and_then(|m| m.regular_market_time)
        .map(i64::from)
        .filter(|&t| t > 0);
    Some(ChartQuote {
        price,
        previous_close,
        currency: reported_currency(response),
        market_time,
    })
}

/// The closes of a chart response in the stored unit.
fn history_points(
    response: &YResponse,
    ticker: &str,
) -> std::result::Result<Vec<HistoricalPrice>, YahooError> {
    let quotes = response.quotes()?;
    let unit = unit_of(response, ticker);
    Ok(quotes
        .iter()
        .map(|q| HistoricalPrice {
            timestamp: q.timestamp,
            price: unit.apply(q.close),
            currency: unit.currency.clone(),
        })
        .collect())
}

/// The positive closes of a chart response in the stored unit, for the Stock Monitor chart.
fn range_points(
    response: &YResponse,
    ticker: &str,
) -> std::result::Result<Vec<StockPricePoint>, YahooError> {
    let quotes = response.quotes()?;
    let unit = unit_of(response, ticker);
    Ok(quotes
        .iter()
        .filter(|q| q.close > 0.0)
        .map(|q| StockPricePoint {
            timestamp: q.timestamp,
            price: unit.apply(q.close),
            currency: unit.currency.clone(),
        })
        .collect())
}

/// The dividends of a chart response summed in the stored unit; `None` when the response holds no
/// result at all. Yahoo reports them in the quote unit, like the prices (BARC.L: 5.6 and 5.9
/// pence). A year without dividends sums to a positive zero: `Iterator::sum` of nothing is -0.0,
/// which would be stored as "-0.00".
fn dividend_sum(response: &YResponse, unit: &QuoteUnit) -> Option<f64> {
    let dividends = response.dividends().ok()?;
    let sum = dividends.iter().fold(0.0, |sum, d| sum + d.amount);
    Some(unit.apply(sum))
}

/// The dividends of a chart response, one per ex-date, per share in the stored unit (pence are
/// converted to pounds like the prices). Yahoo dates an ex-date at the session's opening, so the
/// day is read in the exchange's offset, as for splits. A non-positive or non-finite amount is
/// dropped; a response without a result has none.
pub(crate) fn chart_dividends(response: &YResponse, unit: &QuoteUnit) -> Vec<DividendEvent> {
    let Ok(dividends) = response.dividends() else {
        return Vec::new();
    };
    let offset = response
        .metadata()
        .ok()
        .map_or(0, |meta| i64::from(meta.gmtoffset));
    dividends
        .iter()
        .filter(|d| d.amount.is_finite() && d.amount > 0.0)
        .map(|d| DividendEvent {
            ex_date: (d.date + offset).div_euclid(86_400) * 86_400,
            amount: unit.apply(d.amount),
            currency: unit.currency.clone(),
        })
        .collect()
}

/// Fetch the ticker's dividends from Yahoo since its first transaction when the stored ones are
/// missing, older than a day or start after a backdated buy (spec D17), and record them with the
/// splits of the same response. Returns whether a new split was recorded. A ticker without
/// transactions is skipped.
async fn refresh_dividend_events(
    db: &Database,
    provider: &yahoo_finance_api::YahooConnector,
    ticker: &str,
    now: i64,
) -> Result<bool> {
    let from = db.with_conn(|conn| {
        let first: Option<i64> = conn.query_row(
            "SELECT MIN(t.transaction_date) FROM investment_transactions t
             JOIN stock_investments i ON i.id = t.investment_id WHERE i.ticker = ?1",
            [ticker],
            |row| row.get(0),
        )?;
        match first {
            Some(first) => stock_dividends::events_fetch_from(conn, ticker, first, now, 86_400),
            None => Ok(None),
        }
    })?;
    let Some(from) = from else {
        return Ok(false);
    };
    let start = time::OffsetDateTime::from_unix_timestamp(from)
        .map_err(|e| AppError::ExternalApi(format!("Invalid dividend range: {e}")))?;
    let end = time::OffsetDateTime::from_unix_timestamp(now)
        .map_err(|e| AppError::ExternalApi(format!("Invalid dividend range: {e}")))?;
    let response = provider
        .get_quote_history(ticker, start, end)
        .await
        .map_err(|e| AppError::ExternalApi(format!("Yahoo dividend history failed: {e}")))?;
    let unit = unit_of(&response, ticker);
    let events = chart_dividends(&response, &unit);
    let splits = chart_splits(&response);
    db.with_conn(|conn| {
        stock_dividends::record_events(conn, ticker, &events, from, now)?;
        let inserted =
            stock_splits::record_detected(conn, ticker, &splits, StockSplitSource::Yahoo)?;
        Ok(!inserted.is_empty())
    })
}

/// The per-share dividends (in the stored unit) and the splits Yahoo reports for `ticker` over
/// `[start, end]` (unix seconds), read exactly as [`refresh_dividend_events`] reads them, without
/// storing anything. Used by the demo price refresh (`services::demo`).
pub async fn get_dividend_history_yahoo(
    ticker: &str,
    start: i64,
    end: i64,
) -> Result<(Vec<DividendEvent>, Vec<DetectedSplit>)> {
    let provider = yahoo_connector()
        .map_err(|e| AppError::ExternalApi(format!("Yahoo connector failed: {e}")))?;
    let start = time::OffsetDateTime::from_unix_timestamp(start)
        .map_err(|e| AppError::ExternalApi(format!("Invalid dividend range: {e}")))?;
    let end = time::OffsetDateTime::from_unix_timestamp(end)
        .map_err(|e| AppError::ExternalApi(format!("Invalid dividend range: {e}")))?;
    let response = provider
        .get_quote_history(ticker, start, end)
        .await
        .map_err(|e| AppError::ExternalApi(format!("Yahoo dividend history failed: {e}")))?;
    let unit = unit_of(&response, ticker);
    Ok((chart_dividends(&response, &unit), chart_splits(&response)))
}

/// The splits of a chart response as whole numbers on the exchange's calendar day (spec D2). A
/// split `n:d` turns one old share into `n/d` new ones: AAPL 2020-08-31 is `4, 1, "4:1"` (the
/// crate's doc comment on `Split` has it the other way round). Yahoo dates a split at the
/// opening of the session, so the day is read in the exchange's offset (an ASX session opens at
/// 23:00 UTC of the day before) and kept as that day's UTC midnight. An event whose parts are not
/// positive whole numbers, or whose `splitRatio` text names another ratio, is logged and dropped.
/// A response without a result has no splits.
pub(crate) fn chart_splits(response: &YResponse) -> Vec<DetectedSplit> {
    let Ok(splits) = response.splits() else {
        return Vec::new();
    };
    let meta = response.metadata().ok();
    let offset = meta.as_ref().map_or(0, |meta| i64::from(meta.gmtoffset));
    splits
        .iter()
        .filter_map(|split| {
            let parts = whole_part(split.numerator).zip(whole_part(split.denominator));
            let Some((numerator, denominator)) =
                parts.filter(|&(n, d)| ratio_text_agrees(&split.split_ratio, n, d))
            else {
                log::warn!(
                    "[YAHOO SPLITS] Dropped a split event whose ratio is not a whole-number ratio"
                );
                log::debug!(
                    "[YAHOO SPLITS] {}: {} / {} ({:?}) on {}",
                    meta.as_ref().map_or("?", |meta| meta.symbol.as_str()),
                    split.numerator,
                    split.denominator,
                    split.split_ratio,
                    split.date
                );
                return None;
            };
            Some(DetectedSplit {
                effective_day: (split.date + offset).div_euclid(86_400) * 86_400,
                numerator,
                denominator,
            })
        })
        .collect()
}

/// A part of a split ratio as a whole number: finite, at least one and integral.
fn whole_part(value: f64) -> Option<u64> {
    (value.is_finite() && value >= 1.0 && value.fract() == 0.0 && value <= f64::from(u32::MAX))
        .then_some(value as u64)
}

/// Whether Yahoo's `splitRatio` text (`"4:1"`) names the ratio of the parts.
fn ratio_text_agrees(text: &str, numerator: u64, denominator: u64) -> bool {
    let Some((n, d)) = text.split_once(':') else {
        return false;
    };
    let part = |text: &str| text.trim().parse::<f64>().ok().and_then(whole_part);
    match (part(n), part(d)) {
        (Some(n), Some(d)) => {
            u128::from(n) * u128::from(denominator) == u128::from(d) * u128::from(numerator)
        }
        _ => false,
    }
}

/// A price figure of a Yahoo response as stored text; `None` when absent or not finite.
fn fmt_price(unit: &QuoteUnit, quoted: Option<f64>) -> Option<String> {
    quoted
        .filter(|price| price.is_finite())
        .map(|price| unit.price_text(unit.apply(price)))
}

// ============================================================================
// Storing a quote
// ============================================================================

/// What storing a quote did.
#[derive(Debug, PartialEq)]
struct StoredQuote {
    /// The price as stored, in `currency`.
    price: f64,
    currency: String,
    /// The unit differs from the one the ticker's history was written in
    /// (`quote_unit::unit_changed`): that history has to be rebuilt.
    unit_changed: bool,
}

/// Store a ticker's latest quote: the price and previous close in the unit the response
/// reported, the raw code beside them, and whether the unit differs from the stored history's.
/// `price_date` is the market's time of the price (never ahead of `now`), `fetched_at` the fetch.
///
/// A response without a currency keeps the unit recorded at the last refresh instead of falling
/// back to the suffix guess, so one thin answer cannot turn a pence quote into pounds. When the
/// unit did change, what was stored in the old one is dropped with it: the previous close, the
/// 52-week range (the company data is fetched again) and the cached dividends (fetched again at
/// the next dividend refresh).
fn store_stock_quote(
    conn: &rusqlite::Connection,
    ticker: &str,
    quote: &ChartQuote,
    now: i64,
) -> Result<StoredQuote> {
    use rusqlite::OptionalExtension;

    let tx = conn.unchecked_transaction()?;
    let recorded: Option<String> = tx
        .query_row(
            "SELECT quote_currency FROM stock_data WHERE ticker = ?1",
            [ticker],
            |row| row.get(0),
        )
        .optional()?
        .flatten();
    let reported = quote.currency.as_deref().or(recorded.as_deref());
    let unit = quote_unit(reported, ticker);
    let unit_changed = quote_unit_changed(recorded.as_deref(), &unit, ticker);
    let price = unit.apply(quote.price);
    let previous_close = quote.previous_close.map(|p| unit.price_text(unit.apply(p)));
    let price_date = quote.market_time.map_or(now, |t| t.min(now));

    tx.execute(
        "INSERT INTO stock_data (id, ticker, original_price, currency, price_date, fetched_at, previous_close, quote_currency)
         VALUES (?1, ?2, ?3, ?4, ?9, ?5, ?6, ?7)
         ON CONFLICT(ticker) DO UPDATE SET
           original_price = ?3, currency = ?4, price_date = ?9, fetched_at = ?5,
           previous_close = CASE WHEN ?8 THEN ?6 ELSE COALESCE(?6, previous_close) END,
           quote_currency = ?7",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            ticker,
            unit.price_text(price),
            &unit.currency,
            now,
            previous_close,
            reported,
            unit_changed,
            price_date,
        ],
    )?;
    if unit_changed {
        tx.execute(
            "UPDATE stock_data SET fifty_two_week_high = NULL, fifty_two_week_low = NULL,
                                   metadata_fetched_at = NULL
             WHERE ticker = ?1",
            [ticker],
        )?;
        tx.execute(
            "UPDATE dividend_data SET last_fetched_at = 0 WHERE ticker = ?1",
            [ticker],
        )?;
    }
    tx.commit()?;

    Ok(StoredQuote {
        price,
        currency: unit.currency,
        unit_changed,
    })
}

// ============================================================================
// Dividend Cache Configuration
// ============================================================================

const DIVIDEND_CACHE_DAYS: i64 = 30; // Only refetch dividends if older than 30 days
const PRICE_CACHE_HOURS: i64 = 4; // Skip price fetch if updated within last 4 hours

#[derive(Debug, Serialize)]
pub struct DividendResult {
    pub ticker: String,
    pub yearly_sum: f64,
    pub currency: String,
}

/// What a dividend refresh did: the yearly sums, and the tickers whose fetched year held a new
/// pending split (spec D5) — the command that ran it queues their full history rebuild (D18).
#[derive(Debug, Default)]
pub struct DividendRefresh {
    pub results: Vec<DividendResult>,
    pub new_splits: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct StockPriceResult {
    pub ticker: String,
    pub price: f64,
    pub currency: String,
}

/// Result from stock price refresh
#[derive(Debug, Serialize)]
pub struct StockPriceRefreshResult {
    pub updated: Vec<StockPriceResult>,
    pub remaining_tickers: Vec<String>,
    pub rate_limit_hit: bool,
    /// Tickers whose quote unit differs from the one their stored history was written in (earlier
    /// versions guessed it from a shorter list of ticker suffixes; see `quote_unit::unit_changed`). The command
    /// that ran the refresh queues a history rebuild for them. Not part of the wire contract.
    #[serde(skip)]
    pub unit_changed: Vec<String>,
    /// Tickers the daily split check (spec D19) found a new pending split for. The command that
    /// ran the refresh queues their full history rebuild (D18). Not part of the wire contract.
    #[serde(skip)]
    pub new_splits: Vec<String>,
}

/// How often a ticker's quote refresh also asks Yahoo for its recent splits (spec D19).
const SPLIT_CHECK_SECONDS: i64 = 86_400;

/// Whether a ticker last checked for splits at `checked_at` (`None`: never) is due again.
fn split_check_due(checked_at: Option<i64>, now: i64) -> bool {
    checked_at.is_none_or(|checked_at| checked_at < now - SPLIT_CHECK_SECONDS)
}

/// The daily split check of one ticker (spec D19): a one-month daily chart, its splits recorded
/// as pending (`stock_splits::record_detected`) and `stock_data.splits_checked_at` set. Returns
/// whether a new split was recorded. Never fails the quote refresh: a failed request or write is
/// logged and leaves the check due, so the next refresh tries again.
async fn check_recent_splits(
    db: &Database,
    provider: &yahoo_finance_api::YahooConnector,
    ticker: &str,
    ticker_upper: &str,
    now: i64,
) -> bool {
    let response = match provider.get_quote_range(ticker, "1d", "1mo").await {
        Ok(response) => response,
        Err(e) => {
            log::warn!("[YAHOO SPLITS] The daily split check failed; it runs again next refresh");
            log::debug!("[YAHOO SPLITS] {}: {}", ticker_upper, e);
            return false;
        }
    };
    let splits = chart_splits(&response);
    let recorded = db.with_conn(|conn| {
        let inserted =
            stock_splits::record_detected(conn, ticker_upper, &splits, StockSplitSource::Yahoo)?;
        conn.execute(
            "UPDATE stock_data SET splits_checked_at = ?1 WHERE ticker = ?2",
            rusqlite::params![now, ticker_upper],
        )?;
        Ok(!inserted.is_empty())
    });
    recorded.unwrap_or_else(|e| {
        log::warn!("[YAHOO SPLITS] Recording the daily split check failed: {e}");
        false
    })
}

/// Refresh stock prices from Yahoo Finance using yahoo_finance_api crate
/// This crate handles the cookie/crumb authentication that Yahoo requires
/// Works for US, European (.DE, .PA, .MI, etc.) and HK (.HK) stocks
pub async fn refresh_stock_prices_yahoo(
    db: &Database,
    tickers: Vec<String>,
    force_refresh: bool,
) -> Result<StockPriceRefreshResult> {
    refresh_stock_prices_yahoo_with_ttl(db, tickers, force_refresh, PRICE_CACHE_HOURS * 3600).await
}

/// Same as refresh_stock_prices_yahoo but with a caller-chosen staleness TTL.
/// The Stock Monitor uses 15 minutes (spec D3); the portfolio keeps 4 hours.
pub async fn refresh_stock_prices_yahoo_with_ttl(
    db: &Database,
    tickers: Vec<String>,
    force_refresh: bool,
    max_age_seconds: i64,
) -> Result<StockPriceRefreshResult> {
    if tickers.is_empty() {
        return Ok(StockPriceRefreshResult {
            updated: vec![],
            remaining_tickers: vec![],
            rate_limit_hit: false,
            unit_changed: vec![],
            new_splits: vec![],
        });
    }

    let mut updated_prices = Vec::new();
    let mut unit_changed: Vec<String> = Vec::new();
    let mut new_splits: Vec<String> = Vec::new();
    let mut failed_tickers: Vec<(String, String)> = Vec::new();
    let now = unix_timestamp_now();

    log::info!(
        "[YAHOO FINANCE] Fetching prices for {} tickers",
        tickers.len()
    );
    log::debug!("[YAHOO FINANCE] Tickers: {:?}", tickers);

    // Create Yahoo connector (handles cookies and authentication)
    let provider = yahoo_connector()
        .map_err(|e| AppError::ExternalApi(format!("Yahoo connector failed: {}", e)))?;

    // Process each ticker (with caching check)
    for ticker in &tickers {
        let ticker_upper = ticker.to_uppercase();

        // Check if we have a recent price (within PRICE_CACHE_HOURS)
        // Skip cache check if force_refresh is true
        let should_fetch = if force_refresh {
            true
        } else {
            db.with_conn(|conn| {
                let last_fetched: Option<i64> = conn
                    .query_row(
                        "SELECT fetched_at FROM stock_data WHERE ticker = ?1",
                        [&ticker_upper],
                        |row| row.get(0),
                    )
                    .ok();

                if let Some(fetched_at) = last_fetched {
                    Ok(now - fetched_at >= max_age_seconds)
                } else {
                    Ok(true) // No cached price, should fetch
                }
            })?
        };

        if !should_fetch {
            log::debug!(
                "[YAHOO FINANCE] Skipping {} (cached within {}s)",
                ticker,
                max_age_seconds
            );
            continue;
        }

        // Fetch an intraday 1d window and read regular_market_price from the
        // response metadata — always populated with the most recent market
        // price regardless of market hours; last_quote().close is only a
        // fallback since today's open bar can have close=null.
        // The 1d window also matters for previous_close: its metadata carries
        // the true previous session close, while get_latest_quotes fetches a
        // 1-MONTH window whose chart_previous_close is the month-ago close
        // (verified live: AAPL meta gave 333.74 vs the real previous close
        // 305.93 → a -8.43 % "day" change that was actually the monthly move).
        match provider.get_quote_range(ticker, "5m", "1d").await {
            Ok(response) => match read_chart_quote(&response) {
                Some(quote) => {
                    if quote.previous_close.is_none() {
                        log::debug!(
                            "[YAHOO FINANCE] {} - no previous_close in response; keeping stored value",
                            ticker_upper
                        );
                    }
                    // Stored in the unit the response reports (pence become pounds), never in
                    // the one the ticker's suffix suggests.
                    let stored = db.with_conn(|conn| {
                        let stored = store_stock_quote(conn, &ticker_upper, &quote, now)?;
                        // A followed ticker without transactions has no split to apply.
                        let (checked_at, held): (Option<i64>, bool) = conn.query_row(
                            "SELECT splits_checked_at, EXISTS(
                                 SELECT 1 FROM investment_transactions WHERE ticker = ?1)
                             FROM stock_data WHERE ticker = ?1",
                            [&ticker_upper],
                            |row| Ok((row.get(0)?, row.get(1)?)),
                        )?;
                        Ok((stored, held && split_check_due(checked_at, now)))
                    });
                    match stored {
                        Ok((stored, split_check)) => {
                            if stored.unit_changed {
                                unit_changed.push(ticker_upper.clone());
                            }
                            if split_check
                                && check_recent_splits(db, &provider, ticker, &ticker_upper, now)
                                    .await
                            {
                                new_splits.push(ticker_upper.clone());
                            }
                            updated_prices.push(StockPriceResult {
                                ticker: ticker_upper,
                                price: stored.price,
                                currency: stored.currency,
                            });
                        }
                        Err(e) => {
                            failed_tickers.push((ticker.clone(), format!("DB error: {}", e)));
                            continue;
                        }
                    }
                }
                None => {
                    failed_tickers.push((ticker.clone(), "price unavailable".to_string()));
                }
            },
            Err(e) => {
                failed_tickers.push((ticker.clone(), format!("{}", e)));
            }
        }
    }

    // Summary logging
    log::info!("[YAHOO FINANCE] ========== SUMMARY ==========");
    log::info!("[YAHOO FINANCE] Updated: {} tickers", updated_prices.len());
    if !updated_prices.is_empty() {
        let updated_list: Vec<_> = updated_prices.iter().map(|p| p.ticker.as_str()).collect();
        log::debug!("[YAHOO FINANCE] Successfully updated: {:?}", updated_list);
    }
    if !unit_changed.is_empty() {
        log::info!(
            "[YAHOO FINANCE] Quote unit changed for {} tickers; their history is rebuilt",
            unit_changed.len()
        );
        log::debug!("[YAHOO FINANCE] Unit changed: {:?}", unit_changed);
    }
    if !new_splits.is_empty() {
        log::info!(
            "[YAHOO FINANCE] New stock split for {} tickers; their history is rebuilt",
            new_splits.len()
        );
        log::debug!("[YAHOO FINANCE] New splits: {:?}", new_splits);
    }
    if !failed_tickers.is_empty() {
        log::warn!("[YAHOO FINANCE] Failed: {} tickers", failed_tickers.len());
        for (ticker, reason) in &failed_tickers {
            log::debug!("[YAHOO FINANCE]   - {}: {}", ticker, reason);
        }
    }
    log::info!("[YAHOO FINANCE] ==============================");

    Ok(StockPriceRefreshResult {
        updated: updated_prices,
        remaining_tickers: vec![],
        rate_limit_hit: false,
        unit_changed,
        new_splits,
    })
}

/// The ticker-suffix mapping of 0.9.0 to 0.10.0, frozen: only the suffixes it knew, USD for
/// every other one.
///
/// Do not extend it. Those versions stored a quote and its history in this guess, so a holding
/// that has not been refreshed since (`stock_data.quote_currency IS NULL`) still has rows labelled
/// with it: `.WA` and `.KS` history is in `USD` although the prices are zloty and won. It is the
/// "stored" side of `quote_unit::unit_changed`; [`get_currency_from_ticker`] grows with the
/// markets we know and is the fallback for a new quote.
pub(crate) fn legacy_currency_from_ticker(ticker: &str) -> &'static str {
    if let Some(suffix) = ticker.split('.').nth(1) {
        match suffix.to_uppercase().as_str() {
            "L" | "LON" => "GBP",          // London
            "PA" => "EUR",                 // Paris
            "AS" => "EUR",                 // Amsterdam
            "BR" => "EUR",                 // Brussels
            "DE" | "F" | "XETRA" => "EUR", // Germany
            "SW" => "CHF",                 // Swiss
            "ST" => "SEK",                 // Stockholm
            "HE" => "EUR",                 // Helsinki
            "MI" => "EUR",                 // Milan
            "VI" => "EUR",                 // Vienna
            "PR" => "CZK",                 // Prague
            "T" | "TYO" => "JPY",          // Tokyo
            "HK" => "HKD",                 // Hong Kong
            "SS" | "SZ" => "CNY",          // Shanghai/Shenzhen
            "AM" => "EUR",                 // Amsterdam
            _ => "USD",
        }
    } else {
        "USD" // Default for US tickers without suffix
    }
}

/// Get currency from ticker suffix: the fallback for a quote that names no currency, and the
/// pre-fill for an imported instrument. For what an older version stored see
/// [`legacy_currency_from_ticker`].
pub(crate) fn get_currency_from_ticker(ticker: &str) -> &'static str {
    if let Some(suffix) = ticker.split('.').nth(1) {
        match suffix.to_uppercase().as_str() {
            "L" | "LON" => "GBP",               // London
            "PA" => "EUR",                      // Paris
            "AS" => "EUR",                      // Amsterdam
            "BR" => "EUR",                      // Brussels
            "DE" | "F" | "XETRA" => "EUR",      // Germany
            "SW" => "CHF",                      // Swiss
            "ST" => "SEK",                      // Stockholm
            "HE" => "EUR",                      // Helsinki
            "MI" => "EUR",                      // Milan
            "VI" => "EUR",                      // Vienna
            "PR" => "CZK",                      // Prague
            "T" | "TYO" => "JPY",               // Tokyo
            "HK" => "HKD",                      // Hong Kong
            "SS" | "SZ" => "CNY",               // Shanghai/Shenzhen
            "AM" => "EUR",                      // Amsterdam
            "WA" => "PLN",                      // Warsaw
            "MC" | "LS" | "IR" | "AT" => "EUR", // Madrid, Lisbon, Dublin, Athens
            "CO" => "DKK",                      // Copenhagen
            "OL" => "NOK",                      // Oslo
            "TO" | "V" | "NE" | "CN" => "CAD",  // Toronto, TSX Venture, NEO, CSE
            "AX" => "AUD",                      // ASX
            "NS" | "BO" => "INR",               // NSE, BSE
            "SI" => "SGD",                      // Singapore
            "KS" | "KQ" => "KRW",               // KOSPI, KOSDAQ
            "TW" | "TWO" => "TWD",              // Taiwan, Taiwan OTC
            "BD" => "HUF",                      // Budapest
            "SA" => "BRL",                      // São Paulo
            "MX" => "MXN",                      // Mexico
            "TA" => "ILS",                      // Tel Aviv
            "JO" => "ZAR",                      // Johannesburg
            "IS" => "TRY",                      // Istanbul
            "NZ" => "NZD",                      // New Zealand
            "BK" => "THB",                      // Bangkok
            "JK" => "IDR",                      // Jakarta
            "KL" => "MYR",                      // Kuala Lumpur
            "SN" => "CLP",                      // Santiago
            "BA" => "ARS",                      // Buenos Aires
            _ => "USD",
        }
    } else {
        "USD" // Default for US tickers without suffix
    }
}

// ============================================================================
// Crypto Price Refresh (Yahoo Finance)
// ============================================================================

#[derive(Debug, Serialize)]
pub struct CryptoPriceResult {
    pub ticker: String,
    pub price: f64,
    pub currency: String,
}

/// What a crypto refresh did (the wire gets `updated` only; `resolved` drives the rebuild).
#[derive(Debug, Default)]
pub struct CryptoRefresh {
    pub updated: Vec<CryptoPriceResult>,
    /// Tickers whose Yahoo symbol this run resolved: their history is rebuilt from the first
    /// transaction (spec D7).
    pub resolved: Vec<String>,
}

/// The price text to store from a crypto chart quote: the stored crypto price is always USD, so a
/// quote in another currency (or one that names none) is not stored.
fn crypto_quote_to_store(quote: &ChartQuote) -> Option<String> {
    quote
        .currency
        .as_deref()
        .filter(|currency| currency.eq_ignore_ascii_case("USD"))
        .map(|_| price_text(quote.price))
}

/// Refresh the price of every crypto holding from Yahoo Finance (spec D7).
pub async fn refresh_crypto_prices(db: &Database, force_refresh: bool) -> Result<CryptoRefresh> {
    let tickers: Vec<String> = db.with_conn(|conn| {
        let mut stmt = conn.prepare("SELECT ticker FROM crypto_investments ORDER BY ticker")?;
        let tickers = stmt
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(tickers)
    })?;
    refresh_crypto_prices_for(db, &tickers, force_refresh).await
}

/// Refresh the listed crypto holdings: resolve a missing Yahoo symbol (best effort, spec D4),
/// skip a price fetched within [`PRICE_CACHE_HOURS`] unless `force_refresh`, then one chart
/// request per holding; only a USD quote is stored. An unresolved or failed holding is absent
/// from `updated`.
pub async fn refresh_crypto_prices_for(
    db: &Database,
    tickers: &[String],
    force_refresh: bool,
) -> Result<CryptoRefresh> {
    let mut refresh = CryptoRefresh::default();
    if tickers.is_empty() {
        return Ok(refresh);
    }

    let now = unix_timestamp_now();
    let max_age_seconds = PRICE_CACHE_HOURS * 3600;
    let mut unresolved: Vec<String> = Vec::new();
    let mut failed: Vec<(String, String)> = Vec::new();

    log::info!(
        "[YAHOO CRYPTO] Fetching prices for {} crypto holdings",
        tickers.len()
    );

    let provider = yahoo_connector()
        .map_err(|e| AppError::ExternalApi(format!("Yahoo connector failed: {}", e)))?;

    for ticker in tickers {
        let ticker_upper = ticker.to_uppercase();

        let symbol = match crypto_symbols::ensure_symbol(db, &ticker_upper).await? {
            Resolved::Already(symbol) => symbol,
            Resolved::Now(symbol) => {
                refresh.resolved.push(ticker_upper.clone());
                symbol
            }
            Resolved::None => {
                log::debug!("[YAHOO CRYPTO] {} unresolved, skipped", ticker_upper);
                unresolved.push(ticker_upper);
                continue;
            }
        };

        let should_fetch = force_refresh
            || db.with_conn(|conn| {
                let fetched_at: Option<i64> = conn
                    .query_row(
                        "SELECT fetched_at FROM crypto_prices WHERE symbol = ?1",
                        [&ticker_upper],
                        |row| row.get(0),
                    )
                    .optional()?;
                Ok(fetched_at.is_none_or(|fetched_at| now - fetched_at >= max_age_seconds))
            })?;
        if !should_fetch {
            log::debug!(
                "[YAHOO CRYPTO] Skipping {} (cached within {}s)",
                ticker_upper,
                max_age_seconds
            );
            continue;
        }

        let quote = match provider.get_quote_range(&symbol, "1d", "5d").await {
            Ok(response) => read_chart_quote(&response),
            Err(e) => {
                failed.push((ticker_upper, e.to_string()));
                continue;
            }
        };
        let Some(quote) = quote else {
            failed.push((ticker_upper, "price unavailable".to_string()));
            continue;
        };
        let Some(price) = crypto_quote_to_store(&quote) else {
            log::warn!("[YAHOO CRYPTO] A crypto quote not in USD was skipped");
            failed.push((
                ticker_upper,
                format!("quoted in {:?}, not USD", quote.currency),
            ));
            continue;
        };

        let stored = db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO crypto_prices (id, symbol, price, currency, fetched_at)
                 VALUES (?1, ?2, ?3, 'USD', ?4)
                 ON CONFLICT(symbol) DO UPDATE SET
                   price = excluded.price, currency = excluded.currency,
                   fetched_at = excluded.fetched_at",
                rusqlite::params![uuid::Uuid::new_v4().to_string(), &ticker_upper, price, now],
            )?;
            Ok(())
        });
        if let Err(e) = stored {
            failed.push((ticker_upper, format!("DB error: {}", e)));
            continue;
        }
        log::debug!("[YAHOO CRYPTO] Updated {}: {} USD", ticker_upper, price);
        refresh.updated.push(CryptoPriceResult {
            ticker: ticker_upper,
            price: quote.price,
            currency: "USD".to_string(),
        });
    }

    log::info!(
        "[YAHOO CRYPTO] Updated {} of {} crypto holdings",
        refresh.updated.len(),
        tickers.len()
    );
    if !refresh.updated.is_empty() {
        let updated: Vec<_> = refresh.updated.iter().map(|p| p.ticker.as_str()).collect();
        log::debug!("[YAHOO CRYPTO] Successfully updated: {:?}", updated);
    }
    if !refresh.resolved.is_empty() {
        log::info!(
            "[YAHOO CRYPTO] Resolved the Yahoo symbol of {} holdings; their history is rebuilt",
            refresh.resolved.len()
        );
        log::debug!("[YAHOO CRYPTO] Resolved: {:?}", refresh.resolved);
    }
    if !unresolved.is_empty() {
        log::info!(
            "[YAHOO CRYPTO] {} holdings have no Yahoo symbol",
            unresolved.len()
        );
        log::debug!("[YAHOO CRYPTO] Unresolved: {:?}", unresolved);
    }
    if !failed.is_empty() {
        log::warn!("[YAHOO CRYPTO] Failed: {} holdings", failed.len());
        for (ticker, reason) in &failed {
            log::debug!("[YAHOO CRYPTO]   - {}: {}", ticker, reason);
        }
    }

    Ok(refresh)
}

// ============================================================================
// Stock Ticker Search (Yahoo Finance)
// ============================================================================

#[derive(Debug, Serialize)]
pub struct StockSearchResult {
    pub symbol: String,
    pub shortname: String,
    pub exchange: String,
}

/// Search for stock tickers using Yahoo Finance
/// Filters for EQUITY and ETF types only
pub async fn search_stock_tickers(query: &str) -> Result<Vec<StockSearchResult>> {
    log::debug!("[TICKER SEARCH] Searching for: {}", query);

    let provider = yahoo_connector()
        .map_err(|e| AppError::ExternalApi(format!("Yahoo connector failed: {}", e)))?;

    let search_result = provider
        .search_ticker(query)
        .await
        .map_err(|e| AppError::ExternalApi(format!("Yahoo Finance search failed: {}", e)))?;

    let results: Vec<StockSearchResult> = search_result
        .quotes
        .into_iter()
        .filter(|quote| quote.quote_type == "EQUITY" || quote.quote_type == "ETF")
        .map(|quote| {
            let shortname = if !quote.short_name.is_empty() {
                quote.short_name
            } else if !quote.long_name.is_empty() {
                quote.long_name
            } else {
                quote.symbol.clone()
            };

            StockSearchResult {
                symbol: quote.symbol,
                shortname,
                exchange: quote.exchange,
            }
        })
        .collect();

    log::debug!(
        "[TICKER SEARCH] Found {} results for '{}'",
        results.len(),
        query
    );

    Ok(results)
}

// ============================================================================
// Crypto Search (Yahoo Finance)
// ============================================================================

/// Yahoo's search endpoint; no cookie or crumb is needed (spec D6).
const YAHOO_SEARCH_URL: &str = "https://query2.finance.yahoo.com/v1/finance/search";

/// One Yahoo search request, parsed into coins (`crypto_symbols::parse_search_response`).
async fn yahoo_crypto_search(query: &str) -> Result<Vec<CryptoSearchResult>> {
    let url = format!(
        "{YAHOO_SEARCH_URL}?q={}&newsCount=0&listsCount=0",
        urlencoding::encode(query)
    );
    let response = crate::services::http::client()
        .get(&url)
        .send()
        .await
        // `without_url`: the URL carries the query (a portfolio coin); never log it above debug.
        .map_err(|e| AppError::ExternalApi(format!("request failed: {}", e.without_url())))?;
    let status = response.status();
    if !status.is_success() {
        return Err(AppError::ExternalApi(format!("HTTP {}", status.as_u16())));
    }
    let body = response
        .text()
        .await
        .map_err(|e| AppError::ExternalApi(format!("read failed: {}", e.without_url())))?;
    crypto_symbols::parse_search_response(&body)
}

/// The message inside an error from [`yahoo_crypto_search`].
fn search_failure(error: &AppError) -> String {
    match error {
        AppError::ExternalApi(message) => message.clone(),
        other => other.to_string(),
    }
}

/// Search Yahoo Finance for coins (spec D6): `<query> USD` (crypto rows only) and the plain query
/// (a coin listed under another quote currency), sent concurrently; the rows of both, merged by
/// base, as USD pairs. One failed request is logged; both failing is an error.
pub async fn search_crypto(query: &str) -> Result<Vec<CryptoSearchResult>> {
    let query = query.trim();
    // A blank query would search for the bare " USD" variant: nothing to look for, no request.
    if query.is_empty() {
        return Ok(Vec::new());
    }
    log::debug!("[YAHOO SEARCH] Searching crypto: {}", query);

    let with_usd_query = format!("{query} USD");
    let (with_usd, plain) = tokio::join!(
        yahoo_crypto_search(&with_usd_query),
        yahoo_crypto_search(query)
    );
    match (with_usd, plain) {
        (Ok(first), Ok(second)) => Ok(crypto_symbols::merge_search_results(first, second)),
        (Ok(first), Err(error)) => {
            log::debug!(
                "[YAHOO SEARCH] The plain crypto search failed: {}",
                search_failure(&error)
            );
            Ok(first)
        }
        (Err(error), Ok(second)) => {
            log::debug!(
                "[YAHOO SEARCH] The USD crypto search failed: {}",
                search_failure(&error)
            );
            Ok(second)
        }
        (Err(error), Err(_)) => Err(AppError::ExternalApi(format!(
            "Yahoo search failed: {}",
            search_failure(&error)
        ))),
    }
}

// ============================================================================
// Stock logos (Yahoo search + s.yimg.com, then Financial Modeling Prep)
// ============================================================================

/// What one ticker's logo lookup ended as.
pub enum LogoOutcome {
    /// A normalized PNG to store.
    Found(Vec<u8>),
    /// A clean "no logo": remembered, looked up again after `asset_logos::MISS_RETRY_SECS`.
    Miss,
    /// A network error, a rate limit or a server error: nothing is written, so the ticker is
    /// looked up again on the next run.
    Retry,
}

/// What an HTTP status of the image request means: 2xx → `None` (read the body); 408, 429 and
/// 5xx → `Retry`; any other status (404, 410, a redirect, which is never followed) → `Miss`.
/// The search request uses the same mapping for its non-2xx answers (a persistently rejected
/// ticker is remembered as a miss instead of being searched on every run).
pub fn outcome_for_status(status: u16) -> Option<LogoOutcome> {
    match status {
        200..=299 => None,
        408 | 429 | 500..=599 => Some(LogoOutcome::Retry),
        _ => Some(LogoOutcome::Miss),
    }
}

/// Pause between two tickers of one run.
const LOGO_REQUEST_GAP: std::time::Duration = std::time::Duration::from_millis(300);

/// One logo refresh at a time: a second one (unlock and an added stock at once) waits and then
/// finds only what the first left due.
static LOGO_REFRESH: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The logo run stops here: Yahoo or FMP answered HTTP 429, or a request could not be sent at all
/// (the network is down). Like `Retry`, nothing is written for the ticker.
struct StopRun;

/// `Err(StopRun)` for a 429, the outcome otherwise.
fn unless_rate_limited(
    status: u16,
    outcome: LogoOutcome,
) -> std::result::Result<LogoOutcome, StopRun> {
    if status == 429 {
        Err(StopRun)
    } else {
        Ok(outcome)
    }
}

/// The logo of one ticker: Yahoo first, then Financial Modeling Prep when Yahoo has none
/// (ADR 0031). A Yahoo retry or a stopped run never falls through to FMP, so FMP only learns a
/// ticker Yahoo cleanly has no logo for. Errors never name the URL (it carries the ticker).
async fn fetch_asset_logo(ticker: &str) -> std::result::Result<LogoOutcome, StopRun> {
    match fetch_yahoo_logo(ticker).await? {
        LogoOutcome::Miss => fetch_fmp_logo(ticker).await,
        other => Ok(other),
    }
}

/// One search request, then (when Yahoo names a `s.yimg.com` logo for exactly this ticker) one
/// image request.
async fn fetch_yahoo_logo(ticker: &str) -> std::result::Result<LogoOutcome, StopRun> {
    use crate::services::asset_logos;

    let search_url = format!(
        "{YAHOO_SEARCH_URL}?q={}&quotesCount=5&newsCount=0&listsCount=0&enableLogoUrl=true",
        urlencoding::encode(ticker)
    );
    let response = match crate::services::http::client()
        .get(&search_url)
        .send()
        .await
    {
        Ok(response) => response,
        Err(e) => {
            log::warn!("[LOGOS] Search request failed: {}", e.without_url());
            return Err(StopRun);
        }
    };
    let status = response.status();
    if let Some(outcome) = outcome_for_status(status.as_u16()) {
        // A 4xx other than 408/429 is Yahoo rejecting this ticker: a miss (FMP is asked next). A
        // rate limit or a server error is not: nothing is remembered.
        log::warn!("[LOGOS] Search answered HTTP {}", status.as_u16());
        return unless_rate_limited(status.as_u16(), outcome);
    }
    let body = match response.text().await {
        Ok(body) => body,
        Err(e) => {
            log::warn!("[LOGOS] Search read failed: {}", e.without_url());
            return Ok(LogoOutcome::Retry);
        }
    };
    let Some(logo_url) = asset_logos::logo_url_from_search(&body, ticker) else {
        return Ok(LogoOutcome::Miss);
    };
    download_logo_image(&logo_url).await
}

/// FMP's public logo image of the ticker (`asset_logos::fmp_logo_url`); a ticker that is not a
/// plain symbol is a miss without a request. FMP answers an unknown ticker with HTTP 404.
async fn fetch_fmp_logo(ticker: &str) -> std::result::Result<LogoOutcome, StopRun> {
    match crate::services::asset_logos::fmp_logo_url(ticker) {
        Some(url) => download_logo_image(&url).await,
        None => Ok(LogoOutcome::Miss),
    }
}

/// Download one logo image and normalize it. Redirects are not followed: a hop to another host
/// would reach a party the privacy statement does not name.
async fn download_logo_image(url: &str) -> std::result::Result<LogoOutcome, StopRun> {
    use crate::services::asset_logos;

    let mut response = match crate::services::http::no_redirect_client()
        .get(url)
        .send()
        .await
    {
        Ok(response) => response,
        Err(e) => {
            log::warn!("[LOGOS] Image request failed: {}", e.without_url());
            return Err(StopRun);
        }
    };
    let status = response.status().as_u16();
    if let Some(outcome) = outcome_for_status(status) {
        log::debug!("[LOGOS] Image answered HTTP {}", status);
        return unless_rate_limited(status, outcome);
    }
    if response
        .content_length()
        .is_some_and(|length| length > asset_logos::MAX_SOURCE_BYTES as u64)
    {
        return Ok(LogoOutcome::Miss);
    }
    let mut bytes: Vec<u8> = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if bytes.len() + chunk.len() > asset_logos::MAX_SOURCE_BYTES {
                    return Ok(LogoOutcome::Miss);
                }
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(e) => {
                log::warn!("[LOGOS] Image read failed: {}", e.without_url());
                return Ok(LogoOutcome::Retry);
            }
        }
    }
    // Decoding and resizing is CPU work: off the async worker threads.
    let normalized = tauri::async_runtime::spawn_blocking(move || asset_logos::normalize(&bytes))
        .await
        .ok()
        .flatten();
    Ok(match normalized {
        Some(png) => LogoOutcome::Found(png),
        None => LogoOutcome::Miss,
    })
}

/// Look up the logos of every held and watched ticker that is due (`asset_logos::due`), in
/// sequence, [`LOGO_REQUEST_GAP`] apart; returns how many logos were newly stored.
///
/// The ticker list comes from the database, never from the caller. A found logo and a clean miss
/// are stored; a network error, a 408/429/5xx writes nothing. An HTTP 429 or a request that cannot
/// be sent (offline) ends the run; the rest is due again next time. The DB lock is held only for the reads and each write, never
/// across a request.
pub async fn refresh_asset_logos(db: &Database) -> Result<u32> {
    use crate::services::asset_logos;

    let _running = LOGO_REFRESH.lock().await;
    // A run lasts many seconds: every read and write goes through the session open now, so a
    // deleted account, a restore or another profile makes the later writes fail.
    let db = &db.current_session()?;
    let due = db.with_conn(|conn| {
        let tracked = asset_logos::tracked_tickers(conn)?;
        asset_logos::due(conn, &tracked, unix_timestamp_now())
    })?;
    if due.is_empty() {
        return Ok(0);
    }
    log::info!("[LOGOS] Looking up {} logos", due.len());

    let mut stored = 0u32;
    let mut missed = 0u32;
    for (index, ticker) in due.iter().enumerate() {
        if index > 0 {
            tokio::time::sleep(LOGO_REQUEST_GAP).await;
        }
        match fetch_asset_logo(ticker).await {
            Err(StopRun) => {
                log::info!("[LOGOS] The run stops early; the rest is due again next time");
                break;
            }
            Ok(LogoOutcome::Found(png)) => {
                db.with_conn(|conn| {
                    asset_logos::store(conn, ticker, Some(&png), unix_timestamp_now())
                })?;
                stored += 1;
            }
            Ok(LogoOutcome::Miss) => {
                db.with_conn(|conn| asset_logos::store(conn, ticker, None, unix_timestamp_now()))?;
                missed += 1;
            }
            Ok(LogoOutcome::Retry) => {
                log::debug!("[LOGOS] {} left for the next run", ticker);
            }
        }
    }
    log::info!("[LOGOS] Stored {} logos, {} without one", stored, missed);
    Ok(stored)
}

// ============================================================================
// Dividend Refresh (Yahoo Finance)
// ============================================================================

/// Refresh dividends from Yahoo Finance
/// Only fetches if data is older than 30 days
/// No API key required - uses yahoo_finance_api crate
/// The splits in a fetched year are recorded as pending (spec D5); a failure to record them is
/// logged and does not fail the ticker.
pub async fn refresh_dividends(db: &Database, tickers: Vec<String>) -> Result<DividendRefresh> {
    if tickers.is_empty() {
        return Ok(DividendRefresh::default());
    }

    let now = unix_timestamp_now();

    let mut results = Vec::new();
    let mut new_splits: Vec<String> = Vec::new();
    let mut failed_tickers: Vec<(String, String)> = Vec::new();

    log::info!(
        "[YAHOO DIVIDENDS] Fetching dividends for {} tickers",
        tickers.len()
    );

    // Create Yahoo connector
    let provider = yahoo_connector()
        .map_err(|e| AppError::ExternalApi(format!("Yahoo connector failed: {}", e)))?;

    for ticker in tickers {
        // Every dividend since the first trade, for the payouts of the position (daily); a
        // failure leaves the stored ones and is retried on the next refresh.
        match refresh_dividend_events(db, &provider, &ticker, now).await {
            Ok(true) => new_splits.push(ticker.clone()),
            Ok(false) => {}
            Err(e) => log::warn!("[YAHOO DIVIDENDS] Dividend history of {ticker} failed: {e}"),
        }

        // Check if we need to refresh (data older than 30 days)
        let should_fetch = db.with_conn(|conn| {
            let last_fetched: Option<i64> = conn
                .query_row(
                    "SELECT last_fetched_at FROM dividend_data WHERE ticker = ?1",
                    [&ticker],
                    |row| row.get(0),
                )
                .ok();

            if let Some(fetched_at) = last_fetched {
                let days_since = (now - fetched_at) / (60 * 60 * 24);
                Ok(days_since >= DIVIDEND_CACHE_DAYS)
            } else {
                Ok(true)
            }
        })?;

        if !should_fetch {
            // Return cached data
            let cached: Option<(String, String)> = db.with_conn(|conn| {
                conn.query_row(
                    "SELECT yearly_dividend_sum, currency FROM dividend_data WHERE ticker = ?1",
                    [&ticker],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .ok()
                .map(Ok)
                .transpose()
            })?;

            if let Some((sum, currency)) = cached {
                log::debug!("[YAHOO DIVIDENDS] Using cached dividend for {}", ticker);
                results.push(DividendResult {
                    ticker,
                    yearly_sum: sum.parse().unwrap_or(0.0),
                    currency,
                });
            }
            continue;
        }

        // Fetch dividend history from Yahoo Finance (last 1 year + 1 day to ensure we get all)
        // yahoo_finance_api uses time::OffsetDateTime, not chrono
        let now_ts = unix_timestamp_now();
        let start_ts = now_ts - (366 * 24 * 60 * 60); // 366 days ago

        let start = time::OffsetDateTime::from_unix_timestamp(start_ts)
            .unwrap_or(time::OffsetDateTime::now_utc());
        let end = time::OffsetDateTime::now_utc();

        match provider.get_quote_history(&ticker, start, end).await {
            Ok(response) => {
                let splits = chart_splits(&response);
                match db.with_conn(|conn| {
                    stock_splits::record_detected(conn, &ticker, &splits, StockSplitSource::Yahoo)
                }) {
                    Ok(inserted) if !inserted.is_empty() => new_splits.push(ticker.clone()),
                    Ok(_) => {}
                    Err(e) => {
                        log::warn!("[YAHOO DIVIDENDS] Recording the year's splits failed: {e}")
                    }
                }
                // Dividends come in the quote unit of the response (pence for GBp), so they are
                // converted exactly like its prices.
                let unit = unit_of(&response, &ticker);
                match dividend_sum(&response, &unit) {
                    Some(yearly_sum) => {
                        let currency = unit.currency.clone();

                        // Store in database
                        if let Err(e) = db.with_conn(|conn| {
                            conn.execute(
                                "INSERT INTO dividend_data (id, ticker, yearly_dividend_sum, currency, last_fetched_at)
                                 VALUES (?1, ?2, ?3, ?4, ?5)
                                 ON CONFLICT(ticker) DO UPDATE SET
                                   yearly_dividend_sum = ?3, currency = ?4, last_fetched_at = ?5",
                                rusqlite::params![
                                    uuid::Uuid::new_v4().to_string(),
                                    &ticker,
                                    unit.price_text(yearly_sum),
                                    &currency,
                                    now,
                                ],
                            )?;
                            Ok(())
                        }) {
                            failed_tickers.push((ticker.clone(), format!("DB error: {}", e)));
                            continue;
                        }

                        results.push(DividendResult {
                            ticker: ticker.clone(),
                            yearly_sum,
                            currency,
                        });
                    }
                    None => {
                        // No dividends found - store as 0
                        let currency = unit.currency.clone();

                        db.with_conn(|conn| {
                            conn.execute(
                                "INSERT INTO dividend_data (id, ticker, yearly_dividend_sum, currency, last_fetched_at)
                                 VALUES (?1, ?2, ?3, ?4, ?5)
                                 ON CONFLICT(ticker) DO UPDATE SET
                                   yearly_dividend_sum = ?3, currency = ?4, last_fetched_at = ?5",
                                rusqlite::params![
                                    uuid::Uuid::new_v4().to_string(),
                                    &ticker,
                                    "0.00",
                                    &currency,
                                    now,
                                ],
                            )?;
                            Ok(())
                        })?;

                        results.push(DividendResult {
                            ticker: ticker.clone(),
                            yearly_sum: 0.0,
                            currency,
                        });
                    }
                }
            }
            Err(e) => {
                failed_tickers.push((ticker.clone(), format!("{}", e)));
            }
        }
    }

    // Summary logging
    log::info!("[YAHOO DIVIDENDS] ========== SUMMARY ==========");
    log::info!("[YAHOO DIVIDENDS] Updated: {} tickers", results.len());
    if !failed_tickers.is_empty() {
        log::warn!("[YAHOO DIVIDENDS] Failed: {} tickers", failed_tickers.len());
        for (ticker, reason) in &failed_tickers {
            log::debug!("[YAHOO DIVIDENDS]   - {}: {}", ticker, reason);
        }
    }
    if !new_splits.is_empty() {
        log::info!(
            "[YAHOO DIVIDENDS] New stock split for {} tickers; their history is rebuilt",
            new_splits.len()
        );
    }
    log::info!("[YAHOO DIVIDENDS] ==============================");

    Ok(DividendRefresh {
        results,
        new_splits,
    })
}

// ============================================================================
// Historical Price Fetching (for snapshot backfill)
// ============================================================================

/// Historical price data for a single ticker
#[derive(Debug, Clone, Serialize)]
pub struct HistoricalPrice {
    pub timestamp: i64,
    pub price: f64,
    pub currency: String,
}

/// The daily closes of a ticker over a window with the splits Yahoo reported in it (spec D5).
#[derive(Debug, Clone, Default)]
pub struct HistoricalSeries {
    pub prices: Vec<HistoricalPrice>,
    pub splits: Vec<DetectedSplit>,
}

/// Result of historical price backfill
#[derive(Debug, Serialize)]
pub struct BackfillProgress {
    pub days_processed: i32,
    pub total_days: i32,
    pub completed: bool,
}

/// Keep the historical UI behavior for invalid boundaries, but never silently
/// replace a durable task's requested date range with today's date.
fn historical_boundary(timestamp: i64, strict: bool) -> Result<time::OffsetDateTime> {
    match time::OffsetDateTime::from_unix_timestamp(timestamp) {
        Ok(date) => Ok(date),
        Err(error) if strict => Err(AppError::ExternalApi(format!(
            "Invalid historical boundary: {error}"
        ))),
        Err(_) => Ok(time::OffsetDateTime::now_utc()),
    }
}

/// Sparse or explicitly empty quote arrays are legitimate (nontrading periods
/// or pre-inception ranges). Missing payloads and provider errors are not.
fn historical_stock_points(
    response: &YResponse,
    ticker: &str,
    strict: bool,
) -> Result<Vec<HistoricalPrice>> {
    if strict {
        if response.chart.error.is_some() {
            return Err(AppError::ExternalApi(
                "Yahoo historical provider error".into(),
            ));
        }
        let blocks = response
            .chart
            .result
            .as_ref()
            .filter(|blocks| !blocks.is_empty())
            .ok_or_else(|| {
                AppError::ExternalApi("Yahoo historical quote payload missing".into())
            })?;
        for block in blocks {
            // The crate keeps indicator arrays private; inspect its serialized
            // shape before quotes(), which indexes missing quote blocks.
            let indicators = serde_json::to_value(&block.indicators).map_err(|error| {
                AppError::ExternalApi(format!("Yahoo historical payload invalid: {error}"))
            })?;
            let quote = indicators
                .get("quote")
                .and_then(serde_json::Value::as_array)
                .and_then(|quotes| quotes.first())
                .ok_or_else(|| AppError::ExternalApi("Yahoo historical quotes missing".into()))?;
            let closes = quote.get("close").and_then(serde_json::Value::as_array);
            // A window without a trading day (weekend, holiday, before listing) arrives
            // without timestamps and with an empty quote object.
            let Some(timestamps) = block.timestamp.as_ref() else {
                if closes.is_none_or(|closes| closes.is_empty()) {
                    return Ok(vec![]);
                }
                return Err(AppError::ExternalApi(
                    "Yahoo historical timestamps missing".into(),
                ));
            };
            let closes = closes
                .ok_or_else(|| AppError::ExternalApi("Yahoo historical closes missing".into()))?;
            // Days listed without any close are non-trading rows, not a failed fetch.
            if (timestamps.is_empty() && closes.is_empty())
                || (!closes.is_empty() && closes.iter().all(serde_json::Value::is_null))
            {
                return Ok(vec![]);
            }
        }
    }
    let prices = history_points(response, ticker).map_err(|error| {
        AppError::ExternalApi(format!("Yahoo historical quote parse failed: {error}"))
    })?;
    if strict
        && (prices.is_empty()
            || prices
                .iter()
                .any(|point| !point.price.is_finite() || point.price <= 0.0))
    {
        return Err(AppError::ExternalApi(
            "Yahoo historical valid quotes missing".into(),
        ));
    }
    Ok(prices)
}

/// [`historical_stock_points`] with the splits of the same response.
fn historical_stock_series(
    response: &YResponse,
    ticker: &str,
    strict: bool,
) -> Result<HistoricalSeries> {
    Ok(HistoricalSeries {
        prices: historical_stock_points(response, ticker, strict)?,
        splits: chart_splits(response),
    })
}

/// A fetched history of one symbol that may hold nothing worth keeping.
trait FetchedHistory {
    fn is_blank(&self) -> bool;
}

impl FetchedHistory for Vec<HistoricalPrice> {
    fn is_blank(&self) -> bool {
        self.is_empty()
    }
}

impl FetchedHistory for HistoricalSeries {
    fn is_blank(&self) -> bool {
        self.prices.is_empty() && self.splits.is_empty()
    }
}

/// A caller must propagate this result before exposing the accumulated map.
/// Best-effort callers retain successful symbols, strict callers fail the batch.
fn collect_historical_symbol<T: FetchedHistory>(
    results: &mut HashMap<String, T>,
    ticker: &str,
    fetched: Result<T>,
    strict: bool,
) -> Result<()> {
    match fetched {
        Ok(history) => {
            if !history.is_blank() {
                results.insert(ticker.to_string(), history);
            }
            Ok(())
        }
        Err(error) if strict => Err(error),
        Err(error) => {
            log::debug!("[HISTORICAL] {} - error: {}", ticker, error);
            Ok(())
        }
    }
}

/// Get historical stock prices from Yahoo Finance for a date range
/// Returns a map of ticker -> (date_timestamp -> price)
/// Uses batched requests with throttling to avoid rate limits
pub async fn get_historical_stock_prices_yahoo(
    tickers: &[String],
    start_timestamp: i64,
    end_timestamp: i64,
) -> Result<HashMap<String, Vec<HistoricalPrice>>> {
    let series =
        get_historical_stock_series_yahoo(tickers, start_timestamp, end_timestamp, false).await?;
    Ok(series_prices(series))
}

/// Fetch every requested symbol successfully or return an error, so durable
/// backfills never acknowledge a network or provider failure as completed.
pub async fn get_historical_stock_prices_yahoo_strict(
    tickers: &[String],
    start_timestamp: i64,
    end_timestamp: i64,
) -> Result<HashMap<String, Vec<HistoricalPrice>>> {
    let series =
        get_historical_stock_series_yahoo(tickers, start_timestamp, end_timestamp, true).await?;
    Ok(series_prices(series))
}

/// The prices of fetched series, leaving out a ticker without any.
fn series_prices(
    series: HashMap<String, HistoricalSeries>,
) -> HashMap<String, Vec<HistoricalPrice>> {
    series
        .into_iter()
        .filter(|(_, series)| !series.prices.is_empty())
        .map(|(ticker, series)| (ticker, series.prices))
        .collect()
}

/// The daily closes of each ticker with the splits Yahoo reported in the window (the history
/// rebuild records them, spec D5). `strict` as in [`get_historical_stock_prices_yahoo_strict`];
/// otherwise a ticker that fails is left out.
pub async fn get_historical_stock_series_yahoo(
    tickers: &[String],
    start_timestamp: i64,
    end_timestamp: i64,
    strict: bool,
) -> Result<HashMap<String, HistoricalSeries>> {
    if tickers.is_empty() {
        return Ok(HashMap::new());
    }

    let mut results: HashMap<String, HistoricalSeries> = HashMap::new();

    log::info!(
        "[YAHOO HISTORICAL] Fetching historical prices for {} tickers",
        tickers.len()
    );
    // The range can derive from a person's purchase date: never in a release log
    log::debug!("[YAHOO HISTORICAL] Requested range: {start_timestamp} to {end_timestamp}");

    // Create Yahoo connector - return empty if offline/failed
    let provider = match yahoo_connector() {
        Ok(p) => p,
        Err(e) => {
            if strict {
                return Err(AppError::ExternalApi(format!(
                    "Yahoo connector failed: {e}"
                )));
            }
            log::warn!(
                "[YAHOO HISTORICAL] Connector failed (offline?): {} - returning empty",
                e
            );
            return Ok(HashMap::new());
        }
    };

    // Convert timestamps to time::OffsetDateTime
    let start = historical_boundary(start_timestamp, strict)?;
    let end = historical_boundary(end_timestamp, strict)?;

    // Process in batches of 5 with 500ms delay between batches
    for (batch_idx, chunk) in tickers.chunks(5).enumerate() {
        if batch_idx > 0 {
            tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
        }

        for ticker in chunk {
            let fetched = match provider.get_quote_history(ticker, start, end).await {
                Ok(response) => historical_stock_series(&response, ticker, strict),
                Err(error) => Err(AppError::ExternalApi(format!(
                    "Yahoo historical request failed: {error}"
                ))),
            };
            collect_historical_symbol(&mut results, ticker, fetched, strict)?;
        }
    }

    log::info!(
        "[YAHOO HISTORICAL] Fetched historical data for {} tickers",
        results.len()
    );

    Ok(results)
}

// ============================================================================
// Stock Metadata Refresh (Yahoo Finance quoteSummary)
// ============================================================================

const METADATA_CACHE_HOURS: i64 = 24; // Company metadata changes slowly

/// Yahoo's trailing dividend fields mix currencies for ADRs (e.g. Toyota:
/// the ¥95 Tokyo dividend divided by the USD ADR price → a nonsense "49.7 %"
/// yield). Prefer the forward dividend_yield field; fall back to the trailing
/// one only when it is plausible; drop anything above 25 % as garbage.
fn sane_dividend_yield(dividend_yield: Option<f64>, trailing_yield: Option<f64>) -> Option<f64> {
    const MAX_PLAUSIBLE_YIELD_FRACTION: f64 = 0.25;
    let plausible = |y: &f64| y.is_finite() && *y > 0.0 && *y <= MAX_PLAUSIBLE_YIELD_FRACTION;
    dividend_yield
        .filter(plausible)
        .or_else(|| trailing_yield.filter(plausible))
}

/// Persisted crypto price as decimal TEXT at full precision. `f64` Display is the
/// shortest round-trip form, never uses exponent notation and prints whole numbers
/// without a fraction ("2"), so sub-cent prices survive.
fn price_text(price: f64) -> String {
    price.to_string()
}

/// Format an Option<f64> to a decimal string, dropping non-finite values
fn fmt_f64(v: Option<f64>, decimals: usize) -> Option<String> {
    v.filter(|x| x.is_finite())
        .map(|x| format!("{:.*}", decimals, x))
}

/// Refresh company metadata (name, market cap, P/E, 52-week range, dividend
/// yield, sector, exchange) into stock_data. UPDATE-only: rows are created by
/// the price refresh; a missing row is skipped and retried next time.
/// Returns the number of tickers updated. Never fails on per-ticker errors;
/// those are counted and logged at warn (tickers and Yahoo's error text only
/// at debug, rust-backend rule 8).
pub async fn refresh_stock_metadata_yahoo(
    db: &Database,
    tickers: Vec<String>,
    force_refresh: bool,
) -> Result<usize> {
    if tickers.is_empty() {
        return Ok(0);
    }
    let now = unix_timestamp_now();
    let mut provider = yahoo_connector()
        .map_err(|e| AppError::ExternalApi(format!("Yahoo connector failed: {}", e)))?;

    let mut updated = 0usize;
    let mut attempted = 0usize;
    let mut failed = 0usize;
    for (batch_idx, chunk) in tickers.chunks(5).enumerate() {
        if batch_idx > 0 {
            tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
        }
        for ticker in chunk {
            let ticker_upper = ticker.to_uppercase();

            let should_fetch = if force_refresh {
                true
            } else {
                db.with_conn(|conn| {
                    let last: Option<Option<i64>> = conn
                        .query_row(
                            "SELECT metadata_fetched_at FROM stock_data WHERE ticker = ?1",
                            [&ticker_upper],
                            |row| row.get(0),
                        )
                        .ok();
                    Ok(match last {
                        // Row exists, never fetched metadata → fetch
                        Some(None) => true,
                        // Row exists with timestamp → TTL check
                        Some(Some(at)) => now - at >= METADATA_CACHE_HOURS * 3600,
                        // No stock_data row yet → price refresh must succeed first;
                        // fetching metadata now would UPDATE 0 rows (wasted call)
                        None => false,
                    })
                })?
            };
            if !should_fetch {
                continue;
            }
            attempted += 1;

            let summary = match provider.get_ticker_info(&ticker_upper).await {
                Ok(s) => s,
                Err(e) => {
                    failed += 1;
                    log::debug!("[YAHOO METADATA] {} - error: {}", ticker_upper, e);
                    continue;
                }
            };
            let Some(data) = summary
                .quote_summary
                .and_then(|qs| qs.result)
                .and_then(|mut v| {
                    if v.is_empty() {
                        None
                    } else {
                        Some(v.remove(0))
                    }
                })
            else {
                failed += 1;
                log::debug!("[YAHOO METADATA] {} - empty quoteSummary", ticker_upper);
                // Yahoo answered and has nothing for this ticker: count the attempt as a fetch so
                // the ticker is not sent again within the TTL. A connection error (above) is not
                // counted, so going back online fetches at once.
                db.with_conn(|conn| {
                    crate::services::company_info::mark_metadata_checked(conn, &ticker_upper, now)
                })?;
                continue;
            };

            let sd = data.summary_detail;
            let qt = data.quote_type;
            let ap = data.asset_profile;
            let ks = data.default_key_statistics;

            let short_name = qt.as_ref().and_then(|q| q.short_name.clone());
            let long_name = qt.as_ref().and_then(|q| q.long_name.clone());
            let exchange = qt.as_ref().and_then(|q| q.exchange.clone());
            let sector = ap.as_ref().and_then(|a| a.sector.clone());
            let industry = ap.as_ref().and_then(|a| a.industry.clone());
            let description = ap.as_ref().and_then(|a| a.long_business_summary.clone());
            let pe_ratio = fmt_f64(sd.as_ref().and_then(|s| s.trailing_pe), 2);
            let forward_pe = fmt_f64(
                sd.as_ref()
                    .and_then(|s| s.forward_pe)
                    .or_else(|| ks.as_ref().and_then(|k| k.forward_pe)),
                2,
            );
            let market_cap = sd
                .as_ref()
                .and_then(|s| s.market_cap)
                .map(|v| v.to_string());
            let beta = fmt_f64(sd.as_ref().and_then(|s| s.beta), 3);
            // The 52-week range is quoted in the unit of the price (pence for BARC.L), so it is
            // stored in the same unit as the price. The dividend rate and the market cap below
            // are in the currency itself (verified live: BARC.L 0.12 pounds a year, 52 weeks
            // 353-538 pence).
            let unit = quote_unit(
                sd.as_ref().and_then(|s| s.currency.as_deref()),
                &ticker_upper,
            );
            let high_52w = fmt_price(&unit, sd.as_ref().and_then(|s| s.fifty_two_week_high));
            let low_52w = fmt_price(&unit, sd.as_ref().and_then(|s| s.fifty_two_week_low));
            // Forward dividend fields are currency-consistent; trailing ones are
            // not for ADRs (see sane_dividend_yield). Rate follows the same rule.
            let div_rate = fmt_f64(
                sd.as_ref()
                    .and_then(|s| s.dividend_rate.or(s.trailing_annual_dividend_rate)),
                2,
            );
            // Stored as a raw fraction (e.g. "0.033100" = 3.31 %); UI multiplies by 100
            let div_yield = fmt_f64(
                sane_dividend_yield(
                    sd.as_ref().and_then(|s| s.dividend_yield),
                    sd.as_ref().and_then(|s| s.trailing_annual_dividend_yield),
                ),
                6,
            );
            let ex_div = sd.as_ref().and_then(|s| s.ex_dividend_date);
            let quote_type = qt.as_ref().and_then(|q| q.quote_type.clone());

            // COALESCE preserves last-known metadata when a partial Yahoo response omits a module (values only clear on a future non-NULL fetch).
            let changed = db.with_conn(|conn| {
                let n = conn.execute(
                    "UPDATE stock_data SET
                       short_name = COALESCE(?2, short_name), long_name = COALESCE(?3, long_name),
                       sector = COALESCE(?4, sector), industry = COALESCE(?5, industry),
                       pe_ratio = COALESCE(?6, pe_ratio), forward_pe = COALESCE(?7, forward_pe),
                       market_cap = COALESCE(?8, market_cap), beta = COALESCE(?9, beta),
                       fifty_two_week_high = COALESCE(?10, fifty_two_week_high),
                       fifty_two_week_low = COALESCE(?11, fifty_two_week_low),
                       trailing_dividend_rate = COALESCE(?12, trailing_dividend_rate),
                       trailing_dividend_yield = COALESCE(?13, trailing_dividend_yield),
                       ex_dividend_date = COALESCE(?14, ex_dividend_date),
                       description = COALESCE(?15, description), exchange = COALESCE(?16, exchange),
                       quote_type = COALESCE(?17, quote_type), metadata_fetched_at = ?18
                     WHERE ticker = ?1",
                    rusqlite::params![
                        &ticker_upper,
                        short_name,
                        long_name,
                        sector,
                        industry,
                        pe_ratio,
                        forward_pe,
                        market_cap,
                        beta,
                        high_52w,
                        low_52w,
                        div_rate,
                        div_yield,
                        ex_div,
                        description,
                        exchange,
                        quote_type,
                        now,
                    ],
                )?;
                Ok(n)
            })?;
            if changed > 0 {
                updated += 1;
                log::debug!("[YAHOO METADATA] Updated metadata for {}", ticker_upper);
            } else {
                // Reachable only via force_refresh on a ticker with no stock_data row yet
                // (the normal staleness check above already skips that case).
                log::debug!(
                    "[YAHOO METADATA] {} has no stock_data row yet; skipped",
                    ticker_upper
                );
            }
        }
    }
    if failed > 0 {
        log::warn!(
            "[YAHOO METADATA] Could not fetch company data for {} of {} tickers",
            failed,
            attempted
        );
    }
    Ok(updated)
}

// ============================================================================
// Quote Currency Lookup (stock import)
// ============================================================================

/// The currency Yahoo reports for a ticker's quote, as it came (`GBp` for pence, `USD` for a
/// dollar ETF listed in London); `None` when the response names none. One chart request; the
/// stock import asks it for the listing it chose, to show that listing in its real currency.
/// A failed request is an error here and the caller's to interpret (the suffix guess stays).
pub async fn get_quote_currency(ticker: &str) -> Result<Option<String>> {
    log::debug!("[QUOTE CURRENCY] Looking up {}", ticker);
    let provider = yahoo_connector()
        .map_err(|e| AppError::ExternalApi(format!("Yahoo connector failed: {}", e)))?;
    let response = provider
        .get_quote_range(ticker.trim(), "1d", "1d")
        .await
        .map_err(|e| AppError::ExternalApi(format!("Yahoo Finance quote failed: {}", e)))?;
    Ok(reported_currency(&response))
}

// ============================================================================
// Chart Range Fetching (Stock Monitor detail chart, spec D9)
// ============================================================================

/// Map a Stock Monitor chart period to Yahoo (range, interval)
fn chart_period_params(period: &str) -> Result<(&'static str, &'static str)> {
    Ok(match period {
        "1D" => ("1d", "5m"),
        "5D" => ("5d", "30m"),
        "1M" => ("1mo", "1d"),
        "6M" => ("6mo", "1d"),
        "YTD" => ("ytd", "1d"),
        "1Y" => ("1y", "1d"),
        "5Y" => ("5y", "1wk"),
        "MAX" => ("max", "1mo"),
        _ => {
            return Err(AppError::Validation(
                "validation.invalidChartPeriod".to_string(),
            ))
        }
    })
}

/// Price series for one ticker over a named period. Intraday intervals for
/// 1D/5D, daily and coarser beyond. Returns empty when offline (graceful
/// degradation, same convention as get_historical_stock_prices_yahoo).
pub async fn get_stock_price_range(ticker: &str, period: &str) -> Result<Vec<StockPricePoint>> {
    let (range, interval) = chart_period_params(period)?;
    let ticker_upper = ticker.trim().to_uppercase();

    let provider = match yahoo_connector() {
        Ok(p) => p,
        Err(e) => {
            log::warn!(
                "[YAHOO RANGE] Connector failed (offline?): {} - returning empty",
                e
            );
            return Ok(vec![]);
        }
    };

    let response = match provider
        .get_quote_range(&ticker_upper, interval, range)
        .await
    {
        Ok(r) => r,
        Err(e) => {
            log::debug!(
                "[YAHOO RANGE] {} {}/{} - error: {}",
                ticker_upper,
                range,
                interval,
                e
            );
            return Ok(vec![]);
        }
    };

    // The chart is in the unit the response reports (pence become pounds), as the stored quote is.
    let points = match range_points(&response, &ticker_upper) {
        Ok(points) => points,
        Err(e) => {
            log::debug!("[YAHOO RANGE] {} - no quotes: {}", ticker_upper, e);
            vec![]
        }
    };
    log::debug!(
        "[YAHOO RANGE] {} {}/{} - {} points",
        ticker_upper,
        range,
        interval,
        points.len()
    );
    Ok(points)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outcome_for_status_keeps_rate_limits_retryable() {
        assert!(matches!(outcome_for_status(429), Some(LogoOutcome::Retry)));
        assert!(matches!(outcome_for_status(503), Some(LogoOutcome::Retry)));
        assert!(matches!(outcome_for_status(500), Some(LogoOutcome::Retry)));
        assert!(matches!(outcome_for_status(408), Some(LogoOutcome::Retry)));
        assert!(matches!(outcome_for_status(400), Some(LogoOutcome::Miss)));
        assert!(matches!(outcome_for_status(404), Some(LogoOutcome::Miss)));
        assert!(matches!(outcome_for_status(410), Some(LogoOutcome::Miss)));
        // A redirect is never followed (it could lead off `s.yimg.com`): a miss.
        assert!(matches!(outcome_for_status(302), Some(LogoOutcome::Miss)));
        assert!(outcome_for_status(200).is_none());
        assert!(outcome_for_status(204).is_none());
    }

    #[test]
    fn ticker_suffixes_of_the_main_exchanges_name_their_currency() {
        for (ticker, currency) in [
            ("CDR.WA", "PLN"),
            ("SAN.MC", "EUR"),
            ("NOVO-B.CO", "DKK"),
            ("EQNR.OL", "NOK"),
            ("SHOP.TO", "CAD"),
            ("ABC.V", "CAD"),
            ("BHP.AX", "AUD"),
            ("RELIANCE.NS", "INR"),
            ("500325.BO", "INR"),
            ("D05.SI", "SGD"),
            ("005930.KS", "KRW"),
            ("247540.KQ", "KRW"),
            ("2330.TW", "TWD"),
            ("6488.TWO", "TWD"),
            ("EDP.LS", "EUR"),
            ("RYA.IR", "EUR"),
            ("OTP.BD", "HUF"),
            ("PETR4.SA", "BRL"),
            ("WALMEX.MX", "MXN"),
            ("TEVA.TA", "ILS"),
            ("NPN.JO", "ZAR"),
            ("THYAO.IS", "TRY"),
            ("OPAP.AT", "EUR"),
            ("FPH.NZ", "NZD"),
            ("PTT.BK", "THB"),
            ("BBCA.JK", "IDR"),
            ("1155.KL", "MYR"),
            ("COPEC.SN", "CLP"),
            ("GGAL.BA", "ARS"),
            // already there
            ("VOD.L", "GBP"),
            ("SAP.DE", "EUR"),
            ("7203.T", "JPY"),
            ("0700.HK", "HKD"),
            ("600519.SS", "CNY"),
        ] {
            assert_eq!(get_currency_from_ticker(ticker), currency, "{ticker}");
        }
        // No suffix, or a share-class suffix: USD.
        for ticker in ["AAPL", "BRK.B", "BF.B", "BF.A", "MOG.A"] {
            assert_eq!(get_currency_from_ticker(ticker), "USD", "{ticker}");
        }
    }

    #[test]
    fn the_legacy_suffix_mapping_stays_what_0_9_stored() {
        // Frozen: history of a holding that was never refreshed since is labelled with these.
        for (ticker, currency) in [
            ("VOD.L", "GBP"),
            ("SAP.DE", "EUR"),
            ("CEZ.PR", "CZK"),
            ("7203.T", "JPY"),
            ("0700.HK", "HKD"),
            ("600519.SS", "CNY"),
            // Suffixes added to `get_currency_from_ticker` since: USD here.
            ("CDR.WA", "USD"),
            ("005930.KS", "USD"),
            ("SHOP.TO", "USD"),
            ("BHP.AX", "USD"),
            ("AAPL", "USD"),
        ] {
            assert_eq!(legacy_currency_from_ticker(ticker), currency, "{ticker}");
        }
    }

    #[test]
    fn crypto_price_keeps_sub_cent_precision() {
        assert_eq!(price_text(0.00001234), "0.00001234");
        assert_eq!(price_text(0.00000001), "0.00000001");
        assert_eq!(price_text(64250.5), "64250.5");
        assert_eq!(price_text(2.0), "2");
    }

    #[test]
    fn dividend_yield_prefers_forward_field() {
        // AAPL-style: both sane — forward wins
        assert_eq!(
            sane_dividend_yield(Some(0.0035), Some(0.0034)),
            Some(0.0035)
        );
    }

    #[test]
    fn dividend_yield_discards_adr_garbage() {
        // TM regression: Yahoo computes trailing yield from the ¥95 Tokyo
        // dividend against the USD ADR price (95/191.11 = 0.4971 = "49.7 %").
        // Forward field is sane (3.31 %) and must win; a garbage-only trailing
        // value must be dropped entirely rather than displayed.
        assert_eq!(
            sane_dividend_yield(Some(0.0331), Some(0.4971)),
            Some(0.0331)
        );
        assert_eq!(sane_dividend_yield(None, Some(0.4971)), None);
    }

    #[test]
    fn dividend_yield_falls_back_to_sane_trailing() {
        assert_eq!(sane_dividend_yield(None, Some(0.028)), Some(0.028));
    }

    #[test]
    fn dividend_yield_rejects_non_positive_and_non_finite() {
        assert_eq!(sane_dividend_yield(Some(0.0), None), None);
        assert_eq!(sane_dividend_yield(Some(-0.01), None), None);
        assert_eq!(sane_dividend_yield(Some(f64::NAN), None), None);
        assert_eq!(sane_dividend_yield(None, None), None);
    }

    // ---- Yahoo chart responses ---------------------------------------------------------
    //
    // Shaped like live answers (2026-10-04): BARC.L quotes in "GBp" (pence), CSPX.L in "USD"
    // although it is a London listing, VWRL.L in "GBP".

    use serde_json::json;

    /// A chart response with one day per close, the unit in `meta.currency` (when given),
    /// `extra_meta` merged into the metadata and a dividend event per amount.
    fn chart(
        currency: Option<&str>,
        closes: &[f64],
        dividends: &[f64],
        extra_meta: serde_json::Value,
    ) -> YResponse {
        let period = |start: u32, end: u32| json!({ "timezone": "BST", "start": start, "end": end, "gmtoffset": 3600 });
        let mut meta = json!({
            "symbol": "BARC.L", "instrumentType": "EQUITY", "exchangeName": "LSE",
            "fullExchangeName": "LSE", "gmtoffset": 3600, "timezone": "BST",
            "exchangeTimezoneName": "Europe/London", "hasPrePostMarketData": false,
            "priceHint": 2, "dataGranularity": "1d", "range": "1d", "validRanges": ["1d", "5d"],
            "currentTradingPeriod": {
                "pre": period(1, 2), "regular": period(2, 3), "post": period(3, 4)
            },
        });
        if let Some(currency) = currency {
            meta["currency"] = json!(currency);
        }
        for (key, value) in extra_meta.as_object().into_iter().flatten() {
            meta[key] = value.clone();
        }
        let timestamps: Vec<i64> = (0..closes.len() as i64)
            .map(|i| 1_790_000_000 + i * 86_400)
            .collect();
        let mut block = json!({
            "meta": meta,
            "timestamp": timestamps,
            "indicators": { "quote": [{
                "open": closes, "high": closes, "low": closes, "close": closes,
                "volume": vec![1_000_u64; closes.len()],
            }] },
        });
        if !dividends.is_empty() {
            let events: serde_json::Map<String, serde_json::Value> = dividends
                .iter()
                .enumerate()
                .map(|(i, amount)| {
                    let date = 1_780_000_000 + i as i64 * 7_776_000;
                    (date.to_string(), json!({ "amount": amount, "date": date }))
                })
                .collect();
            block["events"] = json!({ "dividends": events });
        }
        YResponse::from_json(json!({ "chart": { "result": [block], "error": null } }))
            .expect("a valid chart response")
    }

    fn unit(reported: &str, ticker: &str) -> QuoteUnit {
        quote_unit(Some(reported), ticker)
    }

    #[test]
    fn a_response_is_in_the_unit_its_metadata_reports() {
        let pence = chart(Some("GBp"), &[443.65], &[], json!({}));
        assert_eq!(unit_of(&pence, "BARC.L"), unit("GBp", "BARC.L"));
        assert_eq!(unit_of(&pence, "BARC.L").currency, "GBP");

        // A London listing of a dollar ETF: the suffix says GBP, the response says USD.
        let dollars = chart(Some("USD"), &[832.99], &[], json!({}));
        assert_eq!(unit_of(&dollars, "CSPX.L").currency, "USD");
        assert_eq!(unit_of(&dollars, "CSPX.L").scale, 1.0);
    }

    #[test]
    fn a_response_without_a_currency_falls_back_to_the_suffix() {
        let nameless = chart(None, &[100.0], &[], json!({}));
        let fallback = unit_of(&nameless, "VUSA.L");
        assert_eq!((fallback.currency.as_str(), fallback.scale), ("GBP", 1.0));
        assert_eq!(unit_of(&nameless, "AAPL").currency, "USD");
    }

    #[test]
    fn the_latest_quote_is_read_in_the_quotes_own_unit() {
        let response = chart(
            Some("GBp"),
            &[440.0],
            &[],
            json!({ "regularMarketPrice": 443.65, "chartPreviousClose": 438.95 }),
        );
        assert_eq!(
            read_chart_quote(&response),
            Some(ChartQuote {
                price: 443.65,
                previous_close: Some(438.95),
                currency: Some("GBp".to_string()),
                market_time: None,
            })
        );
    }

    #[test]
    fn the_time_of_the_market_price_is_read() {
        let response = chart(
            Some("USD"),
            &[100.0],
            &[],
            json!({ "regularMarketPrice": 101.0, "regularMarketTime": 1_789_950_000 }),
        );
        assert_eq!(
            read_chart_quote(&response).expect("a quote").market_time,
            Some(1_789_950_000)
        );
    }

    #[test]
    fn the_previous_close_of_the_metadata_wins_over_the_chart_one() {
        let response = chart(
            Some("USD"),
            &[830.0],
            &[],
            json!({
                "regularMarketPrice": 832.99, "previousClose": 822.67, "chartPreviousClose": 800.0
            }),
        );
        let quote = read_chart_quote(&response).expect("a quote");
        assert_eq!(quote.previous_close, Some(822.67));
    }

    #[test]
    fn the_last_close_stands_in_for_a_missing_market_price() {
        let response = chart(Some("USD"), &[100.0, 101.5], &[], json!({}));
        let quote = read_chart_quote(&response).expect("a quote");
        assert_eq!(quote.price, 101.5);
        assert_eq!(quote.previous_close, None);
    }

    #[test]
    fn a_response_without_a_positive_price_is_no_quote() {
        let zero = chart(
            Some("USD"),
            &[0.0],
            &[],
            json!({ "regularMarketPrice": 0.0 }),
        );
        assert_eq!(read_chart_quote(&zero), None);
    }

    #[test]
    fn a_response_that_names_no_currency_reports_none() {
        let nameless = chart(None, &[100.0], &[], json!({}));
        assert_eq!(reported_currency(&nameless), None);
        let pence = chart(Some("GBp"), &[100.0], &[], json!({}));
        assert_eq!(reported_currency(&pence).as_deref(), Some("GBp"));
    }

    #[test]
    fn the_reported_currency_is_trimmed_and_a_blank_one_is_none() {
        let padded = chart(
            Some(" USD "),
            &[1.0],
            &[],
            json!({ "regularMarketPrice": 1.0 }),
        );
        assert_eq!(
            read_chart_quote(&padded)
                .and_then(|q| q.currency)
                .as_deref(),
            Some("USD")
        );
        let blank = chart(
            Some("  "),
            &[1.0],
            &[],
            json!({ "regularMarketPrice": 1.0 }),
        );
        assert_eq!(read_chart_quote(&blank).and_then(|q| q.currency), None);
    }

    #[test]
    fn history_in_pence_is_stored_in_pounds() {
        let response = chart(Some("GBp"), &[443.65, 450.0], &[], json!({}));
        let points = history_points(&response, "BARC.L").expect("points");
        let seen: Vec<(f64, &str)> = points
            .iter()
            .map(|p| (p.price, p.currency.as_str()))
            .collect();
        assert_eq!(seen, vec![(4.4365, "GBP"), (4.5, "GBP")]);
        assert_eq!(points[0].timestamp, 1_790_000_000);
        assert_eq!(points[1].timestamp, 1_790_086_400);
    }

    #[test]
    fn history_of_a_dollar_etf_listed_in_london_is_in_dollars() {
        let response = chart(Some("USD"), &[832.99, 830.5], &[], json!({}));
        let points = history_points(&response, "CSPX.L").expect("points");
        let seen: Vec<(f64, &str)> = points
            .iter()
            .map(|p| (p.price, p.currency.as_str()))
            .collect();
        assert_eq!(seen, vec![(832.99, "USD"), (830.5, "USD")]);
    }

    #[test]
    fn history_in_pounds_is_not_scaled() {
        // `GBP` and `GBp` differ by the case of one letter; pounds stay pounds.
        let response = chart(Some("GBP"), &[74.12], &[], json!({}));
        let points = history_points(&response, "VWRL.L").expect("points");
        assert_eq!(
            (points[0].price, points[0].currency.as_str()),
            (74.12, "GBP")
        );
    }

    #[test]
    fn history_without_a_currency_uses_the_suffix_at_scale_one() {
        let response = chart(None, &[100.0], &[], json!({}));
        let points = history_points(&response, "SXR8.DE").expect("points");
        assert_eq!(
            (points[0].price, points[0].currency.as_str()),
            (100.0, "EUR")
        );
    }

    #[test]
    fn history_without_quotes_is_an_error_not_an_empty_series() {
        let response = chart(Some("GBp"), &[], &[], json!({}));
        assert!(history_points(&response, "BARC.L").is_err());
    }

    #[test]
    fn the_range_chart_drops_empty_closes_and_scales_the_rest() {
        let response = chart(Some("GBp"), &[0.0, 443.65, 104.0], &[], json!({}));
        let points = range_points(&response, "BARC.L").expect("points");
        let seen: Vec<(f64, &str)> = points
            .iter()
            .map(|p| (p.price, p.currency.as_str()))
            .collect();
        assert_eq!(seen, vec![(4.4365, "GBP"), (1.04, "GBP")]);
    }

    #[test]
    fn the_range_chart_of_a_dollar_etf_in_london_is_in_dollars() {
        let response = chart(Some("USD"), &[832.99], &[], json!({}));
        let points = range_points(&response, "CSPX.L").expect("points");
        assert_eq!(
            (points[0].price, points[0].currency.as_str()),
            (832.99, "USD")
        );
    }

    #[test]
    fn dividend_events_are_per_share_in_the_stored_unit_on_the_exchange_day() {
        // 5.6p paid on a London ex-date stamped at 08:00 local (07:00 UTC, offset +1 h).
        let response = chart(Some("GBp"), &[443.65], &[5.6, 5.9, -1.0], json!({}));
        let events = chart_dividends(&response, &unit_of(&response, "BARC.L"));
        assert_eq!(events.len(), 2, "the negative amount is dropped");
        assert!((events[0].amount - 0.056).abs() < 1e-9, "{events:?}");
        assert_eq!(events[0].currency, "GBP");
        assert_eq!(events[0].ex_date % 86_400, 0);
        assert_eq!(
            events[0].ex_date,
            (1_780_000_000_i64 + 3_600).div_euclid(86_400) * 86_400
        );
    }

    #[test]
    fn dividends_in_pence_are_summed_in_pounds() {
        // BARC.L paid 5.6p and 5.9p: 11.5p, i.e. 0.115 pounds.
        let response = chart(Some("GBp"), &[443.65], &[5.6000004, 5.9], json!({}));
        let sum = dividend_sum(&response, &unit_of(&response, "BARC.L")).expect("dividends");
        assert!((sum - 0.115).abs() < 1e-6, "{sum}");
    }

    #[test]
    fn dividends_in_the_quote_currency_are_summed_as_they_are() {
        let response = chart(
            Some("GBP"),
            &[74.12],
            &[0.407582, 0.342574, 0.683298, 0.406941],
            json!({}),
        );
        let sum = dividend_sum(&response, &unit_of(&response, "VWRL.L")).expect("dividends");
        assert!((sum - 1.840395).abs() < 1e-9, "{sum}");
    }

    #[test]
    fn a_year_without_dividends_sums_to_a_positive_zero() {
        for (currency, ticker) in [("USD", "CSPX.L"), ("GBp", "BARC.L")] {
            let response = chart(Some(currency), &[832.99], &[], json!({}));
            let sum = dividend_sum(&response, &unit_of(&response, ticker)).expect("a sum");
            // Not -0.0: that is stored as "-0.00".
            assert_eq!(sum.to_bits(), 0.0_f64.to_bits(), "{ticker}");
        }
    }

    #[test]
    fn a_response_without_a_result_has_no_dividend_sum() {
        let empty = YResponse::from_json(json!({ "chart": { "result": null, "error": null } }))
            .expect("a response without a result");
        assert_eq!(dividend_sum(&empty, &unit("USD", "CSPX.L")), None);
    }

    // ---- storing a quote ---------------------------------------------------------------

    fn quotes_db() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch(
            r#"
            CREATE TABLE stock_data (
                id TEXT PRIMARY KEY, ticker TEXT NOT NULL UNIQUE, original_price TEXT NOT NULL,
                currency TEXT NOT NULL DEFAULT 'USD', price_date INTEGER NOT NULL,
                fetched_at INTEGER NOT NULL DEFAULT 0, previous_close TEXT, quote_currency TEXT,
                fifty_two_week_high TEXT, fifty_two_week_low TEXT, metadata_fetched_at INTEGER
            );
            CREATE TABLE dividend_data (
                id TEXT PRIMARY KEY, ticker TEXT NOT NULL UNIQUE, yearly_dividend_sum TEXT NOT NULL,
                currency TEXT NOT NULL, last_fetched_at INTEGER NOT NULL
            );
            "#,
        )
        .expect("schema");
        conn
    }

    fn quote(price: f64, previous_close: Option<f64>, currency: Option<&str>) -> ChartQuote {
        ChartQuote {
            price,
            previous_close,
            currency: currency.map(str::to_string),
            market_time: None,
        }
    }

    /// `(price, currency, previous close, quote currency)` of a ticker's stored row.
    type Row = (String, String, Option<String>, Option<String>);

    fn row(conn: &rusqlite::Connection, ticker: &str) -> Row {
        conn.query_row(
            "SELECT original_price, currency, previous_close, quote_currency
             FROM stock_data WHERE ticker = ?1",
            [ticker],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .expect("a stored quote")
    }

    fn dates(conn: &rusqlite::Connection, ticker: &str) -> (i64, i64) {
        conn.query_row(
            "SELECT price_date, fetched_at FROM stock_data WHERE ticker = ?1",
            [ticker],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .expect("a stored quote")
    }

    #[test]
    fn the_price_is_dated_by_the_market_and_the_fetch_by_now() {
        let conn = quotes_db();
        store(&conn, "AAPL", &quote(101.0, Some(100.0), Some("USD")));
        assert_eq!(dates(&conn, "AAPL"), (1_790_000_000, 1_790_000_000));
        let mut timed = quote(102.0, Some(101.0), Some("USD"));
        timed.market_time = Some(1_789_950_000);
        store(&conn, "AAPL", &timed);
        assert_eq!(dates(&conn, "AAPL"), (1_789_950_000, 1_790_000_000));
    }

    #[test]
    fn a_market_time_ahead_of_the_clock_is_held_at_now() {
        let conn = quotes_db();
        let mut early = quote(101.0, Some(100.0), Some("USD"));
        early.market_time = Some(1_790_000_600);
        store(&conn, "AAPL", &early);
        assert_eq!(dates(&conn, "AAPL"), (1_790_000_000, 1_790_000_000));
    }

    #[test]
    fn a_crypto_quote_in_another_currency_is_not_stored() {
        assert_eq!(crypto_quote_to_store(&quote(1.0, None, Some("EUR"))), None);
        assert_eq!(
            crypto_quote_to_store(&quote(80000.5, None, Some("usd"))).as_deref(),
            Some("80000.5")
        );
        assert_eq!(crypto_quote_to_store(&quote(1.0, None, None)), None);
    }

    fn store(conn: &rusqlite::Connection, ticker: &str, quote: &ChartQuote) -> StoredQuote {
        store_stock_quote(conn, ticker, quote, 1_790_000_000).expect("stored")
    }

    fn text(value: &str) -> Option<String> {
        Some(value.to_string())
    }

    #[test]
    fn a_pence_quote_is_stored_in_pounds_beside_the_raw_code() {
        let conn = quotes_db();
        let stored = store(&conn, "BARC.L", &quote(443.65, Some(438.95), Some("GBp")));

        assert_eq!(
            stored,
            StoredQuote {
                price: 4.4365,
                currency: "GBP".to_string(),
                unit_changed: true
            }
        );
        assert_eq!(
            row(&conn, "BARC.L"),
            (
                "4.4365".to_string(),
                "GBP".to_string(),
                text("4.3895"),
                text("GBp")
            )
        );
    }

    #[test]
    fn a_dollar_etf_listed_in_london_is_stored_in_dollars() {
        let conn = quotes_db();
        let stored = store(&conn, "CSPX.L", &quote(832.99, Some(822.67), Some("USD")));

        assert_eq!((stored.price, stored.currency.as_str()), (832.99, "USD"));
        assert!(stored.unit_changed, "earlier versions stored it as GBP");
        assert_eq!(
            row(&conn, "CSPX.L"),
            (
                "832.99".to_string(),
                "USD".to_string(),
                text("822.67"),
                text("USD")
            )
        );
    }

    #[test]
    fn a_quote_the_suffix_guessed_right_needs_no_repair() {
        let conn = quotes_db();
        for (ticker, code) in [
            ("VUSA.L", "GBP"),
            ("SXR8.DE", "EUR"),
            ("CEZ.PR", "CZK"),
            ("AAPL", "USD"),
        ] {
            let stored = store(&conn, ticker, &quote(100.0, Some(99.0), Some(code)));
            assert!(!stored.unit_changed, "{ticker}");
            assert_eq!(row(&conn, ticker).3.as_deref(), Some(code), "{ticker}");
        }
    }

    #[test]
    fn an_unchanged_unit_is_reported_once() {
        let conn = quotes_db();
        assert!(store(&conn, "BARC.L", &quote(443.65, None, Some("GBp"))).unit_changed);
        assert!(!store(&conn, "BARC.L", &quote(450.0, None, Some("GBp"))).unit_changed);
        // Yahoo naming the same unit another way is no change either.
        assert!(!store(&conn, "BARC.L", &quote(451.0, None, Some("GBX"))).unit_changed);
        assert_eq!(row(&conn, "BARC.L").3.as_deref(), Some("GBX"));
        assert_eq!(row(&conn, "BARC.L").0, "4.51");
    }

    #[test]
    fn a_ticker_stored_before_the_code_was_recorded_is_compared_with_the_suffix_guess() {
        let conn = quotes_db();
        // A row as the earlier version wrote it: the guess, no code.
        conn.execute(
            "INSERT INTO stock_data (id, ticker, original_price, currency, price_date)
             VALUES ('a', 'CSPX.L', '832.99', 'GBP', 1), ('b', 'VUSA.L', '74.12', 'GBP', 1)",
            [],
        )
        .expect("old rows");

        assert!(store(&conn, "CSPX.L", &quote(833.0, None, Some("USD"))).unit_changed);
        assert!(!store(&conn, "VUSA.L", &quote(74.5, None, Some("GBP"))).unit_changed);
    }

    #[test]
    fn a_change_of_unit_after_the_code_was_recorded_is_reported() {
        let conn = quotes_db();
        store(&conn, "CSPX.L", &quote(832.99, None, Some("USD")));
        assert!(store(&conn, "CSPX.L", &quote(650.0, None, Some("GBP"))).unit_changed);
        assert_eq!(row(&conn, "CSPX.L").1, "GBP");
    }

    #[test]
    fn a_response_without_a_currency_keeps_the_recorded_unit() {
        let conn = quotes_db();
        store(&conn, "BARC.L", &quote(443.65, Some(438.95), Some("GBp")));

        // One thin answer must not turn the pence quote into pounds.
        let stored = store(&conn, "BARC.L", &quote(450.0, Some(444.0), None));
        assert_eq!((stored.price, stored.currency.as_str()), (4.5, "GBP"));
        assert!(!stored.unit_changed);
        assert_eq!(
            row(&conn, "BARC.L"),
            (
                "4.50".to_string(),
                "GBP".to_string(),
                text("4.44"),
                text("GBp")
            )
        );
    }

    #[test]
    fn a_response_without_a_currency_for_a_ticker_never_recorded_keeps_the_old_guess() {
        let conn = quotes_db();
        let stored = store(&conn, "CSPX.L", &quote(832.99, None, None));
        assert_eq!((stored.price, stored.currency.as_str()), (832.99, "GBP"));
        assert!(!stored.unit_changed, "nothing learned, nothing to repair");
        assert_eq!(row(&conn, "CSPX.L").3, None, "no code is made up");
    }

    #[test]
    fn a_holding_on_a_suffix_added_since_0_9_is_flagged_for_repair_once() {
        let conn = quotes_db();
        // 0.9.0 stored a Warsaw listing as USD; the first refresh learns it is zloty.
        let first = store(&conn, "CDR.WA", &quote(112.4, None, Some("PLN")));
        assert_eq!((first.price, first.currency.as_str()), (112.4, "PLN"));
        assert!(first.unit_changed, "its history is labelled USD");
        assert_eq!(row(&conn, "CDR.WA").3.as_deref(), Some("PLN"));

        let second = store(&conn, "CDR.WA", &quote(113.0, None, Some("PLN")));
        assert!(!second.unit_changed, "the code is recorded now");
    }

    fn seed_old_unit_data(conn: &rusqlite::Connection) {
        conn.execute(
            "INSERT INTO stock_data (id, ticker, original_price, currency, price_date,
                                     previous_close, fifty_two_week_high, fifty_two_week_low,
                                     metadata_fetched_at)
             VALUES ('a', 'BARC.L', '443.65', 'GBP', 1, '438.95', '538.30', '353.55', 1790000000)",
            [],
        )
        .expect("a quote of the earlier version");
        conn.execute(
            "INSERT INTO dividend_data (id, ticker, yearly_dividend_sum, currency, last_fetched_at)
             VALUES ('d', 'BARC.L', '11.50', 'GBP', 1790000000)",
            [],
        )
        .expect("its dividends");
    }

    #[test]
    fn a_changed_unit_drops_what_was_stored_in_the_old_one() {
        let conn = quotes_db();
        seed_old_unit_data(&conn);

        // The response has no previous close: the old one (pence) must not survive as pounds.
        let stored = store(&conn, "BARC.L", &quote(443.65, None, Some("GBp")));
        assert!(stored.unit_changed);

        let (previous_close, high, low, metadata_at): (
            Option<String>,
            Option<String>,
            Option<String>,
            Option<i64>,
        ) = conn
            .query_row(
                "SELECT previous_close, fifty_two_week_high, fifty_two_week_low, metadata_fetched_at
                 FROM stock_data WHERE ticker = 'BARC.L'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .expect("row");
        assert_eq!(
            (previous_close, high, low, metadata_at),
            (None, None, None, None),
            "the figures quoted in pence are gone and the company data is due again"
        );
        let dividends_fetched_at: i64 = conn
            .query_row(
                "SELECT last_fetched_at FROM dividend_data WHERE ticker = 'BARC.L'",
                [],
                |r| r.get(0),
            )
            .expect("dividends");
        assert_eq!(
            dividends_fetched_at, 0,
            "the cached dividends are due again"
        );
    }

    #[test]
    fn an_unchanged_unit_keeps_what_is_stored() {
        let conn = quotes_db();
        seed_old_unit_data(&conn);
        store(&conn, "BARC.L", &quote(443.65, Some(438.95), Some("GBp")));
        // Make the stored company data and dividends the ones of the new unit.
        conn.execute(
            "UPDATE stock_data SET fifty_two_week_high = '5.383', fifty_two_week_low = '3.5355',
                                   metadata_fetched_at = 1790000000",
            [],
        )
        .expect("company data in pounds");
        conn.execute("UPDATE dividend_data SET last_fetched_at = 1790000000", [])
            .expect("dividends in pounds");

        // The next refresh finds no previous close, as thin answers do: the stored one stays.
        let stored = store(&conn, "BARC.L", &quote(450.0, None, Some("GBp")));
        assert!(!stored.unit_changed);

        let (previous_close, high, metadata_at): (Option<String>, Option<String>, Option<i64>) =
            conn.query_row(
                "SELECT previous_close, fifty_two_week_high, metadata_fetched_at
                 FROM stock_data WHERE ticker = 'BARC.L'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("row");
        assert_eq!(previous_close.as_deref(), Some("4.3895"));
        assert_eq!(high.as_deref(), Some("5.383"));
        assert_eq!(metadata_at, Some(1_790_000_000));
        let dividends_fetched_at: i64 = conn
            .query_row(
                "SELECT last_fetched_at FROM dividend_data WHERE ticker = 'BARC.L'",
                [],
                |r| r.get(0),
            )
            .expect("dividends");
        assert_eq!(dividends_fetched_at, 1_790_000_000);
    }

    #[test]
    fn the_refresh_result_keeps_its_wire_shape() {
        let result = StockPriceRefreshResult {
            updated: vec![],
            remaining_tickers: vec![],
            rate_limit_hit: false,
            unit_changed: vec!["BARC.L".to_string()],
            new_splits: vec!["AAPL".to_string()],
        };
        let json = serde_json::to_value(&result).expect("serialize");
        let mut keys: Vec<&str> = json
            .as_object()
            .expect("object")
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(keys, vec!["rate_limit_hit", "remaining_tickers", "updated"]);
    }

    #[test]
    fn price_figures_are_stored_in_the_unit_of_the_price() {
        let dollars = unit("USD", "AAPL");
        assert_eq!(fmt_price(&dollars, Some(538.3)).as_deref(), Some("538.30"));
        assert_eq!(fmt_price(&dollars, None), None);
        assert_eq!(fmt_price(&dollars, Some(f64::NAN)), None);
        assert_eq!(fmt_price(&dollars, Some(f64::INFINITY)), None);

        // The 52-week range of BARC.L is quoted in pence like its price.
        let pence = unit("GBp", "BARC.L");
        assert_eq!(fmt_price(&pence, Some(538.3)).as_deref(), Some("5.383"));
        assert_eq!(fmt_price(&pence, Some(353.55)).as_deref(), Some("3.5355"));
        assert_eq!(
            fmt_price(&unit("ZAc", "NPN.JO"), Some(130635.0)).as_deref(),
            Some("1306.35")
        );
    }
    #[test]
    fn strict_history_fails_after_a_partial_symbol_success() {
        let mut results = HashMap::new();
        collect_historical_symbol(
            &mut results,
            "AAPL",
            Ok(vec![HistoricalPrice {
                timestamp: 1700000000,
                price: 100.0,
                currency: "USD".into(),
            }]),
            true,
        )
        .unwrap();
        assert!(collect_historical_symbol(
            &mut results,
            "MSFT",
            Err(AppError::ExternalApi("offline".into())),
            true
        )
        .is_err());
        assert!(collect_historical_symbol(
            &mut results,
            "MSFT",
            Err(AppError::ExternalApi("offline".into())),
            false
        )
        .is_ok());
        assert_eq!(results.len(), 1);
    }

    #[test]
    fn strict_yahoo_history_rejects_missing_payload_and_provider_errors() {
        let mut missing = chart(Some("USD"), &[100.0], &[], json!({}));
        missing.chart.result = Some(vec![]);
        assert!(historical_stock_points(&missing, "AAPL", true).is_err());
        let provider = YResponse::from_json(json!({"chart":{"result":null,"error":{"code":"Not Found","description":"Unknown symbol"}}})).unwrap();
        assert!(historical_stock_points(&provider, "AAPL", true).is_err());
        let mut payload =
            serde_json::to_value(chart(Some("USD"), &[100.0], &[], json!({}))).unwrap();
        payload["chart"]["result"][0]["meta"]
            .as_object_mut()
            .unwrap()
            .remove("tradingPeriods");
        payload["chart"]["result"][0]["indicators"]["quote"] = json!([]);
        let missing_quotes = YResponse::from_json(payload).unwrap();
        assert!(historical_stock_points(&missing_quotes, "AAPL", true).is_err());
    }

    #[test]
    fn strict_history_accepts_explicit_empty_arrays_and_sparse_trading_days() {
        let empty = chart(Some("USD"), &[], &[], json!({}));
        assert!(historical_stock_points(&empty, "AAPL", true)
            .unwrap()
            .is_empty());
        let mut sparse = chart(Some("USD"), &[100.0, 101.0], &[], json!({}));
        sparse.chart.result.as_mut().unwrap()[0]
            .timestamp
            .as_mut()
            .unwrap()[1] += 3 * 86400;
        assert_eq!(
            historical_stock_points(&sparse, "AAPL", true)
                .unwrap()
                .len(),
            2
        );
        // A weekend or holiday window has no trading day: Yahoo omits the timestamps and
        // returns an empty quote object, or lists the days with null closes.
        let mut payload =
            serde_json::to_value(chart(Some("USD"), &[100.0], &[], json!({}))).unwrap();
        payload["chart"]["result"][0]
            .as_object_mut()
            .unwrap()
            .remove("timestamp");
        payload["chart"]["result"][0]["meta"]
            .as_object_mut()
            .unwrap()
            .remove("tradingPeriods");
        payload["chart"]["result"][0]["indicators"]["quote"] = json!([{}]);
        let no_trading_day = YResponse::from_json(payload).unwrap();
        assert!(historical_stock_points(&no_trading_day, "AAPL", true)
            .unwrap()
            .is_empty());
        let mut payload =
            serde_json::to_value(chart(Some("USD"), &[100.0, 101.0], &[], json!({}))).unwrap();
        let block = &mut payload["chart"]["result"][0];
        block.as_object_mut().unwrap().remove("events");
        block["meta"]
            .as_object_mut()
            .unwrap()
            .remove("tradingPeriods");
        block["indicators"] = json!({ "quote": [{
            "open": [null, null], "high": [null, null], "low": [null, null],
            "close": [null, null], "volume": [null, null],
        }] });
        let null_closes = YResponse::from_json(payload).unwrap();
        assert!(historical_stock_points(&null_closes, "AAPL", true)
            .unwrap()
            .is_empty());
    }

    // ---- splits in a chart response (spec D2) ------------------------------------------

    fn day(year: i32, month: u32, day: u32) -> i64 {
        chrono::NaiveDate::from_ymd_opt(year, month, day)
            .expect("a date")
            .and_hms_opt(0, 0, 0)
            .expect("midnight")
            .and_utc()
            .timestamp()
    }

    /// The AAPL fixture as JSON, for tests that change one field of it.
    fn aapl_split_payload() -> serde_json::Value {
        serde_json::from_str(include_str!("fixtures/yahoo_chart_aapl_split.json"))
            .expect("the fixture is JSON")
    }

    /// The AAPL fixture with its one split event replaced by `split`.
    fn with_split(split: serde_json::Value) -> YResponse {
        let mut payload = aapl_split_payload();
        payload["chart"]["result"][0]["events"]["splits"] = json!({ "1598880600": split });
        YResponse::from_json(payload).expect("a valid chart response")
    }

    #[test]
    fn chart_splits_reads_the_events_block() {
        let response: YResponse =
            serde_json::from_str(include_str!("fixtures/yahoo_chart_aapl_split.json"))
                .expect("the fixture is a chart response");
        let splits = chart_splits(&response);
        assert_eq!(
            splits,
            vec![DetectedSplit {
                effective_day: day(2020, 8, 31),
                numerator: 4,
                denominator: 1,
            }]
        );
    }

    #[test]
    fn chart_splits_reads_a_reverse_split() {
        let response = with_split(json!({
            "date": 1598880600, "numerator": 1, "denominator": 10, "splitRatio": "1:10"
        }));
        assert_eq!(
            chart_splits(&response),
            vec![DetectedSplit {
                effective_day: day(2020, 8, 31),
                numerator: 1,
                denominator: 10,
            }]
        );
    }

    #[test]
    fn chart_splits_drops_a_disagreeing_ratio_text() {
        for ratio in ["1:4", "4", "four:one", ""] {
            let response = with_split(json!({
                "date": 1598880600, "numerator": 4, "denominator": 1, "splitRatio": ratio
            }));
            assert_eq!(chart_splits(&response), vec![], "{ratio:?}");
        }
    }

    #[test]
    fn chart_splits_drops_non_integer_parts() {
        for (numerator, denominator) in [(1.5, 1.0), (4.0, 0.0), (-4.0, 1.0)] {
            let response = with_split(json!({
                "date": 1598880600, "numerator": numerator, "denominator": denominator,
                "splitRatio": format!("{numerator}:{denominator}")
            }));
            assert_eq!(chart_splits(&response), vec![], "{numerator}:{denominator}");
        }
    }

    #[test]
    fn chart_splits_date_a_split_by_the_exchanges_calendar_day() {
        // An ASX session opens at 10:00 AEDT, 23:00 UTC of the day before.
        let mut payload = aapl_split_payload();
        payload["chart"]["result"][0]["meta"]["gmtoffset"] = json!(39_600);
        let opening = day(2020, 8, 31) - 3_600;
        payload["chart"]["result"][0]["events"]["splits"] = json!({ opening.to_string(): {
            "date": opening, "numerator": 2, "denominator": 1, "splitRatio": "2:1"
        } });
        let response = YResponse::from_json(payload).expect("a valid chart response");
        assert_eq!(chart_splits(&response)[0].effective_day, day(2020, 8, 31));
    }

    #[test]
    fn chart_splits_of_a_response_without_events_or_result_is_empty() {
        assert_eq!(
            chart_splits(&chart(Some("USD"), &[100.0], &[0.5], json!({}))),
            vec![]
        );
        let empty = YResponse::from_json(json!({ "chart": { "result": null, "error": null } }))
            .expect("a response without a result");
        assert_eq!(chart_splits(&empty), vec![]);
    }

    #[test]
    fn the_split_check_runs_for_a_ticker_never_checked_or_checked_over_a_day_ago() {
        let now = 1_790_000_000;
        assert!(split_check_due(None, now));
        assert!(split_check_due(Some(now - 86_401), now));
        assert!(!split_check_due(Some(now - 86_400), now));
        assert!(!split_check_due(Some(now - 60), now));
    }

    #[test]
    fn series_carries_prices_and_splits() {
        let response = YResponse::from_json(aapl_split_payload()).expect("the fixture");
        for strict in [false, true] {
            let series = historical_stock_series(&response, "AAPL", strict).expect("a series");
            assert_eq!(series.prices.len(), 4);
            assert_eq!(series.prices[1].price, 129.04);
            assert_eq!(series.prices[1].currency, "USD");
            assert_eq!(series.splits.len(), 1);
        }
    }

    #[tokio::test]
    async fn strict_history_empty_inputs_need_no_network_or_valid_boundaries() {
        assert!(
            get_historical_stock_prices_yahoo_strict(&[], i64::MAX, i64::MIN)
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn a_blank_crypto_search_sends_nothing_and_finds_nothing() {
        for query in ["", "   ", "\t\n"] {
            assert!(search_crypto(query).await.unwrap().is_empty());
        }
    }
}
