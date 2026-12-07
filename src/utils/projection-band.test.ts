import { describe, expect, it } from 'vitest';
import type { PortfolioProjection, ProjectionTimelinePoint } from '@shared/schema';
import { resolveClassParams } from './projection-classes';
import { toProjectionPoint } from './projection-assumptions';
import {
  bandInputs,
  isEmptyProjection,
  isTooLittleData,
  monthsPerPoint,
  pickRuns,
  projectionScreen,
  projectionBaseKey,
  projectionViewType,
  toBand,
  weightedRate,
  type ProjectionRuns,
} from './projection-band';

function point(netWorth: number, assets = netWorth, liabilities = 0): ProjectionTimelinePoint {
  const t = (v: number) => v.toFixed(2);
  return {
    date: 0,
    totalAssets: t(assets),
    totalLiabilities: t(liabilities),
    netWorth: t(netWorth),
    savings: t(assets),
    investments: '0.00',
    crypto: '0.00',
    bonds: '0.00',
    realEstate: '0.00',
    otherAssets: '0.00',
    loans: t(liabilities),
  };
}

function projection(
  timeline: ProjectionTimelinePoint[],
  totalContributions = 0,
  horizonYears = 1,
  viewType: 'monthly' | 'yearly' = 'yearly'
): PortfolioProjection {
  return {
    currency: 'EUR',
    fxQuality: { missingCurrencies: [], missingCount: 0, estimated: false },
    horizonYears,
    viewType,
    timeline,
    projectedNetWorth: timeline[timeline.length - 1]?.netWorth ?? '0.00',
    totalContributions: totalContributions.toFixed(2),
    totalGrowth: '0.00',
    calculatedDefaults: { savingsRate: 0, bondsRate: 0 },
  };
}

describe('projectionViewType and monthsPerPoint', () => {
  it('uses monthly points up to ten years and yearly points beyond', () => {
    expect([5, 10, 20, 30].map(projectionViewType)).toEqual([
      'monthly',
      'monthly',
      'yearly',
      'yearly',
    ]);
    expect(monthsPerPoint('monthly')).toBe(1);
    expect(monthsPerPoint('yearly')).toBe(12);
  });
});

describe('bandInputs', () => {
  it('asks for the same projection at −2, 0 and +2 percentage points', () => {
    const settings = [
      {
        id: '',
        assetType: 'savings' as const,
        yearlyGrowthRate: '3',
        monthlyContribution: '100',
        contributionCurrency: 'EUR',
        enabled: true,
      },
    ];
    const base = {
      horizonYears: 20,
      viewType: 'yearly' as const,
      excludePersonalRealEstate: true,
      settings,
    };
    expect(bandInputs(base).map((i) => i.rateShift)).toEqual([-2, 0, 2]);
    expect(
      bandInputs(base).every((i) => i.horizonYears === 20 && i.excludePersonalRealEstate === true)
    ).toBe(true);
    // The unsaved parameters ride along on all three runs
    expect(bandInputs(base).every((i) => i.settings === settings)).toBe(true);
  });
});

describe('toBand', () => {
  it('turns three runs into the band, the base line and the summary', () => {
    const band = toBand({
      lo: projection([point(1000), point(1100)], 120),
      mid: projection([point(1000), point(1300)], 120),
      hi: projection([point(1000), point(1500)], 120),
    });
    expect(band.points).toEqual([
      { x: 0, value: 1000, lo: 1000, hi: 1000, base: 1000 },
      // today's assets + 10 a month × 12 months, no loans
      { x: 1, value: 1300, lo: 1100, hi: 1500, base: 1120 },
    ]);
    expect(band).toMatchObject({
      today: 1000,
      projected: 1300,
      delta: 300,
      lastLo: 1100,
      lastHi: 1500,
      contributions: 120,
      monthlyContribution: 10,
      returns: 180,
    });
  });

  it('subtracts the loans left at each point from the base line (monthly points)', () => {
    const mid = projection(
      [point(500, 1000, 500), point(560, 1050, 490), point(620, 1100, 480)],
      120,
      1,
      'monthly'
    );
    const band = toBand({ lo: mid, mid, hi: mid });
    expect(band.points.map((p) => p.base)).toEqual([500, 520, 540]);
  });

  it('falls back to the expected value where a scenario run has no point', () => {
    const band = toBand({
      lo: projection([point(1000)]),
      mid: projection([point(1000), point(1300)]),
      hi: projection([point(1000)]),
    });
    expect(band.points[1]).toMatchObject({ lo: 1300, hi: 1300 });
    expect(band.lastLo).toBe(1000);
  });

  it('is empty for an empty timeline', () => {
    const empty = projection([]);
    expect(toBand({ lo: empty, mid: empty, hi: empty })).toMatchObject({
      points: [],
      today: 0,
      projected: 0,
    });
  });
});

describe('isEmptyProjection', () => {
  it('is true only with no assets, no liabilities and no contributions', () => {
    expect(isEmptyProjection(projection([point(0), point(0)]))).toBe(true);
    expect(isEmptyProjection(projection([point(0), point(1200)], 1200))).toBe(false);
    expect(isEmptyProjection(projection([point(100), point(100)]))).toBe(false);
    expect(isEmptyProjection(projection([point(-500, 0, 500), point(0, 0, 0)]))).toBe(false);
  });
});

describe('isTooLittleData', () => {
  it('is true for holdings that neither grow nor receive anything', () => {
    expect(isTooLittleData(projection([point(48500), point(48500)]))).toBe(true);
  });

  it('is false once a contribution is set', () => {
    expect(isTooLittleData(projection([point(48500), point(60500)], 12000))).toBe(false);
  });

  it('is false when anything grows or a loan is repaid', () => {
    expect(isTooLittleData(projection([point(48500), point(51895)]))).toBe(false);
    expect(
      isTooLittleData(projection([point(-50000, 100000, 150000), point(-40000, 100000, 140000)]))
    ).toBe(false);
  });

  it('is false with deposits even when their rates are 0 % and the line stays flat', () => {
    expect(isTooLittleData(projection([point(48500), point(48500)], 12000))).toBe(false);
  });

  it('treats the same amount as flat and a cent of change, up or down, as growth', () => {
    expect(isTooLittleData(projection([point(48500), point(48500.0)]))).toBe(true);
    expect(isTooLittleData(projection([point(48500), point(48500.01)]))).toBe(false);
    expect(isTooLittleData(projection([point(48500), point(48499.99)]))).toBe(false);
  });

  it('leaves an empty profile to the empty state and needs two points', () => {
    expect(isTooLittleData(projection([point(0), point(0)]))).toBe(false);
    expect(isTooLittleData(projection([point(48500)]))).toBe(false);
  });
});

describe('weightedRate', () => {
  it('weights the active classes by today’s value', () => {
    const params = resolveClassParams([], { savingsRate: 2, bondsRate: 0 });
    const today = { ...toProjectionPoint(point(4000)), savings: 1000, investments: 3000 };
    // (1000 × 2 + 3000 × 7) / 4000
    expect(weightedRate(params, today)).toBeCloseTo(5.75, 10);
  });

  it('leaves out a switched-off class and is 0 without holdings', () => {
    const params = resolveClassParams(
      [
        {
          id: '',
          assetType: 'investments',
          yearlyGrowthRate: '',
          monthlyContribution: '0',
          contributionCurrency: 'EUR',
          enabled: false,
        },
      ],
      { savingsRate: 2, bondsRate: 0 }
    );
    const today = { ...toProjectionPoint(point(4000)), savings: 1000, investments: 3000 };
    expect(weightedRate(params, today)).toBe(2);
    expect(weightedRate(params, undefined)).toBe(0);
  });
});

describe('projectionBaseKey', () => {
  const base = { currency: 'EUR', fxRevision: 3, years: 20, excludePersonalRealEstate: false };

  it('changes with each of its four parts', () => {
    const key = projectionBaseKey(base);
    expect(projectionBaseKey({ ...base })).toBe(key);
    expect(projectionBaseKey({ ...base, currency: 'CZK' })).not.toBe(key);
    expect(projectionBaseKey({ ...base, fxRevision: 4 })).not.toBe(key);
    expect(projectionBaseKey({ ...base, years: 10 })).not.toBe(key);
    expect(projectionBaseKey({ ...base, excludePersonalRealEstate: true })).not.toBe(key);
  });
});

describe('pickRuns', () => {
  const runsOf = (v: number): ProjectionRuns => {
    const p = projection([point(v)]);
    return { lo: p, mid: p, hi: p };
  };
  const stored = runsOf(1);
  const drafted = runsOf(2);
  const draftRows = [
    {
      id: '',
      assetType: 'crypto' as const,
      yearlyGrowthRate: '4',
      monthlyContribution: '0',
      contributionCurrency: 'EUR',
      enabled: true,
    },
  ];

  it('shows the draft result while it matches the base key', () => {
    const shown = pickRuns({
      draftActive: true,
      draftResult: { key: 'a', runs: drafted, rows: draftRows },
      failedKey: null,
      baseKey: 'a',
      stored,
    });
    expect(shown).toEqual({
      runs: drafted,
      fromDraft: true,
      draftFailed: false,
      shownDraft: draftRows,
    });
  });

  it('shows the stored runs without a draft, without a result or after the base key moved', () => {
    const fallback = { runs: stored, fromDraft: false, draftFailed: false, shownDraft: [] };
    const base = { failedKey: null, stored };
    expect(
      pickRuns({
        ...base,
        draftActive: false,
        draftResult: { key: 'a', runs: drafted, rows: draftRows },
        baseKey: 'a',
      })
    ).toEqual(fallback);
    expect(pickRuns({ ...base, draftActive: true, draftResult: null, baseKey: 'a' })).toEqual(
      fallback
    );
    expect(
      pickRuns({
        ...base,
        draftActive: true,
        draftResult: { key: 'a', runs: drafted, rows: draftRows },
        baseKey: 'b',
      })
    ).toEqual(fallback);
  });

  it('shows nothing while the stored runs are still loading', () => {
    expect(
      pickRuns({
        draftActive: false,
        draftResult: null,
        failedKey: null,
        baseKey: 'a',
        stored: undefined,
      })
    ).toEqual({ runs: undefined, fromDraft: false, draftFailed: false, shownDraft: [] });
  });

  it('reports a failed draft for the current base key and shows the stored runs', () => {
    const shown = pickRuns({
      draftActive: true,
      draftResult: { key: 'a', runs: drafted, rows: draftRows },
      failedKey: 'a',
      baseKey: 'a',
      stored,
    });
    expect(shown).toEqual({ runs: stored, fromDraft: false, draftFailed: true, shownDraft: [] });
  });

  it('forgets a failure of another base key or of a draft that ended', () => {
    const base = { draftResult: null, baseKey: 'b', stored };
    expect(pickRuns({ ...base, draftActive: true, failedKey: 'a' }).draftFailed).toBe(false);
    expect(pickRuns({ ...base, draftActive: false, failedKey: 'b' }).draftFailed).toBe(false);
  });
});

describe('projectionScreen', () => {
  const base = { isLoading: false, loadFailed: false };
  const empty = projection([point(0)]);
  const normal = projection([point(1000), point(1100)], 120);

  it('is loading while the runs load or are missing', () => {
    expect(projectionScreen({ ...base, isLoading: true, mid: normal })).toBe('loading');
    expect(projectionScreen({ ...base, mid: undefined })).toBe('loading');
  });
  it('is the empty state or the chart for stored runs', () => {
    expect(projectionScreen({ ...base, mid: empty })).toBe('empty');
    expect(projectionScreen({ ...base, mid: normal })).toBe('chart');
  });
  it('is the error state when the latest fetch failed, with or without stale runs', () => {
    expect(projectionScreen({ ...base, loadFailed: true, mid: undefined })).toBe('error');
    expect(projectionScreen({ ...base, loadFailed: true, mid: normal })).toBe('error');
  });
  it('waits while a retry runs', () => {
    expect(projectionScreen({ isLoading: true, loadFailed: true, mid: undefined })).toBe('loading');
  });
});
