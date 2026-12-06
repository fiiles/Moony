import { describe, expect, it } from 'vitest';
import { investmentPage, readChecklistQuery } from '@/utils/getting-started';
import {
  addAccountPath,
  addAccountThenImportPath,
  checklistPlacement,
  opensAddAccount,
  phoneGettingStartedItems,
} from './getting-started';

const progress = {
  hasTransactions: false,
  hasInvestment: false,
  hasBudget: false,
  lastBackupAt: null,
};

describe('phoneGettingStartedItems', () => {
  it('keeps the desktop items', () => {
    expect(phoneGettingStartedItems(progress, undefined).map((i) => i.key)).toEqual([
      'importStatement',
      'addInvestment',
      'setBudget',
      'makeBackup',
    ]);
  });

  it('keeps the investment step for Krypto when stocks are not tracked', () => {
    const prefs = { investments: false, crypto: true } as never;
    const items = phoneGettingStartedItems(progress, prefs);
    expect(items.some((i) => i.key === 'addInvestment')).toBe(true);
    expect(investmentPage(prefs)).toBe('/crypto');
  });

  it('leaves the investment out when neither is tracked, and keeps the done flags', () => {
    const items = phoneGettingStartedItems(
      { ...progress, hasTransactions: true, lastBackupAt: 1 },
      { investments: false, crypto: false } as never
    );
    expect(items.map((i) => [i.key, i.done])).toEqual([
      ['importStatement', true],
      ['setBudget', false],
      ['makeBackup', true],
    ]);
  });
});

describe('phoneGettingStartedItems on a device that cannot back up', () => {
  it('has no backup step', () => {
    const keys = phoneGettingStartedItems(progress, undefined, false).map((i) => i.key);
    expect(keys).toEqual(['importStatement', 'addInvestment', 'setBudget']);
  });
});

describe('opensAddAccount', () => {
  it("opens the account form for the empty Přehled's path only", () => {
    expect(opensAddAccount(addAccountPath.slice(addAccountPath.indexOf('?')))).toBe(true);
    expect(opensAddAccount('?add=loan')).toBe(false);
    expect(opensAddAccount('')).toBe(false);
  });
});

describe('phoneGettingStartedItems with sync', () => {
  it('has "Protect your data" instead of the backup, and keeps it where backups cannot be made', () => {
    const sync = { featureOn: true, syncOn: false };
    const items = phoneGettingStartedItems(progress, undefined, true, sync);
    expect(items.some((i) => i.key === 'protectData')).toBe(true);
    expect(items.some((i) => i.key === 'makeBackup')).toBe(false);
    // Sync works without backups (Android for now): the item stays, done by sync alone
    const noBackup = phoneGettingStartedItems(progress, undefined, false, sync);
    expect(noBackup.some((i) => i.key === 'protectData')).toBe(true);
    expect(noBackup.some((i) => i.key === 'makeBackup')).toBe(false);
  });

  it('drops "Make a backup" where backups cannot be made, with the flag off', () => {
    const items = phoneGettingStartedItems(progress, undefined, false, {
      featureOn: false,
      syncOn: false,
    });
    expect(items.some((i) => i.key === 'makeBackup' || i.key === 'protectData')).toBe(false);
  });

  it('ticks "Protect your data" when sync is on', () => {
    const on = phoneGettingStartedItems(progress, undefined, true, {
      featureOn: true,
      syncOn: true,
    });
    expect(on.find((i) => i.key === 'protectData')?.done).toBe(true);
    const off = phoneGettingStartedItems(progress, undefined, true, {
      featureOn: true,
      syncOn: false,
    });
    expect(off.find((i) => i.key === 'protectData')?.done).toBe(false);
  });
});

describe('addAccountThenImportPath', () => {
  it('opens the account form on Finance and the import after it', () => {
    const search = addAccountThenImportPath.slice(addAccountThenImportPath.indexOf('?'));
    expect(addAccountThenImportPath.startsWith('/finance?')).toBe(true);
    expect(opensAddAccount(search)).toBe(true);
    expect(readChecklistQuery(search).thenImport).toBe(true);
  });
});

describe('checklistPlacement', () => {
  const item = (key: 'importStatement' | 'setBudget' | 'makeBackup', done: boolean) => ({
    key,
    done,
    optional: key === 'setBudget',
  });

  it('is the first block while a core step is open', () => {
    expect(checklistPlacement([item('importStatement', false), item('setBudget', false)])).toBe(
      'top'
    );
    expect(checklistPlacement([item('importStatement', true), item('makeBackup', false)])).toBe(
      'top'
    );
  });

  it('goes back to the last block when only the optional budget step is left', () => {
    expect(checklistPlacement([item('importStatement', true), item('setBudget', false)])).toBe(
      'bottom'
    );
  });

  it('has no say for an empty list', () => {
    expect(checklistPlacement([])).toBe('bottom');
  });
});
