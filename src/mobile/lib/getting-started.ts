import type { MenuPreferences, OnboardingProgress } from '@shared/schema';
import {
  gettingStartedItems,
  type GettingStartedItem,
  type GettingStartedKey,
  type GettingStartedSync,
} from '@/utils/getting-started';
import { routes, settingsPath } from '@/mobile/shell/routes';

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
 * only the areas the person tracks) with the phone's pages as targets: the statement on Finance
 * (where accounts are added and imported into), an investment on Akcie (else Krypto), a budget on
 * Rozpočty, the backup on Nastavení → Záloha a přenos and, with the sync flag on, "Ochránit data"
 * on Nastavení → Synchronizace (sync first, the backup second). Where this device cannot make a
 * backup (`canBackup` false: anything but iOS for now) there is no "Udělat zálohu", as Údržba has no
 * backup row there; "Ochránit data" stays, since sync alone can do it.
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
  return gettingStartedItems(progress, prefs, sync)
    .filter((item) => canBackup || item.key !== 'makeBackup')
    .map((item) => ({ ...item, href: phoneHref(item.key, item.href) }));
}

function phoneHref(key: GettingStartedKey, desktopHref: string): string {
  switch (key) {
    case 'importStatement':
      return routes.finance;
    case 'addInvestment':
      // `investmentPage` chose between the two by what is tracked
      return desktopHref === '/crypto' ? routes.cryptoList : routes.stocks;
    case 'setBudget':
      return routes.budgets;
    case 'makeBackup':
      return settingsPath('backup');
    case 'protectData':
      return settingsPath('sync');
  }
}
