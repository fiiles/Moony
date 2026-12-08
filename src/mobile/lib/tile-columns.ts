/** The narrowest a tile may be at the default text size, in CSS px (a 360 pt phone still fits two). */
export const TILE_MIN_WIDTH = 156;
/** The gap between two tiles, in CSS px (`gap-2.5`). */
export const TILE_GAP = 10;
/** The text factor `index.css` clamps Dynamic Type into (`--m-text-k`). */
const TEXT_K_MAX = 1.3;

/**
 * How many tiles a row holds (owner's pick B, 8. 12.): two while each stays at least
 * `TILE_MIN_WIDTH` wide, grown with the text size, else one. So on a 390 pt phone two tiles fit
 * up to about 115 % text, on a 360 pt one only at the default. An unmeasured grid (`width` 0)
 * keeps two, the common case.
 */
export function tileColumns(width: number, typeScale: number): 1 | 2 {
  if (!(width > 0)) return 2;
  const k = Math.min(TEXT_K_MAX, Math.max(1, Number.isFinite(typeScale) ? typeScale : 1));
  return (width - TILE_GAP) / 2 >= TILE_MIN_WIDTH * k ? 2 : 1;
}

/** Whether the tile at `index` of `count` spans the whole row: the last of an odd count in two columns. */
export function tileSpansRow(index: number, count: number, columns: 1 | 2): boolean {
  return columns === 2 && count % 2 === 1 && index === count - 1;
}
