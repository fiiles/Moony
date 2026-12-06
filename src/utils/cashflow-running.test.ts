import { describe, expect, it } from 'vitest';
import {
  cashflowStatKeys,
  newestFinishedMonth,
  runningPeriod,
  shownSavingsRate,
} from './cashflow-running';

const utc = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 1000;
// Sunday 6 December 2026, the sample's first minute
const now = new Date(Date.UTC(2026, 11, 6, 10));

describe('runningPeriod', () => {
  it('counts the days of a month that has not ended, today included', () => {
    expect(runningPeriod(utc(2026, 12, 1), utc(2027, 1, 1) - 1, now)).toEqual({
      elapsedDays: 6,
      days: 31,
    });
  });

  it('is null for a finished and for a future month', () => {
    expect(runningPeriod(utc(2026, 11, 1), utc(2026, 12, 1) - 1, now)).toBeNull();
    expect(runningPeriod(utc(2027, 1, 1), utc(2027, 2, 1) - 1, now)).toBeNull();
  });

  it('treats a running quarter and a running year the same way', () => {
    expect(runningPeriod(utc(2026, 10, 1), utc(2027, 1, 1) - 1, now)).toEqual({
      elapsedDays: 67,
      days: 92,
    });
    expect(runningPeriod(utc(2026, 1, 1), utc(2027, 1, 1) - 1, now)).toEqual({
      elapsedDays: 340,
      days: 365,
    });
  });

  it('is still running on its last day', () => {
    const lastDay = new Date(Date.UTC(2026, 11, 31, 23));
    expect(runningPeriod(utc(2026, 12, 1), utc(2027, 1, 1) - 1, lastDay)).toEqual({
      elapsedDays: 31,
      days: 31,
    });
  });
});

describe('cashflowStatKeys', () => {
  it('labels the three figures "so far" while the period runs', () => {
    expect(cashflowStatKeys(true)).toEqual({
      income: 'actuals.running.income',
      expenses: 'actuals.running.expenses',
      savings: 'actuals.running.savings',
    });
  });

  it('keeps the plain labels for a finished period', () => {
    expect(cashflowStatKeys(false)).toEqual({
      income: 'actuals.stats.income',
      expenses: 'actuals.stats.expenses',
      savings: 'actuals.stats.savings',
    });
  });
});

describe('shownSavingsRate', () => {
  it('is the kept part of the income once the period has ended', () => {
    expect(shownSavingsRate(41200, 9870, false)).toBeCloseTo(0.2396, 4);
    expect(shownSavingsRate(1000, -250, false)).toBeCloseTo(-0.25);
  });

  it('is hidden while the period runs and without income', () => {
    expect(shownSavingsRate(41200, 9870, true)).toBeNull();
    expect(shownSavingsRate(0, -5, false)).toBeNull();
    expect(shownSavingsRate(-10, 5, false)).toBeNull();
  });
});

describe('newestFinishedMonth', () => {
  const month = (y: number, m: number, income: string, expenses: string) => ({
    month: utc(y, m, 1),
    income,
    expenses,
  });

  it('is the newest month before the current one with income or expenses', () => {
    const months = [
      month(2026, 9, '100', '50'),
      month(2026, 10, '0', '20'),
      month(2026, 11, '0', '0'),
      month(2026, 12, '0', '2420'),
    ];
    expect(newestFinishedMonth(months, now)).toBe(utc(2026, 10, 1));
  });

  it('counts a net refund as data', () => {
    expect(newestFinishedMonth([month(2026, 11, '0', '-35')], now)).toBe(utc(2026, 11, 1));
  });

  it('is null when no earlier month has data', () => {
    expect(
      newestFinishedMonth([month(2026, 11, '0', '0'), month(2026, 12, '10', '0')], now)
    ).toBeNull();
    expect(newestFinishedMonth([month(2026, 11, 'abc', '')], now)).toBeNull();
    expect(newestFinishedMonth([], now)).toBeNull();
  });
});
