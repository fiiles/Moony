import { describe, expect, it } from 'vitest';
import type { MenuPreferences, PortfolioProjection, ProjectionSettings } from '@shared/schema';
import type { ProjectionRuns } from '@/utils/projection-band';
import { resolveClassParams } from '@/utils/projection-classes';
import {
  EMPTY_DRAFT,
  draftAfterChange,
  overlaySettings,
  type ControlClassKey,
  type ProjectionDraft,
  type SliderChange,
} from '@/utils/projection-controls';
import { contributionSlider } from '@/utils/projection-controls';
import {
  classSub,
  contributionChange,
  rowsToSave,
  projectionLoading,
  overviewProjectionSub,
  OVERVIEW_PROJECTION_YEARS,
  phoneOpenClass,
  phoneProjectionClasses,
  promptOffer,
  rowSliders,
  typedContribution,
  typedRate,
} from './phone-projection';

const row = (
  assetType: ProjectionSettings['assetType'],
  extra: Partial<ProjectionSettings> = {}
): ProjectionSettings => ({
  id: `id-${assetType}`,
  assetType,
  yearlyGrowthRate: '',
  monthlyContribution: '0',
  contributionCurrency: 'EUR',
  enabled: true,
  ...extra,
});
const stored = [
  row('investments', { yearlyGrowthRate: '7', monthlyContribution: '300' }),
  row('loans'),
];

const move = (draft: ProjectionDraft, key: ControlClassKey, change: SliderChange) =>
  draftAfterChange(stored, draft, key, change, 'CZK');

describe('the phone draft', () => {
  it('keeps the home row on a 20-year summary', () => {
    expect(OVERVIEW_PROJECTION_YEARS).toBe(20);
  });

  it('sends only the classes that were touched; the stored rows stand', () => {
    const draft = move(EMPTY_DRAFT, 'savings', { field: 'rate', value: 2 });
    expect(draft.rows.map((r) => r.assetType)).toEqual(['savings']);
    const laid = overlaySettings(stored, draft.rows);
    expect(laid.find((s) => s.assetType === 'investments')).toEqual(stored[0]);
    expect(laid.find((s) => s.assetType === 'savings')?.yearlyGrowthRate).toBe('2');
  });

  it('carries a moved deposit in the report currency and keeps the stored rate', () => {
    const draft = move(EMPTY_DRAFT, 'investments', {
      field: 'contribution',
      value: 5000,
      currency: 'CZK',
    });
    expect(draft.rows[0]).toMatchObject({
      assetType: 'investments',
      monthlyContribution: '5000',
      contributionCurrency: 'CZK',
      yearlyGrowthRate: '7',
    });
  });

  it('takes a class out of the projection and back, one row per class', () => {
    const off = move(EMPTY_DRAFT, 'crypto', { field: 'enabled', value: false });
    expect(off.rows).toHaveLength(1);
    expect(off.rows[0]?.enabled).toBe(false);
    const params = resolveClassParams(overlaySettings(stored, off.rows), {
      savingsRate: 1,
      bondsRate: 2,
    });
    expect(params.find((p) => p.cls.key === 'crypto')?.enabled).toBe(false);
    const on = move(off, 'crypto', { field: 'enabled', value: true });
    expect(on.rows).toHaveLength(1);
    expect(on.rows[0]?.enabled).toBe(true);
  });

  it('always passes the backend validation: at most 7 rows, one per class, finite numbers', () => {
    let draft = EMPTY_DRAFT;
    const keys: ControlClassKey[] = [
      'savings',
      'investments',
      'crypto',
      'bonds',
      'real_estate',
      'other_assets',
    ];
    for (const key of keys) {
      draft = move(draft, key, { field: 'rate', value: 7 * 0.15 });
      draft = move(draft, key, { field: 'contribution', value: 1234.5678, currency: 'CZK' });
      draft = move(draft, key, { field: 'enabled', value: false });
    }
    const laid = overlaySettings(stored, draft.rows);
    expect(laid.length).toBeLessThanOrEqual(7);
    expect(new Set(laid.map((s) => s.assetType)).size).toBe(laid.length);
    for (const s of draft.rows) {
      expect(Number.isFinite(Number(s.yearlyGrowthRate))).toBe(true);
      expect(s.monthlyContribution).toMatch(/^\d+(\.\d{1,2})?$/);
      expect(s.contributionCurrency).toBe('CZK');
    }
  });
});

const hasChanges = (...args: Parameters<typeof rowsToSave>) => rowsToSave(...args).length > 0;

describe('rowsToSave', () => {
  it('is false for an empty draft and for a slider dragged back to the stored value', () => {
    expect(hasChanges(stored, EMPTY_DRAFT)).toBe(false);
    const away = move(EMPTY_DRAFT, 'investments', { field: 'rate', value: 9 });
    expect(hasChanges(stored, away)).toBe(true);
    const back = move(away, 'investments', { field: 'rate', value: 7 });
    expect(hasChanges(stored, back)).toBe(false);
  });

  it('is true for a class that has no stored row yet', () => {
    const draft = move(EMPTY_DRAFT, 'crypto', { field: 'enabled', value: false });
    expect(hasChanges(stored, draft)).toBe(true);
  });

  it('is false again after a reset to the empty draft', () => {
    expect(hasChanges(stored, EMPTY_DRAFT)).toBe(false);
  });

  const calc = { savingsRate: 1, bondsRate: 2 };
  const draftOf = (...rows: ProjectionSettings[]): ProjectionDraft => ({ rows, generation: 1 });

  it('sees an enabled-only difference', () => {
    const base = stored[0] as ProjectionSettings;
    expect(hasChanges(stored, draftOf({ ...base, enabled: false }), calc)).toBe(true);
  });

  it('reads numbers as numbers: "0" and "0.00", and an empty rate against the derived one', () => {
    const base = stored[0] as ProjectionSettings;
    const zero = [row('savings', { monthlyContribution: '0', yearlyGrowthRate: '' })];
    expect(hasChanges(zero, draftOf({ ...zero[0]!, monthlyContribution: '0.00' }), calc)).toBe(
      false
    );
    // an explicit 7 held, the draft says "default" (7 for investments): the same rate
    expect(hasChanges(stored, draftOf({ ...base, yearlyGrowthRate: '' }), calc)).toBe(false);
    expect(hasChanges(stored, draftOf({ ...base, yearlyGrowthRate: '7.00' }), calc)).toBe(false);
  });

  it('is false for a row equal to the defaults of a class without a stored row', () => {
    expect(hasChanges(stored, draftOf(row('crypto', { yearlyGrowthRate: '7' })), calc)).toBe(false);
    expect(hasChanges(stored, draftOf(row('savings', { yearlyGrowthRate: '1' })), calc)).toBe(
      false
    );
    expect(hasChanges(stored, draftOf(row('crypto', { yearlyGrowthRate: '8' })), calc)).toBe(true);
  });

  it('ignores a currency that differs at an amount of 0 only', () => {
    const base = row('savings', { monthlyContribution: '0', contributionCurrency: 'EUR' });
    expect(hasChanges([base], draftOf({ ...base, contributionCurrency: 'CZK' }), calc)).toBe(false);
    const paid = { ...base, monthlyContribution: '500', contributionCurrency: 'CZK' };
    expect(hasChanges([base], draftOf(paid), calc)).toBe(true);
  });
});

const convert = (amount: number, from: string, to: string) =>
  from === to ? amount : from === 'EUR' && to === 'CZK' ? amount * 25 : null;
const params = resolveClassParams(stored, { savingsRate: 1, bondsRate: 2 });
const prefs: MenuPreferences = {
  loans: true,
  insurance: true,
  investments: true,
  bonds: true,
  realEstate: true,
  crypto: true,
  otherAssets: true,
  bankAccounts: true,
};

describe('phoneProjectionClasses', () => {
  const keys = (p: MenuPreferences | null | undefined) =>
    phoneProjectionClasses(params, p).map((c) => c.cls.key);

  it('lists all six in class order while every area is tracked or nothing is stored', () => {
    const all = ['savings', 'investments', 'crypto', 'bonds', 'real_estate', 'other_assets'];
    expect(keys(prefs)).toEqual(all);
    expect(keys(undefined)).toEqual(all);
  });

  it('leaves out a class whose area is off', () => {
    expect(keys({ ...prefs, bankAccounts: false })).not.toContain('savings');
    expect(keys({ ...prefs, realEstate: false })).not.toContain('real_estate');
    expect(keys({ ...prefs, investments: false, bonds: false, crypto: false })).toEqual([
      'savings',
      'real_estate',
    ]);
  });
});

describe('classSub', () => {
  const of = (key: ControlClassKey) => params.find((p) => p.cls.key === key)!;
  it('says off, growth only for real estate, growth with the deposit otherwise', () => {
    expect(classSub({ ...of('crypto'), enabled: false }, 'CZK', convert)).toEqual({ kind: 'off' });
    expect(classSub(of('real_estate'), 'CZK', convert)).toEqual({ kind: 'growth', rate: 3 });
    expect(classSub(of('investments'), 'CZK', convert)).toEqual({
      kind: 'growthDeposit',
      rate: 7,
      deposit: { value: 7500, currency: 'CZK' },
    });
  });

  it('shows a deposit with no rate in its own currency, never relabelled', () => {
    const sub = classSub(of('investments'), 'USD', convert);
    expect(sub).toMatchObject({ deposit: { value: 300, currency: 'EUR' } });
  });
});

describe('contributionChange', () => {
  const of = (key: ControlClassKey) => params.find((p) => p.cls.key === key)!;
  it('carries the slider own currency', () => {
    const inv = of('investments');
    expect(contributionChange(inv, contributionSlider(inv, 'CZK', convert), 5000)).toEqual({
      field: 'contribution',
      value: 5000,
      currency: 'CZK',
    });
    // No rate to the report currency: the slider stays in EUR and so does the change
    expect(contributionChange(inv, contributionSlider(inv, 'USD', convert), 100)).toMatchObject({
      currency: 'EUR',
    });
  });

  it('sends nothing for real estate or a slider that cannot move', () => {
    const re = of('real_estate');
    expect(contributionChange(re, contributionSlider(re, 'CZK', convert), 100)).toBeNull();
    expect(contributionChange(of('investments'), null, 100)).toBeNull();
  });
});

describe('phoneOpenClass', () => {
  const rows = phoneProjectionClasses(params, prefs);
  it('opens nothing on entry, the tapped row afterwards', () => {
    expect(phoneOpenClass(null, rows)).toBeNull();
    expect(phoneOpenClass('bonds', rows)).toBe('bonds');
  });

  it('opens nothing for a class that has no row', () => {
    const noSavings = rows.filter((r) => r.cls.key !== 'savings');
    expect(phoneOpenClass('savings', noSavings)).toBeNull();
  });
});

describe('promptOffer', () => {
  it('offers the three amounts of the scale, none without a rate', () => {
    expect(promptOffer('CZK', convert)).toEqual({ currency: 'CZK', amounts: [2000, 5000, 10000] });
    expect(promptOffer('USD', convert)).toBeNull();
  });
});

describe('overviewProjectionSub', () => {
  const pt = (nw: number) => ({
    date: 0,
    totalAssets: nw.toFixed(2),
    totalLiabilities: '0.00',
    netWorth: nw.toFixed(2),
    savings: nw.toFixed(2),
    investments: '0.00',
    crypto: '0.00',
    bonds: '0.00',
    realEstate: '0.00',
    otherAssets: '0.00',
    loans: '0.00',
  });
  const mid = (a: number, b: number, contributions = 0): PortfolioProjection => ({
    currency: 'EUR',
    fxQuality: { missingCurrencies: [], missingCount: 0, estimated: false },
    horizonYears: 20,
    viewType: 'yearly',
    timeline: [pt(a), pt(b)],
    projectedNetWorth: b.toFixed(2),
    totalContributions: contributions.toFixed(2),
    totalGrowth: '0.00',
    calculatedDefaults: { savingsRate: 0, bondsRate: 0 },
  });
  const runsOf = (m: PortfolioProjection): ProjectionRuns => ({ lo: m, mid: m, hi: m });

  it('is loading, then the 20-year net worth', () => {
    expect(overviewProjectionSub({ isLoading: true, runs: undefined })).toEqual({
      kind: 'loading',
    });
    expect(overviewProjectionSub({ isLoading: false, runs: runsOf(mid(100, 250, 50)) })).toEqual({
      kind: 'amount',
      amount: 250,
    });
  });

  it('is plain for a flat, an empty or a missing projection', () => {
    expect(overviewProjectionSub({ isLoading: false, runs: runsOf(mid(100, 100)) })).toEqual({
      kind: 'plain',
    });
    expect(overviewProjectionSub({ isLoading: false, runs: runsOf(mid(0, 0)) })).toEqual({
      kind: 'plain',
    });
    expect(overviewProjectionSub({ isLoading: false, runs: undefined })).toEqual({ kind: 'plain' });
  });
});

describe('rowSliders', () => {
  const of = (key: ControlClassKey) => params.find((p) => p.cls.key === key)!;
  const slider = (key: ControlClassKey, cur = 'CZK') => contributionSlider(of(key), cur, convert);

  it('lets an active class with a rate move both sliders', () => {
    expect(rowSliders(of('investments'), slider('investments'))).toEqual({
      rateDisabled: false,
      deposit: 'enabled',
      note: null,
    });
  });

  it('disables both sliders of a switched-off class and says why', () => {
    const off = { ...of('investments'), enabled: false };
    expect(rowSliders(off, slider('investments'))).toEqual({
      rateDisabled: true,
      deposit: 'disabled',
      note: 'off',
    });
  });

  it('disables only the deposit without a rate, with its own note', () => {
    expect(rowSliders(of('investments'), null)).toEqual({
      rateDisabled: false,
      deposit: 'disabled',
      note: 'noRate',
    });
  });

  it('has no deposit slider for real estate, off or on', () => {
    expect(rowSliders(of('real_estate'), null)).toEqual({
      rateDisabled: false,
      deposit: 'none',
      note: null,
    });
    expect(rowSliders({ ...of('real_estate'), enabled: false }, null)).toMatchObject({
      rateDisabled: true,
      deposit: 'none',
      note: 'off',
    });
  });
});

describe('projectionLoading', () => {
  it('waits for the runs and for the stored parameters', () => {
    expect(projectionLoading(false, false)).toBe(false);
    expect(projectionLoading(true, false)).toBe(true);
    // runs already cached, parameters still being read: no rows from defaults yet
    expect(projectionLoading(false, true)).toBe(true);
  });
});

describe('typedRate', () => {
  it('reads a typed percent in either decimal separator', () => {
    expect(typedRate('35', 'cs')).toBe(35);
    expect(typedRate('7,5', 'cs')).toBe(7.5);
    expect(typedRate('7.25 %', 'en')).toBe(7.25);
    expect(typedRate('-2', 'cs')).toBe(-2);
    expect(typedRate('12,345', 'cs')).toBe(12.35);
  });
  it('refuses what is not a rate', () => {
    expect(typedRate('', 'cs')).toBeNull();
    expect(typedRate('abc', 'cs')).toBeNull();
    expect(typedRate('-100', 'cs')).toBeNull();
    expect(typedRate('1001', 'cs')).toBeNull();
  });
});

describe('typedContribution', () => {
  it('reads a typed amount with grouping and decimals', () => {
    expect(typedContribution('80 000', 'cs')).toBe(80000);
    expect(typedContribution('1 250,5', 'cs')).toBe(1250.5);
    expect(typedContribution('0', 'cs')).toBe(0);
  });
  it('refuses a negative or unreadable amount', () => {
    expect(typedContribution('-500', 'cs')).toBeNull();
    expect(typedContribution('pět', 'cs')).toBeNull();
  });
});
