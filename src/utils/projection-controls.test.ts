import { describe, expect, it } from 'vitest';
import type { PortfolioProjection, ProjectionSettings } from '@shared/schema';
import { resolveClassParams } from './projection-classes';
import {
  EMPTY_DRAFT,
  contributionRange,
  contributionScale,
  contributionSlider,
  draftAfterChange,
  paramsOfShownRuns,
  showsEmpty,
  slidersUsable,
  contributionStart,
  draftChanged,
  initialOpenClass,
  niceStep,
  overlaySettings,
  promptClass,
  rateRange,
  showsPrompt,
  sliderRow,
  stepDecimals,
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
/** A flat expected run: today's assets for `assets`, the same at the end, `contributions` set. */
function projection(contributions: number, endGrowth = 0, assets = 48500): PortfolioProjection {
  const point = (v: number) => ({
    date: 0,
    totalAssets: assets.toFixed(2),
    totalLiabilities: '0.00',
    netWorth: v.toFixed(2),
    savings: assets.toFixed(2),
    investments: '0.00',
    crypto: '0.00',
    bonds: '0.00',
    realEstate: '0.00',
    otherAssets: '0.00',
    loans: '0.00',
  });
  return {
    currency: 'EUR',
    fxQuality: { missingCurrencies: [], missingCount: 0, estimated: false },
    horizonYears: 10,
    viewType: 'yearly',
    timeline: [point(assets), point(assets + endGrowth)],
    projectedNetWorth: (assets + endGrowth).toFixed(2),
    totalContributions: contributions.toFixed(2),
    totalGrowth: '0.00',
    calculatedDefaults: { savingsRate: 0, bondsRate: 0 },
  };
}
const derived = { savingsRate: 1.25, bondsRate: 0 };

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

describe('initialOpenClass', () => {
  const params = resolveClassParams([], derived);
  const only = (...keys: string[]) => params.filter((p) => keys.includes(p.cls.key));

  it('opens stocks first, else the first row, else nothing', () => {
    expect(initialOpenClass(only('savings', 'investments', 'crypto'))).toBe('investments');
    expect(initialOpenClass(only('savings', 'crypto'))).toBe('savings');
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

describe('showsPrompt', () => {
  const flat = projection(0);
  const base = { mid: flat, fromDraft: false, draftFailed: false, target: 'savings' as const };
  it('shows for a flat result of stored values with a class to receive the amount', () => {
    expect(showsPrompt(base)).toBe(true);
  });
  it('waits for a result and for a class to receive the amount', () => {
    expect(showsPrompt({ ...base, mid: undefined })).toBe(false);
    expect(showsPrompt({ ...base, target: null })).toBe(false);
  });
  it('gives way to the chart while the shown runs come from unsaved values, or failed', () => {
    expect(showsPrompt({ ...base, fromDraft: true })).toBe(false);
    expect(showsPrompt({ ...base, draftFailed: true })).toBe(false);
  });
  it('is off once something grows, is contributed, or the profile is empty', () => {
    expect(showsPrompt({ ...base, mid: projection(1000) })).toBe(false);
    expect(showsPrompt({ ...base, mid: projection(0, 0, 0) })).toBe(false);
  });
});

describe('showsEmpty', () => {
  it('shows the empty state for stored empty results only', () => {
    const empty = projection(0, 0, 0);
    expect(showsEmpty({ mid: empty, fromDraft: false })).toBe(true);
    expect(showsEmpty({ mid: empty, fromDraft: true })).toBe(false);
  });
});

describe('paramsOfShownRuns', () => {
  const stored = [row('investments', { yearlyGrowthRate: '7' })];
  const draft = [row('investments', { yearlyGrowthRate: '2' })];
  const rateOf = (params: ReturnType<typeof paramsOfShownRuns>) =>
    params.find((p) => p.cls.key === 'investments')?.rate;

  it('reads the rows the shown draft result was calculated with', () => {
    expect(rateOf(paramsOfShownRuns(stored, draft, derived))).toBe(2);
  });
  it('reads the stored rows for the stored runs (no shown draft)', () => {
    expect(rateOf(paramsOfShownRuns(stored, [], derived))).toBe(7);
  });
});

describe('contributionScale prompt amounts', () => {
  it('offers round amounts per currency scale', () => {
    expect(contributionScale('CZK', convert)?.prompt).toEqual([2000, 5000, 10000]);
    expect(contributionScale('EUR', convert)?.prompt).toEqual([80, 200, 400]);
    expect(contributionScale('USD', convert)?.prompt).toEqual([80, 200, 400]);
    const perEur = (_: number, __: string, to: string) => (to === 'JPY' ? 3200 : null);
    expect(contributionScale('JPY', perEur)?.prompt).toEqual([20000, 50000, 100000]);
  });
  it('is null, so no amounts, without a rate', () => {
    expect(contributionScale('KWD', convert)).toBeNull();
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

describe('sliderRow enabled switch', () => {
  it('switches a class off or on and leaves everything else as stored', () => {
    const current = row('crypto', { yearlyGrowthRate: '7', monthlyContribution: '50' });
    expect(sliderRow(current, 'crypto', { field: 'enabled', value: false }, 'CZK')).toEqual({
      ...current,
      enabled: false,
    });
  });
  it('starts a class without a stored row from the defaults, switched off', () => {
    expect(sliderRow(undefined, 'bonds', { field: 'enabled', value: false }, 'EUR')).toEqual({
      id: '',
      assetType: 'bonds',
      yearlyGrowthRate: '',
      monthlyContribution: '0',
      contributionCurrency: 'EUR',
      enabled: false,
    });
  });
});

describe('draftChanged', () => {
  it('collects one row per class and counts every change', () => {
    const one = draftChanged(EMPTY_DRAFT, row('savings', { monthlyContribution: '500' }));
    const two = draftChanged(one, row('savings', { monthlyContribution: '1000' }));
    expect(two.rows).toEqual([row('savings', { monthlyContribution: '1000' })]);
    expect(two.generation).toBe(2);
  });
});

describe('sliderRow wire values', () => {
  it('stores money and rates without an exponent or a float tail', () => {
    const at = (value: number) =>
      sliderRow(undefined, 'savings', { field: 'contribution', value, currency: 'EUR' }, 'EUR');
    expect(at(0.1 + 0.2).monthlyContribution).toBe('0.3');
    expect(at(1234.5).monthlyContribution).toBe('1234.5');
    expect(at(60 * 0.1).monthlyContribution).toBe('6');
    expect(at(1e-9).monthlyContribution).toBe('0');
    expect(at(-5).monthlyContribution).toBe('0');
    const rate = sliderRow(undefined, 'savings', { field: 'rate', value: 7 * 0.15 }, 'EUR');
    expect(rate.yearlyGrowthRate).toBe('1.05');
  });
});

describe('draftAfterChange', () => {
  const stored = [row('crypto', { yearlyGrowthRate: '9' })];

  it('turns a change into the class row over the stored one and counts it', () => {
    const next = draftAfterChange(
      stored,
      EMPTY_DRAFT,
      'crypto',
      { field: 'rate', value: 4 },
      'EUR'
    );
    expect(next.rows).toEqual([row('crypto', { yearlyGrowthRate: '4' })]);
    expect(next.generation).toBe(1);
  });
  it('builds on the unsaved row of the same class, so one field keeps the other', () => {
    const first = draftAfterChange(
      stored,
      EMPTY_DRAFT,
      'crypto',
      { field: 'contribution', value: 50, currency: 'EUR' },
      'EUR'
    );
    const second = draftAfterChange(stored, first, 'crypto', { field: 'rate', value: 4 }, 'EUR');
    expect(second.rows).toEqual([
      row('crypto', { yearlyGrowthRate: '4', monthlyContribution: '50' }),
    ]);
  });
  it('keeps the other classes’ rows', () => {
    const first = draftAfterChange(
      stored,
      EMPTY_DRAFT,
      'savings',
      { field: 'rate', value: 2 },
      'EUR'
    );
    const second = draftAfterChange(stored, first, 'crypto', { field: 'rate', value: 4 }, 'EUR');
    expect(second.rows.map((r) => r.assetType).sort()).toEqual(['crypto', 'savings']);
  });
});

describe('contributionSlider', () => {
  const p = resolveClassParams(
    [row('savings', { monthlyContribution: '4000', contributionCurrency: 'CZK' })],
    derived
  )[0];

  it('starts in the report currency on its scale', () => {
    const slider = contributionSlider(p, 'CZK', convert);
    expect(slider?.start).toEqual({ value: 4000, currency: 'CZK' });
    expect(slider?.range).toEqual({ min: 0, max: 30000, step: 500 });
  });
  it('is null when the scale has no rate', () => {
    const kwd = resolveClassParams(
      [row('savings', { monthlyContribution: '40', contributionCurrency: 'KWD' })],
      derived
    )[0];
    expect(contributionSlider(kwd, 'CZK', convert)).toBeNull();
    // A rate-less report currency keeps the stored amount in its own currency, on that scale
    expect(contributionSlider(p, 'KWD', convert)?.start.currency).toBe('CZK');
  });
});

describe('draftAfterChange is idempotent', () => {
  it('does not count the same change twice', () => {
    const change = { field: 'rate', value: 4 } as const;
    const once = draftAfterChange([], EMPTY_DRAFT, 'crypto', change, 'EUR');
    expect(draftAfterChange([], once, 'crypto', change, 'EUR')).toBe(once);
  });
});

describe('slidersUsable', () => {
  it('is false for a switched-off class only', () => {
    const all = resolveClassParams([row('crypto', { enabled: false })], derived);
    const byKey = (k: string) => all.find((p) => p.cls.key === k)!;
    expect(slidersUsable(byKey('crypto'))).toBe(false);
    expect(slidersUsable(byKey('savings'))).toBe(true);
  });
});

describe('stepDecimals', () => {
  it('shows cents only for a fractional step', () => {
    expect(stepDecimals(500)).toBe(0);
    expect(stepDecimals(1)).toBe(0);
    expect(stepDecimals(0.5)).toBe(2);
    expect(stepDecimals(0.2)).toBe(2);
  });
});
