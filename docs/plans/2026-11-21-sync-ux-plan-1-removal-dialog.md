# Sync UX, plan 1: the removal dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Odebrat zařízení" asks one question; the devices it would remove with it and the devices that would stop syncing stay in the open by name; every reason and who-added-whom is behind "Podrobnosti"; "Je moje" lives only in the device list (decision S3).

**Architecture:** No backend or wire change: `RemovalPlan` already carries everything. The plan's body moves out of the two dialogs into one presentational component per shell (`RemovalPlanBody`), which can be rendered in a test without queries; `sync-removal.ts` gains the small pure helpers the body needs. The "Zkontrolujte" row's text for a device added by one that has left becomes a question.

**Tech Stack:** TypeScript/React (`src/components/settings/sync/`, `src/mobile/components/sync/`, `src/utils/sync-removal.ts`, `src/utils/sync-devices.ts`), i18n JSON in ten locales, vitest with Testing Library (as `AddedLine.test.tsx`).

**Spec:** `docs/specs/2026-11-21-sync-ux-simplify-design.md` §4 (approved 2026-11-21, S3), §6 for where each text goes. Plans 2 to 4 of the same date build the other three changes; this one stands alone and is built on `fix/sync-audit-2`.

## Global Constraints

- Nothing is removed, and nothing stops syncing, that the person was not shown by name: every device a confirmation removes is on screen with its tick before the confirm button is enabled, and every device that drops out is named in the open.
- The default ticks (`plan.tickedByDefault`, applied once per opening by `useDefaultAlsoRemove`) and the consent (`plan.consent`) are unchanged. `NewKitDialog` and `NewKitSheet` are not touched.
- Czech and English texts are the spec's §4.3, verbatim; the other eight locales are translated from the English with each file's own terms (`docs/standards/i18n-glossary.md`). Every key in all ten locales (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`); `src/i18n/locales.test.ts` must pass. Plural forms per locale as that test demands (cs: `_one`, `_few`, `_other`).
- The glossary forbids "klíč synchronizace", "výměna klíče", "odříznout", "synchronizační účet", "číslo účtu" in the UI.
- Labels wrap, never truncate (design system). `npm test`, `npm run typecheck`, `npm run lint` before each commit. Never push; sync stays behind `feature::RELEASED = false`.

## Review Focus

1. A device ticked by default is unticked by the person and the plan reloads: it stays unticked, the confirm button counts one device fewer, and the "keep syncing" line now names it.
2. A device drops out for a reason that cannot be confirmed (`unverified`, `issuerRemoved`): the line names it and the sentence about "Je moje" is not shown.
3. Several devices are removed at once (the "Odebrat je" of "Data jsou zpět" passes several IDs): the title names them all and the button counts them plus the ticks.
4. Ten devices keep syncing, or a name is 60 characters long: the line wraps inside the dialog and the sheet at 360 dp.
5. "Podrobnosti" is open when the plan reloads after a tick: it stays open.
6. The removal was opened as "Odebrat a vytvořit novou sadu" (`newKit`, `replacesKit = asked`): no kit line in the open (the person asked for the new kit), the kit step still follows.

---

### Task 1: The helpers

**Files:** Modify `src/utils/sync-removal.ts`. Test: `src/utils/sync-removal.test.ts`.

**Interfaces:**
- Produces:
  - `export function removalCount(plan: RemovalPlan | undefined, deviceIds: readonly string[], alsoRemove: readonly string[]): number` — `deviceIds.length` plus the ticks the plan still offers (`pruneAlsoRemove`).
  - `export function droppingNames(plan: Pick<RemovalPlan, 'droppingOut'>): string[]`
  - `export function anyDroppingCanBeKept(plan: Pick<RemovalPlan, 'droppingOut'>): boolean` — some reason is `lateVouch`.
  - `export function kitReplacedInTheOpen(plan: Pick<RemovalPlan, 'replacesKit'>): boolean` — `creatorRemoved`, `cloud` or `missing`; not `asked`, not `no`.
  - `canKeepDropping` is deleted (nothing keeps from the dialog any more). `kitLineKey`, `dropReasonKey` stay: Details uses them.

- [ ] **Step 1: Failing tests**

```ts
it('counts the devices asked for and the ticks the plan still offers')        // ids ['a'], ticks ['b','gone'], plan offers b → 2
it('counts only the devices asked for while the plan is loading')             // plan undefined → ids.length
it('names every device that drops out, in the plan\'s order')
it('says a drop-out can be kept only for a late vouch')                       // unverified + issuerRemoved → false; + lateVouch → true
it('puts the kit line in the open for creatorRemoved, cloud and missing only') // asked → false, no → false
```

- [ ] **Step 2: `npm test -- sync-removal` — fail. Step 3: Implement. Step 4: pass. Step 5: Commit** (`refactor(sync): what the removal dialog shows in the open, as pure helpers`).

### Task 2: The desktop dialog and the texts

**Files:**
- Create: `src/components/settings/sync/RemovalPlanBody.tsx`, `src/components/settings/sync/RemovalPlanBody.test.tsx`
- Modify: `src/components/settings/sync/RemoveDeviceDialog.tsx` (the block that renders `plan`, the confirm button, the `keep` handler and the `keepDevice` mutation go)
- Modify: `src/i18n/locales/*/deviceSync.json` (ten files)

**Interfaces:**
- Consumes: Task 1's helpers; `AddedLine`; `Collapsible` from `@/components/ui/collapsible`; `Checkbox`, `Label`.
- Produces:

```ts
export function RemovalPlanBody(props: {
  plan: RemovalPlan;
  /** The title's name(s): the devices asked for. */
  name: string;
  alsoRemove: readonly string[];
  onToggle: (id: string) => void;
}): JSX.Element
```

  In the open, in this order, each only when it applies: `remove.stays` followed by the staying names joined with the locale's list separator (`remove.thisDevice` for this device); `remove.alsoAsk` with one checkbox per `plan.addedByRemoving` (the name, under it `remove.addedRowNoIssuer` with `addedAt`, nothing when `addedAt` is null); `remove.dropsLine` (count = number of names) and, when `anyDroppingCanBeKept`, `remove.dropsKeep`; `remove.kit.replaced` when `kitReplacedInTheOpen`. Then a `Collapsible` whose trigger is `remove.details` and whose state lives in the component (so a plan reload keeps it). Inside it, each only when it applies: `remove.drops` with `name · dropReason` per device; per added device `AddedLine` (who added it); `remove.recentNote` when `plan.tickedByDefault.length > 0`; `remove.inHand`; the plan's `kitLineKey` text. The toggle is always rendered: `remove.inHand` always applies.
- The dialog's confirm button reads `remove.confirm` for one device and `remove.confirmMany` (`count`) for more (`removalCount`).

Texts (spec §4.3, verbatim; cs / en):

| Key | cs | en |
|---|---|---|
| `remove.alsoAsk` | Ze zařízení {{name}} byla přidána další zařízení. Odebrat i je? | Other devices were added from {{name}}. Remove them too? |
| `remove.dropsLine_one` | Synchronizovat se přestane i zařízení {{names}}. | {{names}} will also stop syncing. |
| `remove.dropsLine_few`, `_other` (cs), `_other` (en) | Synchronizovat se přestanou i zařízení {{names}}. | {{names}} will also stop syncing. |
| `remove.dropsKeep` | Co z toho je vaše, potvrďte nejdřív v seznamu zařízení tlačítkem „Je moje“. | If one of them is yours, confirm it in the device list first, with “It's mine”. |
| `remove.kit.replaced` | Hned potom si uložíte novou záchrannou sadu. Dřívější přestane platit. | Right after, you'll save a new recovery kit. The earlier one stops working. |
| `remove.details` | Podrobnosti | Details |
| `remove.confirmMany_one` | Odebrat {{count}} zařízení | Remove {{count}} device |
| `remove.confirmMany_few`, `_other` (cs), `_other` (en) | Odebrat {{count}} zařízení | Remove {{count}} devices |

Removed from all ten locales: `remove.added`, `remove.keep`. (A plural needs `{{count}}` in some form; `dropsLine` is called with `count` and `names`.)

- [ ] **Step 1: Failing tests** (`RemovalPlanBody.test.tsx`; build plans with a small `plan({...})` factory, render with the Czech locale as `AddedLine.test.tsx` does):

```tsx
it('shows only the staying devices when nothing else applies')                 // no checkbox, no drops line, no kit line; the toggle is there
it('shows a device ticked by default with its tick, in the open')              // addedByRemoving [Pixel], alsoRemove ['pixel'] → checkbox checked, "Přidáno …" under it
it('calls onToggle with the device id when its box is clicked')
it('names a device that drops out and offers Je moje only by sentence')        // lateVouch → dropsLine + dropsKeep; no button with the text "Je moje"
it('leaves the Je moje sentence out when no drop-out can be kept')             // unverified only
it('keeps reasons and who-added-whom behind Podrobnosti')                      // not visible; after clicking the toggle: dropReason, "ze zařízení iPhone", recentNote, inHand
it('says in the open that a new kit follows, and why only in Podrobnosti')     // replacesKit creatorRemoved
it('says nothing about the kit in the open when a new kit was asked for')      // replacesKit asked
it('stays open when the plan changes')                                         // open, rerender with another plan → still open
```

- [ ] **Step 2: `npm test -- RemovalPlanBody` — fail. Step 3: Implement the component, use it in `RemoveDeviceDialog`, add and remove the texts. Step 4: `npm test`, `npm run typecheck`, `npm run lint` pass. Step 5: Commit** (`feat(sync): the removal dialog asks one question; reasons move behind Podrobnosti`).

### Task 3: The phone sheet

**Files:**
- Create: `src/mobile/components/sync/RemovalPlanBlock.tsx`, `src/mobile/components/sync/RemovalPlanBlock.test.tsx`
- Modify: `src/mobile/components/sync/RemoveDeviceSheet.tsx` (the same block, the footer's confirm label, the `keep` handler)

**Interfaces:**
- Consumes: Task 1's helpers, Task 2's keys, `AlsoRemoveList` (unchanged: it renders the checkboxes with `AddedLine`; in the open it is given a prop to show the date only).
- Produces: `export function RemovalPlanBlock(props: { plan: RemovalPlan; name: string; alsoRemove: readonly string[]; onToggle: (id: string) => void }): JSX.Element` with the same content and order as Task 2's body in the phone's type scale. "Podrobnosti" is a full-width row with `aria-expanded` that unfolds in place (the pattern of `mobile/components/UpkeepCard.tsx`), at least 44 pt high.
- `AlsoRemoveList` gains `issuer?: boolean` (default `true`); `false` renders `remove.addedRowNoIssuer` for every row. `NewKitSheet` keeps the default.

- [ ] **Step 1: Failing tests:** the nine of Task 2, for the block, plus `it('gives the toggle a 44 pt target and aria-expanded')`.
- [ ] **Step 2: fail. Step 3: Implement. Step 4: all checks pass. Step 5: Commit** (`feat(sync): the phone's removal sheet follows the dialog`).

### Task 4: The "Zkontrolujte" row asks a question

**Files:** Modify `src/components/settings/sync/DeviceRow.tsx`, `src/mobile/components/sync/DeviceSheet.tsx` (both append `devices.check.keepNote` today), `src/i18n/locales/*/deviceSync.json`. Test: `src/i18n/locales.test.ts` (existing), `src/utils/sync-devices.test.ts` if `checkReasonKey` changes (it does not).

| Key | cs | en |
|---|---|---|
| `devices.check.lateVouch` | Přidalo ho zařízení {{by}}, které už ve vaší synchronizaci není. Poznáváte ho? Dokud ho nepotvrdíte, při příštím odebrání zařízení se přestane synchronizovat. | {{by}} added it, and {{by}} is no longer in your sync. Do you recognise it? Unless you confirm it, it stops syncing the next time you remove a device. |
| `devices.check.lateVouchNoName` | Přidalo ho zařízení, které už ve vaší synchronizaci není. Poznáváte ho? Dokud ho nepotvrdíte, při příštím odebrání zařízení se přestane synchronizovat. | It was added by a device that is no longer in your sync. Do you recognise it? Unless you confirm it, it stops syncing the next time you remove a device. |

Removed from all ten locales: `devices.check.keepNote`; the two components stop appending it.

- [ ] **Step 1: Change the texts and the two call sites. Step 2: `npm test`, `npm run typecheck`, `npm run lint` pass; `grep -rn "keepNote\|remove.keep\|remove.added'" src` finds nothing. Step 3: Look at both screens in the running app with a profile that has a device to remove (README of the launch folder says how to run on the screenshot profile; with sync unreleased use a development build): the dialog at its default width and the sheet at 360 dp, Czech and German. Step 4: Commit** (`feat(sync): a device added by one that has left is asked about in plain words`).
