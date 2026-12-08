import type { AccountType } from '@shared/schema';
import { clamp01 } from '@/mobile/lib/clamp01';

/** From this many items a Finance section lists them as one-line rows (spec H1, open point 3). */
export const ROWS_FROM = 6;

/** Tiles for a short section, one-line rows (name and number) from `ROWS_FROM` on. */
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

export interface LoanTileInput {
  principal: number;
  /** `LoanRow.repaidShare`: 1 − outstanding ÷ principal; may fall outside 0–1 (overpaid, above principal). */
  repaidShare: number;
  matured: boolean;
  payoffDay: number | null;
  endDate: number | null;
  /** The next scheduled payment (`trajectory.upcoming[0]`), if the plan has one. */
  next: { dueDay: number; payment: number } | null;
}

export type LoanTileFact =
  | { kind: 'next'; day: number; payment: number }
  | { kind: 'repaid'; ratio: number; endYear: number | null }
  | { kind: 'matured' }
  | null;

/**
 * A loan's tile figure: the next payment and its amount; without a schedule how much is repaid
 * ("splaceno 31 % · do 2044", payoff else the contract's end); a matured loan says so.
 */
export function loanTile(input: LoanTileInput): LoanTileFact {
  if (input.matured) return { kind: 'matured' };
  if (input.next && input.next.payment > 0) {
    return { kind: 'next', day: input.next.dueDay, payment: input.next.payment };
  }
  if (input.principal <= 0) return null;
  const end = input.payoffDay ?? input.endDate;
  return {
    kind: 'repaid',
    ratio: clamp01(input.repaidShare),
    endYear: end === null ? null : new Date(end * 1000).getUTCFullYear(),
  };
}

/** A loan's contract rate in percent for the card's sub-line; `null` when it is not a number (nothing is said). */
export function loanRate(interestRate: string | null | undefined): number | null {
  if (interestRate == null || interestRate.trim() === '') return null;
  const rate = Number(interestRate);
  return Number.isFinite(rate) ? rate : null;
}

export interface PolicyTileInput {
  ended: boolean;
  premiumNative: { amount: number; currency: string };
  yearlyNative: { amount: number; currency: string };
  nextPayment: number | null;
  anniversary: number | null;
}

export interface PolicyTile {
  /** The yearly premium, or the one-off premium of a policy paid once. */
  amount: { amount: number; currency: string };
  perYear: boolean;
  /** One payment of the premium, named with the next payment. */
  premium: { amount: number; currency: string };
  /** The one date the tile names: the next payment, else the anniversary; an ended policy says so. */
  date: { kind: 'next' | 'anniversary'; day: number } | { kind: 'ended' } | null;
}

/** A policy's tile: the yearly premium as its number, the next payment (or the anniversary) as its figure. */
export function policyTile(input: PolicyTileInput): PolicyTile {
  const perYear = input.yearlyNative.amount > 0;
  return {
    amount: perYear ? input.yearlyNative : input.premiumNative,
    perYear,
    premium: input.premiumNative,
    date: input.ended
      ? { kind: 'ended' }
      : input.nextPayment !== null
        ? { kind: 'next', day: input.nextPayment }
        : input.anniversary !== null
          ? { kind: 'anniversary', day: input.anniversary }
          : null,
  };
}
