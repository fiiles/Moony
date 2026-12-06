//! Shared helpers for the statement import tests: the CSV import schema plus the
//! institutions table the account match reads (the identifier columns are in the base schema).

use rusqlite::Connection;

use crate::services::csv_import::test_support::setup_import_db;

/// [`setup_import_db`] (accounts `acc-1` and `acc-eur` without identifiers, category
/// `cat-1`, identifier columns included) plus an `institutions` table.
pub fn setup_statement_db() -> Connection {
    let conn = setup_import_db();
    conn.execute_batch(
        r#"
        CREATE TABLE institutions (id TEXT PRIMARY KEY, country TEXT);
        "#,
    )
    .expect("statement schema");
    conn
}
