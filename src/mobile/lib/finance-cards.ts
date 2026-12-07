import type { AccountType } from '@shared/schema';
import type { LinePoint } from '@/components/charts/MoonyLineChart';
import { clamp01 } from '@/mobile/lib/clamp01';

/** From this many items a Finance section lists them as one-line rows (spec H1, open point 3). */
export const ROWS_FROM = 6;

/** Cards for a short section, one-line rows (name and number) from `ROWS_FROM` on. */
export function sectionLayout(count: number): 'cards' | 'rows' {
  return count >= ROWS_FROM ? 'rows' : 'cards';
}

/**
 * Whether the accounts section draws balance lines at all: only its cards do (not the one-line
 * rows from `ROWS_FROM` accounts on), and only while the accounts area is tracked. The records the
 * lines are drawn from are read only then.
 */
export function needsBalanceLines(accountCount: number, accountsOn: boolean): boolean {
  return accountsOn && sectionLayout(accountCount) === 'cards';
}

export type AccountGraphic =
  | { kind: 'flow'; income: number; expense: number; incomeShare: number; expenseShare: number }
  | { kind: 'spark'; points: LinePoint[] }
  | { kind: 'none' };

export interface AccountCardInput {
  accountType: AccountType | null | undefined;
  currency: string;
  mainCurrency: string;
  interestRate: string | null;
  /** This month's flow in the account's currency (`thisMonthFlow`); undefined while not read. */
  month: { income: number; expense: number } | undefined;
  /** The account's balance line of the last year (`balanceLine`); empty when not read. */
  balance: readonly LinePoint[];
}

export interface AccountCard {
  graphic: AccountGraphic;
  /** A savings account's yearly rate in percent, said under the name; `null` otherwise. */
  rate: number | null;
  /** In another currency than the main one: native number, "≈" under it, no graphic. */
  foreign: boolean;
}

/**
 * An account's card (spec H1 table): a current account shows this month's money in and out as two
 * bars scaled to the larger, a savings account its balance over the last year and its rate, an
 * account in another currency its own amount with "≈" under it and no graphic. Anything without the
 * data its graphic needs shows its name and number only.
 */
export function accountCard(input: AccountCardInput): AccountCard {
  const foreign = input.currency !== input.mainCurrency;
  const parsed = input.interestRate === null ? NaN : Number(input.interestRate);
  const rate =
    input.accountType === 'savings' && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  const none: AccountGraphic = { kind: 'none' };
  if (foreign) return { graphic: none, rate, foreign };
  if (input.accountType === 'savings') {
    return {
      graphic: input.balance.length >= 2 ? { kind: 'spark', points: [...input.balance] } : none,
      rate,
      foreign,
    };
  }
  if (input.accountType === 'checking' && input.month) {
    const { income, expense } = input.month;
    const top = Math.max(income, expense);
    if (top > 0) {
      return {
        graphic: {
          kind: 'flow',
          income,
          expense,
          incomeShare: income / top,
          expenseShare: expense / top,
        },
        rate,
        foreign,
      };
    }
  }
  return { graphic: none, rate, foreign };
}

export interface LoanCardInput {
  principal: number;
  /** `LoanRow.repaidShare`: 1 − outstanding ÷ principal; may fall outside 0–1 (overpaid, above principal). */
  repaidShare: number;
  matured: boolean;
  payoffDay: number | null;
  endDate: number | null;
}

export type LoanCard =
  | { kind: 'repaid'; ratio: number; endYear: number | null }
  | { kind: 'matured' }
  | { kind: 'none' };

/** A loan's card: a bar of how much is repaid and "splaceno 31 % · do 2044" (payoff, else the contract's end). */
export function loanCard(input: LoanCardInput): LoanCard {
  if (input.matured) return { kind: 'matured' };
  if (input.principal <= 0) return { kind: 'none' };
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

export interface PolicyCardInput {
  ended: boolean;
  premiumNative: { amount: number; currency: string };
  yearlyNative: { amount: number; currency: string };
  nextPayment: number | null;
  anniversary: number | null;
}

export interface PolicyCard {
  /** The yearly premium, or the one-off premium of a policy paid once. */
  amount: { amount: number; currency: string };
  perYear: boolean;
  /** The one date the card names: the next payment, else the anniversary; an ended policy says so. */
  date: { kind: 'next' | 'anniversary'; day: number } | { kind: 'ended' } | null;
}

/** A policy's card: the yearly premium as its number and one next date as its caption (spec H1). */
export function policyCard(input: PolicyCardInput): PolicyCard {
  const perYear = input.yearlyNative.amount > 0;
  return {
    amount: perYear ? input.yearlyNative : input.premiumNative,
    perYear,
    date: input.ended
      ? { kind: 'ended' }
      : input.nextPayment !== null
        ? { kind: 'next', day: input.nextPayment }
        : input.anniversary !== null
          ? { kind: 'anniversary', day: input.anniversary }
          : null,
  };
}
