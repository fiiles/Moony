import { recordCurrency } from '@shared/currencies';
import { compareConverted } from '@/utils/fx-totals';

/** How an account card's sub-line is made: the bank and the currency. */
export interface AccountSub {
  institution: string | null;
  currency: string;
  /** Entered by hand: no institution and no imported statement (the card says "ručně"). */
  manual: boolean;
}

/** The parts of an account's sub-line ("Fio · EUR"); the component words them. */
export function accountSub(
  account: { institution: { name: string } | null; currency: string },
  lastImport: number | null
): AccountSub {
  const institution = account.institution?.name || null;
  return {
    institution,
    currency: recordCurrency(account.currency),
    manual: institution === null && lastImport == null,
  };
}

/**
 * The account detail's change line: the 30-day net against the balance before it. `null` when there is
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
