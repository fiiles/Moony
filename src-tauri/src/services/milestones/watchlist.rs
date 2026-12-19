//! Watchlist milestones: a target the price crossed in the direction it waits for. A watch has a
//! buy target (waits below) and a sell target (waits above), each its own milestone (spec
//! 2026-12-18-watch-buy-sell-targets-design §4).

use rusqlite::Connection;

use super::milestone;
use crate::error::Result;
use crate::models::stock_monitor::resolve_targets;
use crate::models::{Milestone, TARGET_ABOVE, TARGET_BELOW};

pub(super) fn build(conn: &Connection, _today: i64) -> Result<Vec<Milestone>> {
    let mut stmt = conn.prepare(
        "SELECT w.ticker, w.target_price, w.target_direction, w.second_target_price,
                sd.original_price, sd.currency
         FROM watched_stocks w LEFT JOIN stock_data sd ON sd.ticker = w.ticker
         WHERE w.target_price IS NOT NULL OR w.second_target_price IS NOT NULL
         ORDER BY w.ticker",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<String>>(5)?,
            ))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let mut out = Vec::new();
    for (ticker, primary, direction, second, price_text, currency) in rows {
        let Some(price_text) = price_text else {
            continue;
        };
        let price: f64 = price_text.trim().parse().unwrap_or(0.0);
        if price <= 0.0 {
            continue;
        }
        let (buy, sell) =
            resolve_targets(primary.as_deref(), direction.as_deref(), second.as_deref());
        for (target_text, direction) in [(buy, TARGET_BELOW), (sell, TARGET_ABOVE)] {
            let Some(target_text) = target_text else {
                continue;
            };
            let target: f64 = target_text.trim().parse().unwrap_or(0.0);
            if target <= 0.0 {
                continue;
            }
            let crossed = if direction == TARGET_BELOW {
                price <= target
            } else {
                price >= target
            };
            if !crossed {
                continue;
            }
            let key = format!("watch_target:{ticker}:{}:{direction}", target_text.trim());
            let mut m = milestone("watch_target", key, Some(&ticker), &ticker);
            m.amount = Some(target_text.trim().to_string());
            m.reference_amount = Some(price_text.trim().to_string());
            m.currency = currency.clone();
            m.direction = Some(direction.to_string());
            out.push(m);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::super::test_support::setup;
    use super::*;

    fn watched(
        conn: &Connection,
        ticker: &str,
        target: &str,
        direction: &str,
        price: Option<&str>,
    ) {
        conn.execute(
            "INSERT INTO watched_stocks (id, ticker, target_price, target_direction) VALUES (?1, ?1, ?2, ?3)",
            [ticker, target, direction],
        )
        .unwrap();
        if let Some(p) = price {
            conn.execute(
                "INSERT INTO stock_data (id, ticker, original_price, currency) VALUES (?1, ?1, ?2, 'USD')",
                [ticker, p],
            )
            .unwrap();
        }
    }

    #[test]
    fn only_targets_crossed_in_their_direction_count() {
        let conn = setup();
        watched(&conn, "CAT", "600", "below", Some("845"));
        watched(&conn, "DIP", "600", "below", Some("598"));
        watched(&conn, "UP", "900", "above", Some("905"));
        watched(&conn, "WAIT", "900", "above", Some("845"));
        watched(&conn, "NOPRICE", "10", "above", None);
        let list = build(&conn, 0).unwrap();
        let tickers: Vec<_> = list.iter().map(|m| m.title.as_str()).collect();
        assert_eq!(tickers, vec!["DIP", "UP"]);
        assert_eq!(list[0].key, "watch_target:DIP:600:below");
        assert_eq!(list[0].amount.as_deref(), Some("600"));
        assert_eq!(list[0].reference_amount.as_deref(), Some("598"));
        assert_eq!(list[0].direction.as_deref(), Some("below"));
        assert_eq!(list[0].currency.as_deref(), Some("USD"));
    }

    /// A target without a direction (the earliest versions) waits for a rise.
    #[test]
    fn a_target_without_a_direction_waits_for_a_rise() {
        let conn = setup();
        conn.execute(
            "INSERT INTO watched_stocks (id, ticker, target_price) VALUES ('OLD', 'OLD', '50')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO stock_data (id, ticker, original_price, currency) VALUES ('OLD', 'OLD', '55', 'USD')",
            [],
        )
        .unwrap();
        let list = build(&conn, 0).unwrap();
        assert_eq!(list[0].key, "watch_target:OLD:50:above");
    }

    #[test]
    fn the_buy_and_the_sell_target_are_each_a_milestone() {
        let conn = setup();
        // NVDA: buy 125 reached (118.6), sell 160 waiting. KO: buy 60 waiting, sell 70 reached.
        watched(&conn, "NVDA", "125", "below", Some("118.6"));
        watched(&conn, "KO", "60", "below", Some("71.2"));
        conn.execute_batch(
            "UPDATE watched_stocks SET second_target_price = '160' WHERE ticker = 'NVDA';
             UPDATE watched_stocks SET second_target_price = '70' WHERE ticker = 'KO';",
        )
        .unwrap();
        let keys: Vec<_> = build(&conn, 0)
            .unwrap()
            .into_iter()
            .map(|m| m.key)
            .collect();
        assert_eq!(
            keys,
            vec!["watch_target:KO:70:above", "watch_target:NVDA:125:below"]
        );

        // A price that is past both (a sell target below the buy target only an older device can
        // leave) is not possible from this version; a price between them crosses neither.
        conn.execute(
            "UPDATE stock_data SET original_price = '140' WHERE ticker = 'NVDA'",
            [],
        )
        .unwrap();
        let keys: Vec<_> = build(&conn, 0)
            .unwrap()
            .into_iter()
            .map(|m| m.key)
            .collect();
        assert_eq!(keys, vec!["watch_target:KO:70:above"]);
    }
}
