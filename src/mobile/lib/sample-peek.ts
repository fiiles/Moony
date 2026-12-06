/**
 * The small picture of the sample Overview on the phone's first-run choice (spec 2026-12-06 G and
 * D1): made-up figures in the shape of Alex Meyer's four years. The sample is generated only when it
 * is opened, so the picture cannot read it; it is drawn from design-system parts (no bitmap), so it
 * follows the theme and the language, and it is hidden from assistive technology.
 */
export const SAMPLE_PEEK = {
  currency: 'EUR',
  netWorth: 318_420,
  assets: 471_000,
  /** The stocks' return since purchase, as a ratio. */
  stocksReturn: 0.475,
  /** One month's net cash flow. */
  cashflow: 1_240,
  /** Net worth at the end of each quarter of four years, oldest first; the last is `netWorth`. */
  series: [
    139_800, 146_200, 151_900, 149_300, 162_400, 171_800, 178_200, 186_900, 194_100, 207_600,
    219_300, 228_800, 247_500, 266_100, 289_700, 318_420,
  ],
} as const;

/** The change from the first value to the last as a ratio; 0 with fewer than two values or a start that is not positive. */
export function peekChange(series: readonly number[]): number {
  if (series.length < 2 || series[0] <= 0) return 0;
  return series[series.length - 1] / series[0] - 1;
}

export interface SparkPath {
  /** The line, for a `<path>` with a stroke and no fill. */
  line: string;
  /** The line closed along the bottom edge, for the area fill under it. */
  area: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * An SVG path through `values` in a `width` × `height` box: evenly spaced, the lowest value `pad`
 * above the bottom, the highest `pad` under the top. One value, or values that never change, make a
 * flat line through the middle. Coordinates are rounded to one decimal.
 */
export function sparkPath(
  values: readonly number[],
  width: number,
  height: number,
  pad = 2
): SparkPath {
  if (values.length === 0) return { line: '', area: '' };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const y = (v: number) =>
    round1(span === 0 ? height / 2 : pad + ((max - v) / span) * (height - 2 * pad));
  const shown = values.length === 1 ? [values[0], values[0]] : values;
  const points = shown.map((v, i) => `${round1((i / (shown.length - 1)) * width)},${y(v)}`);
  const line = `M${points.join(' L')}`;
  return { line, area: `${line} L${round1(width)},${round1(height)} L0,${round1(height)} Z` };
}
