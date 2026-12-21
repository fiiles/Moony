//! Database migrations for Moony
//!
//! The schema is an append-only list of `(name, sql)` migrations in
//! [`all_migrations`]. `001_initial_schema` is the hand-written baseline of the
//! whole data model: every table and index plus the seed rows of
//! `transaction_categories` and `institutions`. Later changes are appended as
//! new entries.
//!
//! Rules (docs/playbooks/add-db-migration.md):
//! - Migrations are append-only from the baseline: next number + Vec entry.
//! - Never edit or rename an applied migration. Databases track migrations by
//!   name and never re-run one that is recorded.
//! - `schema.snapshot` (same directory) records the schema and seed rows the
//!   chain produces. A test fails on any difference; after an intentional
//!   change regenerate it with
//!   `cargo test regenerate_schema_snapshot -- --ignored`.
//!
//! The runner distinguishes three states of the `_migrations` table:
//! - no rows: the whole chain runs;
//! - only names this build knows: the pending migrations run, each in its own
//!   transaction;
//! - any other name: the database comes from a pre-release build, so the
//!   runner returns an error and executes nothing.

use crate::error::{AppError, Result};
use rusqlite::Connection;

#[cfg(test)]
mod dry_run;

/// Run all database migrations
pub fn run_migrations(conn: &Connection) -> Result<()> {
    run_chain(conn, &all_migrations())
}

fn run_chain(conn: &Connection, migrations: &[(&str, &str)]) -> Result<()> {
    // Create migrations table to track applied migrations
    conn.execute(
        "CREATE TABLE IF NOT EXISTS _migrations (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL UNIQUE,
            applied_at INTEGER NOT NULL DEFAULT (unixepoch())
        )",
        [],
    )?;

    let applied = applied_migration_names(conn)?;
    if has_unknown_name(&applied, migrations) {
        return Err(AppError::Database(
            "This database was created by a pre-release build of Moony and cannot be opened by this version."
                .into(),
        ));
    }

    apply_pending(conn, migrations, &applied)
}

/// True when `applied` holds a name that is not part of `migrations`.
fn has_unknown_name(applied: &[String], migrations: &[(&str, &str)]) -> bool {
    applied
        .iter()
        .any(|name| !migrations.iter().any(|(known, _)| known == name))
}

/// The append-only migration chain, in application order.
fn all_migrations() -> Vec<(&'static str, &'static str)> {
    vec![
        ("001_initial_schema", MIGRATION_001),
        ("002_real_estate_purchase_date", MIGRATION_002),
        ("003_stock_import_batches", MIGRATION_003),
        ("004_stock_quote_currency", MIGRATION_004),
        ("005_milestones", MIGRATION_005),
        ("006_financial_semantics", MIGRATION_006),
        ("007_report_history", MIGRATION_007),
        ("008_import_integrity", MIGRATION_008),
        ("009_scoped_learning", MIGRATION_009),
        ("010_income_categories", MIGRATION_010),
        ("011_fx_eur_reference", MIGRATION_011),
        ("012_retire_czk_caches", MIGRATION_012),
        ("013_cashflow_plan_exclusions", MIGRATION_013),
        ("014_balance_records", MIGRATION_014),
        ("015_one_tag_per_group", MIGRATION_015),
        ("016_mcp_pending_refresh", MIGRATION_016),
        ("017_profile_country", MIGRATION_017),
        ("018_insurance_notice_days", MIGRATION_018),
        ("019_loan_manual_records", MIGRATION_019),
        ("020_bond_purchase_date", MIGRATION_020),
        ("021_encrypted_attachments", MIGRATION_021),
        ("022_profile_theme", MIGRATION_022),
        ("023_stock_splits", MIGRATION_023),
        ("024_categorize_snooze", MIGRATION_024),
        ("025_crypto_yahoo_symbol", MIGRATION_025),
        ("026_spending_plans", MIGRATION_026),
        ("027_stock_dividends", MIGRATION_027),
        ("028_transaction_fee", MIGRATION_028),
        ("029_device_sync", MIGRATION_029),
        ("030_sync_engine", MIGRATION_030),
        ("031_sync_missed_below_barrier", MIGRATION_031),
        ("032_sync_snapshot_too_large", MIGRATION_032),
        ("033_sync_snapshot_barrier", MIGRATION_033),
        ("034_asset_logos", MIGRATION_034),
        ("035_sync_blobs", MIGRATION_035),
        ("036_sync_held_blobs", MIGRATION_036),
        ("037_sync_blobs_refusals", MIGRATION_037),
        ("038_sync_blobs_size", MIGRATION_038),
        ("039_sync_last_complete", MIGRATION_039),
        ("040_sync_device_removal", MIGRATION_040),
        ("041_sync_recovery_kit", MIGRATION_041),
        ("042_sync_range_notes", MIGRATION_042),
        ("043_watch_second_target", MIGRATION_043),
        ("044_sync_takeover", MIGRATION_044),
    ]
}

/// SQL of the migration called `name`, if this build knows it.
pub fn migration_sql(name: &str) -> Option<&'static str> {
    all_migrations()
        .into_iter()
        .find(|(known, _)| *known == name)
        .map(|(_, sql)| sql)
}

/// Names of every migration this build knows, in application order.
pub fn known_migration_names() -> Vec<&'static str> {
    all_migrations().into_iter().map(|(name, _)| name).collect()
}

fn migrations_table_exists(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_migrations'",
        [],
        |_| Ok(true),
    )
    .unwrap_or(false)
}

/// Names recorded in `_migrations` (empty when the table does not exist yet).
pub fn applied_migration_names(conn: &Connection) -> Result<Vec<String>> {
    if !migrations_table_exists(conn) {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare("SELECT name FROM _migrations ORDER BY id")?;
    let rows = stmt.query_map([], |row| row.get(0))?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

/// True when opening this database would run at least one migration. Used
/// by the opener to take a file copy *before* any DDL runs.
pub fn has_pending_migrations(conn: &Connection) -> Result<bool> {
    has_pending(conn, &all_migrations())
}

fn has_pending(conn: &Connection, migrations: &[(&str, &str)]) -> Result<bool> {
    if !migrations_table_exists(conn) {
        // Fresh database: the baseline will run, but there is nothing to back up.
        return Ok(false);
    }
    let applied = applied_migration_names(conn)?;
    if has_unknown_name(&applied, migrations) {
        // The runner refuses such a database without running anything, so
        // there is nothing to back up either.
        return Ok(false);
    }
    Ok(migrations
        .iter()
        .any(|(name, _)| !applied.iter().any(|a| a == name)))
}

/// Apply every migration not yet in `applied`, each in its own transaction:
/// a failing statement rolls back the whole migration and leaves `_migrations`
/// untouched, so the next start retries from a consistent state instead of
/// dying on half-applied DDL.
fn apply_pending(conn: &Connection, migrations: &[(&str, &str)], applied: &[String]) -> Result<()> {
    for (name, sql) in migrations {
        if applied.iter().any(|a| a == name) {
            continue;
        }
        log::info!("[MIGRATION] Applying: {}", name);
        let tx = conn.unchecked_transaction()?;
        let result = tx
            .execute_batch(sql)
            .and_then(|_| tx.execute("INSERT INTO _migrations (name) VALUES (?1)", [name]))
            .map(|_| ());
        if let Err(e) = result {
            drop(tx); // rolls back
            log::error!("[MIGRATION] FAILED: {} ({})", name, e);
            return Err(AppError::Database(format!(
                "Migration {name} failed and was rolled back: {e}"
            )));
        }
        tx.commit()?;
        log::info!("[MIGRATION] Applied: {}", name);
    }
    Ok(())
}

/// `001_initial_schema`: the complete data model. Append a new migration for
/// any change; do not edit this one.
const MIGRATION_001: &str = r#"
-- Moony initial schema: the complete data model, grouped by domain.
--
-- Conventions (docs/architecture/database.md): TEXT UUID primary keys,
-- INTEGER unix-epoch timestamps, money and decimals as TEXT, CZK as the base
-- currency. A table may reference a table defined further down: SQLite
-- resolves foreign keys when a row is written, not when the table is created.

-- ------------------------------------------------------------------------
-- Auth / profile
-- ------------------------------------------------------------------------

-- Key-value app settings (recovery-key hash, CoinGecko API key, ...).
CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Single-row user profile and preferences; also holds the local API server settings.
CREATE TABLE IF NOT EXISTS user_profile (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    surname TEXT NOT NULL,
    email TEXT NOT NULL,
    menu_preferences TEXT DEFAULT '{"loans":true,"insurance":true,"investments":true,"bonds":true,"realEstate":true}',
    currency TEXT NOT NULL DEFAULT 'CZK',
    exclude_personal_real_estate INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    language TEXT NOT NULL DEFAULT 'en',
    coingecko_modal_dismissed INTEGER NOT NULL DEFAULT 0,
    mcp_server_enabled INTEGER NOT NULL DEFAULT 0,
    mcp_server_token TEXT,
    mcp_server_port INTEGER
);

-- ------------------------------------------------------------------------
-- Bank accounts
-- ------------------------------------------------------------------------

-- Banks and other institutions; seeded below.
CREATE TABLE IF NOT EXISTS institutions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    bic TEXT,
    country TEXT,
    logo_url TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Seed: the institutions offered in the account form.
INSERT OR IGNORE INTO institutions (id, name, bic, country, logo_url) VALUES
    ('inst_air_bank', 'Air Bank', 'AIRACZPP', 'CZ', '/bank-logos/air-bank.svg'),
    ('inst_ceska_sporitelna', 'Česká spořitelna', 'GIBACZPX', 'CZ', '/bank-logos/ceska-sporitelna.svg'),
    ('inst_creditas', 'Banka CREDITAS', 'CTASCZ22', 'CZ', '/bank-logos/creditas.svg'),
    ('inst_csob', 'ČSOB', 'CEKOCZPP', 'CZ', '/bank-logos/csob.svg'),
    ('inst_fio', 'Fio banka', 'FIOBCZPP', 'CZ', '/bank-logos/fio.svg'),
    ('inst_ing', 'ING Bank', 'INGBCZPP', 'CZ', '/bank-logos/ing.svg'),
    ('inst_jt_banka', 'J&T Banka', 'JTBPCZPP', 'CZ', '/bank-logos/jt-banka.svg'),
    ('inst_komercni_banka', 'Komerční banka', 'KOMBCZPP', 'CZ', '/bank-logos/komercni-banka.svg'),
    ('inst_max_banka', 'MAX banka', 'EXPNCZPP', 'CZ', '/bank-logos/max-banka.svg'),
    ('inst_moneta', 'MONETA Money Bank', 'AGBACZPP', 'CZ', '/bank-logos/moneta.svg'),
    ('inst_nrb', 'Národní rozvojová banka', 'NROZCZPP', 'CZ', '/bank-logos/nrb.svg'),
    ('inst_other', 'Other', NULL, NULL, NULL),
    ('inst_ppf', 'PPF banka', 'PMBPCZPP', 'CZ', '/bank-logos/ppf.svg'),
    ('inst_raiffeisenbank', 'Raiffeisenbank', 'RZBCCZPP', 'CZ', '/bank-logos/raiffeisenbank.svg'),
    ('inst_revolut', 'Revolut', 'REVOGB21', 'GB', '/bank-logos/revolut.svg'),
    ('inst_trinity', 'Trinity Bank', 'MCEKCZPP', 'CZ', '/bank-logos/trinity.svg'),
    ('inst_unicredit', 'UniCredit Bank', 'BACXCZPP', 'CZ', '/bank-logos/unicredit.svg'),
    ('inst_wise', 'Wise', 'TRWIBEB1XXX', 'BE', '/bank-logos/wise.svg');

CREATE TABLE IF NOT EXISTS bank_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'checking',
    iban TEXT,
    bban TEXT,
    currency TEXT NOT NULL DEFAULT 'CZK',
    balance TEXT NOT NULL DEFAULT '0',
    institution_id TEXT REFERENCES institutions(id),
    external_account_id TEXT,
    data_source TEXT NOT NULL DEFAULT 'manual',
    last_synced_at INTEGER,
    interest_rate TEXT,
    has_zone_designation INTEGER NOT NULL DEFAULT 0,
    termination_date INTEGER,
    exclude_from_balance INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_bank_accounts_institution ON bank_accounts(institution_id);
CREATE INDEX IF NOT EXISTS idx_bank_accounts_type ON bank_accounts(account_type);

-- Tiered interest-rate bands of an account balance.
CREATE TABLE IF NOT EXISTS bank_account_zones (
    id TEXT PRIMARY KEY,
    bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
    from_amount TEXT NOT NULL,
    to_amount TEXT,
    interest_rate TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- One row per CSV upload; deleting a batch removes its transactions.
CREATE TABLE IF NOT EXISTS csv_import_batches (
    id TEXT PRIMARY KEY,
    bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    imported_count INTEGER NOT NULL DEFAULT 0,
    duplicate_count INTEGER NOT NULL DEFAULT 0,
    error_count INTEGER NOT NULL DEFAULT 0,
    imported_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_csv_import_batches_account ON csv_import_batches(bank_account_id);

CREATE TABLE IF NOT EXISTS bank_transactions (
    id TEXT PRIMARY KEY,
    bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
    transaction_id TEXT,
    tx_type TEXT NOT NULL,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL,
    description TEXT,
    counterparty_name TEXT,
    counterparty_iban TEXT,
    booking_date INTEGER NOT NULL,
    value_date INTEGER,
    category_id TEXT REFERENCES transaction_categories(id),
    merchant_category_code TEXT,
    remittance_info TEXT,
    status TEXT NOT NULL DEFAULT 'booked',
    data_source TEXT NOT NULL DEFAULT 'manual',
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    import_batch_id TEXT REFERENCES csv_import_batches(id) ON DELETE CASCADE,
    categorization_source TEXT,
    suggested_category_id TEXT REFERENCES transaction_categories(id),
    UNIQUE(bank_account_id, transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_bank_transactions_account ON bank_transactions(bank_account_id);
CREATE INDEX IF NOT EXISTS idx_bank_transactions_batch ON bank_transactions(import_batch_id);
CREATE INDEX IF NOT EXISTS idx_bank_transactions_category ON bank_transactions(category_id);
CREATE INDEX IF NOT EXISTS idx_bank_transactions_date ON bank_transactions(booking_date);

-- ------------------------------------------------------------------------
-- Categorization
-- ------------------------------------------------------------------------

-- Spending categories: system-seeded plus user-defined.
CREATE TABLE IF NOT EXISTS transaction_categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT,
    color TEXT,
    parent_id TEXT REFERENCES transaction_categories(id),
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_system INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Seed: the system categories.
INSERT OR IGNORE INTO transaction_categories (id, name, icon, color, parent_id, sort_order, is_system) VALUES
    ('cat_dining', 'Dining & Restaurants', 'utensils', '#FF9800', NULL, 2, 1),
    ('cat_entertainment', 'Entertainment', 'film', '#E91E63', NULL, 5, 1),
    ('cat_groceries', 'Groceries', 'shopping-cart', '#4CAF50', NULL, 1, 1),
    ('cat_health', 'Health & Medical', 'heart', '#F44336', NULL, 7, 1),
    ('cat_housing', 'Housing', 'home', '#F59E0B', NULL, 14, 1),
    ('cat_income', 'Income', 'trending-up', '#8BC34A', NULL, 9, 1),
    ('cat_insurance', 'Insurance', 'shield', '#8B5CF6', NULL, 16, 1),
    ('cat_internal_transfers', 'Internal Transfers', 'arrows-right-left', '#94A3B8', NULL, 13, 1),
    ('cat_investments', 'Investments', 'line-chart', '#6366F1', NULL, 11, 1),
    ('cat_loan_payments', 'Loan Payments', 'credit-card', '#EF4444', NULL, 17, 1),
    ('cat_other', 'Other', 'more-horizontal', '#9E9E9E', NULL, 99, 1),
    ('cat_savings', 'Savings', 'piggy-bank', '#22C55E', NULL, 12, 1),
    ('cat_shopping', 'Shopping', 'shopping-bag', '#00BCD4', NULL, 6, 1),
    ('cat_taxes', 'Taxes', 'landmark', '#DC2626', NULL, 15, 1),
    ('cat_transport', 'Transportation', 'car', '#2196F3', NULL, 3, 1),
    ('cat_travel', 'Travel', 'plane', '#3F51B5', NULL, 8, 1),
    ('cat_utilities', 'Utilities', 'zap', '#9C27B0', NULL, 4, 1);

-- Priority-ordered pattern rules.
CREATE TABLE IF NOT EXISTS categorization_rules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    rule_type TEXT NOT NULL,
    pattern TEXT NOT NULL,
    category_id TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 50,
    is_active INTEGER NOT NULL DEFAULT 1,
    stop_processing INTEGER NOT NULL DEFAULT 0,
    is_system INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    iban_pattern TEXT,
    FOREIGN KEY (category_id) REFERENCES transaction_categories(id)
);

CREATE INDEX IF NOT EXISTS idx_categorization_rules_iban ON categorization_rules(iban_pattern) WHERE iban_pattern IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_categorization_rules_priority ON categorization_rules(priority DESC, is_active);

-- Learned payee -> category mappings used by auto-categorization.
CREATE TABLE IF NOT EXISTS learned_payees (
    id TEXT PRIMARY KEY,
    normalized_payee TEXT,
    original_payee TEXT,
    counterparty_iban TEXT,
    category_id TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    FOREIGN KEY (category_id) REFERENCES transaction_categories(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_learned_payees_composite ON learned_payees(normalized_payee, counterparty_iban);
CREATE INDEX IF NOT EXISTS idx_learned_payees_iban_only ON learned_payees(counterparty_iban) WHERE normalized_payee IS NULL;
CREATE INDEX IF NOT EXISTS idx_learned_payees_iban_partial ON learned_payees(counterparty_iban);
CREATE INDEX IF NOT EXISTS idx_learned_payees_payee_default ON learned_payees(normalized_payee) WHERE counterparty_iban IS NULL;

-- ------------------------------------------------------------------------
-- Budgeting
-- ------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS budget_goals (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL REFERENCES transaction_categories(id) ON DELETE CASCADE,
    timeframe TEXT NOT NULL, -- 'monthly', 'quarterly', 'yearly'
    amount TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK',
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(category_id, timeframe)
);

CREATE INDEX IF NOT EXISTS idx_budget_goals_category ON budget_goals(category_id);
CREATE INDEX IF NOT EXISTS idx_budget_goals_timeframe ON budget_goals(timeframe);

-- ------------------------------------------------------------------------
-- Stocks
-- ------------------------------------------------------------------------

-- One row per held ticker; cost basis and average price derive from the transactions.
CREATE TABLE IF NOT EXISTS stock_investments (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL UNIQUE,
    company_name TEXT NOT NULL,
    quantity TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK'
);

CREATE TABLE IF NOT EXISTS investment_transactions (
    id TEXT PRIMARY KEY,
    investment_id TEXT NOT NULL REFERENCES stock_investments(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    ticker TEXT NOT NULL,
    company_name TEXT NOT NULL,
    quantity TEXT NOT NULL,
    price_per_unit TEXT NOT NULL,
    currency TEXT NOT NULL,
    transaction_date INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_investment_transactions_ticker ON investment_transactions(ticker);

-- Fetched quote and company metadata cache.
CREATE TABLE IF NOT EXISTS stock_data (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL UNIQUE,
    original_price TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    price_date INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL DEFAULT (unixepoch()),
    short_name TEXT,
    long_name TEXT,
    sector TEXT,
    industry TEXT,
    pe_ratio TEXT,
    forward_pe TEXT,
    market_cap TEXT,
    beta TEXT,
    fifty_two_week_high TEXT,
    fifty_two_week_low TEXT,
    trailing_dividend_rate TEXT,
    trailing_dividend_yield TEXT,
    ex_dividend_date INTEGER,
    description TEXT,
    exchange TEXT,
    quote_type TEXT,
    metadata_fetched_at INTEGER,
    previous_close TEXT
);

-- Stock Monitor watchlist; prices come from stock_data.
CREATE TABLE IF NOT EXISTS watched_stocks (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL UNIQUE,
    target_price TEXT,
    notes TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Manual price overrides; they win over stock_data at read time.
CREATE TABLE IF NOT EXISTS stock_price_overrides (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL UNIQUE,
    price TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK',
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS dividend_data (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL UNIQUE,
    yearly_dividend_sum TEXT NOT NULL DEFAULT '0',
    currency TEXT NOT NULL DEFAULT 'USD',
    last_fetched_at INTEGER NOT NULL DEFAULT (unixepoch()),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Manual dividend overrides; they win over dividend_data at read time.
CREATE TABLE IF NOT EXISTS dividend_overrides (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL UNIQUE,
    yearly_dividend_sum TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK',
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS stock_tag_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS stock_tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    color TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    group_id TEXT REFERENCES stock_tag_groups(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_stock_tags_group ON stock_tags(group_id);

CREATE TABLE IF NOT EXISTS stock_investment_tags (
    investment_id TEXT NOT NULL REFERENCES stock_investments(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES stock_tags(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (investment_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_stock_investment_tags_investment ON stock_investment_tags(investment_id);
CREATE INDEX IF NOT EXISTS idx_stock_investment_tags_tag ON stock_investment_tags(tag_id);

-- Daily CZK value per ticker.
CREATE TABLE IF NOT EXISTS stock_value_history (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    value_czk TEXT NOT NULL,
    quantity TEXT NOT NULL,
    price TEXT NOT NULL,
    currency TEXT NOT NULL,
    is_stale INTEGER NOT NULL DEFAULT 0,
    UNIQUE(ticker, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_stock_value_history_date ON stock_value_history(recorded_at);
CREATE INDEX IF NOT EXISTS idx_stock_value_history_ticker ON stock_value_history(ticker);
CREATE INDEX IF NOT EXISTS idx_stock_value_history_ticker_date ON stock_value_history(ticker, recorded_at);

-- ------------------------------------------------------------------------
-- Crypto
-- ------------------------------------------------------------------------

-- One row per held crypto asset; cost basis derives from the transactions.
CREATE TABLE IF NOT EXISTS crypto_investments (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL UNIQUE,
    coingecko_id TEXT NOT NULL,
    name TEXT NOT NULL,
    quantity TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK'
);

CREATE TABLE IF NOT EXISTS crypto_transactions (
    id TEXT PRIMARY KEY,
    investment_id TEXT NOT NULL REFERENCES crypto_investments(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    ticker TEXT NOT NULL,
    name TEXT NOT NULL,
    quantity TEXT NOT NULL,
    price_per_unit TEXT NOT NULL,
    currency TEXT NOT NULL,
    transaction_date INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_crypto_transactions_ticker ON crypto_transactions(ticker);

-- Fetched CoinGecko price cache.
CREATE TABLE IF NOT EXISTS crypto_prices (
    id TEXT PRIMARY KEY,
    symbol TEXT NOT NULL UNIQUE,
    coingecko_id TEXT,
    price TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    fetched_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Manual price overrides; they win over crypto_prices at read time.
CREATE TABLE IF NOT EXISTS crypto_price_overrides (
    id TEXT PRIMARY KEY,
    symbol TEXT NOT NULL UNIQUE,
    price TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Daily CZK value per ticker.
CREATE TABLE IF NOT EXISTS crypto_value_history (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    value_czk TEXT NOT NULL,
    quantity TEXT NOT NULL,
    price TEXT NOT NULL,
    currency TEXT NOT NULL,
    is_stale INTEGER NOT NULL DEFAULT 0,
    UNIQUE(ticker, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_crypto_value_history_date ON crypto_value_history(recorded_at);
CREATE INDEX IF NOT EXISTS idx_crypto_value_history_ticker ON crypto_value_history(ticker);
CREATE INDEX IF NOT EXISTS idx_crypto_value_history_ticker_date ON crypto_value_history(ticker, recorded_at);

-- ------------------------------------------------------------------------
-- Bonds
-- ------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS bonds (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    isin TEXT,
    coupon_value TEXT NOT NULL,
    interest_rate TEXT NOT NULL DEFAULT '0',
    maturity_date INTEGER,
    currency TEXT NOT NULL DEFAULT 'CZK',
    quantity TEXT NOT NULL DEFAULT '1',
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ------------------------------------------------------------------------
-- Loans
-- ------------------------------------------------------------------------

-- The outstanding balance is computed on read, never stored.
CREATE TABLE IF NOT EXISTS loans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    principal TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK',
    interest_rate TEXT NOT NULL DEFAULT '0',
    interest_rate_validity_date INTEGER,
    monthly_payment TEXT NOT NULL DEFAULT '0',
    start_date INTEGER NOT NULL DEFAULT (unixepoch()),
    end_date INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    balance_anchor_amount TEXT,
    balance_anchor_date INTEGER
);

-- Extra payments, rate changes and balance checks.
CREATE TABLE IF NOT EXISTS loan_events (
    id TEXT PRIMARY KEY,
    loan_id TEXT NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('extra_payment', 'rate_change', 'balance_check')),
    event_day INTEGER NOT NULL,
    amount TEXT,
    rate TEXT,
    monthly_payment TEXT,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_loan_events_loan ON loan_events(loan_id, event_day);

-- ------------------------------------------------------------------------
-- Real estate
-- ------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS real_estate (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT NOT NULL,
    type TEXT NOT NULL,
    purchase_price TEXT NOT NULL DEFAULT '0',
    purchase_price_currency TEXT NOT NULL DEFAULT 'CZK',
    market_price TEXT NOT NULL DEFAULT '0',
    market_price_currency TEXT NOT NULL DEFAULT 'CZK',
    monthly_rent TEXT,
    monthly_rent_currency TEXT DEFAULT 'CZK',
    recurring_costs TEXT DEFAULT '[]',
    photos TEXT DEFAULT '[]',
    notes TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS real_estate_one_time_costs (
    id TEXT PRIMARY KEY,
    real_estate_id TEXT NOT NULL REFERENCES real_estate(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK',
    date INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Dated market-value estimates; the newest one is mirrored into real_estate.market_price.
CREATE TABLE IF NOT EXISTS real_estate_valuations (
    id TEXT PRIMARY KEY,
    real_estate_id TEXT NOT NULL REFERENCES real_estate(id) ON DELETE CASCADE,
    value TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK',
    valued_at INTEGER NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_real_estate_valuations_asset ON real_estate_valuations(real_estate_id, valued_at);

CREATE TABLE IF NOT EXISTS real_estate_loans (
    real_estate_id TEXT NOT NULL REFERENCES real_estate(id) ON DELETE CASCADE,
    loan_id TEXT NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
    PRIMARY KEY (real_estate_id, loan_id)
);

CREATE TABLE IF NOT EXISTS real_estate_insurances (
    real_estate_id TEXT NOT NULL REFERENCES real_estate(id) ON DELETE CASCADE,
    insurance_id TEXT NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
    PRIMARY KEY (real_estate_id, insurance_id)
);

CREATE TABLE IF NOT EXISTS real_estate_photo_batches (
    id TEXT PRIMARY KEY,
    real_estate_id TEXT NOT NULL REFERENCES real_estate(id) ON DELETE CASCADE,
    photo_date INTEGER NOT NULL,
    description TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_batches_real_estate ON real_estate_photo_batches(real_estate_id);

CREATE TABLE IF NOT EXISTS real_estate_photos (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL REFERENCES real_estate_photo_batches(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    thumbnail_path TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_photos_batch ON real_estate_photos(batch_id);

CREATE TABLE IF NOT EXISTS real_estate_documents (
    id TEXT PRIMARY KEY,
    real_estate_id TEXT NOT NULL REFERENCES real_estate(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    file_path TEXT NOT NULL,
    file_type TEXT NOT NULL DEFAULT 'other',
    file_size INTEGER,
    uploaded_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_real_estate_documents ON real_estate_documents(real_estate_id);

-- ------------------------------------------------------------------------
-- Insurance
-- ------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS insurance_policies (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    provider TEXT NOT NULL,
    policy_name TEXT NOT NULL,
    policy_number TEXT NOT NULL,
    start_date INTEGER NOT NULL,
    end_date INTEGER,
    payment_frequency TEXT NOT NULL,
    one_time_payment TEXT,
    one_time_payment_currency TEXT DEFAULT 'CZK',
    regular_payment TEXT NOT NULL DEFAULT '0',
    regular_payment_currency TEXT NOT NULL DEFAULT 'CZK',
    limits TEXT DEFAULT '[]',
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS insurance_documents (
    id TEXT PRIMARY KEY,
    insurance_id TEXT NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    file_path TEXT NOT NULL,
    file_type TEXT NOT NULL DEFAULT 'other',
    file_size INTEGER,
    uploaded_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_insurance_documents ON insurance_documents(insurance_id);

-- ------------------------------------------------------------------------
-- Other assets
-- ------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS other_assets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    quantity TEXT NOT NULL DEFAULT '0',
    market_price TEXT NOT NULL DEFAULT '0',
    currency TEXT NOT NULL DEFAULT 'CZK',
    average_purchase_price TEXT NOT NULL DEFAULT '0',
    yield_type TEXT NOT NULL DEFAULT 'none',
    yield_value TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS other_asset_transactions (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL REFERENCES other_assets(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    quantity TEXT NOT NULL,
    price_per_unit TEXT NOT NULL,
    currency TEXT NOT NULL,
    transaction_date INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_other_asset_transactions_asset ON other_asset_transactions(asset_id);

-- Dated price-per-unit estimates; the newest one is mirrored into other_assets.market_price.
CREATE TABLE IF NOT EXISTS other_asset_valuations (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL REFERENCES other_assets(id) ON DELETE CASCADE,
    value TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK',
    valued_at INTEGER NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_other_asset_valuations_asset ON other_asset_valuations(asset_id, valued_at);

-- ------------------------------------------------------------------------
-- Portfolio history
-- ------------------------------------------------------------------------

-- Daily net-worth snapshots per asset class, in CZK.
CREATE TABLE IF NOT EXISTS portfolio_metrics_history (
    id TEXT PRIMARY KEY,
    total_savings TEXT NOT NULL,
    total_loans_principal TEXT NOT NULL,
    total_investments TEXT NOT NULL,
    total_crypto TEXT NOT NULL DEFAULT '0',
    total_bonds TEXT NOT NULL,
    total_real_estate_personal TEXT NOT NULL,
    total_real_estate_investment TEXT NOT NULL,
    recorded_at INTEGER NOT NULL DEFAULT (unixepoch()),
    total_other_assets TEXT NOT NULL DEFAULT '0',
    is_stale INTEGER NOT NULL DEFAULT 0,
    investments_by_currency TEXT NOT NULL DEFAULT '{}',
    crypto_by_currency TEXT NOT NULL DEFAULT '{}',
    savings_by_currency TEXT NOT NULL DEFAULT '{}',
    bonds_by_currency TEXT NOT NULL DEFAULT '{}',
    real_estate_by_currency TEXT NOT NULL DEFAULT '{}',
    loans_by_currency TEXT NOT NULL DEFAULT '{}',
    other_assets_by_currency TEXT NOT NULL DEFAULT '{}',
    source TEXT NOT NULL DEFAULT 'live'
);

CREATE INDEX IF NOT EXISTS idx_portfolio_metrics_history_recorded_at ON portfolio_metrics_history(recorded_at);

-- ------------------------------------------------------------------------
-- Currency
-- ------------------------------------------------------------------------

-- Latest ECB rates, persisted for offline use.
CREATE TABLE IF NOT EXISTS exchange_rates (
    currency TEXT PRIMARY KEY,
    rate REAL NOT NULL,
    fetched_at INTEGER NOT NULL
);

-- Daily historical rates for accurate backfills.
CREATE TABLE IF NOT EXISTS exchange_rate_history (
    date INTEGER NOT NULL,
    currency TEXT NOT NULL,
    rate REAL NOT NULL,
    PRIMARY KEY (date, currency)
);

CREATE INDEX IF NOT EXISTS idx_erh_currency_date ON exchange_rate_history(currency, date);

-- ------------------------------------------------------------------------
-- Cashflow / projection
-- ------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS cashflow_items (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CZK',
    frequency TEXT NOT NULL,
    item_type TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    category TEXT NOT NULL DEFAULT 'income'
);

CREATE TABLE IF NOT EXISTS projection_settings (
    id TEXT PRIMARY KEY,
    asset_type TEXT NOT NULL UNIQUE,
    yearly_growth_rate TEXT NOT NULL DEFAULT '0',
    monthly_contribution TEXT NOT NULL DEFAULT '0',
    contribution_currency TEXT NOT NULL DEFAULT 'CZK',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
"#;

/// `002_real_estate_purchase_date`: the day a property was bought, and the
/// first estimate of every asset whose valuation log is still empty.
const MIGRATION_002: &str = r#"
-- A property remembers the day it was bought: the UTC midnight of that day,
-- NULL while unknown. The detail chart starts its value trace there.
ALTER TABLE real_estate ADD COLUMN purchase_date INTEGER;

-- One-time seed of the valuation logs. Creating an asset used to write no row,
-- so the first revaluation overwrote the only record of the original estimate.
-- Every priced asset that has no row yet gets its current price as the first
-- estimate, dated at the UTC day it was created. Assets that already have a log
-- are left alone, and so are unpriced ones.
--
-- The ids are lowercase UUID v4 built in SQL: randomblob() is evaluated for
-- every row, '4' is the version nibble and `random() & 3` picks the variant
-- nibble out of 8, 9, a, b (an & cannot overflow the way abs() can).
INSERT INTO real_estate_valuations (id, real_estate_id, value, currency, valued_at, note, created_at)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
       r.id, trim(r.market_price), upper(r.market_price_currency),
       (r.created_at / 86400) * 86400, NULL, unixepoch()
FROM real_estate r
WHERE CAST(r.market_price AS REAL) > 0
  AND NOT EXISTS (SELECT 1 FROM real_estate_valuations v WHERE v.real_estate_id = r.id);

INSERT INTO other_asset_valuations (id, asset_id, value, currency, valued_at, note, created_at)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
       a.id, trim(a.market_price), upper(a.currency),
       (a.created_at / 86400) * 86400, NULL, unixepoch()
FROM other_assets a
WHERE CAST(a.market_price AS REAL) > 0
  AND NOT EXISTS (SELECT 1 FROM other_asset_valuations v WHERE v.asset_id = a.id);
"#;

/// `003_stock_import_batches`: stock CSV imports are recorded as batches (so
/// they can be undone) and a transaction keeps the id its broker gave it (so a
/// re-imported file is recognised).
const MIGRATION_003: &str = r#"
-- One row per stock CSV import: which file, which source (broker preset or
-- saved format) and how many trades it wrote.
CREATE TABLE IF NOT EXISTS stock_import_batches (
    id TEXT PRIMARY KEY,
    file_name TEXT NOT NULL,
    source TEXT NOT NULL,
    trade_count INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- NULL for every transaction that exists today and for hand-made ones. The
-- batch row may go without its transactions (they stay, unbatched). A
-- REFERENCES column added to an existing table must default to NULL, which
-- both do.
ALTER TABLE investment_transactions ADD COLUMN import_batch_id TEXT REFERENCES stock_import_batches(id) ON DELETE SET NULL;

-- `<source>:<broker's own transaction id>`, NULL when the file had none.
ALTER TABLE investment_transactions ADD COLUMN external_id TEXT;

CREATE INDEX IF NOT EXISTS idx_investment_transactions_batch ON investment_transactions(import_batch_id);
CREATE INDEX IF NOT EXISTS idx_investment_transactions_external ON investment_transactions(external_id);
"#;

/// `004_stock_quote_currency`: the currency code Yahoo reported with a stock's last quote, so a
/// refresh can tell that a ticker's stored history was written in another unit.
const MIGRATION_004: &str = r#"
-- The code Yahoo reported with the last quote of a ticker, as it came ("GBp" for pence, "USD"
-- for a dollar ETF listed in London); NULL until the first refresh after this migration. A
-- refresh compares it with the code of the new quote: a different unit means the stored
-- history was valued wrongly (earlier versions guessed the currency from the ticker suffix, and
-- stored pence as pounds) and is rebuilt. `currency` stays the currency the price is stored in
-- ("GBp" is stored as GBP, a hundredth of the quote).
ALTER TABLE stock_data ADD COLUMN quote_currency TEXT;
"#;

/// `005_milestones`: the direction a watchlist target waits for, the end of an account's
/// promotional rate, and the "done" / "snoozed" state of milestone occurrences
/// (spec 2026-10-05-milestones-design).
const MIGRATION_005: &str = r#"
-- 'below' = waiting for the price to fall to the target (buy / buy more),
-- 'above' = waiting for it to rise (sell); NULL while there is no target.
ALTER TABLE watched_stocks ADD COLUMN target_direction TEXT CHECK (target_direction IN ('below', 'above'));

-- Existing targets: below the stored price means a dip; above it, or no price known,
-- keeps the meaning every earlier version used ("reached" = price at or above).
UPDATE watched_stocks
SET target_direction = CASE
    WHEN (SELECT CAST(sd.original_price AS REAL) FROM stock_data sd WHERE sd.ticker = watched_stocks.ticker)
         > CAST(target_price AS REAL) THEN 'below'
    ELSE 'above'
END
WHERE target_price IS NOT NULL;

-- UTC day an account's promotional interest rate ends; NULL when unknown.
ALTER TABLE bank_accounts ADD COLUMN interest_rate_valid_until INTEGER;

-- One row per milestone occurrence the user marked done (for good) or snoozed
-- (until `until_day`). The key names the occurrence, e.g.
-- 'insurance_anniversary:<policy id>:<day>', so next year's anniversary is a new key.
CREATE TABLE IF NOT EXISTS milestone_states (
    key TEXT PRIMARY KEY,
    state TEXT NOT NULL CHECK (state IN ('done', 'snoozed')),
    until_day INTEGER,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
"#;

/// Persist meaning independently of native transaction direction.
const MIGRATION_006: &str = r#"
ALTER TABLE transaction_categories ADD COLUMN kind TEXT NOT NULL DEFAULT 'expense'
    CHECK (kind IN ('income', 'expense', 'transfer', 'investment', 'financing', 'adjustment'));
UPDATE transaction_categories SET kind = 'income' WHERE id = 'cat_income';
UPDATE transaction_categories SET kind = 'transfer' WHERE id = 'cat_internal_transfers';
UPDATE transaction_categories SET kind = 'investment' WHERE id = 'cat_investments';
ALTER TABLE bank_transactions ADD COLUMN flow_kind TEXT
    CHECK (flow_kind IS NULL OR flow_kind IN ('income', 'expense', 'transfer', 'investment', 'financing', 'adjustment'));
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn report_history_backfills_creation_month_and_is_idempotent() {
        let conn = Connection::open_in_memory().unwrap();
        run_chain(&conn, &all_migrations()[..6]).unwrap();
        conn.execute("INSERT INTO budget_goals(id,category_id,timeframe,amount,currency,created_at) VALUES ('g','cat_groceries','monthly','1000.123','EUR',1705276800)",[]).unwrap();
        run_migrations(&conn).unwrap();
        run_migrations(&conn).unwrap();
        let v: (i64, String, String) = conn
            .query_row(
                "SELECT effective_month,amount,currency FROM budget_goal_versions",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(v, (1704067200, "1000.123".into(), "EUR".into()));
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM budget_goal_versions", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn financial_semantics_upgrade_preserves_legacy_and_rejects_invalid_roles() {
        let conn = Connection::open_in_memory().unwrap();
        run_chain(&conn, &all_migrations()[..5]).unwrap();
        conn.execute(
            "INSERT INTO transaction_categories (id,name) VALUES ('custom-income','Custom income')",
            [],
        )
        .unwrap();
        // Through 006 only: 010 later collapses the investment role into transfer.
        run_chain(&conn, &all_migrations()[..6]).unwrap();
        for (id, expected) in [
            ("cat_income", "income"),
            ("cat_internal_transfers", "transfer"),
            ("cat_investments", "investment"),
            ("custom-income", "expense"),
        ] {
            let role: String = conn
                .query_row(
                    "SELECT kind FROM transaction_categories WHERE id=?1",
                    [id],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(role, expected);
        }
        assert!(conn
            .execute(
                "UPDATE transaction_categories SET kind='bogus' WHERE id='cat_income'",
                []
            )
            .is_err());
        run_migrations(&conn).unwrap();
    }

    fn category(conn: &Connection, id: &str) -> (String, String) {
        conn.query_row(
            "SELECT name, kind FROM transaction_categories WHERE id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    }

    #[test]
    fn income_categories_migration_renames_seeds_and_collapses_roles() {
        let conn = Connection::open_in_memory().unwrap();
        run_chain(&conn, &all_migrations()[..9]).unwrap();
        conn.execute_batch(
            "INSERT INTO transaction_categories (id,name,kind) VALUES
               ('c-inv','Broker','investment'),('c-fin','Mortgage','financing'),('c-adj','Fix','adjustment');
             INSERT INTO bank_accounts (id,name,account_type,balance,currency) VALUES ('a','Main','checking','0','CZK');
             INSERT INTO bank_transactions (id,bank_account_id,tx_type,amount,currency,booking_date,status,data_source,flow_kind)
               VALUES ('t','a','debit','10','CZK',0,'booked','manual','financing');",
        )
        .unwrap();
        run_migrations(&conn).unwrap();

        assert_eq!(
            category(&conn, "cat_income"),
            ("Salary".into(), "income".into())
        );
        assert_eq!(
            category(&conn, "cat_investment_income"),
            ("Investment income".into(), "income".into())
        );
        assert_eq!(
            category(&conn, "cat_other_income"),
            ("Other income".into(), "income".into())
        );
        for id in ["cat_savings", "cat_investments", "c-inv", "c-fin", "c-adj"] {
            assert_eq!(category(&conn, id).1, "transfer", "{id}");
        }
        let flow: String = conn
            .query_row(
                "SELECT flow_kind FROM bank_transactions WHERE id='t'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(flow, "transfer");
        let leftover: i64 = conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM transaction_categories WHERE kind NOT IN ('income','expense','transfer'))
                      + (SELECT COUNT(*) FROM bank_transactions WHERE flow_kind NOT IN ('income','expense','transfer'))",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(leftover, 0);
    }

    #[test]
    fn income_categories_migration_keeps_user_choices() {
        let conn = Connection::open_in_memory().unwrap();
        run_chain(&conn, &all_migrations()[..9]).unwrap();
        conn.execute_batch(
            "UPDATE transaction_categories SET name='Výplata' WHERE id='cat_income';
             UPDATE transaction_categories SET kind='income' WHERE id='cat_savings';",
        )
        .unwrap();
        run_migrations(&conn).unwrap();
        assert_eq!(category(&conn, "cat_income").0, "Výplata");
        assert_eq!(category(&conn, "cat_savings").1, "income");
    }

    /// Path to the schema snapshot, relative to src-tauri/
    const SNAPSHOT_PATH: &str = "src/db/schema.snapshot";

    /// Dump the complete schema and seeded data of a migrated database
    /// in a stable, comparable text form.
    fn dump_schema_and_seed_data(conn: &Connection) -> String {
        let mut out = String::new();

        let mut stmt = conn
            .prepare(
                "SELECT type, name, COALESCE(sql, '') FROM sqlite_master
                 WHERE name NOT LIKE 'sqlite_%' AND name != '_migrations'
                 ORDER BY type, name",
            )
            .expect("prepare sqlite_master query");
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .expect("query sqlite_master");
        for row in rows {
            let (obj_type, name, sql) = row.expect("read sqlite_master row");
            out.push_str(&format!("== {} {} ==\n{}\n\n", obj_type, name, sql.trim()));
        }

        // Seeded data (stable columns only — created_at is insert-time volatile)
        for (table, cols) in [
            (
                "transaction_categories",
                "id, name, icon, color, parent_id, sort_order, is_system, kind",
            ),
            ("institutions", "id, name, bic, country, logo_url"),
        ] {
            out.push_str(&format!("== data {} ==\n", table));
            let mut stmt = conn
                .prepare(&format!("SELECT {} FROM {} ORDER BY id", cols, table))
                .expect("prepare data query");
            let col_count = stmt.column_count();
            let rows = stmt
                .query_map([], move |row| {
                    let mut vals = Vec::with_capacity(col_count);
                    for i in 0..col_count {
                        let v: rusqlite::types::Value = row.get(i)?;
                        vals.push(match v {
                            rusqlite::types::Value::Null => "NULL".to_string(),
                            rusqlite::types::Value::Integer(n) => n.to_string(),
                            rusqlite::types::Value::Real(f) => f.to_string(),
                            rusqlite::types::Value::Text(s) => s,
                            rusqlite::types::Value::Blob(b) => format!("<blob {} bytes>", b.len()),
                        });
                    }
                    Ok(vals.join(" | "))
                })
                .expect("query data");
            for row in rows {
                out.push_str(&row.expect("read data row"));
                out.push('\n');
            }
            out.push('\n');
        }

        out
    }

    /// A migration that only exists inside tests, appended to the real chain
    /// to exercise the "known names, run the pending ones" path. Its number is
    /// far beyond the real chain so the two can never collide.
    const FAKE_NEXT: (&str, &str) = (
        "999_fake_for_tests",
        "CREATE TABLE fake_for_tests (id TEXT PRIMARY KEY);",
    );

    fn chain_with_fake_next() -> Vec<(&'static str, &'static str)> {
        let mut chain = all_migrations();
        chain.push(FAKE_NEXT);
        chain
    }

    fn table_exists(conn: &Connection, name: &str) -> bool {
        conn.query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [name],
            |_| Ok(true),
        )
        .unwrap_or(false)
    }

    /// Regenerate the snapshot after an intentional schema change:
    /// cargo test regenerate_schema_snapshot -- --ignored
    #[test]
    #[ignore]
    fn regenerate_schema_snapshot() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_migrations(&conn).expect("run migrations");
        let dump = dump_schema_and_seed_data(&conn);
        std::fs::write(SNAPSHOT_PATH, &dump).expect("write schema snapshot");
        println!("Schema snapshot written to {}", SNAPSHOT_PATH);
    }

    /// The chain must always produce exactly the schema and seed rows recorded
    /// in `schema.snapshot`.
    #[test]
    fn baseline_matches_schema_snapshot() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_migrations(&conn).expect("run migrations");
        let dump = dump_schema_and_seed_data(&conn);
        let snapshot = std::fs::read_to_string(SNAPSHOT_PATH).expect("read schema snapshot");
        assert_eq!(
            dump, snapshot,
            "Migrated schema differs from schema.snapshot. If this change is intentional, regenerate with: cargo test regenerate_schema_snapshot -- --ignored"
        );
    }

    #[test]
    fn fresh_database_runs_the_chain_and_is_idempotent() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_migrations(&conn).expect("first run");
        assert_eq!(
            applied_migration_names(&conn).expect("applied"),
            known_migration_names()
        );
        // Seed rows: 17 from the baseline, two income categories from 010.
        let categories: i64 = conn
            .query_row("SELECT COUNT(*) FROM transaction_categories", [], |r| {
                r.get(0)
            })
            .expect("count");
        assert_eq!(categories, 19);

        run_migrations(&conn).expect("second run is a no-op");
        assert_eq!(
            applied_migration_names(&conn).expect("applied").len(),
            known_migration_names().len()
        );
    }

    #[test]
    fn known_names_run_only_the_pending_migrations() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_migrations(&conn).expect("baseline");
        // Data written after the baseline must survive a later migration.
        conn.execute(
            "DELETE FROM transaction_categories WHERE id = 'cat_travel'",
            [],
        )
        .expect("delete a system category");

        let chain = chain_with_fake_next();
        let applied = applied_migration_names(&conn).expect("applied");
        apply_pending(&conn, &chain, &applied).expect("pending");

        assert!(table_exists(&conn, "fake_for_tests"));
        let mut expected = known_migration_names();
        expected.push("999_fake_for_tests");
        assert_eq!(applied_migration_names(&conn).expect("applied"), expected);
        let travel: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM transaction_categories WHERE id = 'cat_travel'",
                [],
                |r| r.get(0),
            )
            .expect("count");
        assert_eq!(travel, 0, "the baseline must not run a second time");
    }

    #[test]
    fn unknown_migration_names_are_refused_without_running_anything() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch(
            "CREATE TABLE _migrations (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                applied_at INTEGER NOT NULL DEFAULT (unixepoch())
            );
            INSERT INTO _migrations (name) VALUES ('001_baseline'), ('002_from_another_build');",
        )
        .expect("simulate a database from a pre-release build");

        let err = run_migrations(&conn).expect_err("must refuse");
        assert!(
            err.to_string().contains("pre-release build of Moony"),
            "{err}"
        );
        assert!(
            !table_exists(&conn, "app_config"),
            "nothing may be executed"
        );
        assert_eq!(
            applied_migration_names(&conn).expect("applied"),
            vec!["001_baseline", "002_from_another_build"],
            "_migrations stays untouched"
        );

        // One unknown name is enough, even next to the baseline.
        conn.execute(
            "INSERT INTO _migrations (name) VALUES ('001_initial_schema')",
            [],
        )
        .expect("record baseline");
        assert!(run_migrations(&conn).is_err());
    }

    /// a migration that fails halfway must leave no trace — neither
    /// its first statements nor a `_migrations` row — so the next start can
    /// retry instead of failing on "table already exists".
    #[test]
    fn failing_migration_is_rolled_back_atomically() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch(
            "CREATE TABLE _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, applied_at INTEGER NOT NULL DEFAULT (unixepoch()));",
        )
        .expect("migrations table");

        let bad =
            "CREATE TABLE half_done (id TEXT PRIMARY KEY); INSERT INTO does_not_exist VALUES (1);";
        let err = apply_pending(&conn, &[("900_bad", bad)], &[]).expect_err("must fail");
        assert!(err.to_string().contains("900_bad"), "{err}");

        assert!(
            !table_exists(&conn, "half_done"),
            "first statement must be rolled back"
        );
        let recorded: i64 = conn
            .query_row("SELECT COUNT(*) FROM _migrations", [], |r| r.get(0))
            .expect("count");
        assert_eq!(recorded, 0);

        // A good migration afterwards still applies normally.
        apply_pending(
            &conn,
            &[("901_good", "CREATE TABLE fine (id TEXT PRIMARY KEY);")],
            &[],
        )
        .expect("good migration");
        let recorded: i64 = conn
            .query_row("SELECT COUNT(*) FROM _migrations", [], |r| r.get(0))
            .expect("count");
        assert_eq!(recorded, 1);
    }

    #[test]
    fn has_pending_migrations_reports_fresh_and_outdated_databases() {
        let conn = Connection::open_in_memory().expect("db");
        // No _migrations table yet: nothing to back up (baseline creates everything).
        assert!(!has_pending_migrations(&conn).expect("fresh"));

        run_migrations(&conn).expect("migrate");
        assert!(!has_pending_migrations(&conn).expect("current"));

        // A later migration appears in the chain: the opener must take a backup first.
        let chain = chain_with_fake_next();
        assert!(has_pending(&conn, &chain).expect("outdated"));

        // Once applied, nothing is pending any more.
        let applied = applied_migration_names(&conn).expect("applied");
        apply_pending(&conn, &chain, &applied).expect("apply");
        assert!(!has_pending(&conn, &chain).expect("up to date"));

        // A database from a pre-release build is refused, not backed up.
        conn.execute(
            "INSERT INTO _migrations (name) VALUES ('900_from_the_future')",
            [],
        )
        .expect("unknown name");
        assert!(!has_pending(&conn, &chain).expect("unknown names"));
    }

    // ---- 002_real_estate_purchase_date ------------------------------------

    /// A database as 0.9.0 left it: the baseline only, nothing newer applied.
    fn database_at_baseline() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()[..1]).expect("baseline");
        conn
    }

    fn add_property(conn: &Connection, id: &str, price: &str, currency: &str, created_at: i64) {
        conn.execute(
            "INSERT INTO real_estate (id, name, address, type, market_price, market_price_currency, created_at, updated_at)
             VALUES (?1, ?1, 'Somewhere 1', 'investment', ?2, ?3, ?4, ?4)",
            rusqlite::params![id, price, currency, created_at],
        )
        .expect("insert property");
    }

    fn add_other_asset(conn: &Connection, id: &str, price: &str, currency: &str, created_at: i64) {
        conn.execute(
            "INSERT INTO other_assets (id, name, market_price, currency, created_at, updated_at)
             VALUES (?1, ?1, ?2, ?3, ?4, ?4)",
            rusqlite::params![id, price, currency, created_at],
        )
        .expect("insert other asset");
    }

    /// One valuation row as `(id, value, currency, valued_at, note, created_at)`.
    type ValuationRow = (String, String, String, i64, Option<String>, i64);

    fn valuation_rows(
        conn: &Connection,
        table: &str,
        fk: &str,
        asset_id: &str,
    ) -> Vec<ValuationRow> {
        let mut stmt = conn
            .prepare(&format!(
                "SELECT id, value, currency, valued_at, note, created_at FROM {table}
                 WHERE {fk} = ?1 ORDER BY valued_at, created_at"
            ))
            .expect("prepare valuation query");
        let rows = stmt
            .query_map([asset_id], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            })
            .expect("query valuations");
        rows.map(|r| r.expect("valuation row")).collect()
    }

    fn count_rows(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .expect("count")
    }

    const RE_LOG: (&str, &str) = ("real_estate_valuations", "real_estate_id");
    const OA_LOG: (&str, &str) = ("other_asset_valuations", "asset_id");

    #[test]
    fn purchase_date_column_is_added_and_empty_for_existing_properties() {
        let conn = database_at_baseline();
        add_property(&conn, "flat", "3480000", "CZK", 1_700_000_123);

        run_migrations(&conn).expect("migrate to the current chain");

        let purchase_date: Option<i64> = conn
            .query_row(
                "SELECT purchase_date FROM real_estate WHERE id = 'flat'",
                [],
                |r| r.get(0),
            )
            .expect("purchase_date exists");
        assert_eq!(
            purchase_date, None,
            "an existing property has no known purchase date"
        );
        assert!(known_migration_names().contains(&"002_real_estate_purchase_date"));
        assert_eq!(
            applied_migration_names(&conn).expect("applied"),
            known_migration_names()
        );
    }

    /// The reported bug: nothing wrote a row when an asset was created, so the
    /// first revaluation overwrote the only record of the original estimate.
    #[test]
    fn seed_writes_the_first_estimate_of_priced_assets_without_a_log() {
        let conn = database_at_baseline();
        // 2023-11-14 22:15:23 UTC: the seeded estimate belongs to that day's midnight.
        let created = 1_700_000_123;
        let day = 1_699_920_000;
        add_property(&conn, "flat", " 3480000.50 ", "eur", created);
        add_other_asset(&conn, "gold", "62000", "CZK", created);

        run_migrations(&conn).expect("migrate");

        let flat = valuation_rows(&conn, RE_LOG.0, RE_LOG.1, "flat");
        assert_eq!(flat.len(), 1);
        let (_, value, currency, valued_at, note, created_at) = &flat[0];
        assert_eq!(
            value, "3480000.50",
            "the price is stored trimmed, like add_valuation does"
        );
        assert_eq!(currency, "EUR");
        assert_eq!(
            *valued_at, day,
            "dated at the UTC day the asset was created"
        );
        assert_eq!(*note, None);
        assert!(
            *created_at > created,
            "the row itself is created by the migration, now"
        );

        let gold = valuation_rows(&conn, OA_LOG.0, OA_LOG.1, "gold");
        assert_eq!(gold.len(), 1);
        assert_eq!(gold[0].1, "62000");
        assert_eq!(gold[0].2, "CZK");
        assert_eq!(gold[0].3, day);
    }

    #[test]
    fn seed_leaves_existing_logs_untouched_and_skips_unpriced_assets() {
        let conn = database_at_baseline();
        let created = 1_700_000_123;
        add_property(&conn, "logged", "5000000", "CZK", created);
        add_property(&conn, "zero", "0", "CZK", created);
        add_property(&conn, "blank", "", "CZK", created);
        add_other_asset(&conn, "logged-asset", "70000", "CZK", created);
        add_other_asset(&conn, "zero-asset", "0", "CZK", created);
        // A revaluation written by 0.9.0: it must survive as the only row of its asset.
        conn.execute(
            "INSERT INTO real_estate_valuations (id, real_estate_id, value, currency, valued_at, note, created_at)
             VALUES ('old-row', 'logged', '5000000', 'CZK', 1799971200, 'my estimate', 1800000000)",
            [],
        )
        .expect("existing valuation");
        conn.execute(
            "INSERT INTO other_asset_valuations (id, asset_id, value, currency, valued_at, note, created_at)
             VALUES ('old-asset-row', 'logged-asset', '70000', 'CZK', 1749945600, NULL, 1750000000)",
            [],
        )
        .expect("existing asset valuation");

        run_migrations(&conn).expect("migrate");

        let logged = valuation_rows(&conn, RE_LOG.0, RE_LOG.1, "logged");
        assert_eq!(
            logged.len(),
            1,
            "a property that has a log gets no second row"
        );
        assert_eq!(logged[0].0, "old-row");
        assert_eq!(logged[0].4.as_deref(), Some("my estimate"));
        assert_eq!(valuation_rows(&conn, RE_LOG.0, RE_LOG.1, "zero").len(), 0);
        assert_eq!(valuation_rows(&conn, RE_LOG.0, RE_LOG.1, "blank").len(), 0);

        let logged_asset = valuation_rows(&conn, OA_LOG.0, OA_LOG.1, "logged-asset");
        assert_eq!(logged_asset.len(), 1);
        assert_eq!(logged_asset[0].0, "old-asset-row");
        assert_eq!(
            valuation_rows(&conn, OA_LOG.0, OA_LOG.1, "zero-asset").len(),
            0
        );

        assert_eq!(count_rows(&conn, "real_estate_valuations"), 1);
        assert_eq!(count_rows(&conn, "other_asset_valuations"), 1);

        // The migration is recorded: a second start does not seed again.
        run_migrations(&conn).expect("second run is a no-op");
        assert_eq!(count_rows(&conn, "real_estate_valuations"), 1);
    }

    #[test]
    fn seeded_ids_are_distinct_lowercase_uuid_v4s() {
        let conn = database_at_baseline();
        for i in 0..40 {
            add_property(
                &conn,
                &format!("flat-{i}"),
                "1000000",
                "CZK",
                1_700_000_000 + i,
            );
            add_other_asset(
                &conn,
                &format!("asset-{i}"),
                "100",
                "CZK",
                1_700_000_000 + i,
            );
        }

        run_migrations(&conn).expect("migrate");

        let mut ids: Vec<String> = Vec::new();
        for table in ["real_estate_valuations", "other_asset_valuations"] {
            let mut stmt = conn
                .prepare(&format!("SELECT id FROM {table}"))
                .expect("prepare");
            let rows = stmt.query_map([], |r| r.get::<_, String>(0)).expect("ids");
            ids.extend(rows.map(|r| r.expect("id")));
        }
        assert_eq!(ids.len(), 80);
        for id in &ids {
            let parsed = uuid::Uuid::parse_str(id).expect("a UUID");
            assert_eq!(parsed.get_version_num(), 4, "{id}");
            assert_eq!(parsed.get_variant(), uuid::Variant::RFC4122, "{id}");
            assert_eq!(
                &parsed.hyphenated().to_string(),
                id,
                "lowercase, hyphenated: {id}"
            );
        }
        let distinct: std::collections::HashSet<&String> = ids.iter().collect();
        assert_eq!(distinct.len(), ids.len(), "every row gets its own id");
    }

    #[test]
    fn seed_runs_on_an_empty_database_without_rows_to_seed() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_migrations(&conn).expect("fresh database");
        assert_eq!(count_rows(&conn, "real_estate_valuations"), 0);
        assert_eq!(count_rows(&conn, "other_asset_valuations"), 0);
    }

    fn database_before_014() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "014_balance_records")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn
    }

    #[test]
    fn migration_014_backfills_one_record_per_dated_balance() {
        let conn = database_before_014();
        conn.execute_batch(
            "INSERT INTO bank_accounts (id, name, currency, balance, balance_as_of, updated_at)
                VALUES ('dated', 'Dated', 'EUR', '1200.50', 1767312000, 1767400000);
             INSERT INTO bank_accounts (id, name, currency, balance, balance_as_of, updated_at)
                VALUES ('undated', 'Undated', 'CZK', '999', NULL, 1767400000);",
        )
        .expect("accounts");
        run_migrations(&conn).expect("migrate to the current chain");

        let rows: Vec<(String, String, String, i64, String, i64)> = conn
            .prepare(
                "SELECT bank_account_id, amount, currency, as_of, source, recorded_at
                 FROM bank_balance_records ORDER BY bank_account_id",
            )
            .expect("select")
            .query_map([], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            })
            .expect("rows")
            .collect::<std::result::Result<Vec<_>, _>>()
            .expect("rows");
        assert_eq!(
            rows,
            vec![(
                "dated".to_string(),
                "1200.50".to_string(),
                "EUR".to_string(),
                1767312000,
                "manual".to_string(),
                1767400000
            )]
        );
        let id: String = conn
            .query_row("SELECT id FROM bank_balance_records", [], |r| r.get(0))
            .expect("id");
        assert_eq!(id.len(), 36, "ids are lowercase UUID v4 strings: {id}");
        // One record per account and day
        assert!(conn
            .execute(
                "INSERT INTO bank_balance_records (id, bank_account_id, amount, currency, as_of, source)
                 VALUES ('dup', 'dated', '1', 'EUR', 1767312000, 'manual')",
                [],
            )
            .is_err());
    }

    fn database_before_015() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("foreign keys");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "015_one_tag_per_group")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn
    }

    fn tag_assignments(conn: &Connection) -> Vec<(String, String)> {
        conn.prepare(
            "SELECT investment_id, tag_id FROM stock_investment_tags
             ORDER BY investment_id, tag_id",
        )
        .expect("select")
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .expect("rows")
        .collect::<std::result::Result<Vec<_>, _>>()
        .expect("rows")
    }

    #[test]
    fn migration_015_keeps_the_first_tag_of_each_group_per_position() {
        let conn = database_before_015();
        conn.execute_batch(
            "INSERT INTO stock_tag_groups (id, name) VALUES ('g1', 'Strategy'), ('g2', 'Region');
             INSERT INTO stock_tags (id, name, group_id) VALUES
                ('a', 'Alfa', 'g1'), ('b', 'Beta', 'g1'), ('c', 'Gama', 'g2'),
                ('d', 'Delta', NULL), ('e', 'Echo', 'g1');
             INSERT INTO stock_investments (id, ticker, company_name, quantity, currency) VALUES
                ('i1', 'AAA', 'AAA', '1', 'USD'), ('i2', 'BBB', 'BBB', '1', 'USD'),
                ('i3', 'CCC', 'CCC', '1', 'USD');
             INSERT INTO stock_investment_tags (investment_id, tag_id, created_at) VALUES
                ('i1', 'b', 100), ('i1', 'a', 200), ('i1', 'c', 50), ('i1', 'd', 10),
                ('i2', 'a', 100), ('i2', 'b', 100), ('i2', 'e', 100),
                ('i3', 'e', 300);",
        )
        .expect("seed");

        run_migrations(&conn).expect("migrate to the current chain");

        let pairs: Vec<(&str, &str)> = [
            // i1: the older Beta wins over Alfa; Gama (other group) and Delta (no group) stay.
            ("i1", "b"),
            ("i1", "c"),
            ("i1", "d"),
            // i2: all equally old, Alfa sorts first.
            ("i2", "a"),
            // i3: a single tag is untouched.
            ("i3", "e"),
        ]
        .into();
        assert_eq!(
            tag_assignments(&conn),
            pairs
                .into_iter()
                .map(|(i, t)| (i.to_string(), t.to_string()))
                .collect::<Vec<_>>()
        );
        // The tags themselves stay.
        let tags: i64 = conn
            .query_row("SELECT COUNT(*) FROM stock_tags", [], |r| r.get(0))
            .expect("count");
        assert_eq!(tags, 5);
    }

    #[test]
    fn migration_015_changes_no_schema_and_is_idempotent() {
        let conn = database_before_015();
        conn.execute_batch(
            "INSERT INTO stock_tag_groups (id, name) VALUES ('g1', 'Strategy');
             INSERT INTO stock_tags (id, name, group_id) VALUES ('a', 'Alfa', 'g1'), ('b', 'Beta', 'g1');
             INSERT INTO stock_investments (id, ticker, company_name, quantity, currency)
                VALUES ('i1', 'AAA', 'AAA', '1', 'USD');
             INSERT INTO stock_investment_tags (investment_id, tag_id, created_at)
                VALUES ('i1', 'a', 5), ('i1', 'b', 5);",
        )
        .expect("seed");
        run_migrations(&conn).expect("first run");
        run_migrations(&conn).expect("second run");
        assert_eq!(
            tag_assignments(&conn),
            vec![("i1".to_string(), "a".to_string())]
        );
    }
}

/// Tests of `003_stock_import_batches`. A module of its own so they do not
/// share a hunk with the tests of the migrations added around it.
#[cfg(test)]
mod stock_import_batch_tests {
    use super::*;

    fn table_exists(conn: &Connection, name: &str) -> bool {
        conn.query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [name],
            |_| Ok(true),
        )
        .unwrap_or(false)
    }

    /// A database as it was before `003`: every migration that comes earlier in
    /// the chain, with foreign keys on, as the app opens it.
    fn database_before_003() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("foreign keys");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "003_stock_import_batches")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn
    }

    fn rows_in(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .expect("count")
    }

    fn add_position(conn: &Connection, id: &str, ticker: &str) {
        conn.execute(
            "INSERT INTO stock_investments (id, ticker, company_name, quantity, currency)
             VALUES (?1, ?2, ?2, '10', 'USD')",
            rusqlite::params![id, ticker],
        )
        .expect("insert position");
    }

    fn add_transaction(conn: &Connection, id: &str, position: &str) -> rusqlite::Result<usize> {
        conn.execute(
            "INSERT INTO investment_transactions
                 (id, investment_id, type, ticker, company_name, quantity, price_per_unit, currency, transaction_date)
             VALUES (?1, ?2, 'buy', 'AAPL', 'Apple', '10', '100', 'USD', 1700000000)",
            rusqlite::params![id, position],
        )
    }

    fn column_names(conn: &Connection, table: &str) -> Vec<String> {
        let mut stmt = conn
            .prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
            .expect("table_info");
        let rows = stmt.query_map([], |r| r.get::<_, String>(0)).expect("rows");
        rows.map(|r| r.expect("name")).collect()
    }

    fn index_exists(conn: &Connection, name: &str) -> bool {
        conn.query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1",
            [name],
            |_| Ok(true),
        )
        .unwrap_or(false)
    }

    #[test]
    fn batch_columns_are_added_and_existing_transactions_stay_unbatched() {
        let conn = database_before_003();
        add_position(&conn, "pos-1", "AAPL");
        add_transaction(&conn, "tx-1", "pos-1").expect("existing transaction");
        assert!(!table_exists(&conn, "stock_import_batches"));

        run_migrations(&conn).expect("migrate to the current chain");

        assert!(table_exists(&conn, "stock_import_batches"));
        assert_eq!(rows_in(&conn, "stock_import_batches"), 0);
        let columns = column_names(&conn, "investment_transactions");
        assert!(
            columns.contains(&"import_batch_id".to_string()),
            "{columns:?}"
        );
        assert!(columns.contains(&"external_id".to_string()), "{columns:?}");
        assert!(index_exists(&conn, "idx_investment_transactions_batch"));
        assert!(index_exists(&conn, "idx_investment_transactions_external"));

        // The transaction written before the migration is untouched and has no batch.
        let (quantity, batch, external): (String, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT quantity, import_batch_id, external_id FROM investment_transactions WHERE id = 'tx-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("existing row");
        assert_eq!(quantity, "10");
        assert_eq!(batch, None);
        assert_eq!(external, None);
        assert_eq!(rows_in(&conn, "investment_transactions"), 1);
        assert_eq!(
            applied_migration_names(&conn).expect("applied"),
            known_migration_names()
        );
    }

    #[test]
    fn a_transaction_needs_an_existing_batch_and_outlives_its_deletion() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("foreign keys");
        run_migrations(&conn).expect("migrate");
        add_position(&conn, "pos-1", "AAPL");

        // A batch that does not exist cannot be referenced.
        let err = conn
            .execute(
                "INSERT INTO investment_transactions
                     (id, investment_id, type, ticker, company_name, quantity, price_per_unit, currency, transaction_date, import_batch_id)
                 VALUES ('tx-bad', 'pos-1', 'buy', 'AAPL', 'Apple', '1', '1', 'USD', 1700000000, 'no-such-batch')",
                [],
            )
            .expect_err("dangling batch reference");
        assert!(err.to_string().contains("FOREIGN KEY"), "{err}");

        conn.execute(
            "INSERT INTO stock_import_batches (id, file_name, source, trade_count) VALUES ('b-1', 'xtb.csv', 'xtb', 1)",
            [],
        )
        .expect("batch");
        conn.execute(
            "INSERT INTO investment_transactions
                 (id, investment_id, type, ticker, company_name, quantity, price_per_unit, currency, transaction_date, import_batch_id, external_id)
             VALUES ('tx-1', 'pos-1', 'buy', 'AAPL', 'Apple', '1', '1', 'USD', 1700000000, 'b-1', 'xtb:123')",
            [],
        )
        .expect("batched transaction");

        // Deleting the batch row keeps the transaction and clears the link.
        conn.execute("DELETE FROM stock_import_batches WHERE id = 'b-1'", [])
            .expect("delete batch");
        let (batch, external): (Option<String>, Option<String>) = conn
            .query_row(
                "SELECT import_batch_id, external_id FROM investment_transactions WHERE id = 'tx-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("transaction survives");
        assert_eq!(batch, None, "ON DELETE SET NULL");
        assert_eq!(external.as_deref(), Some("xtb:123"));
    }

    #[test]
    fn a_batch_row_stamps_its_creation_time() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_migrations(&conn).expect("migrate");
        conn.execute(
            "INSERT INTO stock_import_batches (id, file_name, source, trade_count) VALUES ('b-1', 'file.csv', 'custom', 0)",
            [],
        )
        .expect("batch");
        let created_at: i64 = conn
            .query_row(
                "SELECT created_at FROM stock_import_batches WHERE id = 'b-1'",
                [],
                |r| r.get(0),
            )
            .expect("created_at");
        assert!(
            created_at > 1_700_000_000,
            "unixepoch() default: {created_at}"
        );
    }

    /// The stock import services run on the schema the chain really produces
    /// (the service tests use hand-written minimal schemas): foreign keys on,
    /// real tag tables, real `app_config`.
    #[test]
    fn a_stock_import_round_trips_on_the_migrated_schema() {
        use crate::services::investments::{bulk_create_stock_transactions, BulkStockRow};
        use crate::services::stock_import::simulate::test_db::{
            buy, config, day, parsed, sell, with_id,
        };
        use crate::services::stock_import::{batches, formats, import, preview};

        let mut conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("foreign keys");
        run_migrations(&conn).expect("migrate");

        // A position that exists before the import: 5 MSFT, bought by hand.
        bulk_create_stock_transactions(
            &mut conn,
            &[BulkStockRow {
                ticker: "MSFT".into(),
                company_name: Some("Microsoft".into()),
                tx_type: "buy".into(),
                quantity: "5".into(),
                price_per_unit: "300".into(),
                currency: "USD".into(),
                transaction_date: day(-10),
                fee: None,
                external_id: None,
                allow_duplicate: false,
            }],
            None,
        )
        .expect("existing position");

        let file = || {
            parsed(vec![
                with_id(buy(2, day(0), "AAPL", 10.0, 100.0), "1"),
                with_id(sell(3, day(2), "AAPL", 4.0, 120.0), "2"),
                with_id(buy(4, day(1), "MSFT", 3.0, 310.0), "3"),
                with_id(buy(5, day(-10), "MSFT", 5.0, 300.0), "9"), // the hand-made one
            ])
        };
        let cfg = config("xtb");

        let dry_run = preview::preview(&conn, &file(), &cfg).expect("preview");
        assert_eq!(dry_run.counts.will_import, 3);
        assert_eq!(dry_run.counts.duplicates, 1);
        assert_eq!(
            rows_in(&conn, "stock_import_batches"),
            0,
            "a preview writes nothing"
        );

        let result = import::import(&mut conn, &file(), &cfg, "xtb.csv").expect("import");
        assert_eq!(result.imported, 3);
        assert_eq!(result.duplicates, 1);
        assert_eq!(result.new_positions, vec!["AAPL"]);
        assert_eq!(result.updated_positions, vec!["MSFT"]);
        let batch_id = result.batch_id.expect("batch");
        let stamped: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM investment_transactions
                 WHERE import_batch_id = ?1 AND external_id LIKE 'xtb:%'",
                [&batch_id],
                |r| r.get(0),
            )
            .expect("stamped rows");
        assert_eq!(stamped, 3);
        fn quantity(conn: &Connection, ticker: &str) -> String {
            conn.query_row(
                "SELECT quantity FROM stock_investments WHERE ticker = ?1",
                [ticker],
                |r| r.get(0),
            )
            .expect("position")
        }
        assert_eq!(quantity(&conn, "AAPL"), "6");
        assert_eq!(quantity(&conn, "MSFT"), "8");

        // The same file again: only duplicates, no new batch.
        let again = import::import(&mut conn, &file(), &cfg, "xtb.csv").expect("re-import");
        assert_eq!((again.imported, again.duplicates), (0, 4));
        assert_eq!(again.batch_id, None);
        assert_eq!(batches::list_batches(&conn).expect("batches").len(), 1);

        // Undo: the position the import created goes with its tags, the other stays.
        conn.execute(
            "INSERT INTO stock_tags (id, name) VALUES ('tag-1', 'Growth')",
            [],
        )
        .expect("tag");
        conn.execute(
            "INSERT INTO stock_investment_tags (investment_id, tag_id)
             SELECT id, 'tag-1' FROM stock_investments",
            [],
        )
        .expect("tag both positions");
        let undone = batches::undo_batch(&mut conn, &batch_id).expect("undo");
        assert_eq!(undone.removed, 3);
        assert_eq!(undone.removed_positions, vec!["AAPL"]);
        assert_eq!(undone.tickers, vec!["AAPL", "MSFT"]);
        assert_eq!(undone.earliest_day, Some(day(0)));
        assert_eq!(rows_in(&conn, "stock_investments"), 1);
        assert_eq!(
            rows_in(&conn, "stock_investment_tags"),
            1,
            "only the survivor's"
        );
        assert_eq!(rows_in(&conn, "stock_import_batches"), 0);
        assert_eq!(rows_in(&conn, "investment_transactions"), 1);
        assert_eq!(quantity(&conn, "MSFT"), "5");

        // Saved formats live in the real app_config.
        let headers = vec!["Date".to_string(), "Ticker".to_string()];
        let saved = formats::save_format(&conn, "Mine", &headers, &config("custom")).expect("save");
        assert_eq!(
            formats::list_formats(&conn).expect("list"),
            vec![saved.clone()]
        );
        formats::delete_format(&conn, &saved.id).expect("delete");
        assert!(formats::list_formats(&conn).expect("list").is_empty());
    }
}

/// Tests of `004_stock_quote_currency`. A module of its own, like the one above.
#[cfg(test)]
mod stock_quote_currency_tests {
    use super::*;

    /// A database as it was before `004`: every migration that comes earlier in the chain.
    fn database_before_004() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "004_stock_quote_currency")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn
    }

    fn quote_currency(conn: &Connection, ticker: &str) -> Option<String> {
        conn.query_row(
            "SELECT quote_currency FROM stock_data WHERE ticker = ?1",
            [ticker],
            |r| r.get(0),
        )
        .expect("quote_currency exists")
    }

    #[test]
    fn the_column_is_added_and_empty_for_quotes_stored_before() {
        let conn = database_before_004();
        conn.execute(
            "INSERT INTO stock_data (id, ticker, original_price, currency, price_date)
             VALUES ('sd1', 'BARC.L', '443.65', 'GBP', 1700000000)",
            [],
        )
        .expect("a quote stored by an earlier version");
        assert!(
            conn.prepare("SELECT quote_currency FROM stock_data")
                .is_err(),
            "the column does not exist yet"
        );

        run_migrations(&conn).expect("migrate to the current chain");

        // Nothing is known about the unit of that quote: NULL, not a guess.
        assert_eq!(quote_currency(&conn, "BARC.L"), None);
        let (price, currency): (String, String) = conn
            .query_row(
                "SELECT original_price, currency FROM stock_data WHERE ticker = 'BARC.L'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("the quote itself is untouched");
        assert_eq!((price.as_str(), currency.as_str()), ("443.65", "GBP"));
        assert!(known_migration_names().contains(&"004_stock_quote_currency"));
        assert_eq!(
            applied_migration_names(&conn).expect("applied"),
            known_migration_names()
        );
    }

    #[test]
    fn a_new_quote_row_can_record_the_code_as_reported() {
        let conn = database_before_004();
        run_migrations(&conn).expect("migrate");
        conn.execute(
            "INSERT INTO stock_data (id, ticker, original_price, currency, price_date, quote_currency)
             VALUES ('sd1', 'CSPX.L', '832.99', 'USD', 1700000000, 'USD')",
            [],
        )
        .expect("insert");
        assert_eq!(quote_currency(&conn, "CSPX.L").as_deref(), Some("USD"));
    }
}

/// Tests of `005_milestones`. A module of its own, like the ones above.
#[cfg(test)]
mod migration_005 {
    use super::*;

    /// A database as it was before `005`: every migration that comes earlier in the chain.
    fn database_before_005() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "005_milestones")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn
    }

    fn direction(conn: &Connection, ticker: &str) -> Option<String> {
        conn.query_row(
            "SELECT target_direction FROM watched_stocks WHERE ticker = ?1",
            [ticker],
            |r| r.get(0),
        )
        .expect("watched row")
    }

    #[test]
    fn existing_targets_get_a_direction_from_the_stored_price() {
        let conn = database_before_005();
        conn.execute_batch(
            "INSERT INTO stock_data (id, ticker, original_price, currency, price_date) VALUES
                ('sd1', 'CAT', '845', 'USD', 1700000000),
                ('sd2', 'AAPL', '200', 'USD', 1700000000);
             INSERT INTO watched_stocks (id, ticker, target_price) VALUES
                ('w1', 'CAT', '600'),
                ('w2', 'AAPL', '250'),
                ('w3', 'NOPRICE', '10'),
                ('w4', 'NOTARGET', NULL);",
        )
        .expect("rows written by an earlier version");

        run_migrations(&conn).expect("migrate to the current chain");

        // Below the price: waiting for a dip. Above it, or no price known: the old meaning.
        assert_eq!(direction(&conn, "CAT").as_deref(), Some("below"));
        assert_eq!(direction(&conn, "AAPL").as_deref(), Some("above"));
        assert_eq!(direction(&conn, "NOPRICE").as_deref(), Some("above"));
        assert_eq!(direction(&conn, "NOTARGET"), None);
    }

    #[test]
    fn promo_rate_end_and_milestone_states_exist() {
        let conn = database_before_005();
        run_migrations(&conn).expect("migrate");
        conn.execute(
            "INSERT INTO bank_accounts (id, name, interest_rate_valid_until) VALUES ('a1', 'Spořák', 1790000000)",
            [],
        )
        .expect("the promo rate end column exists");
        conn.execute(
            "INSERT INTO milestone_states (key, state, until_day) VALUES ('backup_stale', 'snoozed', 1790000000)",
            [],
        )
        .expect("a snoozed state");
        assert!(
            conn.execute(
                "INSERT INTO milestone_states (key, state) VALUES ('x', 'forgotten')",
                [],
            )
            .is_err(),
            "unknown states are rejected"
        );
        assert_eq!(
            applied_migration_names(&conn).expect("applied"),
            known_migration_names()
        );
    }
}

/// Versioned goals, with deletion tombstones and explicit planning replacement.
pub(crate) const MIGRATION_007: &str = r#"
CREATE TABLE budget_goal_versions (
 id TEXT PRIMARY KEY,
 category_id TEXT NOT NULL REFERENCES transaction_categories(id),
 timeframe TEXT NOT NULL CHECK(timeframe IN ('monthly','quarterly','yearly')),
 effective_month INTEGER NOT NULL,
 amount TEXT,
 currency TEXT NOT NULL,
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(category_id,timeframe,effective_month)
);
INSERT INTO budget_goal_versions(id,category_id,timeframe,effective_month,amount,currency,created_at)
 SELECT lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-4'||substr(lower(hex(randomblob(2))),2)||'-8'||substr(lower(hex(randomblob(2))),2)||'-'||lower(hex(randomblob(6))),
 category_id,timeframe,CAST(strftime('%s',created_at,'unixepoch','start of month') AS INTEGER),amount,currency,created_at FROM budget_goals;
ALTER TABLE cashflow_items ADD COLUMN replacement_source_id TEXT;
CREATE UNIQUE INDEX cashflow_replacement_source ON cashflow_items(replacement_source_id) WHERE replacement_source_id IS NOT NULL;
"#;

/// Statement provenance and explicit balance anchors. Legacy dates stay unknown.
pub(crate) const MIGRATION_008: &str = r#"
ALTER TABLE bank_accounts ADD COLUMN balance_as_of INTEGER;
ALTER TABLE bank_transactions ADD COLUMN counterparty_bank_code TEXT;
ALTER TABLE bank_transactions ADD COLUMN counterparty_country TEXT;
ALTER TABLE bank_transactions ADD COLUMN import_line INTEGER;
ALTER TABLE bank_transactions ADD COLUMN row_balance TEXT;
ALTER TABLE csv_import_batches ADD COLUMN promoted_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE csv_import_batches ADD COLUMN date_from INTEGER;
ALTER TABLE csv_import_batches ADD COLUMN date_to INTEGER;
"#;

/// New learned rules are scoped; NULL scope preserves legacy broad rules.
pub(crate) const MIGRATION_009: &str = r#"
ALTER TABLE learned_payees ADD COLUMN bank_account_id TEXT REFERENCES bank_accounts(id) ON DELETE CASCADE;
ALTER TABLE learned_payees ADD COLUMN is_credit INTEGER CHECK(is_credit IN (0,1));
DROP INDEX idx_learned_payees_composite;
CREATE UNIQUE INDEX idx_learned_payees_scoped ON learned_payees(
 COALESCE(normalized_payee,''),COALESCE(counterparty_iban,''),bank_account_id,is_credit
) WHERE bank_account_id IS NOT NULL;
"#;

/// Income by category: "Income" becomes "Salary", investment yield and other income get
/// their own categories, Savings stops counting as spending, and the flow roles collapse
/// to income / expense / transfer. User choices (a renamed Salary, a re-roled Savings)
/// are kept. The CHECK constraints still list the old roles; nothing writes them anymore.
pub(crate) const MIGRATION_010: &str = r#"
UPDATE transaction_categories SET name = 'Salary' WHERE id = 'cat_income' AND name = 'Income';
INSERT OR IGNORE INTO transaction_categories (id, name, icon, color, parent_id, sort_order, is_system, kind) VALUES
    ('cat_investment_income', 'Investment income', 'building', '#14B8A6', NULL, 10, 1, 'income'),
    ('cat_other_income', 'Other income', 'wallet', '#84CC16', NULL, 10, 1, 'income');
UPDATE transaction_categories SET kind = 'transfer' WHERE id = 'cat_savings' AND kind = 'expense';
UPDATE transaction_categories SET kind = 'transfer' WHERE kind IN ('investment', 'financing', 'adjustment');
UPDATE bank_transactions SET flow_kind = 'transfer' WHERE flow_kind IN ('investment', 'financing', 'adjustment');
"#;

/// Stored rates become units of a currency per 1 EUR (the ECB's own base) instead of CZK per
/// unit; CZK is stored as a quote like any other currency. Days (and current rates) without a
/// usable EUR quote cannot be rebased and are dropped (none are expected: the old daily writer
/// and the backfill always stored EUR); derived (pegged) codes are never stored.
/// The rows are rewritten in place, so the tables, their constraints and `idx_erh_currency_date`
/// stay exactly as they are.
pub(crate) const MIGRATION_011: &str = r#"
CREATE TEMP TABLE exchange_rate_history_eur (date INTEGER NOT NULL, currency TEXT NOT NULL, rate REAL NOT NULL, PRIMARY KEY (date, currency));
INSERT INTO exchange_rate_history_eur (date, currency, rate)
  SELECT h.date, h.currency, e.rate / h.rate
  FROM exchange_rate_history h JOIN exchange_rate_history e ON e.date = h.date AND e.currency = 'EUR'
  WHERE h.currency NOT IN ('EUR', 'CZK') AND h.rate > 0 AND e.rate > 0;
INSERT INTO exchange_rate_history_eur (date, currency, rate)
  SELECT date, 'CZK', rate FROM exchange_rate_history WHERE currency = 'EUR' AND rate > 0;
DELETE FROM exchange_rate_history;
INSERT INTO exchange_rate_history (date, currency, rate)
  SELECT date, currency, rate FROM exchange_rate_history_eur;
DROP TABLE exchange_rate_history_eur;

CREATE TEMP TABLE exchange_rates_eur (currency TEXT PRIMARY KEY, rate REAL NOT NULL, fetched_at INTEGER NOT NULL);
INSERT INTO exchange_rates_eur (currency, rate, fetched_at)
  SELECT r.currency, e.rate / r.rate, r.fetched_at
  FROM exchange_rates r JOIN exchange_rates e ON e.currency = 'EUR'
  WHERE r.currency NOT IN ('EUR', 'CZK') AND r.rate > 0 AND e.rate > 0;
INSERT INTO exchange_rates_eur (currency, rate, fetched_at)
  SELECT 'CZK', rate, fetched_at FROM exchange_rates WHERE currency = 'EUR' AND rate > 0;
DELETE FROM exchange_rates;
INSERT INTO exchange_rates (currency, rate, fetched_at)
  SELECT currency, rate, fetched_at FROM exchange_rates_eur;
DROP TABLE exchange_rates_eur;

DELETE FROM exchange_rate_history WHERE currency IN ('AED', 'SAR', 'QAR', 'BHD', 'OMR', 'BGN');
DELETE FROM exchange_rates WHERE currency IN ('AED', 'SAR', 'QAR', 'BHD', 'OMR', 'BGN');

INSERT OR REPLACE INTO app_config (key, value) VALUES ('fx_reference', 'EUR');
"#;

#[cfg(test)]
mod migration_011 {
    use super::*;
    use crate::services::fx::History;

    const DAY: i64 = 86_400;

    /// A database as it was before `011`: every migration that comes earlier in the chain.
    fn database_before_011() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "011_fx_eur_reference")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn
    }

    #[test]
    fn migration_011_rebases_rates_on_eur() {
        let conn = database_before_011();
        conn.execute_batch(
            "
            INSERT INTO exchange_rate_history VALUES (86400, 'EUR', 25.0), (86400, 'USD', 20.0), (86400, 'AED', 5.4);
            INSERT INTO exchange_rates VALUES ('CZK', 1.0, 7), ('EUR', 25.0, 7), ('USD', 20.0, 7), ('AED', 5.4, 7);
        ",
        )
        .expect("seed");
        run_migrations(&conn).expect("migrate to the current chain");
        let usd: f64 = conn
            .query_row(
                "SELECT rate FROM exchange_rate_history WHERE date = 86400 AND currency = 'USD'",
                [],
                |r| r.get(0),
            )
            .expect("usd");
        let czk: f64 = conn
            .query_row(
                "SELECT rate FROM exchange_rate_history WHERE date = 86400 AND currency = 'CZK'",
                [],
                |r| r.get(0),
            )
            .expect("czk");
        assert!((usd - 1.25).abs() < 1e-12 && (czk - 25.0).abs() < 1e-12);
        let n: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM exchange_rate_history WHERE currency IN ('EUR', 'AED')",
                [],
                |r| r.get(0),
            )
            .expect("n");
        assert_eq!(n, 0);
        let current: f64 = conn
            .query_row(
                "SELECT rate FROM exchange_rates WHERE currency = 'USD'",
                [],
                |r| r.get(0),
            )
            .expect("cur");
        assert!((current - 1.25).abs() < 1e-12);
        // The old ('CZK', 1.0) row is replaced by the old EUR rate.
        let current_czk: f64 = conn
            .query_row(
                "SELECT rate FROM exchange_rates WHERE currency = 'CZK'",
                [],
                |r| r.get(0),
            )
            .expect("czk");
        assert!((current_czk - 25.0).abs() < 1e-12);
        let stale: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM exchange_rates WHERE currency IN ('EUR', 'AED', 'SAR', 'QAR', 'BHD', 'OMR', 'BGN')",
                [],
                |r| r.get(0),
            )
            .expect("derived");
        assert_eq!(stale, 0);
        let reference: String = conn
            .query_row(
                "SELECT value FROM app_config WHERE key = 'fx_reference'",
                [],
                |r| r.get(0),
            )
            .expect("ref");
        assert_eq!(reference, "EUR");
    }

    #[test]
    fn a_conversion_through_history_gives_the_same_value_after_migration() {
        let conn = database_before_011();
        let d = 20_000 * DAY;
        conn.execute_batch(&format!(
            "INSERT INTO exchange_rate_history VALUES ({d}, 'EUR', 24.5), ({d}, 'USD', 21.3), ({d}, 'GBP', 29.1);"
        ))
        .expect("seed");
        // Before: CZK per unit, so 100 CZK is 100 / 21.3 USD.
        let before = 100.0 / 21.3;

        run_migrations(&conn).expect("migrate to the current chain");

        let history = History::load(&conn, d, d).expect("load");
        let after = history
            .convert_on(100.0, "CZK", "USD", d)
            .expect("CZK->USD after migration");
        assert!((after - before).abs() < 1e-9, "{after} vs {before}");
        let gbp_usd = history.convert_on(1.0, "GBP", "USD", d).expect("cross");
        assert!((gbp_usd - 29.1 / 21.3).abs() < 1e-9, "{gbp_usd}");
    }

    #[test]
    fn days_and_current_rates_without_a_eur_quote_are_dropped_and_the_index_survives() {
        let conn = database_before_011();
        conn.execute_batch(
            "INSERT INTO exchange_rate_history VALUES (86400, 'USD', 20.0), (172800, 'EUR', 0.0), (172800, 'USD', 20.0);
             INSERT INTO exchange_rates VALUES ('USD', 20.0, 7);",
        )
        .expect("seed");

        run_migrations(&conn).expect("migrate to the current chain");

        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM exchange_rate_history", [], |r| {
                r.get(0)
            })
            .expect("history rows");
        assert_eq!(rows, 0, "no EUR quote on the day: nothing to rebase on");
        let current: i64 = conn
            .query_row("SELECT COUNT(*) FROM exchange_rates", [], |r| r.get(0))
            .expect("current rows");
        assert_eq!(current, 0);
        let index: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_erh_currency_date'",
                [],
                |r| r.get(0),
            )
            .expect("index");
        assert_eq!(index, 1);
    }
}

/// The CZK caches retire: native per-currency breakdowns become the only stored record of a
/// snapshot day, and a ticker's value-history row keeps only its native quantity, price and
/// currency.
///
/// A breakdown counts as empty when it holds no readable amount: not valid JSON, not an object,
/// or no numeric entry (the reader, `breakdown_from_json`, skips all of those). `CASE` keeps
/// `json_type`/`json_each` away from text that is not JSON.
///
/// - Personal real estate gets its own native breakdown. A row with an empty real estate
///   breakdown takes its CZK personal total; a CZK-only one takes that total clamped to the CZK
///   amount (CZK amounts are their own CZK totals, and investment never goes negative). A row
///   with other currencies applies the CZK totals' personal share to each native amount — the
///   split the history showed until now — so no CZK bucket appears next to a foreign property.
/// - Every class whose breakdown is empty while its CZK total is not (rows written before the
///   breakdowns existed, or unreadable ones) gets `{"CZK": total}` once.
/// - Then the eight `total_*` columns and both `value_czk` columns are dropped (no index or
///   constraint refers to them).
pub(crate) const MIGRATION_012: &str = r#"
ALTER TABLE portfolio_metrics_history ADD COLUMN real_estate_personal_by_currency TEXT NOT NULL DEFAULT '{}';
UPDATE portfolio_metrics_history SET real_estate_personal_by_currency = CASE
    WHEN CASE WHEN NOT json_valid(portfolio_metrics_history.real_estate_by_currency) THEN 1 WHEN json_type(portfolio_metrics_history.real_estate_by_currency) <> 'object' THEN 1
         ELSE NOT EXISTS (SELECT 1 FROM json_each(portfolio_metrics_history.real_estate_by_currency) WHERE type IN ('integer', 'real')) END
      THEN json_object('CZK', CAST(total_real_estate_personal AS REAL))
    WHEN NOT EXISTS (SELECT 1 FROM json_each(portfolio_metrics_history.real_estate_by_currency)
                     WHERE type IN ('integer', 'real') AND key <> 'CZK')
      THEN json_object('CZK', MIN(CAST(total_real_estate_personal AS REAL),
                                  json_extract(portfolio_metrics_history.real_estate_by_currency, '$.CZK')))
    WHEN CAST(total_real_estate_investment AS REAL) = 0
      THEN (SELECT json_group_object(key, value) FROM json_each(portfolio_metrics_history.real_estate_by_currency)
            WHERE type IN ('integer', 'real'))
    ELSE (SELECT json_group_object(key, value * CAST(total_real_estate_personal AS REAL)
                   / (CAST(total_real_estate_personal AS REAL) + CAST(total_real_estate_investment AS REAL)))
          FROM json_each(portfolio_metrics_history.real_estate_by_currency)
          WHERE type IN ('integer', 'real'))
  END
  WHERE CAST(total_real_estate_personal AS REAL) > 0
    AND CAST(total_real_estate_investment AS REAL) >= 0;
UPDATE portfolio_metrics_history SET savings_by_currency = json_object('CZK', CAST(total_savings AS REAL))
  WHERE CAST(total_savings AS REAL) <> 0
    AND CASE WHEN NOT json_valid(portfolio_metrics_history.savings_by_currency) THEN 1 WHEN json_type(portfolio_metrics_history.savings_by_currency) <> 'object' THEN 1
         ELSE NOT EXISTS (SELECT 1 FROM json_each(portfolio_metrics_history.savings_by_currency) WHERE type IN ('integer', 'real')) END;
UPDATE portfolio_metrics_history SET investments_by_currency = json_object('CZK', CAST(total_investments AS REAL))
  WHERE CAST(total_investments AS REAL) <> 0
    AND CASE WHEN NOT json_valid(portfolio_metrics_history.investments_by_currency) THEN 1 WHEN json_type(portfolio_metrics_history.investments_by_currency) <> 'object' THEN 1
         ELSE NOT EXISTS (SELECT 1 FROM json_each(portfolio_metrics_history.investments_by_currency) WHERE type IN ('integer', 'real')) END;
UPDATE portfolio_metrics_history SET crypto_by_currency = json_object('CZK', CAST(total_crypto AS REAL))
  WHERE CAST(total_crypto AS REAL) <> 0
    AND CASE WHEN NOT json_valid(portfolio_metrics_history.crypto_by_currency) THEN 1 WHEN json_type(portfolio_metrics_history.crypto_by_currency) <> 'object' THEN 1
         ELSE NOT EXISTS (SELECT 1 FROM json_each(portfolio_metrics_history.crypto_by_currency) WHERE type IN ('integer', 'real')) END;
UPDATE portfolio_metrics_history SET bonds_by_currency = json_object('CZK', CAST(total_bonds AS REAL))
  WHERE CAST(total_bonds AS REAL) <> 0
    AND CASE WHEN NOT json_valid(portfolio_metrics_history.bonds_by_currency) THEN 1 WHEN json_type(portfolio_metrics_history.bonds_by_currency) <> 'object' THEN 1
         ELSE NOT EXISTS (SELECT 1 FROM json_each(portfolio_metrics_history.bonds_by_currency) WHERE type IN ('integer', 'real')) END;
UPDATE portfolio_metrics_history SET real_estate_by_currency = json_object('CZK', CAST(total_real_estate_personal AS REAL) + CAST(total_real_estate_investment AS REAL))
  WHERE CAST(total_real_estate_personal AS REAL) + CAST(total_real_estate_investment AS REAL) <> 0
    AND CASE WHEN NOT json_valid(portfolio_metrics_history.real_estate_by_currency) THEN 1 WHEN json_type(portfolio_metrics_history.real_estate_by_currency) <> 'object' THEN 1
         ELSE NOT EXISTS (SELECT 1 FROM json_each(portfolio_metrics_history.real_estate_by_currency) WHERE type IN ('integer', 'real')) END;
UPDATE portfolio_metrics_history SET loans_by_currency = json_object('CZK', CAST(total_loans_principal AS REAL))
  WHERE CAST(total_loans_principal AS REAL) <> 0
    AND CASE WHEN NOT json_valid(portfolio_metrics_history.loans_by_currency) THEN 1 WHEN json_type(portfolio_metrics_history.loans_by_currency) <> 'object' THEN 1
         ELSE NOT EXISTS (SELECT 1 FROM json_each(portfolio_metrics_history.loans_by_currency) WHERE type IN ('integer', 'real')) END;
UPDATE portfolio_metrics_history SET other_assets_by_currency = json_object('CZK', CAST(total_other_assets AS REAL))
  WHERE CAST(total_other_assets AS REAL) <> 0
    AND CASE WHEN NOT json_valid(portfolio_metrics_history.other_assets_by_currency) THEN 1 WHEN json_type(portfolio_metrics_history.other_assets_by_currency) <> 'object' THEN 1
         ELSE NOT EXISTS (SELECT 1 FROM json_each(portfolio_metrics_history.other_assets_by_currency) WHERE type IN ('integer', 'real')) END;
ALTER TABLE portfolio_metrics_history DROP COLUMN total_savings;
ALTER TABLE portfolio_metrics_history DROP COLUMN total_loans_principal;
ALTER TABLE portfolio_metrics_history DROP COLUMN total_investments;
ALTER TABLE portfolio_metrics_history DROP COLUMN total_crypto;
ALTER TABLE portfolio_metrics_history DROP COLUMN total_bonds;
ALTER TABLE portfolio_metrics_history DROP COLUMN total_real_estate_personal;
ALTER TABLE portfolio_metrics_history DROP COLUMN total_real_estate_investment;
ALTER TABLE portfolio_metrics_history DROP COLUMN total_other_assets;
ALTER TABLE stock_value_history DROP COLUMN value_czk;
ALTER TABLE crypto_value_history DROP COLUMN value_czk;
"#;

/// Rows of the planning report the user leaves out of the plan without deleting
/// them. Keys: `category:<categoryKey>`, an automatic source id (`loan:<id>`,
/// `insurance:<id>`, `propertyCosts:<id>`, `account:<id>`, `stock:<ticker>`,
/// `bond:<id>`, `rental:<id>`) or `item:<manual item id>`.
pub(crate) const MIGRATION_013: &str = r#"
CREATE TABLE IF NOT EXISTS cashflow_plan_exclusions (
    key TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
"#;

/// 014: dated balance records. Every explicit balance update becomes a row; the
/// `bank_accounts.balance` / `balance_as_of` columns mirror the newest record
/// (services::bank_accounts::refresh_balance_columns). Undated balances are not
/// backfilled: they stay an undated number until the user records a dated one.
pub(crate) const MIGRATION_014: &str = r#"
CREATE TABLE IF NOT EXISTS bank_balance_records (
    id TEXT PRIMARY KEY,
    bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL,
    as_of INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    source_batch_id TEXT REFERENCES csv_import_batches(id) ON DELETE SET NULL,
    recorded_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (bank_account_id, as_of)
);
CREATE INDEX IF NOT EXISTS idx_bank_balance_records_account_day
    ON bank_balance_records(bank_account_id, as_of DESC);
-- The ids are lowercase UUID v4 built in SQL (same recipe as migration 008).
INSERT INTO bank_balance_records (id, bank_account_id, amount, currency, as_of, source, source_batch_id, recorded_at)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
       id, balance, currency, balance_as_of, 'manual', NULL, updated_at
FROM bank_accounts
WHERE balance_as_of IS NOT NULL;
"#;

/// 015: a tag group is one partition of the portfolio, so a position keeps at most one tag per
/// group. For every position and group the first assigned tag stays (earliest `created_at` of
/// the assignment, then tag name) and the other assignments of that group are deleted. Tags
/// themselves and ungrouped tags are untouched. No schema change.
pub(crate) const MIGRATION_015: &str = r#"
DELETE FROM stock_investment_tags
WHERE EXISTS (
    SELECT 1
    FROM stock_tags t
    JOIN stock_investment_tags o ON o.investment_id = stock_investment_tags.investment_id
    JOIN stock_tags ot ON ot.id = o.tag_id
    WHERE t.id = stock_investment_tags.tag_id
      AND t.group_id IS NOT NULL
      AND ot.group_id = t.group_id
      AND o.tag_id <> stock_investment_tags.tag_id
      AND (o.created_at < stock_investment_tags.created_at
           OR (o.created_at = stock_investment_tags.created_at AND ot.name < t.name))
);
"#;

/// Durable follow-up intents; contains no financial facts and never changes import ownership.
pub(crate) const MIGRATION_016: &str = r#"
CREATE TABLE mcp_pending_refresh (
    id TEXT PRIMARY KEY,
    domain TEXT NOT NULL UNIQUE,
    earliest_date INTEGER,
    generation TEXT NOT NULL
);
"#;

/// 017: the profile remembers its country (ISO 3166-1 alpha-2, upper case). Until now only the
/// enabled rule packs hinted at it. CSV encoding, the insurance notice default and the order of
/// the bank presets read it. Profiles that predate the column take the country from what they
/// already say, in this order: an enabled `cz` pack, an enabled `sk` pack, the one enabled pack
/// other than `global` (pack ids are ISO alpha-2 codes, which the 0.10.0 wizard enabled for the
/// chosen country), the Czech UI or CZK as main currency. Everyone else stays NULL and can pick a
/// country in Settings. `rule_packs_enabled` holds a JSON array of pack ids; a value that is not
/// one is ignored, as the app ignores it.
pub(crate) const MIGRATION_017: &str = r#"
ALTER TABLE user_profile ADD COLUMN country TEXT;

WITH enabled_packs(id) AS (
    SELECT DISTINCT pack.value
    FROM app_config
    JOIN json_each(
        CASE WHEN NOT json_valid(app_config.value) THEN '[]'
             WHEN json_type(app_config.value) <> 'array' THEN '[]'
             ELSE app_config.value END
    ) AS pack
    WHERE app_config.key = 'rule_packs_enabled' AND pack.type = 'text'
)
UPDATE user_profile SET country = CASE
    WHEN EXISTS (SELECT 1 FROM enabled_packs WHERE id = 'cz') THEN 'CZ'
    WHEN EXISTS (SELECT 1 FROM enabled_packs WHERE id = 'sk') THEN 'SK'
    WHEN (SELECT COUNT(*) FROM enabled_packs WHERE id <> 'global') = 1
         AND EXISTS (SELECT 1 FROM enabled_packs
                     WHERE id <> 'global' AND LENGTH(id) = 2 AND id NOT GLOB '*[^A-Za-z]*')
        THEN (SELECT UPPER(id) FROM enabled_packs WHERE id <> 'global')
    WHEN language = 'cs' OR currency = 'CZK' THEN 'CZ'
    ELSE NULL
END
WHERE country IS NULL;
"#;

/// 018: the cancellation notice of insurance policies is a profile setting. NULL = the country
/// default (43 days for CZ and SK, none elsewhere), 0 = no anniversary reminder, otherwise the
/// days. No backfill: a Czech or Slovak profile keeps today's 43 days through the default.
pub(crate) const MIGRATION_018: &str = r#"
ALTER TABLE user_profile ADD COLUMN insurance_notice_days INTEGER;
"#;

/// 019: manual loan balances are records that hold. A `balance_check` event is a manual balance
/// record; `loans.balance_anchor_amount` / `balance_anchor_date` become a mirror of the newest one
/// (services::loan_events::refresh_anchor_mirror), like `bank_accounts.balance` mirrors the
/// newest `bank_balance_records` row. An anchor entered in the loan form (no event on its day)
/// becomes a record; an anchor that an extra payment or a rate change re-anchored is not one (the
/// event already explains it and the ledger replays it); such an anchor may still hide a balance
/// the user had entered by hand before the event re-anchored over it, so it is first copied to
/// `loan_legacy_anchors` and `services::loan_events::reconcile_legacy_anchors` decides, once
/// after the migrations at database open, whether it was an override (a record) or only the
/// estimate (nothing). `previous_rate` and
/// `previous_monthly_payment` hold the terms in force before an event that changes them; legacy
/// rows keep NULL. The ids are lowercase UUID v4 built in SQL (same recipe as migration 014).
pub(crate) const MIGRATION_019: &str = r#"
ALTER TABLE loan_events ADD COLUMN previous_rate TEXT;
ALTER TABLE loan_events ADD COLUMN previous_monthly_payment TEXT;

CREATE TABLE loan_legacy_anchors (
    loan_id TEXT PRIMARY KEY,
    amount TEXT NOT NULL,
    day INTEGER NOT NULL
);

INSERT INTO loan_legacy_anchors (loan_id, amount, day)
SELECT l.id, l.balance_anchor_amount, l.balance_anchor_date
FROM loans l
WHERE l.balance_anchor_amount IS NOT NULL AND l.balance_anchor_date IS NOT NULL
  AND EXISTS (
      SELECT 1 FROM loan_events e
      WHERE e.loan_id = l.id AND e.event_day = l.balance_anchor_date
        AND e.kind IN ('extra_payment', 'rate_change')
  );

INSERT INTO loan_events (id, loan_id, kind, event_day, amount, created_at)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
       l.id, 'balance_check', l.balance_anchor_date, l.balance_anchor_amount, l.updated_at
FROM loans l
WHERE l.balance_anchor_amount IS NOT NULL AND l.balance_anchor_date IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM loan_events e WHERE e.loan_id = l.id AND e.event_day = l.balance_anchor_date
  );

UPDATE loans SET
    balance_anchor_amount = (
        SELECT e.amount FROM loan_events e
        WHERE e.loan_id = loans.id AND e.kind = 'balance_check'
        ORDER BY e.event_day DESC, e.created_at DESC, e.rowid DESC LIMIT 1),
    balance_anchor_date = (
        SELECT e.event_day FROM loan_events e
        WHERE e.loan_id = loans.id AND e.kind = 'balance_check'
        ORDER BY e.event_day DESC, e.created_at DESC, e.rowid DESC LIMIT 1);
"#;

/// 020: a bond remembers the day it was bought, the UTC midnight of that day (same convention
/// as `real_estate.purchase_date`, migration 002). History counts a dated bond from that day
/// on; a bond without one (every existing bond: NULL) keeps being carried as an undated item.
pub(crate) const MIGRATION_020: &str = r#"
ALTER TABLE bonds ADD COLUMN purchase_date INTEGER;
"#;

/// Attachment content moves into the encrypted store `attachments.db` (ADR 0017). The three
/// attachment tables are rebuilt so a row can reference a blob instead of a plain file:
/// `file_path` (and a photo's `thumbnail_path`) become nullable and stay set only on rows whose
/// content has not been converted yet. `attachment_leftovers` remembers plain originals the
/// conversion found outside the data folder and does not delete.
pub(crate) const MIGRATION_021: &str = r#"
CREATE TABLE insurance_documents_new (
    id TEXT PRIMARY KEY,
    insurance_id TEXT NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    file_path TEXT,
    blob_id TEXT,
    mime_type TEXT,
    original_name TEXT,
    file_type TEXT NOT NULL DEFAULT 'other',
    file_size INTEGER,
    uploaded_at INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK (file_path IS NOT NULL OR blob_id IS NOT NULL)
);
INSERT INTO insurance_documents_new
    (id, insurance_id, name, description, file_path, file_type, file_size, uploaded_at)
SELECT id, insurance_id, name, description, file_path, file_type, file_size, uploaded_at
FROM insurance_documents;
DROP TABLE insurance_documents;
ALTER TABLE insurance_documents_new RENAME TO insurance_documents;
CREATE INDEX idx_insurance_documents ON insurance_documents(insurance_id);

CREATE TABLE real_estate_documents_new (
    id TEXT PRIMARY KEY,
    real_estate_id TEXT NOT NULL REFERENCES real_estate(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    file_path TEXT,
    blob_id TEXT,
    mime_type TEXT,
    original_name TEXT,
    file_type TEXT NOT NULL DEFAULT 'other',
    file_size INTEGER,
    uploaded_at INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK (file_path IS NOT NULL OR blob_id IS NOT NULL)
);
INSERT INTO real_estate_documents_new
    (id, real_estate_id, name, description, file_path, file_type, file_size, uploaded_at)
SELECT id, real_estate_id, name, description, file_path, file_type, file_size, uploaded_at
FROM real_estate_documents;
DROP TABLE real_estate_documents;
ALTER TABLE real_estate_documents_new RENAME TO real_estate_documents;
CREATE INDEX idx_real_estate_documents ON real_estate_documents(real_estate_id);

CREATE TABLE real_estate_photos_new (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL REFERENCES real_estate_photo_batches(id) ON DELETE CASCADE,
    file_path TEXT,
    thumbnail_path TEXT,
    blob_id TEXT,
    thumb_blob_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK ((file_path IS NOT NULL AND thumbnail_path IS NOT NULL)
        OR (blob_id IS NOT NULL AND thumb_blob_id IS NOT NULL))
);
INSERT INTO real_estate_photos_new (id, batch_id, file_path, thumbnail_path, created_at)
SELECT id, batch_id, file_path, thumbnail_path, created_at FROM real_estate_photos;
DROP TABLE real_estate_photos;
ALTER TABLE real_estate_photos_new RENAME TO real_estate_photos;
CREATE INDEX idx_photos_batch ON real_estate_photos(batch_id);

CREATE TABLE attachment_leftovers (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    found_at INTEGER NOT NULL DEFAULT (unixepoch())
);
"#;

/// 022: the colour theme of the app is a profile setting: `system` (follow the OS, the default for
/// every existing profile), `light` or `dark`. The values are checked by `UpdateUserProfile`.
pub(crate) const MIGRATION_022: &str = r#"
ALTER TABLE user_profile ADD COLUMN theme TEXT NOT NULL DEFAULT 'system';
"#;

/// 023: stock splits. `stock_splits` holds the splits found for a ticker (Yahoo), entered by hand or
/// carried in an import, each `pending` until the user applies or dismisses it; applying rewrites the
/// ticker's transactions dated before the split to the post-split basis, and its value history is
/// then rebuilt from the split-adjusted closes. `stock_data.splits_checked_at`
/// is when the splits of a ticker were last looked up.
pub(crate) const MIGRATION_023: &str = r#"
CREATE TABLE IF NOT EXISTS stock_splits (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL,
    effective_day INTEGER NOT NULL,          -- UTC midnight of the ex-date
    numerator TEXT NOT NULL,                 -- integer as text, e.g. '4'
    denominator TEXT NOT NULL,               -- integer as text, e.g. '1'
    source TEXT NOT NULL CHECK (source IN ('yahoo', 'manual', 'import')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'applied', 'dismissed')),
    detected_at INTEGER NOT NULL DEFAULT (unixepoch()),
    resolved_at INTEGER,
    applied_count INTEGER,                   -- transactions rewritten by the last apply
    UNIQUE (ticker, effective_day)
);
CREATE INDEX IF NOT EXISTS idx_stock_splits_ticker ON stock_splits(ticker);
ALTER TABLE stock_data ADD COLUMN splits_checked_at INTEGER;
"#;

/// 024: the phone's categorize queue can hold a payment back ("Bez kategorie, nechat", 30 days):
/// `categorize_snoozed_until` is the unix second the hold ends, NULL for a payment that was never
/// held back. Nothing on the desktop reads it. (Built as 023 on the unreleased phone branch; it
/// moved to 024 when main's 023_stock_splits reached the release line first.)
pub(crate) const MIGRATION_024: &str = r#"
ALTER TABLE bank_transactions ADD COLUMN categorize_snoozed_until INTEGER;
"#;

/// 025: a crypto holding is identified by its Yahoo Finance USD pair (`BTC-USD`) instead of a
/// CoinGecko id. `yahoo_symbol` stays NULL for every existing holding: the migration never
/// guesses (`ARB-USD` would be the wrong coin), the symbol is resolved lazily. The cached
/// `crypto_prices` rows survive. The dropped columns carry no index, key or foreign key, so
/// SQLite's `DROP COLUMN` (3.35+) applies. The CoinGecko API key is wiped; nothing reads it now.
pub(crate) const MIGRATION_025: &str = r#"
ALTER TABLE crypto_investments ADD COLUMN yahoo_symbol TEXT;
ALTER TABLE crypto_investments DROP COLUMN coingecko_id;
ALTER TABLE crypto_prices DROP COLUMN coingecko_id;
ALTER TABLE user_profile DROP COLUMN coingecko_modal_dismissed;
DELETE FROM app_config WHERE key = 'api_key_coingecko';
"#;

/// 026: spending plans (Výdajové plány). A plan is a named, yearly amount in its own currency;
/// a ledger row joins a plan through `bank_transactions.spending_plan_id`. Deleting a plan
/// clears the tag on its payments (the service does it explicitly; the FK action backs it up).
pub(crate) const MIGRATION_026: &str = r#"
CREATE TABLE spending_plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    year INTEGER NOT NULL,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL,
    icon TEXT NOT NULL,
    color TEXT NOT NULL,
    note TEXT,
    closed_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_spending_plans_year ON spending_plans(year);

ALTER TABLE bank_transactions ADD COLUMN spending_plan_id TEXT
    REFERENCES spending_plans(id) ON DELETE SET NULL;
CREATE INDEX idx_bank_transactions_spending_plan ON bank_transactions(spending_plan_id);
"#;

/// 027: received stock dividends (spec 2026-10-30-stock-dividends-design, ADR 0022). Yahoo
/// Finance is the source: `stock_dividend_events` keeps its payouts per share by ex-date, and a
/// position's payout is derived from the shares it held the day before (never stored, so a
/// backdated trade corrects it). `stock_dividend_coverage` records from which day a ticker's
/// events were fetched. `investment_dividends` holds the payouts a user enters by hand, only for
/// tickers Yahoo has no dividends for: gross totals, never per share, on the ex-date. Neither is
/// a third `investment_transactions.type`: every reader of that table counts "not a buy" as a
/// sell.
pub(crate) const MIGRATION_027: &str = r#"
CREATE TABLE stock_dividend_events (
    ticker TEXT NOT NULL,
    ex_date INTEGER NOT NULL,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (ticker, ex_date)
);
CREATE TABLE stock_dividend_coverage (
    ticker TEXT PRIMARY KEY,
    covered_from INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL
);
CREATE TABLE investment_dividends (
    id TEXT PRIMARY KEY,
    investment_id TEXT NOT NULL REFERENCES stock_investments(id) ON DELETE CASCADE,
    ex_date INTEGER NOT NULL,
    gross_amount TEXT NOT NULL,
    currency TEXT NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_investment_dividends_investment ON investment_dividends(investment_id);
"#;

/// 028: an optional trading fee on a stock transaction (spec 2026-10-30-gips-stock-performance-design).
/// Money as TEXT in the transaction's own currency (which is its position's currency); `NULL`
/// means no fee was recorded. Existing rows stay `NULL`.
pub(crate) const MIGRATION_028: &str = r#"
ALTER TABLE investment_transactions ADD COLUMN fee TEXT;
"#;

#[cfg(test)]
mod migration_028 {
    use super::*;

    #[test]
    fn a_transaction_keeps_its_fee_and_older_rows_have_none() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        conn.execute_batch(
            "INSERT INTO stock_investments (id, ticker, company_name, quantity, currency)
             VALUES ('s1', 'AAPL', 'Apple', '2', 'USD');
             INSERT INTO investment_transactions
               (id, investment_id, type, ticker, company_name, quantity, price_per_unit, currency,
                transaction_date, fee)
             VALUES ('t1', 's1', 'buy', 'AAPL', 'Apple', '1', '100', 'USD', 1700000000, '1.50');
             INSERT INTO investment_transactions
               (id, investment_id, type, ticker, company_name, quantity, price_per_unit, currency,
                transaction_date)
             VALUES ('t2', 's1', 'buy', 'AAPL', 'Apple', '1', '100', 'USD', 1700086400);",
        )
        .expect("rows");
        let fee = |id: &str| -> Option<String> {
            conn.query_row(
                "SELECT fee FROM investment_transactions WHERE id = ?1",
                [id],
                |r| r.get(0),
            )
            .expect("fee")
        };
        assert_eq!(fee("t1").as_deref(), Some("1.50"));
        assert_eq!(fee("t2"), None);
    }
}

/// 029: device sync bookkeeping (spec 2026-11-06-device-sync-client-design). Everything is Local
/// except `sync_devices`, which syncs. `sync_state` is the single configuration row (id 1);
/// `sync_clock` holds one hybrid-logical-clock stamp per synced column, `sync_outbox` the rows
/// waiting to be sent, `sync_heads` the newest verified message per author (`quarantined` is
/// the per-author quarantine), `sync_own_log` / `sync_unsent` this device's own hash chain and
/// unsent envelopes, `sync_typed` the value a person typed in a column a repair shows
/// differently (a renamed name, a cleared link, a recomputed-or-typed value computed from source
/// rows) and the value the repair assigned; both untyped, so a number or NULL keeps its type. `sync_devices.id` is the device ID as 32 lowercase hex characters.
/// Split units (ruling T18c): each split-scaled row keeps the values as they were entered
/// (`entry_*`) and `entry_basis`, the applied splits those values already include; these sync.
/// The current-unit columns (`quantity`/`price_per_unit`, `price`, `target_price`,
/// `yearly_dividend_sum`) and `split_basis`, the applied splits the current values include, are
/// derived from them on every device (`stock_splits::reconcile_ticker`). Both bases are JSON
/// arrays of split IDs sorted ascending, `NULL` when none. The backfill takes today's values as
/// entered: `split_basis` is the meaning the rewrite gave them (a transaction includes every
/// applied split of its ticker that took effect after its date, a price/dividend/watch row every
/// applied split that took effect after it was last updated), and `entry_basis` is the same.
/// The price, dividend and watch rows also keep `entry_at`, when the entry was made (fix 1 of
/// T18c): a split affects them when it took effect after that, so an edit of another column
/// (the watch notes) that moves `updated_at` changes nothing. Its backfill is `updated_at`.
pub(crate) const MIGRATION_029: &str = r#"
CREATE TABLE sync_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    relay_url TEXT, account_number TEXT, vault_id TEXT, key_epoch INTEGER, vault_keys TEXT,
    device_id BLOB NOT NULL, device_secret_key BLOB,
    next_seq INTEGER NOT NULL DEFAULT 1, last_hash BLOB,
    cursor INTEGER NOT NULL DEFAULT 0, snapshot_seq INTEGER,
    snapshot_hlc INTEGER NOT NULL DEFAULT 0,
    barrier INTEGER NOT NULL DEFAULT 0, schema_seen INTEGER NOT NULL DEFAULT 0,
    last_error TEXT, last_error_at INTEGER, last_success_at INTEGER
);
CREATE TABLE sync_clock (tbl TEXT NOT NULL, pk TEXT NOT NULL, col TEXT NOT NULL,
    hlc INTEGER NOT NULL, device BLOB NOT NULL, PRIMARY KEY (tbl, pk, col)) WITHOUT ROWID;
CREATE INDEX idx_sync_clock_device_hlc ON sync_clock(device, hlc);
CREATE TABLE sync_outbox (tbl TEXT NOT NULL, pk TEXT NOT NULL, queued_at INTEGER NOT NULL,
    PRIMARY KEY (tbl, pk)) WITHOUT ROWID;
CREATE INDEX idx_sync_outbox_queued ON sync_outbox(queued_at);
CREATE TABLE sync_heads (device BLOB PRIMARY KEY, seq INTEGER NOT NULL, hash BLOB NOT NULL,
    quarantined INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
CREATE TABLE sync_own_log (seq INTEGER PRIMARY KEY, hash BLOB NOT NULL, min_hlc INTEGER NOT NULL,
    max_hlc INTEGER NOT NULL);
CREATE TABLE sync_unsent (seq INTEGER PRIMARY KEY, envelope BLOB NOT NULL);
CREATE TABLE sync_typed (tbl TEXT NOT NULL, pk TEXT NOT NULL, col TEXT NOT NULL,
    typed, assigned, PRIMARY KEY (tbl, pk, col)) WITHOUT ROWID;
CREATE TABLE sync_devices (id TEXT PRIMARY KEY, public_key TEXT, name TEXT NOT NULL,
    platform TEXT NOT NULL, app_version TEXT NOT NULL, joined_at INTEGER NOT NULL,
    removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)));

ALTER TABLE investment_transactions ADD COLUMN split_basis TEXT;
ALTER TABLE investment_transactions ADD COLUMN entry_quantity TEXT;
ALTER TABLE investment_transactions ADD COLUMN entry_price_per_unit TEXT;
ALTER TABLE investment_transactions ADD COLUMN entry_basis TEXT;
ALTER TABLE stock_price_overrides ADD COLUMN split_basis TEXT;
ALTER TABLE stock_price_overrides ADD COLUMN entry_price TEXT;
ALTER TABLE stock_price_overrides ADD COLUMN entry_basis TEXT;
ALTER TABLE stock_price_overrides ADD COLUMN entry_at INTEGER;
ALTER TABLE watched_stocks ADD COLUMN split_basis TEXT;
ALTER TABLE watched_stocks ADD COLUMN entry_target_price TEXT;
ALTER TABLE watched_stocks ADD COLUMN entry_basis TEXT;
ALTER TABLE watched_stocks ADD COLUMN entry_at INTEGER;
ALTER TABLE dividend_overrides ADD COLUMN split_basis TEXT;
ALTER TABLE dividend_overrides ADD COLUMN entry_yearly_dividend_sum TEXT;
ALTER TABLE dividend_overrides ADD COLUMN entry_basis TEXT;
ALTER TABLE dividend_overrides ADD COLUMN entry_at INTEGER;

UPDATE investment_transactions SET split_basis = (
    SELECT json_group_array(s.id ORDER BY s.id) FROM stock_splits s
    WHERE s.ticker = investment_transactions.ticker AND s.status = 'applied'
      AND s.effective_day > investment_transactions.transaction_date);
UPDATE investment_transactions SET split_basis = NULL WHERE split_basis = '[]';
UPDATE stock_price_overrides SET split_basis = (
    SELECT json_group_array(s.id ORDER BY s.id) FROM stock_splits s
    WHERE s.ticker = stock_price_overrides.ticker AND s.status = 'applied'
      AND s.effective_day > stock_price_overrides.updated_at);
UPDATE stock_price_overrides SET split_basis = NULL WHERE split_basis = '[]';
UPDATE watched_stocks SET split_basis = (
    SELECT json_group_array(s.id ORDER BY s.id) FROM stock_splits s
    WHERE s.ticker = watched_stocks.ticker AND s.status = 'applied'
      AND s.effective_day > watched_stocks.updated_at);
UPDATE watched_stocks SET split_basis = NULL WHERE split_basis = '[]';
UPDATE dividend_overrides SET split_basis = (
    SELECT json_group_array(s.id ORDER BY s.id) FROM stock_splits s
    WHERE s.ticker = dividend_overrides.ticker AND s.status = 'applied'
      AND s.effective_day > dividend_overrides.updated_at);
UPDATE dividend_overrides SET split_basis = NULL WHERE split_basis = '[]';

UPDATE investment_transactions SET entry_quantity = quantity,
    entry_price_per_unit = price_per_unit, entry_basis = split_basis;
UPDATE stock_price_overrides SET entry_price = price, entry_basis = split_basis,
    entry_at = updated_at;
UPDATE watched_stocks SET entry_target_price = target_price, entry_basis = split_basis,
    entry_at = updated_at;
UPDATE dividend_overrides SET entry_yearly_dividend_sum = yearly_dividend_sum,
    entry_basis = split_basis, entry_at = updated_at;
"#;

#[cfg(test)]
mod migration_029 {
    use super::*;

    const TABLES: [&str; 8] = [
        "sync_state",
        "sync_clock",
        "sync_outbox",
        "sync_heads",
        "sync_own_log",
        "sync_unsent",
        "sync_typed",
        "sync_devices",
    ];

    #[test]
    fn the_sync_tables_exist_and_start_empty() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        for table in &TABLES {
            let n: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap_or_else(|e| panic!("{table}: {e}"));
            assert_eq!(n, 0, "{table}");
        }
    }

    #[test]
    fn sync_state_is_a_single_row() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        conn.execute(
            "INSERT INTO sync_state (id, device_id) VALUES (1, x'00')",
            [],
        )
        .expect("row 1");
        assert!(conn
            .execute(
                "INSERT INTO sync_state (id, device_id) VALUES (2, x'00')",
                []
            )
            .is_err());
    }

    #[test]
    fn split_basis_backfill_lists_applied_splits_after_the_row() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "029_device_sync")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn.execute_batch(
            "INSERT INTO stock_investments (id, ticker, company_name, quantity, currency) VALUES
               ('p1', 'AAPL', 'Apple', '2', 'USD'), ('p2', 'MSFT', 'Microsoft', '1', 'USD');
             INSERT INTO investment_transactions
               (id, investment_id, type, ticker, company_name, quantity, price_per_unit, currency, transaction_date)
             VALUES ('t-day10', 'p1', 'buy', 'AAPL', 'Apple', '1', '1', 'USD', 10),
                    ('t-day30', 'p1', 'buy', 'AAPL', 'Apple', '1', '1', 'USD', 30);
             INSERT INTO stock_splits (id, ticker, effective_day, numerator, denominator, source, status) VALUES
               ('b', 'AAPL', 20, '2', '1', 'manual', 'applied'),
               ('a', 'AAPL', 25, '2', '1', 'manual', 'applied'),
               ('c', 'AAPL', 26, '2', '1', 'manual', 'pending'),
               ('d', 'AAPL', 27, '2', '1', 'manual', 'dismissed'),
               ('e', 'MSFT', 25, '2', '1', 'manual', 'applied');
             INSERT INTO stock_price_overrides (id, ticker, price, updated_at) VALUES ('o1', 'AAPL', '1', 5);
             INSERT INTO watched_stocks (id, ticker, updated_at) VALUES ('w1', 'AAPL', 40);
             INSERT INTO dividend_overrides (id, ticker, yearly_dividend_sum, updated_at) VALUES ('v1', 'MSFT', '1', 5);",
        )
        .expect("rows");
        run_migrations(&conn).expect("migrate");
        let basis = |table: &str, id: &str| -> Option<String> {
            conn.query_row(
                &format!("SELECT split_basis FROM {table} WHERE id = ?1"),
                [id],
                |r| r.get(0),
            )
            .expect("basis")
        };
        assert_eq!(
            basis("investment_transactions", "t-day10"),
            Some(r#"["a","b"]"#.into())
        );
        assert_eq!(basis("investment_transactions", "t-day30"), None);
        assert_eq!(
            basis("stock_price_overrides", "o1"),
            Some(r#"["a","b"]"#.into())
        );
        assert_eq!(basis("watched_stocks", "w1"), None);
        assert_eq!(basis("dividend_overrides", "v1"), Some(r#"["e"]"#.into()));

        // Today's values are the entry values, entered on the same basis (ruling T18c).
        let entry = |sql: &str| -> (Option<String>, Option<String>) {
            conn.query_row(sql, [], |r| Ok((r.get(0)?, r.get(1)?)))
                .expect("entry")
        };
        let t10: (String, String, Option<String>) = conn
            .query_row(
                "SELECT entry_quantity, entry_price_per_unit, entry_basis
                 FROM investment_transactions WHERE id = 't-day10'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("t-day10");
        assert_eq!(t10, ("1".into(), "1".into(), Some(r#"["a","b"]"#.into())));
        assert_eq!(
            entry("SELECT entry_price, entry_basis FROM stock_price_overrides WHERE id = 'o1'"),
            (Some("1".into()), Some(r#"["a","b"]"#.into()))
        );
        let entered_at = |table: &str, id: &str| -> Option<i64> {
            conn.query_row(
                &format!("SELECT entry_at FROM {table} WHERE id = ?1"),
                [id],
                |r| r.get(0),
            )
            .expect("entry_at")
        };
        assert_eq!(entered_at("stock_price_overrides", "o1"), Some(5));
        assert_eq!(entered_at("watched_stocks", "w1"), Some(40));
        assert_eq!(entered_at("dividend_overrides", "v1"), Some(5));
        assert_eq!(
            entry("SELECT entry_target_price, entry_basis FROM watched_stocks WHERE id = 'w1'"),
            (None, None)
        );
        assert_eq!(
            entry(
                "SELECT entry_yearly_dividend_sum, entry_basis FROM dividend_overrides
                 WHERE id = 'v1'"
            ),
            (Some("1".into()), Some(r#"["e"]"#.into()))
        );
    }

    /// Ruling T18c fix 1: the backfill takes today's values as entered, so deriving them again
    /// changes nothing.
    #[test]
    fn deriving_the_backfilled_rows_changes_nothing() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "029_device_sync")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        let day = |n: i64| n * 86_400;
        conn.execute_batch(&format!(
            "INSERT INTO stock_investments (id, ticker, company_name, quantity, currency) VALUES
               ('p1', 'AAPL', 'Apple', '9.66666667', 'USD');
             INSERT INTO investment_transactions
               (id, investment_id, type, ticker, company_name, quantity, price_per_unit, currency,
                transaction_date)
             VALUES ('t1', 'p1', 'buy', 'AAPL', 'Apple', '12', '33.33333333', 'USD', {d10}),
                    ('t2', 'p1', 'sell', 'AAPL', 'Apple', '2.33333333', '3133.095', 'USD', {d30}),
                    ('t3', 'p1', 'buy', 'AAPL', 'Apple', '1', '1', 'USD', {d50});
             INSERT INTO stock_splits (id, ticker, effective_day, numerator, denominator, source,
                 status) VALUES
               ('a', 'AAPL', {d20}, '4', '1', 'manual', 'applied'),
               ('b', 'AAPL', {d40}, '1', '3', 'manual', 'applied'),
               ('c', 'AAPL', {d45}, '2', '1', 'manual', 'pending'),
               ('d', 'AAPL', {d46}, '2', '1', 'manual', 'dismissed');
             INSERT INTO stock_price_overrides (id, ticker, price, updated_at)
               VALUES ('o1', 'AAPL', '33.33333333', {d10});
             INSERT INTO watched_stocks (id, ticker, target_price, updated_at)
               VALUES ('w1', 'AAPL', NULL, {d10});
             INSERT INTO dividend_overrides (id, ticker, yearly_dividend_sum, updated_at)
               VALUES ('v1', 'AAPL', '0.07', {d30});",
            d10 = day(10),
            d20 = day(20),
            d30 = day(30),
            d40 = day(40),
            d45 = day(45),
            d46 = day(46),
            d50 = day(50),
        ))
        .expect("rows");
        run_migrations(&conn).expect("migrate");
        let snapshot = |conn: &Connection| -> Vec<String> {
            let mut out = Vec::new();
            for sql in [
                "SELECT id || quantity || price_per_unit || ifnull(split_basis, '-')
                 FROM investment_transactions ORDER BY id",
                "SELECT id || price || ifnull(split_basis, '-') FROM stock_price_overrides",
                "SELECT id || ifnull(target_price, '-') || ifnull(split_basis, '-')
                 FROM watched_stocks",
                "SELECT id || yearly_dividend_sum || ifnull(split_basis, '-')
                 FROM dividend_overrides",
            ] {
                let mut stmt = conn.prepare(sql).expect(sql);
                out.extend(
                    stmt.query_map([], |r| r.get::<_, String>(0))
                        .expect(sql)
                        .map(|r| r.expect("row")),
                );
            }
            out
        };
        let before = snapshot(&conn);

        let report =
            crate::services::stock_splits::reconcile_ticker(&conn, "AAPL").expect("reconcile");
        assert_eq!(report.rows, 0, "{report:?}");
        assert!(report.per_split.is_empty(), "{report:?}");
        assert_eq!(snapshot(&conn), before);
    }

    /// A profile from before 029 with a manual 4:1 split applied (its trades already rewritten
    /// into today's units by the old apply), migrated: the backfill names the split in their
    /// entry basis.
    fn upgraded_with_an_applied_manual_split() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "029_device_sync")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn.execute_batch(
            "INSERT INTO stock_investments (id, ticker, company_name, quantity, currency) VALUES
               ('p1', 'TSLA', 'Tesla', '40', 'USD');
             INSERT INTO investment_transactions
               (id, investment_id, type, ticker, company_name, quantity, price_per_unit, currency,
                transaction_date)
             VALUES ('buy', 'p1', 'buy', 'TSLA', 'Tesla', '60', '41.325', 'USD', 864000),
                    ('sell', 'p1', 'sell', 'TSLA', 'Tesla', '20', '45', 'USD', 950400);
             INSERT INTO stock_splits (id, ticker, effective_day, numerator, denominator, source,
                 status, resolved_at, applied_count)
               VALUES ('s', 'TSLA', 1728000, '4', '1', 'manual', 'applied', 1, 2);",
        )
        .expect("rows");
        run_migrations(&conn).expect("migrate");
        let named: String = conn
            .query_row(
                "SELECT entry_basis FROM investment_transactions WHERE id = 'buy'",
                [],
                |r| r.get(0),
            )
            .expect("basis");
        assert_eq!(named, r#"["s"]"#, "the backfill names the split");
        conn
    }

    fn units(conn: &Connection) -> Vec<(String, String)> {
        let mut stmt = conn
            .prepare("SELECT quantity, price_per_unit FROM investment_transactions ORDER BY id")
            .expect("prepare");
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .expect("query")
            .map(|r| r.expect("row"))
            .collect()
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter()
            .map(|(q, p)| (q.to_string(), p.to_string()))
            .collect()
    }

    /// The final fix wave (G5): fixing a wrong manual split recorded before the upgrade works as
    /// it did: revert, then record it again at another ratio.
    #[test]
    fn an_upgraded_manual_split_is_re_recorded_at_another_ratio() {
        use crate::services::stock_splits;
        let conn = upgraded_with_an_applied_manual_split();
        stock_splits::revert(&conn, "s").expect("revert");
        assert_eq!(units(&conn), pairs(&[("15", "165.3"), ("5", "180")]));
        let fixed = stock_splits::record_manual(
            &conn,
            &stock_splits::InsertStockSplit {
                ticker: "TSLA".into(),
                effective_day: 1_728_000,
                numerator: "2".into(),
                denominator: "1".into(),
            },
        )
        .expect("record again");
        assert_eq!(fixed.split.status, stock_splits::StockSplitStatus::Applied);
        assert_eq!(units(&conn), pairs(&[("30", "82.65"), ("10", "90")]));
    }

    /// The final fix wave (G5): a wrong manual split recorded before the upgrade can be deleted
    /// after a revert, and the trades show their pre-split values.
    #[test]
    fn an_upgraded_manual_split_is_deleted_after_a_revert() {
        use crate::services::stock_splits;
        let conn = upgraded_with_an_applied_manual_split();
        stock_splits::revert(&conn, "s").expect("revert");
        stock_splits::delete_manual(&conn, "s").expect("delete");
        assert_eq!(units(&conn), pairs(&[("15", "165.3"), ("5", "180")]));
        let left: i64 = conn
            .query_row("SELECT COUNT(*) FROM stock_splits", [], |r| r.get(0))
            .expect("count");
        assert_eq!(left, 0);
    }

    /// The split-basis backfill orders inside the aggregate (`json_group_array(… ORDER BY …)`),
    /// which needs SQLite 3.44 or newer; the bundled SQLCipher must provide it.
    #[test]
    fn the_bundled_sqlite_orders_inside_aggregates() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let version: String = conn
            .query_row("SELECT sqlite_version()", [], |r| r.get(0))
            .expect("version");
        let parts: Vec<u32> = version
            .split('.')
            .map(|p| p.parse().expect("number"))
            .collect();
        assert!(
            parts[..2] >= [3, 44][..],
            "SQLite {version} is older than 3.44"
        );
        let ordered: String = conn
            .query_row(
                "SELECT json_group_array(v ORDER BY v) FROM (SELECT 'b' AS v UNION ALL SELECT 'a')",
                [],
                |r| r.get(0),
            )
            .expect("ordered aggregate");
        assert_eq!(ordered, r#"["a","b"]"#);
    }

    #[test]
    fn the_chain_now_has_44_migrations() {
        assert_eq!(known_migration_names().len(), 44);
        assert_eq!(known_migration_names().last(), Some(&"044_sync_takeover"));
    }
}

/// 030: the sync engine's bookkeeping on the `sync_state` row (all Local). `barrier_seq` is the
/// relay sequence of the barrier marker, the earliest envelope at or above this device's barrier
/// (NULL until one is seen);
/// `marker_barrier` the newest barrier this device has sealed a marker for;
/// `capture_broken_at` / `vault_gone_at` the pauses (change capture could not be installed, the
/// relay no longer knows the vault); `pulled_bytes` the envelope bytes pulled since the vault
/// snapshot `pulled_bytes_base`; `snapshot_uploaded_at` when this device last uploaded a snapshot;
/// `binding_written` whether the device binding was written to the binding file
/// `sync-binding.bin` next to the profile.
pub(crate) const MIGRATION_030: &str = r#"
ALTER TABLE sync_state ADD COLUMN barrier_seq INTEGER;
ALTER TABLE sync_state ADD COLUMN marker_barrier INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_state ADD COLUMN capture_broken_at INTEGER;
ALTER TABLE sync_state ADD COLUMN vault_gone_at INTEGER;
ALTER TABLE sync_state ADD COLUMN pulled_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_state ADD COLUMN pulled_bytes_base INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_state ADD COLUMN snapshot_uploaded_at INTEGER;
ALTER TABLE sync_state ADD COLUMN binding_written INTEGER NOT NULL DEFAULT 0 CHECK (binding_written IN (0, 1));
"#;

/// 031: `sync_state.missed_below_barrier` (Local): the newest relay sequence at which this device
/// skipped an envelope written below its barrier (NULL when nothing is missed). A snapshot at that
/// barrier or later and at that sequence or later heals it (Task 8 review ruling T8-2).
pub(crate) const MIGRATION_031: &str = r#"
ALTER TABLE sync_state ADD COLUMN missed_below_barrier INTEGER;
"#;

/// 032: `sync_state.snapshot_too_large_at` (Local): when this device last found its snapshot too
/// large to upload (its own size limit or the relay's `413 snapshot_too_large`); NULL otherwise.
/// No upload is tried for a day after it, across restarts, so an over-limit profile is not dumped
/// under the profile lock on every launch. An upload or another vault binding clears it.
pub(crate) const MIGRATION_032: &str = r#"
ALTER TABLE sync_state ADD COLUMN snapshot_too_large_at INTEGER;
"#;

/// 033: `sync_state.snapshot_barrier` (Local): the barrier of the newest snapshot this device
/// uploaded or restored (or the barrier it started syncing at). A device whose barrier is above it
/// crossed a barrier and has not yet uploaded a snapshot at the new one, which it then does at its
/// first clean round (ruling T8-2), across restarts. Existing rows count as snapshotted at the
/// barrier they last marked (`MIN(marker_barrier, barrier)`), so a crossing whose marker is still
/// unsealed keeps its forced upload.
pub(crate) const MIGRATION_033: &str = r#"
ALTER TABLE sync_state ADD COLUMN snapshot_barrier INTEGER NOT NULL DEFAULT 0;
UPDATE sync_state SET snapshot_barrier = MIN(marker_barrier, barrier);
"#;

/// 034: `asset_logos` (Local): a per-device cache of stock logos fetched from Yahoo
/// (spec 2026-11-14-asset-logos). `ticker` is upper case; `image` holds the normalized PNG, NULL
/// for a remembered miss (retried after 30 days); `checked_at` is when the lookup ended.
pub(crate) const MIGRATION_034: &str = r#"
CREATE TABLE asset_logos (
    id TEXT PRIMARY KEY,
    ticker TEXT NOT NULL UNIQUE,
    image BLOB,
    mime TEXT,
    checked_at INTEGER NOT NULL
);
"#;

/// 035: `sync_blobs` (Local): this device's queue of document and photo content to move to or
/// from the sync server. `state`: `up` = held here, the server has not confirmed it; `down` =
/// referenced, not held here; `done` = held here and known to the server. `row_at` is the owning
/// row's `uploaded_at` (documents) or `created_at` (photos). Never leaves the device.
pub(crate) const MIGRATION_035: &str = r#"
CREATE TABLE sync_blobs (
    blob_id TEXT PRIMARY KEY,
    state TEXT NOT NULL CHECK (state IN ('up', 'down', 'done')),
    thumbnail INTEGER NOT NULL DEFAULT 0 CHECK (thumbnail IN (0, 1)),
    wanted INTEGER NOT NULL DEFAULT 0 CHECK (wanted IN (0, 1)),
    active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
    row_at INTEGER NOT NULL DEFAULT 0,
    queued_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_try_at INTEGER NOT NULL DEFAULT 0,
    last_error TEXT CHECK (last_error IN
        ('network', 'server', 'notOnServer', 'unreadable', 'noRoom', 'invalidId', 'local')),
    last_error_at INTEGER
) WITHOUT ROWID;
CREATE INDEX idx_sync_blobs_state ON sync_blobs (state, next_try_at);
"#;

/// 036: `sync_held_blobs` (Local): blobs a device-sync replace holds (ADR 0030). A join, repair or
/// re-sync records every blob the device's document and photo rows named before it; the blob
/// sweep keeps them until the first pull after the replace has caught up, so a row that comes
/// back with that pull finds its content. `held_at` is when the replace held it (unix seconds).
pub(crate) const MIGRATION_036: &str = r#"
CREATE TABLE sync_held_blobs (
    blob_id TEXT PRIMARY KEY,
    held_at INTEGER NOT NULL
) WITHOUT ROWID;
"#;

/// 037: `sync_blobs.last_error` gains `refused` (the sync server refuses the blob for good: too
/// large, empty, a length it cannot take, or a server without the blob route) and `conflict` (the
/// server holds other content under the blob's ID). Neither is retried by itself. SQLite cannot
/// change a CHECK, so the table is rebuilt (create new, copy, drop, rename) with its index.
pub(crate) const MIGRATION_037: &str = r#"
CREATE TABLE sync_blobs_new (
    blob_id TEXT PRIMARY KEY,
    state TEXT NOT NULL CHECK (state IN ('up', 'down', 'done')),
    thumbnail INTEGER NOT NULL DEFAULT 0 CHECK (thumbnail IN (0, 1)),
    wanted INTEGER NOT NULL DEFAULT 0 CHECK (wanted IN (0, 1)),
    active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
    row_at INTEGER NOT NULL DEFAULT 0,
    queued_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_try_at INTEGER NOT NULL DEFAULT 0,
    last_error TEXT CHECK (last_error IN
        ('network', 'server', 'notOnServer', 'unreadable', 'noRoom', 'invalidId', 'local',
         'refused', 'conflict')),
    last_error_at INTEGER
) WITHOUT ROWID;
INSERT INTO sync_blobs_new
    (blob_id, state, thumbnail, wanted, active, row_at, queued_at, attempts, next_try_at,
     last_error, last_error_at)
SELECT blob_id, state, thumbnail, wanted, active, row_at, queued_at, attempts, next_try_at,
     last_error, last_error_at
FROM sync_blobs;
DROP INDEX idx_sync_blobs_state;
DROP TABLE sync_blobs;
ALTER TABLE sync_blobs_new RENAME TO sync_blobs;
CREATE INDEX idx_sync_blobs_state ON sync_blobs (state, next_try_at);
"#;

/// 038: `sync_blobs.size`: the plaintext size of an entry's content as the store recorded it when
/// the entry last became `up`, kept while it is `done` (NULL for `down` entries, and for entries
/// from before this migration until the next full reconcile). The status and the round's upload pick read it from
/// the queue, so neither walks the store's blobs (ADR 0030).
pub(crate) const MIGRATION_038: &str = r#"
ALTER TABLE sync_blobs ADD COLUMN size INTEGER;
"#;

/// 039: sync_state.last_complete_at (Local): when a round last succeeded with nothing left to send
/// here (spec 2026-11-14 §7.2); NULL before the first.
pub(crate) const MIGRATION_039: &str = r#"
ALTER TABLE sync_state ADD COLUMN last_complete_at INTEGER;
"#;

/// 040: removing a device and changing the key (spec 2026-11-16-device-sync-phase-5-removal-design
/// §11.1). `sync_devices` gains three Synced write-once columns: `cert`, the device's certificate
/// (base64url, how it got in), `left_record` and `removal_record`, the signed records that it
/// left or that another device removed it (`removed` is set with the latter), and
/// `confirm_record`, the signed record that a person confirmed it on a trusted device. `sync_state` gains
/// Local columns: `device_sign_key` (this device's Ed25519 seed), `rotation_pending` (a key
/// change sent or about to be sent, secret-bearing JSON), `rekey_seen` (the newest relay rotation
/// processed), `kit_epoch_saved` (the epoch of the newest saved Recovery Kit; NULL is the setup
/// Kit, epoch 0) and `snapshot_epoch_due` (a snapshot under the new key is due). `sync_trust` is
/// the pinned store of verified devices (`state` only moves forward; `cut_off_epoch` is the first
/// epoch a left or removed device does not have, NULL while it still knows the current key;
/// `ticket_pub` is UNIQUE, a join ticket is used once; `kit_unconfirmed` marks a device vouched
/// for only by a Recovery Kit certificate, which gets a new key only when the person ticks it;
/// `confirmed`, a person confirmed it).
/// `sync_epochs` records the relay position
/// each key epoch started at; an enabled profile gets its epoch 0 row at head 0.
pub(crate) const MIGRATION_040: &str = r#"
ALTER TABLE sync_devices ADD COLUMN cert TEXT;
ALTER TABLE sync_devices ADD COLUMN left_record TEXT;
ALTER TABLE sync_devices ADD COLUMN removal_record TEXT;
ALTER TABLE sync_devices ADD COLUMN confirm_record TEXT;
ALTER TABLE sync_state ADD COLUMN device_sign_key BLOB;
ALTER TABLE sync_state ADD COLUMN rotation_pending TEXT;
ALTER TABLE sync_state ADD COLUMN rekey_seen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_state ADD COLUMN kit_epoch_saved INTEGER;
ALTER TABLE sync_state ADD COLUMN snapshot_epoch_due INTEGER NOT NULL DEFAULT 0;
CREATE TABLE sync_trust (device TEXT PRIMARY KEY, cert TEXT NOT NULL, kind INTEGER NOT NULL,
    issuer TEXT NOT NULL, sign_pub BLOB NOT NULL, box_pub BLOB NOT NULL,
    ticket_pub BLOB UNIQUE, state TEXT NOT NULL CHECK (state IN ('trusted','left','removed')),
    state_record TEXT, state_by TEXT, state_at INTEGER, cut_off_epoch INTEGER,
    pinned_at INTEGER NOT NULL,
    kit_unconfirmed INTEGER NOT NULL DEFAULT 0 CHECK (kit_unconfirmed IN (0, 1)),
    confirmed INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0, 1)));
CREATE TABLE sync_epochs (epoch INTEGER PRIMARY KEY, rotation_head INTEGER NOT NULL,
    adopted_at INTEGER NOT NULL, by_device TEXT);
INSERT INTO sync_epochs (epoch, rotation_head, adopted_at)
    SELECT key_epoch, 0, strftime('%s','now') FROM sync_state WHERE key_epoch IS NOT NULL;
"#;

/// 043: a sell target next to a buy target on one watched stock (spec
/// 2026-12-18-watch-buy-sell-targets-design §2). `entry_second_target_price` (Synced, in the target
/// column group): the sell target as entered, set only while the primary target
/// (`target_price`, `target_direction = 'below'`) is the buy target. `second_target_price`
/// (recomputed): its current-unit value, derived by the split reconcile like `target_price`.
/// Additive: an older device sees and edits the primary target only.
pub(crate) const MIGRATION_043: &str = r#"
ALTER TABLE watched_stocks ADD COLUMN entry_second_target_price TEXT;
ALTER TABLE watched_stocks ADD COLUMN second_target_price TEXT;
"#;

#[cfg(test)]
mod migration_043 {
    use super::*;

    #[test]
    fn an_existing_target_keeps_its_meaning_and_has_no_second_target() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let all = all_migrations();
        let before: Vec<_> = all
            .iter()
            .copied()
            .filter(|(name, _)| *name < "043_watch_second_target")
            .collect();
        run_chain(&conn, &before).expect("chain to 042");
        conn.execute_batch(
            "INSERT INTO watched_stocks (id, ticker, target_price, target_direction,
                 entry_target_price) VALUES ('w1', 'AAPL', '150', 'below', '150')",
        )
        .expect("watch row");
        run_chain(&conn, &all).expect("043");
        let row: (String, String, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT target_price, target_direction, entry_second_target_price,
                        second_target_price FROM watched_stocks WHERE id = 'w1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .expect("row");
        assert_eq!(row, ("150".into(), "below".into(), None, None));
    }
}

/// 044: storage for the first look and for taken-over key changes (spec
/// 2026-11-21-sync-key-change-takeover-design §2.2, §2.4); all Local. `sync_seen_ops.looked`: 1
/// for a note made by the look (a hash seen at that position, not an op handled), 0 for a handled
/// op. `sync_epochs.taken_over_by`: the epoch whose key change took this one over, NULL while
/// none. `sync_state.looked_through`: the end of the furthest looked stretch, NULL while none.
pub(crate) const MIGRATION_044: &str = r#"
ALTER TABLE sync_seen_ops ADD COLUMN looked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_epochs ADD COLUMN taken_over_by INTEGER;
ALTER TABLE sync_state ADD COLUMN looked_through INTEGER;
"#;

#[cfg(test)]
mod migration_044 {
    use super::*;

    fn before_044(conn: &Connection) {
        let all = all_migrations();
        let before: Vec<_> = all
            .iter()
            .copied()
            .filter(|(name, _)| *name < "044_sync_takeover")
            .collect();
        run_chain(conn, &before).expect("chain to 043");
    }

    #[test]
    fn a_fresh_database_has_the_three_columns_empty() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        conn.execute_batch(
            "INSERT INTO sync_seen_ops (pos, hash) VALUES (1, x'aa'); \
             INSERT INTO sync_epochs (epoch, rotation_head, adopted_at) VALUES (0, 0, 1);",
        )
        .expect("rows");
        let looked: i64 = conn
            .query_row("SELECT looked FROM sync_seen_ops", [], |r| r.get(0))
            .expect("looked");
        let taken: Option<i64> = conn
            .query_row("SELECT taken_over_by FROM sync_epochs", [], |r| r.get(0))
            .expect("taken_over_by");
        assert_eq!((looked, taken), (0, None));
        conn.execute_batch("SELECT looked_through FROM sync_state")
            .expect("looked_through exists");
    }

    #[test]
    fn a_version_043_database_keeps_its_rows_as_handled_and_unmarked() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        before_044(&conn);
        conn.execute_batch(
            "INSERT INTO sync_seen_ops (pos, hash) VALUES (7, x'bb'); \
             INSERT INTO sync_epochs (epoch, rotation_head, adopted_at) VALUES (1, 4, 1); \
             INSERT INTO sync_state (id, device_id, cursor) VALUES (1, x'11111111111111111111111111111111', 3);",
        )
        .expect("043 rows");
        run_chain(&conn, &all_migrations()).expect("044");
        let (looked, hash): (i64, Vec<u8>) = conn
            .query_row("SELECT looked, hash FROM sync_seen_ops", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .expect("seen row");
        assert_eq!((looked, hash), (0, vec![0xbb]), "a stored note is handled");
        let taken: Option<i64> = conn
            .query_row("SELECT taken_over_by FROM sync_epochs", [], |r| r.get(0))
            .expect("epoch");
        assert_eq!(taken, None);
        let through: Option<i64> = conn
            .query_row("SELECT looked_through FROM sync_state", [], |r| r.get(0))
            .expect("state");
        assert_eq!(through, None);
    }
}

/// 042: local notes for a key change's range and for handled positions (spec
/// 2026-11-20-sync-audit-2-fixes-design §2.3, rules 6 and 9a); all Local. `sync_range_notes`: per
/// key epoch, the envelope hash of every op of the range its key change binds, by relay position.
/// `sync_epochs.range_base` / `range_count`: the base and the number of notes of that range, NULL
/// while none was stored. `sync_seen_ops`: the hashes of ops this device handled above its stored
/// cursor, by position. `sync_state.restored_seq`: the position of the last snapshot restored
/// here (part of the device's place), NULL while none.
pub(crate) const MIGRATION_042: &str = r#"
CREATE TABLE sync_range_notes (epoch INTEGER NOT NULL, pos INTEGER NOT NULL,
    hash BLOB NOT NULL, PRIMARY KEY (epoch, pos));
CREATE TABLE sync_seen_ops (pos INTEGER PRIMARY KEY, hash BLOB NOT NULL);
ALTER TABLE sync_epochs ADD COLUMN range_base INTEGER;
ALTER TABLE sync_epochs ADD COLUMN range_count INTEGER;
ALTER TABLE sync_state ADD COLUMN restored_seq INTEGER;
"#;

#[cfg(test)]
mod migration_042 {
    use super::*;

    fn before_042(conn: &Connection) {
        let all = all_migrations();
        let before: Vec<_> = all
            .iter()
            .copied()
            .filter(|(name, _)| *name < "042_sync_range_notes")
            .collect();
        run_chain(conn, &before).expect("chain to 041");
    }

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .expect("count")
    }

    #[test]
    fn the_note_tables_exist_empty_and_the_new_columns_start_null() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        before_042(&conn);
        conn.execute_batch(
            "INSERT INTO sync_epochs (epoch, rotation_head, adopted_at) VALUES (0, 0, 1)",
        )
        .expect("epoch row");
        run_chain(&conn, &all_migrations()).expect("042");
        assert_eq!(count(&conn, "sync_range_notes"), 0);
        assert_eq!(count(&conn, "sync_seen_ops"), 0);
        let (base, notes): (Option<i64>, Option<i64>) = conn
            .query_row("SELECT range_base, range_count FROM sync_epochs", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .expect("epoch columns");
        assert_eq!((base, notes), (None, None));
    }

    #[test]
    fn the_notes_are_keyed_by_position() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        let range = |epoch: i64, pos: i64| {
            conn.execute(
                "INSERT INTO sync_range_notes (epoch, pos, hash) VALUES (?1, ?2, x'aa')",
                rusqlite::params![epoch, pos],
            )
        };
        range(1, 5).expect("note");
        range(2, 5).expect("same position, another epoch");
        assert!(range(1, 5).is_err(), "one note per epoch and position");
        let seen = |pos: i64| {
            conn.execute(
                "INSERT INTO sync_seen_ops (pos, hash) VALUES (?1, x'bb')",
                [pos],
            )
        };
        seen(7).expect("seen");
        assert!(seen(7).is_err(), "one note per position");
    }
}

/// 041: the Recovery Kit as a paper device and automatic confirmation (spec
/// 2026-11-16-device-sync-phase-5-revision-ux §7.2). `sync_devices.kit_storage` (Synced, the
/// strongest value wins, As built R-54, only on the Kit's row): where the Kit was saved (`paper`,
/// `copied`, `file`, `cloud`), NULL while it was not. `sync_trust_seen` (Local): the relay
/// position at which this device first saw a device's certificate or `left` record (the first one
/// wins).
/// `sync_tickets` (Local): the join tickets holders announced, with the announcing device and the
/// relay position. `sync_trust.kit_unconfirmed` and `sync_state.kit_epoch_saved` stay unused.
pub(crate) const MIGRATION_041: &str = r#"
ALTER TABLE sync_devices ADD COLUMN kit_storage TEXT;
CREATE TABLE sync_trust_seen (device TEXT NOT NULL,
    what TEXT NOT NULL CHECK (what IN ('cert','left')), pos INTEGER NOT NULL,
    PRIMARY KEY (device, what));
CREATE TABLE sync_tickets (ticket_pub BLOB PRIMARY KEY, issuer TEXT NOT NULL,
    pos INTEGER NOT NULL);
"#;

#[cfg(test)]
mod migration_041 {
    use super::*;

    fn before_041(conn: &Connection) {
        let all = all_migrations();
        let before: Vec<_> = all
            .iter()
            .copied()
            .filter(|(name, _)| *name < "041_sync_recovery_kit")
            .collect();
        run_chain(conn, &before).expect("chain to 040");
    }

    #[test]
    fn sync_devices_takes_an_empty_kit_storage_column() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        before_041(&conn);
        conn.execute_batch(
            "INSERT INTO sync_devices (id, public_key, name, platform, app_version, joined_at) \
             VALUES ('aa', 'KEY', 'Mac', 'macos', '1.0', 1)",
        )
        .expect("row");
        run_chain(&conn, &all_migrations()).expect("041");
        let storage: Option<String> = conn
            .query_row("SELECT kit_storage FROM sync_devices", [], |r| r.get(0))
            .expect("kit_storage");
        assert_eq!(storage, None);
    }

    #[test]
    fn the_first_seen_positions_and_the_tickets_exist_with_their_rules() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        let seen = |device: &str, what: &str, pos: i64| {
            conn.execute(
                "INSERT INTO sync_trust_seen (device, what, pos) VALUES (?1, ?2, ?3)",
                rusqlite::params![device, what, pos],
            )
        };
        seen("d", "cert", 5).expect("cert");
        seen("d", "left", 9).expect("left");
        assert!(
            seen("d", "cert", 7).is_err(),
            "one position per device and kind"
        );
        assert!(seen("d", "removal", 7).is_err(), "the CHECK");
        let ticket = |pub_key: &[u8], pos: i64| {
            conn.execute(
                "INSERT INTO sync_tickets (ticket_pub, issuer, pos) VALUES (?1, 'h', ?2)",
                rusqlite::params![pub_key, pos],
            )
        };
        ticket(b"ticket", 3).expect("ticket");
        assert!(ticket(b"ticket", 4).is_err(), "one position per ticket");
    }
}

#[cfg(test)]
mod migration_040 {
    use super::*;

    fn before_040(conn: &Connection) {
        let all = all_migrations();
        let before: Vec<_> = all
            .iter()
            .copied()
            .filter(|(name, _)| *name < "040_sync_device_removal")
            .collect();
        run_chain(conn, &before).expect("chain to 039");
    }

    fn columns(conn: &Connection, table: &str) -> Vec<String> {
        let mut stmt = conn
            .prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
            .expect("pragma");
        stmt.query_map([], |r| r.get(0))
            .expect("rows")
            .map(|r| r.expect("name"))
            .collect()
    }

    #[test]
    fn sync_devices_takes_three_empty_columns() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        before_040(&conn);
        conn.execute_batch(
            "INSERT INTO sync_devices (id, public_key, name, platform, app_version, joined_at) \
             VALUES ('aa', 'KEY', 'Mac', 'macos', '1.0', 1)",
        )
        .expect("row");
        run_chain(&conn, &all_migrations()).expect("040");
        let row: (Option<String>, Option<String>, Option<String>, i64) = conn
            .query_row(
                "SELECT cert, left_record, removal_record, removed FROM sync_devices",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .expect("columns");
        assert_eq!(row, (None, None, None, 0));
        let confirmation: Option<String> = conn
            .query_row("SELECT confirm_record FROM sync_devices", [], |r| r.get(0))
            .expect("confirm_record");
        assert_eq!(confirmation, None);
    }

    #[test]
    fn sync_state_takes_the_local_columns_with_their_defaults() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        before_040(&conn);
        conn.execute_batch("INSERT INTO sync_state (id, device_id) VALUES (1, x'00')")
            .expect("row");
        run_chain(&conn, &all_migrations()).expect("040");
        let row: (Option<Vec<u8>>, Option<String>, i64, Option<i64>, i64) = conn
            .query_row(
                "SELECT device_sign_key, rotation_pending, rekey_seen, kit_epoch_saved, \
                   snapshot_epoch_due FROM sync_state",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .expect("columns");
        assert_eq!(row, (None, None, 0, None, 0));
    }

    #[test]
    fn the_trust_store_and_the_epochs_exist_with_the_specs_columns() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        assert_eq!(
            columns(&conn, "sync_trust"),
            [
                "device",
                "cert",
                "kind",
                "issuer",
                "sign_pub",
                "box_pub",
                "ticket_pub",
                "state",
                "state_record",
                "state_by",
                "state_at",
                "cut_off_epoch",
                "pinned_at",
                "kit_unconfirmed",
                "confirmed"
            ]
        );
        assert_eq!(
            columns(&conn, "sync_epochs"),
            [
                "epoch",
                "rotation_head",
                "adopted_at",
                "by_device",
                "range_base",
                "range_count",
                // Added by 044_sync_takeover; the chain runs whole here.
                "taken_over_by"
            ]
        );
        let insert = |device: &str, state: &str, ticket: Option<&[u8]>| {
            conn.execute(
                "INSERT INTO sync_trust (device, cert, kind, issuer, sign_pub, box_pub, \
                   ticket_pub, state, pinned_at) VALUES (?1, 'c', 2, 'i', x'01', x'02', ?2, ?3, 1)",
                rusqlite::params![device, ticket, state],
            )
        };
        for (i, state) in ["trusted", "left", "removed"].iter().enumerate() {
            insert(&format!("d{i}"), state, None).expect(state);
        }
        assert!(insert("d9", "superseded", None).is_err(), "the CHECK");
        assert!(
            conn.execute("UPDATE sync_trust SET kit_unconfirmed = 2", [])
                .is_err(),
            "kit_unconfirmed is 0 or 1"
        );
        insert("t1", "trusted", Some(b"ticket")).expect("first use of a ticket");
        assert!(
            insert("t2", "trusted", Some(b"ticket")).is_err(),
            "a ticket is pinned once"
        );
        assert!(
            insert("d0", "trusted", None).is_err(),
            "one entry per device"
        );
    }

    #[test]
    fn an_enabled_profile_gets_its_epoch_0_row() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        before_040(&conn);
        conn.execute_batch(
            "INSERT INTO sync_state (id, enabled, device_id, key_epoch) VALUES (1, 1, x'00', 0)",
        )
        .expect("row");
        run_chain(&conn, &all_migrations()).expect("040");
        let rows: Vec<(i64, i64, Option<String>)> = conn
            .prepare("SELECT epoch, rotation_head, by_device FROM sync_epochs")
            .expect("prepare")
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .expect("rows")
            .map(|r| r.expect("row"))
            .collect();
        assert_eq!(rows, [(0, 0, None)]);
        let adopted: i64 = conn
            .query_row("SELECT adopted_at FROM sync_epochs", [], |r| r.get(0))
            .expect("adopted_at");
        assert!(adopted > 1_700_000_000, "unix seconds of the migration");
    }

    #[test]
    fn a_profile_without_a_vault_gets_no_epoch() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        before_040(&conn);
        conn.execute_batch("INSERT INTO sync_state (id, device_id) VALUES (1, x'00')")
            .expect("row");
        run_chain(&conn, &all_migrations()).expect("040");
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM sync_epochs", [], |r| r.get(0))
            .expect("count");
        assert_eq!(rows, 0);

        let fresh = Connection::open_in_memory().expect("in-memory db");
        run_chain(&fresh, &all_migrations()).expect("full chain");
        let rows: i64 = fresh
            .query_row("SELECT COUNT(*) FROM sync_epochs", [], |r| r.get(0))
            .expect("count");
        assert_eq!(rows, 0, "a profile without sync has no row");
    }
}

#[cfg(test)]
mod migration_039 {
    use super::*;

    #[test]
    fn sync_state_takes_an_empty_last_complete_at() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let all = all_migrations();
        let before: Vec<_> = all
            .iter()
            .copied()
            .filter(|(name, _)| *name < "039_sync_last_complete")
            .collect();
        run_chain(&conn, &before).expect("chain to 038");
        conn.execute_batch(
            "INSERT INTO sync_state (id, device_id, last_success_at) VALUES (1, x'00', 5)",
        )
        .expect("row");
        run_chain(&conn, &all).expect("039");
        let (success, complete): (Option<i64>, Option<i64>) = conn
            .query_row(
                "SELECT last_success_at, last_complete_at FROM sync_state",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("column");
        assert_eq!(
            (success, complete),
            (Some(5), None),
            "no backfill: the next complete round fills it"
        );
        conn.execute("UPDATE sync_state SET last_complete_at = 9", [])
            .expect("set");
    }

    #[test]
    fn a_profile_without_sync_takes_the_column_too() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        let rows: i64 = conn
            .query_row("SELECT COUNT(last_complete_at) FROM sync_state", [], |r| {
                r.get(0)
            })
            .expect("column");
        assert_eq!(rows, 0);
    }
}

#[cfg(test)]
mod migration_038 {
    use super::*;

    #[test]
    fn sync_blobs_keeps_its_entries_and_takes_a_size() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let all = all_migrations();
        let before: Vec<_> = all
            .iter()
            .copied()
            .filter(|(name, _)| *name < "038_sync_blobs_size")
            .collect();
        run_chain(&conn, &before).expect("chain to 037");
        conn.execute_batch(
            "INSERT INTO sync_blobs (blob_id, state, queued_at) VALUES ('b1', 'up', 8)",
        )
        .expect("entry");
        run_chain(&conn, &all).expect("038");
        let size: Option<i64> = conn
            .query_row(
                "SELECT size FROM sync_blobs WHERE blob_id = 'b1'",
                [],
                |r| r.get(0),
            )
            .expect("kept");
        assert_eq!(size, None, "known at the next full reconcile");
        conn.execute("UPDATE sync_blobs SET size = 42 WHERE blob_id = 'b1'", [])
            .expect("size");
    }
}

#[cfg(test)]
mod migration_037 {
    use super::*;

    #[test]
    fn sync_blobs_keeps_its_entries_and_takes_the_two_refusals() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let all = all_migrations();
        let before: Vec<_> = all
            .iter()
            .copied()
            .filter(|(name, _)| *name < "037_sync_blobs_refusals")
            .collect();
        run_chain(&conn, &before).expect("chain to 036");
        conn.execute_batch(
            "INSERT INTO sync_blobs (blob_id, state, thumbnail, wanted, active, row_at, queued_at, \
               attempts, next_try_at, last_error, last_error_at) \
             VALUES ('b1', 'down', 1, 1, 0, 7, 8, 2, 9, 'notOnServer', 10)",
        )
        .expect("entry");
        run_chain(&conn, &all).expect("037");
        let entry: (String, i64, i64, i64, i64, i64, i64, String, i64) = conn
            .query_row(
                "SELECT state, thumbnail, wanted, row_at, queued_at, attempts, next_try_at, \
                   last_error, last_error_at FROM sync_blobs WHERE blob_id = 'b1'",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                        r.get(7)?,
                        r.get(8)?,
                    ))
                },
            )
            .expect("kept");
        assert_eq!(
            entry,
            ("down".into(), 1, 1, 7, 8, 2, 9, "notOnServer".into(), 10)
        );
        for code in ["refused", "conflict"] {
            conn.execute(
                "UPDATE sync_blobs SET last_error = ?1 WHERE blob_id = 'b1'",
                [code],
            )
            .expect(code);
        }
        assert!(conn
            .execute("UPDATE sync_blobs SET last_error = 'other'", [])
            .is_err());
    }
}

#[cfg(test)]
mod migration_033 {
    use super::*;

    #[test]
    fn sync_state_gains_snapshot_barrier_from_the_marked_barrier() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let all = all_migrations();
        let before: Vec<_> = all
            .iter()
            .copied()
            .filter(|(name, _)| *name < "033_sync_snapshot_barrier")
            .collect();
        run_chain(&conn, &before).expect("chain to 032");
        conn.execute_batch(
            "INSERT INTO sync_state (id, device_id, barrier, marker_barrier) VALUES (1, x'00', 26, 25)",
        )
        .expect("row");
        run_chain(&conn, &all).expect("033");
        let barrier: i64 = conn
            .query_row("SELECT snapshot_barrier FROM sync_state", [], |r| r.get(0))
            .expect("column");
        assert_eq!(
            barrier, 25,
            "a crossing with its marker unsealed keeps its forced upload"
        );
    }
}

#[cfg(test)]
mod migration_032 {
    use super::*;

    #[test]
    fn sync_state_gains_snapshot_too_large_at_unset() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        conn.execute(
            "INSERT INTO sync_state (id, device_id) VALUES (1, x'00')",
            [],
        )
        .expect("row");
        let at: Option<i64> = conn
            .query_row("SELECT snapshot_too_large_at FROM sync_state", [], |r| {
                r.get(0)
            })
            .expect("column");
        assert_eq!(at, None);
    }
}

#[cfg(test)]
mod migration_031 {
    use super::*;

    #[test]
    fn sync_state_gains_missed_below_barrier_unset() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        conn.execute(
            "INSERT INTO sync_state (id, device_id) VALUES (1, x'00')",
            [],
        )
        .expect("row");
        let missed: Option<i64> = conn
            .query_row("SELECT missed_below_barrier FROM sync_state", [], |r| {
                r.get(0)
            })
            .expect("column");
        assert_eq!(missed, None);
    }
}

#[cfg(test)]
mod migration_030 {
    use super::*;

    #[test]
    fn sync_state_gains_the_engine_columns_with_defaults() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_chain(&conn, &all_migrations()).expect("full chain");
        conn.execute(
            "INSERT INTO sync_state (id, device_id) VALUES (1, x'00')",
            [],
        )
        .expect("row");
        #[allow(clippy::type_complexity)]
        let row: (
            Option<i64>,
            i64,
            Option<i64>,
            Option<i64>,
            i64,
            i64,
            Option<i64>,
            i64,
        ) = conn
            .query_row(
                "SELECT barrier_seq, marker_barrier, capture_broken_at, vault_gone_at, \
                        pulled_bytes, pulled_bytes_base, snapshot_uploaded_at, binding_written \
                 FROM sync_state",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                        r.get(7)?,
                    ))
                },
            )
            .expect("columns");
        assert_eq!(row, (None, 0, None, None, 0, 0, None, 0));
        assert!(
            conn.execute("UPDATE sync_state SET binding_written = 2", [])
                .is_err(),
            "binding_written CHECK"
        );
    }
}

#[cfg(test)]
mod migration_012 {
    use super::*;
    use crate::services::currency::breakdown_from_json;
    use std::collections::HashMap;

    /// A database as it was before `012`: every migration that comes earlier in the chain.
    fn database_before_012() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "012_retire_czk_caches")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn
    }

    /// A pre-012 snapshot row: the eight CZK totals in column order (savings, loans,
    /// investments, crypto, bonds, personal real estate, investment real estate, other assets)
    /// plus `(breakdown column, JSON)` pairs on top of the `'{}'` defaults.
    fn add_snapshot(
        conn: &Connection,
        id: &str,
        day: i64,
        totals: [&str; 8],
        json: &[(&str, &str)],
    ) {
        conn.execute(
            "INSERT INTO portfolio_metrics_history
                (id, total_savings, total_loans_principal, total_investments, total_crypto,
                 total_bonds, total_real_estate_personal, total_real_estate_investment,
                 total_other_assets, recorded_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            rusqlite::params![
                id, totals[0], totals[1], totals[2], totals[3], totals[4], totals[5], totals[6],
                totals[7], day
            ],
        )
        .expect("snapshot row");
        for (column, value) in json {
            conn.execute(
                &format!("UPDATE portfolio_metrics_history SET {column} = ?1 WHERE id = ?2"),
                [value, &id],
            )
            .expect("breakdown");
        }
    }

    fn breakdown(conn: &Connection, id: &str, column: &str) -> HashMap<String, f64> {
        let json: String = conn
            .query_row(
                &format!("SELECT {column} FROM portfolio_metrics_history WHERE id = ?1"),
                [id],
                |r| r.get(0),
            )
            .expect("breakdown column");
        breakdown_from_json(&json)
    }

    fn map(entries: &[(&str, f64)]) -> HashMap<String, f64> {
        entries.iter().map(|(c, v)| (c.to_string(), *v)).collect()
    }

    fn column_names(conn: &Connection, table: &str) -> Vec<String> {
        let mut stmt = conn
            .prepare(&format!("PRAGMA table_info({table})"))
            .expect("table_info");
        stmt.query_map([], |r| r.get::<_, String>(1))
            .expect("columns")
            .map(|c| c.expect("column"))
            .collect()
    }

    #[test]
    fn a_legacy_row_gets_czk_breakdowns_from_its_totals_once() {
        let conn = database_before_012();
        add_snapshot(
            &conn,
            "legacy",
            86_400,
            ["100", "40", "30", "20", "10", "50", "70", "5"],
            &[],
        );
        add_snapshot(&conn, "empty", 2 * 86_400, ["0"; 8], &[]);

        run_migrations(&conn).expect("migrate to the current chain");

        let czk = |amount: f64| map(&[("CZK", amount)]);
        assert_eq!(
            breakdown(&conn, "legacy", "savings_by_currency"),
            czk(100.0)
        );
        assert_eq!(breakdown(&conn, "legacy", "loans_by_currency"), czk(40.0));
        assert_eq!(
            breakdown(&conn, "legacy", "investments_by_currency"),
            czk(30.0)
        );
        assert_eq!(breakdown(&conn, "legacy", "crypto_by_currency"), czk(20.0));
        assert_eq!(breakdown(&conn, "legacy", "bonds_by_currency"), czk(10.0));
        assert_eq!(
            breakdown(&conn, "legacy", "other_assets_by_currency"),
            czk(5.0)
        );
        assert_eq!(
            breakdown(&conn, "legacy", "real_estate_by_currency"),
            czk(120.0)
        );
        assert_eq!(
            breakdown(&conn, "legacy", "real_estate_personal_by_currency"),
            czk(50.0)
        );
        // Zero totals leave the breakdowns empty: nothing to record.
        for column in [
            "savings_by_currency",
            "loans_by_currency",
            "real_estate_by_currency",
            "real_estate_personal_by_currency",
        ] {
            assert!(breakdown(&conn, "empty", column).is_empty(), "{column}");
        }
    }

    #[test]
    fn a_native_row_keeps_its_breakdowns_and_splits_real_estate_in_its_own_currencies() {
        let conn = database_before_012();
        // Native breakdowns next to CZK totals at the row's rates (25 CZK per EUR).
        add_snapshot(
            &conn,
            "modern",
            86_400,
            ["100", "0", "75", "0", "0", "5000", "2500", "0"],
            &[
                ("savings_by_currency", r#"{"EUR":4}"#),
                ("investments_by_currency", r#"{"USD":3}"#),
                ("real_estate_by_currency", r#"{"EUR":300}"#),
            ],
        );
        // A CZK-only row (e.g. carried statics): the personal total is the native amount.
        add_snapshot(
            &conn,
            "czk",
            2 * 86_400,
            ["0", "0", "0", "0", "0", "100.1", "50.2", "0"],
            &[("real_estate_by_currency", r#"{"CZK":150.3}"#)],
        );
        // Only personal property: the whole breakdown is personal.
        add_snapshot(
            &conn,
            "personal",
            3 * 86_400,
            ["0", "0", "0", "0", "0", "2600", "0", "0"],
            &[("real_estate_by_currency", r#"{"EUR":100,"USD":5}"#)],
        );

        // Breakdowns without a readable amount (not JSON, not an object, only non-numeric
        // entries) count as empty: the CZK total is kept instead of losing both.
        add_snapshot(
            &conn,
            "corrupt",
            4 * 86_400,
            ["7", "0", "3", "2", "0", "10", "0", "0"],
            &[
                ("real_estate_by_currency", "not json"),
                ("savings_by_currency", ""),
                ("investments_by_currency", r#""text""#),
                ("crypto_by_currency", r#"{"USD":"bad"}"#),
            ],
        );
        // A CZK-only breakdown smaller than the personal total: personal is clamped to it, so
        // investment real estate never goes negative.
        add_snapshot(
            &conn,
            "short",
            5 * 86_400,
            ["0", "0", "0", "0", "0", "5000", "2500", "0"],
            &[("real_estate_by_currency", r#"{"CZK":3000}"#)],
        );

        run_migrations(&conn).expect("migrate to the current chain");

        let czk = |amount: f64| map(&[("CZK", amount)]);
        assert_eq!(breakdown(&conn, "corrupt", "savings_by_currency"), czk(7.0));
        assert_eq!(
            breakdown(&conn, "corrupt", "investments_by_currency"),
            czk(3.0)
        );
        assert_eq!(breakdown(&conn, "corrupt", "crypto_by_currency"), czk(2.0));
        assert_eq!(
            breakdown(&conn, "corrupt", "real_estate_by_currency"),
            czk(10.0)
        );
        assert_eq!(
            breakdown(&conn, "corrupt", "real_estate_personal_by_currency"),
            czk(10.0)
        );
        assert_eq!(
            breakdown(&conn, "short", "real_estate_personal_by_currency"),
            czk(3000.0)
        );
        assert_eq!(
            breakdown(&conn, "short", "real_estate_by_currency"),
            czk(3000.0)
        );
        assert_eq!(
            breakdown(&conn, "modern", "savings_by_currency"),
            map(&[("EUR", 4.0)])
        );
        assert_eq!(
            breakdown(&conn, "modern", "investments_by_currency"),
            map(&[("USD", 3.0)])
        );
        assert_eq!(
            breakdown(&conn, "modern", "real_estate_by_currency"),
            map(&[("EUR", 300.0)])
        );
        // The CZK totals' ratio (2/3 personal) applied to the native amounts, never a CZK bucket.
        let personal = breakdown(&conn, "modern", "real_estate_personal_by_currency");
        assert_eq!(personal.len(), 1);
        assert!((personal["EUR"] - 200.0).abs() < 1e-9, "{personal:?}");
        assert_eq!(
            breakdown(&conn, "czk", "real_estate_personal_by_currency"),
            map(&[("CZK", 100.1)])
        );
        assert_eq!(
            breakdown(&conn, "personal", "real_estate_personal_by_currency"),
            map(&[("EUR", 100.0), ("USD", 5.0)])
        );
    }

    /// `ALTER TABLE ... DROP COLUMN` needs SQLite 3.35 or newer.
    #[test]
    fn the_bundled_sqlite_supports_drop_column() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let version: String = conn
            .query_row("SELECT sqlite_version()", [], |r| r.get(0))
            .expect("version");
        let parts: Vec<u32> = version
            .split('.')
            .map(|part| part.parse().expect("numeric version part"))
            .collect();
        assert!(
            (parts[0], parts[1]) >= (3, 35),
            "SQLite {version} lacks DROP COLUMN"
        );
    }

    #[test]
    fn the_czk_cache_columns_are_dropped_and_the_native_rows_survive() {
        let conn = database_before_012();
        conn.execute_batch(
            "INSERT INTO stock_value_history (id, ticker, recorded_at, value_czk, quantity, price, currency)
               VALUES ('s', 'AAPL', 86400, '2300', '10', '10', 'USD');
             INSERT INTO crypto_value_history (id, ticker, recorded_at, value_czk, quantity, price, currency)
               VALUES ('c', 'BTC', 86400, '23000', '1', '1000', 'USD');",
        )
        .expect("ticker rows");

        run_migrations(&conn).expect("migrate to the current chain");

        let snapshot = column_names(&conn, "portfolio_metrics_history");
        assert!(
            snapshot.iter().all(|c| !c.starts_with("total_")),
            "{snapshot:?}"
        );
        assert!(snapshot.contains(&"real_estate_personal_by_currency".to_string()));
        for table in ["stock_value_history", "crypto_value_history"] {
            let columns = column_names(&conn, table);
            assert!(!columns.contains(&"value_czk".to_string()), "{table}");
            assert!(columns.contains(&"price".to_string()), "{table}");
        }
        let (quantity, price, currency): (String, String, String) = conn
            .query_row(
                "SELECT quantity, price, currency FROM stock_value_history WHERE id = 's'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("stock row");
        assert_eq!(
            (quantity.as_str(), price.as_str(), currency.as_str()),
            ("10", "10", "USD")
        );
    }
}

#[cfg(test)]
mod migration_017 {
    use super::*;

    /// A database as it was before `017`: every migration that comes earlier in the chain.
    fn database_before_017() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "017_profile_country")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn
    }

    /// The country a profile gets when the chain runs over a database that already had it.
    fn country_after_migrating(
        language: &str,
        currency: &str,
        packs: Option<&str>,
    ) -> Option<String> {
        let conn = database_before_017();
        conn.execute(
            "INSERT INTO user_profile (name, surname, email, currency, language)
             VALUES ('A', 'B', 'a@b.c', ?1, ?2)",
            [currency, language],
        )
        .expect("profile");
        if let Some(packs) = packs {
            conn.execute(
                "INSERT INTO app_config (key, value) VALUES ('rule_packs_enabled', ?1)",
                [packs],
            )
            .expect("packs");
        }
        run_migrations(&conn).expect("migrate to the current chain");
        conn.query_row("SELECT country FROM user_profile", [], |r| r.get(0))
            .expect("country")
    }

    #[test]
    fn czech_profiles_are_recognised_by_pack_language_or_currency() {
        let cz = |language, currency, packs| country_after_migrating(language, currency, packs);
        assert_eq!(
            cz("en", "EUR", Some(r#"["global","cz"]"#)).as_deref(),
            Some("CZ")
        );
        assert_eq!(cz("cs", "EUR", None).as_deref(), Some("CZ"));
        assert_eq!(cz("en", "CZK", None).as_deref(), Some("CZ"));
    }

    #[test]
    fn a_slovak_pack_gives_sk_and_a_profile_with_no_hint_stays_unset() {
        assert_eq!(
            country_after_migrating("en", "EUR", Some(r#"["global","sk"]"#)).as_deref(),
            Some("SK")
        );
        assert_eq!(country_after_migrating("en", "USD", None), None);
        assert_eq!(
            country_after_migrating("en", "USD", Some(r#"["global"]"#)),
            None
        );
    }

    #[test]
    fn a_single_enabled_country_pack_names_the_country() {
        let country = |packs| country_after_migrating("en", "EUR", Some(packs));
        assert_eq!(country(r#"["global","pl"]"#).as_deref(), Some("PL"));
        assert_eq!(country(r#"["pl"]"#).as_deref(), Some("PL"));
        assert_eq!(country(r#"["global","hu","hu"]"#).as_deref(), Some("HU"));
    }

    #[test]
    fn the_pack_wins_over_the_currency_and_the_interface_language() {
        assert_eq!(
            country_after_migrating("en", "CZK", Some(r#"["global","de"]"#)).as_deref(),
            Some("DE")
        );
        assert_eq!(
            country_after_migrating("cs", "CZK", Some(r#"["global","pl"]"#)).as_deref(),
            Some("PL")
        );
    }

    #[test]
    fn the_czech_and_slovak_packs_win_over_other_enabled_packs() {
        let country = |packs| country_after_migrating("en", "EUR", Some(packs));
        assert_eq!(country(r#"["global","pl","cz"]"#).as_deref(), Some("CZ"));
        assert_eq!(country(r#"["global","de","sk"]"#).as_deref(), Some("SK"));
        assert_eq!(country(r#"["global","sk","cz"]"#).as_deref(), Some("CZ"));
    }

    #[test]
    fn several_country_packs_are_ambiguous_and_fall_back_to_language_and_currency() {
        assert_eq!(
            country_after_migrating("en", "EUR", Some(r#"["global","pl","de"]"#)),
            None
        );
        assert_eq!(
            country_after_migrating("cs", "EUR", Some(r#"["global","pl","de"]"#)).as_deref(),
            Some("CZ")
        );
    }

    #[test]
    fn the_czech_interface_or_currency_still_counts_when_no_country_pack_is_enabled() {
        assert_eq!(
            country_after_migrating("cs", "EUR", Some(r#"["global"]"#)).as_deref(),
            Some("CZ")
        );
        assert_eq!(
            country_after_migrating("en", "CZK", Some("[]")).as_deref(),
            Some("CZ")
        );
    }

    #[test]
    fn a_stored_value_that_is_not_a_pack_list_is_ignored() {
        let country = |language, packs| country_after_migrating(language, "EUR", Some(packs));
        assert_eq!(country("cs", "not json").as_deref(), Some("CZ"));
        assert_eq!(country("en", "not json"), None);
        assert_eq!(country("en", r#""pl""#), None);
        assert_eq!(country("en", r#"{"pl":true}"#), None);
        assert_eq!(country("en", r#"["global",7]"#), None);
    }

    #[test]
    fn a_pack_id_that_is_not_two_ascii_letters_names_no_country() {
        let country = |packs| country_after_migrating("en", "EUR", Some(packs));
        assert_eq!(country(r#"["global","eu-bank"]"#), None);
        assert_eq!(country(r#"["global","p1"]"#), None);
        assert_eq!(country(r#"["global","pol"]"#), None);
    }

    #[test]
    fn the_column_is_nullable_text_and_a_second_run_changes_nothing() {
        let conn = database_before_017();
        run_migrations(&conn).expect("first run");
        run_migrations(&conn).expect("second run");
        let declared: String = conn
            .query_row(
                "SELECT type FROM pragma_table_info('user_profile') WHERE name = 'country'",
                [],
                |r| r.get(0),
            )
            .expect("column");
        assert_eq!(declared, "TEXT");
    }
}

#[cfg(test)]
mod migration_018 {
    use super::*;

    #[test]
    fn the_column_is_added_nullable_and_existing_profiles_keep_the_default() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "018_insurance_notice_days")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn.execute(
            "INSERT INTO user_profile (name, surname, email, currency, language)
             VALUES ('A', 'B', 'a@b.c', 'CZK', 'cs')",
            [],
        )
        .expect("profile");
        run_migrations(&conn).expect("migrate to the current chain");
        let stored: Option<i64> = conn
            .query_row("SELECT insurance_notice_days FROM user_profile", [], |r| {
                r.get(0)
            })
            .expect("column");
        assert_eq!(stored, None);
        let declared: String = conn
            .query_row(
                "SELECT type FROM pragma_table_info('user_profile') WHERE name = 'insurance_notice_days'",
                [],
                |r| r.get(0),
            )
            .expect("declared type");
        assert_eq!(declared, "INTEGER");
    }
}

#[cfg(test)]
mod migration_019 {
    use super::*;

    const DAY: i64 = 86_400;

    fn database_before_019() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "019_loan_manual_records")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn
    }

    /// `(amount, event_day)` of the loan's manual records, oldest first.
    fn records(conn: &Connection, loan: &str) -> Vec<(String, i64)> {
        conn.prepare(
            "SELECT amount, event_day FROM loan_events
             WHERE loan_id = ?1 AND kind = 'balance_check' ORDER BY event_day, created_at",
        )
        .expect("select")
        .query_map([loan], |r| Ok((r.get(0)?, r.get(1)?)))
        .expect("rows")
        .collect::<std::result::Result<Vec<_>, _>>()
        .expect("rows")
    }

    fn mirror(conn: &Connection, loan: &str) -> (Option<String>, Option<i64>) {
        conn.query_row(
            "SELECT balance_anchor_amount, balance_anchor_date FROM loans WHERE id = ?1",
            [loan],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .expect("mirror")
    }

    fn loan(conn: &Connection, id: &str, anchor: Option<(&str, i64)>) {
        conn.execute(
            "INSERT INTO loans (id, name, principal, start_date, balance_anchor_amount,
                                balance_anchor_date, updated_at)
             VALUES (?1, ?1, '1000000', ?2, ?3, ?4, 1767400000)",
            rusqlite::params![
                id,
                1_700_000_000 / DAY * DAY,
                anchor.map(|a| a.0),
                anchor.map(|a| a.1)
            ],
        )
        .expect("loan");
    }

    fn event(conn: &Connection, id: &str, loan: &str, kind: &str, day: i64, amount: &str, at: i64) {
        conn.execute(
            "INSERT INTO loan_events (id, loan_id, kind, event_day, amount, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![id, loan, kind, day, amount, at],
        )
        .expect("event");
    }

    #[test]
    fn a_form_anchor_becomes_a_manual_record_and_stays_the_mirror() {
        let conn = database_before_019();
        let day = 1_750_000_000 / DAY * DAY;
        loan(&conn, "form", Some(("800000", day)));
        run_migrations(&conn).expect("migrate to the current chain");

        assert_eq!(records(&conn, "form"), vec![("800000".to_string(), day)]);
        assert_eq!(mirror(&conn, "form"), (Some("800000".into()), Some(day)));
        let (id, created_at): (String, i64) = conn
            .query_row(
                "SELECT id, created_at FROM loan_events WHERE loan_id = 'form'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("record");
        assert_eq!(id.len(), 36, "ids are lowercase UUID v4 strings: {id}");
        assert_eq!(id, id.to_lowercase());
        assert_eq!(
            created_at, 1767400000,
            "the record takes the loan's updated_at"
        );
    }

    #[test]
    fn an_anchor_an_event_set_is_not_a_record_and_the_mirror_follows_the_records() {
        let conn = database_before_019();
        let day = 1_750_000_000 / DAY * DAY;
        // The extra payment of the day re-anchored the loan: no record is made, the mirror clears.
        loan(&conn, "extra", Some(("780000.00", day)));
        event(&conn, "e1", "extra", "extra_payment", day, "100000", 10);
        // An older statement check stays the newest record and so the mirror.
        loan(&conn, "check", Some(("700000.00", day + 30 * DAY)));
        event(
            &conn,
            "c1",
            "check",
            "balance_check",
            day - 10 * DAY,
            "900000",
            10,
        );
        event(
            &conn,
            "c2",
            "check",
            "balance_check",
            day + 30 * DAY,
            "700000.00",
            20,
        );
        // Neither anchor nor events: nothing to do.
        loan(&conn, "plain", None);
        run_migrations(&conn).expect("migrate to the current chain");

        assert!(records(&conn, "extra").is_empty());
        assert_eq!(mirror(&conn, "extra"), (None, None));
        assert_eq!(
            records(&conn, "check"),
            vec![
                ("900000".to_string(), day - 10 * DAY),
                ("700000.00".to_string(), day + 30 * DAY)
            ]
        );
        assert_eq!(
            mirror(&conn, "check"),
            (Some("700000.00".into()), Some(day + 30 * DAY))
        );
        assert!(records(&conn, "plain").is_empty());
        assert_eq!(mirror(&conn, "plain"), (None, None));
    }

    /// `(loan_id, amount, day)` of every row of the reconciliation table.
    fn legacy_anchors(conn: &Connection) -> Vec<(String, String, i64)> {
        conn.prepare("SELECT loan_id, amount, day FROM loan_legacy_anchors ORDER BY loan_id")
            .expect("select")
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .expect("rows")
            .collect::<std::result::Result<Vec<_>, _>>()
            .expect("rows")
    }

    #[test]
    fn an_anchor_an_event_re_anchored_is_kept_for_the_reconciliation() {
        let conn = database_before_019();
        let day = 1_750_000_000 / DAY * DAY;
        // The anchors an extra payment or a rate change wrote may hide a form anchor that the
        // event's re-anchoring overwrote: kept before the mirror is cleared.
        loan(&conn, "extra", Some(("700000", day)));
        event(&conn, "e1", "extra", "extra_payment", day, "100000", 10);
        loan(&conn, "rate", Some(("650000.50", day + DAY)));
        event(&conn, "r1", "rate", "rate_change", day + DAY, "0", 10);
        // Not kept: a form anchor with no event on its day (it became a record), an anchor on a
        // statement check's day, a loan without an anchor.
        loan(&conn, "form", Some(("800000", day)));
        loan(&conn, "check", Some(("900000", day)));
        event(&conn, "c1", "check", "balance_check", day, "900000", 10);
        loan(&conn, "plain", None);
        run_migrations(&conn).expect("migrate to the current chain");

        assert_eq!(
            legacy_anchors(&conn),
            vec![
                ("extra".to_string(), "700000".to_string(), day),
                ("rate".to_string(), "650000.50".to_string(), day + DAY),
            ]
        );
        // the mirror is still cleared for them (the ledger explains the day)
        assert_eq!(mirror(&conn, "extra"), (None, None));
        assert!(records(&conn, "extra").is_empty());
    }

    #[test]
    fn the_legacy_anchor_table_has_the_documented_columns() {
        let conn = database_before_019();
        run_migrations(&conn).expect("migrate to the current chain");
        let columns: Vec<(String, String, bool, i64)> = conn
            .prepare("SELECT name, type, \"notnull\", pk FROM pragma_table_info('loan_legacy_anchors') ORDER BY cid")
            .expect("columns")
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .expect("rows")
            .collect::<std::result::Result<Vec<_>, _>>()
            .expect("rows");
        assert_eq!(
            columns,
            vec![
                ("loan_id".to_string(), "TEXT".to_string(), false, 1),
                ("amount".to_string(), "TEXT".to_string(), true, 0),
                ("day".to_string(), "INTEGER".to_string(), true, 0),
            ]
        );
    }

    /// A loan whose form anchor an extra payment later overwrote (the user had set 700 000
    /// where the estimate says 780 000): the reconciliation after the migration turns it into
    /// a manual record, and a pure estimate stays an estimate.
    #[test]
    fn the_reconciliation_after_the_migration_restores_an_overridden_balance_only() {
        let conn = database_before_019();
        let start = 1_700_000_000 / DAY * DAY;
        let day = start + 366 * DAY;
        for (id, anchor) in [("overridden", "700000.00"), ("estimate", "780000.00")] {
            // zero interest, 10 000 a month from the start: 880 000 at `day`, 780 000 after
            // the extra payment of 100 000
            conn.execute(
                "INSERT INTO loans (id, name, principal, interest_rate, monthly_payment,
                                    start_date, balance_anchor_amount, balance_anchor_date,
                                    updated_at)
                 VALUES (?1, ?1, '1000000', '0', '10000', ?2, ?3, ?4, 1767400000)",
                rusqlite::params![id, start, anchor, day],
            )
            .expect("loan");
            event(
                &conn,
                &format!("x-{id}"),
                id,
                "extra_payment",
                day,
                "100000",
                10,
            );
        }
        run_migrations(&conn).expect("migrate to the current chain");
        assert_eq!(legacy_anchors(&conn).len(), 2);

        let restored = crate::services::loan_events::reconcile_legacy_anchors(&conn, 1_800_000_000)
            .expect("reconcile");
        assert_eq!(restored, 1);

        assert_eq!(
            records(&conn, "overridden"),
            vec![("700000.00".to_string(), day)],
            "the user had overridden the estimate: a manual record holds it"
        );
        assert_eq!(
            mirror(&conn, "overridden"),
            (Some("700000.00".into()), Some(day))
        );
        assert!(records(&conn, "estimate").is_empty());
        assert_eq!(mirror(&conn, "estimate"), (None, None));
        assert!(legacy_anchors(&conn).is_empty(), "every row is processed");
    }

    #[test]
    fn the_new_columns_are_nullable_text_and_legacy_events_keep_null() {
        let conn = database_before_019();
        loan(&conn, "l", None);
        event(
            &conn,
            "r1",
            "l",
            "rate_change",
            1_750_000_000 / DAY * DAY,
            "0",
            10,
        );
        run_migrations(&conn).expect("migrate to the current chain");
        let (previous_rate, previous_payment): (Option<String>, Option<String>) = conn
            .query_row(
                "SELECT previous_rate, previous_monthly_payment FROM loan_events WHERE id = 'r1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("columns");
        assert_eq!((previous_rate, previous_payment), (None, None));
        for column in ["previous_rate", "previous_monthly_payment"] {
            let declared: String = conn
                .query_row(
                    "SELECT type FROM pragma_table_info('loan_events') WHERE name = ?1",
                    [column],
                    |r| r.get(0),
                )
                .expect("declared type");
            assert_eq!(declared, "TEXT", "{column}");
        }
    }

    #[test]
    fn two_form_anchors_get_their_own_ids() {
        let conn = database_before_019();
        let day = 1_750_000_000 / DAY * DAY;
        loan(&conn, "a", Some(("1", day)));
        loan(&conn, "b", Some(("2", day)));
        run_migrations(&conn).expect("migrate to the current chain");
        let distinct: i64 = conn
            .query_row("SELECT COUNT(DISTINCT id) FROM loan_events", [], |r| {
                r.get(0)
            })
            .expect("count");
        assert_eq!(distinct, 2);
    }
}

#[cfg(test)]
mod migration_020 {
    use super::*;

    #[test]
    fn the_column_is_added_nullable_and_existing_bonds_stay_undated() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "020_bond_purchase_date")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn.execute(
            "INSERT INTO bonds (id, name, coupon_value) VALUES ('b', 'Old bond', '1000')",
            [],
        )
        .expect("bond");
        run_migrations(&conn).expect("migrate to the current chain");

        let stored: Option<i64> = conn
            .query_row("SELECT purchase_date FROM bonds WHERE id = 'b'", [], |r| {
                r.get(0)
            })
            .expect("column");
        assert_eq!(stored, None, "an existing bond has no purchase date");
        let (declared, not_null): (String, bool) = conn
            .query_row(
                "SELECT type, \"notnull\" FROM pragma_table_info('bonds') WHERE name = 'purchase_date'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("declared type");
        assert_eq!(declared, "INTEGER");
        assert!(!not_null, "the purchase date is optional");
    }

    #[test]
    fn a_bond_can_be_stored_with_a_purchase_day() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_migrations(&conn).expect("migrate");
        conn.execute(
            "INSERT INTO bonds (id, name, coupon_value, purchase_date)
             VALUES ('b', 'New bond', '1000', 1767225600)",
            [],
        )
        .expect("bond");
        let stored: Option<i64> = conn
            .query_row("SELECT purchase_date FROM bonds", [], |r| r.get(0))
            .expect("column");
        assert_eq!(stored, Some(1_767_225_600));
    }
}

#[cfg(test)]
mod migration_021 {
    use super::*;

    fn database_before_021() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("foreign keys");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "021_encrypted_attachments")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn.execute_batch(
            r#"
            INSERT INTO insurance_policies (id, type, provider, policy_name, policy_number, start_date, payment_frequency)
                VALUES ('pol', 'life', 'Insurer', 'Policy', 'P-1', 1700000000, 'monthly');
            INSERT INTO insurance_documents (id, insurance_id, name, description, file_path, file_type, file_size, uploaded_at)
                VALUES ('idoc', 'pol', 'Smlouva', 'popis', '/data/insurance_documents/pol/x.pdf', 'contract', 1234, 1700000001);
            INSERT INTO real_estate (id, name, address, type, purchase_price, market_price)
                VALUES ('re', 'Byt', 'Adresa', 'personal', '100', '100');
            INSERT INTO real_estate_documents (id, real_estate_id, name, file_path, file_type, uploaded_at)
                VALUES ('rdoc', 're', 'List', '/data/real_estate_documents/re/y.pdf', 'deed', 1700000002);
            INSERT INTO real_estate_photo_batches (id, real_estate_id, photo_date)
                VALUES ('batch', 're', 1700000000);
            INSERT INTO real_estate_photos (id, batch_id, file_path, thumbnail_path, created_at)
                VALUES ('photo', 'batch', 'real_estate_photos/re/batch/p.jpg', 'real_estate_photos/re/batch/p_thumb.jpg', 1700000003);
            "#,
        )
        .expect("legacy rows");
        conn
    }

    #[test]
    fn legacy_rows_survive_with_their_values_and_no_blob() {
        let conn = database_before_021();
        run_migrations(&conn).expect("migrate");

        let doc: (
            String,
            Option<String>,
            Option<String>,
            String,
            Option<i64>,
            i64,
        ) = conn
            .query_row(
                "SELECT name, file_path, blob_id, file_type, file_size, uploaded_at
                 FROM insurance_documents WHERE id = 'idoc'",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .expect("insurance document");
        assert_eq!(
            doc,
            (
                "Smlouva".into(),
                Some("/data/insurance_documents/pol/x.pdf".into()),
                None,
                "contract".into(),
                Some(1234),
                1_700_000_001
            )
        );
        let re_doc: (Option<String>, Option<String>) = conn
            .query_row(
                "SELECT file_path, mime_type FROM real_estate_documents WHERE id = 'rdoc'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("real estate document");
        assert_eq!(
            re_doc,
            (Some("/data/real_estate_documents/re/y.pdf".into()), None)
        );
        let photo: (Option<String>, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT file_path, thumbnail_path, blob_id FROM real_estate_photos WHERE id = 'photo'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("photo");
        assert_eq!(
            photo,
            (
                Some("real_estate_photos/re/batch/p.jpg".into()),
                Some("real_estate_photos/re/batch/p_thumb.jpg".into()),
                None
            )
        );
    }

    #[test]
    fn a_row_needs_a_file_or_a_blob() {
        let conn = database_before_021();
        run_migrations(&conn).expect("migrate");
        assert!(conn
            .execute(
                "INSERT INTO insurance_documents (id, insurance_id, name) VALUES ('none', 'pol', 'x')",
                [],
            )
            .is_err());
        conn.execute(
            "INSERT INTO insurance_documents (id, insurance_id, name, blob_id, mime_type)
             VALUES ('enc', 'pol', 'x', 'blob-1', 'application/pdf')",
            [],
        )
        .expect("a document with a blob");
        assert!(conn
            .execute(
                "INSERT INTO real_estate_photos (id, batch_id, blob_id) VALUES ('half', 'batch', 'b')",
                [],
            )
            .is_err());
        conn.execute(
            "INSERT INTO real_estate_photos (id, batch_id, blob_id, thumb_blob_id)
             VALUES ('enc', 'batch', 'b', 't')",
            [],
        )
        .expect("a photo with both blobs");
    }

    #[test]
    fn deleting_the_owner_still_cascades_to_the_rebuilt_tables() {
        let conn = database_before_021();
        run_migrations(&conn).expect("migrate");
        conn.execute("DELETE FROM real_estate WHERE id = 're'", [])
            .expect("delete property");
        conn.execute("DELETE FROM insurance_policies WHERE id = 'pol'", [])
            .expect("delete policy");
        for table in [
            "insurance_documents",
            "real_estate_documents",
            "real_estate_photos",
        ] {
            let n: i64 = conn
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
                .expect("count");
            assert_eq!(n, 0, "{table} rows cascade with their owner");
        }
    }

    #[test]
    fn the_blob_sweep_knows_every_blob_column_of_the_schema() {
        // `attachment_store::delete_unreferenced` deletes every blob no listed column references:
        // a blob column missing from its list would have its content swept away.
        let conn = Connection::open_in_memory().expect("in-memory db");
        run_migrations(&conn).expect("migrate");
        let tables: Vec<String> = {
            let mut stmt = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
                .expect("tables");
            let rows = stmt.query_map([], |r| r.get(0)).expect("query");
            rows.map(|r| r.expect("row")).collect()
        };
        let mut found: Vec<(String, String)> = Vec::new();
        for table in tables {
            let mut stmt = conn
                .prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
                .expect("columns");
            let columns: Vec<String> = stmt
                .query_map([], |r| r.get(0))
                .expect("query")
                .map(|r| r.expect("row"))
                .collect();
            // `sync_blobs` is the device's transfer queue, not a reference to a blob: a row there
            // keeps no content alive.
            if table == "sync_blobs" {
                continue;
            }
            for column in columns.into_iter().filter(|c| c.ends_with("blob_id")) {
                found.push((table.clone(), column));
            }
        }
        found.sort();
        let mut listed: Vec<(String, String)> = crate::services::attachment_store::REFERENCES
            .iter()
            .chain(&crate::services::attachment_store::HOLDS)
            .map(|(t, c)| (t.to_string(), c.to_string()))
            .collect();
        listed.sort();
        assert_eq!(found, listed);
    }

    #[test]
    fn leftover_paths_are_unique() {
        let conn = database_before_021();
        run_migrations(&conn).expect("migrate");
        conn.execute(
            "INSERT INTO attachment_leftovers (id, path) VALUES ('a', '/old/x.pdf')",
            [],
        )
        .expect("leftover");
        assert!(conn
            .execute(
                "INSERT INTO attachment_leftovers (id, path) VALUES ('b', '/old/x.pdf')",
                [],
            )
            .is_err());
    }
}

#[cfg(test)]
mod migration_022 {
    use super::*;

    fn database_before_022() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "022_profile_theme")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn.execute_batch(
            "INSERT INTO user_profile (id, name, surname, email) VALUES (1, 'Alex', 'Novak', 'a@b.cz');",
        )
        .expect("legacy profile");
        conn
    }

    #[test]
    fn migration_022_adds_the_theme_column() {
        let conn = database_before_022();
        run_migrations(&conn).expect("migrate");

        let (declared, not_null, default): (String, i64, Option<String>) = conn
            .query_row(
                "SELECT type, \"notnull\", dflt_value FROM pragma_table_info('user_profile')
                 WHERE name = 'theme'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("theme column");
        assert_eq!(declared, "TEXT");
        assert_eq!(not_null, 1);
        assert_eq!(default.as_deref(), Some("'system'"));
    }

    #[test]
    fn an_existing_profile_follows_the_system_after_the_migration() {
        let conn = database_before_022();
        run_migrations(&conn).expect("migrate");

        let theme: String = conn
            .query_row("SELECT theme FROM user_profile WHERE id = 1", [], |r| {
                r.get(0)
            })
            .expect("theme");
        assert_eq!(theme, "system");
    }
}

#[cfg(test)]
mod migration_024 {
    use super::*;

    fn database_before_024() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "024_categorize_snooze")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn.execute_batch(
            "INSERT INTO bank_accounts (id, name, currency) VALUES ('a1', 'Main', 'CZK');
             INSERT INTO bank_transactions
                (id, bank_account_id, tx_type, amount, currency, booking_date)
             VALUES ('t1', 'a1', 'debit', '120.50', 'CZK', 1790000000);",
        )
        .expect("legacy transaction");
        conn
    }

    #[test]
    fn migration_024_adds_a_nullable_snooze_column() {
        let conn = database_before_024();
        run_migrations(&conn).expect("migrate");

        let (declared, not_null, default): (String, i64, Option<String>) = conn
            .query_row(
                "SELECT type, \"notnull\", dflt_value FROM pragma_table_info('bank_transactions')
                 WHERE name = 'categorize_snoozed_until'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("snooze column");
        assert_eq!(declared, "INTEGER");
        assert_eq!(not_null, 0);
        assert_eq!(default, None);
    }

    #[test]
    fn an_existing_payment_is_not_snoozed_after_the_migration() {
        let conn = database_before_024();
        run_migrations(&conn).expect("migrate");

        let (amount, snoozed): (String, Option<i64>) = conn
            .query_row(
                "SELECT amount, categorize_snoozed_until FROM bank_transactions WHERE id = 't1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("legacy transaction");
        assert_eq!(amount, "120.50");
        assert_eq!(snoozed, None);
    }

    #[test]
    fn the_categorize_queue_reads_the_migrated_schema() {
        let conn = database_before_024();
        run_migrations(&conn).expect("migrate");
        let engine = crate::services::categorization::CategorizationEngine::new_empty();

        let queue = crate::services::categorize_queue::list(&conn, &engine, None, 1_800_000_000)
            .expect("queue");
        assert_eq!(queue.total, 1);
        assert_eq!(queue.rows[0].transaction.id, "t1");

        let ids = vec!["t1".to_string()];
        crate::services::categorize_queue::snooze(&conn, &ids, 1_800_086_400).expect("snooze");
        let queue = crate::services::categorize_queue::list(&conn, &engine, None, 1_800_000_000)
            .expect("queue");
        assert_eq!((queue.total, queue.snoozed), (0, 1));
    }
}

#[cfg(test)]
mod migration_025 {
    use super::*;

    /// A database as it was before `025`: every migration that comes earlier in the chain, plus a
    /// holding, its cached price, a dismissed CoinGecko notice and the stored API key
    /// (the `fx_reference` row comes from migration 011).
    fn database_before_025() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "025_crypto_yahoo_symbol")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn.execute_batch(
            "INSERT INTO crypto_investments (id, ticker, coingecko_id, name, quantity)
             VALUES ('c1', 'BTC', 'bitcoin', 'Bitcoin', '1');
             INSERT INTO crypto_prices (id, symbol, coingecko_id, price, currency)
             VALUES ('p1', 'BTC', 'bitcoin', '60000', 'USD');
             INSERT INTO user_profile (id, name, surname, email, coingecko_modal_dismissed)
             VALUES (1, 'Alex', 'Novak', 'a@b.cz', 1);
             INSERT INTO app_config (key, value) VALUES ('api_key_coingecko', 'cg-secret');",
        )
        .expect("legacy crypto rows");
        conn
    }

    fn columns(conn: &Connection, table: &str) -> Vec<String> {
        let mut stmt = conn
            .prepare("SELECT name FROM pragma_table_info(?1)")
            .expect("table info");
        stmt.query_map([table], |r| r.get::<_, String>(0))
            .expect("columns")
            .map(|name| name.expect("column name"))
            .collect()
    }

    /// `DROP COLUMN` needs SQLite 3.35 or newer; migration 025 relies on it.
    #[test]
    fn the_bundled_sqlite_supports_the_drop_column_of_025() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let version: String = conn
            .query_row("SELECT sqlite_version()", [], |r| r.get(0))
            .expect("version");
        let parts: Vec<u32> = version
            .split('.')
            .map(|part| part.parse().expect("numeric version part"))
            .collect();
        assert!(
            (parts[0], parts[1]) >= (3, 35),
            "SQLite {version} lacks DROP COLUMN"
        );
    }

    #[test]
    fn migration_025_moves_crypto_identity_to_the_yahoo_symbol() {
        let conn = database_before_025();
        run_migrations(&conn).expect("migrate");

        assert!(columns(&conn, "crypto_investments").contains(&"yahoo_symbol".to_string()));
        assert!(!columns(&conn, "crypto_investments").contains(&"coingecko_id".to_string()));
        assert!(!columns(&conn, "crypto_prices").contains(&"coingecko_id".to_string()));
        assert!(!columns(&conn, "user_profile").contains(&"coingecko_modal_dismissed".to_string()));

        let symbol: Option<String> = conn
            .query_row(
                "SELECT yahoo_symbol FROM crypto_investments WHERE ticker = 'BTC'",
                [],
                |r| r.get(0),
            )
            .expect("holding");
        assert_eq!(symbol, None, "the migration never guesses a symbol");
        let price_rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM crypto_prices", [], |r| r.get(0))
            .expect("prices");
        assert_eq!(price_rows, 1, "the cached price survives");
        let keys: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM app_config WHERE key = 'api_key_coingecko'",
                [],
                |r| r.get(0),
            )
            .expect("keys");
        assert_eq!(keys, 0, "the unused secret is wiped");
        let fx: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM app_config WHERE key = 'fx_reference'",
                [],
                |r| r.get(0),
            )
            .expect("fx");
        assert_eq!(fx, 1, "other settings stay");
    }
}

#[cfg(test)]
mod stock_splits_tests {
    use super::*;

    /// A database as it was before `023`: every migration that comes earlier in the chain.
    fn database_before_023() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        let earlier: Vec<(&str, &str)> = all_migrations()
            .into_iter()
            .filter(|(name, _)| *name < "023_stock_splits")
            .collect();
        run_chain(&conn, &earlier).expect("earlier migrations");
        conn.execute(
            "INSERT INTO stock_data (id, ticker, original_price, price_date) VALUES ('d1', 'NVDA', '100', 1)",
            [],
        )
        .expect("legacy quote row");
        conn
    }

    const INSERT_SPLIT: &str = "INSERT INTO stock_splits (id, ticker, effective_day, numerator, denominator, source, status) VALUES (?1, ?2, ?3, '10', '1', ?4, ?5)";

    #[test]
    fn migration_023_creates_stock_splits_and_the_check_column() {
        let conn = database_before_023();
        run_migrations(&conn).expect("migrate");

        conn.execute(
            INSERT_SPLIT,
            ["a", "NVDA", "1718000000", "yahoo", "pending"],
        )
        .expect("first split");
        assert!(
            conn.execute(
                INSERT_SPLIT,
                ["b", "NVDA", "1718000000", "manual", "pending"]
            )
            .is_err(),
            "UNIQUE(ticker, effective_day)"
        );
        conn.execute(
            INSERT_SPLIT,
            ["c", "NVDA", "1718086400", "import", "applied"],
        )
        .expect("another day of the same ticker");
        assert!(
            conn.execute(INSERT_SPLIT, ["d", "X", "1", "guess", "pending"])
                .is_err(),
            "source CHECK"
        );
        assert!(
            conn.execute(INSERT_SPLIT, ["e", "X", "1", "yahoo", "gone"])
                .is_err(),
            "status CHECK"
        );

        let (detected_at, resolved_at, applied_count): (i64, Option<i64>, Option<i64>) = conn
            .query_row(
                "SELECT detected_at, resolved_at, applied_count FROM stock_splits WHERE id = 'a'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("defaults");
        assert!(detected_at > 0, "detected_at defaults to now");
        assert_eq!(resolved_at, None);
        assert_eq!(applied_count, None);

        let index: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_stock_splits_ticker'",
                [],
                |r| r.get(0),
            )
            .expect("index");
        assert_eq!(index, 1);

        let checked: Option<i64> = conn
            .query_row(
                "SELECT splits_checked_at FROM stock_data WHERE id = 'd1'",
                [],
                |r| r.get(0),
            )
            .expect("column exists");
        assert_eq!(
            checked, None,
            "an existing quote row has never been checked"
        );
        conn.execute("UPDATE stock_data SET splits_checked_at = 1", [])
            .expect("column is writable");
    }
}
