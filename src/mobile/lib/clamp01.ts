/** A share or a position as a fraction of 0–1; NaN and non-finite values are 0. */
export function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
