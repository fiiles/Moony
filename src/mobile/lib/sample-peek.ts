import { SAMPLE_NET_WORTH } from '@/utils/demo-profile';

/**
 * The small picture of the sample Overview on the phone's first-run choice (spec 2026-12-06 G and
 * D1): made-up figures in the shape of Alex Meyer's four years. The sample is generated only when it
 * is opened, so the picture cannot read it; it is drawn from design-system parts (no bitmap), so it
 * follows the theme and the language, and it is hidden from assistive technology.
 */
export const SAMPLE_PEEK = {
  currency: 'EUR',
  netWorth: SAMPLE_NET_WORTH,
  assets: 471_000,
  /** The stocks' return since purchase, as a ratio. */
  stocksReturn: 0.475,
  /** One month's net cash flow. */
  cashflow: 1_240,
  /** Net worth at the end of each quarter of four years, oldest first; the last is `netWorth`. */
  series: [
    139_800,
    146_200,
    151_900,
    149_300,
    162_400,
    171_800,
    178_200,
    186_900,
    194_100,
    207_600,
    219_300,
    228_800,
    247_500,
    266_100,
    289_700,
    SAMPLE_NET_WORTH,
  ],
} as const;

/** The change from the first value to the last as a ratio; 0 with fewer than two values or a start that is not positive. */
export function peekChange(series: readonly number[]): number {
  if (series.length < 2 || series[0] <= 0) return 0;
  return series[series.length - 1] / series[0] - 1;
}
