/**
 * The import's last step (spec 2026-12-06 C3 and C4), pure: what the one-line ending says, where
 * "Podívat se, kam šly peníze" leads, which balance options are offered and how they start, the
 * write the step sends when the person leaves it, and what is said about its outcome.
 */
import type { TFunction } from 'i18next';
import type {
  BankAccount,
  BankBalanceRecord,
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
  | { part: 'promoted'; count: number }
  | { part: 'nothing' }
  | { part: 'clean' }
  | { part: 'duplicates'; count: number }
  | { part: 'errors'; count: number };

/**
 * The ending in order (spec C3), the same on both platforms: what was written (the rows imported,
 * the pending payments booked; "nothing imported" when neither), then "clean" when something was
 * written without a duplicate or an error, else the duplicates skipped and the errors, each only
 * when not zero. Never empty.
 */
export function endingParts(
  result: Pick<
    CsvImportResult,
    'importedCount' | 'promotedCount' | 'skippedDuplicates' | 'errorCount'
  >
): EndingPart[] {
  const duplicates = result.skippedDuplicates.length;
  const errors = result.errorCount;
  const written: EndingPart[] = [
    ...(result.importedCount > 0
      ? [{ part: 'imported' as const, count: result.importedCount }]
      : []),
    ...(result.promotedCount > 0
      ? [{ part: 'promoted' as const, count: result.promotedCount }]
      : []),
  ];
  return [
    ...(written.length > 0 ? written : [{ part: 'nothing' as const }]),
    ...(written.length > 0 && duplicates === 0 && errors === 0 ? [{ part: 'clean' as const }] : []),
    ...(duplicates > 0 ? [{ part: 'duplicates' as const, count: duplicates }] : []),
    ...(errors > 0 ? [{ part: 'errors' as const, count: errors }] : []),
  ];
}

/** The parts are a "·" list, so no part carries its own sentence punctuation in any locale. */
export const ENDING_SEPARATOR = ' · ';

/** One part's text (`bank_accounts` namespace). */
export function endingPartText(part: EndingPart, t: TFunction): string {
  switch (part.part) {
    case 'imported':
      return t('csvImport.ending.imported', { count: part.count });
    case 'promoted':
      return t('csvImport.ending.promoted', { count: part.count });
    case 'nothing':
      return t('csvImport.done.nothing');
    case 'clean':
      return t('csvImport.ending.clean');
    case 'duplicates':
      return t('csvImport.ending.duplicates', { count: part.count });
    case 'errors':
      return t('csvImport.ending.errors', { count: part.count });
  }
}

/** The phone sheet's line under its title: the rows and their period, only when rows came in. */
export function doneSummary(
  result: Pick<CsvImportResult, 'importedCount' | 'dateRange'>
): { count: number; from: number; to: number } | null {
  if (result.importedCount === 0 || !result.dateRange) return null;
  return { count: result.importedCount, from: result.dateRange.from, to: result.dateRange.to };
}

export interface BalanceOffer {
  /** The statement states a closing balance in the account's currency. */
  closing: boolean;
  /** Its rows carried their balance too (only a CSV with a balance column today). */
  history: boolean;
}

/**
 * The closing balance is offered when it is in the account's currency and not dated after UTC
 * today (`utcToday`, a UTC day start; a later day is refused by the write); the history only with
 * it, and only when the rows carried their balance.
 */
export function balanceOffer(
  result: Pick<CsvImportResult, 'statementBalance' | 'rowBalanceDays'>,
  accountCurrency: string | null | undefined,
  utcToday: number
): BalanceOffer {
  const statement = result.statementBalance;
  const closing =
    statement != null &&
    accountCurrency != null &&
    statement.currency.toUpperCase() === accountCurrency.toUpperCase() &&
    statement.asOf <= utcToday;
  return { closing, history: closing && result.rowBalanceDays > 0 };
}

/** The account's balance as the dialog reads it. */
export type AccountBalance = Pick<BankAccount, 'balance' | 'balanceAsOf'>;

/** A nonzero balance typed without a date: a first dated record replaces it. */
export function hasUndatedBalance(account: AccountBalance | null | undefined): boolean {
  if (!account || account.balanceAsOf != null) return false;
  return Number(account.balance) !== 0;
}

/**
 * The closing balance starts on (open point 2) unless this device last left it off, and always
 * off over an undated nonzero balance (turning it on is the confirmation that replaces it); the
 * history starts off unless this device last left it on (owner decision 5). An option not offered
 * is off, and the history needs the closing balance.
 */
export function initialBalanceChoice(
  offer: BalanceOffer,
  stored: StoredBalanceChoice,
  account: AccountBalance | null | undefined
): BalanceChoice {
  const closing = offer.closing && !hasUndatedBalance(account) && (stored.closing ?? true);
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

/**
 * What writing the statement balance would do, for the hint under its checkbox: `kept` when a
 * hand-entered record holds its day (the write keeps it), `replacesUndated` when it would replace
 * a balance typed without a date, `history` when a newer dated balance stays current, else
 * `current`.
 */
export type ClosingEffect = 'kept' | 'replacesUndated' | 'history' | 'current';

export function closingEffect(
  statementAsOf: number,
  account: AccountBalance | null | undefined,
  records: readonly Pick<BankBalanceRecord, 'asOf' | 'source'>[] | undefined
): ClosingEffect {
  if (records?.some((r) => r.asOf === statementAsOf && r.source !== 'statement')) return 'kept';
  if (hasUndatedBalance(account)) return 'replacesUndated';
  const asOf = account?.balanceAsOf ?? null;
  return asOf != null && statementAsOf < asOf ? 'history' : 'current';
}

/**
 * What the device remembers: only the checkboxes that were shown, and nothing when the closing
 * started off over an undated balance (`closingForcedOff`) and the person did not touch the boxes:
 * that start is not their choice.
 */
export function choiceToRemember(
  offer: BalanceOffer,
  choice: BalanceChoice,
  start: { closingForcedOff: boolean; picked: boolean } = {
    closingForcedOff: false,
    picked: false,
  }
): Partial<BalanceChoice> {
  if (start.closingForcedOff && !start.picked) return {};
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
