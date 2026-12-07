import { describe, expect, it } from 'vitest';
import {
  classTrendPoints,
  heldClassTrend,
  heldTrendPoints,
  pointsChange,
  trendChangeBase,
} from './class-trend';

const DAY = 86_400;
const T = Date.UTC(2026, 9, 16) / 1000;
const point = (recordedAt: number, totalInvestments: string | null) => ({
  recordedAt,
  source: 'live',
  isStale: false,
  totalSavings: null,
  totalLoansPrincipal: null,
  totalInvestments,
  totalCrypto: null,
  totalBonds: null,
  totalRealEstatePersonal: null,
  totalRealEstateInvestment: null,
  totalOtherAssets: null,
  netWorth: null,
});

describe('classTrendPoints', () => {
  it("plots the recorded class, skips unknown days and ends on today's value", () => {
    const history = {
      currency: 'CZK',
      points: [point(T - 2 * DAY, '100'), point(T - DAY, null), point(T, '150')],
    };
    expect(classTrendPoints(history, 'investments', 'CZK', 2_650_000, T + 3_600)).toEqual([
      { t: T - 2 * DAY, value: 100 },
      { t: T, value: 2_650_000 },
    ]);
  });

  it('appends today when the history ends yesterday and leaves today out when its value is unknown', () => {
    const history = { currency: 'CZK', points: [point(T - DAY, '100')] };
    expect(classTrendPoints(history, 'investments', 'CZK', 120, T + 3_600)).toHaveLength(2);
    expect(
      classTrendPoints(
        { currency: 'CZK', points: [point(T - DAY, '100'), point(T, '1')] },
        'investments',
        'CZK',
        null,
        T + 3_600
      )
    ).toEqual([{ t: T - DAY, value: 100 }]);
  });

  it('ignores a history in another currency', () => {
    expect(
      classTrendPoints(
        { currency: 'EUR', points: [point(T - DAY, '1')] },
        'investments',
        'CZK',
        5,
        T
      )
    ).toEqual([{ t: T, value: 5 }]);
  });
});

describe('pointsChange', () => {
  it('is the last point against the first', () => {
    expect(
      pointsChange([
        { t: 1, value: 100 },
        { t: 2, value: 90 },
        { t: 3, value: 125 },
      ])
    ).toEqual({ delta: 25, ratio: 0.25 });
  });

  it('is null with fewer than two points', () => {
    expect(pointsChange([{ t: 1, value: 100 }])).toBeNull();
    expect(pointsChange([])).toBeNull();
  });
});

describe('trendChangeBase', () => {
  const start = T - 30 * DAY;

  it('is the first plotted day when the line starts later than the period', () => {
    expect(
      trendChangeBase(
        [
          { t: T - 10 * DAY + 3_600, value: 100 },
          { t: T, value: 120 },
        ],
        start
      )
    ).toBe(T - 10 * DAY);
  });

  it('is null when the line reaches back to the start of the period', () => {
    expect(
      trendChangeBase(
        [
          { t: start, value: 100 },
          { t: T, value: 120 },
        ],
        start
      )
    ).toBeNull();
    // a first day or so after an arbitrary start still counts as reaching it
    expect(
      trendChangeBase(
        [
          { t: start + DAY, value: 100 },
          { t: T, value: 120 },
        ],
        start
      )
    ).toBeNull();
  });

  it('is null for "All" (no period start) and without points', () => {
    expect(trendChangeBase([{ t: T - 10 * DAY, value: 100 }], undefined)).toBeNull();
    expect(trendChangeBase([], start)).toBeNull();
  });
});

describe('heldTrendPoints', () => {
  it('drops the days before the class is first held, so the line and its change start at the first holding', () => {
    const held = heldTrendPoints([
      { t: 1, value: 0 },
      { t: 2, value: 0 },
      { t: 3, value: 80 },
      { t: 4, value: 100 },
    ]);
    expect(held).toEqual([
      { t: 3, value: 80 },
      { t: 4, value: 100 },
    ]);
    // with the zeros gone the change has a ratio again
    expect(pointsChange(held)).toEqual({ delta: 20, ratio: 0.25 });
  });

  it('keeps a zero inside the line (sold out, bought again)', () => {
    const points = [
      { t: 1, value: 50 },
      { t: 2, value: 0 },
      { t: 3, value: 60 },
    ];
    expect(heldTrendPoints(points)).toEqual(points);
  });

  it('keeps a line that was held for the whole year as it is', () => {
    const points = [
      { t: 1, value: 50 },
      { t: 2, value: 60 },
    ];
    expect(heldTrendPoints(points)).toEqual(points);
  });

  it('gives no line for a class held for less than two points or never', () => {
    expect(heldTrendPoints([])).toEqual([]);
    expect(
      heldTrendPoints([
        { t: 1, value: 0 },
        { t: 2, value: 0 },
      ])
    ).toEqual([]);
    expect(
      heldTrendPoints([
        { t: 1, value: 0 },
        { t: 2, value: 70 },
      ])
    ).toEqual([]);
  });
});

describe('heldClassTrend (card and class page share it)', () => {
  const history = (rows: [number, string][]) => ({
    currency: 'CZK',
    points: rows.map(([t, v]) => point(t, v)),
  });
  const now = T + 3_600;

  it('starts at the rebuy when the class was sold out before the period', () => {
    const line = heldClassTrend(
      history([
        [T - 300 * DAY, '0'],
        [T - 200 * DAY, '0'],
        [T - 100 * DAY, '500'],
        [T - 50 * DAY, '600'],
      ]),
      'investments',
      'CZK',
      700,
      now
    );
    expect(line[0]).toEqual({ t: T - 100 * DAY, value: 500 });
    expect(pointsChange(line)).toEqual({ delta: 200, ratio: 0.4 });
    // the "since" day of a one year period
    expect(trendChangeBase(line, T - 365 * DAY)).toBe(T - 100 * DAY);
  });

  it('skips a 0 row on the first trade day', () => {
    const line = heldClassTrend(
      history([
        [T - 20 * DAY, '0'],
        [T - 19 * DAY, '100'],
      ]),
      'investments',
      'CZK',
      120,
      now
    );
    expect(line.map((p) => p.value)).toEqual([100, 120]);
  });

  it('keeps a class held since before the period whole, and gives nothing for one never held', () => {
    const held = heldClassTrend(history([[T - 400 * DAY, '50']]), 'investments', 'CZK', 60, now);
    expect(held).toHaveLength(2);
    expect(trendChangeBase(held, T - 365 * DAY)).toBeNull();
    expect(heldClassTrend(history([[T - 5 * DAY, '0']]), 'investments', 'CZK', 0, now)).toEqual([]);
  });
});
