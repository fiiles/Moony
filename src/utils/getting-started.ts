/**
 * Items of the dashboard "Getting started" checklist. Only areas the user
 * chose (menu preferences, set in the onboarding wizard) get an item. Only the budget step is
 * optional (spec 2026-12-06 B1).
 */
import type { MenuPreferences, OnboardingProgress } from '@shared/schema';

export type GettingStartedKey =
  'importStatement' | 'addInvestment' | 'setBudget' | 'makeBackup' | 'protectData';

/**
 * With the sync flag on, the last core item is "Ochránit data", done by a backup or by sync on
 * (spec 2026-11-14 §7.3). It leads to Settings → Sync: sync is the first way to look after the
 * data, a backup the alternative (owner, 2026-11-17). Without the flag it is "Udělat zálohu".
 */
export interface GettingStartedSync {
  featureOn: boolean;
  syncOn: boolean;
}

export interface GettingStartedItem {
  key: GettingStartedKey;
  done: boolean;
  href: string;
  optional: boolean;
}

type Progress = Pick<
  OnboardingProgress,
  'hasTransactions' | 'hasInvestment' | 'hasBudget' | 'lastBackupAt'
>;

/** A missing flag means "shown" (crypto and otherAssets default to true). */
const shown = (prefs: MenuPreferences | undefined, key: keyof MenuPreferences) =>
  prefs?.[key] !== false;

/** Where "add an investment" leads: stocks, else crypto; null when both pages are hidden. */
export function investmentPage(prefs: MenuPreferences | undefined): string | null {
  if (shown(prefs, 'investments')) return '/stocks';
  if (shown(prefs, 'crypto')) return '/crypto';
  return null;
}

/**
 * Whether the person tracks "Účty a cashflow" (bank accounts, Cashflow, plans). Every profile does
 * until package D adds the `bankAccounts` menu preference; D replaces the body with
 * `return shown(prefs, 'bankAccounts');`. It hides the import and budget steps and the Overview's
 * import offers (spec 2026-12-06 B1, D2).
 */
export function tracksMoney(_prefs: MenuPreferences | undefined): boolean {
  return true;
}

/** Where "import a statement" goes: a new account first, the one account, or the person's pick. */
export type ImportTarget =
  { kind: 'addAccount' } | { kind: 'account'; accountId: string } | { kind: 'pick' };

export function importTarget(accountIds: readonly string[]): ImportTarget {
  if (accountIds.length === 0) return { kind: 'addAccount' };
  if (accountIds.length === 1) return { kind: 'account', accountId: accountIds[0] };
  return { kind: 'pick' };
}

/** Bank accounts with the add-account dialog open; once the account exists, its import opens. */
export const ADD_ACCOUNT_THEN_IMPORT_HREF = '/bank-accounts?add=account&then=import';
/** Cashflow with a new limit open on the category with the highest spend (B4). */
export const SET_LIMIT_HREF = '/reports/cashflow?limit=top';

/** The desktop page that opens the import (`?import=1` is read by the account detail). */
export function importStatementHref(target: ImportTarget): string {
  switch (target.kind) {
    case 'addAccount':
      return ADD_ACCOUNT_THEN_IMPORT_HREF;
    case 'account':
      return `/bank-accounts/${target.accountId}?import=1`;
    case 'pick':
      // The list's "Importovat výpis" menu asks which account
      return '/bank-accounts';
  }
}

/** Stocks (else Crypto) with the add dialog open; null when neither page is shown. */
export function addInvestmentHref(prefs: MenuPreferences | undefined): string | null {
  const page = investmentPage(prefs);
  return page === null ? null : `${page}?add=investment`;
}

/** What a page was asked to open by a checklist link; read once, then the query is dropped. */
export interface ChecklistQuery {
  add: 'account' | 'investment' | null;
  /** With `add: 'account'`: open the import over the account once it exists. */
  thenImport: boolean;
  /** Open a new limit on the category with the highest spend. */
  topLimit: boolean;
}

export function readChecklistQuery(search: string): ChecklistQuery {
  const params = new URLSearchParams(search);
  const raw = params.get('add');
  const add = raw === 'account' || raw === 'investment' ? raw : null;
  return {
    add,
    thenImport: add === 'account' && params.get('then') === 'import',
    topLimit: params.get('limit') === 'top',
  };
}

export function gettingStartedItems(
  progress: Progress,
  prefs: MenuPreferences | undefined,
  sync: GettingStartedSync = { featureOn: false, syncOn: false }
): GettingStartedItem[] {
  const money = tracksMoney(prefs);
  const items: GettingStartedItem[] = [];
  if (money) {
    items.push({
      key: 'importStatement',
      done: progress.hasTransactions,
      href: '/bank-accounts',
      optional: false,
    });
  }
  // `hasInvestment` counts stocks and crypto, so the item needs one of those pages.
  const investmentHref = investmentPage(prefs);
  if (investmentHref) {
    items.push({
      key: 'addInvestment',
      done: progress.hasInvestment,
      href: investmentHref,
      optional: false,
    });
  }
  if (money) {
    items.push({
      key: 'setBudget',
      done: progress.hasBudget,
      href: '/reports/cashflow',
      optional: true,
    });
  }
  items.push(
    sync.featureOn
      ? {
          key: 'protectData',
          done: progress.lastBackupAt !== null || sync.syncOn,
          href: '/settings/sync',
          optional: false,
        }
      : {
          key: 'makeBackup',
          done: progress.lastBackupAt !== null,
          href: '/settings/data',
          optional: false,
        }
  );
  return items;
}

/**
 * Whether the checklist item offers a second link, to the backup ("Nebo si uložte zálohu"): only
 * "Protect your data" (its own link leads to sync), while the flag is on, sync is off and the item
 * is not done.
 */
export function offerBackupLink(
  item: Pick<GettingStartedItem, 'key' | 'done'>,
  sync: GettingStartedSync
): boolean {
  return item.key === 'protectData' && sync.featureOn && !sync.syncOn && !item.done;
}
