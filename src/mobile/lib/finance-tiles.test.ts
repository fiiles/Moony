import { describe, expect, it } from 'vitest';
import { accountTile, policyAmount, sectionLayout, type AccountTileInput } from './finance-tiles';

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

describe('policyAmount', () => {
  const policy = {
    premiumNative: { amount: 79, currency: 'EUR' },
    yearlyNative: { amount: 948, currency: 'EUR' },
  };

  it('is the yearly premium in the policy currency', () => {
    expect(policyAmount(policy)).toEqual({
      amount: { amount: 948, currency: 'EUR' },
      perYear: true,
    });
  });

  it('is the one-off premium alone for a policy paid once', () => {
    expect(
      policyAmount({
        yearlyNative: { amount: 0, currency: 'EUR' },
        premiumNative: { amount: 500, currency: 'EUR' },
      })
    ).toEqual({ amount: { amount: 500, currency: 'EUR' }, perYear: false });
  });
});
