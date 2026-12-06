import { describe, expect, it } from 'vitest';
import type { CsvImportResult } from '@shared/schema';
import {
  balanceOffer,
  balanceOutcomeParts,
  choiceToRemember,
  closingEffect,
  endingParts,
  importEnding,
  initialBalanceChoice,
  statementBalancesInput,
  withClosing,
} from './import-ending';

const D_TO = Date.UTC(2026, 10, 30) / 1000;
const result = (patch: Partial<CsvImportResult> = {}): CsvImportResult => ({
  importedCount: 453,
  promotedCount: 0,
  statementBalance: { amount: '47912', currency: 'CZK', asOf: D_TO, line: 454, batchId: 'b1' },
  duplicateCount: 0,
  errorCount: 0,
  errors: [],
  duplicates: [],
  skippedDuplicates: [],
  skippedZero: 0,
  skippedFiltered: 0,
  dateRange: { from: Date.UTC(2025, 11, 1) / 1000, to: D_TO },
  uncategorizedCount: 27,
  lastBalance: '47912',
  suggestedRulePack: null,
  rowBalanceDays: 300,
  ...patch,
});

describe('importEnding', () => {
  it('leads to the newest month of the period and counts what is open', () => {
    expect(importEnding(result())).toEqual({
      written: true,
      cashflowDay: D_TO,
      uncategorized: 27,
      categorized: 426,
      duplicates: 0,
      errors: 0,
      promoted: 0,
    });
  });
  it('counts a promotion-only import as written', () => {
    const ending = importEnding(result({ importedCount: 0, promotedCount: 3 }));
    expect(ending.written).toBe(true);
    expect(ending.cashflowDay).toBe(D_TO);
  });
  it('has no Cashflow lead when nothing was written', () => {
    expect(importEnding(result({ importedCount: 0, dateRange: null })).cashflowDay).toBeNull();
  });
});

describe('balanceOffer', () => {
  it('offers the closing balance in the account currency and the history only with row balances', () => {
    expect(balanceOffer(result(), 'czk')).toEqual({ closing: true, history: true });
    expect(balanceOffer(result({ rowBalanceDays: 0 }), 'CZK')).toEqual({
      closing: true,
      history: false,
    });
    expect(balanceOffer(result(), 'EUR')).toEqual({ closing: false, history: false });
    expect(balanceOffer(result({ statementBalance: null }), 'CZK')).toEqual({
      closing: false,
      history: false,
    });
  });
});

describe('initialBalanceChoice', () => {
  const all = { closing: true, history: true };
  it('starts with the closing on and the history off on a fresh device', () => {
    expect(initialBalanceChoice(all, { closing: null, history: null })).toEqual({
      closing: true,
      history: false,
    });
  });
  it('starts the way the last import left it', () => {
    expect(initialBalanceChoice(all, { closing: true, history: true })).toEqual(all);
    expect(initialBalanceChoice(all, { closing: false, history: true })).toEqual({
      closing: false,
      history: false,
    });
  });
  it('never starts an option that is not offered', () => {
    expect(
      initialBalanceChoice({ closing: true, history: false }, { closing: true, history: true })
    ).toEqual({ closing: true, history: false });
  });
  it('turning the closing off turns the history off', () => {
    expect(withClosing(all, false)).toEqual({ closing: false, history: false });
    expect(withClosing({ closing: false, history: false }, true)).toEqual({
      closing: true,
      history: false,
    });
  });
});

describe('statementBalancesInput', () => {
  it('sends the closing balance and the history when both are chosen', () => {
    expect(
      statementBalancesInput(
        result(),
        null,
        { closing: true, history: true },
        { closing: true, history: true }
      )
    ).toEqual({
      batchId: 'b1',
      closing: { amount: '47912', currency: 'CZK', asOf: D_TO, confirmUnknownAsOf: true },
      history: true,
    });
  });
  it('writes nothing without the closing balance', () => {
    expect(
      statementBalancesInput(
        result(),
        D_TO,
        { closing: true, history: true },
        { closing: false, history: false }
      )
    ).toBeNull();
  });
  it('never asks for a history that was not offered', () => {
    expect(
      statementBalancesInput(
        result(),
        D_TO,
        { closing: true, history: false },
        { closing: true, history: true }
      )?.history
    ).toBe(false);
  });
});

describe('closingEffect and choiceToRemember', () => {
  it('says whether the statement becomes the current balance', () => {
    expect(closingEffect(D_TO, null)).toBe('current');
    expect(closingEffect(D_TO, D_TO)).toBe('current');
    expect(closingEffect(D_TO, D_TO + 86400)).toBe('history');
  });
  it('remembers only what was shown', () => {
    expect(
      choiceToRemember({ closing: true, history: false }, { closing: false, history: false })
    ).toEqual({ closing: false });
    expect(
      choiceToRemember({ closing: false, history: false }, { closing: false, history: false })
    ).toEqual({});
  });
});

describe('balanceOutcomeParts', () => {
  const outcome = (patch = {}) => ({
    written: 0,
    keptManual: 0,
    closingKept: false,
    skippedUnproven: 0,
    ...patch,
  });
  it('says how many days were written and nothing else when all went through', () => {
    expect(balanceOutcomeParts(outcome({ written: 301 }))).toEqual([
      { part: 'written', count: 301 },
    ]);
  });
  it('says nothing when nothing happened', () => {
    expect(balanceOutcomeParts(outcome())).toEqual([]);
  });
  it('says the hand-entered closing balance stayed without counting its day twice', () => {
    expect(balanceOutcomeParts(outcome({ closingKept: true, keptManual: 1 }))).toEqual([
      { part: 'closingKept' },
    ]);
    expect(balanceOutcomeParts(outcome({ written: 40, closingKept: true, keptManual: 3 }))).toEqual(
      [{ part: 'written', count: 40 }, { part: 'closingKept' }, { part: 'leftOut', count: 2 }]
    );
  });
  it('tells a mixed outcome in three parts', () => {
    expect(
      balanceOutcomeParts(
        outcome({ written: 28, keptManual: 2, closingKept: true, skippedUnproven: 3 })
      )
    ).toEqual([
      { part: 'written', count: 28 },
      { part: 'closingKept' },
      { part: 'leftOut', count: 4 },
    ]);
  });
  it('counts hand-entered and unproven days as one number left out', () => {
    expect(
      balanceOutcomeParts(outcome({ written: 10, keptManual: 2, skippedUnproven: 3 }))
    ).toEqual([
      { part: 'written', count: 10 },
      { part: 'leftOut', count: 5 },
    ]);
  });
});

describe('endingParts', () => {
  const dup = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ line: i, key: 'csvImport.duplicate', detail: null }));
  it('is clean when rows were written without duplicates or errors', () => {
    expect(endingParts(result())).toEqual([{ part: 'imported', count: 453 }, { part: 'clean' }]);
  });
  it('names duplicates and errors next to written rows', () => {
    expect(endingParts(result({ skippedDuplicates: dup(2) }))).toEqual([
      { part: 'imported', count: 453 },
      { part: 'duplicates', count: 2 },
    ]);
  });
  it('names the duplicates of an import of only duplicates', () => {
    expect(endingParts(result({ importedCount: 0, skippedDuplicates: dup(5) }))).toEqual([
      { part: 'nothing' },
      { part: 'duplicates', count: 5 },
    ]);
  });
  it('names the errors of an import where every row failed', () => {
    expect(endingParts(result({ importedCount: 0, errorCount: 4 }))).toEqual([
      { part: 'nothing' },
      { part: 'errors', count: 4 },
    ]);
  });
  it('names both when nothing was written', () => {
    expect(
      endingParts(result({ importedCount: 0, skippedDuplicates: dup(1), errorCount: 2 }))
    ).toEqual([
      { part: 'nothing' },
      { part: 'duplicates', count: 1 },
      { part: 'errors', count: 2 },
    ]);
  });
  it('has nothing to say for an empty import', () => {
    expect(endingParts(result({ importedCount: 0 }))).toEqual([]);
  });
});
