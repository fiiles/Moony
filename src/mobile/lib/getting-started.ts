import type { MenuPreferences, OnboardingProgress } from '@shared/schema';
import {
  gettingStartedItems,
  type GettingStartedItem,
  type GettingStartedSync,
} from '@/utils/getting-started';
import { routes } from '@/mobile/shell/routes';

/** Finance with the add-account form open (`?add=account`): the empty Přehled's first action. */
export const addAccountPath = `${routes.finance}?add=account`;

/** Finance with the add-account form open and, once the account exists, its import (Začínáme). */
export const addAccountThenImportPath = `${routes.finance}?add=account&then=import`;

/** The query that opens the add-account form on Finance. */
export function opensAddAccount(search: string): boolean {
  return new URLSearchParams(search).get('add') === 'account';
}

/**
 * The desktop's "Začínáme" checklist (`gettingStartedItems`: the same items, the same done rules,
 * only the areas the person tracks); each phone step opens its sheet on Přehled, the card decides
 * how. Where this device cannot make a backup (`canBackup` false: anything but iOS for now) there
 * is no "Udělat zálohu", as Údržba has no backup row there; "Ochránit data" stays, since sync alone
 * can do it.
 */
export function phoneGettingStartedItems(
  progress: Pick<
    OnboardingProgress,
    'hasTransactions' | 'hasInvestment' | 'hasBudget' | 'lastBackupAt'
  >,
  prefs: MenuPreferences | undefined,
  canBackup = true,
  sync?: GettingStartedSync
): GettingStartedItem[] {
  return gettingStartedItems(progress, prefs, sync).filter(
    (item) => canBackup || item.key !== 'makeBackup'
  );
}

/**
 * Where the Začínáme card sits on Přehled (controller's ruling on spec open point 6): the first
 * block while a core step is open; when only the optional budget step is left it goes back to the
 * last block, where it was before the first-day work.
 */
export function checklistPlacement(items: GettingStartedItem[]): 'top' | 'bottom' {
  return items.some((item) => !item.done && !item.optional) ? 'top' : 'bottom';
}
