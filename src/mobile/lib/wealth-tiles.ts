import type { ConvertFn } from '@shared/fx';
import { recordCurrency } from '@shared/currencies';
import { allocationPercents } from '@/utils/allocation-percent';
import { clamp01 } from './clamp01';
import { propertyPath, routes } from '@/mobile/shell/routes';
import type { PeriodChange } from './change';
import type { BondPayment } from './bond-schedule';
import type { InvestmentClass, WealthClass } from './wealth-rows';

/** The cards of Majetek in today's order (owner, 6. 12.): never sorted by value. */
export const WEALTH_CARD_ORDER: readonly WealthClass[] = [
  'investments',
  'crypto',
  'bonds',
  'otherAssets',
  'realEstate',
  'savings',
];

/** Each class's colour: its bar segment, its legend swatch and its tile's icon chip (tokens only). */
export const CLASS_COLOR: Record<WealthClass, `var(--${string})`> = {
  realEstate: 'var(--s1)',
  investments: 'var(--s2)',
  savings: 'var(--s3)',
  otherAssets: 'var(--s4)',
  crypto: 'var(--s2-tint)',
  bonds: 'var(--s4-tint)',
};

export interface ClassSegment {
  key: WealthClass;
  label: string;
  value: number;
  color: string;
  /** Whole-number share; the segments add up to 100. */
  percent: number;
}

/**
 * The Majetek header's bar (spec H1): one segment per class with a known positive value, largest
 * first (ties keep the card order), each in its own colour, nothing folded. It counts every class,
 * also one the menu preferences hide from the cards, because it shows the header's total.
 */
export function wealthBarSegments(
  values: Record<WealthClass, number>,
  unknown: Record<WealthClass, boolean>,
  labels: Record<WealthClass, string>
): ClassSegment[] {
  const shown = WEALTH_CARD_ORDER.filter((cls) => !unknown[cls] && values[cls] > 0).sort(
    (a, b) => values[b] - values[a]
  );
  const percents = allocationPercents(shown.map((cls) => values[cls]));
  return shown.map((cls, i) => ({
    key: cls,
    label: labels[cls],
    value: values[cls],
    color: CLASS_COLOR[cls],
    percent: percents[i],
  }));
}

/** The maturity days still ahead, each once, oldest first. */
const ahead = (maturities: readonly number[], todaySec: number) =>
  [...new Set(maturities.filter((day) => day > todaySec))].sort((a, b) => a - b);

export type MaturityYears =
  { kind: 'list'; years: number[] } | { kind: 'range'; from: number; to: number };

/** The years of the bonds caption: up to three listed ("2027 a 2029"), more as a range; `null` without one ahead. */
export function maturityYears(
  maturities: readonly number[],
  todaySec: number
): MaturityYears | null {
  const years = [
    ...new Set(ahead(maturities, todaySec).map((day) => new Date(day * 1000).getUTCFullYear())),
  ];
  if (years.length === 0) return null;
  if (years.length <= 3) return { kind: 'list', years };
  return { kind: 'range', from: years[0], to: years[years.length - 1] };
}

export interface OwnShareInput {
  marketPrice: string | null;
  marketPriceCurrency: string | null;
  /** A personal residence (`type === 'personal'`). */
  personal: boolean;
  /** The loans linked to the property (`real_estate_loans`). */
  loans: readonly { outstandingBalance: string; currency: string | null }[];
}

/**
 * The owner's share of the properties counted in net worth (spec H1, "vlastní podíl 52 %"): their
 * market value less the linked loans' balances, over the value, at today's rates, clamped to 0–1.
 * `null` when no counted property has a linked loan (the card then shows no bar), when an amount has
 * no rate (never counted 1:1) or when the value is 0.
 */
export function realEstateOwnShare(
  properties: readonly OwnShareInput[],
  excludePersonal: boolean,
  convert: ConvertFn
): number | null {
  const counted = properties.filter((p) => !(excludePersonal && p.personal));
  if (!counted.some((p) => p.loans.length > 0)) return null;
  let value = 0;
  let owed = 0;
  for (const p of counted) {
    const price = Number(p.marketPrice) || 0;
    const v = price === 0 ? 0 : convert(price, recordCurrency(p.marketPriceCurrency));
    if (v === null) return null;
    value += v;
    for (const loan of p.loans) {
      const balance = Math.max(0, Number(loan.outstandingBalance) || 0);
      const c = balance === 0 ? 0 : convert(balance, recordCurrency(loan.currency));
      if (c === null) return null;
      owed += c;
    }
  }
  if (value <= 0) return null;
  return clamp01(1 - owed / value);
}

/** Whether the properties' linked loans have been read: the share needs every one of them. */
export type LoansReading = 'loaded' | 'pending' | 'failed';

/**
 * The state of the linked-loan queries (one per property): a query that holds an answer counts as
 * read, also when a later refetch failed; one without an answer is failed or still pending. A
 * failed one decides over a pending one. Without queries (no property) nothing is missing.
 */
export function loansReading(
  queries: readonly { hasData: boolean; isError: boolean }[]
): LoansReading {
  const missing = queries.filter((q) => !q.hasData);
  if (missing.length === 0) return 'loaded';
  return missing.some((q) => q.isError) ? 'failed' : 'pending';
}

/**
 * Every property is a personal residence the profile leaves out of net worth (and there is one):
 * the class's number is 0 for that reason, which its card says.
 */
export function allPropertiesExcluded(
  properties: readonly { personal: boolean }[],
  excludePersonal: boolean
): boolean {
  return excludePersonal && properties.length > 0 && properties.every((p) => p.personal);
}

/** The first payment the bonds still owe: a coupon, or a maturity (principal and last coupon). */
export interface NextBondPayment {
  /** The day it is due (UTC day, unix seconds). */
  t: number;
  kind: 'coupon' | 'maturity';
  /** The payments of that day added up, native; `null` when they are in more than one currency. */
  amount: number | null;
  currency: string;
}

/**
 * The bonds tile's key figure from `upcomingBondPayments`: the first day something is paid, its
 * payments added up when they share a currency (never added across currencies), a maturity when
 * one of them is. `null` without a payment in the window.
 */
export function nextBondPayment(payments: readonly BondPayment[]): NextBondPayment | null {
  if (payments.length === 0) return null;
  const first = payments[0].t;
  const day = payments.filter((p) => p.t === first);
  const currency = day[0].currency;
  const oneCurrency = day.every((p) => p.currency === currency);
  return {
    t: first,
    kind: day.some((p) => p.kind === 'maturity') ? 'maturity' : 'coupon',
    amount: oneCurrency ? day.reduce((sum, p) => sum + p.amount, 0) : null,
    currency,
  };
}

/** The one labelled figure under a Majetek tile's number (owner's pick B, 8. 12.). */
export type WealthTileFact =
  | { kind: 'change'; change: PeriodChange }
  | { kind: 'payment'; payment: NextBondPayment }
  | { kind: 'maturity'; years: MaturityYears }
  | { kind: 'items'; count: number; names: string }
  | { kind: 'ownShare'; ratio: number; equity: number }
  | { kind: 'excluded' }
  | { kind: 'empty' }
  | null;

export interface WealthTileInput {
  cls: WealthClass;
  /** `classRowState`; Hotovost passes `unknown` or `valued`. */
  state: 'unknown' | 'empty' | 'valued';
  /** Today's value of the class in the report currency (the real-estate equity is a share of it). */
  value: number;
  /** Stocks, crypto and cash: the change over the last 30 days (`null` without a base). */
  change: PeriodChange | null;
  /** Bonds: the next payment within a year (`nextBondPayment`). */
  nextPayment: NextBondPayment | null;
  /** Bonds: the maturity day of every live issue (unix seconds), said when nothing is paid within a year. */
  maturities: readonly number[];
  /** Other assets: how many there are and the first names ("zlato, hodinky +1"). */
  items: { count: number; names: string };
  /** Real estate: `realEstateOwnShare`. */
  ownShare: number | null;
  /** Real estate: whether the linked loans were read; the share is never shown from missing data. */
  loans?: LoansReading;
  /** Real estate: every property is left out of net worth (`allPropertiesExcluded`). */
  allExcluded?: boolean;
  todaySec: number;
}

/**
 * The key figure a Majetek tile names under its number: what is asked of that class — stocks,
 * crypto and cash how they moved in 30 days, bonds the next payment (else the maturity years),
 * other assets how many and which, real estate the owner's share. An empty class says so; a class
 * without the data its figure needs shows its name and number only.
 */
export function wealthTileFact(input: WealthTileInput): WealthTileFact {
  if (input.state === 'empty') return { kind: 'empty' };
  if (input.state === 'unknown') return null;
  switch (input.cls) {
    case 'investments':
    case 'crypto':
    case 'savings':
      return input.change && input.change.ratio !== null
        ? { kind: 'change', change: input.change }
        : null;
    case 'bonds': {
      if (input.nextPayment) return { kind: 'payment', payment: input.nextPayment };
      const years = maturityYears(input.maturities, input.todaySec);
      return years === null ? null : { kind: 'maturity', years };
    }
    case 'otherAssets':
      return input.items.count > 0 && input.items.names
        ? { kind: 'items', count: input.items.count, names: input.items.names }
        : null;
    case 'realEstate':
      if (input.allExcluded) return { kind: 'excluded' };
      return input.ownShare === null || (input.loans ?? 'loaded') !== 'loaded'
        ? null
        : { kind: 'ownShare', ratio: input.ownShare, equity: input.value * input.ownShare };
  }
}

/** Where the Nemovitosti card leads: the one property itself, else the class page. */
export function realEstateCardHref(propertyIds: readonly string[]): string {
  return propertyIds.length === 1 ? propertyPath(propertyIds[0]) : routes.realEstateList;
}

/**
 * The cards Majetek shows, in `WEALTH_CARD_ORDER`: an investment class the menu preference leaves
 * in; Nemovitosti when its preference is on and a property exists or the class has a value (or
 * an unknown one, while the list is still read); Hotovost only when the accounts area is on. The
 * bar above counts every class of the hero's total, so a class without a card has a segment only.
 */
export function shownWealthCards(input: {
  visible: readonly InvestmentClass[];
  realEstateOn: boolean;
  hasProperty: boolean;
  /** The properties' list could not be read: the card stays, it never reads as "no property". */
  propertiesFailed: boolean;
  /** The properties' list is being read: the card stays (in outline) instead of appearing later. */
  propertiesLoading: boolean;
  realEstateValue: number;
  realEstateUnknown: boolean;
  accountsOn: boolean;
}): WealthClass[] {
  return WEALTH_CARD_ORDER.filter((cls) => {
    if (cls === 'realEstate') {
      return (
        input.realEstateOn &&
        (input.hasProperty ||
          input.propertiesFailed ||
          input.propertiesLoading ||
          input.realEstateValue > 0 ||
          input.realEstateUnknown)
      );
    }
    if (cls === 'savings') return input.accountsOn;
    return input.visible.includes(cls);
  });
}

/**
 * Nemovitosti reached without a property (a stale link, the last one deleted meanwhile): once the
 * list has loaded successfully and is empty the page has nothing to show and goes back to Majetek.
 */
export function leavesRealEstatePage(
  loading: boolean,
  failed: boolean,
  propertyCount: number
): boolean {
  return !loading && !failed && propertyCount === 0;
}
