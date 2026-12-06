import { recordCurrency } from '@shared/currencies';
import { compareConverted } from '@/utils/fx-totals';
import { daysBetween } from '@/utils/milestones';
import { STALE_BALANCE_DAYS } from './upkeep';

/** A statement or balance older than this many days is called stale (the Údržba card's threshold). */
export const STALE_DAYS = STALE_BALANCE_DAYS;

/** How an account row's sub-line is made: the bank, the currency and the date it stands on. */
export interface AccountSub {
  institution: string | null;
  currency: string;
  /**
   * The newer of the newest imported statement and the date of the balance, with which of the two it
   * is (a tie is the statement); `null` for a new, empty account.
   */
  stamp: { kind: 'statement' | 'balance'; day: number } | null;
  /** Entered by hand: no institution and no imported statement (the row says "ručně"). */
  manual: boolean;
}

/** The parts of an account row's sub-line ("Fio · CZK · výpis 10. 10."); the component words them. */
export function accountSub(
  account: {
    institution: { name: string } | null;
    currency: string;
    balanceAsOf: number | null;
  },
  lastImport: number | null
): AccountSub {
  // The date the account stands on is the newer one: a balance recorded on the phone after the last
  // statement makes the row fresh again, as Údržba (which goes by the balance date) already says.
  // Days compare, not instants: an import at noon and a balance of that day are a tie.
  const stamp: AccountSub['stamp'] =
    lastImport != null &&
    (account.balanceAsOf == null || daysBetween(account.balanceAsOf, lastImport) >= 0)
      ? { kind: 'statement', day: lastImport }
      : account.balanceAsOf != null
        ? { kind: 'balance', day: account.balanceAsOf }
        : null;
  const institution = account.institution?.name || null;
  return {
    institution,
    currency: recordCurrency(account.currency),
    stamp,
    manual: institution === null && lastImport == null,
  };
}

/** What stands under an account's balance on the right (prototype frame 03). */
export type AccountTrail =
  | { kind: 'change'; net: number }
  | { kind: 'converted' }
  | { kind: 'stale'; what: 'statement' | 'balance'; days: number }
  | { kind: 'none' };

/**
 * The trailing sub of an account row, by precedence: the main-currency equivalent of a balance in
 * another currency (the "≈" line of README §13, worded by `useApprox`; an empty account has none),
 * else the 30-day change when the account moved, else how old a stale statement or balance is,
 * else nothing.
 */
export function accountTrail(args: {
  currency: string;
  mainCurrency: string;
  last30: { net: number; count: number } | undefined;
  stamp: AccountSub['stamp'];
  todayDay: number;
  /** The account's balance in its own currency. */
  balance: number;
}): AccountTrail {
  const { currency, mainCurrency, last30, stamp, todayDay, balance } = args;
  if (currency !== mainCurrency && balance !== 0) return { kind: 'converted' };
  if (last30 && last30.count > 0) return { kind: 'change', net: last30.net };
  if (stamp) {
    const days = daysBetween(stamp.day, todayDay);
    if (days > STALE_DAYS) return { kind: 'stale', what: stamp.kind, days };
  }
  return { kind: 'none' };
}

/**
 * The hero's change line: the 30-day net against the balance before it. `null` when there is
 * nothing to show — no movement, or no balance before it to relate it to.
 */
export function cashChange(
  balance: number,
  net30: number
): { delta: number; ratio: number } | null {
  const before = balance - net30;
  if (net30 === 0 || before <= 0) return null;
  return { delta: net30, ratio: net30 / before };
}

export type AccountSort = 'balance' | 'name' | 'change' | 'last';

/**
 * Accounts in the order the `···` menu picked: balance, 30-day change and last movement largest
 * first, name A to Z. Balances and changes compare in the main currency; an account whose
 * currency has no rate (`null`) sorts after every other. Ties keep their order.
 */
export function sortAccounts<
  T extends { id: string; name: string; currency: string; balance: string },
>(
  accounts: readonly T[],
  sort: AccountSort,
  ctx: {
    convert: (amount: number, currency: string) => number | null;
    activity: (id: string) => { net: number; lastDay: number | null } | undefined;
  }
): T[] {
  const balance = (a: T) =>
    ctx.convert(parseFloat(a.balance || '0') || 0, recordCurrency(a.currency));
  const change = (a: T) => ctx.convert(ctx.activity(a.id)?.net ?? 0, recordCurrency(a.currency));
  const lastDay = (a: T) => ctx.activity(a.id)?.lastDay ?? 0;
  const compare = (a: T, b: T): number => {
    switch (sort) {
      case 'name':
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      case 'balance':
        return compareConverted(balance(b), balance(a));
      case 'change':
        return compareConverted(change(b), change(a));
      case 'last':
        return lastDay(b) - lastDay(a);
    }
  };
  return [...accounts].sort(compare);
}

/**
 * Which empty Finance to show: the usual invitation to add an account; with "Účty a cashflow" off
 * but loans or insurance tracked, a note pointing at the plus; with nothing left to add, a note
 * saying where the tracked things are.
 */
export type FinanceEmptyKind = 'normal' | 'areaOff' | 'nothingToAdd';

export function financeEmptyKind(shown: {
  accounts: boolean;
  loans: boolean;
  insurance: boolean;
}): FinanceEmptyKind {
  if (shown.accounts) return 'normal';
  return shown.loans || shown.insurance ? 'areaOff' : 'nothingToAdd';
}
