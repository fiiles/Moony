# Sync UX, plan 4: six states, one repair, "Podrobnosti" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every surface that shows sync (the status row and panel of Settings → Sync on both shells, the top bar's popover, the phone's Settings row) shows one of six person-level states with one sentence and at most one button; "Opravit" and "Synchronizovat znovu" become one repair that asks once when changes could not be sent; today's texts sit behind "Podrobnosti" (decisions S1, S1a, S1b).

**Architecture:** `syncState` in `src/utils/sync-state.ts` becomes the one function: it returns the state, the label, the sentence in the open, the action and the Details texts, and the three surfaces only render what it returns. The backend keeps reporting one problem; it gains when that problem began, and whether a repair for it did not help. The two replace commands become one command with two answers ("done" or "these changes could not be sent").

**Tech Stack:** Rust (`src-tauri/src/services/sync/join.rs`, `impact.rs`, `state.rs`, `engine/status.rs`, `engine/mod.rs`; `commands/sync.rs`; `models/sync.rs`; `services/milestones/upkeep.rs`), TypeScript/React (`src/utils/sync-state.ts`, `src/utils/device-sync-problem.ts`, `src/components/settings/sync/`, `src/components/shell/`, `src/mobile/`), i18n JSON in ten locales.

**Spec:** `docs/specs/2026-11-21-sync-ux-simplify-design.md` §2 (approved 2026-11-21: S1, S1a, S1b), §6, §10. **Built last**: on top of plans 1 to 3 of the same date, on `fix/sync-audit-2` once that branch has reworded the waiting panel (`problem.waiting.body`, no button; `SyncWaitingForRemover { by, since }`, shown from a day as today). The takeover is parked and nothing here depends on it.

## Global Constraints

- Sync stays behind `feature::RELEASED = false`. Never push; never `git stash`.
- `cargo test` by filter only, from `src-tauri/`; `cargo fmt`, `cargo clippy --lib --tests -- -D warnings` before each commit; no `.unwrap()` outside tests. `npm test`, `npm run typecheck`, `npm run lint` before each commit that touches TypeScript. The full Rust suite runs once, in Task 9.
- The wire contract is `shared/schema.ts`: the seven steps of `docs/standards/type-contract.md` for every change.
- The mapping of every status to a state, label, sentence, button and Details text is the spec's §2.4, with three precisions made while planning (recorded in the spec's §11): `keyRotated` without `waitingForRemover` reads "Synchronizuji…" (no new field tells an unverified change apart before the waiting panel does); `internal` waits a day counted from **when the problem began**, not from the last success; a repair is remembered as "did not help" only for `undecryptable`, `invalidChain` and `quarantined`.
- Tone: state 1 as today; state 2 neutral; states 3 to 6 and the waiting panel (a wait of a day or more for another device) red (`stale`). This replaces the ruling of 2026-11-17.
- The backend's order of precedence among problems (`status.rs`, `PullReport::end`) is not changed. A new `SyncProblem` must fail to compile until it is placed.
- No change of protection: no check is removed; the single repair replaces nothing while a change would be left only in the backup without the person's yes to exactly those numbers (the existing consent, `impact.rs`).
- Czech and English texts are the spec's §2.5, verbatim; every key in all ten locales; `src/i18n/locales.test.ts` passes. Labels keep to the length of the English; the phone's row uses the short forms the spec gives.

## Review Focus

1. The server drops in the middle of a repair: the backup is written, nothing is replaced, the dialog says why, and after a restart the panel offers the same single button.
2. Between "N changes could not be sent" and "Opravit přesto" the person edits something: the dialog shows the new numbers and asks again; nothing is replaced under the old ones.
3. The problem clears while the repair dialog or "Podrobnosti" is open (a round succeeded): the dialog stays until closed; the toggle and its content go with the panel, without an error.
4. A device asleep for a week wakes into a passing `internal` error: it reads "Synchronizace čeká", not "repair", for the first day of that error.
5. The phone at 360 dp in German and Polish: the six labels and the row's short forms wrap or fit; no button is cut.
6. A repair is confirmed for `captureBroken` and change tracking breaks again at the next unlock: the panel offers the repair again (its own refusal text covers a tracking that will not start); it never says the fault is on the server.
7. The top bar while the state needs the person: the label, one sentence and "Otevřít nastavení"; no repair, no connect-again from the popover.
8. A lapsed subscription on the phone: the text, and no "Obnovit" (as today).

---

### Task 1: What gets a device past a held device chain

The spec leaves one thing to a test (§10): a repair does not always lift a held chain (`quarantined`), and the code does not say what does.

**Files:** Create `src-tauri/src/services/sync/engine/tests/quarantine_exit.rs` (declare in `engine/tests/mod.rs`). No product code.

- [ ] **Step 1: Write the tests that find out** (fixture as `gaps.rs::a_gap_does_not_hide_a_quarantine` builds a forked author C on device A):

```rust
#[tokio::test] async fn a_repair_from_a_copy_whose_maker_held_no_chain_ends_the_hold_until_c_writes_on_the_other_branch()
#[tokio::test] async fn a_repair_from_a_copy_whose_maker_held_the_chain_keeps_the_hold()
#[tokio::test] async fn removing_c_ends_the_hold_on_a()            // rotate::remove C from B; A picks it up; status problem after the next round
#[tokio::test] async fn c_connected_again_under_a_new_id_syncs_with_a()
```

  Each asserts what the code does today; a test whose expectation turns out wrong is corrected to the observed behaviour and named for it.
- [ ] **Step 2: Record the answer** in this plan's ledger and for Task 9's ADR: does removing the device whose chain forked, and connecting it again, get every device out? **If yes**, Task 5 uses `details.removeForked` as the Details text of "repair did not help" for `quarantined`; **if no**, it uses `details.lastResort`, as for the other two problems.
- [ ] **Step 3: Commit** (`test(sync): what ends a held device chain`).

### Task 2: One repair

**Files:**
- Modify: `src-tauri/src/services/sync/join.rs`, `src-tauri/src/services/sync/impact.rs`, `src-tauri/src/commands/sync.rs` (`sync_repair_device`; `sync_resync_device` goes, with its two mentions in the source-scan tests), `src-tauri/src/commands/sync_backups.rs` (a view fn), `src-tauri/src/lib.rs`, `src-tauri/src/models/sync.rs`, `src-tauri/src/bindings.rs`, `shared/schema.ts`, `shared/generated-types.ts` (regenerated), `src/lib/tauri-api.ts`, `src/hooks/use-device-sync-mutations.ts`
- Modify: `src/i18n/locales/*/common.json` (`validation.syncRepairDrainIncomplete` goes)
- Test: `src-tauri/src/services/sync/engine/tests/repair.rs`, `echo.rs`

**Interfaces:**
- Produces:

```rust
pub enum RepairStep { Done(ReplaceOutcome), Unsent(ReplaceImpact) }

/// The one repair. Without `consent`: backup, change tracking reinstalled, what waits is sent; if all of it
/// went, the data are replaced (`Done`); if not and nothing would stay only in the backup
/// (`pending_items == 0 && pending_batches == 0`), replaced as well; otherwise nothing is replaced,
/// the backup is marked unused and the numbers come back (`Unsent`). With `consent`: replaced
/// under exactly those numbers (today's re-sync), or `validation.syncReplaceImpactChanged`.
pub async fn repair_device<R: Relay, D: ConnAccess>(
    relay: &R, db: &D, consent: Option<ReplaceConsent>, data_dir: &Path, native: &dyn BindingNative, now: i64,
) -> SyncResult<RepairStep>
```

  `repair_capture` and `resync_by_replace` become private steps of it. `DRAIN_INCOMPLETE` no longer reaches a command's result.
- `#[tauri::command] pub async fn sync_repair_device(app: AppHandle, db: State<'_, Database>, password: String, consent: Option<ReplaceConsentView>) -> Result<RepairStepView>`; `pub struct RepairStepView { #[serde(rename = "outcome")] pub outcome: Option<ReplaceOutcomeView>, #[serde(rename = "unsent")] pub unsent: Option<ReplaceImpactView> }`, exactly one of them set.
- TypeScript: `deviceSyncApi.repairDevice(password: string, consent: ReplaceConsentView | null): Promise<RepairStepView>`; the mutation `repairDevice` takes `{ password, consent }`; `resyncDevice` goes.

- [ ] **Step 1: Failing tests**

```rust
#[tokio::test] async fn a_repair_that_sends_everything_replaces_without_a_second_question()          // Done; backup kept or not as today
#[tokio::test] async fn a_repair_that_cannot_send_everything_replaces_nothing_and_returns_the_numbers() // Unsent(impact): pending_items > 0; local data untouched; backup marked unused
#[tokio::test] async fn a_repair_with_nothing_waiting_replaces_even_where_nothing_can_be_sent()      // an undecryptable op in the way, empty outbox → Done
#[tokio::test] async fn a_repair_confirmed_with_the_numbers_replaces_and_keeps_the_backup()          // repair_device(Some(consent)) → Done, kept == true, unsent_*_in_backup_only as shown
#[tokio::test] async fn a_repair_confirmed_with_stale_numbers_is_refused()                           // edit after Unsent → IMPACT_CHANGED, nothing replaced
#[tokio::test] async fn a_repair_reinstalls_change_tracking_on_both_paths()                          // capture broken → Done by consent path, capture works after
```

- [ ] **Step 2: `cargo test --lib repair echo::` — fail. Step 3: Implement; seven steps for the wire; rename or rewrite the existing repair and re-sync tests so each protection they assert is still asserted. Step 4: pass; the scans in `commands/sync.rs` pass; `cargo test generate_bindings -- --ignored` leaves no diff. Step 5: Commit** (`feat(sync): one repair, which asks before a change is left only in the backup`).

### Task 3: When the problem began, and a repair that did not help

**Files:** Modify `src-tauri/src/services/sync/state.rs`, `src-tauri/src/services/sync/engine/status.rs`, `src-tauri/src/services/sync/engine/mod.rs` (where a round's success or error is recorded), `src-tauri/src/commands/sync.rs` (`sync_repair_device`), `src-tauri/src/models/sync.rs`, `shared/schema.ts`, `shared/generated-types.ts`. Test: `src-tauri/src/services/sync/engine/tests/` (new `problem_marks.rs`), the tests in `status.rs`.

**Interfaces:**
- `state.rs`: `pub const PROBLEM_SINCE_KEY: &str = "sync.problem_since";` (JSON `{"problem": <SyncProblem>, "since": i64}`) and `pub const REPAIRED_FOR_KEY: &str = "sync.repaired_for";` (JSON `{"problem": <SyncProblem>, "at": i64}`), both Local, both cleared when sync is turned off and by a join; `pub fn note_problem(conn: &Connection, problem: Option<SyncProblem>, now: i64) -> Result<()>` (keeps `since` while the problem is the same, replaces it when it differs, clears it for `None`; also clears `REPAIRED_FOR_KEY` when `problem` differs from the one it names); `pub fn problem_since(conn: &Connection, problem: SyncProblem) -> Result<Option<i64>>`; `pub fn note_repaired(conn: &Connection, problem: SyncProblem, at: i64) -> Result<()>` (writes only for `Undecryptable`, `InvalidChain`, `Quarantined`); `pub fn repaired_for(conn: &Connection) -> Result<Option<(SyncProblem, i64)>>`.
- A round's end calls `note_problem` with the problem the status will show. `sync_repair_device` reads the status's problem before the repair and calls `note_repaired` after a `Done`.
- `SyncStatus` gains `problem_since: Option<i64>` (`"problemSince"`) and `repair_did_not_help: bool` (`"repairDidNotHelp"`: `repaired_for` names the current problem and a round that ended after the repair reported it). Both `None`/`false` while sync is off.

- [ ] **Step 1: Failing tests**

```rust
#[tokio::test] async fn a_problem_keeps_the_time_it_began_across_rounds_and_restarts()
#[tokio::test] async fn another_problem_starts_its_own_time_and_none_clears_it()
#[tokio::test] async fn a_repair_that_did_not_help_is_said_after_the_first_round_and_not_before()   // quarantined → repair (Done) → status false; round with the hold still there → true
#[tokio::test] async fn a_round_without_that_problem_forgets_the_repair()
#[tokio::test] async fn a_repair_for_broken_tracking_or_an_internal_error_is_never_remembered()
#[tokio::test] async fn turning_sync_off_forgets_both_marks()
```

- [ ] **Step 2: fail. Step 3: Implement. Step 4: pass. Step 5: Commit** (`feat(sync): the status says when a problem began and whether a repair for it helped`).

### Task 4: The reminder follows the states

Not in the spec; it follows from S1a and waits for the owner's yes (asked 2026-11-21). Skip this task without it.

Today `services/milestones/upkeep.rs::sync_stalled` asks for a look at once for every problem that is not `offline`, `relayError` or `rateLimited`. With states that mean "do nothing", it would ask for a look where there is nothing to do.

**Files:** Modify `src-tauri/src/services/milestones/upkeep.rs`. Test: its tests; `src/utils/sync-state-backend-pin.test.ts`.

**Interfaces:**
- `pub(crate) const INTERNAL_WAITS_SECS: i64 = 86_400;` and `pub(crate) const WAITING_PROBLEMS: [SyncProblem; 5] = [Gap, ClockAhead, SecureStorage, KeyRotated, KeyChangeWaiting];`. `sync_stalled` stays quiet for a `WAITING_PROBLEMS` problem unless `sync.waiting_for_remover` is set (the waiting panel shows), and for `Internal` while `problem_since` is less than `INTERNAL_WAITS_SECS` old; everything else as today (transient problems after `SYNC_STALE_DAYS`). `sync_protects` is unchanged.
- The pin test checks both constants against `INTERNAL_WAITS_SECS` and `WAITING_PROBLEMS` exported by `sync-state.ts` (Task 5), the way it pins `SYNC_STALE_DAYS` and `TRANSIENT_PROBLEMS`.

- [ ] **Step 1: Failing tests:** `a_held_change_asks_for_no_look`, `a_wait_for_another_device_asks_for_a_look_only_once_the_waiting_panel_shows`, `an_internal_error_asks_for_a_look_after_a_day`, `a_state_that_needs_the_person_asks_at_once` (captureBroken, newerSchema, keyNotGiven, vaultGone).
- [ ] **Step 2: fail. Step 3: Implement. Step 4: `cargo test --lib milestones::` pass. Step 5: Commit** (`feat(sync): the reminder to look at sync follows the states that need the person`).

### Task 5: The one function, and the texts

**Files:**
- Modify: `src/utils/sync-state.ts`, `src/utils/device-sync-problem.ts`, `src/utils/data-status.ts`; `src/i18n/locales/*/deviceSync.json` (additions and rewordings only; removals in Task 9)
- Test: `src/utils/sync-state.test.ts` (rewritten), `src/utils/device-sync-problem.test.ts`, `src/utils/sync-state-backend-pin.test.ts`

**Interfaces:**
- Consumes: `problemSince`, `repairDidNotHelp` (Task 3); `missedChanges`, `heldOpenText`, `oldestHeld` (plan 3); `waitingForRemover` (`{ by, since }`, as today).
- Produces, in `sync-state.ts`:

```ts
export type PersonState = 'ok' | 'waiting' | 'update' | 'connectAgain' | 'repair' | 'server';
export type SyncStateKind =
  | 'synced' | 'uploading' | 'syncing' | 'firstUpload'                                  // ok
  | 'removing' | 'syncingLong' | 'unreachable' | 'waitingDevice' | 'waitingHere'       // waiting
  | 'update' | 'connectAgain' | 'repair'
  | 'unreachableLong' | 'server' | 'paused';                                            // server ('paused': a lapsed subscription)
export type SyncAction =
  'syncNow' | 'tryAgain' | 'update' | 'connectAgain' | 'repair' | 'renew' | 'turnOffOrRetry' | 'none';
/** A text to render: its `deviceSync` key, its values, and which values are unix seconds to format as dates. */
export interface SyncText { key: string; values?: Record<string, string | number>; dates?: string[] }
export interface SyncStateView {
  state: PersonState;
  kind: SyncStateKind;
  tone: SyncTone;                       // 'fresh' | 'neutral' | 'stale'
  labelKey: string;                     // indicator.<kind>; attachments.uploading for 'uploading'
  rowKey: string;                       // phone.row.<kind>
  days: number;                         // unreachableLong only
  ageFrom: number | null;
  title: SyncText | null;               // the panel's title, where the spec gives one
  open: SyncText[];                     // the sentences in the open, in order
  details: SyncText[];                  // behind "Podrobnosti", in order
  action: SyncAction;
}
export const INTERNAL_WAITS_SECS = 86_400;
export const WAITING_PROBLEMS: readonly SyncProblem[] = ['gap', 'clockAhead', 'secureStorage', 'keyRotated', 'keyChangeWaiting'];
export function syncState(status: SyncStatus | undefined, now: number, held?: readonly HeldGapView[]): SyncStateView | null
```

  `syncProblemState`, `REJOIN_PROBLEMS`, `SyncProblemState`, `isRecentlyOutOfReach` go; `serverOutOfReach`, `TRANSIENT_PROBLEMS`, `SYNC_STALE_DAYS`, `SYNC_SLOW_AFTER_SECS`, `syncAge`, `statusPopoverLines` stay. In `device-sync-problem.ts`: `problemAction`, `offersResync`, `problemTextKey`, `SyncProblemAction` go; the held-change helpers stay. The function ends in a `never` check over `SyncProblem`.
- Rules the table of §2.4 does not spell out: the own-server sentences (`problem.server.askOperator`, `.askRoom`) are appended when `status.ownServer`; `renew` only when not `ownServer`; for a held change `open` is plan 3's `heldOpenText` and `details` is the hold's own text (`alert.gap.missing` with `count`, `device`, `days`; `alert.gap.waiting`; `alert.clockAhead.text` or `.textFar`) followed by `details.heldUntil` with `date = skipsAt`; for a wait of a day or more (`waitingForRemover` set) `title` is `problem.waiting.title` with `by`, `open` is `problem.waiting.body` with `by`, the action is `none` and the tone `stale`; for "repair did not help" `details` is the problem's text and then `details.removeForked` (Task 1 said yes, `quarantined` only) or `details.lastResort`.

New texts (spec §2.5 and §3.4, verbatim cs / en; the spec's table is the source, this is the list of keys): `indicator.waitingDevice`, `indicator.waitingHere`, `indicator.update`, `indicator.connectAgain`, `indicator.repair`, `indicator.server`; `phone.row.` the same six (`waitingHere`: Čeká / Waiting; `connectAgain`: Připojte znovu / Connect again; `repair`: Potřebuje opravit / Needs repairing; the other three as the label); `status.wait.ownChange`, `status.wait.otherDevice`, `status.wait.keepsTrying`; `problem.rejoin.why`; `problem.repair.title`, `.here`, `.stopped`, `.incoming`; `repair.unsent.title`, `repair.unsent.body` (plural), `repair.unsent.confirm`; `problem.repairFailed`; `problem.server.askOperator`, `.full`, `.askRoom`, `.wentBack`; `details.toggle`; `details.heldUntil`; `details.lastResort`. Reworded: `problem.rejoin.body`, `rejoin.description`, `repair.description`, `status.clockAhead`. Only if Task 1 said yes:

| Key | cs | en |
|---|---|---|
| `details.removeForked` | Změny ze zařízení {{device}} se tu nedají použít. Odeberte ho a připojte znovu. | Changes from {{device}} can't be used here. Remove it and connect it again. |

- [ ] **Step 1: Failing tests** (table-driven; `status({...})` factory as in the existing test; `NOW` fixed):

```ts
it.each([
  // [what, status fields, held, → state, kind, tone, open keys, action]
  ['idle',                     {},                                              'ok',           'synced',         'fresh',   [],                                   'syncNow'],
  ['key rotated, no panel',    { phase: 'error', problem: 'keyRotated' },       'ok',           'syncing',        'neutral', [],                                   'syncNow'],
  ['server out of reach 2 d',  { problem: 'offline', lastSuccessAt: NOW-2*DAY },'waiting',      'unreachable',    'neutral', ['status.unreachableNote'],           'tryAgain'],
  ['relay error 2 d',          { problem: 'relayError', lastSuccessAt: NOW-2*DAY },'waiting',   'unreachable',    'neutral', ['status.unreachableNote'],           'tryAgain'],
  ['secure storage',           { problem: 'secureStorage' },                    'waiting',      'waitingHere',    'neutral', ['status.problem.secureStorage'],     'tryAgain'],
  ['own change finishing',     { problem: 'keyChangeWaiting', ownChangeFinishing: true }, 'waiting', 'removing',  'neutral', ['status.wait.ownChange'],            'none'],
  ['another device, < a day',  { problem: 'keyChangeWaiting' },                 'waiting',      'waitingDevice',  'neutral', ['status.wait.otherDevice'],          'none'],
  ['another device, panel',    { problem: 'keyChangeWaiting', waitingForRemover: { by: 'MacBook', since: NOW-2*DAY } }, 'waiting', 'waitingDevice', 'stale', ['problem.waiting.body'], 'none'],
  ['key rotated, panel',       { phase: 'error', problem: 'keyRotated', waitingForRemover: { by: 'MacBook', since: NOW-2*DAY } }, 'waiting', 'waitingDevice', 'stale', ['problem.waiting.body'], 'none'],
  ['held change',              { phase: 'waiting', problem: 'gap' },            'waiting',      'waitingDevice',  'neutral', ['status.wait.heldChanges'],          'none'],   // held: one missing gap of "iPhone"
  ['held for its date',        { phase: 'waiting', problem: 'clockAhead' },     'waiting',      'waitingDevice',  'neutral', ['status.wait.heldDate'],             'none'],
  ['internal, 2 h old',        { problem: 'internal', problemSince: NOW-7200 }, 'waiting',      'waitingHere',    'neutral', ['status.problem.internal', 'status.wait.keepsTrying'], 'tryAgain'],
  ['internal, 25 h old',       { problem: 'internal', problemSince: NOW-25*3600 }, 'repair',    'repair',         'stale',   ['problem.repair.stopped'],           'repair'],
  ['newer app elsewhere',      { problem: 'newerSchema' },                      'update',       'update',         'stale',   ['status.problem.newerSchema'],       'update'],
  ['key not given',            { problem: 'keyNotGiven', rejoinBy: 'iPad' },    'connectAgain', 'connectAgain',   'stale',   ['problem.rejoin.body'],              'connectAgain'],
  ['unauthorized',             { problem: 'unauthorized' },                     'connectAgain', 'connectAgain',   'stale',   ['problem.rejoin.body'],              'connectAgain'],
  ['tracking broken',          { problem: 'captureBroken' },                    'repair',       'repair',         'stale',   ['problem.repair.here'],              'repair'],
  ['held chain',               { problem: 'quarantined' },                      'repair',       'repair',         'stale',   ['problem.repair.incoming'],          'repair'],
  ['held chain, repair failed',{ problem: 'quarantined', repairDidNotHelp: true }, 'server',    'server',         'stale',   ['problem.repairFailed'],             'none'],
  ['out of reach 9 d, own',    { problem: 'offline', lastSuccessAt: NOW-9*DAY, ownServer: true }, 'server', 'unreachableLong', 'stale', ['status.problem.offline', 'problem.server.askOperator'], 'tryAgain'],
  ['lapsed, cloud',            { problem: 'lapsed', ownServer: false },         'server',       'paused',         'stale',   [/* alert.lapsed.* as today */],      'renew'],
  ['lapsed, own server',       { problem: 'lapsed', ownServer: true },          'server',       'paused',         'stale',   ['alert.lapsed.selfHosted'],          'none'],
  ['vault gone',               { problem: 'vaultGone' },                        'server',       'server',         'stale',   ['alert.vaultGone.text'],             'turnOffOrRetry'],
  ['no room, own server',      { problem: 'quotaExceeded', ownServer: true },   'server',       'server',         'stale',   ['problem.server.full', 'problem.server.askRoom'], 'none'],
  ['too large',                { problem: 'snapshotTooLarge' },                 'server',       'server',         'stale',   ['status.problem.snapshotTooLarge'],  'none'],
  ['server went back',         { problem: 'serverWentBack' },                   'server',       'server',         'stale',   ['problem.server.wentBack'],          'none'],
])('%s', ...)
it('puts today\'s exact text behind Podrobnosti')         // keyNotGiven with rejoinBy → details: problem.rejoin.why, problem.rejoin.by {by:'iPad'}; quarantined → status.problem.quarantined; serverWentBack → status.problem.serverWentBack
it('gives a held change its hold\'s text and the day it will be skipped in Podrobnosti')
it('gives every SyncProblem a state')                     // iterate the union's values; none throws, none returns kind undefined
it('returns null while sync is off or being set up')
```

  And in the pin test: `WAITING_PROBLEMS` and `INTERNAL_WAITS_SECS` match `upkeep.rs` (only if Task 4 was built).
- [ ] **Step 2: `npm test -- sync-state` — fail. Step 3: Implement; add and reword the texts in ten locales; keep the old exports the three surfaces still import as thin shims until Tasks 6 to 8 remove their last use (typecheck must pass at every commit). Step 4: `npm test`, `npm run typecheck`, `npm run lint` pass. Step 5: Commit** (`feat(sync): one function says which of six states sync is in`).

### Task 6: Settings → Sync on the desktop

**Files:**
- Create: `src/components/settings/sync/SyncDetails.tsx`, `src/components/settings/sync/SyncDetails.test.tsx`
- Modify: `src/components/settings/sync/SyncStatusCard.tsx`, `SyncProblemAlert.tsx`, `SyncRepairDialogs.tsx` (`ResyncDeviceDialog` and `DRAIN_INCOMPLETE_KEY` go)

**Interfaces:**
- Consumes: `syncState` (Task 5), `useHeldGaps`, `repairDevice` (Task 2), `useUpdater` (`update`, `showPrompt`).
- `export function SyncDetails({ texts }: { texts: SyncText[] }): JSX.Element | null` — nothing for an empty list; otherwise a `Collapsible` with the trigger `details.toggle` and one paragraph per text (dates formatted `long`). No buttons.
- `SyncProblemAlert` renders, for a view whose tone is `stale`: `title`, `open`, the button of `action` (`repair` → `RepairDeviceDialog`; `connectAgain` → `RejoinDialog`; `renew`; `turnOffOrRetry`; `update` → a button that calls `showPrompt` when the updater holds an update, none otherwise), then `SyncDetails`. `SyncStatusCard` renders the label in the view's tone, and under the status row: `open` for a neutral view, `SyncDetails` for it, the reworded `status.clockAhead` as a line (the box goes), plan 3's missed line.
- `export function RepairDeviceDialog({ onClose }: { onClose: () => void })`: step `confirm` (title, `repair.description`, the numbers block, the password) → `repairDevice({ password, consent: null })`; on `unsent` step `unsent` (`repair.unsent.title`, `repair.unsent.body` with `count = pendingItems`, the numbers block with the returned numbers, buttons `repair.unsent.confirm` and Cancel) → `repairDevice({ password, consent: consentOf('resync', unsent) })`; on `validation.syncReplaceImpactChanged` the step shows the fresh numbers and stays. The password is held only in the mutation's variable and the step, and leaves with the dialog.

- [ ] **Step 1: Failing tests** (`SyncDetails.test.tsx`): `it('renders nothing without texts')`, `it('shows the texts only after the toggle is opened')`, `it('formats a date value')`.
- [ ] **Step 2: fail. Step 3: Implement the component and the three files. Step 4: all checks pass; `grep -rn "offersResync\|problemAction\|syncProblemState\|ResyncDeviceDialog" src/components` finds nothing. Step 5: Commit** (`feat(sync): Settings → Sync shows the state, one button and Podrobnosti`).

### Task 7: The top bar

**Files:** Modify `src/components/shell/SyncStatusSection.tsx`, `src/components/shell/DataStatus.tsx`, `src/utils/data-status.ts`. Test: `src/utils/data-status.test.ts`.

**Interfaces:** the section shows the label (red and bold for `stale`), the first text of `open` (for the waiting panel its title), the existing lines, and the button: "Otevřít nastavení" for a `stale` view whose action is not `tryAgain`; otherwise "Synchronizovat" or, for `tryAgain`, "Zkusit znovu". `data-status.ts` reads `tone` and `kind` from the new view; its own states are unchanged.

- [ ] **Step 1: Failing tests:** `data-status.test.ts` cases for a neutral waiting view (the top-bar indicator is not red) and for a `repair` view (red). **Step 2: fail. Step 3: Implement. Step 4: all checks pass. Step 5: Commit** (`feat(sync): the top bar is red only when sync needs the person`).

### Task 8: The phone

**Files:**
- Create: `src/mobile/components/sync/SyncDetailsRow.tsx`, `src/mobile/components/sync/SyncDetailsRow.test.tsx`
- Modify: `src/mobile/components/sync/SyncStatusBlock.tsx` (its `ProblemAlert`), `src/mobile/components/sync/ReplaceConfirmSheet.tsx` (`flow` is `'repair'` only; an `unsent` step as Task 6's), `src/mobile/pages/settings/SyncSection.tsx` (`open` loses `'resync'`, `offerResync` goes), `src/mobile/pages/Settings.tsx` (the row's label and tone)

**Interfaces:** `export function SyncDetailsRow({ texts }: { texts: SyncText[] }): JSX.Element | null` — a row at least 44 pt high with `aria-expanded` that unfolds the texts in place. `SyncStatusBlockProps` loses `offerResync`, `onResync` and `onSkipMissing` (already gone after plan 3); `update` has no button on the phone.

- [ ] **Step 1: Failing tests:** the three of Task 6's `SyncDetails`, for the row, plus the 44 pt target. **Step 2: fail. Step 3: Implement. Step 4: all checks pass; `grep -rn "resync" src/mobile` finds nothing. Step 5: Commit** (`feat(sync): the phone shows the same six states`).

### Task 9: Clean up, break it, write it down

**Files:** Modify `src/i18n/locales/*/deviceSync.json`; create `docs/architecture/decisions/0035-device-sync-what-a-person-meets.md`; modify `docs/architecture/overview.md` (sync status), `docs/design-system/README.md` if it states the red-from-the-first-failure rule, `docs/standards/i18n-glossary.md` only if a new term was coined (none is expected).

- [ ] **Step 1: Remove from all ten locales** what no code reads any more: `indicator.waiting`, `indicator.error`, `phone.row.waiting`, `phone.row.error`, `status.problem.missingParent`, `status.problem.keyNotGiven`, `status.problem.keyChangeUnverified`, `status.problem.lapsed`, `alert.newerSchema`, the `resync` group. Before deleting each, `grep -rn "<key>" src` finds nothing. Remove `'missingParent'` handling that only served its text; the enum variant stays (the wire).
- [ ] **Step 2: Try to break it in a development build**, two profiles on one test server, both shells: pull the network mid-repair; edit between the two repair steps; restart between them; force each state the test server allows (stop the server; block the account; a newer schema; remove a device while the other is offline) and read every label, sentence and Details text in Czech and one long language. Fix what is found, each with a test.
- [ ] **Step 3: ADR 0035** records, with the reasons from the spec: the six states and the tone rule, replacing the ruling of 2026-11-17; the single repair; the automatic skip of a held change, adopting the alternative ADR 0027 rejected, with what it gives up (the spec's §3.5); the removal dialog's two rules; the device list as the record and the four boxes; Task 1's answer about a held device chain; Task 4 if built.
- [ ] **Step 4: Run everything:** `cargo fmt --check`, `cargo clippy --lib --tests -- -D warnings`, the full `cargo test --lib` (about 27 minutes, in the background), `npm test`, `npm run typecheck`, `npm run lint`, `cargo test generate_bindings -- --ignored` with no diff.
- [ ] **Step 5: Commit** (`docs(adr): 0035, what a person meets in sync`).
