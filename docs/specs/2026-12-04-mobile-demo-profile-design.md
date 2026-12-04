# Demo profile on the phone

Draft of 2026-12-04, awaiting the owner's verdict. Nothing is built.
Prototype of the mark: `2026-12-04-mobile-demo-mark-prototype.html` (Czech, light and dark,
served by the `docs` launch config at `/specs/…`; it links `../design-system/` CSS).
Builds on the desktop demo: spec `2026-11-23-demo-profile-design.md`, plan
`docs/plans/2026-11-23-demo-profile-app.md`, ADR 0037.

## Intent and why

Moony shows its value only once it holds real-looking data, and getting one's own data in is real
work (accounts, statements, positions, property, loans). The owner worries that people who install
the phone app from the App Store (it is live there) give up before they see what it does. The
demo lets them look at five years of a full household first (Alex Meyer, EUR) and decide later.
Success: a new person reaches a full Overview within a minute of the first launch, can wander
through every tab, and leaves the demo wanting their own profile. The desktop has had this since
1.5; the phone keeps "intro → wizard" (`DEMO_AVAILABLE = !isMobileShell(...)`).

## Goals, non-goals, anti-goals

- Goals: the desktop's choice on the phone's first run; the demo opens with no password and no
  system prompts; every tab, list and detail works on the demo data; the way to an own profile is
  one tap from every tab root.
- Non-goals (this round): reaching the demo after an own profile exists; a guided tour; carrying
  demo data into the own profile; a different persona or data set for the phone; changing the
  desktop.
- Anti-goals: synthetic numbers mistaken for one's own; a person thrown out of the demo by
  switching apps for a minute; a real notification on the lock screen about a made-up insurance
  anniversary; synthetic data leaving the device through sync or a backup (an export the person
  makes themselves stays allowed, as on the desktop); the demo making a real profile harder to
  create.

## Constraints

- Backend and data are those of ADR 0037 and `services::demo`, unchanged in behaviour: folder
  `<app data>/demo/`, fixed key, `demo_status / open / reset / close / discard`, gates with
  `auth.notInDemo`, demo deleted when a real profile comes to exist (`confirm_setup`,
  `restore_backup`, startup sweep). The ADR's call-site audit already lists the phone paths
  (phone save copy, phone staging, device backup exclusion); they were never compiled or run on
  a phone.
- The phone has its own design system (`docs/design-system/README.md` §13, `mobile.css`); phone
  screens live in `src/mobile/` and do not reuse desktop components visually. The shared motif
  from the README's "Sample mark" row holds: a 1 px dashed `line-hover` outline means "sample,
  not yours"; no new colour.
- Rules 1–10 of `AGENTS.md`, especially ten locales for every string.
- iOS and Android both (one code path); the phone runs a release build from the App Store, so
  this ships in a normal release with the owed real-device checks.

## Approaches

| | How | Trade-off |
|---|---|---|
| **Chosen** | Reuse the 1.5 backend and the shared `useAuth` demo state and `firstRunScreen`; switch `DEMO_AVAILABLE` on for the phone; build phone-native screens in `src/mobile/`; add the phone-only behaviour (no background lock, no notifications, skipped system prompts) | Only new UI and a handful of phone gates; the backend's phone paths get their first real run |
| Bundled ready database | Ship a finished encrypted demo DB in the app | Already rejected in ADR 0037: stale dates, a rebuild per schema change, bigger downloads |
| Separate phone demo stack | Own commands and state for the phone | Duplicates working, reviewed code for no gain |

Picked by: the owner accepted the chosen path on 2026-12-04 (no alternative was asked for).

## Design

### 1. First run

`Lock.tsx` today: language menu, then `OnboardingWelcome` (brand intro), then `FirstRun` (up to
eight steps). New: between the intro and `FirstRun`, a phone **choice screen** "Jak chcete začít?",
driven by the shared `firstRunScreen({ desktop: DEMO_AVAILABLE, … })` (which becomes true on the
phone; the parameter name may be renamed to `demoAvailable`).

- Same content as the desktop `FirstRunChoice`, laid out in one column in the first run's frame
  (MoonMark, title, the floating language menu stays and decides the demo's language): two
  stacked cards of equal weight — "Založit vlastní profil" (primary button, opens `FirstRun` at
  its first step) and "Vyzkoušet na ukázkových datech" (secondary button). Under them the two
  "already use Moony" links ("Připojit k synchronizaci", "Obnovit ze zálohy"), leading where the
  first run's own links lead.
- A stored demo turns the second card into "Pokračovat v ukázce" with when it was last open, and
  "Začít znovu s původními daty" (deletes it; no confirmation, as on the desktop).
- Opening shows the card's button busy ("Připravuji ukázku…") while `openDemoMutation` generates;
  a failure shows the provider's error toast (`demo.toast.openFailed`, as on the desktop) and
  leaves the choice screen usable.
- `FirstRun` reached from the choice screen or from the demo gets the desktop's back control on
  its first step: "Zpět" (to the choice screen) or "Zpět do ukázky" (reopens the demo) with the
  one sentence that demo data does not carry over. Once the account exists (`canLeaveWithoutAccount`
  false) there is no way back, as today.
- Every launch without a real profile starts on the choice screen once a demo is stored; without
  one the brand intro comes first, as on the desktop (`firstRunScreen`: `introDone || demoExists`;
  `introDone` is page state, not persisted, and stays so).
- Known trap: `Lock.tsx` keeps the person on the lock page while `wizardActive` (`sawSetup &&
  !wizardDone`). The desktop lets an open demo through (`auth-page.tsx:148`, `!wizardActive ||
  isDemo`); the phone needs the same exception, and leaving the demo ("Ukončit ukázku" or
  "Založit vlastní profil") must land on the choice screen or the wizard with that page state
  reset, not on a stale step.

### 2. The mark (variant A of the prototype, chosen 2026-12-04)

- **Nav bar:** on every tab root the leading slot holds a dashed pill "Ukázka" (sparkles icon,
  30 pt tall, 44 pt hit area) instead of `LockButton`. Pushed screens keep their back button;
  their tab root always shows the pill. `LockButton` sits on five roots (Overview, Finance,
  Wealth, both Cashflow roots); swapping inside it (`isDemo` → the pill) is the expected way.
- **Overview card:** first in the Overview body, above the hero (where the data-upkeep card sits;
  in the demo the upkeep card and `GettingStartedCard` are hidden, as the desktop hides its
  checklist, since both ask for chores on made-up data), a dashed card that
  cannot be dismissed: the "Ukázka" badge, "Prohlížíte si vymyšlená data", one sentence ("Pět let
  financí Alexe Meyera. Klidně cokoli změňte, nic z toho se do vašeho profilu nepřenese."), a
  full-width primary "Založit vlastní profil".
- **Settings header:** the avatar becomes the dashed ring (no fill), the name stays "Alex Meyer",
  the line under it reads "Ukázkový profil" instead of the e-mail.
- The desktop's one-time welcome card is not repeated; the Overview card does its job.

### 3. The demo sheet

Tapping the pill opens a sheet "Ukázková data": one sentence ("Alex Meyer je vymyšlený a jeho
čísla taky. Ceny akcií a kurzy jsou skutečné."), three short facts (changes stay until reset;
nothing carries over; sync, backups and Face ID only in an own profile), and three actions:
"Založit vlastní profil" (primary), "Obnovit původní data" (secondary; opens a confirm sheet, the
only confirmation in the demo), "Ukončit ukázku" (ghost; closes the demo, back to the choice
screen).

### 4. Settings

- A new first group "Ukázka" with the same three actions as rows.
- Locked rows (13 pt lock in `ink-5` after the title; the row opens a short empty state "… až ve
  vlastním profilu", one sentence and "Založit vlastní profil"): Zabezpečení, Synchronizace,
  Záloha, Upozornění (notifications).
- "Zamknout aplikaci" becomes "Ukončit ukázku"; "Smazat všechna data" is hidden (the reset is the
  demo's equivalent).
- Everything else works as usual: profile, language, currency, appearance, tracked areas,
  reminders, categories, categorization, import.

### 5. Phone-only behaviour in the demo

- **No background lock.** `useBackgroundLock` does not stamp, cover or lock while the demo is
  open, and the lock at start (webview restored by iOS) is skipped when the open profile is the
  demo: the shared `useAuth` already recovers an open demo after a webview reload
  (`demo_status().active`). The privacy blur of the app switcher stays (harmless).
- **No notifications.** The notification schedule is not built while the demo is open and any
  notifications scheduled earlier are not touched (there are none: no real profile exists). The
  notification permission is never asked in the demo.
- **No system prompts.** No Face ID offer, no notification prompt, no backup reminder; the
  first-run steps Biometrie and Záloha belong to `FirstRun` only.
- **Shell surfaces off in the demo**, as `AppShell.tsx` does on the desktop: everything
  `MobileShell` mounts only while unlocked that is about a real profile — `EnableBiometricsSheet`,
  `NotificationScheduler`, `SyncEvents`, `RemovedNoticeSheet` and the join/repair busy overlay.
  Deep links into a locked Settings page open its locked empty state.
- **Received files** (a statement shared into Moony from another app) open the import as usual,
  with one line under the sheet's title: "Importujete do ukázky. Do vlastního profilu se nepřenese."
  A share that arrives while no profile is open (choice screen, first run) waits as today
  (`sharedPending`) and opens in whichever profile the person enters next: the demo, with that
  line, or the new own profile once the first run is done. The import is never automatic; the
  sheet still needs "Importovat".
- **Leaving:** closing the app ends the session; the next launch shows the choice screen with
  "Pokračovat v ukázce".
- **Exports** to Files / share stay allowed (they are the person's own action and carry the demo's
  names); backups are gated by the backend as on the desktop.

### 6. Copy

All new strings in ten locales (rule 8). Reuse the desktop's `demo.*`, `auth` choice-screen and
`auth.notInDemo` keys where the wording is the same; phone-only strings go to the `mobile`
namespace. AI translations, flagged for a native check as with 1.5.

## Calls made without the owner (to confirm)

1. Both choice cards of equal weight, own profile with the primary button (as the desktop).
2. The data-upkeep card is hidden in the demo; the demo card takes its place.
3. No one-time welcome card on the phone.
4. Notifications are a locked Settings row in the demo, not just silently off.
5. Importing a shared statement into the demo is allowed, with the one warning line.
6. "Smazat všechna data" hidden in the demo.
7. Exports the person makes (Files, share, PDF save) stay allowed, as on the desktop; only sync
   and backups are gated.
8. A statement shared before any profile is open waits and goes to whichever profile opens next.
9. The brand intro keeps showing on every launch until a demo exists (not persisted).
10. All unlock-only shell surfaces about a real profile are off in the demo.

## Left to the builder

- Exact component split in `src/mobile/` (choice screen, pill, card, sheet, locked-row empty
  state) and the README §13 rows that document them.
- Whether `Lock.tsx` or a small wrapper owns the intro → choice → first-run switch.
- How the background-lock hook learns about the demo (`useAuth().isDemo`) and the tests for the
  pure parts (`background-lock.ts`, `first-run.ts`, `notification-plan` gating, `firstRunScreen`).
- First iOS and Android builds with the demo backend; measuring how long generation takes on the
  owner's iPhone and an Android device (desktop: one to two seconds). If it is much longer, the
  busy state may need a sentence; flag it, do not redesign.
- Real-device walk-through: choice → open → background for more than a minute → return (still in
  the demo) → reset → exit → continue → create a real profile (demo folder gone).
