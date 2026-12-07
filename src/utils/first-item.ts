/**
 * The wizard's "První krok" (spec 2026-12-06 D2): one first item from the chosen areas, kept as a
 * draft until the profile exists, then written through the create command its own dialog uses.
 * Amounts in a draft are dot-decimal text; the forms normalise what was typed.
 */
import type {
  InsertBankAccount,
  InsertInvestmentTransaction,
  InsertLoan,
  InsertRealEstate,
} from '@shared/schema';
import type { AddInvestmentInitial } from '@/utils/add-investment';
import { utcDayStart } from '@/utils/period';
import type { TrackedAreas } from '@/utils/tracked-areas';

export type FirstItemKind = 'account' | 'investment' | 'property' | 'loan';

export type FirstItemDraft =
  | { kind: 'account'; name: string; balance: string; currency: string }
  | {
      kind: 'investment';
      ticker: string;
      companyName: string;
      quantity: string;
      price: string;
      currency: string;
      date: string;
    }
  | { kind: 'property'; name: string; value: string; currency: string }
  | { kind: 'loan'; name: string; outstanding: string; payment: string; currency: string };

/** Field → `common:validation.*` key (the backend's own keys for the same rule). */
export type FirstItemErrors = Partial<Record<string, string>>;

export type FirstItemPayload =
  | { kind: 'account'; data: InsertBankAccount }
  | {
      kind: 'investment';
      data: { ticker: string; companyName: string };
      initialTransaction: InsertInvestmentTransaction;
    }
  | { kind: 'property'; data: InsertRealEstate }
  | { kind: 'loan'; data: InsertLoan };

export type PreviewSlot = 'accounts' | 'investments' | 'realEstate' | 'liabilities';

const KIND_OF_AREA: readonly [keyof TrackedAreas, FirstItemKind][] = [
  ['accounts', 'account'],
  ['investments', 'investment'],
  ['realEstate', 'property'],
  ['liabilities', 'loan'],
];

export function firstItemKinds(areas: TrackedAreas): FirstItemKind[] {
  return KIND_OF_AREA.filter(([area]) => areas[area]).map(([, kind]) => kind);
}

export function emptyFirstItem(kind: FirstItemKind, currency: string): FirstItemDraft {
  switch (kind) {
    case 'account':
      return { kind, name: '', balance: '', currency };
    case 'investment':
      return { kind, ticker: '', companyName: '', quantity: '', price: '', currency, date: '' };
    case 'property':
      return { kind, name: '', value: '', currency };
    case 'loan':
      return { kind, name: '', outstanding: '', payment: '', currency };
  }
}

/** What the person typed per kind, so switching the kind or going back loses none of it. */
export type FirstItemDrafts = Record<FirstItemKind, FirstItemDraft>;

export function emptyFirstItems(currency: string): FirstItemDrafts {
  return {
    account: emptyFirstItem('account', currency),
    investment: emptyFirstItem('investment', currency),
    property: emptyFirstItem('property', currency),
    loan: emptyFirstItem('loan', currency),
  };
}

/** The kind the step shows: the one asked for while its area is on, else the first offered. */
export function shownKind(areas: TrackedAreas, wanted: FirstItemKind): FirstItemKind {
  const kinds = firstItemKinds(areas);
  return kinds.includes(wanted) ? wanted : kinds[0];
}

/**
 * The main currency changed on Co sledovat after the step was filled: a form still untouched
 * follows it, one the person typed into keeps the currency it shows.
 */
export function followMainCurrency(
  drafts: FirstItemDrafts,
  from: string,
  to: string
): FirstItemDrafts {
  const next = { ...drafts };
  for (const kind of Object.keys(drafts) as FirstItemKind[]) {
    if (JSON.stringify(drafts[kind]) === JSON.stringify(emptyFirstItem(kind, from)))
      next[kind] = emptyFirstItem(kind, to);
  }
  return next;
}

/** An edited field loses its error (the others keep theirs until the next Continue). */
export function clearEditedErrors(
  errors: FirstItemErrors,
  before: FirstItemDraft,
  after: FirstItemDraft
): FirstItemErrors {
  const next: FirstItemErrors = {};
  for (const [field, message] of Object.entries(errors)) {
    const edited =
      (before as unknown as Record<string, unknown>)[field] !==
      (after as unknown as Record<string, unknown>)[field];
    if (!edited) next[field] = message;
  }
  return next;
}

/**
 * The failed first item as the Overview may open it again: only while its area is on, so a
 * profile without the accounts area is never offered an account.
 */
export function retryableFirstItem(
  draft: FirstItemDraft,
  areas: TrackedAreas
): FirstItemDraft | null {
  return firstItemKinds(areas).includes(draft.kind) ? draft : null;
}

/**
 * A failed investment draft as the Přidat investici dialog opens it again: what was typed, in the
 * dialog's numbers. A quantity, price or date that does not read as the wizard reads it is left out.
 */
export function investmentRetryInitial(
  draft: Extract<FirstItemDraft, { kind: 'investment' }>,
  todayIso: string
): AddInvestmentInitial {
  const quantity = decimal(draft.quantity);
  const price = decimal(draft.price);
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(draft.date) && draft.date <= todayIso;
  return {
    ticker: draft.ticker,
    companyName: draft.companyName,
    currency: draft.currency,
    ...(dated ? { date: draft.date } : {}),
    ...(quantity !== null && quantity > 0 ? { quantity } : {}),
    ...(price !== null && price > 0 ? { pricePerUnit: price } : {}),
  };
}

export type InstrumentSearchStatus = 'idle' | 'searching' | 'failed' | 'noResults' | 'results';

/** What the instrument field's search is doing, from the hook's flags; a chosen result closes it. */
export function instrumentSearchStatus(input: {
  chosen: boolean;
  tooShort: boolean;
  failed: boolean;
  searching: boolean;
  resultCount: number;
}): InstrumentSearchStatus {
  if (input.chosen || input.tooShort) return 'idle';
  if (input.resultCount > 0) return 'results';
  if (input.failed) return 'failed';
  if (input.searching) return 'searching';
  return 'noResults';
}

/** Enter in the instrument field: with results showing it picks the first, else it submits the step. */
export function instrumentEnter(status: InstrumentSearchStatus): 'choose-first' | 'submit' {
  return status === 'results' ? 'choose-first' : 'submit';
}

const DECIMAL = /^-?\d+(\.\d+)?$/;
const decimal = (text: string): number | null => (DECIMAL.test(text.trim()) ? Number(text) : null);
const positive = (text: string) => (decimal(text) ?? 0) > 0;

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;
/** The backend caps names at 100 bytes (Rust `String::len`), not characters. */
const NAME_MAX_BYTES = 100;
const TICKER_MAX = 10;

/**
 * `todayIso` is today's UTC calendar date (`todayIsoUtc()`, as in every dialog of the app; the
 * backend's "today" is the UTC day too): a purchase dated `todayIso` is valid, the next day is not. Limits the
 * backend enforces only at the write (name bytes, ticker, currency) are checked here too,
 * because that write happens after the profile exists.
 */
export function validateFirstItem(draft: FirstItemDraft, todayIso: string): FirstItemErrors {
  const errors: FirstItemErrors = {};
  if (!/^[A-Za-z]{3}$/.test(draft.currency)) errors.currency = 'validation.currencyInvalid';
  switch (draft.kind) {
    case 'account':
      if (!draft.name.trim()) errors.name = 'validation.accountNameRequired';
      else if (utf8Bytes(draft.name.trim()) > NAME_MAX_BYTES)
        errors.name = 'validation.accountNameTooLong';
      if (draft.balance.trim() !== '' && decimal(draft.balance) === null)
        errors.balance = 'validation.invalidAmount';
      break;
    case 'investment':
      if (!draft.ticker.trim()) errors.ticker = 'validation.tickerRequired';
      else if (draft.ticker.trim().length > TICKER_MAX) errors.ticker = 'validation.tickerTooLong';
      else if (!/^[A-Za-z0-9.-]+$/.test(draft.ticker.trim()))
        errors.ticker = 'validation.tickerInvalid';
      if (!positive(draft.quantity)) errors.quantity = 'validation.quantityPositive';
      if (!positive(draft.price)) errors.price = 'validation.pricePositive';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) errors.date = 'validation.dateRequired';
      else if (draft.date > todayIso) errors.date = 'validation.purchaseDateInFuture';
      break;
    case 'property':
      if (!draft.name.trim()) errors.name = 'validation.propertyNameRequired';
      else if (utf8Bytes(draft.name.trim()) > NAME_MAX_BYTES)
        errors.name = 'validation.nameTooLong';
      if (draft.value.trim() === '') errors.value = 'validation.amountRequired';
      else if (!positive(draft.value)) errors.value = 'validation.invalidAmount';
      break;
    case 'loan':
      // The backend answers an over-long loan name with the same key as an empty one
      if (!draft.name.trim() || utf8Bytes(draft.name.trim()) > NAME_MAX_BYTES)
        errors.name = 'validation.loanNameRequired';
      if (!positive(draft.outstanding)) errors.outstanding = 'validation.principalPositive';
      if (draft.payment.trim() !== '' && (decimal(draft.payment) ?? -1) < 0)
        errors.payment = 'validation.monthlyPaymentPositive';
      break;
  }
  return errors;
}

/**
 * The create command's input as the item's own dialog would send it. `today` is the UTC day
 * start (unix seconds) of today, never a local midnight: the backend refuses a `marketPriceDate`
 * in the future, which a local day ahead of UTC would be. The caller passes the same UTC day to
 * `validateFirstItem` (`todayIsoUtc()`) and here (`utcDayStart(todayIsoUtc())`).
 */
export function firstItemPayload(draft: FirstItemDraft, today: number): FirstItemPayload {
  switch (draft.kind) {
    case 'account': {
      const balance = draft.balance.trim();
      return {
        kind: 'account',
        data: {
          name: draft.name.trim(),
          accountType: 'checking',
          currency: draft.currency,
          ...(balance !== '' ? { balance, balanceAsOf: today } : {}),
        },
      };
    }
    case 'investment': {
      const ticker = draft.ticker.trim();
      const companyName = draft.companyName.trim() || ticker;
      return {
        kind: 'investment',
        data: { ticker, companyName },
        initialTransaction: {
          type: 'buy',
          ticker,
          companyName,
          quantity: draft.quantity.trim(),
          pricePerUnit: draft.price.trim(),
          currency: draft.currency,
          transactionDate: utcDayStart(draft.date),
        },
      };
    }
    case 'property': {
      const name = draft.name.trim();
      return {
        kind: 'property',
        data: {
          name,
          // The backend requires an address; the one field stands in until the person edits it
          address: name,
          type: 'personal',
          purchasePrice: '0',
          purchasePriceCurrency: draft.currency,
          purchaseDate: null,
          marketPrice: draft.value.trim(),
          marketPriceCurrency: draft.currency,
          marketPriceDate: today,
          monthlyRent: null,
        },
      };
    }
    case 'loan': {
      const outstanding = draft.outstanding.trim();
      const payment = draft.payment.trim();
      return {
        kind: 'loan',
        data: {
          name: draft.name.trim(),
          // The original amount is not asked; the outstanding one is today's hand-entered balance
          principal: outstanding,
          currency: draft.currency,
          ...(payment !== '' ? { monthlyPayment: payment } : {}),
          balanceAnchorAmount: outstanding,
          balanceAnchorDate: today,
        },
      };
    }
  }
}

/** What the wizard's preview shows for a draft: the value in its area tile, or nothing yet. */
export function firstItemPreview(
  draft: FirstItemDraft
): { slot: PreviewSlot; amount: number; currency: string } | null {
  switch (draft.kind) {
    case 'account': {
      const v = decimal(draft.balance);
      return v === null ? null : { slot: 'accounts', amount: v, currency: draft.currency };
    }
    case 'investment': {
      const q = decimal(draft.quantity);
      const p = decimal(draft.price);
      return q === null || p === null || q <= 0 || p <= 0
        ? null
        : { slot: 'investments', amount: q * p, currency: draft.currency };
    }
    case 'property': {
      const v = decimal(draft.value);
      return v === null || v <= 0
        ? null
        : { slot: 'realEstate', amount: v, currency: draft.currency };
    }
    case 'loan': {
      const v = decimal(draft.outstanding);
      return v === null || v <= 0
        ? null
        : { slot: 'liabilities', amount: -v, currency: draft.currency };
    }
  }
}
