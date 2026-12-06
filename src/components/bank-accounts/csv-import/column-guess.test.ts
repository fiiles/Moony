import { describe, expect, it } from 'vitest';
import type { CsvPreviewResult, InferredColumns, InferredField } from '@shared/schema';
import { columnStepView, guessColumns, guessRows, SURE_CONFIDENCE } from './column-guess';

const field = (column: string, confidence = 0.95): InferredField => ({ column, confidence });
const HEADERS = ['Kdy', 'Kolik', 'Komu', 'Zpráva', 'Stav účtu'];

const inspection = (patch: Partial<CsvPreviewResult> = {}): CsvPreviewResult => ({
  headers: HEADERS,
  sampleRows: [['01.12.2025', '-842,00', 'Albert', 'nákup', '47 912,00']],
  totalRows: 453,
  delimiter: ';',
  suggestedMappings: {},
  headerRow: 0,
  detectedPresetId: null,
  dateFormat: '%d.%m.%Y',
  dateFormatAmbiguous: false,
  decimalSeparator: ',',
  encoding: 'UTF-8',
  suggestedDescriptionColumns: [],
  suggestedRowFilter: null,
  ...patch,
});

const inferred = (patch: Partial<InferredColumns> = {}): InferredColumns => ({
  date: field('Kdy'),
  dateFormat: '%d.%m.%Y',
  dateAmbiguous: false,
  amount: field('Kolik'),
  debit: null,
  credit: null,
  balance: field('Stav účtu', 0.9),
  signCheck: 'verified',
  currency: null,
  counterpartyIban: null,
  counterparty: field('Komu', 0.8),
  transactionId: null,
  description: ['Zpráva'],
  decimalSeparator: ',',
  ...patch,
});

describe('guessColumns', () => {
  it('fills from the content where the headers say nothing', () => {
    const guess = guessColumns(inspection(), inferred());
    expect(guess.mapping.dateColumn).toBe('Kdy');
    expect(guess.mapping.amountColumn).toBe('Kolik');
    expect(guess.mapping.balanceColumn).toBe('Stav účtu');
    expect(guess.mapping.descriptionColumns).toEqual(['Zpráva']);
    expect(guess.fromContent).toContain('date');
    expect(guess.confidence.amount).toBe(0.95);
  });

  it('keeps a header guess and its confidence over the content', () => {
    const guess = guessColumns(
      inspection({ suggestedMappings: { amount: ['Stav účtu', 0.7] } }),
      inferred()
    );
    expect(guess.mapping.amountColumn).toBe('Stav účtu');
    expect(guess.confidence.amount).toBe(0.7);
    // The content's balance is the column the header took: it is not used twice
    expect(guess.mapping.balanceColumn).toBe('');
  });

  it('does not take a content date whose day and month cannot be told', () => {
    const guess = guessColumns(inspection(), inferred({ dateAmbiguous: true }));
    expect(guess.mapping.dateColumn).toBe('');
  });

  it('takes a content pair whole', () => {
    const guess = guessColumns(
      inspection(),
      inferred({ amount: null, debit: field('Kolik'), credit: field('Komu') })
    );
    expect([guess.mapping.debitColumn, guess.mapping.creditColumn]).toEqual(['Kolik', 'Komu']);
  });
});

describe('columnStepView', () => {
  const view = (insp = inspection(), inf = inferred()) =>
    columnStepView(guessColumns(insp, inf), insp, inf);

  it('shows the summary when the date and the amount are sure', () => {
    expect(SURE_CONFIDENCE).toBe(0.9);
    expect(view()).toBe('summary');
  });

  it('opens the form when a required column is not sure or missing', () => {
    expect(view(inspection(), inferred({ date: field('Kdy', 0.85) }))).toBe('form');
    expect(view(inspection(), inferred({ amount: null }))).toBe('form');
    expect(
      view(
        inspection(),
        inferred({ amount: null, debit: field('Kolik'), credit: field('Komu', 0.8) })
      )
    ).toBe('form');
  });

  it('opens the form when the date order is open or the signs are reversed', () => {
    expect(view(inspection(), inferred({ dateAmbiguous: true }))).toBe('form');
    const headerDate = inspection({
      suggestedMappings: { date: ['Kdy', 0.95] },
      dateFormatAmbiguous: true,
    });
    expect(view(headerDate)).toBe('form');
    expect(view(inspection(), inferred({ signCheck: 'inverted' }))).toBe('form');
  });

  it('opens the form for a header-picked amount that is all positive', () => {
    const insp = inspection({
      suggestedMappings: { amount: ['Kolik', 0.95] },
      sampleRows: [
        ['01.12.2025', '842,00', 'Albert', 'nákup', ''],
        ['02.12.2025', '120,00', 'Tesco', 'nákup', ''],
      ],
    });
    expect(view(insp, inferred({ amount: null, balance: null }))).toBe('form');
  });

  it('shows the summary for a header-picked amount with both signs', () => {
    const insp = inspection({
      suggestedMappings: { amount: ['Kolik', 0.95] },
      sampleRows: [
        ['01.12.2025', '-842,00', 'Albert', 'nákup', ''],
        ['02.12.2025', '1 200,00', 'Firma', 'mzda', ''],
      ],
    });
    expect(view(insp, inferred({ amount: null, balance: null }))).toBe('summary');
  });

  it('keeps the summary for an inferred amount proved by a balance', () => {
    const insp = inspection({
      sampleRows: [['01.12.2025', '842,00', 'Albert', 'nákup', '47 912,00']],
    });
    expect(view(insp, inferred())).toBe('summary');
  });

  it('never replaces a matched preset', () => {
    expect(view(inspection({ detectedPresetId: 'cz-fio' }))).toBe('form');
  });
});

describe('guessRows', () => {
  it('lists what was found, required fields first', () => {
    const rows = guessRows(guessColumns(inspection(), inferred()));
    expect(rows.map((r) => r.field)).toEqual([
      'date',
      'amount',
      'counterparty',
      'description',
      'balance',
    ]);
    expect(rows[0]).toEqual({ field: 'date', columns: ['Kdy'], confidence: 0.95 });
    expect(rows[3]).toEqual({ field: 'description', columns: ['Zpráva'], confidence: null });
  });
});
