import { describe, expect, it } from 'vitest';
import { utcDayStart } from '@/utils/period';
import { ALL_AREAS } from '@/utils/tracked-areas';
import {
  clearEditedErrors,
  emptyFirstItem,
  emptyFirstItems,
  firstItemKinds,
  firstItemPayload,
  firstItemPreview,
  followMainCurrency,
  instrumentEnter,
  investmentRetryInitial,
  instrumentSearchStatus,
  retryableFirstItem,
  shownKind,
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
      name: 'validation.accountNameRequired',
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

describe('validateFirstItem mirrors the backend limits', () => {
  const day = '2026-12-06';
  it('limits the ticker to 10 characters of letters, digits, dot and dash', () => {
    expect(validateFirstItem({ ...stock, ticker: 'ABCDEFGHIJ' }, day)).toEqual({});
    expect(validateFirstItem({ ...stock, ticker: 'ABCDEFGHIJK' }, day)).toEqual({
      ticker: 'validation.tickerTooLong',
    });
    expect(validateFirstItem({ ...stock, ticker: ' BRK-B.X ' }, day)).toEqual({});
    expect(validateFirstItem({ ...stock, ticker: 'VW CE' }, day)).toEqual({
      ticker: 'validation.tickerInvalid',
    });
    expect(validateFirstItem({ ...stock, ticker: 'ČEZ' }, day)).toEqual({
      ticker: 'validation.tickerInvalid',
    });
  });
  it('caps names at 100 UTF-8 bytes, with each model its own key', () => {
    const ok = 'a'.repeat(100);
    const long = 'a'.repeat(101);
    expect(validateFirstItem({ ...account, name: ok }, day)).toEqual({});
    expect(validateFirstItem({ ...account, name: long }, day)).toEqual({
      name: 'validation.accountNameTooLong',
    });
    expect(validateFirstItem({ ...flat, name: ok }, day)).toEqual({});
    expect(validateFirstItem({ ...flat, name: long }, day)).toEqual({
      name: 'validation.nameTooLong',
    });
    expect(validateFirstItem({ ...mortgage, name: ok }, day)).toEqual({});
    expect(validateFirstItem({ ...mortgage, name: long }, day)).toEqual({
      name: 'validation.loanNameRequired',
    });
    // 40 Japanese characters are 120 bytes
    const ja = 'あ'.repeat(40);
    expect(ja.length).toBeLessThan(100);
    expect(validateFirstItem({ ...account, name: ja }, day)).toEqual({
      name: 'validation.accountNameTooLong',
    });
    expect(validateFirstItem({ ...account, name: 'あ'.repeat(33) }, day)).toEqual({});
  });
  it('wants a currency of three ASCII letters', () => {
    for (const draft of [account, stock, flat, mortgage]) {
      expect(validateFirstItem({ ...draft, currency: 'EUR' }, day)).toEqual({});
      expect(validateFirstItem({ ...draft, currency: 'EU' }, day)).toEqual({
        currency: 'validation.currencyInvalid',
      });
      expect(validateFirstItem({ ...draft, currency: 'E1R' }, day)).toEqual({
        currency: 'validation.currencyInvalid',
      });
    }
  });
  it('takes the day it is given as today: that day is valid, the next is not', () => {
    expect(validateFirstItem({ ...stock, date: day }, day)).toEqual({});
    expect(validateFirstItem({ ...stock, date: '2026-12-07' }, day)).toEqual({
      date: 'validation.purchaseDateInFuture',
    });
  });
});

describe('firstItemPreview never shows a negative amount for a typed negative', () => {
  it('shows nothing for a negative quantity, price, value or outstanding amount', () => {
    expect(firstItemPreview({ ...stock, quantity: '-10' })).toBeNull();
    expect(firstItemPreview({ ...stock, price: '-1' })).toBeNull();
    expect(firstItemPreview({ ...flat, value: '-5' })).toBeNull();
    expect(firstItemPreview({ ...mortgage, outstanding: '-5' })).toBeNull();
  });
});

describe('the step keeps what was typed per kind', () => {
  const onlyInvestments = { ...ALL_AREAS, accounts: false, realEstate: false, liabilities: false };

  it('shows the asked kind while its area is on, else the first one offered', () => {
    expect(shownKind(ALL_AREAS, 'loan')).toBe('loan');
    expect(shownKind(onlyInvestments, 'loan')).toBe('investment');
    expect(shownKind({ ...ALL_AREAS, accounts: false }, 'account')).toBe('investment');
  });

  it('lets an untouched form follow a changed main currency and keeps a typed one', () => {
    const drafts = { ...emptyFirstItems('CZK'), account: { ...account, currency: 'CZK' } };
    const next = followMainCurrency(drafts, 'CZK', 'EUR');
    expect(next.account).toEqual(drafts.account);
    expect(next.investment).toEqual(emptyFirstItem('investment', 'EUR'));
    expect(next.property).toEqual(emptyFirstItem('property', 'EUR'));
    expect(next.loan).toEqual(emptyFirstItem('loan', 'EUR'));
  });

  it('clears the error of an edited field only', () => {
    const errors = { name: 'validation.nameRequired', balance: 'validation.invalidAmount' };
    expect(clearEditedErrors(errors, account, { ...account, name: 'x' })).toEqual({
      balance: 'validation.invalidAmount',
    });
    expect(clearEditedErrors(errors, account, account)).toEqual(errors);
  });

  it('offers a failed item again only while its area is on', () => {
    expect(retryableFirstItem(account, ALL_AREAS)).toEqual(account);
    expect(retryableFirstItem(account, { ...ALL_AREAS, accounts: false })).toBeNull();
    expect(retryableFirstItem(stock, { ...ALL_AREAS, accounts: false })).toEqual(stock);
  });
});

describe('the instrument field', () => {
  const idle = { chosen: false, tooShort: false, failed: false, searching: false, resultCount: 0 };
  it('names what the search is doing', () => {
    expect(instrumentSearchStatus({ ...idle, tooShort: true })).toBe('idle');
    expect(instrumentSearchStatus({ ...idle, chosen: true, resultCount: 3 })).toBe('idle');
    expect(instrumentSearchStatus({ ...idle, searching: true })).toBe('searching');
    expect(instrumentSearchStatus({ ...idle, failed: true })).toBe('failed');
    expect(instrumentSearchStatus({ ...idle, resultCount: 2 })).toBe('results');
    expect(instrumentSearchStatus({ ...idle, resultCount: 2, searching: true })).toBe('results');
    expect(instrumentSearchStatus(idle)).toBe('noResults');
  });
  it('picks the first result on Enter only while results are showing', () => {
    expect(instrumentEnter('results')).toBe('choose-first');
    for (const status of ['idle', 'searching', 'failed', 'noResults'] as const)
      expect(instrumentEnter(status)).toBe('submit');
  });
});

describe('investmentRetryInitial', () => {
  const draft = {
    kind: 'investment' as const,
    ticker: 'VWCE.DE',
    companyName: 'Vanguard',
    quantity: '2.5',
    price: '110.2',
    currency: 'EUR',
    date: '2026-11-02',
  };
  it('hands over what was typed in the dialog numbers', () => {
    expect(investmentRetryInitial(draft, '2026-12-06')).toEqual({
      ticker: 'VWCE.DE',
      companyName: 'Vanguard',
      currency: 'EUR',
      date: '2026-11-02',
      quantity: 2.5,
      pricePerUnit: 110.2,
    });
  });
  it('leaves out what does not read', () => {
    expect(
      investmentRetryInitial(
        { ...draft, quantity: '2,5', price: '-1', date: '2026-12-07' },
        '2026-12-06'
      )
    ).toEqual({ ticker: 'VWCE.DE', companyName: 'Vanguard', currency: 'EUR' });
    expect(
      investmentRetryInitial({ ...draft, quantity: '', price: '0', date: '' }, '2026-12-06')
    ).toEqual({
      ticker: 'VWCE.DE',
      companyName: 'Vanguard',
      currency: 'EUR',
    });
  });
});
