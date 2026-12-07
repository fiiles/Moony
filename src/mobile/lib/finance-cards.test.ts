import { describe, expect, it } from 'vitest';
import {
  accountCard,
  loanCard,
  loanRate,
  policyCard,
  sectionLayout,
  needsBalanceLines,
  type AccountCardInput,
} from './finance-cards';

const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const line = [
  { t: at('2025-12-06'), value: 6400 },
  { t: at('2026-12-06'), value: 7900 },
];
const base: AccountCardInput = {
  accountType: 'checking',
  currency: 'EUR',
  mainCurrency: 'EUR',
  interestRate: null,
  month: { income: 4195, expense: 344 },
  balance: [],
};

describe('sectionLayout', () => {
  it('turns a section into one-line rows from six items', () => {
    expect(sectionLayout(5)).toBe('cards');
    expect(sectionLayout(6)).toBe('rows');
  });
});

describe('needsBalanceLines', () => {
  it('is for cards of a tracked accounts area only', () => {
    expect(needsBalanceLines(5, true)).toBe(true);
    expect(needsBalanceLines(6, true)).toBe(false);
    expect(needsBalanceLines(5, false)).toBe(false);
    expect(needsBalanceLines(0, true)).toBe(true);
  });
});

describe('accountCard', () => {
  it("gives a current account this month's in and out, scaled to the larger", () => {
    expect(accountCard(base).graphic).toEqual({
      kind: 'flow',
      income: 4195,
      expense: 344,
      incomeShare: 1,
      expenseShare: 344 / 4195,
    });
  });

  it('draws no bars for a month without movements or not read yet', () => {
    expect(accountCard({ ...base, month: { income: 0, expense: 0 } }).graphic).toEqual({
      kind: 'none',
    });
    expect(accountCard({ ...base, month: undefined }).graphic).toEqual({ kind: 'none' });
  });

  it('gives a savings account its year and its rate under the name', () => {
    const card = accountCard({
      ...base,
      accountType: 'savings',
      interestRate: '2.1',
      balance: line,
    });
    expect(card).toEqual({ graphic: { kind: 'spark', points: line }, rate: 2.1, foreign: false });
    expect(
      accountCard({ ...base, accountType: 'savings', interestRate: '0', balance: [line[0]] })
    ).toEqual({ graphic: { kind: 'none' }, rate: null, foreign: false });
  });

  it('shows an account in another currency without a graphic, marked foreign', () => {
    expect(accountCard({ ...base, currency: 'USD' })).toEqual({
      graphic: { kind: 'none' },
      rate: null,
      foreign: true,
    });
  });

  it('gives a card or investment account no graphic', () => {
    expect(accountCard({ ...base, accountType: 'credit_card' }).graphic).toEqual({ kind: 'none' });
  });
});

describe('loanCard', () => {
  const loan = {
    principal: 220000,
    repaidShare: 0.31,
    matured: false,
    payoffDay: at('2044-03-15'),
    endDate: at('2044-06-15'),
  };

  it('shows the repaid share and the payoff year', () => {
    expect(loanCard(loan)).toEqual({ kind: 'repaid', ratio: 0.31, endYear: 2044 });
    expect(loanCard({ ...loan, payoffDay: null, endDate: null })).toEqual({
      kind: 'repaid',
      ratio: 0.31,
      endYear: null,
    });
    expect(loanCard({ ...loan, payoffDay: null })).toMatchObject({ endYear: 2044 });
  });

  it('says a matured loan is repaid and draws nothing without a principal', () => {
    expect(loanCard({ ...loan, matured: true })).toEqual({ kind: 'matured' });
    expect(loanCard({ ...loan, principal: 0 })).toEqual({ kind: 'none' });
  });

  it('keeps the bar inside 0-100 % whatever the share says', () => {
    expect(loanCard({ ...loan, repaidShare: 1.2 })).toMatchObject({ ratio: 1 });
    expect(loanCard({ ...loan, repaidShare: -0.3 })).toMatchObject({ ratio: 0 });
    expect(loanCard({ ...loan, repaidShare: Number.NaN })).toMatchObject({ ratio: 0 });
  });

  it('a matured loan is matured even with no principal', () => {
    expect(loanCard({ ...loan, matured: true, principal: 0 })).toEqual({ kind: 'matured' });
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

describe('policyCard', () => {
  const policy = {
    ended: false,
    premiumNative: { amount: 79, currency: 'EUR' },
    yearlyNative: { amount: 948, currency: 'EUR' },
    nextPayment: at('2027-01-01'),
    anniversary: at('2027-01-24'),
  };

  it('shows the yearly premium and the next payment', () => {
    expect(policyCard(policy)).toEqual({
      amount: { amount: 948, currency: 'EUR' },
      perYear: true,
      date: { kind: 'next', day: at('2027-01-01') },
    });
  });

  it('falls back to the anniversary, says an ended policy ended, and shows a one-off premium alone', () => {
    expect(policyCard({ ...policy, nextPayment: null }).date).toEqual({
      kind: 'anniversary',
      day: at('2027-01-24'),
    });
    expect(policyCard({ ...policy, ended: true }).date).toEqual({ kind: 'ended' });
    expect(
      policyCard({
        ...policy,
        yearlyNative: { amount: 0, currency: 'EUR' },
        premiumNative: { amount: 500, currency: 'EUR' },
      })
    ).toMatchObject({ amount: { amount: 500 }, perYear: false });
    expect(policyCard({ ...policy, nextPayment: null, anniversary: null }).date).toBeNull();
  });
});
