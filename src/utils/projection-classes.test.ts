import { describe, expect, it } from 'vitest';
import type { ProjectionSettings } from '@shared/schema';
import { PROJECTION_CLASSES, resolveClassParams } from './projection-classes';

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
const derived = { savingsRate: 1.5, bondsRate: 4 };

describe('resolveClassParams', () => {
  it('gives every class its default when nothing is stored', () => {
    const params = resolveClassParams([], derived);
    expect(params.map((p) => p.cls.key)).toEqual(PROJECTION_CLASSES.map((c) => c.key));
    expect(params.map((p) => p.rate)).toEqual([1.5, 7, 7, 4, 3, 0]);
    expect(params.every((p) => p.derived && p.enabled && p.contribution === 0)).toBe(true);
  });

  it('reads a stored rate (an explicit 0 included), the contribution and the switch', () => {
    const params = resolveClassParams(
      [
        row('savings', {
          yearlyGrowthRate: '0',
          monthlyContribution: '250',
          contributionCurrency: 'CZK',
        }),
        row('crypto', { enabled: false }),
      ],
      derived
    );
    expect(params[0]).toMatchObject({
      rate: 0,
      derived: false,
      contribution: 250,
      contributionCurrency: 'CZK',
      enabled: true,
    });
    expect(params[2]).toMatchObject({ rate: 7, derived: true, enabled: false });
  });

  it('never gives property a contribution', () => {
    const params = resolveClassParams(
      [row('real_estate', { monthlyContribution: '900' })],
      derived
    );
    expect(params[4]).toMatchObject({ contribution: 0, contributionCurrency: '' });
  });
});
