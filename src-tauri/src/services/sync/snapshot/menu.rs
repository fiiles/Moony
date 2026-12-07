//! The tracked areas after a join. `user_profile.menu_preferences` is device-local (each device
//! chooses its own menu), so a device that joins keeps the areas it chose for its own, empty
//! profile: a phone set up without "Účty" would hide the vault's bank accounts. A join therefore
//! switches on every menu entry whose data arrived; an entry without data keeps the device's
//! choice, and nothing is switched off.

use rusqlite::{Connection, OptionalExtension};

use crate::error::Result;
use crate::models::MenuPreferences;

/// Each menu entry and the table whose rows mean it has data.
const ENTRY_TABLES: [(&str, &str); 8] = [
    ("bankAccounts", "bank_accounts"),
    ("investments", "stock_investments"),
    ("bonds", "bonds"),
    ("crypto", "crypto_investments"),
    ("otherAssets", "other_assets"),
    ("realEstate", "real_estate"),
    ("loans", "loans"),
    ("insurance", "insurance_policies"),
];

/// Switches on the menu entries whose table has rows (see the module comment). Writes only when
/// something changes; a profile without a row is left alone.
pub(super) fn show_areas_with_data(conn: &Connection) -> Result<()> {
    let stored: Option<Option<String>> = conn
        .query_row(
            "SELECT menu_preferences FROM user_profile LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let Some(stored) = stored else {
        return Ok(());
    };
    let prefs = MenuPreferences::from_stored(stored.as_deref().unwrap_or(""));
    let mut value = serde_json::to_value(&prefs)?;
    let mut changed = false;
    for (entry, table) in ENTRY_TABLES {
        let has_rows: bool =
            conn.query_row(&format!("SELECT EXISTS (SELECT 1 FROM {table})"), [], |r| {
                r.get(0)
            })?;
        if has_rows && value.get(entry) != Some(&serde_json::Value::Bool(true)) {
            value[entry] = serde_json::Value::Bool(true);
            changed = true;
        }
    }
    if changed {
        conn.execute(
            "UPDATE user_profile SET menu_preferences = ?1",
            [serde_json::to_string(&value)?],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup_test_db(menu: &str) -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let mut sql = String::from(
            "CREATE TABLE user_profile (id INTEGER PRIMARY KEY, menu_preferences TEXT);",
        );
        for (_, table) in ENTRY_TABLES {
            sql.push_str(&format!("CREATE TABLE {table} (id TEXT PRIMARY KEY);"));
        }
        conn.execute_batch(&sql).expect("schema");
        conn.execute(
            "INSERT INTO user_profile (id, menu_preferences) VALUES (1, ?1)",
            [menu],
        )
        .expect("profile");
        conn
    }

    fn prefs(conn: &Connection) -> MenuPreferences {
        let json: String = conn
            .query_row("SELECT menu_preferences FROM user_profile", [], |r| {
                r.get(0)
            })
            .expect("prefs");
        MenuPreferences::from_stored(&json)
    }

    const ACCOUNTS_OFF: &str = r#"{"loans":false,"insurance":false,"investments":true,"bonds":true,"realEstate":false,"crypto":true,"otherAssets":true,"bankAccounts":false}"#;

    #[test]
    fn a_joined_area_with_data_is_switched_on() {
        let conn = setup_test_db(ACCOUNTS_OFF);
        conn.execute("INSERT INTO bank_accounts (id) VALUES ('a')", [])
            .expect("account");
        show_areas_with_data(&conn).expect("show");
        let p = prefs(&conn);
        assert!(p.bank_accounts, "the vault's bank accounts are shown");
        assert!(
            !p.loans && !p.insurance && !p.real_estate,
            "areas without data keep the choice"
        );
        assert!(p.investments, "an area already on stays on");
    }

    #[test]
    fn nothing_is_switched_off_and_nothing_written_without_data() {
        let conn = setup_test_db(ACCOUNTS_OFF);
        show_areas_with_data(&conn).expect("show");
        let json: String = conn
            .query_row("SELECT menu_preferences FROM user_profile", [], |r| {
                r.get(0)
            })
            .expect("prefs");
        assert_eq!(json, ACCOUNTS_OFF, "the stored value is untouched");
    }

    #[test]
    fn every_entry_follows_its_own_table() {
        let conn = setup_test_db(
            r#"{"loans":false,"insurance":false,"investments":false,"bonds":false,"realEstate":false,"crypto":false,"otherAssets":false,"bankAccounts":false}"#,
        );
        for (_, table) in ENTRY_TABLES {
            conn.execute(&format!("INSERT INTO {table} (id) VALUES ('x')"), [])
                .expect("row");
        }
        show_areas_with_data(&conn).expect("show");
        assert_eq!(
            serde_json::to_value(prefs(&conn)).expect("json"),
            serde_json::to_value(MenuPreferences::all_enabled()).expect("json")
        );
    }

    #[test]
    fn a_missing_profile_row_is_left_alone() {
        let conn = setup_test_db(ACCOUNTS_OFF);
        conn.execute("DELETE FROM user_profile", [])
            .expect("delete");
        show_areas_with_data(&conn).expect("no profile is fine");
    }
}
