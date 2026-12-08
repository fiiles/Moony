import { describe, expect, it } from 'vitest';
import { ALL_AREAS } from '@/utils/tracked-areas';
import {
  SETTINGS_SECTIONS,
  accountPath,
  budgetsPath,
  cashflowCategoryPath,
  cryptoPath,
  isHiddenTabRoot,
  isSettingsSection,
  isShellPath,
  loanPath,
  otherAssetPath,
  planPath,
  plansPath,
  policyPath,
  positionPath,
  propertyPath,
  routes,
  settingsPath,
  shownTabs,
  tabForPath,
  watchPath,
} from './routes';

describe('tabForPath', () => {
  it('maps each tab root to its tab', () => {
    expect(tabForPath(routes.overview)).toBe('overview');
    expect(tabForPath(routes.finance)).toBe('finance');
    expect(tabForPath(routes.cashflow)).toBe('cashflow');
    expect(tabForPath(routes.wealth)).toBe('wealth');
  });

  it('keeps a detail pushed on a tab in that tab', () => {
    expect(tabForPath('/finance/accounts/7f3a')).toBe('finance');
    expect(tabForPath('/wealth/stocks')).toBe('wealth');
    expect(tabForPath('/cashflow/')).toBe('cashflow');
    expect(tabForPath(accountPath('7f3a'))).toBe('finance');
    expect(tabForPath(loanPath('7f3a'))).toBe('finance');
    expect(tabForPath(policyPath('7f3a'))).toBe('finance');
    expect(tabForPath(routes.uncategorized)).toBe('finance');
    expect(tabForPath('/cashflow/budgets')).toBe('cashflow');
    expect(tabForPath(routes.plans)).toBe('cashflow');
    expect(tabForPath(planPath('p1'))).toBe('cashflow');
    expect(tabForPath('/cashflow/category/expense/cat_x')).toBe('cashflow');
  });

  it('keeps the screens pushed on Majetek in Majetek', () => {
    expect(tabForPath(routes.stocks)).toBe('wealth');
    expect(tabForPath(positionPath('7f3a'))).toBe('wealth');
    expect(tabForPath(propertyPath('x'))).toBe('wealth');
    expect(tabForPath(routes.cryptoList)).toBe('wealth');
    expect(tabForPath(cryptoPath('c1'))).toBe('wealth');
    expect(routes.cryptoDetail.replace(':id', 'c1')).toBe(cryptoPath('c1'));
    expect(tabForPath(routes.otherAssetsList)).toBe('wealth');
    expect(tabForPath(otherAssetPath('a1'))).toBe('wealth');
    expect(routes.otherAssetDetail.replace(':id', 'a1')).toBe(otherAssetPath('a1'));
    expect(tabForPath(watchPath('AAPL'))).toBe('wealth');
  });

  it('pushes a property on Majetek, and the Nemovitosti class page beside it', () => {
    expect(routes.propertyDetail.replace(':id', 'x')).toBe(propertyPath('x'));
    expect(routes.realEstateList).toBe('/wealth/real-estate');
    expect(tabForPath(routes.realEstateList)).toBe('wealth');
  });

  it('builds the watch detail path from the ticker, escaped', () => {
    expect(routes.watchDetail).toBe('/wealth/watch/:ticker');
    expect(watchPath('AAPL')).toBe('/wealth/watch/AAPL');
    expect(routes.watchDetail.replace(':ticker', 'AAPL')).toBe(watchPath('AAPL'));
    // An index or a share class is one path segment, not a path
    expect(watchPath('^GSPC')).toBe('/wealth/watch/%5EGSPC');
    expect(watchPath('BRK/B')).toBe('/wealth/watch/BRK%2FB');
    expect(tabForPath(watchPath('BRK/B'))).toBe('wealth');
  });

  it('keeps a screen pushed on Přehled in Přehled', () => {
    expect(tabForPath(routes.agenda)).toBe('overview');
    expect(tabForPath('/agendas')).toBeNull();
    expect(tabForPath(routes.projection)).toBe('overview');
    expect(tabForPath('/projections')).toBeNull();
  });

  it('matches whole path segments only', () => {
    expect(tabForPath('/financial')).toBeNull();
    expect(tabForPath('/wealthy/x')).toBeNull();
  });

  it('has no tab for the lock screen, settings or an unknown path', () => {
    expect(tabForPath(routes.auth)).toBeNull();
    expect(tabForPath(routes.settings)).toBeNull();
    expect(tabForPath('/unknown')).toBeNull();
    expect(tabForPath('')).toBeNull();
  });
});

describe('cashflow paths', () => {
  it('builds the category detail path from the flow, the key and the period search', () => {
    expect(cashflowCategoryPath('expense', 'cat_x', '?tf=yearly')).toBe(
      '/cashflow/category/expense/cat_x?tf=yearly'
    );
    expect(cashflowCategoryPath('income', 'uncategorized')).toBe(
      '/cashflow/category/income/uncategorized'
    );
  });

  it('builds the budgets path with or without the period search', () => {
    expect(budgetsPath()).toBe('/cashflow/budgets');
    expect(budgetsPath('?o=-1')).toBe('/cashflow/budgets?o=-1');
  });

  it('keeps the route patterns in step with the helpers', () => {
    expect(routes.cashflowCategory).toBe('/cashflow/category/:flow/:key');
    expect(routes.budgets).toBe('/cashflow/budgets');
  });
});

describe('settings sections', () => {
  it('keeps a section page outside the tabs', () => {
    expect(tabForPath('/settings/security')).toBeNull();
    expect(tabForPath(settingsPath('backup'))).toBeNull();
  });

  it('builds the path of each section from the route', () => {
    expect(settingsPath('backup')).toBe('/settings/backup');
    for (const section of SETTINGS_SECTIONS) {
      expect(settingsPath(section)).toBe(routes.settingsSection.replace(':section', section));
    }
  });

  it('lists the sections in root order', () => {
    expect([...SETTINGS_SECTIONS]).toEqual([
      'profile',
      'tracking',
      'security',
      'reminders',
      'notifications',
      'backup',
      'sync',
      'categories',
      'categorization',
      'import',
    ]);
  });

  it('knows its sections and nothing else', () => {
    for (const section of SETTINGS_SECTIONS) expect(isSettingsSection(section)).toBe(true);
    expect(isSettingsSection('appearance')).toBe(false);
    expect(isSettingsSection('')).toBe(false);
    expect(isSettingsSection('Security')).toBe(false);
  });
});

describe('spending plan paths', () => {
  it('builds the plans view of the Cashflow root with an optional year', () => {
    expect(plansPath()).toBe('/cashflow?view=plans');
    expect(plansPath(2026)).toBe('/cashflow?view=plans&year=2026');
    expect(routes.plans).toBe('/cashflow/plans');
  });

  it('builds the detail path from the id', () => {
    expect(planPath('p1')).toBe('/cashflow/plans/p1');
    expect(routes.planDetail).toBe('/cashflow/plans/:id');
  });
});

describe('isShellPath', () => {
  it('takes the paths of the tabs, their details and Nastavení', () => {
    expect(isShellPath('/')).toBe(true);
    expect(isShellPath('/agenda')).toBe(true);
    expect(isShellPath('/projection')).toBe(true);
    expect(isShellPath('/finance/uncategorized')).toBe(true);
    expect(isShellPath('/cashflow?view=plans')).toBe(true);
    expect(isShellPath(settingsPath('backup'))).toBe(true);
    expect(isShellPath('/settings')).toBe(true);
    expect(isShellPath('/wealth/real-estate')).toBe(true);
  });

  it('refuses the lock, unknown pages, other origins and anything not a path', () => {
    expect(isShellPath(routes.auth)).toBe(false);
    expect(isShellPath('/nowhere')).toBe(false);
    expect(isShellPath('/settings/unknown')).toBe(false);
    expect(isShellPath('//evil.example/finance')).toBe(false);
    expect(isShellPath('https://evil.example/')).toBe(false);
    expect(isShellPath('finance')).toBe(false);
    expect(isShellPath('')).toBe(false);
    expect(isShellPath(null)).toBe(false);
    expect(isShellPath(42)).toBe(false);
  });
});

describe('shownTabs', () => {
  it('shows all four tabs while every area is tracked', () => {
    expect(shownTabs(ALL_AREAS)).toEqual(['overview', 'finance', 'cashflow', 'wealth']);
  });

  it('drops Finance and Cashflow when accounts and liabilities are off', () => {
    expect(shownTabs({ ...ALL_AREAS, accounts: false, liabilities: false })).toEqual([
      'overview',
      'wealth',
    ]);
  });

  it('keeps Finance for loans and policies, but Cashflow goes with the accounts', () => {
    expect(shownTabs({ ...ALL_AREAS, accounts: false })).toEqual([
      'overview',
      'finance',
      'wealth',
    ]);
  });

  it('keeps Majetek while the accounts fill its cash card', () => {
    expect(
      shownTabs({ accounts: true, investments: false, realEstate: false, liabilities: false })
    ).toEqual(['overview', 'finance', 'cashflow', 'wealth']);
  });

  it('drops Majetek when it has no area left', () => {
    expect(
      shownTabs({ accounts: false, investments: false, realEstate: false, liabilities: true })
    ).toEqual(['overview', 'finance']);
  });
});

describe('isHiddenTabRoot', () => {
  const tabs = shownTabs({ ...ALL_AREAS, accounts: false, liabilities: false });

  it('names the root of a tab the bar does not show', () => {
    expect(isHiddenTabRoot(routes.finance, tabs)).toBe(true);
    expect(isHiddenTabRoot(routes.cashflow, tabs)).toBe(true);
  });

  it('leaves shown roots, Přehled and screens pushed under a hidden tab alone', () => {
    expect(isHiddenTabRoot(routes.wealth, tabs)).toBe(false);
    expect(isHiddenTabRoot(routes.overview, tabs)).toBe(false);
    expect(isHiddenTabRoot(loanPath('7f3a'), tabs)).toBe(false);
  });
});
