import type { CsvPreviewResult, InferredColumns, InferredField } from '@shared/schema';
import {
  AUTO_VALUE,
  EMPTY_MAPPING,
  isMappingComplete,
  mappingFromInspection,
  uniqueHeaders,
  type MappingState,
} from './import-config';

/** The columns the content inference could name, `''` for the ones it left out. */
export function mappingFromInferred(
  inferred: InferredColumns,
  inspection: CsvPreviewResult
): MappingState {
  const headers = new Set(uniqueHeaders(inspection.headers));
  const column = (found: InferredField | null): string =>
    found !== null && headers.has(found.column) ? found.column : '';

  const date = column(inferred.date);
  const amount = column(inferred.amount);
  const debit = column(inferred.debit);
  const credit = column(inferred.credit);
  const pair = amount === '' && debit !== '' && credit !== '';
  const account = column(inferred.counterpartyIban);
  // The content knows nothing of a bank code; the headers' own names decide it, next to an account number
  const bankCode = mappingFromInspection(inspection).counterpartyBankCodeColumn;

  return {
    ...EMPTY_MAPPING,
    dateColumn: date,
    dateFormat: date !== '' ? (inferred.dateFormat ?? AUTO_VALUE) : AUTO_VALUE,
    amountColumn: amount,
    debitColumn: pair ? debit : '',
    creditColumn: pair ? credit : '',
    balanceColumn: column(inferred.balance),
    currencyColumn: column(inferred.currency),
    counterpartyColumn: column(inferred.counterparty),
    counterpartyIbanColumn: account,
    counterpartyBankCodeColumn: account !== '' && headers.has(bankCode) ? bankCode : '',
    transactionIdColumn: column(inferred.transactionId),
    descriptionColumns: inferred.description.filter((name) => headers.has(name)),
    // Left to detect, so another amount column picked later is read with its own separator
    decimalSeparator: AUTO_VALUE,
    rowFilterEnabled: false,
  };
}

/** "Sure" in the form's confidence marks (`suggestionConfidence`): only then a column goes unasked. */
export const SURE_CONFIDENCE = 0.9;

export type GuessField =
  | 'date'
  | 'amount'
  | 'debit'
  | 'credit'
  | 'balance'
  | 'currency'
  | 'counterparty'
  | 'counterpartyIban'
  | 'transactionId';

type ColumnKey = Exclude<
  keyof MappingState,
  'descriptionColumns' | 'dateFormat' | 'decimalSeparator' | 'rowFilterEnabled'
>;

const FIELD_COLUMN: Record<GuessField, ColumnKey> = {
  date: 'dateColumn',
  amount: 'amountColumn',
  debit: 'debitColumn',
  credit: 'creditColumn',
  balance: 'balanceColumn',
  currency: 'currencyColumn',
  counterparty: 'counterpartyColumn',
  counterpartyIban: 'counterpartyIbanColumn',
  transactionId: 'transactionIdColumn',
};

/** The `suggestedMappings` role of each field (the headers' guess). */
const HEADER_ROLE: Record<GuessField, string> = {
  date: 'date',
  amount: 'amount',
  debit: 'debit',
  credit: 'credit',
  balance: 'balance',
  currency: 'currency',
  counterparty: 'counterparty',
  counterpartyIban: 'counterparty_iban',
  transactionId: 'transactionId',
};

export interface ColumnGuess {
  mapping: MappingState;
  /** 0..1 per filled field, from the source that filled it. */
  confidence: Partial<Record<GuessField, number>>;
  /** Fields the content filled because the headers said nothing. */
  fromContent: GuessField[];
}

const amountFilled = (m: MappingState) =>
  m.amountColumn !== '' || (m.debitColumn !== '' && m.creditColumn !== '');

/**
 * Spec 2026-12-06 C2: the columns of a CSV from its headers (`suggestedMappings`) and, where a
 * header says nothing, from its content (`infer_csv_columns`). A column is used once; the amount
 * comes whole from one source (a single column or both sides of a pair); a content date whose day
 * and month cannot be told is left for the person.
 */
export function guessColumns(inspection: CsvPreviewResult, inferred: InferredColumns): ColumnGuess {
  const headers = mappingFromInspection(inspection);
  const content = mappingFromInferred(inferred, inspection);
  let mapping: MappingState = { ...headers };
  const confidence: Partial<Record<GuessField, number>> = {};
  const fromContent: GuessField[] = [];
  for (const field of Object.keys(FIELD_COLUMN) as GuessField[]) {
    if (mapping[FIELD_COLUMN[field]] !== '') {
      confidence[field] = inspection.suggestedMappings[HEADER_ROLE[field]]?.[1] ?? 0;
    }
  }
  const used = () =>
    new Set<string>(
      [
        ...(Object.values(FIELD_COLUMN) as ColumnKey[]).map((k) => mapping[k]),
        ...mapping.descriptionColumns,
      ].filter((c) => c !== '')
    );
  const take = (field: GuessField) => {
    const column = content[FIELD_COLUMN[field]];
    if (column === '' || mapping[FIELD_COLUMN[field]] !== '' || used().has(column)) return;
    mapping = { ...mapping, [FIELD_COLUMN[field]]: column };
    confidence[field] = inferred[field]?.confidence ?? 0;
    fromContent.push(field);
  };
  if (!inferred.dateAmbiguous) {
    take('date');
    if (fromContent.includes('date')) mapping = { ...mapping, dateFormat: content.dateFormat };
  }
  if (!amountFilled(headers)) {
    if (content.amountColumn !== '') take('amount');
    else if (content.debitColumn !== '' && content.creditColumn !== '') {
      take('debit');
      take('credit');
    }
  }
  for (const field of [
    'balance',
    'currency',
    'counterparty',
    'counterpartyIban',
    'transactionId',
  ] as const) {
    take(field);
  }
  if (mapping.descriptionColumns.length === 0) {
    const taken = used();
    mapping = {
      ...mapping,
      descriptionColumns: content.descriptionColumns.filter((c) => !taken.has(c)),
    };
  }
  return { mapping, confidence, fromContent };
}

export type ColumnStepView = 'summary' | 'form';

/**
 * Spec 2026-12-06 C2: the short summary for a file no preset describes when the date and the
 * amount (or both sides of a pair) are sure, the date's day/month order is known and the running
 * balance did not prove the amounts' signs reversed; else today's full form.
 */
export function columnStepView(
  guess: ColumnGuess,
  inspection: CsvPreviewResult,
  inferred: InferredColumns
): ColumnStepView {
  const { mapping, confidence, fromContent } = guess;
  if (inspection.detectedPresetId !== null || !isMappingComplete(mapping)) return 'form';
  const sure = (field: GuessField) => (confidence[field] ?? 0) >= SURE_CONFIDENCE;
  if (!sure('date')) return 'form';
  if (mapping.amountColumn !== '' ? !sure('amount') : !(sure('debit') && sure('credit'))) {
    return 'form';
  }
  if (!fromContent.includes('date') && inspection.dateFormatAmbiguous) return 'form';
  const checked =
    (mapping.amountColumn !== '' && mapping.amountColumn === inferred.amount?.column) ||
    (mapping.amountColumn === '' &&
      mapping.debitColumn === inferred.debit?.column &&
      mapping.creditColumn === inferred.credit?.column);
  if (checked && inferred.signCheck === 'inverted') return 'form';
  // A single column the headers chose, all positive in the sample, with nothing proving its signs
  if (amountsAllPositive(mapping, inferred, inspection)) return 'form';
  return 'summary';
}

export interface GuessRow {
  field: GuessField | 'description';
  columns: string[];
  /** null where no single confidence applies (the description columns). */
  confidence: number | null;
}

/** The summary's lines: date, the amount or its pair, then the optional fields that were found. */
export function guessRows({ mapping, confidence }: ColumnGuess): GuessRow[] {
  const one = (field: GuessField): GuessRow[] => {
    const column = mapping[FIELD_COLUMN[field]];
    return column === ''
      ? []
      : [{ field, columns: [column], confidence: confidence[field] ?? null }];
  };
  const amount = mapping.amountColumn !== '' ? one('amount') : [...one('debit'), ...one('credit')];
  const description: GuessRow[] =
    mapping.descriptionColumns.length > 0
      ? [{ field: 'description', columns: [...mapping.descriptionColumns], confidence: null }]
      : [];
  return [
    ...one('date'),
    ...amount,
    ...one('counterparty'),
    ...one('counterpartyIban'),
    ...description,
    ...one('balance'),
    ...one('currency'),
    ...one('transactionId'),
  ];
}

export function cellOf(
  inspection: CsvPreviewResult,
  row: readonly string[],
  header: string
): string {
  const index = inspection.headers.indexOf(header);
  return index < 0 ? '' : (row[index] ?? '').trim();
}

const MINUSES = /[\u2212\u2012\u2013]/g;
/** `10.10.2026`, `2026-10-10`, `3/4/26`, `10.10.`: three numbers between one kind of separator. */
const DATE_LIKE = /^\d{1,4}([./-])\d{1,2}\1\d{0,4}$/;

/**
 * A cell read as a number the way banks write one: a sign or brackets, digit groups, a decimal
 * mark, a currency before or after it, `1500,-`. A date is no number. `null` for anything that is
 * not one.
 */
function readNumber(cell: string): { body: string } | null {
  const text = cell
    .trim()
    .replace(MINUSES, '-')
    .replace(/^(?:\p{Sc}|[A-Za-z]{3}(?=\s))\s*/u, '') // "€ 12,50", "CZK 5 000"
    .replace(/\s*(?:\p{Sc}|\p{L}{1,4}\.?)$/u, '') // "1 500 Kč", "12,50 €"
    .replace(/[,.]-$/, ''); // "1500,-"
  const body = text.replace(/[\s'’]/g, '');
  if (!/^[+-]?\(?\d[\d.,]*\)?$/.test(body) || DATE_LIKE.test(body)) return null;
  return { body };
}

export const isNumericCell = (cell: string) => readNumber(cell) !== null;
export const isNonZero = (cell: string) => /[1-9]/.test(readNumber(cell)?.body ?? '');

/**
 * Whether the import reads a cell as negative (`clean_and_parse_amount`): a minus before or after
 * the number, or brackets around it, whatever currency or letters stand outside them.
 */
function readsNegative(cell: string): boolean {
  const core = cell.trim().replace(/^[\s\p{L}\p{Sc}]+|[\s\p{L}\p{Sc}]+$/gu, '');
  return /^[(\-−‒–]|[)\-−‒–]$/u.test(core);
}

/**
 * The single amount column the person chose holds only positive amounts in the sample rows and
 * nothing proves its signs: every expense would be saved as income. Not for a pair (it reads its
 * sides), nor for the inferred column — the inference read it over many more rows, and took it
 * only with both signs or with a balance that proved them (any other column is `unchecked`).
 */
export function amountsAllPositive(
  mapping: MappingState,
  inferred: InferredColumns,
  inspection: CsvPreviewResult
): boolean {
  const column = mapping.amountColumn;
  if (column === '' || column === inferred.amount?.column) return false;
  const cells = inspection.sampleRows
    .map((row) => cellOf(inspection, row, column))
    .filter((cell) => cell !== '');
  return (
    cells.length > 0 &&
    cells.every(isNumericCell) &&
    cells.some(isNonZero) &&
    !cells.some(readsNegative)
  );
}
