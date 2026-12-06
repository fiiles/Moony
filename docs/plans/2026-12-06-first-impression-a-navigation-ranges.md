# First impression A: navigation, default ranges, chart fill, small fixes — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The sample profile's first minute tells a story: Projection is the second menu item and the stocks have their own short-labelled group; every net-worth style chart opens on a year and remembers the last pick on the device; Cashflow's running month reads "zatím" without a savings rate; the area under a line is one even tint; the folded allocation slice is named by what it holds; the watchlist shows the last session's move with its date on a non-trading day; "Volné prostředky" is one term on both platforms.

**Architecture:** Frontend only, except the watchlist fix (A5b), which reads Yahoo's market time into the existing, so far unread `stock_data.price_date` column (no migration) and carries it on the wire as `priceDate`, and fixes the sample profile's quote seed. Every rule is a pure, tested function: the sidebar tree stays data (`nav-config.ts`), the remembered range is a validated `localStorage` read (`chart-range-memory.ts`), the running period and the newest finished month are `cashflow-running.ts`, the fold label is `allocation-percent.ts`, the session day is `stock-monitor.ts`. Components only wire them.

**Tech Stack:** React 19 + TypeScript, TanStack Query, wouter, react-i18next (ten locales), Recharts, Vitest; Tauri 2 / Rust (rusqlite, `yahoo_finance_api` 5) for Task 7.

**Spec:** `docs/specs/2026-12-06-first-impression-design.md`, package **A** (A1–A5), plus Testing, Rollout, Open points 7 and "Today's code". Prototype scenes: desktop `2026-12-06-first-impression-desktop-prototype.html` scene 5 "Přehled s daty" (menu variant "B · Akcie zvlášť", code key `C` in `MENUS`) and scene 6 "Cashflow"; phone `2026-12-06-first-impression-mobile-prototype.html` scene 2 "Ukázka – Přehled" (range, allocation label, "Volné prostředky") and scene 5 "Cashflow". The spec wins where they disagree (the desktop running-month sentence is the phone's existing one, not the prototype's longer text).

## Global Constraints

- Rules 1–10 of `AGENTS.md`. `invoke()` only in `src/lib/tauri-api.ts` (no new command in this package). No mutation is added; rule 7 does not come into play.
- Rule 2/3 (Task 7 only): the new `priceDate` field exists in the Rust structs (`#[serde(rename = "priceDate")]`), in `shared/schema.ts`, and in the regenerated `shared/generated-types.ts`; steps 4–6 of `docs/standards/type-contract.md` (no new command, so steps 1–3 and 7 do not apply).
- Rule 4/5: Rust logic stays in `src-tauri/src/services/`; no `.unwrap()` outside tests; errors are `AppError`.
- Rule 6: no migration. `stock_data.price_date` already exists (`INTEGER NOT NULL`) and is read nowhere today.
- Rule 8: every new or changed string in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`); removed keys are deleted from all ten; `src/i18n/locales.test.ts` passes (it also measures the phone's `mobile:stat` labels). The `cs` and `en` copy is given in each task; the implementer writes the other eight in the same task (natural translations, the tone of the existing files, `docs/standards/i18n-glossary.md`), with each language's own plural forms (`docs/standards/i18n.md` §2).
- Rule 9: `docs/DEPRECATED.md` checked; nothing here copies a listed pattern. `--chart-area` is not deprecated (it stays for the analysis drawdown area).
- Rule 10: no money arithmetic changes; amounts stay in their response currency.
- Tests follow `docs/standards/testing.md`: pure functions and Rust services are tested; components and hooks are not. Vitest runs in `node`; never change the environment.
- Work in `/Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression` (branch `feat/first-impression`). Never touch `/Users/filipkral/Programování/FinanceApp/Moony-tauri`.
- One writer in the worktree at a time. Commits with explicit paths, never `--no-verify`, never push, never touch `main`.
- Gates before every commit: `npm run lint && npm run typecheck && npm run format:check && npm test`. When Rust changed also `cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings` and the touched modules' tests (`cargo test --lib <module path>`). The full `cargo test` runs once at the end of the package (Task 8), in the background (about 30 minutes); never pipe it through `head`.
- Commit messages: Conventional Commits, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Design: semantic tokens only (`docs/design-system/README.md` §2), no hex in components; phone UI per README §13 and `mobile.css`.

## File map

| File | Change |
|---|---|
| `src/components/common/nav-config.ts` (+ test) | `TOP_ITEMS` (Přehled, Projekce), groups Peníze · Akcie a ETF · Další investice · Závazky a pojištění · Kalkulačky; `menuLabelKey`; `visibleGroups`; Kalkulačky collapsed by default; stale group ids dropped on read |
| `src/components/shell/AppSidebar.tsx` | renders `TOP_ITEMS`, `visibleGroups`, menu labels |
| `src/components/shell/TopBar.tsx` | crumb for a top item outside a group (Projekce) |
| `src/pages/StockTransactions.tsx` | eyebrow `nav.groupStocks` (was `nav.groupTools` · `nav.stocks`) |
| `src/i18n/locales/*/common.json` | `nav.groupStocks`, `nav.groupOtherInvestments`, `nav.groupCalculators`, four `nav.*Menu`; `nav.groupTools` deleted |
| `src/utils/chart-range-memory.ts` (+ test) | new: per-screen remembered chart range in `localStorage`, default `1Y` |
| `src/hooks/use-chart-range.ts` | new: `useChartRange(screen)` |
| `src/pages/Dashboard.tsx` | range from `useChartRange('overview')`; allocation `fold` prop |
| `src/mobile/pages/Overview.tsx` | range from `useChartRange('overview')`; `dashboard:stats.freeCash`; allocation `fold` prop |
| `src/mobile/pages/Wealth.tsx` | range from `useChartRange('wealth')`; allocation `fold` prop |
| `src/mobile/pages/Finance.tsx` | range from `useChartRange('finance')` |
| `src/mobile/components/wealth/ClassHero.tsx` | prop `rememberKey` → `rangeScreen`; range from `useChartRange` |
| `src/mobile/pages/{Stocks,Crypto,OtherAssets}.tsx` | pass `rangeScreen` to `ClassHero` |
| `src/mobile/lib/view-memory.ts` | doc comment: ranges live in `chart-range-memory.ts` |
| `src/utils/cashflow-running.ts` (+ test) | new: `runningPeriod`, `cashflowStatKeys`, `shownSavingsRate`, `newestFinishedMonth` |
| `src/pages/Cashflow.tsx` | running note row with "Poslední celý měsíc"; "zatím" labels; no savings rate while running |
| `src/mobile/pages/Cashflow.tsx` | shared note key; "zatím" labels; elapsed note; sub-tab "Přehled" |
| `src/mobile/lib/cashflow-period.ts` (+ test) | `isPartialPeriod` deleted |
| `src/mobile/lib/cashflow-rows.ts` (+ test) | `savingsRate` deleted |
| `src/i18n/locales/*/reports.json` | `actuals.running.*` |
| `src/i18n/locales/*/mobile.json` | `cashflow.reportTab`; `cashflow.partial` and `stat.freeCash` deleted |
| `src/index.css`, `tailwind.config.ts`, `src/lib/tokens.ts` | `--chart-fill` (light, dark); `chartTokens().fill`; `areaEnd` gone |
| `src/components/charts/MoonyLineChart.tsx`, `src/mobile/components/ScrubChart.tsx` | even fill instead of the gradient |
| `src/utils/allocation-percent.ts` (+ test) | `FoldNaming`, `foldedLabel`; `allocationSlices(…, { fold })` |
| `src/hooks/use-fold-naming.ts` | new: `useFoldNaming()` |
| `src/components/dashboard/AllocationRing.tsx`, `src/mobile/components/AllocationRing.tsx`, `src/mobile/components/wealth/AllocationBar.tsx` | `fold` prop replaces `otherLabel` |
| `src/i18n/locales/*/dashboard.json` | `cards.foldPair`, `cards.foldMany`; `cards.other` deleted |
| `src-tauri/src/services/demo/invest.rs` | quote seed: last session's move, dated by its session; tests |
| `src-tauri/src/services/price_api.rs` | `ChartQuote.market_time`; `price_date` = market time; tests |
| `src-tauri/src/models/stock_monitor.rs`, `src-tauri/src/services/stock_monitor.rs` | `price_date` on `WatchedStockRow` and `StockMonitorDetail`; test |
| `shared/schema.ts`, `shared/generated-types.ts` | `priceDate: number \| null` on both |
| `src/utils/stock-monitor.ts` (+ test) | `sessionDayBeforeToday`, `SESSION_DAY_FORMAT` |
| `src/pages/StockMonitor.tsx`, `src/pages/StockMonitorDetail.tsx` | session date in the row, the top-mover stat and the detail |
| `src/mobile/components/wealth/WatchedRow.tsx`, `src/mobile/pages/WatchDetail.tsx` | session date instead of "dnes" / "Dnes" |
| `src/i18n/locales/*/stockMonitor.json` | `table.changeToday` changed; `stats.topOn`, `detail.kv.changeOn` |
| `docs/design-system/README.md`, `tokens.css`, `charts.js`, `styleguide.html`, `mobile.html`, `shell.js` | §5 navigation, §2/§8 fill token and ranges, §13 rows |
| `CHANGELOG.md` | Unreleased entries |

## Dependencies

- **Needs nothing** from another package. A is built first.
- **B** (checklist, empty states) edits `src/pages/Dashboard.tsx` and `src/mobile/pages/Overview.tsx` after A. A's edits there are three lines each (the range state, the allocation `fold` prop, on the phone also the free-cash label key) plus imports; B rebases on them.
- **D** adds `bankAccounts` to `MenuPreferences` and puts it on the money group's items. A moves "Plánování cashflow" into that group (A1); whether it carries `bankAccounts` is D's call. A keeps `nav.groupInvestments` (D's `OnboardingPreview` reads it) and does not touch `menuToggleItems` (its order and labels stay as today).
- **F** owns the Projection page; A only moves its menu item and leaves `MoonyBandChart` as it is.
- **H** rebuilds phone Majetek and Finance. A changes one line each in `Wealth.tsx` and `Finance.tsx` (range) and the `fold` prop in `Wealth.tsx`, and renames `ClassHero`'s `rememberKey` to `rangeScreen` (H keeps `rangeScreen="stocks"` / `"crypto"`). H's card sparklines use the fill token from Task 4 (`chartTokens().fill`). If H's allocation bar stops folding (one slice per class), it simply passes no folded classes; `fold` stays required by the type.
- **I** re-records the website hero after A ships (chart fill and default range).
- No migration in A, so no migration number is taken.

---

### Task 1: Sidebar — Projection under Overview, stocks in their own group (A1)

**Files:**
- Modify: `src/components/common/nav-config.ts`, `src/components/common/nav-config.test.ts`
- Modify: `src/components/shell/AppSidebar.tsx`, `src/components/shell/TopBar.tsx`, `src/pages/StockTransactions.tsx:97`
- Modify: `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/common.json`
- Modify: `docs/design-system/README.md` §5, `docs/design-system/shell.js`, `docs/design-system/styleguide.html` (sidebar lead and list, lines 161 and 165)

**Interfaces:**
- Consumes: `MenuPreferences` (`@shared/schema`).
- Produces (all in `nav-config.ts`): `NavItem.menuLabelKey?: string`; `PROJECTION_ITEM: NavItem`; `TOP_ITEMS: readonly NavItem[]`; `NAV_GROUPS` with ids `money`, `stocksEtfs`, `otherInvestments`, `liabilities`, `calculators`; `menuLabelKey(item: NavItem): string`; `interface VisibleGroup { group: NavGroup; items: NavItem[] }`; `visibleGroups(prefs: Partial<MenuPreferences> | null | undefined): VisibleGroup[]`; `DEFAULT_COLLAPSED_GROUPS = new Set(['calculators'])`. Unchanged signatures: `isNavItemActive`, `isItemVisible`, `visibleItems`, `menuToggleItems`, `findNavLocation`, `isGroupOpen`, `readGroupState`, `writeGroupState`, `SIDEBAR_GROUPS_STORAGE_KEY`, `OVERVIEW_ITEM`, `SETTINGS_ITEM`.

- [ ] **Step 1: Rewrite the tree tests** in `nav-config.test.ts`. Import also `PROJECTION_ITEM`, `TOP_ITEMS`, `menuLabelKey`, `visibleGroups`. Replace the `nav tree` describe with:

```ts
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
```

In `findNavLocation`: change the list-page case to `expect(loc?.group?.id).toBe('stocksEtfs')`, the planning case to `expect(planning?.group?.id).toBe('money')`, and add:

```ts
  it('resolves Projection as a top item without a group', () => {
    expect(findNavLocation('/reports/projection')).toEqual({ item: PROJECTION_ITEM, isDetail: false });
  });
```

In `visibleItems`: use `const other = NAV_GROUPS.find((g) => g.id === 'otherInvestments')!` and `const stocks = NAV_GROUPS.find((g) => g.id === 'stocksEtfs')!`; `{ crypto: false, bonds: false }` gives `['realEstate', 'otherAssets']`; `visibleItems(other, { investments: true }).length` is `4`; "hides the stock tools together with stocks" becomes `expect(visibleItems(stocks, { investments: false })).toEqual([])`. Add:

```ts
describe('visibleGroups', () => {
  it('draws every group when no preferences are loaded', () => {
    expect(visibleGroups(undefined).map((g) => g.group.id)).toEqual(NAV_GROUPS.map((g) => g.id));
  });

  it('leaves out a group whose every item is hidden', () => {
    expect(visibleGroups({ investments: false }).map((g) => g.group.id)).not.toContain('stocksEtfs');
    expect(visibleGroups({ loans: false, insurance: false }).map((g) => g.group.id)).not.toContain(
      'liabilities'
    );
  });

  it('keeps the visible items of a partly hidden group', () => {
    const other = visibleGroups({ crypto: false }).find((g) => g.group.id === 'otherInvestments');
    expect(other?.items.map((i) => i.id)).toEqual(['bonds', 'realEstate', 'otherAssets']);
  });
});
```

In `sidebar group state`: the round-trip writes `{ money: false, calculators: true }`; "collapses only Kalkulačky by default": `[...DEFAULT_COLLAPSED_GROUPS]` is `['calculators']`, `isGroupOpen({}, 'calculators', false)` is `false`, `isGroupOpen({}, 'money', false)` is `true`; the stored-choice and active-page cases use `calculators` instead of `tools`; and add:

```ts
  it('ignores the stored state of a group that no longer exists (the old Tools)', () => {
    expect(readGroupState(fakeStorage('{"tools":true,"investments":false,"money":false}'))).toEqual({
      money: false,
    });
  });
```

`menuToggleItems` keeps its expected order (`investments`, `crypto`, `bonds`, `realEstate`, `otherAssets`, `loans`, `insurance`).

- [ ] **Step 2: Run, expect failures**

Run: `npx vitest run src/components/common/nav-config.test.ts`
Expected: FAIL (`TOP_ITEMS`, `PROJECTION_ITEM`, `menuLabelKey`, `visibleGroups` not exported; group ids differ).

- [ ] **Step 3: Implement in `nav-config.ts`**

Add to `NavItem`:

```ts
  /**
   * Shorter sidebar label where the group title already names the subject ("Portfolio" under
   * "Akcie a ETF"). Page headings, the breadcrumb and Settings keep `labelKey` (spec A1).
   */
  menuLabelKey?: string;
```

After `OVERVIEW_ITEM`:

```ts
export const PROJECTION_ITEM: NavItem = {
  id: 'projection',
  labelKey: 'nav.projection',
  url: '/reports/projection',
  icon: LineChart,
};

/** The untitled block at the top of the sidebar (owner decision of 6 December: Projection under Overview). */
export const TOP_ITEMS: readonly NavItem[] = [OVERVIEW_ITEM, PROJECTION_ITEM];
```

`NAV_GROUPS` becomes (items keep their current ids, keys, urls, icons and `prefKey`s):
- `money` / `nav.groupMoney`: bankAccounts, cashflow, spendingPlans, cashflowPlanning;
- `stocksEtfs` / `nav.groupStocks`: stocks (`menuLabelKey: 'nav.stocksMenu'`), stocksAnalysis (`'nav.stocksAnalysisMenu'`), stockTransactions (`'nav.stockTransactionsMenu'`), stockMonitor (`'nav.stockMonitorMenu'`), all four `prefKey: 'investments'`;
- `otherInvestments` / `nav.groupOtherInvestments`: crypto, bonds, realEstate, otherAssets;
- `liabilities` / `nav.groupLiabilities`: loans, insurance;
- `calculators` / `nav.groupCalculators`: annuityCalculator, estateCalculator.

The `projection` entry leaves the old tools group. Add:

```ts
/** The label the sidebar shows for an item. */
export function menuLabelKey(item: NavItem): string {
  return item.menuLabelKey ?? item.labelKey;
}

export interface VisibleGroup {
  group: NavGroup;
  items: NavItem[];
}

/** The groups the sidebar draws, with their visible items; a group whose every item is hidden is left out. */
export function visibleGroups(
  prefs: Partial<MenuPreferences> | null | undefined
): VisibleGroup[] {
  return NAV_GROUPS.map((group) => ({ group, items: visibleItems(group, prefs) })).filter(
    (entry) => entry.items.length > 0
  );
}
```

`findNavLocation`: replace the overview check with a loop over `TOP_ITEMS` (`if (isNavItemActive(path, item.url)) return { item, isDetail: path !== item.url };`), before the settings check. `DEFAULT_COLLAPSED_GROUPS = new Set(['calculators'])` and its comment ("Kalkulačky is collapsed by default"). In `readGroupState`, keep a pair only when `KNOWN_GROUP_IDS.has(id)`, with `const KNOWN_GROUP_IDS: ReadonlySet<string> = new Set(NAV_GROUPS.map((g) => g.id));` declared after `NAV_GROUPS`. Update the file's header comment.

- [ ] **Step 4: Run, expect PASS**

Run: `npx vitest run src/components/common/nav-config.test.ts src/components/cashflow`
Expected: PASS (`plan-modules` still finds loans, insurance, realEstate, stocks, bonds, bankAccounts).

- [ ] **Step 5: Wire the sidebar, the breadcrumb and the eyebrow**
  - `AppSidebar.tsx`: the top block renders `TOP_ITEMS.map((item) => <NavRow key={item.id} item={item} active={isNavItemActive(location, item.url)} label={t(menuLabelKey(item))} />)` inside the existing `mb-[18px] grid gap-[3px]` div; the groups loop becomes `visibleGroups(user?.menuPreferences).map(({ group, items }) => …)` (drop the `items.length === 0` check, the function does it); every `NavRow` gets `label={t(menuLabelKey(item))}`. The doc comment says "Kalkulačky starts collapsed". Imports: `TOP_ITEMS`, `menuLabelKey`, `visibleGroups` (drop `OVERVIEW_ITEM`, `NAV_GROUPS`, `visibleItems` if unused).
  - `TopBar.tsx`: after the settings branch add `else if (!nav.group) { crumbs.push({ label: t(nav.item.labelKey), kind: 'strong' }); }` with the comment "A top item other than Přehled (Projekce): its name alone". Update the doc comment's examples.
  - `StockTransactions.tsx:97`: `eyebrow={tc('nav.groupStocks')}`.

- [ ] **Step 6: Strings** (`common` namespace, `nav.*`; delete `nav.groupTools` from all ten; keep `nav.groupInvestments`, which `OnboardingPreview` reads):

| Key | cs | en |
|---|---|---|
| `nav.groupStocks` | Akcie a ETF | Stocks & ETFs |
| `nav.groupOtherInvestments` | Další investice | Other investments |
| `nav.groupCalculators` | Kalkulačky | Calculators |
| `nav.stocksMenu` | Portfolio | Portfolio |
| `nav.stocksAnalysisMenu` | Analýza | Analysis |
| `nav.stockTransactionsMenu` | Transakce | Transactions |
| `nav.stockMonitorMenu` | Sledované | Watchlist |

Check `grep -rn "groupTools" src docs/design-system` returns nothing afterwards.

- [ ] **Step 7: Docs.** README §5: the tree is "Přehled · Projekce (untitled) · Peníze · Akcie a ETF · Další investice · Závazky a pojištění · Kalkulačky"; Peníze holds Plánování cashflow; Akcie a ETF shows the menu labels Portfolio, Analýza, Transakce, Sledované while page headings, the breadcrumb and Settings keep the full names; a group whose every item is hidden is not drawn; **Kalkulačky** is collapsed by default (replace the Nástroje sentence and the "18 items" claim with "16 rows and 5 group titles; the middle region scrolls"). `shell.js`: `IA.overview` becomes `IA.top = [overview, projection]` rendered in the first `.nav-group`, groups as above (labels: Portfolio, Analýza, Transakce, Sledované; Kalkulačky `collapsed: true`). `styleguide.html` lines 161 and 165: the same tree and "Kalkulačky jsou sbalené ve výchozím stavu".

- [ ] **Step 8: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/components/common/nav-config.ts src/components/common/nav-config.test.ts \
  src/components/shell/AppSidebar.tsx src/components/shell/TopBar.tsx src/pages/StockTransactions.tsx \
  src/i18n/locales/*/common.json docs/design-system/README.md docs/design-system/shell.js \
  docs/design-system/styleguide.html
git commit -m "feat(nav): Projection under Overview, stocks in their own group

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: Value charts open on a year and remember the pick (A2)

Why `localStorage`: `view-memory.ts` keeps a screen's state in memory by a ruling of `docs/plans/2026-10-17-mobile-finance-integration.md` (decision 4): the defect then was the route remount, and "a relaunch starting fresh is the conservative reading. Costs a storage swap in `view-memory.ts` if the owner wants it across launches". The spec now asks for exactly that, for chart ranges only, on both platforms. `localStorage` through `src/utils/device-storage.ts` is the app's existing per-device store (theme, auto-lock, the sidebar groups, the analysis period): it works in the desktop webview and the phone's WKWebView, survives a restart, is neither synced nor in the backup, and its helpers already survive blocked storage. The read is validated against the offered periods, so an unknown or retired value (`5Y`) falls back to a year. Sorts, toggles and the Cashflow view stay in `view-memory` (session only), unchanged.

**Files:**
- Create: `src/utils/chart-range-memory.ts`, `src/utils/chart-range-memory.test.ts`, `src/hooks/use-chart-range.ts`
- Modify: `src/pages/Dashboard.tsx:1,44`, `src/mobile/pages/Overview.tsx:1,70`, `src/mobile/pages/Wealth.tsx:88-89`, `src/mobile/pages/Finance.tsx:86,157,232`
- Modify: `src/mobile/components/wealth/ClassHero.tsx` (prop and line 69), `src/mobile/pages/Stocks.tsx:197`, `src/mobile/pages/Crypto.tsx:136`, `src/mobile/pages/OtherAssets.tsx:117`
- Modify: `src/mobile/lib/view-memory.ts` (header comment), `docs/design-system/README.md` §8 and §13 (Compact hero row)

**Interfaces:**
- Consumes: `CHART_PERIODS`, `ChartPeriod` (`src/utils/period.ts`); `readSetting`, `writeSetting`, `ReadableStorage`, `WritableStorage` (`src/utils/device-storage.ts`).
- Produces: `type ChartRangeScreen = 'overview' | 'wealth' | 'finance' | 'stocks' | 'crypto' | 'otherAssets'`; `CHART_RANGE_DEFAULT: ChartPeriod` (`'1Y'`); `chartRangeKey(screen: ChartRangeScreen): string`; `readChartRange(screen: ChartRangeScreen, storage?: ReadableStorage): ChartPeriod`; `writeChartRange(screen: ChartRangeScreen, period: ChartPeriod, storage?: WritableStorage): void`; `useChartRange(screen: ChartRangeScreen): [ChartPeriod, (next: ChartPeriod) => void]`; `ClassHero` prop `rangeScreen: ChartRangeScreen` (replaces `rememberKey: string`).

- [ ] **Step 1: Write `src/utils/chart-range-memory.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  CHART_RANGE_DEFAULT,
  chartRangeKey,
  readChartRange,
  writeChartRange,
} from './chart-range-memory';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('chart range memory', () => {
  it('opens on a year when nothing is stored', () => {
    expect(CHART_RANGE_DEFAULT).toBe('1Y');
    expect(readChartRange('overview', fakeStorage())).toBe('1Y');
  });

  it('remembers the last pick per screen', () => {
    const storage = fakeStorage();
    writeChartRange('overview', '90D', storage);
    writeChartRange('stocks', 'All', storage);
    expect(readChartRange('overview', storage)).toBe('90D');
    expect(readChartRange('stocks', storage)).toBe('All');
    expect(readChartRange('crypto', storage)).toBe('1Y');
  });

  it('keys each screen under the moony- prefix', () => {
    expect(chartRangeKey('finance')).toBe('moony-chart-range.finance');
    const storage = fakeStorage();
    writeChartRange('finance', '30D', storage);
    expect(storage.data.get('moony-chart-range.finance')).toBe('30D');
  });

  it('falls back to a year for an unknown or retired value', () => {
    for (const stored of ['5Y', 'garbage', '', '1y']) {
      expect(readChartRange('wealth', fakeStorage({ [chartRangeKey('wealth')]: stored }))).toBe('1Y');
    }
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
    expect(readChartRange('overview', broken)).toBe('1Y');
    expect(() => writeChartRange('overview', '30D', broken)).not.toThrow();
  });
});
```

- [ ] **Step 2: Run, expect failure**

Run: `npx vitest run src/utils/chart-range-memory.test.ts`
Expected: FAIL (`./chart-range-memory` cannot be resolved).

- [ ] **Step 3: Implement `src/utils/chart-range-memory.ts`**

```ts
import { CHART_PERIODS, type ChartPeriod } from '@/utils/period';
import {
  readSetting,
  writeSetting,
  type ReadableStorage,
  type WritableStorage,
} from '@/utils/device-storage';

/**
 * The range a value chart opens on, per screen and per device (spec A2): the last pick, kept in
 * `localStorage` so it survives a restart, never synced and never in the backup. A screen that
 * was never switched opens on a year.
 */
export type ChartRangeScreen = 'overview' | 'wealth' | 'finance' | 'stocks' | 'crypto' | 'otherAssets';

export const CHART_RANGE_DEFAULT: ChartPeriod = '1Y';

export function chartRangeKey(screen: ChartRangeScreen): string {
  return `moony-chart-range.${screen}`;
}

/** The remembered range; anything the charts no longer offer reads as a year. */
export function readChartRange(screen: ChartRangeScreen, storage?: ReadableStorage): ChartPeriod {
  const stored = readSetting(chartRangeKey(screen), storage);
  return CHART_PERIODS.find((period) => period === stored) ?? CHART_RANGE_DEFAULT;
}

export function writeChartRange(
  screen: ChartRangeScreen,
  period: ChartPeriod,
  storage?: WritableStorage
): void {
  writeSetting(chartRangeKey(screen), period, storage);
}
```

- [ ] **Step 4: Run, expect PASS** — `npx vitest run src/utils/chart-range-memory.test.ts`.

- [ ] **Step 5: Hook `src/hooks/use-chart-range.ts`**

```ts
import { useCallback, useState } from 'react';
import type { ChartPeriod } from '@/utils/period';
import {
  readChartRange,
  writeChartRange,
  type ChartRangeScreen,
} from '@/utils/chart-range-memory';

/** `useState` for a value chart's range that starts from, and writes to, this device's memory. */
export function useChartRange(screen: ChartRangeScreen): [ChartPeriod, (next: ChartPeriod) => void] {
  const [period, setPeriod] = useState<ChartPeriod>(() => readChartRange(screen));
  const choose = useCallback(
    (next: ChartPeriod) => {
      writeChartRange(screen, next);
      setPeriod(next);
    },
    [screen]
  );
  return [period, choose];
}
```

- [ ] **Step 6: Wire the screens** (one line each; imports adjusted, unused `useState` / `useRemembered` imports removed):
  - `Dashboard.tsx:44`: `const [selectedPeriod, setSelectedPeriod] = useChartRange('overview');` (B edits this file later; touch nothing else here).
  - `mobile/pages/Overview.tsx:70`: `const [period, setPeriod] = useChartRange('overview');`.
  - `mobile/pages/Wealth.tsx:88`: `const [period, setPeriod] = useChartRange('wealth');`; the comment on line 89 becomes "The hero's own period (the rows keep their 30-day change)".
  - `mobile/pages/Finance.tsx`: delete `DEFAULT_PERIOD` (line 86); line 157 `const [period, setPeriod] = useChartRange('finance');`; line 232 `period !== CHART_RANGE_DEFAULT`.
  - `ClassHero.tsx`: prop `rangeScreen: ChartRangeScreen` with the doc "Which screen's remembered range the chart opens on (`chart-range-memory.ts`)."; line 69 `const [period, setPeriod] = useChartRange(rangeScreen);`. Callers: `Stocks.tsx:197` `rangeScreen="stocks"`, `Crypto.tsx:136` `rangeScreen="crypto"`, `OtherAssets.tsx:117` `rangeScreen="otherAssets"` (the Ostatní aktiva class page shares the component, so it follows). `PositionList`'s own `rememberKey` stays.
  - Untouched on purpose: `PositionHeroCard` (`POSITION_PERIOD = '30D'`), `WatchDetail` (`watch.period`), `OtherAssetDetail` (`otherAsset.period`), the desktop `PortfolioTrendCard` (already a year, not remembered), `use-wealth.ts`'s 30-day class change.
  - `view-memory.ts` header: "a sort, a toggle — for as long as the app runs … Chart ranges are kept per device in `src/utils/chart-range-memory.ts`."

- [ ] **Step 7: Docs.** README §8, after the horizons bullet: "Net-worth style charts (Přehled on both platforms, Majetek, Finance, the Akcie, Krypto and Ostatní aktiva class pages) open on Rok and remember the last pick per screen on the device (`moony-chart-range.<screen>`, `src/utils/chart-range-memory.ts`); position, watchlist and item details keep 30 dní." README §13 Compact hero row: "(or a period other than Rok is picked)" and "over its own period (`moony-chart-range.wealth`; the class rows keep their 30-day change)".

- [ ] **Step 8: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/chart-range-memory.ts src/utils/chart-range-memory.test.ts src/hooks/use-chart-range.ts \
  src/pages/Dashboard.tsx src/mobile/pages/Overview.tsx src/mobile/pages/Wealth.tsx src/mobile/pages/Finance.tsx \
  src/mobile/components/wealth/ClassHero.tsx src/mobile/pages/Stocks.tsx src/mobile/pages/Crypto.tsx \
  src/mobile/pages/OtherAssets.tsx src/mobile/lib/view-memory.ts docs/design-system/README.md
git commit -m "feat(charts): value charts open on a year and remember the last range

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 3: Cashflow's running period on both platforms (A3)

**Files:**
- Create: `src/utils/cashflow-running.ts`, `src/utils/cashflow-running.test.ts`
- Modify: `src/pages/Cashflow.tsx:470-520`
- Modify: `src/mobile/pages/Cashflow.tsx:40-55,107-114,385,455-480`
- Modify: `src/mobile/lib/cashflow-period.ts` (+ test), `src/mobile/lib/cashflow-rows.ts` (+ test)
- Modify: `src/i18n/locales/*/reports.json`, `src/i18n/locales/*/mobile.json`
- Modify: `docs/design-system/README.md` §7 (Report · Cashflow row), §13 (Cashflow hero, Cashflow view switch rows)

**Interfaces:**
- Consumes: `periodPace` (`src/utils/budget-pace.ts`), `currentMonthStart` (`src/utils/budget-goal-versions.ts`), `CashflowMonth` (`@shared/schema`).
- Produces (`src/utils/cashflow-running.ts`): `interface RunningPeriod { elapsedDays: number; days: number }`; `runningPeriod(start: number, end: number, now?: Date): RunningPeriod | null`; `interface CashflowStatKeys { income: string; expenses: string; savings: string }`; `cashflowStatKeys(running: boolean): CashflowStatKeys`; `shownSavingsRate(totalIncome: number, net: number, running: boolean): number | null`; `newestFinishedMonth(months: readonly Pick<CashflowMonth, 'month' | 'income' | 'expenses'>[], now?: Date): number | null`.

- [ ] **Step 1: Write `src/utils/cashflow-running.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  cashflowStatKeys,
  newestFinishedMonth,
  runningPeriod,
  shownSavingsRate,
} from './cashflow-running';

const utc = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 1000;
// Sunday 6 December 2026, the sample's first minute
const now = new Date(Date.UTC(2026, 11, 6, 10));

describe('runningPeriod', () => {
  it('counts the days of a month that has not ended, today included', () => {
    expect(runningPeriod(utc(2026, 12, 1), utc(2027, 1, 1) - 1, now)).toEqual({
      elapsedDays: 6,
      days: 31,
    });
  });

  it('is null for a finished and for a future month', () => {
    expect(runningPeriod(utc(2026, 11, 1), utc(2026, 12, 1) - 1, now)).toBeNull();
    expect(runningPeriod(utc(2027, 1, 1), utc(2027, 2, 1) - 1, now)).toBeNull();
  });

  it('treats a running quarter and a running year the same way', () => {
    expect(runningPeriod(utc(2026, 10, 1), utc(2027, 1, 1) - 1, now)).toEqual({
      elapsedDays: 67,
      days: 92,
    });
    expect(runningPeriod(utc(2026, 1, 1), utc(2027, 1, 1) - 1, now)).toEqual({
      elapsedDays: 340,
      days: 365,
    });
  });

  it('is still running on its last day', () => {
    const lastDay = new Date(Date.UTC(2026, 11, 31, 23));
    expect(runningPeriod(utc(2026, 12, 1), utc(2027, 1, 1) - 1, lastDay)).toEqual({
      elapsedDays: 31,
      days: 31,
    });
  });
});

describe('cashflowStatKeys', () => {
  it('labels the three figures "so far" while the period runs', () => {
    expect(cashflowStatKeys(true)).toEqual({
      income: 'actuals.running.income',
      expenses: 'actuals.running.expenses',
      savings: 'actuals.running.savings',
    });
  });

  it('keeps the plain labels for a finished period', () => {
    expect(cashflowStatKeys(false)).toEqual({
      income: 'actuals.stats.income',
      expenses: 'actuals.stats.expenses',
      savings: 'actuals.stats.savings',
    });
  });
});

describe('shownSavingsRate', () => {
  it('is the kept part of the income once the period has ended', () => {
    expect(shownSavingsRate(41200, 9870, false)).toBeCloseTo(0.2396, 4);
    expect(shownSavingsRate(1000, -250, false)).toBeCloseTo(-0.25);
  });

  it('is hidden while the period runs and without income', () => {
    expect(shownSavingsRate(41200, 9870, true)).toBeNull();
    expect(shownSavingsRate(0, -5, false)).toBeNull();
    expect(shownSavingsRate(-10, 5, false)).toBeNull();
  });
});

describe('newestFinishedMonth', () => {
  const month = (y: number, m: number, income: string, expenses: string) => ({
    month: utc(y, m, 1),
    income,
    expenses,
  });

  it('is the newest month before the current one with income or expenses', () => {
    const months = [
      month(2026, 9, '100', '50'),
      month(2026, 10, '0', '20'),
      month(2026, 11, '0', '0'),
      month(2026, 12, '0', '2420'),
    ];
    expect(newestFinishedMonth(months, now)).toBe(utc(2026, 10, 1));
  });

  it('counts a net refund as data', () => {
    expect(newestFinishedMonth([month(2026, 11, '0', '-35')], now)).toBe(utc(2026, 11, 1));
  });

  it('is null when no earlier month has data', () => {
    expect(newestFinishedMonth([month(2026, 11, '0', '0'), month(2026, 12, '10', '0')], now)).toBeNull();
    expect(newestFinishedMonth([month(2026, 11, 'abc', '')], now)).toBeNull();
    expect(newestFinishedMonth([], now)).toBeNull();
  });
});
```

- [ ] **Step 2: Run, expect failure** — `npx vitest run src/utils/cashflow-running.test.ts`: FAIL (module missing).

- [ ] **Step 3: Implement `src/utils/cashflow-running.ts`**

```ts
import type { CashflowMonth } from '@shared/schema';
import { periodPace } from '@/utils/budget-pace';
import { currentMonthStart } from '@/utils/budget-goal-versions';

/** A period that holds today: its days so far (today included) and in all. */
export interface RunningPeriod {
  elapsedDays: number;
  days: number;
}

/**
 * A month, quarter or year that has not ended yet (spec A3): it reads "zatím", "za 6 dní z 31"
 * and has no savings rate. `null` for a finished or a future period. UTC days (ADR 0008).
 */
export function runningPeriod(start: number, end: number, now: Date = new Date()): RunningPeriod | null {
  const pace = periodPace(start, end, now);
  return pace.isCurrent ? { elapsedDays: pace.elapsedDays, days: pace.days } : null;
}

export interface CashflowStatKeys {
  income: string;
  expenses: string;
  savings: string;
}

/** Keys (`reports` namespace) of the income, expenses and savings figures. */
export function cashflowStatKeys(running: boolean): CashflowStatKeys {
  return running
    ? {
        income: 'actuals.running.income',
        expenses: 'actuals.running.expenses',
        savings: 'actuals.running.savings',
      }
    : {
        income: 'actuals.stats.income',
        expenses: 'actuals.stats.expenses',
        savings: 'actuals.stats.savings',
      };
}

/** The kept part of the income (`net / totalIncome`), shown once the period has ended; `null` while it runs or without income. */
export function shownSavingsRate(totalIncome: number, net: number, running: boolean): number | null {
  if (running || totalIncome <= 0) return null;
  return net / totalIncome;
}

/**
 * First day (UTC midnight) of the newest month before the current one with any income or
 * expenses in the report's twelve-month window — where "Poslední celý měsíc" leads; `null` when
 * the window has none.
 */
export function newestFinishedMonth(
  months: readonly Pick<CashflowMonth, 'month' | 'income' | 'expenses'>[],
  now: Date = new Date()
): number | null {
  const current = currentMonthStart(now);
  let newest: number | null = null;
  for (const m of months) {
    if (m.month >= current) continue;
    const hasData = (Number(m.income) || 0) !== 0 || (Number(m.expenses) || 0) !== 0;
    if (hasData && (newest === null || m.month > newest)) newest = m.month;
  }
  return newest;
}
```

- [ ] **Step 4: Run, expect PASS** — `npx vitest run src/utils/cashflow-running.test.ts`.

- [ ] **Step 5: Remove the phone's duplicates.** Delete `isPartialPeriod` from `src/mobile/lib/cashflow-period.ts` and its `describe('isPartialPeriod')` block (and import) from `cashflow-period.test.ts`; delete `savingsRate` from `src/mobile/lib/cashflow-rows.ts` and its `describe('savingsRate')` block (and import) from `cashflow-rows.test.ts`. Both have no other importer (checked: only `mobile/pages/Cashflow.tsx`).

- [ ] **Step 6: Desktop `src/pages/Cashflow.tsx`.** After `const pace = periodPace(...)` (line 470):

```ts
  const running = runningPeriod(actuals.periodStart, actuals.periodEnd);
  const statKeys = cashflowStatKeys(running !== null);
  const rate = shownSavingsRate(totalIncome, net, running !== null);
  // Only the monthly view jumps to a month; a running quarter or year has no such link
  const lastFull = running && timeframe === 'monthly' ? newestFinishedMonth(actuals.months) : null;
```

  - Above `<Stats columns={3}>`, when `running`: a `role="note"` row `<div className="mb-[17px] flex flex-wrap items-center gap-x-[9px] gap-y-1 rounded-r2 border border-line bg-well px-[14px] py-[10px] text-table text-ink-2">` holding `<Info className="size-[15px] shrink-0 text-ink-3" aria-hidden />` (lucide), `<span className="min-w-0 flex-1">{t('actuals.running.note')}</span>` and, when `lastFull !== null`, `<Button variant="link" className="h-auto shrink-0 px-0 text-table font-650 text-ink" onClick={() => openMonth(lastFull)}>{t('actuals.running.lastFullMonth')}</Button>`.
  - The three `Stat`s: labels `t(statKeys.income)`, `t(statKeys.expenses)`, `t(statKeys.savings)`; income and expenses keep their `perMonth` notes; the savings note is `running ? t('actuals.running.elapsed', { count: running.elapsedDays, days: running.days }) : rate !== null ? t('actuals.stats.savingsRate', { rate: fmt.percent(rate, 0) }) : undefined`.
  - Imports from `@/utils/cashflow-running` and `Info` from `lucide-react`.

- [ ] **Step 7: Phone `src/mobile/pages/Cashflow.tsx`.**
  - The view switch's first option (line 111): `{ value: 'report', label: t('cashflow.reportTab') }` (the tablist's accessible `label` stays `t('tabs.cashflow')`).
  - In `CashflowReportView` replace `const rate = savingsRate(totalIncome, net);` with `const running = runningPeriod(actuals.periodStart, actuals.periodEnd);`, `const statKeys = cashflowStatKeys(running !== null);`, `const rate = shownSavingsRate(totalIncome, net, running !== null);`.
  - Line 455: `{running && (<p className="mx-0.5 mb-3 mt-0 text-m-caption text-ink-4">{tr('actuals.running.note')}</p>)}`.
  - `CashflowHero`: `label={tr(statKeys.savings)}`, `note={running ? tr('actuals.running.elapsed', { count: running.elapsedDays, days: running.days }) : rate !== null ? tr('actuals.stats.savingsRate', { rate: fmt.percent(rate, 0) }) : null}`.
  - `StatRow`: labels `tr(statKeys.income)` and `tr(statKeys.expenses)`; notes unchanged.
  - Imports: drop `isPartialPeriod`, `savingsRate`; add the three functions.

- [ ] **Step 8: Strings.** `reports` namespace, new object `actuals.running` (all ten; `elapsed` is a plural on `count` with `{{days}}` kept):

| Key | cs | en |
|---|---|---|
| `actuals.running.income` | Příjmy zatím | Income so far |
| `actuals.running.expenses` | Výdaje zatím | Expenses so far |
| `actuals.running.savings` | Úspora zatím | Savings so far |
| `actuals.running.elapsed_one` | za {{count}} den z {{days}} | {{count}} day of {{days}} |
| `actuals.running.elapsed_few` (cs, pl) | za {{count}} dny z {{days}} | — |
| `actuals.running.elapsed_other` | za {{count}} dní z {{days}} | {{count}} days of {{days}} |
| `actuals.running.note` | Období ještě neskončilo, čísla se doplní s dalším výpisem. | This period has not ended yet; the numbers will fill in with the next statement. |
| `actuals.running.lastFullMonth` | Poslední celý měsíc | Last full month |

`actuals.running.note` takes each language's text of today's `mobile:cashflow.partial` verbatim. `mobile` namespace: add `cashflow.reportTab` (cs "Přehled", en "Overview"); delete `cashflow.partial` from all ten. On the phone the "zatím" labels sit in a row of two (`StatRow`, about 137 px each) and in the hero's own line; Task 8 checks them at 320 pt in de and ja.

- [ ] **Step 9: Docs.** README §7 Report · Cashflow row: add "A month, quarter or year that has not ended reads Příjmy / Výdaje / Úspora zatím with "za 6 dní z 31" in place of the savings rate, under a well note (the phone's sentence) with "Poslední celý měsíc" in the monthly view." README §13 Cashflow hero row: the note is "míra úspor 24 %" for a finished period and "za 6 dní z 31" for a running one. Cashflow view switch row: "**Přehled \| Výdajové plány**" (the sub-tab named like the tab became Přehled, owner decision of 6 December).

- [ ] **Step 10: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/cashflow-running.ts src/utils/cashflow-running.test.ts src/pages/Cashflow.tsx \
  src/mobile/pages/Cashflow.tsx src/mobile/lib/cashflow-period.ts src/mobile/lib/cashflow-period.test.ts \
  src/mobile/lib/cashflow-rows.ts src/mobile/lib/cashflow-rows.test.ts \
  src/i18n/locales/*/reports.json src/i18n/locales/*/mobile.json docs/design-system/README.md
git commit -m "feat(cashflow): a running period reads \"so far\" without a savings rate

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 4: One even fill under every line (A4)

The two components that draw an area under a value line are `MoonyLineChart` (desktop) and `ScrubChart` (phone, inside `Hero`); every net-worth, class, account, position and loan line goes through one of them. **Projection's scenario band** (`MoonyBandChart`, an `Area` of `series[3]` at 38 % between the low and the high run) is a band, not an area under a line: unchanged. **The analysis performance chart** (`PerformanceChart`'s drawdown panel: the portfolio's drawdown below zero as an even `chart-area` area at 75 %) is a loss shading, already even, and must read stronger than a value fill: unchanged, and it becomes the only user of `--chart-area`.

**Files:**
- Modify: `src/index.css` (light block near line 68, dark block near line 215), `tailwind.config.ts:52`, `src/lib/tokens.ts:33-34`
- Modify: `src/components/charts/MoonyLineChart.tsx:151,218-224,258-262`, `src/mobile/components/ScrubChart.tsx:107,259-265,280-284,347`
- Modify: `docs/design-system/tokens.css`, `docs/design-system/README.md` §2 (token table) and §8, `docs/design-system/charts.js:59-61`, `docs/design-system/styleguide.html:348`, `docs/design-system/mobile.html:49`

**Interfaces:**
- Produces: CSS custom property `--chart-fill`; Tailwind colour `chart.fill`; `chartTokens().fill: string` (and `areaEnd` removed from `chartTokens()`).

- [ ] **Step 1: Tokens.** In `src/index.css`, after `--chart-area` in the light block: `--chart-fill: rgba(60, 63, 103, 0.08); /* even fill under a value line: chart-line at 8 % */`; in the dark block: `--chart-fill: rgba(181, 185, 235, 0.12);`. Same two lines in `docs/design-system/tokens.css` (light with the comment, dark beside `--chart-area`), and change the `--chart-area` comment there to `/* drawdown area of the stock analysis */`. `tailwind.config.ts`: `fill: "var(--chart-fill)",` under `chart`. `src/lib/tokens.ts`: replace `areaEnd: token('paper-2'),` with `fill: token('chart-fill'),` (keep `area`; `PerformanceChart` reads it). The live check (Task 8) may tune the two alphas within 0.06–0.12 (light) and 0.08–0.16 (dark); any change lands in both CSS files and the README in the same commit.

- [ ] **Step 2: Charts.** In both components delete the `<defs><linearGradient …/></defs>` block and `gradientId` (its `useId` line, and in `ScrubChart` the `gradientId` entry of the memo's dependency list at line 347); the value `Area` gets `fill={tk.fill}` (and keeps `stroke="none"`, `baseValue`, `isAnimationActive={false}`). Run `grep -rn "areaEnd\|linearGradient" src` — expect no hit.

- [ ] **Step 3: Docs.** README §2 token table: new row `| --chart-fill | rgba(60, 63, 103, .08) | rgba(181, 185, 235, .12) | even fill under a value line |`; the `--chart-area` row becomes "drawdown area of the stock analysis (75 %)". README §8: "the area fade ends in `paper-2`" is removed; the value-line bullet reads "Value line 2.25 px `chart-line`, the area under it one even `chart-fill` (no gradient; owner decision of 6 December), last point a ring in `paper`. Projection's scenario band (`s4` at 38 %) and the analysis drawdown area (`chart-area`) are not value fills and keep their own colours." `charts.js`: drop the `<linearGradient>` def and draw the area path with `fill="var(--chart-fill)"`. `styleguide.html:348` (`sw-series`): add `["chart-fill", "plocha pod čarou hodnoty (rovnoměrná)"]`. `mobile.html:49`: `.demo-chart path:first-child { fill: var(--chart-fill); }`.

- [ ] **Step 4: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/index.css tailwind.config.ts src/lib/tokens.ts src/components/charts/MoonyLineChart.tsx \
  src/mobile/components/ScrubChart.tsx docs/design-system/tokens.css docs/design-system/README.md \
  docs/design-system/charts.js docs/design-system/styleguide.html docs/design-system/mobile.html
git commit -m "feat(charts): an even tint under the value line instead of the gradient

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 5: The folded allocation slice is named by what it holds (A5a)

**Files:**
- Modify: `src/utils/allocation-percent.ts:43-78`, `src/utils/allocation-percent.test.ts:58-102`
- Create: `src/hooks/use-fold-naming.ts`
- Modify: `src/components/dashboard/AllocationRing.tsx`, `src/mobile/components/AllocationRing.tsx`, `src/mobile/components/wealth/AllocationBar.tsx`
- Modify: `src/pages/Dashboard.tsx:302`, `src/mobile/pages/Overview.tsx:307`, `src/mobile/pages/Wealth.tsx:184`
- Modify: `src/i18n/locales/*/dashboard.json`
- Modify: `docs/design-system/README.md` §2 (`--s-other` row) and §8 (allocation bullet)

**Interfaces:**
- Produces: `interface FoldNaming { pair: (first: string, second: string) => string; many: string }`; `foldedLabel(labels: readonly string[], fold: FoldNaming): string`; `allocationSlices(segments, opts: { fold: FoldNaming; otherSegment?: AllocationSegment })` (replaces `otherLabel`); `useFoldNaming(): FoldNaming`; the three components take `fold: FoldNaming` instead of `otherLabel: string`.

- [ ] **Step 1: Tests.** In `allocation-percent.test.ts` add `const fold = { pair: (a: string, b: string) => a + ' & ' + b, many: 'More classes' };`, replace every `{ otherLabel: 'Other' }` with `{ fold }` (and `{ otherLabel: 'Other', otherSegment }` with `{ fold, otherSegment }`), and replace the "folds the fifth and later" case with:

```ts
  it('names a fold of two classes by both, largest first', () => {
    const { slices } = allocationSlices(
      [seg('a', 50), seg('b', 20), seg('c', 10), seg('d', 10), seg('e', 6), seg('f', 4)],
      { fold }
    );
    expect(slices.map((s) => s.key)).toEqual(['a', 'b', 'c', 'd', 'other']);
    expect(slices[4]).toMatchObject({ label: 'E & F', value: 10, series: 'other', percent: 10 });
    expect(sum(slices.map((s) => s.percent))).toBe(100);
  });

  it('keeps the name of a single folded class', () => {
    const { slices } = allocationSlices(
      [seg('a', 50), seg('b', 20), seg('c', 10), seg('d', 10), seg('e', 6)],
      { fold }
    );
    expect(slices[4]).toMatchObject({ key: 'other', label: 'E', series: 'other' });
  });

  it('calls three or more folded classes by the general label', () => {
    const { slices } = allocationSlices(
      [seg('a', 50), seg('b', 20), seg('c', 10), seg('d', 10), seg('e', 6), seg('f', 4), seg('g', 3)],
      { fold }
    );
    expect(slices[4].label).toBe('More classes');
  });

  it('names a fold together with the extra bucket', () => {
    const { slices } = allocationSlices(
      [seg('a', 50), seg('b', 20), seg('c', 10), seg('d', 10), seg('e', 6)],
      { fold, otherSegment: { key: 'untagged', label: 'Untagged', value: 2 } }
    );
    expect(slices[4].label).toBe('E & Untagged');
  });
```

and a `describe('foldedLabel')`: `foldedLabel(['Krypto'], fold)` is `'Krypto'`; `foldedLabel(['Krypto', 'Dluhopisy'], fold)` is `'Krypto & Dluhopisy'`; three labels give `'More classes'`. The existing "extra bucket … under its own label" case stays (one folded name: its own).

- [ ] **Step 2: Run, expect failure** — `npx vitest run src/utils/allocation-percent.test.ts`: FAIL (labels "Other"; `foldedLabel` missing).

- [ ] **Step 3: Implement.**

```ts
/** How the folded slice is named (spec A5): by what it holds, not "Ostatní" beside "Ostatní aktiva". */
export interface FoldNaming {
  /** Two folded names joined: "Krypto a dluhopisy" (the locale decides case and conjunction). */
  pair: (first: string, second: string) => string;
  /** Three or more: "Další třídy". */
  many: string;
}

/** One name keeps itself, two are joined, more get the general label. */
export function foldedLabel(labels: readonly string[], fold: FoldNaming): string {
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return fold.pair(labels[0], labels[1]);
  return fold.many;
}
```

In `allocationSlices` the option becomes `opts: { fold: FoldNaming; otherSegment?: AllocationSegment }` and the bucket's label `foldedLabel([...rest.map((s) => s.label), ...(extra ? [extra.label] : [])], opts.fold)`. Update the doc comment ("folded into one bucket named by what it holds").

- [ ] **Step 4: Run, expect PASS.**

- [ ] **Step 5: Hook and components.** `src/hooks/use-fold-naming.ts`:

```ts
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { FoldNaming } from '@/utils/allocation-percent';

/** The fold's names in the UI language (`dashboard:cards.foldPair`, `cards.foldMany`). */
export function useFoldNaming(): FoldNaming {
  const { t } = useTranslation('dashboard');
  return useMemo(
    () => ({
      pair: (first: string, second: string) => t('cards.foldPair', { first, second }),
      many: t('cards.foldMany'),
    }),
    [t]
  );
}
```

The three components: prop `fold: FoldNaming` (doc: "How the folded slice is named"), passed to `allocationSlices(segments, { fold, otherSegment })` / `{ fold }`, and in the memo dependencies in place of `otherLabel`. Callers: `const fold = useFoldNaming();` and `fold={fold}` replacing `otherLabel={…('cards.other')}` at `Dashboard.tsx:302`, `mobile/pages/Overview.tsx:307`, `mobile/pages/Wealth.tsx:184`.

- [ ] **Step 6: Strings** (`dashboard` namespace; delete `cards.other` from all ten — `grep -rn "cards.other'" src` must return nothing):

| Key | cs | en |
|---|---|---|
| `cards.foldPair` | {{first}} a {{second, lower}} | {{first}} and {{second, lower}} |
| `cards.foldMany` | Další třídy | Other classes |

Languages that capitalise nouns or have no case (de, ja, zh) leave out `, lower` (de "{{first}} und {{second}}", ja "{{first}}と{{second}}", zh "{{first}}和{{second}}").

- [ ] **Step 7: Docs.** README §2 `--s-other` row: "the folded remainder, named by what it holds ("Krypto a dluhopisy", three or more "Další třídy"), always labeled". README §8 allocation bullet: add "the four largest keep their slice, the rest fold into one named by its classes".

- [ ] **Step 8: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/allocation-percent.ts src/utils/allocation-percent.test.ts src/hooks/use-fold-naming.ts \
  src/components/dashboard/AllocationRing.tsx src/mobile/components/AllocationRing.tsx \
  src/mobile/components/wealth/AllocationBar.tsx src/pages/Dashboard.tsx src/mobile/pages/Overview.tsx \
  src/mobile/pages/Wealth.tsx src/i18n/locales/*/dashboard.json docs/design-system/README.md
git commit -m "fix(allocation): name the folded slice by the classes it holds

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 6: One term, "Volné prostředky", on both platforms (A5c)

**Files:**
- Modify: `src/mobile/pages/Overview.tsx:132`
- Modify: `src/i18n/locales/*/mobile.json` (delete `stat.freeCash`)
- Modify: `docs/design-system/README.md` §13 (Stat row)

**Interfaces:**
- Consumes: `dashboard:stats.freeCash` (the desktop's key; in every language the desktop's word becomes the phone's).

- [ ] **Step 1:** `Overview.tsx:132`: `label: td('stats.freeCash'),` (the note `t('stat.freeCashNote')` stays). Delete `stat.freeCash` from all ten `mobile.json`; `grep -rn "stat.freeCash'" src` then shows only `freeCashNote`.

- [ ] **Step 2: Know the width.** The phone's third has a 78 px label budget (`locales.test.ts`, "stat tile labels"). Measured with `src/i18n/caption-width.ts`: cs "Volné prostředky" 91 px, nb "Ledige kontanter" 89, pl "Wolna gotówka" 82, ja "自由に使える現金" 88; en, de, es, it, sv, zh fit. The key lives in `dashboard`, so the test does not measure it; in those four languages the tile's label wraps between words onto a second line, which `StatRow` already lays out (subgrid rows, `text-wrap: balance`, the row's values move together). This is the spec's term by the owner's decision; Task 8 checks it at 320 and 360 pt. Add to README §13 Stat row: "One exception to the one-line label: Přehled's "Volné prostředky" (the desktop's term, owner decision of 6 December) wraps onto two lines where a third is too narrow (cs, nb, pl, ja)."

- [ ] **Step 3: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/mobile/pages/Overview.tsx src/i18n/locales/*/mobile.json docs/design-system/README.md
git commit -m "fix(mobile): \"Volné prostředky\" as on the desktop

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 7: The watchlist on a non-trading day (A5b)

The cause was not known when the spec was written. Reading the code found one for certain and one to confirm:

- **Sample profile (certain).** `seed_quotes` (`src-tauri/src/services/demo/invest.rs:322-361`) stores `close = price(ticker, today)` and `previous = price(ticker, trading_day(ticker, today - DAY))`. On a Saturday or Sunday `price(today)` is Friday's close (`Decoded::value` maps a weekend to Friday) and `trading_day(today - DAY)` is Friday too, so both are Friday's close: 0,00 % on every row, as the audit (D8) saw on Sunday 6 December.
- **Own profile (to confirm).** `update_stock_prices` fetches a 1-day 5-minute window (`price_api.rs:551-590`) and `read_chart_quote` (`:71-97`) takes `meta.previousClose`, else `meta.chartPreviousClose`; `store_stock_quote` (`:325-370`) stores it. Whether Yahoo's `previousClose` for a weekend 1-day window is Thursday's close (correct) or Friday's (0 %) has to be seen in a real response.
- **The date.** Nothing tells the UI which session a price comes from: `stock_data.price_date` is written as the fetch time and read nowhere. It becomes the market's own time (`regularMarketTime`), and the wire carries it as `priceDate`.

**Files:**
- Modify: `src-tauri/src/services/demo/invest.rs` (`seed_quotes`, new `#[cfg(test)] mod tests`)
- Modify: `src-tauri/src/services/price_api.rs` (`ChartQuote`, `read_chart_quote`, `store_stock_quote`, tests near 2262-2300 and 2468-2530)
- Modify: `src-tauri/src/models/stock_monitor.rs`, `src-tauri/src/services/stock_monitor.rs` (list and detail queries, test)
- Modify: `shared/schema.ts` (`WatchedStockRow`, `StockMonitorDetail`), `shared/generated-types.ts` (regenerated)
- Modify: `src/utils/stock-monitor.ts`, `src/utils/stock-monitor.test.ts`
- Modify: `src/pages/StockMonitor.tsx:310-335,392-430`, `src/pages/StockMonitorDetail.tsx:355-360`, `src/mobile/components/wealth/WatchedRow.tsx:35-62`, `src/mobile/pages/WatchDetail.tsx:243-255`
- Modify: `src/i18n/locales/*/stockMonitor.json`

**Interfaces:**
- Produces (Rust): `ChartQuote.market_time: Option<i64>`; `WatchedStockRow.price_date: Option<i64>` and `StockMonitorDetail.price_date: Option<i64>`, both `#[serde(rename = "priceDate")]`.
- Produces (TS): `priceDate: number | null` on `WatchedStockRow` and `StockMonitorDetail`; `sessionDayBeforeToday(priceDate: number | null | undefined, now?: Date): number | null`; `SESSION_DAY_FORMAT: Intl.DateTimeFormatOptions`.

- [ ] **Step 1: Confirm the own-profile path** (read-only). On a Saturday or Sunday (or a US market holiday) run `curl -s "https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=1d&interval=5m" -H "User-Agent: Mozilla/5.0" | python3 -c "import json,sys; m=json.load(sys.stdin)['chart']['result'][0]['meta']; print({k: m.get(k) for k in ('regularMarketPrice','previousClose','chartPreviousClose','regularMarketTime')})"`. Write the four values into the task's review note. **Case A** — `previousClose` (or, without it, `chartPreviousClose`) differs from `regularMarketPrice` and is the session before: the backend is right; only the sample profile and the missing date were wrong; skip Step 6. **Case B** — `previousClose` equals `regularMarketPrice` while `chartPreviousClose` is the session before: do Step 6. On a weekday the check cannot be made; then do Step 6 anyway (it is harmless in case A) and say so in the review note.

- [ ] **Step 2: Failing demo test.** At the bottom of `invest.rs`:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;
    use rusqlite::Connection;

    fn quotes_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch(
            r#"
            CREATE TABLE stock_data (
                id TEXT PRIMARY KEY, ticker TEXT NOT NULL UNIQUE, original_price TEXT NOT NULL,
                currency TEXT NOT NULL, price_date INTEGER NOT NULL, fetched_at INTEGER NOT NULL,
                short_name TEXT, long_name TEXT, sector TEXT, industry TEXT,
                fifty_two_week_high TEXT, fifty_two_week_low TEXT, exchange TEXT, quote_type TEXT,
                metadata_fetched_at INTEGER, previous_close TEXT, quote_currency TEXT,
                splits_checked_at INTEGER
            );
            "#,
        )
        .expect("schema");
        conn
    }

    fn noon(y: i32, m: u32, d: u32) -> i64 {
        clock::day_of(NaiveDate::from_ymd_opt(y, m, d).expect("a date")) + 12 * 3_600
    }

    fn msft(conn: &Connection) -> (String, String, i64) {
        conn.query_row(
            "SELECT original_price, previous_close, price_date FROM stock_data WHERE ticker = 'MSFT'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("the MSFT quote")
    }

    #[test]
    fn a_weekend_quote_carries_fridays_move_dated_friday() {
        let conn = quotes_db();
        let sunday = noon(2026, 11, 15);
        seed_quotes(&conn, sunday).expect("seeded");
        let friday = clock::day_of(NaiveDate::from_ymd_opt(2026, 11, 13).expect("a date"));
        let session = trading_day("MSFT", clock::today(sunday));
        assert_eq!(session, friday);
        let before = trading_day("MSFT", session - DAY);
        let (close, previous, price_date) = msft(&conn);
        assert_eq!(close, format!("{:.2}", price("MSFT", session).expect("price").0));
        assert_eq!(previous, format!("{:.2}", price("MSFT", before).expect("price").0));
        assert_ne!(close, previous, "a weekend must not read 0,00 %");
        assert_eq!(price_date, friday);
    }

    #[test]
    fn a_weekday_quote_is_dated_now() {
        let conn = quotes_db();
        let wednesday = noon(2026, 11, 18);
        seed_quotes(&conn, wednesday).expect("seeded");
        assert_eq!(msft(&conn).2, wednesday);
    }
}
```

Run: `cd src-tauri && cargo test --lib services::demo::invest` — expect FAIL (`previous` equals `close`; `price_date` is `now`). (If MSFT's real closes of 12 and 13 November 2026 happen to match to the cent, use `NVDA` in both tests.)

- [ ] **Step 3: Fix `seed_quotes`.** Inside the loop:

```rust
        // The last session on or before today (Friday on a weekend) and the one before it: a
        // weekend shows Friday's move, dated Friday, never 0,00 % (spec A5)
        let session = trading_day(ticker, today);
        let (close, currency) = price(ticker, session)?;
        let (previous, _) = price(ticker, trading_day(ticker, session - DAY))?;
        let price_date = if session < today { session } else { now };
```

In the `INSERT`, `price_date` takes a new `?15` (`VALUES (?1, ?2, ?3, ?4, ?15, ?5, ?6, …)`; `fetched_at`, `metadata_fetched_at` and `splits_checked_at` stay `?5`) and `price_date` is appended to `params!`. The 52-week loop is unchanged. Run the module's tests: PASS.

- [ ] **Step 4: Failing market-time tests** in `price_api.rs` tests. Add `market_time: None` to the `ChartQuote` literal at ~2272 and to the `quote(…)` helper; then:

```rust
    #[test]
    fn the_time_of_the_market_price_is_read() {
        let response = chart(
            Some("USD"),
            &[100.0],
            &[],
            json!({ "regularMarketPrice": 101.0, "regularMarketTime": 1_789_950_000 }),
        );
        assert_eq!(read_chart_quote(&response).expect("a quote").market_time, Some(1_789_950_000));
    }

    fn dates(conn: &rusqlite::Connection, ticker: &str) -> (i64, i64) {
        conn.query_row(
            "SELECT price_date, fetched_at FROM stock_data WHERE ticker = ?1",
            [ticker],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .expect("a stored quote")
    }

    #[test]
    fn the_price_is_dated_by_the_market_and_the_fetch_by_now() {
        let conn = quotes_db();
        store(&conn, "AAPL", &quote(101.0, Some(100.0), Some("USD")));
        assert_eq!(dates(&conn, "AAPL"), (1_790_000_000, 1_790_000_000));
        let mut timed = quote(102.0, Some(101.0), Some("USD"));
        timed.market_time = Some(1_789_950_000);
        store(&conn, "AAPL", &timed);
        assert_eq!(dates(&conn, "AAPL"), (1_789_950_000, 1_790_000_000));
    }

    #[test]
    fn a_market_time_ahead_of_the_clock_is_held_at_now() {
        let conn = quotes_db();
        let mut early = quote(101.0, Some(100.0), Some("USD"));
        early.market_time = Some(1_790_000_600);
        store(&conn, "AAPL", &early);
        assert_eq!(dates(&conn, "AAPL"), (1_790_000_000, 1_790_000_000));
    }
```

Run: `cargo test --lib services::price_api` — expect FAIL to compile (`market_time` unknown).

- [ ] **Step 5: Implement.** `ChartQuote` gains `/// When the market set the price (Yahoo's regularMarketTime, unix seconds); None when the response names none.` `market_time: Option<i64>,`. In `read_chart_quote`: `let market_time = meta.as_ref().and_then(|m| m.regular_market_time).map(i64::from).filter(|&t| t > 0);` and the field in the returned struct. In `store_stock_quote`: `let price_date = quote.market_time.map_or(now, |t| t.min(now));`, the insert's `VALUES (?1, ?2, ?3, ?4, ?9, ?5, ?6, ?7)`, the update's `price_date = ?9, fetched_at = ?5`, and `price_date` appended to `params!` as `?9`. Update the doc comment of `store_stock_quote` ("`price_date` is the market's time of the price, `fetched_at` the fetch"). `grep -n "ChartQuote {" src-tauri/src` must show only `read_chart_quote` and the tests. Run: PASS.

- [ ] **Step 6 (case B, or no weekend at hand): prefer the chart's close when the metadata repeats the price.** Failing test:

```rust
    #[test]
    fn a_previous_close_equal_to_the_price_gives_way_to_the_chart_one() {
        let response = chart(
            Some("USD"),
            &[100.0],
            &[],
            json!({ "regularMarketPrice": 100.0, "previousClose": 100.0, "chartPreviousClose": 98.0 }),
        );
        assert_eq!(read_chart_quote(&response).expect("a quote").previous_close, Some(98.0));
    }
```

Then in `read_chart_quote`:

```rust
    // Yesterday's close for the day-change calc (spec D4). A metadata close equal to the price
    // itself (seen on a non-trading day) would read 0 %: the chart's close before the window wins
    let stated = meta.as_ref().and_then(|m| m.previous_close).filter(|&p| p > 0.0);
    let chart_close = meta.as_ref().and_then(|m| m.chart_previous_close).filter(|&p| p > 0.0);
    let previous_close = match (stated, chart_close) {
        (Some(p), Some(c)) if p == price && c != price => Some(c),
        (Some(p), _) => Some(p),
        (None, c) => c,
    };
```

`the_previous_close_of_the_metadata_wins_over_the_chart_one` must still pass. Run `cargo test --lib services::price_api`: PASS.

- [ ] **Step 7: Carry the date on the wire.** `models/stock_monitor.rs`: both structs get

```rust
    /// When the market set `current_price` (unix seconds); the fetch time for a quote stored
    /// before 1.6; None without a cached quote.
    #[serde(rename = "priceDate")]
    pub price_date: Option<i64>,
```

`list_watched_stocks`: add `sd.price_date` after `w.created_at` (index 16) and `price_date: r.get(16)?`. `get_stock_monitor_detail`: `price_date` appended to the `SELECT` and to `DataTuple` (`Option<i64>, // price_date`, index 12), the `unwrap_or` tuple gets a thirteenth `None`, the struct `price_date: d.12`. Failing-then-passing test in `stock_monitor.rs` tests:

```rust
    #[test]
    fn list_and_detail_carry_the_price_date() {
        let conn = setup_test_db();
        follow(&conn, "AAPL");
        conn.execute(
            "INSERT INTO stock_data (id, ticker, original_price, currency, price_date, fetched_at)
             VALUES ('sd1', 'AAPL', '230.10', 'USD', 1789950000, 1790000000)",
            [],
        )
        .expect("quote");
        let rows = list_watched_stocks(&conn).expect("list");
        assert_eq!(rows[0].price_date, Some(1_789_950_000));
        let detail = get_stock_monitor_detail(&conn, "AAPL").expect("detail");
        assert_eq!(detail.price_date, Some(1_789_950_000));
    }
```

Run `cargo test --lib services::stock_monitor` (write the test first, see it fail to compile, then implement). Regenerate the drift detector: `cd src-tauri && cargo test generate_bindings -- --ignored` (both types are already registered in `bindings.rs`). Mirror into `shared/schema.ts` after `priceFetchedAt` in both interfaces: `/** When the market set the price (unix seconds); the fetch time for a quote stored before 1.6. */ priceDate: number | null;`.

- [ ] **Step 8: Failing TS test** in `src/utils/stock-monitor.test.ts`:

```ts
describe('sessionDayBeforeToday', () => {
  const sunday = new Date(Date.UTC(2026, 11, 6, 10));

  it('is the UTC day of a price from an earlier session', () => {
    expect(sessionDayBeforeToday(Date.UTC(2026, 11, 4, 21) / 1000, sunday)).toBe(
      Date.UTC(2026, 11, 4) / 1000
    );
  });

  it('is null for a price set today', () => {
    expect(sessionDayBeforeToday(Date.UTC(2026, 11, 6, 9) / 1000, sunday)).toBeNull();
  });

  it('is null without a usable time', () => {
    expect(sessionDayBeforeToday(null, sunday)).toBeNull();
    expect(sessionDayBeforeToday(undefined, sunday)).toBeNull();
    expect(sessionDayBeforeToday(0, sunday)).toBeNull();
    expect(sessionDayBeforeToday(Number.NaN, sunday)).toBeNull();
  });
});
```

Run `npx vitest run src/utils/stock-monitor.test.ts`: FAIL. Implement in `src/utils/stock-monitor.ts`:

```ts
const DAY = 86_400;

/** How a session's day is written beside its move: "pá 4. 12.", "Fri, 12/4". */
export const SESSION_DAY_FORMAT: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'numeric',
};

/**
 * The UTC day (midnight, unix seconds) of the session a price comes from when that is before
 * today: the day change is then that session's move and is labelled with its date (spec A5).
 * `null` for a price set today or without a usable time.
 */
export function sessionDayBeforeToday(
  priceDate: number | null | undefined,
  now: Date = new Date()
): number | null {
  if (priceDate == null || !Number.isFinite(priceDate) || priceDate <= 0) return null;
  const day = Math.floor(priceDate / DAY) * DAY;
  const today = Math.floor(now.getTime() / 1000 / DAY) * DAY;
  return day < today ? day : null;
}
```

Run: PASS.

- [ ] **Step 9: Show the date.** With `const sessionDay = sessionDayBeforeToday(row.priceDate)` (per row) and `fmt.day(sessionDay, SESSION_DAY_FORMAT)`:
  - Desktop `StockMonitor.tsx` table: the `<small>` under the change badge reads `{abs}` today and `{abs} · {day}` for an earlier session. Column header: string change only (`table.changeToday`). The "Dnes nejvíc" `Stat`: `label={bestDay === null ? t('stats.topToday') : t('stats.topOn', { day: fmt.day(bestDay, SESSION_DAY_FORMAT) })}` with `const bestDay = best ? sessionDayBeforeToday(best.row.priceDate) : null;`.
  - Desktop `StockMonitorDetail.tsx` kv: label `t('detail.kv.changeToday')` today, else `t('detail.kv.changeOn', { day })` from `detail.priceDate`.
  - Phone `WatchedRow.tsx`: `trail={day === null ? t('wealth.stocks.dayChange') : fmt.day(day, SESSION_DAY_FORMAT)}` (rename the local change variable to `move` so `day` is the session).
  - Phone `WatchDetail.tsx`: the first stat's `label` is `t('stat.today')` today, else `fmt.day(sessionDay, SESSION_DAY_FORMAT)` (a date, about 50 px: inside the 78 px third).

- [ ] **Step 10: Strings** (`stockMonitor` namespace):

| Key | cs | en |
|---|---|---|
| `table.changeToday` (changed) | Denní změna | Day change |
| `stats.topOn` | Nejvíc {{day}} | Most on {{day}} |
| `detail.kv.changeOn` | Změna {{day}} | Change on {{day}} |

- [ ] **Step 11: Gates and commit.** `npm run lint && npm run typecheck && npm run format:check && npm test`; `cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test --lib services::demo::invest && cargo test --lib services::price_api && cargo test --lib services::stock_monitor`. Then:

```bash
git add src-tauri/src/services/demo/invest.rs src-tauri/src/services/price_api.rs \
  src-tauri/src/models/stock_monitor.rs src-tauri/src/services/stock_monitor.rs \
  shared/schema.ts shared/generated-types.ts src/utils/stock-monitor.ts src/utils/stock-monitor.test.ts \
  src/pages/StockMonitor.tsx src/pages/StockMonitorDetail.tsx \
  src/mobile/components/wealth/WatchedRow.tsx src/mobile/pages/WatchDetail.tsx \
  src/i18n/locales/*/stockMonitor.json
git commit -m "fix(watchlist): show the last session's move with its date on a non-trading day

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 8: Live check and docs

**Files:**
- Modify: `CHANGELOG.md` (`## [Unreleased]`)
- Modify: `docs/design-system/README.md`, `tokens.css`, `src/index.css` only if the check tunes the fill alphas (Task 4 Step 1)

- [ ] **Step 1: Full Rust suite in the background.** `cd src-tauri && cargo test > /private/tmp/claude-a-cargo-test.log 2>&1` (background, about 30 minutes); read the log's summary when it ends. Never pipe it through `head`.

- [ ] **Step 2: Desktop, sample profile, light then dark** (`npm run tauri dev` on port 1421 per the worktree demo recipe; the page greets Alex before anything is typed). Clear `moony-chart-range.*` and `moony-sidebar-groups` from `localStorage` first (devtools) so the defaults show.
  1. The sidebar reads Přehled, Projekce (no title); Peníze: Bankovní účty, Cashflow, Výdajové plány, Plánování cashflow; Akcie a ETF: Portfolio, Analýza, Transakce, Sledované; Další investice: Krypto, Dluhopisy, Nemovitosti, Ostatní aktiva; Závazky a pojištění: Úvěry, Pojištění; Kalkulačky collapsed. Open each stock item: the heading says Akcie / Analýza akcií / Akciové transakce / Sledování akcií; the breadcrumb says "Akcie a ETF / akcie" etc.; Projekce's breadcrumb is "Projekce"; Akciové transakce's eyebrow is "Akcie a ETF". Settings → Menu visibility: switch Akcie off — the whole "Akcie a ETF" group disappears; switch it back. Open and close Kalkulačky, reload: the state holds.
  2. Overview opens on **Rok** without touching the switch; pick 3 měsíce, go to Cashflow and back, restart the app: still 3 měsíce. Pick Rok again.
  3. No chart fades: Overview, a bank account's balance, a position, a loan show an even tint under the line; Projekce's band and the analysis drawdown look as before.
  4. Allocation ring on Overview: the folded slice (if the sample has five or more classes) reads "Krypto a dluhopisy" or the class name, never "Ostatní" beside "Ostatní aktiva".
  5. Cashflow opens on the newest month with data. If it is the running month: the well note with the sentence and "Poslední celý měsíc"; the stats "Příjmy zatím", "Výdaje zatím", "Úspora zatím" with "za N dní z M"; no "míra úspor". The link opens the newest finished month: plain labels and the savings rate. Switch to Čtvrtletí on the running quarter: "zatím" labels, no link.
  6. Sledování akcií on a weekend (or with the system date set to a Saturday before creating the sample): no 0,00 % rows; the small line under each change ends in "pá 4. 12."-style dates; the stat reads "Nejvíc pá …"; the detail's kv reads "Změna pá …". On a weekday after the market opened: "Dnes nejvíc" and no dates.
- [ ] **Step 3: Desktop, fresh profile** (a new profile in the worktree's demo home, light and dark): the sidebar as above; Overview opens on Rok with the chart drawing what exists; Cashflow with no transactions shows today's empty state; the watchlist after following one ticker and a price refresh shows today or the session's date.
- [ ] **Step 4: Phone shell** (the browser-pane phone recipe, `TAURI_ENV_PLATFORM=ios`, at 320, 360 and 390 pt; cs, en, de, ja per `docs/standards/testing.md`): Přehled, Majetek, Finance (once a cash history exists), Akcie, Krypto and Ostatní aktiva open on Rok, keep a changed pick after a reload of the shell; Přehled's third tile reads "Volné prostředky" (two lines at 320/360 in cs and ja, values on one baseline, nothing cut); the ring's folded slice is named by its classes; Cashflow's sub-tabs read "Přehled | Výdajové plány", the running month shows the sentence, "Úspora zatím" with "za N dní z M", "Příjmy zatím", "Výdaje zatím", and the arrow back to the previous month shows the savings rate; Sledované rows show the session date on a weekend; the watch detail's first stat is the date. Light and dark.
- [ ] **Step 5: Docs.** `CHANGELOG.md` under `## [Unreleased]`, `### Changed`: "**Menu.** Projection sits right under Overview; stocks have their own group "Stocks & ETFs" with short labels; Cashflow planning moved to Money; the calculators have their own collapsed group." "**Charts open on a year** and remember the last range you picked on each screen of this device (desktop Overview; phone Overview, Assets, Finance, Stocks, Crypto, Other assets)." "**Cashflow's running month** shows its figures "so far" with the days elapsed and no savings rate until it ends; the desktop links to the last full month. On the phone the sub-tab is now "Overview"." "**Charts** have an even, light fill under the line instead of a fading gradient." `### Fixed`: "**Allocation:** the folded slice is named by what it holds instead of "Other" next to "Other assets"." "**Watchlist on a weekend** shows the last trading day's move with its date instead of 0.00 % (also in the sample profile)." "**Phone:** "Free cash" uses the desktop's term." Confirm README §5, §8 and §13 changes from Tasks 1–6 are in. No ADR (no new architectural rule); no in-app Help page names the menu.
- [ ] **Step 6: Commit** (after the gates; add `src/index.css docs/design-system/tokens.css docs/design-system/README.md` only when the check tuned the fill alphas)

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add CHANGELOG.md
git commit -m "docs: first-impression package A in the changelog

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Self-review

- A1 → Task 1 (tree, groups, short menu labels, hidden-group rule, Kalkulačky collapsed, old Tools state ignored, routes unchanged). A2 → Task 2 (default 1Y, per-screen per-device memory, all six screens, details keep 30 days). A3 → Task 3 (both platforms; labels, "za N dní z M", no savings rate, shared sentence, "Poslední celý měsíc", quarter and year, phone sub-tab "Přehled"; opening on the newest month is unchanged, already implemented). A4 → Task 4 (both components, tokens light/dark, design system in the same commit; band and drawdown unchanged). A5 → Tasks 5, 6, 7. Acceptance → Task 8.
- Left out, with reason: the desktop list-page trend cards (`PortfolioTrendCard`) already open on a year; the spec does not ask them to remember, so they do not. The audit's sidebar scroll shift (D8) is not in package A's spec bullets; Task 8 only observes it with the longer visible menu.
