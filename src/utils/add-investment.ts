/**
 * The rules of the Přidat investici dialog (spec 2026-12-06, package E): which instrument is
 * added, what the price field says about the proposed price, when a proposal may fill the field,
 * and the "today's value" line. Prices stay in their own currency; nothing is converted.
 */
import type { DayClose, PurchasePriceProposal } from '@shared/schema';
import { currencyCodeSchema, type CurrencyCode } from '@shared/currencies';
import { currencyForExchange, exchangeName } from '@/utils/exchange-names';
import { isoDayToUnix } from '@/utils/stock-splits';

/** What a stock position accepts (`InsertStockInvestment::validate`): 1–10 of A–Z, 0–9, `.`, `-`. */
const TICKER = /^[A-Z0-9.-]{1,10}$/;

/** The text of the instrument field as a ticker, or null when it cannot be one. */
export function typedTicker(text: string): string | null {
  // ASCII letters only: a full Unicode upper-casing turns 'ß' into 'SS' and 'ﬁ' into 'FI'
  const ticker = text.trim().replace(/[a-z]/g, (c) => c.toUpperCase());
  return TICKER.test(ticker) ? ticker : null;
}

/**
 * The ticker and name to store: the chosen search result, else the typed text as both (offline,
 * or an instrument the search does not know). Null when there is neither.
 */
export function resolveInstrument(entry: {
  ticker: string;
  companyName: string;
  query: string;
}): { ticker: string; companyName: string } | null {
  const ticker = typedTicker(entry.ticker || entry.query);
  if (!ticker) return null;
  return { ticker, companyName: (entry.ticker && entry.companyName.trim()) || ticker };
}

/** What a caller that already knows the purchase hands to the dialog; every field but the ticker is optional. */
export interface AddInvestmentInitial {
  ticker: string;
  companyName?: string | null;
  currency?: string | null;
  /** ISO day `YYYY-MM-DD`; today when absent, malformed or in the future. */
  date?: string;
  quantity?: number;
  pricePerUnit?: number;
}

/** The dialog resets its form when it opens, never because a caller's props changed while open. */
export function shouldResetOnOpen(wasOpen: boolean, open: boolean): boolean {
  return open && !wasOpen;
}

/** The purchase date an opening dialog shows: the caller's day when it is a real day up to today, else today. */
export function openingDate(date: string | undefined, today: string): string {
  return date !== undefined && isoDayToUnix(date) !== null && date <= today ? date : today;
}

/** The instrument chosen from the search (or handed in by a caller) that the dialog shows as a row. */
export interface PickedInstrument {
  symbol: string;
  name: string;
  exchange: string | null;
  currency: string | null;
}

/** A search result as a picked row; the currency is the exchange's usual one (search states none). */
export function pickedFromResult(result: {
  symbol: string;
  shortname: string;
  exchange: string;
}): PickedInstrument {
  return {
    symbol: result.symbol,
    name: result.shortname || result.symbol,
    exchange: result.exchange,
    currency: currencyForExchange(result.exchange),
  };
}

/** "SYMBOL · Exchange · CUR", leaving out what is not known. */
export function instrumentDetail(parts: {
  symbol: string;
  exchange: string | null;
  currency: string | null;
}): string {
  return [parts.symbol, exchangeName(parts.exchange), parts.currency].filter(Boolean).join(' · ');
}

/** The right-hand cell of a suggestion row: "Exchange · CUR". */
export function suggestionDetail(exchange: string): string {
  return [exchangeName(exchange), currencyForExchange(exchange)].filter(Boolean).join(' · ');
}

export type ProposalHint =
  | { kind: 'loading' }
  | { kind: 'exact'; close: DayClose; sourceFailed: boolean }
  | { kind: 'earlier'; close: DayClose; sourceFailed: boolean }
  | { kind: 'none' }
  | { kind: 'unavailable' };

/**
 * What the price field says about the proposal for `day`: loading, the day's own close, the
 * nearest earlier close (its day is said), none known, or prices unavailable. Null while there is
 * no day or no instrument to ask about. `sourceFailed` on `exact`/`earlier` means the close is
 * only a fallback (the provider could not be reached; it may be unsettled), so it is unconfirmed.
 */
export function proposalHint(state: {
  day: number | null;
  proposal: PurchasePriceProposal | undefined;
  loading: boolean;
  failed: boolean;
  /** When given (as typed is fine), a proposal for another ticker, or for none, has not arrived. */
  ticker?: string;
}): ProposalHint | null {
  const { proposal, loading, failed } = state;
  if (state.day === null) return null;
  const day = state.day - (((state.day % 86_400) + 86_400) % 86_400);
  if (loading) return { kind: 'loading' };
  if (failed) return { kind: 'unavailable' };
  if (!proposal || proposal.day !== day) return null;
  if (state.ticker !== undefined) {
    const wanted = typedTicker(state.ticker);
    if (wanted === null || wanted !== typedTicker(proposal.ticker)) return null;
  }
  if (proposal.close) {
    return {
      kind: proposal.close.day === day ? 'exact' : 'earlier',
      close: proposal.close,
      sourceFailed: proposal.sourceFailed,
    };
  }
  return proposal.sourceFailed ? { kind: 'unavailable' } : { kind: 'none' };
}

export type PriceStep =
  | { action: 'set'; price: number; currency: CurrencyCode }
  | { action: 'clear' }
  | { action: 'keep' };

/** Nothing typed: empty, whitespace-only, absent, or the form's default 0. Anything else is typed. */
function isUntyped(value: unknown): boolean {
  if (value === null || value === undefined || value === 0) return true;
  return typeof value === 'string' && value.trim() === '';
}

/** Blank, zero (the form's default) or not a number. */
function isBlank(value: unknown): boolean {
  if (value === '' || value === null || value === undefined) return true;
  const amount = Number(value);
  return !Number.isFinite(amount) || amount === 0;
}

function samePrice(value: unknown, price: string | null): boolean {
  return price !== null && !isBlank(value) && Number(value) === Number(price);
}

/**
 * What a newly arrived close does to the price field. It fills a blank field or replaces the
 * proposal it put there before (`lastApplied`); a price the person typed is never replaced. A
 * field still holding an earlier proposal is emptied when there is no usable close now.
 */
export function nextPrice(
  current: unknown,
  lastApplied: string | null,
  close: DayClose | null
): PriceStep {
  const ours = samePrice(current, lastApplied);
  if (!ours && !isUntyped(current)) return { action: 'keep' };
  const currency = close ? currencyCodeSchema.safeParse(close.currency) : null;
  if (close && currency?.success) {
    return { action: 'set', price: Number(close.price), currency: currency.data };
  }
  return ours ? { action: 'clear' } : { action: 'keep' };
}

/** The field still shows the proposed close in its currency ("navržená cena"). */
export function isProposedPrice(
  current: unknown,
  currency: string,
  close: DayClose | null
): boolean {
  return close !== null && close.currency === currency && samePrice(current, close.price);
}

export interface PurchaseSummary {
  /** Quantity × the newest price. */
  value: number;
  /** `value` − (quantity × price + fee). */
  gain: number;
  /** `gain` ÷ the cost. */
  ratio: number;
  currency: string;
  /** The day of the newest price. */
  day: number;
}

/**
 * Today's value and the gain since purchase, in the purchase currency. Null until quantity and
 * price are positive, the fee is blank, not a number or non-negative (a negative fee gives null), and the newest price is in that currency.
 */
export function purchaseSummary(input: {
  quantity: unknown;
  price: unknown;
  fee: unknown;
  currency: string;
  latest: DayClose | null;
}): PurchaseSummary | null {
  const { latest, currency } = input;
  if (!latest || latest.currency !== currency) return null;
  const quantity = Number(input.quantity);
  const price = isBlank(input.price) ? NaN : Number(input.price);
  const rawFee = Number(input.fee ?? 0);
  const fee = Number.isNaN(rawFee) ? 0 : rawFee; // blank or not a number: no fee
  const latestPrice = Number(latest.price);
  const numbers = [quantity, price, fee, latestPrice];
  if (
    !numbers.every(Number.isFinite) ||
    quantity <= 0 ||
    price <= 0 ||
    fee < 0 ||
    latestPrice <= 0
  ) {
    return null;
  }
  const cost = quantity * price + fee;
  const value = quantity * latestPrice;
  const gain = value - cost;
  return { value, gain, ratio: gain / cost, currency, day: latest.day };
}

/**
 * The request the dialog may send for a proposal, or null. Only while it is open, for an
 * instrument that can be stored (a picked symbol or the typed text, as its normalised ticker),
 * and for a real purchase day up to `today`. `query` is the instrument field's text; the caller
 * debounces it, and the date is empty until the person chooses one, so a half-typed name is not
 * sent anywhere.
 */
export function proposalTarget(state: {
  open: boolean;
  /** The picked symbol; empty while the instrument is only typed. */
  ticker: string;
  query: string;
  date: string;
  today: string;
}): { ticker: string; day: number } | null {
  if (!state.open || state.date > state.today) return null;
  const day = isoDayToUnix(state.date);
  const instrument = resolveInstrument({
    ticker: state.ticker,
    companyName: '',
    query: state.query,
  });
  return day === null || instrument === null ? null : { ticker: instrument.ticker, day };
}

export type ProposalHintKey =
  | 'priceLoading'
  | 'proposedExact'
  | 'proposedEarlier'
  | 'proposedUnconfirmed'
  | 'proposedNone'
  | 'proposedNoneTyped'
  | 'priceUnavailable';

/**
 * Which `modal.add.*` string a hint is, and what it names: `date` (a UTC day start) or `ticker`.
 * A close the source could not confirm says so; a typed (not picked) ticker with neither a close
 * nor a current price is flagged, since any one-word name is a valid ticker.
 */
export function proposalHintText(
  hint: ProposalHint,
  context: { day: number; typed: boolean; ticker: string; latest: DayClose | null }
): { key: ProposalHintKey; date?: number; ticker?: string } {
  switch (hint.kind) {
    case 'loading':
      return { key: 'priceLoading', date: context.day };
    case 'exact':
    case 'earlier':
      return {
        key: hint.sourceFailed
          ? 'proposedUnconfirmed'
          : hint.kind === 'exact'
            ? 'proposedExact'
            : 'proposedEarlier',
        date: hint.close.day,
      };
    case 'none':
      return context.typed && context.latest === null
        ? { key: 'proposedNoneTyped', ticker: context.ticker }
        : { key: 'proposedNone' };
    case 'unavailable':
      return { key: 'priceUnavailable' };
  }
}

/** What the dialog itself last wrote into the price and currency fields. */
export interface AppliedProposal {
  price: string;
  currency: CurrencyCode;
}

export type ProposalFill =
  | { action: 'set'; price: number; currency: CurrencyCode; applied: AppliedProposal }
  | { action: 'clear' }
  | { action: 'keep' };

/**
 * `nextPrice` plus the currency rule: once the dialog has applied a proposal, a currency the
 * person changed since is theirs, and the proposal (a price in the close's currency) no longer
 * touches either field. The restore link is how the person takes the proposal back.
 */
export function proposalFill(
  current: unknown,
  currentCurrency: string,
  applied: AppliedProposal | null,
  close: DayClose | null
): ProposalFill {
  if (applied && currentCurrency !== applied.currency) return { action: 'keep' };
  const step = nextPrice(current, applied?.price ?? null, close);
  if (step.action === 'set' && close) {
    return { ...step, applied: { price: close.price, currency: step.currency } };
  }
  return step.action === 'set' ? { action: 'keep' } : step;
}
