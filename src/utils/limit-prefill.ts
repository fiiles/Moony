/**
 * A new limit's suggested amount, the category it starts on and whether its period starts folded
 * (spec 2026-12-06 B4); shared by the desktop `BudgetGoalDialog` and the phone `BudgetLimitSheet`.
 */
import type { BudgetingReport } from '@shared/schema';
import { getUtcPeriodRange } from '@/utils/period';

/** A category's average monthly spending over the months observed, and how many those were. */
export interface LimitAverage {
  average: number;
  months: number;
}

/**
 * The hint's averages by category id (the dialog's `averages`): each expense category's total
 * over the completed months of the report. Empty — so that no hint claims anything — when the
 * report is missing or its numbers cannot be trusted (a missing rate, an invalid amount) or when
 * no completed month was observed.
 */
export function averagesByCategory(
  report: BudgetingReport | undefined
): ReadonlyMap<string, LimitAverage> {
  const averages = new Map<string, LimitAverage>();
  if (!report) return averages;
  const { missingFxCount, invalidAmountCount, observedCompletedMonths } = report.quality;
  if (missingFxCount > 0 || invalidAmountCount > 0 || observedCompletedMonths.length === 0) {
    return averages;
  }
  const months = observedCompletedMonths.length;
  for (const category of report.expenseCategories) {
    averages.set(category.categoryId, {
      average: (parseFloat(category.totalAmount) || 0) / months,
      months,
    });
  }
  return averages;
}

/** The six completed months before this one: from the first second of the first to the last of the sixth. */
export function averageWindow(now: Date = new Date()): { start: number; end: number } {
  return {
    start: getUtcPeriodRange('monthly', -6, now).start,
    end: getUtcPeriodRange('monthly', -1, now).end,
  };
}

/**
 * The step a suggested limit is rounded to: three significant figures (11 655 → 100, 386 → 1,
 * 1 234 567 → 10 000), never below one whole unit. Every currency is rounded by the size of the
 * amount, so a CZK, EUR or HUF limit each reads like a number a person would type.
 */
export function limitStep(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(1, 10 ** (Math.floor(Math.log10(value)) - 2));
}

/**
 * The amount a new limit opens with: the category's average over the finished months observed,
 * rounded by `limitStep`. Null (the field stays empty, as before) without an average, with no
 * finished month, with no spending, when the rounded amount is not above zero, or when the average
 * is in another currency than the limit (never carried over 1:1).
 */
export function prefillLimitAmount(
  average: LimitAverage | undefined,
  averageCurrency: string,
  limitCurrency: string
): number | null {
  if (!average || average.months < 1 || !(average.average > 0)) return null;
  if (averageCurrency !== limitCurrency) return null;
  const step = limitStep(average.average);
  const rounded = Math.round(average.average / step) * step;
  return rounded > 0 ? rounded : null;
}

/** The candidate with the highest average spend (first in `candidates` on a tie); null when none spent anything. */
export function topSpendCategory(
  averages: ReadonlyMap<string, LimitAverage>,
  candidates: readonly string[]
): string | null {
  let best: string | null = null;
  let bestAverage = 0;
  for (const id of candidates) {
    const value = averages.get(id)?.average ?? 0;
    if (value > bestAverage) {
      best = id;
      bestAverage = value;
    }
  }
  return best;
}

/**
 * Whether the limit form opens with its period folded under "Upřesnit období": when it starts this
 * month and has no end, the period says nothing the person needs to read.
 */
export function periodStartsFolded(period: {
  from: number | null;
  until: number | null;
  nowMonth: number;
}): boolean {
  return period.from === period.nowMonth && period.until === null;
}
