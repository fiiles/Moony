import { describe, expect, it } from 'vitest';
import type { ProjectionSettings } from '@shared/schema';
import { resolveClassParams } from '@/utils/projection-classes';
import {
  EMPTY_DRAFT,
  draftAfterChange,
  overlaySettings,
  type ControlClassKey,
  type ProjectionDraft,
  type SliderChange,
} from '@/utils/projection-controls';
import { hasDraftChanges, PHONE_PROJECTION_YEARS } from './phone-projection';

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
  it('has a fixed 20-year horizon', () => {
    expect(PHONE_PROJECTION_YEARS).toBe(20);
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

describe('hasDraftChanges', () => {
  it('is false for an empty draft and for a slider dragged back to the stored value', () => {
    expect(hasDraftChanges(stored, EMPTY_DRAFT)).toBe(false);
    const away = move(EMPTY_DRAFT, 'investments', { field: 'rate', value: 9 });
    expect(hasDraftChanges(stored, away)).toBe(true);
    const back = move(away, 'investments', { field: 'rate', value: 7 });
    expect(hasDraftChanges(stored, back)).toBe(false);
  });

  it('is true for a class that has no stored row yet', () => {
    const draft = move(EMPTY_DRAFT, 'crypto', { field: 'enabled', value: false });
    expect(hasDraftChanges(stored, draft)).toBe(true);
  });

  it('is false again after a reset to the empty draft', () => {
    expect(hasDraftChanges(stored, EMPTY_DRAFT)).toBe(false);
  });
});
