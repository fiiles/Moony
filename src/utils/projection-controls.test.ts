import { describe, expect, it } from 'vitest';
import type { ProjectionSettings } from '@shared/schema';
import { toProjectionPoint } from './projection-assumptions';
import { resolveClassParams } from './projection-classes';
import {
  EMPTY_DRAFT,
  contributionRange,
  contributionScale,
  contributionStart,
  controlClasses,
  draftChanged,
  draftSettled,
  initialOpenClass,
  niceStep,
  overlaySettings,
  promptClass,
  rateRange,
  sliderRow,
  type Convert,
} from './projection-controls';

/** 25 CZK, 4.3 PLN and 1.1 USD per EUR; nothing for KWD. */
const PER_EUR: Record<string, number> = { EUR: 1, CZK: 25, PLN: 4.3, USD: 1.1 };
const convert: Convert = (amount, from, to) =>
  PER_EUR[from] && PER_EUR[to] ? (amount / PER_EUR[from]) * PER_EUR[to] : null;

const row = (
  assetType: ProjectionSettings['assetType'],
  patch: Partial<ProjectionSettings> = {}
): ProjectionSettings => ({
  id: '',
  assetType,
  yearlyGrowthRate: '',
  monthlyContribution: '0',
  contributionCurrency: 'EUR',
  enabled: true,
  ...patch,
});
const derived = { savingsRate: 1.25, bondsRate: 0 };
const zeroPoint = toProjectionPoint({
  date: 0,
  totalAssets: '0',
  totalLiabilities: '0',
  netWorth: '0',
  savings: '0',
  investments: '0',
  crypto: '0',
  bonds: '0',
  realEstate: '0',
  otherAssets: '0',
  loans: '0',
});

describe('rateRange', () => {
  it('is 0–12 % in half points', () => {
    expect(rateRange(7)).toEqual({ min: 0, max: 12, step: 0.5 });
    expect(rateRange(1.25)).toEqual({ min: 0, max: 12, step: 0.5 });
  });
  it('widens to hold a rate outside it', () => {
    expect(rateRange(-10)).toEqual({ min: -10, max: 12, step: 0.5 });
    expect(rateRange(20.2)).toEqual({ min: 0, max: 20.5, step: 0.5 });
  });
});

describe('niceStep', () => {
  it('rounds to 1, 2 or 5 times a power of ten', () => {
    expect([486, 22, 3200, 86, 230, 20, 8000, 1].map(niceStep)).toEqual([
      500, 20, 5000, 100, 200, 20, 10000, 1,
    ]);
  });
});

describe('contributionScale', () => {
  it('matches the prototype in CZK', () => {
    expect(contributionScale('CZK', convert)).toEqual({
      currency: 'CZK',
      step: 500,
      max: 30000,
      prompt: [2000, 5000, 10000],
    });
  });
  it('scales to the currency', () => {
    expect(contributionScale('EUR', convert)).toMatchObject({
      step: 20,
      max: 1200,
      prompt: [80, 200, 400],
    });
    expect(contributionScale('PLN', convert)).toMatchObject({
      step: 100,
      prompt: [400, 1000, 2000],
    });
  });
  it('is null without a rate', () => {
    expect(contributionScale('KWD', convert)).toBeNull();
  });
});

describe('contributionRange', () => {
  it('widens to hold a larger amount', () => {
    const czk = contributionScale('CZK', convert)!;
    expect(contributionRange(czk, 5000)).toEqual({ min: 0, max: 30000, step: 500 });
    expect(contributionRange(czk, 41200)).toEqual({ min: 0, max: 41500, step: 500 });
  });
});

describe('contributionStart', () => {
  const params = resolveClassParams(
    [
      row('investments', { monthlyContribution: '200', contributionCurrency: 'EUR' }),
      row('crypto', { monthlyContribution: '30', contributionCurrency: 'KWD' }),
    ],
    derived
  );
  it('shows a stored amount in the report currency', () => {
    expect(contributionStart(params[1], 'CZK', convert)).toEqual({ value: 5000, currency: 'CZK' });
  });
  it('keeps an amount it cannot convert in its own currency', () => {
    expect(contributionStart(params[2], 'CZK', convert)).toEqual({ value: 30, currency: 'KWD' });
  });
  it('starts at 0 in the report currency when nothing is stored', () => {
    expect(contributionStart(params[0], 'CZK', convert)).toEqual({ value: 0, currency: 'CZK' });
  });
});

describe('controlClasses and initialOpenClass', () => {
  const params = resolveClassParams(
    [row('crypto', { monthlyContribution: '50' }), row('bonds', { enabled: false })],
    derived
  );
  const today = { ...zeroPoint, savings: 48500, investments: 39823, bonds: 1000 };

  it('lists the active classes that hold something or receive a contribution', () => {
    expect(controlClasses(params, today, null).map((p) => p.cls.key)).toEqual([
      'savings',
      'investments',
      'crypto',
    ]);
  });
  it('keeps the open class listed', () => {
    expect(controlClasses(params, today, 'other_assets').map((p) => p.cls.key)).toEqual([
      'savings',
      'investments',
      'crypto',
      'other_assets',
    ]);
  });
  it('opens stocks first, else the first row, else nothing', () => {
    expect(initialOpenClass(controlClasses(params, today, null))).toBe('investments');
    expect(initialOpenClass(controlClasses(params, { ...zeroPoint, savings: 100 }, null))).toBe(
      'savings'
    );
    expect(initialOpenClass([])).toBeNull();
  });
});

describe('promptClass', () => {
  it('names the bank accounts while they are in the projection', () => {
    expect(promptClass(resolveClassParams([], derived))).toBe('savings');
  });
  it('falls back to the first active class that takes a contribution', () => {
    const params = resolveClassParams(
      [row('savings', { enabled: false }), row('investments', { enabled: false })],
      derived
    );
    expect(promptClass(params)).toBe('crypto');
  });
  it('is null when no class can take one', () => {
    const off = (['savings', 'investments', 'crypto', 'bonds', 'other_assets'] as const).map((k) =>
      row(k, { enabled: false })
    );
    expect(promptClass(resolveClassParams(off, derived))).toBeNull();
  });
});

describe('overlaySettings', () => {
  it('replaces the stored row of a class and adds a new one', () => {
    const stored = [
      row('savings', { monthlyContribution: '10' }),
      row('investments', { yearlyGrowthRate: '7' }),
    ];
    const result = overlaySettings(stored, [
      row('investments', { yearlyGrowthRate: '9' }),
      row('crypto', { monthlyContribution: '5' }),
    ]);
    expect(result.map((r) => [r.assetType, r.yearlyGrowthRate, r.monthlyContribution])).toEqual([
      ['savings', '', '10'],
      ['investments', '9', '0'],
      ['crypto', '', '5'],
    ]);
  });
});

describe('sliderRow', () => {
  it('stores an explicit rate and keeps the stored contribution as it is', () => {
    const current = row('savings', { monthlyContribution: '123.45', contributionCurrency: 'USD' });
    expect(sliderRow(current, 'savings', { field: 'rate', value: 2.5 }, 'CZK')).toEqual({
      ...current,
      yearlyGrowthRate: '2.5',
    });
  });
  it('stores a moved contribution in the slider’s currency and keeps a derived rate derived', () => {
    const current = row('savings', { monthlyContribution: '123.45', contributionCurrency: 'USD' });
    expect(
      sliderRow(current, 'savings', { field: 'contribution', value: 5000, currency: 'CZK' }, 'CZK')
    ).toEqual({
      ...current,
      monthlyContribution: '5000',
      contributionCurrency: 'CZK',
    });
  });
  it('starts a class without a stored row from the defaults', () => {
    expect(sliderRow(undefined, 'crypto', { field: 'rate', value: 12 }, 'CZK')).toEqual({
      id: '',
      assetType: 'crypto',
      yearlyGrowthRate: '12',
      monthlyContribution: '0',
      contributionCurrency: 'CZK',
      enabled: true,
    });
  });
});

describe('draftChanged and draftSettled', () => {
  it('collects one row per class and counts every change', () => {
    const one = draftChanged(EMPTY_DRAFT, row('savings', { monthlyContribution: '500' }));
    const two = draftChanged(one, row('savings', { monthlyContribution: '1000' }));
    expect(two.rows).toEqual([row('savings', { monthlyContribution: '1000' })]);
    expect(two.generation).toBe(2);
  });
  it('clears only when nothing changed since the save began', () => {
    const draft = draftChanged(EMPTY_DRAFT, row('savings'));
    expect(draftSettled(draft, draft.generation)).toEqual({
      rows: [],
      generation: draft.generation,
    });
    const newer = draftChanged(draft, row('crypto'));
    expect(draftSettled(newer, draft.generation)).toBe(newer);
  });
});
