import { useCallback, useState } from 'react';
import type { ChartPeriod } from '@/utils/period';
import { readChartRange, writeChartRange, type ChartRangeScreen } from '@/utils/chart-range-memory';

/** `useState` for a value chart's range that starts from, and writes to, this device's memory. */
export function useChartRange(
  screen: ChartRangeScreen
): [ChartPeriod, (next: ChartPeriod) => void] {
  const [period, setPeriod] = useState<ChartPeriod>(() => readChartRange(screen));
  const choose = useCallback(
    (next: ChartPeriod) => {
      writeChartRange(screen, next);
      setPeriod(next);
    },
    [screen]
  );
  return [period, choose];
}
