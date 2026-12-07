import { describe, expect, it } from 'vitest';
import {
  accountActions,
  accountDetailSub,
  hasMonthlyAverage,
  transactionState,
  type AccountAction,
  type TransactionState,
} from './account-detail';

const base = {
  institution: null as string | null,
  currency: 'CZK',
  identifier: null as string | null,
  mainCurrency: 'CZK',
  imported: false,
};

describe('accountDetailSub', () => {
  it('names the bank and the number, without the main currency', () => {
    expect(
      accountDetailSub({
        ...base,
        institution: 'Fio',
        identifier: '2100123456/2010',
        imported: true,
      })
    ).toEqual({ parts: ['Fio', '2100123456/2010'], manual: false });
  });

  it('keeps a currency that is not the main one', () => {
    expect(accountDetailSub({ ...base, institution: 'Wise', currency: 'EUR' })).toEqual({
      parts: ['Wise', 'EUR'],
      manual: false,
    });
  });

  it('calls an account with no bank and no statement kept by hand, the currency only when foreign', () => {
    expect(accountDetailSub(base)).toEqual({ parts: [], manual: true });
    expect(accountDetailSub({ ...base, currency: 'USD' })).toEqual({
      parts: ['USD'],
      manual: true,
    });
  });

  it('an imported account with nothing else to name still says its currency', () => {
    expect(accountDetailSub({ ...base, imported: true })).toEqual({
      parts: ['CZK'],
      manual: false,
    });
  });

  it('ignores blank names and numbers', () => {
    expect(accountDetailSub({ ...base, institution: '  ', identifier: '' })).toEqual({
      parts: [],
      manual: true,
    });
  });
});

describe('hasMonthlyAverage', () => {
  it('needs two months of records when it counts from the first one', () => {
    expect(hasMonthlyAverage(null)).toBe(false);
    expect(hasMonthlyAverage({ months: 1, sinceFirst: true })).toBe(false);
    expect(hasMonthlyAverage({ months: 2, sinceFirst: true })).toBe(true);
  });

  it('a year of records always has one', () => {
    expect(hasMonthlyAverage({ months: 12, sinceFirst: false })).toBe(true);
  });
});

describe('transactionState', () => {
  it('is unknown until the history has loaded (or when it failed)', () => {
    expect(transactionState({ loaded: false, count: 0 })).toBe('unknown');
  });

  it('is none for a loaded empty history and some otherwise', () => {
    expect(transactionState({ loaded: true, count: 0 })).toBe('none');
    expect(transactionState({ loaded: true, count: 3 })).toBe('some');
  });
});

describe('accountActions', () => {
  it('leads with the import on an account without transactions, whatever its kind', () => {
    const empty = { primary: 'import', secondary: ['record', 'addTransaction'], menu: [] };
    expect(accountActions({ transactions: 'none', manual: true })).toEqual(empty);
    expect(accountActions({ transactions: 'none', manual: false })).toEqual(empty);
  });

  it('keeps a hand-kept account with payments as it is: new payment beside, import in ···', () => {
    expect(accountActions({ transactions: 'some', manual: true })).toEqual({
      primary: 'record',
      secondary: ['addTransaction'],
      menu: ['import'],
    });
  });

  it('keeps an imported account as it is: import beside, new payment in ···', () => {
    expect(accountActions({ transactions: 'some', manual: false })).toEqual({
      primary: 'record',
      secondary: ['import'],
      menu: ['addTransaction'],
    });
  });

  it("shows today's buttons while it is not known whether there are payments", () => {
    expect(accountActions({ transactions: 'unknown', manual: true })).toEqual(
      accountActions({ transactions: 'some', manual: true })
    );
    expect(accountActions({ transactions: 'unknown', manual: false })).toEqual(
      accountActions({ transactions: 'some', manual: false })
    );
  });

  it('offers each action exactly once, on a button or in ···', () => {
    const states: TransactionState[] = ['unknown', 'none', 'some'];
    for (const transactions of states) {
      for (const manual of [true, false]) {
        const { primary, secondary, menu } = accountActions({ transactions, manual });
        const offered: AccountAction[] = [primary, ...secondary, ...menu];
        expect([...offered].sort()).toEqual(['addTransaction', 'import', 'record']);
      }
    }
  });
});
