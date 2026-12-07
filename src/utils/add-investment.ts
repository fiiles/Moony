/**
 * The rules of the Přidat investici dialog (spec 2026-12-06, package E): which instrument is
 * added, what the price field says about the proposed price, when a proposal may fill the field,
 * and the "today's value" line. Prices stay in their own currency; nothing is converted.
 */
import type { DayClose, PurchasePriceProposal } from '@shared/schema';
import { currencyCodeSchema, type CurrencyCode } from '@shared/currencies';
import { currencyForExchange, exchangeName } from '@/utils/exchange-names';
import { isoDayToUnix } from '@/utils/stock-splits';
import type { InstrumentSearchStatus } from '@/utils/first-item';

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

/**
 * The currency the picked row names: the exchange's usual one (`pickedFromResult`) until a
 * proposal for the instrument has arrived, then the currency it is quoted in (its close, else its
 * newest price), else the one the profile already holds it in. `proposal` must be the one for the
 * instrument and day the form holds now.
 */
export function pickedRowCurrency(
  picked: PickedInstrument,
  proposal: PurchasePriceProposal | undefined
): string | null {
  return (
    proposal?.close?.currency ??
    proposal?.latest?.currency ??
    proposal?.heldCurrency ??
    picked.currency
  );
}

/**
 * The text the instrument search may send: the typed text only while the dialog is open and
 * nothing is picked. A closed dialog searches nothing, so a text left behind by Cancel is never
 * sent again (a reconnect refetches every enabled query).
 */
export function instrumentSearchText(state: {
  open: boolean;
  picked: boolean;
  query: string;
}): string {
  return state.open && !state.picked ? state.query : '';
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
  | { kind: 'exact'; close: DayClose; unconfirmed: boolean }
  | { kind: 'earlier'; close: DayClose; unconfirmed: boolean }
  | { kind: 'held'; currency: string }
  | { kind: 'none' }
  | { kind: 'unavailable' };

/**
 * What the price field says about the proposal for `day`: loading, the day's own close, the
 * nearest earlier close (its day is said), the currency a held ticker must be entered in when no
 * close can be proposed because a price in another currency was withheld (`currencyWithheld`),
 * none known, or prices unavailable. Null while there is no day or no
 * instrument to ask about. `unconfirmed` on `exact`/`earlier` means the close could not be
 * confirmed: the provider failed, or the close is a stored row not yet settled to the day's close.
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
      unconfirmed: proposal.sourceFailed || proposal.closeUnconfirmed,
    };
  }
  // the service withheld a price in another currency than a held ticker's
  if (proposal.heldCurrency && proposal.currencyWithheld) {
    return { kind: 'held', currency: proposal.heldCurrency };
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
 * Typed (not picked) text asks for a proposal only when the instrument search cannot help: it
 * found nothing, it failed (offline), or the text is too short to be searched (one letter). Never
 * while the search runs or suggestions show: partial text that looks like a ticker is not asked.
 */
export function typedMayAsk(status: InstrumentSearchStatus): boolean {
  return status !== 'searching' && status !== 'results';
}

/** The validation message for the instrument field, or null when an instrument can be stored. */
export function instrumentIssue(entry: {
  ticker: string;
  query: string;
}): 'validation.instrumentRequired' | 'validation.instrumentNotStorable' | null {
  if (resolveInstrument({ ...entry, companyName: '' })) return null;
  // the person did pick something: say it cannot be added rather than "pick one"
  return entry.ticker.trim() !== ''
    ? 'validation.instrumentNotStorable'
    : 'validation.instrumentRequired';
}

/**
 * The request the dialog may send for a proposal, or null. Only while it is open, for an
 * instrument that can be stored (a picked symbol or the typed text, as its normalised ticker),
 * and for a real purchase day up to `today`. Typed text counts only once it has rested
 * (`settledQuery`, debounced by the caller, equals the field's text), and the date is empty until
 * the person chooses one, so a half-typed name, or the previous text, is not sent anywhere.
 */
export function proposalTarget(state: {
  open: boolean;
  /** The picked symbol; empty while the instrument is only typed. */
  ticker: string;
  /** The instrument field's text as it is now. */
  query: string;
  /** `query` after the caller's debounce. */
  settledQuery: string;
  date: string;
  today: string;
  /** What the instrument search says about `query` (used only for typed text). */
  searchStatus: InstrumentSearchStatus;
}): { ticker: string; day: number } | null {
  if (!state.open || state.date > state.today) return null;
  if (state.ticker === '' && !typedMayAsk(state.searchStatus)) return null;
  if (state.ticker === '' && state.settledQuery !== state.query) return null;
  const day = isoDayToUnix(state.date);
  const instrument = resolveInstrument({
    ticker: state.ticker,
    companyName: '',
    query: state.query,
  });
  return day === null || instrument === null ? null : { ticker: instrument.ticker, day };
}

/**
 * The `modal.add.*` strings the hint can show, plus the restore link: built as keys at run time,
 * so the key scanner cannot see them. `ProposalHintKey` is derived from this list: a hint key
 * missing here is a type error where it is returned.
 */
export const PROPOSAL_HINT_KEYS = [
  'priceLoading',
  'proposedExact',
  'proposedEarlier',
  'proposedUnconfirmed',
  'proposedNone',
  'proposedNoneTyped',
  'priceUnavailable',
  'heldCurrency',
  'currencyMoved',
  'restoreProposed',
] as const;

export type ProposalHintKey = Exclude<(typeof PROPOSAL_HINT_KEYS)[number], 'restoreProposed'>;

/**
 * Which `modal.add.*` string a hint is, and what it names: `date` (a UTC day start), `ticker` or
 * `currency`. A close that could not be confirmed says so; a typed (not picked) ticker with
 * neither a close nor a current price is flagged, since any one-word name is a valid ticker.
 */
export function proposalHintText(
  hint: ProposalHint,
  context: { day: number; typed: boolean; ticker: string; latest: DayClose | null }
): { key: ProposalHintKey; date?: number; ticker?: string; currency?: string } {
  switch (hint.kind) {
    case 'loading':
      return { key: 'priceLoading', date: context.day };
    case 'exact':
    case 'earlier':
      return {
        key: hint.unconfirmed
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
    case 'held':
      return { key: 'heldCurrency', currency: hint.currency };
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

/** What the dialog itself last wrote into the price field, and for which instrument and day. */
export interface PriceOwnership extends AppliedProposal {
  ticker: string;
  day: number;
}

export type PriceWrite =
  | { action: 'set'; price: number; currency: CurrencyCode }
  /** Empty the price; with `currency`, also move the currency to a held ticker's. */
  | { action: 'clear'; currency?: CurrencyCode }
  /** Only the currency moves, to the one a held ticker is held in; the price stays. */
  | { action: 'currency'; currency: CurrencyCode }
  | { action: 'none' };

export type OwnershipEvent =
  /**
   * A proposal arrived; `now` is the instrument and day the form holds at this moment.
   * `heldCurrency` is the currency the profile already holds the ticker in (null: not held).
   */
  | {
      type: 'proposal';
      proposal: {
        ticker: string;
        day: number;
        close: DayClose | null;
        heldCurrency: string | null;
      };
      now: { ticker: string | null; day: number | null };
    }
  /** The request the form would make changed (null: none may be made). */
  | { type: 'target'; target: { ticker: string; day: number } | null }
  /** An instrument was picked, or "Změnit" cleared it. */
  | { type: 'instrumentChanged' }
  /** The person took the proposal back. */
  | { type: 'restore'; close: DayClose; ticker: string; day: number }
  /** The dialog opened. */
  | { type: 'opened' };

export interface OwnershipOutcome {
  write: PriceWrite;
  owned: PriceOwnership | null;
}

const NO_WRITE: PriceWrite = { action: 'none' };

/** Gives up ownership: a price still exactly as written goes with it, an edited one stays. */
function release(owned: PriceOwnership | null, price: unknown): OwnershipOutcome {
  if (!owned) return { write: NO_WRITE, owned: null };
  return { write: samePrice(price, owned.price) ? { action: 'clear' } : NO_WRITE, owned: null };
}

/**
 * Whose price is in the field. `owned` is what the dialog last wrote; an edit of the price or the
 * currency by the person is read from the form (`form`) against it, not signalled. A price the
 * person typed is never replaced by a proposal; a price the dialog wrote never outlives its
 * instrument (a pick, "Změnit", other typed text, a vanished target, a new opening); a proposal
 * counts only for the instrument and day the form holds at that moment.
 *
 * For a ticker the profile already holds, the proposal moves the currency to the held one, also
 * over a currency the person chose (before or after an earlier proposal): the create refuses any
 * other. A typed price stays as it is; the hint says which currency it is now read in.
 */
export function priceOwnership(
  owned: PriceOwnership | null,
  event: OwnershipEvent,
  form: { price: unknown; currency: string }
): OwnershipOutcome {
  switch (event.type) {
    case 'proposal': {
      const { proposal, now } = event;
      if (proposal.ticker !== now.ticker || proposal.day !== now.day) {
        return { write: NO_WRITE, owned };
      }
      const parsed = currencyCodeSchema.safeParse(proposal.heldCurrency);
      const held = parsed.success ? parsed.data : null;
      // the service sends no close in another currency for a held ticker; never fill one anyway
      const close = held && proposal.close?.currency !== held ? null : proposal.close;
      // a held ticker's currency is the held one, whoever changed the field
      const step = proposalFill(form.price, held ?? form.currency, owned, close);
      const moved = held !== null && held !== form.currency ? held : null;
      if (step.action === 'set') {
        return {
          write: { action: 'set', price: step.price, currency: step.currency },
          owned: { ...step.applied, ticker: proposal.ticker, day: proposal.day },
        };
      }
      if (step.action === 'clear') {
        return { write: moved ? { action: 'clear', currency: moved } : step, owned: null };
      }
      return { write: moved ? { action: 'currency', currency: moved } : NO_WRITE, owned };
    }
    case 'target':
      return owned && (event.target === null || event.target.ticker !== owned.ticker)
        ? release(owned, form.price)
        : { write: NO_WRITE, owned };
    case 'instrumentChanged':
      return release(owned, form.price);
    case 'opened':
      return { write: NO_WRITE, owned: null };
    case 'restore': {
      const currency = currencyCodeSchema.safeParse(event.close.currency);
      if (!currency.success) return { write: NO_WRITE, owned };
      return {
        write: { action: 'set', price: Number(event.close.price), currency: currency.data },
        owned: {
          price: event.close.price,
          currency: currency.data,
          ticker: event.ticker,
          day: event.day,
        },
      };
    }
  }
}

/**
 * The dialog moved the currency to the one a held ticker is held in while the price in the field
 * was the person's own: for which ticker, and the price and currency the field held right after.
 */
export interface CurrencyMove {
  ticker: string;
  price: unknown;
  currency: string;
}

/**
 * The currency move the hint tells about after an event (`form` as it was before `write`). A
 * proposal that only moves the currency (a `currency` write) under a price the person typed starts
 * it; a write of the price (filled, emptied, taken back) ends it, since the field then holds the
 * dialog's price or none; so does another instrument (a pick, "Změnit", other typed text, a
 * vanished target) or a new opening.
 */
export function currencyMoveAfter(
  previous: CurrencyMove | null,
  event: OwnershipEvent,
  write: PriceWrite,
  form: { price: unknown; currency: string }
): CurrencyMove | null {
  switch (event.type) {
    case 'opened':
    case 'instrumentChanged':
      return null;
    case 'target':
      return event.target !== null && event.target.ticker === previous?.ticker ? previous : null;
    case 'proposal':
      if (write.action === 'currency') {
        return isUntyped(form.price)
          ? null
          : { ticker: event.proposal.ticker, price: form.price, currency: write.currency };
      }
      break;
    case 'restore':
      break;
  }
  return write.action === 'none' ? previous : null;
}

/**
 * The move after the person's own edit: it stands only while the field holds the price and the
 * currency it held when the currency moved. Changing either by hand ends it.
 */
export function currencyMoveAfterEdit(
  move: CurrencyMove | null,
  form: { price: unknown; currency: string }
): CurrencyMove | null {
  if (!move || form.currency !== move.currency) return null;
  const same =
    Object.is(form.price, move.price) ||
    (!isBlank(form.price) && !isBlank(move.price) && Number(form.price) === Number(move.price));
  return same ? move : null;
}

export type HintView =
  | { kind: 'restore'; close: DayClose }
  | {
      kind: 'text';
      key: ProposalHintKey;
      date?: number;
      ticker?: string;
      currency?: string;
      /** A close the link beside the text brings back. */
      restore?: DayClose;
    };

/**
 * What sits under the price: the text of the hint, or, when it names a close the field no longer
 * shows (another price or currency), the link that brings that close back. While the currency the
 * dialog moved to a held ticker's stands under the person's own price (`currencyMoved`), it says
 * so whatever the hint is, with the link beside it when a close in that currency can be taken.
 * When the person changed the currency away from the held one, it says which currency the price
 * must be in instead: that matters more than the link.
 */
export function proposalHintView(
  hint: ProposalHint,
  context: {
    day: number;
    typed: boolean;
    ticker: string;
    latest: DayClose | null;
    price: unknown;
    currency: string;
    /** The proposal's `heldCurrency`. */
    heldCurrency: string | null;
    /** The currency move under the person's own price still stands (`currencyMoveAfterEdit`). */
    currencyMoved: boolean;
  }
): HintView {
  const takeBack =
    (hint.kind === 'exact' || hint.kind === 'earlier') &&
    !isProposedPrice(context.price, context.currency, hint.close)
      ? hint.close
      : null;
  if (context.currencyMoved) {
    // the close can be taken only in the currency the field now holds
    const restore = takeBack?.currency === context.currency ? { restore: takeBack } : {};
    return { kind: 'text', key: 'currencyMoved', currency: context.currency, ...restore };
  }
  if (takeBack) {
    const held = context.heldCurrency;
    if (held && context.currency !== held) {
      return { kind: 'text', ...proposalHintText({ kind: 'held', currency: held }, context) };
    }
    return { kind: 'restore', close: takeBack };
  }
  return { kind: 'text', ...proposalHintText(hint, context) };
}
