import type { PortfolioHistoryPoint, PortfolioHistoryResponse } from '@shared/schema';
import type { LinePoint } from '@/components/charts/MoonyLineChart';
import { shortHistoryBaseDay } from '@/utils/change-base';
import { utcDayFloor } from '@/utils/chart-axis';
import { amountOf } from '@/utils/positions';
import { periodChange, type PeriodChange } from './change';

/** The classes of the portfolio history a class page draws (the desktop trend card's types). */
export type TrendClass = 'investments' | 'crypto' | 'realEstate' | 'otherAssets' | 'savings';

/**
 * The part of a history day a class page shows (report currency); `null` when nothing in it could
 * be converted that day. `PortfolioTrendCard`'s `historyValue` as a pure function: real estate is
 * the personal and the investment part together, and unknown when either is.
 */
export function classHistoryValue(point: PortfolioHistoryPoint, cls: TrendClass): number | null {
  switch (cls) {
    case 'investments':
      return amountOf(point.totalInvestments);
    case 'crypto':
      return amountOf(point.totalCrypto);
    case 'otherAssets':
      return amountOf(point.totalOtherAssets);
    case 'savings':
      return amountOf(point.totalSavings);
    case 'realEstate': {
      const personal = amountOf(point.totalRealEstatePersonal);
      const investment = amountOf(point.totalRealEstateInvestment);
      return personal === null || investment === null ? null : personal + investment;
    }
  }
}

/**
 * The line of a class page: the recorded days of the class and today's value as its last point
 * (the desktop trend card's `points`). A history in another currency than `mainCurrency` (still
 * the previous one while a currency change settles) must not meet today's value, so it gives no
 * days. A day whose class could not be converted is left out, not plotted as a drop to 0; an
 * unknown `todayValue` leaves today out as well.
 */
export function classTrendPoints(
  history: Pick<PortfolioHistoryResponse, 'currency' | 'points'> | undefined,
  cls: TrendClass,
  mainCurrency: string,
  todayValue: number | null,
  nowSec: number
): LinePoint[] {
  const days = history !== undefined && history.currency === mainCurrency ? history.points : [];
  const points = days.flatMap((day) => {
    const value = classHistoryValue(day, cls);
    return value === null ? [] : [{ t: day.recordedAt, value }];
  });
  const today = utcDayFloor(nowSec);
  if (todayValue === null) return points.filter((point) => utcDayFloor(point.t) !== today);
  const last = points[points.length - 1];
  if (last !== undefined && utcDayFloor(last.t) === today) {
    return [...points.slice(0, -1), { ...last, value: todayValue }];
  }
  return [...points, { t: Math.floor(nowSec), value: todayValue }];
}

/**
 * The line of a card that sits beside the class's own page: it starts where the class is first held,
 * as the page's line does (its history starts at the first trade). Days before that carry a class
 * total of 0, which would draw a flat line at 0 and give a change without a ratio. A class with
 * fewer than two points of holding has no line.
 */
export function heldTrendPoints(points: readonly LinePoint[]): LinePoint[] {
  const first = points.findIndex((point) => point.value > 0);
  if (first === -1) return [];
  const held = points.slice(first);
  return held.length < 2 ? [] : held;
}

/**
 * The line of a class as its card on Majetek and its own page draw it: `classTrendPoints` from the
 * class's first holding within the chosen period (`heldTrendPoints`). Both read it through this one
 * function, so for the same period they start on the same day and show the same change; the
 * "since" wording then follows from `trendChangeBase` against the period's own start.
 * Per period: a class held since before the period keeps its whole line; one first held inside it
 * (also after a sell-out or a 0 row on the first trade day) starts at that holding; "Vše" starts at
 * the first holding. Under two held points there is no line.
 */
export function heldClassTrend(
  history: Pick<PortfolioHistoryResponse, 'currency' | 'points'> | undefined,
  cls: TrendClass,
  mainCurrency: string,
  todayValue: number | null,
  nowSec: number
): LinePoint[] {
  return heldTrendPoints(classTrendPoints(history, cls, mainCurrency, todayValue, nowSec));
}

/** The last point against the first: the change a period's hero line says. `null` under two points. */
export function pointsChange(points: readonly LinePoint[]): PeriodChange | null {
  if (points.length < 2) return null;
  return periodChange(points[points.length - 1].value, points[0].value);
}

/**
 * The day a period's change is really measured from when the line starts later than the period
 * (a portfolio younger than "30 dní"), or `null` when it reaches back to the period's start —
 * as Majetek and Přehled say it ("vs 3. 10." against "over 30 days"). `periodStart` is the start
 * of the period itself, not clamped to the first trade; "Vše" has none and is labelled "since the
 * first record" anyway.
 */
export function trendChangeBase(
  points: readonly LinePoint[],
  periodStart: number | undefined
): number | null {
  return shortHistoryBaseDay(periodStart, points[0]?.t);
}
