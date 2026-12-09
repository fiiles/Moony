import type { AccountType } from '@shared/schema';

/** From this many accounts Účty lists them as one-line rows (spec H1, open point 3). */
export const ROWS_FROM = 6;

/**
 * Účty: tiles while there are few accounts, one-line rows (name and number) from `ROWS_FROM` on.
 * Úvěry and Pojištění are always rows (audit 2026-12-09, step 1).
 */
export function sectionLayout(count: number): 'tiles' | 'rows' {
  return count >= ROWS_FROM ? 'rows' : 'tiles';
}

export interface AccountTileInput {
  accountType: AccountType | null | undefined;
  currency: string;
  mainCurrency: string;
  interestRate: string | null;
  /** This month's flow in the account's currency (`thisMonthFlow`); undefined while not read. */
  month: { income: number; expense: number } | undefined;
  /** The money in less the money out over the last 30 days, native; undefined while not read. */
  last30: number | undefined;
}

/** The one labelled figure under an account tile's balance. */
export type AccountTileFact =
  | { kind: 'month'; net: number }
  | { kind: 'rate'; rate: number }
  | { kind: 'last30'; net: number }
  | { kind: 'converted' }
  | null;

export interface AccountTile {
  /** A savings account's yearly rate in percent; `null` otherwise. */
  rate: number | null;
  /** In another currency than the main one: native number, the converted amount as its figure. */
  foreign: boolean;
  fact: AccountTileFact;
}

/**
 * An account's tile (owner's pick B, 8. 12.): an account in another currency names its balance in
 * the main currency, a savings account its rate (else its last 30 days), any other account what
 * this month brought in less what went out. Without the data the figure needs, the tile is the
 * name and the balance only.
 */
export function accountTile(input: AccountTileInput): AccountTile {
  const foreign = input.currency !== input.mainCurrency;
  const parsed = input.interestRate === null ? NaN : Number(input.interestRate);
  const rate =
    input.accountType === 'savings' && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  if (foreign) return { rate, foreign, fact: { kind: 'converted' } };
  if (input.accountType === 'savings') {
    if (rate !== null) return { rate, foreign, fact: { kind: 'rate', rate } };
    return {
      rate,
      foreign,
      fact: input.last30 === undefined ? null : { kind: 'last30', net: input.last30 },
    };
  }
  if (input.month && (input.month.income > 0 || input.month.expense > 0)) {
    return {
      rate,
      foreign,
      fact: { kind: 'month', net: input.month.income - input.month.expense },
    };
  }
  return { rate, foreign, fact: null };
}

export interface PolicyAmountInput {
  premiumNative: { amount: number; currency: string };
  yearlyNative: { amount: number; currency: string };
}

export interface PolicyAmount {
  /** The yearly premium, or the one-off premium of a policy paid once. */
  amount: { amount: number; currency: string };
  perYear: boolean;
}

/** The one number of a policy's row: its yearly premium ("… / rok"), else its one-off premium. */
export function policyAmount(input: PolicyAmountInput): PolicyAmount {
  const perYear = input.yearlyNative.amount > 0;
  return { amount: perYear ? input.yearlyNative : input.premiumNative, perYear };
}
