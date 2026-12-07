import { describe, expect, it } from 'vitest';
import { classRowState, propertyChange, visibleClasses, INVESTMENT_CLASSES } from './wealth-rows';

const DAY = 86_400;
const T = Date.UTC(2026, 9, 16) / 1000;

describe('visibleClasses', () => {
  it('keeps the spec order and drops hidden classes; the optional flags default to shown', () => {
    expect(INVESTMENT_CLASSES).toEqual(['investments', 'crypto', 'bonds', 'otherAssets']);
    expect(visibleClasses({ investments: true, bonds: true })).toEqual([
      'investments',
      'crypto',
      'bonds',
      'otherAssets',
    ]);
    expect(
      visibleClasses({ investments: true, bonds: false, crypto: false, otherAssets: true })
    ).toEqual(['investments', 'otherAssets']);
  });
});

describe('propertyChange', () => {
  it('is the last revaluation against the one before it, dated by the last', () => {
    expect(
      propertyChange([
        { valuedAt: T - 400 * DAY, value: '2823000' },
        { valuedAt: T - 11 * DAY, value: '2860000' },
      ])
    ).toEqual({ ratio: 37_000 / 2_823_000, day: T - 11 * DAY });
  });
  it('has no ratio with one valuation or a zero base, and is null with none; order does not matter', () => {
    expect(propertyChange([{ valuedAt: T, value: '100' }])).toEqual({ ratio: null, day: T });
    expect(
      propertyChange([
        { valuedAt: T - DAY, value: '0' },
        { valuedAt: T, value: '5' },
      ])
    ).toEqual({ ratio: null, day: T });
    expect(
      propertyChange([
        { valuedAt: T, value: '5' },
        { valuedAt: T - DAY, value: '4' },
      ])
    ).toEqual({ ratio: 0.25, day: T });
    expect(propertyChange([])).toBeNull();
  });
});

describe('classRowState', () => {
  it('is empty only without any record and without a value', () => {
    expect(classRowState({ records: 0, value: 0, unknown: false })).toBe('empty');
  });
  it('keeps a class with only closed or matured records reachable: records, not open ones, decide', () => {
    expect(classRowState({ records: 3, value: 0, unknown: false })).toBe('valued');
    expect(classRowState({ records: 0, value: 5, unknown: false })).toBe('valued');
  });
  it('is unknown when held but nothing converted, however many records there are', () => {
    expect(classRowState({ records: 2, value: 0, unknown: true })).toBe('unknown');
    expect(classRowState({ records: 0, value: 0, unknown: true })).toBe('unknown');
  });
  it('is never empty while the class list is still being read (E1)', () => {
    expect(classRowState({ records: 0, value: 0, unknown: false, loading: true })).toBe('valued');
    expect(classRowState({ records: 0, value: 0, unknown: true, loading: true })).toBe('unknown');
  });
});
