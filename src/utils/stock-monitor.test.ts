import { describe, expect, it } from 'vitest';
import {
  CHART_PERIODS,
  changeFromReference,
  dayChange,
  filterWatchedRows,
  formatMarketCap,
  formatNativePrice,
  closestTarget,
  readTargetDraft,
  targetsOutOfOrder,
  watchTargets,
  latestFetchedAt,
  percentFromFraction,
  sessionDayBeforeToday,
  sortWatchedRows,
  targetDistance,
  targetReached,
  watchedDisplayName,
} from './stock-monitor';
import type { WatchedStockRow } from '@shared/schema';

describe('dayChange', () => {
  it('computes absolute and percent change vs previous close', () => {
    const c = dayChange('230.10', '228.50');
    expect(c).not.toBeNull();
    expect(c!.abs).toBeCloseTo(1.6, 6);
    expect(c!.pct).toBeCloseTo(0.7002, 3);
  });

  it('is negative when price dropped', () => {
    const c = dayChange('95.00', '100.00');
    expect(c!.abs).toBeCloseTo(-5);
    expect(c!.pct).toBeCloseTo(-5);
  });

  it('returns null on missing or invalid inputs', () => {
    expect(dayChange(null, '100')).toBeNull();
    expect(dayChange('100', null)).toBeNull();
    expect(dayChange('abc', '100')).toBeNull();
    expect(dayChange('100', '0')).toBeNull(); // avoid div by zero
  });
});

describe('changeFromReference', () => {
  it('computes change of the current price against a period reference price', () => {
    const c = changeFromReference(189.18, 177.61);
    expect(c!.abs).toBeCloseTo(11.57, 2);
    expect(c!.pct).toBeCloseTo(6.514, 2);
  });

  it('is negative when the price fell over the period', () => {
    const c = changeFromReference(305.59, 333.74);
    expect(c!.abs).toBeCloseTo(-28.15, 2);
    expect(c!.pct).toBeCloseTo(-8.434, 2);
  });

  it('returns null for missing or non-positive references', () => {
    expect(changeFromReference(100, 0)).toBeNull();
    expect(changeFromReference(100, NaN)).toBeNull();
    expect(changeFromReference(NaN, 100)).toBeNull();
  });
});

describe('targetDistance', () => {
  it('is a plain informative percentage from current price to target', () => {
    expect(targetDistance('200', '250')).toBeCloseTo(25);
    expect(targetDistance('230', '200')).toBeCloseTo(-13.043, 2);
    expect(targetDistance('250', '250')).toBeCloseTo(0);
  });

  it('returns null when either side is missing/invalid', () => {
    expect(targetDistance(null, '250')).toBeNull();
    expect(targetDistance('200', null)).toBeNull();
    expect(targetDistance('0', '250')).toBeNull();
  });
});

describe('latestFetchedAt', () => {
  it('returns the newest fetch timestamp across rows', () => {
    expect(
      latestFetchedAt([{ priceFetchedAt: 100 }, { priceFetchedAt: 300 }, { priceFetchedAt: 200 }])
    ).toBe(300);
  });

  it('ignores rows that were never fetched', () => {
    expect(latestFetchedAt([{ priceFetchedAt: null }, { priceFetchedAt: 150 }])).toBe(150);
  });

  it('returns null when nothing has been fetched', () => {
    expect(latestFetchedAt([])).toBeNull();
    expect(latestFetchedAt([{ priceFetchedAt: null }])).toBeNull();
  });
});

describe('sessionDayBeforeToday', () => {
  const sunday = new Date(Date.UTC(2026, 11, 6, 10));

  it('is the UTC day of a price from an earlier session', () => {
    expect(sessionDayBeforeToday(Date.UTC(2026, 11, 4, 21) / 1000, sunday)).toBe(
      Date.UTC(2026, 11, 4) / 1000
    );
  });

  it('is null for a price set today', () => {
    expect(sessionDayBeforeToday(Date.UTC(2026, 11, 6, 9) / 1000, sunday)).toBeNull();
  });

  it('is null without a usable time', () => {
    expect(sessionDayBeforeToday(null, sunday)).toBeNull();
    expect(sessionDayBeforeToday(undefined, sunday)).toBeNull();
    expect(sessionDayBeforeToday(0, sunday)).toBeNull();
    expect(sessionDayBeforeToday(Number.NaN, sunday)).toBeNull();
  });
});

describe('formatNativePrice', () => {
  it('formats using the currency of the stock', () => {
    expect(formatNativePrice(230.1, 'USD', 'en-US', 'USD')).toBe('$230.10');
    expect(formatNativePrice(85.2, 'EUR', 'en-US', 'EUR')).toBe('€85.20');
    expect(formatNativePrice(230.1, 'USD', 'en-US', 'CZK')).toBe('USD\u00a0230.10');
  });

  it('falls back gracefully for unknown currency codes', () => {
    // GBp: Intl case-folds to GBP on current ICU (renders £), while other ICUs may reject it
    expect(formatNativePrice(85.2, 'GBp', 'en-US', 'GBP')).toMatch(/^(£85\.20|85\.20\sGBp)$/);
    expect(formatNativePrice(85.2, null, 'en-US', undefined)).toBe('85.20');
    // Locale-aware formatting: Czech uses comma as decimal separator
    expect(formatNativePrice(85.2, null, 'cs-CZ', undefined)).toBe('85,20');
  });

  it('falls back to plain format for invalid currency codes', () => {
    // 'notacur' triggers the catch block; fallback is plain number + currency code
    expect(formatNativePrice(85.2, 'notacur', 'en-US', undefined)).toBe('85.20 notacur');
    expect(formatNativePrice(85.2, 'notacur', 'cs-CZ', undefined)).toBe('85,20 notacur');
  });

  it('omits decimals for currencies that do not use them', () => {
    // en-US renders the narrow CZK symbol with a non-breaking space before the amount
    expect(formatNativePrice(1234.56, 'CZK', 'en-US', 'CZK')).toBe('K\u010d\u00a01,235');
    expect(formatNativePrice(1234.56, 'JPY', 'en-US', 'JPY')).toBe('¥1,235');
  });

  it('can show an explicit plus for changes and never a signed zero', () => {
    expect(formatNativePrice(1.5, 'USD', 'en-US', 'USD', undefined, true)).toBe('+\u00a0$1.50');
    expect(formatNativePrice(-1.5, 'USD', 'en-US', 'USD', undefined, true)).toBe(
      '\u2212\u00a0$1.50'
    );
    expect(formatNativePrice(-0.001, 'USD', 'en-US', 'USD', undefined, true)).toBe('$0.00');
  });

  it('returns em dash for non-finite values', () => {
    expect(formatNativePrice(NaN, 'USD', 'en-US', 'USD')).toBe('—');
  });

  it('drops decimals when the formatted value exceeds maxLength', () => {
    // cs-CZ: "1 234,56 $" (10 chars) and "1 234,6 $" (9) are too wide for an 8-char card
    expect(formatNativePrice(1234.56, 'USD', 'cs-CZ', 'USD', 8)).toBe('1\u00A0235\u00A0$');
  });

  it('keeps decimals when the value already fits maxLength', () => {
    expect(formatNativePrice(65.08, 'USD', 'cs-CZ', 'USD', 10)).toBe('65,08\u00A0$');
  });
});

describe('percentFromFraction', () => {
  it('converts a stored fraction string to a percent number', () => {
    expect(percentFromFraction('0.004400')).toBeCloseTo(0.44);
    expect(percentFromFraction(null)).toBeNull();
    expect(percentFromFraction('abc')).toBeNull();
  });
});

describe('formatMarketCap', () => {
  it('compacts large values', () => {
    expect(formatMarketCap('3120000000000', 'USD', 'en-US', 'USD')).toBe('$3.12T');
    expect(formatMarketCap(null, 'USD', 'en-US', 'USD')).toBeNull();
  });

  it('keeps an unknown currency code as a suffix of the compact number', () => {
    expect(formatMarketCap('3120000000000', 'notacur', 'en-US', undefined)).toBe('3.12T notacur');
  });

  it('uses plain compact notation when currency is null', () => {
    expect(formatMarketCap('3120000000000', null, 'en-US', undefined)).toBe('3.12T');
  });

  it('drops decimals when the compact value exceeds maxLength', () => {
    // cs-CZ: "327,06 mld. $" (13 chars) and "327,1 mld. $" (12) overflow a 10-char card
    expect(formatMarketCap('327060000000', 'USD', 'cs-CZ', 'USD', 10)).toBe('327\u00A0mld.\u00A0$');
  });

  it('keeps decimals when the compact value already fits maxLength', () => {
    expect(formatMarketCap('3120000000000', 'USD', 'en-US', 'USD', 12)).toBe('$3.12T');
  });

  it('steps down one decimal at a time, keeping as much precision as fits', () => {
    // cs-CZ 4.46e12: "4,46 bil. $" (11) is too long for 10, but "4,5 bil. $" (10)
    // fits — so it must not fall all the way to "4 bil. $"
    expect(formatMarketCap('4459835424768', 'USD', 'cs-CZ', 'USD', 10)).toBe(
      '4,5\u00A0bil.\u00A0$'
    );
  });
});

describe('CHART_PERIODS', () => {
  it('matches spec D9 order', () => {
    expect(CHART_PERIODS).toEqual(['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX']);
  });
});

describe('watchTargets', () => {
  it('lists the buy target first and judges each in its own direction', () => {
    const targets = watchTargets(118.6, '125', '160');
    expect(targets.map((t) => [t.kind, t.price, t.reached])).toEqual([
      ['buy', 125, true],
      ['sell', 160, false],
    ]);
    expect(targets[1].distance).toBeCloseTo(160 / 118.6 - 1);
  });
  it('skips a missing target and has no distance without a price', () => {
    expect(watchTargets(100, null, null)).toEqual([]);
    expect(watchTargets(null, '90', null)).toEqual([
      { kind: 'buy', price: 90, reached: false, distance: null },
    ]);
  });
});

describe('readTargetDraft', () => {
  it('reads a comma or a point and spaces, empty is no target', () => {
    expect(readTargetDraft('1 250,5')).toBe('1250.5');
    expect(readTargetDraft('170.')).toBe('170');
    expect(readTargetDraft(',5')).toBe('0.5');
    expect(readTargetDraft('  ')).toBeNull();
  });
  it('refuses what is not a positive number', () => {
    for (const bad of ['0', '-5', 'abc', '1.2.3', '2e2'])
      expect(readTargetDraft(bad)).toBeUndefined();
  });
});

describe('targetsOutOfOrder', () => {
  it('is true only when the buy target is not below the sell target', () => {
    expect(targetsOutOfOrder('150', '230')).toBe(false);
    expect(targetsOutOfOrder('230', '230')).toBe(true);
    expect(targetsOutOfOrder('240', '230')).toBe(true);
    expect(targetsOutOfOrder(null, '230')).toBe(false);
    expect(targetsOutOfOrder(undefined, '230')).toBe(false);
  });
});

describe('closestTarget', () => {
  it('prefers a reached target, then the one nearest the price', () => {
    expect(closestTarget(watchTargets(71.2, '60', '70'))?.kind).toBe('sell');
    expect(closestTarget(watchTargets(182.4, '170', '230'))?.kind).toBe('buy');
    expect(closestTarget([])).toBeNull();
  });
});

describe('targetReached', () => {
  it('a dip target is reached at or under the target', () => {
    expect(targetReached(845, 600, 'below')).toBe(false);
    expect(targetReached(600, 600, 'below')).toBe(true);
    expect(targetReached(598, 600, 'below')).toBe(true);
  });
  it('a rise target is reached at or over the target', () => {
    expect(targetReached(845, 900, 'above')).toBe(false);
    expect(targetReached(905, 900, 'above')).toBe(true);
  });
  it('a target without a direction keeps the old meaning (at or above)', () => {
    expect(targetReached(845, 600, null)).toBe(true);
  });
  it('is never reached without both numbers', () => {
    expect(targetReached(null, 600, 'below')).toBe(false);
    expect(targetReached(600, null, 'below')).toBe(false);
  });
});

describe('watchlist search and sort', () => {
  const row = (over: Partial<WatchedStockRow>): WatchedStockRow => ({
    id: over.ticker ?? 'X',
    ticker: 'X',
    buyTargetPrice: null,
    sellTargetPrice: null,
    notes: '',
    shortName: null,
    longName: null,
    currency: 'USD',
    currentPrice: '100',
    previousClose: '100',
    fiftyTwoWeekLow: '50',
    fiftyTwoWeekHigh: '150',
    exchange: null,
    priceFetchedAt: null,
    priceDate: null,
    heldInvestmentId: null,
    isHeld: false,
    followedAt: 0,
    ...over,
  });
  const apple = row({ ticker: 'AAPL', shortName: 'Apple Inc.', previousClose: '98' });
  const cez = row({ ticker: 'CEZ.PR', shortName: 'ČEZ', previousClose: '105', isHeld: true });
  const msft = row({ ticker: 'MSFT', longName: 'Microsoft Corporation', previousClose: null });
  const rows = [msft, cez, apple];
  const tickers = (list: WatchedStockRow[]) => list.map((r) => r.ticker);

  it('names a row by its short name, then the long name, then the ticker', () => {
    expect(watchedDisplayName(apple)).toBe('Apple Inc.');
    expect(watchedDisplayName(msft)).toBe('Microsoft Corporation');
    expect(watchedDisplayName(row({ ticker: 'ZZ' }))).toBe('ZZ');
  });

  it('filters by ticker or name, ignoring case and diacritics', () => {
    expect(tickers(filterWatchedRows(rows, 'cez'))).toEqual(['CEZ.PR']);
    expect(tickers(filterWatchedRows(rows, 'micro'))).toEqual(['MSFT']);
    expect(tickers(filterWatchedRows(rows, 'aapl'))).toEqual(['AAPL']);
    expect(filterWatchedRows(rows, '  ')).toEqual(rows);
  });

  it('sorts by name in both directions', () => {
    expect(tickers(sortWatchedRows(rows, 'name', 'asc', 'cs'))).toEqual(['AAPL', 'CEZ.PR', 'MSFT']);
    expect(tickers(sortWatchedRows(rows, 'name', 'desc', 'cs'))).toEqual([
      'MSFT',
      'CEZ.PR',
      'AAPL',
    ]);
  });

  it('sorts by the day change and keeps unknown changes last in both directions', () => {
    expect(tickers(sortWatchedRows(rows, 'change', 'desc', 'cs'))).toEqual([
      'AAPL',
      'CEZ.PR',
      'MSFT',
    ]);
    expect(tickers(sortWatchedRows(rows, 'change', 'asc', 'cs'))).toEqual([
      'CEZ.PR',
      'AAPL',
      'MSFT',
    ]);
  });

  it('sorts by the position in the 52-week range', () => {
    const low = row({ ticker: 'LOW', currentPrice: '60' });
    const high = row({ ticker: 'HIGH', currentPrice: '140' });
    const none = row({ ticker: 'NONE', fiftyTwoWeekHigh: null });
    expect(tickers(sortWatchedRows([none, low, high], 'range', 'desc', 'cs'))).toEqual([
      'HIGH',
      'LOW',
      'NONE',
    ]);
    expect(tickers(sortWatchedRows([none, high, low], 'range', 'asc', 'cs'))).toEqual([
      'LOW',
      'HIGH',
      'NONE',
    ]);
  });

  it('sorts by the distance left to the target, reached targets first, none last', () => {
    const near = row({ ticker: 'NEAR', sellTargetPrice: '105' });
    // The closer of two targets counts: the buy target 70 is 30 % away, the sell target 104 4 %.
    const far = row({ ticker: 'FAR', buyTargetPrice: '70' });
    const hit = row({ ticker: 'HIT', sellTargetPrice: '90' });
    const both = row({ ticker: 'BOTH', buyTargetPrice: '70', sellTargetPrice: '104' });
    const none = row({ ticker: 'NONE' });
    expect(tickers(sortWatchedRows([none, far, near, both, hit], 'target', 'asc', 'cs'))).toEqual([
      'HIT',
      'BOTH',
      'NEAR',
      'FAR',
      'NONE',
    ]);
    expect(tickers(sortWatchedRows([none, far, near, both, hit], 'target', 'desc', 'cs'))).toEqual([
      'FAR',
      'NEAR',
      'BOTH',
      'HIT',
      'NONE',
    ]);
  });

  it('sorts held stocks first, then by name', () => {
    expect(tickers(sortWatchedRows(rows, 'held', 'desc', 'cs'))).toEqual([
      'CEZ.PR',
      'AAPL',
      'MSFT',
    ]);
  });
});
