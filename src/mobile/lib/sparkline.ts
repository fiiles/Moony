import type { LinePoint } from '@/components/charts/MoonyLineChart';

/** Air above the highest and under the lowest value, in box units. */
const PAD = 2;
const r = (n: number) => Math.round(n * 10) / 10;

/**
 * The SVG paths of a card's sparkline in a `width` × `height` box (spec H1): the line, and the area
 * under it closed at the box's bottom for the even tint (A4). Time runs left to right from the first
 * point to the last, values span their own min–max with 2 units of air, a flat series sits in the
 * middle. `step` holds each value until the next point (a balance that changes only at a record).
 * `null` under two points: such a card shows its name and number only.
 */
export function sparkPaths(
  points: readonly LinePoint[],
  width: number,
  height: number,
  step = false
): { line: string; area: string } | null {
  if (points.length < 2) return null;
  const t0 = points[0].t;
  const span = points[points.length - 1].t - t0 || 1;
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    min = Math.min(min, p.value);
    max = Math.max(max, p.value);
  }
  const x = (t: number) => r(((t - t0) / span) * width);
  const y = (v: number) =>
    r(max === min ? height / 2 : PAD + (1 - (v - min) / (max - min)) * (height - 2 * PAD));
  const parts: string[] = [];
  points.forEach((p, i) => {
    if (i === 0) parts.push(`M${x(p.t)} ${y(p.value)}`);
    else if (step) parts.push(`L${x(p.t)} ${y(points[i - 1].value)}`, `L${x(p.t)} ${y(p.value)}`);
    else parts.push(`L${x(p.t)} ${y(p.value)}`);
  });
  const line = parts.join(' ');
  return { line, area: `${line} L${r(width)} ${r(height)} L0 ${r(height)} Z` };
}
