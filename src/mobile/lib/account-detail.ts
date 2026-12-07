/**
 * The account detail's own rules as pure functions (audit D10): what its sub-line names and when
 * its "Průměrně za měsíc" stat has enough to say. The screen words them.
 */

/** What the sub-line under the account's name names; `manual` adds "Vedeno ručně" before them. */
export interface AccountDetailSub {
  parts: string[];
  /** No bank and no imported statement: the account is kept by hand. */
  manual: boolean;
}

/**
 * The parts of the sub-line: the bank, the currency when it is not the main one (the main currency
 * goes without saying, as on the Finance rows), the account number. An account with no bank and
 * no statement is kept by hand, which the sub-line says first. An account that has statements but
 * nothing else to name keeps its currency, so the line is never empty.
 */
export function accountDetailSub(args: {
  institution: string | null | undefined;
  currency: string;
  identifier: string | null | undefined;
  mainCurrency: string;
  /** The account has an imported statement. */
  imported: boolean;
}): AccountDetailSub {
  const institution = args.institution?.trim() || null;
  const identifier = args.identifier?.trim() || null;
  const manual = institution === null && !args.imported;
  const parts = [
    institution,
    args.currency !== args.mainCurrency ? args.currency : null,
    identifier,
  ].filter((part): part is string => part !== null);
  if (parts.length === 0 && !manual) parts.push(args.currency);
  return { parts, manual };
}

/**
 * Whether the average monthly change is worth a stat: a year of records always is; counted from
 * the first record it needs two months at least, since one month's change is no average.
 */
export function hasMonthlyAverage(
  average: { months: number; sinceFirst: boolean } | null
): boolean {
  if (average === null) return false;
  return !average.sinceFirst || average.months >= 2;
}

/** Whether the account has payments: `unknown` until its complete history has loaded (or when it failed). */
export type TransactionState = 'unknown' | 'none' | 'some';

export function transactionState(args: { loaded: boolean; count: number }): TransactionState {
  if (!args.loaded) return 'unknown';
  return args.count > 0 ? 'some' : 'none';
}

/** The three ways to put data into an account. */
export type AccountAction = 'record' | 'import' | 'addTransaction';

export interface AccountActions {
  /** The dark button. */
  primary: AccountAction;
  /** Light buttons: one shares the primary's row, two sit in a row under a full-width primary. */
  secondary: readonly [AccountAction] | readonly [AccountAction, AccountAction];
  /** What `···` offers of the three, after "Upravit účet". */
  menu: readonly AccountAction[];
}

/**
 * The account detail's buttons under its hero (spec 2026-12-06 G, item 6, audit O4). An account
 * without payments is filled fastest by a statement, so "Importovat výpis" leads whatever the
 * account's kind, with "Změnit zůstatek" and "Přidat transakci" beside it and nothing in `···`. With
 * payments, or while that is not known yet, the buttons stay as they were (C14): "Změnit zůstatek"
 * leads; a hand-kept account adds its payments one by one, so "Přidat transakci" is beside it and
 * the import waits in `···`; an imported account keeps the import beside it.
 */
export function accountActions(args: {
  transactions: TransactionState;
  manual: boolean;
}): AccountActions {
  if (args.transactions === 'none') {
    return { primary: 'import', secondary: ['record', 'addTransaction'], menu: [] };
  }
  return args.manual
    ? { primary: 'record', secondary: ['addTransaction'], menu: ['import'] }
    : { primary: 'record', secondary: ['import'], menu: ['addTransaction'] };
}
