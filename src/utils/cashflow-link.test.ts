import { describe, expect, it } from 'vitest';
import { cashflowMonthPath, monthFromSearch } from './cashflow-link';

describe('cashflow month link', () => {
  it('names the month of a day and reads it back as the month start', () => {
    const day = Date.UTC(2026, 10, 30) / 1000;
    expect(cashflowMonthPath(day)).toBe('/reports/cashflow?month=2026-11');
    expect(monthFromSearch('?month=2026-11')).toBe(Date.UTC(2026, 10, 1) / 1000);
  });
  it('ignores a missing or unreadable month', () => {
    expect(monthFromSearch('')).toBeNull();
    expect(monthFromSearch('?month=2026-13')).toBeNull();
    expect(monthFromSearch('?month=nov')).toBeNull();
  });
});
