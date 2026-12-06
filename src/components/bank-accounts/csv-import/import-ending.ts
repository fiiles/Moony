/**
 * The import's last step (spec 2026-12-06 C3 and C4), pure: what the one-line ending says, where
 * "Podívat se, kam šly peníze" leads, which balance options are offered and how they start, the
 * write the step sends when the person leaves it, and what is said about its outcome.
 */
import type {
  CsvImportResult,
  InsertStatementBalances,
  StatementBalancesOutcome,
} from '@shared/schema';
import type { BalanceChoice, StoredBalanceChoice } from '@/utils/import-balance-choice';

export interface ImportEnding {
  /** Something was written: imported rows or booked pending ones. */
  written: boolean;
  /** A day of the newest month of the imported period; null when nothing was written. */
  cashflowDay: number | null;
  uncategorized: number;
  categorized: number;
  /** Shown only when not zero. */
  duplicates: number;
  errors: number;
  promoted: number;
}

export function importEnding(result: CsvImportResult): ImportEnding {
  const written = result.importedCount + result.promotedCount > 0;
  return {
    written,
    cashflowDay: written && result.dateRange ? result.dateRange.to : null,
    uncategorized: result.uncategorizedCount,
    categorized: Math.max(0, result.importedCount - result.uncategorizedCount),
    duplicates: result.skippedDuplicates.length,
    errors: result.errorCount,
    promoted: result.promotedCount,
  };
}

/** One piece of the one-line ending; the caller turns each into its translated text. */
export type EndingPart =
  | { part: 'imported'; count: number }
  | { part: 'nothing' }
  | { part: 'clean' }
  | { part: 'duplicates'; count: number }
  | { part: 'errors'; count: number };

/**
 * The sentence of the ending in order (spec C3): what was imported ("nothing imported" when no row
 * was), then "clean" when no duplicate and no error, else the duplicates skipped and the errors,
 * each only when not zero — whatever was imported. Nothing to say gives `[]`.
 */
export function endingParts(
  result: Pick<CsvImportResult, 'importedCount' | 'skippedDuplicates' | 'errorCount'>
): EndingPart[] {
  const duplicates = result.skippedDuplicates.length;
  const errors = result.errorCount;
  if (result.importedCount === 0 && duplicates === 0 && errors === 0) return [];
  return [
    result.importedCount > 0
      ? { part: 'imported', count: result.importedCount }
      : { part: 'nothing' },
    ...(duplicates === 0 && errors === 0 ? [{ part: 'clean' as const }] : []),
    ...(duplicates > 0 ? [{ part: 'duplicates' as const, count: duplicates }] : []),
    ...(errors > 0 ? [{ part: 'errors' as const, count: errors }] : []),
  ];
}

export interface BalanceOffer {
  /** The statement states a closing balance in the account's currency. */
  closing: boolean;
  /** Its rows carried their balance too (only a CSV with a balance column today). */
  history: boolean;
}

export function balanceOffer(
  result: Pick<CsvImportResult, 'statementBalance' | 'rowBalanceDays'>,
  accountCurrency: string | null | undefined
): BalanceOffer {
  const statement = result.statementBalance;
  const closing =
    statement != null &&
    accountCurrency != null &&
    statement.currency.toUpperCase() === accountCurrency.toUpperCase();
  return { closing, history: closing && result.rowBalanceDays > 0 };
}

/**
 * The closing balance starts on (open point 2) unless this device last left it off; the history
 * starts off unless this device last left it on (owner decision 5). An option not offered is off,
 * and the history needs the closing balance.
 */
export function initialBalanceChoice(
  offer: BalanceOffer,
  stored: StoredBalanceChoice
): BalanceChoice {
  const closing = offer.closing && (stored.closing ?? true);
  return { closing, history: offer.history && closing && (stored.history ?? false) };
}

/** The first checkbox; off, it takes the second with it. */
export function withClosing(choice: BalanceChoice, on: boolean): BalanceChoice {
  return { closing: on, history: on ? choice.history : false };
}

export function statementBalancesInput(
  result: CsvImportResult,
  accountBalanceAsOf: number | null,
  offer: BalanceOffer,
  choice: BalanceChoice
): InsertStatementBalances | null {
  const statement = result.statementBalance;
  if (!statement || !offer.closing || !choice.closing) return null;
  return {
    batchId: statement.batchId,
    closing: {
      amount: statement.amount,
      currency: statement.currency,
      asOf: statement.asOf,
      confirmUnknownAsOf: accountBalanceAsOf == null,
    },
    history: offer.history && choice.history,
  };
}

/** Whether the statement balance becomes the account's current one or goes into its history. */
export function closingEffect(
  statementAsOf: number,
  accountBalanceAsOf: number | null
): 'current' | 'history' {
  return accountBalanceAsOf != null && statementAsOf < accountBalanceAsOf ? 'history' : 'current';
}

/** What the device remembers: only the checkboxes that were shown. */
export function choiceToRemember(
  offer: BalanceOffer,
  choice: BalanceChoice
): Partial<BalanceChoice> {
  return {
    ...(offer.closing && { closing: choice.closing }),
    ...(offer.history && { history: choice.history }),
  };
}

/** One sentence of what a balance write did; the caller turns each into its translated text. */
export type OutcomePart =
  { part: 'written'; count: number } | { part: 'closingKept' } | { part: 'leftOut'; count: number };

/**
 * What to tell the person after the write, in order: how many days were written; that the
 * hand-entered balance of the statement's own day stayed; how many other days were left out
 * (hand-entered or not provable from the statement, one count). Nothing to say gives `[]`.
 */
export function balanceOutcomeParts(
  outcome: Pick<
    StatementBalancesOutcome,
    'written' | 'keptManual' | 'closingKept' | 'skippedUnproven'
  >
): OutcomePart[] {
  // `keptManual` includes the closing day when its hand-entered balance held it.
  const leftOut =
    Math.max(0, outcome.keptManual - (outcome.closingKept ? 1 : 0)) + outcome.skippedUnproven;
  return [
    ...(outcome.written > 0 ? [{ part: 'written' as const, count: outcome.written }] : []),
    ...(outcome.closingKept ? [{ part: 'closingKept' as const }] : []),
    ...(leftOut > 0 ? [{ part: 'leftOut' as const, count: leftOut }] : []),
  ];
}
