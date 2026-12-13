import { describe, expect, it } from 'vitest';
import type { BankTransaction } from '@shared/schema';
import { selectionTotal, toggleAll } from './plan-add-payments';

type Row = Pick<BankTransaction, 'id' | 'amount' | 'type' | 'currency'>;
const row = (id: string, amount: string, type: Row['type'], currency = 'CZK'): Row => ({
  id,
  amount,
  type,
  currency,
});
/** 25 CZK per EUR, nothing else known. */
const convert = (amount: number, from: string, to: string) => {
  if (from === to) return amount;
  if (from === 'EUR' && to === 'CZK') return amount * 25;
  if (from === 'CZK' && to === 'EUR') return amount / 25;
  return null;
};

describe('selectionTotal', () => {
  it('sums debits as negative and credits as positive in the plan currency', () => {
    const total = selectionTotal(
      [row('a', '1200', 'debit'), row('b', '-300', 'debit'), row('c', '500', 'credit')],
      'CZK',
      convert
    );
    expect(total).toEqual({ kind: 'one', amount: -1000, approx: false });
  });

  it('converts a foreign payment and marks the total as approximate', () => {
    const total = selectionTotal(
      [row('a', '1000', 'debit'), row('b', '20', 'debit', 'EUR')],
      'CZK',
      convert
    );
    expect(total).toEqual({ kind: 'one', amount: -1500, approx: true });
  });

  it('falls back to a total per currency when a rate is missing', () => {
    const total = selectionTotal(
      [row('a', '1000', 'debit'), row('b', '30', 'debit', 'USD'), row('c', '10', 'credit', 'USD')],
      'CZK',
      convert
    );
    expect(total).toEqual({
      kind: 'perCurrency',
      totals: [
        { currency: 'CZK', amount: -1000 },
        { currency: 'USD', amount: -20 },
      ],
    });
  });

  it('is zero for nothing selected', () => {
    expect(selectionTotal([], 'CZK', convert)).toEqual({ kind: 'one', amount: 0, approx: false });
  });
});

describe('toggleAll', () => {
  const a = row('a', '1', 'debit');
  const b = row('b', '2', 'debit');
  const c = row('c', '3', 'debit');

  it('adds every shown row when not all are chosen, keeping the hidden ones', () => {
    const chosen = new Map([['c', c]]);
    const next = toggleAll(chosen, [a, b]);
    expect([...next.keys()].sort()).toEqual(['a', 'b', 'c']);
  });

  it('removes only the shown rows when all of them are chosen', () => {
    const chosen = new Map([
      ['a', a],
      ['b', b],
      ['c', c],
    ]);
    const next = toggleAll(chosen, [a, b]);
    expect([...next.keys()]).toEqual(['c']);
  });

  it('leaves the selection alone for an empty list', () => {
    const chosen = new Map([['c', c]]);
    expect(toggleAll(chosen, [])).toBe(chosen);
  });
});
