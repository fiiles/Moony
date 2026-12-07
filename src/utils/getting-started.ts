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
 * (spec 2026-11-14 §7.3). Sync is the first way to look after the data, a backup the
 * alternative (owner, 2026-11-17); the cards offer both side by side. Without the flag it is "Udělat zálohu".
 */
export interface GettingStartedSync {
  featureOn: boolean;
  syncOn: boolean;
}

export interface GettingStartedItem {
  key: GettingStartedKey;
  done: boolean;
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
 * Whether the person tracks "Účty a cashflow" (bank accounts, Cashflow, plans): the `bankAccounts`
 * menu preference, on when missing. It hides the import and budget steps and the Overview's
 * import offers (spec 2026-12-06 B1, D2).
 */
export function tracksMoney(prefs: MenuPreferences | undefined): boolean {
  return shown(prefs, 'bankAccounts');
}

/** A page the empty Projection can send the person to, to add what it projects. */
export type ProjectionOffer = 'bankAccounts' | 'stocks' | 'crypto' | 'realEstate' | 'loans';

/**
 * The empty Projection's buttons, the primary first: bank accounts with the investment page
 * (`investmentPage`) beside them while "Účty a cashflow" is tracked; with it off, only the first
 * area that is on: investments, else real estate, else loans. Empty when none of those pages is
 * shown (only insurance left).
 */
export function projectionEmptyOffers(prefs: MenuPreferences | undefined): ProjectionOffer[] {
  const page = investmentPage(prefs);
  const investment: ProjectionOffer | null =
    page === '/stocks' ? 'stocks' : page === '/crypto' ? 'crypto' : null;
  if (tracksMoney(prefs)) return investment ? ['bankAccounts', investment] : ['bankAccounts'];
  if (investment) return [investment];
  if (shown(prefs, 'realEstate')) return ['realEstate'];
  if (shown(prefs, 'loans')) return ['loans'];
  return [];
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

/** Bank accounts with the choice of account for the import open (several accounts). */
export const PICK_ACCOUNT_FOR_IMPORT_HREF = '/bank-accounts?import=pick';

/** The account page with its statement import open (`?import=1`, read once by the detail). */
export function accountImportHref(accountId: string): string {
  return `/bank-accounts/${accountId}?import=1`;
}

/** The desktop page that opens the import. */
export function importStatementHref(target: ImportTarget): string {
  switch (target.kind) {
    case 'addAccount':
      return ADD_ACCOUNT_THEN_IMPORT_HREF;
    case 'account':
      return accountImportHref(target.accountId);
    case 'pick':
      return PICK_ACCOUNT_FOR_IMPORT_HREF;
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
  /** `?import=pick` on the account list: ask which account the statement goes to. */
  importPick: boolean;
  /** `?import=1` on an account page: open the statement import. */
  importOpen: boolean;
}

export function readChecklistQuery(search: string): ChecklistQuery {
  const params = new URLSearchParams(search);
  const raw = params.get('add');
  const add = raw === 'account' || raw === 'investment' ? raw : null;
  return {
    add,
    thenImport: add === 'account' && params.get('then') === 'import',
    topLimit: params.get('limit') === 'top',
    importPick: params.get('import') === 'pick',
    importOpen: params.get('import') === '1',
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
      optional: false,
    });
  }
  // `hasInvestment` counts stocks and crypto, so the item needs one of those pages.
  const investmentHref = investmentPage(prefs);
  if (investmentHref) {
    items.push({
      key: 'addInvestment',
      done: progress.hasInvestment,
      optional: false,
    });
  }
  if (money) {
    items.push({
      key: 'setBudget',
      done: progress.hasBudget,
      optional: true,
    });
  }
  items.push(
    sync.featureOn
      ? {
          key: 'protectData',
          done: progress.lastBackupAt !== null || sync.syncOn,
          optional: false,
        }
      : {
          key: 'makeBackup',
          done: progress.lastBackupAt !== null,
          optional: false,
        }
  );
  return items;
}
