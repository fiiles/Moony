//! MCP tools: Stock Monitor watchlist (spec 2026-08-17-stock-monitor-design §7).
//!
//! Thin wrappers over `services::stock_monitor`, which is already keyed by
//! ticker, so the tools map 1:1 onto the same functions the UI uses (one write
//! path, ADR 0007).

use rmcp::schemars;
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::error::Result;
use crate::models::stock_monitor::InsertWatchedStock;
use crate::services::stock_monitor as watchlist;

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct WatchlistFollowArgs {
    #[schemars(description = "Ticker symbol to follow (e.g. AAPL, BMW.DE)")]
    pub ticker: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct WatchlistNotesArgs {
    #[schemars(description = "Ticker symbol (followed automatically if it is not yet)")]
    pub ticker: String,
    #[schemars(description = "Research notes in Markdown; replaces the existing notes entirely")]
    pub notes: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct WatchlistAppendNotesArgs {
    #[schemars(description = "Ticker symbol (followed automatically if it is not yet)")]
    pub ticker: String,
    #[schemars(
        description = "Markdown section to add at the end of the existing notes, separated by a blank line. Send only the new text — never resend what is already stored."
    )]
    pub notes: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct WatchlistTickerArgs {
    #[schemars(description = "Ticker symbol whose notes to read (e.g. AAPL, BMW.DE)")]
    pub ticker: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct WatchlistTargetsArgs {
    #[schemars(description = "Ticker symbol (followed automatically if it is not yet)")]
    pub ticker: String,
    #[serde(rename = "buyTargetPrice", default, deserialize_with = "present")]
    #[schemars(
        description = "Buy target: the price the user waits for the stock to fall to (buy or buy more), in the stock's own currency as a decimal string (e.g. \"150.00\"). Omit to keep the current buy target, null to clear it."
    )]
    pub buy_target_price: Option<Option<String>>,
    #[serde(rename = "sellTargetPrice", default, deserialize_with = "present")]
    #[schemars(
        description = "Sell target: the price the user waits for the stock to rise to (sell), in the stock's own currency as a decimal string (e.g. \"230.00\"). Omit to keep the current sell target, null to clear it."
    )]
    pub sell_target_price: Option<Option<String>>,
}

/// A field that is present (`Some`, its value possibly `null`), as opposed to omitted (`None`
/// through `#[serde(default)]`).
fn present<'de, D>(deserializer: D) -> std::result::Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

/// Every followed stock with its cached price, day change inputs, target and
/// whether it is also held in the portfolio.
pub fn watchlist_list(conn: &Connection) -> Result<Value> {
    let rows = watchlist::list_watched_stocks(conn)?;
    Ok(json!({
        "count": rows.len(),
        "watchlist": rows
            .iter()
            .map(|r| json!({
                "ticker": r.ticker,
                "name": r.short_name.as_ref().or(r.long_name.as_ref()),
                "currency": r.currency,
                "currentPrice": r.current_price,
                "previousClose": r.previous_close,
                "fiftyTwoWeekLow": r.fifty_two_week_low,
                "fiftyTwoWeekHigh": r.fifty_two_week_high,
                "buyTargetPrice": r.buy_target_price,
                "sellTargetPrice": r.sell_target_price,
                "notesBytes": r.notes.len(),
                "exchange": r.exchange,
                "priceFetchedAt": r.price_fetched_at,
                "priceDate": r.price_date,
                "isHeld": r.is_held,
            }))
            .collect::<Vec<_>>(),
    }))
}

/// Follow a ticker. Idempotent: following an already-followed ticker keeps its
/// existing targets and notes.
pub fn watchlist_follow(conn: &Connection, ticker: &str) -> Result<Value> {
    let data = InsertWatchedStock {
        ticker: ticker.to_string(),
    };
    data.validate()?;
    let watched = watchlist::follow_stock(conn, &data)?;
    Ok(json!({
        "ticker": watched.ticker,
        "buyTargetPrice": watched.buy_target_price,
        "sellTargetPrice": watched.sell_target_price,
        "notesBytes": watched.notes.len(),
        "followed": true,
    }))
}

/// The full notes of one ticker — the only tool that returns note bodies, so
/// reading one document never drags in every other ticker's. Un-followed
/// tickers answer with empty notes rather than an error, so a caller can probe
/// before writing.
pub fn watchlist_notes_get(conn: &Connection, ticker: &str) -> Result<Value> {
    let ticker = ticker.trim().to_uppercase();
    match watchlist::get_watched(conn, &ticker)? {
        Some(w) => Ok(json!({
            "ticker": w.ticker,
            "followed": true,
            "notes": w.notes,
            "notesBytes": w.notes.len(),
            "buyTargetPrice": w.buy_target_price,
            "sellTargetPrice": w.sell_target_price,
        })),
        None => Ok(json!({
            "ticker": ticker,
            "followed": false,
            "notes": "",
            "notesBytes": 0,
            "buyTargetPrice": Value::Null,
            "sellTargetPrice": Value::Null,
        })),
    }
}

/// Append a section to the notes so a caller adds one entry without resending
/// the whole document.
pub fn watchlist_append_notes(conn: &Connection, ticker: &str, notes: String) -> Result<Value> {
    let appended_chars = notes.trim().len();
    let (followed_now, watched) = atomic_watchlist_write(conn, |conn| {
        let followed_now = ensure_followed(conn, ticker)?;
        Ok((followed_now, watchlist::append_notes(conn, ticker, &notes)?))
    })?;
    Ok(json!({
        "ticker": watched.ticker,
        "notesBytes": watched.notes.len(),
        "appendedBytes": appended_chars,
        "buyTargetPrice": watched.buy_target_price,
        "sellTargetPrice": watched.sell_target_price,
        "followedByThisCall": followed_now,
    }))
}

/// Replace the notes of a ticker, following it first when needed so an agent
/// can capture research in one call.
pub fn watchlist_update_notes(conn: &Connection, ticker: &str, notes: String) -> Result<Value> {
    let (followed_now, watched) = atomic_watchlist_write(conn, |conn| {
        let followed_now = ensure_followed(conn, ticker)?;
        Ok((followed_now, watchlist::update_notes(conn, ticker, notes)?))
    })?;
    Ok(json!({
        "ticker": watched.ticker,
        "notesBytes": watched.notes.len(),
        "buyTargetPrice": watched.buy_target_price,
        "sellTargetPrice": watched.sell_target_price,
        "followedByThisCall": followed_now,
    }))
}

/// Set or clear the buy and the sell target, following the ticker first when needed. An omitted
/// target (`None`) keeps its current value, a `Some(None)` clears it.
pub fn watchlist_set_targets(
    conn: &Connection,
    ticker: &str,
    buy_target_price: Option<Option<String>>,
    sell_target_price: Option<Option<String>>,
) -> Result<Value> {
    let (followed_now, watched) = atomic_watchlist_write(conn, |conn| {
        let followed_now = ensure_followed(conn, ticker)?;
        let current = watchlist::get_watched(conn, ticker)?;
        let (buy, sell) = current
            .map(|w| (w.buy_target_price, w.sell_target_price))
            .unwrap_or_default();
        Ok((
            followed_now,
            watchlist::set_targets(
                conn,
                ticker,
                buy_target_price.unwrap_or(buy),
                sell_target_price.unwrap_or(sell),
            )?,
        ))
    })?;
    Ok(json!({
        "ticker": watched.ticker,
        "buyTargetPrice": watched.buy_target_price,
        "sellTargetPrice": watched.sell_target_price,
        "notesBytes": watched.notes.len(),
        "followedByThisCall": followed_now,
    }))
}

/// Compose the implicit follow with its requested edit, including when the
/// caller already owns a transaction. Failed edits cannot leave a follow behind.
fn atomic_watchlist_write<T>(
    conn: &Connection,
    write: impl FnOnce(&Connection) -> Result<T>,
) -> Result<T> {
    conn.execute_batch("SAVEPOINT watchlist_mcp_write")?;
    match write(conn) {
        Ok(value) => {
            conn.execute_batch("RELEASE watchlist_mcp_write")?;
            Ok(value)
        }
        Err(error) => {
            conn.execute_batch("ROLLBACK TO watchlist_mcp_write; RELEASE watchlist_mcp_write")?;
            Err(error)
        }
    }
}

/// Follow `ticker` unless it already is; returns true when this call added it.
fn ensure_followed(conn: &Connection, ticker: &str) -> Result<bool> {
    let data = InsertWatchedStock {
        ticker: ticker.to_string(),
    };
    data.validate()?;
    let already = watchlist::get_watched(conn, ticker)?.is_some();
    if !already {
        watchlist::follow_stock(conn, &data)?;
    }
    Ok(!already)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::AppError;

    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch(
            r#"
            CREATE TABLE watched_stocks (
                id TEXT PRIMARY KEY,
                ticker TEXT NOT NULL UNIQUE,
                target_price TEXT,
                target_direction TEXT,
                second_target_price TEXT,
                notes TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL DEFAULT (unixepoch()),
                updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
                split_basis TEXT,
                entry_target_price TEXT,
                entry_second_target_price TEXT,
                entry_basis TEXT,
                entry_at INTEGER
            );
            CREATE TABLE stock_splits (
                id TEXT PRIMARY KEY,
                ticker TEXT NOT NULL,
                effective_day INTEGER NOT NULL,
                numerator TEXT NOT NULL,
                denominator TEXT NOT NULL,
                source TEXT NOT NULL,
                status TEXT NOT NULL,
                detected_at INTEGER NOT NULL DEFAULT (unixepoch()),
                resolved_at INTEGER,
                applied_count INTEGER,
                UNIQUE (ticker, effective_day)
            );
            CREATE TABLE stock_data (
                id TEXT PRIMARY KEY,
                ticker TEXT UNIQUE,
                original_price TEXT,
                currency TEXT,
                price_date INTEGER,
                fetched_at INTEGER,
                short_name TEXT,
                long_name TEXT,
                market_cap TEXT,
                pe_ratio TEXT,
                trailing_dividend_yield TEXT,
                fifty_two_week_high TEXT,
                fifty_two_week_low TEXT,
                exchange TEXT,
                previous_close TEXT
            );
            CREATE TABLE stock_investments (
                id TEXT PRIMARY KEY,
                ticker TEXT NOT NULL UNIQUE,
                company_name TEXT,
                quantity TEXT,

                currency TEXT
            );
        "#,
        )
        .expect("schema");
        conn
    }

    #[test]
    fn follow_is_idempotent_and_keeps_notes() {
        let conn = setup_test_db();
        watchlist_follow(&conn, "aapl").expect("follow");
        watchlist_update_notes(&conn, "AAPL", "# Thesis".to_string()).expect("notes");
        let again = watchlist_follow(&conn, "AAPL").expect("follow again");
        assert_eq!(again["ticker"], "AAPL");
        // The notes survived, but the response reports only their size
        assert_eq!(again["notesBytes"], 8);
        assert!(
            again.get("notes").is_none(),
            "write tools must not echo notes"
        );
        assert_eq!(
            watchlist_notes_get(&conn, "AAPL").expect("read")["notes"],
            "# Thesis"
        );
    }

    #[test]
    fn notes_follow_an_unfollowed_ticker_first() {
        let conn = setup_test_db();
        let result = watchlist_update_notes(&conn, "msft", "watching".to_string()).expect("notes");
        assert_eq!(result["ticker"], "MSFT");
        assert_eq!(result["notesBytes"], 8);
        assert_eq!(result["followedByThisCall"], true);
        // Second call edits in place rather than re-following
        let again = watchlist_update_notes(&conn, "MSFT", "updated".to_string()).expect("notes");
        assert_eq!(again["notesBytes"], 7);
        assert_eq!(again["followedByThisCall"], false);
        assert_eq!(
            watchlist_notes_get(&conn, "MSFT").expect("read")["notes"],
            "updated"
        );
    }

    #[test]
    fn targets_follow_first_then_set_keep_and_clear() {
        let conn = setup_test_db();
        let set = watchlist_set_targets(
            &conn,
            "nvda",
            Some(Some("120.00".to_string())),
            Some(Some("180.00".to_string())),
        )
        .expect("set targets");
        assert_eq!(set["buyTargetPrice"], "120.00");
        assert_eq!(set["sellTargetPrice"], "180.00");
        assert_eq!(set["followedByThisCall"], true);
        // An omitted target keeps its value; null clears it.
        let kept = watchlist_set_targets(&conn, "NVDA", None, Some(Some("190".into())))
            .expect("change the sell target");
        assert_eq!(kept["buyTargetPrice"], "120.00");
        assert_eq!(kept["sellTargetPrice"], "190");
        let cleared = watchlist_set_targets(&conn, "NVDA", Some(None), None).expect("clear buy");
        assert!(cleared["buyTargetPrice"].is_null());
        assert_eq!(cleared["sellTargetPrice"], "190");
        assert_eq!(cleared["followedByThisCall"], false);
        let list = watchlist_list(&conn).expect("list");
        assert_eq!(list["watchlist"][0]["sellTargetPrice"], "190");
    }

    #[test]
    fn omitted_and_null_targets_deserialize_apart() {
        let args: WatchlistTargetsArgs =
            serde_json::from_value(json!({"ticker": "AAPL", "buyTargetPrice": null})).unwrap();
        assert_eq!(args.buy_target_price, Some(None));
        assert_eq!(args.sell_target_price, None);
        let args: WatchlistTargetsArgs =
            serde_json::from_value(json!({"ticker": "AAPL", "sellTargetPrice": "230"})).unwrap();
        assert_eq!(args.sell_target_price, Some(Some("230".to_string())));
    }

    #[test]
    fn a_buy_target_above_the_kept_sell_target_is_rejected() {
        let conn = setup_test_db();
        watchlist_set_targets(&conn, "AAPL", None, Some(Some("230".into()))).unwrap();
        let err = watchlist_set_targets(&conn, "AAPL", Some(Some("240".into())), None).unwrap_err();
        assert!(
            matches!(err, AppError::Validation(ref k) if k == "validation.buyTargetNotBelowSell")
        );
    }

    #[test]
    fn invalid_input_is_rejected_without_following() {
        let conn = setup_test_db();
        assert!(matches!(
            watchlist_follow(&conn, "AA PL").unwrap_err(),
            AppError::Validation(_)
        ));
        assert!(matches!(
            watchlist_set_targets(&conn, "AAPL", Some(Some("-5".to_string())), None).unwrap_err(),
            AppError::Validation(_)
        ));
        // The rejected target must not have left a half-followed row behind
        let listed = watchlist_list(&conn).expect("list");
        assert_eq!(listed["count"], 0, "failed target must not follow a ticker");
    }

    #[test]
    fn list_reports_note_size_not_note_bodies() {
        let conn = setup_test_db();
        watchlist_update_notes(&conn, "AAPL", "x".repeat(20_000)).expect("notes");
        watchlist_follow(&conn, "MSFT").expect("follow");
        let listed = watchlist_list(&conn).expect("list");
        let rows = listed["watchlist"].as_array().unwrap();
        let aapl = rows.iter().find(|r| r["ticker"] == "AAPL").unwrap();
        let msft = rows.iter().find(|r| r["ticker"] == "MSFT").unwrap();
        assert_eq!(aapl["notesBytes"], 20_000);
        assert_eq!(msft["notesBytes"], 0);
        // The whole point: the 20 kB document is not in the listing
        assert!(aapl.get("notes").is_none());
        assert!(
            serde_json::to_string(&listed).unwrap().len() < 2_000,
            "listing must stay small regardless of note size"
        );
    }

    #[test]
    fn notes_sizes_are_bytes_not_chars() {
        // Czech diacritics are multi-byte in UTF-8, so the two counts differ.
        // The field is named after bytes because MAX_NOTES_BYTES caps bytes.
        let conn = setup_test_db();
        let note = "Hloubková fundamentální analýza";
        assert_ne!(
            note.len(),
            note.chars().count(),
            "test note must be non-ASCII"
        );
        let written = watchlist_update_notes(&conn, "CAT", note.to_string()).expect("notes");
        assert_eq!(written["notesBytes"], note.len());
        let got = watchlist_notes_get(&conn, "CAT").expect("read");
        assert_eq!(got["notesBytes"], note.len());
        assert_eq!(got["notes"], note);
    }

    #[test]
    fn notes_get_returns_the_full_document() {
        let conn = setup_test_db();
        watchlist_update_notes(&conn, "AAPL", "# Thesis\n\n- cheap".to_string()).expect("notes");
        let got = watchlist_notes_get(&conn, "aapl").expect("read");
        assert_eq!(got["ticker"], "AAPL");
        assert_eq!(got["notes"], "# Thesis\n\n- cheap");
        assert_eq!(got["notesBytes"], 17);
        assert_eq!(got["followed"], true);
    }

    #[test]
    fn notes_get_on_an_unfollowed_ticker_is_empty_not_an_error() {
        let conn = setup_test_db();
        let got = watchlist_notes_get(&conn, "NOPE").expect("read");
        assert_eq!(got["followed"], false);
        assert_eq!(got["notes"], "");
        assert_eq!(got["notesBytes"], 0);
    }

    #[test]
    fn append_adds_a_section_and_reports_both_sizes() {
        let conn = setup_test_db();
        watchlist_update_notes(&conn, "AAPL", "# Thesis".to_string()).expect("notes");
        let appended =
            watchlist_append_notes(&conn, "aapl", "## Q2\n\nbeat".to_string()).expect("append");
        assert_eq!(appended["ticker"], "AAPL");
        assert_eq!(appended["appendedBytes"], 11);
        assert_eq!(appended["notesBytes"], 21); // 8 + 2 separator + 11
        assert!(appended.get("notes").is_none());
        assert_eq!(
            watchlist_notes_get(&conn, "AAPL").expect("read")["notes"],
            "# Thesis\n\n## Q2\n\nbeat"
        );
    }

    #[test]
    fn append_follows_an_unfollowed_ticker_first() {
        let conn = setup_test_db();
        let appended =
            watchlist_append_notes(&conn, "nvda", "first entry".to_string()).expect("append");
        assert_eq!(appended["followedByThisCall"], true);
        assert_eq!(appended["notesBytes"], 11);
    }

    #[test]
    fn list_reports_prices_and_held_flag() {
        let conn = setup_test_db();
        watchlist_follow(&conn, "AAPL").expect("follow");
        conn.execute(
            "INSERT INTO stock_data (id, ticker, original_price, currency, price_date, fetched_at,
                                     short_name, previous_close, fifty_two_week_low, exchange)
             VALUES ('sd1','AAPL','230.10','USD',100,100,'Apple Inc.','228.50','164.08','NMS')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO stock_investments (id, ticker, quantity, currency)
             VALUES ('si1','AAPL','10','USD')",
            [],
        )
        .unwrap();
        let listed = watchlist_list(&conn).expect("list");
        let row = &listed["watchlist"][0];
        assert_eq!(row["name"], "Apple Inc.");
        assert_eq!(row["currentPrice"], "230.10");
        assert_eq!(row["previousClose"], "228.50");
        assert_eq!(row["priceDate"], 100);
        assert_eq!(row["isHeld"], true);
    }
    #[test]
    fn audit_assets_rejected_notes_do_not_create_a_watchlist_row() {
        let conn = setup_test_db();
        assert!(watchlist_update_notes(&conn, "AAPL", "x".repeat(102_401)).is_err());
        assert!(watchlist_append_notes(&conn, "MSFT", "x".repeat(102_401)).is_err());
        assert_eq!(watchlist_list(&conn).unwrap()["count"], 0);
    }

    #[test]
    fn audit_assets_watchlist_failure_inside_outer_transaction_is_atomic() {
        let conn = setup_test_db();
        let outer = conn.unchecked_transaction().unwrap();
        assert!(watchlist_set_targets(&outer, "AAPL", Some(Some("-5".into())), None).is_err());
        let result = watchlist_update_notes(&outer, "MSFT", "Valid notes".into()).unwrap();
        assert_eq!(result["ticker"], "MSFT");
        outer.commit().unwrap();
        let listed = watchlist_list(&conn).unwrap();
        assert_eq!(listed["count"], 1);
        assert_eq!(listed["watchlist"][0]["ticker"], "MSFT");
    }
}
