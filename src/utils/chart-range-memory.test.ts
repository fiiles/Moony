import { describe, expect, it } from 'vitest';
import {
  CHART_RANGE_DEFAULT,
  chartRangeKey,
  readChartRange,
  writeChartRange,
} from './chart-range-memory';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('chart range memory', () => {
  it('opens on a year when nothing is stored', () => {
    expect(CHART_RANGE_DEFAULT).toBe('1Y');
    expect(readChartRange('overview', fakeStorage())).toBe('1Y');
  });

  it('remembers the last pick per screen', () => {
    const storage = fakeStorage();
    writeChartRange('overview', '90D', storage);
    writeChartRange('stocks', 'All', storage);
    expect(readChartRange('overview', storage)).toBe('90D');
    expect(readChartRange('stocks', storage)).toBe('All');
    expect(readChartRange('crypto', storage)).toBe('1Y');
  });

  it('keys each screen under the moony- prefix', () => {
    expect(chartRangeKey('finance')).toBe('moony-chart-range.finance');
    const storage = fakeStorage();
    writeChartRange('finance', '30D', storage);
    expect(storage.data.get('moony-chart-range.finance')).toBe('30D');
  });

  it('falls back to a year for an unknown or retired value', () => {
    for (const stored of ['5Y', 'garbage', '', '1y']) {
      expect(readChartRange('wealth', fakeStorage({ [chartRangeKey('wealth')]: stored }))).toBe(
        '1Y'
      );
    }
  });

  it('survives a storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readChartRange('overview', broken)).toBe('1Y');
    expect(() => writeChartRange('overview', '30D', broken)).not.toThrow();
  });
});
