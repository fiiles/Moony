import { describe, expect, it } from 'vitest';
import { accountSub, cashChange, financeEmptyKind, sortAccounts } from './finance-rows';
const DAY = 86_400;
const TODAY = Date.UTC(2026, 9, 16) / 1000;

describe('accountSub', () => {
  const fio = { institution: { name: 'Fio' }, currency: 'CZK' };
  it('names the bank and the currency', () => {
    expect(accountSub(fio, TODAY - 6 * DAY)).toEqual({
      institution: 'Fio',
      currency: 'CZK',
      manual: false,
    });
  });
  it('falls back to no institution and the default currency', () => {
    expect(accountSub({ institution: null, currency: 'CZK' }, null)).toEqual({
      institution: null,
      currency: 'CZK',
      manual: true,
    });
    expect(accountSub({ institution: null, currency: '' }, null).currency).not.toBe('');
  });
  it('is manual only without an institution and without an import', () => {
    const none = { institution: null, currency: 'CZK' };
    expect(accountSub(none, null).manual).toBe(true);
    // Imported statements make it a bank account in all but name
    expect(accountSub(none, TODAY - 9 * DAY).manual).toBe(false);
    expect(accountSub(fio, null).manual).toBe(false);
    expect(accountSub(fio, TODAY - 9 * DAY).manual).toBe(false);
  });
});

describe('cashChange', () => {
  it('relates the 30-day net to the balance before it', () => {
    expect(cashChange(214_380, 12_400)).toEqual({ delta: 12_400, ratio: 12_400 / 201_980 });
  });
  it('is null when there is no base', () => {
    expect(cashChange(0, 0)).toBeNull();
    expect(cashChange(500, 500)).toBeNull();
  });
  it('is null when nothing moved', () => {
    expect(cashChange(500, 0)).toBeNull();
  });
  it('relates a drop to the balance before it', () => {
    expect(cashChange(100, -50)).toEqual({ delta: -50, ratio: -50 / 150 });
  });
});

describe('sortAccounts', () => {
  const a = { id: 'a', name: 'Běžný', currency: 'CZK', balance: '100' };
  const b = { id: 'b', name: 'Alfa', currency: 'EUR', balance: '10' };
  const convert = (amount: number, currency: string) => (currency === 'EUR' ? amount * 25 : amount);
  const activity = (id: string) =>
    id === 'a' ? { net: -5, lastDay: TODAY } : { net: 40, lastDay: TODAY - DAY };
  it('sorts by converted balance descending, name ascending, change and last movement descending', () => {
    expect(sortAccounts([a, b], 'balance', { convert, activity }).map((x) => x.id)).toEqual([
      'b',
      'a',
    ]);
    expect(sortAccounts([a, b], 'name', { convert, activity }).map((x) => x.id)).toEqual([
      'b',
      'a',
    ]);
    expect(sortAccounts([a, b], 'change', { convert, activity }).map((x) => x.id)).toEqual([
      'b',
      'a',
    ]);
    expect(sortAccounts([a, b], 'last', { convert, activity }).map((x) => x.id)).toEqual([
      'a',
      'b',
    ]);
  });
  it('puts an account without a rate last', () => {
    const noRate = (amount: number, currency: string) => (currency === 'EUR' ? null : amount);
    expect(sortAccounts([b, a], 'balance', { convert: noRate, activity }).map((x) => x.id)).toEqual(
      ['a', 'b']
    );
  });
});

describe('financeEmptyKind', () => {
  it('names the empty state: normal, area off with a plus, area off with nothing to add', () => {
    expect(financeEmptyKind({ accounts: true, loans: false, insurance: false })).toBe('normal');
    expect(financeEmptyKind({ accounts: false, loans: true, insurance: false })).toBe('areaOff');
    expect(financeEmptyKind({ accounts: false, loans: false, insurance: true })).toBe('areaOff');
    expect(financeEmptyKind({ accounts: false, loans: false, insurance: false })).toBe(
      'nothingToAdd'
    );
  });
});
