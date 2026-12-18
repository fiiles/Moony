//! Stock Monitor (watchlist) models — spec 2026-08-17-stock-monitor-design
//!
//! Money values (targets, prices) are TEXT strings per ADR 0001. A watch has a buy and a sell
//! target (spec 2026-12-18-watch-buy-sell-targets-design); see [`resolve_targets`] for how they
//! are stored.

use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use specta::Type;

/// A followed stock (row in watched_stocks)
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct WatchedStock {
    pub id: String,
    pub ticker: String,
    /// The buy target: waits for the price to fall to it (current units, TEXT money).
    #[serde(rename = "buyTargetPrice")]
    pub buy_target_price: Option<String>,
    /// The sell target: waits for the price to rise to it (current units, TEXT money).
    #[serde(rename = "sellTargetPrice")]
    pub sell_target_price: Option<String>,
    pub notes: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

/// Overview-table row: watchlist entry enriched from the stock_data cache
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct WatchedStockRow {
    pub id: String,
    pub ticker: String,
    /// The buy target: waits for the price to fall to it (current units, TEXT money).
    #[serde(rename = "buyTargetPrice")]
    pub buy_target_price: Option<String>,
    /// The sell target: waits for the price to rise to it (current units, TEXT money).
    #[serde(rename = "sellTargetPrice")]
    pub sell_target_price: Option<String>,
    pub notes: String,
    #[serde(rename = "shortName")]
    pub short_name: Option<String>,
    #[serde(rename = "longName")]
    pub long_name: Option<String>,
    pub currency: Option<String>,
    #[serde(rename = "currentPrice")]
    pub current_price: Option<String>,
    #[serde(rename = "previousClose")]
    pub previous_close: Option<String>,
    #[serde(rename = "fiftyTwoWeekLow")]
    pub fifty_two_week_low: Option<String>,
    #[serde(rename = "fiftyTwoWeekHigh")]
    pub fifty_two_week_high: Option<String>,
    pub exchange: Option<String>,
    #[serde(rename = "priceFetchedAt")]
    pub price_fetched_at: Option<i64>,
    /// When the market set `current_price` (unix seconds); the fetch time for a quote stored
    /// before the market time was kept; None without a cached quote.
    #[serde(rename = "priceDate")]
    pub price_date: Option<i64>,
    #[serde(rename = "heldInvestmentId")]
    pub held_investment_id: Option<String>,
    #[serde(rename = "isHeld")]
    pub is_held: bool,
    /// When the stock was added to the watchlist (unix seconds).
    #[serde(rename = "followedAt")]
    pub followed_at: i64,
}

/// Detail for any ticker — works for un-followed tickers too (followed=false,
/// notes empty, no targets). All stock_data fields are None when the cache
/// has no row yet (e.g. offline right after a search).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StockMonitorDetail {
    pub ticker: String,
    pub followed: bool,
    /// The buy target: waits for the price to fall to it (current units, TEXT money).
    #[serde(rename = "buyTargetPrice")]
    pub buy_target_price: Option<String>,
    /// The sell target: waits for the price to rise to it (current units, TEXT money).
    #[serde(rename = "sellTargetPrice")]
    pub sell_target_price: Option<String>,
    pub notes: String,
    #[serde(rename = "shortName")]
    pub short_name: Option<String>,
    #[serde(rename = "longName")]
    pub long_name: Option<String>,
    pub currency: Option<String>,
    #[serde(rename = "currentPrice")]
    pub current_price: Option<String>,
    #[serde(rename = "previousClose")]
    pub previous_close: Option<String>,
    #[serde(rename = "fiftyTwoWeekLow")]
    pub fifty_two_week_low: Option<String>,
    #[serde(rename = "fiftyTwoWeekHigh")]
    pub fifty_two_week_high: Option<String>,
    #[serde(rename = "marketCap")]
    pub market_cap: Option<String>,
    #[serde(rename = "peRatio")]
    pub pe_ratio: Option<String>,
    /// Raw Yahoo fraction (0.0044 = 0.44 %); multiply by 100 for display.
    #[serde(rename = "trailingDividendYield")]
    pub trailing_dividend_yield: Option<String>,
    pub exchange: Option<String>,
    #[serde(rename = "priceFetchedAt")]
    pub price_fetched_at: Option<i64>,
    /// When the market set `current_price` (unix seconds); the fetch time for a quote stored
    /// before the market time was kept; None without a cached quote.
    #[serde(rename = "priceDate")]
    pub price_date: Option<i64>,
    #[serde(rename = "heldInvestmentId")]
    pub held_investment_id: Option<String>,
    #[serde(rename = "isHeld")]
    pub is_held: bool,
    /// When the stock was added to the watchlist (unix seconds); None when not followed.
    #[serde(rename = "followedAt")]
    pub followed_at: Option<i64>,
}

/// Chart data point (transient, never persisted — f64 like HistoricalPrice)
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StockPricePoint {
    pub timestamp: i64,
    pub price: f64,
    pub currency: String,
}

/// Insert payload for following a stock
#[derive(Debug, Clone, Deserialize, Type)]
pub struct InsertWatchedStock {
    pub ticker: String,
}

impl InsertWatchedStock {
    /// Ticker: 1–20 chars, ASCII alphanumeric plus Yahoo suffix chars . - ^ =
    pub fn validate(&self) -> Result<()> {
        let t = self.ticker.trim();
        if t.is_empty()
            || t.len() > 20
            || !t
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '^' | '='))
            || !t.chars().any(|c| c.is_ascii_alphanumeric())
        {
            return Err(AppError::Validation("validation.tickerInvalid".to_string()));
        }
        Ok(())
    }
}

/// Target price: when present, must be a plain positive decimal string
/// (digits with at most one '.'), matching the money-as-TEXT convention —
/// no scientific notation, signs, or other f64-parseable exotica.
pub fn validate_target_price(target: &Option<String>) -> Result<()> {
    if let Some(t) = target {
        let t = t.trim();
        let plain_decimal = !t.is_empty()
            && t.chars().all(|c| c.is_ascii_digit() || c == '.')
            && t.chars().filter(|&c| c == '.').count() <= 1
            && t.chars().any(|c| c.is_ascii_digit());
        let positive = t
            .parse::<f64>()
            .map(|v| v > 0.0 && v.is_finite())
            .unwrap_or(false);
        if !plain_decimal || !positive {
            return Err(AppError::Validation(
                "validation.targetPricePositive".to_string(),
            ));
        }
    }
    Ok(())
}

/// Target waiting for the price to fall to it.
pub const TARGET_BELOW: &str = "below";
/// Target waiting for the price to rise to it.
pub const TARGET_ABOVE: &str = "above";

/// Both targets of a watch: each a plain positive decimal, and the buy target below the sell
/// target when both are set.
pub fn validate_targets(buy: &Option<String>, sell: &Option<String>) -> Result<()> {
    validate_target_price(buy)?;
    validate_target_price(sell)?;
    if let (Some(buy), Some(sell)) = (buy, sell) {
        let (buy, sell): (f64, f64) = (
            buy.trim().parse().unwrap_or(0.0),
            sell.trim().parse().unwrap_or(0.0),
        );
        if buy >= sell {
            return Err(AppError::Validation(
                "validation.buyTargetNotBelowSell".to_string(),
            ));
        }
    }
    Ok(())
}

/// The buy and sell target a stored watch row means (spec 2026-12-18 §2). The primary target
/// (`target_price` with `target_direction`) is the buy target when it waits `below`, else the
/// sell target (no direction keeps the meaning of the earliest versions, `above`). The second
/// target is the sell target, and counts only next to a primary that is not a sell target: an
/// older device that rewrote the buy target it saw into a sell target wins over it, and one that
/// cleared the buy target it saw leaves the sell target it never saw.
pub fn resolve_targets(
    primary: Option<&str>,
    direction: Option<&str>,
    second: Option<&str>,
) -> (Option<String>, Option<String>) {
    let primary = primary.map(str::to_string);
    let second = second.map(str::to_string);
    match (primary, direction) {
        (Some(buy), Some(TARGET_BELOW)) => (Some(buy), second),
        (Some(sell), _) => (None, Some(sell)),
        (None, _) => (None, second),
    }
}

/// The stored form of a buy and a sell target: `(target_price, target_direction,
/// second_target_price)`. The buy target is the primary one whenever it is set.
pub fn store_targets(
    buy: Option<String>,
    sell: Option<String>,
) -> (Option<String>, Option<&'static str>, Option<String>) {
    match (buy, sell) {
        (Some(buy), sell) => (Some(buy), Some(TARGET_BELOW), sell),
        (None, Some(sell)) => (Some(sell), Some(TARGET_ABOVE), None),
        (None, None) => (None, None, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn some(v: &str) -> Option<String> {
        Some(v.to_string())
    }

    #[test]
    fn stored_targets_read_back_as_buy_and_sell() {
        for (buy, sell) in [
            (some("150"), some("230")),
            (some("150"), None),
            (None, some("230")),
            (None, None),
        ] {
            let (primary, direction, second) = store_targets(buy.clone(), sell.clone());
            assert_eq!(
                resolve_targets(primary.as_deref(), direction, second.as_deref()),
                (buy, sell)
            );
        }
    }

    #[test]
    fn rows_written_by_older_versions_resolve() {
        // A target without a direction keeps the earliest meaning: a sell target.
        assert_eq!(resolve_targets(Some("80"), None, None), (None, some("80")));
        assert_eq!(
            resolve_targets(Some("80"), Some("below"), None),
            (some("80"), None)
        );
        // An older device rewrote the buy target into a sell target: the second one is ignored.
        assert_eq!(
            resolve_targets(Some("240"), Some("above"), Some("230")),
            (None, some("240"))
        );
        // An older device cleared the buy target it saw: the sell target stays.
        assert_eq!(
            resolve_targets(None, None, Some("230")),
            (None, some("230"))
        );
    }

    #[test]
    fn the_buy_target_must_be_below_the_sell_target() {
        assert!(validate_targets(&some("150"), &some("230")).is_ok());
        assert!(validate_targets(&some("150"), &None).is_ok());
        assert!(validate_targets(&None, &some("230")).is_ok());
        for (buy, sell) in [("230", "230"), ("240", "230")] {
            let err = validate_targets(&some(buy), &some(sell)).unwrap_err();
            assert!(
                matches!(err, AppError::Validation(m) if m == "validation.buyTargetNotBelowSell")
            );
        }
        assert!(validate_targets(&some("-1"), &None).is_err());
        assert!(validate_targets(&None, &some("abc")).is_err());
    }

    fn insert(ticker: &str) -> InsertWatchedStock {
        InsertWatchedStock {
            ticker: ticker.to_string(),
        }
    }

    #[test]
    fn valid_tickers_pass() {
        for t in [
            "AAPL",
            "BMW.DE",
            "bmw.de",
            "^GSPC",
            "BRK-B",
            "EURUSD=X",
            " AAPL ",
            "ABCDEFGHIJKLMNOPQRST",
        ] {
            assert!(insert(t).validate().is_ok(), "expected {t} to be valid");
        }
    }

    #[test]
    fn invalid_tickers_fail() {
        for t in [
            "",
            "   ",
            "AA PL",
            "AAPL;DROP",
            "ABCDEFGHIJKLMNOPQRSTU",
            "AAPL/US",
            "..",
            "^",
            "=",
            "ÄKTIE",
        ] {
            assert!(insert(t).validate().is_err(), "expected {t} to be invalid");
        }
    }

    #[test]
    fn target_price_validation() {
        assert!(validate_target_price(&None).is_ok());
        assert!(validate_target_price(&Some("250.50".to_string())).is_ok());
        assert!(validate_target_price(&Some(" 10 ".to_string())).is_ok());
        // "10." parses as 10.0 and matches the plain-decimal grammar — documented Ok case.
        assert!(validate_target_price(&Some("10.".to_string())).is_ok());
        assert!(validate_target_price(&Some("0".to_string())).is_err());
        assert!(validate_target_price(&Some("-5".to_string())).is_err());
        assert!(validate_target_price(&Some("+5".to_string())).is_err());
        assert!(validate_target_price(&Some("abc".to_string())).is_err());
        assert!(validate_target_price(&Some("inf".to_string())).is_err());
        assert!(validate_target_price(&Some("NaN".to_string())).is_err());
        assert!(validate_target_price(&Some("2.5e2".to_string())).is_err());
        assert!(validate_target_price(&Some("1.2.3".to_string())).is_err());
    }
}
