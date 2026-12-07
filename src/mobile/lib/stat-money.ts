import type { MoneyOptions } from '@/lib/format';
import type { StatItem } from '@/mobile/components/StatRow';

/**
 * From seven whole digits on, a summary shows the compact amount ("6,78 mil. Kč", "¥1.54億") so a
 * third of a row holds it: one rule for every currency, counted on the digits the whole amount
 * would show (audit 2026-11-15 A11), the one place the phone decides it.
 */
const COMPACT_DIGITS = 7;

/**
 * The one-line stats (`CompactStats`) hold a third of a card minus its padding, about 70 pt at
 * 320 pt: a signed six-digit amount ("+123 456 Kč") would fall below the 12 px floor there, so
 * that line goes compact one digit earlier.
 */
const COMPACT_LINE_DIGITS = 6;

const wholeDigits = (value: number) => String(Math.round(Math.abs(value))).length;

/** Whether `value` is written compact in a summary (`COMPACT_DIGITS`, or `digits` for a narrower line). */
export function isCompactAmount(value: number, digits = COMPACT_DIGITS): boolean {
  if (!Number.isFinite(value)) return false;
  return wholeDigits(value) >= digits;
}

/**
 * How a stat writes an amount (spec §10.3: a third of the row holds about nine characters): whole
 * under a million, compact with two decimals from there, by magnitude. A signed result spreads
 * `{ signed: true }` over it.
 */
export function statMoneyOptions(value: number): MoneyOptions {
  return isCompactAmount(value) ? { compact: true, decimals: 2 } : { decimals: 0 };
}

/**
 * How the one-line stats write an amount: whole up to five digits, compact from six on ("123 tis.
 * Kč" in the thousands; one decimal only for seven digits, "1,2 mil. Kč"; none from eight, "12 mil. Kč"), so the value fits its cell
 * at the 12 px floor. A signed result spreads `{ signed: true }` over it.
 */
export function lineMoneyOptions(value: number): MoneyOptions {
  if (!isCompactAmount(value, COMPACT_LINE_DIGITS)) return { decimals: 0 };
  return { compact: true, decimals: wholeDigits(value) === COMPACT_LINE_DIGITS + 1 ? 1 : 0 };
}

/** The tone of a signed result: green above zero, red under it, none at zero or unknown. */
export const statTone = (value: number | null): StatItem['tone'] =>
  value === null || value === 0 ? undefined : value > 0 ? 'gain' : 'loss';
