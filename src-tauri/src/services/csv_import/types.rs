//! Wire types of the CSV import (TS: `CsvImportConfigInput`, `CsvImportResult`,
//! `CsvImportPreview`, `CsvPreviewRow`, `CsvPreviewResult`, `CsvRowMessage`,
//! `CsvDateRange`, `LearnedCsvFormat`). Per-field `#[serde(rename = "camelCase")]`, as everywhere in
//! this codebase; mirror every change in `shared/schema.ts`.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::error::{AppError, Result};
use crate::services::csv_presets::CsvRowFilter;

/// A per-row problem or note. Never carries English prose: `key` is an i18n
/// key and `detail` the raw value it is about (the unparseable date, the
/// filtered state, …).
///
/// Keys (namespace in front of the dot):
/// - `csvImport.*` — `bank_accounts` namespace: `rowCannotParse`,
///   `dateUnparseable`, `amountUnparseable`, `zeroAmount`, `filteredOut`,
///   `duplicate`, `duplicateById`;
/// - `validation.*` — `common` namespace: whatever `InsertBankTransaction::
///   validate()` rejects with (`validation.currencyInvalid`, …),
///   `validation.currencyUnknown` for a currency cell that is not an ISO 4217
///   code (the cell goes in `detail`), plus `validation.dateRequired` /
///   `validation.amountRequired` for empty cells.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct CsvRowMessage {
    /// 1-based. File line for CSV (the line where the row starts, the header line counts),
    /// entry ordinal for statement formats.
    pub line: usize,
    pub key: String,
    pub detail: Option<String>,
}

/// Inclusive range of booking dates (unix seconds, midnight UTC).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct CsvDateRange {
    pub from: i64,
    pub to: i64,
}

pub(crate) fn default_preview_limit() -> usize {
    200
}

pub(crate) fn default_true() -> bool {
    true
}

/// Configuration of one CSV import or preview (TS `CsvImportConfigInput`).
///
/// Column names are the file's header cells; a name that differs only in case,
/// diacritics or punctuation still resolves (see `columns::find_column`), so a
/// preset's spelling can be passed through unchanged.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CsvImportConfig {
    /// One character; empty = auto-detect.
    pub delimiter: String,
    /// Data rows to skip *after* the header row.
    #[serde(rename = "skipRows", default)]
    pub skip_rows: usize,
    /// 0-based line of the header row; `None` = auto-detect.
    #[serde(rename = "headerRow", default)]
    pub header_row: Option<usize>,
    #[serde(rename = "dateColumn")]
    pub date_column: String,
    /// chrono format (`%d.%m.%Y`). Parsed strictly: a row that does not match
    /// is an error, never re-read as another order. Empty or `auto` detects the
    /// format from the date column.
    #[serde(rename = "dateFormat")]
    pub date_format: String,
    /// Single signed amount column. Optional when a debit/credit pair is given.
    #[serde(rename = "amountColumn", default)]
    pub amount_column: Option<String>,
    /// Debit/credit pair (`amount = credit − debit`). Used when `amountColumn`
    /// is not set; both must be set.
    #[serde(rename = "debitColumn", default)]
    pub debit_column: Option<String>,
    #[serde(rename = "creditColumn", default)]
    pub credit_column: Option<String>,
    /// Running balance after each row; stored as provenance and statement anchor.
    #[serde(rename = "balanceColumn", default)]
    pub balance_column: Option<String>,
    /// Bank-side transaction id; feeds the id rule of the duplicate check.
    #[serde(rename = "transactionIdColumn", default)]
    pub transaction_id_column: Option<String>,
    #[serde(rename = "descriptionColumns", default)]
    pub description_columns: Option<Vec<String>>,
    #[serde(rename = "counterpartyColumn", default)]
    pub counterparty_column: Option<String>,
    #[serde(rename = "counterpartyIbanColumn", default)]
    pub counterparty_iban_column: Option<String>,
    #[serde(rename = "counterpartyCountryColumn", default)]
    pub counterparty_country_column: Option<String>,
    #[serde(rename = "counterpartyBankCodeColumn", default)]
    pub counterparty_bank_code_column: Option<String>,
    #[serde(rename = "currencyColumn", default)]
    pub currency_column: Option<String>,
    /// `","` or `"."`; `None`, empty or `auto` detects it from the amount
    /// column(s).
    #[serde(rename = "decimalSeparator", default)]
    pub decimal_separator: Option<String>,
    #[serde(rename = "rowFilter", default)]
    pub row_filter: Option<CsvRowFilter>,
    /// Skip possible composite duplicates (default). `false` imports them and
    /// reports them in `duplicates`; certain bank IDs are always skipped.
    #[serde(rename = "skipDuplicates", default = "default_true")]
    pub skip_duplicates: bool,
    /// Row `line`s (file line for CSV, entry ordinal for statement formats) of possible
    /// composite duplicates to import anyway.
    #[serde(rename = "importAnywayLines", default)]
    pub import_anyway_lines: Vec<usize>,
    /// Force a text encoding (`Windows-1250`); `None` = detect.
    #[serde(default)]
    pub encoding: Option<String>,
    /// Categories the user picked in the preview for rows the rules left
    /// uncategorized (or wanted differently), by row `line` (file line for CSV, entry
    /// ordinal for statement formats). Applied on import before the rules run, so they
    /// win; a missing category is ignored.
    #[serde(rename = "categoryOverrides", default)]
    pub category_overrides: Vec<CsvCategoryOverride>,
    #[serde(rename = "previewOffset", default)]
    pub preview_offset: usize,
    #[serde(rename = "previewLimit", default = "default_preview_limit")]
    pub preview_limit: usize,
}

/// One row's category chosen in the preview (TS `CsvCategoryOverride`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct CsvCategoryOverride {
    /// 1-based. File line for CSV, entry ordinal for statement formats.
    pub line: usize,
    #[serde(rename = "categoryId")]
    pub category_id: String,
}

impl Default for CsvImportConfig {
    fn default() -> Self {
        CsvImportConfig {
            delimiter: String::new(),
            skip_rows: 0,
            header_row: None,
            date_column: String::new(),
            counterparty_country_column: None,
            counterparty_bank_code_column: None,
            date_format: String::new(),
            amount_column: None,
            debit_column: None,
            credit_column: None,
            balance_column: None,
            transaction_id_column: None,
            description_columns: None,
            counterparty_column: None,
            counterparty_iban_column: None,
            currency_column: None,
            decimal_separator: None,
            row_filter: None,
            skip_duplicates: true,
            import_anyway_lines: Vec::new(),
            encoding: None,
            category_overrides: Vec::new(),
            preview_offset: 0,
            preview_limit: 200,
        }
    }
}

fn is_blank(value: &Option<String>) -> bool {
    value.as_deref().is_none_or(|s| s.trim().is_empty())
}

/// The preview window must list 1–200 rows from a representable offset.
fn validate_preview_range(offset: usize, limit: usize) -> Result<()> {
    if limit == 0 || limit > 200 || offset > i64::MAX as usize {
        return Err(AppError::Validation(
            "validation.csvPreviewRangeInvalid".into(),
        ));
    }
    Ok(())
}

impl CsvImportConfig {
    /// Validate at the trust boundary. Keys are `validation.*` i18n keys.
    pub fn validate(&self) -> Result<()> {
        validate_preview_range(self.preview_offset, self.preview_limit)?;
        if self.date_column.trim().is_empty() {
            return Err(AppError::Validation("validation.dateColumnRequired".into()));
        }
        let has_amount = !is_blank(&self.amount_column);
        let has_pair = !is_blank(&self.debit_column) && !is_blank(&self.credit_column);
        if !has_amount && !has_pair {
            return Err(AppError::Validation(
                "validation.amountColumnRequired".into(),
            ));
        }
        parse_decimal_separator(self.decimal_separator.as_deref())?;
        Ok(())
    }

    /// The single-character delimiter, if one was configured.
    pub fn delimiter_char(&self) -> Option<char> {
        self.delimiter.chars().next()
    }

    /// The part of this config the shared import core needs once the rows are
    /// parsed (duplicates, categories, preview window).
    pub fn import_options(&self) -> ImportOptions {
        ImportOptions {
            skip_duplicates: self.skip_duplicates,
            import_anyway_lines: self.import_anyway_lines.clone(),
            category_overrides: self.category_overrides.clone(),
            source_category_map: Vec::new(),
            preview_offset: self.preview_offset,
            preview_limit: self.preview_limit,
        }
    }
}

/// A closing balance the source declares (CAMT `CLBD`, MT940 `:62F:`, OFX
/// `LEDGERBAL`), in the statement's own currency. `asOf` is the calendar day as
/// written in the file, stored as UTC midnight.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct DeclaredBalance {
    pub amount: String,
    pub currency: String,
    #[serde(rename = "asOf")]
    pub as_of: i64,
}

/// The category the user chose for one source category of a statement (QIF
/// `L` lines): rows carrying `source` are written with `categoryId`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SourceCategoryMapping {
    pub source: String,
    #[serde(rename = "categoryId")]
    pub category_id: String,
}

/// What the shared import core needs besides the parsed rows. CSV derives it
/// from [`CsvImportConfig`]; statement formats build it from their own options.
#[derive(Debug, Clone)]
pub struct ImportOptions {
    /// Skip possible composite duplicates (default); certain bank IDs always skip.
    pub skip_duplicates: bool,
    /// Source lines of possible composite duplicates to import anyway.
    pub import_anyway_lines: Vec<usize>,
    /// Categories picked in the preview, by source line.
    pub category_overrides: Vec<CsvCategoryOverride>,
    /// Categories chosen for the source categories of the file.
    pub source_category_map: Vec<SourceCategoryMapping>,
    pub preview_offset: usize,
    pub preview_limit: usize,
}

impl Default for ImportOptions {
    fn default() -> Self {
        ImportOptions {
            skip_duplicates: true,
            import_anyway_lines: Vec::new(),
            category_overrides: Vec::new(),
            source_category_map: Vec::new(),
            preview_offset: 0,
            preview_limit: 200,
        }
    }
}

impl ImportOptions {
    /// Same preview bounds as [`CsvImportConfig::validate`].
    pub fn validate(&self) -> Result<()> {
        validate_preview_range(self.preview_offset, self.preview_limit)
    }
}

/// `Ok(None)` = detect from the data.
pub fn parse_decimal_separator(value: Option<&str>) -> Result<Option<char>> {
    match value.map(str::trim) {
        None | Some("") => Ok(None),
        Some(s) if s.eq_ignore_ascii_case("auto") => Ok(None),
        Some(",") => Ok(Some(',')),
        Some(".") => Ok(Some('.')),
        Some(_) => Err(AppError::Validation(
            "validation.csvDecimalSeparatorInvalid".into(),
        )),
    }
}

/// Result of an import (TS `CsvImportResult`).
///
/// Every row of the file ends up in exactly one bucket:
/// `importedCount + promotedCount + skippedDuplicates.len() + errorCount + skippedZero +
/// skippedFiltered` = data rows (blank lines are not rows).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CsvImportResult {
    /// Rows written (includes duplicates that were imported anyway).
    #[serde(rename = "importedCount")]
    pub imported_count: usize,
    #[serde(rename = "promotedCount")]
    pub promoted_count: usize,
    #[serde(rename = "statementBalance")]
    pub statement_balance: Option<StatementBalance>,
    /// Duplicate hits that were imported anyway — `duplicates.len()`.
    #[serde(rename = "duplicateCount")]
    pub duplicate_count: usize,
    #[serde(rename = "errorCount")]
    pub error_count: usize,
    pub errors: Vec<CsvRowMessage>,
    /// Duplicates that were imported anyway (`importAnywayLines` or
    /// `skipDuplicates: false`).
    pub duplicates: Vec<CsvRowMessage>,
    /// Duplicates that were skipped.
    #[serde(rename = "skippedDuplicates")]
    pub skipped_duplicates: Vec<CsvRowMessage>,
    #[serde(rename = "skippedZero")]
    pub skipped_zero: usize,
    /// Rows dropped by the row filter.
    #[serde(rename = "skippedFiltered")]
    pub skipped_filtered: usize,
    /// Booking dates of inserted or promoted rows; `None` without a write.
    #[serde(rename = "dateRange")]
    pub date_range: Option<CsvDateRange>,
    /// Imported rows the rules could not categorize.
    #[serde(rename = "uncategorizedCount")]
    pub uncategorized_count: usize,
    /// Balance after the chronologically last statement row, as a signed
    /// decimal string; `None` without a balance column.
    #[serde(rename = "lastBalance")]
    pub last_balance: Option<String>,
    /// Rule-pack id (lowercase ISO country) the counterparty IBANs point to
    /// when that pack is not enabled yet.
    #[serde(rename = "suggestedRulePack")]
    pub suggested_rule_pack: Option<String>,
    /// Days of the statement whose written rows carry their balance (a CSV balance column);
    /// 0 = "Dokreslit i zůstatek za celé období výpisu" is not offered (ADR 0038).
    #[serde(rename = "rowBalanceDays")]
    pub row_balance_days: usize,
}

/// What undoing an import removed (`undo_import_batch`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportBatchUndo {
    pub transactions: usize,
    pub records: Option<crate::services::statement_balances::RemovedStatementRecords>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum CsvRowStatus {
    #[serde(rename = "promoted")]
    Promoted,
    /// Will be imported.
    #[serde(rename = "ok")]
    Ok,
    /// Cannot be imported (see `message`).
    #[serde(rename = "error")]
    Error,
    /// Stored occurrence or certain bank ID; only possible composites allow overrides.
    #[serde(rename = "duplicate")]
    Duplicate,
    /// Dropped on purpose: zero amount or row filter.
    #[serde(rename = "skipped")]
    Skipped,
}

/// One row of the preview table.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CsvPreviewRow {
    #[serde(rename = "counterpartyIban")]
    pub counterparty_iban: Option<String>,
    #[serde(rename = "counterpartyBankCode")]
    pub counterparty_bank_code: Option<String>,
    #[serde(rename = "counterpartyCountry")]
    pub counterparty_country: Option<String>,
    #[serde(rename = "transactionId")]
    pub transaction_id: Option<String>,
    #[serde(rename = "rowBalance")]
    pub row_balance: Option<String>,
    #[serde(rename = "canImportAnyway")]
    pub can_import_anyway: bool,

    pub line: usize,
    #[serde(rename = "bookingDate")]
    pub booking_date: Option<i64>,
    /// Signed decimal string (`-250.5`), `None` when the amount is unreadable.
    pub amount: Option<String>,
    pub currency: Option<String>,
    pub description: Option<String>,
    pub counterparty: Option<String>,
    pub status: CsvRowStatus,
    pub message: Option<CsvRowMessage>,
    /// Category the import would write: the user's override for this line, else
    /// what the deterministic rules resolve; `None` = stays uncategorized.
    #[serde(rename = "categoryId")]
    pub category_id: Option<String>,
    /// `manual` for an override, else the rule layer (`rule`, `exact_match`,
    /// `own_account`).
    #[serde(rename = "categorySource")]
    pub category_source: Option<String>,
    /// The category the file itself names for the row (QIF `L` line); `None`
    /// for formats without one.
    #[serde(rename = "sourceCategory")]
    pub source_category: Option<String>,
}

/// An earlier import of the same account whose period contains new rows of this
/// file (TS `ImportOverlapBatch`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct ImportOverlapBatch {
    #[serde(rename = "fileName")]
    pub file_name: String,
    #[serde(rename = "dateRange")]
    pub date_range: CsvDateRange,
}

/// Rows that would be written inside the period of an earlier import of the
/// account (TS `ImportOverlap`). Payments imported earlier in another format
/// carry other bank ids, so the duplicate check may not recognize them (D12).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct ImportOverlap {
    /// New rows dated inside an earlier batch's period, its last day excluded.
    #[serde(rename = "newRowsInCoveredRange")]
    pub new_rows_in_covered_range: usize,
    /// The earlier batches that contain such rows, newest first, at most three.
    pub batches: Vec<ImportOverlapBatch>,
}

/// Dry run of an import (TS `CsvImportPreview`).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CsvImportPreview {
    /// Requested bounded page in file order; counts cover the full file.
    pub rows: Vec<CsvPreviewRow>,
    #[serde(rename = "totalRows")]
    pub total_rows: usize,
    #[serde(rename = "okCount")]
    pub ok_count: usize,
    #[serde(rename = "errorCount")]
    pub error_count: usize,
    #[serde(rename = "duplicateCount")]
    pub duplicate_count: usize,
    /// Zero-amount and filtered rows.
    #[serde(rename = "skippedCount")]
    pub skipped_count: usize,
    /// Booking dates of the rows an import with this config would write.
    #[serde(rename = "dateRange")]
    pub date_range: Option<CsvDateRange>,
    /// Rows that would be written with a category (rules or overrides).
    #[serde(rename = "categorizedCount")]
    pub categorized_count: usize,
    #[serde(rename = "forcedDuplicateCount")]
    pub forced_duplicate_count: usize,
    #[serde(rename = "promotedCount")]
    pub promoted_count: usize,
    /// Set when new rows fall inside the period of an earlier import (D12).
    pub overlap: Option<ImportOverlap>,
    pub offset: usize,
    pub limit: usize,
}

/// What `parse_csv_file` learned about a file (TS `CsvPreviewResult`).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CsvPreviewResult {
    pub headers: Vec<String>,
    /// First five data rows.
    #[serde(rename = "sampleRows")]
    pub sample_rows: Vec<Vec<String>>,
    #[serde(rename = "totalRows")]
    pub total_rows: usize,
    pub delimiter: String,
    /// Role → (header, confidence 0–1). Roles: `date`, `valueDate`, `amount`,
    /// `debit`, `credit`, `balance`, `currency`, `description`,
    /// `counterparty`, `counterparty_iban` (legacy snake_case key),
    /// `transactionId`. A detected preset's columns come first, at 1.0.
    #[serde(rename = "suggestedMappings")]
    pub suggested_mappings: HashMap<String, (String, f32)>,
    /// 0-based line of the header row.
    #[serde(rename = "headerRow")]
    pub header_row: usize,
    #[serde(rename = "detectedPresetId")]
    pub detected_preset_id: Option<String>,
    /// chrono format of the date column (date part only).
    #[serde(rename = "dateFormat")]
    pub date_format: String,
    /// `true` when day/month order cannot be told from the samples (all values
    /// ≤ 12 in both positions) and `dateFormat` is a guess the user should
    /// confirm.
    #[serde(rename = "dateFormatAmbiguous")]
    pub date_format_ambiguous: bool,
    /// `","` or `"."`.
    #[serde(rename = "decimalSeparator")]
    pub decimal_separator: String,
    /// Encoding the file was decoded with.
    pub encoding: String,
    /// All description columns to pre-select: the preset's, else the single
    /// suggested `description`.
    #[serde(rename = "suggestedDescriptionColumns")]
    pub suggested_description_columns: Vec<String>,
    /// The detected preset's row filter, resolved to the file's header name.
    #[serde(rename = "suggestedRowFilter")]
    pub suggested_row_filter: Option<CsvRowFilter>,
}

/// One column the content inference assigned to a role (TS `InferredField`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct InferredField {
    /// The file's own header of the column.
    pub column: String,
    /// 0–1: the share of the column's cells that matched the role, 0.1 lower when no header
    /// synonym agreed and only the content decided.
    pub confidence: f32,
}

/// What a running balance says about the amounts' signs (TS `SignCheck`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SignCheck {
    /// The balance moves by the amount: expenses are negative, as Moony expects.
    #[serde(rename = "verified")]
    Verified,
    /// The balance moves by minus the amount: the file prints expenses positive.
    #[serde(rename = "inverted")]
    Inverted,
    /// No balance column agrees with the amounts; the signs are taken as printed.
    #[serde(rename = "unchecked")]
    Unchecked,
}

/// The roles `infer_csv_columns` assigned to the columns of a CSV no preset describes, from
/// their content (mobile spec §8.6 rung 3; TS `InferredColumns`). Every column is named by the
/// file's own header; `null` = not recognized.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct InferredColumns {
    pub date: Option<InferredField>,
    /// chrono format of `date`, date part only; `null` without a date column.
    #[serde(rename = "dateFormat")]
    pub date_format: Option<String>,
    /// Day/month order cannot be told from the values; `dateFormat` is the European guess.
    #[serde(rename = "dateAmbiguous")]
    pub date_ambiguous: bool,
    /// A single signed amount column; `null` when the file has a debit/credit pair instead.
    pub amount: Option<InferredField>,
    pub debit: Option<InferredField>,
    pub credit: Option<InferredField>,
    /// A running balance that agrees with the amounts; it is what `signCheck` rests on.
    pub balance: Option<InferredField>,
    #[serde(rename = "signCheck")]
    pub sign_check: SignCheck,
    pub currency: Option<InferredField>,
    /// IBANs or Czech domestic account numbers of the other party.
    #[serde(rename = "counterpartyIban")]
    pub counterparty_iban: Option<InferredField>,
    pub counterparty: Option<InferredField>,
    #[serde(rename = "transactionId")]
    pub transaction_id: Option<InferredField>,
    /// Up to three free-text columns, longest first.
    pub description: Vec<String>,
    /// `","` or `"."`.
    #[serde(rename = "decimalSeparator")]
    pub decimal_separator: String,
}

/// How a learned format reads the columns of its file (TS `LearnedCsvMapping`): the parts of
/// [`CsvImportConfig`] that describe the layout, with the file's own header names. Nothing that
/// belongs to one file (skipped rows, overrides, the duplicate decision) is kept.
/// Also the stored `app_config` shape: a new non-`Option` field needs `#[serde(default)]`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct LearnedCsvMapping {
    #[serde(rename = "dateColumn")]
    pub date_column: String,
    /// chrono format, or `"auto"` to detect it from the column.
    #[serde(rename = "dateFormat")]
    pub date_format: String,
    #[serde(rename = "amountColumn")]
    pub amount_column: Option<String>,
    #[serde(rename = "debitColumn")]
    pub debit_column: Option<String>,
    #[serde(rename = "creditColumn")]
    pub credit_column: Option<String>,
    #[serde(rename = "balanceColumn")]
    pub balance_column: Option<String>,
    #[serde(rename = "transactionIdColumn")]
    pub transaction_id_column: Option<String>,
    #[serde(rename = "descriptionColumns")]
    pub description_columns: Vec<String>,
    #[serde(rename = "counterpartyColumn")]
    pub counterparty_column: Option<String>,
    #[serde(rename = "counterpartyIbanColumn")]
    pub counterparty_iban_column: Option<String>,
    #[serde(rename = "counterpartyBankCodeColumn")]
    pub counterparty_bank_code_column: Option<String>,
    #[serde(rename = "counterpartyCountryColumn")]
    pub counterparty_country_column: Option<String>,
    #[serde(rename = "currencyColumn")]
    pub currency_column: Option<String>,
    /// `"auto"`, `","` or `"."`.
    #[serde(rename = "decimalSeparator")]
    pub decimal_separator: String,
}

/// A CSV layout the person confirmed once, recognised next month (mobile spec §8.6 rung 4; TS
/// `LearnedCsvFormat`). Stored in `app_config` by `csv_import::learned`; `signature` is the
/// layout's key (header cells, delimiter, column count), `headers` the cells it was learned
/// from. Encoding and header row are what the file had when it was saved, not part of the key.
/// Also the stored `app_config` shape: a new non-`Option` field needs `#[serde(default)]`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct LearnedCsvFormat {
    /// `learned:<uuid>`.
    pub id: String,
    pub name: String,
    pub signature: String,
    pub headers: Vec<String>,
    /// One character: `,` `;` or a tab.
    pub delimiter: String,
    pub encoding: String,
    /// 0-based line of the header row.
    #[serde(rename = "headerRow")]
    pub header_row: usize,
    pub mapping: LearnedCsvMapping,
    /// The account the layout was learned for, offered again on reuse.
    #[serde(rename = "accountId")]
    pub account_id: Option<String>,
    /// Unix seconds.
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    /// Unix seconds of the last successful import with this format.
    #[serde(rename = "lastUsedAt")]
    pub last_used_at: i64,
    /// The shipped preset whose headers this layout now matches, filled on every read (a preset
    /// always wins over a learned format) and stored as `null`.
    #[serde(rename = "shadowedByPresetId")]
    pub shadowed_by_preset_id: Option<String>,
}

/// What `save_learned_csv_format` takes (TS `InsertLearnedCsvFormat`); `validate()` is in
/// `csv_import::learned` beside the rules it applies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct InsertLearnedCsvFormat {
    pub name: String,
    pub headers: Vec<String>,
    pub delimiter: String,
    pub encoding: String,
    #[serde(rename = "headerRow")]
    pub header_row: usize,
    pub mapping: LearnedCsvMapping,
    #[serde(rename = "accountId")]
    pub account_id: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_deserializes_the_pre_v2_payload_with_defaults() {
        let json = r#"{
            "delimiter": ";", "skipRows": 0, "dateColumn": "Datum",
            "dateFormat": "%d.%m.%Y", "amountColumn": "Částka",
            "descriptionColumns": ["Popis"], "counterpartyColumn": null,
            "counterpartyIbanColumn": null, "currencyColumn": null
        }"#;
        let config: CsvImportConfig = serde_json::from_str(json).expect("old payload");
        assert!(config.skip_duplicates, "duplicates are skipped by default");
        assert!(config.import_anyway_lines.is_empty());
        assert!(config.header_row.is_none() && config.row_filter.is_none());
        assert_eq!(config.amount_column.as_deref(), Some("Částka"));
        assert!(config.validate().is_ok());
    }

    #[test]
    fn config_validation_uses_i18n_keys() {
        let mut config = CsvImportConfig {
            date_column: "Date".into(),
            amount_column: Some("Amount".into()),
            ..Default::default()
        };
        assert!(config.validate().is_ok());

        config.date_column = " ".into();
        assert!(matches!(
            config.validate(),
            Err(AppError::Validation(k)) if k == "validation.dateColumnRequired"
        ));

        config.date_column = "Date".into();
        config.amount_column = None;
        assert!(matches!(
            config.validate(),
            Err(AppError::Validation(k)) if k == "validation.amountColumnRequired"
        ));
        // Half a pair is not enough; the full pair is.
        config.debit_column = Some("Debit".into());
        assert!(config.validate().is_err());
        config.credit_column = Some("Credit".into());
        assert!(config.validate().is_ok());

        config.decimal_separator = Some(";".into());
        assert!(matches!(
            config.validate(),
            Err(AppError::Validation(k)) if k == "validation.csvDecimalSeparatorInvalid"
        ));
    }

    #[test]
    fn decimal_separator_parsing() {
        assert_eq!(parse_decimal_separator(None).unwrap(), None);
        assert_eq!(parse_decimal_separator(Some("")).unwrap(), None);
        assert_eq!(parse_decimal_separator(Some("auto")).unwrap(), None);
        assert_eq!(parse_decimal_separator(Some(",")).unwrap(), Some(','));
        assert_eq!(parse_decimal_separator(Some(" . ")).unwrap(), Some('.'));
        assert!(parse_decimal_separator(Some("x")).is_err());
    }

    #[test]
    fn row_status_serializes_lowercase() {
        let json = serde_json::to_string(&CsvRowStatus::Duplicate).unwrap();
        assert_eq!(json, "\"duplicate\"");
    }
}

/// Balance after a particular statement row, in that row's native currency.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct StatementBalance {
    pub amount: String,
    pub currency: String,
    #[serde(rename = "asOf")]
    pub as_of: i64,
    pub line: usize,
    #[serde(rename = "batchId")]
    pub batch_id: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CsvImportBatch {
    pub id: String,
    #[serde(rename = "bankAccountId")]
    pub bank_account_id: String,
    #[serde(rename = "fileName")]
    pub file_name: String,
    #[serde(rename = "importedCount")]
    pub imported_count: i64,
    #[serde(rename = "linkedCount")]
    pub linked_count: i64,
    #[serde(rename = "duplicateCount")]
    pub duplicate_count: i64,
    #[serde(rename = "errorCount")]
    pub error_count: i64,
    #[serde(rename = "promotedCount")]
    pub promoted_count: i64,
    #[serde(rename = "importedAt")]
    pub imported_at: i64,
    #[serde(rename = "dateRange")]
    pub date_range: Option<CsvDateRange>,
}
