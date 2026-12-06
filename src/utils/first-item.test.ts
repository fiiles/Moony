import { describe, expect, it } from 'vitest';
import { utcDayStart } from '@/utils/period';
import { ALL_AREAS } from '@/utils/tracked-areas';
import {
  firstItemKinds,
  firstItemPayload,
  firstItemPreview,
  validateFirstItem,
  type FirstItemDraft,
} from './first-item';

const today = utcDayStart('2026-12-06');
const account: FirstItemDraft = {
  kind: 'account',
  name: ' Běžný účet ',
  balance: '1200.50',
  currency: 'CZK',
};
const stock: FirstItemDraft = {
  kind: 'investment',
  ticker: 'VWCE.DE',
  companyName: 'Vanguard FTSE All-World',
  quantity: '10',
  price: '131.4',
  currency: 'EUR',
  date: '2026-11-02',
};
const flat: FirstItemDraft = {
  kind: 'property',
  name: 'Byt Vinohrady',
  value: '6500000',
  currency: 'CZK',
};
const mortgage: FirstItemDraft = {
  kind: 'loan',
  name: 'Hypotéka',
  outstanding: '2400000',
  payment: '14800',
  currency: 'CZK',
};

describe('firstItemKinds', () => {
  it('offers only kinds of the chosen areas, in a fixed order', () => {
    expect(firstItemKinds(ALL_AREAS)).toEqual(['account', 'investment', 'property', 'loan']);
    expect(firstItemKinds({ ...ALL_AREAS, accounts: false, realEstate: false })).toEqual([
      'investment',
      'loan',
    ]);
  });
});

describe('validateFirstItem', () => {
  it('accepts complete drafts', () => {
    for (const draft of [account, stock, flat, mortgage])
      expect(validateFirstItem(draft, '2026-12-06')).toEqual({});
  });
  it('accepts an account without a balance', () => {
    expect(validateFirstItem({ ...account, balance: '' }, '2026-12-06')).toEqual({});
  });
  it('names the field and the backend key of what is missing', () => {
    expect(validateFirstItem({ ...account, name: ' ', balance: 'abc' }, '2026-12-06')).toEqual({
      name: 'validation.nameRequired',
      balance: 'validation.invalidAmount',
    });
    expect(
      validateFirstItem({ ...stock, ticker: '', quantity: '0', price: '', date: '' }, '2026-12-06')
    ).toEqual({
      ticker: 'validation.tickerRequired',
      quantity: 'validation.quantityPositive',
      price: 'validation.pricePositive',
      date: 'validation.dateRequired',
    });
    expect(validateFirstItem({ ...flat, value: '' }, '2026-12-06')).toEqual({
      value: 'validation.amountRequired',
    });
    expect(
      validateFirstItem({ ...mortgage, outstanding: '-5', payment: 'x' }, '2026-12-06')
    ).toEqual({
      outstanding: 'validation.principalPositive',
      payment: 'validation.monthlyPaymentPositive',
    });
  });
  it('refuses a purchase date after today', () => {
    expect(validateFirstItem({ ...stock, date: '2026-12-07' }, '2026-12-06')).toEqual({
      date: 'validation.purchaseDateInFuture',
    });
  });
});

describe('firstItemPayload (as the item dialog sends it)', () => {
  it('opens an account with today as the balance day', () => {
    expect(firstItemPayload(account, today)).toEqual({
      kind: 'account',
      data: {
        name: 'Běžný účet',
        accountType: 'checking',
        currency: 'CZK',
        balance: '1200.50',
        balanceAsOf: today,
      },
    });
    expect(firstItemPayload({ ...account, balance: '' }, today)).toEqual({
      kind: 'account',
      data: {
        name: 'Běžný účet',
        accountType: 'checking',
        currency: 'CZK',
      },
    });
  });
  it('buys the position on its purchase day', () => {
    expect(firstItemPayload(stock, today)).toEqual({
      kind: 'investment',
      data: { ticker: 'VWCE.DE', companyName: 'Vanguard FTSE All-World' },
      initialTransaction: {
        type: 'buy',
        ticker: 'VWCE.DE',
        companyName: 'Vanguard FTSE All-World',
        quantity: '10',
        pricePerUnit: '131.4',
        currency: 'EUR',
        transactionDate: utcDayStart('2026-11-02'),
      },
    });
  });
  it('names an unnamed instrument by its ticker', () => {
    const payload = firstItemPayload({ ...stock, companyName: ' ' }, today);
    expect(payload.kind === 'investment' && payload.data.companyName).toBe('VWCE.DE');
  });
  it('values a property today, its name standing in for the address', () => {
    expect(firstItemPayload(flat, today)).toEqual({
      kind: 'property',
      data: {
        name: 'Byt Vinohrady',
        address: 'Byt Vinohrady',
        type: 'personal',
        purchasePrice: '0',
        purchasePriceCurrency: 'CZK',
        purchaseDate: null,
        marketPrice: '6500000',
        marketPriceCurrency: 'CZK',
        marketPriceDate: today,
        monthlyRent: null,
      },
    });
  });
  it('records the loan outstanding amount as a hand-entered balance of today', () => {
    expect(firstItemPayload(mortgage, today)).toEqual({
      kind: 'loan',
      data: {
        name: 'Hypotéka',
        principal: '2400000',
        currency: 'CZK',
        monthlyPayment: '14800',
        balanceAnchorAmount: '2400000',
        balanceAnchorDate: today,
      },
    });
  });
});

describe('firstItemPreview', () => {
  it('puts the value in its area tile, a loan negative', () => {
    expect(firstItemPreview(stock)).toMatchObject({ slot: 'investments', currency: 'EUR' });
    expect(firstItemPreview(stock)?.amount).toBeCloseTo(1314);
    expect(firstItemPreview(mortgage)).toEqual({
      slot: 'liabilities',
      amount: -2400000,
      currency: 'CZK',
    });
  });
  it('has nothing to show before a number is typed', () => {
    expect(firstItemPreview({ ...account, balance: '' })).toBeNull();
  });
});
