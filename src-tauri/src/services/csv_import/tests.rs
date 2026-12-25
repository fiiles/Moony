//! Import engine tests: the 11 bank fixtures end to end, duplicate semantics,
//! preview/import agreement, and the behaviours the audit findings asked for.

use super::test_support::*;
use super::*;
use crate::error::AppError;
use crate::services::csv_presets::CsvRowFilter;

fn basic_config() -> CsvImportConfig {
    CsvImportConfig {
        delimiter: ";".into(),
        date_column: "Datum".into(),
        date_format: "%d.%m.%Y".into(),
        amount_column: Some("Částka".into()),
        description_columns: Some(vec!["Popis".into()]),
        ..Default::default()
    }
}

fn import(conn: &mut Connection, content: &str, config: &CsvImportConfig) -> CsvImportResult {
    import_transactions(conn, "acc-1", "test.csv", content, config, None).expect("import")
}

fn mapped(r: &CsvPreviewResult, role: &str) -> Option<String> {
    r.suggested_mappings.get(role).map(|(h, _)| h.clone())
}

/// Every row-level message is an i18n key, never English prose.
fn assert_i18n_key(m: &CsvRowMessage) {
    let valid = (m.key.starts_with("csvImport.") || m.key.starts_with("validation."))
        && m.key.chars().all(|c| c.is_ascii_alphanumeric() || c == '.');
    assert!(valid, "row message is not an i18n key: {m:?}");
}

fn stored(conn: &Connection, sql: &str) -> Vec<(String, String, String, Option<String>)> {
    let mut stmt = conn.prepare(sql).unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect()
}

// ======================================================================
// Fixtures: mapping detection + full import, one test per bank file
// ======================================================================

#[test]
fn generic_iso_imports_ten_rows_without_manual_mapping() {
    let inspection = inspect_fixture("generic-iso.csv");
    assert_eq!(inspection.delimiter, ",");
    assert_eq!(inspection.header_row, 0);
    assert_eq!(inspection.total_rows, 10);
    assert_eq!(inspection.date_format, "%Y-%m-%d");
    assert!(!inspection.date_format_ambiguous);
    assert_eq!(inspection.decimal_separator, ".");
    assert!(inspection.detected_preset_id.is_none());
    assert_eq!(mapped(&inspection, "date").as_deref(), Some("Date"));
    assert_eq!(mapped(&inspection, "amount").as_deref(), Some("Amount"));
    assert_eq!(
        mapped(&inspection, "description").as_deref(),
        Some("Description")
    );
    assert_eq!(
        mapped(&inspection, "counterparty").as_deref(),
        Some("Counterparty")
    );
    assert_eq!(mapped(&inspection, "currency").as_deref(), Some("Currency"));
    assert_eq!(
        mapped(&inspection, "counterparty_iban").as_deref(),
        Some("IBAN")
    );

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "generic-iso.csv");
    assert_eq!(result.imported_count, 10);
    assert_eq!(result.error_count, 0);
    assert!(result.skipped_duplicates.is_empty() && result.duplicates.is_empty());
    assert_eq!((result.skipped_zero, result.skipped_filtered), (0, 0));
    assert_eq!(tx_count(&conn), 10);
    assert_eq!(
        result.uncategorized_count, 10,
        "no engine, nothing categorized"
    );
    assert!(result.last_balance.is_none());

    // 2026-09-01 .. 2026-09-30 (midnight UTC)
    let range = result.date_range.expect("range");
    assert_eq!(range.from, 1_788_220_800);
    assert_eq!(range.to, 1_790_726_400);

    // Rows land with the right sign, currency and counterparty.
    let rows = stored(
        &conn,
        "SELECT tx_type, amount, currency, counterparty_name FROM bank_transactions
         WHERE description = 'Refund Amazon'",
    );
    assert_eq!(
        rows,
        vec![(
            "credit".into(),
            "29.99".into(),
            "EUR".into(),
            Some("Amazon EU".into())
        )]
    );

    // DE IBANs → the Germany pack is suggested (not enabled by default).
    assert_eq!(result.suggested_rule_pack.as_deref(), Some("de"));
}

#[test]
fn generic_iso_overlap_skips_the_two_duplicates() {
    let mut conn = setup_import_db();
    import_fixture_auto(&mut conn, "generic-iso.csv");

    let result = import_fixture_auto(&mut conn, "generic-iso-overlap.csv");
    assert_eq!(
        result.skipped_duplicates.len(),
        2,
        "Restaurant + Interest overlap"
    );
    assert_eq!(result.imported_count, 2, "Salary October + Rent are new");
    assert_eq!(result.error_count, 0);
    assert!(result.duplicates.is_empty());
    assert_eq!(tx_count(&conn), 12);
    assert_eq!(
        result
            .skipped_duplicates
            .iter()
            .map(|m| m.line)
            .collect::<Vec<_>>(),
        vec![2, 3]
    );
    assert!(result
        .skipped_duplicates
        .iter()
        .all(|m| m.key == "csvImport.duplicate"));

    // The batch history counts the skipped ones, so imported + duplicates adds up.
    let (imported, duplicates, errors): (i64, i64, i64) = conn
        .query_row(
            "SELECT imported_count, duplicate_count, error_count FROM csv_import_batches
             ORDER BY rowid DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!((imported, duplicates, errors), (2, 2, 0));
}

#[test]
fn overlap_with_import_anyway_lines_or_skip_off_imports_all_four() {
    let mut conn = setup_import_db();
    import_fixture_auto(&mut conn, "generic-iso.csv");
    let bytes = fixture_bytes("generic-iso-overlap.csv");
    let text = decode_for_import(&bytes, None, None).text;
    let mut config = config_from_inspection(&inspect_fixture("generic-iso-overlap.csv"));

    // Import only line 2 anyway: it goes in and is reported as a flagged duplicate.
    config.import_anyway_lines = vec![2];
    let result = import(&mut conn, &text, &config);
    assert_eq!(result.imported_count, 3);
    assert_eq!(result.duplicates.len(), 1);
    assert_eq!(result.duplicates[0].line, 2);
    assert_eq!(result.duplicate_count, 1);
    assert_eq!(result.skipped_duplicates.len(), 1);
    assert_eq!(result.skipped_duplicates[0].line, 3);

    // skipDuplicates=false: everything goes in, hits are flagged.
    let mut conn = setup_import_db();
    import_fixture_auto(&mut conn, "generic-iso.csv");
    config.import_anyway_lines.clear();
    config.skip_duplicates = false;
    let result = import(&mut conn, &text, &config);
    assert_eq!(result.imported_count, 4);
    assert_eq!(result.duplicate_count, 2);
    assert!(result.skipped_duplicates.is_empty());
}

#[test]
fn identical_rows_with_distinct_bank_ids_are_two_payments() {
    // with a bank-side id column the id is the only key — two 99 CZK
    // coffees on one day are both imported; without ids the second is a
    // suspect the user can import anyway.
    let mut config = basic_config();
    config.transaction_id_column = Some("ID".into());
    let with_ids = "ID;Datum;Částka;Popis\nA1;15.01.2026;-99;coffee\nA2;15.01.2026;-99;coffee\n";
    let mut conn = setup_import_db();
    let result = import(&mut conn, with_ids, &config);
    assert_eq!(result.imported_count, 2);
    assert!(result.skipped_duplicates.is_empty());

    // The dry run agrees with the import (on an empty account).
    let fresh = setup_import_db();
    let preview = preview_import(&fresh, "acc-1", with_ids, &config, None).unwrap();
    assert_eq!(preview.duplicate_count, 0);

    let mut conn = setup_import_db();
    let mut no_ids = basic_config();
    no_ids.transaction_id_column = None;
    let without = "Datum;Částka;Popis\n15.01.2026;-99;coffee\n15.01.2026;-99;coffee\n";
    let result = import(&mut conn, without, &no_ids);
    assert_eq!(result.imported_count, 2);
    assert!(result.skipped_duplicates.is_empty());
}

#[test]
fn reimporting_the_same_file_skips_everything() {
    let mut conn = setup_import_db();
    let first = import_fixture_auto(&mut conn, "generic-iso.csv");
    assert_eq!(first.imported_count, 10);
    let second = import_fixture_auto(&mut conn, "generic-iso.csv");
    assert_eq!(second.imported_count, 0);
    assert_eq!(second.skipped_duplicates.len(), 10);
    assert!(second.date_range.is_none(), "nothing imported, no range");
    assert_eq!(tx_count(&conn), 10);
}

#[test]
fn edge_cases_buckets_add_up() {
    let inspection = inspect_fixture("edge-cases.csv");
    assert_eq!(inspection.total_rows, 14);
    assert_eq!(inspection.date_format, "%Y-%m-%d");
    assert_eq!(inspection.decimal_separator, ".");

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "edge-cases.csv");

    assert_eq!(result.imported_count, 9);
    assert!(
        result.skipped_duplicates.is_empty(),
        "genuine repeated occurrences are preserved"
    );
    assert_eq!(result.skipped_zero, 1, "0.00 is skipped, not an error");
    assert_eq!(result.error_count, 4);
    // Every data row is in exactly one bucket.
    assert_eq!(
        result.imported_count
            + result.skipped_duplicates.len()
            + result.skipped_zero
            + result.skipped_filtered
            + result.error_count,
        inspection.total_rows
    );

    // Errors: empty amount (line 7), impossible date (line 8), 2-digit year (line 12),
    // currency "XYZ" that is not an ISO 4217 code (line 13).
    let errors: Vec<(usize, &str, Option<&str>)> = result
        .errors
        .iter()
        .map(|m| (m.line, m.key.as_str(), m.detail.as_deref()))
        .collect();
    assert_eq!(
        errors,
        vec![
            (7, "validation.amountRequired", None),
            (8, "csvImport.dateUnparseable", Some("31-02-2026")),
            (12, "csvImport.dateUnparseable", Some("26/09/06")),
            (13, "validation.currencyUnknown", Some("XYZ")),
        ]
    );
    result.errors.iter().for_each(assert_i18n_key);

    // "1,234.56" is 1234.56, "(12.34)" is a 12.34 debit, "EUR " is trimmed,
    // "-7.00 " is a 7 debit.
    let rows = stored(
        &conn,
        "SELECT description, tx_type, amount, currency FROM bank_transactions
         WHERE description IN ('Thousands separator','Parentheses negative','Trailing spaces')
         ORDER BY description",
    );
    assert_eq!(
        rows,
        vec![
            (
                "Parentheses negative".into(),
                "debit".into(),
                "12.34".into(),
                Some("EUR".into())
            ),
            (
                "Thousands separator".into(),
                "credit".into(),
                "1234.56".into(),
                Some("EUR".into())
            ),
            (
                "Trailing spaces".into(),
                "debit".into(),
                "7".into(),
                Some("EUR".into())
            ),
        ]
    );
    // The huge amount keeps its digits; the multi-line description arrives whole.
    let huge: String = conn
        .query_row(
            "SELECT amount FROM bank_transactions WHERE description = 'Huge amount'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(huge, "123456789012.99");
    let multi: i64 = conn
        .query_row(
            "SELECT count(*) FROM bank_transactions WHERE description = 'Multi' || char(10) || 'line'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(multi, 1);
}

#[test]
fn edge_cases_line_numbers_follow_physical_lines() {
    // The quoted multi-line cell starts on line 15 and ends on 16; rows after a
    // multi-line cell must keep counting physical lines.
    let bytes = fixture_bytes("edge-cases.csv");
    let text = decode_for_import(&bytes, None, None).text;
    let config = config_from_inspection(&inspect_fixture("edge-cases.csv"));
    let parsed = parse_rows(&text, "acc-1", &config).unwrap();
    let lines: Vec<usize> = parsed.rows.iter().map(|r| r.line).collect();
    assert_eq!(lines, (2..=13).chain([14, 15]).collect::<Vec<_>>());
}

#[test]
fn fio_preamble_is_skipped_and_ids_feed_the_dedup_rule() {
    let inspection = inspect_fixture("fio.csv");
    assert_eq!(inspection.header_row, 10, "9 preamble lines + a blank one");
    assert_eq!(inspection.headers[0], "ID operace");
    assert_eq!(inspection.total_rows, 3);
    assert_eq!(inspection.detected_preset_id.as_deref(), Some("fio"));
    assert_eq!(mapped(&inspection, "date").as_deref(), Some("Datum"));
    assert_eq!(mapped(&inspection, "amount").as_deref(), Some("Objem"));
    assert_eq!(mapped(&inspection, "currency").as_deref(), Some("Měna"));
    assert_eq!(
        mapped(&inspection, "counterparty").as_deref(),
        Some("Název protiúčtu")
    );
    assert_eq!(
        mapped(&inspection, "transactionId").as_deref(),
        Some("ID operace")
    );
    assert_eq!(inspection.decimal_separator, ",");
    assert_eq!(inspection.date_format, "%d.%m.%Y");
    assert!(
        !inspection.date_format_ambiguous,
        "the preset knows the order"
    );
    assert_eq!(
        inspection.suggested_description_columns,
        vec![
            "Zpráva pro příjemce",
            "Uživatelská identifikace",
            "Komentář",
            "Upřesnění",
            "VS",
            "SS",
            "Typ"
        ]
    );

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "fio.csv");
    assert_eq!(result.imported_count, 3);
    assert_eq!(result.error_count, 0);
    // Header on line 11, so the first data row is line 12.
    let parsed = parse_rows(
        &decode_for_import(&fixture_bytes("fio.csv"), None, None).text,
        "acc-1",
        &config_from_inspection(&inspection),
    )
    .unwrap();
    assert_eq!(parsed.rows.first().map(|r| r.line), Some(12));

    let ids = stored(
        &conn,
        "SELECT transaction_id, amount, tx_type, currency FROM bank_transactions ORDER BY booking_date",
    );
    assert_eq!(
        ids[0],
        (
            "26000000001".into(),
            "25000".into(),
            "credit".into(),
            Some("CZK".into())
        )
    );
    assert_eq!(ids[1].0, "26000000002");

    // Re-import: the bank-side id rule catches every row, with its own key.
    let again = import_fixture_auto(&mut conn, "fio.csv");
    assert_eq!(again.imported_count, 0);
    assert_eq!(again.skipped_duplicates.len(), 3);
    assert!(again
        .skipped_duplicates
        .iter()
        .all(|m| m.key == "csvImport.duplicateById"));
}

#[test]
fn forcing_an_id_duplicate_in_does_not_violate_the_unique_id() {
    let mut conn = setup_import_db();
    import_fixture_auto(&mut conn, "fio.csv");
    let text = decode_for_import(&fixture_bytes("fio.csv"), None, None).text;
    let mut config = config_from_inspection(&inspect_fixture("fio.csv"));
    config.import_anyway_lines = vec![12];

    let result = import(&mut conn, &text, &config);
    assert_eq!(result.imported_count, 0);
    assert!(result.duplicates.is_empty());
    assert_eq!(result.skipped_duplicates.len(), 3);
    assert!(result
        .skipped_duplicates
        .iter()
        .all(|m| m.key == "csvImport.duplicateById"));
    assert_eq!(tx_count(&conn), 3);
}

#[test]
fn ceska_sporitelna_maps_and_imports() {
    let inspection = inspect_fixture("ceska-sporitelna.csv");
    assert_eq!(inspection.header_row, 0);
    assert_eq!(inspection.delimiter, ";");
    assert_eq!(
        inspection.detected_preset_id.as_deref(),
        Some("ceska-sporitelna")
    );
    assert_eq!(
        mapped(&inspection, "date").as_deref(),
        Some("Datum zaúčtování")
    );
    assert_eq!(mapped(&inspection, "amount").as_deref(), Some("Částka"));
    assert_eq!(
        mapped(&inspection, "description").as_deref(),
        Some("Zpráva pro příjemce")
    );
    assert_eq!(
        mapped(&inspection, "counterparty").as_deref(),
        Some("Název protiúčtu")
    );
    assert_eq!(mapped(&inspection, "currency").as_deref(), Some("Měna"));
    assert_eq!(
        mapped(&inspection, "counterparty_iban").as_deref(),
        Some("Číslo protiúčtu")
    );
    assert_eq!(inspection.decimal_separator, ",");

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "ceska-sporitelna.csv");
    assert_eq!(result.imported_count, 4);
    assert_eq!(result.error_count, 0);
    let rows = stored(
        &conn,
        "SELECT tx_type, amount, currency, counterparty_name FROM bank_transactions
         WHERE counterparty_name = 'ZAMĚSTNAVATEL S.R.O.'",
    );
    assert_eq!(
        rows,
        vec![(
            "credit".into(),
            "45000".into(),
            "CZK".into(),
            Some("ZAMĚSTNAVATEL S.R.O.".into())
        )]
    );
}

#[test]
fn sparkasse_maps_german_headers_and_two_digit_years() {
    let inspection = inspect_fixture("de-sparkasse.csv");
    assert_eq!(inspection.detected_preset_id.as_deref(), Some("sparkasse"));
    assert_eq!(mapped(&inspection, "date").as_deref(), Some("Buchungstag"));
    assert_eq!(
        mapped(&inspection, "valueDate").as_deref(),
        Some("Valutadatum")
    );
    assert_eq!(mapped(&inspection, "amount").as_deref(), Some("Betrag"));
    assert_eq!(
        mapped(&inspection, "description").as_deref(),
        Some("Verwendungszweck")
    );
    assert_eq!(
        mapped(&inspection, "counterparty").as_deref(),
        Some("Beguenstigter/Zahlungspflichtiger")
    );
    assert_eq!(mapped(&inspection, "currency").as_deref(), Some("Waehrung"));
    assert_eq!(
        mapped(&inspection, "counterparty_iban").as_deref(),
        Some("Kontonummer/IBAN")
    );
    assert_eq!(inspection.date_format, "%d.%m.%y");
    assert_eq!(inspection.decimal_separator, ",");

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "de-sparkasse.csv");
    assert_eq!(result.imported_count, 3);
    assert_eq!(result.error_count, 0);
    let rows = stored(
        &conn,
        "SELECT tx_type, amount, currency, description FROM bank_transactions ORDER BY booking_date",
    );
    assert_eq!(
        rows[0],
        (
            "credit".into(),
            "2750".into(),
            "EUR".into(),
            Some("Gehalt September | LOHN/GEHALT".into())
        )
    );
    assert_eq!(rows[1].1, "980");
    assert_eq!(result.suggested_rule_pack.as_deref(), Some("de"));
}

#[test]
fn n26_maps_amount_in_brackets_and_partner_columns() {
    let inspection = inspect_fixture("n26.csv");
    assert_eq!(inspection.detected_preset_id.as_deref(), Some("n26"));
    assert_eq!(mapped(&inspection, "date").as_deref(), Some("Booking Date"));
    assert_eq!(
        mapped(&inspection, "amount").as_deref(),
        Some("Amount (EUR)")
    );
    assert_eq!(
        mapped(&inspection, "counterparty").as_deref(),
        Some("Partner Name")
    );
    assert_eq!(
        mapped(&inspection, "counterparty_iban").as_deref(),
        Some("Partner Iban")
    );
    assert_eq!(
        mapped(&inspection, "description").as_deref(),
        Some("Payment Reference")
    );
    assert!(
        mapped(&inspection, "currency").is_none(),
        "booked in the account currency"
    );

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "n26.csv");
    assert_eq!(result.imported_count, 4);
    assert_eq!(result.error_count, 0);
    // No currency column: the account's own currency applies (acc-1 is CZK here).
    let rows = stored(
        &conn,
        "SELECT tx_type, amount, currency, description FROM bank_transactions ORDER BY booking_date",
    );
    assert_eq!(rows[0].2, "CZK");
    // No reference text: the partner name becomes the description (and keeps
    // two same-day, same-amount purchases at different shops apart).
    assert_eq!(rows[0].3.as_deref(), Some("Lidl | MasterCard Payment"));
    assert_eq!(
        rows[1].3.as_deref(),
        Some("Dinner | Max Mustermann | Outgoing Transfer")
    );
}

#[test]
fn revolut_pending_rows_are_filtered_and_balance_is_the_last_completed() {
    let inspection = inspect_fixture("revolut.csv");
    assert_eq!(inspection.detected_preset_id.as_deref(), Some("revolut"));
    assert_eq!(
        mapped(&inspection, "date").as_deref(),
        Some("Completed Date")
    );
    assert_eq!(mapped(&inspection, "amount").as_deref(), Some("Amount"));
    assert_eq!(
        mapped(&inspection, "description").as_deref(),
        Some("Description")
    );
    assert_eq!(mapped(&inspection, "currency").as_deref(), Some("Currency"));
    assert_eq!(mapped(&inspection, "balance").as_deref(), Some("Balance"));
    assert_eq!(
        inspection.date_format, "%Y-%m-%d",
        "date part of the preset's format"
    );
    assert_eq!(
        inspection.suggested_row_filter,
        Some(CsvRowFilter {
            column: "State".into(),
            equals: "COMPLETED".into()
        })
    );

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "revolut.csv");
    assert_eq!(result.imported_count, 6);
    assert_eq!(result.skipped_filtered, 1, "the PENDING row");
    assert_eq!(
        result.error_count, 0,
        "its empty Completed Date is not an error"
    );
    assert_eq!(result.last_balance.as_deref(), Some("1050.36"));
    let gbp: i64 = conn
        .query_row(
            "SELECT count(*) FROM bank_transactions WHERE currency = 'GBP'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(gbp, 6);

    // Without the filter the pending row would be a date error — which is why
    // the inspection hands the preset's filter to the import.
    let text = decode_for_import(&fixture_bytes("revolut.csv"), None, None).text;
    let mut config = config_from_inspection(&inspection);
    config.row_filter = None;
    let mut conn = setup_import_db();
    let unfiltered = import(&mut conn, &text, &config);
    assert_eq!(unfiltered.error_count, 1);
    assert_eq!(unfiltered.errors[0].key, "validation.dateRequired");
}

/// Final review I-3: an ID-less export that later books its pending card
/// payment must not leave a never-resolving pending twin behind.
#[test]
fn revolut_pending_then_booked_reimport_leaves_no_stale_pending_row() {
    let first = decode_for_import(&fixture_bytes("revolut.csv"), None, None).text;
    let booked = first.replace(
        "2026-09-12 20:00:00,,Pending merchant,-5.00,0.00,GBP,PENDING",
        "2026-09-12 20:00:00,2026-09-13 08:00:00,Pending merchant,-5.00,0.00,GBP,COMPLETED",
    );
    assert_ne!(first, booked, "fixture still has the pending row");
    let config = config_from_inspection(&inspect_fixture("revolut.csv"));
    let mut conn = setup_import_db();
    import(&mut conn, &first, &config);
    let second = import(&mut conn, &booked, &config);
    assert_eq!(second.imported_count, 1, "only the newly booked payment");
    let pending: i64 = conn
        .query_row(
            "SELECT count(*) FROM bank_transactions WHERE status = 'pending'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(pending, 0);
    assert_eq!(tx_count(&conn), 7);
}

#[test]
fn wise_maps_transaction_id_and_payee() {
    let inspection = inspect_fixture("wise.csv");
    assert_eq!(inspection.detected_preset_id.as_deref(), Some("wise"));
    assert_eq!(
        mapped(&inspection, "transactionId").as_deref(),
        Some("TransferWise ID")
    );
    assert_eq!(
        mapped(&inspection, "counterparty").as_deref(),
        Some("Payee Name")
    );
    assert_eq!(
        mapped(&inspection, "balance").as_deref(),
        Some("Running Balance")
    );
    assert_eq!(inspection.date_format, "%d-%m-%Y");
    assert!(
        !inspection.date_format_ambiguous,
        "preset order confirmed by the samples"
    );

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "wise.csv");
    assert_eq!(result.imported_count, 3);
    assert_eq!(result.error_count, 0);
    assert_eq!(result.last_balance.as_deref(), Some("1870.01"));
    let ids: i64 = conn
        .query_row(
            "SELECT count(*) FROM bank_transactions WHERE transaction_id LIKE '%-%'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(ids, 3);
}

#[test]
fn uk_debit_credit_pair_becomes_one_signed_amount() {
    let inspection = inspect_fixture("uk-debit-credit.csv");
    assert_eq!(
        inspection.detected_preset_id.as_deref(),
        Some("uk-debit-credit")
    );
    assert_eq!(mapped(&inspection, "debit").as_deref(), Some("Debit"));
    assert_eq!(mapped(&inspection, "credit").as_deref(), Some("Credit"));
    assert!(mapped(&inspection, "amount").is_none());
    assert_eq!(inspection.date_format, "%d/%m/%Y");
    assert!(!inspection.date_format_ambiguous);

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "uk-debit-credit.csv");
    assert_eq!(result.imported_count, 4);
    assert_eq!(result.error_count, 0);
    assert_eq!(result.last_balance.as_deref(), Some("2796.39"));
    let rows = stored(
        &conn,
        "SELECT tx_type, amount, description, NULL FROM bank_transactions ORDER BY booking_date",
    );
    assert_eq!(
        rows[0],
        (
            "credit".into(),
            "2850".into(),
            "SALARY ACME LTD".into(),
            None
        )
    );
    assert_eq!(
        rows[1],
        ("debit".into(), "78.5".into(), "DD BRITISH GAS".into(), None)
    );
    // DD/MM/YYYY consistently: 15/09 is September 15th, 01/09 September 1st.
    let first: i64 = conn
        .query_row("SELECT min(booking_date) FROM bank_transactions", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(first, 1_788_220_800, "2026-09-01");
}

#[test]
fn chase_month_first_dates_import_consistently() {
    let inspection = inspect_fixture("us-chase.csv");
    assert_eq!(inspection.detected_preset_id.as_deref(), Some("chase"));
    assert_eq!(mapped(&inspection, "date").as_deref(), Some("Posting Date"));
    assert_eq!(mapped(&inspection, "amount").as_deref(), Some("Amount"));
    assert_eq!(
        mapped(&inspection, "description").as_deref(),
        Some("Description")
    );
    assert_eq!(mapped(&inspection, "balance").as_deref(), Some("Balance"));
    assert_eq!(inspection.date_format, "%m/%d/%Y");

    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, "us-chase.csv");
    assert_eq!(result.imported_count, 4);
    assert_eq!(result.error_count, 0);
    assert_eq!(result.last_balance.as_deref(), Some("5773.23"));
    // 09/02 is September 2nd, 09/13 September 13th — never February/March.
    let dates: Vec<i64> = {
        let mut stmt = conn
            .prepare("SELECT booking_date FROM bank_transactions ORDER BY booking_date")
            .unwrap();
        stmt.query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    assert_eq!(
        dates,
        vec![1_788_307_200, 1_788_566_400, 1_789_171_200, 1_789_257_600],
        "Sep 2, Sep 5, Sep 12, Sep 13 2026"
    );
}

#[test]
fn month_first_file_with_a_day_first_config_errors_instead_of_guessing() {
    // the old per-row fallback read 09/02 as 9 Feb and 09/13 as
    // Sep 13 in the same file. With an explicit DD/MM format the MM/DD-only
    // dates are errors, not silently re-interpreted.
    let mut conn = setup_import_db();
    let text = decode_for_import(&fixture_bytes("us-chase.csv"), None, None).text;
    let mut config = config_from_inspection(&inspect_fixture("us-chase.csv"));
    config.date_format = "%d/%m/%Y".into();
    let result = import(&mut conn, &text, &config);
    assert_eq!(
        result.imported_count, 3,
        "09/02, 09/05, 09/12 are valid DD/MM dates"
    );
    assert_eq!(result.error_count, 1, "09/13 has no month 13");
    assert_eq!(result.errors[0].key, "csvImport.dateUnparseable");
    assert_eq!(result.errors[0].detail.as_deref(), Some("09/13/2026"));
    // ... and they were all read the same way: day first.
    let months: Vec<i64> = {
        let mut stmt = conn
            .prepare("SELECT cast(strftime('%m', booking_date, 'unixepoch') as integer) FROM bank_transactions")
            .unwrap();
        stmt.query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    assert!(months.iter().all(|m| [2, 5, 12].contains(m)), "{months:?}");
}

// ======================================================================
// Preview
// ======================================================================

#[test]
fn preview_matches_the_import_and_writes_nothing() {
    for fixture in [
        "generic-iso.csv",
        "edge-cases.csv",
        "fio.csv",
        "revolut.csv",
        "uk-debit-credit.csv",
    ] {
        let mut conn = setup_import_db();
        // Overlap: part of every file is already in the account.
        if fixture == "generic-iso.csv" {
            import_fixture_auto(&mut conn, "generic-iso-overlap.csv");
        }
        let text = decode_for_import(&fixture_bytes(fixture), None, None).text;
        let config = config_from_inspection(&inspect_fixture(fixture));

        let before = tx_count(&conn);
        let preview = preview_import(&conn, "acc-1", &text, &config, None).unwrap();
        assert_eq!(tx_count(&conn), before, "{fixture}: preview must not write");
        let batches: i64 = conn
            .query_row("SELECT count(*) FROM csv_import_batches", [], |r| r.get(0))
            .unwrap();
        assert_eq!(
            batches,
            i64::from(fixture == "generic-iso.csv"),
            "{fixture}: no batch"
        );

        let result = import(&mut conn, &text, &config);
        assert_eq!(preview.ok_count, result.imported_count, "{fixture}: ok");
        assert_eq!(preview.error_count, result.error_count, "{fixture}: errors");
        assert_eq!(
            preview.duplicate_count,
            result.skipped_duplicates.len(),
            "{fixture}: dups"
        );
        assert_eq!(
            preview.skipped_count,
            result.skipped_zero + result.skipped_filtered,
            "{fixture}: skipped"
        );
        assert_eq!(preview.date_range, result.date_range, "{fixture}: range");
        assert_eq!(
            preview.ok_count
                + preview.error_count
                + preview.duplicate_count
                + preview.skipped_count,
            preview.total_rows
        );
        for row in &preview.rows {
            if let Some(m) = &row.message {
                assert_i18n_key(m);
            }
        }
    }
}

#[test]
fn preview_rows_carry_parsed_values_and_statuses() {
    let mut conn = setup_import_db();
    import_fixture_auto(&mut conn, "generic-iso.csv");
    let text = decode_for_import(&fixture_bytes("generic-iso-overlap.csv"), None, None).text;
    let config = config_from_inspection(&inspect_fixture("generic-iso-overlap.csv"));

    let preview = preview_import(&conn, "acc-1", &text, &config, None).unwrap();
    let statuses: Vec<CsvRowStatus> = preview.rows.iter().map(|r| r.status).collect();
    assert_eq!(
        statuses,
        vec![
            CsvRowStatus::Duplicate,
            CsvRowStatus::Duplicate,
            CsvRowStatus::Ok,
            CsvRowStatus::Ok
        ]
    );
    let first = &preview.rows[0];
    assert_eq!(first.line, 2);
    assert_eq!(first.amount.as_deref(), Some("-45.8"));
    assert_eq!(first.currency.as_deref(), Some("EUR"));
    assert_eq!(first.description.as_deref(), Some("Restaurant"));
    assert_eq!(first.counterparty.as_deref(), Some("Trattoria Roma"));
    assert_eq!(first.booking_date, Some(1_790_294_400), "2026-09-25");
    assert_eq!(
        first.message.as_ref().map(|m| m.key.as_str()),
        Some("csvImport.duplicate")
    );
    assert_eq!(preview.rows[2].amount.as_deref(), Some("3200"));
    // Range of what would be written: the two new rows only.
    let range = preview.date_range.unwrap();
    assert_eq!((range.from, range.to), (1_790_812_800, 1_790_899_200));

    // Marking a duplicate "import anyway" widens the range accordingly.
    let mut forced = config.clone();
    forced.import_anyway_lines = vec![2];
    let preview = preview_import(&conn, "acc-1", &text, &forced, None).unwrap();
    assert_eq!(preview.date_range.unwrap().from, 1_790_294_400);
}

#[test]
fn preview_resolves_categories_with_the_engine_and_overrides() {
    use crate::services::categorization::{CategorizationRule, RuleType};

    let conn = setup_import_db();
    conn.execute(
        "INSERT INTO transaction_categories (id, name) VALUES ('cat-2', 'Dining')",
        [],
    )
    .unwrap();
    let engine = CategorizationEngine::new(vec![CategorizationRule::new(
        "r1".into(),
        "Albert".into(),
        RuleType::Contains,
        "albert".into(),
        "cat-1".into(),
    )]);
    let content = "Datum;Částka;Popis\n15.01.2024;-250,50;Albert Hypermarket\n16.01.2024;-99,00;Unknown merchant\n17.01.2024;-120,00;Pizzeria\n";

    // Rules only: the Albert row is categorized, the others stay open.
    let preview = preview_import(&conn, "acc-1", content, &basic_config(), Some(&engine)).unwrap();
    assert_eq!(preview.categorized_count, 1);
    assert_eq!(preview.rows[0].category_id.as_deref(), Some("cat-1"));
    assert_eq!(preview.rows[0].category_source.as_deref(), Some("rule"));
    assert!(preview.rows[1].category_id.is_none());

    // Overrides win, and one onto a deleted category is ignored.
    let mut config = basic_config();
    config.category_overrides = vec![
        CsvCategoryOverride {
            line: 4,
            category_id: "cat-2".into(),
        },
        CsvCategoryOverride {
            line: 3,
            category_id: "cat-gone".into(),
        },
    ];
    let preview = preview_import(&conn, "acc-1", content, &config, Some(&engine)).unwrap();
    assert_eq!(preview.categorized_count, 2);
    assert_eq!(preview.rows[2].category_id.as_deref(), Some("cat-2"));
    assert_eq!(preview.rows[2].category_source.as_deref(), Some("manual"));
    assert!(preview.rows[1].category_id.is_none());

    // Without an engine only the overrides apply.
    let preview = preview_import(&conn, "acc-1", content, &config, None).unwrap();
    assert_eq!(preview.categorized_count, 1);
    assert!(preview.rows[0].category_id.is_none());
}

#[test]
fn import_applies_category_overrides_before_the_rules() {
    use crate::services::categorization::{CategorizationRule, RuleType};

    let mut conn = setup_import_db();
    conn.execute(
        "INSERT INTO transaction_categories (id, name) VALUES ('cat-2', 'Dining')",
        [],
    )
    .unwrap();
    let engine = CategorizationEngine::new(vec![CategorizationRule::new(
        "r1".into(),
        "Albert".into(),
        RuleType::Contains,
        "albert".into(),
        "cat-1".into(),
    )]);
    let content = "Datum;Částka;Popis\n15.01.2024;-250,50;Albert Hypermarket\n16.01.2024;-99,00;Unknown merchant\n";
    let mut config = basic_config();
    config.category_overrides = vec![
        // The user disagrees with the rule on line 2 and categorizes line 3 by hand.
        CsvCategoryOverride {
            line: 2,
            category_id: "cat-2".into(),
        },
        CsvCategoryOverride {
            line: 3,
            category_id: "cat-2".into(),
        },
    ];
    let result = import_transactions(
        &mut conn,
        "acc-1",
        "test.csv",
        content,
        &config,
        Some(&engine),
    )
    .unwrap();
    assert_eq!(result.imported_count, 2);
    assert_eq!(result.uncategorized_count, 0);
    let rows: Vec<(String, Option<String>, Option<String>)> = {
        let mut stmt = conn
            .prepare(
                "SELECT description, category_id, categorization_source FROM bank_transactions
                 ORDER BY booking_date",
            )
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    assert_eq!(rows[0].1.as_deref(), Some("cat-2"));
    assert_eq!(rows[0].2.as_deref(), Some("manual"));
    assert_eq!(rows[1].1.as_deref(), Some("cat-2"));
}

#[test]
fn preview_flags_in_file_duplicates_like_the_import() {
    let conn = setup_import_db();
    let content =
        "Datum;Částka;Popis\n15.01.2024;-99;coffee\n15.01.2024;-99;coffee\n16.01.2024;-99;coffee\n";
    let preview = preview_import(&conn, "acc-1", content, &basic_config(), None).unwrap();
    let statuses: Vec<CsvRowStatus> = preview.rows.iter().map(|r| r.status).collect();
    assert_eq!(
        statuses,
        vec![CsvRowStatus::Ok, CsvRowStatus::Ok, CsvRowStatus::Ok]
    );
}

#[test]
fn preview_lists_the_first_200_rows_but_counts_all() {
    let conn = setup_import_db();
    let mut content = String::from("Datum;Částka;Popis\n");
    for i in 0..250 {
        content.push_str(&format!("15.01.2024;-{};row {}\n", i + 1, i));
    }
    let preview = preview_import(&conn, "acc-1", &content, &basic_config(), None).unwrap();
    assert_eq!(preview.rows.len(), PREVIEW_ROWS);
    assert_eq!(preview.total_rows, 250);
    assert_eq!(preview.ok_count, 250);
}

// ======================================================================
// Amounts, columns and config in the import
// ======================================================================

#[test]
fn thousands_separator_is_decided_per_column() {
    // US column: "1,234" is 1234 because the other cells use '.' as decimal.
    let mut conn = setup_import_db();
    let content = "Date,Description,Amount\n2026-09-01,a,\"1,234\"\n2026-09-02,b,56.78\n";
    let config = CsvImportConfig {
        delimiter: ",".into(),
        date_column: "Date".into(),
        date_format: "%Y-%m-%d".into(),
        amount_column: Some("Amount".into()),
        description_columns: Some(vec!["Description".into()]),
        ..Default::default()
    };
    import(&mut conn, content, &config);
    let amounts: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT amount FROM bank_transactions ORDER BY booking_date")
            .unwrap();
        stmt.query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    assert_eq!(amounts, vec!["1234", "56.78"]);

    // European column: the same cell text is 1.234 when the others use ','.
    let mut conn = setup_import_db();
    let content = "Date,Description,Amount\n2026-09-01,a,\"1,234\"\n2026-09-02,b,\"56,78\"\n";
    import(&mut conn, content, &config);
    let amounts: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT amount FROM bank_transactions ORDER BY booking_date")
            .unwrap();
        stmt.query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    assert_eq!(amounts, vec!["1.234", "56.78"]);

    // An explicit separator overrides the detection; a cell that contradicts it
    // is an error, not a ×100 surprise.
    let mut conn = setup_import_db();
    let content = "Date,Description,Amount\n2026-09-01,a,12.50\n2026-09-02,b,\"12,50\"\n";
    let mut explicit = config.clone();
    explicit.decimal_separator = Some(".".into());
    let result = import(&mut conn, content, &explicit);
    assert_eq!((result.imported_count, result.error_count), (1, 1));
    assert_eq!(result.errors[0].key, "csvImport.amountUnparseable");
    assert_eq!(result.errors[0].detail.as_deref(), Some("12,50"));
}

#[test]
fn row_errors_zero_amounts_and_skips_do_not_abort_the_import() {
    let mut conn = setup_import_db();
    // Line 2: unparseable date. Line 3: zero amount. Line 4: garbage amount.
    // Line 5: valid. Line 6: blank (ignored). Line 7: bad currency.
    let content = "Datum;Částka;Popis;Měna\ngarbage;-10;bad date;CZK\n15.01.2024;0;zero;CZK\n15.01.2024;abc;bad amount;CZK\n16.01.2024;-20;ok;CZK\n\n17.01.2024;-5;bad ccy;C1\n";
    let mut config = basic_config();
    config.currency_column = Some("Měna".into());
    let result = import(&mut conn, content, &config);

    assert_eq!(result.imported_count, 1);
    assert_eq!(result.skipped_zero, 1);
    assert_eq!(result.error_count, 3);
    let errors: Vec<(usize, &str, Option<&str>)> = result
        .errors
        .iter()
        .map(|m| (m.line, m.key.as_str(), m.detail.as_deref()))
        .collect();
    assert_eq!(
        errors,
        vec![
            (2, "csvImport.dateUnparseable", Some("garbage")),
            (4, "csvImport.amountUnparseable", Some("abc")),
            (7, "validation.currencyInvalid", None),
        ]
    );
    result.errors.iter().for_each(assert_i18n_key);
    assert_eq!(tx_count(&conn), 1);

    let (imported, dups, errs): (i64, i64, i64) = conn
        .query_row(
            "SELECT imported_count, duplicate_count, error_count FROM csv_import_batches",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!((imported, dups, errs), (1, 0, 3));
}

#[test]
fn debit_credit_pair_edge_cases() {
    let config = CsvImportConfig {
        delimiter: ",".into(),
        date_column: "Date".into(),
        date_format: "%Y-%m-%d".into(),
        debit_column: Some("Debit".into()),
        credit_column: Some("Credit".into()),
        description_columns: Some(vec!["Description".into()]),
        ..Default::default()
    };
    let mut conn = setup_import_db();
    let content = "Date,Description,Debit,Credit\n\
        2026-09-01,debit as negative,-12.50,\n\
        2026-09-02,credit only,,100.00\n\
        2026-09-03,both empty,,\n\
        2026-09-04,both zero,0.00,0.00\n\
        2026-09-05,both filled,10.10,10.40\n\
        2026-09-06,debit garbage,x,\n";
    let result = import(&mut conn, content, &config);
    assert_eq!(result.imported_count, 3);
    assert_eq!(result.skipped_zero, 1);
    assert_eq!(result.error_count, 2);
    assert_eq!(result.errors[0].key, "validation.amountRequired");
    assert_eq!(result.errors[1].key, "csvImport.amountUnparseable");
    let rows = stored(
        &conn,
        "SELECT description, tx_type, amount, NULL FROM bank_transactions ORDER BY booking_date",
    );
    assert_eq!(
        rows[0],
        (
            "debit as negative".into(),
            "debit".into(),
            "12.5".into(),
            None
        )
    );
    assert_eq!(
        rows[1],
        ("credit only".into(), "credit".into(), "100".into(), None)
    );
    assert_eq!(
        rows[2],
        ("both filled".into(), "credit".into(), "0.3".into(), None),
        "no float noise"
    );

    // An amount column wins over a pair; without either it is a validation error.
    let mut both = config.clone();
    both.amount_column = Some("Debit".into());
    assert!(both.validate().is_ok());
    let mut neither = config;
    neither.debit_column = None;
    assert!(matches!(
        neither.validate(),
        Err(AppError::Validation(k)) if k == "validation.amountColumnRequired"
    ));
}

#[test]
fn row_filter_equals_is_case_and_space_insensitive_and_needs_its_column() {
    let content = "Date,Description,Amount,State\n2026-09-01,a,-1,completed \n2026-09-02,b,-2,PENDING\n2026-09-03,c,-3,\n";
    let mut config = CsvImportConfig {
        delimiter: ",".into(),
        date_column: "Date".into(),
        date_format: "%Y-%m-%d".into(),
        amount_column: Some("Amount".into()),
        description_columns: Some(vec!["Description".into()]),
        row_filter: Some(CsvRowFilter {
            column: "state".into(),
            equals: " COMPLETED".into(),
        }),
        ..Default::default()
    };
    let mut conn = setup_import_db();
    let result = import(&mut conn, content, &config);
    assert_eq!((result.imported_count, result.skipped_filtered), (1, 2));

    config.row_filter = Some(CsvRowFilter {
        column: "Nope".into(),
        equals: "x".into(),
    });
    let err = import_transactions(&mut conn, "acc-1", "t.csv", content, &config, None).unwrap_err();
    assert!(matches!(err, AppError::Validation(k) if k == "validation.csvColumnsNotFound"));
}

#[test]
fn auto_date_format_and_manual_header_row_and_skip_rows() {
    // "auto" detects the format from the column; a manual header row and
    // skipped rows address the file's physical lines.
    let content = "Report;generated;by bank\nTotal;rows;3\nDatum;Částka;Popis\nskip me;1;x\n15.01.2024;-5;a\n25.01.2024;-6;b\n";
    let mut config = basic_config();
    config.date_format = "auto".into();
    config.header_row = Some(2);
    config.skip_rows = 1;
    let mut conn = setup_import_db();
    let result = import(&mut conn, content, &config);
    assert_eq!(result.imported_count, 2);
    assert_eq!(result.error_count, 0);

    // The same file, header auto-detected, no skip: line 4 is a date error.
    config.header_row = None;
    config.skip_rows = 0;
    let mut conn = setup_import_db();
    let result = import(&mut conn, content, &config);
    assert_eq!(result.imported_count, 2);
    assert_eq!(result.errors.len(), 1);
    assert_eq!(result.errors[0].line, 4);
}

#[test]
fn column_names_resolve_case_and_diacritics_insensitively() {
    let mut conn = setup_import_db();
    let content = "DATUM;CASTKA;POPIS\n15.01.2024;-5;a\n";
    let result = import(&mut conn, content, &basic_config());
    assert_eq!(result.imported_count, 1);
}

#[test]
fn legacy_payload_keeps_working() {
    // The pre-v2 dialog sends neither the new fields nor a header row.
    let config: CsvImportConfig = serde_json::from_str(
        r#"{"delimiter":";","skipRows":0,"dateColumn":"Datum","dateFormat":"%d.%m.%Y",
        "amountColumn":"Částka","descriptionColumns":["Popis"],"counterpartyColumn":null,
        "counterpartyIbanColumn":null,"currencyColumn":null}"#,
    )
    .unwrap();
    let mut conn = setup_import_db();
    let content = "Datum;Částka;Popis\n15.01.2024;-250,50;groceries\n16.01.2024;1 000,00;salary\n";
    let result = import(&mut conn, content, &config);
    assert_eq!(result.imported_count, 2);
}

// ======================================================================
// Write path behaviour kept from before v2
// ======================================================================

#[test]
fn import_writes_through_service_with_batch_metadata() {
    let mut conn = setup_import_db();
    let content = "Datum;Částka;Popis\n15.01.2024;-250,50;groceries\n16.01.2024;1 000,00;salary\n";
    let result = import(&mut conn, content, &basic_config());

    assert_eq!(result.imported_count, 2);
    assert_eq!(result.duplicate_count, 0);
    assert_eq!(result.error_count, 0);
    assert!(result.errors.is_empty() && result.duplicates.is_empty());

    // Rows carry the import origin and NO fabricated bank-side id.
    let (tx_type, amount, currency, source, batch_id, ext_id): (
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
    ) = conn
        .query_row(
            "SELECT tx_type, amount, currency, data_source, import_batch_id, transaction_id
             FROM bank_transactions WHERE description = 'groceries'",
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
        .unwrap();
    assert_eq!(tx_type, "debit");
    assert_eq!(amount, "250.5");
    assert_eq!(currency, "CZK");
    assert_eq!(source, "csv_import");
    assert!(batch_id.is_some(), "rows must be linked to the batch");
    assert!(
        ext_id.is_none(),
        "no random UUID in the bank-side id column"
    );

    let (imported, duplicates, errs): (i64, i64, i64) = conn
        .query_row(
            "SELECT imported_count, duplicate_count, error_count FROM csv_import_batches WHERE id = ?1",
            [batch_id.unwrap()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!((imported, duplicates, errs), (2, 0, 0));

    // Without an engine nothing is auto-categorized.
    let (category, provenance): (Option<String>, Option<String>) = conn
        .query_row(
            "SELECT category_id, categorization_source FROM bank_transactions WHERE description = 'groceries'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((category, provenance), (None, None));
}

#[test]
fn import_auto_applies_rules_with_provenance_and_counts_uncategorized() {
    use crate::services::categorization::{CategorizationRule, RuleType};

    let mut conn = setup_import_db();
    let engine = CategorizationEngine::new(vec![CategorizationRule::new(
        "r1".into(),
        "Albert".into(),
        RuleType::Contains,
        "albert".into(),
        "cat-1".into(),
    )]);
    let content = "Datum;Částka;Popis\n15.01.2024;-250,50;Albert Hypermarket\n16.01.2024;-99,00;Unknown merchant\n";
    let result = import_transactions(
        &mut conn,
        "acc-1",
        "test.csv",
        content,
        &basic_config(),
        Some(&engine),
    )
    .unwrap();
    assert_eq!(result.imported_count, 2);
    assert_eq!(
        result.uncategorized_count, 1,
        "only the unknown merchant is left"
    );

    let rows: Vec<(String, Option<String>, Option<String>)> = {
        let mut stmt = conn
            .prepare(
                "SELECT description, category_id, categorization_source FROM bank_transactions
                 ORDER BY booking_date",
            )
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    assert_eq!(
        rows,
        vec![
            (
                "Albert Hypermarket".to_string(),
                Some("cat-1".to_string()),
                Some("rule".to_string())
            ),
            ("Unknown merchant".to_string(), None, None),
        ],
        "the UI CSV import inherits rules-first categorization (spec D2)"
    );
}

#[test]
fn identical_rows_in_one_file_preserve_occurrences_even_without_overrides() {
    let content = "Datum;Částka;Popis\n15.01.2024;-99;coffee\n15.01.2024;-99;coffee\n";
    let mut conn = setup_import_db();
    let result = import(&mut conn, content, &basic_config());
    assert_eq!(result.imported_count, 2);
    assert!(result.skipped_duplicates.is_empty());
    assert_eq!(tx_count(&conn), 2);
    let mut forced = basic_config();
    forced.import_anyway_lines = vec![3];
    let result = import(&mut conn, content, &forced);
    assert_eq!(
        (
            result.imported_count,
            result.skipped_duplicates.len(),
            result.duplicates.len()
        ),
        (1, 1, 1)
    );
}

#[test]
fn import_falls_back_to_account_currency_and_uses_the_currency_column() {
    let content = "Datum;Částka;Popis\n15.01.2024;-10;lunch\n";
    let mut conn = setup_import_db();
    import_transactions(
        &mut conn,
        "acc-eur",
        "t.csv",
        content,
        &basic_config(),
        None,
    )
    .unwrap();
    let currency: String = conn
        .query_row("SELECT currency FROM bank_transactions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(currency, "EUR", "no currency column → account currency");

    let mut config = basic_config();
    config.currency_column = Some("Měna".into());
    let content = "Datum;Částka;Popis;Měna\n15.01.2024;-10;lunch;usd\n";
    let mut conn = setup_import_db();
    import(&mut conn, content, &config);
    let currency: String = conn
        .query_row("SELECT currency FROM bank_transactions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(currency, "USD", "currency is trimmed and upper-cased");
}

#[test]
fn unknown_currency_codes_are_row_errors_while_empty_cells_use_the_account_currency() {
    // "XYZ" used to import unchecked while a malformed code failed.
    let mut config = basic_config();
    config.currency_column = Some("Měna".into());
    // Line 2: not an ISO code. Line 3: valid, lower-case and padded. Line 4: empty
    // cell → account currency. Line 5: a fund code, not a currency. Line 6: malformed.
    let content = "Datum;Částka;Popis;Měna\n15.01.2024;-10;unknown;XYZ\n16.01.2024;-20;padded;  eur \n17.01.2024;-30;empty;\n18.01.2024;-40;metal;XAU\n19.01.2024;-5;malformed;C1\n";

    let mut conn = setup_import_db();
    let result = import(&mut conn, content, &config);
    assert_eq!((result.imported_count, result.error_count), (2, 3));
    let errors: Vec<(usize, &str, Option<&str>)> = result
        .errors
        .iter()
        .map(|m| (m.line, m.key.as_str(), m.detail.as_deref()))
        .collect();
    assert_eq!(
        errors,
        vec![
            (2, "validation.currencyUnknown", Some("XYZ")),
            (5, "validation.currencyUnknown", Some("XAU")),
            (6, "validation.currencyInvalid", None),
        ]
    );
    result.errors.iter().for_each(assert_i18n_key);
    let rows = stored(
        &conn,
        "SELECT description, currency, amount, NULL FROM bank_transactions ORDER BY booking_date",
    );
    assert_eq!(
        rows.iter()
            .map(|r| (r.0.as_str(), r.1.as_str()))
            .collect::<Vec<_>>(),
        vec![("padded", "EUR"), ("empty", "CZK")],
        "valid codes are normalised, an empty cell falls back to the account currency"
    );

    // The preview reports the same rows without writing anything.
    let conn = setup_import_db();
    let preview = preview_import(&conn, "acc-1", content, &config, None).unwrap();
    let statuses: Vec<CsvRowStatus> = preview.rows.iter().map(|r| r.status).collect();
    assert_eq!(
        statuses,
        vec![
            CsvRowStatus::Error,
            CsvRowStatus::Ok,
            CsvRowStatus::Ok,
            CsvRowStatus::Error,
            CsvRowStatus::Error
        ]
    );
    assert_eq!(preview.rows[0].currency.as_deref(), Some("XYZ"));
    assert_eq!(tx_count(&conn), 0);
}

#[test]
fn rejected_config_and_unknown_account_write_nothing() {
    let content = "Datum;Částka;Popis\n15.01.2024;-10;lunch\n";
    let mut conn = setup_import_db();

    let mut config = basic_config();
    config.date_column = "Nonexistent".into();
    let err = import_transactions(&mut conn, "acc-1", "t.csv", content, &config, None).unwrap_err();
    assert!(matches!(err, AppError::Validation(k) if k == "validation.csvColumnsNotFound"));

    let mut config = basic_config();
    config.amount_column = None;
    let err = import_transactions(&mut conn, "acc-1", "t.csv", content, &config, None).unwrap_err();
    assert!(matches!(err, AppError::Validation(k) if k == "validation.amountColumnRequired"));

    let err = import_transactions(&mut conn, "ghost", "t.csv", content, &basic_config(), None)
        .unwrap_err();
    assert!(matches!(err, AppError::NotFound(_)));

    let err =
        import_transactions(&mut conn, "acc-1", "t.csv", "", &basic_config(), None).unwrap_err();
    assert!(matches!(err, AppError::Validation(k) if k == "validation.csvEmptyFile"));

    assert_eq!(tx_count(&conn), 0);
    let batches: i64 = conn
        .query_row("SELECT count(*) FROM csv_import_batches", [], |r| r.get(0))
        .unwrap();
    assert_eq!(batches, 0, "no batch record for a rejected import");
}

// ======================================================================
// Post-import hints
// ======================================================================

#[test]
fn last_balance_follows_the_latest_date_in_either_file_order() {
    fn balance_of(content: &str) -> Option<String> {
        let config = CsvImportConfig {
            delimiter: ",".into(),
            date_column: "Date".into(),
            date_format: "%Y-%m-%d".into(),
            amount_column: Some("Amount".into()),
            balance_column: Some("Balance".into()),
            ..Default::default()
        };
        let mut conn = setup_import_db();
        import(&mut conn, content, &config).last_balance
    }
    // Oldest first (Revolut style): the last row is the latest.
    assert_eq!(
        balance_of("Date,Amount,Balance\n2026-09-01,-1,99\n2026-09-02,-1,98\n").as_deref(),
        Some("98")
    );
    // Newest first (Chase style): the first row is the latest.
    assert_eq!(
        balance_of("Date,Amount,Balance\n2026-09-02,-1,98.5\n2026-09-01,-1,99.5\n").as_deref(),
        Some("98.5")
    );
    // Same day, newest-first file: the first row of that day came last.
    assert_eq!(
        balance_of("Date,Amount,Balance\n2026-09-02,-1,10\n2026-09-02,-2,11\n2026-09-01,-1,12\n")
            .as_deref(),
        Some("10")
    );
    // Same day, oldest-first file: the last row of that day.
    assert_eq!(
        balance_of("Date,Amount,Balance\n2026-09-01,-1,12\n2026-09-02,-1,11\n2026-09-02,-2,10\n")
            .as_deref(),
        Some("10")
    );
    // Negative balances keep their sign; no balance cell → None.
    assert_eq!(
        balance_of("Date,Amount,Balance\n2026-09-01,-1,-5.25\n").as_deref(),
        Some("-5.25")
    );
    assert_eq!(balance_of("Date,Amount,Balance\n2026-09-01,-1,\n"), None);
}

#[test]
fn row_balance_days_counts_the_days_whose_rows_carry_a_balance() {
    let config = CsvImportConfig {
        delimiter: ",".into(),
        date_column: "Date".into(),
        date_format: "%Y-%m-%d".into(),
        amount_column: Some("Amount".into()),
        balance_column: Some("Balance".into()),
        ..Default::default()
    };
    let mut conn = setup_import_db();
    let content = "Date,Amount,Balance\n2026-09-01,-1,99\n2026-09-01,-1,98\n2026-09-03,-1,\n2026-09-04,-1,96\n";
    assert_eq!(import(&mut conn, content, &config).row_balance_days, 2);
    let mut conn = setup_import_db();
    let without = CsvImportConfig {
        balance_column: None,
        ..config
    };
    assert_eq!(
        import(&mut conn, "Date,Amount\n2026-09-01,-1\n", &without).row_balance_days,
        0
    );
}

#[test]
fn suggested_rule_pack_needs_a_disabled_existing_pack() {
    let conn = setup_import_db();
    let ibans = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let de = ibans(&[
        "DE89 3704 0044 0532 0130 00",
        "de02120300000000202051",
        "CZ6508000000192000145399",
    ]);

    // Most frequent country wins; Germany's pack exists and is off by default.
    assert_eq!(suggest_rule_pack(&conn, &de).as_deref(), Some("de"));

    // Enabled already → no hint.
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES ('rule_packs_enabled', '[\"global\",\"de\"]')",
        [],
    )
    .unwrap();
    assert_eq!(suggest_rule_pack(&conn, &de), None);

    // Account numbers that are not IBANs, no IBANs, or a country without a pack.
    assert_eq!(
        suggest_rule_pack(&conn, &ibans(&["123456789/0800", "", "x"])),
        None
    );
    assert_eq!(suggest_rule_pack(&conn, &[]), None);
    assert_eq!(
        suggest_rule_pack(&conn, &ibans(&["XX89370400440532013000"])),
        None
    );
    // Ties resolve alphabetically.
    let tie = ibans(&[
        "PL61109010140000071219812874",
        "FR1420041010050500013M02606",
    ]);
    assert_eq!(suggest_rule_pack(&conn, &tie).as_deref(), Some("fr"));
}

#[test]
fn iban_country_recognises_ibans_only() {
    assert_eq!(
        iban_country("DE89 3704 0044 0532 0130 00").as_deref(),
        Some("DE")
    );
    assert_eq!(
        iban_country("cz6508000000192000145399").as_deref(),
        Some("CZ")
    );
    assert_eq!(iban_country("123456789/0800"), None);
    assert_eq!(iban_country("US12345678"), None, "too short for an IBAN");
    assert_eq!(iban_country(""), None);
}

#[test]
fn duplicate_hits_are_classified_by_rule() {
    // dedup reports the id rule with "bank-side id" in its reason; the CSV
    // layer relies on it to pick the i18n key. If dedup's wording changes this
    // test fails instead of silently relabelling every id duplicate.
    let conn = setup_import_db();
    conn.execute(
        "INSERT INTO bank_transactions (id, bank_account_id, transaction_id, tx_type, amount, currency, booking_date)
         VALUES ('t1', 'acc-1', 'X1', 'debit', '5', 'CZK', 1700000000)",
        [],
    )
    .unwrap();
    let mut insert = InsertBankTransaction {
        flow_kind: None,
        bank_account_id: "acc-1".into(),
        transaction_id: Some("X1".into()),
        tx_type: "debit".into(),
        amount: "9".into(),
        currency: None,
        description: None,
        counterparty_name: None,
        counterparty_iban: None,
        counterparty_bank_code: None,
        counterparty_country: None,
        booking_date: 1700086400,
        value_date: None,
        category_id: None,
        status: None,
    };
    let mut checker = dedup::BankOccurrenceChecker::load(&conn, "acc-1").unwrap();
    assert_eq!(checker.check(&insert), Some(dedup::BankOccurrence::Certain));
    let mut checker = dedup::BankOccurrenceChecker::load(&conn, "acc-1").unwrap();
    insert.transaction_id = None;
    insert.booking_date = 1700000000;
    insert.amount = "5".into();
    assert_eq!(
        checker.check(&insert),
        Some(dedup::BankOccurrence::Possible)
    );
    insert.amount = "6".into();
    assert_eq!(checker.check(&insert), None);
}

// ======================================================================
// Inspection details
// ======================================================================

#[test]
fn inspection_honours_manual_overrides() {
    let bytes = fixture_bytes("fio.csv");
    // Wrong header row on purpose: the user's choice wins over detection.
    let r = inspect_csv(
        &bytes,
        &InspectOptions {
            header_row: Some(0),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(r.header_row, 0);
    assert_eq!(r.headers, vec!["accountId", "2900000001"]);
    assert!(r.detected_preset_id.is_none());

    // skip_rows skips data rows after the header.
    let r = inspect_csv(
        &fixture_bytes("generic-iso.csv"),
        &InspectOptions {
            skip_rows: 3,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(r.total_rows, 7);
    assert_eq!(r.sample_rows.len(), 5);
    assert_eq!(r.sample_rows[0][1], "Netflix");

    // An explicit delimiter is used as given.
    let r = inspect_csv(
        &fixture_bytes("generic-iso.csv"),
        &InspectOptions {
            delimiter: Some(';'),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(r.delimiter, ";");
    assert_eq!(r.headers.len(), 1);

    // An empty file is a validation error with an i18n key.
    let err = inspect_csv(b"", &InspectOptions::default()).unwrap_err();
    assert!(matches!(err, AppError::Validation(k) if k == "validation.csvEmptyFile"));
}

#[test]
fn a_user_picked_preset_overrides_detection() {
    // generic-iso has no preset of its own; picking "Revolut" cannot apply (its
    // columns are missing), so nothing is claimed.
    let r = inspect_csv(
        &fixture_bytes("generic-iso.csv"),
        &InspectOptions {
            preset_id: Some("revolut"),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(r.detected_preset_id.is_none());
    // Picking the right one works, and an unknown id falls back to detection.
    let r = inspect_csv(
        &fixture_bytes("revolut.csv"),
        &InspectOptions {
            preset_id: Some("revolut"),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(r.detected_preset_id.as_deref(), Some("revolut"));
    let r = inspect_csv(
        &fixture_bytes("revolut.csv"),
        &InspectOptions {
            preset_id: Some("no-such-bank"),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(r.detected_preset_id.as_deref(), Some("revolut"));
}

#[test]
fn ambiguous_dates_are_reported_without_a_preset() {
    let content = "Date,Description,Amount\n01/02/2026,a,1\n03/04/2026,b,2\n";
    let r = inspect_csv(content.as_bytes(), &InspectOptions::default()).unwrap();
    assert_eq!(r.date_format, "%d/%m/%Y");
    assert!(r.date_format_ambiguous);
}

#[test]
fn two_digit_year_dates_are_flagged_unless_a_value_decides_the_order() {
    // "24-01-15" is 2015-01-24 or 2024-01-15 — the preview must say
    // the order is a guess; a value above 31 / 12 settles it.
    let flagged = "Date,Description,Amount\n24-01-15,a,1\n25-02-16,b,2\n";
    let r = inspect_csv(flagged.as_bytes(), &InspectOptions::default()).unwrap();
    assert_eq!(r.date_format, "%d-%m-%y");
    assert!(r.date_format_ambiguous);

    let year_first = "Date,Description,Amount\n99-12-31,a,1\n98-11-30,b,2\n";
    let r = inspect_csv(year_first.as_bytes(), &InspectOptions::default()).unwrap();
    assert_eq!(r.date_format, "%y-%m-%d");
    assert!(!r.date_format_ambiguous);

    // The confirmed format imports with the intended meaning.
    let mut conn = setup_import_db();
    let mut config = basic_config();
    config.delimiter = ",".into();
    config.date_column = "Date".into();
    config.date_format = "%y-%m-%d".into();
    config.amount_column = Some("Amount".into());
    config.description_columns = Some(vec!["Description".into()]);
    let result = import(&mut conn, flagged, &config);
    assert_eq!(result.imported_count, 2);
    let first: i64 = conn
        .query_row("SELECT MIN(booking_date) FROM bank_transactions", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(first, 1_705_276_800, "2024-01-15, not 2015-01-24");
}

#[test]
fn a_repeating_id_column_is_not_suggested_as_transaction_id() {
    let content = "Transaction ID,Date,Amount,Description\nA,2026-09-01,-1,x\nA,2026-09-02,-2,y\n";
    let r = inspect_csv(content.as_bytes(), &InspectOptions::default()).unwrap();
    assert!(mapped(&r, "transactionId").is_none());
    let unique = "Transaction ID,Date,Amount,Description\nA,2026-09-01,-1,x\nB,2026-09-02,-2,y\n";
    let r = inspect_csv(unique.as_bytes(), &InspectOptions::default()).unwrap();
    assert_eq!(
        mapped(&r, "transactionId").as_deref(),
        Some("Transaction ID")
    );
}

#[test]
fn windows_1250_file_is_decoded_with_the_czech_preset_encoding() {
    // ČS exports in Windows-1250 are not valid UTF-8; with the Czech profile
    // country the diacritics survive and the preset is recognised from them.
    let text = "Datum zaúčtování;Částka;Měna;Název protiúčtu;Číslo protiúčtu;Zpráva pro příjemce;Variabilní symbol;Typ transakce\n01.09.2026;-89,00;CZK;Příjemce Žluťoučký;;Nákup;;Platba kartou\n";
    let (bytes, _, _) = encoding_rs::WINDOWS_1250.encode(text);
    assert!(std::str::from_utf8(&bytes).is_err());
    let r = inspect_csv(
        &bytes,
        &InspectOptions {
            country: Some("CZ"),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(r.encoding, "windows-1250");
    assert_eq!(r.detected_preset_id.as_deref(), Some("ceska-sporitelna"));
    assert_eq!(r.sample_rows[0][3], "Příjemce Žluťoučký");
}

#[test]
fn a_preset_that_pins_windows_1252_overrides_the_country_guess() {
    // A Sparkasse export in Windows-1252 opened by a Czech profile: the first read (Windows-1250)
    // still matches the preset by its ASCII headers, and the preset's encoding re-reads the file
    // so that "£" is not turned into "Ł".
    let text = "Buchungstag;Verwendungszweck;Beguenstigter/Zahlungspflichtiger;Betrag\n01.09.26;Zahlung £5;Café London;-5,00\n";
    let (bytes, _, _) = encoding_rs::WINDOWS_1252.encode(text);
    assert!(std::str::from_utf8(&bytes).is_err());
    let r = inspect_csv(
        &bytes,
        &InspectOptions {
            country: Some("CZ"),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(r.detected_preset_id.as_deref(), Some("sparkasse"));
    assert_eq!(r.encoding, "windows-1252");
    assert_eq!(r.sample_rows[0][1], "Zahlung £5");
}

#[test]
fn csv_preset_wire_format_is_camel_case_with_nulls() {
    let preset = crate::services::csv_presets::get_preset("revolut").unwrap();
    let json = serde_json::to_value(preset).unwrap();
    assert_eq!(json["matchHeaders"][0], "Completed Date");
    assert_eq!(json["dateFormat"], "%Y-%m-%d %H:%M:%S");
    assert_eq!(json["rowFilter"]["column"], "State");
    assert!(json["debitColumn"].is_null());
    assert!(json["counterpartyColumn"].is_null());
    assert_eq!(json["sampleFixture"], "revolut.csv");
}

#[test]
fn integrity_preserves_idless_occurrences_and_reimport_multiplicity() {
    let mut conn = setup_import_db();
    let csv = "Datum;Částka;Popis\n01.01.2026;-99;coffee\n01.01.2026;-99;coffee\n";
    assert_eq!(import(&mut conn, csv, &basic_config()).imported_count, 2);
    assert_eq!(import(&mut conn, csv, &basic_config()).imported_count, 0);
    let overlap = format!("{csv}01.01.2026;-99;coffee\n");
    assert_eq!(
        import(&mut conn, &overlap, &basic_config()).imported_count,
        1
    );
    assert_eq!(tx_count(&conn), 3);
}

#[test]
fn integrity_currency_and_payee_are_part_of_composite() {
    let mut conn = setup_import_db();
    let mut cfg = basic_config();
    cfg.currency_column = Some("Currency".into());
    cfg.counterparty_column = Some("Payee".into());
    let csv = "Datum;Částka;Popis;Currency;Payee\n01.01.2026;-99;coffee;CZK;A\n01.01.2026;-99;coffee;EUR;A\n01.01.2026;-99;coffee;CZK;B\n";
    assert_eq!(import(&mut conn, csv, &cfg).imported_count, 3);
}

#[test]
fn integrity_bank_id_cannot_be_forced_as_another_payment() {
    let mut conn = setup_import_db();
    let mut cfg = basic_config();
    cfg.transaction_id_column = Some("ID".into());
    cfg.skip_duplicates = false;
    let csv = "Datum;Částka;Popis;ID\n01.01.2026;-99;coffee;one\n01.01.2026;-99;coffee;one\n";
    assert_eq!(import(&mut conn, csv, &cfg).imported_count, 1);
}

#[test]
fn integrity_preview_pages_and_full_file_overrides() {
    let mut conn = setup_import_db();
    let mut cfg = basic_config();
    let csv = format!(
        "Datum;Částka;Popis\n{}",
        (0..405)
            .map(|i| format!("01.01.2026;-99;row{i}\n"))
            .collect::<String>()
    );
    assert_eq!(import(&mut conn, &csv, &cfg).imported_count, 405);
    cfg.preview_offset = 200;
    cfg.preview_limit = 200;
    cfg.import_anyway_lines = vec![2, 402];
    cfg.category_overrides = vec![CsvCategoryOverride {
        line: 402,
        category_id: "cat-1".into(),
    }];
    let p = preview_import(&conn, "acc-1", &csv, &cfg, None).unwrap();
    assert_eq!(
        (
            p.total_rows,
            p.duplicate_count,
            p.rows.len(),
            p.rows[0].line
        ),
        (405, 405, 200, 202)
    );
    assert_eq!(p.forced_duplicate_count, 2);
    cfg.preview_offset = 400;
    let p = preview_import(&conn, "acc-1", &csv, &cfg, None).unwrap();
    assert_eq!((p.rows.len(), p.rows[0].line, p.total_rows), (5, 402, 405));
    assert_eq!(p.rows[0].category_id.as_deref(), Some("cat-1"));
    let r = import(&mut conn, &csv, &cfg);
    assert_eq!(
        (
            r.imported_count,
            r.skipped_duplicates.len(),
            r.uncategorized_count
        ),
        (2, 403, 1)
    );
    cfg.preview_limit = 201;
    assert!(preview_import(&conn, "acc-1", &csv, &cfg, None).is_err());
    cfg.preview_limit = 0;
    assert!(preview_import(&conn, "acc-1", &csv, &cfg, None).is_err());
}

#[test]
fn integrity_pending_promotion_retains_original_ownership_and_manual_meaning() {
    let mut conn = setup_import_db();
    conn.execute("INSERT INTO csv_import_batches(id,bank_account_id,file_name,imported_count) VALUES ('original','acc-1','pending.csv',1)",[]).unwrap();
    conn.execute("INSERT INTO bank_transactions(id,bank_account_id,transaction_id,tx_type,amount,currency,booking_date,status,flow_kind,category_id,import_batch_id) VALUES ('pending','acc-1','id1','debit','90','CZK',1767225600,'pending','adjustment','cat-1','original')",[]).unwrap();
    let mut cfg = basic_config();
    cfg.transaction_id_column = Some("ID".into());
    let csv = "Datum;Částka;Popis;ID\n02.01.2026;-99;booked;id1\n";
    let p = preview_import(&conn, "acc-1", csv, &cfg, None).unwrap();
    assert_eq!((p.ok_count, p.promoted_count, p.duplicate_count), (0, 1, 0));
    assert_eq!(p.rows[0].status, CsvRowStatus::Promoted);
    assert_eq!(p.rows[0].category_id.as_deref(), Some("cat-1"));
    let r = import(&mut conn, csv, &cfg);
    assert_eq!(
        (
            r.imported_count,
            r.promoted_count,
            r.skipped_duplicates.len()
        ),
        (0, 1, 0)
    );
    let row:(String,String,String,String,String)=conn.query_row("SELECT status,amount,flow_kind,category_id,import_batch_id FROM bank_transactions WHERE id='pending'",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).unwrap();
    assert_eq!(
        row,
        (
            "booked".into(),
            "99".into(),
            "adjustment".into(),
            "cat-1".into(),
            "original".into()
        )
    );
    let later = import_batches(&conn, "acc-1")
        .unwrap()
        .into_iter()
        .find(|b| b.id != "original")
        .unwrap();
    assert_eq!((later.linked_count, later.promoted_count), (0, 1));
    assert_eq!(delete_import_batch(&conn, &later.id).unwrap(), 0);
    assert_eq!(tx_count(&conn), 1);
}

#[test]
fn integrity_source_metadata_and_statement_currency_and_date() {
    let mut conn = setup_import_db();
    let mut cfg = basic_config();
    cfg.decimal_separator = Some(".".into());
    cfg.counterparty_iban_column = Some("Account".into());
    cfg.counterparty_bank_code_column = Some("Kód banky".into());
    cfg.counterparty_country_column = Some("Country".into());
    cfg.balance_column = Some("Balance".into());
    cfg.currency_column = Some("Currency".into());
    let csv="Datum;Částka;Popis;Value date;Account;Kód banky;Country;Balance;Currency\n02.01.2026;-1.001;one;03.01.2026;19-2000145399;0800;CZ;501.001;KWD\n";
    let result = import(&mut conn, csv, &cfg);
    assert_eq!(result.imported_count, 1);
    let b = result.statement_balance.unwrap();
    assert_eq!(
        (&*b.amount, &*b.currency, b.as_of, b.line),
        ("501.001", "KWD", 1767312000, 2)
    );
    let r:(Option<i64>,String,String,String,i64,String)=conn.query_row("SELECT value_date,counterparty_iban,counterparty_bank_code,counterparty_country,import_line,row_balance FROM bank_transactions",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?))).unwrap();
    assert_eq!(
        r,
        (
            None,
            "19-2000145399".into(),
            "0800".into(),
            "CZ".into(),
            2,
            "501.001".into()
        )
    );
    let batch = import_batches(&conn, "acc-1").unwrap().remove(0);
    assert_eq!(batch.id, b.batch_id);
    assert_eq!(batch.file_name, "test.csv");
    assert_eq!(batch.linked_count, 1);
    let inspect = inspect_csv(csv.as_bytes(), &InspectOptions::default()).unwrap();
    assert_eq!(
        mapped(&inspect, "counterpartyBankCode").as_deref(),
        Some("Kód banky")
    );
}

#[test]
fn integrity_two_batches_delete_actual_linked_rows_and_atomic_rollback() {
    let mut conn = setup_import_db();
    let csv = "Datum;Částka;Popis\n01.01.2026;-99;coffee\n";
    import(&mut conn, csv, &basic_config());
    import(&mut conn, csv, &basic_config());
    let batches = import_batches(&conn, "acc-1").unwrap();
    let empty = batches.iter().find(|b| b.linked_count == 0).unwrap();
    assert_eq!(
        empty.date_range,
        Some(CsvDateRange {
            from: 1767225600,
            to: 1767225600
        })
    );
    let original = batches.iter().find(|b| b.linked_count == 1).unwrap();
    assert_eq!(delete_import_batch(&conn, &empty.id).unwrap(), 0);
    assert_eq!(tx_count(&conn), 1);
    conn.execute_batch("CREATE TRIGGER reject_batch_delete BEFORE DELETE ON csv_import_batches BEGIN SELECT RAISE(ABORT,'fixture rejection'); END;").unwrap();
    assert!(delete_import_batch(&conn, &original.id).is_err());
    assert_eq!(tx_count(&conn), 1);
    conn.execute_batch("DROP TRIGGER reject_batch_delete;")
        .unwrap();
    assert_eq!(delete_import_batch(&conn, &original.id).unwrap(), 1);
    assert_eq!(tx_count(&conn), 0);
}

#[test]
fn integrity_canonical_text_amounts_preserve_three_decimal_differences() {
    let mut conn = setup_import_db();
    conn.execute("INSERT INTO bank_transactions(id,bank_account_id,tx_type,amount,currency,description,booking_date) VALUES ('a','acc-1','debit','01.0010','CZK','coffee',1767225600)",[]).unwrap();
    let csv = "Datum;Částka;Popis\n01.01.2026;-1.001;coffee\n01.01.2026;-1.002;coffee\n";
    let mut cfg = basic_config();
    cfg.decimal_separator = Some(".".into());
    let r = import(&mut conn, csv, &cfg);
    assert_eq!((r.imported_count, r.skipped_duplicates.len()), (1, 1));
    conn.execute(
        "UPDATE bank_transactions SET amount='99.00' WHERE id='a'",
        [],
    )
    .unwrap();
    let r = import(
        &mut conn,
        "Datum;Částka;Popis\n01.01.2026;-99;coffee\n",
        &basic_config(),
    );
    assert_eq!(r.imported_count, 0);
}

/// Final review M-1: in a one-day file the dates cannot tell the order, so
/// the running balance chain decides it — or no balance is offered.
#[test]
fn single_day_statement_order_comes_from_the_balance_chain() {
    fn result_of(content: &str) -> CsvImportResult {
        let config = CsvImportConfig {
            delimiter: ",".into(),
            date_column: "Date".into(),
            date_format: "%Y-%m-%d".into(),
            amount_column: Some("Amount".into()),
            balance_column: Some("Balance".into()),
            ..Default::default()
        };
        let mut conn = setup_import_db();
        import(&mut conn, content, &config)
    }
    // Newest first: 13 → (−2) 11 → (−1) 10; the first row is the latest.
    let newest_first =
        result_of("Date,Amount,Balance\n2026-09-02,-1,10\n2026-09-02,-2,11\n2026-09-02,-1,13\n");
    assert_eq!(newest_first.last_balance.as_deref(), Some("10"));
    assert_eq!(newest_first.statement_balance.unwrap().amount, "10");
    // Oldest first: 12 → (−1) 11 → (−2) 9; the last row is the latest.
    let oldest_first =
        result_of("Date,Amount,Balance\n2026-09-02,-1,12\n2026-09-02,-1,11\n2026-09-02,-2,9\n");
    assert_eq!(oldest_first.last_balance.as_deref(), Some("9"));
    // Balances that do not chain prove no order: no anchor is suggested.
    let unknown = result_of("Date,Amount,Balance\n2026-09-02,-1,10\n2026-09-02,-1,50\n");
    assert!(unknown.last_balance.is_none());
    assert!(unknown.statement_balance.is_none());
    // A single row needs no order.
    let single = result_of("Date,Amount,Balance\n2026-09-02,-1,10\n");
    assert_eq!(single.last_balance.as_deref(), Some("10"));
}

#[test]
fn integrity_statement_descending_dates_and_same_day_order() {
    for (csv,expected,line) in [
        ("Datum;Částka;Popis;Balance;Currency\n03.01.2026;-1;newest;500;EUR\n03.01.2026;-1;earlier same day;501;EUR\n02.01.2026;-1;old;502;EUR\n","500",2),
        ("Datum;Částka;Popis;Balance;Currency\n02.01.2026;-1;old;502;EUR\n03.01.2026;-1;earlier same day;501;EUR\n03.01.2026;-1;newest;500;EUR\n","500",4),
    ] {
        let mut conn=setup_import_db();let mut cfg=basic_config();cfg.balance_column=Some("Balance".into());cfg.currency_column=Some("Currency".into());
        let r=import(&mut conn,csv,&cfg);let b=r.statement_balance.unwrap();
        assert_eq!((&*b.amount,&*b.currency,b.as_of,b.line),(expected,"EUR",1767398400,line));
    }
}

/// Final review M-2: an ID-less row listed before the ID-bearing reimport of
/// the same stored transaction must not be taken for that transaction.
#[test]
fn id_less_row_does_not_consume_a_stored_row_whose_id_is_in_the_file() {
    let mut conn = setup_import_db();
    let mut cfg = basic_config();
    cfg.transaction_id_column = Some("ID".into());
    import(
        &mut conn,
        "Datum;Částka;Popis;ID\n01.01.2026;-99;coffee;X\n",
        &cfg,
    );
    let csv = "Datum;Částka;Popis;ID\n01.01.2026;-99;coffee;\n01.01.2026;-99;coffee;X\n";
    let p = preview_import(&conn, "acc-1", csv, &cfg, None).unwrap();
    assert_eq!((p.ok_count, p.duplicate_count), (1, 1));
    let r = import(&mut conn, csv, &cfg);
    assert_eq!(r.imported_count, 1, "the ID-less row is another occurrence");
    // Only the row with ID X is skipped, as the stored transaction itself.
    assert_eq!(r.skipped_duplicates.len(), 1);
    assert_eq!(r.skipped_duplicates[0].line, 3);
    assert_eq!(tx_count(&conn), 2);
}

#[test]
fn integrity_distinct_bank_id_does_not_consume_existing_composite_occurrence() {
    let mut conn = setup_import_db();
    let mut cfg = basic_config();
    cfg.transaction_id_column = Some("ID".into());
    import(
        &mut conn,
        "Datum;Částka;Popis;ID\n01.01.2026;-99;coffee;old\n",
        &cfg,
    );
    let r=import(&mut conn,"Datum;Částka;Popis;ID\n01.01.2026;-99;coffee;new\n01.01.2026;-99;coffee;\n01.01.2026;-99;coffee;\n",&cfg);
    assert_eq!((r.imported_count, r.skipped_duplicates.len()), (2, 1));
    assert_eq!(tx_count(&conn), 3);
}

#[test]
fn review_round1_legacy_padded_id_pending_promotion_keeps_original_identity() {
    let mut conn = setup_import_db();
    conn.execute("INSERT INTO bank_transactions(id,bank_account_id,transaction_id,tx_type,amount,currency,booking_date,status,category_id,flow_kind) VALUES ('old','acc-1',' \tFIO-123\n ','debit','99','CZK',1767225600,'pending','cat-1','adjustment')", []).unwrap();
    let mut cfg = basic_config();
    cfg.transaction_id_column = Some("ID".into());
    let csv = "Datum;Částka;Popis;ID\n02.01.2026;-101;booked;FIO-123\n";
    let p = preview_import(&conn, "acc-1", csv, &cfg, None).unwrap();
    assert_eq!((p.ok_count, p.promoted_count), (0, 1));
    let r = import(&mut conn, csv, &cfg);
    assert_eq!((r.imported_count, r.promoted_count), (0, 1));
    let row:(String,String,String,String,String)=conn.query_row("SELECT transaction_id,status,amount,category_id,flow_kind FROM bank_transactions WHERE id='old'",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).unwrap();
    assert_eq!(
        row,
        (
            " \tFIO-123\n ".into(),
            "booked".into(),
            "101".into(),
            "cat-1".into(),
            "adjustment".into()
        )
    );
    assert_eq!(tx_count(&conn), 1);
}

/// Older imports stored the value date; files read without it must still match them.
#[test]
fn stored_value_date_does_not_hide_a_duplicate() {
    let mut conn = setup_import_db();
    conn.execute("INSERT INTO bank_transactions(id,bank_account_id,tx_type,amount,currency,description,booking_date,value_date,status) VALUES ('old','acc-1','debit','99','CZK','coffee',1767225600,1767312000,'booked')", []).unwrap();
    let csv = "Datum;Částka;Popis;Datum valuty\n01.01.2026;-99;coffee;02.01.2026\n";
    let p = preview_import(&conn, "acc-1", csv, &basic_config(), None).unwrap();
    assert_eq!((p.ok_count, p.duplicate_count), (0, 1));
    assert_eq!(import(&mut conn, csv, &basic_config()).imported_count, 0);
}

#[test]
fn a_us_statement_without_ibans_imports_its_own_account_transfers_as_internal_transfers() {
    use crate::services::categorization::packs::rules_for;
    use std::collections::HashSet;

    let conn = setup_import_db();
    conn.execute(
        "INSERT INTO transaction_categories (id, name) VALUES ('cat_internal_transfers', 'Internal Transfers')",
        [],
    )
    .unwrap();
    let engine = CategorizationEngine::new(rules_for(
        &["global".to_string(), "us".to_string()],
        &HashSet::new(),
    ));
    let content = "Date,Description,Amount\n\
                   10/12/2026,Online Transfer to Savings,-500.00\n\
                   10/13/2026,Zelle payment to John Smith,-40.00\n\
                   10/14/2026,Payment Thank You - Web,-250.00\n";
    let config = CsvImportConfig {
        delimiter: ",".into(),
        date_column: "Date".into(),
        date_format: "%m/%d/%Y".into(),
        amount_column: Some("Amount".into()),
        description_columns: Some(vec!["Description".into()]),
        ..Default::default()
    };
    let preview = preview_import(&conn, "acc-1", content, &config, Some(&engine)).unwrap();
    let categories: Vec<Option<&str>> = preview
        .rows
        .iter()
        .map(|row| row.category_id.as_deref())
        .collect();
    assert_eq!(
        categories,
        vec![
            Some("cat_internal_transfers"),
            None,
            Some("cat_internal_transfers")
        ]
    );
}

#[test]
fn a_named_encoding_is_used_as_given_and_the_country_picks_the_legacy_fallback() {
    use encoding_rs::{SHIFT_JIS, WINDOWS_1250};

    let (sjis, _, _) = SHIFT_JIS.encode("日付,摘要,金額\n2026/10/12,コンビニ,-500\n");
    // Detection with the profile country.
    let r = inspect_csv(
        &sjis,
        &InspectOptions {
            country: Some("JP"),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(r.encoding, "Shift_JIS");
    assert_eq!(r.headers, vec!["日付", "摘要", "金額"]);
    // Without a country the same bytes are read as Windows-1252...
    let r = inspect_csv(&sjis, &InspectOptions::default()).unwrap();
    assert_eq!(r.encoding, "windows-1252");
    // ...until the user names the encoding.
    let r = inspect_csv(
        &sjis,
        &InspectOptions {
            encoding: Some("Shift_JIS"),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        (r.encoding.as_str(), r.headers[0].as_str()),
        ("Shift_JIS", "日付")
    );

    // A named encoding beats valid UTF-8, and a lossy UTF-8 read is allowed when asked for.
    let forced = decode_for_import_in("Částka".as_bytes(), Some("windows-1250"), None, None);
    assert_eq!(forced.encoding, "windows-1250");
    assert_ne!(forced.text, "Částka");
    let lossy = decode_for_import_in(&[0x4B, 0xF8], Some("UTF-8"), None, None);
    assert_eq!(
        (lossy.encoding, lossy.text.as_str()),
        ("UTF-8", "K\u{FFFD}")
    );
    // Poland reads an unpinned file as Windows-1250.
    let (cp1250, _, _) = WINDOWS_1250.encode("Částka;Datum\n");
    assert_eq!(
        decode_for_import_in(&cp1250, None, None, Some("PL")).text,
        "Částka;Datum\n"
    );
}

// ---------------------------------------------------------------------------
// The Czech and German presets: every column that helps to recognize a payment
// ends up in its description.
// ---------------------------------------------------------------------------

/// Description, counterparty and account number of every payment `fixture` imports, by day.
fn read_by_preset(fixture: &str, preset: &str) -> Vec<(String, String, String)> {
    let inspection = inspect_fixture(fixture);
    assert_eq!(
        inspection.detected_preset_id.as_deref(),
        Some(preset),
        "{fixture}"
    );
    assert!(!inspection.date_format_ambiguous, "{fixture}");
    let mut conn = setup_import_db();
    let result = import_fixture_auto(&mut conn, fixture);
    assert_eq!(result.error_count, 0, "{fixture}: {:?}", result.errors);
    let mut stmt = conn
        .prepare(
            "SELECT coalesce(description,''), coalesce(counterparty_name,''),
                    coalesce(counterparty_iban,'')
             FROM bank_transactions ORDER BY booking_date",
        )
        .unwrap();
    let rows = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap();
    rows.collect::<std::result::Result<_, _>>().unwrap()
}

#[test]
fn czech_presets_describe_a_payment_with_everything_that_identifies_it() {
    // (fixture, preset, the standing order's description, the card payment's description)
    for (fixture, preset, order, card) in [
        (
            "raiffeisenbank.csv",
            "raiffeisenbank",
            "Nájem byt 4 | Nájem | byt | 202609 | Trvalá platba",
            "Pekárna U Mlýna | Brno | Platba kartou",
        ),
        (
            "air-bank.csv",
            "air-bank",
            "Nájem byt 4 | byt | 202609 | Trvalý příkaz",
            "Pekárna U Mlýna, Brno, CZE | Platba kartou",
        ),
        (
            "csob.csv",
            "csob",
            "Nájem byt 4 | byt | Nájem | 202609 | Trvalý příkaz",
            "Místo: Pekárna U Mlýna | Transakce platební kartou",
        ),
        (
            "mbank.csv",
            "mbank",
            "Nájem byt 4 | 202609 | TRVALÝ PŘÍKAZ",
            "Pekárna U Mlýna /Brno | PLATBA KARTOU",
        ),
        (
            "moneta.csv",
            "moneta",
            "Nájem byt 4 | Trvalý příkaz | 202609",
            "Platba kartou",
        ),
        (
            "komercni-banka.csv",
            "komercni-banka",
            "Nájem byt 4 | byt | 202609 | Trvalý příkaz",
            "Pekárna U Mlýna | Brno | Nákup na internetu / u obchodníka",
        ),
        (
            "komercni-banka-plus.csv",
            "komercni-banka-plus",
            "Nájem byt 4 | byt | 202609 | Trvalý příkaz",
            "Pekárna U Mlýna, Brno | Platba kartou",
        ),
    ] {
        let rows = read_by_preset(fixture, preset);
        assert_eq!(rows.len(), 3, "{fixture}");
        assert_eq!(rows[1].0, order, "{fixture}");
        assert_eq!(rows[1].1.to_uppercase(), "SVJ DLOUHÁ 12", "{fixture}");
        assert_eq!(rows[2].0, card, "{fixture}");
        if preset != "moneta" {
            assert!(
                rows[1].2.starts_with("2000000003"),
                "{fixture}: {:?}",
                rows[1]
            );
        }
    }
}

#[test]
fn german_presets_read_the_current_exports() {
    let dkb = read_by_preset("dkb.csv", "dkb");
    // An incoming payment names its sender only in "Zahlungspflichtige*r".
    assert_eq!(dkb[0].0, "Gehalt September | Musterfirma GmbH");
    // "NOTPROVIDED" is what a bank writes for "no reference".
    assert_eq!(
        dkb[1].0,
        "Abschlag 09/2026 | Alex Meyer | M-1001 | DE98ZZZ09999999999"
    );
    assert_eq!(dkb.len(), 2, "the pending row stays out");

    let ing = read_by_preset("ing-de.csv", "ing-de");
    assert_eq!(ing[1].0, "Abschlag 09/2026 | Strom | Lastschrift");
}

#[test]
fn a_preselected_bank_whose_columns_are_not_in_the_file_gives_way_to_detection() {
    let r = inspect_csv(
        &fixture_bytes("komercni-banka-plus.csv"),
        &InspectOptions {
            preset_id: Some("komercni-banka"),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(r.detected_preset_id.as_deref(), Some("komercni-banka-plus"));
}

#[test]
fn payments_stored_with_a_shorter_description_are_still_duplicates() {
    // What an older Moony stored: fewer description columns of the same file.
    let mut conn = setup_import_db();
    let text = decode_for_import(&fixture_bytes("raiffeisenbank.csv"), None, None).text;
    let mut config = config_from_inspection(&inspect_fixture("raiffeisenbank.csv"));
    config.transaction_id_column = None;
    let wide = config.clone();
    config.description_columns = Some(vec!["Zpráva".into(), "Poznámka".into()]);
    assert_eq!(import(&mut conn, &text, &config).imported_count, 3);

    let again = import(&mut conn, &text, &wide);
    // The card payment had neither a description nor a payee: nothing to recognize it by.
    assert_eq!(
        (again.imported_count, again.skipped_duplicates.len()),
        (1, 2)
    );
}

#[test]
fn a_richer_description_does_not_swallow_a_second_payment() {
    let mut conn = setup_import_db();
    let config = CsvImportConfig {
        description_columns: Some(vec!["Note".into(), "Type".into()]),
        counterparty_column: Some("Shop".into()),
        ..basic_config()
    };
    let head = "Datum;Částka;Shop;Note;Type\n";
    let one = format!("{head}01.09.2026;-50,00;Shop;Coffee;\n");
    assert_eq!(import(&mut conn, &one, &config).imported_count, 1);
    // The stored payment is in the file as it was; the richer row is another one, even first.
    let two = format!("{head}01.09.2026;-50,00;Shop;Coffee;Card\n01.09.2026;-50,00;Shop;Coffee;\n");
    let result = import(&mut conn, &two, &config);
    assert_eq!(
        (result.imported_count, result.skipped_duplicates.len()),
        (1, 1)
    );
    let texts = stored(
        &conn,
        "SELECT description, amount, currency, counterparty_name FROM bank_transactions ORDER BY description",
    );
    assert_eq!(texts[1].0, "Coffee | Card");
}
