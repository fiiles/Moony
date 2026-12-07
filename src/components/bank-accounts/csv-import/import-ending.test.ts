import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { CsvImportResult } from '@shared/schema';
import {
  ENDING_SEPARATOR,
  balanceOffer,
  balanceOutcomeParts,
  balanceSectionVisible,
  endingTone,
  choiceToRemember,
  closingEffect,
  doneSummary,
  endingPartText,
  endingParts,
  importEnding,
  initialBalanceChoice,
  statementBalancesInput,
  withClosing,
} from './import-ending';

const D_TO = Date.UTC(2026, 10, 30) / 1000;
const DAY = 86400;
/** A UTC today after the statement's closing day. */
const TODAY = D_TO + 6 * DAY;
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
    expect(balanceOffer(result(), 'czk', TODAY)).toEqual({ closing: true, history: true });
    expect(balanceOffer(result({ rowBalanceDays: 0 }), 'CZK', TODAY)).toEqual({
      closing: true,
      history: false,
    });
    expect(balanceOffer(result(), 'EUR', TODAY)).toEqual({ closing: false, history: false });
    expect(balanceOffer(result({ statementBalance: null }), 'CZK', TODAY)).toEqual({
      closing: false,
      history: false,
    });
  });
  it('offers a closing dated UTC today but none dated after it, and then no history', () => {
    expect(balanceOffer(result(), 'CZK', D_TO)).toEqual({ closing: true, history: true });
    expect(balanceOffer(result(), 'CZK', D_TO - DAY)).toEqual({ closing: false, history: false });
  });
});

describe('initialBalanceChoice', () => {
  const all = { closing: true, history: true };
  const dated = { balance: '1200', balanceAsOf: D_TO - 30 * DAY };
  it('starts with the closing on and the history off on a fresh device', () => {
    expect(initialBalanceChoice(all, { closing: null, history: null }, dated)).toEqual({
      closing: true,
      history: false,
    });
  });
  it('starts the way the last import left it', () => {
    expect(initialBalanceChoice(all, { closing: true, history: true }, dated)).toEqual(all);
    expect(initialBalanceChoice(all, { closing: false, history: true }, dated)).toEqual({
      closing: false,
      history: false,
    });
  });
  it('never starts an option that is not offered', () => {
    expect(
      initialBalanceChoice(
        { closing: true, history: false },
        { closing: true, history: true },
        dated
      )
    ).toEqual({ closing: true, history: false });
  });
  it('starts the closing off over an undated balance, whatever is remembered', () => {
    const undated = { balance: '120000', balanceAsOf: null };
    expect(initialBalanceChoice(all, { closing: true, history: true }, undated)).toEqual({
      closing: false,
      history: false,
    });
    expect(initialBalanceChoice(all, { closing: null, history: null }, undated)).toEqual({
      closing: false,
      history: false,
    });
  });
  it('starts as usual over an undated zero balance or before the account is read', () => {
    const remembered = { closing: true, history: true };
    expect(initialBalanceChoice(all, remembered, { balance: '0', balanceAsOf: null })).toEqual(all);
    expect(initialBalanceChoice(all, remembered, { balance: '0.00', balanceAsOf: null })).toEqual(
      all
    );
    expect(initialBalanceChoice(all, remembered, null)).toEqual(all);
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
  const account = (balanceAsOf: number | null, balance = '1200') => ({ balance, balanceAsOf });
  it('says whether the statement becomes the current balance', () => {
    expect(closingEffect(D_TO, account(null, '0'), [])).toBe('current');
    expect(closingEffect(D_TO, account(D_TO), [])).toBe('current');
    expect(closingEffect(D_TO, account(D_TO + DAY), [])).toBe('history');
    expect(closingEffect(D_TO, null, undefined)).toBe('current');
  });
  it('says that an undated balance would be replaced', () => {
    expect(closingEffect(D_TO, account(null, '120000'), [])).toBe('replacesUndated');
  });
  it('says that a hand-entered balance of the closing day stays', () => {
    const records = [
      { asOf: D_TO, source: 'manual' as const },
      { asOf: D_TO + 3 * DAY, source: 'manual' as const },
    ];
    expect(closingEffect(D_TO, account(D_TO + 3 * DAY), records)).toBe('kept');
    expect(closingEffect(D_TO, account(D_TO), [{ asOf: D_TO, source: 'manual' }])).toBe('kept');
    // A statement's record of that day is replaced, so it does not keep the day
    expect(closingEffect(D_TO, account(D_TO), [{ asOf: D_TO, source: 'statement' }])).toBe(
      'current'
    );
  });
  it('remembers only what was shown', () => {
    expect(
      choiceToRemember({ closing: true, history: false }, { closing: false, history: false })
    ).toEqual({ closing: false });
    expect(
      choiceToRemember({ closing: false, history: false }, { closing: false, history: false })
    ).toEqual({});
  });
  it('does not remember a closing started off over an undated balance unless the person chose', () => {
    const all = { closing: true, history: true };
    const off = { closing: false, history: false };
    expect(choiceToRemember(all, off, { closingForcedOff: true, picked: false })).toEqual({});
    expect(
      choiceToRemember(
        all,
        { closing: true, history: false },
        { closingForcedOff: true, picked: true }
      )
    ).toEqual({ closing: true, history: false });
    expect(choiceToRemember(all, off, { closingForcedOff: false, picked: false })).toEqual(off);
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
      [
        { part: 'written', count: 40 },
        { part: 'closingKept' },
        { part: 'leftOut', count: 2, reasons: 'manual' },
      ]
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
      { part: 'leftOut', count: 4, reasons: 'both' },
    ]);
  });
  it('counts hand-entered and unproven days as one number left out', () => {
    expect(
      balanceOutcomeParts(outcome({ written: 10, keptManual: 2, skippedUnproven: 3 }))
    ).toEqual([
      { part: 'written', count: 10 },
      { part: 'leftOut', count: 5, reasons: 'both' },
    ]);
  });
});

describe('endingParts', () => {
  const dup = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ line: i, key: 'csvImport.duplicate', detail: null }));
  it('imported only: the rows and clean', () => {
    expect(endingParts(result())).toEqual([{ part: 'imported', count: 453 }, { part: 'clean' }]);
  });
  it('duplicates only: nothing imported and the duplicates', () => {
    expect(endingParts(result({ importedCount: 0, skippedDuplicates: dup(5) }))).toEqual([
      { part: 'nothing' },
      { part: 'duplicates', count: 5 },
    ]);
  });
  it('errors only: nothing imported and the errors', () => {
    expect(endingParts(result({ importedCount: 0, errorCount: 4 }))).toEqual([
      { part: 'nothing' },
      { part: 'errors', count: 4 },
    ]);
  });
  it('promoted only: what was booked, never "nothing"', () => {
    expect(endingParts(result({ importedCount: 0, promotedCount: 3 }))).toEqual([
      { part: 'promoted', count: 3 },
      { part: 'clean' },
    ]);
  });
  it('mixed: every part that is not zero, in order', () => {
    expect(
      endingParts(result({ promotedCount: 2, skippedDuplicates: dup(1), errorCount: 2 }))
    ).toEqual([
      { part: 'imported', count: 453 },
      { part: 'promoted', count: 2 },
      { part: 'duplicates', count: 1 },
      { part: 'errors', count: 2 },
    ]);
  });
  it('says nothing was imported for an empty import', () => {
    expect(endingParts(result({ importedCount: 0 }))).toEqual([{ part: 'nothing' }]);
  });
});

describe('endingPartText', () => {
  const t = ((key: string, options?: { count?: number }) =>
    options?.count === undefined ? key : `${key}:${options.count}`) as unknown as TFunction;
  const line = (patch: Partial<CsvImportResult>) =>
    endingParts(result(patch))
      .map((part) => endingPartText(part, t))
      .join(ENDING_SEPARATOR);
  it('joins the parts as a "·" list, the same on both platforms', () => {
    expect(line({ importedCount: 0, skippedDuplicates: [], errorCount: 0, promotedCount: 3 })).toBe(
      'csvImport.ending.promoted:3 · csvImport.ending.clean'
    );
    expect(line({ importedCount: 0, errorCount: 2 })).toBe(
      'csvImport.done.nothing · csvImport.ending.errors:2'
    );
    expect(line({})).toBe('csvImport.ending.imported:453 · csvImport.ending.clean');
  });
});

describe('doneSummary', () => {
  it('sums up the period only when rows were imported', () => {
    expect(doneSummary(result())).toEqual({ count: 453, from: result().dateRange!.from, to: D_TO });
    expect(doneSummary(result({ importedCount: 0, promotedCount: 3 }))).toBeNull();
    expect(doneSummary(result({ dateRange: null }))).toBeNull();
  });
});

describe('balanceOutcomeParts reasons', () => {
  const outcome = (patch = {}) => ({
    written: 0,
    keptManual: 0,
    closingKept: false,
    skippedUnproven: 0,
    ...patch,
  });
  it('names only the hand-entered balance when nothing was unproven', () => {
    expect(balanceOutcomeParts(outcome({ keptManual: 2 }))).toEqual([
      { part: 'leftOut', count: 2, reasons: 'manual' },
    ]);
  });
  it('names the unproven reason (incomplete day or dates out of order) alone', () => {
    expect(balanceOutcomeParts(outcome({ skippedUnproven: 4 }))).toEqual([
      { part: 'leftOut', count: 4, reasons: 'unproven' },
    ]);
  });
  it('does not count the closing day as a hand-entered reason', () => {
    expect(
      balanceOutcomeParts(outcome({ closingKept: true, keptManual: 1, skippedUnproven: 2 }))
    ).toEqual([{ part: 'closingKept' }, { part: 'leftOut', count: 2, reasons: 'unproven' }]);
  });
});

describe('balanceSectionVisible', () => {
  it('hides the section when nothing is offered and the currency is right', () => {
    expect(balanceSectionVisible({ closing: false, history: false }, false)).toBe(false);
  });
  it('shows it for any offer or for the currency line', () => {
    expect(balanceSectionVisible({ closing: true, history: false }, false)).toBe(true);
    expect(balanceSectionVisible({ closing: false, history: false }, true)).toBe(true);
  });
  it('hides it for a statement dated after today, as the offer computes it', () => {
    const future = result({
      statementBalance: { amount: '1', currency: 'CZK', asOf: TODAY + DAY, line: 1, batchId: 'b' },
    });
    expect(balanceSectionVisible(balanceOffer(future, 'CZK', TODAY), false)).toBe(false);
  });
});

describe('endingTone', () => {
  const r = (importedCount: number, promotedCount: number, errorCount: number) => ({
    importedCount,
    promotedCount,
    errorCount,
  });
  it('is a warning when nothing was written and rows failed', () => {
    expect(endingTone(r(0, 0, 3))).toBe('warn');
  });
  it('stays ok when something was written, even with errors, or nothing failed', () => {
    expect(endingTone(r(5, 0, 3))).toBe('ok');
    expect(endingTone(r(0, 2, 1))).toBe('ok');
    expect(endingTone(r(0, 0, 0))).toBe('ok');
  });
});
