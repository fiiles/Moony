# First impression B, first day: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new profile's first day leads somewhere: the "Začínáme" checklist names outcomes and each step opens its task (the import over the account, the add-investment dialog, the limit dialog on the category with the highest spend, sync or a backup); empty Stocks and Bank accounts pages show a faded picture of what they become; the Overview chart without history says how to fill in the past; a first limit is prefilled from the person's average.

**Architecture:** The step list stays one pure function (`src/utils/getting-started.ts`), shaped so package D adds the "Účty a cashflow" rule in one place (`tracksMoney`). Desktop steps open their dialog by navigating to the page that owns it with a query the page reads once (`?import=1`, `?add=account&then=import`, `?add=investment`, `?limit=top`); phone steps open their sheet in place on Přehled. The limit prefill, the "highest spend" pick and the folded period are pure functions in `src/utils/limit-prefill.ts`, shared by the desktop dialog and the phone sheet. A new sibling of `EmptyState`, `PreviewEmptyState`, draws the faded preview. No Rust change, no wire-contract change, no migration.

**Tech Stack:** React 19 + TypeScript, TanStack Query, wouter, react-hook-form + zod, react-i18next (ten locales), Vitest; Tauri 2 (unchanged).

**Spec:** `docs/specs/2026-12-06-first-impression-design.md`, package **B** (B1–B4). Prototype scenes: desktop `docs/specs/2026-12-06-first-impression-desktop-prototype.html` scene 3 "První den" (`#pg-home0`), scene 6 (the `#m-budget` limit dialog only), scene 8 (the empty Stocks page only, `renderStocks()` without `V.added`); phone `docs/specs/2026-12-06-first-impression-mobile-prototype.html` scene 3 "Vlastní profil – Přehled" (`ownScreen()`, `checklistNew()`). The spec wins where they disagree.

## Global Constraints

- Rules 1–10 of `AGENTS.md`. `invoke()` only in `src/lib/tauri-api.ts` (this plan adds no command). Every write goes through an existing mutation hook; mutations keep rule 7 (`refreshMoneyFlows` / `useRefreshAfterStockTransaction` already do it).
- Rule 8: every new or changed string lands in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`) in the same task; plural keys get each language's forms (`docs/standards/i18n.md` §2); `src/i18n/locales.test.ts` passes; a removed key is deleted from all ten files. The `cs` and `en` texts below are exact; the other eight are natural translations in the tone of their file, following `docs/standards/i18n-glossary.md`.
- Rule 9: `docs/DEPRECATED.md` checked; nothing here copies a listed pattern. Rule 10: sample amounts in previews are defined in EUR and shown in the main currency only through `useCurrency().convert` (never 1:1); a missing rate shows "—".
- Frontend tests cover pure functions only (`docs/standards/testing.md`); components and hooks are not tested. Vitest runs in `node`.
- Phone UI follows `docs/design-system/README.md` §13 (`text-m-*` roles, 44 pt hit areas); a phone screen never imports `EmptyState` directly (`src/mobile/type-roles.test.ts`).
- One writer in the worktree `/Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression` (branch `feat/first-impression`) at a time. Commits with explicit paths, never `--no-verify`, never push, never touch `main`.
- Gates before every commit: `npm run lint && npm run typecheck && npm run format:check && npm test`. No Rust changes are planned; if one turns out to be needed, stop and report instead of making it.
- Commit messages: Conventional Commits, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` (after a blank line).

## File map

| File | Change |
|---|---|
| `src/utils/getting-started.ts` (+ test) | `tracksMoney`; spec's optional flags; `ImportTarget`, `importTarget`, `importStatementHref`, `addInvestmentHref`, `ADD_ACCOUNT_THEN_IMPORT_HREF`, `SET_LIMIT_HREF`, `readChecklistQuery`; later `href` and `offerBackupLink` removed |
| `src/mobile/lib/getting-started.ts` (+ test) | `addAccountThenImportPath`; later `phoneHref` removed |
| `src/lib/queryClient.ts` | every successful mutation also refreshes `["onboarding-progress"]` |
| `src/utils/limit-prefill.ts` (+ test) | new: `LimitAverage`, `averagesByCategory`, `averageWindow` (moved from the phone lib), `limitStep`, `prefillLimitAmount`, `topSpendCategory`, `periodStartsFolded` |
| `src/mobile/lib/budget-limit.ts` (+ test), `src/mobile/lib/budget-rows.ts`, `src/mobile/hooks/use-budget-limit-sheet.ts` | import the moved averages from `@/utils/limit-prefill` |
| `src/components/budgeting/BudgetGoalDialog.tsx` | shared averages, prefill for a new limit, prefill hint, "Upřesnit období" fold, `preselectTopSpend`, `onSaved` |
| `src/pages/Cashflow.tsx` | reads `?limit=top`: opens a new limit on the top category, after saving shows the current month |
| `src/mobile/sheets/BudgetLimitSheet.tsx` | prefill for a new limit, prefill hint, fold |
| `src/hooks/use-save-backup.ts` | new: the desktop backup save (moved out of `DataSection`) |
| `src/components/settings/DataSection.tsx` | uses `useSaveBackup` |
| `src/components/dashboard/GettingStartedCard.tsx` | one row per step with its action buttons; protect step with two buttons |
| `src/pages/Dashboard.tsx` | empty state's buttons open the tasks; no-history note instead of the one-dot chart |
| `src/components/dashboard/NoHistoryNote.tsx` | new: the no-history sentence with the import button |
| `src/pages/BankAccounts.tsx` | reads `?add=account&then=import`; preview empty state with two actions |
| `src/pages/Stocks.tsx`, `src/pages/Crypto.tsx` | read `?add=investment`; Stocks gets the preview empty state |
| `src/components/common/PreviewEmptyState.tsx` | new: the shared empty state with a faded picture of the filled page |
| `src/utils/empty-previews.ts` (+ test) | new: sample rows (EUR) and `sampleAmount` |
| `src/components/stocks/StocksEmptyPreview.tsx`, `src/components/bank-accounts/AccountsEmptyPreview.tsx` | new: the two pictures |
| `src/mobile/components/GettingStartedCard.tsx` | steps open their sheet in place; protect block with the two buttons |
| `src/mobile/pages/Overview.tsx` | the card is the first block (after the demo card) |
| `src/mobile/pages/Finance.tsx` | `?add=account&then=import` opens the import over the new account |
| `src/mobile/lib/import-flow.ts` | `ImportSource` gains `'checklist'` |
| `src/mobile/pages/first-run/BackupStep.tsx` | protect wording, "Uložit zálohu" as a full button |
| `src/mobile/pages/settings/BackupSection.tsx` | protect wording in the offer-sync lead |
| `src/mobile/lib/platform-copy.ts` | Android sibling for `protect.alone.text`; `firstRun.protectLead` gone |
| `src/i18n/locales/*/{dashboard,settings,budgeting,mobile,stocks,bank_accounts}.json` | keys listed per task, ten locales |
| `docs/standards/typescript-frontend.md`, `docs/design-system/README.md`, `docs/architecture/overview.md`, `CHANGELOG.md` | docs |

## Dependencies

- **A** (built before B) edits `src/pages/Dashboard.tsx`, `src/mobile/pages/Overview.tsx` (ranges, labels) and `src/pages/Cashflow.tsx` (running month). B's edits there are limited to: the checklist card's placement, the empty state's button targets and the no-history branch of the hero (Dashboard); the card's position (phone Overview); the `?limit=top` reader and two dialog props (Cashflow). Rebase on A's versions, do not re-apply A's lines.
- **C** (built after B) owns everything inside the import dialog and sheet. B only opens them (`/bank-accounts/:id?import=1` on desktop, `useImportSheet().openImport` on the phone) and adds one value, `'checklist'`, to `ImportSource` in `src/mobile/lib/import-flow.ts`; C keeps it. B's no-history sentence ("import a statement with a balance column") describes C4's "Dokreslit i zůstatek za celé období výpisu": B and C must reach a release together, or the owner drops the first half of `dashboard:noHistory.text` until C ships.
- **D** (built after B) adds `bankAccounts` to `MenuPreferences`. D changes the body of `tracksMoney` in `src/utils/getting-started.ts` to `return shown(prefs, 'bankAccounts');` and adds one test case; that hides the import and budget steps, the Overview's no-history import button and the empty Overview's account and budget buttons at once. D's wizard ends on the Overview with the checklist's import as its next step, and its "item's dialog open" fallback can use the hrefs B produces (`importStatementHref`, `addInvestmentHref`, `SET_LIMIT_HREF`, `ADD_ACCOUNT_THEN_IMPORT_HREF`). D reorders the phone wizard; B only changes the backup step's wording and buttons (Task 6).
- **E** owns the inside of `AddInvestmentModal`. B opens it unchanged (desktop via `/stocks?add=investment`, phone in place).
- **G** owns the phone sample card (`DemoCard`), which stays first on Přehled in the demo; B's card is never shown in the demo, so the two never stack.
- Nothing here needs F, H or I.

---

### Task 1: Checklist rules and deep links

**Files:**
- Modify: `src/utils/getting-started.ts`, `src/utils/getting-started.test.ts`
- Modify: `src/mobile/lib/getting-started.ts`, `src/mobile/lib/getting-started.test.ts`
- Modify: `src/lib/queryClient.ts`, `docs/standards/typescript-frontend.md` (§3 "Milestones refresh")

**Interfaces:**
- Produces (all in `@/utils/getting-started`):
  - `tracksMoney(prefs: MenuPreferences | undefined): boolean`
  - `type ImportTarget = { kind: 'addAccount' } | { kind: 'account'; accountId: string } | { kind: 'pick' }`
  - `importTarget(accountIds: readonly string[]): ImportTarget`
  - `importStatementHref(target: ImportTarget): string`
  - `addInvestmentHref(prefs: MenuPreferences | undefined): string | null`
  - `ADD_ACCOUNT_THEN_IMPORT_HREF = '/bank-accounts?add=account&then=import'`, `SET_LIMIT_HREF = '/reports/cashflow?limit=top'`
  - `interface ChecklistQuery { add: 'account' | 'investment' | null; thenImport: boolean; topLimit: boolean }`, `readChecklistQuery(search: string): ChecklistQuery`
  - `@/mobile/lib/getting-started`: `addAccountThenImportPath` (`/finance?add=account&then=import`)
- `GettingStartedItem` keeps `href` in this task (both cards still read it); Task 6 removes it.

- [ ] **Step 1: Write the failing tests.** In `src/utils/getting-started.test.ts` change the first test's expectation to the spec's flags (only the budget is optional):

```ts
    expect(items.map((i) => [i.key, i.optional])).toEqual([
      ['importStatement', false],
      ['addInvestment', false],
      ['setBudget', true],
      ['makeBackup', false],
    ]);
```

and append:

```ts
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
  it('opens the import over the account, after a new account, or on the list', () => {
    expect(importStatementHref({ kind: 'account', accountId: 'acc_1' })).toBe(
      '/bank-accounts/acc_1?import=1'
    );
    expect(importStatementHref({ kind: 'addAccount' })).toBe(ADD_ACCOUNT_THEN_IMPORT_HREF);
    expect(importStatementHref({ kind: 'pick' })).toBe('/bank-accounts');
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
    });
    expect(query('/stocks?add=investment')).toEqual({
      add: 'investment',
      thenImport: false,
      topLimit: false,
    });
    expect(query(SET_LIMIT_HREF)).toEqual({ add: null, thenImport: false, topLimit: true });
  });
  it('ignores anything else, with or without the question mark', () => {
    expect(readChecklistQuery('')).toEqual({ add: null, thenImport: false, topLimit: false });
    expect(readChecklistQuery('add=loan&then=import')).toEqual({
      add: null,
      thenImport: false,
      topLimit: false,
    });
    expect(readChecklistQuery('then=import').thenImport).toBe(false);
  });
});

describe('tracksMoney', () => {
  it('is on for every profile until the bankAccounts preference exists (package D)', () => {
    expect(tracksMoney(undefined)).toBe(true);
    expect(tracksMoney(prefs())).toBe(true);
  });
});
```

Extend the import line to `import { ADD_ACCOUNT_THEN_IMPORT_HREF, SET_LIMIT_HREF, addInvestmentHref, gettingStartedItems, importStatementHref, importTarget, offerBackupLink, readChecklistQuery, tracksMoney } from './getting-started';`.

In `src/mobile/lib/getting-started.test.ts` append:

```ts
describe('addAccountThenImportPath', () => {
  it('opens the account form on Finance and the import after it', () => {
    const search = addAccountThenImportPath.slice(addAccountThenImportPath.indexOf('?'));
    expect(addAccountThenImportPath.startsWith('/finance?')).toBe(true);
    expect(opensAddAccount(search)).toBe(true);
    expect(readChecklistQuery(search).thenImport).toBe(true);
  });
});
```

(import `addAccountThenImportPath` from `./getting-started`, `readChecklistQuery` from `@/utils/getting-started`).

- [ ] **Step 2: Run; expect failures.** `npx vitest run src/utils/getting-started.test.ts src/mobile/lib/getting-started.test.ts` → FAIL: missing exports, and `['addInvestment', true]` received.

- [ ] **Step 3: Implement** in `src/utils/getting-started.ts` (update the file's doc comment: "Only the budget step is optional (spec 2026-12-06 B1)"):

```ts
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
  | { kind: 'addAccount' }
  | { kind: 'account'; accountId: string }
  | { kind: 'pick' };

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
```

In `gettingStartedItems`: compute `const money = tracksMoney(prefs);`, push `importStatement` only when `money`, set `addInvestment`'s `optional: false`, push `setBudget` only when `money` (order unchanged: import, investment, budget, protect/backup).

In `src/mobile/lib/getting-started.ts` add next to `addAccountPath`:

```ts
/** Finance with the add-account form open and, once the account exists, its import (Začínáme). */
export const addAccountThenImportPath = `${routes.finance}?add=account&then=import`;
```

- [ ] **Step 4: Run; expect PASS.** Same command as Step 2.

- [ ] **Step 5: Progress refresh.** In `src/lib/queryClient.ts` extend the cache's `onSuccess` and its comment ("…and the first-day checklist ticks the step it was waiting for"):

```ts
  onSuccess: () => {
    void queryClient.invalidateQueries({ queryKey: ['milestones'] });
    void queryClient.invalidateQueries({ queryKey: ['onboarding-progress'] });
  },
```

In `docs/standards/typescript-frontend.md` §3, "Milestones refresh" bullet: "every successful `useMutation` invalidates `["milestones"]` and `["onboarding-progress"]` …"; writes outside `useMutation` invalidate both themselves.

- [ ] **Step 6: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/getting-started.ts src/utils/getting-started.test.ts src/mobile/lib/getting-started.ts src/mobile/lib/getting-started.test.ts src/lib/queryClient.ts docs/standards/typescript-frontend.md
git commit -m "feat(first-day): checklist targets and deep links, progress refresh after every write"
```

---

### Task 2: Limit prefill rules

**Files:**
- Create: `src/utils/limit-prefill.ts`, `src/utils/limit-prefill.test.ts`
- Modify: `src/mobile/lib/budget-limit.ts`, `src/mobile/lib/budget-limit.test.ts`, `src/mobile/lib/budget-rows.ts`, `src/mobile/hooks/use-budget-limit-sheet.ts`, `src/mobile/sheets/BudgetLimitSheet.tsx` (imports only)

**Interfaces:**
- Produces (`@/utils/limit-prefill`): `interface LimitAverage { average: number; months: number }`; `averagesByCategory(report: BudgetingReport | undefined): ReadonlyMap<string, LimitAverage>` and `averageWindow(now?: Date): { start: number; end: number }` (moved unchanged from `src/mobile/lib/budget-limit.ts`); `limitStep(value: number): number`; `prefillLimitAmount(average: LimitAverage | undefined, averageCurrency: string, limitCurrency: string): number | null`; `topSpendCategory(averages: ReadonlyMap<string, LimitAverage>, candidates: readonly string[]): string | null`; `periodStartsFolded(period: { from: number | null; until: number | null; nowMonth: number }): boolean`.

- [ ] **Step 1: Move the averages.** Cut `LimitAverage`, `averagesByCategory` and `averageWindow` (with their doc comments and the `getUtcPeriodRange` / `BudgetingReport` imports they need) from `src/mobile/lib/budget-limit.ts` into the new `src/utils/limit-prefill.ts`. Cut the `quality`, `category`, `report` helpers and the `describe('averagesByCategory')` and `describe('averageWindow')` blocks from `src/mobile/lib/budget-limit.test.ts` into `src/utils/limit-prefill.test.ts` (no other test in the old file uses the helpers). Point every importer at the new module: `grep -rn "LimitAverage\|averagesByCategory\|averageWindow" src` (today `budget-rows.ts`, `use-budget-limit-sheet.ts`, `BudgetLimitSheet.tsx`). Run `npx vitest run src/utils/limit-prefill.test.ts src/mobile/lib/` → PASS (a pure move).

- [ ] **Step 2: Write the failing tests** in `src/utils/limit-prefill.test.ts`:

```ts
describe('limitStep', () => {
  it('keeps three significant figures', () => {
    expect(limitStep(11_655)).toBe(100);
    expect(limitStep(386.4)).toBe(1);
    expect(limitStep(1_234_567)).toBe(10_000);
  });
  it('never rounds below one whole unit', () => {
    expect(limitStep(8.6)).toBe(1);
    expect(limitStep(0.4)).toBe(1);
  });
});

describe('prefillLimitAmount', () => {
  const avg = (average: number, months = 6) => ({ average, months });

  it('rounds the average to a sensible step for its size', () => {
    expect(prefillLimitAmount(avg(11_655), 'CZK', 'CZK')).toBe(11_700);
    expect(prefillLimitAmount(avg(386.4), 'EUR', 'EUR')).toBe(386);
    expect(prefillLimitAmount(avg(1_234_567), 'HUF', 'HUF')).toBe(1_230_000);
  });

  it('uses an average of fewer finished months the same way', () => {
    expect(prefillLimitAmount(avg(4_980, 2), 'CZK', 'CZK')).toBe(4_980);
  });

  it('leaves the field empty without a usable average', () => {
    expect(prefillLimitAmount(undefined, 'CZK', 'CZK')).toBeNull();
    expect(prefillLimitAmount(avg(0), 'CZK', 'CZK')).toBeNull();
    expect(prefillLimitAmount(avg(500, 0), 'CZK', 'CZK')).toBeNull();
    expect(prefillLimitAmount(avg(0.3), 'EUR', 'EUR')).toBeNull();
  });

  it('never carries an average into another currency', () => {
    expect(prefillLimitAmount(avg(500), 'EUR', 'CZK')).toBeNull();
  });
});

describe('topSpendCategory', () => {
  const averages = new Map([
    ['cat_food', { average: 11_655, months: 6 }],
    ['cat_fun', { average: 2_100, months: 6 }],
    ['cat_rent', { average: 15_000, months: 6 }],
  ]);
  it('picks the free category with the highest average', () => {
    expect(topSpendCategory(averages, ['cat_food', 'cat_fun'])).toBe('cat_food');
  });
  it('keeps the candidates order on a tie and skips categories without spending', () => {
    const tie = new Map([
      ['a', { average: 100, months: 1 }],
      ['b', { average: 100, months: 1 }],
      ['c', { average: 0, months: 1 }],
    ]);
    expect(topSpendCategory(tie, ['b', 'a'])).toBe('b');
    expect(topSpendCategory(tie, ['c'])).toBeNull();
  });
  it('has nothing to pick without averages', () => {
    expect(topSpendCategory(new Map(), ['cat_food'])).toBeNull();
  });
});

describe('periodStartsFolded', () => {
  const now = Date.UTC(2026, 11, 1) / 1000;
  it('folds a limit that starts this month and runs on', () => {
    expect(periodStartsFolded({ from: now, until: null, nowMonth: now })).toBe(true);
  });
  it('shows the period when it says something', () => {
    const november = Date.UTC(2026, 10, 1) / 1000;
    expect(periodStartsFolded({ from: november, until: null, nowMonth: now })).toBe(false);
    expect(periodStartsFolded({ from: now, until: now, nowMonth: now })).toBe(false);
    expect(periodStartsFolded({ from: null, until: null, nowMonth: now })).toBe(false);
  });
});
```

- [ ] **Step 3: Run; expect failures.** `npx vitest run src/utils/limit-prefill.test.ts` → FAIL (`limitStep` … not exported).

- [ ] **Step 4: Implement** in `src/utils/limit-prefill.ts` (module doc: "A new limit's suggested amount, the category it starts on and whether its period starts folded (spec 2026-12-06 B4); shared by the desktop `BudgetGoalDialog` and the phone `BudgetLimitSheet`"):

```ts
/**
 * The step a suggested limit is rounded to: three significant figures (11 655 → 100, 386 → 1,
 * 1 234 567 → 10 000), never below one whole unit. Every currency is rounded by the size of the
 * amount, so a CZK, EUR or HUF limit each reads like a number a person would type.
 */
export function limitStep(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(1, 10 ** (Math.floor(Math.log10(value)) - 2));
}

/**
 * The amount a new limit opens with: the category's average over the finished months observed,
 * rounded by `limitStep`. Null (the field stays empty, as before) without an average, with no
 * finished month, with no spending, when the rounded amount is not above zero, or when the average
 * is in another currency than the limit (never carried over 1:1).
 */
export function prefillLimitAmount(
  average: LimitAverage | undefined,
  averageCurrency: string,
  limitCurrency: string
): number | null {
  if (!average || average.months < 1 || !(average.average > 0)) return null;
  if (averageCurrency !== limitCurrency) return null;
  const step = limitStep(average.average);
  const rounded = Math.round(average.average / step) * step;
  return rounded > 0 ? rounded : null;
}

/** The candidate with the highest average spend (first in `candidates` on a tie); null when none spent anything. */
export function topSpendCategory(
  averages: ReadonlyMap<string, LimitAverage>,
  candidates: readonly string[]
): string | null {
  let best: string | null = null;
  let bestAverage = 0;
  for (const id of candidates) {
    const value = averages.get(id)?.average ?? 0;
    if (value > bestAverage) {
      best = id;
      bestAverage = value;
    }
  }
  return best;
}

/**
 * Whether the limit form opens with its period folded under "Upřesnit období": when it starts this
 * month and has no end, the period says nothing the person needs to read.
 */
export function periodStartsFolded(period: {
  from: number | null;
  until: number | null;
  nowMonth: number;
}): boolean {
  return period.from === period.nowMonth && period.until === null;
}
```

- [ ] **Step 5: Run; expect PASS.** `npx vitest run src/utils/limit-prefill.test.ts src/mobile/lib/`

- [ ] **Step 6: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/limit-prefill.ts src/utils/limit-prefill.test.ts src/mobile/lib/budget-limit.ts src/mobile/lib/budget-limit.test.ts src/mobile/lib/budget-rows.ts src/mobile/hooks/use-budget-limit-sheet.ts src/mobile/sheets/BudgetLimitSheet.tsx
git commit -m "feat(budgets): shared limit prefill rules (rounded average, top category, folded period)"
```

---

### Task 3: Desktop limit dialog (prefill, fold, top category)

**Files:**
- Modify: `src/components/budgeting/BudgetGoalDialog.tsx`
- Modify: `src/pages/Cashflow.tsx`
- Modify: `src/i18n/locales/*/budgeting.json` (ten locales)

**Interfaces:**
- Consumes: `averagesByCategory`, `averageWindow`, `prefillLimitAmount`, `topSpendCategory`, `periodStartsFolded` (Task 2); `readChecklistQuery` (Task 1).
- Produces: `BudgetGoalDialogProps` gains `preselectTopSpend?: boolean` (adding: once the averages load and no category is chosen, choose `topSpendCategory` among `availableCategories`) and `onSaved?: () => void` (called after a successful save, after the dialog closes).

- [ ] **Step 1: Strings** in `budgeting.json`, all ten locales, under `dialog`:

| Key | cs | en |
|---|---|---|
| `dialog.prefilled_one` | `Navrženo podle vašeho průměru {{amount}} za {{count}} celý měsíc.` | `Suggested from your average of {{amount}} over {{count}} full month.` |
| `dialog.prefilled_few` (cs, pl) | `Navrženo podle vašeho průměru {{amount}} za {{count}} celé měsíce.` | — |
| `dialog.prefilled_other` | `Navrženo podle vašeho průměru {{amount}} za {{count}} celých měsíců.` | `Suggested from your average of {{amount}} over {{count}} full months.` |
| `dialog.refinePeriod` | `Upřesnit období` | `Set the period` |

(Plural forms per `docs/standards/i18n.md` §2: `pl` also `_many`; `es`, `it` `_many` = `_other`; `ja`, `zh` `_other` only.)

- [ ] **Step 2: Shared averages in the dialog.** Replace `AVERAGE_MONTHS`, `averageRange` and the inline `averages` map with `const averageRange = useMemo(() => averageWindow(), []);` and `const averages = useMemo(() => averagesByCategory(averageReport), [averageReport]);` (same query key and query). `average` becomes `selectedCategoryId ? (averages.get(selectedCategoryId)?.average ?? 0) : null`; the hint's `count` reads `averages.get(selectedCategoryId)?.months ?? 0`. Behaviour is unchanged by this step.

- [ ] **Step 3: Prefill a new limit.**

```ts
const averageCurrency = averageReport?.reportCurrency ?? editorCurrency;
// A new limit opens on the category's rounded average; an edit never changes its amount
const prefill =
  !editing && selectedCategoryId
    ? prefillLimitAmount(averages.get(selectedCategoryId), averageCurrency, editorCurrency)
    : null;
const prefilledRef = useRef(false);
useEffect(() => {
  if (!open || editing || form.getFieldState('amount').isDirty) return;
  if (prefill !== null) {
    form.setValue('amount', prefill, { shouldDirty: false });
    prefilledRef.current = true;
  } else if (prefilledRef.current) {
    // Another category without an average: drop the last one's suggestion
    form.resetField('amount');
    prefilledRef.current = false;
  }
}, [open, editing, prefill, form]);
```

Reset `prefilledRef.current = false` in the opening effect. The person's own typing makes the field dirty, so a later category change or late average never overwrites it.

- [ ] **Step 4: The hint says where the number comes from.** In `FormDescription`: when `prefill !== null`, show `t('dialog.prefilled', { amount: formatReportMoney(fmt, average, averageCurrency), count: months })` (the exact average, not the rounded one); otherwise today's three branches unchanged (`hintPickCategory`, `readiness.observedAverage`, `noAverage`).

- [ ] **Step 5: Top category.** Add the two props. In add mode with `preselectTopSpend`:

```ts
useEffect(() => {
  if (!open || editing || !preselectTopSpend || form.getValues('categoryId') !== '') return;
  const top = topSpendCategory(
    averages,
    availableCategories.map((c) => c.id)
  );
  if (top) form.setValue('categoryId', top);
}, [open, editing, preselectTopSpend, averages, availableCategories, form]);
```

Without averages the select stays empty, as for any new limit. Pass `onSaved` through: `useSaveBudgetGoal(() => { onOpenChange(false); onSaved?.(); }, editing)`.

- [ ] **Step 6: Fold the period.** `const [periodShown, setPeriodShown] = useState(false);`. In the opening effect, after each `form.reset(values)`, set `setPeriodShown(!periodStartsFolded({ from: monthStartFromInput(values.effectiveMonth), until: monthStartFromInput(values.effectiveUntil), nowMonth: now }))`. Render the two month fields and the `rangeOpenHelp`/`rangeClosedHelp` line only when `periodShown || form.formState.errors.effectiveMonth || form.formState.errors.effectiveUntil`; otherwise one text button in their place:

```tsx
<button
  type="button"
  onClick={() => setPeriodShown(true)}
  className="text-micro font-650 text-ink-2 underline-offset-[3px] hover:text-ink hover:underline focus-visible:outline-none focus-visible:underline"
>
  {t('dialog.refinePeriod')}
</button>
```

The scheduled and overwrite notes stay outside the fold. Opening from a row of an earlier month or editing a closed interval shows the fields, as `periodStartsFolded` says.

- [ ] **Step 7: Cashflow reads `?limit=top`.** In `src/pages/Cashflow.tsx` (import `useLocation`, `useSearch` from `wouter` and `useEffect` if missing): add `fromChecklist?: boolean` to `GoalDialogState`; initialise

```ts
const search = useSearch();
const [, setLocation] = useLocation();
const [goalDialog, setGoalDialog] = useState<GoalDialogState>(() =>
  readChecklistQuery(search).topLimit
    ? { open: true, goal: null, categoryId: null, effectiveMonth: currentMonthStart(), fromChecklist: true }
    : { open: false, goal: null, categoryId: null }
);
// The query only opens the dialog: dropped at once, so Back or a refresh does not reopen it
useEffect(() => {
  if (readChecklistQuery(search).topLimit) setLocation('/reports/cashflow', { replace: true });
}, [search, setLocation]);
```

and pass `preselectTopSpend={goalDialog.fromChecklist}` and `onSaved={goalDialog.fromChecklist ? () => selection.setOffset(() => 0) : undefined}` to `BudgetGoalDialog`, so the row shows this month's spend against the new limit right away (the page may have opened on the statement's last month). The other `setGoalDialog` calls are unchanged (no `fromChecklist`).

- [ ] **Step 8: Gates; a look** (Cashflow of the sample profile: "Přidat rozpočet" → pick Potraviny → amount prefilled and rounded, hint "Navrženo podle…", period folded; edit an existing limit → amount untouched, period folded when it starts this month; `/reports/cashflow?limit=top` → the top category preselected; save → current month shown with the row's spend against the limit). Commit:

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/components/budgeting/BudgetGoalDialog.tsx src/pages/Cashflow.tsx src/i18n/locales/*/budgeting.json
git commit -m "feat(budgets): prefill a first limit from the average, fold its period, open on the top category"
```

---

### Task 4: Phone limit sheet (prefill, fold)

**Files:**
- Modify: `src/mobile/sheets/BudgetLimitSheet.tsx`

**Interfaces:**
- Consumes: `prefillLimitAmount`, `periodStartsFolded` (Task 2); `amountInputText` (`@/mobile/lib/amount-input`); `budgeting:dialog.prefilled`, `budgeting:dialog.refinePeriod` (Task 3).
- Produces: no prop change.

- [ ] **Step 1: Prefill.** In `LimitSheet`, keep a flag `amountTyped` (false at each opening, set true in the amount field's `onChange`). After `form`:

```ts
const prefill =
  !editing && categoryId !== null
    ? prefillLimitAmount(averages.get(categoryId), averageCurrency, editorCurrency)
    : null;
const prefillText = prefill === null ? '' : amountInputText(prefill, locale);
// A new limit follows the chosen category's suggestion until the person types (the sheet's
// render-time reset pattern, as `openedFor`)
if (open && !editing && !amountTyped && input.amountText !== prefillText) {
  setInput((current) => ({ ...current, amountText: prefillText }));
}
```

The amount field's `onChange` becomes `(event) => { setAmountTyped(true); edit({ amountText: event.target.value }); }`.

- [ ] **Step 2: Hint.** `averageHint` gains a first branch: when `prefill !== null`, `tb('dialog.prefilled', { amount: money(observed.average, averageCurrency, WHOLE), count: observed.months })`; the other branches stay (`cashflow.limitSheet.usual`, `dialog.noAverage`).

- [ ] **Step 3: Fold the period.** `const [periodShown, setPeriodShown] = useState(...)`, set at each opening (in the `open !== openedFor` block) to `!periodStartsFolded({ from: monthStartFromInput(defaults.from), until: defaults.until === '' ? null : monthStartFromInput(defaults.until), nowMonth })`, where `defaults` is the `limitDefaults(...)` value written into `input` there. Render the two `MonthField`s and the `openHelp`/`closedHelp` line when `periodShown || form.errors.from || form.errors.until`; otherwise a text button:

```tsx
<button
  type="button"
  onClick={() => setPeriodShown(true)}
  className="mb-3 inline-flex min-h-11 items-center px-0.5 text-m-sub font-semibold text-ink-2 active:text-ink"
>
  {tb('dialog.refinePeriod')}
</button>
```

- [ ] **Step 4: Gates; a look in the phone shell** (Cashflow → Rozpočty → `+` → a category with spending: amount prefilled, hint, "Upřesnit období"; typing over the amount keeps it; going back to the list and picking another category before typing changes the suggestion; edit a limit: amount untouched; 320 pt width, German, largest text size). Commit:

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/mobile/sheets/BudgetLimitSheet.tsx
git commit -m "feat(mobile-budgets): prefill a first limit from the average and fold its period"
```

---

### Task 5: Desktop checklist that opens the task, and "Protect your data"

**Files:**
- Create: `src/hooks/use-save-backup.ts`
- Modify: `src/components/settings/DataSection.tsx`
- Modify: `src/components/dashboard/GettingStartedCard.tsx`
- Modify: `src/pages/Dashboard.tsx` (empty-state buttons only)
- Modify: `src/pages/BankAccounts.tsx`, `src/pages/Stocks.tsx`, `src/pages/Crypto.tsx` (query readers)
- Modify: `src/i18n/locales/*/dashboard.json`, `src/i18n/locales/*/settings.json` (ten locales)

**Interfaces:**
- Consumes: Task 1's targets and `readChecklistQuery`; `useBankAccounts()` (`@/hooks/use-bank-accounts`); `deviceSync:intro.start` ("Nastavit synchronizaci").
- Produces: `useSaveBackup(onSaved?: () => void): { saveBackup: () => Promise<void>; saving: boolean }` (`@/hooks/use-save-backup`). Desktop pages honour `?add=account&then=import` (Bank accounts) and `?add=investment` (Stocks, Crypto).

- [ ] **Step 1: Strings.** `dashboard.json`, ten locales, `gettingStarted.*`:

| Key | cs | en |
|---|---|---|
| `subtitle` (changed) | `Pár kroků, po kterých Moony začne dávat smysl. Karta zmizí, až budete hotovi.` | `A few steps after which Moony starts making sense. The card disappears once you're done.` |
| `importStatement` (changed) | `Naimportujte výpis a uvidíte, kam šly peníze za poslední rok` | `Import a statement and see where your money went over the past year` |
| `importStatementHint` (changed) | `Soubor z internetového bankovnictví. Moony platby roztřídí do kategorií.` | `A file from your internet banking. Moony sorts the payments into categories.` |
| `importStatementAction` (new) | `Importovat výpis` | `Import statement` |
| `addInvestment` (changed) | `Přidejte první investici a sledujte ji s aktuální cenou` | `Add your first investment and follow it at today's price` |
| `addInvestmentHint` (changed) | `Akcie, ETF nebo krypto. Stačí název a počet kusů, nebo výpis od brokera.` | `Stocks, ETFs or crypto. A name and a quantity will do, or a statement from your broker.` |
| `addInvestmentAction` (new) | `Přidat investici` | `Add investment` |
| `setBudget` (changed) | `Nastavte limit pro jednu kategorii výdajů` | `Set a limit for one spending category` |
| `setBudgetHint` (changed) | `Moony navrhne částku podle toho, kolik v ní obvykle utratíte.` | `Moony suggests an amount from what you usually spend there.` |
| `setBudgetAction` (new) | `Nastavit limit` | `Set limit` |
| `makeBackup` (changed) | `Uložte si zálohu` | `Save a backup` |
| `makeBackupHint` (changed) | `Data jsou zatím jen v tomto počítači. Záloha je jeden šifrovaný soubor, který si uložíte, kam chcete.` | `Your data is only on this computer for now. A backup is one encrypted file you keep wherever you like.` |
| `protectData` (changed) | `Ochraňte svá data` | `Protect your data` |
| `saveBackup` (new) | `Uložit zálohu` | `Save backup` |
| `protectDataHint` | delete (the step reads `settings:data.syncOffer`) | |

`settings.json`, ten locales: `data.syncOffer` (changed) cs `Data jsou zatím jen v tomto počítači. Synchronizace drží kopii i na vašich dalších zařízeních; zatím k ní potřebujete vlastní synchronizační server, Moony Cloud připravujeme.` en `Your data is only on this computer for now. Sync keeps a copy on your other devices too; for now it needs your own sync server, and Moony Cloud is on its way.` (One sentence, the same in the checklist and in Settings → Data a zálohy, spec B2.)

`gettingStarted.backupInstead` stays until Task 6 (the phone still reads it).

- [ ] **Step 2: `useSaveBackup`.** Move `handleBackup` out of `DataSection` into `src/hooks/use-save-backup.ts`:

```ts
/**
 * Saves a backup through the system save dialog (desktop): the file name of today, the ZIP filter,
 * the toast that names the file. A cancelled dialog does nothing. Used by Settings → Data a zálohy
 * and by the checklist's "Uložit zálohu" (spec 2026-12-06 B2).
 */
export function useSaveBackup(onSaved?: () => void) {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const saveBackup = useCallback(async () => {
    try {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const path = await save({
        defaultPath: `moony-backup-${todayIsoUtc()}.zip`,
        filters: [{ name: 'Moony backup', extensions: ['zip'] }],
      });
      if (!path) return;
      setSaving(true);
      const manifest = await dataApi.createBackup(path);
      // Not a useMutation: the two refreshes the mutation cache would do (milestones, checklist)
      void queryClient.invalidateQueries({ queryKey: ['milestones'] });
      void queryClient.invalidateQueries({ queryKey: ['onboarding-progress'] });
      toast(t('data.backupSaved'), {
        description: t('data.backupSavedDescription', { count: manifest.files.length, path }),
      });
      onSaved?.();
    } catch (error) {
      toast.error(tc('status.error'), {
        description: translateApiError(error instanceof Error ? error : String(error), tc),
      });
    } finally {
      setSaving(false);
    }
  }, [onSaved, queryClient, t, tc]);
  return { saveBackup, saving };
}
```

In `DataSection`: `const { saveBackup, saving } = useSaveBackup(() => void refetchLocation());`, drop `'backup'` from `Busy`, the backup button uses `onClick={() => void saveBackup()}`, `loading={saving}`, and every `disabled={busy !== null}` becomes `disabled={busy !== null || saving}`.

- [ ] **Step 3: The card.** Rewrite the body of `src/components/dashboard/GettingStartedCard.tsx` (keep the query, the demo/dismissed/all-done early returns and `dismiss`; the hooks below go above the early returns):

```ts
const [, setLocation] = useLocation();
const { accounts, isLoading: accountsLoading } = useBankAccounts();
const { saveBackup, saving } = useSaveBackup();
const importHref = importStatementHref(importTarget(accounts.map((a) => a.id)));
// The item exists only when one of the two pages is shown (`gettingStartedItems`)
const investmentHref = addInvestmentHref(user?.menuPreferences) ?? '/stocks';
// One primary per card: the first step not done yet
const firstOpen = items.find((i) => !i.done)?.key;
```

Structure (prototype `#pg-home0` `.todo`): `Card variant="flat"` with today's header (title, `subtitle · done/total`, the `X` dismiss); then a plain list, one `li` per item, `grid grid-cols-[18px_1fr_auto] items-center gap-3 border-t border-line-soft px-[21px] py-3.5`:
  1. the round check (today's markup, `size-[18px]`, filled `bg-dark` when done);
  2. text column: title `text-table font-650 text-ink` (`line-through text-ink-3` when done) with the `Volitelné` outline `Badge` when `item.optional && !item.done`; hint `mt-0.5 max-w-[620px] text-caption leading-[1.45] text-ink-3` — `gettingStarted.${key}Hint`, except `protectData`, which shows `settings:data.syncOffer`;
  3. actions (`flex flex-wrap justify-end gap-2`), only while not done, `size="sm"`, `variant={item.key === firstOpen ? 'default' : 'outline'}` for the first button of the row:
     - `importStatement`: `Upload` + `importStatementAction`, `disabled={accountsLoading}` → `setLocation(importHref)`;
     - `addInvestment`: `Plus` + `addInvestmentAction` → `setLocation(investmentHref)`;
     - `setBudget`: `Target` + `setBudgetAction` → `setLocation(SET_LIMIT_HREF)`;
     - `protectData`: `RefreshCw` + `deviceSync:intro.start` → `setLocation('/settings/sync')`, then a second, always `outline`, `Download` + `saveBackup` → `void saveBackup()`, `loading={saving}`;
     - `makeBackup`: `Download` + `saveBackup` → `void saveBackup()`, `loading={saving}`.
  Done rows have no buttons and `opacity-55` as today. The whole row is no longer a link. `data-testid="getting-started-card"` stays; each row `data-testid={\`getting-started-${item.key}\`}`. Remove the `offerBackupLink` use and the `/settings/data` link.

- [ ] **Step 4: Pages read the links.**
  - `src/pages/BankAccounts.tsx`: `const search = useSearch();` `const [checklist] = useState(() => readChecklistQuery(search));` initialise `addDialogOpen` with `checklist.add === 'account'` and a new `const [thenImport, setThenImport] = useState(checklist.thenImport);`; drop the query once (`useEffect` → `setLocation('/bank-accounts', { replace: true })` when `search` has `add`). The add dialog's `onOpenChange={(next) => { setAddDialogOpen(next); if (!next) setThenImport(false); }}`; its `createAccount.mutate(..., { onSuccess: (account) => { setAddDialogOpen(false); queryClient.invalidateQueries({ queryKey: ['portfolio-metrics'] }); if (thenImport) { setThenImport(false); setLocation(\`/bank-accounts/${account.id}?import=1\`); } } })`.
  - `src/pages/Stocks.tsx` and `src/pages/Crypto.tsx`: `const [addOpen, setAddOpen] = useState(() => readChecklistQuery(search).add === 'investment');` and drop the query once (`setLocation('/stocks' | '/crypto', { replace: true })`).
  - `src/pages/Dashboard.tsx`, the `isEmptyPortfolio` branch only: "Přidat bankovní účet a naimportovat výpis" → `setLocation(ADD_ACCOUNT_THEN_IMPORT_HREF)`; "Přidat investici" → `addInvestmentHref(prefs)` (shown when not null); "Nastavit rozpočet" → `setLocation(SET_LIMIT_HREF)`. The account and budget buttons render only when `tracksMoney(user?.menuPreferences)`.

- [ ] **Step 5: Gates; a look** on a fresh profile (`moony-firstrun` recipe, see Task 8): each button lands on its dialog; with no account "Importovat výpis" opens Přidat účet and, after saving, the import over the new account; "Uložit zálohu" opens the save dialog and the step ticks after saving; light and dark; German row wraps without overlap. Commit:

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/hooks/use-save-backup.ts src/components/settings/DataSection.tsx src/components/dashboard/GettingStartedCard.tsx src/pages/Dashboard.tsx src/pages/BankAccounts.tsx src/pages/Stocks.tsx src/pages/Crypto.tsx src/i18n/locales/*/dashboard.json src/i18n/locales/*/settings.json
git commit -m "feat(first-day): checklist steps worded as outcomes open their task; backup beside sync"
```

---

### Task 6: Phone checklist first on Přehled, opening its tasks

**Files:**
- Modify: `src/mobile/components/GettingStartedCard.tsx`
- Modify: `src/mobile/pages/Overview.tsx` (card position only)
- Modify: `src/mobile/pages/Finance.tsx` (`then=import`)
- Modify: `src/mobile/lib/import-flow.ts` (`ImportSource`)
- Modify: `src/mobile/pages/first-run/BackupStep.tsx`, `src/mobile/pages/settings/BackupSection.tsx`, `src/mobile/lib/platform-copy.ts`
- Modify: `src/utils/getting-started.ts` (+ test), `src/mobile/lib/getting-started.ts` (+ test): remove `href`, `offerBackupLink`, `phoneHref`
- Modify: `src/i18n/locales/*/mobile.json`, `src/i18n/locales/*/dashboard.json` (ten locales)

**Interfaces:**
- Consumes: `importTarget`, `investmentPage`, `addAccountThenImportPath`, `readChecklistQuery` (Task 1); `topSpendCategory` (Task 2); `useImportSheet().openImport`; `useBudgetLimitSheet(withAverages)` + `BudgetLimitSheet`; `AddInvestmentModal`, `AddCryptoModal`; `useBackup()`; `ButtonPair`, `PAIR_BUTTON`, `InlineAlert`.
- Produces: `GettingStartedItem` = `{ key: GettingStartedKey; done: boolean; optional: boolean }` (no `href`); `phoneGettingStartedItems(progress, prefs, canBackup?, sync?)` keeps its signature and only filters; `ImportSource` gains `'checklist'`.

- [ ] **Step 1: Strings.** `mobile.json`, ten locales (Android siblings where marked):

| Key | cs | en |
|---|---|---|
| `protect.alone.title` | `Data jsou zatím jen v tomto telefonu` | `Your data is only on this phone for now` |
| `protect.alone.text` | `Do zálohy iPhonu (iCloud ani počítač) se nedostanou. Když o telefon přijdete, přijdete i o ně.` | `It is not in the iPhone's own backup (iCloud or a computer). If you lose the phone, you lose the data.` |
| `protect.alone.textAndroid` | `Do zálohy telefonu (Google ani počítač) se nedostanou. Když o telefon přijdete, přijdete i o ně.` | `It is not in the phone's own backup (Google or a computer). If you lose the phone, you lose the data.` |
| `protect.sync` | `Synchronizace drží šifrovanou kopii na vašich dalších zařízeních. Zatím k ní potřebujete vlastní synchronizační server, Moony Cloud připravujeme.` | `Sync keeps an encrypted copy on your other devices. For now it needs your own sync server; Moony Cloud is on its way.` |

Delete from all ten: `mobile:backup.leadOffer`, `mobile:firstRun.protectLead`, `mobile:firstRun.protectLeadAndroid`, `mobile:firstRun.backupInstead`, `mobile:gettingStarted.protectDataHint`, `dashboard:gettingStarted.backupInstead`. In `src/mobile/lib/platform-copy.ts` replace `'firstRun.protectLead'` with `'protect.alone.text'` in `ANDROID_COPY_KEYS` (its test checks every listed key has an English Android sibling).

- [ ] **Step 2: Drop the old link API.** In `src/utils/getting-started.ts` remove `href` from `GettingStartedItem` and the items, and remove `offerBackupLink`; in `src/mobile/lib/getting-started.ts` remove `phoneHref` and the `.map(...)` (the function keeps the `canBackup` filter; update its doc comment: "each phone step opens its sheet on Přehled; the card decides how"). Tests: delete `describe('offerBackupLink')`; in "keeps the investment step for crypto only" assert `addInvestmentHref(prefs({ investments: false, bonds: false }))` is `'/crypto?add=investment'`; drop `href` from the two `toEqual` objects; the phone test "keeps the desktop items and sends each to its phone page" becomes "keeps the desktop items" asserting keys only (`['importStatement', 'addInvestment', 'setBudget', 'makeBackup']`); "sends the investment to Krypto" moves to a check of `investmentPage(...)` returning `'/crypto'`; the `protectData` href assertions are removed (keys and `done` stay). Run `npx vitest run src/utils/getting-started.test.ts src/mobile/lib/getting-started.test.ts` → PASS.

- [ ] **Step 3: `ImportSource`.** `export type ImportSource = 'account' | 'upkeep' | 'settings' | 'shared' | 'checklist';` with a doc line "`checklist`: Začínáme on Přehled".

- [ ] **Step 4: The card's actions** (hooks above the early returns; `budgetPending = progress !== undefined && !progress.hasBudget && !progress.checklistDismissed`):

```ts
const [, setLocation] = useLocation();
const { openImport } = useImportSheet();
const { accounts, isLoading: accountsLoading } = useBankAccounts();
const limits = useBudgetLimitSheet(budgetPending);
const { createBackup, busy: backupBusy } = useBackup();
const [investOpen, setInvestOpen] = useState(false);
const crypto = investmentPage(user?.menuPreferences) === '/crypto';

const startImport = () => {
  const target = importTarget(accounts.map((a) => a.id));
  if (target.kind === 'addAccount') return setLocation(addAccountThenImportPath);
  openImport({
    accountId: target.kind === 'account' ? target.accountId : undefined,
    source: 'checklist',
    from: tm('tabs.overview'),
  });
};
const startLimit = () =>
  limits.openLimit({
    kind: 'add',
    categoryId: topSpendCategory(
      limits.averages,
      limits.availableCategories.map((c) => c.id)
    ),
  });
```

Rows: `EntityRows` with one `EntityRow` per item except a not-done `protectData`/`makeBackup` (below): today's check chip, title `dashboard:gettingStarted.${key}` (struck when done), sub `gettingStarted.${key}Hint` (dashboard) plus `· Volitelné` when optional and not done, `wrap`, `chevron` while not done; `onClick` while not done: `importStatement` → `startImport` (disabled while `accountsLoading`: no `onClick`, `disabled`), `addInvestment` → `setInvestOpen(true)`, `setBudget` → `startLimit`, `makeBackup` → `void createBackup()`. No `href` any more.

The not-done `protectData` step is a block under the rows (prototype `checklistNew()` `.x-step`), `mb-3.5 rounded-r4 border border-line bg-paper px-4 py-3.5 shadow-e1`: a head row (the empty check chip + `dashboard:gettingStarted.protectData` in `text-m-row font-semibold text-ink`); `InlineAlert` with `Smartphone`, `title={tm('protect.alone.title')}`, text `tm(phoneCopyKey('protect.alone.text'))`; `p.mx-0.5 mb-3 text-m-sub text-ink-3` `tm('protect.sync')`; then, where `canBackup`, `ButtonPair` with primary `{ icon: RefreshCw, label: tSync('intro.start'), onClick: () => setLocation(settingsPath('sync')) }` and secondary `{ icon: Download, label: td('gettingStarted.saveBackup'), onClick: () => void createBackup(), disabled: backupBusy !== null }`; without `canBackup` the primary alone as a full-width `Button` with `PAIR_BUTTON`. Once done it is an ordinary struck row.

Mounted once in the card: `{crypto ? <AddCryptoModal open={investOpen} onOpenChange={setInvestOpen} /> : <AddInvestmentModal open={investOpen} onOpenChange={setInvestOpen} />}` and `<BudgetLimitSheet {...limits.sheetProps} />`. Update the card's doc comment (first block on Přehled; each step opens its sheet in place, spec 2026-12-06 B1).

- [ ] **Step 5: First on Přehled.** In `src/mobile/pages/Overview.tsx` render `{!isDemo && <GettingStartedCard />}` right after `{isDemo && <DemoCard />}` and before the hero branch; remove it from the end of the screen and from `EmptyOverview` (update both doc comments). The card hides itself when done or dismissed, so nothing else changes.

- [ ] **Step 6: Finance `then=import`.** In `src/mobile/pages/Finance.tsx`: `const [thenImport, setThenImport] = useState(() => readChecklistQuery(search).thenImport);` next to `addKind`; `close` also clears it; the account dialog's `onSuccess: (account) => { close(); if (thenImport) openImport({ accountId: account.id, source: 'checklist' }); }` (`useImportSheet` is already used further down the file; lift it into `Finance` if needed). The existing effect already drops the `add` query. If the dialog's close and the sheet's open collide on the device, open the sheet from the dialog's `onOpenChange(false)` instead.

- [ ] **Step 7: Wizard and Settings wording.**
  - `BackupStep.tsx` (sync-flag branch): `StepHead` title `firstRun.protectTitle`, lead `t('protect.sync')`; under it `InlineAlert` (`Smartphone`, `protect.alone.title`, `phoneCopyKey('protect.alone.text')`); the primary "Nastavit synchronizaci" as today; where `canBackup` a second full button `variant="secondary"` with `primaryButton` classes and `mt-2.5`, label `dashboard:gettingStarted.saveBackup`, `loading={busy === 'backup'}`, `disabled={finishing || busy !== null}`, `onClick={async () => { if ((await createBackup()) === 'saved') void flow.finish(); }}` (`useBackup()`); the `firstRun.backupInstead` caption goes; "Teď ne" stays. The no-flag branch is unchanged.
  - `BackupSection.tsx`: the `offerSync` lead reads `protect.sync` instead of `backup.leadOffer`.

- [ ] **Step 8: Gates; a look in the phone shell** (fresh profile: Začínáme above the number; "Naimportujte výpis…" with no account opens Finance's account form and, after saving, the import sheet over the new account; with one account, the sheet straight away; investment row opens the position form; budget row after an import opens the limit sheet on the top category with the prefill; protect block: alert, sentence, two buttons; "Uložit zálohu" ticks the step; the card is gone once hidden or done; Android copy variant via `TAURI_ENV_PLATFORM=android`; 320 pt, German, Japanese, dark; the wizard's last step with its two buttons). Commit:

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/mobile/components/GettingStartedCard.tsx src/mobile/pages/Overview.tsx src/mobile/pages/Finance.tsx src/mobile/lib/import-flow.ts src/mobile/pages/first-run/BackupStep.tsx src/mobile/pages/settings/BackupSection.tsx src/mobile/lib/platform-copy.ts src/utils/getting-started.ts src/utils/getting-started.test.ts src/mobile/lib/getting-started.ts src/mobile/lib/getting-started.test.ts src/i18n/locales/*/mobile.json src/i18n/locales/*/dashboard.json
git commit -m "feat(mobile-first-day): Začínáme first on Přehled, steps open their sheets, backup beside sync"
```

---

### Task 7: Empty pages show what they become

**Files:**
- Create: `src/components/common/PreviewEmptyState.tsx`
- Create: `src/utils/empty-previews.ts`, `src/utils/empty-previews.test.ts`
- Create: `src/components/stocks/StocksEmptyPreview.tsx`, `src/components/bank-accounts/AccountsEmptyPreview.tsx`
- Create: `src/components/dashboard/NoHistoryNote.tsx`
- Modify: `src/pages/Stocks.tsx`, `src/pages/BankAccounts.tsx` (empty branch), `src/pages/Dashboard.tsx` (hero without history)
- Modify: `src/i18n/locales/*/{stocks,bank_accounts,dashboard}.json` (ten locales)

**Interfaces:**
- Produces: `PreviewEmptyState({ preview, title, description, actions, footer?, className? })` — a sibling of `EmptyState`, not an extension: `EmptyState` keeps its icon-centred layout for its 38 importers and the phone's `ScaledEmptyState` wrapper, while this one has a different structure (a picture under a fading overlay) that the remaining list pages take over when next touched (spec B3). `SAMPLE_POSITIONS`, `SAMPLE_ACCOUNTS`, `sampleAmount(eur: number, convertFromEur: (eur: number) => number | null): number | null`; `NoHistoryNote({ importHref }: { importHref: string | null })`.

- [ ] **Step 1: Failing test** `src/utils/empty-previews.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { SAMPLE_ACCOUNTS, SAMPLE_POSITIONS, sampleAmount } from './empty-previews';

describe('sampleAmount', () => {
  it('converts from EUR and keeps three significant figures', () => {
    expect(sampleAmount(1590, (eur) => eur * 25.04)).toBe(39_800);
    expect(sampleAmount(1590, (eur) => eur)).toBe(1590);
    expect(sampleAmount(-85, (eur) => eur * 25.04)).toBe(-2_130);
  });
  it('is null without a rate, never 1:1', () => {
    expect(sampleAmount(1590, () => null)).toBeNull();
  });
});

describe('sample rows', () => {
  it('has four positions and three accounts for the pictures', () => {
    expect(SAMPLE_POSITIONS).toHaveLength(4);
    expect(SAMPLE_ACCOUNTS.map((a) => a.key)).toEqual(['current', 'savings', 'travel']);
  });
});
```

Run `npx vitest run src/utils/empty-previews.test.ts` → FAIL (module missing).

- [ ] **Step 2: Implement** `src/utils/empty-previews.ts`:

```ts
/**
 * Sample rows of the empty pages' pictures (spec 2026-12-06 B3): defined once in EUR and shown in
 * the main currency at the current quotes (ADR 0012: never 1:1; without a rate the cell shows "—").
 * They are a picture, never data: hidden from assistive technology and marked "Ukázka".
 */
export interface SamplePosition {
  monogram: string;
  name: string;
  ticker: string;
  quantity: number;
  valueEur: number;
  /** Return since purchase, 0.126 = 12.6 %. */
  returnRatio: number;
}

export const SAMPLE_POSITIONS: readonly SamplePosition[] = [
  { monogram: 'VW', name: 'Vanguard FTSE All-World', ticker: 'VWCE', quantity: 12, valueEur: 1590, returnRatio: 0.126 },
  { monogram: 'AP', name: 'Apple', ticker: 'AAPL', quantity: 8, valueEur: 1620, returnRatio: 0.312 },
  { monogram: 'MS', name: 'Microsoft', ticker: 'MSFT', quantity: 3, valueEur: 1280, returnRatio: 0.184 },
  { monogram: 'AS', name: 'ASML', ticker: 'ASML', quantity: 2, valueEur: 1310, returnRatio: 0.061 },
];

export interface SampleAccount {
  /** `bank_accounts:emptyPreview.sample.<key>` names it. */
  key: 'current' | 'savings' | 'travel';
  balanceEur: number;
  change30Eur: number;
  lastMovementDaysAgo: number;
}

export const SAMPLE_ACCOUNTS: readonly SampleAccount[] = [
  { key: 'current', balanceEur: 2480, change30Eur: 310, lastMovementDaysAgo: 0 },
  { key: 'savings', balanceEur: 8900, change30Eur: 150, lastMovementDaysAgo: 1 },
  { key: 'travel', balanceEur: 640, change30Eur: -85, lastMovementDaysAgo: 3 },
];

/** A sample EUR amount in the main currency, rounded to three significant figures; null without a rate. */
export function sampleAmount(
  eur: number,
  convertFromEur: (eur: number) => number | null
): number | null {
  const value = convertFromEur(eur);
  if (value === null) return null;
  if (value === 0) return 0;
  const step = 10 ** (Math.floor(Math.log10(Math.abs(value))) - 2);
  return Math.round(value / step) * step;
}
```

Run → PASS.

- [ ] **Step 3: Strings**, ten locales:

| Namespace · key | cs | en |
|---|---|---|
| `stocks:emptyPreview.title` | `Tady budou vaše akcie a ETF` | `Your stocks and ETFs will be here` |
| `stocks:emptyPreview.description` | `U každé pozice uvidíte dnešní hodnotu, zisk od nákupu a dividendy. Kurzy se stahují samy. Výš je ukázka, jak to vypadá.` | `For each position you will see today's value, the gain since purchase and the dividends. Prices update by themselves. Above is a sample of how it looks.` |
| `stocks:emptyPreview.importBroker` | `Importovat od brokera` | `Import from broker` |
| `bank_accounts:emptyPreview.title` | `Tady budou vaše účty` | `Your accounts will be here` |
| `bank_accounts:emptyPreview.description` | `U každého účtu uvidíte zůstatek, změnu za posledních 30 dní a poslední pohyb. Výš je ukázka, jak to vypadá.` | `For each account you will see its balance, the change over the last 30 days and the latest movement. Above is a sample of how it looks.` |
| `bank_accounts:emptyPreview.addAndImport` | `Přidat účet a importovat výpis` | `Add an account and import a statement` |
| `bank_accounts:emptyPreview.sample.current` | `Běžný účet` | `Current account` |
| `bank_accounts:emptyPreview.sample.savings` | `Spořicí účet` | `Savings account` |
| `bank_accounts:emptyPreview.sample.travel` | `Cestovní účet` | `Travel account` |
| `dashboard:noHistory.title` | `Graf začíná dneškem` | `The chart starts today` |
| `dashboard:noHistory.text` | `Minulost doplníte importem výpisu se sloupcem zůstatku, nebo zápisem dřívějšího zůstatku na účtu.` | `Fill in the past by importing a statement with a balance column, or by recording an earlier balance on an account.` |

`stocks:empty.*` and `bank_accounts:empty.*` stay (the phone and other places read them).

- [ ] **Step 4: `PreviewEmptyState`** (`src/components/common/PreviewEmptyState.tsx`):

```tsx
interface PreviewEmptyStateProps {
  /** The filled page in miniature: static markup, drawn faded, hidden from assistive technology. */
  preview: ReactNode;
  title: string;
  description: string;
  /** One or two buttons, the primary first. */
  actions: ReactNode;
  /** Under the actions (an MCP tip). */
  footer?: ReactNode;
  className?: string;
}

/**
 * An empty list page that shows what it becomes (spec 2026-12-06 B3, prototype scene 8): faded
 * sample rows marked "Ukázka", a fade into the card, then the title, one sentence and one or two
 * actions. A sibling of `EmptyState`, which stays the icon-and-sentence empty state.
 */
export function PreviewEmptyState({ preview, title, description, actions, footer, className }: PreviewEmptyStateProps) {
  return (
    <Card variant="table" className={cn('relative', className)} data-testid="preview-empty-state">
      <div aria-hidden inert className="pointer-events-none relative select-none opacity-50 saturate-[.7]">
        <DemoBadge className="absolute right-4 top-3 z-[1]" />
        {preview}
      </div>
      <div className="relative -mt-[84px] grid place-items-center bg-[linear-gradient(180deg,transparent,var(--paper)_84px)] px-6 pb-[34px] pt-[84px] text-center">
        <div className="max-w-[430px]">
          <h3 className="mb-1.5 text-h3 text-ink">{title}</h3>
          <p className="m-0 mb-3.5 text-table leading-[1.5] text-ink-3">{description}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">{actions}</div>
          {footer && <div className="mt-4 flex justify-center">{footer}</div>}
        </div>
      </div>
    </Card>
  );
}
```

(`DemoBadge` from `@/components/common/DemoMark`: the outline "Ukázka" badge, the sample motif.)

- [ ] **Step 5: The two pictures.**
  - `StocksEmptyPreview` (no props): `useFormat()`, `useCurrency()`; a `Table` (`ui/table`) with the head `stocks:table.investment`, `table.quantity`, `table.marketValue`, `table.return`; one row per `SAMPLE_POSITIONS`: entity cell (a 28 px `rounded-[8px]` monogram on `bg-s1`/`bg-s2` alternating, `text-ink-inverse text-micro font-650`; name `text-table font-650 text-ink`, `ticker · quantity` under it `text-micro text-ink-4`), quantity `fmt.number`, value `sampleAmount(valueEur, (eur) => convert(eur, 'EUR'))` through `fmt.money(v, currencyCode, { decimals: 0 })` or "—", return `fmt.percent(returnRatio, 1, { signed: true })` in `text-gain`.
  - `AccountsEmptyPreview`: head `bank_accounts:table.account`, `fields.currency`, `fields.balance`, `table.change30`, `table.lastMovement`; one row per `SAMPLE_ACCOUNTS`: name `emptyPreview.sample.<key>`, the main currency code, balance and signed change through `sampleAmount` as above (change `text-gain`/`text-loss`), last movement `common:time.today` / `common:time.yesterday` / `fmt.day(now − days)` with `{ day: 'numeric', month: 'short' }`.

- [ ] **Step 6: Apply.**
  - `Stocks.tsx`, `isEmpty` branch: `PreviewEmptyState` with `preview={<StocksEmptyPreview />}`, `emptyPreview.title/description`, actions primary `Plus` + `addInvestment` → `setAddOpen(true)`, outline `Upload` + `emptyPreview.importBroker` → `setImportOpen(true)`; `footer={<McpTip domain="stocks" />}`.
  - `BankAccounts.tsx`, `isEmpty` branch: `preview={<AccountsEmptyPreview />}`, `emptyPreview.title/description`, primary `Plus` + `addAccount` → `setAddDialogOpen(true)`, outline `Upload` + `emptyPreview.addAndImport` → `setThenImport(true); setAddDialogOpen(true);` (Task 5's flow), `footer={<McpTip domain="bankAccounts" />}`.
  - `NoHistoryNote`: `mt-[18px] grid min-h-[150px] place-items-center rounded-r3 bg-well px-6 py-5 text-center`, inside `max-w-[420px]`: `noHistory.title` (`text-table font-650 text-ink`); when `importHref` is not null the sentence `noHistory.text` (`mt-1 text-table leading-[1.5] text-ink-3`) and an outline `size="sm"` button `Upload` + `gettingStarted.importStatementAction` (`mt-3`) → `setLocation(importHref)`. `data-testid="overview-no-history"`.
  - `Dashboard.tsx`, hero only: `const { accounts } = useBankAccounts();` `const importHref = tracksMoney(user?.menuPreferences) ? importStatementHref(importTarget(accounts.map((a) => a.id))) : null;` `chart={hasHistory ? <>…today's chart and legend…</> : <NoHistoryNote importHref={importHref} />}`; `aside` renders the insight only with history; `HeroValue`'s `deltaNote` without history is `undefined` (no "zatím bez historie" under the number). The stat tiles stay as they are.

- [ ] **Step 7: Gates; a look** (fresh profile: empty Stocks and Bank accounts show the faded table with "Ukázka", the buttons work, the rows cannot be clicked or tabbed into, VoiceOver skips them; the Overview's box with the import button; profile in EUR and in CZK; light and dark; German, Japanese). Commit:

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/components/common/PreviewEmptyState.tsx src/utils/empty-previews.ts src/utils/empty-previews.test.ts src/components/stocks/StocksEmptyPreview.tsx src/components/bank-accounts/AccountsEmptyPreview.tsx src/components/dashboard/NoHistoryNote.tsx src/pages/Stocks.tsx src/pages/BankAccounts.tsx src/pages/Dashboard.tsx src/i18n/locales/*/stocks.json src/i18n/locales/*/bank_accounts.json src/i18n/locales/*/dashboard.json
git commit -m "feat(first-day): empty Stocks and Bank accounts show a sample, the Overview says how to fill the past"
```

---

### Task 8: Docs and live check

**Files:**
- Modify: `docs/design-system/README.md`, `docs/architecture/overview.md`, `CHANGELOG.md`

- [ ] **Step 1: Docs.**
  - `docs/design-system/README.md`, component table: after the "Empty state" row add "Preview empty state | — | `common/PreviewEmptyState.tsx` | An empty list page that shows what it becomes: its sample rows at 50 % opacity, desaturated, not interactive and hidden from assistive technology, the outline "Ukázka" badge top right, a fade into `paper`, then title, one sentence and one or two actions. Stocks and Bank accounts use it; other list pages take it over when next touched." Add a row "Checklist (Začínáme) | `.todo` (prototype) | `dashboard/GettingStartedCard.tsx`, `mobile/components/GettingStartedCard.tsx` | Steps worded as outcomes; each opens its task (desktop: a page link the page reads once, `?import=1`, `?add=account&then=import`, `?add=investment`, `?limit=top`; phone: the sheet in place). One primary button, the first open step's. Protect: sync first, "Uložit zálohu" as a full second button. On the phone the first block on Přehled." In the "Sample mark" row add that the outline "Ukázka" badge also marks a preview empty state's sample rows.
  - `docs/architecture/overview.md` (the "Backups with sync" paragraph): "Getting started's backup item becomes "Protect your data", done by a backup or by sync being on, with sync and a backup as its two buttons (`src/utils/getting-started.ts`)".
  - `CHANGELOG.md`, `## [Unreleased]` → `### Changed`: "**A first day that leads somewhere.** Getting started now says what each step gives you and opens the task itself: the statement import over your account, the add-investment dialog, a first spending limit prefilled from what you usually spend. Protecting your data offers sync and a backup side by side. Empty Stocks and Bank accounts pages show a sample of what they will hold, and the Overview says how to fill in the past. On the phone, Getting started is the first thing on the Overview."
  - Commit `docs(first-day): design system, architecture overview and changelog` with the three paths.

- [ ] **Step 2: Live check, desktop.** Start the app from this worktree on port 1421 (port 1420 belongs to the main checkout's sessions): a fresh profile with the `moony-firstrun` recipe (its own `HOME`), and the sample profile with the `moony-demo` recipe (open "Otevřít ukázku"; no password). In light and dark, in English, Czech, German and Japanese:
  - Fresh profile, Overview: Začínáme on top with four rows in the spec's wording, "Volitelné" only on the budget, one dark button (Importovat výpis). The hero shows the no-history box with "Importovat výpis", no "zatím bez historie" and no single dot.
  - "Importovat výpis" with no account → Bank accounts with Přidat účet open → save → the account page with the import dialog open. For a quick file in development: `localStorage.setItem('moony-dev-csv-path', '<worktree>/src-tauri/tests/fixtures/csv/fio.csv')` replaces the native picker. After the import, the step is ticked when back on the Overview.
  - With one account: "Importovat výpis" (checklist and no-history box) opens the import over it with no account choice. With two accounts: Bank accounts list.
  - "Přidat investici" → Stocks with the add dialog open; adding one ticks the step. With stocks hidden in Settings → menu and crypto shown: Crypto with its dialog.
  - "Nastavit limit" after the import → Cashflow with Přidat rozpočet open on the category with the highest spend, the amount prefilled and rounded, the hint "Navrženo podle vašeho průměru … za 1 celý měsíc", the period folded; save → the current month with that row's spend against the limit; the step is ticked.
  - "Ochraňte svá data": the sentence about the own server and Moony Cloud; "Nastavit synchronizaci" → Settings → Synchronizace; "Uložit zálohu" → save dialog → the step ticks and the card disappears when all are done; Settings → Data a zálohy shows the same sentence above "Zálohovat nyní".
  - Hide the card (`X`): gone on the desktop and the phone.
  - Empty Stocks and Bank accounts: faded sample table with "Ukázka", amounts in the profile's currency (also in a profile with a currency other than EUR), rows not focusable with Tab; both actions work ("Přidat účet a importovat výpis" ends in the import).
  - Sample profile: the checklist is not shown; Cashflow → a category row's "Nastavit limit" prefills; editing an existing limit keeps its amount; a limit opened from an earlier month shows its period unfolded.
- [ ] **Step 3: Live check, phone shell** (iOS simulator debug build, or the browser pane with the Vite dev server and `TAURI_ENV_PLATFORM=ios` on its own port; 320 pt and 390 pt; dark; Czech, German, Japanese; largest Dynamic Type for the protect block): fresh profile → Začínáme is the first block above the number; each row opens its sheet on Přehled (no account: Finance's account form, then the import sheet over the new account; one account: the import sheet with no choice); the limit sheet opens on the top category with the prefill and "Upřesnit období"; the protect block's alert, sentence and two buttons; "Uložit zálohu" saves to Files and ticks the step; the wizard's last step has "Nastavit synchronizaci", "Uložit zálohu" and "Teď ne"; Nastavení → Záloha a přenos leads with the sync sentence while sync is off. Android copy: the protect alert names Google.
- [ ] **Step 4: Full gates** `npm run lint && npm run typecheck && npm run format:check && npm test`; report what was not checked (a real iPhone, Windows and Linux rendering, the native review of the eight AI translations).

---

## Self-review

- Spec B1: steps as outcomes (Tasks 5, 6), each opening its task (desktop links read by the pages, Task 5; phone sheets in place, Task 6), import with one account / none / several (Task 1 `importTarget`), investment step only with an investment area (unchanged rule), import and budget steps behind "Účty a cashflow" (`tracksMoney`, D fills it in), done by outcome (unchanged progress + refresh after every write, Task 1), hide and auto-hide (unchanged), phone card first on Přehled (Task 6).
- Spec B2: one sentence, sync first, backup as a full second button, in the checklist (Tasks 5, 6), Settings (desktop `data.syncOffer`, phone Záloha a přenos lead) and the phone wizard's last step (Task 6); the phone's "not in the iPhone backup" made visible (InlineAlert).
- Spec B3: shared `PreviewEmptyState` applied to Stocks and Bank accounts; Overview no-history sentence and import button (Task 7).
- Spec B4: prefill for a new limit only, rounded, hint naming its source, editing untouched, "Upřesnit období", the running month shown after saving, empty field without data or with unconvertible amounts (Tasks 2–4).
- Left out on purpose: the phone Overview hero's no-history state (the phone prototype keeps "zatím bez historie" there and Začínáme with its import step sits right above it); a preview empty state on the phone (the spec applies it to the desktop Stocks and Bank accounts); the prototype's "o 10 % méně" chip and the "Limit pro Potraviny" dialog title (not in the spec).
