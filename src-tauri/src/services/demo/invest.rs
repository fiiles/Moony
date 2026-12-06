//! Alex's investments: seven stock positions (a monthly ETF plan, five single stocks, one
//! closed position), the NVIDIA split, dividends, tags, the watchlist and cached quotes; two
//! crypto holdings; one euro government bond.
//!
//! Trades are booked at the day's real close ([`prices::price_on`], to the cent) on a day the
//! instrument traded, so the history the app derives (`history.rs`, or the app's own rebuild
//! from Yahoo) values the trade day at the trade price.

use super::clock::{self, DAY};
use super::prices;
use super::schedule::*;
use super::text::{t, T};
use super::{DemoOptions, DemoSummary};
use crate::error::{AppError, Result};
use crate::models::{
    InsertBond, InsertCryptoTransaction, InsertInvestmentTransaction, InsertStockTag,
    InsertStockTagGroup, InsertWatchedStock,
};
use crate::services::stock_dividends::{self, DividendEvent};
use crate::services::stock_splits::InsertStockSplit;
use crate::services::{
    bonds, crypto_investments, investments, stock_monitor, stock_splits, stock_tags,
};
use rusqlite::{params, Connection};
use std::collections::HashMap;

/// Fee of every stock trade, in the trade currency.
const FEE: &str = "1";

/// The tickers that pay dividends (Yahoo-style per-share events).
const PAYERS: [&str; 5] = ["MSFT", "AAPL", "NVDA", "ASML.AS", "ALV.DE"];

/// Quote metadata in Yahoo's wording: (ticker, short name, long name, sector, industry,
/// exchange, quote type). ETFs have no sector.
type Meta = (
    &'static str,
    &'static str,
    &'static str,
    Option<&'static str>,
    Option<&'static str>,
    &'static str,
    &'static str,
);
const QUOTES: [Meta; 11] = [
    (
        "VWCE.DE",
        "VANGUARD FTSE ALL-WORLD U.ETF",
        "Vanguard FTSE All-World UCITS ETF USD Accumulation",
        None,
        None,
        "GER",
        "ETF",
    ),
    (
        "MSFT",
        "Microsoft Corporation",
        "Microsoft Corporation",
        Some("Technology"),
        Some("Software - Infrastructure"),
        "NMS",
        "EQUITY",
    ),
    (
        "AAPL",
        "Apple Inc.",
        "Apple Inc.",
        Some("Technology"),
        Some("Consumer Electronics"),
        "NMS",
        "EQUITY",
    ),
    (
        "ASML.AS",
        "ASML HOLDING",
        "ASML Holding N.V.",
        Some("Technology"),
        Some("Semiconductor Equipment & Materials"),
        "AMS",
        "EQUITY",
    ),
    (
        "ALV.DE",
        "ALLIANZ SE NA O.N.",
        "Allianz SE",
        Some("Financial Services"),
        Some("Insurance - Diversified"),
        "GER",
        "EQUITY",
    ),
    (
        "NVDA",
        "NVIDIA Corporation",
        "NVIDIA Corporation",
        Some("Technology"),
        Some("Semiconductors"),
        "NMS",
        "EQUITY",
    ),
    (
        "PYPL",
        "PayPal Holdings, Inc.",
        "PayPal Holdings, Inc.",
        Some("Financial Services"),
        Some("Credit Services"),
        "NMS",
        "EQUITY",
    ),
    (
        "GOOGL",
        "Alphabet Inc.",
        "Alphabet Inc.",
        Some("Communication Services"),
        Some("Internet Content & Information"),
        "NMS",
        "EQUITY",
    ),
    (
        "AMZN",
        "Amazon.com, Inc.",
        "Amazon.com, Inc.",
        Some("Consumer Cyclical"),
        Some("Internet Retail"),
        "NMS",
        "EQUITY",
    ),
    (
        "SIE.DE",
        "SIEMENS AG NA O.N.",
        "Siemens Aktiengesellschaft",
        Some("Industrials"),
        Some("Specialty Industrial Machinery"),
        "GER",
        "EQUITY",
    ),
    (
        "NOVO-B.CO",
        "Novo Nordisk A/S",
        "Novo Nordisk A/S",
        Some("Healthcare"),
        Some("Drug Manufacturers - General"),
        "CPH",
        "EQUITY",
    ),
];

/// Watchlist: (ticker, target relative to today's price, direction, note).
/// A watched ticker, its optional target (factor of today's price, direction) and note.
type Watch = (&'static str, Option<(f64, &'static str)>, Option<T>);
const WATCHLIST: [Watch; 4] = [
    ("GOOGL", Some((0.92, "below")), Some(T::WatchNote1)),
    ("SIE.DE", Some((1.10, "above")), Some(T::WatchNote2)),
    ("AMZN", None, None),
    ("NOVO-B.CO", None, None),
];

fn price(ticker: &str, day: i64) -> Result<(f64, &'static str)> {
    prices::price_on(ticker, day)
        .ok_or_else(|| AppError::Internal(format!("demo: no built-in price for {ticker}")))
}

fn round(value: f64, decimals: i32) -> f64 {
    let f = 10f64.powi(decimals);
    (value * f).round() / f
}

/// Decimal text without trailing zeros ("4", "0.25").
fn num(value: f64) -> String {
    let text = format!("{value:.6}");
    text.trim_end_matches('0').trim_end_matches('.').to_string()
}

/// Creates positions on their first trade and adds the later ones.
struct Book<'a> {
    conn: &'a Connection,
    ids: HashMap<&'static str, String>,
    names: HashMap<&'static str, &'static str>,
    first_day: HashMap<&'static str, i64>,
    trades: usize,
}

impl Book<'_> {
    /// One trade at `units_factor` × the day's close (in today's units).
    fn trade(
        &mut self,
        ticker: &'static str,
        company: &'static str,
        day: i64,
        quantity: f64,
        sell: bool,
        units_factor: f64,
    ) -> Result<()> {
        let (close, currency) = price(ticker, day)?;
        let data = InsertInvestmentTransaction {
            investment_id: None,
            tx_type: if sell { "sell" } else { "buy" }.to_string(),
            ticker: ticker.to_string(),
            company_name: company.to_string(),
            quantity: num(quantity),
            price_per_unit: format!("{:.2}", round(close * units_factor, 2)),
            currency: currency.to_string(),
            transaction_date: day,
            fee: Some(FEE.to_string()),
        };
        match self.ids.get(ticker) {
            Some(id) => {
                investments::add_transaction_to_investment(self.conn, id, &data)?;
            }
            None => {
                let created = investments::create_investment_with_transaction(
                    self.conn,
                    ticker,
                    company,
                    Some(&data),
                )?;
                self.ids.insert(ticker, created.id);
                self.names.insert(ticker, company);
            }
        }
        let first = self.first_day.entry(ticker).or_insert(day);
        *first = (*first).min(day);
        self.trades += 1;
        Ok(())
    }
}

/// Stocks, crypto, the bond, dividends, tags, the watchlist and the cached quotes.
pub fn seed(conn: &Connection, opts: &DemoOptions, summary: &mut DemoSummary) -> Result<()> {
    let now = opts.now;
    let lang = opts.language.as_str();
    let mut book = Book {
        conn,
        ids: HashMap::new(),
        names: HashMap::new(),
        first_day: HashMap::new(),
        trades: 0,
    };

    // The trade calendar the bank funds: the monthly ETF plan, then the single stocks
    for buy in etf_buys(now) {
        book.trade(VWCE.0, VWCE.1, buy.day, buy.quantity, false, 1.0)?;
    }
    for trade in stock_trades(now) {
        book.trade(
            trade.ticker,
            trade.company,
            trade.day,
            trade.quantity,
            trade.sell,
            trade.units_factor,
        )?;
        // A buy entered in pre-split units is followed by the split, which rewrites it into
        // today's units (a later Yahoo detection of the same day keeps this row:
        // `record_detected` inserts with `ON CONFLICT DO NOTHING`).
        if trade.units_factor > 1.0 {
            stock_splits::record_manual(
                book.conn,
                &InsertStockSplit {
                    ticker: trade.ticker.to_string(),
                    effective_day: nvda_split_day(),
                    numerator: format!("{}", trade.units_factor),
                    denominator: "1".to_string(),
                },
            )?;
        }
    }

    // Dividends: per-share events from the first buy on, and the yearly sum
    let today = clock::today(now);
    let mut events_total = 0;
    for ticker in PAYERS {
        let Some(first) = book.first_day.get(ticker).copied() else {
            continue;
        };
        let (_, currency) = price(ticker, today)?;
        let events: Vec<DividendEvent> = prices::dividends(ticker, today)
            .into_iter()
            .filter(|(ex, _)| *ex >= first && *ex <= today)
            .map(|(ex_date, amount)| DividendEvent {
                ex_date,
                amount,
                currency: currency.to_string(),
            })
            .collect();
        let yearly: f64 = events
            .iter()
            .filter(|e| e.ex_date > today - 365 * DAY)
            .map(|e| e.amount)
            .sum();
        events_total += events.len();
        stock_dividends::record_events(conn, ticker, &events, first, now)?;
        conn.execute(
            "INSERT INTO dividend_data (id, ticker, yearly_dividend_sum, currency, last_fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                uuid::Uuid::new_v4().to_string(),
                ticker,
                num(round(yearly, 4)),
                currency,
                now
            ],
        )?;
    }

    seed_quotes(conn, now)?;
    seed_tags(conn, lang, &book.ids)?;
    seed_watchlist(conn, lang, now)?;
    let crypto_trades = seed_crypto(conn, now)?;
    seed_bond(conn, lang, now)?;

    summary.counts.insert("stock_investments", book.ids.len());
    summary
        .counts
        .insert("investment_transactions", book.trades);
    summary.counts.insert("stock_dividend_events", events_total);
    summary.counts.insert("stock_data", QUOTES.len());
    summary.counts.insert("watched_stocks", WATCHLIST.len());
    summary.counts.insert("crypto_investments", 2);
    summary.counts.insert("crypto_transactions", crypto_trades);
    summary.counts.insert("bonds", 1);
    Ok(())
}

/// Cached quotes and metadata for every position and watched ticker, fetched "now", with
/// yesterday's close and the 52-week range.
fn seed_quotes(conn: &Connection, now: i64) -> Result<()> {
    let today = clock::today(now);
    let tx = conn.unchecked_transaction()?;
    for (ticker, short, long, sector, industry, exchange, quote_type) in QUOTES {
        // The last session on or before today (Friday on a weekend) and the one before it: a
        // weekend shows Friday's move, dated Friday, never 0,00 % (spec A5)
        let session = trading_day(ticker, today);
        let (close, currency) = price(ticker, session)?;
        let (previous, _) = price(ticker, trading_day(ticker, session - DAY))?;
        let price_date = if session < today { session } else { now };
        let mut high = f64::MIN;
        let mut low = f64::MAX;
        for n in 0..365 {
            let (p, _) = price(ticker, today - n * DAY)?;
            high = high.max(p);
            low = low.min(p);
        }
        tx.execute(
            "INSERT INTO stock_data (id, ticker, original_price, currency, price_date, fetched_at,
                 short_name, long_name, sector, industry, fifty_two_week_high, fifty_two_week_low,
                 exchange, quote_type, metadata_fetched_at, previous_close, quote_currency,
                 splits_checked_at)
             VALUES (?1, ?2, ?3, ?4, ?15, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?5, ?14, ?4, ?5)",
            params![
                uuid::Uuid::new_v4().to_string(),
                ticker,
                format!("{close:.2}"),
                currency,
                now,
                short,
                long,
                sector,
                industry,
                format!("{high:.2}"),
                format!("{low:.2}"),
                exchange,
                quote_type,
                format!("{previous:.2}"),
                price_date,
            ],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// The "Strategy" group: Core (the ETF), Growth (tech) and Dividend (Allianz).
fn seed_tags(conn: &Connection, lang: &str, ids: &HashMap<&'static str, String>) -> Result<()> {
    let group = stock_tags::create_group(
        conn,
        InsertStockTagGroup {
            name: t(lang, T::TagGroupStrategy).to_string(),
            description: None,
        },
    )?;
    let members: [(T, &[&str]); 3] = [
        (T::TagCore, &["VWCE.DE"]),
        (T::TagGrowth, &["MSFT", "AAPL", "NVDA", "ASML.AS"]),
        (T::TagDividend, &["ALV.DE"]),
    ];
    for (key, tickers) in members {
        let tag = stock_tags::create_tag(
            conn,
            InsertStockTag {
                name: t(lang, key).to_string(),
                color: None,
                group_id: Some(group.id.clone()),
            },
        )?;
        for ticker in tickers {
            if let Some(id) = ids.get(ticker) {
                stock_tags::set_investment_tags(conn, id, std::slice::from_ref(&tag.id))?;
            }
        }
    }
    Ok(())
}

/// Four watched stocks, two with a target that today's price has not reached.
fn seed_watchlist(conn: &Connection, lang: &str, now: i64) -> Result<()> {
    let today = clock::today(now);
    for (ticker, target, note) in WATCHLIST {
        stock_monitor::follow_stock(
            conn,
            &InsertWatchedStock {
                ticker: ticker.to_string(),
            },
        )?;
        if let Some((factor, direction)) = target {
            let (close, _) = price(ticker, today)?;
            stock_monitor::set_target_price(
                conn,
                ticker,
                Some(format!("{:.2}", round(close * factor, 0))),
                Some(direction.to_string()),
            )?;
        }
        if let Some(note) = note {
            stock_monitor::update_notes(conn, ticker, t(lang, note).to_string())?;
        }
    }
    Ok(())
}

/// Bitcoin and Ethereum bought (and partly sold) for the scheduled euro amounts, in USD, with
/// today's cached prices. Returns the number of trades.
fn seed_crypto(conn: &Connection, now: i64) -> Result<usize> {
    let today = clock::today(now);
    let mut trades = 0;
    let mut add = |trade: CryptoTrade, id: &mut Option<String>| -> Result<()> {
        let data = InsertCryptoTransaction {
            investment_id: None,
            tx_type: if trade.sell { "sell" } else { "buy" }.to_string(),
            ticker: trade.ticker.to_string(),
            name: trade.name.to_string(),
            quantity: format!("{:.5}", trade.quantity),
            price_per_unit: format!("{:.2}", trade.price),
            currency: "USD".to_string(),
            transaction_date: trade.day,
        };
        match id {
            Some(id) => {
                crypto_investments::add_transaction_to_crypto(conn, id, &data)?;
            }
            None => {
                let created = crypto_investments::create_crypto_with_transaction(
                    conn,
                    trade.ticker,
                    Some(trade.symbol),
                    trade.name,
                    Some(&data),
                )?;
                *id = Some(created.id);
            }
        }
        trades += 1;
        Ok(())
    };
    let mut btc = None;
    let mut eth = None;
    for trade in crypto_trades(now) {
        let id = if trade.ticker == "BTC" {
            &mut btc
        } else {
            &mut eth
        };
        add(trade, id)?;
    }

    for ticker in ["BTC", "ETH"] {
        let (close, currency) = price(ticker, today)?;
        conn.execute(
            "INSERT INTO crypto_prices (id, symbol, price, currency, fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                uuid::Uuid::new_v4().to_string(),
                ticker,
                format!("{close:.2}"),
                currency,
                now
            ],
        )?;
    }
    Ok(trades)
}

/// Months before today the bond was bought, and months ahead it matures.
const BOND_MATURES_IN_M: i32 = 54;

/// Six 1 000 EUR government bonds at 2.9 %, bought at `M27`, maturing in 54 months.
fn seed_bond(conn: &Connection, lang: &str, now: i64) -> Result<()> {
    let today = clock::date_of(clock::today(now));
    bonds::create_bond(
        conn,
        &InsertBond {
            name: t(lang, T::BondName).to_string(),
            isin: None,
            coupon_value: "1000".to_string(),
            quantity: Some("6".to_string()),
            currency: Some("EUR".to_string()),
            interest_rate: Some("2.9".to_string()),
            maturity_date: Some(clock::months_ago(
                now,
                -BOND_MATURES_IN_M,
                chrono::Datelike::day(&today),
            )),
            purchase_date: Some(clock::months_ago(now, BOND_BOUGHT_M, BOND_DAY)),
        },
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;
    use rusqlite::Connection;

    fn quotes_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch(
            r#"
            CREATE TABLE stock_data (
                id TEXT PRIMARY KEY, ticker TEXT NOT NULL UNIQUE, original_price TEXT NOT NULL,
                currency TEXT NOT NULL, price_date INTEGER NOT NULL, fetched_at INTEGER NOT NULL,
                short_name TEXT, long_name TEXT, sector TEXT, industry TEXT,
                fifty_two_week_high TEXT, fifty_two_week_low TEXT, exchange TEXT, quote_type TEXT,
                metadata_fetched_at INTEGER, previous_close TEXT, quote_currency TEXT,
                splits_checked_at INTEGER
            );
            "#,
        )
        .expect("schema");
        conn
    }

    fn noon(y: i32, m: u32, d: u32) -> i64 {
        clock::day_of(NaiveDate::from_ymd_opt(y, m, d).expect("a date")) + 12 * 3_600
    }

    fn msft(conn: &Connection) -> (String, String, i64) {
        conn.query_row(
            "SELECT original_price, previous_close, price_date FROM stock_data WHERE ticker = 'MSFT'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("the MSFT quote")
    }

    #[test]
    fn a_weekend_quote_carries_fridays_move_dated_friday() {
        let conn = quotes_db();
        let sunday = noon(2026, 11, 15);
        seed_quotes(&conn, sunday).expect("seeded");
        let friday = clock::day_of(NaiveDate::from_ymd_opt(2026, 11, 13).expect("a date"));
        let session = trading_day("MSFT", clock::today(sunday));
        assert_eq!(session, friday);
        let before = trading_day("MSFT", session - DAY);
        let (close, previous, price_date) = msft(&conn);
        assert_eq!(
            close,
            format!("{:.2}", price("MSFT", session).expect("price").0)
        );
        assert_eq!(
            previous,
            format!("{:.2}", price("MSFT", before).expect("price").0)
        );
        assert_ne!(close, previous, "a weekend must not read 0,00 %");
        assert_eq!(price_date, friday);
    }

    #[test]
    fn a_weekday_quote_is_dated_now() {
        let conn = quotes_db();
        let wednesday = noon(2026, 11, 18);
        seed_quotes(&conn, wednesday).expect("seeded");
        assert_eq!(msft(&conn).2, wednesday);
    }
}
