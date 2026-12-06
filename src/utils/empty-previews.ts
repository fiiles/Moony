/**
 * Sample rows of the empty pages' pictures (spec 2026-12-06 B3): defined once in EUR and shown in
 * the main currency at the current quotes (ADR 0012: never 1:1; without a rate the cell shows "—").
 * They are a picture, never data: hidden from assistive technology and marked "Ukázka".
 */
export interface SamplePosition {
  monogram: string;
  name: string;
  ticker: string;
  quantity: number;
  valueEur: number;
  /** Return since purchase, 0.126 = 12.6 %. */
  returnRatio: number;
}

export const SAMPLE_POSITIONS: readonly SamplePosition[] = [
  {
    monogram: 'VW',
    name: 'Vanguard FTSE All-World',
    ticker: 'VWCE',
    quantity: 12,
    valueEur: 1590,
    returnRatio: 0.126,
  },
  {
    monogram: 'AP',
    name: 'Apple',
    ticker: 'AAPL',
    quantity: 8,
    valueEur: 1620,
    returnRatio: 0.312,
  },
  {
    monogram: 'MS',
    name: 'Microsoft',
    ticker: 'MSFT',
    quantity: 3,
    valueEur: 1280,
    returnRatio: 0.184,
  },
  { monogram: 'AS', name: 'ASML', ticker: 'ASML', quantity: 2, valueEur: 1310, returnRatio: 0.061 },
];

export interface SampleAccount {
  /** `bank_accounts:emptyPreview.sample.<key>` names it. */
  key: 'current' | 'savings' | 'travel';
  balanceEur: number;
  change30Eur: number;
  lastMovementDaysAgo: number;
}

export const SAMPLE_ACCOUNTS: readonly SampleAccount[] = [
  { key: 'current', balanceEur: 2480, change30Eur: 310, lastMovementDaysAgo: 0 },
  { key: 'savings', balanceEur: 8900, change30Eur: 150, lastMovementDaysAgo: 1 },
  { key: 'travel', balanceEur: 640, change30Eur: -85, lastMovementDaysAgo: 3 },
];

/** A sample EUR amount in the main currency, rounded to three significant figures; null without a rate. */
export function sampleAmount(
  eur: number,
  convertFromEur: (eur: number) => number | null
): number | null {
  const value = convertFromEur(eur);
  if (value === null) return null;
  if (value === 0) return 0;
  const step = 10 ** (Math.floor(Math.log10(Math.abs(value))) - 2);
  return Math.round(value / step) * step;
}
