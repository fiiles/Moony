# First impression D: first run and wizard — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The first run leads with the sample profile, the wizard asks about the person's money first (Co sledovat → První krok → Jméno a heslo → Klíč) on desktop and phone, "Účty a cashflow" becomes a switchable area, the profile asks one name, and the recovery key is confirmed by one checkbox in all five places.

**Architecture:** Three pure modules carry the wizard's logic for both platforms: `src/utils/first-item.ts` (kinds, draft, validation, the create command's payload, the preview value), `src/utils/onboarding-flow.ts` (a reducer over path, step, areas, the remembered first item and the "writes" phase) and `src/utils/onboarding-writes.ts` (the ordered writes once the profile exists, and a runner with injected calls). The desktop `OnboardingWizard` and the phone `useFirstRun` drive the same reducer; a shared hook writes the remembered choices through the existing tauri-api create calls after `confirm_setup`. One new menu preference, `bankAccounts` (Rust `default = true`, no migration), gates the money pages, the checklist's import and budget steps, "Volné prostředky" and the phone's Účty section; `src/utils/tracked-areas.ts` (moved from `src/mobile/lib/`) holds the four areas and the "at least one area" rule.

**Tech Stack:** React 19 + TypeScript, TanStack Query, react-hook-form + zod, wouter, react-i18next (ten locales), Vitest; Tauri 2 / Rust (one model field, specta bindings).

**Spec:** `docs/specs/2026-12-06-first-impression-design.md`, package **D** (D1–D3), open points 8, 9, 11, 12. Prototype: `docs/specs/2026-12-06-first-impression-desktop-prototype.html` scenes 1 (První spuštění) and 2 (Průvodce), `NOTES.first` and `NOTES.wizard`. The phone wizard has no prototype: it follows the desktop's order in the phone's layout (open point 8).

## Global Constraints

- Rules 1–10 of `AGENTS.md`. `invoke()` only in `src/lib/tauri-api.ts`. Every write that changes money or asset state follows rule 7 (domain keys + `["portfolio-metrics"]` + `["cashflow-report"]`, then `portfolioApi.recordSnapshot()` + `["portfolio-history"]`).
- Rules 2 and 3 for the one wire change (`MenuPreferences.bankAccounts`): Rust field with its own `#[serde(rename = "bankAccounts", default = "default_true")]`, regenerate `shared/generated-types.ts`, hand-mirror into `shared/schema.ts`. No migration (rule 6; stored JSON without the key reads as on, like `crypto`).
- Rule 8: every new or changed string in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`); `src/i18n/locales.test.ts` passes; a removed key is deleted from all ten, and only after `grep -rn "<key>" src` shows no reader. The implementer writes the eight other languages in the same task (natural translations, the tone of the existing file, `docs/standards/i18n-glossary.md`).
- Rule 9: `docs/DEPRECATED.md` before copying a pattern. New mutation code goes in hooks, not inline in components.
- One writer in the worktree `/Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression` (branch `feat/first-impression`) at a time. Commits with explicit paths, never `--no-verify`, never push, never touch `main` or the sibling checkout.
- Gates before every commit: `npm run lint && npm run typecheck && npm run format:check && npm test`. When Rust changed also `cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test --lib models::user`. The full `cargo test` runs once at the end of the package (Task 10), in the background (about 30 minutes); never pipe it through `head`.
- Commit messages: Conventional Commits, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- UI: design-system tokens only (`docs/design-system/README.md`); desktop components from `src/components/ui/`; phone controls per README §13 (48 pt fields and primaries, 44 pt text links, `src/mobile/pages/first-run/styles.ts`).
- Tests follow `docs/standards/testing.md`: pure functions and Rust services only; Vitest runs in `node`.

## File map

| File | Change |
|---|---|
| `src-tauri/src/models/user.rs` | `MenuPreferences.bank_accounts` (`default = true`), `all_enabled()`, two tests |
| `shared/generated-types.ts` | regenerated (`bankAccounts?: boolean`) |
| `shared/schema.ts` | `MenuPreferences.bankAccounts?`; `setupSchema` = name + password (no surname, no e-mail) |
| `src/utils/tracked-areas.ts` (+ test) | moved from `src/mobile/lib/tracked-areas.ts` (+ test, deleted there); four areas, `anyAreaOn`, `canSwitchArea`, `canHidePreference` |
| `src/components/common/nav-config.ts` (+ test) | `prefKey: 'bankAccounts'` on the four money items, `NavItem.toggleLabelKey` |
| `src/components/settings/MenuVisibilityCard.tsx` | the area switch label, the last-area rule |
| `src/mobile/pages/settings/TrackingSection.tsx`, `src/mobile/pages/Settings.tsx` | accounts switch, last-area rule, row sub; header without e-mail |
| `src/utils/getting-started.ts` (+ test) | B's `tracksMoney` follows `bankAccounts` (no import and budget steps without it) |
| `src/pages/Dashboard.tsx`, `src/mobile/pages/Overview.tsx` | no "Volné prostředky" without the area; `FirstItemRetry` mounted |
| `src/mobile/pages/Finance.tsx`, `src/mobile/pages/Cashflow.tsx` | no Účty section; area-off empty state |
| `src/utils/form-schemas.ts` (+ test) | `profileNameSchema` = name required, surname optional, no e-mail |
| `src/utils/profile-name.ts` (+ test) | new: `profileDisplayName`, `profileInitials` |
| `src/components/shell/AppSidebar.tsx` | name/initials through the helpers |
| `src/components/settings/ProfileCard.tsx`, `src/mobile/pages/settings/ProfileSection.tsx` | optional surname, no e-mail field |
| `src/hooks/use-auth.tsx` | setup takes `{ name, password, language, currency }`; sends `surname: ''`, `email: ''` |
| `src/utils/recovery-key-check.ts` (+ test) | retype helpers removed; `recoveryKeyGroups` and the file text stay |
| `src/components/auth/RecoveryKeyBox.tsx` | the key as six groups |
| `src/components/settings/ChangePasswordCard.tsx` | key box + checkbox |
| `src/mobile/sheets/ChangePasswordSheet.tsx`, `src/mobile/lib/change-password.ts` (+ test) | checkbox instead of retyping |
| `src/pages/auth-page.tsx` | recovery placeholder; first-run footer; `FirstRunChoice` props |
| `src/utils/first-item.ts`, `src/utils/onboarding-flow.ts`, `src/utils/onboarding-writes.ts` (+ tests) | new pure modules |
| `src/utils/onboarding-steps.ts` (+ test) | deleted (Task 9) |
| `src/lib/first-item-retry.ts` (+ test) | new: hand-over of a first item that failed |
| `src/hooks/use-first-item-writer.ts`, `src/hooks/use-onboarding-writes.ts`, `src/hooks/use-instrument-search.ts` | new hooks |
| `src/components/dashboard/FirstItemRetry.tsx` | new: the item's dialog on the Overview after a failed write |
| `src/components/auth/FirstRunChoice.tsx` | D1 layout |
| `src/components/auth/OnboardingWizard.tsx`, `src/components/auth/OnboardingPreview.tsx` | new order, reducer, writes after the profile exists |
| `src/components/auth/onboarding/FirstItemStep.tsx`, `src/components/auth/onboarding/PrivacyFacts.tsx` | new desktop parts |
| `src/mobile/lib/first-run.ts` (+ test), `src/mobile/hooks/use-first-run.ts`, `src/mobile/pages/FirstRun.tsx` | phone order on the shared reducer |
| `src/mobile/pages/first-run/AreasStep.tsx`, `AccountStep.tsx`, `RecoveryStep.tsx`, `FirstItemStep.tsx` (new) | phone steps |
| `src/mobile/pages/first-run/PrivacyStep.tsx`, `FirstAccountStep.tsx` | deleted |
| `src/i18n/locales/*/{auth,common,settings,mobile}.json` | keys per task |
| `README.md`, `docs/design-system/README.md`, `CHANGELOG.md` | docs (Task 10) |

## Dependencies

- **Package A** (built first) regroups the sidebar. Task 1 edits nav items by `id` (`bankAccounts`, `cashflow`, `spendingPlans`, `cashflowPlanning`), not by group; the expected toggle order in `nav-config.test.ts` is A's order with `'bankAccounts'` first. A's "a group whose every item is hidden is not drawn" then hides Peníze with the area. A renames "Volné peníze" on the phone; Task 2 gates whatever key the stat uses after A. The first-run picture (Task 7) uses A4's area-tint token if A defined one.
- **Package B** owns the checklist. B's plan leaves the seam `tracksMoney(prefs)` in `src/utils/getting-started.ts` (always `true`) and already routes the import and budget steps and the Overview's import, account and budget offers through it; Task 2 replaces its body with `return shown(prefs, 'bankAccounts');` and its test. The statement import that left the wizard (open point 11) is B's first checklist step, opening over the account the wizard created.
- **Package E** rewrites the inside of `AddInvestmentModal`. `FirstItemRetry` (Task 6) opens it with its `initial` prop (`ticker`, `companyName`, `currency`); E must keep that prop. The wizard does not use E's proposed-price command; its price is typed (follow-up: prefill it once E's command is known to work without a database).
- **Package G** lays out the phone's choice screen. D changes the shared `auth:firstRun.*` texts (lead, demo title/text, own text) and adds `firstRun.privacyPhone`, `firstRun.demo.asks.*` for G. Keys the phone's `ChoiceScreen.tsx` still reads (`firstRun.own.peekTitle`, `own.peekText`, `own.points.password|currency|firstAccount`, `demo.peekText`, `demo.points.*`) stay; G deletes them when nothing reads them.
- **Package H** rebuilds the phone Finance tab after D: it keeps D's `showAccounts` gate.
- Leaves to others: nothing in C or F.

---

### Task 1: The `bankAccounts` preference and the area rule

**Files:**
- Modify: `src-tauri/src/models/user.rs` (struct `MenuPreferences`, `all_enabled`, tests)
- Modify: `shared/generated-types.ts` (regenerated), `shared/schema.ts:596-605`
- Create: `src/utils/tracked-areas.ts`, `src/utils/tracked-areas.test.ts`; Delete: `src/mobile/lib/tracked-areas.ts`, `src/mobile/lib/tracked-areas.test.ts`
- Modify: `src/mobile/hooks/use-first-run.ts`, `src/mobile/pages/settings/TrackingSection.tsx`, `src/mobile/pages/Settings.tsx` (imports only)
- Modify: `src/components/common/nav-config.ts`, `src/components/common/nav-config.test.ts`, `src/components/settings/MenuVisibilityCard.tsx`
- Modify: `src/i18n/locales/*/common.json`, `src/i18n/locales/*/settings.json`

**Interfaces:**
- Produces: Rust `MenuPreferences.bank_accounts: bool` (wire `bankAccounts`); TS `MenuPreferences.bankAccounts?: boolean`; `TrackedAreas { accounts; investments; realEstate; liabilities }`, `ALL_AREAS`, `areasFromPreferences(prefs)`, `preferencesWithAreas(current, areas)`, `anyAreaOn(areas)`, `canSwitchArea(areas, area, on)`, `canHidePreference(prefs, key)`; `NavItem.toggleLabelKey?: string`.

- [ ] **Step 1: Rust tests first.** In `src-tauri/src/models/user.rs` `mod tests` add:

```rust
    #[test]
    fn a_stored_profile_without_the_bank_accounts_flag_keeps_accounts_on() {
        let stored = r#"{"loans":true,"insurance":true,"investments":true,"bonds":true,
            "realEstate":true,"crypto":true,"otherAssets":true}"#;
        let prefs: MenuPreferences = serde_json::from_str(stored).expect("parses");
        assert!(prefs.bank_accounts);
        let written = serde_json::to_string(&prefs).expect("serializes");
        assert!(written.contains(r#""bankAccounts":true"#));
    }

    #[test]
    fn bank_accounts_can_be_switched_off() {
        let stored = r#"{"loans":true,"insurance":true,"investments":true,"bonds":true,
            "realEstate":true,"bankAccounts":false}"#;
        let prefs: MenuPreferences = serde_json::from_str(stored).expect("parses");
        assert!(!prefs.bank_accounts);
        assert!(MenuPreferences::all_enabled().bank_accounts);
    }
```

Run: `cd src-tauri && cargo test --lib models::user` → FAIL (no field `bank_accounts`).

- [ ] **Step 2: The field.** After `other_assets`:

```rust
    /// "Účty a cashflow" (spec 2026-12-06 D2): bank accounts, cashflow, spending plans and
    /// cashflow planning. On for every stored profile without the key.
    #[serde(rename = "bankAccounts", default = "default_true")]
    pub bank_accounts: bool,
```

and `bank_accounts: true` in `all_enabled()`. Run the module's tests → PASS. Then `cd src-tauri && cargo test generate_bindings -- --ignored` and check that `shared/generated-types.ts` now reads `…; otherAssets?: boolean; bankAccounts?: boolean }`.

- [ ] **Step 3: Mirror** in `shared/schema.ts` `MenuPreferences`: `/** "Účty a cashflow"; serialized by Rust with \`default = true\`. */ bankAccounts?: boolean;`.

- [ ] **Step 4: Move and extend the areas.** `git mv src/mobile/lib/tracked-areas.ts src/utils/tracked-areas.ts` (same for the test); update the three importers (`use-first-run.ts`, `TrackingSection.tsx`, `Settings.tsx`) to `@/utils/tracked-areas`. Replace the test with:

```ts
import { describe, expect, it } from 'vitest';
import type { MenuPreferences } from '@shared/schema';
import {
  ALL_AREAS,
  anyAreaOn,
  areasFromPreferences,
  canHidePreference,
  canSwitchArea,
  preferencesWithAreas,
} from './tracked-areas';

const allTrue: Required<MenuPreferences> = {
  bankAccounts: true,
  loans: true,
  insurance: true,
  investments: true,
  bonds: true,
  crypto: true,
  otherAssets: true,
  realEstate: true,
};

describe('areasFromPreferences', () => {
  it('has everything on without preferences', () => {
    expect(areasFromPreferences(null)).toEqual(ALL_AREAS);
  });
  it('keeps accounts on for a stored profile without the flag', () => {
    const older: MenuPreferences = { loans: true, insurance: true, investments: true, bonds: true, realEstate: true };
    expect(areasFromPreferences(older).accounts).toBe(true);
  });
  it('reads accounts off from the flag', () => {
    expect(areasFromPreferences({ ...allTrue, bankAccounts: false }).accounts).toBe(false);
  });
  it('keeps investments on while any of its flags is on', () => {
    expect(
      areasFromPreferences({ ...allTrue, investments: false, bonds: false }).investments
    ).toBe(true);
    expect(
      areasFromPreferences({ ...allTrue, investments: false, bonds: false, crypto: false })
        .investments
    ).toBe(false);
  });
  it('keeps liabilities on while loans or insurance is on', () => {
    expect(areasFromPreferences({ ...allTrue, loans: false }).liabilities).toBe(true);
    expect(areasFromPreferences({ ...allTrue, loans: false, insurance: false }).liabilities).toBe(
      false
    );
  });
});

describe('preferencesWithAreas', () => {
  it('writes each area to its flags and keeps otherAssets', () => {
    expect(
      preferencesWithAreas(
        { ...allTrue, otherAssets: false },
        { accounts: false, investments: false, realEstate: true, liabilities: false }
      )
    ).toEqual({ ...allTrue, bankAccounts: false, investments: false, bonds: false, crypto: false,
      loans: false, insurance: false, otherAssets: false });
  });
  it('defaults otherAssets to on without current preferences', () => {
    expect(preferencesWithAreas(null, ALL_AREAS)).toEqual(allTrue);
  });
});

describe('the last area stays on', () => {
  const onlyInvestments = { accounts: false, investments: true, realEstate: false, liabilities: false };
  it('knows when an area is on', () => {
    expect(anyAreaOn(onlyInvestments)).toBe(true);
    expect(anyAreaOn({ ...onlyInvestments, investments: false })).toBe(false);
  });
  it('refuses to switch the last area off, allows everything else', () => {
    expect(canSwitchArea(onlyInvestments, 'investments', false)).toBe(false);
    expect(canSwitchArea(onlyInvestments, 'accounts', true)).toBe(true);
    expect(canSwitchArea(ALL_AREAS, 'accounts', false)).toBe(true);
  });
  it('refuses to hide the last menu flag of the last area', () => {
    const prefs = { ...allTrue, bankAccounts: false, realEstate: false, loans: false,
      insurance: false, bonds: false, crypto: false };
    expect(canHidePreference(prefs, 'investments')).toBe(false);
    expect(canHidePreference(prefs, 'otherAssets')).toBe(true);
    expect(canHidePreference(allTrue, 'bankAccounts')).toBe(true);
  });
});
```

Run: `npx vitest run src/utils/tracked-areas.test.ts` → FAIL.

- [ ] **Step 5: Implement** `src/utils/tracked-areas.ts`:

```ts
import type { MenuPreferences } from '@shared/schema';

/** The four areas a person tracks (spec 2026-12-06 D2); any can be switched off, never all. */
export interface TrackedAreas {
  accounts: boolean;
  investments: boolean;
  realEstate: boolean;
  liabilities: boolean;
}

export const ALL_AREAS: TrackedAreas = {
  accounts: true,
  investments: true,
  realEstate: true,
  liabilities: true,
};

/**
 * The areas from the stored menu preferences. An area is on while any of its flags is on
 * (investments: investments, bonds, crypto; liabilities: loans, insurance); a missing
 * `bankAccounts` or `crypto` is on; no preferences means everything is tracked.
 */
export function areasFromPreferences(prefs: MenuPreferences | null | undefined): TrackedAreas {
  if (!prefs) return { ...ALL_AREAS };
  return {
    accounts: prefs.bankAccounts ?? true,
    investments: prefs.investments || prefs.bonds || (prefs.crypto ?? true),
    realEstate: prefs.realEstate,
    liabilities: prefs.loans || prefs.insurance,
  };
}

/** The menu preferences for the chosen areas; `otherAssets` is not an area and stays as it is. */
export function preferencesWithAreas(
  current: MenuPreferences | null | undefined,
  areas: TrackedAreas
): MenuPreferences {
  return {
    bankAccounts: areas.accounts,
    investments: areas.investments,
    bonds: areas.investments,
    crypto: areas.investments,
    otherAssets: current?.otherAssets ?? true,
    realEstate: areas.realEstate,
    loans: areas.liabilities,
    insurance: areas.liabilities,
  };
}

export function anyAreaOn(areas: TrackedAreas): boolean {
  return areas.accounts || areas.investments || areas.realEstate || areas.liabilities;
}

/** Whether `area` may become `on`: switching off is refused for the last area that is on. */
export function canSwitchArea(areas: TrackedAreas, area: keyof TrackedAreas, on: boolean): boolean {
  return on || anyAreaOn({ ...areas, [area]: false });
}

/** Settings → menu visibility: hiding `key` is refused when it would leave no area on. */
export function canHidePreference(
  prefs: MenuPreferences | null | undefined,
  key: keyof MenuPreferences
): boolean {
  const current = prefs ?? preferencesWithAreas(null, ALL_AREAS);
  return anyAreaOn(areasFromPreferences({ ...current, [key]: false }));
}
```

Run → PASS. Make `use-first-run.ts` compile: its `areas` initial state becomes `{ ...ALL_AREAS }` and `FirstRunAreas` stays `TrackedAreas` (the phone wizard is rebuilt in Task 9).

- [ ] **Step 6: Nav config tests.** In `nav-config.test.ts`:

```ts
describe('the "Účty a cashflow" area', () => {
  const all = NAV_GROUPS.flatMap((g) => g.items);
  it('hides the four money pages together', () => {
    expect(all.filter((i) => i.prefKey === 'bankAccounts').map((i) => i.id).sort()).toEqual(
      ['bankAccounts', 'cashflow', 'cashflowPlanning', 'spendingPlans']
    );
  });
  it('names its toggle after the area, not the first page', () => {
    const toggle = menuToggleItems().find((i) => i.prefKey === 'bankAccounts');
    expect(toggle?.toggleLabelKey).toBe('nav.areaAccounts');
  });
});
```

and prepend `'bankAccounts'` to the expected list of `menuToggleItems` ("one toggle per flag, in sidebar order"). Run `npx vitest run src/components/common/nav-config.test.ts` → FAIL.

- [ ] **Step 7: Nav config.** Add to `NavItem`: `/** Settings → menu visibility label when the flag covers more than this page. */ toggleLabelKey?: string;`. Give the items `bankAccounts`, `cashflow`, `spendingPlans` and `cashflowPlanning` `prefKey: 'bankAccounts'`, and `bankAccounts` also `toggleLabelKey: 'nav.areaAccounts'`. Update the `menuToggleItems` doc comment ("the money pages hide together under 'Účty a cashflow'"). Run → PASS.

- [ ] **Step 8: Menu visibility card.** In `MenuVisibilityCard.tsx`: label `tc(item.toggleLabelKey ?? item.labelKey)`; `disabled={checked && !canHidePreference(user?.menuPreferences, item.prefKey)}` on each `Switch`; `handleToggle` returns early when hiding is refused; under the rows, when any switch is disabled for that reason, a `<p className="m-0 px-[21px] pb-3 text-micro font-500 text-ink-4">{t('menuVisibility.lastArea')}</p>`.

- [ ] **Step 9: Strings.** `common:nav.areaAccounts` — cs "Účty a cashflow", en "Accounts & cashflow". `settings:menuVisibility.lastArea` — cs "Aspoň jedna oblast musí zůstat zapnutá.", en "At least one area has to stay on." All ten locales. Run `npx vitest run src/i18n/`.

- [ ] **Step 10: Gates and commit.**

```bash
git add src-tauri/src/models/user.rs shared/generated-types.ts shared/schema.ts src/utils/tracked-areas.ts src/utils/tracked-areas.test.ts src/mobile/lib/tracked-areas.ts src/mobile/lib/tracked-areas.test.ts src/mobile/hooks/use-first-run.ts src/mobile/pages/settings/TrackingSection.tsx src/mobile/pages/Settings.tsx src/components/common/nav-config.ts src/components/common/nav-config.test.ts src/components/settings/MenuVisibilityCard.tsx src/i18n/locales/*/common.json src/i18n/locales/*/settings.json
git commit -m "feat(menu): Účty a cashflow as a switchable area" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: "Účty a cashflow" switched off, everywhere it shows

**Files:**
- Modify: `src/utils/getting-started.ts`, `src/utils/getting-started.test.ts`
- Modify: `src/pages/Dashboard.tsx`, `src/mobile/pages/Overview.tsx`, `src/mobile/pages/Finance.tsx`, `src/mobile/pages/Cashflow.tsx`
- Modify: `src/mobile/pages/settings/TrackingSection.tsx`, `src/mobile/pages/Settings.tsx`
- Modify: `src/i18n/locales/*/mobile.json`, `src/i18n/locales/*/auth.json`

**Interfaces:**
- Consumes: `areasFromPreferences`, `preferencesWithAreas`, `canSwitchArea` (Task 1); `useSettingsMutations().updateMenuPreferences`.
- Produces: the checklist's step list without import and budget steps when `prefs.bankAccounts === false`.

- [ ] **Step 1: Failing checklist test.** B left the seam `tracksMoney(prefs)` in `src/utils/getting-started.ts` (always `true`, its test "is on for every profile until the bankAccounts preference exists"). Replace that test in `src/utils/getting-started.test.ts` with:

```ts
describe('tracksMoney', () => {
  it('follows the bankAccounts preference, on when it is missing', () => {
    expect(tracksMoney(undefined)).toBe(true);
    expect(tracksMoney(prefs())).toBe(true);
    expect(tracksMoney({ ...prefs(), bankAccounts: false })).toBe(false);
  });
  it('leaves out the import and the budget without "Účty a cashflow"', () => {
    const keys = gettingStartedItems(progress(), { ...prefs(), bankAccounts: false }).map((i) => i.key);
    expect(keys).not.toContain('importStatement');
    expect(keys).not.toContain('setBudget');
    expect(keys).toContain('addInvestment');
  });
});
```

(`prefs()`/`progress()` are B's fixtures in that file; use B's names if they differ.) Run `npx vitest run src/utils/getting-started.test.ts` → FAIL.

- [ ] **Step 2: Gate.** Replace `tracksMoney`'s body with `return shown(prefs, 'bankAccounts');` (the parameter loses its underscore; update its doc comment: "the `bankAccounts` menu preference, on when missing"). B already uses it for the import and budget steps, the Overview's no-history import button and the empty Overview's account and budget buttons. Run → PASS; also `npx vitest run src/mobile/lib/getting-started.test.ts`.

- [ ] **Step 3: Desktop Overview.** In `Dashboard.tsx`: `const areas = areasFromPreferences(user?.menuPreferences);`; `Stats columns={areas.accounts ? 3 : 2}` and the "Volné prostředky" `Stat` only with `areas.accounts`. (The empty branch's account and budget actions already follow `tracksMoney` after B; if any of them does not, gate it on `areas.accounts`.)

- [ ] **Step 4: Phone Overview.** In `Overview.tsx` the `stats` memo leaves out the free-cash item when `!areasFromPreferences(user?.menuPreferences).accounts` (add `user?.menuPreferences` to the deps).

- [ ] **Step 5: Phone Finance.** `const showAccounts = areasFromPreferences(user?.menuPreferences).accounts;`. Without it: no `Hero`, `UncategorizedRow`, `AccountsSection` and no "Účet" item in the `+` menu; `blocked` and `partError` ignore `failed.accounts` (`showAccounts && failed.accounts`); `isEmpty` uses `(!showAccounts || accounts.length === 0)`; the empty state's add-account button only with `showAccounts`; the subtitle's account count only with `showAccounts`.

- [ ] **Step 6: Phone Cashflow.** In `Cashflow.tsx`, after every hook (no early return before them): when `!areas.accounts`, the `Screen` body is only `<AreaOffCashflow />` (no switcher, period bar or menu). New local component:

```tsx
/** "Účty a cashflow" is switched off: say so and offer to switch it back on (spec D2). */
function AreaOffCashflow() {
  const { t } = useTranslation('mobile');
  const { user } = useAuth();
  const { updateMenuPreferences } = useSettingsMutations();
  const turnOn = () =>
    updateMenuPreferences.mutate(
      preferencesWithAreas(user?.menuPreferences, {
        ...areasFromPreferences(user?.menuPreferences),
        accounts: true,
      })
    );
  return (
    <ScaledEmptyState
      icon={<Landmark />}
      title={t('cashflow.areaOff.title')}
      description={t('cashflow.areaOff.description')}
      className="px-5 py-10"
      action={
        <Button
          className="h-auto min-h-12 w-full whitespace-normal rounded-[10px] py-3 text-m-row"
          loading={updateMenuPreferences.isPending}
          disabled={!user || updateMenuPreferences.isPending}
          onClick={turnOn}
        >
          {t('cashflow.areaOff.turnOn')}
        </Button>
      }
    />
  );
}
```

- [ ] **Step 7: Phone tracking settings.** `TrackingSection.tsx`: the accounts `SwitchRow` gets `sub={ta('onboarding.areas.accounts.description')}`, `checked={areas.accounts}`, `onCheckedChange={(on) => setArea('accounts', on)}`; every row is `disabled={busy || (checked && !canSwitchArea(areas, key, false))}`; when one area is left, a `<p className="mx-1 mb-4 mt-0 text-m-sub text-ink-3">{ta('onboarding.areas.atLeastOne')}</p>` under the card. `Settings.tsx` row sub: add `areas.accounts && t('settings.tracking.accounts')` first in `shownAreas`, "Vše" when all four.

- [ ] **Step 8: Strings** (all ten). `mobile:settings.tracking.accounts` — cs "Účty a cashflow", en "Accounts & cashflow". `mobile:cashflow.areaOff.title` — cs "Účty a cashflow jsou vypnuté", en "Accounts & cashflow is off". `mobile:cashflow.areaOff.description` — cs "Zapněte je a uvidíte, kam jdou peníze z vašich účtů.", en "Turn it on to see where the money in your accounts goes." `mobile:cashflow.areaOff.turnOn` — cs "Zapnout účty a cashflow", en "Turn on accounts & cashflow". `auth:onboarding.areas.atLeastOne` — cs "Aspoň jedna oblast musí zůstat zapnutá.", en "At least one area has to stay on." Delete `auth:onboarding.areas.alwaysOn` only if nothing reads it now (the desktop wizard still does until Task 8; then Task 8 deletes it).

- [ ] **Step 9: Gates and commit** (`feat(areas): hide accounts, cashflow and free cash with the area`), paths: the files above.

---

### Task 3: One name

**Files:**
- Modify: `src/utils/form-schemas.ts`, `src/utils/form-schemas.test.ts`, `shared/schema.ts` (`setupSchema`)
- Create: `src/utils/profile-name.ts`, `src/utils/profile-name.test.ts`
- Modify: `src/components/shell/AppSidebar.tsx`, `src/mobile/pages/Settings.tsx`, `src/components/settings/ProfileCard.tsx`, `src/mobile/pages/settings/ProfileSection.tsx`
- Modify: `src/hooks/use-auth.tsx`, `src/components/auth/OnboardingWizard.tsx`, `src/mobile/hooks/use-first-run.ts`, `src/mobile/pages/first-run/AccountStep.tsx`, `src/mobile/pages/first-run/AreasStep.tsx`
- Modify: `src/i18n/locales/*/{auth,settings,common}.json`

**Interfaces:**
- Produces: `profileNameSchema` (`{ name: string; surname?: string }`), `setupSchema` (`{ name; password; confirmPassword }`), `profileDisplayName(p)`, `profileInitials(p)`; `useAuth().setupMutation` variables `{ name: string; password: string; language?: string; currency?: string }`.

- [ ] **Step 1: Tests.** Replace the `profileNameSchema` describe in `form-schemas.test.ts`:

```ts
describe('profileNameSchema', () => {
  it('accepts a name alone', () => {
    expect(profileNameSchema.parse({ name: 'Alex' })).toEqual({ name: 'Alex' });
  });
  it('keeps an optional surname, trimmed', () => {
    expect(profileNameSchema.parse({ name: ' Alex ', surname: ' Novák ' })).toEqual({
      name: 'Alex',
      surname: 'Novák',
    });
  });
  it('refuses a name of blanks with the name-required key', () => {
    expect(issues(profileNameSchema, { name: '  ' })).toEqual([
      { path: ['name'], message: 'validation.nameRequired' },
    ]);
  });
  it('drops an e-mail it is given (the field is gone, the column stays)', () => {
    expect(profileNameSchema.parse({ name: 'Alex', email: 'a@b.cz' })).toEqual({ name: 'Alex' });
  });
});
```

and `src/utils/profile-name.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { profileDisplayName, profileInitials } from './profile-name';

describe('profile name', () => {
  it('shows the name, with the surname when one is stored', () => {
    expect(profileDisplayName({ name: 'Alex', surname: '' })).toBe('Alex');
    expect(profileDisplayName({ name: 'Alex', surname: 'Meyer' })).toBe('Alex Meyer');
    expect(profileDisplayName(null)).toBe('');
  });
  it('takes the initials of what is stored', () => {
    expect(profileInitials({ name: 'alex', surname: '' })).toBe('A');
    expect(profileInitials({ name: 'Alex', surname: 'Meyer' })).toBe('AM');
    expect(profileInitials({ name: 'Šárka', surname: ' ' })).toBe('Š');
  });
});
```

Run both files → FAIL.

- [ ] **Step 2: Implement.** `form-schemas.ts`:

```ts
/** The profile's name (Settings, the declined join path): one name, an optional surname, no e-mail. */
export const profileNameSchema = z.object({
  name: z.string().trim().min(1, 'validation.nameRequired'),
  surname: z.string().trim().optional(),
});
```

`src/utils/profile-name.ts`:

```ts
type Named = { name?: string | null; surname?: string | null } | null | undefined;

const parts = (p: Named) =>
  [p?.name, p?.surname].map((s) => (s ?? '').trim()).filter((s) => s !== '');

/** "Alex", or "Alex Meyer" when a surname is stored (sidebar, phone Settings header). */
export function profileDisplayName(p: Named): string {
  return parts(p).join(' ');
}

/** The avatar's letters: the first of each stored part, upper case. */
export function profileInitials(p: Named): string {
  return parts(p)
    .map((s) => Array.from(s)[0])
    .join('')
    .toUpperCase();
}
```

`shared/schema.ts` `setupSchema`: drop `surname` and `email`, `name: z.string().trim().min(1, 'validation.nameRequired')` (a form schema, not wire: no other rule-2 steps). Run → PASS.

- [ ] **Step 3: Setup without surname and e-mail.** `use-auth.tsx`: `PendingSetup` and the `setupMutation` variables become `{ name: string; password: string; language?: string; currency?: string }`; `confirmSetupMutation` sends `authApi.confirmSetup({ ...pendingSetup, surname: '', email: '' })` (the command still takes both: the columns stay). `OnboardingWizard.tsx` (today's order, rebuilt in Task 8): the account form's default values `{ name: '', password: '', confirmPassword: '' }`, the surname and e-mail fields removed, the name field full width; the join call `setupMutation.mutate({ name: '', password, language, currency })`; the declined name form shows only the name and `saveAreas` sends `{ name: names.name }`. Phone: `use-first-run.ts` `ProfileNameValues = { name: string }`, the join call as above; `AccountStep.tsx` `EMPTY` and fields without surname and e-mail; `AreasStep.tsx` declined fields name only.

- [ ] **Step 4: Readers.** `AppSidebar.tsx:107,203` → `profileInitials(user)`, `profileDisplayName(user)`. `mobile/pages/Settings.tsx:251-252` → the helpers, and the e-mail line under the name (`:276-278`) is removed. `ProfileCard.tsx`: `profileNameSchema` instead of the local schema; the surname field's label `t('profile.surname')` with `tc('labels.optional')` on the right (as the wizard's e-mail had it), the e-mail field removed; submit sends `{ name: data.name, surname: data.surname ?? '' }` plus the country rule as today. `ProfileSection.tsx` the same with its phone fields.

- [ ] **Step 5: Strings.** Delete from all ten, after grep shows no reader: `auth:onboarding.account.surname`, `auth:onboarding.account.email`, `auth:onboarding.account.emailPlaceholder`, `settings:profile.email`, `common:validation.surnameRequired`; `common:labels.email`, `common:validation.invalidEmail` only if nothing else reads them. Change `auth:onboarding.joinAccount.subtitle` — cs "Toto heslo odemyká Moony jen na tomto zařízení a může se lišit od hesla na vašich ostatních zařízeních. Jméno přijde ze synchronizovaného profilu.", en "This password unlocks Moony on this device only and may differ from the password on your other devices. Your name comes from the synced profile."

- [ ] **Step 6: Gates and commit** (`feat(profile): one name; surname optional, no e-mail field`).

---

### Task 4: Recovery key — one shape, one checkbox (D3)

**Files:**
- Modify: `src/utils/recovery-key-check.ts`, `src/utils/recovery-key-check.test.ts`
- Modify: `src/components/auth/RecoveryKeyBox.tsx`, `src/components/auth/OnboardingWizard.tsx` (recovery step), `src/mobile/pages/first-run/RecoveryStep.tsx`
- Modify: `src/mobile/sheets/ChangePasswordSheet.tsx`, `src/mobile/lib/change-password.ts`, `src/mobile/lib/change-password.test.ts`
- Modify: `src/components/settings/ChangePasswordCard.tsx`, `src/pages/auth-page.tsx:455`
- Modify: `src/i18n/locales/*/{auth,settings}.json`

**Interfaces:**
- Produces: `recoveryKeyGroups(key): string[]` (kept), `recoveryKeyFileContents` (kept); `canConfirmChange({ keySaved, confirming })`. Removed: `pickVerificationGroups`, `normalizeGroupInput`, `verifyGroups`.

- [ ] **Step 1: Tests.** In `recovery-key-check.test.ts` delete the describes of the three removed functions and keep/extend the grouping test:

```ts
describe('recoveryKeyGroups', () => {
  it('splits the key into its six groups of four', () => {
    expect(recoveryKeyGroups('abcd-efgh-jklm-npqr-stuv-wxyz')).toEqual([
      'ABCD', 'EFGH', 'JKLM', 'NPQR', 'STUV', 'WXYZ',
    ]);
  });
  it('tolerates spaces and newlines as separators', () => {
    expect(recoveryKeyGroups(' ABCD EFGH\nJKLM-NPQR STUV WXYZ ')).toHaveLength(6);
  });
});
```

`change-password.test.ts`: rename `verified` to `keySaved` in every case ("on once the key is marked as saved, off while the change runs"). Run both → FAIL (`keySaved` unknown).

- [ ] **Step 2: Implement.** Remove the three functions; module comment: "The recovery key in its six groups and the text of its file." `canConfirmChange(input: { keySaved: boolean; confirming: boolean })` returns `input.keySaved && !input.confirming`; its doc says "once the person marked the key as saved". Run → PASS.

- [ ] **Step 3: Key box.** `RecoveryKeyBox.tsx`: the dark box renders `recoveryKeyGroups(recoveryKey)` as six `<span>`s in `grid grid-cols-3 gap-x-4 gap-y-1.5 sm:grid-cols-6` (each `num`, same type as today); `select-all` stays on the container and `aria-label={recoveryKey}` on it, so copying by hand still gives the dashed key.

- [ ] **Step 4: The five places.**
  - Desktop wizard recovery step: the verify block (label, two inputs, status line) goes; in its place `<label className="mt-4 flex cursor-pointer items-start gap-[9px] text-table font-500 text-ink-2"><Checkbox className="mt-0.5" checked={keySaved} onCheckedChange={(v) => setKeySaved(v === true)} data-testid="recovery-key-saved" />{t('recoveryKey.savedElsewhere')}</label>` (as `auth-page.tsx:539-546`); the create button `disabled={!keySaved}`; `backToAccount` also resets `keySaved`.
  - Phone `RecoveryStep.tsx`: the same with the phone's `Checkbox` in a 44 pt row (`flex min-h-11 items-start gap-3 text-m-body text-ink-2`) and `tm('lock.keySaved')` ("…mimo tento telefon", already in every locale); the primary `disabled={!keySaved || confirming}`.
  - Phone `ChangePasswordSheet.tsx`: `groups`/`verifyIndexes` state goes, `const [keySaved, setKeySaved] = useState(false)` reset wherever `setGroups(NOT_TYPED)` was; `KeyStep` gets `keySaved`/`onKeySavedChange` instead of the groups and renders the phone checkbox row with `tm('lock.keySaved')`; the primary `disabled={!canConfirmChange({ keySaved, confirming })}`.
  - Desktop `ChangePasswordCard.tsx`: the dialog shows `RecoveryKeyBox` (Copy and Save) instead of the raw div and the copy button, then the desktop checkbox with `t('auth:recoveryKey.savedElsewhere')`, then `t('password.confirmHint')`; the footer's primary is `t('password.confirmChange')` with `disabled={!keySaved || confirmMutation.isPending}`; `handleCancel` resets `keySaved`.
  - Password recovery (`auth-page.tsx`, phone `Lock.tsx`) already has the checkbox: no change but the desktop placeholder `"XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"` (`auth-page.tsx:455`; the phone already has it).

- [ ] **Step 5: Strings.** Delete from all ten (after grep): `auth:onboarding.recovery.verifyLabel`, `.verifyHint`, `.groupLabel`, `.mismatch`, `.verified`. New `settings:password.confirmChange` — cs "Změnit heslo", en "Change password". Changed `settings:password.confirmHint` — cs "Heslo se změní až po kliknutí na Změnit heslo. Do té doby platí současné heslo i klíč.", en "The password changes only when you click Change password. Until then the current password and key stay valid."

- [ ] **Step 6: Gates and commit** (`feat(recovery-key): one checkbox confirms the key in all five places`).

---

### Task 5: Wizard logic — first item, flow, writes (pure, tested)

**Files:**
- Create: `src/utils/first-item.ts`, `src/utils/first-item.test.ts`
- Create: `src/utils/onboarding-flow.ts`, `src/utils/onboarding-flow.test.ts`
- Create: `src/utils/onboarding-writes.ts`, `src/utils/onboarding-writes.test.ts`

**Interfaces:**
- Consumes: `TrackedAreas`, `ALL_AREAS`, `canSwitchArea`, `preferencesWithAreas` (Task 1); `utcDayStart` (`src/utils/period.ts`); `InsertBankAccount`, `InsertInvestmentTransaction`, `InsertLoan`, `InsertRealEstate`, `MenuPreferences` (`@shared/schema`).
- Produces:
  - `FirstItemKind = 'account' | 'investment' | 'property' | 'loan'`; `FirstItemDraft` (union below); `FirstItemErrors = Partial<Record<string, string>>`; `FirstItemPayload`; `firstItemKinds(areas)`, `emptyFirstItem(kind, currency)`, `validateFirstItem(draft, todayIso)`, `firstItemPayload(draft, today)`, `firstItemPreview(draft)`.
  - `OnboardingPath`, `OnboardingStep = 'areas' | 'firstItem' | 'account' | 'recovery' | 'connect'`, `FirstItemChoice`, `OnboardingState`, `OnboardingEvent`, `onboardingSteps(path)`, `initialOnboardingState(entry?)`, `onboardingReducer(state, event)`, `canGoBack(state)`.
  - `OnboardingWrite`, `OnboardingWriteDeps`, `OnboardingWritesOutcome`, `planOnboardingWrites(input)`, `runOnboardingWrites(writes, deps)`.

- [ ] **Step 1: `first-item.test.ts`.**

```ts
import { describe, expect, it } from 'vitest';
import { utcDayStart } from '@/utils/period';
import { ALL_AREAS } from '@/utils/tracked-areas';
import {
  firstItemKinds,
  firstItemPayload,
  firstItemPreview,
  validateFirstItem,
  type FirstItemDraft,
} from './first-item';

const today = utcDayStart('2026-12-06');
const account: FirstItemDraft = { kind: 'account', name: ' Běžný účet ', balance: '1200.50', currency: 'CZK' };
const stock: FirstItemDraft = {
  kind: 'investment', ticker: 'VWCE.DE', companyName: 'Vanguard FTSE All-World', quantity: '10',
  price: '131.4', currency: 'EUR', date: '2026-11-02',
};
const flat: FirstItemDraft = { kind: 'property', name: 'Byt Vinohrady', value: '6500000', currency: 'CZK' };
const mortgage: FirstItemDraft = { kind: 'loan', name: 'Hypotéka', outstanding: '2400000', payment: '14800', currency: 'CZK' };

describe('firstItemKinds', () => {
  it('offers only kinds of the chosen areas, in a fixed order', () => {
    expect(firstItemKinds(ALL_AREAS)).toEqual(['account', 'investment', 'property', 'loan']);
    expect(firstItemKinds({ ...ALL_AREAS, accounts: false, realEstate: false })).toEqual(['investment', 'loan']);
  });
});

describe('validateFirstItem', () => {
  it('accepts complete drafts', () => {
    for (const draft of [account, stock, flat, mortgage]) expect(validateFirstItem(draft, '2026-12-06')).toEqual({});
  });
  it('accepts an account without a balance', () => {
    expect(validateFirstItem({ ...account, balance: '' }, '2026-12-06')).toEqual({});
  });
  it('names the field and the backend key of what is missing', () => {
    expect(validateFirstItem({ ...account, name: ' ', balance: 'abc' }, '2026-12-06')).toEqual({
      name: 'validation.nameRequired', balance: 'validation.invalidAmount',
    });
    expect(validateFirstItem({ ...stock, ticker: '', quantity: '0', price: '', date: '' }, '2026-12-06')).toEqual({
      ticker: 'validation.tickerRequired', quantity: 'validation.quantityPositive',
      price: 'validation.pricePositive', date: 'validation.dateRequired',
    });
    expect(validateFirstItem({ ...flat, value: '' }, '2026-12-06')).toEqual({ value: 'validation.amountRequired' });
    expect(validateFirstItem({ ...mortgage, outstanding: '-5', payment: 'x' }, '2026-12-06')).toEqual({
      outstanding: 'validation.principalPositive', payment: 'validation.monthlyPaymentPositive',
    });
  });
  it('refuses a purchase date after today', () => {
    expect(validateFirstItem({ ...stock, date: '2026-12-07' }, '2026-12-06')).toEqual({
      date: 'validation.purchaseDateInFuture',
    });
  });
});

describe('firstItemPayload (as the item dialog sends it)', () => {
  it('opens an account with today as the balance day', () => {
    expect(firstItemPayload(account, today)).toEqual({ kind: 'account', data: {
      name: 'Běžný účet', accountType: 'checking', currency: 'CZK', balance: '1200.50', balanceAsOf: today,
    } });
    expect(firstItemPayload({ ...account, balance: '' }, today)).toEqual({ kind: 'account', data: {
      name: 'Běžný účet', accountType: 'checking', currency: 'CZK',
    } });
  });
  it('buys the position on its purchase day', () => {
    expect(firstItemPayload(stock, today)).toEqual({
      kind: 'investment',
      data: { ticker: 'VWCE.DE', companyName: 'Vanguard FTSE All-World' },
      initialTransaction: { type: 'buy', ticker: 'VWCE.DE', companyName: 'Vanguard FTSE All-World',
        quantity: '10', pricePerUnit: '131.4', currency: 'EUR', transactionDate: utcDayStart('2026-11-02') },
    });
  });
  it('names an unnamed instrument by its ticker', () => {
    const payload = firstItemPayload({ ...stock, companyName: ' ' }, today);
    expect(payload.kind === 'investment' && payload.data.companyName).toBe('VWCE.DE');
  });
  it('values a property today, its name standing in for the address', () => {
    expect(firstItemPayload(flat, today)).toEqual({ kind: 'property', data: {
      name: 'Byt Vinohrady', address: 'Byt Vinohrady', type: 'personal', purchasePrice: '0',
      purchasePriceCurrency: 'CZK', purchaseDate: null, marketPrice: '6500000',
      marketPriceCurrency: 'CZK', marketPriceDate: today, monthlyRent: null,
    } });
  });
  it('records the loan outstanding amount as a hand-entered balance of today', () => {
    expect(firstItemPayload(mortgage, today)).toEqual({ kind: 'loan', data: {
      name: 'Hypotéka', principal: '2400000', currency: 'CZK', monthlyPayment: '14800',
      balanceAnchorAmount: '2400000', balanceAnchorDate: today,
    } });
  });
});

describe('firstItemPreview', () => {
  it('puts the value in its area tile, a loan negative', () => {
    expect(firstItemPreview(stock)).toMatchObject({ slot: 'investments', currency: 'EUR' });
    expect(firstItemPreview(stock)?.amount).toBeCloseTo(1314);
    expect(firstItemPreview(mortgage)).toEqual({ slot: 'liabilities', amount: -2400000, currency: 'CZK' });
  });
  it('has nothing to show before a number is typed', () => {
    expect(firstItemPreview({ ...account, balance: '' })).toBeNull();
  });
});
```

Run `npx vitest run src/utils/first-item.test.ts` → FAIL (module missing).

- [ ] **Step 2: `first-item.ts`.**

```ts
/**
 * The wizard's "První krok" (spec 2026-12-06 D2): one first item from the chosen areas, kept as a
 * draft until the profile exists, then written through the create command its own dialog uses.
 * Amounts in a draft are dot-decimal text; the forms normalise what was typed.
 */
import type {
  InsertBankAccount,
  InsertInvestmentTransaction,
  InsertLoan,
  InsertRealEstate,
} from '@shared/schema';
import { utcDayStart } from '@/utils/period';
import type { TrackedAreas } from '@/utils/tracked-areas';

export type FirstItemKind = 'account' | 'investment' | 'property' | 'loan';

export type FirstItemDraft =
  | { kind: 'account'; name: string; balance: string; currency: string }
  | { kind: 'investment'; ticker: string; companyName: string; quantity: string; price: string; currency: string; date: string }
  | { kind: 'property'; name: string; value: string; currency: string }
  | { kind: 'loan'; name: string; outstanding: string; payment: string; currency: string };

/** Field → `common:validation.*` key (the backend's own keys for the same rule). */
export type FirstItemErrors = Partial<Record<string, string>>;

export type FirstItemPayload =
  | { kind: 'account'; data: InsertBankAccount }
  | { kind: 'investment'; data: { ticker: string; companyName: string }; initialTransaction: InsertInvestmentTransaction }
  | { kind: 'property'; data: InsertRealEstate }
  | { kind: 'loan'; data: InsertLoan };

export type PreviewSlot = 'accounts' | 'investments' | 'realEstate' | 'liabilities';

const KIND_OF_AREA: readonly [keyof TrackedAreas, FirstItemKind][] = [
  ['accounts', 'account'],
  ['investments', 'investment'],
  ['realEstate', 'property'],
  ['liabilities', 'loan'],
];

export function firstItemKinds(areas: TrackedAreas): FirstItemKind[] {
  return KIND_OF_AREA.filter(([area]) => areas[area]).map(([, kind]) => kind);
}

export function emptyFirstItem(kind: FirstItemKind, currency: string): FirstItemDraft {
  switch (kind) {
    case 'account':
      return { kind, name: '', balance: '', currency };
    case 'investment':
      return { kind, ticker: '', companyName: '', quantity: '', price: '', currency, date: '' };
    case 'property':
      return { kind, name: '', value: '', currency };
    case 'loan':
      return { kind, name: '', outstanding: '', payment: '', currency };
  }
}

const DECIMAL = /^-?\d+(\.\d+)?$/;
const decimal = (text: string): number | null => (DECIMAL.test(text.trim()) ? Number(text) : null);
const positive = (text: string) => (decimal(text) ?? 0) > 0;

export function validateFirstItem(draft: FirstItemDraft, todayIso: string): FirstItemErrors {
  const errors: FirstItemErrors = {};
  switch (draft.kind) {
    case 'account':
      if (!draft.name.trim()) errors.name = 'validation.nameRequired';
      if (draft.balance.trim() !== '' && decimal(draft.balance) === null)
        errors.balance = 'validation.invalidAmount';
      break;
    case 'investment':
      if (!draft.ticker.trim()) errors.ticker = 'validation.tickerRequired';
      if (!positive(draft.quantity)) errors.quantity = 'validation.quantityPositive';
      if (!positive(draft.price)) errors.price = 'validation.pricePositive';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) errors.date = 'validation.dateRequired';
      else if (draft.date > todayIso) errors.date = 'validation.purchaseDateInFuture';
      break;
    case 'property':
      if (!draft.name.trim()) errors.name = 'validation.propertyNameRequired';
      if (draft.value.trim() === '') errors.value = 'validation.amountRequired';
      else if (!positive(draft.value)) errors.value = 'validation.invalidAmount';
      break;
    case 'loan':
      if (!draft.name.trim()) errors.name = 'validation.loanNameRequired';
      if (!positive(draft.outstanding)) errors.outstanding = 'validation.principalPositive';
      if (draft.payment.trim() !== '' && (decimal(draft.payment) ?? -1) < 0)
        errors.payment = 'validation.monthlyPaymentPositive';
      break;
  }
  return errors;
}

/** The create command's input as the item's own dialog would send it; `today` is UTC midnight (s). */
export function firstItemPayload(draft: FirstItemDraft, today: number): FirstItemPayload {
  switch (draft.kind) {
    case 'account': {
      const balance = draft.balance.trim();
      return {
        kind: 'account',
        data: {
          name: draft.name.trim(),
          accountType: 'checking',
          currency: draft.currency,
          ...(balance !== '' ? { balance, balanceAsOf: today } : {}),
        },
      };
    }
    case 'investment': {
      const ticker = draft.ticker.trim();
      const companyName = draft.companyName.trim() || ticker;
      return {
        kind: 'investment',
        data: { ticker, companyName },
        initialTransaction: {
          type: 'buy',
          ticker,
          companyName,
          quantity: draft.quantity.trim(),
          pricePerUnit: draft.price.trim(),
          currency: draft.currency,
          transactionDate: utcDayStart(draft.date),
        },
      };
    }
    case 'property': {
      const name = draft.name.trim();
      return {
        kind: 'property',
        data: {
          name,
          // The backend requires an address; the one field stands in until the person edits it
          address: name,
          type: 'personal',
          purchasePrice: '0',
          purchasePriceCurrency: draft.currency,
          purchaseDate: null,
          marketPrice: draft.value.trim(),
          marketPriceCurrency: draft.currency,
          marketPriceDate: today,
          monthlyRent: null,
        },
      };
    }
    case 'loan': {
      const outstanding = draft.outstanding.trim();
      const payment = draft.payment.trim();
      return {
        kind: 'loan',
        data: {
          name: draft.name.trim(),
          // The original amount is not asked; the outstanding one is today's hand-entered balance
          principal: outstanding,
          currency: draft.currency,
          ...(payment !== '' ? { monthlyPayment: payment } : {}),
          balanceAnchorAmount: outstanding,
          balanceAnchorDate: today,
        },
      };
    }
  }
}

/** What the wizard's preview shows for a draft: the value in its area tile, or nothing yet. */
export function firstItemPreview(
  draft: FirstItemDraft
): { slot: PreviewSlot; amount: number; currency: string } | null {
  switch (draft.kind) {
    case 'account': {
      const v = decimal(draft.balance);
      return v === null ? null : { slot: 'accounts', amount: v, currency: draft.currency };
    }
    case 'investment': {
      const q = decimal(draft.quantity);
      const p = decimal(draft.price);
      return q === null || p === null ? null : { slot: 'investments', amount: q * p, currency: draft.currency };
    }
    case 'property': {
      const v = decimal(draft.value);
      return v === null ? null : { slot: 'realEstate', amount: v, currency: draft.currency };
    }
    case 'loan': {
      const v = decimal(draft.outstanding);
      return v === null ? null : { slot: 'liabilities', amount: -v, currency: draft.currency };
    }
  }
}
```

Run → PASS (the payload's `toEqual` relies on the absent keys; keep the object shapes as written).

- [ ] **Step 3: `onboarding-flow.test.ts`.**

```ts
import { describe, expect, it } from 'vitest';
import type { FirstItemDraft } from './first-item';
import {
  canGoBack, initialOnboardingState, onboardingReducer, onboardingSteps,
  type OnboardingEvent, type OnboardingState,
} from './onboarding-flow';

const account: FirstItemDraft = { kind: 'account', name: 'Běžný účet', balance: '1200', currency: 'CZK' };
const run = (state: OnboardingState, ...events: OnboardingEvent[]) => events.reduce(onboardingReducer, state);

describe('onboardingSteps', () => {
  it('asks about money first and about security second', () => {
    expect(onboardingSteps('new')).toEqual(['areas', 'firstItem', 'account', 'recovery']);
  });
  it('keeps the join path: device password, key, Připojení', () => {
    expect(onboardingSteps('join')).toEqual(['account', 'recovery', 'connect']);
  });
  it('asks the areas and the first item after a declined join', () => {
    expect(onboardingSteps('declined')).toEqual(['account', 'recovery', 'connect', 'areas', 'firstItem']);
  });
});

describe('a new profile: remember, then write once the profile exists', () => {
  it('remembers the areas and the first item and writes nothing before the profile', () => {
    const s = run(initialOnboardingState(),
      { type: 'toggleArea', area: 'realEstate', on: false }, { type: 'areasDone' },
      { type: 'firstItemChosen', draft: account }, { type: 'keyPrepared' });
    expect(s).toMatchObject({ step: 'recovery', profileExists: false, writes: 'waiting',
      firstItem: { status: 'chosen', draft: account } });
    expect(s.areas.realEstate).toBe(false);
  });
  it('makes the writes due once the profile exists and starts them once', () => {
    const due = run(initialOnboardingState(), { type: 'areasDone' },
      { type: 'firstItemChosen', draft: account }, { type: 'keyPrepared' }, { type: 'profileCreated' });
    expect(due).toMatchObject({ profileExists: true, writes: 'due' });
    const running = onboardingReducer(due, { type: 'writesStarted' });
    expect(running.writes).toBe('running');
    expect(onboardingReducer(running, { type: 'writesStarted' })).toBe(running);
    expect(onboardingReducer(running, { type: 'writesFinished' }).writes).toBe('done');
  });
  it('lets the first step be skipped', () => {
    expect(run(initialOnboardingState(), { type: 'areasDone' }, { type: 'firstItemSkipped' }))
      .toMatchObject({ step: 'account', firstItem: { status: 'skipped' } });
  });
  it('refuses an item whose area is off, and drops a remembered one when its area goes', () => {
    const off = run(initialOnboardingState(), { type: 'toggleArea', area: 'accounts', on: false },
      { type: 'areasDone' }, { type: 'firstItemChosen', draft: account });
    expect(off).toMatchObject({ step: 'firstItem', firstItem: { status: 'open' } });
    const back = run(initialOnboardingState(), { type: 'areasDone' },
      { type: 'firstItemChosen', draft: account }, { type: 'back' }, { type: 'back' },
      { type: 'toggleArea', area: 'accounts', on: false });
    expect(back).toMatchObject({ step: 'areas', firstItem: { status: 'open' } });
  });
  it('never switches the last area off', () => {
    const s = run(initialOnboardingState(),
      { type: 'toggleArea', area: 'accounts', on: false }, { type: 'toggleArea', area: 'investments', on: false },
      { type: 'toggleArea', area: 'realEstate', on: false }, { type: 'toggleArea', area: 'liabilities', on: false });
    expect(s.areas.liabilities).toBe(true);
  });
  it('goes back step by step, and not once the profile exists', () => {
    expect(canGoBack(initialOnboardingState())).toBe(false);
    const atKey = run(initialOnboardingState(), { type: 'areasDone' }, { type: 'firstItemSkipped' }, { type: 'keyPrepared' });
    expect(onboardingReducer(atKey, { type: 'back' }).step).toBe('account');
    const created = onboardingReducer(atKey, { type: 'profileCreated' });
    expect(canGoBack(created)).toBe(false);
    expect(onboardingReducer(created, { type: 'back' })).toBe(created);
  });
});

describe('joining by sync', () => {
  it('runs device password, key and Připojení, with nothing to write', () => {
    const s = run(initialOnboardingState(), { type: 'startJoin' }, { type: 'keyPrepared' }, { type: 'profileCreated' });
    expect(s).toMatchObject({ path: 'join', step: 'connect', profileExists: true, writes: 'waiting' });
    expect(onboardingReducer(s, { type: 'joined' })).toMatchObject({ joined: true, writes: 'done' });
  });
  it('starts on the device password from the choice screen and goes back to the areas', () => {
    expect(onboardingReducer(initialOnboardingState('join'), { type: 'back' }))
      .toMatchObject({ path: 'new', step: 'areas' });
  });
});

describe('a declined join', () => {
  const declined = () => run(initialOnboardingState('join'), { type: 'keyPrepared' },
    { type: 'profileCreated' }, { type: 'joinDeclined' });
  it('asks the areas next, the profile existing', () => {
    expect(declined()).toMatchObject({ path: 'declined', step: 'areas', profileExists: true, writes: 'waiting' });
    expect(canGoBack(declined())).toBe(false);
  });
  it('writes as soon as the first step is decided', () => {
    expect(run(declined(), { type: 'areasDone' }, { type: 'firstItemSkipped' }))
      .toMatchObject({ step: 'firstItem', writes: 'due' });
  });
});
```

Run → FAIL.

- [ ] **Step 4: `onboarding-flow.ts`.**

```ts
/**
 * The first run's flow on both platforms (spec 2026-12-06 D2): Co sledovat → První krok → Jméno a
 * heslo → Klíč. The database exists only once the key is confirmed, so the areas and the first
 * item are remembered and written after `profileCreated` (`writes: 'due'`); a declined join has
 * its profile already and writes as soon as the first step is decided. Pure: the hooks run the
 * commands and dispatch what happened.
 */
import { firstItemKinds, type FirstItemDraft } from '@/utils/first-item';
import { ALL_AREAS, canSwitchArea, type TrackedAreas } from '@/utils/tracked-areas';

export type OnboardingPath = 'new' | 'join' | 'declined';
export type OnboardingStep = 'areas' | 'firstItem' | 'account' | 'recovery' | 'connect';

const STEPS: Record<OnboardingPath, readonly OnboardingStep[]> = {
  new: ['areas', 'firstItem', 'account', 'recovery'],
  join: ['account', 'recovery', 'connect'],
  declined: ['account', 'recovery', 'connect', 'areas', 'firstItem'],
};

export function onboardingSteps(path: OnboardingPath): OnboardingStep[] {
  return [...STEPS[path]];
}

export type FirstItemChoice =
  | { status: 'open' }
  | { status: 'skipped' }
  | { status: 'chosen'; draft: FirstItemDraft };

export interface OnboardingState {
  path: OnboardingPath;
  step: OnboardingStep;
  areas: TrackedAreas;
  firstItem: FirstItemChoice;
  /** `confirm_setup` succeeded: the encrypted database exists. */
  profileExists: boolean;
  /** `waiting` until the profile exists and the first step is decided; `due` → `running` → `done`. */
  writes: 'waiting' | 'due' | 'running' | 'done';
  /** The join brought the synced profile: nothing to write. */
  joined: boolean;
}

export type OnboardingEvent =
  | { type: 'toggleArea'; area: keyof TrackedAreas; on: boolean }
  | { type: 'areasDone' }
  | { type: 'firstItemChosen'; draft: FirstItemDraft }
  | { type: 'firstItemSkipped' }
  | { type: 'startJoin' }
  | { type: 'keyPrepared' }
  | { type: 'back' }
  | { type: 'profileCreated' }
  | { type: 'joined' }
  | { type: 'joinDeclined' }
  | { type: 'writesStarted' }
  | { type: 'writesFinished' };

export function initialOnboardingState(entry: 'new' | 'join' = 'new'): OnboardingState {
  return {
    path: entry,
    step: entry === 'join' ? 'account' : 'areas',
    areas: { ...ALL_AREAS },
    firstItem: { status: 'open' },
    profileExists: false,
    writes: 'waiting',
    joined: false,
  };
}

function fitting(choice: FirstItemChoice, areas: TrackedAreas): FirstItemChoice {
  if (choice.status !== 'chosen') return choice;
  return firstItemKinds(areas).includes(choice.draft.kind) ? choice : { status: 'open' };
}

function decide(state: OnboardingState, firstItem: FirstItemChoice): OnboardingState {
  return state.path === 'declined'
    ? { ...state, firstItem, writes: 'due' }
    : { ...state, firstItem, step: 'account' };
}

function previous(state: OnboardingState): OnboardingState | null {
  if (state.writes !== 'waiting' || state.joined) return null;
  const { path, step, profileExists } = state;
  if (step === 'recovery' && !profileExists) return { ...state, step: 'account' };
  if (path === 'new' && step === 'firstItem') return { ...state, step: 'areas' };
  if (path === 'new' && step === 'account') return { ...state, step: 'firstItem' };
  if (path === 'join' && step === 'account') return { ...state, path: 'new', step: 'areas' };
  if (path === 'declined' && step === 'firstItem') return { ...state, step: 'areas' };
  return null;
}

export function canGoBack(state: OnboardingState): boolean {
  return previous(state) !== null;
}

export function onboardingReducer(state: OnboardingState, event: OnboardingEvent): OnboardingState {
  const open = state.writes === 'waiting';
  switch (event.type) {
    case 'toggleArea': {
      if (state.step !== 'areas' || !open) return state;
      if (!canSwitchArea(state.areas, event.area, event.on)) return state;
      const areas = { ...state.areas, [event.area]: event.on };
      return { ...state, areas, firstItem: fitting(state.firstItem, areas) };
    }
    case 'areasDone':
      return state.step === 'areas' && open ? { ...state, step: 'firstItem' } : state;
    case 'firstItemChosen':
      if (state.step !== 'firstItem' || !open) return state;
      if (!firstItemKinds(state.areas).includes(event.draft.kind)) return state;
      return decide(state, { status: 'chosen', draft: event.draft });
    case 'firstItemSkipped':
      return state.step === 'firstItem' && open ? decide(state, { status: 'skipped' }) : state;
    case 'startJoin':
      return state.path === 'new' && state.step === 'areas' ? { ...state, path: 'join', step: 'account' } : state;
    case 'keyPrepared':
      return state.step === 'account' && !state.profileExists ? { ...state, step: 'recovery' } : state;
    case 'back':
      return previous(state) ?? state;
    case 'profileCreated':
      if (state.step !== 'recovery' || state.profileExists) return state;
      return state.path === 'join'
        ? { ...state, profileExists: true, step: 'connect' }
        : { ...state, profileExists: true, writes: 'due' };
    case 'joined':
      return state.step === 'connect' && state.path === 'join' ? { ...state, joined: true, writes: 'done' } : state;
    case 'joinDeclined':
      return state.step === 'connect' && state.path === 'join' && !state.joined
        ? { ...state, path: 'declined', step: 'areas' }
        : state;
    case 'writesStarted':
      return state.writes === 'due' ? { ...state, writes: 'running' } : state;
    case 'writesFinished':
      return state.writes === 'running' ? { ...state, writes: 'done' } : state;
  }
}
```

Run → PASS.

- [ ] **Step 5: `onboarding-writes.test.ts`.**

```ts
import { describe, expect, it } from 'vitest';
import { utcDayStart } from '@/utils/period';
import { ALL_AREAS, preferencesWithAreas } from '@/utils/tracked-areas';
import { firstItemPayload, type FirstItemDraft } from './first-item';
import { planOnboardingWrites, runOnboardingWrites, type OnboardingWriteDeps } from './onboarding-writes';

const today = utcDayStart('2026-12-06');
const account: FirstItemDraft = { kind: 'account', name: 'Běžný účet', balance: '1200', currency: 'CZK' };
const base = { areas: ALL_AREAS, country: null, firstItem: { status: 'skipped' as const }, today };

describe('planOnboardingWrites', () => {
  it('writes the menu preferences, then the rule pack, then the first item', () => {
    const writes = planOnboardingWrites({ ...base, country: 'cz', firstItem: { status: 'chosen', draft: account } });
    expect(writes).toEqual([
      { kind: 'profile', update: { menuPreferences: preferencesWithAreas(null, ALL_AREAS), country: 'CZ' } },
      { kind: 'rulePack', packId: 'cz' },
      { kind: 'firstItem', draft: account, payload: firstItemPayload(account, today) },
    ]);
  });
  it('writes only the preferences without a country and with the first step skipped', () => {
    expect(planOnboardingWrites(base).map((w) => w.kind)).toEqual(['profile']);
  });
  it('carries the name asked after a declined join, and the switched-off accounts', () => {
    const [profile] = planOnboardingWrites({ ...base, name: 'Alex', areas: { ...ALL_AREAS, accounts: false } });
    expect(profile).toMatchObject({ kind: 'profile', update: { name: 'Alex', menuPreferences: { bankAccounts: false } } });
  });
});

function fakeDeps(fail: Partial<Record<'profile' | 'rulePack' | 'firstItem', boolean>> = {}) {
  const calls: string[] = [];
  const step = (kind: 'profile' | 'rulePack' | 'firstItem') => async () => {
    calls.push(kind);
    if (fail[kind]) throw new Error(`${kind} failed`);
  };
  const deps: OnboardingWriteDeps = { updateProfile: step('profile'), enableRulePack: step('rulePack'), writeFirstItem: step('firstItem') };
  return { calls, deps };
}

describe('runOnboardingWrites', () => {
  const writes = planOnboardingWrites({ ...base, country: 'cz', firstItem: { status: 'chosen', draft: account } });
  it('runs every write in order', async () => {
    const { calls, deps } = fakeDeps();
    expect(await runOnboardingWrites(writes, deps)).toEqual({ failed: [], firstItem: { status: 'written' } });
    expect(calls).toEqual(['profile', 'rulePack', 'firstItem']);
  });
  it('hands back a first item that failed, the profile and its settings staying written', async () => {
    const { calls, deps } = fakeDeps({ firstItem: true });
    const outcome = await runOnboardingWrites(writes, deps);
    expect(calls).toEqual(['profile', 'rulePack', 'firstItem']);
    expect(outcome.failed).toEqual([]);
    expect(outcome.firstItem).toMatchObject({ status: 'failed', draft: account });
  });
  it('goes on after a failed preference write and says which one failed', async () => {
    const { calls, deps } = fakeDeps({ profile: true });
    const outcome = await runOnboardingWrites(writes, deps);
    expect(calls).toEqual(['profile', 'rulePack', 'firstItem']);
    expect(outcome).toEqual({ failed: ['profile'], firstItem: { status: 'written' } });
  });
  it('reports no first item when none was chosen', async () => {
    const { deps } = fakeDeps();
    expect((await runOnboardingWrites(planOnboardingWrites(base), deps)).firstItem).toEqual({ status: 'none' });
  });
});
```

Run → FAIL.

- [ ] **Step 6: `onboarding-writes.ts`.**

```ts
/**
 * What the wizard writes once the profile exists (spec 2026-12-06 D2), in this order: the menu
 * preferences with the country (and the name after a declined join), the country's rule pack,
 * then the first item through the same create command as its dialog. A failed preference write is
 * reported and the run goes on; a failed first item is handed back to be offered again.
 */
import type { MenuPreferences } from '@shared/schema';
import { firstItemPayload, type FirstItemDraft, type FirstItemPayload } from '@/utils/first-item';
import type { FirstItemChoice } from '@/utils/onboarding-flow';
import { preferencesWithAreas, type TrackedAreas } from '@/utils/tracked-areas';

export interface ProfileUpdate {
  menuPreferences: MenuPreferences;
  country?: string;
  name?: string;
}

export type OnboardingWrite =
  | { kind: 'profile'; update: ProfileUpdate }
  | { kind: 'rulePack'; packId: string }
  | { kind: 'firstItem'; draft: FirstItemDraft; payload: FirstItemPayload };

export interface OnboardingWriteDeps {
  updateProfile: (update: ProfileUpdate) => Promise<void>;
  enableRulePack: (packId: string) => Promise<void>;
  writeFirstItem: (payload: FirstItemPayload) => Promise<void>;
}

export interface OnboardingWritesOutcome {
  failed: ('profile' | 'rulePack')[];
  firstItem:
    | { status: 'none' }
    | { status: 'written' }
    | { status: 'failed'; draft: FirstItemDraft; error: unknown };
}

export function planOnboardingWrites(input: {
  areas: TrackedAreas;
  /** Rule-pack id (`cz`), or null for "Jiná / není v seznamu". */
  country: string | null;
  /** Only after a declined join: the name asked on Co sledovat. */
  name?: string;
  firstItem: FirstItemChoice;
  /** UTC midnight of today (unix seconds). */
  today: number;
}): OnboardingWrite[] {
  const writes: OnboardingWrite[] = [
    {
      kind: 'profile',
      update: {
        menuPreferences: preferencesWithAreas(null, input.areas),
        ...(input.country !== null ? { country: input.country.toUpperCase() } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
      },
    },
  ];
  if (input.country !== null) writes.push({ kind: 'rulePack', packId: input.country });
  if (input.firstItem.status === 'chosen') {
    const { draft } = input.firstItem;
    writes.push({ kind: 'firstItem', draft, payload: firstItemPayload(draft, input.today) });
  }
  return writes;
}

export async function runOnboardingWrites(
  writes: OnboardingWrite[],
  deps: OnboardingWriteDeps
): Promise<OnboardingWritesOutcome> {
  const outcome: OnboardingWritesOutcome = { failed: [], firstItem: { status: 'none' } };
  for (const write of writes) {
    try {
      if (write.kind === 'profile') await deps.updateProfile(write.update);
      else if (write.kind === 'rulePack') await deps.enableRulePack(write.packId);
      else {
        await deps.writeFirstItem(write.payload);
        outcome.firstItem = { status: 'written' };
      }
    } catch (error) {
      if (write.kind === 'firstItem') outcome.firstItem = { status: 'failed', draft: write.draft, error };
      else outcome.failed.push(write.kind);
    }
  }
  return outcome;
}
```

Run all three files → PASS.

- [ ] **Step 7: Gates and commit** (`feat(onboarding): first item, flow reducer and writes as pure modules`), paths: the six files.

---

### Task 6: Writing after the profile exists, and a failed first item

**Files:**
- Create: `src/lib/first-item-retry.ts`, `src/lib/first-item-retry.test.ts`
- Create: `src/hooks/use-first-item-writer.ts`, `src/hooks/use-onboarding-writes.ts`, `src/hooks/use-instrument-search.ts`
- Create: `src/components/dashboard/FirstItemRetry.tsx`
- Modify: `src/pages/Dashboard.tsx`, `src/mobile/pages/Overview.tsx`

**Interfaces:**
- Consumes: Task 5's `FirstItemPayload`, `OnboardingWrite`, `runOnboardingWrites`; `bankAccountsApi.create`, `investmentsApi.create`, `realEstateApi.create`, `loansApi.create`, `authApi.updateProfile`, `categorizationApi.getRulePacks/setRulePacksEnabled`, `priceApi.searchStockTickers/refreshStockPrices`; `refreshMoneyFlows`, `useRefreshAfterStockTransaction`, `useLoanRefresh`, `ALL_REAL_ESTATE_VALUATIONS_KEY`, `rememberGreetingName`.
- Produces: `offerFirstItemRetry(draft)`, `peekFirstItemRetry()`, `clearFirstItemRetry()`; `useFirstItemWriter(): (payload) => Promise<void>`; `useOnboardingWrites(): (writes) => Promise<OnboardingWritesOutcome>`; `useInstrumentSearch(query: string): { results: StockSearchResult[]; searching: boolean; failed: boolean; tooShort: boolean }`; `<FirstItemRetry />`.

- [ ] **Step 1: Test** `src/lib/first-item-retry.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { clearFirstItemRetry, offerFirstItemRetry, peekFirstItemRetry } from './first-item-retry';

describe('first item retry', () => {
  it('keeps the failed item until the Overview has taken it', () => {
    const draft = { kind: 'property', name: 'Byt', value: '100', currency: 'CZK' } as const;
    expect(peekFirstItemRetry()).toBeNull();
    offerFirstItemRetry(draft);
    expect(peekFirstItemRetry()).toEqual(draft);
    expect(peekFirstItemRetry()).toEqual(draft);
    clearFirstItemRetry();
    expect(peekFirstItemRetry()).toBeNull();
  });
});
```

Run → FAIL. Implement (module state, in memory only: closing the app forgets it, as the spec's "starts over"):

```ts
import type { FirstItemDraft } from '@/utils/first-item';

/** The wizard's first item whose write failed, for the Overview to open in its dialog (spec D2). */
let pending: FirstItemDraft | null = null;

export function offerFirstItemRetry(draft: FirstItemDraft): void {
  pending = draft;
}
/** Read without taking: a remounted Overview still finds it until `clearFirstItemRetry`. */
export function peekFirstItemRetry(): FirstItemDraft | null {
  return pending;
}
export function clearFirstItemRetry(): void {
  pending = null;
}
```

Run → PASS.

- [ ] **Step 2: `useFirstItemWriter`.** Writes the payload through the item's own create call; only the create can fail the item, the refresh after it is logged (rule 7 kept):

```ts
export function useFirstItemWriter() {
  const queryClient = useQueryClient();
  const refreshStocks = useRefreshAfterStockTransaction();
  const refreshLoans = useLoanRefresh();
  const quietly = async (refresh: () => Promise<unknown>) => {
    try {
      await refresh();
    } catch (error) {
      console.error('Refresh after the first item failed:', error);
    }
  };
  return async (payload: FirstItemPayload): Promise<void> => {
    switch (payload.kind) {
      case 'account':
        await bankAccountsApi.create(payload.data);
        await quietly(() => refreshMoneyFlows(queryClient));
        return;
      case 'investment':
        await investmentsApi.create(payload.data, payload.initialTransaction);
        await quietly(refreshStocks);
        priceApi.refreshStockPrices().then(() => invalidateAfterPriceRefresh(queryClient)).catch(console.error);
        return;
      case 'property':
        await realEstateApi.create(payload.data);
        await quietly(async () => {
          for (const queryKey of [['real-estate'], ALL_REAL_ESTATE_VALUATIONS_KEY, ['portfolio-metrics'], ['cashflow-report']])
            void queryClient.invalidateQueries({ queryKey: [...queryKey] });
          await portfolioApi.recordSnapshot();
          await queryClient.invalidateQueries({ queryKey: ['portfolio-history'] });
        });
        return;
      case 'loan': {
        const loan = await loansApi.create(payload.data);
        await quietly(() => refreshLoans(loan.id));
        return;
      }
    }
  };
}
```

- [ ] **Step 3: `useOnboardingWrites`.** Returns `(writes) => runOnboardingWrites(writes, deps)` with: `updateProfile(update)` → `const profile = await authApi.updateProfile(update); queryClient.setQueryData(['user-profile'], profile); if (update.name) rememberGreetingName(profile.name);` — `enableRulePack(packId)` → today's code from `OnboardingWizard.saveAreas` (read packs, add `global` and `packId`, `setRulePacksEnabled`, invalidate `['rulePacks']`) — `writeFirstItem` = `useFirstItemWriter()`.

- [ ] **Step 4: `useInstrumentSearch(query)`.** The add-investment dialog's rules, for both wizards: `const trimmed = query.trim(); const debounced = useDebouncedValue(trimmed, 400); const tooShort = trimmed.length < 2;` `useQuery({ queryKey: ['stock-ticker-search', debounced], queryFn: () => priceApi.searchStockTickers(debounced), enabled: !tooShort && debounced === trimmed, staleTime: 5 * 60 * 1000 })`; returns `{ results: data ?? [], searching: isFetching || debounced !== trimmed, failed: isError, tooShort }`. The command needs no database (it takes no state and calls Yahoo directly: `src-tauri/src/commands/price_api.rs:190`), so it works on the wizard's first-item step (open point 12: no fallback needed; Task 10 confirms it live).

- [ ] **Step 5: `FirstItemRetry`.** `src/components/dashboard/FirstItemRetry.tsx`: `const [draft, setDraft] = useState(peekFirstItemRetry); useEffect(() => clearFirstItemRetry(), []);` then by `draft?.kind`, with `close = () => setDraft(null)`:
  - `account`: `BankAccountFormDialog open onOpenChange={(o) => !o && close()} onSubmit={(data, zones) => createAccount.mutate({ data: data as InsertBankAccount, zones }, { onSuccess: close })} isLoading={createAccount.isPending}` (`useBankAccountMutations`).
  - `investment`: `AddInvestmentModal open onOpenChange={(o) => !o && close()} initial={{ ticker: draft.ticker, companyName: draft.companyName, currency: draft.currency }}`.
  - `property`: `AddRealEstateModal open onOpenChange={(o) => !o && close()}`.
  - `loan`: `LoanFormDialog open onOpenChange={(o) => !o && close()} onSubmit={(data) => { if ('id' in data) return; createLoan.mutate(data, { onSuccess: close }); }} isLoading={createLoan.isPending}` (`useLoanMutations().createMutation`).
  Mount `<FirstItemRetry />` inside `head` of `Dashboard.tsx` (both branches render it) and once at the top of the phone `Overview.tsx` body. Nothing renders while there is no draft.

- [ ] **Step 6: Gates and commit** (`feat(onboarding): write the remembered choices; offer a failed first item again`).

---

### Task 7: First-run choice (D1, desktop)

**Files:**
- Modify: `src/components/auth/FirstRunChoice.tsx`, `src/pages/auth-page.tsx:260-300`
- Modify: `src/i18n/locales/*/auth.json`

**Interfaces:**
- Produces: `FirstRunChoice({ language, version }: { language: string; version: string | null })`; keys `auth:firstRun.privacy`, `firstRun.privacyPhone` (for G), `firstRun.demo.asks.*` (for G).

- [ ] **Step 1: Layout** (prototype scene 1). Same shell (brand, `h1` `firstRun.title`, lead). Grid `grid-cols-1 gap-4 md:grid-cols-2`, **sample card first**:
  - `h2` `firstRun.demo.title` (or `continueTitle` when a demo is stored), text `firstRun.demo.text` (or the last-opened sentence);
  - the picture, `aria-hidden`, built from tokens: a `rounded-r3 border border-line bg-paper px-3.5 py-3` box with `firstRun.demo.shot.netWorth` (`text-micro text-ink-4`) over `fmt.money(318400, 'EUR', { decimals: 0 })` (`text-[20px] font-650 num text-ink`), on the right `firstRun.demo.shot.growth` with `change: fmt.percent(1.28, 0, { signed: true })` in `text-gain`; an inline `svg viewBox="0 0 300 64" preserveAspectRatio="none" class="h-16 w-full"` with the prototype's path stroked `var(--chart-line)` (2, `vector-effect="non-scaling-stroke"`) and the closed path filled with A4's area-tint token (else `var(--chart-line)` at `opacity=".08"`); four tiles `grid grid-cols-4 gap-1.5` (`rounded-[7px] bg-well px-2 py-1.5`, label `text-micro text-ink-4`, value `text-table font-650 num`): accounts 18 420, investments 96 300, home 345 800, mortgage −142 120 (EUR, `decimals: 0`). Constants `SAMPLE_SHOT` at the top of the file; they add up to the net worth;
  - three `Badge variant="outline"`: `firstRun.demo.asks.cashflow`, `.stocks`, `.future`;
  - the only dark button: `Button` (default variant) `firstRun.demo.open` / `continue` / `opening`, `data-testid="first-run-open-demo"`; the restart link under it as today.
  - Own card second: `h2` `firstRun.own.title`, text `firstRun.own.text`, a `<ol>` of `firstRun.own.steps.areas|firstItem|password|import` (numbered, `text-table text-ink-2`), plus `firstRun.own.points.devices` when `syncFeature`; `Button variant="outline"` `firstRun.own.button` (`data-testid="first-run-own-profile"`). The lock peek and the old point lists go from this component.
  - Under the cards: `<p className="m-0 mt-[22px] flex items-center justify-center gap-1.5 text-caption font-500 text-ink-3"><Lock className="size-[13px]" aria-hidden />{t('firstRun.privacy')}</p>`, then the "already use Moony" line as today.
  - Footer: `version ? t('firstRun.meta', { version }) : null` (no cipher names).
- [ ] **Step 2:** `auth-page.tsx` passes `version` instead of `meta` to `FirstRunChoice` (the lock screen's footer keeps `lock.meta*`).
- [ ] **Step 3: Strings** (all ten). New — `firstRun.privacy`: cs "Data jsou šifrovaná a zůstávají jen v tomto počítači.", en "Your data is encrypted and stays on this computer only."; `firstRun.privacyPhone`: cs "Data jsou šifrovaná a zůstávají jen v tomto telefonu.", en "Your data is encrypted and stays on this phone only."; `firstRun.meta`: cs/en "Moony {{version}}"; `firstRun.demo.asks.cashflow`: "Kam mizí peníze" / "Where the money goes"; `.stocks`: "Jak si vedou akcie" / "How the stocks are doing"; `.future`: "Co bude za dvacet let" / "Where you will be in twenty years"; `firstRun.demo.shot.netWorth`: "Čisté jmění" / "Net worth"; `.growth`: "{{change}} za 4 roky" / "{{change}} in 4 years"; `.accounts`: "Účty" / "Accounts"; `.investments`: "Investice" / "Investments"; `.home`: "Byt" / "Flat"; `.mortgage`: "Hypotéka" / "Mortgage"; `firstRun.own.steps.areas`: "Vyberete, co chcete sledovat: účty, investice, nemovitosti, úvěry" / "Choose what to track: accounts, investments, property, loans"; `.firstItem`: "Zadáte první účet nebo investici a hned uvidíte svůj přehled" / "Add a first account or investment and see your overview at once"; `.password`: "Nastavíte heslo a uložíte si klíč pro obnovu" / "Set a password and save your recovery key"; `.import`: "Výpis z banky nebo od brokera naimportujete hned potom" / "Import a bank or broker statement right after". Changed — `firstRun.lead`: cs "Nejdřív se můžete porozhlédnout v hotovém ukázkovém profilu, nebo si rovnou založit vlastní. Z ukázky k vlastnímu profilu přejdete kdykoli.", en "You can look around a ready-made sample profile first, or create your own right away. You can move from the sample to your own profile at any time."; `firstRun.demo.title`: "Prohlédnout si ukázku" / "Explore the sample"; `firstRun.demo.text`: cs "Smyšlený Alex Meyer se čtyřmi roky historie. Bez hesla, bez nastavování, všechno můžete měnit.", en "Alex Meyer, made up, with four years of history. No password, no setup, and you can change anything."; `firstRun.own.text`: cs "Vaše finance, uložené jen v tomto počítači. Průvodce zabere asi tři minuty.", en "Your finances, stored on this computer only. The guide takes about three minutes." Keys the phone `ChoiceScreen` still reads stay (Dependencies, G).
- [ ] **Step 4: Gates and commit** (`feat(first-run): the sample first, with a picture and one privacy sentence`).

---

### Task 8: Desktop wizard in the new order

**Files:**
- Modify: `src/components/auth/OnboardingWizard.tsx`, `src/components/auth/OnboardingPreview.tsx`
- Create: `src/components/auth/onboarding/FirstItemStep.tsx`, `src/components/auth/onboarding/PrivacyFacts.tsx`
- Modify: `src/i18n/locales/*/auth.json`

**Interfaces:**
- Consumes: Tasks 1, 3–6 (`onboardingReducer`, `initialOnboardingState`, `onboardingSteps`, `canGoBack`, `firstItemKinds`, `emptyFirstItem`, `validateFirstItem`, `firstItemPreview`, `planOnboardingWrites`, `useOnboardingWrites`, `offerFirstItemRetry`, `useInstrumentSearch`, `canSwitchArea`).
- Produces: `FirstItemStep(props: { kinds: FirstItemKind[]; draft: FirstItemDraft; errors: FirstItemErrors; onDraftChange: (d: FirstItemDraft) => void; onContinue: () => void; onSkip: () => void; onBack: () => void })`; `PrivacyFacts({ phone?: boolean })`; `OnboardingPreview({ areas: TrackedAreas; name?: string; item?: { slot: PreviewSlot; text: string }; caption: string })`.

- [ ] **Step 1: State.** Replace `step`/`path`/`areas` state with `const [state, dispatch] = useReducer(onboardingReducer, entryPath, initialOnboardingState);`. Keep `currency`, `country`, the `setupForm`, `joinPassword`, `confirmedName`; add `const [itemDraft, setItemDraft] = useState<FirstItemDraft>(() => emptyFirstItem(firstItemKinds(state.areas)[0], currency))`, `itemErrors`, `declinedName` (string), `keySaved`. Effects: `recoveryKey && state.step === 'account'` → `dispatch({ type: 'keyPrepared' })`; when the kinds change and `itemDraft.kind` is no longer offered → `setItemDraft(emptyFirstItem(kinds[0], currency))`. The stepper: `onboardingSteps(state.path)` with labels `areas` → `onboarding.steps.areas`, `firstItem` → `onboarding.steps.firstItem`, `account` → `state.path === 'join' ? 'onboarding.steps.devicePassword' : 'onboarding.steps.account'`, `recovery`, `connect`.

- [ ] **Step 2: Co sledovat** (`state.step === 'areas'`): `StepHead` `onboarding.areas.title` / `onboarding.areas.subtitle`; on the declined path the one name field first (`onboarding.areas.nameLead`, label `onboarding.account.name`, `autoComplete="given-name"`); four `AreaCard`s (accounts now switchable; `locked` prop removed) with `onChange={(on) => dispatch({ type: 'toggleArea', area, on })}` and `disabled={checked && !canSwitchArea(state.areas, area, false)}`; when one area is left, `onboarding.areas.atLeastOne` (`text-micro text-ink-4`); then the currency and country row moved from today's welcome step (same `CurrencyCombobox`, `Select`, keys `onboarding.welcome.currency|currencyHint|country|countryHint|countryNone`), the rules note (`rulesTitle`/`rulesNote` or `hint`) as today. Nav: the external `back` control on the new path (as today's welcome step), nothing on the declined path; "Pokračovat" → `areasDone` (declined: only with a non-blank name, else the field shows `validation.nameRequired`). Under it, on the new path only, today's `RestoreBackup` block with "Připojit k synchronizaci" → `dispatch({ type: 'startJoin' })` and "Obnovit ze zálohy".

- [ ] **Step 3: První krok** (`FirstItemStep`): `StepHead` `onboarding.firstItem.title` / `onboarding.firstItem.lead`; with more than one kind a `Segmented size="lg"` of `onboarding.firstItem.kinds.<kind>`; the form by kind (`Input`, `InputWrap unit={currency}`, `CurrencyCombobox showName={false}`, `maxLength={100}` on names):
  - account: name (`firstItem.account.name`, placeholder `firstItem.account.namePlaceholder`), balance `type="number"` + currency in `grid-cols-[1fr_138px]`, hint `firstItem.account.balanceHint`;
  - investment: `firstItem.investment.instrument` input feeding `useInstrumentSearch`; results under it in a `rounded-r3 border border-line bg-paper` list (button rows: `shortname` `text-table font-600`, `symbol · exchangeName(exchange)` `text-micro text-ink-4`; states `firstItem.investment.searching`, `.noResults`, `.searchFailed`); choosing sets `ticker`, `companyName` and `currency: resolveTickerCurrency(exchange).currency`; a typed value without a choice is used as the ticker (offline still works); then quantity, purchase date (`type="date"`, `max={todayIsoUtc()}`, empty by default), price per unit + currency; hint `firstItem.investment.hint`;
  - property: name (`firstItem.property.name`, placeholder `.namePlaceholder`), value + currency, hint `firstItem.property.hint`;
  - loan: name (`firstItem.loan.name`, placeholder `.namePlaceholder`), outstanding + currency, monthly payment, hint `firstItem.loan.hint`.
  Each field shows `tc(itemErrors[field])` under it. "Pokračovat" → `const errors = validateFirstItem(itemDraft, todayIsoUtc()); setItemErrors(errors); if (Object.keys(errors).length === 0) dispatch({ type: 'firstItemChosen', draft: itemDraft });`. "Zatím přeskočit →" (`firstItem.skip`, the text-link style of today's skip) → `firstItemSkipped`. "Zpět" → `back`.

- [ ] **Step 4: Jméno a heslo** (new path): today's account form with the name only (label `onboarding.account.name`, placeholder `onboarding.account.namePlaceholder`), password and confirmation, the strength hint; `StepHead` `onboarding.account.title` / `onboarding.account.subtitle`; under the fields `<PrivacyFacts />`: three `Check` lines (`text-caption text-ink-2`, `text-gain` icons) `onboarding.account.facts.local`, `.marketData`, `.noAccount`, the last with a `Collapsible` trigger `onboarding.account.facts.details` that opens today's three detailed points (`onboarding.welcome.points.*`, `localOnly.textSync` with sync), which keep the cipher names in the app. Back → `back`; submit → `setupMutation.mutate({ name: data.name, password: data.password, language, currency })`. The join path keeps `DevicePasswordForm`; its back → `back` (leaves the join path).

- [ ] **Step 5: Klíč.** Task 4's checkbox step; button `onboarding.recovery.create`; `createProfile` = today's `createAccountNow` ending with `dispatch({ type: 'profileCreated' })`. While `confirmSetupMutation.isPending` or `state.writes` is `due`/`running`, the nav shows `onboarding.recovery.creating` with the spinner. Back (only while `canGoBack(state)`) → today's `backToAccount` + `dispatch({ type: 'back' })`.

- [ ] **Step 6: The writes.** One effect, guarded against a second run by a ref:

```ts
const runWrites = useOnboardingWrites();
const writesStarted = useRef(false);
useEffect(() => {
  if (state.writes !== 'due' || writesStarted.current) return;
  writesStarted.current = true;
  dispatch({ type: 'writesStarted' });
  void (async () => {
    const outcome = await runWrites(
      planOnboardingWrites({
        areas: state.areas,
        country: country === NONE ? null : country,
        ...(state.path === 'declined' ? { name: declinedName.trim() } : {}),
        firstItem: state.firstItem,
        today: utcDayStart(todayIsoUtc()),
      })
    );
    dispatch({ type: 'writesFinished' });
    if (outcome.failed.length > 0) toast.error(t('onboarding.writes.partFailed'));
    if (outcome.firstItem.status === 'failed') {
      offerFirstItemRetry(outcome.firstItem.draft);
      toast.error(t('onboarding.firstItem.failed'), {
        description: translateApiError(outcome.firstItem.error as Error, tc),
      });
    }
    await finish();
  })();
}, [state.writes]); // eslint-disable-line react-hooks/exhaustive-deps -- runs once per due phase
```

`finish()` stays (completion flag, `moony-first-run`, `onFinished`). Připojení: `ConnectStep` while `state.step === 'connect' && unlocked`; `onJoined` → today's `joinedSync` (it calls `finish`) after `dispatch({ type: 'joined' })`; `onDecline` → drop the join password + `dispatch({ type: 'joinDeclined' })`. Remove `saveAreas`, `createFirstAccount`, `StatementImportDialog` and `useBankAccountMutations` from the wizard (open point 11).

- [ ] **Step 7: Preview.** `OnboardingPreview` takes `areas: TrackedAreas` (the Peníze group only with `areas.accounts`), and `item?: { slot; text }` instead of `netWorth`: the hero number is `item.text` when set, and the tile of `item.slot` shows it; the accounts tile only with `areas.accounts`. The wizard passes `item` from `firstItemPreview(itemDraft)` while on První krok, else from the chosen draft (`fmt.money(amount, currency, { decimals: 0 })`), the greeting from the name field (or `confirmedName`), and `caption` = `onboarding.preview.captionAccount` once an item value exists, else `onboarding.preview.caption`. Keep its existing `nav.*` keys (as A left them).

- [ ] **Step 8: Strings** (all ten). New `auth:` — `onboarding.steps.firstItem` "První krok" / "First step"; `onboarding.steps.devicePassword` "Heslo" / "Password"; `onboarding.account.namePlaceholder` "Jméno" / "Your name"; `onboarding.account.facts.local` "Data jsou zašifrovaná a uložená jen v tomto počítači." / "Your data is encrypted and stored on this computer only."; `.localPhone` "Data jsou zašifrovaná a uložená jen v tomto telefonu." / "Your data is encrypted and stored on this phone only."; `.marketData` "Ven jdou jen dotazy na kurzy akcií a měn, které sledujete." / "Only requests for the prices of the stocks and currencies you track go out."; `.noAccount` "Žádný účet u nás, žádné sledování." / "No account with us, no tracking."; `.details` "Podrobnosti" / "Details"; `onboarding.firstItem.title` "Začněte jednou věcí" / "Start with one thing"; `.lead` "Jedna položka stačí, aby přehled vpravo ožil. Zbytek přidáte v aplikaci." / "One item is enough to bring the overview on the right to life. You add the rest in the app."; `.leadPhone` "Jedna položka stačí, aby přehled ožil. Zbytek přidáte v aplikaci." / "One item is enough to bring the overview to life. You add the rest in the app."; `.kinds.account` "Bankovní účet" / "Bank account"; `.kinds.investment` "Investice" / "Investment"; `.kinds.property` "Nemovitost" / "Property"; `.kinds.loan` "Úvěr" / "Loan"; `.account.name` "Název účtu" / "Account name"; `.account.namePlaceholder` "např. Běžný účet" / "e.g. Checking account"; `.account.balance` "Aktuální zůstatek" / "Current balance"; `.account.balanceHint` "Výpis naimportujete hned po dokončení průvodce." / "You import a statement right after the guide."; `.currency` "Měna" / "Currency"; `.investment.instrument` "Název nebo ticker" / "Name or ticker"; `.investment.searching` "Hledám…" / "Searching…"; `.investment.noResults` "Nic jsme nenašli. Ticker můžete napsat sami." / "Nothing found. You can type the ticker yourself."; `.investment.searchFailed` "Hledání teď nefunguje. Ticker můžete napsat sami." / "Search is not working right now. You can type the ticker yourself."; `.investment.quantity` "Počet kusů" / "Quantity"; `.investment.date` "Datum nákupu" / "Purchase date"; `.investment.price` "Cena za kus" / "Price per unit"; `.investment.hint` "Další nákupy a prodeje přidáte potom, nebo je nahrajete výpisem od brokera." / "Add further buys and sells later, or import them from a broker statement."; `.property.name` "Název" / "Name"; `.property.namePlaceholder` "např. Byt Vinohrady" / "e.g. City flat"; `.property.value` "Odhadní hodnota" / "Estimated value"; `.property.hint` "Adresu, kupní cenu, nájem a dokumenty doplníte později." / "Add the address, purchase price, rent and documents later."; `.loan.name` "Název" / "Name"; `.loan.namePlaceholder` "např. Hypotéka" / "e.g. Mortgage"; `.loan.outstanding` "Zbývá splatit" / "Still to repay"; `.loan.payment` "Měsíční splátka" / "Monthly payment"; `.loan.hint` "Úrok a další podrobnosti doplníte později." / "Add the interest rate and other details later."; `.skip` "Zatím přeskočit" / "Skip for now"; `.failed` "Profil je založený, položku se ale nepodařilo uložit. Zkuste ji uložit znovu." / "Your profile is ready, but the item could not be saved. Try saving it again."; `onboarding.writes.partFailed` "Profil je založený, část nastavení se ale nepodařilo uložit. Zkontrolujte ji v Nastavení." / "Your profile is ready, but some settings could not be saved. Check them in Settings." Changed — `onboarding.steps.account` "Jméno a heslo" / "Name and password"; `onboarding.areas.subtitle` "Vyberte cokoli, třeba jen investice. Podle toho se poskládá menu i přehled. Změnit to můžete kdykoli." / "Pick anything, even just investments. The menu and the overview follow your choice. You can change it any time."; `onboarding.account.title` "Jméno a heslo" / "Name and password"; `onboarding.account.subtitle` "Heslo zamyká vaše data v tomto počítači. Moony ho nezná a neumí ho obnovit; k tomu slouží klíč z dalšího kroku." / "The password locks your data on this computer. Moony does not know it and cannot recover it; the key from the next step does that."; new `.subtitlePhone` with "…v tomto telefonu…" / "…on this phone…"; `onboarding.account.name` "Jak vám máme říkat" / "What should we call you"; `onboarding.recovery.create` "Vytvořit profil" / "Create profile"; `onboarding.preview.fills` "zaplní se první položkou" / "fills in with your first item"; `onboarding.preview.afterAccount` "zapíše se se založením profilu" / "saved when the profile is created"; `onboarding.preview.captionAccount` "Přehled s vaší první položkou" / "The overview with your first item". Deleted (after grep; the phone still reads some until Task 9, which deletes those): `onboarding.welcome.title`, `.subtitle`, `onboarding.areas.alwaysOn`.

- [ ] **Step 9: Gates and commit** (`feat(onboarding): desktop wizard asks about money first`).

---

### Task 9: Phone wizard in the new order

**Files:**
- Modify: `src/mobile/lib/first-run.ts`, `src/mobile/lib/first-run.test.ts`, `src/mobile/hooks/use-first-run.ts`, `src/mobile/pages/FirstRun.tsx`
- Modify: `src/mobile/pages/first-run/AreasStep.tsx`, `AccountStep.tsx`, `RecoveryStep.tsx`; Create: `src/mobile/pages/first-run/FirstItemStep.tsx`; Delete: `PrivacyStep.tsx`, `FirstAccountStep.tsx`
- Delete: `src/utils/onboarding-steps.ts`, `src/utils/onboarding-steps.test.ts`
- Modify: `src/i18n/locales/*/{auth,mobile}.json`

**Interfaces:**
- Consumes: everything Task 8 consumes; `PrivacyFacts` is desktop-only, the phone draws its own lines.
- Produces: `FirstRunStep = OnboardingStep | 'biometrics' | 'backup'`; `firstRunSteps({ biometryAvailable, canBackup?, syncFeature?, path? }): FirstRunStep[]`; `nextTailStep(steps, current: FirstRunStep | null): 'biometrics' | 'backup' | null`; `stepIndex(steps, current)`.

- [ ] **Step 1: Tests** — replace `first-run.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { firstRunSteps, nextTailStep, stepIndex } from './first-run';

const all = { biometryAvailable: true, canBackup: true };

describe('firstRunSteps', () => {
  it('runs the desktop order, then biometrics and the backup', () => {
    expect(firstRunSteps(all)).toEqual(['areas', 'firstItem', 'account', 'recovery', 'biometrics', 'backup']);
  });
  it('ends a join after biometrics', () => {
    expect(firstRunSteps({ ...all, path: 'join' })).toEqual(['account', 'recovery', 'connect', 'biometrics']);
  });
  it('asks the areas and the first item after a declined join', () => {
    expect(firstRunSteps({ ...all, path: 'declined' })).toEqual(
      ['account', 'recovery', 'connect', 'areas', 'firstItem', 'biometrics', 'backup']);
  });
  it('leaves out biometrics without biometry, and the backup where none can be made without sync', () => {
    expect(firstRunSteps({ biometryAvailable: false, canBackup: false })).toEqual(['areas', 'firstItem', 'account', 'recovery']);
    expect(firstRunSteps({ biometryAvailable: false, canBackup: false, syncFeature: true })).toContain('backup');
  });
});

describe('nextTailStep', () => {
  const steps = firstRunSteps(all);
  it('starts the tail after the core run and walks it', () => {
    expect(nextTailStep(steps, null)).toBe('biometrics');
    expect(nextTailStep(steps, 'biometrics')).toBe('backup');
    expect(nextTailStep(steps, 'backup')).toBeNull();
  });
  it('moves on from a step the list no longer has', () => {
    expect(nextTailStep(firstRunSteps({ ...all, biometryAvailable: false }), 'biometrics')).toBe('backup');
  });
});

describe('stepIndex', () => {
  it('counts the shown list', () => {
    expect(stepIndex(firstRunSteps(all), 'account')).toEqual({ index: 3, total: 6 });
  });
});
```

Run `npx vitest run src/mobile/lib/first-run.test.ts` → FAIL.

- [ ] **Step 2: `first-run.ts`.**

```ts
/**
 * The phone's first run (spec 2026-12-06 D2, open point 8): the desktop's order from
 * `onboardingSteps` in one column, then the phone's own Biometrie and Záloha. Pure.
 */
import { onboardingSteps, type OnboardingPath, type OnboardingStep } from '@/utils/onboarding-flow';

export type TailStep = 'biometrics' | 'backup';
export type FirstRunStep = OnboardingStep | TailStep;
export type FirstRunExit = 'overview' | 'sync';

const TAIL: readonly TailStep[] = ['biometrics', 'backup'];

export function firstRunSteps(input: {
  biometryAvailable: boolean;
  canBackup?: boolean;
  syncFeature?: boolean;
  path?: OnboardingPath;
}): FirstRunStep[] {
  const path = input.path ?? 'new';
  const tail: TailStep[] = [];
  if (input.biometryAvailable) tail.push('biometrics');
  if (path !== 'join' && (input.canBackup !== false || input.syncFeature === true)) tail.push('backup');
  return [...onboardingSteps(path), ...tail];
}

/** The phone's own step after `current` (`null`: the core run just ended), or `null` at the end. */
export function nextTailStep(steps: readonly FirstRunStep[], current: FirstRunStep | null): TailStep | null {
  const after = current !== null && TAIL.includes(current as TailStep) ? TAIL.indexOf(current as TailStep) : -1;
  return TAIL.find((step, i) => i > after && steps.includes(step)) ?? null;
}

/** "3 / 6": the place of `current` in the shown list. */
export function stepIndex(steps: readonly FirstRunStep[], current: FirstRunStep): { index: number; total: number } {
  const i = steps.indexOf(current);
  return { index: (i === -1 ? steps.length - 1 : i) + 1, total: steps.length };
}
```

Run → PASS. Delete `src/utils/onboarding-steps.ts` and its test (nothing imports them after this task; `OnboardingPath` comes from `onboarding-flow`).

- [ ] **Step 3: `use-first-run.ts`.** The same reducer as Task 8 (`useReducer(onboardingReducer, entryPath ?? 'new', initialOnboardingState)`), plus `const [tail, setTail] = useState<TailStep | null>(null)`; `step = tail ?? state.step`; `steps = firstRunSteps({ biometryAvailable, canBackup, syncFeature, path: state.path })`. Keep `currency`, `country`, `countryName`, `joinPassword`, `accountDraft`, `finish`. Expose: `state`, `step`, `steps`, `dispatch`, `itemDraft`/`setItemDraft`, `declinedName`/`setDeclinedName`, `submitAccount(values)` (`setupMutation.mutate({ name, password, language, currency })`), `submitJoinPassword`, `backToAccount`, `createDatabase` (ends with `dispatch({ type: 'profileCreated' })`), `goBack` (key step: `backToAccount`; join account: drop the password; then `dispatch({ type: 'back' })`), `joined` (`dispatch({ type: 'joined' })`, greeting, toast, then `setTail(nextTailStep(steps, null))` or `finish()`), `declineJoin`, `goNext` (tail steps: `nextTailStep(steps, step)` or `finish()`), `pending`. The writes effect is Task 8 Step 6's, ending with `const next = nextTailStep(steps, null); if (next) setTail(next); else void finish();` instead of `finish()`. Remove `saveAreas`, `createFirstAccount`, `skipFirstAccount`, `STEPS_THAT_JUST_CONTINUE`.

- [ ] **Step 4: Steps.**
  - `AreasStep.tsx` (Co sledovat): `StepHead` `t('onboarding.areas.title')` / `tm('firstRun.areasLead')`; on the declined path the one name field (`field48`, `onboarding.areas.nameLead`); the four `SwitchRow`s in `rowCard` (accounts switchable; `disabled={checked && !canSwitchArea(areas, key, false)}`; `onCheckedChange` → `dispatch({ type: 'toggleArea', … })`), `onboarding.areas.atLeastOne` when one is left; the currency and country `KeyValueRow`s with their hints and picker sheets (moved from `PrivacyStep`); the rules caption; primary "Pokračovat" → `areasDone` (declined: name required); on the new path only, the join and restore links with `RestoreBackupSheet` (moved from `PrivacyStep`); the `back` control of `FirstRun.tsx` shows on this step (`step === 'areas'` and path `new`).
  - `FirstItemStep.tsx` (new, phone layout): `StepHead` `onboarding.firstItem.title` / `onboarding.firstItem.leadPhone`; `Segment` of the kinds (more than one); fields as `field48` inputs, `AmountField` (unit = currency, `±` only for the account balance), the currency as a `KeyValueRow` with `CurrencyPickerSheet`, the purchase date as `DateField` (`max` today, `emptyText` blank); the instrument field is `field48` with `inputMode="search"` and the `useInstrumentSearch` results as 48 pt rows in `rowCard` (name `text-m-row text-ink`, `symbol · exchange` `text-m-sub text-ink-3`) and the same three states; amounts kept as typed and turned into the draft with `parseAmountInput(text) ?? text` (an unreadable text then fails validation); errors under fields after the first try (as `FirstAccountStep` did); primary "Pokračovat" (validate, `firstItemChosen`), text links "Zatím přeskočit" (`firstItemSkipped`) and "Zpět" (`back`).
  - `AccountStep.tsx` (Jméno a heslo): `StepHead` `onboarding.account.title` / `onboarding.account.subtitlePhone`; the name field (label `onboarding.account.name`, placeholder `onboarding.account.namePlaceholder`), password, confirmation, the strength line; three lines in a `rounded-r3 bg-well px-4 py-3.5 text-m-sub` block: `onboarding.account.facts.localPhone`, `.marketData`, `.noAccount`, then a `Collapsible` "Podrobnosti" (`facts.details`) with the phone's `mobile:firstRun.points.*` (via `phoneCopyKey`, the sync variant with the flag); primary "Pokračovat", "Zpět".
  - `RecoveryStep.tsx`: Task 4's checkbox; button `onboarding.recovery.create`; the creating line also while `state.writes` is `due` or `running`.
  - `FirstRun.tsx`: step names `areas` → `onboarding.steps.areas`, `firstItem` → `onboarding.steps.firstItem`, `account` → path `join` ? `onboarding.steps.devicePassword` : `onboarding.steps.account`, the rest as today; renders `AreasStep`, `FirstItemStep`, `AccountStep`, `RecoveryStep`, `ConnectStep`, `BiometricsStep`, `BackupStep` by `flow.step`; the scroll-to-top effect keys on `flow.step`.

- [ ] **Step 5: Strings.** Delete from all ten after grep: `auth:onboarding.steps.welcome`, `auth:onboarding.steps.firstAccount`, `auth:onboarding.welcome.title`, `.subtitle` (if Task 8 left them), `auth:onboarding.areas.alwaysOn` (if left), `auth:onboarding.firstAccount.*` (whole object), `mobile:firstRun.privacyLead`, `mobile:firstRun.firstAccountLead`. Keep `auth:onboarding.welcome.points.*`, `currency*`, `country*`, `restore*`, `otherDeviceLead`, `joinSync` and `mobile:firstRun.points.*`.

- [ ] **Step 6: Gates and commit** (`feat(mobile): phone first run asks about money first`).

---

### Task 10: Live check and docs

**Files:**
- Modify: `README.md` ("First run and updates"), `docs/design-system/README.md` (§7 Onboarding row, §13 "Lock and first run" and the change-password sheet row), `CHANGELOG.md` (`[Unreleased]`)

- [ ] **Step 1: Full Rust suite** in the background: `cd src-tauri && cargo test` (about 30 minutes, not piped through `head`); it must pass.

- [ ] **Step 2: Desktop, fresh profile** (the worktree's demo-run recipe on its own port, an empty data folder; light, then dark; English, Czech, German, Japanese per `docs/standards/testing.md`):
  1. First run: the sample card is left with the picture, three chips and the only dark button "Otevřít ukázku"; the own-profile card is right with four numbered lines and a light button; under them "Data jsou šifrovaná a zůstávají jen v tomto počítači."; the footer says "Moony <version>" and no cipher names. The picture follows the theme.
  2. "Založit profil": stepper Co sledovat · První krok · Jméno a heslo · Klíč. Switch off Účty a cashflow, Nemovitosti and Závazky: the last switch (Investice) cannot be switched off and the sentence says why; the preview's menu loses Peníze.
  3. První krok offers only "Investice": type "vang" — results appear (search works before a database exists, open point 12), pick VWCE, quantity 10, a date, price 131,4: the preview shows the value in its tile. Back to Co sledovat and on again: the draft is still there.
  4. Jméno a heslo: one name field, two password fields, three lines and "Podrobnosti" opening the AES-256 / SQLCipher points; no e-mail, no surname.
  5. Klíč: six groups, Copy and Save, "Vytvořit profil" off until the checkbox is ticked. Create: the Overview opens greeting by name; Settings → Menu has the "Účty a cashflow" switch off, and Bankovní účty, Cashflow, Výdajové plány, Plánování cashflow are not in the menu; the checklist has no import or budget step; no "Volné prostředky"; the position exists in Akcie with that day's buy.
  6. Repeat with all areas and a bank account with a balance: the account exists with today's balance record; the checklist's first step is the import (B).
  7. Failure path: on První krok choose Úvěr, remove the name field's `maxLength` in devtools and type a 101-character name (the backend refuses it with `validation.loanNameRequired`, after the profile exists): the toast "Profil je založený, položku se ale nepodařilo uložit…" shows and the Overview opens with the loan dialog open; saving there works.
  8. Join path from the choice screen: Heslo · Klíč · Připojení; decline: Co sledovat asks one name, then První krok, then the Overview.
- [ ] **Step 3: Desktop, sample profile and an existing profile:** the sample still opens from the first run; an existing profile (stored preferences without `bankAccounts`) shows Peníze and its switch on; Settings → Profil shows the name, an optional surname, no e-mail; the sidebar shows the name (and surname when stored). Settings → Zabezpečení → Změna hesla: key box with Copy and Save, checkbox, "Změnit heslo". Lock → "Zapomenuté heslo": placeholder `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`.
- [ ] **Step 4: Phone shell** (simulator, 320 pt width and an iPhone width; light and dark): order Co sledovat → První krok → Jméno a heslo → Klíč → Biometrie → Záloha; the currency and country rows and the join/restore links are on Co sledovat; První krok with an investment search; the key checkbox says "…mimo tento telefon"; with Účty a cashflow off the Finance tab has no Účty section and the Cashflow tab shows the empty state whose button turns the area back on; Nastavení → Co sledovat has four switches and keeps one on; Nastavení's header shows no e-mail; Změnit heslo uses the checkbox.
- [ ] **Step 5: Docs.** README "First run and updates": the choice screen with the sample first, then "what to track (with main currency and country), one first item, your name and password, and your recovery key"; the statement import follows on the Overview. Design system §7 Onboarding row: sample card first with the only primary, the picture, the privacy sentence; wizard order; areas all switchable, at least one on. §13 "Lock and first run": the new order, the steps' contents, checkbox instead of retyping; the change-password sheet row: checkbox instead of the two groups. CHANGELOG `[Unreleased]` → `### Changed`: the first run leads with the sample, the wizard's order, one name, "Účty a cashflow" can be switched off, the recovery key is confirmed with one checkbox.
- [ ] **Step 6: Gates and commit** (`docs: first run, wizard and areas`), paths: the three docs.

## Self-review

- D1 → Task 7 (G uses `firstRun.privacyPhone` and `firstRun.demo.asks.*`). D2 order, remembered writes, short first-item form, the same create commands, failed write → Tasks 5, 6, 8, 9. Import no longer in the wizard (open point 11) → Task 8 Step 6. One name, surname optional in Settings, e-mail field gone, columns kept (open point 9) → Task 3. `bankAccounts` everywhere → Tasks 1–2. Join and declined paths → Tasks 5, 8, 9. Phone order (open point 8) → Task 9. D3 → Task 4. Open point 12 → Task 6 Step 4, verified in Task 10.
- Left out: the Recovery Kit's code (the sync secret, groups of five; not the 24-character key) keeps its own shape; changing it is a sync-format change outside this spec's intent. There is no in-app Help page: the cipher names stay in the wizard's "Podrobnosti" fold-out and on the website.
