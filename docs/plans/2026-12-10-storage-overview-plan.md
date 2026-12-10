# Storage Overview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A card "Úložiště" in Settings (desktop: Data a zálohy; phone: Záloha a přenos) shows how much space the profile takes on this device by kind and, with sync on, how much of the sync server's limit is used, with a quiet notice from 80 %, a red notice when documents and photos wait for room, one line on the sync screens, the top bar, and one system notification when they start waiting and one when nothing waits any more.

**Architecture:** Rust measures the device (a pure service over `&Connection` and paths: the attachment rows against the encrypted store, the database files, the backups Moony made) and reads the sync server's `usage` (a new feature of sync server 1.1) on demand through the existing `Relay` trait; neither touches the sync round. Whether documents and photos wait for room stays the engine's own word (`SyncAttachmentsProblem::NoRoom`, already in `SyncStatus`); a small service turns its edges into "filled" / "cleared" once per episode, with the mark in a Local `app_config` key. The UI reads three queries (`storage-overview`, `space-takers`, `sync-server-usage`) and the sync status; the desktop gains the notification plugin the phone already has.

**Tech Stack:** Rust (Tauri 2, rusqlite/SQLCipher with the attached `files` schema, tokio, reqwest via `services/sync/relay/http.rs`), `tauri-plugin-notification` 2 (vendored), React 19 + TypeScript (React Query, react-i18next, wouter), Vitest.

**Spec:** `docs/specs/2026-12-10-storage-overview-design.md` (§1 what the card shows, §2 where the numbers come from, §3 near and at the limit, §4 phone, §5 out of scope). Server wire shapes: `docs/specs/2026-12-10-sync-server-1-1-design.md` §2.1. Visual references (static HTML, read the markup and the comments): `docs/specs/2026-12-10-storage-overview-prototype.html` (the full desktop card, "Co zabírá místo", "Zálohy uložené v Moony", notifications; its "Kvóta překročena" states that pause the whole sync are superseded by spec §3), `docs/specs/2026-12-10-moony-cloud-desktop-prototype.html` (state 8, variant "čekají jen přílohy": `storageAlert`, `statusRow`, `topStatus` show the wording of the full state; ignore everything else in that file), `docs/specs/2026-12-10-moony-cloud-mobile-prototype.html` (screens 5–7: the phone card, the full state, the notifications).

**Working tree:** other sessions switch branches in the shared checkout. Implement in a sibling worktree (`superpowers:using-git-worktrees`); every path below is relative to that worktree's root. Never push.

## Global Constraints

- Gates after every task: `npm run lint && npm run typecheck && npm test`, and `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings` plus the filtered `cargo test` the task names. Never run the whole `cargo test` (about 27 minutes); the verification task lists the filtered runs. Each task ends with one Conventional Commit whose message ends with the `Co-Authored-By:` attribution line the implementer's own session instructions give for commits. No push.
- AGENTS.md rule 1: never call `invoke()` outside `src/lib/tauri-api.ts`.
- AGENTS.md rule 2/3: every wire change follows the 7 steps of `docs/standards/type-contract.md`; per-field `#[serde(rename = "camelCase")]`, never `rename_all`; register new types in `src-tauri/src/bindings.rs`; regenerate with `cd src-tauri && cargo test generate_bindings -- --ignored`; hand-mirror into `shared/schema.ts`.
- AGENTS.md rule 4/5: thin commands, logic in `src-tauri/src/services/` taking `&Connection`; `AppError`, never `Result<_, String>`; no `.unwrap()` outside tests.
- AGENTS.md rule 6: no migration is needed (the mark is an `app_config` row, the sizes are read). Do not add one.
- AGENTS.md rule 8: every user-facing string lands in all ten locales (`en cs de es it nb pl sv ja zh`); Task 8 adds them all before any UI uses them; plural forms per `docs/standards/i18n.md` §2 (cs `_one _few _other`; pl `_one _few _many _other`; es, it `_one _many _other` with `_many` = `_other`; de, nb, sv, en `_one _other`; ja, zh `_other`). "Sync server", never "relay" (cs "synchronizační server").
- AGENTS.md rule 9: `docs/DEPRECATED.md` checked; nothing this plan copies is listed there.
- AGENTS.md rule 10: sizes are byte counts (`u64` in Rust, `number` on the wire, `BigIntExportBehavior::Number`), times unix seconds (`i64`). No money is involved.
- Sync rules (`docs/standards/rust-backend.md` §12): network only through `services/sync/relay/http.rs` (tests use `relay/fake.rs`); never hold the database across a network call (read the credentials in one hold, release, then ask the server); relay errors travel as `SyncError` until the command boundary (`app_error`).
- Spec §1 (owner): the card deletes nothing. "Co zabírá místo" is read-only with "Otevřít" leading to where the item is deleted as usual. "Zálohy uložené v Moony" reuses the existing sync-backup list (`SyncBackupsList`) as it is.
- Spec §2: the limit shown is `usage.quotaBytes` when present (used = `usage.usedBytes`, the sum over the person's profiles), else the vault's `attachmentQuotaBytes` (used = the vault's `attachmentBytes`); a server without the `usage` feature gives neither and the card shows the device part only. Sync server 1.1 §2.1 is binding as written.
- Spec §3: from 80 % (`NEAR_PERCENT = 80`) a quiet notice in the card only. Full = the engine's `noRoom` with something waiting to upload (`shownProblem` in `src/utils/sync-attachments.ts`); only documents and photos wait, everything else syncs. The sync screen keeps "Synchronizováno" with one line and a link to the card; the top bar says it in a few words; one notification when attachments start waiting and one when none waits, once per episode and per device.
- Spec §3 copy: with the server's per-profile limit (or an older server) the full notice keeps today's "ask whoever runs the sync server for more room"; with the person's own limit (`quotaBytes` present) it says only that the storage is full and how much to free. The card leaves a named place next to "Co zabírá místo" (`StorageFullActions`) and one under the server block (`StorageServerActions`) that render nothing.
- Spec §5 out of scope: deleting from the storage dialogs, changing how backups are made, anything on the sync server.
- Honest copy about space coming back (ADR 0030, `services/sync/blobs/pass.rs`): the app never deletes a server blob when a document or photo is deleted; the daily pass of a caught-up device (at most once per 24 h) deletes blobs no row names once they are older than 7 days on the server's clock (`UNREFERENCED_GRACE`). The card says so (`storage.full.whenBack`).
- Free disk space ("Na disku zbývá") is left out: it cannot be read portably without a new crate or per-OS FFI (see "Deviations and open questions").
- UI: design system `docs/design-system/README.md` only (semantic tokens, `s1`–`s4`/`s4-tint` series, `Progress`, `Alert`, `Chip`, `Dialog`; phone `InlineAlert`, `SectionHead`, `Sheet`, `EntityRow`, `ProgressBar`); no new visual language, no hex colours.

---

## File map

| Path | Responsibility |
|---|---|
| `src-tauri/src/services/sync/relay/mod.rs` | `AccountUsage`, `VaultUsage`; `usage` on `AccountStatus`, `VaultInfo`, `ServerInfo` |
| `src-tauri/src/services/sync/relay/http.rs`, `relay/http/usage_tests.rs` (new) | Reading the `usage` feature and fields, loosely and safely |
| `src-tauri/src/services/sync/relay/fake.rs`, `relay/fake/tests.rs` | The fake reports usage; `set_person_quota` |
| `src-tauri/src/services/sync/usage.rs` (new) | Which limit to show and what counts against it; asking the server |
| `src-tauri/src/services/sync/storage_notice.rs` (new) | The "filled" / "cleared" edge, once per episode and device |
| `src-tauri/src/services/sync/state.rs` | Turning sync off forgets the mark |
| `src-tauri/src/services/storage_overview.rs` (new) | Device sizes by kind, the backups Moony made, the "Co zabírá místo" list |
| `src-tauri/src/services/backup.rs` | `dir_size` becomes `pub(crate)` |
| `src-tauri/src/models/storage.rs` (new), `models/sync.rs`, `models/mod.rs` | Wire types |
| `src-tauri/src/commands/storage.rs` (new), `commands/sync.rs`, `commands/mod.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/bindings.rs` | Four thin commands and their registration |
| `src-tauri/Cargo.toml`, `src-tauri/capabilities/default.json`, `THIRD_PARTY_LICENSES.md` | The notification plugin on the desktop |
| `shared/schema.ts`, `shared/generated-types.ts`, `src/lib/tauri-api.ts` | Wire contract and wrappers |
| `src/i18n/locales/*/settings.json`, `*/deviceSync.json` | Copy in ten languages |
| `src/utils/storage-overview.ts` (+ test), `src/utils/real-estate-tab.ts` (+ test), `src/mobile/lib/storage-paths.ts` (+ test) | Pure UI rules |
| `src/utils/sync-state.ts`, `src/utils/data-status.ts` (+ tests), `src/hooks/use-attachments-status-text.ts` | The sync screens and the top bar in the full state |
| `src/hooks/use-storage.ts`, `src/hooks/use-taker-text.ts`, `src/hooks/use-storage-notices.ts` (new), `src/hooks/use-device-sync-events.ts`, `src/hooks/use-device-sync-mutations.ts` | Queries, shared wording, notifications, invalidation |
| `src/components/settings/storage/` (new: `StorageCard.tsx`, `StorageMeter.tsx`, `StorageAlert.tsx`, `StorageServerBlock.tsx`, `StorageSeams.tsx`, `WhatTakesSpaceDialog.tsx`, `StoredBackupsDialog.tsx`) | The desktop card and its dialogs |
| `src/components/settings/DataSection.tsx`, `SettingsSectionPages.tsx`, `sync/SyncStatusCard.tsx`, `src/components/shell/DataStatus.tsx`, `AppShell.tsx`, `src/pages/RealEstateDetail.tsx` | Desktop surfaces |
| `src/mobile/components/storage/StorageSection.tsx`, `WhatTakesSpaceSheet.tsx` (new), `src/mobile/pages/settings/BackupSection.tsx`, `src/mobile/components/sync/SyncStatusBlock.tsx`, `src/mobile/shell/MobileShell.tsx` | Phone surfaces |
| `docs/architecture/decisions/0039-storage-overview-usage-on-demand.md` (new), `docs/architecture/decisions/README.md`, `PRIVACY.md`, `docs/design-system/README.md` | Records |

---

### Task 1: The relay contract reads the sync server's usage

**Files:**
- Modify: `src-tauri/src/services/sync/relay/mod.rs`, `src-tauri/src/services/sync/relay/http.rs`
- Create: `src-tauri/src/services/sync/relay/http/usage_tests.rs`
- Modify (struct literals only, to compile): `src-tauri/src/services/sync/relay/fake.rs` (the `FakeState::default` `ServerInfo`, `account_status`, `vault_info`), `relay/http/tests.rs`, `relay/fake/kit_tests.rs`, `src-tauri/src/services/sync/blobs/tests/transfer.rs`, `src-tauri/src/services/sync/engine/tests/server.rs`, `engine/tests/server_address.rs`, `engine/tests/setup.rs`, `engine/tests/snapshots.rs`, `engine/tests/blobs.rs`

**Interfaces:**
- Consumes: nothing new.
- Produces (in `services::sync::relay`):
  - `#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub struct AccountUsage { pub used_bytes: u64, pub attachment_bytes: u64, pub data_bytes: u64, pub quota_bytes: Option<u64> }`
  - `#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub struct VaultUsage { pub attachment_bytes: u64, pub attachment_quota_bytes: Option<u64> }`
  - `AccountStatus` gains `pub usage: Option<AccountUsage>`; `VaultInfo` gains `pub usage: Option<VaultUsage>`; `ServerInfo` gains `pub usage: bool` (the `features` list names `"usage"`).
  - In `http.rs` (private, tested from `usage_tests.rs`): `fn read_account_usage(value: Option<&serde_json::Value>) -> Option<AccountUsage>`, `fn read_vault_usage(bytes: Option<&serde_json::Value>, quota: Option<&serde_json::Value>) -> Option<VaultUsage>`, `const USAGE_FEATURE: &str = "usage";`

A `usage` that breaks the contract (a negative or fractional size, `usedBytes` ≠ `attachmentBytes` + `dataBytes`, anything but an object) reads as `None`: the account status itself still succeeds, because setup and the server-address change depend on it.

- [ ] **Step 1: Write the failing tests.** Create `src-tauri/src/services/sync/relay/http/usage_tests.rs`:

```rust
//! Tests of how `HttpRelay` reads the sync server's usage (sync server 1.1 §2.1): the `usage`
//! feature, the `usage` of `GET /v1/accounts/me` and the attachment fields of `GET /v1/vaults/:id`.

use super::tests::{json_answer, serve_once};
use super::*;
use serde_json::json;

const ACCOUNT: &str = "1234567890123456";

fn relay(base: &str) -> HttpRelay {
    HttpRelay::new(base).expect("relay")
}

fn account_usage(used: u64, attachment: u64, data: u64, quota: Option<u64>) -> AccountUsage {
    AccountUsage {
        used_bytes: used,
        attachment_bytes: attachment,
        data_bytes: data,
        quota_bytes: quota,
    }
}

#[tokio::test]
async fn server_info_reads_the_usage_feature() {
    for (features, usage) in [
        (r#","features":["blobs","kit","usage"]"#, true),
        (r#","features":["usage"]"#, true),
        (r#","features":["blobs","kit"]"#, false),
        (r#","features":"usage""#, false),
        ("", false),
    ] {
        let (base, server) = serve_once(json_answer(
            "200 OK",
            &format!(
                r#"{{"name":"moony-sync","version":"1.1.0","protocol":3,"mode":"self_hosted"{features}}}"#
            ),
        ));
        let info = relay(&base).server_info().await.expect("info");
        assert_eq!(info.usage, usage, "{features}");
        server.join().expect("server");
    }
}

#[tokio::test]
async fn account_status_reads_the_usage_and_ignores_a_broken_one() {
    let cases = [
        (
            r#","usage":{"usedBytes":150,"attachmentBytes":100,"dataBytes":50,"quotaBytes":314572800}"#,
            Some(account_usage(150, 100, 50, Some(314_572_800))),
        ),
        (
            r#","usage":{"usedBytes":150,"attachmentBytes":100,"dataBytes":50,"quotaBytes":null}"#,
            Some(account_usage(150, 100, 50, None)),
        ),
        ("", None),
        // The sum does not hold: an answer outside the contract shows no server part.
        (
            r#","usage":{"usedBytes":151,"attachmentBytes":100,"dataBytes":50,"quotaBytes":null}"#,
            None,
        ),
        (
            r#","usage":{"usedBytes":-1,"attachmentBytes":0,"dataBytes":0,"quotaBytes":null}"#,
            None,
        ),
        (
            r#","usage":{"usedBytes":0,"attachmentBytes":0,"dataBytes":0,"quotaBytes":"300 MB"}"#,
            None,
        ),
        (r#","usage":"lots""#, None),
    ];
    for (usage, expected) in cases {
        let (base, server) = serve_once(json_answer(
            "200 OK",
            &format!(r#"{{"active":true,"vaults":1{usage}}}"#),
        ));
        let status = relay(&base)
            .account_status(ACCOUNT)
            .await
            .expect("an account status whatever its usage says");
        assert_eq!(status.usage, expected, "{usage}");
        assert!(status.active);
        assert_eq!(status.vaults, 1);
        server.join().expect("server");
    }
}

#[test]
fn a_missing_quota_is_no_limit_of_the_persons_own() {
    let usage = json!({"usedBytes": 7, "attachmentBytes": 7, "dataBytes": 0});
    assert_eq!(
        read_account_usage(Some(&usage)),
        Some(account_usage(7, 7, 0, None))
    );
    assert_eq!(read_account_usage(None), None);
}

#[test]
fn the_vault_fields_need_a_size_and_take_a_missing_limit() {
    assert_eq!(
        read_vault_usage(Some(&json!(4096)), Some(&json!(10_737_418_240_u64))),
        Some(VaultUsage {
            attachment_bytes: 4096,
            attachment_quota_bytes: Some(10_737_418_240),
        })
    );
    assert_eq!(
        read_vault_usage(Some(&json!(4096)), None),
        Some(VaultUsage {
            attachment_bytes: 4096,
            attachment_quota_bytes: None,
        })
    );
    assert_eq!(read_vault_usage(None, Some(&json!(1))), None);
    assert_eq!(read_vault_usage(Some(&json!(-5)), None), None);
    assert_eq!(read_vault_usage(Some(&json!(1.5)), None), None);
    assert_eq!(read_vault_usage(Some(&json!(4096)), Some(&json!("10 GB"))), None);
}
```

Register it at the end of `http.rs`, beside the other test modules:

```rust
#[cfg(all(test, debug_assertions))]
mod usage_tests;
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd src-tauri && cargo test --lib services::sync::relay::http::usage_tests`
Expected: compile errors (`AccountUsage`, `VaultUsage`, `read_account_usage`, `read_vault_usage` and the field `usage` do not exist).

- [ ] **Step 3: Add the types in `relay/mod.rs`.** Above `/// \`GET /v1/accounts/me\`.` insert:

```rust
/// `GET /v1/accounts/me` → `usage` (sync server 1.1 §2.1, feature `usage`): what the person's
/// profiles store on the server, summed over them. `used_bytes` = `attachment_bytes` +
/// `data_bytes` (the stored changes plus the newest snapshot of each profile); `quota_bytes` is the
/// person's own limit, `None` while the server keeps its limit per profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AccountUsage {
    pub used_bytes: u64,
    pub attachment_bytes: u64,
    pub data_bytes: u64,
    pub quota_bytes: Option<u64>,
}

/// `GET /v1/vaults/:id` → `attachmentBytes`, `attachmentQuotaBytes` (feature `usage`): this
/// profile's documents and photos on the server and the server's limit per profile (`None` for a
/// person with a limit of their own).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultUsage {
    pub attachment_bytes: u64,
    pub attachment_quota_bytes: Option<u64>,
}
```

Add a last field to `AccountStatus`:

```rust
    /// `None` from a server without the `usage` feature, or with a `usage` outside the contract.
    pub usage: Option<AccountUsage>,
```

Add a last field to `VaultInfo`:

```rust
    /// `None` from a server without the `usage` feature, or with fields outside the contract.
    pub usage: Option<VaultUsage>,
```

Add a last field to `ServerInfo`, and extend its doc comment with "`usage`: it names `"usage"` (the account and the vault report what they store, sync server 1.1)":

```rust
    pub usage: bool,
```

- [ ] **Step 4: Read them in `http.rs`.** Add `AccountUsage` and `VaultUsage` to the `use super::{…}` list. Under `const KIT_FEATURE` add:

```rust
/// The feature a server lists when the account and the vault report what they store.
const USAGE_FEATURE: &str = "usage";
```

Add to `AccountStatusWire`:

```rust
    /// Read loosely (`read_account_usage`): a server without the feature sends none, and a broken
    /// one never makes the account status unreadable.
    #[serde(rename = "usage", default)]
    usage: Option<serde_json::Value>,
```

Add to `VaultInfoWire`:

```rust
    /// Sync server 1.1; read loosely (`read_vault_usage`). JSON `null` and a missing field are
    /// both `None` here.
    #[serde(rename = "attachmentBytes", default)]
    attachment_bytes: Option<serde_json::Value>,
    #[serde(rename = "attachmentQuotaBytes", default)]
    attachment_quota_bytes: Option<serde_json::Value>,
```

Below `fn is_server_version` add:

```rust
/// A size or limit of the usage fields: a non-negative integer, or `null` / absent for "no limit".
/// `Err(())` for anything else.
fn optional_size(value: Option<&serde_json::Value>) -> std::result::Result<Option<u64>, ()> {
    match value {
        None | Some(serde_json::Value::Null) => Ok(None),
        Some(value) => value.as_u64().map(Some).ok_or(()),
    }
}

/// The account's `usage`: three non-negative integers whose sum holds (`usedBytes` =
/// `attachmentBytes` + `dataBytes`) and a `quotaBytes` that is one or `null`. Anything else is
/// `None`: the card then shows this device's part only.
fn read_account_usage(value: Option<&serde_json::Value>) -> Option<AccountUsage> {
    let usage = value?.as_object()?;
    let size = |name: &str| usage.get(name).and_then(serde_json::Value::as_u64);
    let used_bytes = size("usedBytes")?;
    let attachment_bytes = size("attachmentBytes")?;
    let data_bytes = size("dataBytes")?;
    let quota_bytes = optional_size(usage.get("quotaBytes")).ok()?;
    (attachment_bytes.checked_add(data_bytes) == Some(used_bytes)).then_some(AccountUsage {
        used_bytes,
        attachment_bytes,
        data_bytes,
        quota_bytes,
    })
}

/// The vault's `attachmentBytes` (required) and `attachmentQuotaBytes` (a size or none).
fn read_vault_usage(
    bytes: Option<&serde_json::Value>,
    quota: Option<&serde_json::Value>,
) -> Option<VaultUsage> {
    Some(VaultUsage {
        attachment_bytes: bytes?.as_u64()?,
        attachment_quota_bytes: optional_size(quota).ok()?,
    })
}
```

In `server_info`, replace the `Ok(ServerInfo { … })` with:

```rust
        let has_feature = |name: &str| {
            answer
                .features
                .as_ref()
                .and_then(serde_json::Value::as_array)
                .is_some_and(|features| {
                    features
                        .iter()
                        .any(|feature| feature.as_str() == Some(name))
                })
        };
        let blobs = has_feature(BLOBS_FEATURE);
        let kit = has_feature(KIT_FEATURE);
        let usage = has_feature(USAGE_FEATURE);
        Ok(ServerInfo {
            version: answer.version,
            protocol: answer.protocol,
            mode,
            blobs,
            kit,
            usage,
        })
```

In `account_status` add `usage: read_account_usage(answer.usage.as_ref()),` as the last field of the returned `AccountStatus`. In `vault_info` add as the last field of the returned `VaultInfo`:

```rust
            usage: read_vault_usage(
                answer.attachment_bytes.as_ref(),
                answer.attachment_quota_bytes.as_ref(),
            ),
```

- [ ] **Step 5: Make every literal compile.** Add the new field to each literal (nothing else changes):
  - `ServerInfo { … }` gets `usage: false,` in: `relay/fake.rs` (`FakeState::default`), `relay/http/tests.rs` (`server_info_reads_the_documented_answer` and `server_info_refuses_what_is_not_a_moony_server`), `relay/fake/kit_tests.rs` (the literal near line 542), `blobs/tests/transfer.rs` (`server_with_blobs` and the two `set_server_info(Some(ServerInfo { … }))` calls near lines 510 and 545), `engine/tests/server.rs` (near line 53), `engine/tests/server_address.rs` (near line 195), `engine/tests/setup.rs` (near lines 1489 and 1511). `blobs/tests/pass.rs` uses `..info.clone()` and needs nothing.
  - `AccountStatus { … }` gets `usage: None,` in `relay/fake.rs` (`account_status`; Task 2 replaces it) and `relay/http/tests.rs` (`account_calls_send_and_read_the_documented_shapes`).
  - `VaultInfo { … }` gets `usage: None,` in `relay/fake.rs` (`vault_info`; Task 2 replaces it), `relay/http/tests.rs` (`vault_info_and_delete_use_the_bearer_token`), `engine/tests/snapshots.rs` (`fn info`), `engine/tests/blobs.rs` (the `info` closure near line 1362).
  - Then run `cd src-tauri && cargo check --all-targets` and add the same field to any further literal the compiler names.

- [ ] **Step 6: Run to verify they pass**

Run: `cd src-tauri && cargo test --lib services::sync::relay`
Expected: PASS (the new `usage_tests` and every existing relay test).

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src/services/sync
git commit -m "feat(sync): read the sync server's usage feature and fields"
```

---

### Task 2: The fake relay reports usage

**Files:**
- Modify: `src-tauri/src/services/sync/relay/fake.rs`, `src-tauri/src/services/sync/relay/fake/tests.rs`

**Interfaces:**
- Consumes: `AccountUsage`, `VaultUsage`, `ServerInfo::usage` (Task 1).
- Produces (on `FakeRelay`): `pub fn set_person_quota(&self, account: &str, bytes: Option<u64>)`. The fake reports `usage` on `account_status` and `vault_info` only while its `server_info` names the feature (default: it does not, so no existing test changes): attachment bytes = the stored blobs' lengths, data bytes = the vault's op bytes plus its snapshot's length, summed over the person's vaults; `quota_bytes` = the person's limit; the vault's `attachment_quota_bytes` = the per-vault blob quota (`set_blob_quota`), or `None` for a person with a limit of their own. The fake does not enforce the person's limit on upload (the app only reacts to `413 quota_exceeded`, which `set_blob_quota` already produces).

- [ ] **Step 1: Write the failing tests** at the end of `relay/fake/tests.rs`:

```rust
fn usage_server() -> ServerInfo {
    ServerInfo {
        version: "1.1.0".into(),
        protocol: 3,
        mode: ServerMode::SelfHosted,
        blobs: true,
        kit: true,
        usage: true,
    }
}

fn blob_body(len: usize) -> BlobBody {
    Box::new(std::iter::once(Ok(vec![7u8; len])))
}

const USAGE_BLOB: Uuid = Uuid::from_u128(0x0001);

#[tokio::test]
async fn usage_is_reported_only_by_a_server_with_the_feature() {
    let (relay, account) = relay_with_vault().await;
    assert_eq!(relay.account_status(&account).await.expect("status").usage, None);
    assert_eq!(relay.vault_info(&auth()).await.expect("info").usage, None);

    relay.set_server_info(Some(usage_server()));
    relay
        .put_blob(&auth(), USAGE_BLOB, 100, blob_body(100))
        .await
        .expect("blob");
    let usage = relay
        .account_status(&account)
        .await
        .expect("status")
        .usage
        .expect("usage");
    assert_eq!(usage.attachment_bytes, 100);
    assert_eq!(usage.used_bytes, usage.attachment_bytes + usage.data_bytes);
    assert_eq!(usage.quota_bytes, None);
    assert_eq!(
        relay.vault_info(&auth()).await.expect("info").usage,
        Some(VaultUsage {
            attachment_bytes: 100,
            attachment_quota_bytes: Some(10 * 1024 * 1024 * 1024),
        })
    );
}

#[tokio::test]
async fn usage_of_a_person_with_a_limit_of_their_own_has_no_limit_per_profile() {
    let (relay, account) = relay_with_vault().await;
    relay.set_server_info(Some(usage_server()));
    relay.set_person_quota(&account, Some(314_572_800));
    let usage = relay.account_status(&account).await.expect("status").usage;
    assert_eq!(usage.and_then(|u| u.quota_bytes), Some(314_572_800));
    let vault = relay.vault_info(&auth()).await.expect("info").usage;
    assert_eq!(vault.map(|v| v.attachment_quota_bytes), Some(None));

    relay.set_person_quota(&account, None);
    let vault = relay.vault_info(&auth()).await.expect("info").usage;
    assert_eq!(
        vault.and_then(|v| v.attachment_quota_bytes),
        Some(10 * 1024 * 1024 * 1024)
    );
}
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd src-tauri && cargo test --lib services::sync::relay::fake::tests::usage_`
Expected: compile error (`set_person_quota` missing), or with it stubbed, FAIL on `usage` being `None`.

- [ ] **Step 3: Implement.** In `fake.rs` add `AccountUsage` and `VaultUsage` to the `use super::{…}` list. Add a field to `FakeState` (after `blob_quota`):

```rust
    /// Limits of a person's own (sync server 1.1 `quotaBytes`), by account (`set_person_quota`).
    person_quotas: HashMap<String, u64>,
```

and `person_quotas: HashMap::new(),` in `FakeState::default`. Add to `impl FakeRelay` (after `set_server_info`):

```rust
    /// A limit of the person's own (sync server 1.1 `quotaBytes`), reported in `usage` only: the
    /// upload check stays the per-vault quota (`set_blob_quota`). `None` removes it.
    pub fn set_person_quota(&self, account: &str, bytes: Option<u64>) {
        let mut state = self.lock();
        match bytes {
            Some(bytes) => {
                state.person_quotas.insert(account.to_string(), bytes);
            }
            None => {
                state.person_quotas.remove(account);
            }
        }
    }
```

Add to the `impl FakeState` block that holds `fn enter`:

```rust
    /// The server lists the `usage` feature.
    fn reports_usage(&self) -> bool {
        self.server_info.as_ref().is_some_and(|info| info.usage)
    }

    /// The bytes a vault's blobs take.
    fn blob_bytes(vault: &Vault) -> u64 {
        vault.blobs.values().map(|blob| blob.bytes.len() as u64).sum()
    }

    /// What the person's vaults store, as `GET /v1/accounts/me` reports it.
    fn account_usage(&self, account: &str) -> AccountUsage {
        let (attachment_bytes, data_bytes) = self
            .vaults
            .values()
            .filter(|vault| vault.account == account)
            .fold((0u64, 0u64), |(attachments, data), vault| {
                let snapshot = vault.snapshot.as_ref().map_or(0, |s| s.bytes.len() as u64);
                (
                    attachments + Self::blob_bytes(vault),
                    data + vault.bytes + snapshot,
                )
            });
        AccountUsage {
            used_bytes: attachment_bytes + data_bytes,
            attachment_bytes,
            data_bytes,
            quota_bytes: self.person_quotas.get(account).copied(),
        }
    }
```

In `account_status`, replace `usage: None,` with `usage,` and insert before `Ok(AccountStatus {`:

```rust
            let usage = state
                .reports_usage()
                .then(|| state.account_usage(account));
```

In `vault_info`, replace `usage: None,` with:

```rust
                usage: state.reports_usage().then(|| VaultUsage {
                    attachment_bytes: FakeState::blob_bytes(stored),
                    attachment_quota_bytes: (!state.person_quotas.contains_key(&stored.account))
                        .then_some(state.blob_quota),
                }),
```

- [ ] **Step 4: Run to verify they pass**

Run: `cd src-tauri && cargo test --lib services::sync::relay::fake`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/services/sync/relay
git commit -m "test(sync): the fake sync server reports usage and a person's own limit"
```

---

### Task 3: Which limit the card shows (usage service)

**Files:**
- Create: `src-tauri/src/services/sync/usage.rs`
- Modify: `src-tauri/src/services/sync/mod.rs` (`pub mod usage;` after `pub mod state;`), `src-tauri/src/models/sync.rs`

**Interfaces:**
- Consumes: `Relay::{server_info, account_status, vault_info}`, `AccountUsage`, `VaultUsage`, `VaultAuth`, `SyncResult`.
- Produces:
  - `models::sync`: `pub enum SyncLimitScope { Person /* "person" */, ProfileAttachments /* "profileAttachments" */ }` and `pub struct SyncServerUsage { pub used_bytes: u64 /* usedBytes */, pub limit_bytes: Option<u64> /* limitBytes */, pub limit_scope: SyncLimitScope /* limitScope */ }`, both `Serialize, Deserialize, specta::Type`, `Copy`.
  - `services::sync::usage::server_usage(account: Option<AccountUsage>, vault: Option<VaultUsage>) -> Option<SyncServerUsage>`
  - `services::sync::usage::fetch_server_usage<R: Relay>(relay: &R, account: &str, vault: &VaultAuth) -> SyncResult<Option<SyncServerUsage>>`

Where the numbers live (decision, recorded in ADR 0039): a dedicated query, not `SyncStatus`. The rounds never read `GET /v1/accounts/me` (only setup and the address change do); adding it would cost a request per round on every device for a number one card shows, and `SyncStatus` is pushed to every listener on every round. Whether documents and photos wait for room is already in `SyncStatus` (`attachments.problem`, `waitingUpload`, `waitingUploadBytes`), and that alone drives the red notice, the sync line, the top bar and the notifications.

- [ ] **Step 1: Add the model** at the end of `models/sync.rs`:

```rust
/// What `SyncServerUsage::used_bytes` is measured against (storage spec §2): the person's own limit
/// (`person`: everything the person stores on the server, every profile, attachments and data), or
/// the server's limit per profile (`profileAttachments`: this profile's documents and photos).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SyncLimitScope {
    #[serde(rename = "person")]
    Person,
    #[serde(rename = "profileAttachments")]
    ProfileAttachments,
}

/// The sync server's part of the storage card (`sync_server_usage`): what counts against the limit,
/// and the limit (`None`: the server reports no limit, the card shows the bytes without a bar).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SyncServerUsage {
    #[serde(rename = "usedBytes")]
    pub used_bytes: u64,
    #[serde(rename = "limitBytes")]
    pub limit_bytes: Option<u64>,
    #[serde(rename = "limitScope")]
    pub limit_scope: SyncLimitScope,
}
```

- [ ] **Step 2: Write the failing tests.** Create `services/sync/usage.rs` with only the module doc and the tests:

```rust
//! The sync server's part of the storage card (`docs/specs/2026-12-10-storage-overview-design.md`
//! §2; the wire: `docs/specs/2026-12-10-sync-server-1-1-design.md` §2.1). Asked when the card is
//! shown (`sync_server_usage`), never in a sync round: the rounds do not read
//! `GET /v1/accounts/me`, and a number one card shows is not worth a request per round on every
//! device (ADR 0039).

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::sync::relay::fake::{FakeRelay, Route};
    use crate::services::sync::relay::{Relay, ServerInfo, ServerMode};
    use uuid::Uuid;
    use zeroize::Zeroizing;

    const VAULT_ID: &str = "AAECAwQFBgcICQoLDA0ODw";
    const TOKEN: &str = "dG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9";

    fn auth() -> VaultAuth {
        VaultAuth {
            vault_id: VAULT_ID.into(),
            token: Zeroizing::new(TOKEN.into()),
        }
    }

    fn account(used: u64, quota: Option<u64>) -> AccountUsage {
        AccountUsage {
            used_bytes: used,
            attachment_bytes: used,
            data_bytes: 0,
            quota_bytes: quota,
        }
    }

    fn vault(attachments: u64, quota: Option<u64>) -> VaultUsage {
        VaultUsage {
            attachment_bytes: attachments,
            attachment_quota_bytes: quota,
        }
    }

    #[test]
    fn the_persons_own_limit_counts_everything_they_store() {
        assert_eq!(
            server_usage(Some(account(250, Some(300))), Some(vault(40, None))),
            Some(SyncServerUsage {
                used_bytes: 250,
                limit_bytes: Some(300),
                limit_scope: SyncLimitScope::Person,
            })
        );
    }

    #[test]
    fn the_servers_limit_per_profile_counts_this_profiles_attachments() {
        assert_eq!(
            server_usage(Some(account(900, None)), Some(vault(40, Some(1_000)))),
            Some(SyncServerUsage {
                used_bytes: 40,
                limit_bytes: Some(1_000),
                limit_scope: SyncLimitScope::ProfileAttachments,
            })
        );
        // An answer without the account's part still has the profile's.
        assert_eq!(
            server_usage(None, Some(vault(40, Some(1_000)))).map(|u| u.used_bytes),
            Some(40)
        );
    }

    #[test]
    fn without_any_limit_the_card_shows_what_is_stored() {
        assert_eq!(
            server_usage(Some(account(900, None)), Some(vault(40, None))),
            Some(SyncServerUsage {
                used_bytes: 900,
                limit_bytes: None,
                limit_scope: SyncLimitScope::Person,
            })
        );
    }

    #[test]
    fn nothing_reported_is_no_server_part() {
        assert_eq!(server_usage(None, None), None);
        assert_eq!(server_usage(None, Some(vault(40, None))), None);
    }

    fn server(usage: bool) -> ServerInfo {
        ServerInfo {
            version: "1.1.0".into(),
            protocol: 3,
            mode: ServerMode::SelfHosted,
            blobs: true,
            kit: true,
            usage,
        }
    }

    #[tokio::test]
    async fn a_server_without_the_feature_is_asked_one_question() {
        let relay = FakeRelay::new();
        relay.set_server_info(Some(server(false)));
        let person = relay.add_person();
        relay.create_vault(&person, &auth()).await.expect("vault");
        let before = relay.calls().len();
        assert_eq!(
            fetch_server_usage(&relay, &person, &auth()).await.expect("usage"),
            None
        );
        assert_eq!(relay.calls()[before..], [Route::ServerInfo]);
    }

    #[tokio::test]
    async fn an_own_server_reports_this_profiles_attachments_against_its_limit() {
        let relay = FakeRelay::new();
        relay.set_server_info(Some(server(true)));
        relay.set_blob_quota(1_000_000);
        let person = relay.add_person();
        relay.create_vault(&person, &auth()).await.expect("vault");
        let body: crate::services::sync::relay::BlobBody =
            Box::new(std::iter::once(Ok(vec![7u8; 100])));
        relay
            .put_blob(&auth(), Uuid::from_u128(1), 100, body)
            .await
            .expect("blob");
        assert_eq!(
            fetch_server_usage(&relay, &person, &auth()).await.expect("usage"),
            Some(SyncServerUsage {
                used_bytes: 100,
                limit_bytes: Some(1_000_000),
                limit_scope: SyncLimitScope::ProfileAttachments,
            })
        );
    }

    #[tokio::test]
    async fn a_person_with_a_limit_of_their_own_is_measured_against_it() {
        let relay = FakeRelay::new();
        relay.set_server_info(Some(server(true)));
        let person = relay.add_person();
        relay.create_vault(&person, &auth()).await.expect("vault");
        relay.set_person_quota(&person, Some(314_572_800));
        let usage = fetch_server_usage(&relay, &person, &auth())
            .await
            .expect("usage")
            .expect("reported");
        assert_eq!(usage.limit_bytes, Some(314_572_800));
        assert_eq!(usage.limit_scope, SyncLimitScope::Person);
    }
}
```

Add `pub mod usage;` to `services/sync/mod.rs` after `pub mod state;`.

- [ ] **Step 3: Run to verify they fail**

Run: `cd src-tauri && cargo test --lib services::sync::usage`
Expected: compile errors (`server_usage`, `fetch_server_usage` missing).

- [ ] **Step 4: Implement** above the test module:

```rust
use super::error::SyncResult;
use super::keys::VaultAuth;
use super::relay::{AccountUsage, Relay, VaultUsage};
use crate::models::sync::{SyncLimitScope, SyncServerUsage};

/// The limit the card shows and what counts against it (storage spec §2): the person's own limit
/// (`quotaBytes`, against everything the person stores, `usedBytes`), else the server's limit per
/// profile (`attachmentQuotaBytes`, against this profile's documents and photos), else no limit
/// (what the person stores, without a bar). `None` when the server reported nothing usable.
pub fn server_usage(
    account: Option<AccountUsage>,
    vault: Option<VaultUsage>,
) -> Option<SyncServerUsage> {
    match (account, vault) {
        (
            Some(AccountUsage {
                used_bytes,
                quota_bytes: Some(limit),
                ..
            }),
            _,
        ) => Some(SyncServerUsage {
            used_bytes,
            limit_bytes: Some(limit),
            limit_scope: SyncLimitScope::Person,
        }),
        (
            _,
            Some(VaultUsage {
                attachment_bytes,
                attachment_quota_bytes: Some(limit),
            }),
        ) => Some(SyncServerUsage {
            used_bytes: attachment_bytes,
            limit_bytes: Some(limit),
            limit_scope: SyncLimitScope::ProfileAttachments,
        }),
        (Some(AccountUsage { used_bytes, .. }), _) => Some(SyncServerUsage {
            used_bytes,
            limit_bytes: None,
            limit_scope: SyncLimitScope::Person,
        }),
        (None, _) => None,
    }
}

/// Asks the sync server at `relay` what this person and profile store (`account` is the account
/// number, `vault` this profile's credentials). A server without the `usage` feature (older than
/// 1.1) is asked nothing more and answers `None`: the card shows this device's part only.
pub async fn fetch_server_usage<R: Relay>(
    relay: &R,
    account: &str,
    vault: &VaultAuth,
) -> SyncResult<Option<SyncServerUsage>> {
    if !relay.server_info().await?.usage {
        return Ok(None);
    }
    let account = relay.account_status(account).await?.usage;
    let vault = relay.vault_info(vault).await?.usage;
    Ok(server_usage(account, vault))
}
```

- [ ] **Step 5: Run to verify they pass**

Run: `cd src-tauri && cargo test --lib services::sync::usage`
Expected: PASS (7 tests).

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/services/sync/usage.rs src-tauri/src/services/sync/mod.rs src-tauri/src/models/sync.rs
git commit -m "feat(sync): the limit the storage card shows and what counts against it"
```

---

### Task 4: Storage notices once per episode and per device

**Files:**
- Create: `src-tauri/src/services/sync/storage_notice.rs`
- Modify: `src-tauri/src/services/sync/mod.rs` (`pub mod storage_notice;` after `pub mod state;`), `src-tauri/src/services/sync/state.rs` (`disable` and its tests), `src-tauri/src/models/sync.rs`

**Interfaces:**
- Consumes: `SyncStatus`, `SyncPhase`, `SyncAttachments`, `SyncAttachmentsProblem`.
- Produces:
  - `models::sync`: `pub enum SyncStorageNoticeKind { Filled /* "filled" */, Cleared /* "cleared" */ }`, `pub struct SyncStorageNotice { pub kind: SyncStorageNoticeKind /* kind */, pub waiting: u32 /* waiting */ }` (`Copy`, `specta::Type`).
  - `services::sync::storage_notice::STORAGE_FULL_KEY: &str = "sync.storage_full_since"`
  - `services::sync::storage_notice::storage_edge(conn: &Connection, status: &SyncStatus, now: i64) -> Result<Option<SyncStorageNoticeKind>>`

The rule (spec §3): "full" is the UI's `shownProblem` rule, `attachments.problem == NoRoom` with `waiting_upload > 0`. The engine keeps `NoRoom` in memory only (`BlobPolicy`), so after a restart the problem reads `None` until the next upload meets the full server again; "cleared" is therefore never "the problem is gone" but "nothing waits to upload any more", which a restart cannot fake. The mark is a Local `app_config` key (not in `registry::APP_CONFIG_SYNCED_KEYS`): the waiting is this device's own uploads, another device may have nothing waiting, and each device tells its person once.

- [ ] **Step 1: Add the model** at the end of `models/sync.rs`:

```rust
/// Which edge of a storage episode `sync_storage_notice` reports (storage spec §3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SyncStorageNoticeKind {
    /// Documents and photos started waiting for room on the sync server.
    #[serde(rename = "filled")]
    Filled,
    /// Nothing waits to upload any more.
    #[serde(rename = "cleared")]
    Cleared,
}

/// One system notification to show now (`sync_storage_notice`): the edge, and how many documents
/// and photos wait to upload on this device at that moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SyncStorageNotice {
    #[serde(rename = "kind")]
    pub kind: SyncStorageNoticeKind,
    #[serde(rename = "waiting")]
    pub waiting: u32,
}
```

- [ ] **Step 2: Write the failing tests.** Create `services/sync/storage_notice.rs` with the module doc and tests only:

```rust
//! One system notification when documents and photos start waiting for room on the sync server and
//! one when nothing waits any more (`docs/specs/2026-12-10-storage-overview-design.md` §3), once
//! per episode and per device. The mark is a Local `app_config` key (never synced: not in
//! `registry::APP_CONFIG_SYNCED_KEYS`): what waits is this device's own uploads, so each device
//! tells its person once. Turning sync off forgets it (`state::disable`).

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::sync::{SyncAttachments, SyncAttachmentsProblem, SyncPhase, SyncStatus};

    const NOW: i64 = 1_800_000_000;

    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch("CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);")
            .expect("schema");
        conn
    }

    fn status(phase: SyncPhase, problem: Option<SyncAttachmentsProblem>, waiting: u32) -> SyncStatus {
        SyncStatus {
            phase,
            attachments: SyncAttachments {
                waiting_upload: waiting,
                problem,
                ..SyncAttachments::default()
            },
            ..SyncStatus::default()
        }
    }

    fn full(waiting: u32) -> SyncStatus {
        status(SyncPhase::Idle, Some(SyncAttachmentsProblem::NoRoom), waiting)
    }

    fn marked(conn: &Connection) -> bool {
        conn.query_row(
            "SELECT COUNT(*) FROM app_config WHERE key = ?1",
            [STORAGE_FULL_KEY],
            |r| r.get::<_, i64>(0),
        )
        .expect("count")
            > 0
    }

    #[test]
    fn a_full_store_is_told_once_and_its_end_once() {
        let conn = setup_test_db();
        assert_eq!(storage_edge(&conn, &full(3), NOW).unwrap(), Some(SyncStorageNoticeKind::Filled));
        assert!(marked(&conn));
        assert_eq!(storage_edge(&conn, &full(5), NOW + 60).unwrap(), None);
        // Uploads went up but others still wait: no end yet.
        assert_eq!(
            storage_edge(&conn, &status(SyncPhase::Syncing, None, 2), NOW + 120).unwrap(),
            None
        );
        assert_eq!(
            storage_edge(&conn, &status(SyncPhase::Idle, None, 0), NOW + 180).unwrap(),
            Some(SyncStorageNoticeKind::Cleared)
        );
        assert!(!marked(&conn));
        assert_eq!(storage_edge(&conn, &status(SyncPhase::Idle, None, 0), NOW + 240).unwrap(), None);
    }

    #[test]
    fn a_restart_while_full_does_not_tell_it_cleared_or_filled_again() {
        let conn = setup_test_db();
        assert_eq!(storage_edge(&conn, &full(3), NOW).unwrap(), Some(SyncStorageNoticeKind::Filled));
        // A new engine has not met the full server yet: the problem reads None, uploads still wait.
        assert_eq!(storage_edge(&conn, &status(SyncPhase::Idle, None, 3), NOW + 60).unwrap(), None);
        assert_eq!(storage_edge(&conn, &full(3), NOW + 120).unwrap(), None);
    }

    #[test]
    fn no_room_with_nothing_waiting_is_not_full() {
        let conn = setup_test_db();
        assert_eq!(storage_edge(&conn, &full(0), NOW).unwrap(), None);
        assert!(!marked(&conn));
    }

    #[test]
    fn turning_sync_off_ends_the_episode_silently() {
        let conn = setup_test_db();
        storage_edge(&conn, &full(2), NOW).unwrap();
        for phase in [SyncPhase::Off, SyncPhase::SettingUp] {
            conn.execute(
                "INSERT INTO app_config (key, value) VALUES (?1, '1') ON CONFLICT(key) DO NOTHING",
                [STORAGE_FULL_KEY],
            )
            .unwrap();
            assert_eq!(storage_edge(&conn, &status(phase, None, 0), NOW + 60).unwrap(), None);
            assert!(!marked(&conn), "{phase:?}");
        }
        assert_eq!(
            storage_edge(&conn, &full(2), NOW + 120).unwrap(),
            Some(SyncStorageNoticeKind::Filled)
        );
    }

    #[test]
    fn the_mark_never_syncs() {
        assert!(!crate::services::sync::registry::APP_CONFIG_SYNCED_KEYS.contains(&STORAGE_FULL_KEY));
    }
}
```

Add `pub mod storage_notice;` to `services/sync/mod.rs` after `pub mod state;`.

- [ ] **Step 3: Run to verify they fail**

Run: `cd src-tauri && cargo test --lib services::sync::storage_notice`
Expected: compile errors (`storage_edge`, `STORAGE_FULL_KEY` missing).

- [ ] **Step 4: Implement** above the test module:

```rust
use rusqlite::{Connection, OptionalExtension};

use crate::error::Result;
use crate::models::sync::{SyncAttachmentsProblem, SyncPhase, SyncStatus, SyncStorageNoticeKind};

/// When this device told its person that documents and photos wait for room (unix seconds); absent
/// outside such an episode.
pub const STORAGE_FULL_KEY: &str = "sync.storage_full_since";

/// The edge `status` makes, recorded at `now`:
/// - full (`noRoom` with something waiting to upload, the UI's `shownProblem` rule) without the
///   mark: the mark is set, `Filled`;
/// - the mark set and nothing waiting to upload any more: the mark goes, `Cleared`;
/// - sync off or being set up: the mark goes, silently;
/// - anything else (still full; uploads waiting while the problem is not known yet after a start,
///   which the next upload settles): nothing.
pub fn storage_edge(
    conn: &Connection,
    status: &SyncStatus,
    now: i64,
) -> Result<Option<SyncStorageNoticeKind>> {
    let marked = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [STORAGE_FULL_KEY],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .is_some();
    if matches!(status.phase, SyncPhase::Off | SyncPhase::SettingUp) {
        if marked {
            forget(conn)?;
        }
        return Ok(None);
    }
    let waiting = status.attachments.waiting_upload;
    let full = status.attachments.problem == Some(SyncAttachmentsProblem::NoRoom) && waiting > 0;
    if full && !marked {
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params![STORAGE_FULL_KEY, now.to_string()],
        )?;
        return Ok(Some(SyncStorageNoticeKind::Filled));
    }
    if marked && waiting == 0 {
        forget(conn)?;
        return Ok(Some(SyncStorageNoticeKind::Cleared));
    }
    Ok(None)
}

fn forget(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM app_config WHERE key = ?1", [STORAGE_FULL_KEY])?;
    Ok(())
}
```

- [ ] **Step 5: Turning sync off forgets the mark.** Add a test to the `#[cfg(test)]` module of `state.rs` (next to `disable_removes_triggers_and_every_sync_row`):

```rust
    #[test]
    fn disable_forgets_the_storage_full_mark() {
        let conn = migrated();
        enable(&conn, DEVICE).unwrap();
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, '1800000000')",
            [super::super::storage_notice::STORAGE_FULL_KEY],
        )
        .unwrap();
        disable(&conn).unwrap();
        assert_eq!(
            count(
                &conn,
                "SELECT COUNT(*) FROM app_config WHERE key = 'sync.storage_full_since'"
            ),
            0
        );
    }
```

Run `cd src-tauri && cargo test --lib services::sync::state::tests::disable_forgets_the_storage_full_mark` → FAIL (count 1). Then add `super::storage_notice::STORAGE_FULL_KEY,` to the key list in `state::disable` (after `super::identity::trust::NEW_DEVICES_KEY,`).

- [ ] **Step 6: Run to verify they pass**

Run: `cd src-tauri && cargo test --lib services::sync::storage_notice && cargo test --lib services::sync::state`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src/services/sync src-tauri/src/models/sync.rs
git commit -m "feat(sync): tell a full sync server once per episode and device"
```

---

### Task 5: What the profile takes on this device (storage service)

**Files:**
- Create: `src-tauri/src/services/storage_overview.rs`, `src-tauri/src/models/storage.rs`
- Modify: `src-tauri/src/services/mod.rs` (`pub mod storage_overview;` in alphabetical order, after the last `pub mod stock_…;` line), `src-tauri/src/models/mod.rs` (`pub mod storage;` after `pub mod stock_transactions_report;`, `pub use storage::*;` after `pub use stock_transactions_report::*;`), `src-tauri/src/services/backup.rs` (`fn dir_size` → `pub(crate) fn dir_size`)

**Interfaces:**
- Consumes: `files_schema::is_attached`, `attachment_store` (complete blobs have `sha256 <> ''`), `attachments::legacy_photo_path`, `backup::{dir_size, DB_FILE_NAME, STORE_FILE_NAME}`, `sync::backups::{list, BackupMark}`.
- Produces (models, all `Serialize, Deserialize, specta::Type`, per-field camelCase):
  - `pub struct StorageKindTotal { pub bytes: u64, pub items: u32, pub groups: u32 }` (`Copy`, `Default`)
  - `pub enum StoredBackupKind { Sync /* "sync" */, Update /* "update" */, Restore /* "restore" */ }`
  - `pub struct StoredBackup { pub kind: StoredBackupKind, pub created_at: i64 /* createdAt */, pub bytes: u64, pub kept: bool }`
  - `pub struct StorageOverview { pub total_bytes: u64 /* totalBytes */, pub database_bytes: u64 /* databaseBytes */, pub photos: StorageKindTotal, pub real_estate_documents: StorageKindTotal /* realEstateDocuments */, pub insurance_documents: StorageKindTotal /* insuranceDocuments */, pub backup_bytes: u64 /* backupBytes */, pub backups: Vec<StoredBackup> }`
  - `pub enum SpaceTakerKind { Photos /* "photos" */, RealEstateDocument /* "realEstateDocument" */, InsuranceDocument /* "insuranceDocument" */ }`
  - `pub struct SpaceTaker { pub id: String, pub kind: SpaceTakerKind, pub name: Option<String>, pub date: i64, pub bytes: u64, pub photos: u32, pub owner_id: String /* ownerId */, pub owner_name: String /* ownerName */ }`
- Produces (service `services::storage_overview`):
  - `pub struct AttachmentTotals { pub photos: StorageKindTotal, pub real_estate_documents: StorageKindTotal, pub insurance_documents: StorageKindTotal }` (`Default`)
  - `pub struct FileTotals { pub database_bytes: u64, pub backups: Vec<StoredBackup> }`
  - `pub fn space_takers(conn: &Connection, data_dir: &Path) -> Result<Vec<SpaceTaker>>` — every photo group and document with content held here, largest first (ties by id)
  - `pub fn totals_of(takers: &[SpaceTaker]) -> AttachmentTotals`
  - `pub fn file_totals(data_dir: &Path, db_path: &Path) -> Result<FileTotals>` — the database with its side files; the backups newest first
  - `pub fn storage_overview(attachments: AttachmentTotals, files: FileTotals) -> StorageOverview`

What counts (spec §1): content this device holds. A complete blob in `attachments.db` (`files.blobs.size`), or for a row from before the store, its legacy file (`legacy_photo_path` for photos, `file_size` for documents). Content only on another device or the sync server counts 0 and is not listed. Thumbnails count with their photo. The database is `moony.db` with `-wal`, `-shm`, `-journal`. The backups Moony made itself: the sync backups (`sync-repair-*.zip`, kept ones marked), the pre-migration copies (`moony.db.bak-<t>`, `attachments.db.bak-<t>` with side files, one entry per `<t>`) and the folders a restore moved the previous data into (`pre-restore-<t>/`, never deleted by the app). The total is the sum of the parts, so the bar adds up; files the parts do not name (key files, a log) are left out.

- [ ] **Step 1: Add the models.** Create `src-tauri/src/models/storage.rs`:

```rust
//! The storage overview (`docs/specs/2026-12-10-storage-overview-design.md` §1): what this profile
//! takes on this device, and the list behind "Co zabírá místo".

use serde::{Deserialize, Serialize};
use specta::Type;

/// One kind of attachment on this device.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct StorageKindTotal {
    /// The bytes this device holds.
    #[serde(rename = "bytes")]
    pub bytes: u64,
    /// Photos, or documents, held here.
    #[serde(rename = "items")]
    pub items: u32,
    /// Photo groups with a photo held here; 0 for documents.
    #[serde(rename = "groups")]
    pub groups: u32,
}

/// Why Moony made a backup by itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum StoredBackupKind {
    /// Before a join, repair or re-sync replaced the data (`sync-repair-*.zip`).
    #[serde(rename = "sync")]
    Sync,
    /// Before a migration (`moony.db.bak-*`, `attachments.db.bak-*`).
    #[serde(rename = "update")]
    Update,
    /// The data a restore moved aside (`pre-restore-*/`).
    #[serde(rename = "restore")]
    Restore,
}

/// A backup Moony made by itself, in the data folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct StoredBackup {
    #[serde(rename = "kind")]
    pub kind: StoredBackupKind,
    /// When it was made (unix seconds).
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "bytes")]
    pub bytes: u64,
    /// A sync backup holding something found nowhere else.
    #[serde(rename = "kept")]
    pub kept: bool,
}

/// What this profile takes on this device (`get_storage_overview`). `totalBytes` is the sum of the
/// other figures.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct StorageOverview {
    #[serde(rename = "totalBytes")]
    pub total_bytes: u64,
    #[serde(rename = "databaseBytes")]
    pub database_bytes: u64,
    #[serde(rename = "photos")]
    pub photos: StorageKindTotal,
    #[serde(rename = "realEstateDocuments")]
    pub real_estate_documents: StorageKindTotal,
    #[serde(rename = "insuranceDocuments")]
    pub insurance_documents: StorageKindTotal,
    #[serde(rename = "backupBytes")]
    pub backup_bytes: u64,
    /// Newest first.
    #[serde(rename = "backups")]
    pub backups: Vec<StoredBackup>,
}

/// What a "Co zabírá místo" row is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SpaceTakerKind {
    /// A group of a property's photos (one `real_estate_photo_batches` row).
    #[serde(rename = "photos")]
    Photos,
    #[serde(rename = "realEstateDocument")]
    RealEstateDocument,
    #[serde(rename = "insuranceDocument")]
    InsuranceDocument,
}

/// One row of "Co zabírá místo" (`get_space_takers`): content this device holds, with the place it
/// belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SpaceTaker {
    /// The photo group's id, or the document's.
    #[serde(rename = "id")]
    pub id: String,
    #[serde(rename = "kind")]
    pub kind: SpaceTakerKind,
    /// The document's name, or the photo group's description (`None` when it has none).
    #[serde(rename = "name")]
    pub name: Option<String>,
    /// The photo group's date (UTC midnight) or when the document was added (unix seconds).
    #[serde(rename = "date")]
    pub date: i64,
    #[serde(rename = "bytes")]
    pub bytes: u64,
    /// Photos of the group held here; 0 for a document.
    #[serde(rename = "photos")]
    pub photos: u32,
    /// The property's or the policy's id.
    #[serde(rename = "ownerId")]
    pub owner_id: String,
    /// The property's name or the policy's name; empty when the owner row is missing.
    #[serde(rename = "ownerName")]
    pub owner_name: String,
}
```

Register in `models/mod.rs` as stated under **Files**.

- [ ] **Step 2: Write the failing tests.** Create `src-tauri/src/services/storage_overview.rs` with this doc and test module only:

```rust
//! The storage overview (`docs/specs/2026-12-10-storage-overview-design.md` §1): what this profile
//! takes on this device by kind, the backups Moony made itself, and the list behind "Co zabírá
//! místo". Sizes are of what this device holds: content only on another device or the sync server
//! counts 0 and is not listed. Information only: nothing here deletes anything.

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::attachment_store;

    fn tables(conn: &Connection) {
        conn.execute_batch(
            r#"
            CREATE TABLE real_estate (id TEXT PRIMARY KEY, name TEXT NOT NULL);
            CREATE TABLE real_estate_photo_batches (
                id TEXT PRIMARY KEY, real_estate_id TEXT, photo_date INTEGER NOT NULL, description TEXT
            );
            CREATE TABLE real_estate_photos (
                id TEXT PRIMARY KEY, batch_id TEXT, file_path TEXT, thumbnail_path TEXT,
                blob_id TEXT, thumb_blob_id TEXT
            );
            CREATE TABLE real_estate_documents (
                id TEXT PRIMARY KEY, real_estate_id TEXT, name TEXT NOT NULL, file_path TEXT,
                blob_id TEXT, file_size INTEGER, uploaded_at INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE insurance_policies (id TEXT PRIMARY KEY, policy_name TEXT NOT NULL);
            CREATE TABLE insurance_documents (
                id TEXT PRIMARY KEY, insurance_id TEXT, name TEXT NOT NULL, file_path TEXT,
                blob_id TEXT, file_size INTEGER, uploaded_at INTEGER NOT NULL DEFAULT 0
            );
            INSERT INTO real_estate (id, name) VALUES ('re-1', 'Byt Vinohrady');
            INSERT INTO insurance_policies (id, policy_name) VALUES ('pol-1', 'Pojištění domácnosti');
            "#,
        )
        .expect("schema");
    }

    /// The main tables with the store attached in memory.
    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute("ATTACH DATABASE ':memory:' AS files", [])
            .expect("attach");
        files_schema::migrate(&conn).expect("files schema");
        tables(&conn);
        conn
    }

    fn put(conn: &Connection, len: usize) -> String {
        attachment_store::put_bytes(conn, &vec![7u8; len])
            .expect("put")
            .id
    }

    fn ids(takers: &[SpaceTaker]) -> Vec<&str> {
        takers.iter().map(|t| t.id.as_str()).collect()
    }

    #[test]
    fn takers_are_what_this_device_holds_largest_first() {
        let conn = setup_test_db();
        let dir = tempfile::tempdir().expect("tempdir");
        let (full_1, thumb_1, full_2, thumb_2) =
            (put(&conn, 300), put(&conn, 20), put(&conn, 200), put(&conn, 10));
        let deed = put(&conn, 1_000);
        let policy = put(&conn, 50);
        conn.execute_batch(&format!(
            "INSERT INTO real_estate_photo_batches VALUES ('b1', 're-1', 1609459200, 'Stav při koupi');
             INSERT INTO real_estate_photo_batches VALUES ('b2', 're-1', 1640995200, '  ');
             INSERT INTO real_estate_photos (id, batch_id, blob_id, thumb_blob_id)
                 VALUES ('p1', 'b1', '{full_1}', '{thumb_1}'), ('p2', 'b1', '{full_2}', '{thumb_2}'),
                        ('p3', 'b2', 'not-here', 'not-here-thumb');
             INSERT INTO real_estate_documents (id, real_estate_id, name, blob_id, uploaded_at)
                 VALUES ('d1', 're-1', 'Kupní smlouva.pdf', '{deed}', 1700000000);
             INSERT INTO real_estate_documents (id, real_estate_id, name, file_path, file_size, uploaded_at)
                 VALUES ('d0', 're-1', 'Starý posudek.pdf', 'real_estate_documents/re-1/x.pdf', 70, 1600000000);
             INSERT INTO insurance_documents (id, insurance_id, name, blob_id, uploaded_at)
                 VALUES ('i1', 'pol-1', 'Pojistná smlouva.pdf', '{policy}', 1700000001);"
        ))
        .expect("rows");

        let takers = space_takers(&conn, dir.path()).expect("takers");
        assert_eq!(ids(&takers), ["d1", "b1", "d0", "i1"], "b2 is not on this device");
        let group = &takers[1];
        assert_eq!(group.kind, SpaceTakerKind::Photos);
        assert_eq!((group.bytes, group.photos), (530, 2));
        assert_eq!(group.name.as_deref(), Some("Stav při koupi"));
        assert_eq!((group.owner_id.as_str(), group.owner_name.as_str()), ("re-1", "Byt Vinohrady"));
        assert_eq!(group.date, 1_609_459_200);
        let insurance = &takers[3];
        assert_eq!(insurance.kind, SpaceTakerKind::InsuranceDocument);
        assert_eq!(insurance.owner_name, "Pojištění domácnosti");
        assert_eq!(insurance.name.as_deref(), Some("Pojistná smlouva.pdf"));
    }

    #[test]
    fn an_incomplete_blob_counts_as_absent() {
        let conn = setup_test_db();
        let dir = tempfile::tempdir().expect("tempdir");
        conn.execute_batch(
            "INSERT INTO files.blobs (id, data, size, sha256) VALUES ('partial', zeroblob(500), 500, '');
             INSERT INTO real_estate_documents (id, real_estate_id, name, blob_id) VALUES ('d', 're-1', 'x.pdf', 'partial');",
        )
        .expect("rows");
        assert!(space_takers(&conn, dir.path()).expect("takers").is_empty());
    }

    #[test]
    fn without_the_store_only_files_from_before_it_count() {
        let conn = Connection::open_in_memory().expect("in-memory db");
        tables(&conn);
        let dir = tempfile::tempdir().expect("tempdir");
        conn.execute_batch(
            "INSERT INTO insurance_documents (id, insurance_id, name, blob_id) VALUES ('i1', 'pol-1', 'a.pdf', 'blob');
             INSERT INTO insurance_documents (id, insurance_id, name, file_path, file_size) VALUES ('i0', 'pol-1', 'b.pdf', 'insurance_documents/pol-1/b.pdf', 40);",
        )
        .expect("rows");
        let takers = space_takers(&conn, dir.path()).expect("takers");
        assert_eq!(ids(&takers), ["i0"]);
        assert_eq!(takers[0].bytes, 40);
    }

    #[test]
    fn photos_from_before_the_store_count_their_files_inside_the_photo_folder() {
        let conn = setup_test_db();
        let dir = tempfile::tempdir().expect("tempdir");
        let batch = dir.path().join("real_estate_photos/re-1/b1");
        std::fs::create_dir_all(&batch).expect("dirs");
        std::fs::write(batch.join("p.jpg"), b"jpeg").expect("photo");
        std::fs::write(batch.join("p_thumb.jpg"), b"thumb").expect("thumb");
        std::fs::write(dir.path().join("moony.db"), b"secret database").expect("db");
        conn.execute_batch(
            "INSERT INTO real_estate_photo_batches VALUES ('b1', 're-1', 1609459200, NULL);
             INSERT INTO real_estate_photos (id, batch_id, file_path, thumbnail_path)
                 VALUES ('p1', 'b1', 'real_estate_photos/re-1/b1/p.jpg', 'real_estate_photos/re-1/b1/p_thumb.jpg'),
                        ('p2', 'b1', '../moony.db', '../moony.db');",
        )
        .expect("rows");
        let takers = space_takers(&conn, dir.path()).expect("takers");
        assert_eq!(takers.len(), 1);
        assert_eq!((takers[0].bytes, takers[0].photos), (9, 1), "a path outside counts nothing");
        assert_eq!(takers[0].name, None);
    }

    fn taker(kind: SpaceTakerKind, bytes: u64, photos: u32) -> SpaceTaker {
        SpaceTaker {
            id: format!("{kind:?}-{bytes}"),
            kind,
            name: None,
            date: 0,
            bytes,
            photos,
            owner_id: "o".into(),
            owner_name: "O".into(),
        }
    }

    #[test]
    fn totals_add_up_by_kind() {
        let totals = totals_of(&[
            taker(SpaceTakerKind::Photos, 500, 3),
            taker(SpaceTakerKind::Photos, 100, 1),
            taker(SpaceTakerKind::RealEstateDocument, 70, 0),
            taker(SpaceTakerKind::InsuranceDocument, 40, 0),
            taker(SpaceTakerKind::InsuranceDocument, 10, 0),
        ]);
        assert_eq!(totals.photos, StorageKindTotal { bytes: 600, items: 4, groups: 2 });
        assert_eq!(totals.real_estate_documents, StorageKindTotal { bytes: 70, items: 1, groups: 0 });
        assert_eq!(totals.insurance_documents, StorageKindTotal { bytes: 50, items: 2, groups: 0 });
    }

    #[test]
    fn file_totals_find_the_database_and_every_backup_moony_made() {
        let dir = tempfile::tempdir().expect("tempdir");
        let write = |name: &str, len: usize| {
            std::fs::write(dir.path().join(name), vec![0u8; len]).expect("write");
        };
        write("moony.db", 10);
        write("moony.db-wal", 5);
        write("moony.db.bak-1700000000", 8);
        write("moony.db.bak-1700000000-wal", 2);
        write("attachments.db.bak-1700000000", 4);
        write("moony.db.bak-later", 3);
        write("sync-repair-1700000100.zip", 6);
        write("sync-repair-1700000200-kept.zip", 7);
        write("notes.txt", 100);
        std::fs::create_dir(dir.path().join("pre-restore-1700000300")).expect("dir");
        write("pre-restore-1700000300/salt", 9);

        let files = file_totals(dir.path(), &dir.path().join("moony.db")).expect("files");
        assert_eq!(files.database_bytes, 15);
        let seen: Vec<(StoredBackupKind, i64, u64, bool)> = files
            .backups
            .iter()
            .map(|b| (b.kind, b.created_at, b.bytes, b.kept))
            .collect();
        assert_eq!(
            seen,
            [
                (StoredBackupKind::Restore, 1_700_000_300, 9, false),
                (StoredBackupKind::Sync, 1_700_000_200, 7, true),
                (StoredBackupKind::Sync, 1_700_000_100, 6, false),
                (StoredBackupKind::Update, 1_700_000_000, 14, false),
            ]
        );
    }

    #[test]
    fn the_overview_adds_every_part_once() {
        let attachments = AttachmentTotals {
            photos: StorageKindTotal { bytes: 600, items: 4, groups: 2 },
            real_estate_documents: StorageKindTotal { bytes: 70, items: 1, groups: 0 },
            insurance_documents: StorageKindTotal::default(),
        };
        let files = FileTotals {
            database_bytes: 15,
            backups: vec![StoredBackup {
                kind: StoredBackupKind::Update,
                created_at: 1,
                bytes: 14,
                kept: false,
            }],
        };
        let overview = storage_overview(attachments, files);
        assert_eq!(overview.total_bytes, 699);
        assert_eq!(overview.backup_bytes, 14);
        assert_eq!(overview.database_bytes, 15);
        assert_eq!(overview.photos.groups, 2);
    }
}
```

Add `pub mod storage_overview;` to `services/mod.rs`.

- [ ] **Step 3: Run to verify they fail**

Run: `cd src-tauri && cargo test --lib services::storage_overview`
Expected: compile errors (`space_takers`, `totals_of`, `file_totals`, `storage_overview`, `AttachmentTotals`, `FileTotals` missing).

- [ ] **Step 4: Implement** above the test module (and make `dir_size` in `services/backup.rs` `pub(crate)`):

```rust
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use rusqlite::Connection;

use crate::db::files_schema;
use crate::error::Result;
use crate::models::{
    SpaceTaker, SpaceTakerKind, StorageKindTotal, StorageOverview, StoredBackup, StoredBackupKind,
};
use crate::services::attachments::legacy_photo_path;
use crate::services::backup::{dir_size, DB_FILE_NAME, STORE_FILE_NAME};
use crate::services::sync::backups::{self as sync_backups, BackupMark};

/// The side files SQLite keeps next to a database file, the file itself first.
const SIDE_SUFFIXES: [&str; 4] = ["", "-wal", "-shm", "-journal"];
/// A folder a restore moved the previous data into (`backup::restore_backup`).
const PRE_RESTORE_PREFIX: &str = "pre-restore-";

/// What the attachment tables hold on this device, by kind.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AttachmentTotals {
    pub photos: StorageKindTotal,
    pub real_estate_documents: StorageKindTotal,
    pub insurance_documents: StorageKindTotal,
}

/// The profile's files: the database with its side files, and the backups Moony made, newest
/// first.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FileTotals {
    pub database_bytes: u64,
    pub backups: Vec<StoredBackup>,
}

/// One document table and its owners.
struct DocumentTable {
    kind: SpaceTakerKind,
    table: &'static str,
    owner_column: &'static str,
    owners: &'static str,
    owner_name: &'static str,
}

const REAL_ESTATE_DOCUMENTS: DocumentTable = DocumentTable {
    kind: SpaceTakerKind::RealEstateDocument,
    table: "real_estate_documents",
    owner_column: "real_estate_id",
    owners: "real_estate",
    owner_name: "name",
};

const INSURANCE_DOCUMENTS: DocumentTable = DocumentTable {
    kind: SpaceTakerKind::InsuranceDocument,
    table: "insurance_documents",
    owner_column: "insurance_id",
    owners: "insurance_policies",
    owner_name: "policy_name",
};

/// SQL for the size of the complete blob `column` names (`attachment_store`: an incomplete one,
/// `sha256 = ''`, is absent), or `NULL` without the store.
fn held(column: &str, store: bool) -> String {
    if store {
        format!("(SELECT fb.size FROM files.blobs fb WHERE fb.id = {column} AND fb.sha256 <> '')")
    } else {
        "NULL".to_string()
    }
}

fn bytes_of(size: Option<i64>) -> u64 {
    size.and_then(|n| u64::try_from(n).ok()).unwrap_or(0)
}

fn file_len(path: &Path) -> u64 {
    fs::metadata(path).map(|meta| meta.len()).unwrap_or(0)
}

/// Every photo group and document with content held here, largest first (ties by id).
pub fn space_takers(conn: &Connection, data_dir: &Path) -> Result<Vec<SpaceTaker>> {
    let store = files_schema::is_attached(conn)?;
    let mut takers = photo_groups(conn, data_dir, store)?;
    takers.extend(documents(conn, &REAL_ESTATE_DOCUMENTS, store)?);
    takers.extend(documents(conn, &INSURANCE_DOCUMENTS, store)?);
    takers.retain(|taker| taker.bytes > 0);
    takers.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.id.cmp(&b.id)));
    Ok(takers)
}

/// One photo row with its group, as `photo_groups` reads it.
struct PhotoRow {
    batch: String,
    owner_id: String,
    owner_name: String,
    description: Option<String>,
    date: i64,
    blob_id: Option<String>,
    file_path: Option<String>,
    thumbnail_path: Option<String>,
    full: Option<i64>,
    thumb: Option<i64>,
}

fn photo_groups(conn: &Connection, data_dir: &Path, store: bool) -> Result<Vec<SpaceTaker>> {
    let sql = format!(
        "SELECT b.id, b.real_estate_id, COALESCE(r.name, ''), b.description, b.photo_date, \
                p.blob_id, p.file_path, p.thumbnail_path, {}, {} \
         FROM real_estate_photos p \
         JOIN real_estate_photo_batches b ON b.id = p.batch_id \
         LEFT JOIN real_estate r ON r.id = b.real_estate_id \
         ORDER BY b.id, p.id",
        held("p.blob_id", store),
        held("p.thumb_blob_id", store)
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |r| {
        Ok(PhotoRow {
            batch: r.get(0)?,
            owner_id: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
            owner_name: r.get(2)?,
            description: r.get(3)?,
            date: r.get(4)?,
            blob_id: r.get(5)?,
            file_path: r.get(6)?,
            thumbnail_path: r.get(7)?,
            full: r.get(8)?,
            thumb: r.get(9)?,
        })
    })?;
    let mut groups: BTreeMap<String, SpaceTaker> = BTreeMap::new();
    for row in rows {
        let row = row?;
        let bytes = if row.blob_id.is_some() {
            bytes_of(row.full) + bytes_of(row.thumb)
        } else {
            // A photo from before the store: its files, only inside the photo folder.
            [row.file_path.as_deref(), row.thumbnail_path.as_deref()]
                .into_iter()
                .flatten()
                .filter_map(|rel| legacy_photo_path(data_dir, rel).ok())
                .map(|path| file_len(&path))
                .sum()
        };
        let group = groups.entry(row.batch.clone()).or_insert_with(|| SpaceTaker {
            id: row.batch.clone(),
            kind: SpaceTakerKind::Photos,
            name: row.description.clone().filter(|d| !d.trim().is_empty()),
            date: row.date,
            bytes: 0,
            photos: 0,
            owner_id: row.owner_id.clone(),
            owner_name: row.owner_name.clone(),
        });
        if bytes > 0 {
            group.bytes += bytes;
            group.photos += 1;
        }
    }
    Ok(groups.into_values().collect())
}

fn documents(conn: &Connection, t: &DocumentTable, store: bool) -> Result<Vec<SpaceTaker>> {
    let sql = format!(
        "SELECT d.id, d.{owner}, COALESCE(o.{name}, ''), d.name, COALESCE(d.uploaded_at, 0), \
                CASE WHEN d.blob_id IS NULL THEN d.file_size ELSE {held} END \
         FROM {table} d LEFT JOIN {owners} o ON o.id = d.{owner}",
        owner = t.owner_column,
        name = t.owner_name,
        held = held("d.blob_id", store),
        table = t.table,
        owners = t.owners,
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |r| {
        Ok(SpaceTaker {
            id: r.get(0)?,
            kind: t.kind,
            name: Some(r.get(3)?),
            date: r.get(4)?,
            bytes: bytes_of(r.get(5)?),
            photos: 0,
            owner_id: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
            owner_name: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

/// The totals by kind of `space_takers`' list.
pub fn totals_of(takers: &[SpaceTaker]) -> AttachmentTotals {
    let mut totals = AttachmentTotals::default();
    for taker in takers {
        let total = match taker.kind {
            SpaceTakerKind::Photos => &mut totals.photos,
            SpaceTakerKind::RealEstateDocument => &mut totals.real_estate_documents,
            SpaceTakerKind::InsuranceDocument => &mut totals.insurance_documents,
        };
        total.bytes = total.bytes.saturating_add(taker.bytes);
        if taker.kind == SpaceTakerKind::Photos {
            total.items += taker.photos;
            total.groups += 1;
        } else {
            total.items += 1;
        }
    }
    totals
}

/// The database at `db_path` with its side files, and the backups Moony made in `data_dir`, newest
/// first.
pub fn file_totals(data_dir: &Path, db_path: &Path) -> Result<FileTotals> {
    let mut backups: Vec<StoredBackup> = sync_backups::list(data_dir)?
        .into_iter()
        .map(|backup| StoredBackup {
            kind: StoredBackupKind::Sync,
            created_at: backup.created_at,
            bytes: backup.bytes,
            kept: backup.mark == BackupMark::Kept,
        })
        .collect();
    backups.extend(update_copies(data_dir));
    backups.extend(restore_folders(data_dir));
    backups.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(FileTotals {
        database_bytes: with_side_files(db_path),
        backups,
    })
}

fn with_side_files(path: &Path) -> u64 {
    SIDE_SUFFIXES
        .iter()
        .map(|suffix| {
            let mut name = path.as_os_str().to_owned();
            name.push(suffix);
            file_len(Path::new(&name))
        })
        .sum()
}

/// The pre-migration copies (`moony.db.bak-<t>`, `attachments.db.bak-<t>` and their side files),
/// one backup per `<t>`.
fn update_copies(data_dir: &Path) -> Vec<StoredBackup> {
    let Ok(entries) = fs::read_dir(data_dir) else {
        return Vec::new();
    };
    let mut by_time: BTreeMap<i64, u64> = BTreeMap::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(rest) = [DB_FILE_NAME, STORE_FILE_NAME]
            .iter()
            .find_map(|base| name.strip_prefix(*base)?.strip_prefix(".bak-"))
        else {
            continue;
        };
        let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
        let (stamp, tail) = rest.split_at(digits);
        let Ok(at) = stamp.parse::<i64>() else {
            continue;
        };
        if !SIDE_SUFFIXES.contains(&tail) {
            continue;
        }
        let len = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        *by_time.entry(at).or_default() += len;
    }
    by_time
        .into_iter()
        .map(|(created_at, bytes)| StoredBackup {
            kind: StoredBackupKind::Update,
            created_at,
            bytes,
            kept: false,
        })
        .collect()
}

/// The folders a restore moved the previous data into (`pre-restore-<t>/`).
fn restore_folders(data_dir: &Path) -> Vec<StoredBackup> {
    let Ok(entries) = fs::read_dir(data_dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let at = name.strip_prefix(PRE_RESTORE_PREFIX)?.parse::<i64>().ok()?;
            Some(StoredBackup {
                kind: StoredBackupKind::Restore,
                created_at: at,
                bytes: dir_size(&entry.path()),
                kept: false,
            })
        })
        .collect()
}

/// The card's figures: every part once, the total their sum.
pub fn storage_overview(attachments: AttachmentTotals, files: FileTotals) -> StorageOverview {
    let backup_bytes = files
        .backups
        .iter()
        .map(|backup| backup.bytes)
        .fold(0u64, u64::saturating_add);
    let total_bytes = [
        files.database_bytes,
        attachments.photos.bytes,
        attachments.real_estate_documents.bytes,
        attachments.insurance_documents.bytes,
        backup_bytes,
    ]
    .into_iter()
    .fold(0u64, u64::saturating_add);
    StorageOverview {
        total_bytes,
        database_bytes: files.database_bytes,
        photos: attachments.photos,
        real_estate_documents: attachments.real_estate_documents,
        insurance_documents: attachments.insurance_documents,
        backup_bytes,
        backups: files.backups,
    }
}
```

- [ ] **Step 5: Run to verify they pass**

Run: `cd src-tauri && cargo test --lib services::storage_overview && cargo test --lib services::backup`
Expected: PASS (7 new tests; the backup tests unchanged).

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/services/storage_overview.rs src-tauri/src/services/mod.rs src-tauri/src/services/backup.rs src-tauri/src/models/storage.rs src-tauri/src/models/mod.rs
git commit -m "feat(storage): measure what the profile takes on this device"
```

---

### Task 6: Four commands through the type contract

**Files:**
- Create: `src-tauri/src/commands/storage.rs`
- Modify: `src-tauri/src/commands/sync.rs`, `src-tauri/src/commands/mod.rs` (`pub mod storage;` after `pub mod stock_transactions_report;`), `src-tauri/src/lib.rs`, `src-tauri/src/bindings.rs`, `shared/schema.ts`, `shared/generated-types.ts` (regenerated), `src/lib/tauri-api.ts`

**Interfaces:**
- Consumes: Tasks 3–5.
- Produces:
  - Rust commands: `get_storage_overview() -> StorageOverview`, `get_space_takers() -> Vec<SpaceTaker>`, `sync_server_usage() -> Option<SyncServerUsage>`, `sync_storage_notice() -> Option<SyncStorageNotice>`.
  - TS (`src/lib/tauri-api.ts`): `storageApi.overview(): Promise<StorageOverview>`, `storageApi.spaceTakers(): Promise<SpaceTaker[]>`, `deviceSyncApi.serverUsage(): Promise<SyncServerUsage | null>`, `deviceSyncApi.storageNotice(): Promise<SyncStorageNotice | null>`.
  - TS types in `shared/schema.ts`: `SyncLimitScope`, `SyncServerUsage`, `SyncStorageNoticeKind`, `SyncStorageNotice`, `StorageKindTotal`, `StoredBackupKind`, `StoredBackup`, `StorageOverview`, `SpaceTakerKind`, `SpaceTaker` (shapes below).

Command handlers are thin and untested (testing policy); the services carry the tests.

- [ ] **Step 1: Steps 1–2 of the contract: the storage commands.** Create `src-tauri/src/commands/storage.rs`:

```rust
//! The storage overview (`docs/specs/2026-12-10-storage-overview-design.md` §1): thin wrappers over
//! `services::storage_overview`. The database is held for the attachment rows only; the files are
//! measured after it is released.

use tauri::{AppHandle, State};

use crate::db::Database;
use crate::error::Result;
use crate::models::{SpaceTaker, StorageOverview};
use crate::services::{backup, profile_dir, storage_overview};

/// What the open profile takes on this device, by kind.
#[tauri::command]
pub async fn get_storage_overview(
    app: AppHandle,
    db: State<'_, Database>,
) -> Result<StorageOverview> {
    let dir = profile_dir::open_profile_dir(&app)?;
    let takers = db.with_conn(|conn| storage_overview::space_takers(conn, &dir))?;
    let files = storage_overview::file_totals(&dir, &dir.join(backup::DB_FILE_NAME))?;
    Ok(storage_overview::storage_overview(
        storage_overview::totals_of(&takers),
        files,
    ))
}

/// "Co zabírá místo": the photo groups and documents this device holds, largest first.
#[tauri::command]
pub async fn get_space_takers(app: AppHandle, db: State<'_, Database>) -> Result<Vec<SpaceTaker>> {
    let dir = profile_dir::open_profile_dir(&app)?;
    db.with_conn(|conn| storage_overview::space_takers(conn, &dir))
}
```

Add `pub mod storage;` to `commands/mod.rs`.

- [ ] **Step 2: The sync commands.** In `commands/sync.rs`, add `SyncServerUsage, SyncStorageNotice` to the `use crate::models::sync::{…}` list and `storage_notice, usage` to the `use crate::services::sync::{feature, join, keys, server, setup, state};` list. Add after `get_sync_status`:

```rust
/// The sync server's part of the storage card (`usage::fetch_server_usage`): `None` while sync is
/// off, and from a server without the `usage` feature. The credentials are read in one hold and
/// released before the server is asked.
#[tauri::command]
pub async fn sync_server_usage(db: State<'_, Database>) -> Result<Option<SyncServerUsage>> {
    require_feature()?;
    let session = db.current_session()?;
    let creds = session.with_conn(|conn| {
        if !state::load(conn)?.is_some_and(|sync| sync.enabled) {
            return Ok(None);
        }
        keys::credentials(conn)
    })?;
    let Some(creds) = creds else {
        return Ok(None);
    };
    let relay = HttpRelay::new(&creds.relay_url)?;
    usage::fetch_server_usage(&relay, &creds.account, &creds.auth())
        .await
        .map_err(app_error)
}

/// Whether documents and photos just started or stopped waiting for room on the sync server,
/// once per episode on this device (`storage_notice::storage_edge`); the shells show the system
/// notification.
#[tauri::command]
pub async fn sync_storage_notice(
    app: AppHandle,
    db: State<'_, Database>,
) -> Result<Option<SyncStorageNotice>> {
    require_feature()?;
    let status = current_status(&app, &db)?;
    let now = chrono::Utc::now().timestamp();
    let kind = db.with_conn(|conn| storage_notice::storage_edge(conn, &status, now))?;
    Ok(kind.map(|kind| SyncStorageNotice {
        kind,
        waiting: status.attachments.waiting_upload,
    }))
}
```

- [ ] **Step 3: Step 3 of the contract: register the handlers** in `src-tauri/src/lib.rs`. After `commands::backup::open_data_folder,` add:

```rust
            // Storage overview (services::storage_overview)
            commands::storage::get_storage_overview,
            commands::storage::get_space_takers,
```

After `commands::sync::get_sync_status,` add:

```rust
            commands::sync::sync_server_usage,
            commands::sync::sync_storage_notice,
```

- [ ] **Step 4: Steps 4–5: register the types and regenerate.** In `bindings.rs`, after `types.register::<crate::models::SyncBackupEntry>();` add:

```rust

    // Storage overview (docs/specs/2026-12-10-storage-overview-design.md)
    types.register::<crate::models::SyncLimitScope>();
    types.register::<crate::models::SyncServerUsage>();
    types.register::<crate::models::SyncStorageNoticeKind>();
    types.register::<crate::models::SyncStorageNotice>();
    types.register::<crate::models::StorageKindTotal>();
    types.register::<crate::models::StoredBackupKind>();
    types.register::<crate::models::StoredBackup>();
    types.register::<crate::models::StorageOverview>();
    types.register::<crate::models::SpaceTakerKind>();
    types.register::<crate::models::SpaceTaker>();
```

Run: `cd src-tauri && cargo test generate_bindings -- --ignored`
Expected: PASS; `git diff shared/generated-types.ts` shows the ten new types and nothing else.

- [ ] **Step 5: Step 6: mirror into `shared/schema.ts`.** After `export interface SyncBackupEntry { … }` add:

```ts
/**
 * What `SyncServerUsage.usedBytes` is measured against (storage spec §2): the person's own limit
 * (`person`: everything the person stores on the sync server) or the server's limit per profile
 * (`profileAttachments`: this profile's documents and photos).
 */
export type SyncLimitScope = 'person' | 'profileAttachments';

/** The sync server's part of the storage card; `limitBytes` null: the server reports no limit. */
export interface SyncServerUsage {
  usedBytes: number;
  limitBytes: number | null;
  limitScope: SyncLimitScope;
}

/** `filled`: documents and photos started waiting for room; `cleared`: nothing waits any more. */
export type SyncStorageNoticeKind = 'filled' | 'cleared';

/** One system notification to show now, once per episode and device. */
export interface SyncStorageNotice {
  kind: SyncStorageNoticeKind;
  /** Documents and photos waiting to upload on this device. */
  waiting: number;
}
```

After `export interface DataLocation { … }` add:

```ts
/** One kind of attachment on this device (storage spec §1). */
export interface StorageKindTotal {
  bytes: number;
  /** Photos, or documents, held here. */
  items: number;
  /** Photo groups with a photo held here; 0 for documents. */
  groups: number;
}

/** Why Moony made a backup by itself: before sync replaced data, before an update, a restore's copy. */
export type StoredBackupKind = 'sync' | 'update' | 'restore';

export interface StoredBackup {
  kind: StoredBackupKind;
  /** Unix seconds. */
  createdAt: number;
  bytes: number;
  /** A sync backup holding something found nowhere else. */
  kept: boolean;
}

/** What the open profile takes on this device; `totalBytes` is the sum of the other figures. */
export interface StorageOverview {
  totalBytes: number;
  databaseBytes: number;
  photos: StorageKindTotal;
  realEstateDocuments: StorageKindTotal;
  insuranceDocuments: StorageKindTotal;
  backupBytes: number;
  /** Newest first. */
  backups: StoredBackup[];
}

export type SpaceTakerKind = 'photos' | 'realEstateDocument' | 'insuranceDocument';

/** One row of "Co zabírá místo": content this device holds, with the place it belongs to. */
export interface SpaceTaker {
  /** The photo group's id or the document's. */
  id: string;
  kind: SpaceTakerKind;
  /** The document's name or the photo group's description. */
  name: string | null;
  /** The photo group's day (UTC midnight) or when the document was added (unix seconds). */
  date: number;
  bytes: number;
  /** Photos of the group held here; 0 for a document. */
  photos: number;
  /** The property's or the policy's id. */
  ownerId: string;
  ownerName: string;
}
```

- [ ] **Step 6: Step 7: the wrappers** in `src/lib/tauri-api.ts`. Add `SpaceTaker`, `StorageOverview`, `SyncServerUsage`, `SyncStorageNotice` to the `import type { … } from '@shared/schema'` list. In `deviceSyncApi`, after `listBackups`, add:

```ts
  /** The sync server's part of the storage card; `null` with sync off or an older server. */
  serverUsage: () => tauriInvoke<SyncServerUsage | null>('sync_server_usage'),

  /** The storage notice to show now, once per episode on this device; usually `null`. */
  storageNotice: () => tauriInvoke<SyncStorageNotice | null>('sync_storage_notice'),
```

After the `dataApi` object add:

```ts
// ============================================================================
// Storage overview (docs/specs/2026-12-10-storage-overview-design.md)
// ============================================================================

export const storageApi = {
  /** What the open profile takes on this device, by kind. */
  overview: () => tauriInvoke<StorageOverview>('get_storage_overview'),
  /** "Co zabírá místo": what this device holds, largest first. */
  spaceTakers: () => tauriInvoke<SpaceTaker[]>('get_space_takers'),
};
```

- [ ] **Step 7: Verify**

Run: `cd src-tauri && cargo clippy --all-targets -- -D warnings`, then from the root `npm run typecheck && npm run lint`
Expected: both clean. `git diff --stat shared/generated-types.ts` shows only the regeneration of Step 4, which the commit below includes.

- [ ] **Step 8: Commit**

```bash
git add src-tauri/src/commands src-tauri/src/lib.rs src-tauri/src/bindings.rs shared/schema.ts shared/generated-types.ts src/lib/tauri-api.ts
git commit -m "feat(storage): commands for the storage card and the storage notices"
```

---

### Task 7: The desktop gains the notification plugin

**Files:**
- Modify: `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`, `src/lib/tauri-api.ts` (comment), `THIRD_PARTY_LICENSES.md` (regenerated)

**Interfaces:**
- Produces: `notificationsApi.schedule(options)` (`plugin:notification|notify`) works on macOS, Windows and Linux too. Options without `schedule` show at once.

On the desktop the plugin's `isPermissionGranted` always answers granted; the operating system's own notification settings decide (macOS asks on the first notification of a signed app).

- [ ] **Step 1: Cargo.** In `src-tauri/Cargo.toml`, remove the line `tauri-plugin-notification = "2"` from the table `[target.'cfg(any(target_os = "ios", target_os = "android"))'.dependencies]` and change that table's comment `# Mobile only: haptic feedback and local notifications (Phase 4 agenda reminders)` to `# Mobile only: haptic feedback and the QR scanner`. Under `[dependencies]`, after `tauri-plugin-fs = "2"`, add:

```toml
# Local notifications: the phone's reminders, and on every platform the sync server's storage notices
tauri-plugin-notification = "2"
```

The `[patch.crates-io]` entry (the vendored plugin) stays as it is.

- [ ] **Step 2: Register it everywhere.** In `src-tauri/src/lib.rs`, in the `#[cfg(mobile)]` block remove the two lines

```rust
            // The phone's reminder notifications (Nastavení → Oznámení) are scheduled through it.
            .plugin(tauri_plugin_notification::init())
```

and after `builder = builder.plugin(moony_keychain::init());` add:

```rust

    // Local notifications on every platform: the phone's reminders (Nastavení → Oznámení) and the
    // sync server's storage notices (`useStorageNotices`).
    builder = builder.plugin(tauri_plugin_notification::init());
```

- [ ] **Step 3: The desktop capability.** In `src-tauri/capabilities/default.json` add `"notification:default",` after `"log:default",` and end its `description` with ` It may show system notifications (the sync server's storage notices).` (inside the string, before the closing quote).

- [ ] **Step 4: The wrapper's comment.** In `src/lib/tauri-api.ts`, in the comment above `notificationsApi`, replace the sentence `Only the phones schedule (\`use-notification-schedule.ts\`).` with `Only the phones schedule (\`use-notification-schedule.ts\`); both shells show the storage notices at once (\`use-storage-notices.ts\`).`

- [ ] **Step 5: Build and the inventory.**

Run: `cd src-tauri && cargo check && cargo clippy --all-targets -- -D warnings && cd .. && ./scripts/cargo-audit.sh && npm run licenses`
Expected: the check builds the vendored plugin's desktop part and validates the capability (an unknown permission fails the build script); the audit passes; `THIRD_PARTY_LICENSES.md` gains the desktop notification crates.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/lib.rs src-tauri/capabilities/default.json src/lib/tauri-api.ts THIRD_PARTY_LICENSES.md
git commit -m "feat(desktop): system notifications through the notification plugin"
```

---

### Task 8: The copy in ten languages

**Files:**
- Modify: `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/settings.json`, `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/deviceSync.json`

**Interfaces:**
- Produces the keys every later task uses: `settings:storage.*` (the whole block below) and `deviceSync:indicator.noRoom`, `deviceSync:attachments.waitingForRoom` (plural), `deviceSync:attachments.roomDetails`. Interpolations: `{{count}}`, `{{size}}`, `{{left}}`, `{{percent}}`, `{{used}}`, `{{limit}}`, `{{host}}`, `{{date}}`, `{{place}}`, identical in every locale.

Nothing reads the keys yet, so every gate stays green; the parity test (`src/i18n/locales.test.ts`) checks keys, plural forms and variables. Two keys go away later, in the tasks that stop using them: `deviceSync:attachments.problem.noRoom` (Task 10) and `settings:data.size` (Task 12).

- [ ] **Step 1: settings.json.** In each locale add a new top-level key `"storage"` right after the `"data"` object, with the block for that locale.

`en`:

```json
  "storage": {
    "title": "Storage",
    "description": "How much space your data, attachments and backups take.",
    "onThisComputer": "on this computer",
    "onThisPhone": "on this phone",
    "meterLabel": "Space on this device by kind",
    "kind": {
      "photos": "Property photos",
      "realEstateDocuments": "Property documents",
      "insuranceDocuments": "Insurance documents"
    },
    "database": "Database",
    "databaseHint": "Accounts, transactions, history and settings. Encrypted.",
    "photos_one": "{{count}} photo",
    "photos_other": "{{count}} photos",
    "groups_one": "{{count}} group",
    "groups_other": "{{count}} groups",
    "documents_one": "{{count}} document",
    "documents_other": "{{count}} documents",
    "none": "None",
    "backups": "Backups kept in Moony",
    "backupCount_one": "{{count}} backup",
    "backupCount_other": "{{count}} backups",
    "backupsNone": "None. Moony makes them itself before it replaces something.",
    "outsideNote": "Backups saved with “Back up now” are kept outside Moony and are not counted here.",
    "whatTakesSpace": "What takes space",
    "server": {
      "title": "Sync server · {{host}}",
      "used": "{{used}} of {{limit}} · {{percent}}",
      "full": "{{used}} of {{limit}} · full",
      "noLimit": "{{used}} on the server",
      "meterLabel": "Use of the sync server's limit",
      "personNote": "The limit counts your documents and photos and the encrypted copy of your data. Backups stay on your devices.",
      "profileNote": "The server's limit applies to this profile's documents and photos. Backups stay on your devices."
    },
    "near": {
      "title": "The sync server's storage is {{percent}} full",
      "body": "{{left}} left. When it runs out, new documents and photos wait on the device where you added them. Everything else keeps syncing."
    },
    "full": {
      "title": "The sync server's storage is full",
      "body_one": "{{count}} new document or photo ({{size}}) waits on this device and is not on your other devices yet. Everything else keeps syncing.",
      "body_other": "{{count}} new documents and photos ({{size}}) wait on this device and are not on your other devices yet. Everything else keeps syncing.",
      "freeProfile": "Free at least {{size}}, or ask whoever runs the sync server for more room.",
      "freePerson": "Free at least {{size}}.",
      "whenBack": "Space on the server comes back at the daily clean-up one of your devices runs, usually within 24 hours. Documents and photos uploaded in the last 7 days free their space 7 days after the upload."
    },
    "what": {
      "description": "Documents and photos on this device, largest first. Delete them where they belong, as usual.",
      "all": "All",
      "photos": "Photos",
      "batch": "Photos from {{date}}",
      "open": "Open",
      "empty": "No documents or photos on this device."
    },
    "backupsDialog": {
      "description": "Copies Moony made by itself before it replaced something. They stay in the data folder and never go to the sync server.",
      "update": "Before an update",
      "updateHint": "Only the database. Moony keeps the newest copy in case an update fails.",
      "restore": "Before a restore from a backup",
      "restoreHint": "Your data as they were before you restored a backup.",
      "total": "{{size}} in total",
      "empty": "No backups kept in Moony."
    },
    "notice": {
      "filledBody_one": "{{count}} document or photo waits on this device. Everything else keeps syncing.",
      "filledBody_other": "{{count}} documents and photos wait on this device. Everything else keeps syncing.",
      "clearedTitle": "Documents and photos sync again",
      "clearedBody": "Nothing waits for room on the sync server any more."
    }
  },
```

`cs`:

```json
  "storage": {
    "title": "Úložiště",
    "description": "Kolik místa zabírají vaše data, přílohy a zálohy.",
    "onThisComputer": "v tomto počítači",
    "onThisPhone": "v tomto telefonu",
    "meterLabel": "Místo v tomto zařízení podle druhu",
    "kind": {
      "photos": "Fotky nemovitostí",
      "realEstateDocuments": "Dokumenty nemovitostí",
      "insuranceDocuments": "Dokumenty pojištění"
    },
    "database": "Databáze",
    "databaseHint": "Účty, transakce, historie a nastavení. Šifrovaná.",
    "photos_one": "{{count}} fotka",
    "photos_few": "{{count}} fotky",
    "photos_other": "{{count}} fotek",
    "groups_one": "{{count}} skupina",
    "groups_few": "{{count}} skupiny",
    "groups_other": "{{count}} skupin",
    "documents_one": "{{count}} dokument",
    "documents_few": "{{count}} dokumenty",
    "documents_other": "{{count}} dokumentů",
    "none": "Žádné",
    "backups": "Zálohy uložené v Moony",
    "backupCount_one": "{{count}} záloha",
    "backupCount_few": "{{count}} zálohy",
    "backupCount_other": "{{count}} záloh",
    "backupsNone": "Žádné. Moony je dělá sama, než něco nahradí.",
    "outsideNote": "Zálohy uložené tlačítkem „Zálohovat nyní“ leží mimo Moony a do součtu se nepočítají.",
    "whatTakesSpace": "Co zabírá místo",
    "server": {
      "title": "Synchronizační server · {{host}}",
      "used": "{{used}} z {{limit}} · {{percent}}",
      "full": "{{used}} z {{limit}} · plné",
      "noLimit": "{{used}} na serveru",
      "meterLabel": "Využití limitu synchronizačního serveru",
      "personNote": "Do limitu se počítají dokumenty a fotky i zašifrovaná kopie dat. Zálohy zůstávají ve vašich zařízeních.",
      "profileNote": "Limit serveru platí pro dokumenty a fotky tohoto profilu. Zálohy zůstávají ve vašich zařízeních."
    },
    "near": {
      "title": "Úložiště synchronizačního serveru je z {{percent}} plné",
      "body": "Zbývá {{left}}. Až dojde, nové dokumenty a fotky počkají v zařízení, kde jste je přidali. Všechno ostatní se synchronizuje dál."
    },
    "full": {
      "title": "Úložiště synchronizačního serveru je plné",
      "body_one": "{{count}} nový dokument nebo fotka ({{size}}) čeká v tomto zařízení a na ostatních zařízeních zatím není. Všechno ostatní se synchronizuje dál.",
      "body_few": "{{count}} nové dokumenty a fotky ({{size}}) čekají v tomto zařízení a na ostatních zařízeních zatím nejsou. Všechno ostatní se synchronizuje dál.",
      "body_other": "{{count}} nových dokumentů a fotek ({{size}}) čeká v tomto zařízení a na ostatních zařízeních zatím nejsou. Všechno ostatní se synchronizuje dál.",
      "freeProfile": "Uvolněte aspoň {{size}}, nebo požádejte správce synchronizačního serveru o víc místa.",
      "freePerson": "Uvolněte aspoň {{size}}.",
      "whenBack": "Místo na serveru se vrátí při denním úklidu, který udělá některé z vašich zařízení, obvykle do 24 hodin. Dokumenty a fotky nahrané v posledních 7 dnech uvolní místo až 7 dní po nahrání."
    },
    "what": {
      "description": "Dokumenty a fotky v tomto zařízení od největších. Smazat je můžete tam, kde je máte, jako obvykle.",
      "all": "Vše",
      "photos": "Fotky",
      "batch": "Fotky z {{date}}",
      "open": "Otevřít",
      "empty": "V tomto zařízení nejsou žádné dokumenty ani fotky."
    },
    "backupsDialog": {
      "description": "Kopie, které Moony udělala sama, než něco nahradila. Leží ve složce s daty a na synchronizační server nejdou.",
      "update": "Před aktualizací",
      "updateHint": "Jen databáze. Moony drží poslední kopii pro případ, že by se aktualizace nepovedla.",
      "restore": "Před obnovením ze zálohy",
      "restoreHint": "Vaše data tak, jak byla před obnovením zálohy.",
      "total": "Celkem {{size}}",
      "empty": "Žádné zálohy uložené v Moony."
    },
    "notice": {
      "filledBody_one": "{{count}} dokument nebo fotka čeká v tomto zařízení. Všechno ostatní se synchronizuje dál.",
      "filledBody_few": "{{count}} dokumenty a fotky čekají v tomto zařízení. Všechno ostatní se synchronizuje dál.",
      "filledBody_other": "{{count}} dokumentů a fotek čeká v tomto zařízení. Všechno ostatní se synchronizuje dál.",
      "clearedTitle": "Dokumenty a fotky se zase synchronizují",
      "clearedBody": "Na místo na synchronizačním serveru už nic nečeká."
    }
  },
```

`de`:

```json
  "storage": {
    "title": "Speicher",
    "description": "Wie viel Platz Ihre Daten, Anhänge und Sicherungen belegen.",
    "onThisComputer": "auf diesem Computer",
    "onThisPhone": "auf diesem Telefon",
    "meterLabel": "Platz auf diesem Gerät nach Art",
    "kind": {
      "photos": "Immobilienfotos",
      "realEstateDocuments": "Immobiliendokumente",
      "insuranceDocuments": "Versicherungsdokumente"
    },
    "database": "Datenbank",
    "databaseHint": "Konten, Transaktionen, Verlauf und Einstellungen. Verschlüsselt.",
    "photos_one": "{{count}} Foto",
    "photos_other": "{{count}} Fotos",
    "groups_one": "{{count}} Gruppe",
    "groups_other": "{{count}} Gruppen",
    "documents_one": "{{count}} Dokument",
    "documents_other": "{{count}} Dokumente",
    "none": "Keine",
    "backups": "In Moony gespeicherte Sicherungen",
    "backupCount_one": "{{count}} Sicherung",
    "backupCount_other": "{{count}} Sicherungen",
    "backupsNone": "Keine. Moony legt sie selbst an, bevor es etwas ersetzt.",
    "outsideNote": "Sicherungen über „Jetzt sichern“ liegen außerhalb von Moony und werden hier nicht mitgezählt.",
    "whatTakesSpace": "Was Platz belegt",
    "server": {
      "title": "Synchronisierungsserver · {{host}}",
      "used": "{{used}} von {{limit}} · {{percent}}",
      "full": "{{used}} von {{limit}} · voll",
      "noLimit": "{{used}} auf dem Server",
      "meterLabel": "Nutzung des Limits des Synchronisierungsservers",
      "personNote": "Zum Limit zählen Ihre Dokumente und Fotos und die verschlüsselte Kopie Ihrer Daten. Sicherungen bleiben auf Ihren Geräten.",
      "profileNote": "Das Limit des Servers gilt für die Dokumente und Fotos dieses Profils. Sicherungen bleiben auf Ihren Geräten."
    },
    "near": {
      "title": "Der Speicher des Synchronisierungsservers ist zu {{percent}} voll",
      "body": "Noch {{left}} frei. Wenn er voll ist, warten neue Dokumente und Fotos auf dem Gerät, auf dem Sie sie hinzugefügt haben. Alles andere wird weiter synchronisiert."
    },
    "full": {
      "title": "Der Speicher des Synchronisierungsservers ist voll",
      "body_one": "{{count}} neues Dokument oder Foto ({{size}}) wartet auf diesem Gerät und ist auf Ihren anderen Geräten noch nicht da. Alles andere wird weiter synchronisiert.",
      "body_other": "{{count}} neue Dokumente und Fotos ({{size}}) warten auf diesem Gerät und sind auf Ihren anderen Geräten noch nicht da. Alles andere wird weiter synchronisiert.",
      "freeProfile": "Geben Sie mindestens {{size}} frei oder bitten Sie den Betreiber des Synchronisierungsservers um mehr Platz.",
      "freePerson": "Geben Sie mindestens {{size}} frei.",
      "whenBack": "Platz auf dem Server wird beim täglichen Aufräumen frei, das eines Ihrer Geräte ausführt, meist innerhalb von 24 Stunden. Dokumente und Fotos, die in den letzten 7 Tagen hochgeladen wurden, geben ihren Platz erst 7 Tage nach dem Hochladen frei."
    },
    "what": {
      "description": "Dokumente und Fotos auf diesem Gerät, die größten zuerst. Löschen können Sie sie wie gewohnt dort, wo sie hingehören.",
      "all": "Alle",
      "photos": "Fotos",
      "batch": "Fotos vom {{date}}",
      "open": "Öffnen",
      "empty": "Keine Dokumente oder Fotos auf diesem Gerät."
    },
    "backupsDialog": {
      "description": "Kopien, die Moony selbst angelegt hat, bevor es etwas ersetzt hat. Sie liegen im Datenordner und gehen nie auf den Synchronisierungsserver.",
      "update": "Vor einem Update",
      "updateHint": "Nur die Datenbank. Moony behält die neueste Kopie, falls ein Update fehlschlägt.",
      "restore": "Vor einer Wiederherstellung aus einer Sicherung",
      "restoreHint": "Ihre Daten, wie sie vor der Wiederherstellung einer Sicherung waren.",
      "total": "Insgesamt {{size}}",
      "empty": "Keine in Moony gespeicherten Sicherungen."
    },
    "notice": {
      "filledBody_one": "{{count}} Dokument oder Foto wartet auf diesem Gerät. Alles andere wird weiter synchronisiert.",
      "filledBody_other": "{{count}} Dokumente und Fotos warten auf diesem Gerät. Alles andere wird weiter synchronisiert.",
      "clearedTitle": "Dokumente und Fotos werden wieder synchronisiert",
      "clearedBody": "Nichts wartet mehr auf Platz auf dem Synchronisierungsserver."
    }
  },
```

`es`:

```json
  "storage": {
    "title": "Almacenamiento",
    "description": "Cuánto espacio ocupan tus datos, adjuntos y copias de seguridad.",
    "onThisComputer": "en este ordenador",
    "onThisPhone": "en este teléfono",
    "meterLabel": "Espacio en este dispositivo por tipo",
    "kind": {
      "photos": "Fotos de inmuebles",
      "realEstateDocuments": "Documentos de inmuebles",
      "insuranceDocuments": "Documentos de seguros"
    },
    "database": "Base de datos",
    "databaseHint": "Cuentas, transacciones, historial y ajustes. Cifrada.",
    "photos_one": "{{count}} foto",
    "photos_many": "{{count}} fotos",
    "photos_other": "{{count}} fotos",
    "groups_one": "{{count}} grupo",
    "groups_many": "{{count}} grupos",
    "groups_other": "{{count}} grupos",
    "documents_one": "{{count}} documento",
    "documents_many": "{{count}} documentos",
    "documents_other": "{{count}} documentos",
    "none": "Ninguno",
    "backups": "Copias guardadas en Moony",
    "backupCount_one": "{{count}} copia",
    "backupCount_many": "{{count}} copias",
    "backupCount_other": "{{count}} copias",
    "backupsNone": "Ninguna. Moony las hace sola antes de sustituir algo.",
    "outsideNote": "Las copias guardadas con «Copiar ahora» están fuera de Moony y no se cuentan aquí.",
    "whatTakesSpace": "Qué ocupa espacio",
    "server": {
      "title": "Servidor de sincronización · {{host}}",
      "used": "{{used}} de {{limit}} · {{percent}}",
      "full": "{{used}} de {{limit}} · lleno",
      "noLimit": "{{used}} en el servidor",
      "meterLabel": "Uso del límite del servidor de sincronización",
      "personNote": "El límite cuenta tus documentos y fotos y la copia cifrada de tus datos. Las copias de seguridad se quedan en tus dispositivos.",
      "profileNote": "El límite del servidor se aplica a los documentos y fotos de este perfil. Las copias de seguridad se quedan en tus dispositivos."
    },
    "near": {
      "title": "El almacenamiento del servidor de sincronización está lleno al {{percent}}",
      "body": "Quedan {{left}}. Cuando se acabe, los documentos y fotos nuevos esperarán en el dispositivo donde los añadiste. Todo lo demás se sigue sincronizando."
    },
    "full": {
      "title": "El almacenamiento del servidor de sincronización está lleno",
      "body_one": "{{count}} documento o foto nuevo ({{size}}) espera en este dispositivo y aún no está en tus otros dispositivos. Todo lo demás se sigue sincronizando.",
      "body_many": "{{count}} documentos y fotos nuevos ({{size}}) esperan en este dispositivo y aún no están en tus otros dispositivos. Todo lo demás se sigue sincronizando.",
      "body_other": "{{count}} documentos y fotos nuevos ({{size}}) esperan en este dispositivo y aún no están en tus otros dispositivos. Todo lo demás se sigue sincronizando.",
      "freeProfile": "Libera al menos {{size}} o pide más espacio a quien administra el servidor de sincronización.",
      "freePerson": "Libera al menos {{size}}.",
      "whenBack": "El espacio en el servidor se recupera en la limpieza diaria que hace uno de tus dispositivos, normalmente en menos de 24 horas. Los documentos y fotos subidos en los últimos 7 días liberan su espacio 7 días después de subirse."
    },
    "what": {
      "description": "Documentos y fotos de este dispositivo, de mayor a menor. Puedes borrarlos donde están, como siempre.",
      "all": "Todo",
      "photos": "Fotos",
      "batch": "Fotos del {{date}}",
      "open": "Abrir",
      "empty": "No hay documentos ni fotos en este dispositivo."
    },
    "backupsDialog": {
      "description": "Copias que Moony hizo sola antes de sustituir algo. Están en la carpeta de datos y nunca van al servidor de sincronización.",
      "update": "Antes de una actualización",
      "updateHint": "Solo la base de datos. Moony guarda la copia más reciente por si una actualización falla.",
      "restore": "Antes de restaurar una copia de seguridad",
      "restoreHint": "Tus datos tal como estaban antes de restaurar una copia de seguridad.",
      "total": "{{size}} en total",
      "empty": "No hay copias guardadas en Moony."
    },
    "notice": {
      "filledBody_one": "{{count}} documento o foto espera en este dispositivo. Todo lo demás se sigue sincronizando.",
      "filledBody_many": "{{count}} documentos y fotos esperan en este dispositivo. Todo lo demás se sigue sincronizando.",
      "filledBody_other": "{{count}} documentos y fotos esperan en este dispositivo. Todo lo demás se sigue sincronizando.",
      "clearedTitle": "Los documentos y las fotos vuelven a sincronizarse",
      "clearedBody": "Ya nada espera espacio en el servidor de sincronización."
    }
  },
```

`it`:

```json
  "storage": {
    "title": "Spazio di archiviazione",
    "description": "Quanto spazio occupano i tuoi dati, gli allegati e i backup.",
    "onThisComputer": "su questo computer",
    "onThisPhone": "su questo telefono",
    "meterLabel": "Spazio su questo dispositivo per tipo",
    "kind": {
      "photos": "Foto degli immobili",
      "realEstateDocuments": "Documenti degli immobili",
      "insuranceDocuments": "Documenti assicurativi"
    },
    "database": "Database",
    "databaseHint": "Conti, transazioni, storico e impostazioni. Cifrato.",
    "photos_one": "{{count}} foto",
    "photos_many": "{{count}} foto",
    "photos_other": "{{count}} foto",
    "groups_one": "{{count}} gruppo",
    "groups_many": "{{count}} gruppi",
    "groups_other": "{{count}} gruppi",
    "documents_one": "{{count}} documento",
    "documents_many": "{{count}} documenti",
    "documents_other": "{{count}} documenti",
    "none": "Nessuno",
    "backups": "Backup conservati in Moony",
    "backupCount_one": "{{count}} backup",
    "backupCount_many": "{{count}} backup",
    "backupCount_other": "{{count}} backup",
    "backupsNone": "Nessuno. Moony li crea da sé prima di sostituire qualcosa.",
    "outsideNote": "I backup salvati con «Fai il backup ora» sono fuori da Moony e qui non vengono contati.",
    "whatTakesSpace": "Cosa occupa spazio",
    "server": {
      "title": "Server di sincronizzazione · {{host}}",
      "used": "{{used}} di {{limit}} · {{percent}}",
      "full": "{{used}} di {{limit}} · pieno",
      "noLimit": "{{used}} sul server",
      "meterLabel": "Uso del limite del server di sincronizzazione",
      "personNote": "Nel limite rientrano i tuoi documenti e foto e la copia cifrata dei tuoi dati. I backup restano sui tuoi dispositivi.",
      "profileNote": "Il limite del server vale per i documenti e le foto di questo profilo. I backup restano sui tuoi dispositivi."
    },
    "near": {
      "title": "Lo spazio del server di sincronizzazione è pieno al {{percent}}",
      "body": "Restano {{left}}. Quando finisce, i nuovi documenti e foto attendono sul dispositivo in cui li hai aggiunti. Tutto il resto continua a sincronizzarsi."
    },
    "full": {
      "title": "Lo spazio del server di sincronizzazione è pieno",
      "body_one": "{{count}} nuovo documento o foto ({{size}}) attende su questo dispositivo e non è ancora sugli altri tuoi dispositivi. Tutto il resto continua a sincronizzarsi.",
      "body_many": "{{count}} nuovi documenti e foto ({{size}}) attendono su questo dispositivo e non sono ancora sugli altri tuoi dispositivi. Tutto il resto continua a sincronizzarsi.",
      "body_other": "{{count}} nuovi documenti e foto ({{size}}) attendono su questo dispositivo e non sono ancora sugli altri tuoi dispositivi. Tutto il resto continua a sincronizzarsi.",
      "freeProfile": "Libera almeno {{size}} oppure chiedi più spazio a chi gestisce il server di sincronizzazione.",
      "freePerson": "Libera almeno {{size}}.",
      "whenBack": "Lo spazio sul server torna disponibile con la pulizia giornaliera eseguita da uno dei tuoi dispositivi, di solito entro 24 ore. I documenti e le foto caricati negli ultimi 7 giorni liberano spazio 7 giorni dopo il caricamento."
    },
    "what": {
      "description": "Documenti e foto su questo dispositivo, dai più grandi. Puoi eliminarli dove si trovano, come sempre.",
      "all": "Tutto",
      "photos": "Foto",
      "batch": "Foto del {{date}}",
      "open": "Apri",
      "empty": "Nessun documento o foto su questo dispositivo."
    },
    "backupsDialog": {
      "description": "Copie che Moony ha creato da sé prima di sostituire qualcosa. Restano nella cartella dei dati e non vanno mai sul server di sincronizzazione.",
      "update": "Prima di un aggiornamento",
      "updateHint": "Solo il database. Moony conserva la copia più recente nel caso un aggiornamento non riesca.",
      "restore": "Prima di un ripristino da backup",
      "restoreHint": "I tuoi dati com'erano prima del ripristino di un backup.",
      "total": "{{size}} in totale",
      "empty": "Nessun backup conservato in Moony."
    },
    "notice": {
      "filledBody_one": "{{count}} documento o foto attende su questo dispositivo. Tutto il resto continua a sincronizzarsi.",
      "filledBody_many": "{{count}} documenti e foto attendono su questo dispositivo. Tutto il resto continua a sincronizzarsi.",
      "filledBody_other": "{{count}} documenti e foto attendono su questo dispositivo. Tutto il resto continua a sincronizzarsi.",
      "clearedTitle": "Documenti e foto si sincronizzano di nuovo",
      "clearedBody": "Nulla attende più spazio sul server di sincronizzazione."
    }
  },
```

`nb`:

```json
  "storage": {
    "title": "Lagring",
    "description": "Hvor mye plass dataene, vedleggene og sikkerhetskopiene dine tar.",
    "onThisComputer": "på denne datamaskinen",
    "onThisPhone": "på denne telefonen",
    "meterLabel": "Plass på denne enheten etter type",
    "kind": {
      "photos": "Bilder av eiendommer",
      "realEstateDocuments": "Eiendomsdokumenter",
      "insuranceDocuments": "Forsikringsdokumenter"
    },
    "database": "Database",
    "databaseHint": "Kontoer, transaksjoner, historikk og innstillinger. Kryptert.",
    "photos_one": "{{count}} bilde",
    "photos_other": "{{count}} bilder",
    "groups_one": "{{count}} gruppe",
    "groups_other": "{{count}} grupper",
    "documents_one": "{{count}} dokument",
    "documents_other": "{{count}} dokumenter",
    "none": "Ingen",
    "backups": "Sikkerhetskopier lagret i Moony",
    "backupCount_one": "{{count}} sikkerhetskopi",
    "backupCount_other": "{{count}} sikkerhetskopier",
    "backupsNone": "Ingen. Moony lager dem selv før noe erstattes.",
    "outsideNote": "Sikkerhetskopier lagret med «Ta sikkerhetskopi nå» ligger utenfor Moony og telles ikke med her.",
    "whatTakesSpace": "Hva som tar plass",
    "server": {
      "title": "Synkroniseringsserver · {{host}}",
      "used": "{{used}} av {{limit}} · {{percent}}",
      "full": "{{used}} av {{limit}} · full",
      "noLimit": "{{used}} på serveren",
      "meterLabel": "Bruk av synkroniseringsserverens grense",
      "personNote": "Grensen omfatter dokumentene og bildene dine og den krypterte kopien av dataene dine. Sikkerhetskopier blir på enhetene dine.",
      "profileNote": "Serverens grense gjelder dokumentene og bildene i denne profilen. Sikkerhetskopier blir på enhetene dine."
    },
    "near": {
      "title": "Lagringen på synkroniseringsserveren er {{percent}} full",
      "body": "{{left}} igjen. Når den er brukt opp, venter nye dokumenter og bilder på enheten der du la dem til. Alt annet synkroniseres videre."
    },
    "full": {
      "title": "Lagringen på synkroniseringsserveren er full",
      "body_one": "{{count}} nytt dokument eller bilde ({{size}}) venter på denne enheten og er ikke på de andre enhetene dine ennå. Alt annet synkroniseres videre.",
      "body_other": "{{count}} nye dokumenter og bilder ({{size}}) venter på denne enheten og er ikke på de andre enhetene dine ennå. Alt annet synkroniseres videre.",
      "freeProfile": "Frigjør minst {{size}}, eller be den som drifter synkroniseringsserveren om mer plass.",
      "freePerson": "Frigjør minst {{size}}.",
      "whenBack": "Plassen på serveren kommer tilbake ved den daglige oppryddingen som en av enhetene dine kjører, vanligvis innen 24 timer. Dokumenter og bilder lastet opp de siste 7 dagene frigjør plassen sin 7 dager etter opplastingen."
    },
    "what": {
      "description": "Dokumenter og bilder på denne enheten, de største først. Slett dem der de hører hjemme, som vanlig.",
      "all": "Alle",
      "photos": "Bilder",
      "batch": "Bilder fra {{date}}",
      "open": "Åpne",
      "empty": "Ingen dokumenter eller bilder på denne enheten."
    },
    "backupsDialog": {
      "description": "Kopier Moony laget selv før noe ble erstattet. De ligger i datamappen og går aldri til synkroniseringsserveren.",
      "update": "Før en oppdatering",
      "updateHint": "Bare databasen. Moony beholder den nyeste kopien i tilfelle en oppdatering mislykkes.",
      "restore": "Før gjenoppretting fra en sikkerhetskopi",
      "restoreHint": "Dataene dine slik de var før du gjenopprettet en sikkerhetskopi.",
      "total": "{{size}} totalt",
      "empty": "Ingen sikkerhetskopier lagret i Moony."
    },
    "notice": {
      "filledBody_one": "{{count}} dokument eller bilde venter på denne enheten. Alt annet synkroniseres videre.",
      "filledBody_other": "{{count}} dokumenter og bilder venter på denne enheten. Alt annet synkroniseres videre.",
      "clearedTitle": "Dokumenter og bilder synkroniseres igjen",
      "clearedBody": "Ingenting venter lenger på plass på synkroniseringsserveren."
    }
  },
```

`pl`:

```json
  "storage": {
    "title": "Miejsce na dane",
    "description": "Ile miejsca zajmują Twoje dane, załączniki i kopie zapasowe.",
    "onThisComputer": "na tym komputerze",
    "onThisPhone": "na tym telefonie",
    "meterLabel": "Miejsce na tym urządzeniu według rodzaju",
    "kind": {
      "photos": "Zdjęcia nieruchomości",
      "realEstateDocuments": "Dokumenty nieruchomości",
      "insuranceDocuments": "Dokumenty ubezpieczeń"
    },
    "database": "Baza danych",
    "databaseHint": "Konta, transakcje, historia i ustawienia. Zaszyfrowana.",
    "photos_one": "{{count}} zdjęcie",
    "photos_few": "{{count}} zdjęcia",
    "photos_many": "{{count}} zdjęć",
    "photos_other": "{{count}} zdjęcia",
    "groups_one": "{{count}} grupa",
    "groups_few": "{{count}} grupy",
    "groups_many": "{{count}} grup",
    "groups_other": "{{count}} grupy",
    "documents_one": "{{count}} dokument",
    "documents_few": "{{count}} dokumenty",
    "documents_many": "{{count}} dokumentów",
    "documents_other": "{{count}} dokumentu",
    "none": "Brak",
    "backups": "Kopie zapasowe przechowywane w Moony",
    "backupCount_one": "{{count}} kopia",
    "backupCount_few": "{{count}} kopie",
    "backupCount_many": "{{count}} kopii",
    "backupCount_other": "{{count}} kopii",
    "backupsNone": "Brak. Moony tworzy je sama, zanim coś zastąpi.",
    "outsideNote": "Kopie zapisane przyciskiem „Zrób kopię teraz” leżą poza Moony i nie są tu liczone.",
    "whatTakesSpace": "Co zajmuje miejsce",
    "server": {
      "title": "Serwer synchronizacji · {{host}}",
      "used": "{{used}} z {{limit}} · {{percent}}",
      "full": "{{used}} z {{limit}} · pełne",
      "noLimit": "{{used}} na serwerze",
      "meterLabel": "Wykorzystanie limitu serwera synchronizacji",
      "personNote": "Do limitu liczą się Twoje dokumenty i zdjęcia oraz zaszyfrowana kopia danych. Kopie zapasowe zostają na Twoich urządzeniach.",
      "profileNote": "Limit serwera dotyczy dokumentów i zdjęć tego profilu. Kopie zapasowe zostają na Twoich urządzeniach."
    },
    "near": {
      "title": "Miejsce na serwerze synchronizacji jest zajęte w {{percent}}",
      "body": "Zostało {{left}}. Gdy się skończy, nowe dokumenty i zdjęcia poczekają na urządzeniu, na którym je dodano. Wszystko inne nadal się synchronizuje."
    },
    "full": {
      "title": "Miejsce na serwerze synchronizacji się skończyło",
      "body_one": "{{count}} nowy dokument lub zdjęcie ({{size}}) czeka na tym urządzeniu i nie ma go jeszcze na innych urządzeniach. Wszystko inne nadal się synchronizuje.",
      "body_few": "{{count}} nowe dokumenty i zdjęcia ({{size}}) czekają na tym urządzeniu i nie ma ich jeszcze na innych urządzeniach. Wszystko inne nadal się synchronizuje.",
      "body_many": "{{count}} nowych dokumentów i zdjęć ({{size}}) czeka na tym urządzeniu i nie ma ich jeszcze na innych urządzeniach. Wszystko inne nadal się synchronizuje.",
      "body_other": "{{count}} nowych dokumentów i zdjęć ({{size}}) czeka na tym urządzeniu i nie ma ich jeszcze na innych urządzeniach. Wszystko inne nadal się synchronizuje.",
      "freeProfile": "Zwolnij co najmniej {{size}} albo poproś administratora serwera synchronizacji o więcej miejsca.",
      "freePerson": "Zwolnij co najmniej {{size}}.",
      "whenBack": "Miejsce na serwerze wraca podczas codziennego porządkowania, które wykonuje jedno z Twoich urządzeń, zwykle w ciągu 24 godzin. Dokumenty i zdjęcia przesłane w ostatnich 7 dniach zwalniają miejsce dopiero 7 dni po przesłaniu."
    },
    "what": {
      "description": "Dokumenty i zdjęcia na tym urządzeniu, od największych. Usuniesz je jak zwykle tam, gdzie są.",
      "all": "Wszystko",
      "photos": "Zdjęcia",
      "batch": "Zdjęcia z {{date}}",
      "open": "Otwórz",
      "empty": "Na tym urządzeniu nie ma dokumentów ani zdjęć."
    },
    "backupsDialog": {
      "description": "Kopie, które Moony zrobiła sama, zanim coś zastąpiła. Leżą w folderze danych i nigdy nie trafiają na serwer synchronizacji.",
      "update": "Przed aktualizacją",
      "updateHint": "Tylko baza danych. Moony trzyma najnowszą kopię na wypadek nieudanej aktualizacji.",
      "restore": "Przed przywróceniem kopii zapasowej",
      "restoreHint": "Twoje dane sprzed przywrócenia kopii zapasowej.",
      "total": "Łącznie {{size}}",
      "empty": "Brak kopii zapasowych przechowywanych w Moony."
    },
    "notice": {
      "filledBody_one": "{{count}} dokument lub zdjęcie czeka na tym urządzeniu. Wszystko inne nadal się synchronizuje.",
      "filledBody_few": "{{count}} dokumenty i zdjęcia czekają na tym urządzeniu. Wszystko inne nadal się synchronizuje.",
      "filledBody_many": "{{count}} dokumentów i zdjęć czeka na tym urządzeniu. Wszystko inne nadal się synchronizuje.",
      "filledBody_other": "{{count}} dokumentów i zdjęć czeka na tym urządzeniu. Wszystko inne nadal się synchronizuje.",
      "clearedTitle": "Dokumenty i zdjęcia znów się synchronizują",
      "clearedBody": "Nic już nie czeka na miejsce na serwerze synchronizacji."
    }
  },
```

`sv`:

```json
  "storage": {
    "title": "Lagring",
    "description": "Hur mycket plats dina data, bilagor och säkerhetskopior tar.",
    "onThisComputer": "på den här datorn",
    "onThisPhone": "på den här telefonen",
    "meterLabel": "Utrymme på den här enheten per typ",
    "kind": {
      "photos": "Foton av fastigheter",
      "realEstateDocuments": "Fastighetsdokument",
      "insuranceDocuments": "Försäkringsdokument"
    },
    "database": "Databas",
    "databaseHint": "Konton, transaktioner, historik och inställningar. Krypterad.",
    "photos_one": "{{count}} foto",
    "photos_other": "{{count}} foton",
    "groups_one": "{{count}} grupp",
    "groups_other": "{{count}} grupper",
    "documents_one": "{{count}} dokument",
    "documents_other": "{{count}} dokument",
    "none": "Inga",
    "backups": "Säkerhetskopior sparade i Moony",
    "backupCount_one": "{{count}} säkerhetskopia",
    "backupCount_other": "{{count}} säkerhetskopior",
    "backupsNone": "Inga. Moony gör dem själv innan något ersätts.",
    "outsideNote": "Säkerhetskopior sparade med ”Säkerhetskopiera nu” ligger utanför Moony och räknas inte här.",
    "whatTakesSpace": "Vad som tar plats",
    "server": {
      "title": "Synkroniseringsserver · {{host}}",
      "used": "{{used}} av {{limit}} · {{percent}}",
      "full": "{{used}} av {{limit}} · fullt",
      "noLimit": "{{used}} på servern",
      "meterLabel": "Användning av synkroniseringsserverns gräns",
      "personNote": "Gränsen räknar dina dokument och foton och den krypterade kopian av dina data. Säkerhetskopior stannar på dina enheter.",
      "profileNote": "Serverns gräns gäller dokument och foton i den här profilen. Säkerhetskopior stannar på dina enheter."
    },
    "near": {
      "title": "Synkroniseringsserverns lagring är {{percent}} full",
      "body": "{{left}} kvar. När det tar slut väntar nya dokument och foton på enheten där du lade till dem. Allt annat fortsätter att synkroniseras."
    },
    "full": {
      "title": "Synkroniseringsserverns lagring är full",
      "body_one": "{{count}} nytt dokument eller foto ({{size}}) väntar på den här enheten och finns inte på dina andra enheter än. Allt annat fortsätter att synkroniseras.",
      "body_other": "{{count}} nya dokument och foton ({{size}}) väntar på den här enheten och finns inte på dina andra enheter än. Allt annat fortsätter att synkroniseras.",
      "freeProfile": "Frigör minst {{size}} eller be den som driver synkroniseringsservern om mer utrymme.",
      "freePerson": "Frigör minst {{size}}.",
      "whenBack": "Utrymmet på servern kommer tillbaka vid den dagliga städningen som en av dina enheter gör, oftast inom 24 timmar. Dokument och foton som laddats upp de senaste 7 dagarna frigör sitt utrymme 7 dagar efter uppladdningen."
    },
    "what": {
      "description": "Dokument och foton på den här enheten, de största först. Radera dem där de hör hemma, som vanligt.",
      "all": "Alla",
      "photos": "Foton",
      "batch": "Foton från {{date}}",
      "open": "Öppna",
      "empty": "Inga dokument eller foton på den här enheten."
    },
    "backupsDialog": {
      "description": "Kopior som Moony gjorde själv innan något ersattes. De ligger i datamappen och skickas aldrig till synkroniseringsservern.",
      "update": "Före en uppdatering",
      "updateHint": "Bara databasen. Moony behåller den senaste kopian ifall en uppdatering misslyckas.",
      "restore": "Före en återställning från säkerhetskopia",
      "restoreHint": "Dina data som de var innan du återställde en säkerhetskopia.",
      "total": "{{size}} totalt",
      "empty": "Inga säkerhetskopior sparade i Moony."
    },
    "notice": {
      "filledBody_one": "{{count}} dokument eller foto väntar på den här enheten. Allt annat fortsätter att synkroniseras.",
      "filledBody_other": "{{count}} dokument och foton väntar på den här enheten. Allt annat fortsätter att synkroniseras.",
      "clearedTitle": "Dokument och foton synkroniseras igen",
      "clearedBody": "Inget väntar längre på utrymme på synkroniseringsservern."
    }
  },
```

`ja`:

```json
  "storage": {
    "title": "ストレージ",
    "description": "データ、添付ファイル、バックアップが使っている容量です。",
    "onThisComputer": "このコンピューター内",
    "onThisPhone": "このスマートフォン内",
    "meterLabel": "このデバイスの種類別の使用容量",
    "kind": {
      "photos": "不動産の写真",
      "realEstateDocuments": "不動産の書類",
      "insuranceDocuments": "保険の書類"
    },
    "database": "データベース",
    "databaseHint": "口座、取引、履歴、設定。暗号化されています。",
    "photos_other": "写真{{count}}枚",
    "groups_other": "{{count}}グループ",
    "documents_other": "書類{{count}}件",
    "none": "なし",
    "backups": "Moonyに保存されたバックアップ",
    "backupCount_other": "バックアップ{{count}}件",
    "backupsNone": "なし。Moonyは何かを置き換える前に自動で作成します。",
    "outsideNote": "「今すぐバックアップ」で保存したバックアップはMoonyの外にあり、ここには含まれません。",
    "whatTakesSpace": "容量を使っているもの",
    "server": {
      "title": "同期サーバー · {{host}}",
      "used": "{{used}} / {{limit}} · {{percent}}",
      "full": "{{used}} / {{limit}} · 満杯",
      "noLimit": "サーバー上 {{used}}",
      "meterLabel": "同期サーバーの上限の使用状況",
      "personNote": "上限には書類と写真、データの暗号化コピーが含まれます。バックアップはお使いのデバイスに残ります。",
      "profileNote": "サーバーの上限はこのプロフィールの書類と写真に適用されます。バックアップはお使いのデバイスに残ります。"
    },
    "near": {
      "title": "同期サーバーのストレージが{{percent}}使用されています",
      "body": "残りは{{left}}です。いっぱいになると、新しい書類と写真は追加したデバイスで待機します。それ以外はすべて同期され続けます。"
    },
    "full": {
      "title": "同期サーバーのストレージがいっぱいです",
      "body_other": "新しい書類と写真{{count}}件（{{size}}）がこのデバイスで待機しており、他のデバイスにはまだありません。それ以外はすべて同期され続けます。",
      "freeProfile": "{{size}}以上を空けるか、同期サーバーの管理者に容量を増やすよう依頼してください。",
      "freePerson": "{{size}}以上を空けてください。",
      "whenBack": "サーバーの空き容量は、いずれかのデバイスが毎日行う整理で戻ります。通常は24時間以内です。過去7日以内にアップロードした書類と写真は、アップロードから7日後に容量が空きます。"
    },
    "what": {
      "description": "このデバイスの書類と写真を大きい順に表示します。削除はいつもどおり保存先で行えます。",
      "all": "すべて",
      "photos": "写真",
      "batch": "{{date}}の写真",
      "open": "開く",
      "empty": "このデバイスに書類や写真はありません。"
    },
    "backupsDialog": {
      "description": "Moonyが何かを置き換える前に自動で作成したコピーです。データフォルダーにあり、同期サーバーには送られません。",
      "update": "アップデート前",
      "updateHint": "データベースのみ。アップデートが失敗した場合に備えて、最新のコピーを保持します。",
      "restore": "バックアップからの復元前",
      "restoreHint": "バックアップを復元する前のデータです。",
      "total": "合計 {{size}}",
      "empty": "Moonyに保存されたバックアップはありません。"
    },
    "notice": {
      "filledBody_other": "書類と写真{{count}}件がこのデバイスで待機しています。それ以外はすべて同期され続けます。",
      "clearedTitle": "書類と写真の同期が再開しました",
      "clearedBody": "同期サーバーの空き容量を待っているものはありません。"
    }
  },
```

`zh`:

```json
  "storage": {
    "title": "存储空间",
    "description": "你的数据、附件和备份占用了多少空间。",
    "onThisComputer": "在这台电脑上",
    "onThisPhone": "在这部手机上",
    "meterLabel": "此设备上按类型划分的空间",
    "kind": {
      "photos": "房产照片",
      "realEstateDocuments": "房产文档",
      "insuranceDocuments": "保险文档"
    },
    "database": "数据库",
    "databaseHint": "账户、交易、历史记录和设置。已加密。",
    "photos_other": "{{count}}张照片",
    "groups_other": "{{count}}组",
    "documents_other": "{{count}}个文档",
    "none": "无",
    "backups": "Moony 中保存的备份",
    "backupCount_other": "{{count}}个备份",
    "backupsNone": "无。Moony 会在替换内容前自动创建。",
    "outsideNote": "通过“立即备份”保存的备份位于 Moony 之外，不计入此处。",
    "whatTakesSpace": "占用空间的内容",
    "server": {
      "title": "同步服务器 · {{host}}",
      "used": "{{used}} / {{limit}} · {{percent}}",
      "full": "{{used}} / {{limit}} · 已满",
      "noLimit": "服务器上 {{used}}",
      "meterLabel": "同步服务器限额的使用情况",
      "personNote": "限额包括你的文档和照片以及数据的加密副本。备份保留在你的设备上。",
      "profileNote": "服务器的限额适用于此配置文件的文档和照片。备份保留在你的设备上。"
    },
    "near": {
      "title": "同步服务器的存储空间已使用 {{percent}}",
      "body": "还剩 {{left}}。用完后，新的文档和照片会在添加它们的设备上等待。其他内容会继续同步。"
    },
    "full": {
      "title": "同步服务器的存储空间已满",
      "body_other": "{{count}}个新文档和照片（{{size}}）正在此设备上等待，尚未出现在你的其他设备上。其他内容会继续同步。",
      "freeProfile": "请至少释放 {{size}}，或请同步服务器的管理员增加空间。",
      "freePerson": "请至少释放 {{size}}。",
      "whenBack": "服务器上的空间会在你的某台设备每天进行的清理中释放，通常在 24 小时内。最近 7 天内上传的文档和照片会在上传 7 天后释放空间。"
    },
    "what": {
      "description": "此设备上的文档和照片，从大到小排列。可以像往常一样在它们所在的位置删除。",
      "all": "全部",
      "photos": "照片",
      "batch": "{{date}} 的照片",
      "open": "打开",
      "empty": "此设备上没有文档或照片。"
    },
    "backupsDialog": {
      "description": "Moony 在替换内容前自动创建的副本。它们位于数据文件夹中，不会发送到同步服务器。",
      "update": "更新前",
      "updateHint": "仅数据库。Moony 会保留最新的副本，以防更新失败。",
      "restore": "从备份恢复前",
      "restoreHint": "恢复备份之前的数据。",
      "total": "共 {{size}}",
      "empty": "Moony 中没有保存的备份。"
    },
    "notice": {
      "filledBody_other": "{{count}}个文档和照片正在此设备上等待。其他内容会继续同步。",
      "clearedTitle": "文档和照片已恢复同步",
      "clearedBody": "已没有内容在等待同步服务器的空间。"
    }
  },
```

- [ ] **Step 2: deviceSync.json.** In each locale add `"noRoom"` as the last key of the `"indicator"` object, and add the `waitingForRoom_*` forms and `"roomDetails"` to the `"attachments"` object right after `"uploading"`:

| Locale | `indicator.noRoom` | `attachments.waitingForRoom_*` | `attachments.roomDetails` |
|---|---|---|---|
| en | `Attachments wait for room` | `_one`: `{{count}} document or photo waits for room on the sync server.` · `_other`: `{{count}} documents and photos wait for room on the sync server.` | `Details in {{place}}` |
| cs | `Přílohy čekají na místo` | `_one`: `{{count}} dokument nebo fotka čeká na místo na synchronizačním serveru.` · `_few`: `{{count}} dokumenty a fotky čekají na místo na synchronizačním serveru.` · `_other`: `{{count}} dokumentů a fotek čeká na místo na synchronizačním serveru.` | `Podrobnosti: {{place}}` |
| de | `Anhänge warten auf Platz` | `_one`: `{{count}} Dokument oder Foto wartet auf Platz auf dem Synchronisierungsserver.` · `_other`: `{{count}} Dokumente und Fotos warten auf Platz auf dem Synchronisierungsserver.` | `Details unter {{place}}` |
| es | `Adjuntos a la espera de espacio` | `_one`: `{{count}} documento o foto espera espacio en el servidor de sincronización.` · `_many` and `_other`: `{{count}} documentos y fotos esperan espacio en el servidor de sincronización.` | `Detalles en {{place}}` |
| it | `Allegati in attesa di spazio` | `_one`: `{{count}} documento o foto attende spazio sul server di sincronizzazione.` · `_many` and `_other`: `{{count}} documenti e foto attendono spazio sul server di sincronizzazione.` | `Dettagli in {{place}}` |
| nb | `Vedlegg venter på plass` | `_one`: `{{count}} dokument eller bilde venter på plass på synkroniseringsserveren.` · `_other`: `{{count}} dokumenter og bilder venter på plass på synkroniseringsserveren.` | `Detaljer under {{place}}` |
| pl | `Załączniki czekają na miejsce` | `_one`: `{{count}} dokument lub zdjęcie czeka na miejsce na serwerze synchronizacji.` · `_few`: `{{count}} dokumenty i zdjęcia czekają na miejsce na serwerze synchronizacji.` · `_many` and `_other`: `{{count}} dokumentów i zdjęć czeka na miejsce na serwerze synchronizacji.` | `Szczegóły: {{place}}` |
| sv | `Bilagor väntar på utrymme` | `_one`: `{{count}} dokument eller foto väntar på utrymme på synkroniseringsservern.` · `_other`: `{{count}} dokument och foton väntar på utrymme på synkroniseringsservern.` | `Detaljer under {{place}}` |
| ja | `添付ファイルが空き容量待ち` | `_other`: `書類と写真{{count}}件が同期サーバーの空き容量を待っています。` | `詳細：{{place}}` |
| zh | `附件等待空间` | `_other`: `{{count}}个文档和照片正在等待同步服务器的空间。` | `详情：{{place}}` |

For example, `en` gains in `"indicator"`: `"noRoom": "Attachments wait for room"`, and in `"attachments"` after `"uploading"`:

```json
    "waitingForRoom_one": "{{count}} document or photo waits for room on the sync server.",
    "waitingForRoom_other": "{{count}} documents and photos wait for room on the sync server.",
    "roomDetails": "Details in {{place}}",
```

- [ ] **Step 3: Run the parity gate**

Run: `npx vitest run src/i18n/`
Expected: PASS (same keys, plural forms and variables in every locale).

- [ ] **Step 4: Commit**

```bash
git add src/i18n/locales
git commit -m "feat(i18n): storage overview copy in ten languages"
```

---

### Task 9: The card's rules as pure functions

**Files:**
- Create: `src/utils/storage-overview.ts`, `src/utils/storage-overview.test.ts`, `src/utils/real-estate-tab.ts`, `src/utils/real-estate-tab.test.ts`, `src/mobile/lib/storage-paths.ts`, `src/mobile/lib/storage-paths.test.ts`

**Interfaces:**
- Consumes: `shownProblem` (`src/utils/sync-attachments.ts`); `propertyPath`, `policyPath` (`src/mobile/shell/routes.ts`); the Task 6 types.
- Produces (`src/utils/storage-overview.ts`):
  - `export const NEAR_PERCENT = 80;`
  - `export type ServerLevel = 'ok' | 'near' | 'full';`
  - `export function usagePercent(usedBytes: number, limitBytes: number): number` (whole percent, floored, 0–100)
  - `export function serverLevel(usage: SyncServerUsage | null | undefined, attachments: SyncAttachments | undefined): ServerLevel`
  - `export type ServerFigureKey = 'storage.server.noLimit' | 'storage.server.full' | 'storage.server.used';`
  - `export function serverFigure(usage: SyncServerUsage, level: ServerLevel): { key: ServerFigureKey; percent: number | null }`
  - `export function serverNoteKey(usage: SyncServerUsage): 'storage.server.personNote' | 'storage.server.profileNote' | null`
  - `export function freeKey(usage: SyncServerUsage | null | undefined): 'storage.full.freePerson' | 'storage.full.freeProfile'`
  - `export type StorageSegmentKey = 'photos' | 'realEstateDocuments' | 'insuranceDocuments' | 'database' | 'backups';`
  - `export const SEGMENT_CLASS: Record<StorageSegmentKey, string>`, `export const SEGMENT_LABEL_KEY: Record<StorageSegmentKey, string>`
  - `export function storageParts(o: StorageOverview): { key: StorageSegmentKey; bytes: number }[]`
  - `export function storageSegments(o: StorageOverview): { key: StorageSegmentKey; bytes: number; share: number }[]` (type `StorageSegment`)
  - `export type TakerFilter = 'all' | SpaceTakerKind;`, `export const TAKER_CHIP_KEY: Record<SpaceTakerKind, string>`
  - `export function filterTakers(takers: readonly SpaceTaker[], filter: TakerFilter): SpaceTaker[]`
  - `export function takerChips(takers: readonly SpaceTaker[]): { filter: TakerFilter; bytes: number }[]`
  - `export function takerPath(taker: SpaceTaker): string` (desktop routes)
  - `export type StorageNoticeKey = 'off' | 'full' | 'clear' | 'waiting';`
  - `export function storageNoticeKey(status: Pick<SyncStatus, 'phase' | 'attachments'> | undefined): StorageNoticeKey | null`
  - `export const STORAGE_NOTICE_IDS: Record<SyncStorageNoticeKind, number>`
- Produces (`src/utils/real-estate-tab.ts`): `export const REAL_ESTATE_TABS`, `export type RealEstateTab`, `export function realEstateTabFromSearch(search: string): RealEstateTab`
- Produces (`src/mobile/lib/storage-paths.ts`): `export function phoneTakerPath(taker: SpaceTaker): string`

- [ ] **Step 1: Write the failing tests.** `src/utils/storage-overview.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type {
  SpaceTaker,
  StorageOverview,
  SyncAttachments,
  SyncServerUsage,
  SyncStatus,
} from '@shared/schema';
import {
  NEAR_PERCENT,
  STORAGE_NOTICE_IDS,
  filterTakers,
  freeKey,
  serverFigure,
  serverLevel,
  serverNoteKey,
  storageNoticeKey,
  storageParts,
  storageSegments,
  takerChips,
  takerPath,
  usagePercent,
} from './storage-overview';

const attachments = (a: Partial<SyncAttachments> = {}): SyncAttachments => ({
  waitingUpload: 0,
  waitingUploadBytes: 0,
  notHere: 0,
  notOnServer: 0,
  failed: 0,
  notOnDevice: 0,
  failedUpload: 0,
  problem: null,
  ...a,
});

const usage = (u: Partial<SyncServerUsage> = {}): SyncServerUsage => ({
  usedBytes: 100,
  limitBytes: 1000,
  limitScope: 'profileAttachments',
  ...u,
});

const taker = (t: Partial<SpaceTaker>): SpaceTaker => ({
  id: 'x',
  kind: 'photos',
  name: null,
  date: 0,
  bytes: 1,
  photos: 1,
  ownerId: 're-1',
  ownerName: 'Byt',
  ...t,
});

const overview: StorageOverview = {
  totalBytes: 1000,
  databaseBytes: 100,
  photos: { bytes: 600, items: 12, groups: 2 },
  realEstateDocuments: { bytes: 0, items: 0, groups: 0 },
  insuranceDocuments: { bytes: 200, items: 3, groups: 0 },
  backupBytes: 100,
  backups: [],
};

describe('usagePercent', () => {
  it('floors to whole percent and stays within 0–100', () => {
    expect(usagePercent(150, 300)).toBe(50);
    expect(usagePercent(299, 300)).toBe(99);
    expect(usagePercent(300, 300)).toBe(100);
    expect(usagePercent(301, 300)).toBe(100);
    expect(usagePercent(0, 300)).toBe(0);
    expect(usagePercent(1, 0)).toBe(100);
  });
});

describe('serverLevel', () => {
  it('is full only when the engine says documents and photos wait for room', () => {
    const full = attachments({ problem: 'noRoom', waitingUpload: 2 });
    expect(serverLevel(usage(), full)).toBe('full');
    expect(serverLevel(null, full)).toBe('full');
    expect(serverLevel(undefined, full)).toBe('full');
    expect(serverLevel(usage({ usedBytes: 1000 }), attachments({ problem: 'noRoom' }))).toBe('near');
  });

  it('is near from 80 % of a known limit', () => {
    expect(NEAR_PERCENT).toBe(80);
    expect(serverLevel(usage({ usedBytes: 799 }), attachments())).toBe('ok');
    expect(serverLevel(usage({ usedBytes: 800 }), attachments())).toBe('near');
    expect(serverLevel(usage({ limitBytes: null, usedBytes: 10_000 }), attachments())).toBe('ok');
    expect(serverLevel(undefined, attachments())).toBe('ok');
    expect(serverLevel(usage({ usedBytes: 900 }), undefined)).toBe('near');
  });
});

describe('server figure and notes', () => {
  it('names the figure for each level', () => {
    expect(serverFigure(usage({ limitBytes: null }), 'ok')).toEqual({
      key: 'storage.server.noLimit',
      percent: null,
    });
    expect(serverFigure(usage(), 'full')).toEqual({ key: 'storage.server.full', percent: 100 });
    expect(serverFigure(usage({ usedBytes: 850 }), 'near')).toEqual({
      key: 'storage.server.used',
      percent: 85,
    });
  });

  it('explains what the limit counts, only when there is one', () => {
    expect(serverNoteKey(usage())).toBe('storage.server.profileNote');
    expect(serverNoteKey(usage({ limitScope: 'person' }))).toBe('storage.server.personNote');
    expect(serverNoteKey(usage({ limitBytes: null }))).toBeNull();
  });

  it('asks for more room only where the person cannot change the limit', () => {
    expect(freeKey(usage({ limitScope: 'person' }))).toBe('storage.full.freePerson');
    expect(freeKey(usage())).toBe('storage.full.freeProfile');
    expect(freeKey(usage({ limitScope: 'person', limitBytes: null }))).toBe('storage.full.freeProfile');
    expect(freeKey(null)).toBe('storage.full.freeProfile');
    expect(freeKey(undefined)).toBe('storage.full.freeProfile');
  });
});

describe('storage parts', () => {
  it('lists every part and draws only the ones with bytes', () => {
    expect(storageParts(overview).map((p) => p.key)).toEqual([
      'photos',
      'realEstateDocuments',
      'insuranceDocuments',
      'database',
      'backups',
    ]);
    expect(storageSegments(overview)).toEqual([
      { key: 'photos', bytes: 600, share: 0.6 },
      { key: 'insuranceDocuments', bytes: 200, share: 0.2 },
      { key: 'database', bytes: 100, share: 0.1 },
      { key: 'backups', bytes: 100, share: 0.1 },
    ]);
    expect(storageSegments({ ...overview, totalBytes: 0 }).every((s) => s.share === 0)).toBe(true);
  });
});

describe('what takes space', () => {
  const takers = [
    taker({ id: 'd1', kind: 'realEstateDocument', bytes: 1000 }),
    taker({ id: 'b1', kind: 'photos', bytes: 530 }),
    taker({ id: 'i1', kind: 'insuranceDocument', bytes: 50 }),
    taker({ id: 'd0', kind: 'realEstateDocument', bytes: 70 }),
  ];

  it('filters by kind and keeps the order', () => {
    expect(filterTakers(takers, 'all').map((t) => t.id)).toEqual(['d1', 'b1', 'i1', 'd0']);
    expect(filterTakers(takers, 'realEstateDocument').map((t) => t.id)).toEqual(['d1', 'd0']);
  });

  it('offers a chip per kind present, after All', () => {
    expect(takerChips(takers)).toEqual([
      { filter: 'all', bytes: 1650 },
      { filter: 'photos', bytes: 530 },
      { filter: 'realEstateDocument', bytes: 1070 },
      { filter: 'insuranceDocument', bytes: 50 },
    ]);
    expect(takerChips([takers[2]])).toEqual([
      { filter: 'all', bytes: 50 },
      { filter: 'insuranceDocument', bytes: 50 },
    ]);
    expect(takerChips([])).toEqual([{ filter: 'all', bytes: 0 }]);
  });

  it('opens the place where the item is deleted as usual', () => {
    expect(takerPath(taker({ kind: 'photos', ownerId: 're 1' }))).toBe(
      '/real-estate/re%201?tab=gallery'
    );
    expect(takerPath(taker({ kind: 'realEstateDocument', ownerId: 're-1' }))).toBe(
      '/real-estate/re-1?tab=documents'
    );
    expect(takerPath(taker({ kind: 'insuranceDocument', ownerId: 'pol-1' }))).toBe(
      '/insurance/pol-1'
    );
  });
});

describe('storageNoticeKey', () => {
  const status = (
    phase: SyncStatus['phase'],
    a: Partial<SyncAttachments> = {}
  ): Pick<SyncStatus, 'phase' | 'attachments'> => ({ phase, attachments: attachments(a) });

  it('changes only when the edge could have moved', () => {
    expect(storageNoticeKey(undefined)).toBeNull();
    expect(storageNoticeKey(status('off'))).toBe('off');
    expect(storageNoticeKey(status('settingUp'))).toBe('off');
    expect(storageNoticeKey(status('idle', { problem: 'noRoom', waitingUpload: 3 }))).toBe('full');
    expect(storageNoticeKey(status('idle', { waitingUpload: 3 }))).toBe('waiting');
    expect(storageNoticeKey(status('syncing'))).toBe('clear');
    expect(storageNoticeKey(status('idle', { problem: 'noRoom' }))).toBe('clear');
  });

  it('gives the two notices fixed ids the plugin takes', () => {
    const ids = Object.values(STORAGE_NOTICE_IDS);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(Number.isInteger(id) && id > 0 && id <= 0x7fffffff).toBe(true);
    }
  });
});
```

`src/utils/real-estate-tab.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { REAL_ESTATE_TABS, realEstateTabFromSearch } from './real-estate-tab';

describe('realEstateTabFromSearch', () => {
  it('opens the tab a link names', () => {
    expect(realEstateTabFromSearch('tab=gallery')).toBe('gallery');
    expect(realEstateTabFromSearch('?tab=documents')).toBe('documents');
  });

  it('falls back to the first tab for anything else', () => {
    expect(REAL_ESTATE_TABS[0]).toBe('financials');
    for (const search of ['', 'tab=', 'tab=photos', 'other=gallery', 'tab=GALLERY']) {
      expect(realEstateTabFromSearch(search), search).toBe('financials');
    }
  });
});
```

`src/mobile/lib/storage-paths.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { SpaceTaker } from '@shared/schema';
import { phoneTakerPath } from './storage-paths';

const taker = (kind: SpaceTaker['kind'], ownerId: string): SpaceTaker => ({
  id: 'x',
  kind,
  name: null,
  date: 0,
  bytes: 1,
  photos: 0,
  ownerId,
  ownerName: '',
});

describe('phoneTakerPath', () => {
  it('opens the property or the policy, where the phone deletes them', () => {
    expect(phoneTakerPath(taker('photos', 're-1'))).toBe('/wealth/real-estate/re-1');
    expect(phoneTakerPath(taker('realEstateDocument', 're-1'))).toBe('/wealth/real-estate/re-1');
    expect(phoneTakerPath(taker('insuranceDocument', 'pol-1'))).toBe('/finance/policies/pol-1');
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/utils/storage-overview.test.ts src/utils/real-estate-tab.test.ts src/mobile/lib/storage-paths.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement.** `src/utils/storage-overview.ts`:

```ts
/**
 * The storage card's rules (spec `docs/specs/2026-12-10-storage-overview-design.md`), shared by the
 * desktop card and the phone's section. Pure: callers translate the keys and format the sizes.
 */
import type {
  SpaceTaker,
  SpaceTakerKind,
  StorageOverview,
  SyncAttachments,
  SyncServerUsage,
  SyncStatus,
  SyncStorageNoticeKind,
} from '@shared/schema';
import { shownProblem } from '@/utils/sync-attachments';

/** From this share of the limit the card shows a quiet notice (spec §3). */
export const NEAR_PERCENT = 80;

export type ServerLevel = 'ok' | 'near' | 'full';

/** Whole percent of the limit used, floored (100 % only when it is reached), within 0–100. */
export function usagePercent(usedBytes: number, limitBytes: number): number {
  if (limitBytes <= 0) return 100;
  return Math.min(100, Math.max(0, Math.floor((usedBytes / limitBytes) * 100)));
}

/**
 * `full` when the engine says documents and photos wait for room (`shownProblem`, whatever the
 * server reports or whether it reports anything); `near` from `NEAR_PERCENT` of a known limit;
 * else `ok`.
 */
export function serverLevel(
  usage: SyncServerUsage | null | undefined,
  attachments: SyncAttachments | undefined
): ServerLevel {
  if (attachments && shownProblem(attachments) === 'noRoom') return 'full';
  if (usage && usage.limitBytes !== null) {
    if (usagePercent(usage.usedBytes, usage.limitBytes) >= NEAR_PERCENT) return 'near';
  }
  return 'ok';
}

export type ServerFigureKey = 'storage.server.noLimit' | 'storage.server.full' | 'storage.server.used';

/** The `settings` key of the server block's figure and its percentage (`null` without a limit). */
export function serverFigure(
  usage: SyncServerUsage,
  level: ServerLevel
): { key: ServerFigureKey; percent: number | null } {
  if (usage.limitBytes === null) return { key: 'storage.server.noLimit', percent: null };
  if (level === 'full') return { key: 'storage.server.full', percent: 100 };
  return { key: 'storage.server.used', percent: usagePercent(usage.usedBytes, usage.limitBytes) };
}

/** What the limit counts; `null` when the server reports no limit. */
export function serverNoteKey(
  usage: SyncServerUsage
): 'storage.server.personNote' | 'storage.server.profileNote' | null {
  if (usage.limitBytes === null) return null;
  return usage.limitScope === 'person' ? 'storage.server.personNote' : 'storage.server.profileNote';
}

/**
 * How the full notice ends (spec §3): with the person's own limit only how much to free; with the
 * server's limit per profile, or an older server that reports nothing, also "ask whoever runs the
 * sync server for more room".
 */
export function freeKey(
  usage: SyncServerUsage | null | undefined
): 'storage.full.freePerson' | 'storage.full.freeProfile' {
  return usage?.limitScope === 'person' && usage.limitBytes !== null
    ? 'storage.full.freePerson'
    : 'storage.full.freeProfile';
}

export type StorageSegmentKey =
  | 'photos'
  | 'realEstateDocuments'
  | 'insuranceDocuments'
  | 'database'
  | 'backups';

export interface StorageSegment {
  key: StorageSegmentKey;
  bytes: number;
  /** Share of `totalBytes`, 0–1. */
  share: number;
}

/** The series colour of each part (design system §2: `s1`–`s4`, the tint of `s4`). */
export const SEGMENT_CLASS: Record<StorageSegmentKey, string> = {
  photos: 'bg-s1',
  realEstateDocuments: 'bg-s2',
  insuranceDocuments: 'bg-s3',
  database: 'bg-s4',
  backups: 'bg-s4-tint',
};

/** The `settings` key naming each part. */
export const SEGMENT_LABEL_KEY: Record<StorageSegmentKey, string> = {
  photos: 'storage.kind.photos',
  realEstateDocuments: 'storage.kind.realEstateDocuments',
  insuranceDocuments: 'storage.kind.insuranceDocuments',
  database: 'storage.database',
  backups: 'storage.backups',
};

/** Every part of the device's figure, in the card's order. */
export function storageParts(o: StorageOverview): { key: StorageSegmentKey; bytes: number }[] {
  return [
    { key: 'photos', bytes: o.photos.bytes },
    { key: 'realEstateDocuments', bytes: o.realEstateDocuments.bytes },
    { key: 'insuranceDocuments', bytes: o.insuranceDocuments.bytes },
    { key: 'database', bytes: o.databaseBytes },
    { key: 'backups', bytes: o.backupBytes },
  ];
}

/** The bar's segments: the parts with bytes, each with its share of the total. */
export function storageSegments(o: StorageOverview): StorageSegment[] {
  return storageParts(o)
    .filter((part) => part.bytes > 0)
    .map((part) => ({ ...part, share: o.totalBytes > 0 ? part.bytes / o.totalBytes : 0 }));
}

export type TakerFilter = 'all' | SpaceTakerKind;

/** The `settings` key of each kind's chip in "Co zabírá místo". */
export const TAKER_CHIP_KEY: Record<SpaceTakerKind, string> = {
  photos: 'storage.what.photos',
  realEstateDocument: 'storage.kind.realEstateDocuments',
  insuranceDocument: 'storage.kind.insuranceDocuments',
};

const TAKER_KINDS: readonly SpaceTakerKind[] = ['photos', 'realEstateDocument', 'insuranceDocument'];

export function filterTakers(takers: readonly SpaceTaker[], filter: TakerFilter): SpaceTaker[] {
  return filter === 'all' ? [...takers] : takers.filter((taker) => taker.kind === filter);
}

/** "Vše" with the whole sum, then one chip per kind present, in a fixed order. */
export function takerChips(
  takers: readonly SpaceTaker[]
): { filter: TakerFilter; bytes: number }[] {
  const sum = (list: readonly SpaceTaker[]) => list.reduce((total, t) => total + t.bytes, 0);
  const kinds = TAKER_KINDS.map((kind) => ({
    filter: kind as TakerFilter,
    bytes: sum(takers.filter((taker) => taker.kind === kind)),
  })).filter((chip) => chip.bytes > 0);
  return [{ filter: 'all', bytes: sum(takers) }, ...kinds];
}

/** The desktop page where the item is deleted as usual (the property's tab, or the policy). */
export function takerPath(taker: SpaceTaker): string {
  const owner = encodeURIComponent(taker.ownerId);
  switch (taker.kind) {
    case 'photos':
      return `/real-estate/${owner}?tab=gallery`;
    case 'realEstateDocument':
      return `/real-estate/${owner}?tab=documents`;
    case 'insuranceDocument':
      return `/insurance/${owner}`;
  }
}

export type StorageNoticeKey = 'off' | 'full' | 'clear' | 'waiting';

/**
 * A summary of the status that changes whenever the storage edge (`sync_storage_notice`) could
 * have moved, so the shells ask Rust only then. Rust decides the edge.
 */
export function storageNoticeKey(
  status: Pick<SyncStatus, 'phase' | 'attachments'> | undefined
): StorageNoticeKey | null {
  if (!status) return null;
  if (status.phase === 'off' || status.phase === 'settingUp') return 'off';
  if (shownProblem(status.attachments) === 'noRoom') return 'full';
  return status.attachments.waitingUpload === 0 ? 'clear' : 'waiting';
}

/** Fixed ids of the two notices (signed 32-bit, as the plugin wants): a new one replaces the old. */
export const STORAGE_NOTICE_IDS: Record<SyncStorageNoticeKind, number> = {
  filled: 0x5354_0001,
  cleared: 0x5354_0002,
};
```

`src/utils/real-estate-tab.ts`:

```ts
/** The tabs of the desktop property detail, the first the default (`RealEstateDetail`). */
export const REAL_ESTATE_TABS = ['financials', 'costs', 'history', 'gallery', 'documents'] as const;

export type RealEstateTab = (typeof REAL_ESTATE_TABS)[number];

/** The tab a link names (`?tab=gallery`, from "Co zabírá místo"), else the first. */
export function realEstateTabFromSearch(search: string): RealEstateTab {
  const tab = new URLSearchParams(search).get('tab') ?? '';
  return (REAL_ESTATE_TABS as readonly string[]).includes(tab) ? (tab as RealEstateTab) : 'financials';
}
```

`src/mobile/lib/storage-paths.ts`:

```ts
import type { SpaceTaker } from '@shared/schema';
import { policyPath, propertyPath } from '@/mobile/shell/routes';

/** The phone page where a "Co zabírá místo" item is deleted as usual: its property or its policy. */
export function phoneTakerPath(taker: SpaceTaker): string {
  return taker.kind === 'insuranceDocument' ? policyPath(taker.ownerId) : propertyPath(taker.ownerId);
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run src/utils/storage-overview.test.ts src/utils/real-estate-tab.test.ts src/mobile/lib/storage-paths.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils/storage-overview.ts src/utils/storage-overview.test.ts src/utils/real-estate-tab.ts src/utils/real-estate-tab.test.ts src/mobile/lib/storage-paths.ts src/mobile/lib/storage-paths.test.ts
git commit -m "feat(storage): the storage card's rules as pure functions"
```

---

### Task 10: The sync screens and the top bar in the full state

**Files:**
- Modify: `src/utils/sync-state.ts`, `src/utils/sync-state.test.ts`, `src/utils/data-status.ts`, `src/utils/data-status.test.ts`, `src/hooks/use-attachments-status-text.ts`, `src/components/shell/DataStatus.tsx`, `src/components/settings/sync/SyncStatusCard.tsx`, `src/mobile/components/sync/SyncStatusBlock.tsx`, `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/deviceSync.json` (remove `attachments.problem.noRoom`)

**Interfaces:**
- Consumes: `shownProblem`; `deviceSync:indicator.noRoom`, `deviceSync:attachments.waitingForRoom`, `deviceSync:attachments.roomDetails` (Task 8).
- Produces:
  - `syncState`: idle with every waiting upload waiting for room reads `synced` (spec §3: the state stays "Synchronizováno").
  - `DataStatusInput.attachmentsWaitForRoom?: boolean`; `DataStatusLabel` gains `{ kind: 'attachmentsWaitForRoom' }` (a problem, `stale`, not counted twice beside a stale sync state).
  - `useAttachmentsStatusText`: with `noRoom` showing, `waiting` is `null` and `problem` is the `attachments.waitingForRoom` sentence (count = `waitingUpload`); the old `attachments.problem.noRoom` text is gone.

- [ ] **Step 1: Write the failing tests.** In `src/utils/sync-state.test.ts`, replace the whole `it('leaves the label alone for an attachments problem and for failed or fetchable rows', …)` block with:

```ts
  it('reads synchronised while the waiting uploads wait for room, and leaves the label alone otherwise', () => {
    const rows: [Partial<SyncAttachments>, SyncStateKind][] = [
      [{ ...waiting, problem: 'noRoom' }, 'synced'],
      [{ ...waiting, problem: 'serverNeedsUpdate' }, 'uploading'],
      [{ problem: 'noRoom' }, 'synced'],
      [{ failed: 2, notHere: 4, notOnServer: 1, notOnDevice: 7 }, 'synced'],
    ];
    for (const [attachments, kind] of rows) {
      const view = syncState(status('idle', null, now, null, attachments), now);
      expect(view?.kind, JSON.stringify(attachments)).toBe(kind);
    }
  });
```

In `src/utils/data-status.test.ts`, add inside `describe('dataStatus', …)`:

```ts
  it('names documents and photos waiting for room while sync itself reads calm', () => {
    const synced = sync('synced', 'fresh');
    expect(dataStatus({ ...calm, sync: synced, attachmentsWaitForRoom: true })).toEqual({
      tone: 'stale',
      label: { kind: 'attachmentsWaitForRoom' },
    });
    // A page's own status never hides it
    expect(
      dataStatus({ ...calm, sync: synced, attachmentsWaitForRoom: true, page: { text: 'X' } })
    ).toEqual({ tone: 'stale', label: { kind: 'attachmentsWaitForRoom' } });
    // A stale sync state already names a problem: the room is not counted twice
    const broken = sync('unreachable', 'stale');
    expect(dataStatus({ ...calm, sync: broken, attachmentsWaitForRoom: true }).label).toEqual({
      kind: 'sync',
      sync: broken,
    });
    // Sync off: nothing to say
    expect(dataStatus({ ...calm, attachmentsWaitForRoom: true })).toEqual({
      tone: 'fresh',
      label: { kind: 'fresh' },
    });
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/utils/sync-state.test.ts src/utils/data-status.test.ts`
Expected: FAIL (`uploading` where `synced` is expected; `attachmentsWaitForRoom` not a known input, label `fresh`).

- [ ] **Step 3: Implement the two utilities.** In `src/utils/sync-state.ts`, change the import to `import { shownProblem, uploadsKeepUnsynced } from '@/utils/sync-attachments';`, replace in the `syncState` doc comment the sentence `An attachments problem never changes the label (\`shownProblem\` adds its own line elsewhere).` with `While every waiting upload waits for room on the sync server the label stays "synchronised" (storage spec §3): the line under it and the top bar say what waits.`, and replace the `case 'idle':` line's return with:

```ts
    case 'idle':
      return view(
        uploadsKeepUnsynced(status) && shownProblem(status.attachments) !== 'noRoom'
          ? 'uploading'
          : 'synced',
        status
      );
```

In `src/utils/data-status.ts` add to `DataStatusInput`:

```ts
  /** Documents and photos wait for room on the sync server (`shownProblem` is `noRoom`). */
  attachmentsWaitForRoom?: boolean;
```

add `| { kind: 'attachmentsWaitForRoom' }` to `DataStatusLabel` (after `{ kind: 'sync'; … }`), and replace `if (input.sync?.tone === 'stale') problems.push({ kind: 'sync', sync: input.sync });` with:

```ts
  if (input.sync?.tone === 'stale') problems.push({ kind: 'sync', sync: input.sync });
  else if (input.sync && input.attachmentsWaitForRoom) {
    problems.push({ kind: 'attachmentsWaitForRoom' });
  }
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run src/utils/sync-state.test.ts src/utils/data-status.test.ts src/utils/sync-attachments.test.ts`
Expected: PASS.

- [ ] **Step 5: The line under the state.** In `src/hooks/use-attachments-status-text.ts`, replace the `return { … }` with:

```ts
  // Waiting for room is one sentence with its count (storage spec §3), not "waiting to upload"
  // beside a problem
  const forRoom = problem === 'noRoom';
  return {
    waiting:
      line === null || forRoom
        ? null
        : withoutDanglingSize(
            t('attachments.waiting', {
              count: line.count,
              size: line.bytes > 0 ? fileSizeText(line.bytes, fmt) : '',
            })
          ),
    problem: forRoom
      ? t('attachments.waitingForRoom', { count: a.waitingUpload })
      : problem
        ? t(`attachments.problem.${problem}`)
        : null,
    failedUpload: stuck === null ? null : t('attachments.failedUpload', { count: stuck }),
  };
```

and update its doc comment's last clause to: `problem\` what keeps them from moving while the rest of sync goes on (\`shownProblem\`; waiting for room says how many wait).`. Remove the key `"noRoom"` from the `"attachments" → "problem"` object in each of the ten `deviceSync.json` files (the object keeps `"serverNeedsUpdate"`).

- [ ] **Step 6: The link to the card.** In `src/components/settings/sync/SyncStatusCard.tsx` add `import { Link } from 'wouter';` and `import { shownProblem } from '@/utils/sync-attachments';`, add `const { t: tSettings } = useTranslation('settings');` after `const { t: tc } = useTranslation('common');`, and directly after the `{attachments.problem && ( … )}` block inside the hint add:

```tsx
                  {shownProblem(status.attachments) === 'noRoom' && (
                    <Link
                      href="/settings/data"
                      className="block text-ink-3 underline underline-offset-2 hover:text-ink"
                      data-testid="attachments-room-details"
                    >
                      {t('attachments.roomDetails', { place: tSettings('sections.data') })}
                    </Link>
                  )}
```

In `src/mobile/components/sync/SyncStatusBlock.tsx` add `import { Link } from 'wouter';`, `import { shownProblem } from '@/utils/sync-attachments';` (extend the existing import from `@/utils/sync-attachments`) and `import { settingsPath } from '@/mobile/shell/routes';`, add `const { t: tm } = useTranslation('mobile');` after `const { t: tc } = useTranslation('common');` in `SyncStatusBlock`, and directly after the `{attachments.problem && ( … )}` paragraph add:

```tsx
      {shownProblem(status.attachments) === 'noRoom' && (
        <Link
          href={settingsPath('backup')}
          className="m-0 mb-3 block px-1 text-m-sub text-ink-3 underline underline-offset-2"
        >
          {t('attachments.roomDetails', { place: tm('settings.rows.backup') })}
        </Link>
      )}
```

- [ ] **Step 7: The top bar.** In `src/components/shell/DataStatus.tsx` add `import { shownProblem } from '@/utils/sync-attachments';`, pass to `dataStatus({ … })`:

```ts
    attachmentsWaitForRoom:
      syncView !== null && !!deviceSync && shownProblem(deviceSync.attachments) === 'noRoom',
```

and add to the `switch (label.kind)`:

```ts
    case 'attachmentsWaitForRoom':
      text = tSync('indicator.noRoom');
      break;
```

- [ ] **Step 8: Verify**

Run: `npm run typecheck && npm run lint && npm test`
Expected: PASS (`SyncStatusBlock.test.tsx` mocks the hook and stays green; the parity gate passes with `noRoom` removed from every locale).

- [ ] **Step 9: Commit**

```bash
git add src/utils src/hooks/use-attachments-status-text.ts src/components/shell/DataStatus.tsx src/components/settings/sync/SyncStatusCard.tsx src/mobile/components/sync/SyncStatusBlock.tsx src/i18n/locales
git commit -m "feat(sync): attachments waiting for room keep sync calm, with one line and a top-bar note"
```

---

### Task 11: Queries, the shared wording and the notices

**Files:**
- Create: `src/hooks/use-storage.ts`, `src/hooks/use-taker-text.ts`, `src/hooks/use-storage-notices.ts`
- Modify: `src/hooks/use-device-sync-events.ts`, `src/hooks/use-device-sync-mutations.ts`, `src/components/shell/AppShell.tsx`, `src/mobile/shell/MobileShell.tsx`

**Interfaces:**
- Consumes: `storageApi`, `deviceSyncApi.serverUsage`, `deviceSyncApi.storageNotice`, `notificationsApi.schedule` (Tasks 6–7); `storageNoticeKey`, `STORAGE_NOTICE_IDS` (Task 9); `useNotificationPermission` (phone).
- Produces:
  - `STORAGE_OVERVIEW_KEY = ['storage-overview']`, `SPACE_TAKERS_KEY = ['space-takers']`, `SERVER_USAGE_KEY = ['sync-server-usage']`
  - `useStorageOverview()`, `useSpaceTakers(enabled: boolean)`, `useSyncServerUsage(status: SyncStatus | undefined)` (React Query results)
  - `useTakerText(): { name(t: SpaceTaker): string; place(t: SpaceTaker): string; date(t: SpaceTaker): string }`
  - `useStorageNotices(options: { allowed: boolean; ready: boolean; path?: string }): void`

Hooks are not unit-tested (testing policy); their rules live in Task 9's tested functions.

- [ ] **Step 1: The queries.** Create `src/hooks/use-storage.ts`:

```ts
import { useQuery } from '@tanstack/react-query';
import type { SyncStatus } from '@shared/schema';
import { useAuth } from '@/hooks/use-auth';
import { deviceSyncApi, storageApi } from '@/lib/tauri-api';

export const STORAGE_OVERVIEW_KEY = ['storage-overview'] as const;
export const SPACE_TAKERS_KEY = ['space-takers'] as const;
export const SERVER_USAGE_KEY = ['sync-server-usage'] as const;

/** What the profile takes on this device; read afresh whenever the card appears. */
export function useStorageOverview() {
  const { profileOpen } = useAuth();
  return useQuery({
    queryKey: STORAGE_OVERVIEW_KEY,
    queryFn: () => storageApi.overview(),
    enabled: profileOpen,
    refetchOnMount: 'always',
  });
}

/** "Co zabírá místo", read while the list is open. */
export function useSpaceTakers(enabled: boolean) {
  const { profileOpen } = useAuth();
  return useQuery({
    queryKey: SPACE_TAKERS_KEY,
    queryFn: () => storageApi.spaceTakers(),
    enabled: enabled && profileOpen,
    refetchOnMount: 'always',
  });
}

/**
 * The sync server's part of the card, asked while sync is on (a network call: a minute old is
 * fresh enough, and the card refreshes it every five minutes while it is shown). An error or an
 * older server leaves the device part alone on the card.
 */
export function useSyncServerUsage(status: SyncStatus | undefined) {
  const on = !!status && status.phase !== 'off' && status.phase !== 'settingUp';
  return useQuery({
    queryKey: SERVER_USAGE_KEY,
    queryFn: () => deviceSyncApi.serverUsage(),
    enabled: on,
    refetchOnMount: 'always',
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}
```

- [ ] **Step 2: The wording of a list row**, shared by the desktop dialog and the phone sheet. Create `src/hooks/use-taker-text.ts`:

```ts
import { useTranslation } from 'react-i18next';
import type { SpaceTaker } from '@shared/schema';
import { useFormat } from '@/lib/use-format';

/** How a "Co zabírá místo" row names its item, its place and its date. */
export function useTakerText(): {
  name: (taker: SpaceTaker) => string;
  place: (taker: SpaceTaker) => string;
  date: (taker: SpaceTaker) => string;
} {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  return {
    name: (taker) => taker.name ?? t('storage.what.batch', { date: fmt.day(taker.date) }),
    place: (taker) =>
      taker.kind === 'photos'
        ? `${taker.ownerName} · ${t('storage.photos', { count: taker.photos })}`
        : taker.ownerName,
    // A photo group has a day; a document the moment it was added
    date: (taker) =>
      taker.kind === 'photos'
        ? fmt.day(taker.date)
        : fmt.dateTime(taker.date, { dateStyle: 'medium' }),
  };
}
```

- [ ] **Step 3: The notices.** Create `src/hooks/use-storage-notices.ts`:

```ts
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { deviceSyncApi, notificationsApi } from '@/lib/tauri-api';
import {
  STORAGE_NOTICE_IDS,
  storageNoticeKey,
  type StorageNoticeKey,
} from '@/utils/storage-overview';

/**
 * One system notification when documents and photos start waiting for room on the sync server and
 * one when nothing waits any more (storage spec §3), once per episode and per device: Rust keeps
 * the mark (`sync_storage_notice`) and answers the edge once. Mounted once in each shell. `allowed`:
 * this device may show one (the phone: the system permission asked on Nastavení → Oznámení; the
 * desktop: always, the system's own settings decide); `ready`: that is known, so an edge is never
 * spent before it; `path`: the phone screen a tap opens. A failure is a console warning, never a
 * toast: the person did not ask for this.
 */
export function useStorageNotices({
  allowed,
  ready,
  path,
}: {
  allowed: boolean;
  ready: boolean;
  path?: string;
}): void {
  const { t } = useTranslation('settings');
  const featureOn = useDeviceSyncFeature();
  const { isDemo } = useAuth();
  const { data: status } = useDeviceSyncStatus();
  const key = storageNoticeKey(status);
  const asked = useRef<StorageNoticeKey | null>(null);

  useEffect(() => {
    if (!featureOn || isDemo || !ready || key === null || key === asked.current) return;
    asked.current = key;
    const platform: string = import.meta.env.TAURI_ENV_PLATFORM ?? '';
    void deviceSyncApi
      .storageNotice()
      .then((notice) => {
        if (!notice || !allowed) return;
        const filled = notice.kind === 'filled';
        return notificationsApi.schedule({
          id: STORAGE_NOTICE_IDS[notice.kind],
          title: t(filled ? 'storage.full.title' : 'storage.notice.clearedTitle'),
          body: filled
            ? t('storage.notice.filledBody', { count: notice.waiting })
            : t('storage.notice.clearedBody'),
          // Android's status bar icon, as the phone's reminders use it
          ...(platform.startsWith('android') ? { icon: 'ic_stat_moony' } : {}),
          ...(path ? { extra: { path } } : {}),
        });
      })
      .catch((error: unknown) => console.warn('[storage] the storage notice failed', error));
  }, [featureOn, isDemo, ready, key, allowed, path, t]);
}
```

- [ ] **Step 4: Mount it.** In `src/components/shell/AppShell.tsx` add `import { useStorageNotices } from '@/hooks/use-storage-notices';` and after `useDeviceSyncEvents();`:

```ts
  // The sync server's storage notices; the desktop's own notification settings decide
  useStorageNotices({ allowed: true, ready: true });
```

In `src/mobile/shell/MobileShell.tsx` add `import { useStorageNotices } from '@/hooks/use-storage-notices';` and `import { useNotificationPermission } from '@/mobile/hooks/use-notification-permission';`, add `settingsPath` to the `import { … } from './routes';` list, add after `function SyncEvents() { … }`:

```tsx
/** The sync server's storage notices, with the system's permission (storage spec §3); draws nothing. */
function StorageNotices() {
  const { state, isPending } = useNotificationPermission();
  useStorageNotices({
    allowed: state === 'granted',
    ready: !isPending,
    path: settingsPath('backup'),
  });
  return null;
}
```

and render it next to `<SyncEvents />`: `{appStatus === 'unlocked' && !isDemo && <StorageNotices />}`.

- [ ] **Step 5: Keep the figures fresh.** In `src/hooks/use-device-sync-events.ts` add `['storage-overview']` and `['space-takers']` to `ATTACHMENT_LIST_KEYS` (content added, fetched or removed changes them). In `src/hooks/use-device-sync-mutations.ts` make `deleteBackup`'s `onSuccess`:

```ts
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['device-sync-backups'] });
      void queryClient.invalidateQueries({ queryKey: ['storage-overview'] });
    },
```

- [ ] **Step 6: Verify**

Run: `npm run typecheck && npm run lint && npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/hooks src/components/shell/AppShell.tsx src/mobile/shell/MobileShell.tsx
git commit -m "feat(storage): storage queries and the storage notices on both shells"
```

---

### Task 12: The desktop card "Úložiště"

**Files:**
- Create: `src/components/settings/storage/StorageMeter.tsx`, `StorageSeams.tsx`, `StorageAlert.tsx`, `StorageServerBlock.tsx`, `StorageCard.tsx` (all in `src/components/settings/storage/`)
- Modify: `src/components/settings/DataSection.tsx`, `src/components/settings/SettingsSectionPages.tsx`, `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/settings.json` (remove `data.size`)

**Interfaces:**
- Consumes: Tasks 9 and 11; `formatBytes` (`src/utils/format-bytes.ts`), `useFormat`, `hostOf` (`src/utils/sync-setup.ts`), `useDeviceSyncFeature`, `useDeviceSyncStatus`; `SettingsCard`, `Alert`/`AlertTitle`/`AlertDescription`/`AlertActions`, `Progress`, `Button`.
- Produces:
  - `StorageMeter({ segments, label, className? })` — also used by the phone (Task 14)
  - `StorageFullActions(props: { usage: SyncServerUsage | null | undefined }): null` and `StorageServerActions(props: { usage: SyncServerUsage }): null` — the named places of spec §3
  - `StorageAlert({ level, usage, attachments, onWhat })`, `StorageServerBlock({ usage, status })`, `StorageCard()`
  - `StorageCard` opens `WhatTakesSpaceDialog` and `StoredBackupsDialog` (Task 13); this task renders them behind state that Task 13's components fill, so Task 12 creates the two dialog files as minimal stubs first (Step 5) and Task 13 replaces them.

The prototype is the reference for spacing and order: alert, the figure "N MB v tomto počítači", the bar, the rows (three kinds, database, backups), the note about backups made with "Zálohovat nyní", then the server block with sync on.

- [ ] **Step 1: The bar.** `src/components/settings/storage/StorageMeter.tsx`:

```tsx
import { cn } from '@/lib/utils';
import { SEGMENT_CLASS, type StorageSegment } from '@/utils/storage-overview';

/**
 * The storage bar (prototype `.meter`): one segment per part in its series colour, 2 px apart, on
 * the `well-3` track. An image with a label for assistive technology: the rows beside it say every
 * number (design system §2: a series always has a legend with values).
 */
export function StorageMeter({
  segments,
  label,
  className,
}: {
  segments: readonly StorageSegment[];
  label: string;
  className?: string;
}) {
  return (
    <div
      role="img"
      aria-label={label}
      className={cn('flex h-2.5 gap-0.5 overflow-hidden rounded-[5px] bg-well-3', className)}
    >
      {segments.map((segment) => (
        <i
          key={segment.key}
          className={cn('block h-full min-w-[3px] flex-none', SEGMENT_CLASS[segment.key])}
          style={{ width: `${(segment.share * 100).toFixed(2)}%` }}
        />
      ))}
    </div>
  );
}
```

- [ ] **Step 2: The named places.** `src/components/settings/storage/StorageSeams.tsx`:

```tsx
import type { SyncServerUsage } from '@shared/schema';

/**
 * The named places of the storage card (spec `docs/specs/2026-12-10-storage-overview-design.md`
 * §3): actions a later piece of work may add next to "Co zabírá místo" in the full notice, and
 * under the sync server's block. This work renders nothing in them; they exist so a later change
 * fills them instead of reshaping the card.
 */
export function StorageFullActions(props: { usage: SyncServerUsage | null | undefined }): null {
  void props;
  return null;
}

/** Under the sync server's block of the card; renders nothing (see `StorageFullActions`). */
export function StorageServerActions(props: { usage: SyncServerUsage }): null {
  void props;
  return null;
}
```

- [ ] **Step 3: The notices in the card.** `src/components/settings/storage/StorageAlert.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Info } from 'lucide-react';
import type { SyncAttachments, SyncServerUsage } from '@shared/schema';
import { Alert, AlertActions, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { StorageFullActions } from '@/components/settings/storage/StorageSeams';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';
import { freeKey, usagePercent, type ServerLevel } from '@/utils/storage-overview';

/**
 * The card's notice (spec §3): from 80 % a quiet one; when documents and photos wait for room a
 * red one that says how many wait, that everything else syncs, how much to free and when the
 * server's space comes back. Nothing in the `ok` state.
 */
export function StorageAlert({
  level,
  usage,
  attachments,
  onWhat,
}: {
  level: ServerLevel;
  usage: SyncServerUsage | null | undefined;
  attachments: SyncAttachments;
  onWhat: () => void;
}) {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);

  if (level === 'near' && usage && usage.limitBytes !== null) {
    const percent = fmt.percent(usagePercent(usage.usedBytes, usage.limitBytes) / 100, 0);
    return (
      <Alert data-testid="storage-near">
        <Info />
        <AlertTitle>{t('storage.near.title', { percent })}</AlertTitle>
        <AlertDescription>
          {t('storage.near.body', { left: size(Math.max(0, usage.limitBytes - usage.usedBytes)) })}
        </AlertDescription>
      </Alert>
    );
  }
  if (level !== 'full') return null;
  const waitingSize = size(attachments.waitingUploadBytes);
  return (
    <Alert variant="destructive" data-testid="storage-full">
      <AlertTriangle />
      <AlertTitle>{t('storage.full.title')}</AlertTitle>
      <AlertDescription>
        <p className="m-0">
          {t('storage.full.body', { count: attachments.waitingUpload, size: waitingSize })}{' '}
          {t(freeKey(usage), { size: waitingSize })}
        </p>
        <p className="m-0 mt-1">{t('storage.full.whenBack')}</p>
      </AlertDescription>
      <AlertActions>
        <StorageFullActions usage={usage} />
        <Button variant="outline" size="sm" onClick={onWhat}>
          {t('storage.whatTakesSpace')}
        </Button>
      </AlertActions>
    </Alert>
  );
}
```

- [ ] **Step 4: The server block.** `src/components/settings/storage/StorageServerBlock.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import type { SyncServerUsage, SyncStatus } from '@shared/schema';
import { Progress } from '@/components/ui/progress';
import { StorageServerActions } from '@/components/settings/storage/StorageSeams';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { formatBytes } from '@/utils/format-bytes';
import { hostOf } from '@/utils/sync-setup';
import {
  serverFigure,
  serverLevel,
  serverNoteKey,
  usagePercent,
} from '@/utils/storage-overview';

/**
 * The sync server's part of the card (spec §1, §2): the server's name, what counts against its
 * limit and the percentage, a bar, and what the limit counts. Shown only when the server reports
 * its usage.
 */
export function StorageServerBlock({ usage, status }: { usage: SyncServerUsage; status: SyncStatus }) {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);
  const level = serverLevel(usage, status.attachments);
  const figure = serverFigure(usage, level);
  const note = serverNoteKey(usage);
  const limit = usage.limitBytes;
  return (
    <div className="mt-4 border-t border-line-soft pt-4" data-testid="storage-server">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
        <b className="text-body font-650 text-ink">
          {t('storage.server.title', { host: status.serverAddress ? hostOf(status.serverAddress) : '' })}
        </b>
        <span
          className={cn('num text-table font-600', level === 'full' ? 'text-loss' : 'text-ink-2')}
        >
          {t(figure.key, {
            used: size(usage.usedBytes),
            limit: limit === null ? '' : size(limit),
            percent: figure.percent === null ? '' : fmt.percent(figure.percent / 100, 0),
          })}
        </span>
      </div>
      {limit !== null && (
        <Progress
          value={usagePercent(usage.usedBytes, limit)}
          over={level === 'full'}
          aria-label={t('storage.server.meterLabel')}
        />
      )}
      {note && <p className="mb-0 mt-2 text-micro font-500 text-ink-3">{t(note)}</p>}
      <StorageServerActions usage={usage} />
    </div>
  );
}
```

- [ ] **Step 5: Stubs of the two dialogs** (Task 13 replaces them). `src/components/settings/storage/WhatTakesSpaceDialog.tsx`:

```tsx
import type { TakerFilter } from '@/utils/storage-overview';

/** "Co zabírá místo" (Task 13 of the storage plan fills it). */
export function WhatTakesSpaceDialog(props: {
  filter: TakerFilter | null;
  onFilterChange: (filter: TakerFilter) => void;
  onClose: () => void;
  syncOn: boolean;
}): null {
  void props;
  return null;
}
```

`src/components/settings/storage/StoredBackupsDialog.tsx`:

```tsx
import type { StoredBackup } from '@shared/schema';

/** "Zálohy uložené v Moony" (Task 13 of the storage plan fills it). */
export function StoredBackupsDialog(props: {
  open: boolean;
  onClose: () => void;
  backups: readonly StoredBackup[];
}): null {
  void props;
  return null;
}
```

- [ ] **Step 6: The card.** `src/components/settings/storage/StorageCard.tsx`:

```tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import type { StorageKindTotal } from '@shared/schema';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { StorageAlert } from '@/components/settings/storage/StorageAlert';
import { StorageMeter } from '@/components/settings/storage/StorageMeter';
import { StorageServerBlock } from '@/components/settings/storage/StorageServerBlock';
import { StoredBackupsDialog } from '@/components/settings/storage/StoredBackupsDialog';
import { WhatTakesSpaceDialog } from '@/components/settings/storage/WhatTakesSpaceDialog';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useStorageOverview, useSyncServerUsage } from '@/hooks/use-storage';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { formatBytes } from '@/utils/format-bytes';
import {
  SEGMENT_CLASS,
  serverLevel,
  storageSegments,
  type StorageSegmentKey,
  type TakerFilter,
} from '@/utils/storage-overview';

/** One row of the card: a swatch, the part and what it holds, its size; a button when it opens a list. */
function StorageRow({
  part,
  title,
  sub,
  size,
  onOpen,
}: {
  part: StorageSegmentKey;
  title: string;
  sub: string;
  size: string;
  onOpen?: () => void;
}) {
  const content = (
    <>
      <i aria-hidden className={cn('block size-2 rounded-[2px]', SEGMENT_CLASS[part])} />
      <span className="min-w-0">
        <b className="block text-table font-600 text-ink">{title}</b>
        <small className="mt-0.5 block text-micro font-500 text-ink-4">{sub}</small>
      </span>
      <span className="num whitespace-nowrap text-table font-600 text-ink">{size}</span>
      {onOpen ? <ChevronRight aria-hidden className="size-3.5 text-ink-4" /> : <span />}
    </>
  );
  const layout =
    'grid grid-cols-[10px_minmax(0,1fr)_auto_14px] items-center gap-3 border-b border-line-soft py-2.5 text-left last:border-b-0';
  return onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        layout,
        '-mx-2 w-[calc(100%+16px)] px-2 transition-colors duration-fast hover:rounded-r2 hover:bg-well focus-visible:rounded-r2 focus-visible:outline-none focus-visible:shadow-focus'
      )}
    >
      {content}
    </button>
  ) : (
    <div className={cn(layout, 'w-full')}>{content}</div>
  );
}

/**
 * Settings → Data a zálohy → "Úložiště" (spec `docs/specs/2026-12-10-storage-overview-design.md`
 * §1–§3, prototype `docs/specs/2026-12-10-storage-overview-prototype.html`): what this profile
 * takes on this computer by kind, and with sync on how much of the sync server's limit is used.
 * Information only: the rows open the read-only "Co zabírá místo" and "Zálohy uložené v Moony".
 */
export function StorageCard() {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);
  const { data: overview } = useStorageOverview();
  const featureOn = useDeviceSyncFeature();
  const { data: status } = useDeviceSyncStatus();
  const syncStatus =
    featureOn && status && status.phase !== 'off' && status.phase !== 'settingUp'
      ? status
      : undefined;
  const { data: usage } = useSyncServerUsage(syncStatus);
  const [what, setWhat] = useState<TakerFilter | null>(null);
  const [backupsOpen, setBackupsOpen] = useState(false);

  if (!overview) return null;
  const level = syncStatus ? serverLevel(usage, syncStatus.attachments) : 'ok';
  const kindSub = (total: StorageKindTotal, photos: boolean) => {
    if (total.items === 0) return t('storage.none');
    return photos
      ? `${t('storage.photos', { count: total.items })} · ${t('storage.groups', { count: total.groups })}`
      : t('storage.documents', { count: total.items });
  };
  const kinds = [
    { part: 'photos', filter: 'photos', total: overview.photos, photos: true },
    {
      part: 'realEstateDocuments',
      filter: 'realEstateDocument',
      total: overview.realEstateDocuments,
      photos: false,
    },
    {
      part: 'insuranceDocuments',
      filter: 'insuranceDocument',
      total: overview.insuranceDocuments,
      photos: false,
    },
  ] as const;
  const backupCount = overview.backups.length;

  return (
    <>
      <SettingsCard
        title={t('storage.title')}
        description={t('storage.description')}
        data-testid="storage-card"
      >
        {syncStatus && (
          <div className="mb-3.5">
            <StorageAlert
              level={level}
              usage={usage}
              attachments={syncStatus.attachments}
              onWhat={() => setWhat('all')}
            />
          </div>
        )}
        <div className="mb-2.5 flex flex-wrap items-baseline gap-x-1.5">
          <span className="num text-stat text-ink">{size(overview.totalBytes)}</span>
          <span className="text-body font-500 text-ink-3">{t('storage.onThisComputer')}</span>
        </div>
        <StorageMeter segments={storageSegments(overview)} label={t('storage.meterLabel')} />
        <div className="mt-3">
          {kinds.map((kind) => (
            <StorageRow
              key={kind.part}
              part={kind.part}
              title={t(`storage.kind.${kind.part}`)}
              sub={kindSub(kind.total, kind.photos)}
              size={size(kind.total.bytes)}
              onOpen={kind.total.items > 0 ? () => setWhat(kind.filter) : undefined}
            />
          ))}
          <StorageRow
            part="database"
            title={t('storage.database')}
            sub={t('storage.databaseHint')}
            size={size(overview.databaseBytes)}
          />
          <StorageRow
            part="backups"
            title={t('storage.backups')}
            sub={
              backupCount > 0
                ? t('storage.backupCount', { count: backupCount })
                : t('storage.backupsNone')
            }
            size={size(overview.backupBytes)}
            onOpen={backupCount > 0 ? () => setBackupsOpen(true) : undefined}
          />
        </div>
        <p className="mb-0 mt-3 text-micro font-500 text-ink-3">{t('storage.outsideNote')}</p>
        {syncStatus && usage && <StorageServerBlock usage={usage} status={syncStatus} />}
      </SettingsCard>
      <WhatTakesSpaceDialog
        filter={what}
        onFilterChange={setWhat}
        onClose={() => setWhat(null)}
        syncOn={!!syncStatus}
      />
      <StoredBackupsDialog
        open={backupsOpen}
        onClose={() => setBackupsOpen(false)}
        backups={overview.backups}
      />
    </>
  );
}
```

- [ ] **Step 7: Place it, and move the size line.** In `src/components/settings/SettingsSectionPages.tsx` add `import { StorageCard } from '@/components/settings/storage/StorageCard';` and render `<StorageCard />` between `<DataSection />` and `<LeftoverSyncCard />` in `DataSettingsSection`. In `src/components/settings/DataSection.tsx`:
  - in the `data.location` row's hint, delete the block `{location && ( <span className="mt-0.5 block"> {t('data.size', …)} </span> )}` (the size now lives in the card, spec §1);
  - delete `<SyncBackupsList disabled={busy !== null || saving} />` and its import (the list moves into "Zálohy uložené v Moony", Task 13);
  - delete the now unused `import { useFormat } …`, `import { formatBytes } …` and `const fmt = useFormat();`;
  - update the component's doc comment: "where the data lives, backup / restore, full JSON export and an integrity check; the sizes are on the Úložiště card (`storage/StorageCard.tsx`)".
  Remove the key `"size"` from the `"data"` object in each of the ten `settings.json` files.

- [ ] **Step 8: Verify**

Run: `npm run typecheck && npm run lint && npm test`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/components/settings src/i18n/locales
git commit -m "feat(storage): the Úložiště card in Data a zálohy"
```

---

### Task 13: "Co zabírá místo" and "Zálohy uložené v Moony" on the desktop

**Files:**
- Modify (replace the stubs): `src/components/settings/storage/WhatTakesSpaceDialog.tsx`, `src/components/settings/storage/StoredBackupsDialog.tsx`
- Modify: `src/pages/RealEstateDetail.tsx`

**Interfaces:**
- Consumes: `useSpaceTakers`, `useTakerText` (Task 11); `filterTakers`, `takerChips`, `takerPath`, `TAKER_CHIP_KEY`, `realEstateTabFromSearch` (Task 9); `SyncBackupsList` (unchanged: its restore and its delete behind a confirmation); `Dialog`, `Chip`, `Button`.
- Produces: the two dialogs with the props of Task 12's stubs; `RealEstateDetail` opens the tab named by `?tab=`.

- [ ] **Step 1: "Co zabírá místo".** Replace `WhatTakesSpaceDialog.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { ChevronRight, FileText, Images } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useSpaceTakers } from '@/hooks/use-storage';
import { useTakerText } from '@/hooks/use-taker-text';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';
import {
  TAKER_CHIP_KEY,
  filterTakers,
  takerChips,
  takerPath,
  type TakerFilter,
} from '@/utils/storage-overview';

/**
 * "Co zabírá místo" (spec §1, prototype dialog `m-what`): the photo groups and documents this
 * computer holds, largest first, filtered by kind. Read-only (owner): "Otevřít" leads to the
 * property's or the policy's page, where they are deleted as usual. Open while `filter` is set.
 */
export function WhatTakesSpaceDialog({
  filter,
  onFilterChange,
  onClose,
  syncOn,
}: {
  filter: TakerFilter | null;
  onFilterChange: (filter: TakerFilter) => void;
  onClose: () => void;
  syncOn: boolean;
}) {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const [, navigate] = useLocation();
  const text = useTakerText();
  const open = filter !== null;
  const { data: takers = [] } = useSpaceTakers(open);
  const shown = filterTakers(takers, filter ?? 'all');
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-48px)] max-w-[780px] flex-col">
        <DialogHeader>
          <DialogTitle>{t('storage.whatTakesSpace')}</DialogTitle>
          <DialogDescription>{t('storage.what.description')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {takerChips(takers).map((chip) => (
            <Chip
              key={chip.filter}
              active={(filter ?? 'all') === chip.filter}
              onClick={() => onFilterChange(chip.filter)}
            >
              {chip.filter === 'all' ? t('storage.what.all') : t(TAKER_CHIP_KEY[chip.filter])}
              <span className="num font-500 opacity-70">{size(chip.bytes)}</span>
            </Chip>
          ))}
        </div>
        <div className="min-h-[180px] flex-1 overflow-y-auto border-t border-line" data-testid="space-takers">
          {shown.length === 0 ? (
            <p className="px-1 py-10 text-center text-table text-ink-3">{t('storage.what.empty')}</p>
          ) : (
            shown.map((taker) => (
              <div
                key={`${taker.kind}:${taker.id}`}
                className="grid grid-cols-[36px_minmax(0,1fr)_auto_auto_auto] items-center gap-3.5 border-b border-line-soft py-2.5"
              >
                <span className="grid size-9 place-items-center rounded-r2 bg-well-2 text-ink-3">
                  {taker.kind === 'photos' ? (
                    <Images aria-hidden className="size-4" />
                  ) : (
                    <FileText aria-hidden className="size-4" />
                  )}
                </span>
                <span className="min-w-0">
                  <b className="block truncate text-table font-600 text-ink">{text.name(taker)}</b>
                  <small className="mt-0.5 block truncate text-micro font-500 text-ink-4">
                    {text.place(taker)}
                  </small>
                </span>
                <span className="whitespace-nowrap text-micro font-500 text-ink-4">
                  {text.date(taker)}
                </span>
                <span className="num whitespace-nowrap text-table font-600 text-ink">
                  {size(taker.bytes)}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onClose();
                    navigate(takerPath(taker));
                  }}
                >
                  {t('storage.what.open')}
                  <ChevronRight />
                </Button>
              </div>
            ))
          )}
        </div>
        <DialogFooter>
          {syncOn && (
            <span className="mr-auto text-caption text-ink-3">{t('storage.full.whenBack')}</span>
          )}
          <Button variant="ghost" onClick={onClose}>
            {tc('buttons.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 2: "Zálohy uložené v Moony".** Replace `StoredBackupsDialog.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import type { StoredBackup } from '@shared/schema';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SyncBackupsList } from '@/components/settings/SyncBackupsList';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';

/**
 * "Zálohy uložené v Moony" (spec §1, prototype dialog `m-backups`): the backups Moony made by
 * itself. The sync backups keep what `SyncBackupsList` already does (restore, and delete behind a
 * confirmation that says when one holds the only copy); the copies before an update and the data a
 * restore moved aside are listed read-only.
 */
export function StoredBackupsDialog({
  open,
  onClose,
  backups,
}: {
  open: boolean;
  onClose: () => void;
  backups: readonly StoredBackup[];
}) {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);
  const others = backups.filter((backup) => backup.kind !== 'sync');
  const total = backups.reduce((sum, backup) => sum + backup.bytes, 0);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-48px)] max-w-[680px] flex-col">
        <DialogHeader>
          <DialogTitle>{t('storage.backups')}</DialogTitle>
          <DialogDescription>{t('storage.backupsDialog.description')}</DialogDescription>
        </DialogHeader>
        <div className="min-h-[120px] flex-1 overflow-y-auto" data-testid="stored-backups">
          {backups.length === 0 && (
            <p className="py-10 text-center text-table text-ink-3">
              {t('storage.backupsDialog.empty')}
            </p>
          )}
          <SyncBackupsList />
          {others.length > 0 && (
            <ul className="m-0 grid list-none p-0 px-5">
              {others.map((backup) => (
                <li
                  key={`${backup.kind}:${backup.createdAt}`}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line-soft py-3 last:border-b-0"
                >
                  <span className="min-w-0">
                    <b className="block text-body font-600 text-ink">
                      {t(
                        backup.kind === 'update'
                          ? 'storage.backupsDialog.update'
                          : 'storage.backupsDialog.restore'
                      )}{' '}
                      · {fmt.dateTime(backup.createdAt)}
                    </b>
                    <small className="mt-0.5 block text-caption text-ink-4">
                      {t(
                        backup.kind === 'update'
                          ? 'storage.backupsDialog.updateHint'
                          : 'storage.backupsDialog.restoreHint'
                      )}
                    </small>
                  </span>
                  <span className="num text-table font-600 text-ink">{size(backup.bytes)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          {backups.length > 0 && (
            <span className="mr-auto text-caption text-ink-3">
              {t('storage.backupsDialog.total', { size: size(total) })}
            </span>
          )}
          <Button variant="ghost" onClick={onClose}>
            {tc('buttons.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 3: The property opens on the tab a link names.** In `src/pages/RealEstateDetail.tsx` change `import { Link, useLocation, useRoute } from 'wouter';` to `import { Link, useLocation, useRoute, useSearch } from 'wouter';`, add `import { realEstateTabFromSearch } from '@/utils/real-estate-tab';`, add `const search = useSearch();` next to the component's other hooks (before any early return), and change `<Tabs defaultValue="financials">` to `<Tabs defaultValue={realEstateTabFromSearch(search)}>`. Insurance needs nothing: its documents are on the detail page itself.

- [ ] **Step 4: Verify**

Run: `npm run typecheck && npm run lint && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/settings/storage src/pages/RealEstateDetail.tsx
git commit -m "feat(storage): read-only lists of what takes space and of Moony's own backups"
```

---

### Task 14: The phone

**Files:**
- Create: `src/mobile/components/storage/StorageSection.tsx`, `src/mobile/components/storage/WhatTakesSpaceSheet.tsx`
- Modify: `src/mobile/pages/settings/BackupSection.tsx`

**Interfaces:**
- Consumes: Tasks 9, 11 and 12 (`StorageMeter`); phone components `SectionHead`, `InlineAlert`, `Sheet`, `EntityRow`/`EntityRows`, `ProgressBar` (`src/mobile/components/cashflow/ProgressBar.tsx`), `leaveAfterSheet`; `phoneTakerPath`.
- Produces: `StorageSection()` (alert, the device card, the server card) and `WhatTakesSpaceSheet({ open, onOpenChange })`, rendered first on Nastavení → Záloha a přenos, where the phone's data and backup tools live (the sync screen's link lands there).

Spec §4: the same numbers and states; the phone offers the list of what takes space and nothing else (no named places, no backups dialog: the backups row is a plain row, the sync backups are already listed lower on the same page by `SyncBackupRows`).

- [ ] **Step 1: The list sheet.** `src/mobile/components/storage/WhatTakesSpaceSheet.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { EntityRow, EntityRows } from '@/mobile/components/EntityRow';
import { Sheet } from '@/mobile/components/Sheet';
import { leaveAfterSheet } from '@/mobile/hooks/use-leave-after-sheet';
import { phoneTakerPath } from '@/mobile/lib/storage-paths';
import { useSpaceTakers } from '@/hooks/use-storage';
import { useTakerText } from '@/hooks/use-taker-text';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';

/**
 * "Co zabírá místo" on the phone (spec §4): what this phone holds, largest first; a row opens the
 * property or the policy, where it is deleted as usual. Read-only.
 */
export function WhatTakesSpaceSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const [, setLocation] = useLocation();
  const text = useTakerText();
  const { data: takers = [] } = useSpaceTakers(open);

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('storage.whatTakesSpace')}
      description={t('storage.what.description')}
      full
    >
      {takers.length === 0 ? (
        <p className="m-0 px-1 py-8 text-center text-m-sub text-ink-3">{t('storage.what.empty')}</p>
      ) : (
        <EntityRows>
          {takers.map((taker) => (
            <EntityRow
              key={`${taker.kind}:${taker.id}`}
              title={text.name(taker)}
              sub={text.place(taker)}
              value={formatBytes(taker.bytes, fmt.locale)}
              valueSub={text.date(taker)}
              onClick={() =>
                leaveAfterSheet(
                  () => onOpenChange(false),
                  () => setLocation(phoneTakerPath(taker))
                )
              }
            />
          ))}
        </EntityRows>
      )}
    </Sheet>
  );
}
```

- [ ] **Step 2: The section.** `src/mobile/components/storage/StorageSection.tsx`:

```tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Info } from 'lucide-react';
import { StorageMeter } from '@/components/settings/storage/StorageMeter';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useStorageOverview, useSyncServerUsage } from '@/hooks/use-storage';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { InlineAlert } from '@/mobile/components/InlineAlert';
import { SectionHead } from '@/mobile/components/SectionHead';
import { ProgressBar } from '@/mobile/components/cashflow/ProgressBar';
import { WhatTakesSpaceSheet } from '@/mobile/components/storage/WhatTakesSpaceSheet';
import { formatBytes } from '@/utils/format-bytes';
import { hostOf } from '@/utils/sync-setup';
import {
  SEGMENT_CLASS,
  SEGMENT_LABEL_KEY,
  freeKey,
  serverFigure,
  serverLevel,
  serverNoteKey,
  storageParts,
  storageSegments,
  usagePercent,
} from '@/utils/storage-overview';

/** The card the rows sit in (`.m-card`), rows `line-soft` apart. */
const CARD = 'mb-3.5 divide-y divide-line-soft rounded-r4 border border-line bg-paper px-3 shadow-e1';

/**
 * Nastavení → Záloha a přenos → Úložiště (spec §4, prototype
 * `docs/specs/2026-12-10-moony-cloud-mobile-prototype.html` screens 5–7): the notice, what this
 * phone holds by kind, and with sync on the sync server's part. The only action is the list of
 * what takes space.
 */
export function StorageSection() {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);
  const { data: overview } = useStorageOverview();
  const featureOn = useDeviceSyncFeature();
  const { data: status } = useDeviceSyncStatus();
  const syncStatus =
    featureOn && status && status.phase !== 'off' && status.phase !== 'settingUp'
      ? status
      : undefined;
  const { data: usage } = useSyncServerUsage(syncStatus);
  const [whatOpen, setWhatOpen] = useState(false);

  if (!overview) return null;
  const level = syncStatus ? serverLevel(usage, syncStatus.attachments) : 'ok';
  const waitingSize = syncStatus ? size(syncStatus.attachments.waitingUploadBytes) : '';
  const limit = usage?.limitBytes ?? null;

  return (
    <>
      {syncStatus && level === 'full' && (
        <InlineAlert
          icon={AlertTriangle}
          title={t('storage.full.title')}
          action={{ label: t('storage.whatTakesSpace'), onClick: () => setWhatOpen(true) }}
        >
          {`${t('storage.full.body', { count: syncStatus.attachments.waitingUpload, size: waitingSize })} ${t(freeKey(usage), { size: waitingSize })} ${t('storage.full.whenBack')}`}
        </InlineAlert>
      )}
      {level === 'near' && usage && limit !== null && (
        <InlineAlert
          icon={Info}
          muted
          title={t('storage.near.title', {
            percent: fmt.percent(usagePercent(usage.usedBytes, limit) / 100, 0),
          })}
        >
          {t('storage.near.body', { left: size(Math.max(0, limit - usage.usedBytes)) })}
        </InlineAlert>
      )}

      <SectionHead title={t('storage.title')} />
      <div className={CARD} data-testid="phone-storage">
        <div className="px-1 pb-3 pt-3.5">
          <b className="num text-m-title-lg text-ink">{size(overview.totalBytes)}</b>
          <span className="ml-1.5 text-m-lead text-ink-3">{t('storage.onThisPhone')}</span>
          <StorageMeter
            className="mt-2.5 h-2 rounded-[4px]"
            segments={storageSegments(overview)}
            label={t('storage.meterLabel')}
          />
        </div>
        {storageParts(overview).map((part) => (
          <div key={part.key} className="flex min-h-11 items-center gap-3 px-1 py-2.5">
            <i aria-hidden className={cn('size-2 shrink-0 rounded-[2px]', SEGMENT_CLASS[part.key])} />
            <span className="min-w-0 flex-1 break-words text-m-row text-ink">
              {t(SEGMENT_LABEL_KEY[part.key])}
            </span>
            <span className="num shrink-0 text-m-body text-ink">{size(part.bytes)}</span>
          </div>
        ))}
      </div>

      {syncStatus && usage && (
        <>
          <SectionHead
            title={t('storage.server.title', {
              host: syncStatus.serverAddress ? hostOf(syncStatus.serverAddress) : '',
            })}
          />
          <div className={CARD}>
            <div className="px-1 py-3">
              <p
                className={cn(
                  'm-0 mb-2 num text-m-sub',
                  level === 'full' ? 'font-semibold text-loss' : 'text-ink-3'
                )}
              >
                {(() => {
                  const figure = serverFigure(usage, level);
                  return t(figure.key, {
                    used: size(usage.usedBytes),
                    limit: limit === null ? '' : size(limit),
                    percent: figure.percent === null ? '' : fmt.percent(figure.percent / 100, 0),
                  });
                })()}
              </p>
              {limit !== null && (
                <ProgressBar
                  value={usage.usedBytes / limit}
                  tone={level === 'full' ? 'over' : 'limit'}
                />
              )}
              {serverNoteKey(usage) && (
                <p className="m-0 mt-2 text-m-caption text-ink-4">{t(serverNoteKey(usage) ?? '')}</p>
              )}
            </div>
          </div>
        </>
      )}
      <WhatTakesSpaceSheet open={whatOpen} onOpenChange={setWhatOpen} />
    </>
  );
}
```

- [ ] **Step 3: Place it.** In `src/mobile/pages/settings/BackupSection.tsx` add `import { StorageSection } from '@/mobile/components/storage/StorageSection';` and render `<StorageSection />` as the first child of `<SectionPage …>` (above `{mode === 'offerSync' && …}`), so the sync screen's "Podrobnosti" link lands on it. Add to the page's doc comment: "Úložiště (`StorageSection`, storage spec §4) comes first: what the phone holds and the sync server's part."

- [ ] **Step 4: Verify**

Run: `npm run typecheck && npm run lint && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/mobile/components/storage src/mobile/pages/settings/BackupSection.tsx
git commit -m "feat(mobile): storage on Záloha a přenos with the list of what takes space"
```

---

### Task 15: Records: ADR, privacy, design system

**Files:**
- Create: `docs/architecture/decisions/0039-storage-overview-usage-on-demand.md`
- Modify: `docs/architecture/decisions/README.md`, `PRIVACY.md`, `docs/design-system/README.md`

**Interfaces:** none (documentation). The next free ADR number is `0039` (README line "the next free number is `0039`").

- [ ] **Step 1: The ADR.** Create `docs/architecture/decisions/0039-storage-overview-usage-on-demand.md`:

```markdown
# 0039. Storage overview: the server's usage on demand, notices once per device

Date: 2026-12-10

## Status

Accepted. Builds on 0030 (documents and photos sync; a full server makes only their uploads wait).
Spec: `docs/specs/2026-12-10-storage-overview-design.md`; server: `docs/specs/2026-12-10-sync-server-1-1-design.md`
§2.1; plan: `docs/plans/2026-12-10-storage-overview-plan.md`. Implementation:
`services/storage_overview.rs`, `services/sync/usage.rs`, `services/sync/storage_notice.rs`, the
commands `get_storage_overview`, `get_space_takers`, `sync_server_usage`, `sync_storage_notice`.

## Context

Settings shows how much space the profile takes on the device and, with sync on, how much of the
sync server's limit is used. Sync server 1.1 announces the feature `usage` and reports what the
person and each profile store, and either a limit of the person's own or its limit per profile.
The engine already lets only documents and photos wait when the server has no room
(`SyncAttachmentsProblem::NoRoom`), and that problem lives in the engine's memory only.

Rejected: carrying the server's numbers in `SyncStatus` (the rounds never read
`GET /v1/accounts/me`; a request per round on every device for one card's number, and a status
pushed to every listener that churns with each upload); a notice mark in `localStorage` (shared by
every profile of the device, and lost with site data); "cleared" as "the problem went away" (a new
engine forgets the problem until its next upload meets the full server again).

## Decision

1. **Device sizes are read, never stored.** `get_storage_overview` counts what this device holds:
   complete blobs of `attachments.db` by kind, files from before the store, `moony.db` with its
   side files, and the backups Moony made itself (sync backups, pre-migration copies, the folders a
   restore moved aside). The total is the sum of the parts.
2. **The server's numbers are asked on demand.** `sync_server_usage` asks `GET /v1/server`, then,
   with the feature, `GET /v1/accounts/me` and `GET /v1/vaults/:id`, when the card is shown (a
   minute old is fresh, every five minutes while shown). The limit is the person's own
   (`quotaBytes`, against `usedBytes`), else the server's per profile (`attachmentQuotaBytes`,
   against the profile's `attachmentBytes`). A `usage` outside the contract is ignored, never an
   error of the account call.
3. **Full is the engine's word.** The red notice, the sync line, the top bar and the notifications
   follow `noRoom` with uploads waiting, not the numbers; an older server that refuses uploads is
   therefore covered too. The sync state stays "synchronised" meanwhile.
4. **Notices once per episode and per device.** `sync_storage_notice` records the edge in the Local
   `app_config` key `sync.storage_full_since`: "filled" when the mark is absent and documents and
   photos wait for room; "cleared" when the mark is set and nothing waits to upload. Turning sync
   off forgets it silently. The shells show the notification; the desktop gains the notification
   plugin the phone has.

## Consequences

- An older sync server shows the device part only; nothing else changes for it.
- The copy about space coming back follows ADR 0030: a deleted document frees server space at the
  next daily pass of a caught-up device, and only once its blob is 7 days old on the server's clock.
- Each device tells its person once per episode; a device whose uploads never waited says nothing.
- The phone shows a notification only while the app runs; an episode that starts while it is
  closed is told at the next run.
```

In `docs/architecture/decisions/README.md` add the row after the `0038` row:

```markdown
| [0039](0039-storage-overview-usage-on-demand.md) | Storage overview: the server's usage on demand, notices once per device | 2026-12-10 | Accepted; builds on 0030 |
```

and change "the next free number is `0039`" to "the next free number is `0040`".

- [ ] **Step 2: Privacy.** In `PRIVACY.md`, section "Device sync (optional)", add after the bullet that starts with `- **What the server sees anyway:**`:

```markdown
- **Space on the server:** with a sync server that reports it, Settings → Data and backups shows
  how many bytes your profiles store there and the server's limit. The app asks the server only
  what it already knows; nothing new is sent for it.
- **Notifications:** when documents and photos start waiting for room on the sync server, and when
  nothing waits any more, Moony shows one system notification on that device. It says how many
  items wait, never their names.
```

- [ ] **Step 3: Design system.** In `docs/design-system/README.md`, add directly under the `| Progress | … |` row of the component table:

```markdown
| Storage meter | `.meter` (storage prototype) | `settings/storage/StorageMeter.tsx` | The storage card's bar: one segment per part in `s1`, `s2`, `s3`, `s4`, `s4-tint` (property photos, property documents, insurance documents, database, Moony's own backups), 2 px apart on `well-3`, 10 px (8 pt on the phone); every segment has its row with the size beside it. The sync server's part uses `Progress` (`--over` when documents and photos wait for room). |
```

- [ ] **Step 4: Commit**

```bash
git add docs/architecture/decisions PRIVACY.md docs/design-system/README.md
git commit -m "docs: ADR 0039, privacy and design system for the storage overview"
```

---

### Task 16: Verification

**Files:** none changed unless a check fails (fix it in the task that owns the file and amend nothing: a new commit).

- [ ] **Step 1: Frontend gates**

Run: `npm run lint && npm run typecheck && npm test`
Expected: all PASS (the locale parity gate included).

- [ ] **Step 2: Rust gates, filtered**

Run, one after another:

```bash
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --lib services::sync::relay
cargo test --lib services::sync::usage
cargo test --lib services::sync::storage_notice
cargo test --lib services::sync::state
cargo test --lib services::storage_overview
cargo test --lib services::backup
cargo test --lib services::sync::blobs
cargo test --lib services::sync::engine::tests::server
cargo test --lib services::sync::engine::tests::setup
cargo test --lib services::sync::engine::tests::snapshots
cargo test --lib services::sync::engine::tests::blobs
cargo test --lib services::sync::engine::status
```

Expected: PASS. Never the whole `cargo test`.

- [ ] **Step 3: The drift detector**

Run: `cd src-tauri && cargo test generate_bindings -- --ignored && git diff --exit-code ../shared/generated-types.ts`
Expected: PASS and no diff.

- [ ] **Step 4: Live check, desktop** (`docs/standards/testing.md`, UI verification). Start the app per the run skill or `npm run tauri dev` (another session may hold port 1420: use the worktree's own port). In the demo profile (no sync) open Settings → Data a zálohy and check in English, Czech, German and Japanese at the narrowest Moony window: the "Data a zálohy" card has no size line; the "Úložiště" card shows the figure, the bar and five rows; "Co zabírá místo" opens from a kind row with chips, the largest first, and "Otevřít" lands on the property's Galerie or Dokumenty tab or on the policy; "Zálohy uložené v Moony" lists the sync backups with their own actions and the other backups read-only. No label is cut or overlapping.

- [ ] **Step 5: Live check, phone at 320 pt.** Open the phone layout (simulator build, or the browser pane recipe of the phone shell with `TAURI_ENV_PLATFORM=ios`) at 320 pt width in the same four languages: Záloha a přenos starts with Úložiště, the rows wrap instead of cutting, the sheet opens a property.

- [ ] **Step 6: States that need a sync server 1.1.** With a sync server that announces `usage` (built in parallel), on a profile that syncs: the server block shows "N of M · P %" and the right note for an own server; set its per-profile limit just above the profile's attachments and add a photo: the red notice, "Synchronizováno" with the one line and its link on Settings → Synchronizace, "Přílohy čekají na místo" in the top bar, one system notification; delete the photo, run "Synchronizovat": nothing waits, one "cleared" notification. If no 1.1 server is available yet, record these as owed in the hand-off, with the device-only checks of Steps 4–5 done.

- [ ] **Step 7: Report.** List what was checked live, what is owed (Step 6, a signed macOS build for the desktop notification permission, Windows and Linux notifications, Android), and nothing is pushed.

---

## Self-review (performed while writing)

**Spec coverage** (`docs/specs/2026-12-10-storage-overview-design.md`):
- §1 on this device: database, three attachment kinds, Moony's own backups, one total, a bar by kind → Task 5 (sizes), Task 12 (card); the size line moves out of "Data a zálohy" → Task 12 Step 7.
- §1 information only; "Co zabírá místo" read-only with "Otevřít" to the place → Task 5 (`space_takers`), Task 13 Step 1, Task 13 Step 3 (the tab), Task 14 Step 1 (phone); "Zálohy uložené v Moony" = the existing list → Task 13 Step 2 (`SyncBackupsList` moved, unchanged).
- §1 on the server: used of the limit and the percentage; backups never count → Tasks 1–3, 12 Step 4, 14 Step 2.
- §1 placement: desktop Data a zálohy, phone with the data and backup pages → Task 12 Step 7, Task 14 Step 3.
- §2 local sizes measured by the app; `usage` feature; `quotaBytes` else `attachmentQuotaBytes`; older server: device part only → Tasks 1, 3, 5; `usedBytes` sums the person's profiles → Task 1 doc comments, Task 2 fake.
- §3 from 80 %: quiet notice only → Task 9 (`NEAR_PERCENT`, `serverLevel`), Task 12 Step 3, Task 14 Step 2.
- §3 full: only documents and photos wait (the engine as built) → Task 10 (state stays synced, one line, link, top bar), Task 12 Step 3 (red notice: how many, everything else syncs, how much to free).
- §3 notifications once per episode and per device → Tasks 4, 6, 7, 11.
- §3 wording for both kinds of server and the named place next to "Co zabírá místo" → Task 9 (`freeKey`), Task 12 Steps 2–3.
- §4 phone: same numbers and states, only the list → Task 14.
- §5 out of scope respected: nothing deletes from the dialogs (the sync backups keep their existing delete), backups are made as before, nothing on the server.
- ADR 0030 grace → `storage.full.whenBack` (Task 8), shown in the red notice and the list's footer (Tasks 12, 13, 14); recorded in ADR 0039.

**Placeholder scan:** searched the plan for "TBD", "TODO", "implement later", "similar to Task", "add error handling": none. Every code step carries its code; every run step its command and expected result. Task 12 Step 5 writes deliberate stubs whose full code is Task 13 Steps 1–2.

**Type consistency:** `AccountUsage`/`VaultUsage` (Task 1) feed `server_usage` (Task 3) and the fake (Task 2); `SyncServerUsage { usedBytes, limitBytes, limitScope }` is the same in Rust (Task 3), `schema.ts` (Task 6) and every TS consumer (Tasks 9, 11, 12, 14); `SyncStorageNotice { kind, waiting }` and `STORAGE_NOTICE_IDS: Record<SyncStorageNoticeKind, number>` match (Tasks 4, 6, 9, 11); `StorageOverview`/`StorageKindTotal`/`StoredBackup`/`SpaceTaker` fields match between Task 5, Task 6 and the UI; `TakerFilter` and the dialog props match between the Task 12 stubs and Task 13; query keys `storage-overview`, `space-takers`, `sync-server-usage` match between Task 11's hooks, its invalidations and Task 12. The `settings:storage.*` keys used in Tasks 9–14 all exist in Task 8 (`storage.full.title`, `storage.notice.filledBody`, `storage.notice.clearedTitle`, `storage.notice.clearedBody`, `storage.what.*`, `storage.backupsDialog.*`, `storage.server.*`, `storage.kind.*`, `storage.photos`/`groups`/`documents`/`backupCount`, `storage.whatTakesSpace`, `storage.onThisComputer`/`onThisPhone`, `storage.meterLabel`, `storage.database`/`databaseHint`, `storage.backups`/`backupsNone`/`outsideNote`, `storage.none`).

## Deviations and open questions

1. **Where the server's numbers live.** A dedicated command (`sync_server_usage`), asked when the card is shown, not a field of `SyncStatus`: the rounds never read `GET /v1/accounts/me`, and a request per round on every device for one card's number is not worth it. Whether documents and photos wait for room is already in `SyncStatus` and drives every other surface. Recorded in ADR 0039.
2. **Free disk space left out.** The storage prototype shows "Na disku zbývá …"; it cannot be read portably without a new crate (`fs4` or `sysinfo`) or per-OS FFI (`statvfs`, `GetDiskFreeSpaceExW`). Owner: add a crate for it?
3. **Top bar without a count.** "Přílohy čekají na místo" instead of the prototype's "12 příloh čeká na místo"; the count is on the sync screen's line and in the card.
4. **"Co zabírá místo" lists what this device holds.** Content only on another device or the server (a phone that has not downloaded it) counts 0 and is not listed, so on a phone the list can be shorter than what the server holds. Owner: should the phone also list items by their recorded size?
5. **Backups beyond the sync backups are read-only.** The copies before an update and the folders a restore moved aside (`pre-restore-*`, never deleted by the app and possibly the largest item) are listed without "Uložit jinam…" or "Smazat"; the prototype showed both for every backup. Deleting them would be new behaviour outside this work. Owner: want a delete for them later?
6. **Notification settings.** The phone sends the two notices only with the system permission granted and has no switch of their own (the existing switches are for deadlines, upkeep and backups); the desktop has no notification settings and relies on the operating system's. Owner: add a switch on Nastavení → Oznámení?
7. **The desktop gains `tauri-plugin-notification`** (the vendored 2.8.0 the phone uses): new desktop dependencies (macOS notification bindings, WinRT toasts, D-Bus on Linux) in the licence inventory. macOS asks for permission on the first notification of a signed app; a development build may show it under another app's name. Windows and Linux are not verified by this plan.
8. **Phone notifications only while the app runs** (the engine runs in the foreground): an episode that starts while the app is closed is told at its next run.
9. **When space comes back.** The copy says "usually within 24 hours" and "7 days after the upload" for recent uploads; this holds only while one of the person's devices runs Moony and is caught up (the daily pass). With every device closed, nothing frees space.
10. **The wire is read strictly.** A `usage` whose `usedBytes` is not exactly `attachmentBytes + dataBytes`, or any negative or fractional size, is ignored (no server part on the card, never an error). Server work: please confirm the sum is exact, and that `quotaBytes` and `attachmentQuotaBytes` are never both set for the same person.
11. **A server without any limit** (`quotaBytes` null and `attachmentQuotaBytes` null) shows "N na serveru" without a bar and without a note.
12. **The fake relay reports a person's own limit but does not enforce it on upload**: the app only reacts to `413 quota_exceeded`, which `set_blob_quota` already produces.
13. **Removed keys:** `deviceSync:attachments.problem.noRoom` (the full state now says how many wait) and `settings:data.size` (the size moved to the card).
