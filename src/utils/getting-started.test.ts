import { describe, expect, it } from 'vitest';
import type { MenuPreferences } from '@shared/schema';
import {
  ADD_ACCOUNT_THEN_IMPORT_HREF,
  PICK_ACCOUNT_FOR_IMPORT_HREF,
  SET_LIMIT_HREF,
  addInvestmentHref,
  gettingStartedItems,
  importStatementHref,
  importTarget,
  projectionEmptyOffers,
  readChecklistQuery,
  tracksMoney,
} from './getting-started';

const nothingDone = {
  hasTransactions: false,
  hasInvestment: false,
  hasBudget: false,
  lastBackupAt: null,
};

const prefs = (over: Partial<MenuPreferences> = {}): MenuPreferences => ({
  loans: true,
  insurance: true,
  investments: true,
  bonds: true,
  realEstate: true,
  crypto: true,
  otherAssets: true,
  ...over,
});

describe('gettingStartedItems', () => {
  it('lists every step when all areas are on, with the core steps not optional', () => {
    const items = gettingStartedItems(nothingDone, prefs());
    expect(items.map((i) => [i.key, i.optional])).toEqual([
      ['importStatement', false],
      ['addInvestment', false],
      ['setBudget', true],
      ['makeBackup', false],
    ]);
  });

  it('leaves out the investment step when investments and crypto are off', () => {
    const items = gettingStartedItems(
      nothingDone,
      prefs({ investments: false, bonds: false, crypto: false })
    );
    expect(items.map((i) => i.key)).toEqual(['importStatement', 'setBudget', 'makeBackup']);
  });

  it('keeps the investment step for crypto only and links to it', () => {
    const items = gettingStartedItems(nothingDone, prefs({ investments: false, bonds: false }));
    expect(items.some((i) => i.key === 'addInvestment')).toBe(true);
    expect(addInvestmentHref(prefs({ investments: false, bonds: false }))).toBe(
      '/crypto?add=investment'
    );
  });

  it('treats a missing crypto flag as shown and missing preferences as everything on', () => {
    const { crypto: _crypto, ...withoutCrypto } = prefs({ investments: false });
    expect(
      gettingStartedItems(nothingDone, withoutCrypto).some((i) => i.key === 'addInvestment')
    ).toBe(true);
    expect(gettingStartedItems(nothingDone, undefined)).toHaveLength(4);
  });

  it('marks steps done from the progress', () => {
    const items = gettingStartedItems(
      { hasTransactions: true, hasInvestment: false, hasBudget: true, lastBackupAt: 1_700_000_000 },
      prefs()
    );
    expect(items.filter((i) => i.done).map((i) => i.key)).toEqual([
      'importStatement',
      'setBudget',
      'makeBackup',
    ]);
  });

  it('keeps "Make a backup" without the sync flag', () => {
    const last = (items: ReturnType<typeof gettingStartedItems>) => items[items.length - 1];
    for (const sync of [undefined, { featureOn: false, syncOn: true }]) {
      const item = last(gettingStartedItems(nothingDone, prefs(), sync));
      expect(item).toEqual({
        key: 'makeBackup',
        done: false,
        optional: false,
      });
    }
  });

  it('asks to protect the data with the flag on, leading to sync first', () => {
    const last = (lastBackupAt: number | null, syncOn: boolean) => {
      const items = gettingStartedItems({ ...nothingDone, lastBackupAt }, prefs(), {
        featureOn: true,
        syncOn,
      });
      return items[items.length - 1];
    };
    expect(last(null, false)).toEqual({
      key: 'protectData',
      done: false,
      optional: false,
    });
    expect(last(null, true).done).toBe(true);
    expect(last(1, false).done).toBe(true);
  });
});

describe('importTarget', () => {
  it('adds an account first when there is none', () => {
    expect(importTarget([])).toEqual({ kind: 'addAccount' });
  });
  it('imports into the one account without asking', () => {
    expect(importTarget(['acc_1'])).toEqual({ kind: 'account', accountId: 'acc_1' });
  });
  it('lets the person pick among several', () => {
    expect(importTarget(['acc_1', 'acc_2'])).toEqual({ kind: 'pick' });
  });
});

describe('checklist hrefs', () => {
  it('opens the import over the account, after a new account, or the account choice', () => {
    expect(importStatementHref({ kind: 'account', accountId: 'acc_1' })).toBe(
      '/bank-accounts/acc_1?import=1'
    );
    expect(importStatementHref({ kind: 'addAccount' })).toBe(ADD_ACCOUNT_THEN_IMPORT_HREF);
    expect(importStatementHref({ kind: 'pick' })).toBe(PICK_ACCOUNT_FOR_IMPORT_HREF);
    expect(PICK_ACCOUNT_FOR_IMPORT_HREF).toBe('/bank-accounts?import=pick');
  });
  it('opens the add dialog of stocks, else crypto, else nothing', () => {
    expect(addInvestmentHref(prefs())).toBe('/stocks?add=investment');
    expect(addInvestmentHref(prefs({ investments: false }))).toBe('/crypto?add=investment');
    expect(addInvestmentHref(prefs({ investments: false, crypto: false }))).toBeNull();
  });
});

describe('readChecklistQuery', () => {
  it('reads what the checklist links ask a page to open', () => {
    const query = (href: string) => readChecklistQuery(href.slice(href.indexOf('?')));
    expect(query(ADD_ACCOUNT_THEN_IMPORT_HREF)).toEqual({
      add: 'account',
      thenImport: true,
      topLimit: false,
      importPick: false,
      importOpen: false,
    });
    expect(query('/stocks?add=investment')).toEqual({
      add: 'investment',
      thenImport: false,
      topLimit: false,
      importPick: false,
      importOpen: false,
    });
    expect(query(SET_LIMIT_HREF)).toEqual({
      add: null,
      thenImport: false,
      topLimit: true,
      importPick: false,
      importOpen: false,
    });
  });
  it('reads the account choice and the open import of an account', () => {
    expect(readChecklistQuery('?import=pick')).toMatchObject({
      importPick: true,
      importOpen: false,
    });
    expect(readChecklistQuery('import=1')).toMatchObject({ importPick: false, importOpen: true });
    expect(readChecklistQuery('import=yes')).toMatchObject({
      importPick: false,
      importOpen: false,
    });
  });
  it('ignores anything else, with or without the question mark', () => {
    expect(readChecklistQuery('')).toEqual({
      add: null,
      thenImport: false,
      topLimit: false,
      importPick: false,
      importOpen: false,
    });
    expect(readChecklistQuery('add=loan&then=import')).toEqual({
      add: null,
      thenImport: false,
      topLimit: false,
      importPick: false,
      importOpen: false,
    });
    expect(readChecklistQuery('then=import').thenImport).toBe(false);
  });
});

describe('tracksMoney', () => {
  it('follows the bankAccounts preference, on when it is missing', () => {
    expect(tracksMoney(undefined)).toBe(true);
    expect(tracksMoney(prefs())).toBe(true);
    expect(tracksMoney({ ...prefs(), bankAccounts: false })).toBe(false);
  });
  it('leaves out the import and the budget without "Účty a cashflow"', () => {
    const keys = gettingStartedItems(nothingDone, { ...prefs(), bankAccounts: false }).map(
      (i) => i.key
    );
    expect(keys).not.toContain('importStatement');
    expect(keys).not.toContain('setBudget');
    expect(keys).toContain('addInvestment');
  });
});

describe('projectionEmptyOffers', () => {
  const noInvestments = { investments: false, bonds: false, crypto: false };
  it('offers bank accounts first and stocks beside them while both are tracked', () => {
    expect(projectionEmptyOffers(undefined)).toEqual(['bankAccounts', 'stocks']);
    expect(projectionEmptyOffers(prefs())).toEqual(['bankAccounts', 'stocks']);
  });
  it('never offers bank accounts with "Účty a cashflow" off: the first area that is on', () => {
    expect(projectionEmptyOffers(prefs({ bankAccounts: false }))).toEqual(['stocks']);
    expect(projectionEmptyOffers(prefs({ bankAccounts: false, ...noInvestments }))).toEqual([
      'realEstate',
    ]);
    expect(
      projectionEmptyOffers(prefs({ bankAccounts: false, ...noInvestments, realEstate: false }))
    ).toEqual(['loans']);
  });
  it('offers crypto where it is the only investment page shown', () => {
    expect(projectionEmptyOffers(prefs({ bankAccounts: false, investments: false }))).toEqual([
      'crypto',
    ]);
  });
  it('leaves out the investment offer with investments off', () => {
    expect(projectionEmptyOffers(prefs(noInvestments))).toEqual(['bankAccounts']);
  });
  it('offers nothing when no page it could lead to is shown', () => {
    expect(
      projectionEmptyOffers(
        prefs({ bankAccounts: false, ...noInvestments, realEstate: false, loans: false })
      )
    ).toEqual([]);
  });
});
