import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLLAPSED_GROUPS,
  NAV_GROUPS,
  OVERVIEW_ITEM,
  PROJECTION_ITEM,
  SETTINGS_ITEM,
  SIDEBAR_GROUPS_STORAGE_KEY,
  TOP_ITEMS,
  findNavLocation,
  isGroupOpen,
  isNavItemActive,
  menuLabelKey,
  menuToggleItems,
  readGroupState,
  visibleGroups,
  visibleItems,
  writeGroupState,
} from './nav-config';

function fakeStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(SIDEBAR_GROUPS_STORAGE_KEY, initial);
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('nav tree (design system §5)', () => {
  const allItems = [...TOP_ITEMS, ...NAV_GROUPS.flatMap((g) => g.items), SETTINGS_ITEM];

  it('puts Projection directly under Overview, outside any group', () => {
    expect(TOP_ITEMS.map((i) => i.id)).toEqual(['overview', 'projection']);
    expect(PROJECTION_ITEM.url).toBe('/reports/projection');
  });

  it('has the five groups in the agreed order', () => {
    expect(NAV_GROUPS.map((g) => g.id)).toEqual([
      'money',
      'stocksEtfs',
      'otherInvestments',
      'liabilities',
      'calculators',
    ]);
  });

  it('keeps every existing route path', () => {
    expect(allItems.map((i) => i.url)).toEqual([
      '/',
      '/reports/projection',
      '/bank-accounts',
      '/reports/cashflow',
      '/spending-plans',
      '/reports/cashflow-planning',
      '/stocks',
      '/reports/stocks-analysis',
      '/reports/stock-transactions',
      '/stock-monitor',
      '/crypto',
      '/bonds',
      '/real-estate',
      '/other-assets',
      '/loans',
      '/insurance',
      '/calculators/annuity',
      '/calculators/estate',
      '/settings',
    ]);
  });

  it('shortens the stock labels in the menu only', () => {
    const stocks = NAV_GROUPS.find((g) => g.id === 'stocksEtfs')!;
    expect(stocks.items.map((i) => [i.labelKey, menuLabelKey(i)])).toEqual([
      ['nav.stocks', 'nav.stocksMenu'],
      ['nav.stocksAnalysis', 'nav.stocksAnalysisMenu'],
      ['nav.stockTransactions', 'nav.stockTransactionsMenu'],
      ['nav.stockMonitor', 'nav.stockMonitorMenu'],
    ]);
    expect(menuLabelKey(OVERVIEW_ITEM)).toBe('nav.overview');
  });

  it('never repeats a url or a label key', () => {
    const keys = allItems.flatMap((i) => [i.labelKey, ...(i.menuLabelKey ? [i.menuLabelKey] : [])]);
    expect(new Set(allItems.map((i) => i.url)).size).toBe(allItems.length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('uses nav.* label keys everywhere', () => {
    const keys = [
      ...allItems.flatMap((i) => [i.labelKey, i.menuLabelKey ?? i.labelKey]),
      ...NAV_GROUPS.map((g) => g.labelKey),
    ];
    for (const key of keys) expect(key).toMatch(/^nav\.[a-zA-Z]+$/);
  });
});

describe('isNavItemActive', () => {
  it('matches the overview only on "/"', () => {
    expect(isNavItemActive('/', '/')).toBe(true);
    expect(isNavItemActive('/stocks', '/')).toBe(false);
  });

  it('matches the page and its detail routes', () => {
    expect(isNavItemActive('/bank-accounts', '/bank-accounts')).toBe(true);
    expect(isNavItemActive('/bank-accounts/abc', '/bank-accounts')).toBe(true);
    expect(isNavItemActive('/stocks/abc', '/stocks')).toBe(true);
    expect(isNavItemActive('/stock-monitor/AAPL', '/stock-monitor')).toBe(true);
  });

  it('does not match a sibling that only shares a prefix', () => {
    expect(isNavItemActive('/stock-monitor', '/stocks')).toBe(false);
    expect(isNavItemActive('/stocks-extra', '/stocks')).toBe(false);
    expect(isNavItemActive('/reports/cashflow-planning', '/reports/cashflow')).toBe(false);
  });

  it('keeps Settings active on every /settings* route', () => {
    expect(isNavItemActive('/settings', SETTINGS_ITEM.url)).toBe(true);
    expect(isNavItemActive('/settings/security', SETTINGS_ITEM.url)).toBe(true);
    expect(isNavItemActive('/settings/categorization-rules', SETTINGS_ITEM.url)).toBe(true);
    expect(isNavItemActive('/settingsfoo', SETTINGS_ITEM.url)).toBe(false);
  });
});

describe('findNavLocation (breadcrumb)', () => {
  it('resolves the overview and settings without a group', () => {
    expect(findNavLocation('/')).toEqual({ item: OVERVIEW_ITEM, isDetail: false });
    expect(findNavLocation('/settings')).toEqual({ item: SETTINGS_ITEM, isDetail: false });
    expect(findNavLocation('/settings/security')?.isDetail).toBe(true);
  });

  it('resolves a list page to its group and item', () => {
    const loc = findNavLocation('/stocks');
    expect(loc?.group?.id).toBe('stocksEtfs');
    expect(loc?.item.id).toBe('stocks');
    expect(loc?.isDetail).toBe(false);
  });

  it('marks detail routes and ignores query strings', () => {
    const loc = findNavLocation('/bank-accounts/abc?tab=1');
    expect(loc?.item.id).toBe('bankAccounts');
    expect(loc?.isDetail).toBe(true);
  });

  it('resolves Projection as a top item without a group', () => {
    expect(findNavLocation('/reports/projection')).toEqual({
      item: PROJECTION_ITEM,
      isDetail: false,
    });
  });

  it('tells cashflow and cashflow planning apart', () => {
    expect(findNavLocation('/reports/cashflow')?.item.id).toBe('cashflow');
    const planning = findNavLocation('/reports/cashflow-planning');
    expect(planning?.item.id).toBe('cashflowPlanning');
    expect(planning?.group?.id).toBe('money');
  });

  it('returns undefined for routes outside the tree', () => {
    expect(findNavLocation('/auth')).toBeUndefined();
    expect(findNavLocation('/nowhere')).toBeUndefined();
  });
});

describe('visibleItems', () => {
  const other = NAV_GROUPS.find((g) => g.id === 'otherInvestments')!;
  const stocks = NAV_GROUPS.find((g) => g.id === 'stocksEtfs')!;
  const liabilities = NAV_GROUPS.find((g) => g.id === 'liabilities')!;

  it('shows everything when no preferences are loaded', () => {
    expect(visibleItems(other, undefined)).toHaveLength(other.items.length);
    expect(visibleItems(other, null)).toHaveLength(other.items.length);
  });

  it('hides items switched off in menuPreferences', () => {
    const prefs = { crypto: false, bonds: false };
    expect(visibleItems(other, prefs).map((i) => i.id)).toEqual(['realEstate', 'otherAssets']);
  });

  it('treats missing optional flags as visible', () => {
    expect(visibleItems(other, { investments: true }).length).toBe(4);
  });

  it('can empty a group', () => {
    expect(visibleItems(liabilities, { loans: false, insurance: false })).toEqual([]);
  });

  it('never hides items without a preference flag', () => {
    const money = NAV_GROUPS.find((g) => g.id === 'money')!;
    const prefs = { loans: false, insurance: false, investments: false };
    expect(visibleItems(money, prefs)).toHaveLength(money.items.length);
  });

  it('hides the stock tools together with stocks', () => {
    expect(visibleItems(stocks, { investments: false })).toEqual([]);
  });
});

describe('visibleGroups', () => {
  it('draws every group when no preferences are loaded', () => {
    expect(visibleGroups(undefined).map((g) => g.group.id)).toEqual(NAV_GROUPS.map((g) => g.id));
  });

  it('leaves out a group whose every item is hidden', () => {
    expect(visibleGroups({ investments: false }).map((g) => g.group.id)).not.toContain(
      'stocksEtfs'
    );
    expect(visibleGroups({ loans: false, insurance: false }).map((g) => g.group.id)).not.toContain(
      'liabilities'
    );
  });

  it('keeps the visible items of a partly hidden group', () => {
    const other = visibleGroups({ crypto: false }).find((g) => g.group.id === 'otherInvestments');
    expect(other?.items.map((i) => i.id)).toEqual(['bonds', 'realEstate', 'otherAssets']);
  });
});

describe('menuToggleItems', () => {
  it('lists one toggle per flag, in sidebar order', () => {
    expect(menuToggleItems().map((i) => i.prefKey)).toEqual([
      'bankAccounts',
      'investments',
      'crypto',
      'bonds',
      'realEstate',
      'otherAssets',
      'loans',
      'insurance',
    ]);
  });
});

describe('the "Účty a cashflow" area', () => {
  const all = NAV_GROUPS.flatMap((g) => g.items);
  it('hides the four money pages together', () => {
    expect(
      all
        .filter((i) => i.prefKey === 'bankAccounts')
        .map((i) => i.id)
        .sort()
    ).toEqual(['bankAccounts', 'cashflow', 'cashflowPlanning', 'spendingPlans']);
  });
  it('names its toggle after the area, not the first page', () => {
    const toggle = menuToggleItems().find((i) => i.prefKey === 'bankAccounts');
    expect(toggle?.toggleLabelKey).toBe('nav.areaAccounts');
  });
});

describe('sidebar group state', () => {
  it('defaults to nothing stored', () => {
    expect(readGroupState(fakeStorage())).toEqual({});
  });

  it('round-trips through storage', () => {
    const storage = fakeStorage();
    writeGroupState({ money: false, calculators: true }, storage);
    expect(readGroupState(storage)).toEqual({ money: false, calculators: true });
  });

  it('ignores corrupt or foreign values', () => {
    expect(readGroupState(fakeStorage('not json'))).toEqual({});
    expect(readGroupState(fakeStorage('[1,2]'))).toEqual({});
    expect(readGroupState(fakeStorage('{"money":false,"calculators":"yes","x":1}'))).toEqual({
      money: false,
    });
  });

  it('ignores the stored state of a group that no longer exists (the old Tools)', () => {
    expect(readGroupState(fakeStorage('{"tools":true,"investments":false,"money":false}'))).toEqual(
      {
        money: false,
      }
    );
  });

  it('survives a storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readGroupState(broken)).toEqual({});
    expect(() => writeGroupState({ money: true }, broken)).not.toThrow();
  });

  it('collapses only Calculators by default (design system §5)', () => {
    expect([...DEFAULT_COLLAPSED_GROUPS]).toEqual(['calculators']);
    expect(isGroupOpen({}, 'money', false)).toBe(true);
    expect(isGroupOpen({}, 'calculators', false)).toBe(false);
  });

  it('respects the stored choice over the default', () => {
    expect(isGroupOpen({ calculators: true }, 'calculators', false)).toBe(true);
    expect(isGroupOpen({ money: false }, 'money', false)).toBe(false);
  });

  it('always opens the group that holds the active page', () => {
    expect(isGroupOpen({}, 'calculators', true)).toBe(true);
    expect(isGroupOpen({ money: false }, 'money', true)).toBe(true);
  });
});
