# First impression G, phone: first run, sample card, import entry. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the phone, the first-run choice puts the sample profile on top with the only dark button and a small picture of the sample Overview, fits one iPhone screen, and carries the language picker in the page; the sample's Přehled card offers its questions as rows that open Cashflow and Akcie; an account without transactions offers "Importovat výpis" as its primary button.

**Architecture:** Frontend only, all in `src/mobile/` plus locale files and docs. Three rules become pure, tested functions: which questions the sample card lists (`mobile/lib/demo-questions.ts`, a data list that package H extends with Projection), which head buttons an account shows (`accountActions` in `mobile/lib/account-detail.ts`), and the picture's line (`mobile/lib/sample-peek.ts`). Components (`ChoiceScreen`, `SamplePeek`, `DemoCard`, `AccountDetail`, `ButtonStack`) only render what those return. No Rust, no wire contract, no migration.

**Tech Stack:** React 19 + TypeScript, Tailwind 3 (`text-m-*` roles, token colours), wouter, react-i18next (ten locales), Vitest.

**Spec:** `docs/specs/2026-12-06-first-impression-design.md`, package **G** (items 6 and 7; audit P1, P2, O4), with D1 for the first-run card order and copy. Prototype: `docs/specs/2026-12-06-first-impression-mobile-prototype.html`, scenes 1 (První spuštění: `firstScreen`, `peekPicture`, CSS `.x-first*`, `.x-choice*`, `.x-peek*`), 2 (Ukázka: `demoCardNew`, CSS `.x-demo-card*`, `.x-q*`) and 4 (Import: `accountScreen`, the account without transactions only; the inside of the import sheet is package C). The spec wins where the prototype differs: on the account without transactions the prototype moves "Přidat transakci" into `···`; the spec keeps it beside the primary.

## Global Constraints

- Rules 1–10 of `AGENTS.md`. This package calls no new command; `invoke()` stays in `src/lib/tauri-api.ts`; it adds no mutation (rule 7 is untouched: the import, balance and transaction sheets it opens keep their own invalidation).
- Rule 8: every new or changed string in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`); `src/i18n/locales.test.ts` passes; a key whose last reader this package removes is deleted from all ten. The implementer writes the eight other languages in the same task as `cs` and `en`: natural translations in the tone of the existing file, and the word for Cashflow / Akcie / Projekce as each locale's `mobile:tabs.cashflow`, `mobile:wealth.stocks.back` and `dashboard:demoWelcome.links.projection` already say it.
- Rule 9: check `docs/DEPRECATED.md` before copying a pattern.
- Phone UI: `docs/design-system/README.md` §13 and `docs/design-system/mobile.css`. Sizes only as `text-m-*` roles (`src/mobile/type-roles.test.ts`), colours only through tokens (`src/mobile/no-colour-literals.test.ts`), 48 pt buttons, 44 pt hit areas for links, checked at 360, 390 and 430 pt wide, light and dark, 100 % and 130 % text size. The guard tests `src/mobile/permission-strings.test.ts` and `src/mobile/store-readiness.test.ts` are untouched by this package and must stay green.
- Desktop behaviour unchanged.
- One writer in the worktree (`/Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression`, branch `feat/first-impression`) at a time. Commits with explicit paths, never `--no-verify`, never push, never touch `main`.
- Gates before every commit: `npm run lint && npm run typecheck && npm run format:check && npm test`. No Rust changes in this package; if one turns out to be needed, stop and report it.
- Commit messages: Conventional Commits, scope `first-impression`, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## File map

| File | Change |
|---|---|
| `src/mobile/lib/sample-peek.ts` (+ `.test.ts`) | new: `SAMPLE_PEEK` figures, `peekChange`, `sparkPath` |
| `src/mobile/pages/first-run/SamplePeek.tsx` | new: the picture of the sample Overview (aria-hidden) |
| `src/mobile/pages/first-run/ChoiceScreen.tsx` | sample card first with the dark button and the picture; own card second with a light button; privacy sentence; "already use Moony" links on one line; language picker in the page's top row; `languagePicker` prop |
| `src/mobile/pages/Lock.tsx` | the floating language header is not drawn over the choice screen; the picker element is passed to `ChoiceScreen` |
| `src/mobile/lib/demo-questions.ts` (+ `.test.ts`) | new: `DEMO_QUESTIONS` data, `demoQuestions(prefs)` |
| `src/mobile/components/demo/DemoCard.tsx` | question rows, the quiet "Založit vlastní profil" link |
| `src/mobile/lib/account-detail.ts` (+ `.test.ts`) | `transactionState`, `accountActions` |
| `src/mobile/components/ButtonPair.tsx` | exports `PairButton`; new `ButtonStack` (dark button over two secondaries) |
| `src/mobile/pages/finance/AccountDetail.tsx` | head buttons and `···` items from `accountActions`; "Zatím žádné transakce" under them for an empty account |
| `src/i18n/locales/*/mobile.json` | new keys `firstRun.choice.{lead,demoText,peek.*}`, `demo.{cardLead,questions.*}`, `account.noTransactions.*`; changed `firstRun.choice.ownText` (unless package D changed it); `firstRun.choice.privacy` only if D left no phone privacy sentence |
| `src/i18n/locales/*/auth.json` | delete `firstRun.*` keys whose last reader this package removes (Task 2, Step 6) |
| `docs/design-system/mobile.css` | `.m-btn-pair--lead` modifier |
| `docs/design-system/README.md` | §13 rows: Button pair, Demo card, Choice screen; the Lock and first run paragraph |
| `CHANGELOG.md` | one line under `[Unreleased]` |

## Dependencies

G is built after A–F in the same worktree. Before each task, read the files it modifies as the earlier packages left them; the line numbers below are those of `main` at v1.5.1 and will have moved.

**Needs from package D (first run and wizard).** D owns `auth:firstRun.*`, the desktop first-run screen and both wizards; G owns the phone choice screen's layout. Check these before Task 2:

- `auth:firstRun.title`, `auth:firstRun.demo.title`, `auth:firstRun.demo.open`, `auth:firstRun.demo.opening`, `auth:firstRun.demo.continueTitle`, `auth:firstRun.demo.continue`, `auth:firstRun.demo.continueText`, `auth:firstRun.demo.lastOpenedToday|Yesterday|On`, `auth:firstRun.demo.restart`, `auth:firstRun.demo.restarted`, `auth:firstRun.own.title`, `auth:firstRun.own.button`, `auth:onboarding.brandTagline`, `auth:onboarding.welcome.{otherDeviceLead,restoreLead,joinSync,restoreBackup}` still exist (G reads them). If D renamed one, use D's name.
- **The phone privacy sentence.** D was asked to produce a phone variant of the privacy sentence (cs "Data jsou šifrovaná a zůstávají jen v tomto telefonu."). Find it: `grep -rn "jen v tomto telefonu" src/i18n/locales/cs/`. If it exists, G uses that key. If it does not, G adds `mobile:firstRun.choice.privacy` with the text in Task 2.
- **`mobile:firstRun.choice.ownText`.** If D already reworded it to the new wizard order (Co sledovat → První krok → Jméno a heslo → Klíč), G keeps D's wording. If it still reads "Šifrovaná databáze v tomto telefonu…", G changes it in Task 2.
- **`MenuPreferences.bankAccounts`** (optional `boolean` in `shared/schema.ts`, Rust `default = true`): `demoQuestions` reads it. Task 3 does not compile without it.
- D may have edited `src/mobile/pages/Lock.tsx` (the phone wizard's entry and back control) and `src/mobile/pages/first-run/ChoiceScreen.tsx` (strings). Keep every D behaviour (wizard entry paths, back control); G changes only the choice screen's layout and where the language picker is drawn over it.

**Needs from package A.** A4's even area tint. `SamplePeek` fills under its line with `fill-chart-area` (`--chart-area`). If A introduced a separate token for the even tint instead of redefining `--chart-area` (look in `docs/design-system/tokens.css` and `tailwind.config.ts` under `chart`), use A's token.

**Needs from package B.** B moved "Začínáme" to the top of the phone Přehled. In the sample the checklist is hidden, so `DemoCard` must still be the first block of Přehled in the sample: check the order in `src/mobile/pages/Overview.tsx` after B. If B changed the props of `EmptyState` / `ScaledEmptyState` (a picture of the filled page), the account's "Zatím žádné transakce" note in Task 4 uses the plain form without a picture.

**Needs from package C.** `useImportSheet().openImport({ accountId, source: 'account', from })` (`src/mobile/hooks/use-import-sheet.tsx`) keeps its signature; G only changes where the button that calls it sits.

**Leaves to package H.**

- The sample card's third question. `DEMO_QUESTIONS` in `src/mobile/lib/demo-questions.ts` lists `cashflow` and `stocks`; H appends one entry, `{ key: 'projection', href: <H's projection route>, shown: () => true }` (or H's own area rule). The `projection` key, its icon (`LineChart`) in `DemoCard`, its title (`dashboard:demoWelcome.links.projection`) and its sub-line (`mobile:demo.questions.projection`, added here in all ten locales) are already in place, so H's change to the card is that one line and its test.
- `sparkPath` (`src/mobile/lib/sample-peek.ts`) draws a static line and area from values; H1's card sparklines may reuse it.

**Not in this package.** The "Projekce" row on Přehled and the projection screen (H3); the checklist (B); the import sheet's inside, its help and ending (C); the phone wizard's steps (D).

---

### Task 1: The picture of the sample Overview

**Files:**

- Create: `src/mobile/lib/sample-peek.ts`, `src/mobile/lib/sample-peek.test.ts`
- Create: `src/mobile/pages/first-run/SamplePeek.tsx`
- Modify: `src/i18n/locales/*/mobile.json` (ten locales)

**Interfaces:**

- Consumes: `useFormat()` (`@/lib/use-format`: `money(amount, currency, { decimals, compact, signed })`, `percent(ratio, digits, { signed })`); `dashboard:hero.label` ("Čisté jmění").
- Produces: `SAMPLE_PEEK: { currency: 'EUR'; netWorth: number; assets: number; stocksReturn: number; cashflow: number; series: readonly number[] }`; `peekChange(series: readonly number[]): number`; `sparkPath(values: readonly number[], width: number, height: number, pad?: number): SparkPath` with `interface SparkPath { line: string; area: string }`; component `SamplePeek(): JSX.Element` (no props).

- [ ] **Step 1: Write the failing test** `src/mobile/lib/sample-peek.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { SAMPLE_PEEK, peekChange, sparkPath } from './sample-peek';

describe('sparkPath', () => {
  it('spans the width and keeps the padding above and below', () => {
    expect(sparkPath([0, 10], 100, 40)).toEqual({
      line: 'M0,38 L100,2',
      area: 'M0,38 L100,2 L100,40 L0,40 Z',
    });
  });

  it('places the points evenly', () => {
    expect(sparkPath([0, 5, 10], 100, 40).line).toBe('M0,38 L50,20 L100,2');
  });

  it('draws a flat line through the middle when nothing changes', () => {
    expect(sparkPath([7, 7], 100, 40).line).toBe('M0,20 L100,20');
    expect(sparkPath([5], 100, 40).line).toBe('M0,20 L100,20');
  });

  it('draws nothing without values', () => {
    expect(sparkPath([], 100, 40)).toEqual({ line: '', area: '' });
  });

  it('rounds to one decimal', () => {
    expect(sparkPath([0, 1, 3], 10, 10).line).toBe('M0,8 L5,6 L10,2');
  });
});

describe('peekChange', () => {
  it('is the change from the first value to the last', () => {
    expect(peekChange([100, 150])).toBeCloseTo(0.5, 10);
  });

  it('is 0 with one value or a start that is not positive', () => {
    expect(peekChange([100])).toBe(0);
    expect(peekChange([0, 10])).toBe(0);
  });
});

describe('SAMPLE_PEEK', () => {
  it('ends on the net worth it names and shows about + 128 %', () => {
    expect(SAMPLE_PEEK.series[SAMPLE_PEEK.series.length - 1]).toBe(SAMPLE_PEEK.netWorth);
    expect(peekChange(SAMPLE_PEEK.series)).toBeCloseTo(1.2777, 4);
  });
});
```

(Check of the rounding case: `[0, 1, 3]` in 10 × 10 with pad 2 → y = 2 + ((3 − v) / 3) · 6 → 8, 6, 2.)

- [ ] **Step 2: Run it; expect the failure**

Run: `npx vitest run src/mobile/lib/sample-peek.test.ts`
Expected: FAIL, `Failed to resolve import "./sample-peek"`.

- [ ] **Step 3: Implement** `src/mobile/lib/sample-peek.ts`:

```ts
/**
 * The small picture of the sample Overview on the phone's first-run choice (spec 2026-12-06 G and
 * D1): made-up figures in the shape of Alex Meyer's four years. The sample is generated only when it
 * is opened, so the picture cannot read it; it is drawn from design-system parts (no bitmap), so it
 * follows the theme and the language, and it is hidden from assistive technology.
 */
export const SAMPLE_PEEK = {
  currency: 'EUR',
  netWorth: 318_420,
  assets: 471_000,
  /** The stocks' return since purchase, as a ratio. */
  stocksReturn: 0.475,
  /** One month's net cash flow. */
  cashflow: 1_240,
  /** Net worth at the end of each quarter of four years, oldest first; the last is `netWorth`. */
  series: [
    139_800, 146_200, 151_900, 149_300, 162_400, 171_800, 178_200, 186_900, 194_100, 207_600,
    219_300, 228_800, 247_500, 266_100, 289_700, 318_420,
  ],
} as const;

/** The change from the first value to the last as a ratio; 0 with fewer than two values or a start that is not positive. */
export function peekChange(series: readonly number[]): number {
  if (series.length < 2 || series[0] <= 0) return 0;
  return series[series.length - 1] / series[0] - 1;
}

export interface SparkPath {
  /** The line, for a `<path>` with a stroke and no fill. */
  line: string;
  /** The line closed along the bottom edge, for the area fill under it. */
  area: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * An SVG path through `values` in a `width` × `height` box: evenly spaced, the lowest value `pad`
 * above the bottom, the highest `pad` under the top. One value, or values that never change, make a
 * flat line through the middle. Coordinates are rounded to one decimal.
 */
export function sparkPath(
  values: readonly number[],
  width: number,
  height: number,
  pad = 2
): SparkPath {
  if (values.length === 0) return { line: '', area: '' };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const y = (v: number) =>
    round1(span === 0 ? height / 2 : pad + ((max - v) / span) * (height - 2 * pad));
  const shown = values.length === 1 ? [values[0], values[0]] : values;
  const points = shown.map((v, i) => `${round1((i / (shown.length - 1)) * width)},${y(v)}`);
  const line = `M${points.join(' L')}`;
  return { line, area: `${line} L${round1(width)},${round1(height)} L0,${round1(height)} Z` };
}
```

- [ ] **Step 4: Run it; expect a pass**

Run: `npx vitest run src/mobile/lib/sample-peek.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Strings.** Add to `mobile.json` under `firstRun.choice` in all ten locales:

| Key | cs | en |
|---|---|---|
| `firstRun.choice.peek.assets` | Aktiva | Assets |
| `firstRun.choice.peek.stocks` | Akcie | Stocks |
| `firstRun.choice.peek.cashflow` | Cashflow | Cashflow |

(`peek.cashflow` is each locale's `mobile:tabs.cashflow`; `peek.stocks` each locale's `mobile:wealth.stocks.back`.)

- [ ] **Step 6: The component** `src/mobile/pages/first-run/SamplePeek.tsx`, structure (no props; `aria-hidden` on the root, so nothing in it is read out):

- Root: `div`, `aria-hidden`, classes `mb-3 rounded-r3 border border-line bg-paper px-3 py-2.5 shadow-e1`.
- Label: `div` `text-m-note font-semibold text-ink-4`, text `td('hero.label')` (`useTranslation('dashboard')`).
- Value line: `div` `flex items-center gap-1.5 text-m-title text-ink num` holding `fmt.money(SAMPLE_PEEK.netWorth, 'EUR', { decimals: 0 })` and the badge `span` `inline-flex min-h-4 items-center gap-1 whitespace-nowrap rounded-r1 bg-gain-soft px-[5px] py-px text-m-note font-semibold text-gain num` with `▲ ` and `fmt.percent(peekChange(SAMPLE_PEEK.series), 0)` (the Hero's badge, smaller).
- Chart: `svg` `viewBox="0 0 300 40" preserveAspectRatio="none"` classes `my-1 block h-10 w-full`, two paths from `sparkPath(SAMPLE_PEEK.series, 300, 40)` (memoised with `useMemo`, no dependencies): the area `className="fill-chart-area"` (A's even-tint token, see Dependencies), then the line `className="fill-none stroke-chart-line" strokeWidth={2} vectorEffect="non-scaling-stroke"`.
- Tiles: `div` `grid grid-cols-3 gap-1.5 [@media(max-height:700px)]:hidden` (dropped on short screens, Task 2) with three `span`s `min-w-0 rounded-[7px] bg-well px-1.5 py-1 text-m-note text-ink-4`, each a label and a `b` `block truncate font-semibold text-ink num`:
  - `tm('firstRun.choice.peek.assets')` / `fmt.money(SAMPLE_PEEK.assets, 'EUR', { compact: true, decimals: 0 })`
  - `tm('firstRun.choice.peek.stocks')` / `fmt.percent(SAMPLE_PEEK.stocksReturn, 1, { signed: true })`
  - `tm('firstRun.choice.peek.cashflow')` / `fmt.money(SAMPLE_PEEK.cashflow, 'EUR', { decimals: 0, signed: true })`
- Doc comment: what it is, that its figures are illustrative and why (`SAMPLE_PEEK`'s comment), that it is aria-hidden.

`SamplePeek` is not mounted yet; Task 2 places it.

- [ ] **Step 7: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/mobile/lib/sample-peek.ts src/mobile/lib/sample-peek.test.ts src/mobile/pages/first-run/SamplePeek.tsx src/i18n/locales/*/mobile.json
git commit -m "feat(first-impression): picture of the sample Overview for the phone first run

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: The first-run choice on one screen, language picker in the page

**Files:**

- Modify: `src/mobile/pages/first-run/ChoiceScreen.tsx` (whole render; `:18-23`, `:66-67`, `:69-188`, `Points` at `:192-203`)
- Modify: `src/mobile/pages/Lock.tsx:188-239` (the `wizardActive` branch)
- Modify: `src/i18n/locales/*/mobile.json`, and `src/i18n/locales/*/auth.json` for deletions only (ten locales)
- Modify: `docs/design-system/README.md` (§13 "Lock and first run" paragraph near `:740`, the "Choice screen" row near `:839`, the Onboarding row near `:320`)

**Interfaces:**

- Consumes: `SamplePeek` (Task 1); `useAuth()` (`storedDemo`, `openDemoMutation`, `discardDemoMutation`, `enterWizard`); `useRestoreBackup()`; `primaryButton`, `textLink` from `./styles`; `LanguageSelect` (`@/components/common/LanguageSelect`); D's phone privacy sentence (Dependencies).
- Produces: `ChoiceScreen({ language, languagePicker }: { language: string; languagePicker: ReactNode })`. `Lock.tsx` no longer floats its language header over the choice screen; it still does over the intro and the wizard.

**Fit targets** (at 100 % text size; the page still scrolls whenever it does not fit, nothing is clipped or pinned):

| Screen | Page height (safe areas) | Must be visible without scrolling |
|---|---|---|
| 390 × 844 pt (iPhone 12–16) | 844 − 47 − 34 = 763 pt | everything, down to the "Obnovit ze zálohy" link |
| 375 × 667 pt (iPhone SE) | 667 − 20 − 0 = 647 pt | both cards with both buttons |

Budget at 390 × 844, Czech: top row 8 + 44 + 16 = 68; title and lead 35 + 8 + 36 + 16 = 95; sample card 14 + 20 + 4 + 36 + 12 + picture 137 + 12 + 48 + 16 = 299; gap 12; own card 14 + 20 + 4 + 36 + 12 + 48 + 16 = 150; gap 12; privacy line 20; "already use" line and links 17 + 44 = 61; bottom 16. Total 733 of 763.

What gives when it does not fit, in this order: (1) under 700 pt of viewport height the picture's tile row is not drawn (`[@media(max-height:700px)]:hidden`, Task 1), which brings the SE's two cards to about 586 pt; (2) the privacy line and the "already use Moony" links fall below the fold and are reached by scrolling; (3) at larger text sizes the page scrolls, and the language picker scrolls away with it. A stored sample ("Pokračovat v ukázce" with its "Začít znovu s původními daty" link, 44 pt more) may push the "already use" links below the fold at 844; both cards' buttons stay visible.

- [ ] **Step 1: Strings.** In `mobile.json`, ten locales:

| Key | cs | en |
|---|---|---|
| `firstRun.choice.lead` (new) | Projděte si Moony na smyšlených datech, nebo rovnou založte vlastní profil. | Look around Moony with made-up data, or set up your own profile right away. |
| `firstRun.choice.demoText` (new) | Smyšlený Alex Meyer: účty, akcie, byt s hypotékou a čtyři roky historie. Bez hesla. | Alex Meyer is made up: accounts, stocks, a flat with a mortgage and four years of history. No password. |
| `firstRun.choice.ownText` (changed, unless D already reworded it) | Vyberete, co sledovat, zadáte první účet nebo investici a nastavíte heslo. Zabere asi tři minuty. | Choose what to track, add a first account or investment and set a password. It takes about three minutes. |
| `firstRun.choice.privacy` (new, only if D left no phone privacy sentence) | Data jsou šifrovaná a zůstávají jen v tomto telefonu. | Your data is encrypted and stays on this phone only. |

The phone keeps its own `lead` and `demoText` because the desktop's (`auth:firstRun.lead`, `auth:firstRun.demo.text`) are written for a card half a desktop wide and run to three or four lines on a phone, which breaks the budget above.

- [ ] **Step 2: `ChoiceScreen` render, top to bottom.** Remove the `OWN_POINTS` / `DEMO_POINTS` constants, the `ownPoints` list, `Points`, and the imports that become unused (`Check`, `DemoAvatar`, `DEMO_PERSONA`). Keep `lastOpened`, `chooseRestore`, `confirmRestore`, `busy`, `opening`, `returning`, the `RestoreBackupSheet` and every `data-testid`.

- Scroller: unchanged outer `div` (`h-full overflow-y-auto overscroll-contain bg-canvas text-m-body text-ink-2`, `data-testid="mobile-first-run-choice"`). Inner column: `mx-auto w-full max-w-[480px] px-5 pb-[calc(1rem+var(--safe-bottom))] pt-[calc(var(--safe-top)+0.5rem)]` (the top 44 pt are no longer kept free for a floating menu; delete that comment).
- Top row: `div` `mb-4 flex min-h-11 items-center justify-between gap-3` holding the brand (today's `MoonMark` + "moony" `text-m-title` + `auth:onboarding.brandTagline` `text-m-caption text-ink-4`, unchanged) and `{languagePicker}` on the right.
- `h1` `m-0 text-m-title-lg text-ink`: `t('firstRun.title')`. `p` `mb-4 mt-2 text-m-lead text-ink-3`: `tm('firstRun.choice.lead')`.
- **Sample card first**: `section` `data-testid="mobile-choice-demo"`, classes `cn('mb-3 rounded-[15px] px-4 pb-4 pt-3.5', DEMO_OUTLINE)`:
  - `h2` `m-0 mb-1 text-m-section text-ink`: `returning ? t('firstRun.demo.continueTitle') : t('firstRun.demo.title')`;
  - `p` `m-0 mb-3 text-m-lead text-ink-3`: `returning ? lastOpened : tm('firstRun.choice.demoText')`;
  - `<SamplePeek />`;
  - the one dark button: `Button` (default variant, dark material), `className={primaryButton}`, `disabled={busy || restoring}`, `loading={opening}`, `onClick={() => openDemoMutation.mutate(language)}`, label as today (`opening` / `continue` / `open`, with the turning `RefreshCw` while opening);
  - when `returning`: today's "Začít znovu s původními daty" `textLink` button (`data-testid="mobile-choice-restart"`), unchanged.
- **Own card second**: `section` `data-testid="mobile-choice-own"`, classes `mb-3 rounded-[15px] border border-line bg-paper px-4 pb-4 pt-3.5 shadow-e1`: `h2` as above with `t('firstRun.own.title')`; `p` `m-0 mb-3 text-m-lead text-ink-3` with `tm('firstRun.choice.ownText')`; `Button variant="secondary" className={primaryButton}` (light, paper with `line-strong`), `disabled={busy || restoring}`, `onClick={() => enterWizard({ from: 'choice', path: 'new' })}`, label `t('firstRun.own.button')`.
- Privacy line: `p` `m-0 mt-3.5 flex items-center justify-center gap-1.5 text-center text-m-sub font-500 text-ink-3` with lucide `Lock` imported as `LockIcon` (`size-3.5 shrink-0 text-ink-4`, `aria-hidden`) and D's phone privacy sentence (or `tm('firstRun.choice.privacy')`).
- "Already use Moony": `p` `m-0 mt-2 text-center text-m-sub text-ink-4` with today's lead (`otherDeviceLead` with sync, else `restoreLead`), then one `div` `flex flex-wrap items-center justify-center gap-x-1` holding the join link (only with `syncFeature`, `data-testid="first-run-join-sync"`), a `span aria-hidden className="text-ink-5"` "·" between the two when both show, and the restore link (`data-testid="first-run-restore-backup"`). Both links use a local constant
  `const inlineLink = 'inline-flex min-h-11 items-center px-1 text-m-sub font-semibold text-ink-2 underline decoration-line-hover underline-offset-[3px] [-webkit-touch-callout:none] active:text-ink disabled:pointer-events-none disabled:opacity-45';`
  with `disabled={busy || restoring}` and today's handlers. The two links now share one 44 pt row instead of two stacked rows.
- Update the component's doc comment: the sample first with the only dark button and a picture of its Overview (spec 2026-12-06 G, D1), the own profile second with a light button, one privacy sentence, the language picker in the page's top row (it scrolls with the page), the fit targets of this task.

- [ ] **Step 3: `Lock.tsx`.** In the `wizardActive` branch build the picker once:

```tsx
const languagePicker = (
  <LanguageSelect
    className="pointer-events-auto h-11 text-m-note"
    showFormatSample={false}
    value={selectedLanguage}
    onChange={handleLanguageChange}
    disabled={updateProfile.isPending || replacingData || openDemoMutation.isPending}
  />
);
```

Render the floating `header` (unchanged classes) only when `screen !== 'choice'`, with `{languagePicker}` inside, and mount `<ChoiceScreen language={selectedLanguage} languagePicker={languagePicker} />`. Add one comment line at the header: the choice screen carries the picker in its own top row and scrolls it with the page (spec 2026-12-06 G); the intro and the wizard keep it floating.

- [ ] **Step 4: Remove what no one reads any more.** For each of `firstRun.own.points`, `firstRun.demo.points`, `firstRun.demo.peekText`, `firstRun.own.peekTitle`, `firstRun.own.peekText`, `firstRun.lead`, `firstRun.demo.text`, run `grep -rn "<key>" src --include='*.ts' --include='*.tsx'` (keys are also built with template strings: grep the prefix, e.g. `firstRun.own.points`). Delete from `auth.json` in all ten locales only a key with no reader left (the desktop `FirstRunChoice.tsx`, as package D left it, may still read some; then they stay).

- [ ] **Step 5: Docs.** `docs/design-system/README.md`: rewrite the "Choice screen" row (sample card first on the dashed outline with the picture `SamplePeek` and the only dark button; the own-profile card on paper with a `secondary` button; one privacy sentence with a 14 pt lock; the two "already use" links on one line; the language picker in the top row, scrolling with the page; fit targets 844 pt everything, 667 pt both buttons, tile row dropped under 700 pt of height). In the "Lock and first run" paragraph and the Onboarding row, change "primary for the own profile, `variant="outline"` for the demo" and any "floats" wording to the new order and picker placement.

- [ ] **Step 6: Look at it.** Start nothing new for this: if a phone shell is already running (see Task 5), open `/auth` at 390 × 844 and 375 × 667 and check the fit table; otherwise leave it to Task 5.

- [ ] **Step 7: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/mobile/pages/first-run/ChoiceScreen.tsx src/mobile/pages/Lock.tsx src/i18n/locales/*/mobile.json src/i18n/locales/*/auth.json docs/design-system/README.md
git commit -m "feat(first-impression): phone first run leads with the sample and fits one screen

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

(Leave `auth.json` out of `git add` if Step 4 deleted nothing.)

---

### Task 3: The sample card asks its questions

**Files:**

- Create: `src/mobile/lib/demo-questions.ts`, `src/mobile/lib/demo-questions.test.ts`
- Modify: `src/mobile/components/demo/DemoCard.tsx` (whole file, 39 lines)
- Modify: `src/i18n/locales/*/mobile.json` (ten locales)
- Modify: `docs/design-system/README.md` (the "Demo card" row near `:838`)

**Interfaces:**

- Consumes: `MenuPreferences` (`@shared/schema`, with D's optional `bankAccounts`); `routes` (`@/mobile/shell/routes`); `useAuth()` (`user`, `closeDemoMutation`); `EntityRows`, `EntityRow`, `RowChip` (`@/mobile/components/EntityRow`); `dashboard:demoWelcome.links.{cashflow,stocks,projection}` (existing titles).
- Produces: `type DemoQuestionKey = 'cashflow' | 'stocks' | 'projection'`; `interface DemoQuestion { key: DemoQuestionKey; href: string }`; `interface DemoQuestionDef extends DemoQuestion { shown: (prefs: MenuPreferences | null | undefined) => boolean }`; `DEMO_QUESTIONS: readonly DemoQuestionDef[]`; `demoQuestions(prefs: MenuPreferences | null | undefined, defs?: readonly DemoQuestionDef[]): DemoQuestion[]`.

- [ ] **Step 1: Write the failing test** `src/mobile/lib/demo-questions.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { MenuPreferences } from '@shared/schema';
import { routes } from '@/mobile/shell/routes';
import { DEMO_QUESTIONS, demoQuestions, type DemoQuestionDef } from './demo-questions';

const all: MenuPreferences = {
  loans: true,
  insurance: true,
  investments: true,
  bonds: true,
  realEstate: true,
  crypto: true,
  otherAssets: true,
  bankAccounts: true,
};

describe('demoQuestions', () => {
  it('asks where the money goes and how the stocks do, in that order', () => {
    expect(demoQuestions(all)).toEqual([
      { key: 'cashflow', href: routes.cashflow },
      { key: 'stocks', href: routes.stocks },
    ]);
  });

  it('asks both when no preferences are stored', () => {
    expect(demoQuestions(undefined).map((q) => q.key)).toEqual(['cashflow', 'stocks']);
    expect(demoQuestions(null).map((q) => q.key)).toEqual(['cashflow', 'stocks']);
  });

  it('leaves out the stocks question when stocks are not tracked', () => {
    expect(demoQuestions({ ...all, investments: false }).map((q) => q.key)).toEqual(['cashflow']);
  });

  it('leaves out the cashflow question when "Účty a cashflow" is off', () => {
    expect(demoQuestions({ ...all, bankAccounts: false }).map((q) => q.key)).toEqual(['stocks']);
  });

  it('has no projection question until the phone has a Projection screen', () => {
    expect(DEMO_QUESTIONS.map((q) => q.key)).not.toContain('projection');
  });

  it('lists a question added to the data after the others (how package H adds Projection)', () => {
    const withProjection: DemoQuestionDef[] = [
      ...DEMO_QUESTIONS,
      { key: 'projection', href: '/projection', shown: () => true },
    ];
    expect(demoQuestions(all, withProjection).map((q) => q.key)).toEqual([
      'cashflow',
      'stocks',
      'projection',
    ]);
  });
});
```

- [ ] **Step 2: Run it; expect the failure**

Run: `npx vitest run src/mobile/lib/demo-questions.test.ts`
Expected: FAIL, `Failed to resolve import "./demo-questions"`.

- [ ] **Step 3: Implement** `src/mobile/lib/demo-questions.ts`:

```ts
import type { MenuPreferences } from '@shared/schema';
import { routes } from '@/mobile/shell/routes';

/**
 * The questions the sample's Přehled card answers (spec 2026-12-06 G, item 7; the desktop's welcome
 * card asks the same three): each opens the screen that answers it. Data, so the Projection question
 * is one more entry once the phone has that screen (package H).
 */
export type DemoQuestionKey = 'cashflow' | 'stocks' | 'projection';

export interface DemoQuestion {
  key: DemoQuestionKey;
  href: string;
}

export interface DemoQuestionDef extends DemoQuestion {
  /** The question is asked while the area its screen belongs to is tracked. */
  shown: (prefs: MenuPreferences | null | undefined) => boolean;
}

export const DEMO_QUESTIONS: readonly DemoQuestionDef[] = [
  { key: 'cashflow', href: routes.cashflow, shown: (prefs) => prefs?.bankAccounts !== false },
  { key: 'stocks', href: routes.stocks, shown: (prefs) => prefs?.investments !== false },
];

/** The questions to show, in the data's order, for the sample's menu preferences. */
export function demoQuestions(
  prefs: MenuPreferences | null | undefined,
  defs: readonly DemoQuestionDef[] = DEMO_QUESTIONS
): DemoQuestion[] {
  return defs.filter((def) => def.shown(prefs)).map(({ key, href }) => ({ key, href }));
}
```

- [ ] **Step 4: Run it; expect a pass**

Run: `npx vitest run src/mobile/lib/demo-questions.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Strings.** Add a `demo` group to `mobile.json` in all ten locales:

| Key | cs | en |
|---|---|---|
| `demo.cardLead` | Alex Meyer je smyšlený, ceny akcií a kurzy jsou skutečné. Začněte otázkou: | Alex Meyer is made up; stock prices and exchange rates are real. Start with a question: |
| `demo.questions.cashflow` | Cashflow · příjmy a výdaje po kategoriích | Cashflow · income and spending by category |
| `demo.questions.stocks` | Akcie · pozice a výnos od nákupu | Stocks · positions and return since purchase |
| `demo.questions.projection` | Projekce · čisté jmění za dvacet let | Projection · net worth in twenty years |

`demo.questions.projection` has no reader until H adds the question; it is added now so H's change stays one line. The prototype's "rok příjmů a výdajů" is not used: Cashflow opens on the newest month (A3), not on a year.

- [ ] **Step 6: `DemoCard`.** Structure:

- Root `section` unchanged (`data-testid="mobile-demo-card"`, `cn('mb-3.5 rounded-[15px] px-4 pb-1.5 pt-3.5', DEMO_OUTLINE)`), the head row unchanged (dashed `common:demo.badge` mark and `h2` `common:demo.popoverTitle`).
- `p` `m-0 mb-2.5 mt-1.5 text-m-sub text-ink-3`: `tm('demo.cardLead')`.
- `EntityRows className="mb-1"` with one `EntityRow` per `demoQuestions(user?.menuPreferences)`: `chip={<RowChip square><Icon strokeWidth={1.75} /></RowChip>}` from `const QUESTION_ICON: Record<DemoQuestionKey, LucideIcon> = { cashflow: ChartColumn, stocks: TrendingUp, projection: LineChart }`, `title={td(\`demoWelcome.links.${q.key}\`)}`, `sub={tm(\`demo.questions.${q.key}\`)}`, `href={q.href}`, `from={tm('tabs.overview')}` (Akcie's back button then says "Přehled"), `wrap`, `chevron`, `key={q.key}`. When the list is empty (both areas off), the `EntityRows` is not drawn.
- The quiet link: `button type="button"` with `inline-flex min-h-11 items-center px-0.5 text-m-sub font-semibold text-ink-2 underline decoration-line-hover underline-offset-[3px] [-webkit-touch-callout:none] active:text-ink disabled:pointer-events-none disabled:opacity-45`, `disabled={closeDemoMutation.isPending}`, `onClick={() => closeDemoMutation.mutate('ownProfile')}`, label `tc('demo.createProfile')`, `data-testid="mobile-demo-create-profile"`. The full-width primary goes.
- The "Ukázka" pill in the nav bar and its sheet (`DemoPill`, `DemoSheet`, `DemoActionRows`) are not touched.
- Doc comment: the sample notice at the top of Přehled (not dismissable); its questions as rows from `demoQuestions`, the way to an own profile as a quiet link, the pill's sheet still holding the full set of actions.

- [ ] **Step 7: Docs.** README §13 "Demo card" row: a dashed "Ukázka" badge, the title, one sentence, the questions as entity rows with a square chip and a chevron (Cashflow, Akcie; Projection once the phone has it; from `mobile/lib/demo-questions.ts`), and "Založit vlastní profil" as a quiet text link with a 44 pt hit area. Not dismissable; the pill's sheet unchanged.

- [ ] **Step 8: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/mobile/lib/demo-questions.ts src/mobile/lib/demo-questions.test.ts src/mobile/components/demo/DemoCard.tsx src/i18n/locales/*/mobile.json docs/design-system/README.md
git commit -m "feat(first-impression): sample card on the phone asks its questions

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 4: "Importovat výpis" leads on an account without transactions

**Files:**

- Modify: `src/mobile/lib/account-detail.ts`, `src/mobile/lib/account-detail.test.ts`
- Modify: `src/mobile/components/ButtonPair.tsx`
- Modify: `src/mobile/pages/finance/AccountDetail.tsx` (doc comment near `:140-155`; `manual` and `hasTransactions` at `:312-317`; `actions` at `:322-336`; the `···` items at `:356-367`; the ledger at `:460-474`)
- Modify: `src/i18n/locales/*/mobile.json` (ten locales)
- Modify: `docs/design-system/mobile.css` (after `.m-btn-pair--stack`, near `:725`), `docs/design-system/README.md` (the "Button pair" row near `:774`)

**Interfaces:**

- Consumes: `useAccountDetail(id)` (`history`, `historyLoaded`); `accountDetailSub(...).manual`; `useImportSheet().openImport`; `ScaledEmptyState` (`@/mobile/components/Scaled`).
- Produces: `type TransactionState = 'unknown' | 'none' | 'some'`; `transactionState(args: { loaded: boolean; count: number }): TransactionState`; `type AccountAction = 'record' | 'import' | 'addTransaction'`; `interface AccountActions { primary: AccountAction; secondary: readonly [AccountAction] | readonly [AccountAction, AccountAction]; menu: readonly AccountAction[] }`; `accountActions(args: { transactions: TransactionState; manual: boolean }): AccountActions`; `export interface PairButton` and `ButtonStack({ primary, secondary, className }: { primary: PairButton; secondary: readonly [PairButton, PairButton]; className?: string })` in `ButtonPair.tsx`.

- [ ] **Step 1: Write the failing tests.** Append to `src/mobile/lib/account-detail.test.ts` (extend the import to `accountActions, accountDetailSub, hasMonthlyAverage, transactionState, type AccountAction, type TransactionState`):

```ts
describe('transactionState', () => {
  it('is unknown until the history has loaded (or when it failed)', () => {
    expect(transactionState({ loaded: false, count: 0 })).toBe('unknown');
  });

  it('is none for a loaded empty history and some otherwise', () => {
    expect(transactionState({ loaded: true, count: 0 })).toBe('none');
    expect(transactionState({ loaded: true, count: 3 })).toBe('some');
  });
});

describe('accountActions', () => {
  it('leads with the import on an account without transactions, whatever its kind', () => {
    const empty = { primary: 'import', secondary: ['record', 'addTransaction'], menu: [] };
    expect(accountActions({ transactions: 'none', manual: true })).toEqual(empty);
    expect(accountActions({ transactions: 'none', manual: false })).toEqual(empty);
  });

  it('keeps a hand-kept account with payments as it is: new payment beside, import in ···', () => {
    expect(accountActions({ transactions: 'some', manual: true })).toEqual({
      primary: 'record',
      secondary: ['addTransaction'],
      menu: ['import'],
    });
  });

  it('keeps an imported account as it is: import beside, new payment in ···', () => {
    expect(accountActions({ transactions: 'some', manual: false })).toEqual({
      primary: 'record',
      secondary: ['import'],
      menu: ['addTransaction'],
    });
  });

  it("shows today's buttons while it is not known whether there are payments", () => {
    expect(accountActions({ transactions: 'unknown', manual: true })).toEqual(
      accountActions({ transactions: 'some', manual: true })
    );
    expect(accountActions({ transactions: 'unknown', manual: false })).toEqual(
      accountActions({ transactions: 'some', manual: false })
    );
  });

  it('offers each action exactly once, on a button or in ···', () => {
    const states: TransactionState[] = ['unknown', 'none', 'some'];
    for (const transactions of states) {
      for (const manual of [true, false]) {
        const { primary, secondary, menu } = accountActions({ transactions, manual });
        const offered: AccountAction[] = [primary, ...secondary, ...menu];
        expect([...offered].sort()).toEqual(['addTransaction', 'import', 'record']);
      }
    }
  });
});
```

- [ ] **Step 2: Run it; expect the failure**

Run: `npx vitest run src/mobile/lib/account-detail.test.ts`
Expected: FAIL, `accountActions is not a function` / `transactionState is not a function` (the seven existing tests still pass).

- [ ] **Step 3: Implement.** Append to `src/mobile/lib/account-detail.ts`:

```ts
/** Whether the account has payments: `unknown` until its complete history has loaded (or when it failed). */
export type TransactionState = 'unknown' | 'none' | 'some';

export function transactionState(args: { loaded: boolean; count: number }): TransactionState {
  if (!args.loaded) return 'unknown';
  return args.count > 0 ? 'some' : 'none';
}

/** The three ways to put data into an account. */
export type AccountAction = 'record' | 'import' | 'addTransaction';

export interface AccountActions {
  /** The dark button. */
  primary: AccountAction;
  /** Light buttons: one shares the primary's row, two sit in a row under a full-width primary. */
  secondary: readonly [AccountAction] | readonly [AccountAction, AccountAction];
  /** What `···` offers of the three, after "Upravit účet". */
  menu: readonly AccountAction[];
}

/**
 * The account detail's buttons under its hero (spec 2026-12-06 G, item 6, audit O4). An account
 * without payments is filled fastest by a statement, so "Importovat výpis" leads whatever the
 * account's kind, with "Změnit zůstatek" and "Přidat transakci" beside it and nothing in `···`. With
 * payments, or while that is not known yet, the buttons stay as they were (C14): "Změnit zůstatek"
 * leads; a hand-kept account adds its payments one by one, so "Přidat transakci" is beside it and
 * the import waits in `···`; an imported account keeps the import beside it.
 */
export function accountActions(args: {
  transactions: TransactionState;
  manual: boolean;
}): AccountActions {
  if (args.transactions === 'none') {
    return { primary: 'import', secondary: ['record', 'addTransaction'], menu: [] };
  }
  return args.manual
    ? { primary: 'record', secondary: ['addTransaction'], menu: ['import'] }
    : { primary: 'record', secondary: ['import'], menu: ['addTransaction'] };
}
```

- [ ] **Step 4: Run it; expect a pass**

Run: `npx vitest run src/mobile/lib/account-detail.test.ts`
Expected: PASS (14 tests).

- [ ] **Step 5: `ButtonStack`.** In `src/mobile/components/ButtonPair.tsx` export the `PairButton` interface and add:

```tsx
/**
 * A full-width primary over a row of two secondaries (`.m-btn-pair--lead`): the account without
 * payments, where "Importovat výpis" leads and "Změnit zůstatek" · "Přidat transakci" share the row
 * under it. The same 48 pt buttons and 10 pt gaps as the pair; labels wrap, never overflow.
 */
export function ButtonStack({
  primary,
  secondary,
  className,
}: {
  primary: PairButton;
  secondary: readonly [PairButton, PairButton];
  className?: string;
}) {
  return (
    <div className={cn('mb-3.5 grid grid-cols-2 gap-2.5', className)}>
      <Button
        className={cn(PAIR_BUTTON, 'col-span-2')}
        onClick={primary.onClick}
        disabled={primary.disabled}
      >
        <primary.icon strokeWidth={1.75} aria-hidden />
        {primary.label}
      </Button>
      {secondary.map((button) => (
        <Button
          key={button.label}
          variant="secondary"
          className={PAIR_BUTTON}
          onClick={button.onClick}
          disabled={button.disabled}
        >
          <button.icon strokeWidth={1.75} aria-hidden />
          {button.label}
        </Button>
      ))}
    </div>
  );
}
```

Also update `ButtonPair`'s doc comment, which names the account detail's pair: "the account detail's two buttons once it has payments (`ButtonStack` before)".

- [ ] **Step 6: `AccountDetail`.**

1. Replace `const hasTransactions = !historyLoaded || history.length > 0;` and the comment above `manual` with:

```tsx
  // Whether the account has payments decides its buttons (accountActions, spec 2026-12-06 G):
  // without any, "Importovat výpis" leads whatever the account's kind
  const manual = sub?.manual ?? false;
  const transactions = transactionState({ loaded: historyLoaded, count: history.length });
  const buttons = accountActions({ transactions, manual });
```

2. Replace the `actions` element with a lookup and a choice of layout:

```tsx
  const action: Record<AccountAction, PairButton> = {
    record: { label: t('account.record'), icon: Pencil, onClick: () => setSheet('record') },
    import: { label: t('account.import'), icon: Upload, onClick: importStatement },
    addTransaction: {
      label: tb('transaction.add'),
      icon: Plus,
      onClick: () => setSheet('addTransaction'),
    },
  };
  // Under the hero (D8): a full-width import over the other two on an empty account, else the pair
  const actions =
    account &&
    (buttons.secondary.length === 2 ? (
      <ButtonStack
        primary={action[buttons.primary]}
        secondary={[action[buttons.secondary[0]], action[buttons.secondary[1]]]}
      />
    ) : (
      <ButtonPair primary={action[buttons.primary]} secondary={action[buttons.secondary[0]]} />
    ));
```

(`importStatement` is declared before this block, as today.) Imports: `ButtonStack`, `type PairButton` from `@/mobile/components/ButtonPair`; `accountActions`, `transactionState`, `type AccountAction` from `@/mobile/lib/account-detail`; `List` from `lucide-react`.

3. In the `···` menu replace the `manual ? … : …` block (`{/* What the buttons under the hero do not hold (C14) */}`) with, under the same comment:

```tsx
              {buttons.menu.map((key) => {
                const Icon = action[key].icon;
                return (
                  <RowMenuItem key={key} onSelect={action[key].onClick}>
                    <Icon strokeWidth={1.75} aria-hidden />
                    {action[key].label}
                  </RowMenuItem>
                );
              })}
```

4. Replace `{hasTransactions ? (<LedgerSection … />) : null}` with: the `LedgerSection` when `transactions !== 'none'` (unchanged props), else

```tsx
            <ScaledEmptyState
              bare
              icon={<List />}
              title={t('account.noTransactions.title')}
              description={t('account.noTransactions.text')}
              className="px-5 py-8"
            />
```

with no action (the import is the button above it).

5. Update the page's doc comment (near `:142`): "the buttons under the hero (`accountActions`: on an account without payments the import leads, with the balance and a new payment beside it; otherwise the balance leads beside the import, or beside a new payment on a hand-kept account)", and "an account without payments says so under its buttons".

- [ ] **Step 7: Strings.** `mobile.json`, ten locales:

| Key | cs | en |
|---|---|---|
| `account.noTransactions.title` | Zatím žádné transakce | No transactions yet |
| `account.noTransactions.text` | Naimportujte výpis za poslední rok a hned uvidíte, kam šly peníze. | Import a statement for the last year and see right away where the money went. |

- [ ] **Step 8: Docs.** `docs/design-system/mobile.css`, after `.m-btn-pair--stack + .m-btn--block`:

```css
/* A full-width primary over the pair's row (the account without payments: Importovat výpis over
   Změnit zůstatek · Přidat transakci). */
.m-btn-pair--lead > .m-btn:first-child { grid-column: 1 / -1; }
```

README §13 "Button pair" row: the pair's buttons follow `accountActions`; on an account without payments the primary is "Importovat výpis", full width (`.m-btn-pair--lead`, `ButtonStack`), with "Změnit zůstatek" and "Přidat transakci" in the row under it and nothing of the three in `···`; with payments the pair is as before ("Změnit zůstatek" with "Importovat výpis", or with "Přidat transakci" on a hand-kept account, the third in `···`). Also correct the row's stale label "Zaznamenat zůstatek" to "Změnit zůstatek".

- [ ] **Step 9: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/mobile/lib/account-detail.ts src/mobile/lib/account-detail.test.ts src/mobile/components/ButtonPair.tsx src/mobile/pages/finance/AccountDetail.tsx src/i18n/locales/*/mobile.json docs/design-system/mobile.css docs/design-system/README.md
git commit -m "feat(first-impression): statement import leads on a phone account without payments

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 5: Live check on the phone shell, changelog

**Files:**

- Modify: `CHANGELOG.md` (`## [Unreleased]`)

**Interfaces:** consumes the running phone shell; produces no code.

**The shell.** An existing iOS simulator debug build of the app, with Vite serving the frontend with `TAURI_ENV_PLATFORM=ios` on that build's dev port, driven from a browser tab sized to the phone (390 × 844 unless a step says otherwise). The shell starts on a profile folder with no Moony data for the first-run steps (erase the app's data, or use a fresh simulator). Never type the owner's real password; this walk needs none (the sample has no password, and the own profile created in step 9 is a throwaway with a generated test password recorded nowhere but the session).

- [ ] **Step 1: First run at 390 × 844, Czech, light, 100 % text.** Intro → choice. Expected: brand on the left and the language picker on the right in one top row; "Jak chcete začít?" and one line or two under it; the dashed sample card first with "Vyzkoušet na ukázkových datech", its sentence, the picture (Čisté jmění 318 420 €, ▲ 128 %, a rising line on an even tint, three tiles Aktiva · Akcie · Cashflow) and the dark "Otevřít ukázku"; the paper own card with "Založit vlastní profil", its sentence and a light "Založit profil"; the lock line "Data jsou šifrovaná a zůstávají jen v tomto telefonu."; "Už Moony používáte…" with "Obnovit ze zálohy" (and "Připojit k synchronizaci" when sync is built in) on one line. Nothing needs scrolling: `document.querySelector('[data-testid="first-run-restore-backup"]').getBoundingClientRect().bottom` is at most `innerHeight` minus the bottom safe area.
- [ ] **Step 2: Language picker.** Scroll the page (drag up): the picker moves away with the brand, nothing floats over the cards. Pick Deutsch: every text on the page switches, the cards still fit at 844 (German runs longest). Back to Čeština.
- [ ] **Step 3: 375 × 667.** Reload at that size. Expected: the tile row of the picture is gone; both "Otevřít ukázku" and "Založit profil" are fully visible without scrolling; the privacy line and the links may need a scroll and are reachable.
- [ ] **Step 4: 360 × 780, German, and 130 % text** (`--m-type-scale: 1.3` on `<html>`). Expected: nothing extends past the screen or scrolls sideways, no label ends in an ellipsis except a tile value, the page scrolls.
- [ ] **Step 5: Dark.** Switch the theme to dark (`data-theme="dark"`): the picture's line, tint, badge and tiles follow the dark tokens; the sample card's dashed outline and the dark button read as in light.
- [ ] **Step 6: Open the sample.** "Otevřít ukázku" → Přehled. Expected: the dashed card first with "Ukázka", "Prohlížíte ukázková data", "Alex Meyer je smyšlený, ceny akcií a kurzy jsou skutečné. Začněte otázkou:", two rows "Kam mizí peníze" (Cashflow · příjmy a výdaje po kategoriích) and "Jak si vedou akcie" (Akcie · pozice a výnos od nákupu), and the underlined "Založit vlastní profil"; no third row; no full-width button in the card. The "Ukázka" pill in the nav bar opens its sheet with its three rows as before.
- [ ] **Step 7: The questions.** Tap "Kam mizí peníze": the Cashflow tab opens. Back to Přehled, tap "Jak si vedou akcie": Akcie opens with "‹ Přehled" as its back button, and back returns to Přehled. In Nastavení → Co sledovat switch investments off: the stocks row leaves the card; switch it on again.
- [ ] **Step 8: Back to the choice.** Pill → "Ukončit ukázku". Expected: the choice shows "Pokračovat v ukázce" with the last-opened sentence, the picture, the dark "Pokračovat v ukázce" and "Začít znovu s původními daty"; at 844 both cards' buttons are visible without scrolling.
- [ ] **Step 9: The import entry.** "Založit profil" → finish the wizard with one account (as package D left it) → Finance → the account. Expected, with no transactions: "Importovat výpis" full width and dark, "Změnit zůstatek" and "Přidat transakci" side by side under it, "Zatím žádné transakce" and its sentence under the stats, and `···` holds Upravit účet, Historie zůstatku, Historie importů, Úročení (only with a rate), Automatická kategorizace and Smazat účet, but none of the three. "Importovat výpis" opens the import sheet over this account. At 360 in German the three labels wrap rather than overflow.
- [ ] **Step 10: After one payment.** "Přidat transakci", save one payment. Expected: the hand-kept account shows today's pair, "Změnit zůstatek" (dark) and "Přidat transakci", with "Importovat výpis" back in `···`; the ledger replaces the "Zatím žádné transakce" note. Delete the payment: the empty layout returns. (An account with an imported statement keeps "Změnit zůstatek" with "Importovat výpis" and "Přidat transakci" in `···`: check on the sample's Běžný účet.)
- [ ] **Step 11: Changelog.** Under `## [Unreleased]`, in the file's style (a `### Changed` heading if none exists yet in that section):

```markdown
- **Phone first run and sample.** The first run now leads with the sample profile and a small
  picture of its Overview, and both choices fit on one screen. The sample's Overview card asks
  "Where does the money go?" and "How are the stocks doing?" and opens the screen that answers each.
  An account without transactions offers "Import statement" as its first button.
```

- [ ] **Step 12: Full gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add CHANGELOG.md
git commit -m "docs(first-impression): changelog for the phone first run, sample card and import entry

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

Report what was not checked: a real iPhone (the owner's device before a store build), Android, and native review of the eight AI-written languages. The package reaches people only with a new App Store build (spec, Rollout).
