import { amountOf } from '@/utils/positions';
import { periodChange } from './change';

/** The classes of the Investice section, in the order the spec lists them (§8.8). */
export const INVESTMENT_CLASSES = ['investments', 'crypto', 'bonds', 'otherAssets'] as const;
export type InvestmentClass = (typeof INVESTMENT_CLASSES)[number];
/** Every class Majetek counts: the investment classes, real estate and the cash on accounts. */
export type WealthClass = InvestmentClass | 'realEstate' | 'savings';
/** Every class Majetek counts, for building a record per class (the bar's order is `wealthBarSegments`'). */
export const ALLOCATION_ORDER: readonly WealthClass[] = [
  'realEstate',
  'investments',
  'bonds',
  'crypto',
  'otherAssets',
  'savings',
];

/**
 * The investment classes the menu preference leaves in, in spec order. `crypto` and
 * `otherAssets` are optional in the stored preference and default to shown.
 */
export function visibleClasses(prefs: {
  investments: boolean;
  bonds: boolean;
  crypto?: boolean;
  otherAssets?: boolean;
}): InvestmentClass[] {
  const shown: Record<InvestmentClass, boolean> = {
    investments: prefs.investments,
    crypto: prefs.crypto ?? true,
    bonds: prefs.bonds,
    otherAssets: prefs.otherAssets ?? true,
  };
  return INVESTMENT_CLASSES.filter((cls) => shown[cls]);
}

/**
 * The change a property's row shows: its last revaluation against the one before it, dated by
 * the last. The ratio is `null` with a single valuation or a zero one before. `null` without any
 * valuation. The input may come in any order.
 */
export function propertyChange(
  valuations: readonly { valuedAt: number; value: string }[]
): { ratio: number | null; day: number } | null {
  const ordered = [...valuations].sort((a, b) => a.valuedAt - b.valuedAt);
  const last = ordered[ordered.length - 1];
  if (!last) return null;
  const previous = ordered[ordered.length - 2];
  return {
    ratio: periodChange(amountOf(last.value), amountOf(previous?.value))?.ratio ?? null,
    day: last.valuedAt,
  };
}

/**
 * What a class row of Investice shows: `unknown` (held, nothing converted: "—"), `empty` (no
 * record of the class at all and no value: a row that leads to adding the first one) or `valued`.
 * Emptiness is by records, not by the open ones: a class whose bonds have all matured or whose
 * coins are all sold keeps its row, which opens the list that still holds them. While the class's
 * list is still `loading` its records are not known yet: the row is never empty then (audit
 * 2026-11-15 E1), its count stands in outline.
 */
export function classRowState(input: {
  records: number;
  value: number;
  unknown: boolean;
  loading?: boolean;
}): 'unknown' | 'empty' | 'valued' {
  if (input.unknown) return 'unknown';
  if (input.loading) return 'valued';
  return input.records === 0 && input.value === 0 ? 'empty' : 'valued';
}
