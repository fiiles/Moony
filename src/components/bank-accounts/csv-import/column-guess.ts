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
  inspection: Pick<CsvPreviewResult, 'detectedPresetId' | 'dateFormatAmbiguous'>,
  inferred: Pick<InferredColumns, 'signCheck' | 'amount' | 'debit' | 'credit'>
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
