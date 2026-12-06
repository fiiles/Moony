import type { CashflowMonth } from '@shared/schema';
import { periodPace } from '@/utils/budget-pace';
import { currentMonthStart } from '@/utils/budget-goal-versions';

/** A period that holds today: its days so far (today included) and in all. */
export interface RunningPeriod {
  elapsedDays: number;
  days: number;
}

/**
 * A month, quarter or year that has not ended yet (spec A3): it reads "zatím", "za 6 dní z 31"
 * and has no savings rate. `null` for a finished or a future period. UTC days (ADR 0008).
 */
export function runningPeriod(
  start: number,
  end: number,
  now: Date = new Date()
): RunningPeriod | null {
  const pace = periodPace(start, end, now);
  return pace.isCurrent ? { elapsedDays: pace.elapsedDays, days: pace.days } : null;
}

export interface CashflowStatKeys {
  income: string;
  expenses: string;
  savings: string;
}

/** Keys (`reports` namespace) of the income, expenses and savings figures. */
export function cashflowStatKeys(running: boolean): CashflowStatKeys {
  return running
    ? {
        income: 'actuals.running.income',
        expenses: 'actuals.running.expenses',
        savings: 'actuals.running.savings',
      }
    : {
        income: 'actuals.stats.income',
        expenses: 'actuals.stats.expenses',
        savings: 'actuals.stats.savings',
      };
}

/** The kept part of the income (`net / totalIncome`), shown once the period has ended; `null` while it runs or without income. */
export function shownSavingsRate(
  totalIncome: number,
  net: number,
  running: boolean
): number | null {
  if (running || totalIncome <= 0) return null;
  return net / totalIncome;
}

/**
 * First day (UTC midnight) of the newest month before the current one with any income or
 * expenses in the report's twelve-month window — where "Poslední celý měsíc" leads; `null` when
 * the window has none.
 */
export function newestFinishedMonth(
  months: readonly Pick<CashflowMonth, 'month' | 'income' | 'expenses'>[],
  now: Date = new Date()
): number | null {
  const current = currentMonthStart(now);
  let newest: number | null = null;
  for (const m of months) {
    if (m.month >= current) continue;
    const hasData = (Number(m.income) || 0) !== 0 || (Number(m.expenses) || 0) !== 0;
    if (hasData && (newest === null || m.month > newest)) newest = m.month;
  }
  return newest;
}
