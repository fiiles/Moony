/**
 * Pure helpers for the Stock Monitor (watchlist) domain.
 * All prices arrive as money-as-TEXT strings in the stock's native currency.
 */

import { currencyDecimals } from '@shared/currencies';
import type { TargetDirection, WatchedStockRow } from '@shared/schema';
import { getFormatters } from '@/lib/format';
import { matchesSearch } from '@/utils/holdings-search';

export const CHART_PERIODS = ['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX'] as const;
export type ChartPeriod = (typeof CHART_PERIODS)[number];

const DAY = 86_400;

/** How a session's day is written beside its move: "pá 4. 12.", "Fri, 12/4". */
export const SESSION_DAY_FORMAT: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'numeric',
};

/**
 * The UTC day (midnight, unix seconds) of the session a price comes from when that is before
 * today: the day change is then that session's move and is labelled with its date (spec A5).
 * `null` for a price set today or without a usable time.
 */
export function sessionDayBeforeToday(
  priceDate: number | null | undefined,
  now: Date = new Date()
): number | null {
  if (priceDate == null || !Number.isFinite(priceDate) || priceDate <= 0) return null;
  const day = Math.floor(priceDate / DAY) * DAY;
  const today = Math.floor(now.getTime() / 1000 / DAY) * DAY;
  return day < today ? day : null;
}

export interface DayChange {
  abs: number;
  pct: number;
}

/** Day change vs yesterday's close (spec D4). Null when inputs are unusable. */
export function dayChange(
  currentPrice: string | null,
  previousClose: string | null
): DayChange | null {
  const current = parseFloat(currentPrice ?? '');
  const previous = parseFloat(previousClose ?? '');
  if (!isFinite(current) || !isFinite(previous) || previous <= 0) return null;
  return { abs: current - previous, pct: ((current - previous) / previous) * 100 };
}

/**
 * Change of the current price against an arbitrary reference price (e.g. the
 * first data point of the selected chart horizon). Null when unusable.
 */
export function changeFromReference(current: number, reference: number): DayChange | null {
  if (!isFinite(current) || !isFinite(reference) || reference <= 0) return null;
  return { abs: current - reference, pct: ((current - reference) / reference) * 100 };
}

/**
 * Informative distance from the current price to the user's target, in
 * percent (positive = the price would have to rise). Whether the target is
 * reached depends on its direction, see `targetReached`.
 */
export function targetDistance(
  currentPrice: string | null,
  targetPrice: string | null
): number | null {
  const current = parseFloat(currentPrice ?? '');
  const target = parseFloat(targetPrice ?? '');
  if (!isFinite(current) || !isFinite(target) || current <= 0 || target <= 0) return null;
  return ((target - current) / current) * 100;
}

/** The two targets of a watch: the buy target waits for a dip, the sell target for a rise. */
export type TargetKind = 'buy' | 'sell';

/** What each kind of target waits for. */
export const TARGET_DIRECTION: Record<TargetKind, TargetDirection> = {
  buy: 'below',
  sell: 'above',
};

export interface WatchTarget {
  kind: TargetKind;
  price: number;
  /** The price has crossed the target in its direction. */
  reached: boolean;
  /** Distance from the current price as a ratio (+0.15 = the price has to rise 15 %); null without a price. */
  distance: number | null;
}

/** The set targets of a watch, buy first, judged against the current price. */
export function watchTargets(
  current: number | null,
  buyTargetPrice: string | null,
  sellTargetPrice: string | null
): WatchTarget[] {
  const known = current !== null && isFinite(current) && current > 0 ? current : null;
  const out: WatchTarget[] = [];
  for (const [kind, text] of [
    ['buy', buyTargetPrice],
    ['sell', sellTargetPrice],
  ] as const) {
    const price = parseFloat(text ?? '');
    if (!isFinite(price) || price <= 0) continue;
    out.push({
      kind,
      price,
      reached: targetReached(known, price, TARGET_DIRECTION[kind]),
      distance: known === null ? null : price / known - 1,
    });
  }
  return out;
}

/**
 * A typed target as the decimal text the backend stores ("1 250,5" → "1250.5"): `null` for an
 * empty field (no target), `undefined` when it is not a positive number.
 */
export function readTargetDraft(draft: string): string | null | undefined {
  const normalized = draft.replace(/\s/g, '').replace(',', '.');
  if (normalized === '') return null;
  if (!/^(\d+\.?\d*|\.\d+)$/.test(normalized)) return undefined;
  const text = normalized.replace(/\.$/, '').replace(/^\./, '0.');
  return parseFloat(text) > 0 ? text : undefined;
}

/** Both targets set with the buy target not below the sell target (the backend refuses it). */
export function targetsOutOfOrder(
  buy: string | null | undefined,
  sell: string | null | undefined
): boolean {
  return buy != null && sell != null && parseFloat(buy) >= parseFloat(sell);
}

/** The target that matters now: a reached one first, then the one closest to the price. */
export function closestTarget(targets: WatchTarget[]): WatchTarget | null {
  return (
    [...targets].sort(
      (a, b) =>
        Number(b.reached) - Number(a.reached) ||
        Math.abs(a.distance ?? Infinity) - Math.abs(b.distance ?? Infinity)
    )[0] ?? null
  );
}

/**
 * True once the price has crossed the target in its direction: at or under a
 * `below` target, at or over an `above` one (no direction = the old "above").
 */
export function targetReached(
  current: number | null,
  target: number | null,
  direction: TargetDirection | null
): boolean {
  if (current === null || target === null || !isFinite(current) || !isFinite(target)) return false;
  if (target <= 0) return false;
  return direction === 'below' ? current <= target : current >= target;
}

/**
 * Render with as many decimals as fit: starts at `decimals` and steps down one
 * at a time while the result is longer than `maxLength`. Without a maxLength
 * the preferred precision is kept as-is; when even 0 decimals is too long the
 * caller is expected to let the value wrap.
 */
function fitDecimals(
  build: (decimals: number) => string,
  decimals: number,
  maxLength?: number
): string {
  let result = build(decimals);
  if (maxLength == null) return result;
  for (let d = decimals - 1; d >= 0 && result.length > maxLength; d--) {
    result = build(d);
  }
  return result;
}

/**
 * Format a price in the stock's native currency (spec D5).
 * `maxLength` fits the result into a narrow container (e.g. a stat card) by
 * dropping the decimals rather than letting the value overflow; `signed` adds
 * an explicit "+" (change columns).
 */
export function formatNativePrice(
  value: number,
  currency: string | null,
  locale: string,
  /** The profile currency: the only one shown as a symbol, any other shows its ISO code. */
  mainCurrency: string | undefined,
  maxLength?: number,
  signed = false
): string {
  if (!isFinite(value)) return '—';
  const fmt = getFormatters(locale, mainCurrency);
  const build = (decimals: number) => fmt.money(value, currency ?? '', { decimals, signed });
  return fitDecimals(build, currencyDecimals(currency), maxLength);
}

/**
 * Newest price-fetch timestamp (unix seconds) across watchlist rows, or null
 * when nothing has been fetched yet — drives the "prices updated at" footnote.
 */
export function latestFetchedAt(rows: Array<{ priceFetchedAt: number | null }>): number | null {
  const stamps = rows.map((r) => r.priceFetchedAt).filter((t): t is number => t != null);
  return stamps.length > 0 ? Math.max(...stamps) : null;
}

/** trailing_dividend_yield is stored as a raw fraction string ("0.0044" = 0.44 %) */
export function percentFromFraction(fraction: string | null): number | null {
  const f = parseFloat(fraction ?? '');
  return isFinite(f) ? f * 100 : null;
}

/**
 * Compact market cap ("$3.12T"); null when absent.
 * `maxLength` fits the result into a narrow container by dropping the
 * decimals ("327,06 mld. US$" -> "327 mld. US$") rather than overflowing.
 */
export function formatMarketCap(
  marketCap: string | null,
  currency: string | null,
  locale: string,
  /** The profile currency: the only one shown as a symbol, any other shows its ISO code. */
  mainCurrency: string | undefined,
  maxLength?: number
): string | null {
  const v = parseFloat(marketCap ?? '');
  if (!isFinite(v)) return null;
  const fmt = getFormatters(locale, mainCurrency);
  const build = (decimals: number) => fmt.money(v, currency ?? '', { compact: true, decimals });
  return fitDecimals(build, 2, maxLength);
}

/** A watched stock's name in lists: the short name, then the long name, then the ticker. */
export function watchedDisplayName(row: WatchedStockRow): string {
  return row.shortName ?? row.longName ?? row.ticker;
}

/** The watchlist search: every word must match the ticker or a name (case and diacritics ignored). */
export function filterWatchedRows(rows: WatchedStockRow[], term: string): WatchedStockRow[] {
  if (!term.trim()) return rows;
  return rows.filter((row) => matchesSearch(term, [row.ticker, row.shortName, row.longName]));
}

export type WatchSortColumn = 'name' | 'change' | 'range' | 'target' | 'held';

const priceOf = (v: string | null) => {
  const n = parseFloat(v ?? '');
  return isFinite(n) ? n : null;
};

/** Where the price sits in its 52-week range: 0 at the low, 1 at the high. */
function rangePosition(row: WatchedStockRow): number | null {
  const current = priceOf(row.currentPrice);
  const low = priceOf(row.fiftyTwoWeekLow);
  const high = priceOf(row.fiftyTwoWeekHigh);
  if (current === null || low === null || high === null || high <= low) return null;
  return (current - low) / (high - low);
}

/** How far the price still has to move to its closest target, in percent; a reached target is 0. */
function targetGap(row: WatchedStockRow): number | null {
  const closest = closestTarget(
    watchTargets(priceOf(row.currentPrice), row.buyTargetPrice, row.sellTargetPrice)
  );
  if (closest === null || closest.distance === null) return null;
  return closest.reached ? 0 : Math.abs(closest.distance) * 100;
}

function sortValue(row: WatchedStockRow, column: Exclude<WatchSortColumn, 'name'>): number | null {
  switch (column) {
    case 'change':
      return dayChange(row.currentPrice, row.previousClose)?.pct ?? null;
    case 'range':
      return rangePosition(row);
    case 'target':
      return targetGap(row);
    case 'held':
      return row.isHeld ? 1 : 0;
  }
}

/**
 * Watchlist table order by a column head. Rows without a value for the column
 * (no price, no target) stay at the bottom in both directions; ties go by name.
 */
export function sortWatchedRows(
  rows: WatchedStockRow[],
  column: WatchSortColumn,
  direction: 'asc' | 'desc',
  locale: string
): WatchedStockRow[] {
  const sign = direction === 'asc' ? 1 : -1;
  const byName = (a: WatchedStockRow, b: WatchedStockRow) =>
    watchedDisplayName(a).localeCompare(watchedDisplayName(b), locale, { sensitivity: 'base' });
  return [...rows].sort((a, b) => {
    if (column === 'name') return sign * byName(a, b);
    const va = sortValue(a, column);
    const vb = sortValue(b, column);
    if (va === null || vb === null) {
      if (va !== vb) return va === null ? 1 : -1;
      return byName(a, b);
    }
    return sign * (va - vb) || byName(a, b);
  });
}
