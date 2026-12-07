import { describe, expect, it } from 'vitest';
import { isoDayToUnix } from '@/utils/stock-splits';
import type { DayClose, PurchasePriceProposal } from '@shared/schema';
import {
  instrumentDetail,
  isProposedPrice,
  nextPrice,
  openingDate,
  pickedFromResult,
  proposalFill,
  proposalHint,
  proposalHintText,
  proposalTarget,
  purchaseSummary,
  resolveInstrument,
  shouldResetOnOpen,
  suggestionDetail,
  typedTicker,
} from './add-investment';

const DAY = 86_400;
const MON = 20_360 * DAY; // Monday 2025-09-29
const FRI = MON - 3 * DAY;
const close = (day: number, price: string, currency = 'EUR'): DayClose => ({
  price,
  day,
  currency,
});
const proposal = (over: Partial<PurchasePriceProposal> = {}): PurchasePriceProposal => ({
  ticker: 'VWCE.DE',
  day: MON,
  close: null,
  latest: null,
  sourceFailed: false,
  ...over,
});

describe('typedTicker', () => {
  it('takes a ticker as typed, trimmed and upper-cased', () => {
    expect(typedTicker(' vwce.de ')).toBe('VWCE.DE');
    expect(typedTicker('BRK-B')).toBe('BRK-B');
  });

  it('refuses what a stock position would refuse', () => {
    expect(typedTicker('')).toBeNull();
    expect(typedTicker('Apple Inc')).toBeNull();
    expect(typedTicker('ABCDEFGHIJK')).toBeNull();
    expect(typedTicker('^GSPC')).toBeNull();
  });

  it('upper-cases ASCII only, so no other character can turn into a passing one', () => {
    expect(typedTicker('ß')).toBeNull();
    expect(typedTicker('ﬁ')).toBeNull();
  });
});

describe('resolveInstrument', () => {
  it('prefers the chosen search result', () => {
    expect(resolveInstrument({ ticker: 'AAPL', companyName: 'Apple Inc.', query: 'x' })).toEqual({
      ticker: 'AAPL',
      companyName: 'Apple Inc.',
    });
  });

  it('falls back to the typed ticker as both values (offline)', () => {
    expect(resolveInstrument({ ticker: '', companyName: '', query: 'vwce.de' })).toEqual({
      ticker: 'VWCE.DE',
      companyName: 'VWCE.DE',
    });
  });

  it('trims the name, and a blank one falls back to the ticker', () => {
    expect(resolveInstrument({ ticker: 'AAPL', companyName: '  Apple  ', query: '' })).toEqual({
      ticker: 'AAPL',
      companyName: 'Apple',
    });
    expect(resolveInstrument({ ticker: 'AAPL', companyName: '   ', query: '' })).toEqual({
      ticker: 'AAPL',
      companyName: 'AAPL',
    });
  });

  it('runs a chosen symbol through the ticker rule, so one that cannot be stored gives null', () => {
    expect(resolveInstrument({ ticker: '^GSPC', companyName: 'S&P 500', query: '' })).toBeNull();
    expect(resolveInstrument({ ticker: 'ABCDEFGHIJK', companyName: 'x', query: '' })).toBeNull();
    expect(resolveInstrument({ ticker: 'vwce.de', companyName: 'V', query: '' })?.ticker).toBe(
      'VWCE.DE'
    );
  });

  it('has nothing for a name that is not a ticker', () => {
    expect(
      resolveInstrument({ ticker: '', companyName: '', query: 'Vanguard All-World' })
    ).toBeNull();
  });
});

describe('proposalHint', () => {
  const base = { day: MON, proposal: undefined, loading: false, failed: false };

  it('says nothing without a day or an instrument', () => {
    expect(proposalHint({ ...base, day: null, loading: true })).toBeNull();
    expect(proposalHint(base)).toBeNull();
  });

  it('is loading while the request runs', () => {
    expect(proposalHint({ ...base, loading: true })).toEqual({ kind: 'loading' });
  });

  it("names the day's own close", () => {
    const own = close(MON, '110.00');
    expect(proposalHint({ ...base, proposal: proposal({ close: own }) })).toEqual({
      kind: 'exact',
      close: own,
      sourceFailed: false,
    });
  });

  it('names the nearest earlier close and its day', () => {
    const friday = close(FRI, '100.00');
    expect(proposalHint({ ...base, proposal: proposal({ close: friday }) })).toEqual({
      kind: 'earlier',
      close: friday,
      sourceFailed: false,
    });
  });

  it('carries sourceFailed on a fallback close, exact or earlier', () => {
    const own = close(MON, '110.00');
    const friday = close(FRI, '100.00');
    expect(
      proposalHint({ ...base, proposal: proposal({ close: own, sourceFailed: true }) })
    ).toEqual({
      kind: 'exact',
      close: own,
      sourceFailed: true,
    });
    expect(
      proposalHint({ ...base, proposal: proposal({ close: friday, sourceFailed: true }) })
    ).toEqual({ kind: 'earlier', close: friday, sourceFailed: true });
  });

  it('says none when no close is known, and unavailable when the source failed', () => {
    expect(proposalHint({ ...base, proposal: proposal() })).toEqual({ kind: 'none' });
    expect(proposalHint({ ...base, proposal: proposal({ sourceFailed: true }) })).toEqual({
      kind: 'unavailable',
    });
    expect(proposalHint({ ...base, failed: true })).toEqual({ kind: 'unavailable' });
  });

  it('floors the requested day to its UTC day start', () => {
    const own = close(MON, '110.00');
    expect(
      proposalHint({ ...base, day: MON + 13 * 3600, proposal: proposal({ close: own }) })
    ).toEqual({ kind: 'exact', close: own, sourceFailed: false });
  });

  it('does not show a proposal for another ticker', () => {
    const own = close(MON, '110.00');
    const state = { ...base, ticker: 'AAPL', proposal: proposal({ close: own }) };
    expect(proposalHint(state)).toBeNull();
    expect(proposalHint({ ...state, loading: true })).toEqual({ kind: 'loading' });
    expect(proposalHint({ ...state, ticker: 'VWCE.DE' })).toEqual({
      kind: 'exact',
      close: own,
      sourceFailed: false,
    });
  });

  it('compares tickers as typed: case and surrounding spaces do not matter', () => {
    const own = close(MON, '110.00');
    const shown = { kind: 'exact', close: own, sourceFailed: false };
    const state = { ...base, proposal: proposal({ close: own }) };
    expect(proposalHint({ ...state, ticker: 'vwce.de' })).toEqual(shown);
    expect(proposalHint({ ...state, ticker: ' Vwce.De ' })).toEqual(shown);
    expect(proposalHint({ ...state, ticker: 'aapl' })).toBeNull();
  });

  it('shows nothing for a ticker that cannot be one', () => {
    const state = { ...base, proposal: proposal({ close: close(MON, '1') }), ticker: 'Apple Inc' };
    expect(proposalHint(state)).toBeNull();
    expect(proposalHint({ ...state, loading: true })).toEqual({ kind: 'loading' });
  });

  it('lets loading win over failed, and failed win over an existing proposal', () => {
    expect(proposalHint({ ...base, loading: true, failed: true })).toEqual({ kind: 'loading' });
    expect(
      proposalHint({ ...base, failed: true, proposal: proposal({ close: close(MON, '1') }) })
    ).toEqual({ kind: 'unavailable' });
  });

  it('ignores a proposal for another day', () => {
    expect(proposalHint({ ...base, proposal: proposal({ day: FRI }) })).toBeNull();
  });
});

describe('nextPrice', () => {
  const monday = close(MON, '110.5');

  it('fills a blank field with the close and its currency', () => {
    expect(nextPrice(0, null, monday)).toEqual({ action: 'set', price: 110.5, currency: 'EUR' });
    expect(nextPrice('', null, monday)).toEqual({ action: 'set', price: 110.5, currency: 'EUR' });
  });

  it('replaces its own earlier proposal', () => {
    expect(nextPrice('100', '100.00', monday)).toEqual({
      action: 'set',
      price: 110.5,
      currency: 'EUR',
    });
  });

  it('never replaces a price the person typed', () => {
    expect(nextPrice('99', '100.00', monday)).toEqual({ action: 'keep' });
    expect(nextPrice(99, null, monday)).toEqual({ action: 'keep' });
  });

  it('empties its own earlier proposal when the new day has no close', () => {
    expect(nextPrice(100, '100.00', null)).toEqual({ action: 'clear' });
    expect(nextPrice(0, null, null)).toEqual({ action: 'keep' });
  });

  it('never replaces what is typed, even when it is not a number', () => {
    expect(nextPrice('1,5', null, monday)).toEqual({ action: 'keep' });
    expect(nextPrice(Number.NaN, null, monday)).toEqual({ action: 'keep' });
    expect(nextPrice('abc', '182.50', close(MON, '200'))).toEqual({ action: 'keep' });
  });

  it('counts whitespace-only text as blank', () => {
    expect(nextPrice('  ', null, monday)).toEqual({ action: 'set', price: 110.5, currency: 'EUR' });
  });

  it('re-sends the same close over a typed price equal to it as a set (it is the proposal)', () => {
    expect(nextPrice(110.5, '110.50', monday)).toEqual({
      action: 'set',
      price: 110.5,
      currency: 'EUR',
    });
  });

  it('fills a blank field even when it holds an earlier proposal marker', () => {
    expect(nextPrice('', '100.00', monday)).toEqual({
      action: 'set',
      price: 110.5,
      currency: 'EUR',
    });
    expect(nextPrice('', '100.00', null)).toEqual({ action: 'keep' });
  });

  it('treats a close in an unknown currency as no close', () => {
    expect(nextPrice(0, null, close(MON, '5', 'XXX'))).toEqual({ action: 'keep' });
  });
});

describe('isProposedPrice', () => {
  it('holds while the field shows the close in its currency', () => {
    const monday = close(MON, '110.50');
    expect(isProposedPrice(110.5, 'EUR', monday)).toBe(true);
    expect(isProposedPrice('110.5', 'EUR', monday)).toBe(true);
    expect(isProposedPrice(110, 'EUR', monday)).toBe(false);
    expect(isProposedPrice(110.5, 'USD', monday)).toBe(false);
    expect(isProposedPrice(110.5, 'EUR', null)).toBe(false);
  });
});

describe('purchaseSummary', () => {
  const latest = close(MON + 60 * DAY, '120');

  it("computes today's value and the gain including the fee", () => {
    expect(
      purchaseSummary({ quantity: 10, price: 100, fee: '5', currency: 'EUR', latest })
    ).toEqual({ value: 1200, gain: 195, ratio: 195 / 1005, currency: 'EUR', day: MON + 60 * DAY });
  });

  it('reads a blank fee as none', () => {
    expect(
      purchaseSummary({ quantity: 2, price: 100, fee: '', currency: 'EUR', latest })?.gain
    ).toBe(40);
  });

  it('reads a fee that is not a number as none', () => {
    expect(
      purchaseSummary({ quantity: 2, price: 100, fee: 'abc', currency: 'EUR', latest })?.gain
    ).toBe(40);
    expect(
      purchaseSummary({ quantity: 2, price: 100, fee: Number.NaN, currency: 'EUR', latest })?.gain
    ).toBe(40);
  });

  it('is null for a negative fee, a negative or NaN quantity and a newest price of 0', () => {
    expect(
      purchaseSummary({ quantity: 1, price: 100, fee: -1, currency: 'EUR', latest })
    ).toBeNull();
    expect(
      purchaseSummary({ quantity: -1, price: 100, fee: '', currency: 'EUR', latest })
    ).toBeNull();
    expect(
      purchaseSummary({ quantity: Number.NaN, price: 100, fee: '', currency: 'EUR', latest })
    ).toBeNull();
    expect(
      purchaseSummary({
        quantity: 1,
        price: 100,
        fee: '',
        currency: 'EUR',
        latest: close(MON, '0'),
      })
    ).toBeNull();
  });

  it('is null until it can be computed, and never across currencies', () => {
    expect(
      purchaseSummary({ quantity: 0, price: 100, fee: '', currency: 'EUR', latest })
    ).toBeNull();
    expect(
      purchaseSummary({ quantity: 1, price: '', fee: '', currency: 'EUR', latest })
    ).toBeNull();
    expect(
      purchaseSummary({ quantity: 1, price: 100, fee: '-1', currency: 'EUR', latest })
    ).toBeNull();
    expect(
      purchaseSummary({ quantity: 1, price: 100, fee: '', currency: 'USD', latest })
    ).toBeNull();
    expect(
      purchaseSummary({ quantity: 1, price: 100, fee: '', currency: 'EUR', latest: null })
    ).toBeNull();
  });
});

describe('picked instrument rows', () => {
  it('turns a search result into a row with the exchange currency', () => {
    expect(
      pickedFromResult({ symbol: 'VWCE.DE', shortname: 'Vanguard FTSE', exchange: 'GER' })
    ).toEqual({
      symbol: 'VWCE.DE',
      name: 'Vanguard FTSE',
      exchange: 'GER',
      currency: 'EUR',
    });
  });

  it('falls back to the symbol when the result has no name', () => {
    expect(pickedFromResult({ symbol: 'X', shortname: '', exchange: 'NMS' }).name).toBe('X');
  });

  it('joins what is known with a dot and leaves out the rest', () => {
    expect(instrumentDetail({ symbol: 'AAPL', exchange: 'NMS', currency: 'USD' })).toBe(
      `AAPL · ${suggestionDetail('NMS').split(' · ')[0]} · USD`
    );
    expect(instrumentDetail({ symbol: 'AAPL', exchange: null, currency: null })).toBe('AAPL');
    expect(instrumentDetail({ symbol: 'AAPL', exchange: null, currency: 'USD' })).toBe(
      'AAPL · USD'
    );
  });

  it('shows the exchange and its usual currency in a suggestion', () => {
    expect(suggestionDetail('GER')).toMatch(/ · EUR$/);
  });
});

describe('opening the dialog', () => {
  it('resets only on the transition to open', () => {
    expect(shouldResetOnOpen(false, true)).toBe(true);
    expect(shouldResetOnOpen(true, true)).toBe(false);
    expect(shouldResetOnOpen(true, false)).toBe(false);
    expect(shouldResetOnOpen(false, false)).toBe(false);
  });

  it('shows the callers day when it is real and not in the future, else today', () => {
    expect(openingDate('2026-11-02', '2026-12-06')).toBe('2026-11-02');
    expect(openingDate('2026-12-06', '2026-12-06')).toBe('2026-12-06');
    expect(openingDate('2026-12-07', '2026-12-06')).toBe('2026-12-06');
    expect(openingDate('2026-02-30', '2026-12-06')).toBe('2026-12-06');
    expect(openingDate('06.12.2026', '2026-12-06')).toBe('2026-12-06');
    expect(openingDate(undefined, '2026-12-06')).toBe('2026-12-06');
  });
});

describe('proposalTarget', () => {
  const base = {
    open: true,
    ticker: 'VWCE.DE',
    query: '',
    date: '2025-09-29',
    today: '2025-12-01',
  };

  it('asks for a chosen instrument on a real, past day', () => {
    expect(proposalTarget(base)).toEqual({ ticker: 'VWCE.DE', day: MON });
    expect(proposalTarget({ ...base, date: '2025-12-01' })).toEqual({
      ticker: 'VWCE.DE',
      day: isoDayToUnix('2025-12-01'),
    });
  });

  it('asks for a typed ticker as its normalised form', () => {
    expect(proposalTarget({ ...base, ticker: '', query: ' vwce.de ' })).toEqual({
      ticker: 'VWCE.DE',
      day: MON,
    });
  });

  it('never asks while closed, without a day, for a future day or an empty instrument', () => {
    expect(proposalTarget({ ...base, open: false })).toBeNull();
    expect(proposalTarget({ ...base, date: '' })).toBeNull();
    expect(proposalTarget({ ...base, date: '2025-13-40' })).toBeNull();
    expect(proposalTarget({ ...base, date: '2025-12-02' })).toBeNull();
    expect(proposalTarget({ ...base, ticker: '', query: '' })).toBeNull();
  });

  it('never asks for a symbol that cannot be stored, picked or typed', () => {
    expect(proposalTarget({ ...base, ticker: '^GSPC' })).toBeNull();
    expect(proposalTarget({ ...base, ticker: 'ABCDEFGHIJK' })).toBeNull();
    expect(proposalTarget({ ...base, ticker: '', query: 'Apple Inc' })).toBeNull();
  });
});

describe('proposalHintText', () => {
  const own = close(MON, '110.00');
  const friday = close(FRI, '100.00');
  const ctx = { day: MON, typed: false, ticker: 'VWCE.DE', latest: null };

  it('says the day while loading', () => {
    expect(proposalHintText({ kind: 'loading' }, ctx)).toEqual({ key: 'priceLoading', date: MON });
  });

  it('names a confirmed close, its own day or an earlier one', () => {
    expect(proposalHintText({ kind: 'exact', close: own, sourceFailed: false }, ctx)).toEqual({
      key: 'proposedExact',
      date: MON,
    });
    expect(proposalHintText({ kind: 'earlier', close: friday, sourceFailed: false }, ctx)).toEqual({
      key: 'proposedEarlier',
      date: FRI,
    });
  });

  it('says a close could not be confirmed when the source failed, with the close day', () => {
    expect(proposalHintText({ kind: 'exact', close: own, sourceFailed: true }, ctx)).toEqual({
      key: 'proposedUnconfirmed',
      date: MON,
    });
    expect(proposalHintText({ kind: 'earlier', close: friday, sourceFailed: true }, ctx)).toEqual({
      key: 'proposedUnconfirmed',
      date: FRI,
    });
  });

  it('says no price is known, and unavailable', () => {
    expect(proposalHintText({ kind: 'none' }, ctx)).toEqual({ key: 'proposedNone' });
    expect(proposalHintText({ kind: 'unavailable' }, ctx)).toEqual({ key: 'priceUnavailable' });
  });

  it('warns about a typed ticker the source knows no price for', () => {
    expect(proposalHintText({ kind: 'none' }, { ...ctx, typed: true })).toEqual({
      key: 'proposedNoneTyped',
      ticker: 'VWCE.DE',
    });
    // a current price exists: the ticker is real, only that day has no close
    expect(proposalHintText({ kind: 'none' }, { ...ctx, typed: true, latest: own })).toEqual({
      key: 'proposedNone',
    });
    // a picked instrument never gets the warning
    expect(proposalHintText({ kind: 'none' }, ctx)).toEqual({ key: 'proposedNone' });
  });
});

describe('proposalFill', () => {
  const monday = close(MON, '110.5');
  const applied = { price: '110.5', currency: 'EUR' as const };

  it('fills a blank field and records price and currency as applied', () => {
    expect(proposalFill(0, 'USD', null, monday)).toEqual({
      action: 'set',
      price: 110.5,
      currency: 'EUR',
      applied,
    });
  });

  it('replaces its own proposal while the currency is still the one it applied', () => {
    expect(proposalFill('110.5', 'EUR', applied, close(FRI, '100'))).toEqual({
      action: 'set',
      price: 100,
      currency: 'EUR',
      applied: { price: '100', currency: 'EUR' },
    });
  });

  it('never overrides a currency the person changed after applying (the same close twice)', () => {
    expect(proposalFill('110.5', 'USD', applied, monday)).toEqual({ action: 'keep' });
    expect(proposalFill('', 'USD', applied, monday)).toEqual({ action: 'keep' });
    expect(proposalFill('110.5', 'USD', applied, null)).toEqual({ action: 'keep' });
  });

  it('never replaces a typed price, and clears its own proposal when no close remains', () => {
    expect(proposalFill('99', 'EUR', applied, monday)).toEqual({ action: 'keep' });
    expect(proposalFill('110.5', 'EUR', applied, null)).toEqual({ action: 'clear' });
    expect(proposalFill(0, 'EUR', null, null)).toEqual({ action: 'keep' });
  });
});
