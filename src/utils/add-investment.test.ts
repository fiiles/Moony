import { describe, expect, it } from 'vitest';
import cs from '@/i18n/locales/cs/stocks.json';
import { isoDayToUnix } from '@/utils/stock-splits';
import type { DayClose, PurchasePriceProposal } from '@shared/schema';
import {
  instrumentDetail,
  instrumentIssue,
  isProposedPrice,
  nextPrice,
  openingDate,
  pickedFromResult,
  proposalFill,
  proposalHint,
  PROPOSAL_HINT_KEYS,
  priceOwnership,
  proposalHintText,
  proposalHintView,
  proposalTarget,
  pickedRowCurrency,
  instrumentSearchText,
  currencyMoveAfter,
  currencyMoveAfterEdit,
  type CurrencyMove,
  type OwnershipEvent,
  type PriceOwnership,
  typedMayAsk,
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
  closeUnconfirmed: false,
  heldCurrency: null,
  currencyWithheld: false,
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
      unconfirmed: false,
    });
  });

  it('names the nearest earlier close and its day', () => {
    const friday = close(FRI, '100.00');
    expect(proposalHint({ ...base, proposal: proposal({ close: friday }) })).toEqual({
      kind: 'earlier',
      close: friday,
      unconfirmed: false,
    });
  });

  it('says a close is unconfirmed when the source failed, exact or earlier', () => {
    const own = close(MON, '110.00');
    const friday = close(FRI, '100.00');
    expect(
      proposalHint({ ...base, proposal: proposal({ close: own, sourceFailed: true }) })
    ).toEqual({
      kind: 'exact',
      close: own,
      unconfirmed: true,
    });
    expect(
      proposalHint({ ...base, proposal: proposal({ close: friday, sourceFailed: true }) })
    ).toEqual({ kind: 'earlier', close: friday, unconfirmed: true });
  });

  it('says a close is unconfirmed when it is an unsettled row, even with the source answering (S5)', () => {
    const own = close(MON, '110.00');
    expect(
      proposalHint({ ...base, proposal: proposal({ close: own, closeUnconfirmed: true }) })
    ).toEqual({ kind: 'exact', close: own, unconfirmed: true });
  });

  it('says the held currency when a price in another one was withheld (S3, R5)', () => {
    // CSPX.L held as GBP, quoted in USD: both prices withheld
    const withheld = { heldCurrency: 'GBP', currencyWithheld: true };
    const held = { ...base, proposal: proposal(withheld) };
    expect(proposalHint(held)).toEqual({ kind: 'held', currency: 'GBP' });
    expect(
      proposalHint({ ...base, proposal: proposal({ ...withheld, sourceFailed: true }) })
    ).toEqual({ kind: 'held', currency: 'GBP' });
    // a close in the held currency is proposed as any other
    const own = close(MON, '110.00', 'GBP');
    expect(
      proposalHint({ ...base, proposal: proposal({ heldCurrency: 'GBP', close: own }) })
    ).toEqual({ kind: 'exact', close: own, unconfirmed: false });
  });

  it('gives a held ticker the ordinary hints when nothing was withheld (R5)', () => {
    // held in EUR, quoted in EUR, offline, bought before the first stored day
    const offline = proposal({
      heldCurrency: 'EUR',
      sourceFailed: true,
      latest: close(MON + 60 * DAY, '140.00'),
    });
    expect(proposalHint({ ...base, proposal: offline })).toEqual({ kind: 'unavailable' });
    expect(proposalHint({ ...base, proposal: proposal({ heldCurrency: 'EUR' }) })).toEqual({
      kind: 'none',
    });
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
    ).toEqual({ kind: 'exact', close: own, unconfirmed: false });
  });

  it('does not show a proposal for another ticker', () => {
    const own = close(MON, '110.00');
    const state = { ...base, ticker: 'AAPL', proposal: proposal({ close: own }) };
    expect(proposalHint(state)).toBeNull();
    expect(proposalHint({ ...state, loading: true })).toEqual({ kind: 'loading' });
    expect(proposalHint({ ...state, ticker: 'VWCE.DE' })).toEqual({
      kind: 'exact',
      close: own,
      unconfirmed: false,
    });
  });

  it('compares tickers as typed: case and surrounding spaces do not matter', () => {
    const own = close(MON, '110.00');
    const shown = { kind: 'exact', close: own, unconfirmed: false };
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
    settledQuery: '',
    date: '2025-09-29',
    today: '2025-12-01',
    searchStatus: 'idle' as const,
  };

  it('asks for a chosen instrument on a real, past day', () => {
    expect(proposalTarget(base)).toEqual({ ticker: 'VWCE.DE', day: MON });
    expect(proposalTarget({ ...base, date: '2025-12-01' })).toEqual({
      ticker: 'VWCE.DE',
      day: isoDayToUnix('2025-12-01'),
    });
  });

  it('asks for a typed ticker as its normalised form', () => {
    expect(
      proposalTarget({ ...base, ticker: '', query: ' vwce.de ', settledQuery: ' vwce.de ' })
    ).toEqual({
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
    expect(
      proposalTarget({ ...base, ticker: '', query: 'Apple Inc', settledQuery: 'Apple Inc' })
    ).toBeNull();
  });

  it('asks for typed text only once it has settled to what the field shows (L1)', () => {
    const typed = { ...base, ticker: '' };
    // the debounce still holds the previous text: nothing is asked, not the old ticker
    expect(proposalTarget({ ...typed, query: 'MSFT', settledQuery: 'AAPL' })).toBeNull();
    expect(proposalTarget({ ...typed, query: 'MSFT', settledQuery: '' })).toBeNull();
    expect(proposalTarget({ ...typed, query: 'MSFT', settledQuery: 'MSFT' })).toEqual({
      ticker: 'MSFT',
      day: MON,
    });
    // a picked instrument does not wait for the text
    expect(proposalTarget({ ...base, query: '', settledQuery: 'AAPL' })).toEqual({
      ticker: 'VWCE.DE',
      day: MON,
    });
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
    expect(proposalHintText({ kind: 'exact', close: own, unconfirmed: false }, ctx)).toEqual({
      key: 'proposedExact',
      date: MON,
    });
    expect(proposalHintText({ kind: 'earlier', close: friday, unconfirmed: false }, ctx)).toEqual({
      key: 'proposedEarlier',
      date: FRI,
    });
  });

  it('says a close could not be confirmed when the source failed, with the close day', () => {
    expect(proposalHintText({ kind: 'exact', close: own, unconfirmed: true }, ctx)).toEqual({
      key: 'proposedUnconfirmed',
      date: MON,
    });
    expect(proposalHintText({ kind: 'earlier', close: friday, unconfirmed: true }, ctx)).toEqual({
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

  it('names the currency a held ticker must be entered in (S3)', () => {
    expect(proposalHintText({ kind: 'held', currency: 'GBP' }, ctx)).toEqual({
      key: 'heldCurrency',
      currency: 'GBP',
    });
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

describe('typed text asks for a proposal only when the search cannot help (R2)', () => {
  it('asks when the search found nothing, failed, or the text is too short to search', () => {
    expect(typedMayAsk('noResults')).toBe(true);
    expect(typedMayAsk('failed')).toBe(true);
    expect(typedMayAsk('idle')).toBe(true);
  });

  it('never asks while the search runs or suggestions show', () => {
    expect(typedMayAsk('searching')).toBe(false);
    expect(typedMayAsk('results')).toBe(false);
  });

  it('proposalTarget applies it to typed text only, not to a picked instrument', () => {
    const typed = {
      open: true,
      ticker: '',
      query: 'AAPL',
      settledQuery: 'AAPL',
      date: '2025-09-29',
      today: '2025-12-01',
    };
    expect(proposalTarget({ ...typed, searchStatus: 'results' })).toBeNull();
    expect(proposalTarget({ ...typed, searchStatus: 'searching' })).toBeNull();
    expect(proposalTarget({ ...typed, searchStatus: 'noResults' })).toEqual({
      ticker: 'AAPL',
      day: MON,
    });
    expect(proposalTarget({ ...typed, searchStatus: 'failed' })).toEqual({
      ticker: 'AAPL',
      day: MON,
    });
    expect(proposalTarget({ ...typed, ticker: 'VWCE.DE', searchStatus: 'results' })).toEqual({
      ticker: 'VWCE.DE',
      day: MON,
    });
  });
});

describe('instrumentIssue (R3)', () => {
  it('says nothing for a storable instrument, picked or typed', () => {
    expect(instrumentIssue({ ticker: 'AAPL', query: '' })).toBeNull();
    expect(instrumentIssue({ ticker: '', query: 'aapl' })).toBeNull();
  });

  it('asks to pick when nothing usable is typed', () => {
    expect(instrumentIssue({ ticker: '', query: '' })).toBe('validation.instrumentRequired');
    expect(instrumentIssue({ ticker: '', query: 'Apple Inc' })).toBe(
      'validation.instrumentRequired'
    );
  });

  it('names a picked symbol that cannot be stored', () => {
    expect(instrumentIssue({ ticker: '^GSPC', query: '' })).toBe(
      'validation.instrumentNotStorable'
    );
    expect(instrumentIssue({ ticker: 'ABCDEFGHIJK', query: '' })).toBe(
      'validation.instrumentNotStorable'
    );
  });
});

describe('priceOwnership: whose price is in the field', () => {
  const monday = close(MON, '110.5');
  const mine = { price: '110.5', currency: 'EUR' as const, ticker: 'VWCE.DE', day: MON };
  const arrived = (
    over: Partial<{
      ticker: string;
      day: number;
      close: DayClose | null;
      heldCurrency: string | null;
    }> = {}
  ) => ({
    type: 'proposal' as const,
    proposal: { ticker: 'VWCE.DE', day: MON, close: monday, heldCurrency: null, ...over },
    now: { ticker: 'VWCE.DE' as string | null, day: MON as number | null },
  });
  const form = (price: unknown, currency = 'EUR') => ({ price, currency });

  it('fills a blank field and takes ownership for that ticker and day', () => {
    expect(priceOwnership(null, arrived(), form(0, 'USD'))).toEqual({
      write: { action: 'set', price: 110.5, currency: 'EUR' },
      owned: mine,
    });
  });

  it('(a) never replaces a price the person typed', () => {
    expect(priceOwnership(null, arrived(), form('99'))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
    expect(priceOwnership(mine, arrived(), form('99'))).toEqual({
      write: { action: 'none' },
      owned: mine,
    });
  });

  it('keeps a currency the person changed, and the price with it', () => {
    expect(priceOwnership(mine, arrived(), form('110.5', 'USD'))).toEqual({
      write: { action: 'none' },
      owned: mine,
    });
  });

  it('(c) ignores a proposal for another instrument or day than the form holds now', () => {
    const other = { ticker: 'AAPL' as string | null, day: MON as number | null };
    expect(priceOwnership(null, { ...arrived(), now: other }, form(0))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
    const otherDay = { ticker: 'VWCE.DE' as string | null, day: FRI as number | null };
    expect(priceOwnership(null, { ...arrived(), now: otherDay }, form(0)).write).toEqual({
      action: 'none',
    });
    expect(
      priceOwnership(null, { ...arrived(), now: { ticker: null, day: null } }, form(0)).write
    ).toEqual({ action: 'none' });
  });

  it('empties its own price when the new day has no close', () => {
    expect(priceOwnership(mine, arrived({ close: null }), form('110.5'))).toEqual({
      write: { action: 'clear' },
      owned: null,
    });
  });

  it('(b) clears a price it wrote when the instrument changes, whatever the currency says', () => {
    expect(priceOwnership(mine, { type: 'instrumentChanged' }, form('110.5'))).toEqual({
      write: { action: 'clear' },
      owned: null,
    });
    expect(priceOwnership(mine, { type: 'instrumentChanged' }, form('110.5', 'USD'))).toEqual({
      write: { action: 'clear' },
      owned: null,
    });
  });

  it('(b) disowns but keeps a price the person edited, and does nothing without ownership', () => {
    expect(priceOwnership(mine, { type: 'instrumentChanged' }, form('99'))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
    expect(priceOwnership(null, { type: 'instrumentChanged' }, form('99'))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
  });

  it('(d) releases its price when the target vanishes or moves to another ticker', () => {
    expect(priceOwnership(mine, { type: 'target', target: null }, form('110.5'))).toEqual({
      write: { action: 'clear' },
      owned: null,
    });
    expect(
      priceOwnership(mine, { type: 'target', target: { ticker: 'AAPL', day: MON } }, form('110.5'))
    ).toEqual({ write: { action: 'clear' }, owned: null });
    expect(priceOwnership(mine, { type: 'target', target: null }, form('99'))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
  });

  it('keeps ownership while the same ticker moves to another day', () => {
    expect(
      priceOwnership(
        mine,
        { type: 'target', target: { ticker: 'VWCE.DE', day: FRI } },
        form('110.5')
      )
    ).toEqual({ write: { action: 'none' }, owned: mine });
    expect(priceOwnership(null, { type: 'target', target: null }, form(0))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
  });

  it('(e) a new opening forgets what the previous one wrote', () => {
    expect(priceOwnership(mine, { type: 'opened' }, form('110.5'))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
  });

  it('restore writes the close and its currency and takes ownership, over a typed price', () => {
    expect(
      priceOwnership(
        null,
        { type: 'restore', close: monday, ticker: 'VWCE.DE', day: MON },
        form('99', 'USD')
      )
    ).toEqual({ write: { action: 'set', price: 110.5, currency: 'EUR' }, owned: mine });
    expect(
      priceOwnership(
        null,
        { type: 'restore', close: close(MON, '5', 'XXX'), ticker: 'VWCE.DE', day: MON },
        form('99')
      ).write
    ).toEqual({ action: 'none' });
  });
});

describe('priceOwnership: a ticker the profile already holds (S3)', () => {
  const arrived = (closeIn: DayClose | null, heldCurrency: string | null) => ({
    type: 'proposal' as const,
    proposal: { ticker: 'CSPX.L', day: MON, close: closeIn, heldCurrency },
    now: { ticker: 'CSPX.L' as string | null, day: MON as number | null },
  });
  const form = (price: unknown, currency: string) => ({ price, currency });

  it('moves the currency to the held one, also when the person chose another before', () => {
    expect(priceOwnership(null, arrived(null, 'GBP'), form(0, 'USD'))).toEqual({
      write: { action: 'currency', currency: 'GBP' },
      owned: null,
    });
    // a typed price stays; only the currency moves
    expect(
      priceOwnership(null, arrived(close(MON, '600', 'EUR'), 'EUR'), form('99', 'USD'))
    ).toEqual({ write: { action: 'currency', currency: 'EUR' }, owned: null });
    // nothing to do when it already is the held one
    expect(priceOwnership(null, arrived(null, 'GBP'), form('99', 'GBP'))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
  });

  it('fills a blank field with a close in the held currency, over a currency the person chose', () => {
    expect(priceOwnership(null, arrived(close(MON, '600', 'GBP'), 'GBP'), form(0, 'USD'))).toEqual({
      write: { action: 'set', price: 600, currency: 'GBP' },
      owned: { price: '600', currency: 'GBP', ticker: 'CSPX.L', day: MON },
    });
  });

  it('takes its own price back to the held currency after the person changed the currency', () => {
    const mine = { price: '600', currency: 'GBP' as const, ticker: 'CSPX.L', day: MON };
    expect(
      priceOwnership(mine, arrived(close(MON, '600', 'GBP'), 'GBP'), form('600', 'USD'))
    ).toEqual({ write: { action: 'set', price: 600, currency: 'GBP' }, owned: mine });
    // without a close its price goes, and the currency still moves
    expect(priceOwnership(mine, arrived(null, 'GBP'), form('600', 'USD'))).toEqual({
      write: { action: 'clear', currency: 'GBP' },
      owned: null,
    });
    expect(priceOwnership(mine, arrived(null, 'GBP'), form('600', 'GBP'))).toEqual({
      write: { action: 'clear' },
      owned: null,
    });
  });

  it('never fills a close in another currency than the held one', () => {
    expect(priceOwnership(null, arrived(close(MON, '600', 'USD'), 'GBP'), form(0, 'GBP'))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
  });

  it('reads a held currency it does not know as not held', () => {
    expect(priceOwnership(null, arrived(null, 'XXX'), form(0, 'USD'))).toEqual({
      write: { action: 'none' },
      owned: null,
    });
  });
});

describe("currencyMoveAfter: the currency moved under the person's own price (S3, R6)", () => {
  const held = {
    type: 'proposal' as const,
    proposal: { ticker: 'CSPX.L', day: MON, close: null, heldCurrency: 'GBP' },
    now: { ticker: 'CSPX.L', day: MON },
  };
  const moveTo = { action: 'currency', currency: 'GBP' } as const;
  const move: CurrencyMove = { ticker: 'CSPX.L', price: '100', currency: 'GBP' };

  it('remembers the ticker, the price and the held currency when only the currency moved', () => {
    expect(currencyMoveAfter(null, held, moveTo, { price: '100', currency: 'USD' })).toEqual(move);
  });

  it('remembers nothing when the field holds no price of the person', () => {
    expect(currencyMoveAfter(null, held, moveTo, { price: 0, currency: 'USD' })).toBeNull();
    expect(currencyMoveAfter(null, held, moveTo, { price: ' ', currency: 'USD' })).toBeNull();
  });

  it('keeps it while nothing is written, and ends it when the price is filled or emptied', () => {
    const form = { price: '100', currency: 'GBP' };
    expect(currencyMoveAfter(move, held, { action: 'none' }, form)).toBe(move);
    expect(
      currencyMoveAfter(move, held, { action: 'set', price: 600, currency: 'GBP' }, form)
    ).toBeNull();
    const restore = {
      type: 'restore' as const,
      close: close(MON, '600', 'GBP'),
      ticker: 'CSPX.L',
      day: MON,
    };
    expect(
      currencyMoveAfter(move, restore, { action: 'set', price: 600, currency: 'GBP' }, form)
    ).toBeNull();
  });

  it('ends it when the instrument changes or the dialog opens', () => {
    const form = { price: '100', currency: 'GBP' };
    const none = { action: 'none' } as const;
    expect(currencyMoveAfter(move, { type: 'instrumentChanged' }, none, form)).toBeNull();
    expect(currencyMoveAfter(move, { type: 'opened' }, none, form)).toBeNull();
    expect(
      currencyMoveAfter(move, { type: 'target', target: { ticker: 'AAPL', day: MON } }, none, form)
    ).toBeNull();
    expect(currencyMoveAfter(move, { type: 'target', target: null }, none, form)).toBeNull();
    // another day of the same instrument keeps it
    expect(
      currencyMoveAfter(
        move,
        { type: 'target', target: { ticker: 'CSPX.L', day: FRI } },
        none,
        form
      )
    ).toBe(move);
  });

  it('ends it when the person changes the price or the currency by hand', () => {
    expect(currencyMoveAfterEdit(move, { price: '100', currency: 'GBP' })).toBe(move);
    expect(currencyMoveAfterEdit(move, { price: 100, currency: 'GBP' })).toBe(move);
    expect(currencyMoveAfterEdit(move, { price: '105', currency: 'GBP' })).toBeNull();
    expect(currencyMoveAfterEdit(move, { price: '', currency: 'GBP' })).toBeNull();
    expect(currencyMoveAfterEdit(move, { price: '100', currency: 'USD' })).toBeNull();
    expect(currencyMoveAfterEdit(null, { price: '100', currency: 'GBP' })).toBeNull();
  });
});

describe('priceOwnership in sequence (S6)', () => {
  type Form = { price: unknown; currency: string };
  type Step = OwnershipEvent | { type: 'person'; price?: unknown; currency?: string };
  /**
   * Folds events through the rules as the dialog does: writes land in the form, `owned` is fed
   * back, and `moved` (the currency moved under the person's price) follows events and edits.
   */
  const fold = (
    form: Form,
    steps: Step[],
    owned: PriceOwnership | null = null,
    moved: CurrencyMove | null = null
  ) => {
    let state = { form: { ...form }, owned, moved };
    for (const step of steps) {
      if (step.type === 'person') {
        const { price = state.form.price, currency = state.form.currency } = step;
        const edited = { price, currency };
        state = { ...state, form: edited, moved: currencyMoveAfterEdit(state.moved, edited) };
        continue;
      }
      const { write, owned: next } = priceOwnership(state.owned, step, state.form);
      const f = { ...state.form };
      if (write.action === 'set')
        Object.assign(f, { price: write.price, currency: write.currency });
      if (write.action === 'clear')
        Object.assign(f, { price: 0 }, write.currency ? { currency: write.currency } : {});
      if (write.action === 'currency') f.currency = write.currency;
      state = {
        form: f,
        owned: next,
        moved: currencyMoveAfterEdit(currencyMoveAfter(state.moved, step, write, state.form), f),
      };
    }
    return state;
  };
  const monday = close(MON, '110.5');
  const proposalFor = (day: number, closeIn: DayClose | null, nowDay: number) => ({
    type: 'proposal' as const,
    proposal: { ticker: 'VWCE.DE', day, close: closeIn, heldCurrency: null },
    now: { ticker: 'VWCE.DE', day: nowDay },
  });

  it('(1) a date change: a late proposal for the old day is ignored, the new day without a close clears', () => {
    const steps: Step[] = [
      { type: 'instrumentChanged' },
      { type: 'target', target: { ticker: 'VWCE.DE', day: MON } },
      proposalFor(MON, monday, MON),
    ];
    const applied = fold({ price: 0, currency: 'USD' }, steps);
    expect(applied.form).toEqual({ price: 110.5, currency: 'EUR' });
    const moved = fold(
      applied.form,
      [
        { type: 'target', target: { ticker: 'VWCE.DE', day: FRI } },
        proposalFor(MON, close(MON, '999'), FRI),
      ],
      applied.owned
    );
    expect(moved.form).toEqual({ price: 110.5, currency: 'EUR' });
    expect(moved.owned).toEqual(applied.owned);
    const cleared = fold(moved.form, [proposalFor(FRI, null, FRI)], moved.owned);
    expect(cleared).toEqual({ form: { price: 0, currency: 'EUR' }, owned: null, moved: null });
  });

  it("(2) the person's price from the opening survives a proposal; restore takes it; a new instrument clears it", () => {
    const kept = fold({ price: 95, currency: 'EUR' }, [
      { type: 'opened' },
      { type: 'target', target: { ticker: 'VWCE.DE', day: MON } },
      proposalFor(MON, monday, MON),
    ]);
    expect(kept).toEqual({ form: { price: 95, currency: 'EUR' }, owned: null, moved: null });
    const restored = fold(kept.form, [
      { type: 'restore', close: monday, ticker: 'VWCE.DE', day: MON },
    ]);
    expect(restored.form).toEqual({ price: 110.5, currency: 'EUR' });
    expect(restored.owned).not.toBeNull();
    const changed = fold(restored.form, [{ type: 'instrumentChanged' }], restored.owned);
    expect(changed).toEqual({ form: { price: 0, currency: 'EUR' }, owned: null, moved: null });
  });

  it('(3) a currency changed by hand survives the same close again; another ticker releases the price', () => {
    const applied = fold({ price: 0, currency: 'USD' }, [proposalFor(MON, monday, MON)]);
    const again = fold(
      applied.form,
      [{ type: 'person', currency: 'CZK' }, proposalFor(MON, monday, MON)],
      applied.owned
    );
    expect(again.form).toEqual({ price: 110.5, currency: 'CZK' });
    expect(again.owned).toEqual(applied.owned);
    const released = fold(
      again.form,
      [{ type: 'target', target: { ticker: 'AAPL', day: MON } }],
      again.owned
    );
    expect(released).toEqual({ form: { price: 0, currency: 'CZK' }, owned: null, moved: null });
  });

  it('(4) a held ticker: the held currency wins over one chosen before the proposal arrived', () => {
    const held = fold({ price: 0, currency: 'USD' }, [
      { type: 'target', target: { ticker: 'CSPX.L', day: MON } },
      {
        type: 'proposal',
        proposal: { ticker: 'CSPX.L', day: MON, close: null, heldCurrency: 'GBP' },
        now: { ticker: 'CSPX.L', day: MON },
      },
    ]);
    expect(held).toEqual({ form: { price: 0, currency: 'GBP' }, owned: null, moved: null });
  });

  it("(4) a held ticker moves the currency under the person's price and says so until they edit it (R6)", () => {
    const arrived = (closeIn: DayClose | null) => ({
      type: 'proposal' as const,
      proposal: { ticker: 'CSPX.L', day: MON, close: closeIn, heldCurrency: 'GBP' },
      now: { ticker: 'CSPX.L', day: MON },
    });
    const view = (state: ReturnType<typeof fold>, closeIn: DayClose | null) => {
      const shown = proposalHint({
        day: MON,
        loading: false,
        failed: false,
        ticker: 'CSPX.L',
        proposal: proposal({ ticker: 'CSPX.L', heldCurrency: 'GBP', close: closeIn }),
      });
      return proposalHintView(shown!, {
        day: MON,
        typed: false,
        ticker: 'CSPX.L',
        latest: null,
        price: state.form.price,
        currency: state.form.currency,
        heldCurrency: 'GBP',
        currencyMoved: state.moved?.ticker === 'CSPX.L',
      });
    };
    const typed = { price: '100', currency: 'USD' };
    const target = { type: 'target' as const, target: { ticker: 'CSPX.L', day: MON } };

    // no close to propose: the note alone
    const moved = fold(typed, [target, arrived(null)]);
    expect(moved.form).toEqual({ price: '100', currency: 'GBP' });
    expect(moved.owned).toBeNull();
    expect(view(moved, null)).toEqual({ kind: 'text', key: 'currencyMoved', currency: 'GBP' });
    const retyped = fold(moved.form, [{ type: 'person', price: '105' }], moved.owned, moved.moved);
    expect(retyped.moved).toBeNull();
    expect(view(retyped, null)).toEqual({ kind: 'text', key: 'proposedNone' });

    // a close in the held currency: the note keeps the restore link beside it
    const gbp = close(MON, '600', 'GBP');
    const withClose = fold(typed, [target, arrived(gbp)]);
    expect(withClose.form).toEqual({ price: '100', currency: 'GBP' });
    expect(view(withClose, gbp)).toEqual({
      kind: 'text',
      key: 'currencyMoved',
      currency: 'GBP',
      restore: gbp,
    });
    // the same proposal again (a refetch) keeps the note
    const again = fold(withClose.form, [arrived(gbp)], withClose.owned, withClose.moved);
    expect(again.moved).toEqual(withClose.moved);
    // the person's own currency edit ends it; their price then gets the ordinary link
    const currencyEdited = fold(
      withClose.form,
      [
        { type: 'person', currency: 'EUR' },
        { type: 'person', currency: 'GBP' },
      ],
      withClose.owned,
      withClose.moved
    );
    expect(currencyEdited.moved).toBeNull();
    expect(view(currencyEdited, gbp)).toEqual({ kind: 'restore', close: gbp });
    // taking the close back ends it too
    const restored = fold(
      withClose.form,
      [{ type: 'restore', close: gbp, ticker: 'CSPX.L', day: MON }],
      withClose.owned,
      withClose.moved
    );
    expect(restored).toMatchObject({ form: { price: 600, currency: 'GBP' }, moved: null });
  });
});

describe('proposalHintView', () => {
  const own = close(MON, '110.50');
  const hint = { kind: 'exact' as const, close: own, unconfirmed: false };
  const ctx = {
    day: MON,
    typed: false,
    ticker: 'VWCE.DE',
    latest: null,
    price: 110.5,
    currency: 'EUR',
    heldCurrency: null,
    currencyMoved: false,
  };

  it('shows the text while the field still holds the proposal', () => {
    expect(proposalHintView(hint, ctx)).toEqual({ kind: 'text', key: 'proposedExact', date: MON });
  });

  it('offers the restore link once the price differs, or the currency does', () => {
    expect(proposalHintView(hint, { ...ctx, price: 99 })).toEqual({ kind: 'restore', close: own });
    expect(proposalHintView(hint, { ...ctx, currency: 'USD' })).toEqual({
      kind: 'restore',
      close: own,
    });
  });

  it('keeps the text for hints that carry no close', () => {
    expect(proposalHintView({ kind: 'none' }, { ...ctx, price: 99 })).toEqual({
      kind: 'text',
      key: 'proposedNone',
    });
  });

  it('says why when a held ticker has no close to propose (S3)', () => {
    expect(
      proposalHintView({ kind: 'held', currency: 'GBP' }, { ...ctx, heldCurrency: 'GBP' })
    ).toEqual({ kind: 'text', key: 'heldCurrency', currency: 'GBP' });
  });

  it('says why when the held currency replaced one the person chose over their price (S3, R6)', () => {
    const held = { ...ctx, heldCurrency: 'EUR', price: 99 };
    // the dialog moved the currency to the held one: the person's 99 is now read in it, and the
    // close in the held currency can still be taken
    expect(proposalHintView(hint, { ...held, currencyMoved: true })).toEqual({
      kind: 'text',
      key: 'currencyMoved',
      currency: 'EUR',
      restore: own,
    });
    // whatever the hint was, the moved note is what shows
    for (const other of [{ kind: 'none' as const }, { kind: 'unavailable' as const }]) {
      expect(proposalHintView(other, { ...held, currencyMoved: true })).toEqual({
        kind: 'text',
        key: 'currencyMoved',
        currency: 'EUR',
      });
    }
    // the person chose another currency afterwards: the create would refuse it
    expect(proposalHintView(hint, { ...held, currency: 'USD' })).toEqual({
      kind: 'text',
      key: 'heldCurrency',
      currency: 'EUR',
    });
    // their own price in the held currency: the usual restore link
    expect(proposalHintView(hint, held)).toEqual({ kind: 'restore', close: own });
    // the field shows the proposal: no link to take it back
    expect(proposalHintView(hint, { ...held, price: 110.5, currencyMoved: true })).toEqual({
      kind: 'text',
      key: 'currencyMoved',
      currency: 'EUR',
    });
    // the field shows the proposal, nothing moved: the usual text
    expect(proposalHintView(hint, { ...held, price: 110.5 })).toEqual({
      kind: 'text',
      key: 'proposedExact',
      date: MON,
    });
  });
});

describe('the picked row currency (S4)', () => {
  const lse = { symbol: 'CSPX.L', name: 'iShares Core S&P 500', exchange: 'LSE', currency: 'GBP' };

  it("shows the exchange's usual currency until a proposal for the instrument has arrived", () => {
    expect(pickedRowCurrency(lse, undefined)).toBe('GBP');
    expect(pickedRowCurrency(lse, proposal({ ticker: 'CSPX.L' }))).toBe('GBP');
  });

  it('then shows the currency the instrument is quoted in, else the one it is held in', () => {
    expect(
      pickedRowCurrency(lse, proposal({ ticker: 'CSPX.L', close: close(MON, '600', 'USD') }))
    ).toBe('USD');
    expect(
      pickedRowCurrency(lse, proposal({ ticker: 'CSPX.L', latest: close(MON, '600', 'USD') }))
    ).toBe('USD');
    expect(pickedRowCurrency(lse, proposal({ ticker: 'CSPX.L', heldCurrency: 'GBP' }))).toBe('GBP');
    expect(
      pickedRowCurrency(
        { ...lse, currency: null },
        proposal({ ticker: 'CSPX.L', heldCurrency: 'USD' })
      )
    ).toBe('USD');
  });
});

describe('the instrument search text (S1)', () => {
  it('searches the typed text only while the dialog is open and nothing is picked', () => {
    expect(instrumentSearchText({ open: true, picked: false, query: 'apple' })).toBe('apple');
    expect(instrumentSearchText({ open: false, picked: false, query: 'apple' })).toBe('');
    expect(instrumentSearchText({ open: true, picked: true, query: 'apple' })).toBe('');
  });
});

describe('the hint keys', () => {
  it('all exist in the cs locale, since the key scanner cannot see them', () => {
    const add = cs.modal.add as Record<string, string>;
    for (const key of PROPOSAL_HINT_KEYS) expect(add[key], key).toBeTruthy();
  });

  it('include the held-currency hints (L2: the list is the type of every hint key)', () => {
    expect(PROPOSAL_HINT_KEYS).toContain('heldCurrency');
    expect(PROPOSAL_HINT_KEYS).toContain('currencyMoved');
    expect(PROPOSAL_HINT_KEYS).toContain('restoreProposed');
  });
});
