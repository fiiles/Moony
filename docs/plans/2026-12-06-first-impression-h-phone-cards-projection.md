# First impression H: phone Finance and Majetek cards, Akcie, Projection: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the phone, Majetek and Finance show one card per class or item (a name, one number, one graphic, at most one short caption), Akcie shows its first positions without scrolling, and a new Projekce screen lets a person try growth and deposits per class without saving anything.

**Architecture:** Every "which graphic, which caption" decision is a pure, tested function (`src/mobile/lib/wealth-cards.ts`, `finance-cards.ts`, `sparkline.ts`, `phone-projection.ts`); the pages only render what those functions return through a small set of new phone components (`EntityCard`, `Sparkline`, `ShareBar`, `MaturityAxis`, `FlowBars`, `ClassBar`, `TrendCard`, `CompactStats`, `SliderRow`). Data comes from the hooks and query keys the pages already use (`usePortfolioHistory`, `useBonds`, `['real-estate-loans', id]`, `['bank-balance-records', id]`, the 30-day transaction window); no new backend command. The projection screen calls the backend calculation with unsaved parameters through `projectionApi.calculate` and package F's shared band module; nothing is written.

**Tech Stack:** React 19 + TypeScript, TanStack Query, wouter, react-i18next (ten locales), Vitest (node environment, pure functions only), Tailwind on the design-system tokens. No Rust change in this package.

**Spec:** `docs/specs/2026-12-06-first-impression-design.md`, package **H** (H1 cards, H2 Akcie, H3 Projection), open points 3, 4 and 5. Prototype: `docs/specs/2026-12-06-first-impression-mobile-prototype.html`, scenes 6 (Záložky, layout "Karty"), 7 (Akcie) and 8 (Projekce, including "Málo dat"); their render functions `wealthClasses`, `wealthHead`, `financeScreen`, `stocksScreen`, `projScreen`, `updateProj` and their `NOTES` entries.

## Global Constraints

- Rules 1–10 of `AGENTS.md`. `invoke()` only in `src/lib/tauri-api.ts` (this package adds no wrapper; it uses `projectionApi` as package F leaves it). This package adds no mutation; the projection screen never writes (rule 7 does not apply to it, and it must not call `projectionApi.saveSettings`).
- Rule 8: every new or changed string in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`); `src/i18n/locales.test.ts` passes (it also measures `mobile:statWide.*` against a half-tile width); a key this package stops using is deleted from all ten. Reuse existing keys where the wording fits (listed per task).
- Rule 9: check `docs/DEPRECATED.md` before copying a pattern (nothing listed there is touched here).
- Rule 10: money stays native first; a converted amount carries "≈" (`useApprox`), summaries are whole (`WHOLE`).
- Phone UI: `docs/design-system/README.md` §13 and `mobile.css`; `text-m-*` roles only (`src/mobile/type-roles.test.ts`), no colour literal (`src/mobile/no-colour-literals.test.ts`; `color-mix(in oklab, var(--…) …)` on tokens is allowed), 44 pt hit areas, Dynamic Type up to "Největší", dark mode through tokens only, no money figure cut by an ellipsis.
- Rows the cards replace keep their tap target (`href`), their long-press menu and its accessible label.
- One writer in the worktree at a time. Commit with explicit paths, never `--no-verify`, never push, never touch `main`.
- Gates before every commit: `npm run lint && npm run typecheck && npm run format:check && npm test`. No Rust changes are planned; if one turns out to be needed, stop and report it instead.
- Commit messages: Conventional Commits, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## File map

| File | Change |
|---|---|
| `docs/design-system/tokens.css`, `src/index.css`, `tailwind.config.ts` | `--s2-tint`, `--s4-tint` in light and dark; Tailwind `s2-tint`, `s4-tint` |
| `src/mobile/lib/sparkline.ts` (+ test) | new: `sparkPaths` |
| `src/mobile/lib/wealth-cards.ts` (+ test) | new: card order, class colours, bar segments, maturities, owner's share, `wealthCard`, `realEstateCardHref` |
| `src/utils/bank-activity.ts` (+ test) | `thisMonthFlow` |
| `src/mobile/lib/finance-cards.ts` (+ test) | new: `sectionLayout`, `accountCard`, `loanCard`, `policyCard` |
| `src/mobile/lib/finance-rows.ts` (+ test) | `accountTrail` and its tests removed (no caller left) |
| `src/mobile/lib/phone-projection.ts` (+ test) | new: `draftSettings`, `hasEdits`, `niceRound`, `depositRange`, `rateRange`, `shownDeposit` |
| `src/mobile/components/EntityCard.tsx` | new: `EntityCard`, `EntityCards`, `ClassChip` |
| `src/mobile/components/Sparkline.tsx`, `ShareBar.tsx`, `MaturityAxis.tsx`, `FlowBars.tsx` | new graphics |
| `src/mobile/components/TrendCard.tsx` | new: segment + 120 pt scrub chart without a hero |
| `src/mobile/components/CompactStats.tsx` | new: the three stats as one line |
| `src/mobile/components/SliderRow.tsx` | new: labelled range input |
| `src/mobile/components/ProjectionRow.tsx` | new: the "Projekce" row on Přehled |
| `src/mobile/components/EntityRow.tsx` | `expanded` prop (`aria-expanded`) |
| `src/mobile/components/Hero.tsx`, `wealth/ClassHero.tsx` | `chartHeight` prop |
| `src/mobile/components/wealth/AllocationBar.tsx` → `ClassBar.tsx` | replaced: one segment per class, fixed colours, no fold, tap scrolls |
| `src/mobile/hooks/use-wealth.ts` | one-year class trends, live maturities, owner's share, property ids |
| `src/hooks/use-bank-account-activity.ts` | `AccountActivity.month` |
| `src/mobile/hooks/use-finance.ts` | `balanceLines` (savings accounts, one year) |
| `src/mobile/hooks/use-phone-projection.ts` | new: stored band, edits, edited band |
| `src/mobile/pages/Wealth.tsx` | header bar + class cards |
| `src/mobile/pages/RealEstate.tsx` | new: Nemovitosti class page (today's property rows moved here) |
| `src/mobile/pages/Finance.tsx` | account, loan, policy cards; rows from six; "Vývoj hotovosti" under the accounts |
| `src/mobile/pages/Stocks.tsx` | lower chart, compact stats line |
| `src/mobile/pages/Projection.tsx` | new screen |
| `src/mobile/pages/Overview.tsx` | `ProjectionRow` under the stats |
| `src/mobile/components/demo/DemoCard.tsx` (or where G put the question list) | third question → Projekce |
| `src/mobile/shell/routes.ts` (+ test), `MobileShell.tsx` | `routes.projection`, `routes.realEstateList` |
| `src/i18n/locales/*/mobile.json` | new and removed keys, ten locales |
| `docs/design-system/README.md`, `mobile.css`, `mobile.html`, `CHANGELOG.md` | docs |

## Dependencies

H is built last, after A–G, in the same worktree. Before starting, read the merged plans of A, D, F and G (their **Produces**) and the current code of the files below; where a name differs from the expectation written here, use the merged name and keep the behaviour.

- **A (ranges, fill):** A's one-year default and its remembered range apply to the Majetek hero and the Finance trend; this plan keeps whatever A put in `Wealth.tsx` / `Finance.tsx` for the period (`useRemembered`, or A's replacement) and moves it, unchanged, into the new layout. A4's even area fill is a token (expected: `--chart-area` redefined as the even tint, or a new fill token A names); `Sparkline` fills with that token. A5's folded-label change in `allocationSlices` no longer reaches Majetek: `ClassBar` does not fold (the Overview ring still does).
- **B (first day):** B may change the empty states of Majetek and Finance and the order of Přehled (Začínáme on top). Keep B's empty states as they are; `ProjectionRow` goes right after the stats, wherever B left them.
- **D (menu preference):** `MenuPreferences.bankAccounts` (optional in TypeScript, default on). Expected in `Finance.tsx` as `const showAccounts = user?.menuPreferences?.bankAccounts ?? true;` hiding the Účty section. Keep it: with it off, Finance shows neither the account cards nor "Vývoj hotovosti", and Majetek shows no Hotovost card.
- **F (projection):** H3 consumes, expected in F's shared module (expected path `src/utils/projection-band.ts`):
  - `ProjectionInput.settings?: ProjectionSettings[]` in `src/lib/tauri-api.ts`: unsaved parameters the backend uses instead of the stored `projection_settings` rows;
  - `fetchProjectionBand(input: Omit<ProjectionInput, 'rateShift'>, reportCurrency: string): Promise<ProjectionBand>` with `ProjectionBand = { lo; mid; hi: PortfolioProjection }` (the three runs at −2, 0, +2 p. b.);
  - `bandChartPoints(band: ProjectionBand, monthlyContributions: number, monthsPerPoint: number): BandPoint[]`;
  - `isTooLittleData(band: ProjectionBand, params: readonly ClassParams[]): boolean`;
  - `promptAmounts(currency: string): number[]` (three amounts) and `promptClass(params: readonly ClassParams[]): ProjectionClassKey` (the class the prompt names);
  - the prompt strings (expected `reports:projection.prompt.title`, `.text`, `.amount` with `{{amount}}`);
  - `projectionSummary(band, params, toReport)` returning `{ today, projected, delta, lo, hi, contributions, returns, monthly, weightedRate }`. If F's module does not export it, Task 8 adds it there (moving the desktop page's inline arithmetic so both pages call it; code in Task 8).
  - The query key F uses for the stored-parameter band, so the phone shares that cache entry.
- **G (sample card):** G turns the sample card's three questions into data and hides the third ("Co bude za dvacet let" → Projection) until H ships. Task 9 adds or un-hides that entry, pointing at `routes.projection`.
- Leaves to nobody: Android follows the phone design as today.

---

### Task 1: Two class tints as design-system tokens

**Files:**
- Modify: `docs/design-system/tokens.css` (light block after `--s4`, dark block after `--s4`)
- Modify: `src/index.css` (the same two blocks; `src/index.test.ts` checks that both files match)
- Modify: `tailwind.config.ts` (colours, after `s4`)
- Modify: `docs/design-system/README.md` (§2 token table after `--s4`; the series rule rows at `:62` and `:143`)

**Interfaces:**
- Produces: CSS `--s2-tint`, `--s4-tint` (both themes); Tailwind `bg-s2-tint`, `bg-s4-tint`.

The prototype's 50 % mixes of `s2` and `s4` with paper land ΔE 3.4 from `s4` (light), so they would not tell Krypto from Ostatní aktiva. The plan uses a lighter, more saturated `s2` step and the half-way `s4` step instead (ΔE measured in OKLab ×100):

| Token | Light | Dark | Nearest series, ΔE |
|---|---|---|---|
| `--s2-tint` | `#8f95e0` | `#5c62c8` | light `s4` 8.1, `s3` 12.5; dark `s4` 10.1, `s3` 11.5 |
| `--s4-tint` | `#d2d3e4` | `#3b3c58` | light `s4` 13.0; dark `s4` 10.6 |

Six classes in one indigo family cannot all stay ΔE ≥ 15 apart; the Majetek bar therefore always carries its legend with the share written, a 1 px paper gap between segments, and each card repeats its colour on its icon chip.

- [ ] **Step 1: Run the parity test before the change** — `npx vitest run src/index.test.ts` — expect PASS.
- [ ] **Step 2: Add the tokens.** Light blocks (`tokens.css` and `index.css`):

```css
  --s2-tint: #8f95e0;       /* Majetek only: Krypto (a tint of s2) */
  --s4-tint: #d2d3e4;       /* Majetek only: Dluhopisy (a tint of s4) */
```

Dark blocks:

```css
  --s2-tint: #5c62c8;
  --s4-tint: #3b3c58;
```

`tailwind.config.ts`, after `s4: "var(--s4)",`: `"s2-tint": "var(--s2-tint)",` and `"s4-tint": "var(--s4-tint)",`.

- [ ] **Step 3: README.** §2 table, two rows after `--s4`: `| --s2-tint | #8f95e0 | #5c62c8 | Majetek's sixth-class colours: Krypto |` and `| --s4-tint | #d2d3e4 | #3b3c58 | … Dluhopisy |`. In the rows at `:62` and `:143` add: "Exception: the phone's Majetek bar gives each of its six classes a fixed colour (s1–s4 and the two tints) and does not fold; its legend writes every share."
- [ ] **Step 4: Run** `npx vitest run src/index.test.ts` — expect PASS. Then the gates.
- [ ] **Step 5: Commit**

```bash
git add docs/design-system/tokens.css src/index.css tailwind.config.ts docs/design-system/README.md
git commit -m "feat(design-system): two class tints for the phone's Majetek bar"
```

---

### Task 2: Majetek card rules as pure functions

**Files:**
- Create: `src/mobile/lib/sparkline.ts`, `src/mobile/lib/sparkline.test.ts`
- Create: `src/mobile/lib/wealth-cards.ts`, `src/mobile/lib/wealth-cards.test.ts`

**Interfaces:**
- Consumes: `LinePoint` (`@/components/charts/MoonyLineChart`), `pointsChange` (`./class-trend`), `PeriodChange` (`./change`), `WealthClass` (`./wealth-rows`), `allocationPercents` (`@/utils/allocation-percent`), `ConvertFn` (`@shared/fx`), `recordCurrency` (`@shared/currencies`), `routes`, `propertyPath` (`@/mobile/shell/routes`).
- Produces:
  - `sparkPaths(points: readonly LinePoint[], width: number, height: number, step?: boolean): { line: string; area: string } | null`
  - `WEALTH_CARD_ORDER: readonly WealthClass[]`, `CLASS_COLOR: Record<WealthClass, string>`
  - `ClassSegment { key: WealthClass; label: string; value: number; color: string; percent: number }`, `wealthBarSegments(values, unknown, labels): ClassSegment[]`
  - `maturityDots(maturities: readonly number[], todaySec: number): number[]`
  - `MaturityYears`, `maturityYears(maturities: readonly number[], todaySec: number): MaturityYears | null`
  - `OwnShareInput`, `realEstateOwnShare(properties: readonly OwnShareInput[], excludePersonal: boolean, convert: ConvertFn): number | null`
  - `CardGraphic`, `CardCaption`, `WealthCardInput`, `wealthCard(input: WealthCardInput): { graphic: CardGraphic; caption: CardCaption }`
  - `realEstateCardHref(propertyIds: readonly string[]): string`

- [ ] **Step 1: Write `src/mobile/lib/sparkline.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { sparkPaths } from './sparkline';

describe('sparkPaths', () => {
  it('draws the line inside 2 px of air and closes the area at the bottom', () => {
    const paths = sparkPaths(
      [
        { t: 0, value: 1 },
        { t: 10, value: 3 },
      ],
      100,
      32
    );
    expect(paths).toEqual({ line: 'M0 30 L100 2', area: 'M0 30 L100 2 L100 32 L0 32 Z' });
  });

  it('puts a flat series in the middle', () => {
    expect(
      sparkPaths(
        [
          { t: 0, value: 5 },
          { t: 10, value: 5 },
        ],
        100,
        32
      )?.line
    ).toBe('M0 16 L100 16');
  });

  it('holds each value until the next point as a step line', () => {
    expect(
      sparkPaths(
        [
          { t: 0, value: 1 },
          { t: 5, value: 3 },
          { t: 10, value: 3 },
        ],
        100,
        32,
        true
      )?.line
    ).toBe('M0 30 L50 30 L50 2 L100 2 L100 2');
  });

  it('draws nothing under two points', () => {
    expect(sparkPaths([{ t: 0, value: 1 }], 100, 32)).toBeNull();
    expect(sparkPaths([], 100, 32)).toBeNull();
  });
});
```

- [ ] **Step 2: Write `src/mobile/lib/wealth-cards.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  CLASS_COLOR,
  WEALTH_CARD_ORDER,
  maturityDots,
  maturityYears,
  realEstateCardHref,
  realEstateOwnShare,
  wealthBarSegments,
  wealthCard,
  type WealthCardInput,
} from './wealth-cards';

const DAY = 86_400;
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const TODAY = at('2026-12-06');
const zero = { investments: 0, crypto: 0, bonds: 0, otherAssets: 0, realEstate: 0, savings: 0 };
const no = { investments: false, crypto: false, bonds: false, otherAssets: false, realEstate: false, savings: false };
const labels = { investments: 'Akcie', crypto: 'Krypto', bonds: 'Dluhopisy', otherAssets: 'Ostatní aktiva', realEstate: 'Nemovitosti', savings: 'Hotovost' };

describe('card order and colours', () => {
  it("keeps today's order and gives every class its own colour", () => {
    expect(WEALTH_CARD_ORDER).toEqual(['investments', 'crypto', 'bonds', 'otherAssets', 'realEstate', 'savings']);
    expect(new Set(Object.values(CLASS_COLOR)).size).toBe(6);
    expect(CLASS_COLOR.crypto).toBe('var(--s2-tint)');
    expect(CLASS_COLOR.bonds).toBe('var(--s4-tint)');
  });
});

describe('wealthBarSegments', () => {
  it('gives every class with a known positive value a segment, largest first, never folded', () => {
    const values = { investments: 101880, crypto: 9640, bonds: 6000, otherAssets: 14200, realEstate: 318000, savings: 21380 };
    const segs = wealthBarSegments(values, no, labels);
    expect(segs.map((s) => s.key)).toEqual(['realEstate', 'investments', 'savings', 'otherAssets', 'crypto', 'bonds']);
    expect(segs.reduce((sum, s) => sum + s.percent, 0)).toBe(100);
    expect(segs[0]).toMatchObject({ label: 'Nemovitosti', color: 'var(--s1)' });
  });

  it('leaves out an unknown or empty class', () => {
    const segs = wealthBarSegments({ ...zero, investments: 10, crypto: 5 }, { ...no, crypto: true }, labels);
    expect(segs.map((s) => s.key)).toEqual(['investments']);
  });
});

describe('maturityDots and maturityYears', () => {
  it('places the maturities ahead on an axis from today to the last one', () => {
    const dots = maturityDots([at('2027-06-15'), at('2029-06-15'), at('2025-01-01')], TODAY);
    expect(dots).toHaveLength(2);
    expect(dots[1]).toBe(1);
    expect(dots[0]).toBeCloseTo((at('2027-06-15') - TODAY) / (at('2029-06-15') - TODAY), 6);
  });

  it('puts a single maturity at the end and leaves out past ones', () => {
    expect(maturityDots([at('2028-01-01')], TODAY)).toEqual([1]);
    expect(maturityDots([at('2026-01-01')], TODAY)).toEqual([]);
  });

  it('lists up to three years and gives more as a range', () => {
    expect(maturityYears([at('2029-06-15'), at('2027-06-15'), at('2027-12-01')], TODAY)).toEqual({ kind: 'list', years: [2027, 2029] });
    expect(maturityYears(['2027', '2028', '2030', '2035'].map((y) => at(`${y}-03-01`)), TODAY)).toEqual({ kind: 'range', from: 2027, to: 2035 });
    expect(maturityYears([TODAY - DAY], TODAY)).toBeNull();
  });
});

describe('realEstateOwnShare', () => {
  const convert = (amount: number, currency: string) => (currency === 'EUR' ? amount : currency === 'CZK' ? amount / 25 : null);
  const flat = { marketPrice: '318000', marketPriceCurrency: 'EUR', personal: true };

  it('is the value less the linked loans, over the value', () => {
    expect(realEstateOwnShare([{ ...flat, loans: [{ outstandingBalance: '152640', currency: 'EUR' }] }], false, convert)).toBeCloseTo(0.52, 6);
  });

  it('counts an unmortgaged property in the value and converts each amount', () => {
    const share = realEstateOwnShare(
      [
        { ...flat, marketPrice: '100000', loans: [{ outstandingBalance: '1250000', currency: 'CZK' }] },
        { ...flat, marketPrice: '100000', loans: [] },
      ],
      false,
      convert
    );
    expect(share).toBeCloseTo(0.75, 6);
  });

  it('has no share without a linked loan, without a rate, or for an excluded residence', () => {
    expect(realEstateOwnShare([{ ...flat, loans: [] }], false, convert)).toBeNull();
    expect(realEstateOwnShare([{ ...flat, loans: [{ outstandingBalance: '1', currency: 'USD' }] }], false, convert)).toBeNull();
    expect(realEstateOwnShare([{ ...flat, loans: [{ outstandingBalance: '1', currency: 'EUR' }] }], true, convert)).toBeNull();
  });

  it('never goes under 0 or over 1', () => {
    expect(realEstateOwnShare([{ ...flat, loans: [{ outstandingBalance: '400000', currency: 'EUR' }] }], false, convert)).toBe(0);
  });
});

describe('wealthCard', () => {
  const base: WealthCardInput = { cls: 'investments', state: 'valued', trend: [], maturities: [], names: '', ownShare: null, todaySec: TODAY };
  const year = [
    { t: TODAY - 365 * DAY, value: 100 },
    { t: TODAY, value: 121 },
  ];

  it('gives stocks and crypto the year as a sparkline and its change as the caption', () => {
    const card = wealthCard({ ...base, trend: year });
    expect(card.graphic).toEqual({ kind: 'spark', points: year });
    expect(card.caption).toMatchObject({ kind: 'change', change: { delta: 21 } });
    expect(wealthCard({ ...base, cls: 'crypto', trend: year }).graphic.kind).toBe('spark');
  });

  it('shows the name and number only under two days of history', () => {
    expect(wealthCard({ ...base, trend: [year[1]] })).toEqual({ graphic: { kind: 'none' }, caption: null });
  });

  it('gives bonds their maturities, other assets their names, real estate its share', () => {
    const bonds = wealthCard({ ...base, cls: 'bonds', maturities: [at('2027-06-15'), at('2029-06-15')] });
    expect(bonds.graphic.kind).toBe('maturities');
    expect(bonds.caption).toEqual({ kind: 'maturity', years: { kind: 'list', years: [2027, 2029] } });
    expect(wealthCard({ ...base, cls: 'otherAssets', names: 'zlato, hodinky' })).toEqual({ graphic: { kind: 'none' }, caption: { kind: 'names', text: 'zlato, hodinky' } });
    expect(wealthCard({ ...base, cls: 'realEstate', ownShare: 0.52 })).toEqual({ graphic: { kind: 'share', ratio: 0.52 }, caption: { kind: 'share', ratio: 0.52 } });
  });

  it('falls back to the name and number when a graphic has nothing to show', () => {
    const none = { graphic: { kind: 'none' }, caption: null };
    expect(wealthCard({ ...base, cls: 'bonds' })).toEqual(none);
    expect(wealthCard({ ...base, cls: 'realEstate' })).toEqual(none);
    expect(wealthCard({ ...base, cls: 'otherAssets' })).toEqual(none);
    expect(wealthCard({ ...base, cls: 'savings', trend: year })).toEqual(none);
    expect(wealthCard({ ...base, state: 'unknown', trend: year })).toEqual(none);
  });

  it('says "nothing yet" on an empty class', () => {
    expect(wealthCard({ ...base, state: 'empty' })).toEqual({ graphic: { kind: 'none' }, caption: { kind: 'empty' } });
  });
});

describe('realEstateCardHref', () => {
  it('opens the one property, else the class page', () => {
    expect(realEstateCardHref(['p1'])).toBe('/wealth/real-estate/p1');
    expect(realEstateCardHref(['p1', 'p2'])).toBe('/wealth/real-estate');
    expect(realEstateCardHref([])).toBe('/wealth/real-estate');
  });
});
```

(`realEstateCardHref` needs `routes.realEstateList`; add it to `routes.ts` in this task: `realEstateList: '/wealth/real-estate',` above `propertyDetail`, with the comment "Nemovitosti, pushed on Majetek: the class page of the properties".)

- [ ] **Step 3: Run; expect failures** — `npx vitest run src/mobile/lib/sparkline.test.ts src/mobile/lib/wealth-cards.test.ts` — FAIL (`./sparkline` and `./wealth-cards` missing).

- [ ] **Step 4: Implement `src/mobile/lib/sparkline.ts`**

```ts
import type { LinePoint } from '@/components/charts/MoonyLineChart';

/** Air above the highest and under the lowest value, in box units. */
const PAD = 2;
const r = (n: number) => Math.round(n * 10) / 10;

/**
 * The SVG paths of a card's sparkline in a `width` × `height` box (spec H1): the line, and the area
 * under it closed at the box's bottom for the even tint (A4). Time runs left to right from the first
 * point to the last, values span their own min–max with 2 units of air, a flat series sits in the
 * middle. `step` holds each value until the next point (a balance that changes only at a record).
 * `null` under two points: such a card shows its name and number only.
 */
export function sparkPaths(
  points: readonly LinePoint[],
  width: number,
  height: number,
  step = false
): { line: string; area: string } | null {
  if (points.length < 2) return null;
  const t0 = points[0].t;
  const span = points[points.length - 1].t - t0 || 1;
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    min = Math.min(min, p.value);
    max = Math.max(max, p.value);
  }
  const x = (t: number) => r(((t - t0) / span) * width);
  const y = (v: number) => r(max === min ? height / 2 : PAD + (1 - (v - min) / (max - min)) * (height - 2 * PAD));
  const parts: string[] = [];
  points.forEach((p, i) => {
    if (i === 0) parts.push(`M${x(p.t)} ${y(p.value)}`);
    else if (step) parts.push(`L${x(p.t)} ${y(points[i - 1].value)}`, `L${x(p.t)} ${y(p.value)}`);
    else parts.push(`L${x(p.t)} ${y(p.value)}`);
  });
  const line = parts.join(' ');
  return { line, area: `${line} L${r(width)} ${r(height)} L0 ${r(height)} Z` };
}
```

(With `step` the second point of each pair repeats when the value does not change; the test's `L100 2 L100 2` is that repeat, harmless in SVG.)

- [ ] **Step 5: Implement `src/mobile/lib/wealth-cards.ts`**

```ts
import type { ConvertFn } from '@shared/fx';
import { recordCurrency } from '@shared/currencies';
import type { LinePoint } from '@/components/charts/MoonyLineChart';
import { allocationPercents } from '@/utils/allocation-percent';
import { propertyPath, routes } from '@/mobile/shell/routes';
import type { PeriodChange } from './change';
import { pointsChange } from './class-trend';
import type { WealthClass } from './wealth-rows';

/** The cards of Majetek in today's order (owner, 6. 12.): never sorted by value. */
export const WEALTH_CARD_ORDER: readonly WealthClass[] = [
  'investments',
  'crypto',
  'bonds',
  'otherAssets',
  'realEstate',
  'savings',
];

/** Each class's colour: its bar segment, its legend swatch and its card's icon chip (tokens only). */
export const CLASS_COLOR: Record<WealthClass, string> = {
  realEstate: 'var(--s1)',
  investments: 'var(--s2)',
  savings: 'var(--s3)',
  otherAssets: 'var(--s4)',
  crypto: 'var(--s2-tint)',
  bonds: 'var(--s4-tint)',
};

export interface ClassSegment {
  key: WealthClass;
  label: string;
  value: number;
  color: string;
  /** Whole-number share; the segments add up to 100. */
  percent: number;
}

/**
 * The Majetek header's bar (spec H1): one segment per class with a known positive value, largest
 * first (ties keep the card order), each in its own colour, nothing folded. It counts every class,
 * also one the menu preferences hide from the cards, because it shows the header's total.
 */
export function wealthBarSegments(
  values: Record<WealthClass, number>,
  unknown: Record<WealthClass, boolean>,
  labels: Record<WealthClass, string>
): ClassSegment[] {
  const shown = WEALTH_CARD_ORDER.filter((cls) => !unknown[cls] && values[cls] > 0).sort(
    (a, b) => values[b] - values[a]
  );
  const percents = allocationPercents(shown.map((cls) => values[cls]));
  return shown.map((cls, i) => ({
    key: cls,
    label: labels[cls],
    value: values[cls],
    color: CLASS_COLOR[cls],
    percent: percents[i],
  }));
}

/** The maturity days still ahead, each once, oldest first. */
const ahead = (maturities: readonly number[], todaySec: number) =>
  [...new Set(maturities.filter((day) => day > todaySec))].sort((a, b) => a - b);

/**
 * The dots of the bonds card (0 = today, 1 = the last maturity): one per maturity day ahead; a single
 * one sits at the end. Matured issues and issues without a maturity are left out.
 */
export function maturityDots(maturities: readonly number[], todaySec: number): number[] {
  const days = ahead(maturities, todaySec);
  if (days.length === 0) return [];
  if (days.length === 1) return [1];
  const span = days[days.length - 1] - todaySec;
  return days.map((day) => (day - todaySec) / span);
}

export type MaturityYears =
  | { kind: 'list'; years: number[] }
  | { kind: 'range'; from: number; to: number };

/** The years of the bonds caption: up to three listed ("2027 a 2029"), more as a range; `null` without one ahead. */
export function maturityYears(
  maturities: readonly number[],
  todaySec: number
): MaturityYears | null {
  const years = [
    ...new Set(ahead(maturities, todaySec).map((day) => new Date(day * 1000).getUTCFullYear())),
  ];
  if (years.length === 0) return null;
  if (years.length <= 3) return { kind: 'list', years };
  return { kind: 'range', from: years[0], to: years[years.length - 1] };
}

export interface OwnShareInput {
  marketPrice: string | null;
  marketPriceCurrency: string | null;
  /** A personal residence (`type === 'personal'`). */
  personal: boolean;
  /** The loans linked to the property (`real_estate_loans`). */
  loans: readonly { outstandingBalance: string; currency: string | null }[];
}

/**
 * The owner's share of the properties counted in net worth (spec H1, "vlastní podíl 52 %"): their
 * market value less the linked loans' balances, over the value, at today's rates, clamped to 0–1.
 * `null` when no counted property has a linked loan (the card then shows no bar), when an amount has
 * no rate (never counted 1:1) or when the value is 0.
 */
export function realEstateOwnShare(
  properties: readonly OwnShareInput[],
  excludePersonal: boolean,
  convert: ConvertFn
): number | null {
  const counted = properties.filter((p) => !(excludePersonal && p.personal));
  if (!counted.some((p) => p.loans.length > 0)) return null;
  let value = 0;
  let owed = 0;
  for (const p of counted) {
    const price = Number(p.marketPrice) || 0;
    const v = price === 0 ? 0 : convert(price, recordCurrency(p.marketPriceCurrency));
    if (v === null) return null;
    value += v;
    for (const loan of p.loans) {
      const balance = Math.max(0, Number(loan.outstandingBalance) || 0);
      const c = balance === 0 ? 0 : convert(balance, recordCurrency(loan.currency));
      if (c === null) return null;
      owed += c;
    }
  }
  if (value <= 0) return null;
  return Math.min(1, Math.max(0, 1 - owed / value));
}

export type CardGraphic =
  | { kind: 'spark'; points: LinePoint[] }
  | { kind: 'maturities'; dots: number[] }
  | { kind: 'share'; ratio: number }
  | { kind: 'none' };

export type CardCaption =
  | { kind: 'change'; change: PeriodChange }
  | { kind: 'maturity'; years: MaturityYears }
  | { kind: 'names'; text: string }
  | { kind: 'share'; ratio: number }
  | { kind: 'empty' }
  | null;

export interface WealthCardInput {
  cls: WealthClass;
  /** `classRowState`; Hotovost passes `unknown` or `valued`. */
  state: 'unknown' | 'empty' | 'valued';
  /** Stocks and crypto: the class's last year, today's value last (`classTrendPoints`). */
  trend: readonly LinePoint[];
  /** Bonds: the maturity day of every issue (unix seconds). */
  maturities: readonly number[];
  /** Other assets: the first names ("zlato, hodinky +1"); '' without any. */
  names: string;
  /** Real estate: `realEstateOwnShare`. */
  ownShare: number | null;
  todaySec: number;
}

/**
 * Which graphic and which caption a Majetek card shows (spec H1 table): a name, one number, one
 * graphic, at most one short caption. A class without the data its graphic needs shows its name and
 * number only; an empty class says so; Hotovost is a slim card without either.
 */
export function wealthCard(input: WealthCardInput): { graphic: CardGraphic; caption: CardCaption } {
  const none = { graphic: { kind: 'none' } as const, caption: null };
  if (input.state === 'empty') return { graphic: { kind: 'none' }, caption: { kind: 'empty' } };
  if (input.state === 'unknown') return none;
  switch (input.cls) {
    case 'investments':
    case 'crypto': {
      if (input.trend.length < 2) return none;
      const change = pointsChange(input.trend);
      return {
        graphic: { kind: 'spark', points: [...input.trend] },
        caption: change && change.ratio !== null ? { kind: 'change', change } : null,
      };
    }
    case 'bonds': {
      const years = maturityYears(input.maturities, input.todaySec);
      if (years === null) return none;
      return {
        graphic: { kind: 'maturities', dots: maturityDots(input.maturities, input.todaySec) },
        caption: { kind: 'maturity', years },
      };
    }
    case 'otherAssets':
      return input.names
        ? { graphic: { kind: 'none' }, caption: { kind: 'names', text: input.names } }
        : none;
    case 'realEstate':
      return input.ownShare === null
        ? none
        : {
            graphic: { kind: 'share', ratio: input.ownShare },
            caption: { kind: 'share', ratio: input.ownShare },
          };
    case 'savings':
      return none;
  }
}

/** Where the Nemovitosti card leads: the one property itself, else the class page. */
export function realEstateCardHref(propertyIds: readonly string[]): string {
  return propertyIds.length === 1 ? propertyPath(propertyIds[0]) : routes.realEstateList;
}
```

- [ ] **Step 6: Run** `npx vitest run src/mobile/lib/sparkline.test.ts src/mobile/lib/wealth-cards.test.ts src/mobile/shell/routes.test.ts` — expect PASS. Gates (Prettier will rewrap the long test lines).
- [ ] **Step 7: Commit**

```bash
git add src/mobile/lib/sparkline.ts src/mobile/lib/sparkline.test.ts src/mobile/lib/wealth-cards.ts src/mobile/lib/wealth-cards.test.ts src/mobile/shell/routes.ts
git commit -m "feat(mobile): Majetek card rules and the sparkline path as pure functions"
```

---

### Task 3: Card building blocks

**Files:**
- Create: `src/mobile/components/EntityCard.tsx`, `Sparkline.tsx`, `ShareBar.tsx`, `MaturityAxis.tsx`, `FlowBars.tsx`, `TrendCard.tsx`
- Modify: `src/mobile/components/EntityRow.tsx` (`expanded` prop, used by Task 9)

**Interfaces:**
- Consumes: `useSwipeActions` (`onLongPress`), `RowMenu`, `EntityRowMenu`, `backState`, `sparkPaths`, `ScrubChart`, `Segment`, `useFormat`.
- Produces:
  - `EntityCards({ children })` — `div` `mb-3.5 grid gap-2.5`.
  - `EntityCard({ id?, chip?, title, sub?, value?, valueSub?, graphic?, caption?, captionOnly?, href?, from?, onClick?, menu?: EntityRowMenu, flash? })`.
  - `ClassChip({ color, children })` — the 34 pt tinted square with a 18 pt icon.
  - `Sparkline({ points, step?, label? })`, `ShareBar({ ratio, label })`, `MaturityAxis({ dots, label })`, `FlowBars({ income, expense, incomeShare, expenseShare, incomeText, expenseText, label })`.
  - `TrendCard<P extends string>({ label, period, periods, onPeriodChange, points, zeroBaseline?, formatValue })`.
  - `EntityRow` prop `expanded?: boolean` → `aria-expanded` on its `button` (only with `onClick`).

- [ ] **Step 1: `EntityCard`** (prototype `.x-acard`; README §13 rules for values). Structure:
  - Outer element: a wouter `Link` (`href`, `state={backState(from)}`), else a `button type="button"` (`onClick`), else a `div`. Classes: `relative block w-full min-h-11 rounded-r4 border border-line bg-[linear-gradient(180deg,var(--paper),var(--paper-2))] px-4 py-3 text-left text-inherit shadow-e1 transition-[box-shadow,border-color] duration-base ease-moony [-webkit-touch-callout:none] active:bg-well select-none`; with `flash`: `border-focus shadow-focus`. `id` on the outer element. With `menu`: `const swipe = useSwipeActions({ onLongPress: () => setMenuOpen(true) })`, spread `swipe.bind`, `style={{ touchAction: 'pan-y' }}`, and a sibling `RowMenu` (hidden trigger, `label={menu.label}`) inside a wrapper `div className="relative"` that holds both, exactly as `EntityRow` pairs them (the trigger reachable by a screen reader).
  - Top line `flex min-h-6 items-center gap-3`: `chip`; a `min-w-0 flex-1` column with the name `block truncate text-m-row text-ink` and, when given, `sub` `mt-px block truncate text-m-sub text-ink-4`; a right column `ml-auto flex max-w-full flex-none flex-col items-end text-right` with `value` `whitespace-nowrap text-m-stat text-ink num` and `valueSub` `whitespace-nowrap text-m-caption text-ink-4 num`.
  - Graphic line, only when `graphic` or `caption`: `mt-2.5 flex min-h-8 items-center gap-3`; `graphic` in a `min-w-0 flex-1`; `caption` `flex-none whitespace-nowrap text-m-sub font-medium text-ink-3 num`, or with `captionOnly` `flex-1 whitespace-normal` (the names of other assets).
  - `ClassChip`: `span aria-hidden className="grid size-[34px] flex-none place-items-center rounded-[10px] [&_svg]:size-[18px]"` with `style={{ background: \`color-mix(in oklab, ${color} 22%, var(--paper))\`, color: \`color-mix(in oklab, ${color} 62%, var(--ink))\` }}`.
- [ ] **Step 2: Graphics.**
  - `Sparkline`: `svg viewBox="0 0 100 32" preserveAspectRatio="none" className="block h-8 w-full" aria-hidden` (or `role="img"` + `aria-label` when `label`); `path d={area}` with `fill="var(--chart-area)"` (or the fill token A4 introduced) and `path d={line}` with `fill="none" stroke="var(--chart-line)" strokeWidth={1.75} vectorEffect="non-scaling-stroke"`. Renders nothing when `sparkPaths` returns `null`.
  - `ShareBar`: `span role="img" aria-label={label} className="block h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-well-3"` with an inner `span className="block h-full rounded-full bg-s1" style={{ width: \`${ratio * 100}%\` }}`.
  - `MaturityAxis`: `span role="img" aria-label={label} className="relative block h-3.5 min-w-0 flex-1 before:absolute before:inset-x-0 before:top-1.5 before:border-t-2 before:border-line-strong before:content-['']"`; one `i` per dot: `absolute top-0.5 size-2.5 -ml-[5px] rounded-full bg-chart-line shadow-[0_0_0_2px_var(--paper)]`, `style={{ left: \`calc(5px + ${dot} * (100% - 10px))\` }}`.
  - `FlowBars`: `span role="img" aria-label={label} className="grid min-w-0 flex-1 gap-1.5"`; two rows `grid grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-2 text-ink-4`: `ArrowDownRight` / `ArrowUpRight` (14 pt, `aria-hidden`), a track `block h-1.5 overflow-hidden rounded-[3px] bg-well-2` with a fill (`bg-s1` in, `bg-s3` out, width from the share), and the amount `text-m-sub font-semibold text-ink num`.
- [ ] **Step 3: `TrendCard`** (the contract's `.m-trend`, Finance's "Vývoj hotovosti"): `section aria-label={label} className="mb-3.5 rounded-r4 border border-line bg-paper px-4 pb-2 pt-3 shadow-e1"`; `Segment` (`label={t('common:periods.label')}`, options `t(\`common:periodsLong.${p}\`)`, `className="mb-2"`); a line `min-h-5 text-m-sub text-ink-3 num` that shows `fmt.day(scrub.t)` · `formatValue(scrub.value)` while a finger scrubs (empty otherwise, its height kept so the chart does not jump); `ScrubChart` with `key={period}`, `height={120}`, `points`, `zeroBaseline`, `onScrub={setScrub}`, `label`. Changing the period clears the scrub.
- [ ] **Step 4: `EntityRow.expanded`**: add `expanded?: boolean` to `EntityRowProps` ("With `onClick`, a row that opens a panel under it (`below`): its open state, `aria-expanded`") and pass `aria-expanded={expanded}` on the `button` branch.
- [ ] **Step 5: Gates** (the colour and type-role guards run inside `npm test`), commit:

```bash
git add src/mobile/components/EntityCard.tsx src/mobile/components/Sparkline.tsx src/mobile/components/ShareBar.tsx src/mobile/components/MaturityAxis.tsx src/mobile/components/FlowBars.tsx src/mobile/components/TrendCard.tsx src/mobile/components/EntityRow.tsx
git commit -m "feat(mobile): entity card, sparkline, share bar, maturity axis, flow bars, trend card"
```

---

### Task 4: Majetek as cards

**Files:**
- Modify: `src/mobile/hooks/use-wealth.ts`
- Replace: `src/mobile/components/wealth/AllocationBar.tsx` → `src/mobile/components/wealth/ClassBar.tsx` (delete the old file; Wealth is its only importer)
- Modify: `src/mobile/pages/Wealth.tsx`
- Create: `src/mobile/pages/RealEstate.tsx`
- Modify: `src/mobile/shell/MobileShell.tsx`, `src/mobile/shell/routes.test.ts`
- Modify: `src/i18n/locales/*/mobile.json` (ten)

**Interfaces:**
- Consumes: Task 2 (`WEALTH_CARD_ORDER`, `CLASS_COLOR`, `wealthBarSegments`, `wealthCard`, `realEstateOwnShare`, `realEstateCardHref`), Task 3 components, `classTrendPoints` (`@/mobile/lib/class-trend`), `usePortfolioHistory` (`@/hooks/use-portfolio`), `chartPeriodStart`, `isMatured` (`@/utils/bonds`), `useMainConvert` (`@/hooks/use-fx`), `realEstateApi.getLoans`, `classRowState`.
- Produces: `WealthData` gains `trends: { investments: LinePoint[]; crypto: LinePoint[] }`, `bonds.maturities: number[]`, `realEstate: { ownShare: number | null; propertyIds: string[] }`; `ClassBar({ segments, formatPercent, formatValue, onSegment })`; route `routes.realEstateList` page `RealEstate`.

- [ ] **Step 1: `useWealth` data.**
  - One year of history for the sparklines, the same query (and cache entry) as the hero at "1 rok": `const yearStart = chartPeriodStart('1Y', Date.now() / 1000); const { data: yearHistory } = usePortfolioHistory(yearStart);` then `trends = useMemo(() => ({ investments: classTrendPoints(yearHistory, 'investments', reportCurrency, classes.investments.unknown ? null : classes.investments.value, Date.now() / 1000), crypto: …'crypto'… }), [yearHistory, reportCurrency, classes.investments.value, classes.crypto.value, …unknown])`.
  - `bonds.maturities: bondRecords.filter((b) => b.maturityDate !== null && !isMatured(b, todayUtcDay())).map((b) => b.maturityDate as number)`.
  - Linked loans: `const loanLists = useQueries({ queries: properties.map((p) => ({ queryKey: ['real-estate-loans', p.id], queryFn: () => realEstateApi.getLoans(p.id), staleTime: 60 * 1000 })), combine: (results) => results.map((r) => r.data ?? []) });` (the desktop Nemovitosti page's key, so the loan mutations' `['real-estate-loans']` invalidation reaches it). `const convert = useMainConvert();` `realEstate: { ownShare: realEstateOwnShare(properties.map((p, i) => ({ marketPrice: p.marketPrice, marketPriceCurrency: p.marketPriceCurrency, personal: p.type === 'personal', loans: loanLists[i] })), user?.excludePersonalRealEstate ?? false, convert), propertyIds: properties.map((p) => p.id) }`.
  - Doc comment of `useWealth`: add "the classes' last year (the cards' sparklines), the live maturities, the owner's share from the linked loans".
- [ ] **Step 2: `ClassBar`** (replaces `AllocationBar`): props `segments: ClassSegment[]`, `formatPercent(ratio)`, `formatValue(value)`, `onSegment(key: WealthClass)`. The bar `div aria-hidden className="mt-3 flex h-2 gap-px"`: one `span` per segment, `className="block h-full min-w-[3px] first:rounded-l-full last:rounded-r-full"`, `style={{ flexBasis: \`${s.percent}%\`, background: s.color }}`, `onClick={() => onSegment(s.key)}` (pointer only). The legend `ul className="m-0 mt-2.5 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-m-sub text-ink-2"`, each `li` a `button type="button"` `className="relative inline-flex min-h-7 min-w-0 items-center gap-1.5 after:absolute after:-inset-y-2 after:inset-x-0 after:content-['']"` with `aria-label={t('mobile:labelValue', { label: s.label, value: \`${formatPercent(s.percent / 100)} (${formatValue(s.value)})\` })}`, the 10 pt swatch (`style={{ background: s.color }}`), `b className="min-w-0 truncate font-semibold text-ink"` and the share `num`. Returns `null` without segments.
- [ ] **Step 3: `Wealth.tsx`.** Keep the screen, the skeleton, the error, the empty state and the hero (with A's period handling) as they are. Replace the `AllocationBar` child with `<ClassBar segments={wealthBarSegments(byClass((c) => classes[c].value), byClass((c) => classes[c].unknown), byClass(cardTitle))} … onSegment={flashCard} />`. Replace `InvestmentSection`, `PropertySection`, `CashSection` with one `<EntityCards>` of `WealthCard`s over `WEALTH_CARD_ORDER`, filtered: an investment class when in `wealth.visible`; `realEstate` when `menuPreferences.realEstate ?? true` and (a property exists, or its value is positive or unknown); `savings` when D's `bankAccounts` preference is on. Per card:
  - `id={\`wealth-card-${cls}\`}`, `flash={flashed === cls}`; `chip={<ClassChip color={CLASS_COLOR[cls]}><Icon strokeWidth={1.75} /></ClassChip>}` with today's icons (`TrendingUp`, `Bitcoin`, `FileText`, `Gem`, `House`, `Landmark`).
  - `title`: `investments` → `t('stocks:title')`, else `td(\`cards.${cls}\`)` (savings is "Hotovost").
  - `value`: `state === 'unknown'` → `'—'`; `empty` → none; else `money(classes[cls].value)`.
  - The card from `wealthCard({ cls, state, trend: wealth.trends[cls] ?? [], maturities: wealth.bonds.maturities, names: wealth.otherAssets.names, ownShare: wealth.realEstate.ownShare, todaySec: todayUtcDay() })`, where `state` is `classRowState(...)` for the four investment classes (as today), `realEstate`: `unknown` or `valued`, `savings`: `unknown` or `valued`. While the class's list is `loading`, `caption={<LineSkeleton />}` and no graphic.
  - Graphic: `spark` → `<Sparkline points={g.points} />`; `maturities` → `<MaturityAxis dots={g.dots} label={captionText} />`; `share` → `<ShareBar ratio={g.ratio} label={captionText} />`.
  - Caption text: `change` → `<ChangeLine change={c.change} currency={reportCurrency} trail={null} srLabel={t('dashboard:changePeriod.1Y')} />`; `maturity` → `t('wealth.cards.maturity', { years: list(c.years.years.map(String)) })` or `t('wealth.cards.maturityRange', { from, to })`; `names` → the text with `captionOnly`; `share` → `t('wealth.cards.ownShare', { percent: fmt.percent(c.ratio, 0) })`; `empty` → `t('wealth.empty.class')`.
  - Target: as `INVESTMENT_ROWS` (`href`, and for an empty class with an add kind `onClick={() => onAdd(add)}`); `realEstate` → `realEstateCardHref(wealth.realEstate.propertyIds)`; `savings` → `routes.finance`.
  - `flashCard(cls)`: `document.getElementById(\`wealth-card-${cls}\`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); setFlashed(cls);` and a `useEffect` that clears `flashed` after 1400 ms.
  - Update the page's doc comment (spec H1: header with today's detail, then one card per class).
- [ ] **Step 4: `RealEstate.tsx`** (Nemovitosti, pushed on Majetek): `Screen large title={t('wealth.sections.realEstate')} leading={<NavTextButton label={t('tabs.wealth')} onClick={useBack(routes.wealth)} chevron />}`; the section head with the converted total and today's property `EntityRow`s, moved unchanged from the old `PropertySection` (chip, title with the excluded badge, sub, native value with "≈" or the revaluation day, `propertyPath` href, the revaluation menu); the skeleton while the list loads. Route: `<ProtectedRoute path={routes.realEstateList} component={RealEstate} />` before `routes.propertyDetail` in `MobileShell.tsx`. `routes.test.ts`: `expect(tabForPath(routes.realEstateList)).toBe('wealth')` and `expect(isShellPath('/wealth/real-estate')).toBe(true)`.
- [ ] **Step 5: Strings** — `mobile.json`, ten locales, new `wealth.cards`:

```json
"cards": {
  "maturity": "splatnost {{years}}",
  "maturityRange": "splatnost {{from}}–{{to}}",
  "ownShare": "vlastní podíl {{percent}}"
}
```

`en`: `"maturing {{years}}"`, `"maturing {{from}}–{{to}}"`, `"your share {{percent}}"`. Delete from all ten (first `grep -rn "<key>" src --exclude-dir=locales`, template uses included, to confirm no other caller): `wealth.changeCaption`, `wealth.sections.investments`, `wealth.sections.cash`, `wealth.cash` (the whole object), `wealth.bonds.count_*`, `wealth.bonds.nearest`, `wealth.bonds.coupon`, `wealth.otherAssets.count_*`. Keep `wealth.otherAssets.valuedOn` (OtherAssets page), `wealth.realEstate.*` and `wealth.sections.realEstate` (the class page).
- [ ] **Step 6: Gates, a look in the phone shell** (sample profile: six cards in order, bar tap scrolls and flashes, Nemovitosti opens the flat; dark; 360 pt), commit:

```bash
git add src/mobile/hooks/use-wealth.ts src/mobile/components/wealth/ClassBar.tsx src/mobile/components/wealth/AllocationBar.tsx src/mobile/pages/Wealth.tsx src/mobile/pages/RealEstate.tsx src/mobile/shell/MobileShell.tsx src/mobile/shell/routes.test.ts src/i18n/locales/*/mobile.json
git commit -m "feat(mobile): Majetek as class cards with a bar of six colours"
```

---

### Task 5: Finance card rules as pure functions

**Files:**
- Modify: `src/utils/bank-activity.ts`, `src/utils/bank-activity.test.ts`
- Create: `src/mobile/lib/finance-cards.ts`, `src/mobile/lib/finance-cards.test.ts`

**Interfaces:**
- Consumes: `summarizeFlow`, `monthOf`, `monthStart`, `recentWindowStart`, `FlowSummary`, `FlowTransaction`; `AccountType` (`@shared/schema`); `LinePoint`.
- Produces:
  - `thisMonthFlow(rows: readonly FlowTransaction[], currency: string, nowSeconds: number): FlowSummary`
  - `ROWS_FROM = 6`, `sectionLayout(count: number): 'cards' | 'rows'`
  - `AccountGraphic`, `AccountCardInput`, `AccountCard`, `accountCard(input): AccountCard`
  - `LoanCardInput`, `LoanCard`, `loanCard(input): LoanCard`
  - `PolicyCardInput`, `PolicyCard`, `policyCard(input): PolicyCard`

- [ ] **Step 1: Tests in `src/utils/bank-activity.test.ts`** (append at the end, where the file's `at` ISO helper is defined; add `thisMonthFlow` and `recentWindowStart` to its import list if missing):

```ts
describe('thisMonthFlow', () => {
  const monthTx = (id: string, iso: string, type: 'credit' | 'debit', amount: string) => ({
    id, currency: 'EUR', status: 'booked', type, amount, bookingDate: at(iso),
  });

  it('sums only the current UTC month', () => {
    const flow = thisMonthFlow(
      [monthTx('a', '2026-11-30', 'credit', '900'), monthTx('b', '2026-12-01', 'credit', '4195'), monthTx('c', '2026-12-05', 'debit', '344')],
      'EUR',
      at('2026-12-06') + 3600
    );
    expect(flow).toMatchObject({ income: 4195, expense: 344, count: 2 });
  });

  it('is always covered by the 30-day window the list reads', () => {
    for (let day = at('2026-12-01'); day <= at('2027-03-31'); day += 86_400) {
      expect(recentWindowStart(day + 86_399)).toBeLessThanOrEqual(monthStart(monthOf(day)));
    }
  });
});
```

- [ ] **Step 2: Write `src/mobile/lib/finance-cards.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { accountCard, loanCard, policyCard, sectionLayout, type AccountCardInput } from './finance-cards';

const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const line = [
  { t: at('2025-12-06'), value: 6400 },
  { t: at('2026-12-06'), value: 7900 },
];
const base: AccountCardInput = {
  accountType: 'checking', currency: 'EUR', mainCurrency: 'EUR', interestRate: null,
  month: { income: 4195, expense: 344 }, balance: [],
};

describe('sectionLayout', () => {
  it('turns a section into one-line rows from six items', () => {
    expect(sectionLayout(5)).toBe('cards');
    expect(sectionLayout(6)).toBe('rows');
  });
});

describe('accountCard', () => {
  it("gives a current account this month's in and out, scaled to the larger", () => {
    expect(accountCard(base).graphic).toEqual({ kind: 'flow', income: 4195, expense: 344, incomeShare: 1, expenseShare: 344 / 4195 });
  });

  it('draws no bars for a month without movements or not read yet', () => {
    expect(accountCard({ ...base, month: { income: 0, expense: 0 } }).graphic).toEqual({ kind: 'none' });
    expect(accountCard({ ...base, month: undefined }).graphic).toEqual({ kind: 'none' });
  });

  it('gives a savings account its year and its rate under the name', () => {
    const card = accountCard({ ...base, accountType: 'savings', interestRate: '2.1', balance: line });
    expect(card).toEqual({ graphic: { kind: 'spark', points: line }, rate: 2.1, foreign: false });
    expect(accountCard({ ...base, accountType: 'savings', interestRate: '0', balance: [line[0]] })).toEqual({ graphic: { kind: 'none' }, rate: null, foreign: false });
  });

  it('shows an account in another currency without a graphic, marked foreign', () => {
    expect(accountCard({ ...base, currency: 'USD' })).toEqual({ graphic: { kind: 'none' }, rate: null, foreign: true });
  });

  it('gives a card or investment account no graphic', () => {
    expect(accountCard({ ...base, accountType: 'credit_card' }).graphic).toEqual({ kind: 'none' });
  });
});

describe('loanCard', () => {
  const loan = { principal: 220000, repaidShare: 0.31, matured: false, payoffDay: at('2044-03-15'), endDate: at('2044-06-15') };

  it('shows the repaid share and the payoff year', () => {
    expect(loanCard(loan)).toEqual({ kind: 'repaid', ratio: 0.31, endYear: 2044 });
    expect(loanCard({ ...loan, payoffDay: null, endDate: null })).toEqual({ kind: 'repaid', ratio: 0.31, endYear: null });
    expect(loanCard({ ...loan, payoffDay: null })).toMatchObject({ endYear: 2044 });
  });

  it('says a matured loan is repaid and draws nothing without a principal', () => {
    expect(loanCard({ ...loan, matured: true })).toEqual({ kind: 'matured' });
    expect(loanCard({ ...loan, principal: 0 })).toEqual({ kind: 'none' });
  });
});

describe('policyCard', () => {
  const policy = {
    ended: false,
    premiumNative: { amount: 79, currency: 'EUR' },
    yearlyNative: { amount: 948, currency: 'EUR' },
    nextPayment: at('2027-01-01'),
    anniversary: at('2027-01-24'),
  };

  it('shows the yearly premium and the next payment', () => {
    expect(policyCard(policy)).toEqual({ amount: { amount: 948, currency: 'EUR' }, perYear: true, date: { kind: 'next', day: at('2027-01-01') } });
  });

  it('falls back to the anniversary, says an ended policy ended, and shows a one-off premium alone', () => {
    expect(policyCard({ ...policy, nextPayment: null }).date).toEqual({ kind: 'anniversary', day: at('2027-01-24') });
    expect(policyCard({ ...policy, ended: true }).date).toEqual({ kind: 'ended' });
    expect(policyCard({ ...policy, yearlyNative: { amount: 0, currency: 'EUR' }, premiumNative: { amount: 500, currency: 'EUR' } })).toMatchObject({ amount: { amount: 500 }, perYear: false });
    expect(policyCard({ ...policy, nextPayment: null, anniversary: null }).date).toBeNull();
  });
});
```

- [ ] **Step 3: Run; expect failures** — `npx vitest run src/utils/bank-activity.test.ts src/mobile/lib/finance-cards.test.ts` — FAIL (`thisMonthFlow` not exported, `./finance-cards` missing).
- [ ] **Step 4: Implement.** In `src/utils/bank-activity.ts`, after `recentWindowStart`:

```ts
/**
 * The flow of `nowSeconds`'s UTC month, from rows that reach back at least to its first day: the
 * 30-day window of the list (`recentWindowStart`) always does, also on the 31st. A phone account
 * card's money in and out "this month" (spec H1).
 */
export function thisMonthFlow(
  rows: readonly FlowTransaction[],
  currency: string,
  nowSeconds: number
): FlowSummary {
  const from = monthStart(monthOf(nowSeconds));
  return summarizeFlow(
    rows.filter((tx) => tx.bookingDate >= from),
    currency
  );
}
```

`src/mobile/lib/finance-cards.ts`:

```ts
import type { AccountType } from '@shared/schema';
import type { LinePoint } from '@/components/charts/MoonyLineChart';

/** From this many items a Finance section lists them as one-line rows (spec H1, open point 3). */
export const ROWS_FROM = 6;

/** Cards for a short section, one-line rows (name and number) from `ROWS_FROM` on. */
export function sectionLayout(count: number): 'cards' | 'rows' {
  return count >= ROWS_FROM ? 'rows' : 'cards';
}

export type AccountGraphic =
  | { kind: 'flow'; income: number; expense: number; incomeShare: number; expenseShare: number }
  | { kind: 'spark'; points: LinePoint[] }
  | { kind: 'none' };

export interface AccountCardInput {
  accountType: AccountType | null | undefined;
  currency: string;
  mainCurrency: string;
  interestRate: string | null;
  /** This month's flow in the account's currency (`thisMonthFlow`); undefined while not read. */
  month: { income: number; expense: number } | undefined;
  /** The account's balance line of the last year (`balanceLine`); empty when not read. */
  balance: readonly LinePoint[];
}

export interface AccountCard {
  graphic: AccountGraphic;
  /** A savings account's yearly rate in percent, said under the name; `null` otherwise. */
  rate: number | null;
  /** In another currency than the main one: native number, "≈" under it, no graphic. */
  foreign: boolean;
}

/**
 * An account's card (spec H1 table): a current account shows this month's money in and out as two
 * bars scaled to the larger, a savings account its balance over the last year and its rate, an
 * account in another currency its own amount with "≈" under it and no graphic. Anything without the
 * data its graphic needs shows its name and number only.
 */
export function accountCard(input: AccountCardInput): AccountCard {
  const foreign = input.currency !== input.mainCurrency;
  const parsed = input.interestRate === null ? NaN : Number(input.interestRate);
  const rate = input.accountType === 'savings' && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  const none: AccountGraphic = { kind: 'none' };
  if (foreign) return { graphic: none, rate, foreign };
  if (input.accountType === 'savings') {
    return {
      graphic: input.balance.length >= 2 ? { kind: 'spark', points: [...input.balance] } : none,
      rate,
      foreign,
    };
  }
  if (input.accountType === 'checking' && input.month) {
    const { income, expense } = input.month;
    const top = Math.max(income, expense);
    if (top > 0) {
      return {
        graphic: { kind: 'flow', income, expense, incomeShare: income / top, expenseShare: expense / top },
        rate,
        foreign,
      };
    }
  }
  return { graphic: none, rate, foreign };
}

export interface LoanCardInput {
  principal: number;
  /** `LoanRow.repaidShare`: 1 − outstanding ÷ principal, 0–1. */
  repaidShare: number;
  matured: boolean;
  payoffDay: number | null;
  endDate: number | null;
}

export type LoanCard =
  | { kind: 'repaid'; ratio: number; endYear: number | null }
  | { kind: 'matured' }
  | { kind: 'none' };

/** A loan's card: a bar of how much is repaid and "splaceno 31 % · do 2044" (payoff, else the contract's end). */
export function loanCard(input: LoanCardInput): LoanCard {
  if (input.matured) return { kind: 'matured' };
  if (input.principal <= 0) return { kind: 'none' };
  const end = input.payoffDay ?? input.endDate;
  return {
    kind: 'repaid',
    ratio: input.repaidShare,
    endYear: end === null ? null : new Date(end * 1000).getUTCFullYear(),
  };
}

export interface PolicyCardInput {
  ended: boolean;
  premiumNative: { amount: number; currency: string };
  yearlyNative: { amount: number; currency: string };
  nextPayment: number | null;
  anniversary: number | null;
}

export interface PolicyCard {
  /** The yearly premium, or the one-off premium of a policy paid once. */
  amount: { amount: number; currency: string };
  perYear: boolean;
  /** The one date the card names: the next payment, else the anniversary; an ended policy says so. */
  date: { kind: 'next' | 'anniversary'; day: number } | { kind: 'ended' } | null;
}

/** A policy's card: the yearly premium as its number and one next date as its caption (spec H1). */
export function policyCard(input: PolicyCardInput): PolicyCard {
  const perYear = input.yearlyNative.amount > 0;
  return {
    amount: perYear ? input.yearlyNative : input.premiumNative,
    perYear,
    date: input.ended
      ? { kind: 'ended' }
      : input.nextPayment !== null
        ? { kind: 'next', day: input.nextPayment }
        : input.anniversary !== null
          ? { kind: 'anniversary', day: input.anniversary }
          : null,
  };
}
```

- [ ] **Step 5: Run** the two files — expect PASS. Gates.
- [ ] **Step 6: Commit**

```bash
git add src/utils/bank-activity.ts src/utils/bank-activity.test.ts src/mobile/lib/finance-cards.ts src/mobile/lib/finance-cards.test.ts
git commit -m "feat(mobile): Finance card rules and this month's account flow as pure functions"
```

---

### Task 6: Finance as cards, "Vývoj hotovosti" under the accounts

**Files:**
- Modify: `src/hooks/use-bank-account-activity.ts`
- Modify: `src/mobile/hooks/use-finance.ts`
- Modify: `src/mobile/pages/Finance.tsx`
- Modify: `src/mobile/lib/finance-rows.ts`, `src/mobile/lib/finance-rows.test.ts` (remove `accountTrail`)
- Modify: `src/i18n/locales/*/mobile.json` (ten)

**Interfaces:**
- Consumes: Task 5 (`thisMonthFlow`, `sectionLayout`, `accountCard`, `loanCard`, `policyCard`), Task 3 (`EntityCards`, `EntityCard`, `Sparkline`, `ShareBar`, `FlowBars`, `TrendCard`), `balanceLine` (`@/mobile/lib/balance-line`), `bankAccountsApi.getBalanceRecords`, `useApprox`, `usePeriodText`.
- Produces: `AccountActivity.month: FlowSummary`; `Finance.balanceLines: Map<string, LinePoint[]>`.

- [ ] **Step 1: Data.** `use-bank-account-activity.ts`: `AccountActivity` gains `/** This UTC month's flow in the account currency (the phone's account card). */ month: FlowSummary;`, set to `thisMonthFlow(inAccountCurrency.rows, currency, Date.now() / 1000)` next to `last30`. `use-finance.ts`: for accounts with `accountType === 'savings'` in the main currency, `useQueries({ queries: savings.map((a) => ({ queryKey: ['bank-balance-records', a.id], queryFn: () => bankAccountsApi.getBalanceRecords(a.id) })) })` (the key `useBalanceRecords` uses, so a balance write refreshes it) and `balanceLines: new Map(savings.map((a, i) => [a.id, balanceLine(queries[i].data ?? [], today, chartPeriodStart('1Y', today)).points]))` with `today = utcDayFloor(Date.now() / 1000)`; not part of `pending` (the card draws its line when it arrives).
- [ ] **Step 2: Accounts.** Remove both heroes. `AccountsSection` (only when D's `showAccounts`): `SectionHead title={t('finance.sections.accounts')} note={totalUnknown ? '—' : t('finance.cards.accountsTotal', { amount: money0(totals.balance) }) + fxTail}`; then by `sectionLayout(sorted.length)`:
  - `cards`: `EntityCards` of `EntityCard` per account: `chip={<AccountChip type={account.accountType} />}`, `title` with the excluded badge as today, `sub`: the bank (`sub.institution ?? t('finance.manual')`) and, from `accountCard`, `rate !== null` → `· ${t('finance.cards.rate', { rate: fmt.percent(rate / 100, 1) })}`, `foreign` → `· ${sub.currency}` (`SubFacts`, as today); `value={moneyText(balance, sub.currency, { decimals: 0 })}`; `valueSub={card.foreign ? approx(balance, sub.currency) : undefined}`; graphic `flow` → `<FlowBars … incomeText={moneyText(income, currency, { decimals: 0 })} expenseText=… label={t('finance.cards.flowLabel', { income, expense })} />`, `spark` → `<Sparkline points={…} step />`; `href={accountPath(account.id)}`; `menu` exactly today's (label, Zadat zůstatek, Importovat, Přidat transakci).
  - `rows`: today's `EntityRow` with `chip`, `title`, `value`, `href`, `menu` only (no `sub`, no `valueSub`).
- [ ] **Step 3: "Vývoj hotovosti".** Right after the account cards (only with `showAccounts` and `charted`, as today): `SectionHead title={t('finance.sections.cashTrend')} note={trendChange ? \`${moneyText(trendChange.delta, mainCurrency, { signed: true, decimals: 0 })} ${trendLabel}${fxTail}\` : undefined}` and `<TrendCard label={t('finance.cashTrendLabel')} period={period} periods={CHART_PERIODS} onPeriodChange={setPeriod} points={trend.points} zeroBaseline={period === 'All'} formatValue={money0} />`. The `UncategorizedRow` stays above the Účty section.
- [ ] **Step 4: Loans.** `LoansSection` keeps its head. `cards`: `EntityCard` with `chip` (CreditCard `RowChip`), `title={row.loan.name}`, `sub={fmt.percent(Number(row.loan.interestRate) / 100, 2)}` (the rate, today's row lead; a loan has no lender field), `value={moneyText(row.outstanding, row.currency, { decimals: 0 })}`, `valueSub={approx(row.outstanding, row.currency)}`; from `loanCard({ principal: row.principal, repaidShare: row.repaidShare, matured: row.matured, payoffDay: row.payoffDay, endDate: row.loan.endDate })`: `repaid` → `graphic={<ShareBar ratio={c.ratio} label={pct} />}`, `caption={c.endYear === null ? t('finance.cards.repaidNoEnd', { percent }) : t('finance.cards.repaid', { percent, year: c.endYear })}` with `percent = fmt.percent(c.ratio, 0)`; `matured` → `caption={t('loans:table.matured')}`; `href`, `menu` as today. `rows`: name, number, `href`, `menu`.
- [ ] **Step 5: Policies.** `cards`: `EntityCard` with today's type icon chip, `title={row.policy.policyName}`, `sub={row.policy.provider}`; from `policyCard(row)`: `value={c.perYear ? t('period.year', { amount: moneyText(c.amount.amount, c.amount.currency, { decimals: 0 }) }) : moneyText(…)}`, `valueSub={approx(c.amount.amount, c.amount.currency)}`; caption: `next` → `t('finance.nextPayment', { date: fmt.day(day, shortDayOptions(day)) })`, `anniversary` → `t('finance.cards.anniversary', { date })`, `ended` → `t('insurance:table.ended')`, `captionOnly`; `href`, `menu` as today. `rows`: name, number, `href`, `menu`. `UpcomingPremiums` stays under the policies.
- [ ] **Step 6: Clean up.** Delete `accountTrail` and its `describe` from `finance-rows.ts` / `finance-rows.test.ts` (no caller left; `accountSub`, `cashChange`, `sortAccounts` stay). `FinanceSkeleton` stays as it is. Remove the now unused imports (`Hero`, `cashChange` if no longer called on the page). Update the page's doc comment (spec H1: accounts, loans and policies as cards; "Vývoj hotovosti" right under the accounts; rows from six).
- [ ] **Step 7: Strings**, `mobile.json` ten locales: `finance.sections.cashTrend` and a new `finance.cards`:

```json
"cashTrend": "Vývoj hotovosti"
```

```json
"cards": {
  "accountsTotal": "celkem {{amount}}",
  "rate": "{{rate}} p. a.",
  "flowLabel": "Tento měsíc: příchozí {{income}}, odchozí {{expense}}",
  "repaid": "splaceno {{percent}} · do {{year}}",
  "repaidNoEnd": "splaceno {{percent}}",
  "anniversary": "výročí {{date}}"
}
```

`en`: `"Cash trend"`; `"total {{amount}}"`, `"{{rate}} p.a."`, `"This month: in {{income}}, out {{expense}}"`, `"{{percent}} repaid · until {{year}}"`, `"{{percent}} repaid"`, `"renews {{date}}"`. Delete from all ten: `finance.total`, `finance.trail` (whole object). Keep `finance.change30` and `finance.noMovements` (AccountDetail).
- [ ] **Step 8: Gates, a look** (sample profile; a profile with six policies → rows; D's switch off → no Účty and no trend; dark; 360 pt, 130 %), commit:

```bash
git add src/hooks/use-bank-account-activity.ts src/mobile/hooks/use-finance.ts src/mobile/pages/Finance.tsx src/mobile/lib/finance-rows.ts src/mobile/lib/finance-rows.test.ts src/i18n/locales/*/mobile.json
git commit -m "feat(mobile): Finance as cards, the cash trend under the accounts, rows from six"
```

---

### Task 7: Akcie: lower chart and one compact line of stats

**Files:**
- Modify: `src/mobile/components/Hero.tsx`, `src/mobile/components/wealth/ClassHero.tsx`
- Create: `src/mobile/components/CompactStats.tsx`
- Modify: `src/mobile/pages/Stocks.tsx`
- Modify: `src/i18n/locales/*/mobile.json` (ten; removals only)

**Interfaces:**
- Consumes: `StatItem` (`@/mobile/components/StatRow`), `useFitText`.
- Produces: `Hero` prop `chartHeight?: number` (default 160, passed to `ScrubChart.height`); `ClassHero` prop `chartHeight?: number` (passed through); `CompactStats({ stats }: { stats: Omit<StatItem, 'note'>[] })`.

- [ ] **Step 1: `chartHeight`.** `Hero`: `/** The chart's height; 160 pt by default (spec §10.4), lower where the list under it matters more (Akcie, spec H2). */ chartHeight?: number;` → `<ScrubChart height={chartHeight} … />`. `ClassHero`: same prop, passed to `Hero`.
- [ ] **Step 2: `CompactStats`** (prototype `.x-mini`): one card `mb-3 grid grid-cols-3 rounded-r3 border border-line bg-[linear-gradient(180deg,var(--paper),var(--paper-2))] py-2.5 shadow-e1`, cells `min-w-0 px-3` with `border-l border-line-soft` from the second; label `block truncate text-m-caption text-ink-3`; value `block overflow-hidden whitespace-nowrap text-m-row num` (`text-gain` / `text-loss` / `text-ink` by `tone`), shrunk to fit like `StatRow` (`useFitText(ref, values.join('\n'))`, `clamp(12px, ${fit}px, var(--m-fs-row))`) so no amount ends in an ellipsis; a `loading` value is the skeleton bar with `common:status.loading` for VoiceOver.
- [ ] **Step 3: `Stocks.tsx`.** `<ClassHero … chartHeight={96} />` (the buy and sell legend stays, open point 4). In `PortfolioStats` drop the three `note`s and render `<CompactStats stats={stats} />`; the InlineAlert with the TWR quality notes stays under it. Delete from all ten locales the keys only those notes used: `wealth.stocks.twrNote`, `wealth.stocks.twrOnlyNote`, `wealth.stocks.twrNoHistory` (keep `wealth.stocks.yieldNote`, used by `PositionStats`). Update the page's doc comment ("three stats in one line under a 96 pt chart, spec H2").
- [ ] **Step 4: Gates, a look** (sample: three positions visible without scrolling at 390 pt; largest text size: the line holds, amounts shrink, nothing cut), commit:

```bash
git add src/mobile/components/Hero.tsx src/mobile/components/wealth/ClassHero.tsx src/mobile/components/CompactStats.tsx src/mobile/pages/Stocks.tsx src/i18n/locales/*/mobile.json
git commit -m "feat(mobile): Akcie with a lower chart and its stats in one line"
```

---

### Task 8: Phone projection rules as pure functions

**Files:**
- Create: `src/mobile/lib/phone-projection.ts`, `src/mobile/lib/phone-projection.test.ts`
- Modify (only if F did not export it): F's shared module (expected `src/utils/projection-band.ts` + its test) and `src/pages/Projection.tsx`

**Interfaces:**
- Consumes: `ProjectionSettings` (`@shared/schema`), `ClassParams`, `ProjectionClassKey`, `resolveClassParams` (`@/components/projection/projection-classes`), F's module.
- Produces:
  - `ClassEdit { rate?: number; contribution?: number; enabled?: boolean }`, `ProjectionEdits = Partial<Record<Exclude<ProjectionClassKey, 'loans'>, ClassEdit>>`
  - `draftSettings(stored: readonly ProjectionSettings[], params: readonly ClassParams[], edits: ProjectionEdits, reportCurrency: string): ProjectionSettings[]`
  - `hasEdits(edits: ProjectionEdits): boolean`
  - `niceRound(value: number): number`, `depositRange(eurRate: number | null, current: number): { max: number; step: number }`, `rateRange(current: number): { min: number; max: number; step: number }`
  - `shownDeposit(param: ClassParams, toReport: (amount: number, currency: string) => number | null): number`
  - (if missing in F) `projectionSummary(band: ProjectionBand, params: readonly ClassParams[], toReport): ProjectionSummary`

- [ ] **Step 1: Write `src/mobile/lib/phone-projection.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import type { ProjectionSettings } from '@shared/schema';
import { resolveClassParams } from '@/components/projection/projection-classes';
import { depositRange, draftSettings, hasEdits, niceRound, rateRange, shownDeposit } from './phone-projection';

const row = (assetType: ProjectionSettings['assetType'], extra: Partial<ProjectionSettings> = {}): ProjectionSettings => ({
  id: `id-${assetType}`, assetType, yearlyGrowthRate: '', monthlyContribution: '0', contributionCurrency: 'EUR', enabled: true, ...extra,
});
const stored = [row('investments', { yearlyGrowthRate: '7', monthlyContribution: '300' }), row('loans')];
const params = resolveClassParams(stored, { savingsRate: 1.2, bondsRate: 3.4 });

describe('draftSettings', () => {
  it('without edits sends what is stored, a derived rate still blank', () => {
    const draft = draftSettings(stored, params, {}, 'EUR');
    expect(draft.find((s) => s.assetType === 'investments')).toMatchObject({ yearlyGrowthRate: '7', monthlyContribution: '300', contributionCurrency: 'EUR', enabled: true });
    expect(draft.find((s) => s.assetType === 'savings')).toMatchObject({ yearlyGrowthRate: '', monthlyContribution: '0' });
    expect(draft.filter((s) => s.assetType === 'loans')).toHaveLength(1);
    expect(draft).toHaveLength(7);
  });

  it('turns an edited rate explicit and an edited deposit into the report currency', () => {
    const draft = draftSettings(stored, params, { savings: { rate: 2 }, investments: { contribution: 500 } }, 'CZK');
    expect(draft.find((s) => s.assetType === 'savings')?.yearlyGrowthRate).toBe('2');
    expect(draft.find((s) => s.assetType === 'investments')).toMatchObject({ monthlyContribution: '500', contributionCurrency: 'CZK', yearlyGrowthRate: '7' });
  });

  it('takes a class out of the projection and gives real estate no deposit', () => {
    const draft = draftSettings(stored, params, { crypto: { enabled: false }, real_estate: { contribution: 100 } }, 'EUR');
    expect(draft.find((s) => s.assetType === 'crypto')?.enabled).toBe(false);
    expect(draft.find((s) => s.assetType === 'real_estate')?.monthlyContribution).toBe('0');
  });
});

describe('hasEdits', () => {
  it('is true only once something was moved', () => {
    expect(hasEdits({})).toBe(false);
    expect(hasEdits({ crypto: {} })).toBe(false);
    expect(hasEdits({ crypto: { rate: 7 } })).toBe(true);
  });
});

describe('slider ranges', () => {
  it('rounds to 1, 2, 2.5 or 5 times a power of ten', () => {
    expect([2000, 50400, 625, 25, 3125, 0].map(niceRound)).toEqual([2000, 50000, 500, 25, 2500, 0]);
  });

  it('spans about 2 000 € in the report currency in 80 steps, never under the start', () => {
    expect(depositRange(1, 0)).toEqual({ max: 2000, step: 25 });
    expect(depositRange(25.2, 0)).toEqual({ max: 50000, step: 500 });
    expect(depositRange(null, 0)).toEqual({ max: 2000, step: 25 });
    expect(depositRange(1, 3010)).toEqual({ max: 3025, step: 25 });
  });

  it('keeps 0–15 % unless the stored rate lies outside', () => {
    expect(rateRange(7)).toEqual({ min: 0, max: 15, step: 0.1 });
    expect(rateRange(18.5)).toEqual({ min: 0, max: 19, step: 0.1 });
    expect(rateRange(-2)).toEqual({ min: -2, max: 15, step: 0.1 });
  });
});

describe('shownDeposit', () => {
  it('shows a stored deposit in the report currency, 0 without a rate', () => {
    const inv = params.find((p) => p.cls.key === 'investments')!;
    expect(shownDeposit(inv, (amount) => amount * 25)).toBe(7500);
    expect(shownDeposit(inv, () => null)).toBe(0);
  });
});
```

- [ ] **Step 2: Run; expect failure** — `npx vitest run src/mobile/lib/phone-projection.test.ts` — FAIL (`./phone-projection` missing).
- [ ] **Step 3: Implement `src/mobile/lib/phone-projection.ts`**

```ts
import type { ProjectionSettings } from '@shared/schema';
import type { ClassParams, ProjectionClassKey } from '@/components/projection/projection-classes';

type ClassKey = Exclude<ProjectionClassKey, 'loans'>;

/** What the phone's sliders and switch changed on one class; nothing of it is saved (spec H3). */
export interface ClassEdit {
  rate?: number;
  /** In the report currency. */
  contribution?: number;
  enabled?: boolean;
}
export type ProjectionEdits = Partial<Record<ClassKey, ClassEdit>>;

/**
 * The parameters the phone's projection runs with (`ProjectionInput.settings`): the stored ones with
 * this screen's edits over them. An edited rate is sent as an explicit rate (a derived savings or
 * bonds rate turns explicit, as the desktop dialog does); an edited deposit is in `reportCurrency`;
 * an untouched one keeps its stored amount and currency. Real estate has no deposit. A stored loans
 * row travels unchanged.
 */
export function draftSettings(
  stored: readonly ProjectionSettings[],
  params: readonly ClassParams[],
  edits: ProjectionEdits,
  reportCurrency: string
): ProjectionSettings[] {
  const classes = params.map((p): ProjectionSettings => {
    const saved = stored.find((s) => s.assetType === p.cls.key);
    const edit = edits[p.cls.key] ?? {};
    const deposit = p.cls.hasContribution && edit.contribution !== undefined;
    return {
      id: saved?.id ?? '',
      assetType: p.cls.key,
      yearlyGrowthRate: edit.rate !== undefined ? String(edit.rate) : (saved?.yearlyGrowthRate ?? ''),
      monthlyContribution: !p.cls.hasContribution
        ? '0'
        : deposit
          ? String(edit.contribution)
          : (saved?.monthlyContribution ?? '0'),
      contributionCurrency: deposit || !saved?.contributionCurrency ? reportCurrency : saved.contributionCurrency,
      enabled: edit.enabled ?? p.enabled,
    };
  });
  return [...classes, ...stored.filter((s) => s.assetType === 'loans')];
}

/** Something was changed on this screen ("Vrátit původní hodnoty" has something to undo). */
export function hasEdits(edits: ProjectionEdits): boolean {
  return Object.values(edits).some((edit) => edit !== undefined && Object.keys(edit).length > 0);
}

/** The nearest of 1, 2, 2.5 and 5 times a power of ten (0 for nothing). */
export function niceRound(value: number): number {
  if (!(value > 0)) return 0;
  const power = 10 ** Math.floor(Math.log10(value));
  const candidates = [1, 2, 2.5, 5, 10].map((m) => m * power);
  return candidates.reduce((best, c) =>
    Math.abs(Math.log(c / value)) < Math.abs(Math.log(best / value)) ? c : best
  );
}

/**
 * The deposit slider of a class: about 2 000 € worth in the report currency (the prototype's euro
 * range), in some 80 steps, and never under the deposit it starts on. `eurRate` is how many units
 * of the report currency one euro buys; `null` without a rate (2 000 units then).
 */
export function depositRange(eurRate: number | null, current: number): { max: number; step: number } {
  const base = niceRound(2000 * (eurRate ?? 1));
  const step = niceRound(base / 80);
  return { max: Math.max(base, Math.ceil(current / step) * step), step };
}

/** The growth slider: 0–15 % by 0,1, widened to hold a stored rate outside it. */
export function rateRange(current: number): { min: number; max: number; step: number } {
  return { min: Math.min(0, Math.floor(current)), max: Math.max(15, Math.ceil(current)), step: 0.1 };
}

/** A class's deposit as the slider shows it, in the report currency; 0 when it has no rate (the projection leaves it out too). */
export function shownDeposit(
  param: ClassParams,
  toReport: (amount: number, currency: string) => number | null
): number {
  if (param.contribution <= 0 || !param.contributionCurrency) return 0;
  return toReport(param.contribution, param.contributionCurrency) ?? 0;
}
```

- [ ] **Step 4: `projectionSummary`, only if F's module lacks it.** Add to F's module, with a test of the sample numbers (today, projected, lo, hi, returns = asset growth − contributions, weighted rate over enabled classes by today's value), and replace the desktop page's inline lines (today's `src/pages/Projection.tsx:135-144` and `:239-296`) by a call to it:

```ts
export interface ProjectionSummary {
  today: number; projected: number; delta: number; lo: number; hi: number;
  contributions: number; returns: number; monthly: number; weightedRate: number;
}

/** The figures both projection screens show, from the three runs and the parameters they ran with. */
export function projectionSummary(
  band: ProjectionBand,
  params: readonly ClassParams[],
  toReport: (amount: number, currency: string) => number | null
): ProjectionSummary {
  const timeline = band.mid.timeline.map(toProjectionPoint);
  const first = timeline[0];
  const last = timeline[timeline.length - 1];
  const today = first?.netWorth ?? 0;
  const projected = last?.netWorth ?? 0;
  const end = (run: PortfolioProjection) => amountOf(run.timeline[run.timeline.length - 1]?.netWorth) ?? projected;
  const contributions = amountOf(band.mid.totalContributions) ?? 0;
  const monthly = params.reduce(
    (s, p) => s + (p.enabled && p.contribution > 0 && p.contributionCurrency ? (toReport(p.contribution, p.contributionCurrency) ?? 0) : 0),
    0
  );
  const held = (p: ClassParams) => (p.enabled && first ? Math.max(0, first[p.cls.field]) : 0);
  const active = params.reduce((s, p) => s + held(p), 0);
  return {
    today, projected, delta: projected - today, lo: end(band.lo), hi: end(band.hi), contributions,
    returns: (last?.totalAssets ?? 0) - (first?.totalAssets ?? 0) - contributions,
    monthly,
    weightedRate: active > 0 ? params.reduce((s, p) => s + held(p) * p.rate, 0) / active : 0,
  };
}
```

- [ ] **Step 5: Run** `npx vitest run src/mobile/lib/phone-projection.test.ts` (and F's module test if touched) — PASS. Gates.
- [ ] **Step 6: Commit** (add F's module, its test and `src/pages/Projection.tsx` only if Step 4 ran):

```bash
git add src/mobile/lib/phone-projection.ts src/mobile/lib/phone-projection.test.ts
git commit -m "feat(mobile): unsaved projection parameters and slider ranges as pure functions"
```

---

### Task 9: Projekce on the phone

**Files:**
- Create: `src/mobile/hooks/use-phone-projection.ts`
- Create: `src/mobile/components/SliderRow.tsx`, `src/mobile/components/ProjectionRow.tsx`
- Create: `src/mobile/pages/Projection.tsx`
- Modify: `src/mobile/shell/routes.ts`, `src/mobile/shell/routes.test.ts`, `src/mobile/shell/MobileShell.tsx`
- Modify: `src/mobile/pages/Overview.tsx`
- Modify: `src/mobile/components/demo/DemoCard.tsx` (or the file where G keeps the question list)
- Modify: `src/i18n/locales/*/mobile.json` (ten)

**Interfaces:**
- Consumes: Task 8, F's module (`fetchProjectionBand`, `bandChartPoints`, `isTooLittleData`, `promptAmounts`, `promptClass`, `projectionSummary`, the stored-band query key), `projectionApi.getSettings`, `resolveClassParams`, `PROJECTION_CLASSES`, `MoonyBandChart`, `horizonAxisLabels`, `ScaledChartLegend`, `SwitchRow`, `EntityRow` (`expanded`, `below`), `useDebouncedValue`, `useCurrency`.
- Produces: `routes.projection = '/projection'`; `useStoredProjection(): { band: ProjectionBand | undefined; isLoading: boolean; isError: boolean }`; `usePhoneProjection()` (below); `SliderRow({ id, label, valueText, value, min, max, step, onChange })`; `ProjectionRow()`.

- [ ] **Step 1: Route.** `routes.ts`: `/** Projekce, pushed on Přehled (spec H3). */ projection: '/projection',` and `OVERVIEW_DETAILS = [routes.agenda, routes.projection]`. `routes.test.ts`: `expect(tabForPath(routes.projection)).toBe('overview')`, `expect(tabForPath('/projections')).toBeNull()`, `expect(isShellPath('/projection')).toBe(true)`. `MobileShell.tsx`: `<ProtectedRoute path={routes.projection} component={Projection} />` after the agenda route. Run `npx vitest run src/mobile/shell/routes.test.ts` before (FAIL) and after (PASS).
- [ ] **Step 2: Hooks** (`use-phone-projection.ts`). The phone runs the 20-year yearly projection (`HORIZON = 20`, `viewType: 'yearly'`, `excludePersonalRealEstate: user?.excludePersonalRealEstate ?? false`).
  - `useStoredProjection()`: `useQuery` with F's stored-band key and `queryFn: () => fetchProjectionBand({ horizonYears: 20, viewType: 'yearly', excludePersonalRealEstate }, currencyCode)`; shared by `ProjectionRow` and the screen.
  - `usePhoneProjection()`: `settings` (`['projection-settings']`, as the desktop); `stored = useStoredProjection()`; `params = resolveClassParams(settings, stored.band?.mid.calculatedDefaults ?? { savingsRate: 0, bondsRate: 0 })`; `const [edits, setEdits] = useState<ProjectionEdits>({})`; `const debounced = useDebouncedValue(edits, 120)`; `draft = draftSettings(settings, params, debounced, reportCurrency)`; an edited band `useQuery({ queryKey: ['projection', 'phone-draft', currencyCode, fxRevision, excludePersonalRealEstate, JSON.stringify(draft)], queryFn: () => fetchProjectionBand({ …, settings: draft }, currencyCode), enabled: hasEdits(debounced) && stored.band !== undefined, placeholderData: keepPreviousData })`; `band = hasEdits(debounced) ? (edited.data ?? stored.band) : stored.band`; `effective = resolveClassParams(draft, defaults)`; `summary = band && projectionSummary(band, effective, toReport)`; `thin = band ? isTooLittleData(band, effective) : false`; `points = band ? bandChartPoints(band, summary.monthly, 12) : []`. Returns `{ band, params: effective, summary, points, thin, edits, setEdit(key, patch), reset: () => setEdits({}), reportCurrency, isLoading, isError }` where `setEdit` merges into `edits[key]`. `toReport = (amount, from) => convert(amount, from, reportCurrency)`. Nothing here calls `saveSettings`; leaving the screen unmounts the state, which is the restore the spec asks for.
- [ ] **Step 3: `SliderRow`**: a `div className="py-2"`; a line `flex items-baseline justify-between gap-2.5` with `label htmlFor={id} className="text-m-body font-semibold text-ink"` and `output htmlFor={id} className="text-m-row text-ink num"` (`valueText`); `input id type="range" min max step value onChange={(e) => onChange(Number(e.currentTarget.value))} aria-valuetext={valueText} className="mt-0.5 block h-11 w-full accent-[var(--dark)]"`.
- [ ] **Step 4: The screen `Projection.tsx`.** Translators: `t` = `mobile`, `tr` = `reports`, `tc` = `common`; `money = (v) => moneyText(v, reportCurrency, WHOLE)`, `compact = (v) => moneyText(v, reportCurrency, { compact: true, decimals: 1 })`. The band chart is the desktop's `MoonyBandChart` (it reads its colours through `useChartTokens`, so it follows the theme); its axis ticks are fixed-size, as the phone's chart ticks are by ruling. `Screen title={tc('nav.projection')} leading={<NavTextButton label={t('tabs.overview')} onClick={useBack(routes.overview)} chevron />}` (a short fixed name: title in the bar, as Co vás čeká). Body, top to bottom:
  1. `p className="mx-0.5 mb-2 text-m-lead text-ink-3"`: `tr('projection.status', { date: fmt.date(new Date()) })`.
  2. The pinned hero: `section className="sticky top-0 z-[3] mb-3.5 rounded-r4 border border-line bg-[linear-gradient(180deg,var(--paper),var(--paper-2))] px-4 pb-3 pt-4 shadow-e1"`: label `tr('projection.hero.label', { count: 20 })` (`text-m-sub text-ink-3`); the number `money(summary.projected)` (`text-m-display num`, `useFitText` as `Hero`); the change line: thin → `t('projection.flat')`, else the ▲/▼ badge of `summary.delta / summary.today` and `tr('projection.hero.deltaNote', { lo: compact(summary.lo), hi: compact(summary.hi) })`; then either `MoonyBandChart` (`points`, `height={120}`, `formatValue={money}`, `axisLabels={horizonAxisLabels(new Date().getUTCFullYear(), 20, tc('charts.today'))}`, no milestones) with `ScaledChartLegend` items `tr('projection.legend.expected')` `line`, `tr('projection.legend.band')` `block var(--s4)`, `tr('projection.legend.base')` `dash`; or, when `thin`, the prompt (`rounded-r3 bg-well px-5 py-4 text-center`): F's prompt title and text, and three buttons `min-h-11 rounded-full border border-line bg-paper px-3.5 text-m-sub font-semibold text-ink` with F's amount label for each of `promptAmounts(reportCurrency)`, each `onClick={() => { setEdit(promptClass(params), { contribution: amount }); setOpen(promptClass(params)); }}` (nothing saved).
  3. `StatRow` of two: `t('statWide.deposits20')` = `money(summary.contributions)` with note `summary.monthly > 0 ? tr('projection.stats.contributionsNoteNoShare', { monthly: money(summary.monthly) }) : t('projection.noDeposits')`; `t('statWide.growth')` = signed `money(summary.returns)` with note `tr('projection.stats.growthNoteNoShare')`.
  4. `p className="mx-1 mb-1.5 text-m-sub text-ink-3 num"`: `t('projection.sum', { monthly: money(summary.monthly), rate: fmt.percent(summary.weightedRate / 100, 1) })`.
  5. A line `mx-1 mb-2 flex flex-wrap items-center justify-between gap-x-2.5 text-m-caption text-ink-4`: `t('projection.whatIf')` and, while `hasEdits(edits)`, a text button `t('projection.reset')` (`min-h-11 text-m-caption font-semibold text-ink`) → `reset()`.
  6. `EntityRows` of the classes in `PROJECTION_CLASSES` order whose menu preference is on (`savings` ↔ D's `bankAccounts`, `investments`, `crypto`, `bonds`, `real_estate` ↔ `realEstate`, `other_assets` ↔ `otherAssets`; each default on): `EntityRow` with `chip` (RowChip: `Landmark`, `TrendingUp`, `Bitcoin`, `FileText`, `House`, `Gem`), `title={tr(\`projection.categories.${p.cls.labelKey}\`)}`, `value={money(first?.[p.cls.field] ?? 0)}` (today's value from `band.mid.timeline[0]`), `sub`: off → `t('projection.classOff')`, real estate → `t('projection.classSubGrowth', { rate })`, else `t('projection.classSub', { rate, amount: t('period.month', { amount: money(deposit) }) })` with `rate = fmt.percent(p.rate / 100, 1)`, `deposit = shownDeposit(p, toReport)`; `onClick` toggles `open` (one class at a time; first `investments`, or `promptClass(params)` when `thin`), `expanded={open === key}`, `below` when open: a `div className="bg-well px-3.5 pb-3 pl-[62px] pt-1"` with `SliderRow` "Růst ročně" (`tr('projection.table.growth')`, `rateRange(p.rate)`, `valueText = fmt.percent(rate / 100, 1)`, `onChange={(rate) => setEdit(key, { rate })}`), then for a class with a deposit `SliderRow` "Vklad měsíčně" (`tr('projection.table.contribution')`, `depositRange(convert(1, 'EUR', reportCurrency), deposit)`, `valueText = money(deposit)`, `onChange={(contribution) => setEdit(key, { contribution })}`) or for real estate `p className="mt-1.5 text-m-sub text-ink-4"` `t('projection.noDeposit')`, then `SwitchRow id={\`pj-on-${key}\`} label={t('projection.inProjection')} sub={t('projection.inProjectionSub')} checked={p.enabled} onCheckedChange={(enabled) => setEdit(key, { enabled })}`. A row that is off shows its title and value in `text-ink-4`.
  7. `p className="mx-1 mt-1 text-m-caption text-ink-4"`: `tr('projection.table.loansNote')` and `tr('projection.disclaimer')`.
  While loading: the hero and four rows in outline (the `WealthSkeleton` pattern); `isError`: `<LoadError message={t('loadError.projection')} />`; F's empty case (nothing to project) → `ScaledEmptyState` with `tr('projection.empty.title')`, `tr('projection.empty.description')` and no action.
- [ ] **Step 5: `ProjectionRow` on Přehled** (open point 5): `EntityRows` with one `EntityRow`: `chip={<RowChip><ChartLine strokeWidth={1.75} /></RowChip>}`, `title={tc('nav.projection')}`, `sub`: loading → `<LineSkeleton />`; a band that is not thin → `t('overview.projection.sub', { amount: moneyText(summary.projected, reportCurrency, isCompactAmount(summary.projected) ? { compact: true, decimals: 1 } : WHOLE) })`; else `t('overview.projection.subPlain')`; `href={routes.projection}`, `chevron`. In `Overview.tsx` render `<ProjectionRow />` right after `<StatRow stats={stats} />` inside the content branch (so above Údržba and "Co vás čeká").
- [ ] **Step 6: The sample card's third question.** In G's question list add (or un-hide) the third entry: icon `ChartLine`, title `mobile:demo.questions.projection.title`, sub `mobile:demo.questions.projection.sub`, target `routes.projection`. If G already wrote those two keys in all ten locales, reuse them; otherwise add them next to G's other question keys: cs `"Co bude za dvacet let"` / `"Projekce · čisté jmění za 20 let"`, en `"What happens in twenty years"` / `"Projection · net worth in 20 years"`.
- [ ] **Step 7: Strings**, `mobile.json`, ten locales. New top-level `projection`:

```json
"projection": {
  "flat": "stejně jako dnes",
  "noDeposits": "bez vkladů",
  "sum": "Vklady celkem {{monthly}} měsíčně · vážený očekávaný výnos {{rate}} ročně",
  "whatIf": "Jen na zkoušku, nic se neuloží. Parametry se nastavují a ukládají na počítači.",
  "reset": "Vrátit původní hodnoty",
  "classSub": "Růst ročně {{rate}} · vklad {{amount}}",
  "classSubGrowth": "Růst ročně {{rate}}",
  "classOff": "mimo projekci · zůstává na dnešní hodnotě",
  "noDeposit": "Nemovitosti nemají měsíční vklad.",
  "inProjection": "V projekci",
  "inProjectionSub": "Vypnutá třída zůstává na dnešní hodnotě."
}
```

`en`: `"the same as today"`, `"no deposits"`, `"Deposits {{monthly}} a month in total · weighted expected return {{rate}} a year"`, `"Just to try out; nothing is saved. Parameters are set and saved on the computer."`, `"Restore the original values"`, `"Growth {{rate}} a year · deposit {{amount}}"`, `"Growth {{rate}} a year"`, `"left out · stays at today's value"`, `"Real estate has no monthly deposit."`, `"In the projection"`, `"A class switched off stays at today's value."`.
Also `statWide.deposits20` cs `"Vklady za 20 let"` / en `"20-year deposits"`, `statWide.growth` cs `"Růst z výnosů"` / en `"Growth from returns"` (the locale test measures them against a half tile: shorten a translation it rejects), `overview.projection.sub` cs `"Čisté jmění za 20 let ≈ {{amount}}"` / en `"Net worth in 20 years ≈ {{amount}}"`, `overview.projection.subPlain` cs `"Kam povede vaše jmění za 20 let"` / en `"Where your net worth goes in 20 years"`, `loadError.projection` cs `"Projekci se nepodařilo spočítat."` / en `"The projection could not be calculated."`. Reused without change: `common:nav.projection`, `common:charts.today`, `reports:projection.{status,hero.label,hero.deltaNote,legend.*,stats.contributionsNoteNoShare,stats.growthNoteNoShare,table.growth,table.contribution,table.loansNote,categories.*,disclaimer,empty.*}` and F's prompt strings.
- [ ] **Step 8: Gates, a look** (sample: Přehled row with ≈ number → screen; Akcie open; sliders move the number and the band; switch "V projekci" off flattens the class; "Vrátit původní hodnoty" restores; back and in again shows the stored values; the desktop's Parametry projekce unchanged; a fresh one-account profile shows the prompt and a tap draws the line), commit:

```bash
git add src/mobile/hooks/use-phone-projection.ts src/mobile/components/SliderRow.tsx src/mobile/components/ProjectionRow.tsx src/mobile/pages/Projection.tsx src/mobile/shell/routes.ts src/mobile/shell/routes.test.ts src/mobile/shell/MobileShell.tsx src/mobile/pages/Overview.tsx src/mobile/components/demo/DemoCard.tsx src/i18n/locales/*/mobile.json
git commit -m "feat(mobile): Projekce on the phone, tried out without saving"
```

---

### Task 10: Live check and docs

**Files:**
- Modify: `docs/design-system/README.md` (§13), `docs/design-system/mobile.css`, `docs/design-system/mobile.html`
- Modify: `CHANGELOG.md` (`[Unreleased]`)

- [ ] **Step 1: Docs.**
  - README §13: a paragraph "**Cards on Majetek and Finance** (spec 2026-12-06 H1)": the one rule (a name, one number, one graphic, at most one short caption); the Majetek header keeps its detail and its bar has a fixed colour per class without folding (s1 Nemovitosti, s2 Akcie, s3 Hotovost, s4 Ostatní aktiva, `s2-tint` Krypto, `s4-tint` Dluhopisy), a tap on a segment or a legend item scrolls to the card and flashes it; the graphic table of both tabs and the fall-backs (`wealthCard`, `accountCard`, `loanCard`, `policyCard`); Finance's sections turn into one-line rows from six items (`ROWS_FROM`); cards keep the rows' targets and menus. One line each for Akcie (96 pt chart, `CompactStats`) and Projekce (pinned number and band, sliders that save nothing, `SliderRow`).
  - `mobile.css`: `.m-acard` (+ `__top`, `__name`, `__sub`, `__v`, `__vs`, `__g`, `__cap`, `__ic`, `.is-flash`), `.m-spark`, `.m-sharebar`, `.m-mat`, `.m-flowbars`, `.m-mini`, `.m-slider`, mirroring the components (tokens only).
  - `mobile.html`: frames for Majetek as cards, Finance as cards (one section of six policies as rows), Akcie with the compact line, and Projekce (open class, thin prompt), in German, at 360 / 390 / 430; run its overflow check in Světlý and Tmavý at 100 %, 130 % and Největší: nothing overflows, no cut text holds a digit.
  - `CHANGELOG.md` `[Unreleased]` → `### Changed`: "**Phone: Majetek and Finance as cards.** Each asset class, account, loan and policy has its own card with one number and one picture (a year's line, maturities, the share you own, money in and out this month, how much of a loan is repaid). Akcie shows its first positions without scrolling." `### Added`: "**Projection on the phone.** From Přehled, try other growth rates and monthly deposits per asset class; nothing is saved, the parameters stay the computer's."
- [ ] **Step 2: Gates** (`npm run lint && npm run typecheck && npm run format:check && npm test`). Commit `docs(mobile): cards, Akcie and Projekce in the design system and the changelog` with the four doc paths.
- [ ] **Step 3: Walk in the phone shell** (the phone-shell-from-browser-pane recipe and the iOS simulator), sample profile, light and dark, Czech and German, 390 and 360 pt, text sizes 100 % and Největší:
  - Majetek: header with total, change, range (opens on the year, A2), line, bar with six segments in six colours and its legend; cards in the order Akcie a ETF, Krypto, Dluhopisy, Ostatní aktiva, Nemovitosti, Hotovost; Akcie and Krypto a year's sparkline with its badge; Dluhopisy dots and "splatnost 2027 a 2029"; Ostatní aktiva its names; Nemovitosti the share bar and "vlastní podíl …"; Hotovost slim, opens Finance. A tap on the bar's Krypto scrolls to its card and flashes it. Nemovitosti opens the flat (one property). Each card's icon chip matches its segment.
  - Finance: no hero; Účty with "celkem …"; Běžný účet two bars with amounts; Spořicí účet its line and "2,1 % p. a."; the USD account its own amount and "≈ … €"; "Vývoj hotovosti" right under the accounts with its range; Úvěry with the repaid bar and "splaceno 31 % · do 2044"; Pojištění with the yearly premium and one date; every card's long press opens the old row's menu; VoiceOver reads the menu label.
  - Akcie: chart lower, one stats line, buy and sell legend present, three positions above the fold at 390 pt.
  - Projekce: from the Přehled row and from the sample card's third question; the hero stays pinned while the classes scroll; moving Akcie's "Vklad měsíčně" moves the number, the band and the "Vklady celkem" line; "V projekci" off; "Vrátit původní hodnoty"; leave and come back: stored values. On the desktop (same profile) Parametry projekce shows nothing changed.
  - Fresh profile with one account and no deposits: Přehled row says "Kam povede vaše jmění za 20 let"; the screen shows the prompt with three amounts; a tap draws the line; nothing saved.
  - D's "Účty a cashflow" off: Finance without Účty and trend, Majetek without Hotovost, Projekce without Bankovní účty.
- [ ] **Step 4: Report** what was not checked (a real iPhone and Android; native review of the eight AI translations; the bar's ΔE for the owner).

---

## Self-review: spec coverage

| Spec item | Task |
|---|---|
| H1 Majetek header keeps today's detail; bar one segment per class, no fold, six colours as tokens | 1, 2, 4 |
| H1 tap on a segment scrolls to the card and highlights it | 4 |
| H1 Majetek cards in today's order, class icon on a tinted chip, menu preferences respected | 2, 3, 4 |
| H1 Majetek graphic/caption table and fall-backs | 2, 4 |
| H1 Finance sections with totals in the heads; "Vývoj hotovosti" under the accounts | 6 |
| H1 Finance card table (current, savings, foreign, loan, policy) | 5, 6 |
| H1 rows from six items (open point 3) | 5, 6 |
| H1 rows keep tap targets, menus, accessible labels | 3, 6 |
| H2 lower chart, one compact line, legend stays (open point 4), year default (A) | 7 |
| H3 route and screen, row under the tiles (open point 5), sample card's third question | 9 |
| H3 pinned number, band, dashed base, two tiles, deposits + weighted return line | 9 |
| H3 per-class rows, sliders, "V projekci", one open, Akcie first | 8, 9 |
| H3 nothing saved, reset, leaving restores, "set and saved on the computer" | 8, 9 |
| H3 "Málo dat" prompt without saving | 9 (F's predicate and amounts) |
| H3 same backend calculation with unsaved values, shared band module | 8, 9 (F) |
| Testing: pure card functions and the six-item rule; F and H3 calculation | 2, 5, 8 |

Left out on purpose: a phone horizon switch (the spec names one number "at the horizon"; the phone keeps 20 years); a phone milestone layer on the band chart (not in scene 8).
