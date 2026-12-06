import { CHART_PERIODS, type ChartPeriod } from '@/utils/period';
import {
  readSetting,
  writeSetting,
  type ReadableStorage,
  type WritableStorage,
} from '@/utils/device-storage';

/**
 * The range a value chart opens on, per screen and per device (spec A2): the last pick, kept in
 * `localStorage` so it survives a restart, never synced and never in the backup. A screen that
 * was never switched opens on a year.
 */
export type ChartRangeScreen =
  'overview' | 'wealth' | 'finance' | 'stocks' | 'crypto' | 'otherAssets';

export const CHART_RANGE_DEFAULT: ChartPeriod = '1Y';

export function chartRangeKey(screen: ChartRangeScreen): string {
  return `moony-chart-range.${screen}`;
}

/** The remembered range; anything the charts no longer offer reads as a year. */
export function readChartRange(screen: ChartRangeScreen, storage?: ReadableStorage): ChartPeriod {
  const stored = readSetting(chartRangeKey(screen), storage);
  return CHART_PERIODS.find((period) => period === stored) ?? CHART_RANGE_DEFAULT;
}

export function writeChartRange(
  screen: ChartRangeScreen,
  period: ChartPeriod,
  storage?: WritableStorage
): void {
  writeSetting(chartRangeKey(screen), period, storage);
}
