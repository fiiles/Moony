/**
 * Calendar periods in UTC.
 *
 * Moony stores every day-granular date (bank transaction booking dates, CSV
 * imports, manual entries, investment transactions) as the UTC midnight epoch
 * of that calendar day (ADR 0008). Period boundaries must therefore be
 * computed in UTC as well — computing them in local time drops the last day of
 * every month/quarter/year for users east of UTC and the first day for users
 * west of it.
 *
 * All timestamps are unix seconds. `end` is inclusive (23:59:59 UTC of the
 * last day), matching the backend's `booking_date <= end` filters.
 */

export type PeriodTimeframe = 'monthly' | 'quarterly' | 'yearly';

export interface UtcPeriodRange {
  /** First second of the period (UTC midnight of its first day). */
  start: number;
  /** Last second of the period (23:59:59 UTC of its last day). */
  end: number;
  /** Same instant as `start`, for UTC-aware label formatting. */
  startDate: Date;
  /** UTC midnight of the last day of the period, for labels. */
  endDate: Date;
}

const SECOND = 1000;

/**
 * Period containing `now` shifted by `offset` periods (0 = current,
 * -1 = previous, 1 = next), computed from the UTC calendar.
 */
export function getUtcPeriodRange(
  timeframe: PeriodTimeframe,
  offset: number,
  now: Date = new Date()
): UtcPeriodRange {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();

  let startMs: number;
  let nextStartMs: number;

  if (timeframe === 'monthly') {
    startMs = Date.UTC(year, month + offset, 1);
    nextStartMs = Date.UTC(year, month + offset + 1, 1);
  } else if (timeframe === 'quarterly') {
    const quarterStartMonth = Math.floor(month / 3) * 3 + offset * 3;
    startMs = Date.UTC(year, quarterStartMonth, 1);
    nextStartMs = Date.UTC(year, quarterStartMonth + 3, 1);
  } else {
    startMs = Date.UTC(year + offset, 0, 1);
    nextStartMs = Date.UTC(year + offset + 1, 0, 1);
  }

  return {
    start: startMs / SECOND,
    end: nextStartMs / SECOND - 1,
    startDate: new Date(startMs),
    endDate: new Date(nextStartMs - 86_400 * SECOND),
  };
}

/** File-name stem of a period starting on `startDate`: `2026`, `2026-q4` or `2026-10`. */
/**
 * Monthly offset (0 = current month, -1 = previous, …) of the month containing
 * the UTC day `day`; a future day counts as the current month.
 */
export function monthOffsetOf(day: number, now: Date = new Date()): number {
  const date = new Date(day * SECOND);
  const months =
    (date.getUTCFullYear() - now.getUTCFullYear()) * 12 + date.getUTCMonth() - now.getUTCMonth();
  return Math.min(0, months);
}

/** UTC midnight (unix seconds) of an ISO `YYYY-MM-DD` date. */
export function utcDayStart(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / SECOND;
}

/** Last second (23:59:59 UTC) of an ISO `YYYY-MM-DD` date. */
export function utcDayEnd(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d + 1) / SECOND - 1;
}

/** `YYYY-MM-DD` of the UTC calendar day containing a unix-seconds timestamp. */
export function isoDateFromUtcTimestamp(ts: number): string {
  return new Date(ts * SECOND).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` of today's UTC calendar day. */
export function todayIsoUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * `YYYY-MM-DD` of the person's LOCAL calendar day (what a date field's `max` and a "not in the
 * future" check mean to them). Not the UTC day: someone ahead of UTC would be refused their own
 * today for the first hours of it. Writes that need the UTC day keep `todayIsoUtc`.
 */
export function todayIsoLocal(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Every horizon a value-over-time chart can offer, in display order. */
export const ALL_CHART_PERIODS = ['30D', '90D', 'YTD', '1Y', '5Y', 'All'] as const;
export type ChartPeriod = (typeof ALL_CHART_PERIODS)[number];

/**
 * The horizons of every value-over-time chart: the dashboard, the list trend
 * cards and the position and account details.
 */
export const CHART_PERIODS: readonly ChartPeriod[] = ['30D', '90D', 'YTD', '1Y', 'All'];

const DAY = 86_400;

/**
 * First UTC day (unix seconds) a chart of `period` shows. Rolling periods
 * count whole days back from today's UTC day, YTD starts on 1 January UTC (on
 * 1 January itself on 31 December, so the window is never a single day) and
 * "All" starts on `earliest` (open, `undefined`, without it). The start never
 * precedes `earliest`, the first day with data. The result only changes when
 * the UTC day does, so query keys built from it stay stable.
 */
export function chartPeriodStart(
  period: ChartPeriod,
  nowSec: number,
  earliest?: number
): number | undefined {
  const today = Math.floor(nowSec / DAY) * DAY;
  const floor = earliest !== undefined ? Math.floor(earliest / DAY) * DAY : undefined;
  let start: number | undefined;
  switch (period) {
    case '30D':
      start = today - 30 * DAY;
      break;
    case '90D':
      start = today - 90 * DAY;
      break;
    case 'YTD':
      // On 1 January the year has no day behind it yet: show it against the year end
      start = Math.min(
        Date.UTC(new Date(today * SECOND).getUTCFullYear(), 0, 1) / SECOND,
        today - DAY
      );
      break;
    case '1Y':
      start = today - 365 * DAY;
      break;
    case '5Y':
      start = today - 5 * 365 * DAY;
      break;
    case 'All':
      start = undefined;
      break;
  }
  if (start === undefined) return floor;
  return floor !== undefined && floor > start ? floor : start;
}
