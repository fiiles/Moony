# Projection with inline controls (first impression, package F): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The desktop Projekce page gets a "Zkuste si to" panel beside the chart: one row per asset class in the projection, each opening two sliders ("Vklad měsíčně", "Růst ročně"; property growth only). The number and the chart follow the slider from unsaved values; the change is saved on release through the existing save command, with a quiet "Uloženo" and a rollback with a message when the save fails. A profile where nothing grows or gets added sees a prompt with three monthly amounts instead of a flat line with a fan.

**Architecture:** The backend calculation reads the parameters from `projection_settings` itself today, so it cannot follow an unsaved slider. Task 1 adds `settings` to `ProjectionInput`: rows that replace the stored row of their asset type for that one calculation, never written. The frontend gets three shared, framework-free modules (`projection-band.ts`, `projection-controls.ts`, `latest-runner.ts`, all in `src/utils/`), the class table moved to `src/utils/projection-classes.ts`, and one shared hook `useProjectionRuns` (stored runs through React Query, unsaved runs through a latest-wins runner). Package H's phone screen consumes exactly these. Saving stays desktop-only (`useProjectionSliderSave`).

**Tech Stack:** Rust (rusqlite, serde, specta), React 19 + TypeScript, TanStack Query 5, react-i18next (ten locales), Radix UI (new: `@radix-ui/react-slider`), Vitest.

**Spec:** `docs/specs/2026-12-06-first-impression-design.md`, package **F** (item 13, audit D5), plus the "F and H3" line of Testing. Prototype: `docs/specs/2026-12-06-first-impression-desktop-prototype.html`, scene 7 "Projekce" (both modes, "Účet a investice" and "Jen jeden účet"; CSS `.proj`, `.pjc`, `.slider`, `.proj-prompt`; render function "Scene 7 · Projection"; `NOTES.projection`).

## Global Constraints

- Rules 1–10 of `AGENTS.md`. `invoke()` only in `src/lib/tauri-api.ts`; the projection keeps using `projectionApi`.
- Rule 2/3: `ProjectionInput` changes on the wire. Follow the seven steps of `docs/standards/type-contract.md` (Task 1): Rust model with `specta::Type`, registered in `bindings.rs`, `shared/generated-types.ts` regenerated, the interface moved from `src/lib/tauri-api.ts` (deprecated inline interfaces) into `shared/schema.ts`.
- Rule 4/5: the overlay logic lives in `services/projection.rs`; `ProjectionInput::validate()` is called by the command before any DB work; no `.unwrap()` outside tests; `AppError` only.
- Rule 7: covers writes that change money or asset state. Projection parameters are neither (no net-worth value, no history day changes), so a save invalidates `["projection-settings"]` and `["projection"]` exactly as the dialog does today, with no `recordSnapshot()`; `["milestones"]` is refreshed by the query client's `MutationCache` because the save runs through `useMutation`.
- Rule 8: every new or changed string in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`) in the same task; plural forms per `docs/standards/i18n.md` §2; `src/i18n/locales.test.ts` passes. The implementer writes the eight other languages (natural translations in the tone of each existing `reports.json`, terms per `docs/standards/i18n-glossary.md`).
- Rule 9: `docs/DEPRECATED.md` checked: do not extend inline interfaces in `tauri-api.ts` (this plan removes `ProjectionInput` from there); keep `commands/projection.rs` thin.
- Rule 10: contribution amounts stay TEXT in the currency the person moved them in; conversion only through the backend or `useCurrency().convert` (no 1:1, no implicit CZK). Slider scales are defined once in EUR and converted.
- No logic in components: everything testable sits in `src/utils/` with a co-located test (Vitest runs in `node`, no component tests).
- One writer in the worktree `/Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression` (branch `feat/first-impression`) at a time. Commits with explicit paths, never `--no-verify`, never push, never touch `main`.
- Gates before every commit: `npm run lint && npm run typecheck && npm run format:check && npm test`; when Rust changed also `cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings` and `cargo test --lib services::projection`. The full `cargo test` runs once at the end of the package (Task 7), in the background (about 30 minutes); never pipe it through `head`.
- Commit messages: Conventional Commits, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## File map

| File | Change |
|---|---|
| `src-tauri/src/models/projection.rs` | `ProjectionInput`: `settings: Vec<ProjectionSettings>` (serde default), `derive(Type)`, `validate()` |
| `src-tauri/src/services/projection.rs` | `SettingRow`, `overlay_rows`; `get_settings_map` takes the unsaved rows; tests |
| `src-tauri/src/commands/projection.rs` | `calculate_portfolio_projection` calls `input.validate()?` |
| `src-tauri/src/bindings.rs`, `shared/generated-types.ts` | register `ProjectionInput`; regenerated |
| `shared/schema.ts` | `ProjectionInput` (moved from `tauri-api.ts`, new `settings?`) |
| `src/lib/tauri-api.ts` | inline `ProjectionInput` removed; imported from `@shared/schema` |
| `src/utils/projection-classes.ts` (+ test) | moved from `src/components/projection/projection-classes.ts`; first tests |
| `src/utils/projection-band.ts` (+ test) | new, shared with H: runs → band, the "too little data" and "empty" predicates, weighted rate |
| `src/utils/projection-controls.ts` (+ test) | new, shared with H: slider ranges and scales, prompt amounts, rows shown, draft rows |
| `src/utils/latest-runner.ts` (+ test) | new: one run in flight, newest waiting input wins, reset drops stale results |
| `src/hooks/use-projection-runs.ts` | new, shared with H: `fetchProjectionRuns`, `useProjectionRuns` |
| `src/hooks/use-projection-mutations.ts` | new: `useSaveProjectionSettings`, `useProjectionSliderSave` (desktop) |
| `src/components/ui/slider.tsx`, `package.json`, `package-lock.json` | new vendored Radix slider |
| `src/components/projection/ProjectionControls.tsx` | new: the "Zkuste si to" panel |
| `src/components/projection/ProjectionPrompt.tsx` | new: the "too little data" prompt |
| `src/components/projection/ProjectionParamsDialog.tsx` | import path of `ClassParams` |
| `src/pages/Projection.tsx` | built on the shared modules; panel, draft, save, prompt state |
| `src/i18n/locales/*/reports.json` | `projection.controls.*`, `projection.prompt.*`, changed `projection.table.sub` |
| `docs/design-system/README.md`, `README.md`, `CHANGELOG.md` | Slider row, Outlook archetype, feature line, changelog |

## Dependencies

- **Built after A–E in the same worktree.** A changes chart fills and the menu; if A touched `src/pages/Projection.tsx` or `MoonyBandChart`, rebase Task 4 onto it (F keeps the band chart and its props). B owns the shared `EmptyState`; F keeps using it for the "nothing to project" case with today's props and follows B's API if B changed it.
- **Shared files with C and D:** `shared/schema.ts`, `shared/generated-types.ts`, `src-tauri/src/bindings.rs`. F's edits are one interface block near `// Projection Types`, one `register` line and a regeneration. On a conflict in `generated-types.ts`, regenerate rather than hand-merge.
- **Produces for H (phone Projection, H3):** the backend `settings` overrides (Task 1), `src/utils/projection-band.ts`, `src/utils/projection-controls.ts`, `src/utils/projection-classes.ts`, `src/utils/latest-runner.ts`, `src/hooks/use-projection-runs.ts`, and `src/components/ui/slider.tsx`. None of them imports desktop-only code (no shell, no desktop page, no `toast`). H must not use `use-projection-mutations.ts` (the phone saves nothing). H passes its unsaved rows as `draft` to `useProjectionRuns`, builds them with `sliderRow` on top of `overlaySettings`, and resets by passing `[]`.
- **I (website)** is independent.

---

### Task 1: Unsaved parameters in the projection input (backend and wire contract)

**Files:**
- Modify: `src-tauri/src/models/projection.rs:55-67`
- Modify: `src-tauri/src/services/projection.rs:120-121` (call), `:459-552` (`get_settings_map`), tests module (`settings_for` `:1351`, `savings_contribution` `:1376`, the `ProjectionInput` literals at `:1681` and `:1712`, new tests)
- Modify: `src-tauri/src/commands/projection.rs:27-35`
- Modify: `src-tauri/src/bindings.rs:348-352`, regenerate `shared/generated-types.ts`
- Modify: `shared/schema.ts` (after `CalculatedDefaults`, around `:1671`)
- Modify: `src/lib/tauri-api.ts:1311-1321` (remove the inline interface), the `@shared/schema` type import block (`:13-…`)

**Interfaces:**
- Consumes: `ProjectionSettings` (model and `validate()`), `parse_rate_setting`, `Quality::track_conversion`.
- Produces (Rust): `ProjectionInput.settings: Vec<ProjectionSettings>` (`#[serde(rename = "settings", default)]`); `ProjectionInput::validate(&self) -> Result<()>`; private `fn overlay_rows(stored: Vec<SettingRow>, unsaved: &[ProjectionSettings]) -> Vec<SettingRow>`; `get_settings_map(conn, rate_shift, unsaved: &[ProjectionSettings], quotes, currency, quality)`.
- Produces (TS, `shared/schema.ts`): `interface ProjectionInput { horizonYears: number; viewType: 'monthly' | 'yearly'; excludePersonalRealEstate?: boolean; rateShift?: number; settings?: ProjectionSettings[] }`. `projectionApi.calculate(input: ProjectionInput, reportCurrency: string)` keeps its signature.

- [ ] **Step 1: Write the failing tests** at the end of the tests module in `services/projection.rs`, in a new section:

```rust
    // =====================================================================
    // UNSAVED SETTINGS: the sliders' values, laid over the stored rows
    // =====================================================================

    fn unsaved(asset: &str, rate: &str, amount: &str, currency: &str) -> ProjectionSettings {
        ProjectionSettings {
            id: String::new(),
            asset_type: asset.into(),
            yearly_growth_rate: rate.into(),
            monthly_contribution: amount.into(),
            contribution_currency: currency.into(),
            enabled: true,
            created_at: 0,
            updated_at: 0,
        }
    }

    fn yearly_input(settings: Vec<ProjectionSettings>) -> ProjectionInput {
        ProjectionInput {
            horizon_years: 1,
            view_type: "yearly".to_string(),
            exclude_personal_real_estate: false,
            rate_shift: 0.0,
            settings,
        }
    }

    #[test]
    fn an_unsaved_row_replaces_the_stored_row_of_its_class() {
        let conn = settings_db(&[("investments", "7", "1500"), ("savings", "", "500")]);
        let map = get_settings_map(
            &conn,
            0.0,
            &[unsaved("investments", "10", "3000", "CZK")],
            &eur_quotes(),
            "CZK",
            &mut Quality::default(),
        )
        .expect("settings");
        assert_eq!(map.investments_growth, 10.0);
        assert_eq!(map.investments_contribution, 3000.0);
        // A class that was not sent keeps its stored row
        assert_eq!(map.savings_growth, None);
        assert_eq!(map.savings_contribution, 500.0);
    }

    #[test]
    fn an_unsaved_row_counts_for_a_class_without_a_stored_row() {
        let conn = settings_db(&[]);
        let mut quality = Quality::default();
        let map = get_settings_map(
            &conn,
            0.0,
            &[unsaved("savings", "", "500", "EUR")],
            &eur_quotes(),
            "CZK",
            &mut quality,
        )
        .expect("settings");
        // An empty rate keeps the derived one; the contribution converts like a stored one
        assert_eq!(map.savings_growth, None);
        assert!((map.savings_contribution - 12_500.0).abs() < 1e-6);
        assert!(quality.is_complete());
    }

    #[test]
    fn the_projection_uses_unsaved_settings_and_writes_nothing() {
        let conn = portfolio_db();
        conn.execute_batch(
            "INSERT INTO bank_accounts VALUES ('1000', 'EUR', '0', 0);
             INSERT INTO projection_settings (id, asset_type, yearly_growth_rate, monthly_contribution, contribution_currency)
             VALUES ('a', 'savings', '0', '10', 'EUR');",
        )
        .unwrap();
        let input = yearly_input(vec![unsaved("savings", "0", "20", "EUR")]);
        let projection =
            calculate_projection_at(&conn, &eur_quotes(), "EUR", &input, Utc::now()).expect("ok");
        // 12 x 20 EUR instead of the stored 12 x 10 EUR
        assert_eq!(projection.total_contributions, "240.00");
        assert_eq!(projection.projected_net_worth, "1240.00");
        let stored: String = conn
            .query_row(
                "SELECT monthly_contribution FROM projection_settings WHERE asset_type = 'savings'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stored, "10");
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM projection_settings", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 1);
    }

    #[test]
    fn an_unsaved_row_is_validated_like_a_saved_one() {
        for bad in [
            unsaved("savings", "", "10", "EURO"),
            unsaved("savings", "", "-5", "EUR"),
            unsaved("savings", "", "NaN", "EUR"),
        ] {
            assert!(matches!(
                yearly_input(vec![bad]).validate(),
                Err(crate::error::AppError::Validation(_))
            ));
        }
        assert!(yearly_input(vec![unsaved("savings", "", "5", "eur")])
            .validate()
            .is_ok());
        assert!(yearly_input(Vec::new()).validate().is_ok());
    }
```

Also add `settings: Vec::new(),` to the two existing `ProjectionInput { … }` literals (`the_projection_is_text_in_the_report_currency`, `an_unquoted_report_currency_is_reported_not_faked`), and pass `&[]` as the new third argument in `settings_for` and `savings_contribution`.

- [ ] **Step 2: Run them; expect a compile failure**

Run: `cd src-tauri && cargo test --lib services::projection`
Expected: FAIL to compile: `struct ProjectionInput has no field named settings`, `no method named validate`, and `get_settings_map` takes 5 arguments but 6 were supplied.

- [ ] **Step 3: The model** (`models/projection.rs`). Replace the `ProjectionInput` block with:

```rust
/// Input for calculating a projection (the report currency is a separate command argument).
#[derive(Debug, Deserialize, Type)]
pub struct ProjectionInput {
    #[serde(rename = "horizonYears")]
    pub horizon_years: i32,
    #[serde(rename = "viewType")]
    pub view_type: String, // "monthly" or "yearly"
    #[serde(rename = "excludePersonalRealEstate", default)]
    pub exclude_personal_real_estate: bool,
    /// Scenario shift in percentage points added to every active class's
    /// annual rate (design system §7 Outlook: the ± 2 p.p. band). Default 0.
    #[serde(rename = "rateShift", default)]
    pub rate_shift: f64,
    /// Unsaved parameters for this calculation only (the desktop's sliders while they move, the
    /// phone's projection screen): each row replaces the stored row of its asset type, a class
    /// without one keeps its stored row. Nothing is written. Empty = the stored parameters.
    #[serde(rename = "settings", default)]
    pub settings: Vec<ProjectionSettings>,
}

impl ProjectionInput {
    /// Validate input data at the trust boundary: every unsaved row as a saved one would be.
    pub fn validate(&self) -> Result<()> {
        for row in &self.settings {
            row.validate()?;
        }
        Ok(())
    }
}
```

- [ ] **Step 4: The service** (`services/projection.rs`). Above `get_settings_map` add:

```rust
/// One `projection_settings` row as the calculation reads it.
struct SettingRow {
    asset_type: String,
    rate_text: String,
    contribution_text: String,
    contribution_currency: String,
    enabled: bool,
}

impl From<&ProjectionSettings> for SettingRow {
    fn from(s: &ProjectionSettings) -> Self {
        SettingRow {
            asset_type: s.asset_type.clone(),
            rate_text: s.yearly_growth_rate.clone(),
            contribution_text: s.monthly_contribution.clone(),
            contribution_currency: s.contribution_currency.clone(),
            enabled: s.enabled,
        }
    }
}

/// The stored rows with the unsaved ones laid over them: an unsaved row replaces the stored row
/// of its asset type, or is added when none is stored.
fn overlay_rows(mut stored: Vec<SettingRow>, unsaved: &[ProjectionSettings]) -> Vec<SettingRow> {
    for row in unsaved.iter().map(SettingRow::from) {
        match stored.iter_mut().find(|s| s.asset_type == row.asset_type) {
            Some(slot) => *slot = row,
            None => stored.push(row),
        }
    }
    stored
}
```

Change `get_settings_map` to take `unsaved: &[ProjectionSettings]` as its third parameter (doc comment: "… then lays the unsaved rows of the input over them (`overlay_rows`)"). Its query maps each row into a `SettingRow` (`row.get::<_, i32>(4)? != 0` for `enabled`) collected into `Vec<SettingRow>` with the existing `.filter_map(|r| r.ok())`; the loop becomes `for row in overlay_rows(stored, unsaved) { … }` with the existing body reading `row.rate_text`, `row.contribution_text`, `row.contribution_currency`, `row.enabled`, `row.asset_type`. At `:121` call `get_settings_map(conn, input.rate_shift, &input.settings, quotes, &currency, &mut quality)?`. Update the module comment's second paragraph: "Unsaved parameters in the input (`ProjectionInput::settings`) are laid over the stored rows for one calculation and never written."

- [ ] **Step 5: The command** (`commands/projection.rs`): the body of `calculate_portfolio_projection` becomes

```rust
    input.validate()?;
    db.with_conn(|conn| projection::calculate_projection(conn, &report_currency, &input))
```

and its doc comment gains "Unsaved parameters in `input.settings` are validated, used for this calculation and not stored."

- [ ] **Step 6: Run the module tests; expect PASS**

Run: `cd src-tauri && cargo test --lib services::projection`
Expected: PASS (the four new tests and every existing one).

- [ ] **Step 7: Bindings and the drift detector.** In `bindings.rs` add `types.register::<crate::models::ProjectionInput>();` after `ProjectionSettings`. Run `cd src-tauri && cargo test generate_bindings -- --ignored`; expect `shared/generated-types.ts` to gain `export type ProjectionInput = { horizonYears: number; viewType: string; excludePersonalRealEstate: boolean; rateShift: number; settings: ProjectionSettings[] }` (exact spelling as specta writes it).

- [ ] **Step 8: `shared/schema.ts`.** After `CalculatedDefaults` add:

```ts
/** Input of `calculate_portfolio_projection`; the report currency is a separate argument. */
export interface ProjectionInput {
  horizonYears: number;
  viewType: 'monthly' | 'yearly';
  excludePersonalRealEstate?: boolean;
  /** Percentage points added to every active class's annual rate (scenario band). */
  rateShift?: number;
  /**
   * Unsaved parameters for this calculation only: each row replaces the stored row of its asset
   * type; classes without one keep their stored row. Nothing is written.
   */
  settings?: ProjectionSettings[];
}
```

In `src/lib/tauri-api.ts` delete the inline `export interface ProjectionInput { … }` and add `ProjectionInput` to the `import type { … } from '@shared/schema'` list next to `ProjectionSettings`.

- [ ] **Step 9: Gates and commit**

```bash
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test --lib services::projection && cd ..
npm run lint && npm run typecheck && npm run format:check && npm test
git add src-tauri/src/models/projection.rs src-tauri/src/services/projection.rs src-tauri/src/commands/projection.rs src-tauri/src/bindings.rs shared/generated-types.ts shared/schema.ts src/lib/tauri-api.ts
git commit -m "feat(projection): calculate with unsaved parameters laid over the stored ones

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: Shared band module and the class table in `src/utils`

**Files:**
- Move: `src/components/projection/projection-classes.ts` → `src/utils/projection-classes.ts` (`git mv`; its import becomes `from './projection-assumptions'`)
- Create: `src/utils/projection-classes.test.ts`
- Create: `src/utils/projection-band.ts`, `src/utils/projection-band.test.ts`
- Modify: `src/components/projection/ProjectionParamsDialog.tsx:17` and `src/pages/Projection.tsx:39` (import path `@/utils/projection-classes` only)

**Interfaces:**
- Consumes: `PortfolioProjection`, `ProjectionInput` (`@shared/schema`, Task 1); `toProjectionPoint`, `ProjectionPoint` (`@/utils/projection-assumptions`); `amountOf` (`@/utils/positions`).
- Produces (`src/utils/projection-classes.ts`, unchanged API): `ProjectionClassKey`, `ProjectionClass`, `PROJECTION_CLASSES`, `ClassParams`, `resolveClassParams(settings, derivedRates): ClassParams[]`.
- Produces (`src/utils/projection-band.ts`, the module package H imports):
  - `const SCENARIO_SHIFT = 2`
  - `interface ProjectionRuns { lo: PortfolioProjection; mid: PortfolioProjection; hi: PortfolioProjection }`
  - `type ProjectionViewType = 'monthly' | 'yearly'`
  - `projectionViewType(years: number): ProjectionViewType`
  - `monthsPerPoint(viewType: ProjectionViewType): number`
  - `bandInputs(input: Omit<ProjectionInput, 'rateShift'>): [ProjectionInput, ProjectionInput, ProjectionInput]` (lo, mid, hi)
  - `interface ProjectionBandPoint { x: number; value: number; lo: number; hi: number; base: number }` (structurally a `MoonyBandChart` `BandPoint`)
  - `interface ProjectionBand { timeline: ProjectionPoint[]; points: ProjectionBandPoint[]; today: number; projected: number; delta: number; lastLo: number; lastHi: number; contributions: number; monthlyContribution: number; returns: number }`
  - `toBand(runs: ProjectionRuns): ProjectionBand`
  - `isEmptyProjection(mid: PortfolioProjection): boolean`
  - `isTooLittleData(mid: PortfolioProjection): boolean`
  - `weightedRate(params: readonly ClassParams[], today: ProjectionPoint | undefined): number`

The predicate, precisely: **too little data** is a projection (the mid run) with at least two points whose first point holds assets (`totalAssets > 0`), whose total contributions are 0, and whose net worth at the horizon equals today's within half a cent. That is: nothing receives a deposit, nothing grows, and no loan is repaid — the flat line under a fan the spec describes. It is broader than "one account": any holdings at 0 % with no deposits qualify (the prototype's `dep === 0 && wsum === 0`). A profile with no assets, no liabilities and no contributions stays with today's empty state (`isEmptyProjection`, checked first).

- [ ] **Step 1: Move the class table.** `git mv src/components/projection/projection-classes.ts src/utils/projection-classes.ts`; fix its import to `from './projection-assumptions'`; update the two importers. Write `src/utils/projection-classes.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { ProjectionSettings } from '@shared/schema';
import { PROJECTION_CLASSES, resolveClassParams } from './projection-classes';

const row = (
  assetType: ProjectionSettings['assetType'],
  patch: Partial<ProjectionSettings> = {}
): ProjectionSettings => ({
  id: '',
  assetType,
  yearlyGrowthRate: '',
  monthlyContribution: '0',
  contributionCurrency: 'EUR',
  enabled: true,
  ...patch,
});
const derived = { savingsRate: 1.5, bondsRate: 4 };

describe('resolveClassParams', () => {
  it('gives every class its default when nothing is stored', () => {
    const params = resolveClassParams([], derived);
    expect(params.map((p) => p.cls.key)).toEqual(PROJECTION_CLASSES.map((c) => c.key));
    expect(params.map((p) => p.rate)).toEqual([1.5, 7, 7, 4, 3, 0]);
    expect(params.every((p) => p.derived && p.enabled && p.contribution === 0)).toBe(true);
  });

  it('reads a stored rate (an explicit 0 included), the contribution and the switch', () => {
    const params = resolveClassParams(
      [
        row('savings', { yearlyGrowthRate: '0', monthlyContribution: '250', contributionCurrency: 'CZK' }),
        row('crypto', { enabled: false }),
      ],
      derived
    );
    expect(params[0]).toMatchObject({
      rate: 0,
      derived: false,
      contribution: 250,
      contributionCurrency: 'CZK',
      enabled: true,
    });
    expect(params[2]).toMatchObject({ rate: 7, derived: true, enabled: false });
  });

  it('never gives property a contribution', () => {
    const params = resolveClassParams([row('real_estate', { monthlyContribution: '900' })], derived);
    expect(params[4]).toMatchObject({ contribution: 0, contributionCurrency: '' });
  });
});
```

- [ ] **Step 2: Write `src/utils/projection-band.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import type { PortfolioProjection, ProjectionTimelinePoint } from '@shared/schema';
import { resolveClassParams } from './projection-classes';
import { toProjectionPoint } from './projection-assumptions';
import {
  bandInputs,
  isEmptyProjection,
  isTooLittleData,
  monthsPerPoint,
  projectionViewType,
  toBand,
  weightedRate,
} from './projection-band';

function point(netWorth: number, assets = netWorth, liabilities = 0): ProjectionTimelinePoint {
  const t = (v: number) => v.toFixed(2);
  return {
    date: 0,
    totalAssets: t(assets),
    totalLiabilities: t(liabilities),
    netWorth: t(netWorth),
    savings: t(assets),
    investments: '0.00',
    crypto: '0.00',
    bonds: '0.00',
    realEstate: '0.00',
    otherAssets: '0.00',
    loans: t(liabilities),
  };
}

function projection(
  timeline: ProjectionTimelinePoint[],
  totalContributions = 0,
  horizonYears = 1,
  viewType: 'monthly' | 'yearly' = 'yearly'
): PortfolioProjection {
  return {
    currency: 'EUR',
    fxQuality: { missingCurrencies: [], missingCount: 0, estimated: false },
    horizonYears,
    viewType,
    timeline,
    projectedNetWorth: timeline[timeline.length - 1]?.netWorth ?? '0.00',
    totalContributions: totalContributions.toFixed(2),
    totalGrowth: '0.00',
    calculatedDefaults: { savingsRate: 0, bondsRate: 0 },
  };
}

describe('projectionViewType and monthsPerPoint', () => {
  it('uses monthly points up to ten years and yearly points beyond', () => {
    expect([5, 10, 20, 30].map(projectionViewType)).toEqual(['monthly', 'monthly', 'yearly', 'yearly']);
    expect(monthsPerPoint('monthly')).toBe(1);
    expect(monthsPerPoint('yearly')).toBe(12);
  });
});

describe('bandInputs', () => {
  it('asks for the same projection at −2, 0 and +2 percentage points', () => {
    const base = { horizonYears: 20, viewType: 'yearly' as const, settings: [] };
    expect(bandInputs(base).map((i) => i.rateShift)).toEqual([-2, 0, 2]);
    expect(bandInputs(base).every((i) => i.horizonYears === 20 && i.settings?.length === 0)).toBe(true);
  });
});

describe('toBand', () => {
  it('turns three runs into the band, the base line and the summary', () => {
    const band = toBand({
      lo: projection([point(1000), point(1100)], 120),
      mid: projection([point(1000), point(1300)], 120),
      hi: projection([point(1000), point(1500)], 120),
    });
    expect(band.points).toEqual([
      { x: 0, value: 1000, lo: 1000, hi: 1000, base: 1000 },
      // today's assets + 10 a month × 12 months, no loans
      { x: 1, value: 1300, lo: 1100, hi: 1500, base: 1120 },
    ]);
    expect(band).toMatchObject({
      today: 1000,
      projected: 1300,
      delta: 300,
      lastLo: 1100,
      lastHi: 1500,
      contributions: 120,
      monthlyContribution: 10,
      returns: 180,
    });
  });

  it('subtracts the loans left at each point from the base line (monthly points)', () => {
    const mid = projection(
      [point(500, 1000, 500), point(560, 1050, 490), point(620, 1100, 480)],
      120,
      1,
      'monthly'
    );
    const band = toBand({ lo: mid, mid, hi: mid });
    expect(band.points.map((p) => p.base)).toEqual([500, 520, 540]);
  });

  it('falls back to the expected value where a scenario run has no point', () => {
    const band = toBand({
      lo: projection([point(1000)]),
      mid: projection([point(1000), point(1300)]),
      hi: projection([point(1000)]),
    });
    expect(band.points[1]).toMatchObject({ lo: 1300, hi: 1300 });
    expect(band.lastLo).toBe(1000);
  });

  it('is empty for an empty timeline', () => {
    const empty = projection([]);
    expect(toBand({ lo: empty, mid: empty, hi: empty })).toMatchObject({ points: [], today: 0, projected: 0 });
  });
});

describe('isEmptyProjection', () => {
  it('is true only with no assets, no liabilities and no contributions', () => {
    expect(isEmptyProjection(projection([point(0), point(0)]))).toBe(true);
    expect(isEmptyProjection(projection([point(0), point(1200)], 1200))).toBe(false);
    expect(isEmptyProjection(projection([point(100), point(100)]))).toBe(false);
    expect(isEmptyProjection(projection([point(-500, 0, 500), point(0, 0, 0)]))).toBe(false);
  });
});

describe('isTooLittleData', () => {
  it('is true for holdings that neither grow nor receive anything', () => {
    expect(isTooLittleData(projection([point(48500), point(48500)]))).toBe(true);
  });

  it('is false once a contribution is set', () => {
    expect(isTooLittleData(projection([point(48500), point(60500)], 12000))).toBe(false);
  });

  it('is false when anything grows or a loan is repaid', () => {
    expect(isTooLittleData(projection([point(48500), point(51895)]))).toBe(false);
    expect(isTooLittleData(projection([point(-50000, 100000, 150000), point(-40000, 100000, 140000)]))).toBe(false);
  });

  it('leaves an empty profile to the empty state and needs two points', () => {
    expect(isTooLittleData(projection([point(0), point(0)]))).toBe(false);
    expect(isTooLittleData(projection([point(48500)]))).toBe(false);
  });
});

describe('weightedRate', () => {
  it('weights the active classes by today’s value', () => {
    const params = resolveClassParams([], { savingsRate: 2, bondsRate: 0 });
    const today = { ...toProjectionPoint(point(4000)), savings: 1000, investments: 3000 };
    // (1000 × 2 + 3000 × 7) / 4000
    expect(weightedRate(params, today)).toBeCloseTo(5.75, 10);
  });

  it('leaves out a switched-off class and is 0 without holdings', () => {
    const params = resolveClassParams(
      [{ id: '', assetType: 'investments', yearlyGrowthRate: '', monthlyContribution: '0', contributionCurrency: 'EUR', enabled: false }],
      { savingsRate: 2, bondsRate: 0 }
    );
    const today = { ...toProjectionPoint(point(4000)), savings: 1000, investments: 3000 };
    expect(weightedRate(params, today)).toBe(2);
    expect(weightedRate(params, undefined)).toBe(0);
  });
});
```

- [ ] **Step 3: Run; expect FAIL**

Run: `npx vitest run src/utils/projection-classes.test.ts src/utils/projection-band.test.ts`
Expected: `projection-classes.test.ts` passes (moved code); `projection-band.test.ts` FAILS with "Failed to resolve import './projection-band'".

- [ ] **Step 4: Implement `src/utils/projection-band.ts`**

```ts
/**
 * The projection's three runs (expected, and every active rate ± 2 p.p.) turned into what the
 * screens draw: the band, the dashed "today + contributions" line and the summary numbers.
 * Shared by the desktop page and the phone's projection screen (spec 2026-12-06, F and H3):
 * pure, no React, no desktop imports.
 */
import type { PortfolioProjection, ProjectionInput } from '@shared/schema';
import { amountOf } from '@/utils/positions';
import { toProjectionPoint, type ProjectionPoint } from '@/utils/projection-assumptions';
import type { ClassParams } from '@/utils/projection-classes';

/** Scenario band: every active rate ± this many percentage points (design system §7 Outlook). */
export const SCENARIO_SHIFT = 2;

export interface ProjectionRuns {
  lo: PortfolioProjection;
  mid: PortfolioProjection;
  hi: PortfolioProjection;
}

export type ProjectionViewType = 'monthly' | 'yearly';

/** Monthly points keep the short horizons smooth; yearly points suffice beyond ten years. */
export function projectionViewType(years: number): ProjectionViewType {
  return years <= 10 ? 'monthly' : 'yearly';
}

export function monthsPerPoint(viewType: ProjectionViewType): number {
  return viewType === 'monthly' ? 1 : 12;
}

/** The three inputs of a band, in the order lo, mid, hi. */
export function bandInputs(
  input: Omit<ProjectionInput, 'rateShift'>
): [ProjectionInput, ProjectionInput, ProjectionInput] {
  return [
    { ...input, rateShift: -SCENARIO_SHIFT },
    { ...input, rateShift: 0 },
    { ...input, rateShift: SCENARIO_SHIFT },
  ];
}

/** One chart point; structurally the band chart's `BandPoint`. */
export interface ProjectionBandPoint {
  x: number;
  value: number;
  lo: number;
  hi: number;
  /** Today's assets plus the contributions paid in so far, minus the loans at that point. */
  base: number;
}

export interface ProjectionBand {
  /** The expected run's points as numbers. */
  timeline: ProjectionPoint[];
  points: ProjectionBandPoint[];
  today: number;
  projected: number;
  delta: number;
  lastLo: number;
  lastHi: number;
  /** Contributions over the whole horizon (the expected run's `totalContributions`). */
  contributions: number;
  /** The same per month, in the projection's currency (unconvertible ones are left out). */
  monthlyContribution: number;
  /** Asset growth that is not a contribution. */
  returns: number;
}

export function toBand(runs: ProjectionRuns): ProjectionBand {
  const timeline = runs.mid.timeline.map(toProjectionPoint);
  const netWorths = (p: PortfolioProjection) => p.timeline.map((t) => amountOf(t.netWorth) ?? 0);
  const lo = netWorths(runs.lo);
  const hi = netWorths(runs.hi);
  const perPoint = monthsPerPoint(runs.mid.viewType);
  const contributions = amountOf(runs.mid.totalContributions) ?? 0;
  const months = runs.mid.horizonYears * 12;
  const monthlyContribution = months > 0 ? contributions / months : 0;
  const first = timeline[0];
  const last = timeline[timeline.length - 1];
  const points = timeline.map((p, i) => ({
    x: i,
    value: p.netWorth,
    lo: lo[i] ?? p.netWorth,
    hi: hi[i] ?? p.netWorth,
    base: (first?.totalAssets ?? 0) + monthlyContribution * i * perPoint - p.totalLiabilities,
  }));
  const today = first?.netWorth ?? 0;
  const projected = last?.netWorth ?? 0;
  const assetGrowth = (last?.totalAssets ?? 0) - (first?.totalAssets ?? 0);
  return {
    timeline,
    points,
    today,
    projected,
    delta: projected - today,
    lastLo: lo[lo.length - 1] ?? projected,
    lastHi: hi[hi.length - 1] ?? projected,
    contributions,
    monthlyContribution,
    returns: assetGrowth - contributions,
  };
}

/** Nothing to project: no assets, no liabilities and no contributions (today's empty state). */
export function isEmptyProjection(mid: PortfolioProjection): boolean {
  const band = toBand({ lo: mid, mid, hi: mid });
  const first = band.timeline[0];
  return (
    (first?.totalAssets ?? 0) === 0 &&
    (first?.totalLiabilities ?? 0) === 0 &&
    band.projected === 0 &&
    band.contributions === 0
  );
}

/** Amounts are rounded to minor units; closer than half a cent is the same amount. */
const SAME_AMOUNT = 0.005;

/**
 * Too little data for a projection (spec F): there are assets, but nothing receives a deposit,
 * nothing grows and no loan is repaid, so the expected line is flat (only the ± 2 p.p. runs fan
 * out). The screens show a prompt with three monthly amounts instead of the chart.
 */
export function isTooLittleData(mid: PortfolioProjection): boolean {
  if (mid.timeline.length < 2) return false;
  const first = toProjectionPoint(mid.timeline[0]);
  const last = toProjectionPoint(mid.timeline[mid.timeline.length - 1]);
  const contributions = amountOf(mid.totalContributions) ?? 0;
  return (
    first.totalAssets > 0 &&
    contributions === 0 &&
    Math.abs(last.netWorth - first.netWorth) < SAME_AMOUNT
  );
}

/** The expected yearly return (percent) over today's active holdings, weighted by their value. */
export function weightedRate(
  params: readonly ClassParams[],
  today: ProjectionPoint | undefined
): number {
  if (!today) return 0;
  let value = 0;
  let weighted = 0;
  for (const p of params) {
    if (!p.enabled) continue;
    const v = Math.max(0, today[p.cls.field]);
    value += v;
    weighted += v * p.rate;
  }
  return value > 0 ? weighted / value : 0;
}
```

- [ ] **Step 5: Run; expect PASS**

Run: `npx vitest run src/utils/projection-classes.test.ts src/utils/projection-band.test.ts`
Expected: PASS.

- [ ] **Step 6: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/projection-classes.ts src/utils/projection-classes.test.ts src/utils/projection-band.ts src/utils/projection-band.test.ts src/components/projection/projection-classes.ts src/components/projection/ProjectionParamsDialog.tsx src/pages/Projection.tsx
git commit -m "refactor(projection): shared band module and class table in utils

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 3: Slider logic, prompt amounts and the latest-wins runner (pure)

**Files:**
- Create: `src/utils/projection-controls.ts`, `src/utils/projection-controls.test.ts`
- Create: `src/utils/latest-runner.ts`, `src/utils/latest-runner.test.ts`

**Interfaces:**
- Consumes: `ProjectionSettings` (`@shared/schema`); `ClassParams`, `ProjectionClass` (`@/utils/projection-classes`); `ProjectionPoint` (`@/utils/projection-assumptions`).
- Produces (`src/utils/projection-controls.ts`, shared with H):
  - `type ControlClassKey = ProjectionClass['key']`
  - `const RATE_STEP = 0.5`, `RATE_MIN = 0`, `RATE_MAX = 12`, `CONTRIBUTION_STEP_EUR = 20`
  - `interface SliderRange { min: number; max: number; step: number }`
  - `rateRange(rate: number): SliderRange`
  - `niceStep(value: number): number`
  - `type Convert = (amount: number, from: string, to: string) => number | null`
  - `interface ContributionScale { currency: string; step: number; max: number; prompt: readonly [number, number, number] }`
  - `contributionScale(currency: string, convert: Convert): ContributionScale | null`
  - `contributionRange(scale: ContributionScale, value: number): SliderRange`
  - `interface ContributionStart { value: number; currency: string }`
  - `contributionStart(p: ClassParams, reportCurrency: string, convert: Convert): ContributionStart`
  - `controlClasses(params: readonly ClassParams[], today: ProjectionPoint | undefined, open: ControlClassKey | null): ClassParams[]`
  - `initialOpenClass(rows: readonly ClassParams[]): ControlClassKey | null`
  - `promptClass(params: readonly ClassParams[]): ControlClassKey | null`
  - `overlaySettings(stored: readonly ProjectionSettings[], draft: readonly ProjectionSettings[]): ProjectionSettings[]`
  - `type SliderChange = { field: 'rate'; value: number } | { field: 'contribution'; value: number; currency: string }`
  - `sliderRow(current: ProjectionSettings | undefined, key: ControlClassKey, change: SliderChange, fallbackCurrency: string): ProjectionSettings`
  - `interface ProjectionDraft { rows: ProjectionSettings[]; generation: number }`, `const EMPTY_DRAFT: ProjectionDraft`
  - `draftChanged(draft: ProjectionDraft, row: ProjectionSettings): ProjectionDraft`
  - `draftSettled(draft: ProjectionDraft, generation: number): ProjectionDraft`
- Produces (`src/utils/latest-runner.ts`): `interface LatestRunner<I> { push(input: I): void; reset(): void }`; `createLatestRunner<I, O>(run: (input: I) => Promise<O>, handlers: { onResult: (output: O, input: I) => void; onError: (error: unknown, input: I) => void }): LatestRunner<I>`.

Slider steps and ranges (prototype scene 7, line 723–724: deposit 0–30 000 Kč step 500, growth 0–12 % step 0.5):

| Slider | Classes | Range | Step |
|---|---|---|---|
| Růst ročně | all six | 0–12 %, widened to hold the current rate (a stored −10 % or 20 % keeps its place) | 0.5 p.p. |
| Vklad měsíčně | savings, investments, crypto, bonds, other assets (not property) | 0 – 60 steps, widened to hold the current amount | `niceStep(20 EUR in the slider's currency)`: 500 Kč, 20 €, 20 $, 100 zł, 200 kr, 5 000 ¥, 10 000 Ft |

Prompt amounts: 4, 10 and 20 steps of the same scale, in the profile's report currency: 2 000 / 5 000 / 10 000 Kč (the prototype's values), 80 / 200 / 400 €, 400 / 1 000 / 2 000 zł. No rate for the currency (`convert` gives `null`): no scale, the contribution slider is disabled with a sentence, the prompt offers the dialog instead of amounts.

- [ ] **Step 1: Write `src/utils/projection-controls.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import type { ProjectionSettings } from '@shared/schema';
import { toProjectionPoint } from './projection-assumptions';
import { resolveClassParams } from './projection-classes';
import {
  EMPTY_DRAFT,
  contributionRange,
  contributionScale,
  contributionStart,
  controlClasses,
  draftChanged,
  draftSettled,
  initialOpenClass,
  niceStep,
  overlaySettings,
  promptClass,
  rateRange,
  sliderRow,
  type Convert,
} from './projection-controls';

/** 25 CZK, 4.3 PLN and 1.1 USD per EUR; nothing for KWD. */
const PER_EUR: Record<string, number> = { EUR: 1, CZK: 25, PLN: 4.3, USD: 1.1 };
const convert: Convert = (amount, from, to) =>
  PER_EUR[from] && PER_EUR[to] ? (amount / PER_EUR[from]) * PER_EUR[to] : null;

const row = (
  assetType: ProjectionSettings['assetType'],
  patch: Partial<ProjectionSettings> = {}
): ProjectionSettings => ({
  id: '',
  assetType,
  yearlyGrowthRate: '',
  monthlyContribution: '0',
  contributionCurrency: 'EUR',
  enabled: true,
  ...patch,
});
const derived = { savingsRate: 1.25, bondsRate: 0 };
const zeroPoint = toProjectionPoint({
  date: 0, totalAssets: '0', totalLiabilities: '0', netWorth: '0', savings: '0', investments: '0',
  crypto: '0', bonds: '0', realEstate: '0', otherAssets: '0', loans: '0',
});

describe('rateRange', () => {
  it('is 0–12 % in half points', () => {
    expect(rateRange(7)).toEqual({ min: 0, max: 12, step: 0.5 });
    expect(rateRange(1.25)).toEqual({ min: 0, max: 12, step: 0.5 });
  });
  it('widens to hold a rate outside it', () => {
    expect(rateRange(-10)).toEqual({ min: -10, max: 12, step: 0.5 });
    expect(rateRange(20.2)).toEqual({ min: 0, max: 20.5, step: 0.5 });
  });
});

describe('niceStep', () => {
  it('rounds to 1, 2 or 5 times a power of ten', () => {
    expect([486, 22, 3200, 86, 230, 20, 8000, 1].map(niceStep)).toEqual([500, 20, 5000, 100, 200, 20, 10000, 1]);
  });
});

describe('contributionScale', () => {
  it('matches the prototype in CZK', () => {
    expect(contributionScale('CZK', convert)).toEqual({ currency: 'CZK', step: 500, max: 30000, prompt: [2000, 5000, 10000] });
  });
  it('scales to the currency', () => {
    expect(contributionScale('EUR', convert)).toMatchObject({ step: 20, max: 1200, prompt: [80, 200, 400] });
    expect(contributionScale('PLN', convert)).toMatchObject({ step: 100, prompt: [400, 1000, 2000] });
  });
  it('is null without a rate', () => {
    expect(contributionScale('KWD', convert)).toBeNull();
  });
});

describe('contributionRange', () => {
  it('widens to hold a larger amount', () => {
    const czk = contributionScale('CZK', convert)!;
    expect(contributionRange(czk, 5000)).toEqual({ min: 0, max: 30000, step: 500 });
    expect(contributionRange(czk, 41200)).toEqual({ min: 0, max: 41500, step: 500 });
  });
});

describe('contributionStart', () => {
  const params = resolveClassParams(
    [row('investments', { monthlyContribution: '200', contributionCurrency: 'EUR' }), row('crypto', { monthlyContribution: '30', contributionCurrency: 'KWD' })],
    derived
  );
  it('shows a stored amount in the report currency', () => {
    expect(contributionStart(params[1], 'CZK', convert)).toEqual({ value: 5000, currency: 'CZK' });
  });
  it('keeps an amount it cannot convert in its own currency', () => {
    expect(contributionStart(params[2], 'CZK', convert)).toEqual({ value: 30, currency: 'KWD' });
  });
  it('starts at 0 in the report currency when nothing is stored', () => {
    expect(contributionStart(params[0], 'CZK', convert)).toEqual({ value: 0, currency: 'CZK' });
  });
});

describe('controlClasses and initialOpenClass', () => {
  const params = resolveClassParams([row('crypto', { monthlyContribution: '50' }), row('bonds', { enabled: false })], derived);
  const today = { ...zeroPoint, savings: 48500, investments: 39823, bonds: 1000 };

  it('lists the active classes that hold something or receive a contribution', () => {
    expect(controlClasses(params, today, null).map((p) => p.cls.key)).toEqual(['savings', 'investments', 'crypto']);
  });
  it('keeps the open class listed', () => {
    expect(controlClasses(params, today, 'other_assets').map((p) => p.cls.key)).toEqual(['savings', 'investments', 'crypto', 'other_assets']);
  });
  it('opens stocks first, else the first row, else nothing', () => {
    expect(initialOpenClass(controlClasses(params, today, null))).toBe('investments');
    expect(initialOpenClass(controlClasses(params, { ...zeroPoint, savings: 100 }, null))).toBe('savings');
    expect(initialOpenClass([])).toBeNull();
  });
});

describe('promptClass', () => {
  it('names the bank accounts while they are in the projection', () => {
    expect(promptClass(resolveClassParams([], derived))).toBe('savings');
  });
  it('falls back to the first active class that takes a contribution', () => {
    const params = resolveClassParams([row('savings', { enabled: false }), row('investments', { enabled: false })], derived);
    expect(promptClass(params)).toBe('crypto');
  });
  it('is null when no class can take one', () => {
    const off = (['savings', 'investments', 'crypto', 'bonds', 'other_assets'] as const).map((k) => row(k, { enabled: false }));
    expect(promptClass(resolveClassParams(off, derived))).toBeNull();
  });
});

describe('overlaySettings', () => {
  it('replaces the stored row of a class and adds a new one', () => {
    const stored = [row('savings', { monthlyContribution: '10' }), row('investments', { yearlyGrowthRate: '7' })];
    const result = overlaySettings(stored, [row('investments', { yearlyGrowthRate: '9' }), row('crypto', { monthlyContribution: '5' })]);
    expect(result.map((r) => [r.assetType, r.yearlyGrowthRate, r.monthlyContribution])).toEqual([
      ['savings', '', '10'],
      ['investments', '9', '0'],
      ['crypto', '', '5'],
    ]);
  });
});

describe('sliderRow', () => {
  it('stores an explicit rate and keeps the stored contribution as it is', () => {
    const current = row('savings', { monthlyContribution: '123.45', contributionCurrency: 'USD' });
    expect(sliderRow(current, 'savings', { field: 'rate', value: 2.5 }, 'CZK')).toEqual({ ...current, yearlyGrowthRate: '2.5' });
  });
  it('stores a moved contribution in the slider’s currency and keeps a derived rate derived', () => {
    const current = row('savings', { monthlyContribution: '123.45', contributionCurrency: 'USD' });
    expect(sliderRow(current, 'savings', { field: 'contribution', value: 5000, currency: 'CZK' }, 'CZK')).toEqual({
      ...current,
      monthlyContribution: '5000',
      contributionCurrency: 'CZK',
    });
  });
  it('starts a class without a stored row from the defaults', () => {
    expect(sliderRow(undefined, 'crypto', { field: 'rate', value: 12 }, 'CZK')).toEqual({
      id: '',
      assetType: 'crypto',
      yearlyGrowthRate: '12',
      monthlyContribution: '0',
      contributionCurrency: 'CZK',
      enabled: true,
    });
  });
});

describe('draftChanged and draftSettled', () => {
  it('collects one row per class and counts every change', () => {
    const one = draftChanged(EMPTY_DRAFT, row('savings', { monthlyContribution: '500' }));
    const two = draftChanged(one, row('savings', { monthlyContribution: '1000' }));
    expect(two.rows).toEqual([row('savings', { monthlyContribution: '1000' })]);
    expect(two.generation).toBe(2);
  });
  it('clears only when nothing changed since the save began', () => {
    const draft = draftChanged(EMPTY_DRAFT, row('savings'));
    expect(draftSettled(draft, draft.generation)).toEqual({ rows: [], generation: draft.generation });
    const newer = draftChanged(draft, row('crypto'));
    expect(draftSettled(newer, draft.generation)).toBe(newer);
  });
});
```

- [ ] **Step 2: Write `src/utils/latest-runner.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { createLatestRunner } from './latest-runner';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const calls: { input: number; d: ReturnType<typeof deferred<string>> }[] = [];
  const results: [string, number][] = [];
  const errors: [unknown, number][] = [];
  const runner = createLatestRunner<number, string>(
    (input) => {
      const d = deferred<string>();
      calls.push({ input, d });
      return d.promise;
    },
    { onResult: (o, i) => results.push([o, i]), onError: (e, i) => errors.push([e, i]) }
  );
  return { runner, calls, results, errors };
}

describe('createLatestRunner', () => {
  it('runs the first input at once and keeps one run in flight', async () => {
    const { runner, calls } = setup();
    runner.push(1);
    runner.push(2);
    runner.push(3);
    await flush();
    expect(calls.map((c) => c.input)).toEqual([1]);
  });

  it('runs only the newest waiting input next and delivers every result in order', async () => {
    const { runner, calls, results } = setup();
    runner.push(1);
    runner.push(2);
    runner.push(3);
    await flush();
    calls[0].d.resolve('one');
    await flush();
    expect(calls.map((c) => c.input)).toEqual([1, 3]);
    calls[1].d.resolve('three');
    await flush();
    expect(results).toEqual([['one', 1], ['three', 3]]);
  });

  it('drops the result in flight and the waiting input on reset', async () => {
    const { runner, calls, results } = setup();
    runner.push(1);
    runner.push(2);
    await flush();
    runner.reset();
    calls[0].d.resolve('one');
    await flush();
    expect(results).toEqual([]);
    expect(calls).toHaveLength(1);
    runner.push(4);
    await flush();
    calls[1].d.resolve('four');
    await flush();
    expect(results).toEqual([['four', 4]]);
  });

  it('reports a failure and still runs what waits', async () => {
    const { runner, calls, errors, results } = setup();
    runner.push(1);
    runner.push(2);
    await flush();
    calls[0].d.reject(new Error('busy'));
    await flush();
    expect(errors).toEqual([[new Error('busy'), 1]]);
    calls[1].d.resolve('two');
    await flush();
    expect(results).toEqual([['two', 2]]);
  });
});
```

- [ ] **Step 3: Run; expect FAIL**

Run: `npx vitest run src/utils/projection-controls.test.ts src/utils/latest-runner.test.ts`
Expected: FAIL, "Failed to resolve import './projection-controls'" and "'./latest-runner'".

- [ ] **Step 4: Implement `src/utils/latest-runner.ts`**

```ts
/**
 * Runs an async job for the newest input only, one at a time (spec 2026-12-06 F: the projection
 * follows a slider without queueing a backend call per pixel, and saves never overtake each other).
 * A push while a run is in flight waits; a later push replaces the waiting one. Every result is
 * delivered in order, so a drag shows intermediate frames. `reset()` drops the waiting input and
 * the result of the run in flight (stale after the inputs changed meaning).
 */
export interface LatestRunner<I> {
  push(input: I): void;
  reset(): void;
}

export function createLatestRunner<I, O>(
  run: (input: I) => Promise<O>,
  handlers: { onResult: (output: O, input: I) => void; onError: (error: unknown, input: I) => void }
): LatestRunner<I> {
  let busy = false;
  let waiting: { input: I } | null = null;
  let generation = 0;

  const start = (input: I) => {
    busy = true;
    const started = generation;
    Promise.resolve()
      .then(() => run(input))
      .then(
        (output) => {
          if (started === generation) handlers.onResult(output, input);
        },
        (error: unknown) => {
          if (started === generation) handlers.onError(error, input);
        }
      )
      .finally(() => {
        busy = false;
        const next = waiting;
        waiting = null;
        if (next) start(next.input);
      });
  };

  return {
    push(input) {
      if (busy) waiting = { input };
      else start(input);
    },
    reset() {
      generation += 1;
      waiting = null;
    },
  };
}
```

- [ ] **Step 5: Implement `src/utils/projection-controls.ts`**

```ts
/**
 * The projection's inline controls (spec 2026-12-06 F, prototype scene 7), shared with the
 * phone's projection screen (H3): slider ranges and steps, the contribution scale per currency,
 * the prompt's amounts, which classes get a row, and the unsaved rows a slider produces. Pure.
 */
import type { ProjectionSettings } from '@shared/schema';
import type { ProjectionPoint } from '@/utils/projection-assumptions';
import type { ClassParams, ProjectionClass } from '@/utils/projection-classes';

export type ControlClassKey = ProjectionClass['key'];

/** Growth: 0–12 % in half points (prototype), widened to hold the current rate. */
export const RATE_STEP = 0.5;
export const RATE_MIN = 0;
export const RATE_MAX = 12;

export interface SliderRange {
  min: number;
  max: number;
  step: number;
}

export function rateRange(rate: number): SliderRange {
  return {
    min: Math.min(RATE_MIN, Math.floor(rate / RATE_STEP) * RATE_STEP),
    max: Math.max(RATE_MAX, Math.ceil(rate / RATE_STEP) * RATE_STEP),
    step: RATE_STEP,
  };
}

/** The contribution step, defined once in EUR: 500 Kč at 25 Kč per EUR, the prototype's step. */
export const CONTRIBUTION_STEP_EUR = 20;
/** The slider ends at 60 steps (30 000 Kč); the prompt offers 4, 10 and 20 steps (2 000, 5 000, 10 000 Kč). */
const MAX_STEPS = 60;
const PROMPT_STEPS = [4, 10, 20] as const;

/** The nearest of 1, 2, 5 × 10ⁿ on a log scale (486 → 500, 3 200 → 5 000). */
export function niceStep(value: number): number {
  const base = 10 ** Math.floor(Math.log10(value));
  let best = base;
  for (const m of [2, 5, 10]) {
    const candidate = m * base;
    if (Math.abs(Math.log(candidate / value)) < Math.abs(Math.log(best / value))) best = candidate;
  }
  return best;
}

/** `useCurrency().convert` with an explicit target: null without a rate. */
export type Convert = (amount: number, from: string, to: string) => number | null;

export interface ContributionScale {
  currency: string;
  step: number;
  max: number;
  prompt: readonly [number, number, number];
}

/** The contribution slider's scale in `currency`; null when no rate converts the EUR step. */
export function contributionScale(currency: string, convert: Convert): ContributionScale | null {
  const raw = convert(CONTRIBUTION_STEP_EUR, 'EUR', currency);
  if (raw === null || !Number.isFinite(raw) || raw <= 0) return null;
  const step = niceStep(raw);
  return {
    currency,
    step,
    max: step * MAX_STEPS,
    prompt: [step * PROMPT_STEPS[0], step * PROMPT_STEPS[1], step * PROMPT_STEPS[2]],
  };
}

export function contributionRange(scale: ContributionScale, value: number): SliderRange {
  return {
    min: 0,
    max: Math.max(scale.max, Math.ceil(value / scale.step) * scale.step),
    step: scale.step,
  };
}

export interface ContributionStart {
  value: number;
  currency: string;
}

/**
 * Where a class's contribution slider starts: the stored amount in the report currency, or in its
 * own currency when no rate converts it (as the dialog shows it); 0 in the report currency when
 * nothing is stored.
 */
export function contributionStart(
  p: ClassParams,
  reportCurrency: string,
  convert: Convert
): ContributionStart {
  if (p.contribution <= 0 || !p.contributionCurrency) return { value: 0, currency: reportCurrency };
  const converted = convert(p.contribution, p.contributionCurrency, reportCurrency);
  return converted === null
    ? { value: p.contribution, currency: p.contributionCurrency }
    : { value: converted, currency: reportCurrency };
}

/**
 * The classes that get a row: active ones that hold something today or receive a contribution
 * (spec: "takes part in the projection"), plus the open one, so a row never vanishes under the
 * cursor. Switched-off and empty classes stay in the Parametry projekce dialog.
 */
export function controlClasses(
  params: readonly ClassParams[],
  today: ProjectionPoint | undefined,
  open: ControlClassKey | null
): ClassParams[] {
  return params.filter(
    (p) =>
      p.cls.key === open ||
      (p.enabled && ((today?.[p.cls.field] ?? 0) > 0 || p.contribution > 0))
  );
}

/** Stocks open first (prototype), else the first row. */
export function initialOpenClass(rows: readonly ClassParams[]): ControlClassKey | null {
  return rows.find((p) => p.cls.key === 'investments')?.cls.key ?? rows[0]?.cls.key ?? null;
}

/** The class the "too little data" prompt puts its amount into: bank accounts, else the first active class with a contribution. */
export function promptClass(params: readonly ClassParams[]): ControlClassKey | null {
  const savings = params.find((p) => p.cls.key === 'savings');
  if (savings?.enabled) return 'savings';
  return params.find((p) => p.enabled && p.cls.hasContribution)?.cls.key ?? null;
}

/** The stored rows with the unsaved ones over them (the same rule as the backend's `overlay_rows`). */
export function overlaySettings(
  stored: readonly ProjectionSettings[],
  draft: readonly ProjectionSettings[]
): ProjectionSettings[] {
  const replaced = stored.map((s) => draft.find((d) => d.assetType === s.assetType) ?? s);
  const added = draft.filter((d) => !stored.some((s) => s.assetType === d.assetType));
  return [...replaced, ...added];
}

export type SliderChange =
  | { field: 'rate'; value: number }
  | { field: 'contribution'; value: number; currency: string };

/**
 * The row a slider stores: the class's current row (stored with the unsaved ones over it) or a
 * fresh one, with the moved field set. A moved rate is explicit from then on (as the dialog stores
 * a typed one); a contribution is stored in the currency the slider showed.
 */
export function sliderRow(
  current: ProjectionSettings | undefined,
  key: ControlClassKey,
  change: SliderChange,
  fallbackCurrency: string
): ProjectionSettings {
  const base: ProjectionSettings = current ?? {
    id: '',
    assetType: key,
    yearlyGrowthRate: '',
    monthlyContribution: '0',
    contributionCurrency: fallbackCurrency,
    enabled: true,
  };
  if (change.field === 'rate') {
    return { ...base, yearlyGrowthRate: String(Math.round(change.value * 100) / 100) };
  }
  return {
    ...base,
    monthlyContribution: String(Math.max(0, Math.round(change.value * 100) / 100)),
    contributionCurrency: change.currency,
  };
}

/** Unsaved rows (one per class) and a counter of changes, so a finished save clears only what it saved. */
export interface ProjectionDraft {
  rows: ProjectionSettings[];
  generation: number;
}

export const EMPTY_DRAFT: ProjectionDraft = { rows: [], generation: 0 };

export function draftChanged(draft: ProjectionDraft, row: ProjectionSettings): ProjectionDraft {
  return { rows: overlaySettings(draft.rows, [row]), generation: draft.generation + 1 };
}

/** After a save of `generation` finished (or failed): clear unless something changed since. */
export function draftSettled(draft: ProjectionDraft, generation: number): ProjectionDraft {
  return draft.generation === generation ? { rows: [], generation } : draft;
}
```

- [ ] **Step 6: Run; expect PASS**

Run: `npx vitest run src/utils/projection-controls.test.ts src/utils/latest-runner.test.ts`
Expected: PASS.

- [ ] **Step 7: Gates and commit**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
git add src/utils/projection-controls.ts src/utils/projection-controls.test.ts src/utils/latest-runner.ts src/utils/latest-runner.test.ts
git commit -m "feat(projection): slider scales, prompt amounts and a latest-wins runner

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 4: Shared hooks and the page on them (no visible change)

**Files:**
- Create: `src/hooks/use-projection-runs.ts`
- Create: `src/hooks/use-projection-mutations.ts`
- Modify: `src/pages/Projection.tsx` (queries `:76-110`, computations `:116-157`, `:239-296`, dialog `:215-223`)

**Interfaces:**
- Consumes: `projectionApi` (`@/lib/tauri-api`), `useCurrency`, `bandInputs`, `projectionViewType`, `toBand`, `isEmptyProjection`, `weightedRate`, `ProjectionRuns` (Task 2), `createLatestRunner` (Task 3), `ProjectionInput` (Task 1).
- Produces (`src/hooks/use-projection-runs.ts`, shared with H):
  - `fetchProjectionRuns(input: Omit<ProjectionInput, 'rateShift'>, reportCurrency: string): Promise<ProjectionRuns>`
  - `interface ProjectionRunsArgs { years: number; excludePersonalRealEstate: boolean; draft: readonly ProjectionSettings[] }`
  - `interface ProjectionRunsState { runs: ProjectionRuns | undefined; isLoading: boolean; fromDraft: boolean }`
  - `useProjectionRuns(args: ProjectionRunsArgs): ProjectionRunsState`
- Produces (`src/hooks/use-projection-mutations.ts`, desktop): `useSaveProjectionSettings()` (a `useMutation` over `projectionApi.saveSettings(settings: ProjectionSettings[])` whose `onSuccess` awaits the invalidation of `['projection-settings']` and `['projection']`); `interface SliderSave { rows: ProjectionSettings[]; generation: number }`; `useProjectionSliderSave(handlers: { onSaved: (save: SliderSave) => void; onFailed: (save: SliderSave, error: unknown) => void }): (save: SliderSave) => void`.

Throttling and stale responses: a slider's `onValueChange` sets the draft on every pointer move (cheap React state). An effect pushes the draft to a `createLatestRunner` over `fetchProjectionRuns` (three backend calls in parallel). At most one band request is in flight; while it runs, only the newest draft waits, so the backend is asked as fast as it answers and never queued. No debounce timer (it would add latency to a fast machine). The last result stays on screen until the next arrives. Results are tagged with the base key (currency, rate revision, horizon, personal property switch); a result whose key no longer matches is not shown; when the draft empties, `reset()` drops the run in flight and the waiting draft, and the stored runs show again.

- [ ] **Step 1: `src/hooks/use-projection-runs.ts`**

```ts
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ProjectionInput, ProjectionSettings } from '@shared/schema';
import { projectionApi } from '@/lib/tauri-api';
import { useCurrency } from '@/lib/currency';
import { bandInputs, projectionViewType, type ProjectionRuns } from '@/utils/projection-band';
import { createLatestRunner } from '@/utils/latest-runner';

/** The three runs of a band (−2, 0, +2 p.p.), valued in `reportCurrency`. */
export async function fetchProjectionRuns(
  input: Omit<ProjectionInput, 'rateShift'>,
  reportCurrency: string
): Promise<ProjectionRuns> {
  const [lo, mid, hi] = await Promise.all(
    bandInputs(input).map((run) => projectionApi.calculate(run, reportCurrency))
  );
  return { lo, mid, hi };
}

export interface ProjectionRunsArgs {
  years: number;
  excludePersonalRealEstate: boolean;
  /** Unsaved rows laid over the stored parameters; empty = the stored parameters. */
  draft: readonly ProjectionSettings[];
}

export interface ProjectionRunsState {
  runs: ProjectionRuns | undefined;
  /** The stored runs' first load. */
  isLoading: boolean;
  /** The runs shown were calculated from the draft. */
  fromDraft: boolean;
}

interface DraftRequest {
  key: string;
  input: Omit<ProjectionInput, 'rateShift'>;
  currency: string;
}

/**
 * The projection band of the stored parameters (React Query), or of the stored parameters with a
 * draft over them while one exists (spec 2026-12-06 F and H3). Draft runs go through a latest-wins
 * runner: one request in flight, the newest draft next, the last result on screen meanwhile.
 */
export function useProjectionRuns({
  years,
  excludePersonalRealEstate,
  draft,
}: ProjectionRunsArgs): ProjectionRunsState {
  const { currencyCode, fxRevision } = useCurrency();
  const viewType = projectionViewType(years);
  const stored = useQuery<ProjectionRuns>({
    queryKey: ['projection', currencyCode, fxRevision, years, viewType, excludePersonalRealEstate, 'band'],
    queryFn: () =>
      fetchProjectionRuns({ horizonYears: years, viewType, excludePersonalRealEstate }, currencyCode),
    refetchOnMount: 'always',
  });

  const baseKey = JSON.stringify([currencyCode, fxRevision, years, excludePersonalRealEstate]);
  const draftKey = JSON.stringify(draft);
  const [draftRuns, setDraftRuns] = useState<{ key: string; runs: ProjectionRuns } | null>(null);
  const [runner] = useState(() =>
    createLatestRunner<DraftRequest, ProjectionRuns>(
      (request) => fetchProjectionRuns(request.input, request.currency),
      {
        onResult: (runs, request) => setDraftRuns({ key: request.key, runs }),
        // A failed draft run keeps the last result on screen; the stored runs stay the truth
        onError: () => {},
      }
    )
  );

  // A draft that ends forgets its runs (state adjusted during render, not in an effect)
  const [hadDraft, setHadDraft] = useState(draft.length > 0);
  if (hadDraft !== (draft.length > 0)) {
    setHadDraft(draft.length > 0);
    if (draft.length === 0) setDraftRuns(null);
  }

  useEffect(() => {
    if (draft.length === 0) {
      runner.reset();
      return;
    }
    runner.push({
      key: baseKey,
      input: { horizonYears: years, viewType, excludePersonalRealEstate, settings: [...draft] },
      currency: currencyCode,
    });
    // Keyed by baseKey and draftKey, which cover every value read here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseKey, draftKey, runner]);

  const fromDraft = draft.length > 0 && draftRuns !== null && draftRuns.key === baseKey;
  return {
    runs: fromDraft ? draftRuns.runs : stored.data,
    isLoading: stored.isLoading,
    fromDraft,
  };
}
```

- [ ] **Step 2: `src/hooks/use-projection-mutations.ts`**

```ts
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectionSettings } from '@shared/schema';
import { projectionApi } from '@/lib/tauri-api';
import { createLatestRunner } from '@/utils/latest-runner';

/**
 * Saves projection parameters (the dialog and the desktop's sliders). Parameters are not money or
 * asset state, so no snapshot (AGENTS.md rule 7 covers writes that change those); `onSuccess`
 * waits for the refetch, so `mutateAsync` resolves once the page shows the saved values.
 */
export function useSaveProjectionSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: ProjectionSettings[]) => projectionApi.saveSettings(settings),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projection-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['projection'] }),
      ]),
  });
}

export interface SliderSave {
  /** Every unsaved row (one per class), so a later save carries the earlier ones too. */
  rows: ProjectionSettings[];
  /** The draft's generation when the slider was released. */
  generation: number;
}

/**
 * Saves the sliders' draft on release (spec 2026-12-06 F). Saves run one at a time and a newer
 * release replaces one that waits, so an older value never lands after a newer one.
 */
export function useProjectionSliderSave(handlers: {
  onSaved: (save: SliderSave) => void;
  onFailed: (save: SliderSave, error: unknown) => void;
}): (save: SliderSave) => void {
  const { mutateAsync } = useSaveProjectionSettings();
  const latest = useRef({ mutateAsync, handlers });
  useEffect(() => {
    latest.current = { mutateAsync, handlers };
  });
  const [runner] = useState(() =>
    createLatestRunner<SliderSave, void>(
      async (save) => {
        await latest.current.mutateAsync(save.rows);
      },
      {
        onResult: (_, save) => latest.current.handlers.onSaved(save),
        onError: (error, save) => latest.current.handlers.onFailed(save, error),
      }
    )
  );
  return runner.push;
}
```

- [ ] **Step 3: The page on the shared modules** (`src/pages/Projection.tsx`), behaviour unchanged:
  - Remove `SHIFT`, the `Band` interface, the `projection-settings`/`projection` `useQuery` pair and the inline `saveMutation`. Keep the settings query (`['projection-settings']`, `projectionApi.getSettings`).
  - `const { runs, isLoading } = useProjectionRuns({ years, excludePersonalRealEstate: excludePersonalRE, draft: [] });` (Task 5 passes the real draft). `viewType`/`monthsPerPoint` locals go away (the band module knows them).
  - `const band = useMemo(() => (runs ? toBand(runs) : undefined), [runs]);` and `params = resolveClassParams(settings, runs?.mid.calculatedDefaults ?? { savingsRate: 0, bondsRate: 0 })`.
  - `timeline` → `band.timeline`; `points` → `band.points`; `loNetWorth`/`hiNetWorth`/`lastLo`/`lastHi`/`delta`/`contributions`/`returns` → the band's fields; `monthlyContributions` → `band.monthlyContribution` (the backend's converted total, the same number as the old client sum: both leave out switched-off and unconvertible contributions). Keep `contributionInReport` for the table's contribution column.
  - The empty-state condition → `isEmptyProjection(runs.mid)`; the weighted return → `weightedRate(params, band.timeline[0])`.
  - `const saveSettings = useSaveProjectionSettings();` and the dialog's `onSave={(next) => saveSettings.mutate(next, { onSuccess: () => { toast.success(t('projection.dialog.saved')); setParamsOpen(false); }, onError: (error) => toast.error(error.message) })}`, `isPending={saveSettings.isPending}`.
  - Loading branch: `if (isLoading || !runs || !band)`.

- [ ] **Step 4: Gates; check the page is unchanged** (typecheck proves the shapes; the look is checked in Task 7)

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
```

- [ ] **Step 5: Commit**

```bash
git add src/hooks/use-projection-runs.ts src/hooks/use-projection-mutations.ts src/pages/Projection.tsx
git commit -m "refactor(projection): shared runs hook and save mutation; page on the band module

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 5: The "Zkuste si to" panel: sliders, save on release, Uloženo, rollback

**Files:**
- Modify: `package.json`, `package-lock.json` (`npm install @radix-ui/react-slider`, npmjs registry per `.npmrc`; check `npm ls @radix-ui/react-primitive` shows one deduplicated version family)
- Create: `src/components/ui/slider.tsx`
- Create: `src/components/projection/ProjectionControls.tsx`
- Modify: `src/pages/Projection.tsx`
- Modify: `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/reports.json`

**Interfaces:**
- Consumes: `useProjectionRuns`, `useProjectionSliderSave`, `SliderSave` (Task 4); `ClassParams`, `resolveClassParams` (Task 2); everything of `projection-controls.ts` (Task 3); `rateDigits` (`@/utils/projection-assumptions`); `useCurrency().convert`; `useFormat()`; `translateApiError` (`@/lib/translate-api-error`).
- Produces: `Slider` (`src/components/ui/slider.tsx`): Radix `Root` props plus `thumbLabel: string`, `valueText: string`, `thumbId?: string`. `ProjectionControls` props:

```ts
interface ProjectionControlsProps {
  /** Resolved parameters with the draft over the stored ones. */
  params: ClassParams[];
  /** Today's class values in the report currency (the expected run's first point). */
  today: ProjectionPoint | undefined;
  reportCurrency: string;
  open: ControlClassKey | null;
  onOpenChange: (key: ControlClassKey | null) => void;
  /** While a slider moves (pointer or key): recalculate, do not save. */
  onChange: (key: ControlClassKey, change: SliderChange) => void;
  /** Released (pointer up) or a key step: save. */
  onCommit: (key: ControlClassKey, change: SliderChange) => void;
  /** Shows "Uloženo" (a polite live region). */
  saved: boolean;
}
```

- [ ] **Step 1: Strings** in `reports.json` under `projection`, all ten locales:

```json
"controls": {
  "title": "Zkuste si to",
  "sub": "Každý typ majetku zvlášť. Změny se ukládají jako parametry projekce.",
  "saved": "Uloženo",
  "saveFailed": "Změnu se nepodařilo uložit. Táhlo je zpět na uložené hodnotě.",
  "rowLine": "{{value}} · {{rate}} ročně · {{contribution}} měsíčně",
  "rowLineGrowthOnly": "{{value}} · {{rate}} ročně",
  "derivedSavings": "Výchozí: vážený úrok vašich účtů",
  "derivedBonds": "Výchozí: vážený výnos vašich dluhopisů",
  "noRate": "Bez kurzu měny vklad posunout nejde. Zadejte ho v Parametrech projekce.",
  "noneActive": "Žádná třída není v projekci. Zapnete je v Parametrech projekce."
}
```

`en`: "Try it" · "Each asset class on its own. Changes are saved as the projection parameters." · "Saved" · "The change could not be saved. The slider is back at the saved value." · "{{value}} · {{rate}} a year · {{contribution}} a month" · "{{value}} · {{rate}} a year" · "Default: the weighted interest of your accounts" · "Default: the weighted yield of your bonds" · "Without an exchange rate the contribution cannot be moved. Enter it in Projection parameters." · "No class is in the projection. Switch them on in Projection parameters."

Changed key `projection.table.sub`: `cs` "Upravíte je táhly u grafu nebo v Parametrech projekce", `en` "Adjust them with the sliders beside the chart or in Projection parameters" (all ten locales). The slider labels reuse `projection.dialog.contribution` ("Vklad měsíčně") and `projection.dialog.growth` ("Růst ročně").

- [ ] **Step 2: `src/components/ui/slider.tsx`** (vendored; design system §6 row added in Task 7):

```tsx
import * as React from 'react';
import * as SliderPrimitive from '@radix-ui/react-slider';

import { cn } from '@/lib/utils';

type SliderProps = React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> & {
  /** Accessible name of the thumb ("Akcie · Vklad měsíčně"). */
  thumbLabel: string;
  /** The value as read aloud ("5 000 Kč", "7,5 %"). */
  valueText: string;
  thumbId?: string;
};

/**
 * Slider (design system §6): a 4 px `well-3` track with the `dark` range and a 16 px paper thumb
 * with a `line-strong` hairline; keyboard focus draws the focus border and ring. Radix gives the
 * keyboard: arrows one step, Page Up/Down and Shift+arrows ten steps, Home/End the ends.
 */
const Slider = React.forwardRef<React.ComponentRef<typeof SliderPrimitive.Root>, SliderProps>(
  ({ className, thumbLabel, valueText, thumbId, ...props }, ref) => (
    <SliderPrimitive.Root
      ref={ref}
      className={cn(
        'relative flex h-5 w-full touch-none select-none items-center data-[disabled]:opacity-45',
        className
      )}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-1 w-full grow overflow-hidden rounded-full bg-well-3">
        <SliderPrimitive.Range className="absolute h-full bg-dark" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        id={thumbId}
        aria-label={thumbLabel}
        aria-valuetext={valueText}
        className="block size-4 cursor-grab rounded-full border border-line-strong bg-paper shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-[box-shadow,border-color] duration-fast focus-visible:border-focus focus-visible:shadow-focus focus-visible:outline-none active:cursor-grabbing data-[disabled]:cursor-not-allowed"
      />
    </SliderPrimitive.Root>
  )
);
Slider.displayName = SliderPrimitive.Root.displayName;

export { Slider };
```

- [ ] **Step 3: `ProjectionControls.tsx`** (named export; structure from prototype `.ctl`, `.pjc`, `.slider`):
  - `Card variant="flat" className="px-[21px] py-5"` with `CardTitle` `controls.title` and a `text-micro font-500 text-ink-4` line `controls.sub` followed by `<span role="status" aria-live="polite" className="font-650 text-gain">{saved ? t('projection.controls.saved') : ''}</span>` (always rendered, so the live region exists).
  - Rows: `const { convert } = useCurrency();` `controlClasses(params, today, open)`; none → `controls.noneActive` in `text-caption text-ink-3`.
  - A row: `div` `mb-2 rounded-[10px] border border-line`, open: `border-line-strong bg-well`. Head: `<button type="button" id={`projection-row-${key}`} aria-expanded={isOpen} aria-controls={`projection-row-${key}-body`} onClick={() => onOpenChange(isOpen ? null : key)} className="flex w-full items-center justify-between gap-2 px-3 py-[11px] text-left">`, inside a `min-w-0` span with `<b className="block text-[13px] font-650 text-ink">{t(`projection.categories.${labelKey}`)}</b>` and `<small className="mt-[3px] block text-micro font-500 text-ink-4 num">` showing `controls.rowLine` (`value` = `fmt.money(today[field], reportCurrency, { decimals: 0 })`, `rate` = `fmt.percent(p.rate / 100, rateDigits(p.rate))`, `contribution` = `fmt.money(start.value, start.currency, { decimals: 0 })`) or `controls.rowLineGrowthOnly` for property; the sub-line wraps (no ellipsis). Then `ChevronDown` 14 px `shrink-0 text-ink-4 motion-safe:transition-transform motion-safe:duration-fast`, `rotate-180` when open.
  - Body (only while open): `<div id=…-body role="group" aria-labelledby={`projection-row-${key}`} className="border-t border-line-soft px-3 pb-0.5 pt-1">`. One block per slider, `my-3`: a top line `flex items-baseline justify-between mb-2 text-caption font-700 text-ink-2` with the label and `<b aria-hidden className="text-[15px] font-650 tracking-[-0.03em] text-ink num">` (the value; the thumb's `aria-valuetext` carries it for screen readers), then the `Slider`.
    - Contribution (only `p.cls.hasContribution`): `start = contributionStart(p, reportCurrency, convert)`, `scale = contributionScale(start.currency, convert)`; with a scale: `Slider` `min/max/step` from `contributionRange(scale, start.value)`, `value={[start.value]}`, `thumbId={`projection-${key}-contribution`}`, `thumbLabel={`${label} · ${t('projection.dialog.contribution')}`}` (`label` = the row's `t(`projection.categories.${labelKey}`)`), `valueText` = the formatted amount, `onValueChange={([v]) => onChange(key, { field: 'contribution', value: v, currency: start.currency })}`, `onValueCommit` the same through `onCommit`. Without a scale: the slider `disabled` at `[0]` with `max={1}` and `controls.noRate` under it in `text-micro text-ink-4`.
    - Growth: `rateRange(p.rate)`, `value={[p.rate]}`, label `projection.dialog.growth`, value `fmt.percent(p.rate / 100, rateDigits(p.rate))`, `field: 'rate'`. While `p.derived` and the class is savings or bonds, a `text-micro font-500 text-ink-4` line under it: `controls.derivedSavings` / `controls.derivedBonds`.

- [ ] **Step 4: The page wiring** (`Projection.tsx`):
  - Draft: `const draftRef = useRef<ProjectionDraft>(EMPTY_DRAFT); const [draft, setDraftState] = useState(EMPTY_DRAFT); const setDraft = (next: ProjectionDraft) => { draftRef.current = next; setDraftState(next); };` (the ref is the source of truth for handlers: Radix fires `onValueChange` and `onValueCommit` in the same event for a key step).
  - `useProjectionRuns({ years, excludePersonalRealEstate: excludePersonalRE, draft: draft.rows })`; `params = resolveClassParams(overlaySettings(settings, draft.rows), runs?.mid.calculatedDefaults ?? { savingsRate: 0, bondsRate: 0 })` (the dialog gets these params, so it opens with the unsaved values too).
  - Open row: `const [openChoice, setOpenChoice] = useState<ControlClassKey | null | undefined>(undefined);` `open = openChoice === undefined ? initialOpenClass(controlClasses(params, band?.timeline[0], null)) : openChoice`.
  - Saved mark: `const [saved, setSaved] = useState(false); const savedTimer = useRef<number | undefined>(undefined);` cleared on unmount (`useEffect(() => () => window.clearTimeout(savedTimer.current), [])`); shown for 1 600 ms (prototype).
  - Handlers:

```ts
const applyChange = (key: ControlClassKey, change: SliderChange): ProjectionDraft => {
  const current = overlaySettings(settings, draftRef.current.rows).find((s) => s.assetType === key);
  const next = draftChanged(draftRef.current, sliderRow(current, key, change, reportCurrency));
  setDraft(next);
  return next;
};

const saveSlider = useProjectionSliderSave({
  onSaved: (save) => {
    if (draftRef.current.generation !== save.generation) return; // a newer change saves next
    setDraft(draftSettled(draftRef.current, save.generation));
    setSaved(true);
    window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSaved(false), 1600);
  },
  onFailed: (save, error) => {
    if (draftRef.current.generation !== save.generation) return; // the newer save carries every row
    setDraft(draftSettled(draftRef.current, save.generation)); // the sliders return to the stored values
    toast.error(t('projection.controls.saveFailed'), {
      description:
        error instanceof Error || typeof error === 'string' ? translateApiError(error, tc) : undefined,
    });
  },
});

const commitChange = (key: ControlClassKey, change: SliderChange) => {
  const next = applyChange(key, change);
  saveSlider({ rows: next.rows, generation: next.generation });
};
```

  - Layout (chart state): wrap the existing `HeroCard` and the new panel in `<div className="grid items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_320px]">` (beside the chart from a 1 280 px window; under it below that, the app's minimum is 1 024). Stats, the class table and the scenarios stay below as today. Horizon segment and the ± 2 p.p. band stay as today.

- [ ] **Step 5: Gates and a quick look** (`npm run tauri dev` in the worktree on the sample profile: the panel renders, a drag moves the hero number, release shows "Uloženo"). Full walk in Task 7.

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
```

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json src/components/ui/slider.tsx src/components/projection/ProjectionControls.tsx src/pages/Projection.tsx src/i18n/locales/*/reports.json
git commit -m "feat(projection): sliders per asset class beside the chart, saved on release

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 6: The "too little data" prompt

**Files:**
- Create: `src/components/projection/ProjectionPrompt.tsx`
- Modify: `src/pages/Projection.tsx`
- Modify: `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/reports.json`

**Interfaces:**
- Consumes: `isTooLittleData` (Task 2); `contributionScale`, `promptClass`, `ContributionScale` (Task 3); `commitChange`, `setOpenChoice`, `fromDraft` (Task 5 page state).
- Produces: `ProjectionPrompt` props `{ years: number; scale: ContributionScale | null; classLabel: string; onPick: (amount: number) => void; onOpenParams: () => void }`.

Prototype scene 7 "Jen jeden účet": the hero says "Čisté jmění dnes" with today's value and "bez vkladů a bez výnosu"; a dashed box replaces the chart; the panel stays beside it.

- [ ] **Step 1: Strings** in `reports.json` under `projection`, all ten locales (plural forms per language: `cs` one/few/other, `pl` one/few/many/other, `es`/`it` one/many/other, `ja`/`zh` other):

```json
"prompt": {
  "title_one": "Kam to povede za {{count}} rok?",
  "title_few": "Kam to povede za {{count}} roky?",
  "title_other": "Kam to povede za {{count}} let?",
  "body": "Zatím tu nic neroste ani nepřibývá, takže by vyšla rovná čára. Zvolte, kolik měsíčně odkládáte, a výhled uvidíte hned.",
  "amount": "{{amount}} měsíčně",
  "target": "Uloží se jako měsíční vklad: {{class}}",
  "heroLabel": "Čisté jmění dnes",
  "heroNote": "bez vkladů a bez výnosu"
}
```

`en`: `title_one` "Where will it lead in {{count}} year?", `title_other` "Where will it lead in {{count}} years?" · "Nothing here grows or gets added yet, so the line would stay flat. Pick how much you put aside each month and see the outlook right away." · "{{amount}} a month" · "Saved as the monthly contribution to {{class}}" · "Net worth today" · "no contributions and no returns".

- [ ] **Step 2: `ProjectionPrompt.tsx`**: `<section aria-labelledby="projection-prompt-title" className="mt-4 grid min-h-[250px] place-items-center rounded-r3 border border-dashed border-line-hover px-6 py-8 text-center text-table text-ink-3">` holding a `grid max-w-[380px] justify-items-center gap-2`: `<b id="projection-prompt-title" className="text-[14px] font-650 text-ink">` (`prompt.title`, `count: years`), `<p className="m-0 leading-[1.5]">` (`prompt.body`). With a scale: `<div className="mt-1 flex flex-wrap justify-center gap-2">` of three `Chip`s (`role="button"`: an action, not a toggle, so no `aria-pressed`; `aria-describedby="projection-prompt-target"`), each `prompt.amount` with `fmt.money(amount, scale.currency, { decimals: 0 })`, `onClick={() => onPick(amount)}`; then `<small id="projection-prompt-target" className="text-micro font-500 text-ink-4">` (`prompt.target`, `class` = `classLabel`). Without a scale: one `Button variant="outline" size="sm"` with `Settings2` and `projection.params` → `onOpenParams`.

- [ ] **Step 3: The page.** After the empty-state check:

```ts
const target = promptClass(params);
const prompting = isTooLittleData(runs.mid) && !fromDraft && target !== null;
```

`!fromDraft` keeps the chart while a drag computes from unsaved values (dragging a contribution to 0 shows the flat line until release; the release saves and the prompt returns); after a pick the prompt stays until the first draft result arrives, then the chart replaces it. When `prompting`:
  - `HeroCard` without `aside`, its `HeroValue` `label={t('projection.prompt.heroLabel')}`, `value={money(band.today)}`, `deltaNote={t('projection.prompt.heroNote')}`; `chart={<ProjectionPrompt years={years} scale={contributionScale(reportCurrency, convert)} classLabel={t(`projection.categories.${targetLabelKey}`)} onPick={pick} onOpenParams={() => setParamsOpen(true)} />}` where `convert` is `useCurrency().convert` (its optional `to` is always passed) and `targetLabelKey = params.find((p) => p.cls.key === target)?.cls.labelKey ?? 'savings'`.
  - The panel beside it as in the chart state; no Stats, no class table, no scenarios.
  - `pick`:

```ts
const pick = (amount: number) => {
  if (!target) return;
  setOpenChoice(target);
  commitChange(target, { field: 'contribution', value: amount, currency: reportCurrency });
  // The prompt leaves once the first draft result arrives; focus goes to the slider it set
  requestAnimationFrame(() => document.getElementById(`projection-${target}-contribution`)?.focus());
};
```

- [ ] **Step 4: Gates**

```bash
npm run lint && npm run typecheck && npm run format:check && npm test
```

- [ ] **Step 5: Commit**

```bash
git add src/components/projection/ProjectionPrompt.tsx src/pages/Projection.tsx src/i18n/locales/*/reports.json
git commit -m "feat(projection): a prompt with three monthly amounts instead of a flat line

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 7: Live check and docs

**Files:**
- Modify: `docs/design-system/README.md` (§6 Components: a new "Slider" row after "Switch"/"Segmented control"; §7 Page archetypes: the "Outlook" row)
- Modify: `README.md` (the "Budgets, cashflow and planning" bullet: "a net-worth projection with sliders per asset class beside the chart")
- Modify: `CHANGELOG.md` (`## [Unreleased]`, `### Added`)

- [ ] **Step 1: Docs.**
  - Design system §6, new row: `| Slider | (Radix Slider) | ui/slider.tsx | A 4 px `well-3` track with the `dark` range, a 16 px paper thumb with a `line-strong` hairline and the focus border and ring on keyboard focus. Arrows move one step, Page Up/Down and Shift+arrows ten, Home/End to the ends. The thumb is named for what it sets ("Akcie · Vklad měsíčně") and reads its value as text (`aria-valuetext`, "5 000 Kč"); the visible value above it is hidden from screen readers. A value change recalculates; a release or a key step commits. Used by the projection's "Zkuste si to" panel (prototype `docs/specs/2026-12-06-first-impression-desktop-prototype.html`, scene 7). |`
  - §7 Outlook row: "… asset-class table, three scenarios, parameters modal" becomes "… beside the hero the 320 px "Zkuste si to" panel (one row per class in the projection, one open at a time, two sliders: Vklad měsíčně and Růst ročně, property growth only; saved on release with a quiet Uloženo, a failed save returns the slider and says so), four stats, asset-class table, three scenarios, parameters modal (exact values, the active switch). With assets that neither grow nor receive anything, a dashed prompt with three monthly amounts replaces the chart."
  - `CHANGELOG.md` under `## [Unreleased]`: `### Added` with "- **Projection sliders.** Beside the projection chart, every asset class in the projection has two sliders, monthly contribution and yearly growth; the number and the chart follow while you drag, and the change is saved as the projection parameters when you let go. A new profile whose money neither grows nor gets added is offered three monthly amounts to try instead of a flat line."

- [ ] **Step 2: Full Rust suite in the background**

Run (background): `cd src-tauri && cargo test 2>&1 | tail -40` and wait for the notification (about 30 minutes; never `head`). Expected: all pass. Meanwhile do the walk.

- [ ] **Step 3: Live walk** (`npm run tauri dev` in the worktree; if port 1420 is taken by another session, use the worktree's own port; never type the owner's real-profile password). Every step in light and dark, at the 1 400 px default window, in English, Czech, German and Japanese (`docs/standards/testing.md`: no cut-off or overlapping label).
  1. **Sample profile → Projekce.** The "Zkuste si to" panel stands right of the hero; rows for the classes the sample holds (Bankovní účty, Akcie, Kryptoměny, Dluhopisy, Nemovitosti, Ostatní aktiva as present); Akcie is open, the others folded with their one-line summary; property shows growth only.
  2. **Drag Akcie "Vklad měsíčně"** for three seconds: the hero number, its delta, the band and the stats follow while dragging without stutter; after release the final value shows within about 0.3 s, "Uloženo" appears for about 1.6 s. Open Parametry projekce: Akcie's contribution is the new value. Leave the page and come back: still there.
  3. **One row at a time:** open Kryptoměny; Akcie folds. Click the open row's head: it folds.
  4. **Derived rate:** Bankovní účty "Růst ročně" starts at the weighted account rate with "Výchozí: vážený úrok vašich účtů"; move it: the line disappears; the dialog's growth field for Bankovní účty now holds the explicit number (not blank).
  5. **Keyboard and screen reader:** Tab reaches each row head (Enter/Space folds) and each thumb; arrows move one step, Page Up ten, Home/End the ends; each step saves ("Uloženo"). VoiceOver reads "Akcie · Vklad měsíčně, 5 000 Kč, slider" and announces "Uloženo".
  6. **Failed save:** in the dev webview's console run `const i = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = (c, a, o) => c === 'save_projection_settings' ? Promise.reject('Database error') : i(c, a, o);` then move a slider and release: it returns to the saved value and the toast "Změnu se nepodařilo uložit. Táhlo je zpět na uložené hodnotě." shows. Reload the window to restore.
  7. **Unchanged parts:** the horizon switch (5/10/20/30 let) works during and after a change; the ± 2 p. b. band and the dashed line are drawn; the class table's footer and sub-line read the new `table.sub`.
  8. **Fresh profile** (create one through the wizard, CZK, one current account with a balance and no interest, no investments): Projekce shows "Čisté jmění dnes", the balance and "bez vkladů a bez výnosu", the dashed prompt "Kam to povede za 20 let?" with "2 000 Kč měsíčně", "5 000 Kč měsíčně", "10 000 Kč měsíčně" and "Uloží se jako měsíční vklad: Bankovní účty"; no stats, table or scenarios. Click "5 000 Kč měsíčně": the chart replaces the prompt, Bankovní účty is open with 5 000 Kč, focus is on its contribution thumb, "Uloženo". Drag it to 0 and release: the prompt returns. Switch to 10 let: the title says "za 10 let".
  9. **EUR profile** (or switch the fresh profile's currency to EUR): the chips read 80 €, 200 €, 400 €; the contribution slider steps by 20 €.
  10. **Empty profile** (no account at all): today's empty state "Zatím není co projektovat" is unchanged.
  11. **1 024 px window:** the panel stacks under the hero, nothing overlaps.
  12. Report the draft round-trip time seen on the sample profile (devtools Performance or `performance.now()` around a drag); over 150 ms per band is reported to the controller as a finding, not fixed here.

- [ ] **Step 4: Commit the docs**

```bash
npm run format:check
git add docs/design-system/README.md README.md CHANGELOG.md
git commit -m "docs(projection): slider component, Outlook archetype, changelog

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Self-review

| Spec F bullet | Task |
|---|---|
| One row per class in the projection beside the chart; two sliders; property growth only; one open at a time | 3 (`controlClasses`, `initialOpenClass`), 5 |
| Number and chart follow while the slider moves, from unsaved values | 1 (backend overlay), 4 (`useProjectionRuns`), 5 |
| Same stored parameters as the dialog; the dialog stays for exact values and the active switch | 3 (`sliderRow`), 4 (`useSaveProjectionSettings`), 5 |
| Saved on release with a quiet "Uloženo"; a failed save puts the slider back and says so | 3 (`draftSettled`, runner), 4 (`useProjectionSliderSave`), 5 |
| Derived default rates as the slider's start; moving stores an explicit rate | 3 (`sliderRow`), 5 (caption) |
| Too little data: a prompt with three amounts; one click sets and saves the named class's deposit | 2 (`isTooLittleData`), 3 (`contributionScale`, `promptClass`), 6 |
| Horizon switch and ± 2 p.p. band stay | 4 (unchanged behaviour), 7 step 7 |
| Shared calculation for H3, tested | 2, 3, 4 |

Left out on purpose: the prototype's three key-value lines under the panel ("Vklady celkem", "Vážený očekávaný výnos", "Vydělají výnosy"), because the hero's note and the stats row already show those numbers; the prototype's horizon segment inside the hero (the spec keeps today's switch in the page head); the prototype-only "Účet a investice / Jen jeden účet" switch.
