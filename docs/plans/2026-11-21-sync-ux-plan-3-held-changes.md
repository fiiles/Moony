# Sync UX, plan 3: a held change without a dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A change of another device that is held (missing, waiting for a parent, or dated more than ten years ahead) is skipped by the device itself after three days and filled in from a later copy of the data as today; the two "Přeskočit" dialogs, their command and their password go, and a quiet line says so while a skipped change is still missing here (decisions S2 and S2a).

**Architecture:** The held record counts the distinct days on which a round found it standing, so a change of this device's clock cannot bring the skip forward by more than a day. A normal round skips every hold that is due, unless a held device chain or a server that went back stands. The skip itself, its mark in uploaded copies and the filling-in (`heal_missed`) are unchanged. The status gains one field for the quiet line.

**Tech Stack:** Rust (`src-tauri/src/services/sync/chain/gaps.rs`, `engine/mod.rs`, `engine/runtime.rs`, `view.rs`, `state.rs`; `commands/sync_gaps.rs`; `models/sync.rs`), TypeScript/React (`src/components/settings/sync/`, `src/mobile/`, `src/utils/device-sync-problem.ts`), i18n JSON in ten locales.

**Spec:** `docs/specs/2026-11-21-sync-ux-simplify-design.md` §3 (approved 2026-11-21, S2, S2a = 3 days), §6. This reverses an alternative ADR 0027 rejected by name; the ADR that records it is written in plan 4, with the rest of this design. Build before plan 4, which gives the held state its label and its "Podrobnosti".

## Global Constraints

- Sync stays behind `feature::RELEASED = false`. Never push; never `git stash`.
- `cargo test` by filter only, from `src-tauri/`; `cargo fmt`, `cargo clippy --lib --tests -- -D warnings` before each commit. No `.unwrap()` outside tests. `npm test`, `npm run typecheck`, `npm run lint` before each commit that touches TypeScript.
- The wire contract is `shared/schema.ts`: the seven steps of `docs/standards/type-contract.md` for every change.
- Exact values from the spec: a hold is skipped after **3 days** (`GAP_SKIP_AFTER_SECS = 3 * 86_400`) **and** after rounds on **3 distinct days** of this device's calendar found it standing (`GAP_SKIP_AFTER_DAYS = 3`); never while a held device chain (`quarantined`) or `serverWentBack` stands; a change held for a parent soon after a skip is due at once, and "soon" stays 14 days after a skip made on this device (`PARENT_INHERITS_SECS = 14 * 86_400`, today's value under a new name); the quiet line is in the open for 30 days after the skip (`MISSED_LINE_SECS = 30 * 86_400`).
- The sync server is not changed. No migration: the held record is JSON in `app_config`.
- What a skip does is not changed: `set_head`, `state::note_skipped_miss`, `state::note_local_skip`, the miss in the header of uploaded snapshots, `heal_missed`. No security test of those is weakened; each new security test is written first and seen failing for its reason.
- Czech and English texts are the spec's §3.4, verbatim; every key in all ten locales; `src/i18n/locales.test.ts` passes.

## Review Focus

1. The device's clock is set a month forward one minute after a change was first held: no skip in that round, nor in the next on the same new day.
2. A phone that is opened once a week: the hold is skipped at the third opening, not before, and the status says "waiting" until then with nothing to press.
3. The clock is set back after the first sighting: nothing is counted, nothing panics, the hold stays.
4. Two devices' holds become due in one round: both are skipped, both devices' later changes apply in the next round, and one line shows.
5. A held device chain appears while a hold is waiting: no skip, however long it lasts; the chain's own state shows.
6. A held record written before this change (no day count in its JSON): it reads as seen on one day and waits its three days from now on.
7. A repair's own rounds (`RoundMode::Drain`) never skip.
8. The miss is filled in by a clean copy: the line goes without anyone acting; a miss inherited from a copy (no skip made here) never shows the line in the open.

---

### Task 1: The hold counts its days and knows when it is due

**Files:** Modify `src-tauri/src/services/sync/chain/gaps.rs`. Test: `src-tauri/src/services/sync/engine/tests/gap_skip.rs`, `gap_skip_miss.rs`, `clocks.rs` (the tests that skip at 14 days are rewritten for the new rule).

**Interfaces:**
- Produces:

```rust
pub const GAP_SKIP_AFTER_SECS: i64 = 3 * 86_400;
pub const GAP_SKIP_AFTER_DAYS: u32 = 3;
pub const PARENT_INHERITS_SECS: i64 = 14 * 86_400;

// HeldGap gains:
pub days_seen: u32,
impl HeldGap {
    /// The earliest moment the hold can be due (`since + GAP_SKIP_AFTER_SECS`). Replaces `skippable_at`.
    pub fn skips_at(&self) -> i64;
    /// Due: held for `GAP_SKIP_AFTER_SECS` and seen standing on `GAP_SKIP_AFTER_DAYS` distinct days.
    pub fn due(&self, now: i64) -> bool;
}
/// Skips every hold that is due at `now`; returns the devices whose hold was skipped (a hold that
/// healed meanwhile is forgotten and not counted).
pub fn skip_due(conn: &Connection, now: i64) -> Result<Vec<DeviceId>>;
```

- `Stored` gains `#[serde(default = "one")] days: u32` and `#[serde(default)] day: i64` (the day number `now.div_euclid(86_400)` of the last sighting that was counted). In `note`: a new record starts at `days = 1`; a record that exists counts one more day when today's number is **greater** than `day`, before the early return for `held_seq <= meta.seq`; a new `Parent` record that takes its `since` from a local skip starts at `days = GAP_SKIP_AFTER_DAYS`, and that inheritance uses `PARENT_INHERITS_SECS`.
- `skip_missing_change` and `NOT_SKIPPABLE_YET` go; the body of the skip becomes private and is called by `skip_due` for each due hold, each in its own savepoint.

- [ ] **Step 1: Failing tests**

```rust
#[tokio::test] async fn a_hold_is_not_due_before_three_days()                         // sightings at NOW, NOW+DAY, NOW+2*DAY; skip_due(NOW+3*DAY-1) == []
#[tokio::test] async fn a_hold_seen_on_three_days_is_skipped_after_three_days()       // pull at NOW, +1, +2 days; skip_due(NOW+3*DAY) == [B]; the next pull applies B's later envelopes; skipped_miss is set
#[tokio::test] async fn a_forward_jump_of_the_clock_does_not_skip()                   // first held at NOW; pull at NOW+30*DAY; skip_due(NOW+30*DAY) == [] (two days seen)
#[tokio::test] async fn a_second_round_on_the_same_day_counts_nothing()
#[tokio::test] async fn a_clock_set_back_counts_nothing_and_holds()                   // pull at NOW-5*DAY after NOW: days_seen stays 1, skip_due == []
#[tokio::test] async fn a_device_opened_once_a_week_skips_at_its_third_opening()      // NOW, +7, +14 days
#[tokio::test] async fn a_record_from_before_the_day_count_reads_as_one_day()         // stored JSON without days/day
#[tokio::test] async fn a_parent_hold_soon_after_a_skip_is_due_at_once()              // the existing inheritance test, with due() in place of skippable_at
#[tokio::test] async fn a_far_future_change_is_skipped_the_same_way_and_releases_the_rest()
#[tokio::test] async fn two_due_holds_are_skipped_in_one_call()
#[tokio::test] async fn a_hold_that_healed_meanwhile_is_forgotten_not_skipped()       // the missing envelope arrives; skip_due == [], no skipped_miss
```

- [ ] **Step 2: `cargo test --lib gap_skip clocks::` — the new ones fail. Step 3: Implement. Step 4: `cargo test --lib gap_skip gaps:: clocks::` pass (rewrite the 14-day tests; none is deleted without a successor that asserts the same protection). Step 5: Commit** (`feat(sync): a held change counts the days it was seen and knows when it is due`).

### Task 2: A round skips what is due

**Files:** Modify `src-tauri/src/services/sync/engine/mod.rs` (`RoundReport`, `run_round_into` or `round_steps`), `src-tauri/src/services/sync/engine/runtime.rs` (the loop). Test: `src-tauri/src/services/sync/engine/tests/gap_skip.rs`, `gaps.rs`, `went_back.rs`.

**Interfaces:**
- Consumes: Task 1's `gaps::skip_due`.
- `RoundReport` gains `pub skipped: Vec<DeviceId>`. After the round's pull, in `RoundMode::Normal` only, when the pull's report holds a gap or an ahead hold, `report.held == 0` and `state::vault_went_back_at(conn)?` is `None`: `report.skipped = gaps::skip_due(conn, now)?`, under the round's own lock. A round that skipped anything is followed by the next round at once (the way the loop already runs again without its wait); that round applies the held envelopes.
- `problem_of_pull` and the order of precedence are unchanged.

- [ ] **Step 1: Failing tests**

```rust
#[tokio::test] async fn a_round_skips_a_due_hold_and_the_next_round_applies_what_was_held()   // run_round at NOW, +1, +2, +3 days; the fourth reports skipped == [B]; a fifth round: applied > 0, problem None
#[tokio::test] async fn no_skip_while_a_device_chain_is_held()                                // quarantine + a due gap → skipped empty, problem Quarantined
#[tokio::test] async fn no_skip_while_the_server_went_back()
#[tokio::test] async fn a_drain_round_never_skips()                                           // RoundMode::Drain
#[tokio::test] async fn a_skipped_miss_is_healed_by_a_clean_snapshot_without_anyone_asked()   // the existing heal test, driven by rounds only
```

- [ ] **Step 2: fail. Step 3: Implement. Step 4: `cargo test --lib gap_skip gaps:: went_back` pass. Step 5: Commit** (`feat(sync): a round skips a change held for three days; nobody is asked`).

### Task 3: The status, and the command goes

**Files:**
- Modify: `src-tauri/src/services/sync/view.rs` (`Extras`, `extras`), `src-tauri/src/services/sync/engine/status.rs` (both places that build `SyncStatus`), `src-tauri/src/models/sync.rs` (`SyncStatus`, `HeldGapView`, new `SyncMissedChanges`), `src-tauri/src/commands/sync_gaps.rs` (the skip command goes; `sync_held_gaps` stays), `src-tauri/src/lib.rs` (registration), `src-tauri/src/commands/sync.rs` (the two source-scan tests that name `sync_skip_missing_change`), `src-tauri/src/bindings.rs`, `shared/schema.ts`, `shared/generated-types.ts` (regenerated), `src/lib/tauri-api.ts`, `src/hooks/use-device-sync-mutations.ts`
- Modify: `src/i18n/locales/*/common.json` (`validation.syncGapNotSkippableYet` goes)
- Test: the tests in `view.rs`

**Interfaces:**
- `SyncStatus` gains `missed_changes: Option<SyncMissedChanges>` (`"missedChanges"`), `Some` while `state::skipped_miss` stands; `pub struct SyncMissedChanges { #[serde(rename = "skippedAt")] pub skipped_at: Option<i64> }` — when this device made its newest skip (`state::local_skip`), `None` for a miss inherited from a copy. `None` while sync is off.
- `HeldGapView.skippable_at` becomes `skips_at` (`"skipsAt"`).
- `deviceSyncApi.skipMissingChange` and the mutation `skipMissingChange` go.

- [ ] **Step 1: Failing tests:** `a_skipped_miss_shows_in_the_status_with_when_it_was_skipped`, `an_inherited_miss_shows_without_a_time`, `a_healed_miss_is_gone_from_the_status`, `the_view_names_the_device_and_the_day_it_will_be_skipped` (the existing view test, renamed field).
- [ ] **Step 2: fail. Step 3: Implement; seven steps for the wire. Step 4: `cargo test --lib view::tests gap_skip` pass; the registration and guarded-change scans in `commands/sync.rs` pass without the removed command; `cargo test generate_bindings -- --ignored` leaves no diff. Step 5: Commit** (`feat(sync): the status says a skipped change is still missing; the skip command goes`).

### Task 4: The two shells

**Files:**
- Delete: `src/components/settings/sync/SkipMissingChangeDialog.tsx`
- Modify: `src/components/settings/sync/SyncProblemAlert.tsx`, `SyncStatusCard.tsx`; `src/mobile/components/sync/SyncStatusBlock.tsx`, `src/mobile/pages/settings/SyncSection.tsx` (the `skipping` state, `skipNow`, the password sheet opened for it); `src/utils/device-sync-problem.ts`; `src/i18n/locales/*/deviceSync.json`
- Test: `src/utils/device-sync-problem.test.ts`

**Interfaces:**
- Consumes: Task 3's `missedChanges` and `skipsAt`.
- `device-sync-problem.ts`: `gapSkippable`, `skippableGap`, `firstSkippableAt`, `skipGapTexts` and the action `'skipMissing'` go; `problemAction` loses its third parameter and returns `'none'` for `gap` and `clockAhead`; `problemTextKey` returns `null` for `clockAhead` (its old text promised a manual skip; the label alone shows in the popover until plan 4). New:

```ts
/** The sentence in the open for a held change: its `deviceSync` key and the device's name. */
export function heldOpenText(gap: HeldGapView): { key: 'status.wait.heldChanges' | 'status.wait.heldDate'; device: string }
/** The oldest held change of the problem's kind, or null. */
export function oldestHeld(problem: SyncProblem, gaps: readonly HeldGapView[] | undefined): HeldGapView | null
/** Whether the quiet "some changes didn't make it here" line is in the open at `now` (unix seconds): a skip made here less than 30 days ago. */
export function missedLineShown(missed: SyncStatus['missedChanges'], now: number): boolean
export const MISSED_LINE_SECS = 30 * 86_400;
```

- Both shells: for `gap` and `clockAhead` the panel's body is `heldOpenText` of `oldestHeld` (today's `status.problem.gap` while the list is loading), with no button; under the status row, the line `status.note.missed` while `missedLineShown`.

| Key | cs | en |
|---|---|---|
| `status.wait.heldChanges` | Část změn ze zařízení {{device}} sem zatím nedorazila. Všechno ostatní se synchronizuje a Moony to zkouší dál. | Some changes from {{device}} haven't arrived here yet. Everything else syncs, and Moony keeps trying. |
| `status.wait.heldDate` | Změna ze zařízení {{device}} má chybné datum, a proto se tu zatím nepoužila. Zkontrolujte na zařízení {{device}} datum a čas. | A change from {{device}} carries a wrong date, so it hasn't been used here yet. Check the date and time on {{device}}. |
| `status.note.missed` | Část změn z jiného zařízení se sem nedostala. Moony je doplní sama, jakmile je nahraje některé z vašich zařízení. | Some changes from another device didn't make it here. Moony fills them in by itself once one of your devices uploads them. |

Removed from all ten locales: the whole `skipGap` group; `alert.gap.skip` (its plural forms), `alert.gap.skipFrom`, `alert.clockAhead.skip`, `alert.clockAhead.skipFrom`; `status.problem.clockAhead`. `alert.gap.missing`, `alert.gap.waiting`, `alert.clockAhead.text`, `.textFar` stay: plan 4 shows them in "Podrobnosti".

- [ ] **Step 1: Failing tests**

```ts
it('offers nothing for a held change, however long it has waited')            // problemAction('gap', true) === 'none'; same for clockAhead
it('names the device of the oldest held change in the open sentence')         // missing → heldChanges; ahead → heldDate; a device without a name → the start of its ID
it('picks only holds of the problem\'s kind')                                 // gap: missing and parent; clockAhead: ahead
it('shows the missed line for 30 days after a skip made here')                // skippedAt = now - 29 days → true; 31 days → false
it('never shows the missed line in the open for an inherited miss')           // skippedAt null → false
it('shows no line without a miss')
```

- [ ] **Step 2: fail. Step 3: Implement; texts in ten locales. Step 4: `npm test`, `npm run typecheck`, `npm run lint` pass; `grep -rn "skipGap\.\|skipMissing\|SkipMissingChange\|syncGapNotSkippableYet" src src-tauri/src shared` finds nothing. Step 5: Commit** (`feat(sync): no dialog asks to skip a change; a quiet line says what is still missing`).

### Task 5: Write it down

**Files:** Modify the module doc of `src-tauri/src/services/sync/chain/gaps.rs` (it also says the server cannot prune while a change is held, which is not so: the server prunes by age and by the newest copy alone), the doc comments of `HeldGapView` and `SyncProblem::ClockAhead` in `models/sync.rs` and of `commands/sync_gaps.rs`, `docs/architecture/database.md` (the `sync.held_gap.<device hex>` and skipped-miss bullets), `docs/architecture/overview.md` ("Holds and skipping").

- [ ] **Step 1: Rewrite those paragraphs for the automatic skip (three days, three distinct days, never under a held chain or a server that went back, the parent rule, the quiet line). ADR 0027 is not edited; plan 4's ADR records the change against it. Step 2: `cargo test --lib gap_skip gaps:: clocks:: went_back view::tests`, then `npm test`. Step 3: Commit** (`docs(sync): a held change is skipped by the device itself`).
