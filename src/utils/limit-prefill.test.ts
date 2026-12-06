import { describe, expect, it } from 'vitest';
import type { BudgetingReport, CategorySpendingSummary, ReportQuality } from '@shared/schema';
import {
  averageWindow,
  averagesByCategory,
  limitStep,
  periodStartsFolded,
  prefillLimitAmount,
  topSpendCategory,
} from './limit-prefill';

function quality(patch: Partial<ReportQuality> = {}): ReportQuality {
  return {
    missingFxCount: 0,
    missingFxCurrencies: [],
    estimatedFxCount: 0,
    observedCompletedMonths: [1_790_000_000, 1_792_600_000],
    partialMonthCount: 0,
    unobservedMonthCount: 0,
    invalidAmountCount: 0,
    ...patch,
  };
}

function category(categoryId: string, totalAmount: string): CategorySpendingSummary {
  return {
    budgetCurrency: null,
    budgetSpent: null,
    budgetLimitNative: null,
    budgetLimit: null,
    budgetLimitFxQuality: null,
    categoryId,
    categoryName: categoryId,
    categoryIcon: null,
    categoryColor: null,
    totalAmount,
    transactionCount: 1,
    budgetGoal: null,
    budgetPercentage: null,
  };
}

function report(patch: Partial<BudgetingReport> = {}): BudgetingReport {
  return {
    reportCurrency: 'CZK',
    bankCashMovement: '0',
    quality: quality(),
    nonconsumptionFlows: [],
    periodStart: 0,
    periodEnd: 0,
    timeframe: 'monthly',
    totalIncome: '0',
    totalExpenses: '0',
    netBalance: '0',
    incomeCategories: [],
    expenseCategories: [category('cat_groceries', '16000'), category('cat_fun', '0')],
    uncategorizedIncome: '0',
    uncategorizedExpenses: '0',
    uncategorizedTransactionCount: 0,
    uncategorizedExpenseTransactionCount: 0,
    ...patch,
  };
}

describe('averagesByCategory', () => {
  it('is empty while the report is missing', () => {
    expect(averagesByCategory(undefined).size).toBe(0);
  });

  it('is empty when a rate is missing, an amount is invalid or no month was observed', () => {
    expect(averagesByCategory(report({ quality: quality({ missingFxCount: 1 }) })).size).toBe(0);
    expect(averagesByCategory(report({ quality: quality({ invalidAmountCount: 2 }) })).size).toBe(
      0
    );
    expect(
      averagesByCategory(report({ quality: quality({ observedCompletedMonths: [] }) })).size
    ).toBe(0);
  });

  it('divides each expense category by the months observed', () => {
    const averages = averagesByCategory(report());
    expect(averages.get('cat_groceries')).toEqual({ average: 8000, months: 2 });
    expect(averages.get('cat_fun')).toEqual({ average: 0, months: 2 });
    expect(averages.get('cat_unknown')).toBeUndefined();
  });

  it('reads an unreadable total as no spending', () => {
    const averages = averagesByCategory(
      report({ expenseCategories: [category('cat_groceries', 'n/a')] })
    );
    expect(averages.get('cat_groceries')).toEqual({ average: 0, months: 2 });
  });
});

describe('averageWindow', () => {
  it('spans the six completed months before this one', () => {
    const window = averageWindow(new Date('2026-10-17T00:00:00Z'));
    expect(window.start).toBe(Date.UTC(2026, 3, 1) / 1000);
    expect(window.end).toBe(Date.UTC(2026, 8, 30, 23, 59, 59) / 1000);
  });

  it('crosses the year boundary', () => {
    const window = averageWindow(new Date('2026-02-03T12:00:00Z'));
    expect(window.start).toBe(Date.UTC(2025, 7, 1) / 1000);
    expect(window.end).toBe(Date.UTC(2026, 0, 31, 23, 59, 59) / 1000);
  });
});

describe('limitStep', () => {
  it('keeps three significant figures', () => {
    expect(limitStep(11_655)).toBe(100);
    expect(limitStep(386.4)).toBe(1);
    expect(limitStep(1_234_567)).toBe(10_000);
  });
  it('never rounds below one whole unit', () => {
    expect(limitStep(8.6)).toBe(1);
    expect(limitStep(0.4)).toBe(1);
  });
});

describe('prefillLimitAmount', () => {
  const avg = (average: number, months = 6) => ({ average, months });

  it('rounds the average to a sensible step for its size', () => {
    expect(prefillLimitAmount(avg(11_655), 'CZK', 'CZK')).toBe(11_700);
    expect(prefillLimitAmount(avg(386.4), 'EUR', 'EUR')).toBe(386);
    expect(prefillLimitAmount(avg(1_234_567), 'HUF', 'HUF')).toBe(1_230_000);
  });

  it('uses an average of fewer finished months the same way', () => {
    expect(prefillLimitAmount(avg(4_980, 2), 'CZK', 'CZK')).toBe(4_980);
  });

  it('leaves the field empty without a usable average', () => {
    expect(prefillLimitAmount(undefined, 'CZK', 'CZK')).toBeNull();
    expect(prefillLimitAmount(avg(0), 'CZK', 'CZK')).toBeNull();
    expect(prefillLimitAmount(avg(500, 0), 'CZK', 'CZK')).toBeNull();
    expect(prefillLimitAmount(avg(0.3), 'EUR', 'EUR')).toBeNull();
  });

  it('never carries an average into another currency', () => {
    expect(prefillLimitAmount(avg(500), 'EUR', 'CZK')).toBeNull();
  });
});

describe('topSpendCategory', () => {
  const averages = new Map([
    ['cat_food', { average: 11_655, months: 6 }],
    ['cat_fun', { average: 2_100, months: 6 }],
    ['cat_rent', { average: 15_000, months: 6 }],
  ]);
  it('picks the free category with the highest average', () => {
    expect(topSpendCategory(averages, ['cat_food', 'cat_fun'])).toBe('cat_food');
  });
  it('keeps the candidates order on a tie and skips categories without spending', () => {
    const tie = new Map([
      ['a', { average: 100, months: 1 }],
      ['b', { average: 100, months: 1 }],
      ['c', { average: 0, months: 1 }],
    ]);
    expect(topSpendCategory(tie, ['b', 'a'])).toBe('b');
    expect(topSpendCategory(tie, ['c'])).toBeNull();
  });
  it('has nothing to pick without averages', () => {
    expect(topSpendCategory(new Map(), ['cat_food'])).toBeNull();
  });
});

describe('periodStartsFolded', () => {
  const now = Date.UTC(2026, 11, 1) / 1000;
  it('folds a limit that starts this month and runs on', () => {
    expect(periodStartsFolded({ from: now, until: null, nowMonth: now })).toBe(true);
  });
  it('shows the period when it says something', () => {
    const november = Date.UTC(2026, 10, 1) / 1000;
    expect(periodStartsFolded({ from: november, until: null, nowMonth: now })).toBe(false);
    expect(periodStartsFolded({ from: now, until: now, nowMonth: now })).toBe(false);
    expect(periodStartsFolded({ from: null, until: null, nowMonth: now })).toBe(false);
  });
});
