import { describe, expect, it } from 'vitest';
import {
  accountTile,
  loanRate,
  loanTile,
  policyTile,
  sectionLayout,
  type AccountTileInput,
} from './finance-tiles';

const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const base: AccountTileInput = {
  accountType: 'checking',
  currency: 'EUR',
  mainCurrency: 'EUR',
  interestRate: null,
  month: { income: 4195, expense: 344 },
  last30: 1200,
};

describe('sectionLayout', () => {
  it('turns a section into one-line rows from six items', () => {
    expect(sectionLayout(5)).toBe('tiles');
    expect(sectionLayout(6)).toBe('rows');
  });
});

describe('accountTile', () => {
  it("names this month's money in less out for a current account", () => {
    expect(accountTile(base)).toEqual({
      rate: null,
      foreign: false,
      fact: { kind: 'month', net: 4195 - 344 },
    });
    expect(accountTile({ ...base, month: { income: 0, expense: 900 } }).fact).toEqual({
      kind: 'month',
      net: -900,
    });
  });

  it('names nothing for a month without movements or not read yet', () => {
    expect(accountTile({ ...base, month: { income: 0, expense: 0 } }).fact).toBeNull();
    expect(accountTile({ ...base, month: undefined }).fact).toBeNull();
  });

  it('names a savings account its rate, else its last 30 days', () => {
    expect(accountTile({ ...base, accountType: 'savings', interestRate: '2.1' })).toEqual({
      rate: 2.1,
      foreign: false,
      fact: { kind: 'rate', rate: 2.1 },
    });
    expect(accountTile({ ...base, accountType: 'savings', interestRate: '0' })).toEqual({
      rate: null,
      foreign: false,
      fact: { kind: 'last30', net: 1200 },
    });
    expect(
      accountTile({ ...base, accountType: 'savings', interestRate: null, last30: undefined }).fact
    ).toBeNull();
  });

  it('names an account in another currency its balance in the main one', () => {
    expect(accountTile({ ...base, currency: 'USD' })).toEqual({
      rate: null,
      foreign: true,
      fact: { kind: 'converted' },
    });
    expect(
      accountTile({ ...base, currency: 'USD', accountType: 'savings', interestRate: '3' })
    ).toEqual({ rate: 3, foreign: true, fact: { kind: 'converted' } });
  });

  it("gives a card or investment account this month's flow too", () => {
    expect(accountTile({ ...base, accountType: 'credit_card' }).fact).toEqual({
      kind: 'month',
      net: 4195 - 344,
    });
  });
});

describe('loanTile', () => {
  const loan = {
    principal: 220000,
    repaidShare: 0.31,
    matured: false,
    payoffDay: at('2044-03-15'),
    endDate: at('2044-06-15'),
    next: { dueDay: at('2026-12-15'), payment: 7850 },
  };

  it('names the next payment and its amount', () => {
    expect(loanTile(loan)).toEqual({ kind: 'next', day: at('2026-12-15'), payment: 7850 });
  });

  it('falls back to the repaid share and the payoff year without a schedule', () => {
    const plain = { ...loan, next: null };
    expect(loanTile(plain)).toEqual({ kind: 'repaid', ratio: 0.31, endYear: 2044 });
    expect(loanTile({ ...plain, payoffDay: null, endDate: null })).toEqual({
      kind: 'repaid',
      ratio: 0.31,
      endYear: null,
    });
    expect(loanTile({ ...plain, payoffDay: null })).toMatchObject({ endYear: 2044 });
    expect(loanTile({ ...loan, next: { dueDay: at('2026-12-15'), payment: 0 } })).toMatchObject({
      kind: 'repaid',
    });
  });

  it('says a matured loan is repaid and names nothing without a principal or a schedule', () => {
    expect(loanTile({ ...loan, matured: true })).toEqual({ kind: 'matured' });
    expect(loanTile({ ...loan, matured: true, principal: 0 })).toEqual({ kind: 'matured' });
    expect(loanTile({ ...loan, next: null, principal: 0 })).toBeNull();
  });

  it('keeps the repaid share inside 0-100 % whatever the share says', () => {
    const plain = { ...loan, next: null };
    expect(loanTile({ ...plain, repaidShare: 1.2 })).toMatchObject({ ratio: 1 });
    expect(loanTile({ ...plain, repaidShare: -0.3 })).toMatchObject({ ratio: 0 });
    expect(loanTile({ ...plain, repaidShare: Number.NaN })).toMatchObject({ ratio: 0 });
  });
});

describe('loanRate', () => {
  it('reads the contract rate in percent', () => {
    expect(loanRate('2.9')).toBe(2.9);
    expect(loanRate('0')).toBe(0);
  });

  it('is nothing for a rate that is not a number, so no "NaN %" is said', () => {
    expect(loanRate('')).toBeNull();
    expect(loanRate('abc')).toBeNull();
    expect(loanRate(null)).toBeNull();
    expect(loanRate(undefined)).toBeNull();
  });
});

describe('policyTile', () => {
  const policy = {
    ended: false,
    premiumNative: { amount: 79, currency: 'EUR' },
    yearlyNative: { amount: 948, currency: 'EUR' },
    nextPayment: at('2027-01-01'),
    anniversary: at('2027-01-24'),
  };

  it('shows the yearly premium and the next payment with one premium', () => {
    expect(policyTile(policy)).toEqual({
      amount: { amount: 948, currency: 'EUR' },
      perYear: true,
      premium: { amount: 79, currency: 'EUR' },
      date: { kind: 'next', day: at('2027-01-01') },
    });
  });

  it('falls back to the anniversary, says an ended policy ended, and shows a one-off premium alone', () => {
    expect(policyTile({ ...policy, nextPayment: null }).date).toEqual({
      kind: 'anniversary',
      day: at('2027-01-24'),
    });
    expect(policyTile({ ...policy, ended: true }).date).toEqual({ kind: 'ended' });
    expect(
      policyTile({
        ...policy,
        yearlyNative: { amount: 0, currency: 'EUR' },
        premiumNative: { amount: 500, currency: 'EUR' },
      })
    ).toMatchObject({ amount: { amount: 500 }, perYear: false });
    expect(policyTile({ ...policy, nextPayment: null, anniversary: null }).date).toBeNull();
  });
});
