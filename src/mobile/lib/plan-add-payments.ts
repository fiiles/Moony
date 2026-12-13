import type { BankTransaction } from '@shared/schema';
import { signedTotals } from '@/utils/spending-plans';

type Money = Pick<BankTransaction, 'amount' | 'type' | 'currency'>;

/**
 * What the chosen payments add to a plan: one signed amount in the plan currency (a debit counts
 * minus, a credit plus, so incoming money lowers the plan's spend as it does in the plan), marked
 * approximate when a foreign payment was converted at today's rate. When a currency has no rate,
 * never 1:1: the totals per currency instead, as the desktop dialog shows them.
 */
export type SelectionTotal =
  | { kind: 'one'; amount: number; approx: boolean }
  | { kind: 'perCurrency'; totals: { currency: string; amount: number }[] };

export function selectionTotal(
  rows: readonly Money[],
  planCurrency: string,
  convert: (amount: number, from: string, to: string) => number | null
): SelectionTotal {
  const totals = signedTotals(rows);
  let amount = 0;
  let approx = false;
  for (const total of totals) {
    const converted = convert(total.amount, total.currency, planCurrency);
    if (converted === null) return { kind: 'perCurrency', totals };
    amount += converted;
    if (total.currency !== planCurrency) approx = true;
  }
  return { kind: 'one', amount, approx };
}

/**
 * "Vybrat vše" / "Odznačit vše" over the rows shown now: when every shown row is chosen they are
 * all let go, otherwise they are all chosen. Chosen rows the filter hides now stay chosen.
 */
export function toggleAll<T extends { id: string }>(
  chosen: ReadonlyMap<string, T>,
  shown: readonly T[]
): ReadonlyMap<string, T> {
  if (shown.length === 0) return chosen;
  const next = new Map(chosen);
  if (shown.every((row) => chosen.has(row.id))) {
    for (const row of shown) next.delete(row.id);
  } else {
    for (const row of shown) next.set(row.id, row);
  }
  return next;
}
