# Sync UX, plan 2: the device list is the record Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A removal, a new device and a new recovery kit made by another device are read from the device list, marked as news until the person has had the list in front of them and seven days more; the dismissable boxes for them go, and a box stays only where the person has to act (decision S4).

**Architecture:** A small Local store (`sync.list_news`) records what is news and when the list was first shown with it; it is written where the two notices are written today (a newly pinned device, a picked-up key change) and read by the device list and the kit's row. Showing the list calls one command, which stamps the news as shown and clears the information-only notices the popover still reads. The wire gains two booleans and one date; no migration.

**Tech Stack:** Rust (`src-tauri/src/services/sync/` `news.rs` new, `devices.rs`, `identity/trust.rs`, `rekey/pickup.rs`, `view.rs`, `state.rs`; `commands/sync_devices.rs`; `models/sync.rs`), TypeScript/React (`src/components/settings/sync/`, `src/mobile/components/sync/`, `src/components/shell/`, `src/utils/`), i18n JSON in ten locales.

**Spec:** `docs/specs/2026-11-21-sync-ux-simplify-design.md` §5 (approved 2026-11-21, S4 with the four boxes of §5.3), §6. Independent of plans 1, 3 and 4; plan 1's reworded "Zkontrolujte" text is what a late-vouch device's row shows once its box is gone, so build plan 1 first.

## Global Constraints

- Sync stays behind `feature::RELEASED = false`. Never push; never `git stash`.
- `cargo test` by filter only, from `src-tauri/`; `cargo fmt`, `cargo clippy --lib --tests -- -D warnings` before each commit. No `.unwrap()` outside tests. `npm test`, `npm run typecheck`, `npm run lint` before each commit that touches TypeScript.
- The wire contract is `shared/schema.ts` (hand-written): the seven steps of `docs/standards/type-contract.md` for every change (per-field `#[serde(rename)]`, `bindings.rs`, `cargo test generate_bindings -- --ignored` leaves no diff, `src/lib/tauri-api.ts`).
- Exact values from the spec: the mark lasts until the list was shown **and 7 days after** (`NEWS_MARK_SECS = 7 * 86_400`); "shown" means Settings → Sync was on screen with the device list loaded; there is no button that dismisses news; a former device's row is listed while it is news, whatever its age.
- News is: a device this device pinned that it did not add itself (the existing rule of `trust::note_new_devices`: not this device, issuer not this device, kind `Paired` or `RecoveryKit`); a device another device removed; a recovery kit another device made. A re-join is not news. All times are this device's clock.
- Boxes that stay, unchanged in behaviour: `kit.used`; a device that joined with the recovery kit (`notice.newDevice.kit*`); `notice.overrun` (reworded); `notice.notDone.changed`, `.refused`, `.kit`; "Data jsou zpět"; the notice on a removed device.
- Czech and English texts are the spec's §5.3, verbatim; every key in all ten locales; `src/i18n/locales.test.ts` passes. Glossary's forbidden words stay out.
- No existing security assertion is weakened: the kit-join box, `kitUsed` and the overrun box keep their buttons and their stores.

## Review Focus

1. A device that was offline for ten days learns today that a device was added nine days ago: the row is marked from today, until the list is shown and seven days more.
2. Settings → Sync is opened while the list is still loading, or with sync off: nothing is stamped as shown before rows are on screen.
3. Two removals by another device before the person looks: both former rows are news; "Dřívější zařízení" is open.
4. A removed device's row was unseen for 40 days: it is still listed, and stays for the seven days after it was shown, then goes.
5. The person adds a device from this device, or this device connects again: no news here.
6. A device that is news is renamed, removed or hidden: its news entry follows the row and is dropped with it; nothing is left that names a device no longer listed.
7. The top bar: the lines for a removal and for new devices show until the list was shown, then go without a click; the lines for the security boxes show while their boxes do.

---

### Task 1: The news store

**Files:** Create `src-tauri/src/services/sync/news.rs` (declare it in `services/sync/mod.rs`). Modify `src-tauri/src/services/sync/state.rs` (the list of Local keys cleared when sync is turned off, next to `HIDDEN_DEVICES_KEY`). Test: unit tests in `news.rs`.

**Interfaces:**
- Produces:

```rust
pub const NEWS_KEY: &str = "sync.list_news";
pub const NEWS_MARK_SECS: i64 = 7 * 86_400;
pub const MAX_NEWS: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum NewsKind { #[serde(rename = "added")] Added, #[serde(rename = "removed")] Removed, #[serde(rename = "kit")] Kit }

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct News {
    #[serde(rename = "kind")] pub kind: NewsKind,
    /// The device's hex ID; `None` for the kit.
    #[serde(rename = "device")] pub device: Option<String>,
    /// When this device learned of it.
    #[serde(rename = "at")] pub at: i64,
    /// When the list was first shown with it.
    #[serde(rename = "shownAt", default)] pub shown_at: Option<i64>,
}

/// Records news; an entry of the same kind and device is replaced. Past `MAX_NEWS` the oldest shown ones go first.
pub fn note(conn: &Connection, kind: NewsKind, device: Option<DeviceId>, now: i64) -> Result<()>;
/// Stamps every unseen entry as shown at `now`. Returns how many it stamped.
pub fn shown(conn: &Connection, now: i64) -> Result<usize>;
/// The entries still marked at `now` (unseen, or shown less than `NEWS_MARK_SECS` ago); the others are dropped from the store.
pub fn current(conn: &Connection, now: i64) -> Result<Vec<News>>;
pub fn is_news(news: &[News], kind: NewsKind, device: Option<&str>) -> bool;
pub fn is_unseen(news: &[News], kind: NewsKind, device: Option<&str>) -> bool;
/// Drops the entries of `device` (it left the list for good).
pub fn forget(conn: &Connection, device: DeviceId) -> Result<()>;
```

  Stored as a JSON array under `NEWS_KEY` through `state::config_text` / `state::set_config_text`; an empty list clears the key. A value that does not parse reads as no news.

- [ ] **Step 1: Failing tests**

```rust
#[test] fn news_is_marked_until_shown_and_seven_days_after()      // note at NOW; current(NOW+40*DAY) has it; shown(NOW+40*DAY); current(+46 days) has it; current(+47 days and a second) does not, and the key is gone
#[test] fn showing_stamps_only_what_was_unseen()                  // shown twice: the second returns 0 and keeps the first shown_at
#[test] fn the_same_device_and_kind_is_one_entry()                // note twice → one entry, unseen again, at = the second time
#[test] fn the_kit_is_news_without_a_device()
#[test] fn past_the_cap_shown_entries_go_before_unseen_ones()
#[test] fn forgetting_a_device_drops_its_entries_only()
#[test] fn a_value_that_does_not_read_is_no_news()
#[test] fn turning_sync_off_forgets_the_news()                    // state::disable
```

- [ ] **Step 2: `cargo test --lib news::` — fail. Step 3: Implement. Step 4: pass. Step 5: Commit** (`feat(sync): a store for what is news in the device list`).

### Task 2: What writes news

**Files:** Modify `src-tauri/src/services/sync/identity/trust.rs` (`note_new_devices`), `src-tauri/src/services/sync/rekey/pickup.rs` (`adopt`, where `write_key_change_notice` is called). Test: `src-tauri/src/services/sync/identity/trust_tests.rs`, `src-tauri/src/services/sync/engine/tests/` (the file that tests the pickup's notice; find it by `key_change_notice`).

**Interfaces:**
- Consumes: Task 1's `news::note`.
- `note_new_devices` calls `news::note(conn, NewsKind::Added, Some(device), now)` for exactly the devices it writes a notice for. `adopt` calls `news::note(conn, NewsKind::Removed, Some(device), now)` for each device the picked-up change removed (their IDs, which `adopt` has; the notice stores names) and `news::note(conn, NewsKind::Kit, None, now)` when the change replaced the kit. The device that made a change picks nothing up, so it gets no news of its own change.

- [ ] **Step 1: Failing tests**

```rust
#[test] fn a_device_another_one_added_is_news_and_one_this_device_added_is_not()
#[test] fn a_device_that_joined_with_the_kit_is_news()
#[test] fn a_rejoin_is_not_news()
#[tokio::test] async fn a_removal_by_another_device_is_news_for_each_removed_device()   // fixture three(): B removes C; A picks up → news Removed(C) on A, none on B
#[tokio::test] async fn a_new_kit_by_another_device_is_news_for_the_kit()
#[tokio::test] async fn two_removals_before_looking_are_two_entries()
```

- [ ] **Step 2: fail. Step 3: Implement. Step 4: pass; `cargo test --lib trust_tests` and the pickup tests stay green. Step 5: Commit** (`feat(sync): a pinned device and a picked-up removal are recorded as news`).

### Task 3: The list, the kit and the command

**Files:**
- Modify: `src-tauri/src/services/sync/devices.rs` (`list_devices`, `hide_former_devices`), `src-tauri/src/services/sync/view.rs` (`extras`: the kit, `removal_not_done`, `new_devices`; `dismiss_notice`), `src-tauri/src/models/sync.rs` (`SyncDevice`, `SyncKitInfo`, `SyncNoticeKind`), `src-tauri/src/commands/sync_devices.rs`, `src-tauri/src/lib.rs` (register), `src-tauri/src/bindings.rs` if a type is added, `shared/schema.ts`, `shared/generated-types.ts` (regenerated), `src/lib/tauri-api.ts`, `src/hooks/use-device-sync-mutations.ts`
- Test: `src-tauri/src/services/sync/devices_tests.rs`, the tests in `view.rs`

**Interfaces:**
- `SyncDevice` gains `added_at: Option<i64>` (`"addedAt"`: `TrustEntry::pinned_at`, `None` without a trust entry) and `is_news: bool` (`"isNews"`: an `Added` entry for an active or "Zkontrolujte" row, a `Removed` entry for a former row). `SyncKitInfo` gains `is_news: bool` (`"isNews"`).
- `list_devices`: a former row is skipped for age (`FORMER_LISTED_SECS`) only when it is not news; a row that leaves the list for age has its news forgotten. `hide_former_devices` skips a device whose news is unseen.
- `#[tauri::command] pub async fn sync_list_shown(app: AppHandle, db: State<'_, Database>) -> Result<()>`: `require_feature`, then in one connection: `news::shown(conn, now)`; delete `state::KEY_CHANGE_NOTICE_KEY`; `trust::dismiss_new_devices` for every stored new-device notice that is not `via_kit`; delete `state::REMOVAL_NOT_DONE_KEY` when the stored notice is `already_removed` and not `kit_replaced`. No password, no server. TypeScript: `deviceSyncApi.listShown()`, mutation `listShown` in `useDeviceSyncMutations` whose success invalidates `device-sync-devices` and the status.
- `view::extras`: `new_devices` keeps only `via_kit` entries (the others are rows now); `removal_not_done` is `None` for `already_removed && !kit_replaced`. `removal_notice` and the stored plain notices stay until `sync_list_shown`, for the popover.
- `SyncNoticeKind::Removal` and its arm of `dismiss_notice` go (nothing dismisses it by hand); the TS union loses `'removal'`.

- [ ] **Step 1: Failing tests**

```rust
#[test] fn the_list_marks_an_added_device_as_news_and_carries_when_it_was_first_verified()   // isNews, addedAt == pinned_at != joined_at
#[test] fn a_former_row_that_is_news_outlives_thirty_days()                 // state_at = NOW-40*DAY, unseen → listed, isNews
#[test] fn a_former_row_goes_seven_days_after_it_was_shown_and_its_news_with_it()
#[test] fn an_unseen_former_row_is_not_hidden_by_hide_all()
#[test] fn showing_the_list_clears_the_plain_notices_and_keeps_the_kit_join_one()   // key_change_notice gone; new_devices keeps via_kit only
#[test] fn a_removal_someone_else_finished_is_not_a_notice()                // already_removed → extras.removal_not_done None, key deleted by list_shown
#[test] fn a_new_kit_by_another_device_marks_the_kit()                      // recovery_kit.is_news
```

- [ ] **Step 2: fail. Step 3: Implement; seven steps for the wire. Step 4: pass; `cargo test generate_bindings -- --ignored` leaves no diff after committing the regenerated file; `npm run typecheck`. Step 5: Commit** (`feat(sync): the device list says what is news; showing it is recorded`).

### Task 4: The desktop list, the kit's row and the boxes

**Files:**
- Modify: `src/components/settings/sync/SyncDevicesCard.tsx`, `DeviceRow.tsx`, `KitRow.tsx`, `NoticeList.tsx`; `src/utils/sync-devices.ts`, `src/utils/sync-notices.ts`, `src/utils/sync-state.ts` (`statusPopoverLines`); `src/i18n/locales/*/deviceSync.json`
- Test: `src/utils/sync-devices.test.ts`, `src/utils/sync-notices.test.ts`, `src/utils/sync-state.test.ts`; new `src/components/settings/sync/DeviceRow.test.tsx`

**Interfaces:**
- Consumes: Task 3's fields and `listShown`.
- `sync-devices.ts`: `export function addedDate(device: SyncDevice): number` (`addedAt ?? joinedAt`: the date `devices.via.*` shows); `export function formerHasNews(former: readonly SyncDevice[]): boolean`.
- `sync-notices.ts`: `newDeviceKind` and `NewDeviceKind` lose `'added'` and `'lateVouch'` (only kit joins are boxes); `removalNoticeText` goes; `removalNotDoneText` loses `'notice.notDone.alreadyRemoved'`.
- `statusPopoverLines`: `PopoverLineKind` gains `'overrun'` and `'removalNotDone'`, in that order after `afterKitJoin` (`popover.line.overrun`, `popover.line.removalNotDone`), from `status.keyChangeOverrun` and `status.removalNotDone`. The lines for `removalNotice` and `newDevices` are unchanged; they end when the list is shown because their stores do. `newDevices` in the status now holds kit joins only, so its line names those.
- `SyncDevicesCard`: once the groups are loaded and hold at least one row, calls `listShown` once per mount (an effect; not while sync is off). "Dřívější zařízení" is `defaultOpen` when `formerHasNews`.
- `DeviceRow`: `Badge` "Nové" (`devices.new`, variant `default`) on an active or "Zkontrolujte" row that is news; the `devices.via.*` date is `addedDate(device)`. A former row gets no badge.
- `KitRow`: badge `kit.newBadge` and the sentence `kit.replacedNote` after the created line while `status.recoveryKit?.isNews`.
- `NoticeList`: the boxes for `status.removalNotice`, for a new device that is not a kit join, and for `notDone` with `alreadyRemoved` go, with their handlers (`keep`, the per-device close of a plain notice).

| Key | cs | en |
|---|---|---|
| `devices.new` | Nové | New |
| `kit.newBadge` | Nová | New |
| `kit.replacedNote` | Dřívější sada už neplatí. | The earlier kit no longer works. |
| `notice.overrun` | Po odebrání zařízení {{date}} sem ještě dorazily změny, které už dorazit neměly, a Moony je použila. Pokud jste zařízení odebrali kvůli krádeži, projděte změny z posledních dní. | After a device was removed on {{date}}, changes that should no longer have arrived still reached this device, and Moony applied them. If you removed that device because it was stolen, go through the changes of the last few days. |
| `notice.overrunNoDate` | Po odebrání zařízení sem ještě dorazily změny, které už dorazit neměly, a Moony je použila. Pokud jste zařízení odebrali kvůli krádeži, projděte změny z posledních dní. | After a device was removed, changes that should no longer have arrived still reached this device, and Moony applied them. If you removed that device because it was stolen, go through the changes of the last few days. |
| `popover.line.overrun` | Po odebrání zařízení dorazily další změny. | More changes arrived after a device was removed. |
| `popover.line.removalNotDone` | Odebrání zařízení se nedokončilo. | Removing a device didn't finish. |

Removed from all ten locales: `notice.removal.removed`, `notice.removal.newKit`, `notice.removal.kitToo`, `notice.newDevice.added`, `notice.newDevice.lateVouch`, `notice.notDone.alreadyRemoved`.

- [ ] **Step 1: Failing tests**

```ts
// sync-devices.test.ts
it('shows the date this device first verified a device, and the joined date without one')
it('says the former group has news when one of its rows does')
// sync-state.test.ts
it('adds a line for changes after a removal and for a removal that did not finish')
it('orders the lines: removed, afterKitJoin, overrun, removalNotDone, removalNotice, newDevices, kitUsed')
// DeviceRow.test.tsx
it('marks an active row that is news with "Nové"')
it('does not mark a former row; its line carries the date and the remover')
it('shows the first-verified date in "Přidáno … ze zařízení …"')
```

- [ ] **Step 2: fail. Step 3: Implement; texts in ten locales. Step 4: `npm test`, `npm run typecheck`, `npm run lint` pass; `grep -rn "notice.removal\|newDevice.added\|newDevice.lateVouch" src` finds nothing. Step 5: Commit** (`feat(sync): removals, new devices and a new kit are read from the device list`).

### Task 5: The phone

**Files:** Modify `src/mobile/components/sync/SyncDeviceRows.tsx`, `DeviceSheet.tsx` (`DeviceSheet` and `FormerDevicesSheet`), `KitSection.tsx`, `SyncNotices.tsx`, and the screen that renders the device rows (`src/mobile/pages/settings/SyncSection.tsx`). Test: new `src/mobile/components/sync/SyncDeviceRows.test.tsx`.

**Interfaces:**
- Consumes: Task 3's fields and `listShown`, Task 4's helpers and keys.
- `SyncDeviceRows`: `RowBadge` "Nové" on a row that is news; the folded "Dřívější zařízení" row carries the same badge when `formerHasNews` (a sheet cannot open by itself; the badge is the phone's form of "opens by itself"). `DeviceSheet`: the "Připojení" value uses `addedDate`. `KitSection`: the badge and `kit.replacedNote`. `SyncNotices`: the same boxes go as on the desktop. `SyncSection` calls `listShown` once the device rows are on screen.

- [ ] **Step 1: Failing tests:** `it('marks a row that is news')`, `it('marks the folded former row when a former device is news')`, `it('marks nothing without news')`.
- [ ] **Step 2: fail. Step 3: Implement. Step 4: all checks pass. Step 5: Look at both shells in a development build with two profiles joined to one test server: add a device from one, open Settings → Sync on the other (mark and popover line; reopen: line gone, mark stays), remove a device from one (former group open on the other). Step 6: Commit** (`feat(sync): the phone's device list marks what is news`).

### Task 6: Write it down

**Files:** Modify `docs/architecture/database.md` (the Local `app_config` keys of sync: add `sync.list_news`), `docs/architecture/overview.md` (the sync section's notices), the module doc of `view.rs` and of `news.rs`.

- [ ] **Step 1: Document the store, who writes it, what "shown" means and the seven days. Step 2: Run by filter `cargo test --lib news:: devices_tests view::tests trust_tests`, then `npm test`. Step 3: Commit** (`docs(sync): the device list as the record of who was added and removed`).
