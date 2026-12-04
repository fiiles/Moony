# Demo profile on the phone: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone app (iOS + Android) offers the desktop's demo profile on first run: a choice screen, Alex Meyer's synthetic data with no password, a dashed "Ukázka" mark, and a way to an own profile from every tab root.

**Architecture:** The 1.5 backend (ADR 0037: `demo/` folder, fixed key, `demo_*` commands, gates) and the shared `useAuth` demo state are reused unchanged; the phone gate `DEMO_AVAILABLE = !isMobileShell(...)` is removed. Everything new is phone UI in `src/mobile/` plus phone-only behaviour (no background lock, no notifications, no Face ID offer) keyed on `useAuth().isDemo`.

**Tech Stack:** React 19 + TypeScript, TanStack Query, wouter, react-i18next (ten locales), Vitest; Tauri 2 (no Rust change expected).

**Spec:** `docs/specs/2026-12-04-mobile-demo-profile-design.md` (approved 2026-12-04). Mark prototype: `docs/specs/2026-12-04-mobile-demo-mark-prototype.html` (variant A). Desktop reference: `docs/specs/2026-11-23-demo-profile-design.md`, `docs/plans/2026-11-23-demo-profile-app.md`, ADR 0037.

## Global Constraints

- Rules 1–10 of `AGENTS.md`. Rule 8: every new string in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`); `src/i18n/locales.test.ts` must pass.
- Reuse existing desktop demo strings wherever the wording fits (`common:demo.*`, `auth:firstRun.*`, `auth:onboarding.fromDemo.*`, `settings:demo.*`, `settings:sections.description.lockedInDemo`). New phone-only strings go to the `mobile` namespace, except the two `settings:demo.locked.*` siblings.
- Motif: "a 1 px dashed `line-hover` outline means sample, not yours"; no new colour (design system README "Sample mark" row).
- Phone UI follows `docs/design-system/README.md` §13 and `mobile.css` (Tailwind `text-m-*` roles, 44 pt hit areas).
- Backend behaviour unchanged. If a Rust change turns out to be needed, stop and report it instead of making it.
- Desktop behaviour unchanged (its tests must keep passing).
- Work in a worktree (`../Moony-tauri-mobile-demo`, branch `feat/mobile-demo`); one writer at a time; each task ends with a commit after the gates.
- Gates before every commit: `npm run lint`, `npm run typecheck`, `npm test`, `npm run format:check`.

## File map

| File | Change |
|---|---|
| `src/utils/demo-profile.ts` (+ test) | `firstRunScreen` input `desktop` → `demoAvailable`; same rules for both platforms |
| `src/hooks/use-auth.tsx` | `DEMO_AVAILABLE = true` (constant kept, comments updated) |
| `src/pages/auth-page.tsx` | pass `demoAvailable` |
| `src/mobile/lib/background-lock.ts` (+ test) | `nextBootLock(..., demo)` |
| `src/mobile/lib/demo.ts` (+ test) | `DEMO_LOCKED_SECTIONS`, `isDemoLockedSection` |
| `src/mobile/hooks/use-background-lock.ts` | no stamp, cover or lock in the demo |
| `src/mobile/hooks/use-first-run.ts` | `entryPath` option |
| `src/mobile/pages/FirstRun.tsx` | `back` prop, `entryPath` prop |
| `src/mobile/pages/first-run/ChoiceScreen.tsx` | new: the phone choice screen |
| `src/mobile/pages/Lock.tsx` | intro → choice → wizard via `firstRunScreen`; leave for the demo |
| `src/mobile/components/demo/DemoPill.tsx` | new: nav-bar pill + its sheet |
| `src/mobile/components/demo/DemoSheet.tsx` | new: the demo sheet (three action rows) |
| `src/mobile/components/demo/ResetDemoSheet.tsx` | new: the reset confirmation |
| `src/mobile/components/demo/DemoCard.tsx` | new: the Overview card |
| `src/mobile/components/demo/DemoLockedSection.tsx` | new: the locked Settings page |
| `src/mobile/shell/LockButton.tsx` | renders `DemoPill` in the demo |
| `src/mobile/pages/Overview.tsx` | `DemoCard` first; no `UpkeepCard` / `GettingStartedCard` in the demo |
| `src/mobile/pages/Settings.tsx` | dashed avatar + "Ukázkový profil"; "Ukázka" group; locked rows; no lock/delete rows |
| `src/mobile/pages/settings/SettingsSection.tsx` | locked sections render `DemoLockedSection` |
| `src/mobile/shell/MobileShell.tsx` | real-profile surfaces off in the demo |
| `src/mobile/sheets/ImportSheet.tsx` | demo note at the top of the body |
| `src/i18n/locales/*/mobile.json`, `*/settings.json` | new keys, ten locales |
| `docs/design-system/README.md`, ADR 0037, `docs/architecture/overview.md`, `CHANGELOG.md` | docs |

---

### Task 1: Shared rules (first-run screen, boot lock, locked sections)

**Files:**
- Modify: `src/utils/demo-profile.ts:23-51`, `src/utils/demo-profile.test.ts`
- Modify: `src/hooks/use-auth.tsx:25-29` and the `storedDemo` doc comment (`:110`)
- Modify: `src/pages/auth-page.tsx:254-259`
- Modify: `src/mobile/lib/background-lock.ts:45-66`, `src/mobile/lib/background-lock.test.ts`
- Create: `src/mobile/lib/demo.ts`, `src/mobile/lib/demo.test.ts`

**Interfaces:**
- Produces: `FirstRunInput.demoAvailable: boolean` (replaces `desktop`); `DEMO_AVAILABLE` (still exported, now `true`); `nextBootLock(current: BootLock, status: AuthStatus, isLoading: boolean, demo?: boolean): BootLock`; `DEMO_LOCKED_SECTIONS: readonly SettingsSection[]`, `isDemoLockedSection(section: SettingsSection): boolean`.

- [ ] **Step 1: Rewrite the phone case of the `firstRunScreen` tests**

In `src/utils/demo-profile.test.ts` rename `desktop: true` to `demoAvailable: true` in `base`, and replace the last test with:

```ts
  it('keeps intro → wizard where the demo is not available', () => {
    const noDemo = { ...base, demoAvailable: false };
    expect(firstRunScreen(noDemo)).toBe('intro');
    expect(firstRunScreen({ ...noDemo, demoExists: true })).toBe('intro');
    expect(firstRunScreen({ ...noDemo, introDone: true })).toBe('wizard');
  });
```

- [ ] **Step 2: Add the boot-lock demo tests** to the `nextBootLock` describe in `src/mobile/lib/background-lock.test.ts`:

```ts
  it('owes no lock when the first answer is the open demo (a restored webview keeps the demo)', () => {
    expect(nextBootLock('checking', 'unlocked', true, true)).toBe('done');
    expect(nextBootLock('checking', 'unlocked', false, true)).toBe('done');
  });

  it('still waits while the provider asks, demo or not', () => {
    expect(nextBootLock('checking', 'locked', true, true)).toBe('checking');
  });

  it('drops an owed lock once the open profile turns out to be the demo', () => {
    expect(nextBootLock('due', 'unlocked', false, true)).toBe('done');
  });
```

- [ ] **Step 3: Write `src/mobile/lib/demo.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { SETTINGS_SECTIONS } from '@/mobile/shell/routes';
import { DEMO_LOCKED_SECTIONS, isDemoLockedSection } from './demo';

describe('isDemoLockedSection', () => {
  it('locks what needs a real profile (ADR 0037 gates + notifications)', () => {
    expect(DEMO_LOCKED_SECTIONS).toEqual(['security', 'sync', 'backup', 'notifications']);
    for (const section of DEMO_LOCKED_SECTIONS) expect(isDemoLockedSection(section)).toBe(true);
  });

  it('leaves every other section working', () => {
    const open = SETTINGS_SECTIONS.filter((s) => !DEMO_LOCKED_SECTIONS.includes(s));
    expect(open.length).toBeGreaterThan(0);
    for (const section of open) expect(isDemoLockedSection(section)).toBe(false);
  });
});
```

- [ ] **Step 4: Run the three files; expect failures**

Run: `npx vitest run src/utils/demo-profile.test.ts src/mobile/lib/background-lock.test.ts src/mobile/lib/demo.test.ts`
Expected: FAIL (`demoAvailable` unknown / `nextBootLock` ignores the fourth argument / `./demo` missing).

- [ ] **Step 5: Implement**

`src/utils/demo-profile.ts`: in `FirstRunInput` replace `desktop` with

```ts
  /** The demo can be offered (`DEMO_AVAILABLE`); false keeps the old intro → wizard. */
  demoAvailable: boolean;
```

and in `firstRunScreen` destructure `demoAvailable` and use `if (!demoAvailable) return introDone ? 'wizard' : 'intro';`. Update the doc comment: the rules are the same on the desktop and the phone (spec 2026-12-04).

`src/hooks/use-auth.tsx`: replace the comment and constant at `:25-29` with

```ts
/**
 * The demo profile (ADR 0037) is offered on every platform: the desktop since 1.5, the phone since
 * spec 2026-12-04. Kept as a constant so a build can still switch it off in one place.
 */
export const DEMO_AVAILABLE = true;
```

Remove the now-unused `isMobileShell` import if nothing else in the file uses it. Change the `storedDemo` comment to "null with a real profile". In `src/pages/auth-page.tsx:255` pass `demoAvailable: DEMO_AVAILABLE`.

`src/mobile/lib/background-lock.ts`: extend `nextBootLock` and its comment ("the open demo owes no lock: it has no password, and locking it would end it"):

```ts
export function nextBootLock(
  current: BootLock,
  status: AuthStatus,
  isLoading: boolean,
  demo = false
): BootLock {
  switch (current) {
    case 'checking':
      if (status === 'locked' && isLoading) return 'checking';
      return status === 'unlocked' && !demo ? 'due' : 'done';
    case 'due':
      return status === 'unlocked' && !demo ? 'due' : 'done';
    case 'done':
      return 'done';
  }
}
```

`src/mobile/lib/demo.ts`:

```ts
/**
 * The phone's demo profile (spec 2026-12-04, ADR 0037): the Settings pages that need a real profile.
 * Security, sync and backups are gated in Rust; notifications are kept off so a made-up deadline
 * never reaches the lock screen.
 */
import type { SettingsSection } from '@/mobile/shell/routes';

export const DEMO_LOCKED_SECTIONS: readonly SettingsSection[] = [
  'security',
  'sync',
  'backup',
  'notifications',
];

export function isDemoLockedSection(section: SettingsSection): boolean {
  return DEMO_LOCKED_SECTIONS.includes(section);
}
```

- [ ] **Step 6: Run the tests; expect PASS.** Same command as Step 4.

- [ ] **Step 7: Gates and commit**

```bash
npm run lint && npm run typecheck && npm test && npm run format:check
git add src/utils/demo-profile.ts src/utils/demo-profile.test.ts src/hooks/use-auth.tsx src/pages/auth-page.tsx src/mobile/lib/background-lock.ts src/mobile/lib/background-lock.test.ts src/mobile/lib/demo.ts src/mobile/lib/demo.test.ts
git commit -m "feat(mobile-demo): offer the demo on every platform, demo-aware boot lock"
```

---

### Task 2: Phone first run (choice screen, wizard entry and back)

**Files:**
- Create: `src/mobile/pages/first-run/ChoiceScreen.tsx`
- Modify: `src/mobile/hooks/use-first-run.ts:75-93`
- Modify: `src/mobile/pages/FirstRun.tsx`
- Modify: `src/mobile/pages/Lock.tsx:120-191`
- Modify: `src/i18n/locales/*/mobile.json` (ten locales)

**Interfaces:**
- Consumes: `firstRunScreen({ demoAvailable, introDone, demoExists, wizardEntry })`, `DEMO_AVAILABLE`, `useAuth()` → `storedDemo`, `wizardEntry`, `enterWizard(entry)`, `leaveWizard()`, `openDemoMutation`, `discardDemoMutation`, `isDemo` (all exist).
- Produces: `useFirstRun({ language, onFinished, entryPath?: 'new' | 'join' })`; `FirstRun` props `entryPath?: 'new' | 'join'` and `back?: FirstRunBack` where

```ts
export interface FirstRunBack {
  label: string;
  onBack: () => void;
  pending?: boolean;
  /** One sentence under the control ("Ukázková data se do vašeho profilu nepřenesou…"). */
  note?: string;
}
```

- [ ] **Step 1: `useFirstRun` entry path.** Add `entryPath?: 'new' | 'join'` to the options; initialise `const [path, setPath] = useState<OnboardingPath>(entryPath ?? 'new');` and the step state to `entryPath === 'join' ? 'account' : 'privacy'` (find the `useState<FirstRunStep>` initialiser). `goBack` from the join account step already returns to `privacy` with path `new`; keep it.

- [ ] **Step 2: `FirstRun` back control.** Add `entryPath` and `back` props, pass `entryPath` to `useFirstRun`. Render the control only on the first step (`step === 'privacy'`), above the brand row:

```tsx
{back && step === 'privacy' && (
  <div className="-mt-2 mb-4">
    <NavTextButton label={back.label} onClick={back.onBack} disabled={back.pending} chevron />
    {back.note && <p className="mx-1 mt-1 text-m-sub text-ink-3">{back.note}</p>}
  </div>
)}
```

(`NavTextButton` from `@/mobile/shell/NavBar`.)

- [ ] **Step 3: `ChoiceScreen`.** One column in the first run's frame (copy the frame classes of `FirstRun.tsx`: scroller, `max-w-[480px] px-5`, top padding under the floating language menu). Content, top to bottom:
  1. MoonMark + "moony" + `auth:onboarding.brandTagline` (as `FirstRun`).
  2. `h1` `auth:firstRun.title` (`text-m-title-lg text-ink`), lead `auth:firstRun.lead` (`text-m-lead text-ink-3`).
  3. Own-profile card (`m-card` look: `rounded-[15px] border border-line bg-paper p-4 shadow-…` as `GettingStartedCard` draws cards): title `auth:firstRun.own.title`, text `mobile:firstRun.choice.ownText` (new, phone wording), the points `auth:firstRun.own.points.{password,currency,firstAccount}` (+ `devices` with sync), primary button `auth:firstRun.own.button` → `enterWizard({ from: 'choice', path: 'new' })`.
  4. Demo card with the dashed outline (`border border-dashed border-line-hover`, no fill): title `firstRun.demo.title` or `continueTitle`; text `firstRun.demo.text` or the last-opened line (copy the `lastOpened` switch from `src/components/auth/FirstRunChoice.tsx`, using `dayRelation` and `useFormat`); a peek row with the dashed avatar ("AM", `DEMO_PERSONA`) and `firstRun.demo.peekText`; the points `firstRun.demo.points.*`; secondary button (`open` / `continue`, busy label `firstRun.demo.opening` while `openDemoMutation.isPending`) → `openDemoMutation.mutate(language)`; when returning, the text button `firstRun.demo.restart` → `discardDemoMutation.mutate(undefined, { onSuccess: () => toast(t('firstRun.demo.restarted')) })`.
  5. "Already use Moony" line: `onboarding.welcome.otherDeviceLead` / `restoreLead`, with sync the text button `onboarding.welcome.joinSync` → `enterWizard({ from: 'choice', path: 'join' })`, and `onboarding.welcome.restoreBackup` using `useRestoreBackup()` + `RestoreBackupSheet` exactly as `src/mobile/pages/first-run/PrivacyStep.tsx:38-47,116-135` does.
  All buttons at least 48 pt (`primaryButton` style of `Lock.tsx`), disabled while opening or discarding. `data-testid`s: `mobile-first-run-choice`, `mobile-choice-own`, `mobile-choice-demo`, `mobile-choice-restart`.

- [ ] **Step 4: `Lock.tsx` wiring.** Inside `if (wizardActive)` replace the `introDone ? <FirstRun/> : <OnboardingWelcome/>` switch with:

```tsx
const screen = firstRunScreen({
  demoAvailable: DEMO_AVAILABLE,
  introDone,
  demoExists: storedDemo?.exists === true,
  wizardEntry,
});
const fromDemo = wizardEntry?.from === 'demo';
// …
{screen === 'wizard' ? (
  <FirstRun
    language={selectedLanguage}
    entryPath={wizardEntry?.path}
    back={
      wizardEntry
        ? {
            label: fromDemo ? t('onboarding.fromDemo.back') : tc('buttons.back'),
            onBack: fromDemo ? () => openDemoMutation.mutate(selectedLanguage) : leaveWizard,
            pending: openDemoMutation.isPending,
            note: fromDemo ? t('onboarding.fromDemo.note') : undefined,
          }
        : undefined
    }
    onFinished={(to) => {
      setWizardDone(true);
      leaveWizard();
      setLocation(to === 'sync' ? settingsPath('sync') : routes.overview);
    }}
  />
) : screen === 'choice' ? (
  <ChoiceScreen language={selectedLanguage} />
) : (
  <OnboardingWelcome onContinue={finishIntro} />
)}
```

Disable the language menu also while `openDemoMutation.isPending`. Let the open demo leave the lock page: in the leave effect change the guard to `wizardActive && !isDemo`, and when `isDemo` go to `routes.overview` (`setLocation(routes.overview)`) instead of `leaveLock`. Add `isDemo` to the effect's dependencies.

- [ ] **Step 5: Strings.** Add to `mobile.json` in all ten locales, under `firstRun`:

```json
"choice": {
  "ownText": "Šifrovaná databáze v tomto telefonu, kterou otevře jen vaše heslo. Průvodce zabere asi tři minuty."
}
```

(`en`: "An encrypted database on this phone that only your password opens. The guide takes about three minutes."; translate the rest from `auth:firstRun.own.text` in each locale, replacing "computer" by "phone".)

- [ ] **Step 6: Gates.** `npm run lint && npm run typecheck && npm test && npm run format:check` (the locale parity test covers the new key).

- [ ] **Step 7: Check in the phone shell.** Start the phone UI against a fresh profile (iOS simulator, see Task 6 for the build) or, for a quick look, the dev server with the mobile shell; walk: intro → choice → Založit profil → Zpět → choice; Otevřít ukázku lands on Přehled. Fix what is off.

- [ ] **Step 8: Commit**

```bash
git add src/mobile/pages/first-run/ChoiceScreen.tsx src/mobile/hooks/use-first-run.ts src/mobile/pages/FirstRun.tsx src/mobile/pages/Lock.tsx src/i18n/locales/*/mobile.json
git commit -m "feat(mobile-demo): choice screen and wizard entry on the phone's first run"
```

---

### Task 3: The mark in the app (pill, sheet, reset, Overview card)

**Files:**
- Create: `src/mobile/components/demo/DemoPill.tsx`, `DemoSheet.tsx`, `ResetDemoSheet.tsx`, `DemoCard.tsx`
- Modify: `src/mobile/shell/LockButton.tsx`
- Modify: `src/mobile/pages/Overview.tsx:146-247`

**Interfaces:**
- Consumes: `useAuth()` → `isDemo`, `closeDemoMutation` (`mutate('choice' | 'ownProfile')`), `resetDemoMutation`; `Sheet` (`@/mobile/components/Sheet`: `open`, `onOpenChange`, `title`, `description`, `footer`, `dismiss`); `SettingsRow` (`icon`, `title`, `sub`, `onClick`).
- Produces: `DemoSheet({ open, onOpenChange })`, `ResetDemoSheet({ open, onOpenChange })`, `DemoCard()`, `DemoPill()` — reused by Task 4.

- [ ] **Step 1: `ResetDemoSheet`.** A `Sheet` titled `common:demo.reset.title`, description `common:demo.reset.lead`; body: an `InlineAlert` (`@/mobile/components/InlineAlert`, icon `RotateCcw`) with title `common:demo.reset.noticeTitle` and text `common:demo.reset.noticeText`; footer: ghost `common:buttons.cancel` and destructive primary `common:demo.reset.confirm` → `resetDemoMutation.mutate(undefined, { onSettled: () => onOpenChange(false) })`, busy while pending. The provider already toasts success and failure.

- [ ] **Step 2: `DemoSheet`.** `Sheet` titled `common:demo.topBadge` ("Ukázková data"), description `common:demo.popoverText`, `dismiss="done"`, body: three `SettingsRow`s inside `EntityRows` (as `Settings.tsx` groups rows):
  - `UserPlus`, `common:demo.createProfile`, sub `settings:demo.createHint` → close the sheet, then `closeDemoMutation.mutate('ownProfile')`;
  - `RotateCcw`, `common:demo.reset.title`, sub `settings:demo.resetHint` → open `ResetDemoSheet` (over this one; close this first if two stacked sheets misbehave);
  - `LogOut`, `common:demo.exit`, sub `settings:demo.exitHint` → close, then `closeDemoMutation.mutate('choice')`.
  (The spec's "three facts + three buttons" are carried by these rows and their hints; no new strings.)

- [ ] **Step 3: `DemoPill` and `LockButton`.**

```tsx
/** The demo's mark in the nav bar's leading slot (spec 2026-12-04, prototype variant A). */
export function DemoPill() {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('demo.topBadge')}
        data-testid="mobile-demo-pill"
        className="relative mx-1 inline-flex h-[30px] items-center gap-[5px] whitespace-nowrap rounded-full border border-dashed border-line-hover px-[11px] text-m-sub font-600 text-ink-2 [-webkit-touch-callout:none] after:absolute after:inset-x-0 after:-inset-y-[7px] active:bg-well-2 [&_svg]:size-3.5 [&_svg]:text-ink-4"
      >
        <Sparkles strokeWidth={1.75} aria-hidden />
        {t('demo.badge')}
      </button>
      <DemoSheet open={open} onOpenChange={setOpen} />
    </>
  );
}
```

In `LockButton`: `const { lockMutation, isDemo } = useAuth(); if (isDemo) return <DemoPill />;` before the existing return (hooks stay above the early return).

- [ ] **Step 4: `DemoCard`.** A dashed card (`mb-3.5 rounded-[15px] border border-dashed border-line-hover px-4 py-3.5`): a head row with the dashed badge (`common:demo.badge`, `rounded-[6px] border border-dashed border-line-hover px-[7px] py-0.5 text-m-sub font-600 text-ink-2`) and the title `common:demo.popoverTitle` (`text-m-row font-600 text-ink`); the sentence `common:demo.popoverText` (`text-m-sub text-ink-3`); a full-width primary `common:demo.createProfile` → `closeDemoMutation.mutate('ownProfile')`, busy while pending. Not dismissable. `data-testid="mobile-demo-card"`.

- [ ] **Step 5: Overview.** `const { isDemo } = useAuth();` Render `{isDemo && <DemoCard />}` as the first child of `Screen` (before the hero branch); render `UpkeepCard` and both `GettingStartedCard`s only when `!isDemo`.

- [ ] **Step 6: Gates, a look in the phone shell (pill on all four tab roots incl. Cashflow's Výdajové plány root; sheet; reset confirm; card), commit**

```bash
npm run lint && npm run typecheck && npm test && npm run format:check
git add src/mobile/components/demo src/mobile/shell/LockButton.tsx src/mobile/pages/Overview.tsx
git commit -m "feat(mobile-demo): Ukázka pill, demo sheet, reset and Overview card"
```

---

### Task 4: Settings in the demo

**Files:**
- Create: `src/mobile/components/demo/DemoLockedSection.tsx`
- Modify: `src/mobile/pages/Settings.tsx:241-395`
- Modify: `src/mobile/pages/settings/SettingsSection.tsx`
- Modify: `src/i18n/locales/*/settings.json` (ten locales)

**Interfaces:**
- Consumes: `isDemoLockedSection`, `DemoSheet` pieces' actions, `ResetDemoSheet`, `useAuth().isDemo`.
- Produces: `DemoLockedSection({ section }: { section: SettingsSection })`.

- [ ] **Step 1: Strings** in `settings.json`, all ten locales, next to `demo.locked.*`:

```json
"securityPhone": "Ukázka nemá heslo ani zámek. Heslo, zamykání a biometrické odemykání nastavíte ve vlastním profilu.",
"notifications": "Smyšlené termíny vám na telefon nepřijdou. Upozornění zapnete ve vlastním profilu."
```

(`en`: "The demo has no password and no lock. You set the password, locking and biometric unlock in your own profile." / "Made-up deadlines never reach your phone. You turn notifications on in your own profile.")

- [ ] **Step 2: `DemoLockedSection`.** A pushed `Screen` (back to Nastavení, as the section pages do) titled by the section's row title (security `mobile:settings.rows.security`, sync `deviceSync:phone.title`, backup `mobile:settings.rows.backup`, notifications `mobile:settings.rows.notifications`); body: a dashed-outline empty state with `settings:demo.locked.title` (`{ section: <that title> }`), the sentence (security → `demo.locked.securityPhone`, sync → `demo.locked.sync`, backup → `demo.locked.data`, notifications → `demo.locked.notifications`), and a primary `common:demo.createProfile` → `closeDemoMutation.mutate('ownProfile')`.

- [ ] **Step 3: `SettingsSection`.** After the `isSettingsSection` redirect: `if (isDemo && isDemoLockedSection(section)) return <DemoLockedSection section={section} />;` (covers deep links and notification targets).

- [ ] **Step 4: `Settings.tsx` in the demo** (`const { isDemo } = useAuth();`):
  - Header: the avatar span gets `border border-dashed border-ink-5 bg-transparent shadow-none` instead of the filled disc; the line under the name shows `common:demo.accountRow` instead of the e-mail.
  - A first `EntityRows` group (only in the demo) with three rows: `UserPlus` `common:demo.createProfile` / `settings:demo.createHint` → `closeDemoMutation.mutate('ownProfile')`; `RotateCcw` `common:demo.reset.title` / `settings:demo.resetHint` → opens `ResetDemoSheet`; `LogOut` `common:demo.exit` / `settings:demo.exitHint` → `closeDemoMutation.mutate('choice')`.
  - The rows of `DEMO_LOCKED_SECTIONS` keep their place and `href`, with `sub={ts('sections.description.lockedInDemo')}` instead of their status line.
  - The last group (Zamknout aplikaci, Smazat všechna data) is not rendered in the demo; "Ukončit ukázku" lives in the Ukázka group.

- [ ] **Step 5: Gates, a look (every row; the four locked pages; the avatar), commit**

```bash
npm run lint && npm run typecheck && npm test && npm run format:check
git add src/mobile/components/demo/DemoLockedSection.tsx src/mobile/pages/Settings.tsx src/mobile/pages/settings/SettingsSection.tsx src/i18n/locales/*/settings.json
git commit -m "feat(mobile-demo): Ukázka group and locked sections in Settings"
```

---

### Task 5: Phone-only behaviour (no lock, no notifications, shell, import note)

**Files:**
- Modify: `src/mobile/hooks/use-background-lock.ts:55-133`
- Modify: `src/mobile/shell/MobileShell.tsx:200-220`
- Modify: `src/mobile/sheets/ImportSheet.tsx:258-270`
- Modify: `src/i18n/locales/*/mobile.json` (ten locales)

- [ ] **Step 1: Background lock.** In `useBackgroundLock` read `isDemo` from `useAuth()`. Use `const guarded = appStatus === 'unlocked' && !isDemo;` in place of `unlocked` for the visibility listener effect and for `showsLockCover({ unlocked: guarded, … })`; call `nextBootLock(bootLock, appStatus, isLoading, isDemo)`. Update the hook's doc comment: "The open demo is never locked: it has no password, and a lock would end it (ADR 0037)."

- [ ] **Step 2: Shell.** `const { appStatus, isDemo } = useAuth();` (or extend the existing destructuring). Render `EnableBiometricsSheet`, `NotificationScheduler`, `SyncEvents`, `RemovedNoticeSheet` and `SyncBusyCover` only when `!isDemo` (keep the existing `appStatus === 'unlocked'` conditions). `ReceivedFileHost` and `NotificationTargetHost` stay.

- [ ] **Step 3: Import note.** Add to `mobile.json` (ten locales) under `import`:

```json
"demoNote": "Importujete do ukázky. Do vlastního profilu se nepřenese."
```

(`en`: "You are importing into the demo. It will not carry over to your own profile.")
In `ImportSheet`, when `isDemo`, render as the first child of the `Sheet` body:

```tsx
{isDemo && <InlineAlert icon={Info} muted>{tm('import.demoNote')}</InlineAlert>}
```

- [ ] **Step 4: Gates, commit**

```bash
npm run lint && npm run typecheck && npm test && npm run format:check
git add src/mobile/hooks/use-background-lock.ts src/mobile/shell/MobileShell.tsx src/mobile/sheets/ImportSheet.tsx src/i18n/locales/*/mobile.json
git commit -m "feat(mobile-demo): no background lock, notifications or real-profile sheets in the demo"
```

---

### Task 6: Docs, device builds and walk-through

**Files:**
- Modify: `docs/design-system/README.md` (the "Sample mark" row: the phone's pill, card, dashed avatar and locked rows; the Onboarding row at `:318`: the phone now has intro → choice → wizard; §13 rows for `DemoPill`, `DemoCard`, `DemoSheet`, `ChoiceScreen`, `DemoLockedSection`)
- Modify: `docs/architecture/decisions/0037-demo-profile-in-its-own-folder.md` (a dated "Phone (2026-12-04)" paragraph: same backend, phone gates in the UI: no background lock, no notifications, locked Settings pages)
- Modify: `docs/architecture/overview.md` (one line where the demo is described)
- Modify: `CHANGELOG.md` (the unreleased section, in its existing style: "Demo profile on iPhone and Android")

- [ ] **Step 1: Docs** as listed; commit `docs(mobile-demo): design system, ADR 0037 and changelog`.

- [ ] **Step 2: iOS simulator build and walk-through** on a simulator with no Moony data (erase the app first). Walk: intro → choice → Otevřít ukázku (note how long generation takes) → every tab → Home for more than a minute → back (still in the demo, no lock) → Settings: Ukázka group, the four locked pages → Obnovit původní data → Ukončit ukázku → choice shows "Pokračovat v ukázce" → continue → pill → Založit vlastní profil → wizard with "Zpět do ukázky" → back → again → create a profile → the demo is gone (no pill, `demo/` folder deleted). Also: dark mode, the largest Dynamic Type size on the choice screen and the card, Czech and German.

- [ ] **Step 3: Android emulator build** and the same walk in short (open, background, reset, exit, create).

- [ ] **Step 4: Full gates** (`npm run lint`, `typecheck`, `test`, `format:check`; `cd src-tauri && cargo clippy --lib --bins --tests -- -D warnings` to confirm nothing Rust-side moved) and report what was not checked (real devices: the owner's iPhone; native review of the AI translations).
