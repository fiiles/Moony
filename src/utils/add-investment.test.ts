import { describe, expect, it } from 'vitest';
import type { DayClose, PurchasePriceProposal } from '@shared/schema';
import {
  instrumentDetail,
  isProposedPrice,
  nextPrice,
  pickedFromResult,
  proposalHint,
  purchaseSummary,
  resolveInstrument,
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
