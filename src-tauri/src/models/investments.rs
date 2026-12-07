//! Stock investment models

use serde::{Deserialize, Serialize};
use specta::Type;

use super::fx::ConversionQuality;
use super::stock_tags::StockTag;

/// Stock investment holding
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StockInvestment {
    pub id: String,
    pub ticker: String,
    #[serde(rename = "companyName")]
    pub company_name: String,
    pub quantity: String,
    #[serde(rename = "averagePrice")]
    pub average_price: String,
    /// Currency of the average price (determined by first transaction)
    #[serde(rename = "averagePriceCurrency")]
    pub currency: String,
}

/// A stock position: its native facts plus its figures in the response's report currency.
/// Converted amounts are decimal TEXT at the report currency's minor unit and `null` when they
/// cannot be converted (the currency is then in the response's `fxQuality`).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct EnrichedStockInvestment {
    pub id: String,
    pub ticker: String,
    #[serde(rename = "companyName")]
    pub company_name: String,
    pub quantity: String,
    /// Native weighted average cost (currency `averagePriceCurrency`).
    #[serde(rename = "averagePrice")]
    pub average_price: String,
    /// Currency of the average price (determined by first transaction)
    #[serde(rename = "averagePriceCurrency")]
    pub average_price_currency: String,
    /// Current price in its own currency, "0" when unpriced (see `price`).
    #[serde(rename = "originalPrice")]
    pub original_price: String,
    /// Currency of the current price (e.g., USD, EUR)
    #[serde(rename = "currency")]
    pub currency: String,
    #[serde(rename = "fetchedAt")]
    pub fetched_at: Option<i64>,
    #[serde(rename = "isManualPrice")]
    pub is_manual_price: bool,
    /// Yearly dividend per share in `dividendCurrency`, 0 without dividend data.
    #[serde(rename = "originalDividendYield")]
    pub original_dividend_yield: f64,
    /// Currency of the dividend per share; `null` without dividend data.
    #[serde(rename = "dividendCurrency")]
    pub dividend_currency: Option<String>,
    #[serde(rename = "isManualDividend")]
    pub is_manual_dividend: bool,
    /// Current price in its own currency; `null` when unpriced.
    #[serde(rename = "price")]
    pub price: Option<String>,
    #[serde(rename = "priceCurrency")]
    pub price_currency: Option<String>,
    #[serde(rename = "value")]
    pub value: Option<String>,
    #[serde(rename = "costBasis")]
    pub cost_basis: Option<String>,
    #[serde(rename = "unrealizedGain")]
    pub unrealized_gain: Option<String>,
    #[serde(rename = "unrealizedGainPercent")]
    pub unrealized_gain_percent: Option<f64>,
    /// Sell proceeds minus the released cost, plus `dividendsReceived`.
    #[serde(rename = "realizedGain")]
    pub realized_gain: Option<String>,
    /// Gross dividends received up to today, each at its ex-date's rate (part of
    /// `realizedGain`); `null` when payouts exist but none could be converted.
    #[serde(rename = "dividendsReceived")]
    pub dividends_received: Option<String>,
    /// Yearly dividend per share in `dividendCurrency`; `null` without dividend data.
    #[serde(rename = "dividendPerShare")]
    pub dividend_per_share: Option<String>,
    /// Yearly dividend of the whole position in the report currency.
    #[serde(rename = "yearlyDividend")]
    pub yearly_dividend: Option<String>,
}

/// Sums in the report currency over every known amount: `value`, `costBasis` and
/// `realizedGain` of the positions where they are known, `unrealizedGain` (and its percent) of
/// the positions whose value and cost are both known, `yearlyDividend` of the positions whose
/// value is known. A total is `null` when positions hold amounts for it but none of them
/// could be converted.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct PositionTotals {
    #[serde(rename = "value")]
    pub value: Option<String>,
    #[serde(rename = "costBasis")]
    pub cost_basis: Option<String>,
    #[serde(rename = "unrealizedGain")]
    pub unrealized_gain: Option<String>,
    /// `unrealizedGain` in percent of the cost of the same positions; 0 without a cost.
    #[serde(rename = "unrealizedGainPercent")]
    pub unrealized_gain_percent: f64,
    #[serde(rename = "realizedGain")]
    pub realized_gain: Option<String>,
    #[serde(rename = "yearlyDividend")]
    pub yearly_dividend: Option<String>,
}

/// Every stock position in `currency`, with what could not be converted.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StockPositions {
    #[serde(rename = "currency")]
    pub currency: String,
    #[serde(rename = "fxQuality")]
    pub fx_quality: ConversionQuality,
    #[serde(rename = "items")]
    pub items: Vec<EnrichedStockInvestment>,
    #[serde(rename = "totals")]
    pub totals: PositionTotals,
}

/// One stock position in `currency`; `fxQuality` covers this position only.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StockPosition {
    #[serde(rename = "currency")]
    pub currency: String,
    #[serde(rename = "fxQuality")]
    pub fx_quality: ConversionQuality,
    #[serde(rename = "investment")]
    pub investment: EnrichedStockInvestment,
}

/// A stock position with its transactions and tags (one IPC call for the detail page).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct InvestmentWithDetails {
    #[serde(rename = "currency")]
    pub currency: String,
    #[serde(rename = "fxQuality")]
    pub fx_quality: ConversionQuality,
    #[serde(rename = "investment")]
    pub investment: EnrichedStockInvestment,
    #[serde(rename = "transactions")]
    pub transactions: Vec<InvestmentTransaction>,
    #[serde(rename = "tags")]
    pub tags: Vec<StockTag>,
}

/// Data for creating stock investment. Quantity and average price are not
/// accepted: they derive from the transaction record (pass an initial
/// transaction on create).
#[derive(Debug, Clone, Deserialize, Type)]
pub struct InsertStockInvestment {
    pub ticker: String,
    #[serde(rename = "companyName")]
    pub company_name: String,
}

/// Investment transaction (buy/sell)
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct InvestmentTransaction {
    pub id: String,
    #[serde(rename = "investmentId")]
    pub investment_id: String,
    #[serde(rename = "type")]
    pub tx_type: String,
    pub ticker: String,
    #[serde(rename = "companyName")]
    pub company_name: String,
    pub quantity: String,
    #[serde(rename = "pricePerUnit")]
    pub price_per_unit: String,
    pub currency: String,
    #[serde(rename = "transactionDate")]
    pub transaction_date: i64,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    /// Trading fee in the transaction's currency; `None` when none was recorded.
    #[serde(rename = "fee")]
    pub fee: Option<String>,
}

/// Data for creating transaction
#[derive(Debug, Clone, Deserialize, Type)]
pub struct InsertInvestmentTransaction {
    #[serde(rename = "investmentId")]
    pub investment_id: Option<String>,
    #[serde(rename = "type")]
    pub tx_type: String,
    pub ticker: String,
    #[serde(rename = "companyName")]
    pub company_name: String,
    pub quantity: String,
    #[serde(rename = "pricePerUnit")]
    pub price_per_unit: String,
    pub currency: String,
    #[serde(rename = "transactionDate")]
    pub transaction_date: i64,
    /// Optional trading fee in `currency`; empty text means none.
    #[serde(default, rename = "fee")]
    pub fee: Option<String>,
}

/// Stock data cache (price + Yahoo Finance metadata)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StockData {
    pub id: String,
    pub ticker: String,
    #[serde(rename = "originalPrice")]
    pub original_price: String,
    pub currency: String,
    #[serde(rename = "priceDate")]
    pub price_date: i64,
    #[serde(rename = "fetchedAt")]
    pub fetched_at: i64,
    #[serde(rename = "previousClose")]
    pub previous_close: Option<String>,
    // Metadata fields
    #[serde(rename = "shortName")]
    pub short_name: Option<String>,
    #[serde(rename = "longName")]
    pub long_name: Option<String>,
    pub sector: Option<String>,
    pub industry: Option<String>,
    #[serde(rename = "peRatio")]
    pub pe_ratio: Option<String>,
    #[serde(rename = "forwardPe")]
    pub forward_pe: Option<String>,
    #[serde(rename = "marketCap")]
    pub market_cap: Option<String>,
    pub beta: Option<String>,
    #[serde(rename = "fiftyTwoWeekHigh")]
    pub fifty_two_week_high: Option<String>,
    #[serde(rename = "fiftyTwoWeekLow")]
    pub fifty_two_week_low: Option<String>,
    #[serde(rename = "trailingDividendRate")]
    pub trailing_dividend_rate: Option<String>,
    #[serde(rename = "trailingDividendYield")]
    pub trailing_dividend_yield: Option<String>,
    #[serde(rename = "exDividendDate")]
    pub ex_dividend_date: Option<i64>,
    pub description: Option<String>,
    pub exchange: Option<String>,
    #[serde(rename = "quoteType")]
    pub quote_type: Option<String>,
    #[serde(rename = "metadataFetchedAt")]
    pub metadata_fetched_at: Option<i64>,
}

/// User price override
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StockPriceOverride {
    pub id: String,
    pub ticker: String,
    pub price: String,
    pub currency: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

/// Dividend data
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DividendData {
    pub id: String,
    pub ticker: String,
    #[serde(rename = "yearlyDividendSum")]
    pub yearly_dividend_sum: String,
    pub currency: String,
    #[serde(rename = "lastFetchedAt")]
    pub last_fetched_at: i64,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
}

/// User dividend override
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct DividendOverride {
    pub id: String,
    pub ticker: String,
    #[serde(rename = "yearlyDividendSum")]
    pub yearly_dividend_sum: String,
    pub currency: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

/// One recorded day of a ticker's position. Quantity, price and currency are the native facts;
/// `value` is `quantity × price` converted at that day's rate (common-day rule), `null` when it
/// cannot be converted.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct TickerValueHistory {
    pub ticker: String,
    #[serde(rename = "recordedAt")]
    pub recorded_at: i64,
    pub quantity: String,
    pub price: String,
    pub currency: String,
    pub value: Option<String>,
    /// The position's cost basis as of that day in the report currency (every buy converted at
    /// its own day, sells release cost at the running average); `null` when unknown.
    #[serde(rename = "costBasis")]
    pub cost_basis: Option<String>,
    #[serde(rename = "isStale")]
    pub is_stale: bool,
}

/// A ticker's value history in a report currency, oldest day first.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct TickerValueHistoryReport {
    /// The report currency of every `value`.
    pub currency: String,
    #[serde(rename = "fxQuality")]
    pub fx_quality: crate::models::fx::ConversionQuality,
    pub points: Vec<TickerValueHistory>,
}

/// A daily close (or the current price) of a ticker, in the currency its source states (Yahoo's
/// minor units already scaled to the major currency by `quote_unit`). Never converted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct DayClose {
    /// Decimal TEXT: four decimals from a price of 1 up, six below it, trailing zeros trimmed to two.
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
    /// none is known, or when it is in another currency than `heldCurrency`.
    #[serde(rename = "close")]
    pub close: Option<DayClose>,
    /// The newest price: the one the app values the ticker at (price cache or a newer manual
    /// price), else the newest fetched close; `null` when none is known, or when it is in another
    /// currency than `heldCurrency`.
    #[serde(rename = "latest")]
    pub latest: Option<DayClose>,
    /// The price source was asked and failed (offline, provider error).
    #[serde(rename = "sourceFailed")]
    pub source_failed: bool,
    /// `close` is a stored row the settle has not confirmed yet (ADR 0033): it may be a price from
    /// the middle of that day's session.
    #[serde(rename = "closeUnconfirmed")]
    pub close_unconfirmed: bool,
    /// The currency the profile already holds this ticker in (upper case); `null` when it is not
    /// held. A purchase of a held ticker is stored only in this currency.
    #[serde(rename = "heldCurrency")]
    pub held_currency: Option<String>,
    /// A price was left out because it is in another currency than `heldCurrency` (a stored or
    /// fetched close, the unconfirmed stored row, or the newest price).
    #[serde(rename = "currencyWithheld")]
    pub currency_withheld: bool,
}

// Input validation at trust boundary
use crate::error::{AppError, Result};

impl InsertStockInvestment {
    /// Validate input data at the trust boundary
    pub fn validate(&self) -> Result<()> {
        // Ticker validation
        if self.ticker.is_empty() {
            return Err(AppError::Validation("validation.tickerRequired".into()));
        }
        if self.ticker.len() > 10 {
            return Err(AppError::Validation("validation.tickerTooLong".into()));
        }
        if !self
            .ticker
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        {
            return Err(AppError::Validation("validation.tickerInvalid".into()));
        }

        // Company name validation
        if self.company_name.is_empty() {
            return Err(AppError::Validation(
                "validation.companyNameRequired".into(),
            ));
        }

        Ok(())
    }
}

impl InsertInvestmentTransaction {
    /// Validate input data at the trust boundary
    pub fn validate(&self) -> Result<()> {
        // Transaction type validation
        let tx_type = self.tx_type.to_lowercase();
        if tx_type != "buy" && tx_type != "sell" {
            return Err(AppError::Validation(
                "validation.transactionTypeInvalid".into(),
            ));
        }

        // Ticker validation
        if self.ticker.is_empty() {
            return Err(AppError::Validation("validation.tickerRequired".into()));
        }

        // Quantity validation
        let qty = super::validation::finite_number(&self.quantity, "validation.invalidQuantity")?;
        if qty <= 0.0 {
            return Err(AppError::Validation("validation.quantityPositive".into()));
        }

        // Price validation
        let price =
            super::validation::finite_number(&self.price_per_unit, "validation.invalidPrice")?;
        if price <= 0.0 {
            return Err(AppError::Validation("validation.pricePositive".into()));
        }
        if !(qty * price).is_finite() {
            return Err(AppError::Validation("validation.invalidAmount".into()));
        }
        super::validation::utc_day(self.transaction_date, "validation.dateInvalid")?;

        // Currency validation
        if self.currency.len() != 3 {
            return Err(AppError::Validation("validation.currencyInvalid".into()));
        }
        if !self.currency.chars().all(|c| c.is_ascii_alphabetic()) {
            return Err(AppError::Validation("validation.currencyInvalid".into()));
        }

        self.normalized_fee()?;
        Ok(())
    }

    /// The fee as canonical amount text: `None` for a missing or blank fee, an error for a
    /// non-number (`validation.feeInvalid`) or a negative one (`validation.feeNegative`).
    pub fn normalized_fee(&self) -> Result<Option<String>> {
        let Some(fee) = self.fee.as_deref().map(str::trim).filter(|f| !f.is_empty()) else {
            return Ok(None);
        };
        let value = super::validation::finite_number(fee, "validation.feeInvalid")?;
        if value < 0.0 {
            return Err(AppError::Validation("validation.feeNegative".into()));
        }
        Ok(Some(crate::services::dedup::canonical_amount(fee)))
    }
}

#[cfg(test)]
mod integrity_tests {
    use super::*;

    fn transaction() -> InsertInvestmentTransaction {
        serde_json::from_value(serde_json::json!({"type":"buy", "ticker":"AAPL", "companyName":"Apple", "quantity":"1", "pricePerUnit":"10", "currency":"USD", "transactionDate":1767225600})).expect("transaction")
    }

    #[test]
    fn quantities_prices_and_cost_products_must_be_finite() {
        for invalid in ["NaN", "inf", "-inf", "1e999"] {
            let mut row = transaction();
            row.quantity = invalid.into();
            assert!(row.validate().is_err(), "quantity {invalid}");
            let mut row = transaction();
            row.price_per_unit = invalid.into();
            assert!(row.validate().is_err(), "price {invalid}");
        }
        let mut row = transaction();
        row.quantity = "1e308".into();
        row.price_per_unit = "1e308".into();
        assert!(row.validate().is_err(), "overflowing product");
    }

    #[test]
    fn transaction_date_must_be_a_supported_calendar_day() {
        let mut row = transaction();
        row.transaction_date = i64::MAX;
        assert!(row.validate().is_err());
    }

    #[test]
    fn the_fee_is_optional_non_negative_and_canonical() {
        let mut row = transaction();
        row.fee = Some("2.5".into());
        assert!(row.validate().is_ok());
        assert_eq!(row.normalized_fee().unwrap().as_deref(), Some("2.5"));
        row.fee = Some("".into());
        assert!(row.validate().is_ok());
        assert_eq!(row.normalized_fee().unwrap(), None);
        row.fee = None;
        assert_eq!(row.normalized_fee().unwrap(), None);
        row.fee = Some("0".into());
        assert_eq!(row.normalized_fee().unwrap().as_deref(), Some("0"));
        row.fee = Some("-1".into());
        assert!(matches!(
            row.validate(),
            Err(AppError::Validation(k)) if k == "validation.feeNegative"
        ));
        row.fee = Some("abc".into());
        assert!(matches!(
            row.validate(),
            Err(AppError::Validation(k)) if k == "validation.feeInvalid"
        ));
    }
}
