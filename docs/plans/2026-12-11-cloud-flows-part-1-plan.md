# Moony Cloud Flows, Part 1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app uses the hosted sync server "Moony cloud" with accounts the operator gives away and with vouchers, before anything can be bought: a Moony cloud connection code is accepted on the desktop and the phone, the access (plan, end, deletion date) and its notices show wherever sync status is shown, the desktop redeems vouchers (on an account and as a way in during setup), turning sync off keeps the account, the account can be deleted from the app, and the storage card says what can be done near the limit.

**Architecture:** Moony cloud speaks the sync protocol like an own server, so it goes through the existing `Relay` trait (two new calls: redeem a voucher, delete the account) and is recognised by its stored address (`is_hosted_address`, the existing `SyncStatus.ownServer` rule), with the server's `mode` checked once when a code is entered. A new service `services/sync/hosted.rs` holds every rule (the connection, the kept account in a Local `app_config` key, vouchers, the access answer, deleting the account); `services/sync/access_notice.rs` turns the engine's own "lapsed" pause into two notifications once per episode, like `storage_notice.rs`. The access is asked on demand (`sync_hosted_access`), never in a sync round (ADR 0039's reasoning). One flag in `feature.rs` (`HOSTED_RELEASED`) hides the setup choice and every voucher field in release builds.

**Tech Stack:** Rust (Tauri 2, rusqlite/SQLCipher, tokio, reqwest through `services/sync/relay/http.rs`), React 19 + TypeScript (TanStack Query, react-i18next, wouter), Vitest.

**Spec:** `docs/specs/2026-12-11-cloud-flows-part-1-design.md` (§1 scope A–F, §2 the flag, §3 the wire contract of part 1, §4 how the app reads it, §5 what a person sees). Background: `docs/specs/2026-12-10-storage-overview-design.md` and ADR 0039 (the storage card, its named places for actions, notices once per device). The visual references are kept outside the repository; only what the design extract lists is built here.

**Working tree:** a git worktree on branch `feat/cloud-flows`, on top of `feat/storage-overview`. Every path below is relative to its root. One implementer at a time (the pre-commit hook checks the whole tree). Never push.

## Global Constraints

- **The repository is public.** No price, no currency amount, no payment provider's name, no tax or operations detail, no name or path of a private repository, no private host name — in code, tests, comments, strings, docs or commit messages. Plan names shown to a person come from the app's own keys (`access.plan.basic`, `access.plan.plus`); sizes come from the server's `usage.quotaBytes`.
- **The flag (design §2):** `feature::HOSTED_RELEASED = false`; `feature::hosted_offered()` is on in debug builds unless `MOONY_DEV_HOSTED=0`, off in release builds until the owner flips the constant. It gates the Moony cloud card in the desktop setup and every voucher field and command. Accepting a Moony cloud connection code is NOT gated. The access row, notices, the delete row and the storage line appear only for a profile whose stored address is Moony cloud (`ownServer == false`).
- **The Moony cloud address** is `relay::http::DEFAULT_RELAY_URL` (one constant, marked as a placeholder) with the debug-only override `MOONY_HOSTED_URL` (`feature::dev_hosted_base`). `relay::http::is_hosted_address(url)` is the only test of "is this Moony cloud".
- **The phone never offers a voucher field** and never calls `redeemVoucher` or `hostedSetup(<code>)` (owner decision; a Vitest gate in Task 12 enforces it). The phone shows no price, no purchase, no link to buying.
- **No checkout or portal call.** `sync_start_checkout` and `sync_create_account` stay registered but nothing in the UI calls them after Task 10; the renew dialog that called checkout is removed in Task 11.
- Gates after every task: `npm run lint && npm run typecheck && npm test` and `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings` plus the filtered `cargo test` runs the task names. **Never run the whole `cargo test`** (about 27 minutes). Each task ends with one Conventional Commit whose message ends with the `Co-Authored-By:` line the implementer's own session instructions give. No push.
- AGENTS.md rule 1: `invoke()` only in `src/lib/tauri-api.ts`.
- AGENTS.md rules 2/3: every wire change follows the 7 steps of `docs/standards/type-contract.md`; per-field `#[serde(rename = "camelCase")]`, never `rename_all`; register new types in `src-tauri/src/bindings.rs`; regenerate with `cd src-tauri && cargo test generate_bindings -- --ignored`; hand-mirror into `shared/schema.ts`. Sizes are `u64` → `number`, times `i64` unix seconds → `number`.
- AGENTS.md rules 4/5: thin commands; logic in `services/sync/hosted.rs` and `services/sync/access_notice.rs`; `AppError`/`SyncError`, never `Result<_, String>`; the voucher input is `models::sync::InsertVoucher` with `validate()`, called by the commands before anything else; no `.unwrap()` outside tests.
- AGENTS.md rule 6: **no migration.** The account and its address already live in `sync_state` (`relay_url`, `account_number`); the kind of server is derived from the address; the kept account and the notice mark are Local `app_config` rows (not in `registry::APP_CONFIG_SYNCED_KEYS`).
- AGENTS.md rule 7: the voucher and access queries are not finance data; the delete mutation reuses `refreshLocalData` of `use-device-sync-mutations.ts` (the rule-7 refresh), the others re-read the sync status and the access.
- AGENTS.md rule 8: every new string lands in all ten locales in Task 7, before any UI uses it. None of the new strings has a count, so no plural forms are needed. "Sync server", never "relay"; the product is "Moony cloud" in every language (as the existing `setup.server.cloud`).
- AGENTS.md rule 9: `docs/DEPRECATED.md` checked: recognising Moony cloud by a server answer at run time is listed there ("the app knows which server it uses"), so the kind comes from the stored address and the `mode` is only checked once, when a code is entered. Task 13 adds the removed renew dialog to it.
- AGENTS.md rule 10: no money; times are unix seconds; dates are shown in the person's time zone with `useFormat().date(…, { dateStyle: 'long' })`.
- Sync rules (`docs/standards/rust-backend.md` §12): network only through `relay/http.rs`; tests use `relay/fake.rs`; never hold the database across a network call (`setup::on_db` per step); relay errors travel as `SyncError` until the command boundary (`commands::sync::app_error`).
- Every new sync command starts with `require_feature()?` (or `require_feature_outside_demo()?` when it sets sync up) within its first three statements and is added to the scan, the count and, when demo-gated, `DEMO_GATED` of `every_sync_command_checks_the_flag_first` (Task 6).
- UI: `docs/design-system/README.md` only (semantic tokens, `Alert`, `Dialog`, `ChoiceCard`, `SettingsRow`, `Button`; phone `InlineAlert`, `KeyValueRow`, `Sheet`). No new visual language, no colour literals.

---

## File map

| Path | Responsibility |
|---|---|
| `src-tauri/src/services/sync/feature.rs` | `HOSTED_RELEASED`, `hosted_offered()`, `dev_hosted_base()` |
| `src-tauri/src/services/sync/relay/http.rs` (+ `http/hosted_tests.rs` new, `http/tests.rs`) | `hosted_base_url`, `is_hosted_address`; reading `billing`; `redeem_voucher`, `delete_account` |
| `src-tauri/src/services/sync/relay/mod.rs` | `AccountBilling`, `AccountStatus.billing`, five `RelayError`s, two `Relay` calls |
| `src-tauri/src/services/sync/relay/fake.rs` (+ `fake/hosted_tests.rs` new) | The fake plays Moony cloud |
| `src-tauri/src/services/sync/error.rs` | New relay errors → validation keys |
| `src-tauri/src/services/sync/server.rs` | `check_server` (own server or Moony cloud) |
| `src-tauri/src/services/sync/setup.rs` | `connect_own_server` accepts Moony cloud; turning off keeps its account; `on_db_mut` visible to the module |
| `src-tauri/src/services/sync/hosted.rs` (new) | Kept account, refusals, vouchers, the access answer, deleting the account |
| `src-tauri/src/services/sync/access_notice.rs` (new), `state.rs` | "Ended" / "restored" once per episode and device |
| `src-tauri/src/services/sync/engine/status.rs` | `ownServer` from `is_hosted_address` |
| `src-tauri/src/services/sync/engine/tests/{hosted.rs (new), server.rs, mod.rs}` | Service tests against the fake |
| `src-tauri/src/models/sync.rs`, `src-tauri/src/bindings.rs` | Wire types |
| `src-tauri/src/commands/sync_hosted.rs` (new), `commands/sync.rs`, `commands/mod.rs`, `src-tauri/src/lib.rs` | Six thin commands; `sync_check_server` uses `check_server` |
| `.github/workflows/ci.yml` | The release-build test also sets the two new variables |
| `shared/schema.ts`, `shared/generated-types.ts`, `src/lib/tauri-api.ts` | Contract and wrappers |
| `src/i18n/locales/*/{deviceSync,common,settings}.json` | Copy in ten languages |
| `src/utils/hosted-access.ts` (new, + test), `sync-state.ts`, `storage-overview.ts`, `sync-setup.ts` (+ tests) | Pure rules shared by desktop and phone |
| `src/hooks/use-hosted-access.ts` (new), `use-access-notices.ts` (new), `use-storage-notices.ts`, `use-device-sync-mutations.ts`, `src/lib/sync-notification.ts` (new) | Queries, mutations, notifications |
| `src/components/settings/sync/{ServerChoice,SyncSetupDialog,SyncStatusCard,SyncProblemAlert,SyncDangerCard}.tsx`, new `HostedAccessRow.tsx`, `HostedAccessNotice.tsx`, `RedeemVoucherDialog.tsx`; removed `SyncRenewDialog.tsx` | Desktop |
| `src/components/settings/storage/{StorageSeams,StorageServerBlock}.tsx` | The storage card's line (E) |
| `src/components/shell/AppShell.tsx`, `src/mobile/shell/MobileShell.tsx` | Mount the access notices |
| `src/mobile/components/sync/{SetupSheet,ServerChoiceBlock,SyncStatusBlock}.tsx`, `src/mobile/pages/settings/SyncSection.tsx`, `src/mobile/no-voucher.test.ts` (new) | Phone |
| `docs/architecture/decisions/0040-hosted-sync-part-1.md` (new), `README.md` index, `PRIVACY.md`, `CHANGELOG.md`, `docs/DEPRECATED.md`, `docs/architecture/overview.md`, `docs/playbooks/add-tauri-command.md` | Records |

---

### Task 1: The hosted flag and the Moony cloud address

**Files:**
- Modify: `src-tauri/src/services/sync/feature.rs`
- Modify: `src-tauri/src/services/sync/relay/http.rs` (the doc of `DEFAULT_RELAY_URL`; two new functions after `is_default_relay`)
- Modify: `src-tauri/src/services/sync/relay/http/tests.rs` (one test next to the `is_default_relay` test)
- Modify: `src-tauri/src/services/sync/engine/status.rs:18-20,82`
- Modify: `src-tauri/src/services/sync/engine/tests/server.rs` (one test)
- Modify: `.github/workflows/ci.yml` (the step "Release builds ignore the sync dev variables")

**Interfaces:**
- Consumes: `feature::decide`, `feature::pick_dev_base`, `relay::http::{normalize_base_url, DEFAULT_RELAY_URL}`.
- Produces:
  - `feature::HOSTED_RELEASED: bool = false`, `feature::HOSTED_DEV_VARIABLE: &str = "MOONY_DEV_HOSTED"`, `feature::HOSTED_URL_VARIABLE: &str = "MOONY_HOSTED_URL"`
  - `pub fn feature::hosted_offered() -> bool`
  - `pub fn feature::dev_hosted_base() -> Option<String>`
  - `pub fn relay::http::hosted_base_url() -> String`
  - `pub fn relay::http::is_hosted_address(url: &str) -> bool`
  - `SyncStatus.own_server` is now `!is_hosted_address(stored address)` (same result as before in release builds).

- [ ] **Step 1: Write the failing tests.** In `feature.rs`, inside `mod tests`, add:

```rust
    #[test]
    fn the_hosted_offer_has_its_own_flag() {
        assert!(
            !decide(HOSTED_RELEASED, false, None, None),
            "a release build offers no Moony cloud sign-up until the owner switches HOSTED_RELEASED"
        );
        // A debug build offers it unless MOONY_DEV_HOSTED is exactly "0" (the rule of `decide`).
        assert!(decide(HOSTED_RELEASED, true, None, None));
        assert!(decide(HOSTED_RELEASED, true, Some("1"), None));
        assert!(!decide(HOSTED_RELEASED, true, Some("0"), None));
        assert!(!decide(HOSTED_RELEASED, true, None, Some("0")));
        if std::env::var(HOSTED_DEV_VARIABLE).is_err() && BUILT_HOSTED_WITH.is_none() {
            assert_eq!(hosted_offered(), cfg!(debug_assertions));
        }
    }

    /// A release build offers no hosted sign-up and reads neither hosted variable (run with
    /// `MOONY_DEV_HOSTED=1 MOONY_HOSTED_URL=... cargo test --release`).
    #[cfg(not(debug_assertions))]
    #[test]
    fn a_release_build_offers_no_hosted_sign_up() {
        assert!(!hosted_offered());
        assert_eq!(dev_hosted_base(), None);
        assert_eq!(
            crate::services::sync::relay::http::hosted_base_url(),
            crate::services::sync::relay::http::DEFAULT_RELAY_URL
        );
    }
```

In `relay/http/tests.rs`, next to the test that asserts `is_default_relay(DEFAULT_RELAY_URL)`, add:

```rust
#[test]
fn moony_cloud_is_its_address_however_spelled() {
    // A developer's MOONY_HOSTED_URL moves the address; the test is about the constant.
    if std::env::var("MOONY_HOSTED_URL").is_ok() || option_env!("MOONY_HOSTED_URL").is_some() {
        return;
    }
    assert_eq!(hosted_base_url(), DEFAULT_RELAY_URL);
    assert!(is_hosted_address(DEFAULT_RELAY_URL));
    assert!(is_hosted_address("https://SYNC.moonyfinance.com/"));
    assert!(!is_hosted_address("https://relay.example.org"));
    assert!(!is_hosted_address("not an address"));
}
```

In `engine/tests/server.rs` add:

```rust
#[test]
fn the_stored_address_decides_own_server_or_moony_cloud() {
    use crate::services::sync::engine::status::{status_at, Runtime};
    use crate::services::sync::keys;
    use crate::services::sync::relay::http::DEFAULT_RELAY_URL;

    let conn = crate::services::sync::test_support::migrated();
    keys::save_account(&conn, DEFAULT_RELAY_URL, "4000000000000001").expect("account");
    assert!(!status_at(&conn, &Runtime::default(), NOW).expect("status").own_server);
    keys::save_account(&conn, "https://relay.example.org", "4000000000000001").expect("account");
    assert!(status_at(&conn, &Runtime::default(), NOW).expect("status").own_server);
}
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd src-tauri && cargo test --lib services::sync::feature && cargo test --lib services::sync::relay::http::tests::moony_cloud_is_its_address`
Expected: compile errors (`HOSTED_RELEASED`, `hosted_base_url`, `is_hosted_address` missing).

- [ ] **Step 3: Implement the flag.** In `feature.rs`, after `pub const DEV_VARIABLE`, add:

```rust
/// Moony cloud's sign-up is offered: the Moony cloud card in the desktop setup and every voucher
/// field (cloud flows part 1, design §2). Off in release builds until the owner switches it; a
/// debug build offers it unless `MOONY_DEV_HOSTED=0`. Accepting a Moony cloud connection code and
/// what a Moony cloud profile shows do not depend on it.
pub const HOSTED_RELEASED: bool = false;

/// The environment variable that turns the hosted offer off in a debug build (`0`).
pub const HOSTED_DEV_VARIABLE: &str = "MOONY_DEV_HOSTED";

/// The environment variable that points a debug build at a development Moony cloud.
pub const HOSTED_URL_VARIABLE: &str = "MOONY_HOSTED_URL";

/// `MOONY_DEV_HOSTED` as it was when this debug binary was built.
#[cfg(debug_assertions)]
const BUILT_HOSTED_WITH: Option<&str> = option_env!("MOONY_DEV_HOSTED");
#[cfg(not(debug_assertions))]
const BUILT_HOSTED_WITH: Option<&str> = None;

/// `MOONY_HOSTED_URL` as it was when this debug binary was built.
#[cfg(debug_assertions)]
const BUILT_HOSTED_URL: Option<&str> = option_env!("MOONY_HOSTED_URL");
#[cfg(not(debug_assertions))]
const BUILT_HOSTED_URL: Option<&str> = None;
```

and after `dev_relay_base`:

```rust
/// Whether Moony cloud's sign-up is offered in this process: sync runs and the hosted flag is on
/// (`HOSTED_RELEASED`, or a debug build whose `MOONY_DEV_HOSTED` is not exactly `0`).
pub fn hosted_offered() -> bool {
    let dev = if cfg!(debug_assertions) {
        std::env::var(HOSTED_DEV_VARIABLE).ok()
    } else {
        None
    };
    enabled() && decide(HOSTED_RELEASED, cfg!(debug_assertions), dev.as_deref(), BUILT_HOSTED_WITH)
}

/// The development Moony cloud of a debug build: the run-time `MOONY_HOSTED_URL`, else the one the
/// binary was built with. `None` in a release build, which never reads either.
pub fn dev_hosted_base() -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    pick_dev_base(
        std::env::var(HOSTED_URL_VARIABLE).ok().as_deref(),
        BUILT_HOSTED_URL,
    )
}
```

Extend the module doc (first paragraph) with one sentence: "`HOSTED_RELEASED` is a second flag, for Moony cloud's sign-up (cloud flows part 1): off in release builds until the owner switches it; `MOONY_DEV_HOSTED=0` turns it off in a debug build and `MOONY_HOSTED_URL` points a debug build at a development Moony cloud."

- [ ] **Step 4: Implement the address.** In `relay/http.rs`, replace the doc comment above `pub const DEFAULT_RELAY_URL` (keep the value) with:

```rust
/// The Moony cloud address, the one constant every build knows it by (`is_hosted_address`).
/// PLACEHOLDER: the owner has not confirmed the production address yet (cloud flows part 1, open
/// question 1). It must be final before `feature::HOSTED_RELEASED` goes on: a Recovery Kit made on
/// this server does not carry the address (`setup::kit_view`), so changing it strands those Kits.
```

After `pub fn is_default_relay`, add:

```rust
/// The Moony cloud address this process uses: `DEFAULT_RELAY_URL`, or in a debug build
/// `MOONY_HOSTED_URL` (`feature::dev_hosted_base`). A release build never reads the variable.
pub fn hosted_base_url() -> String {
    super::super::feature::dev_hosted_base().unwrap_or_else(|| DEFAULT_RELAY_URL.to_string())
}

/// Whether `url` is Moony cloud (`hosted_base_url`), however it is spelled. An address that does
/// not normalise is not. The only test of "is this Moony cloud" in the app (design §4).
pub fn is_hosted_address(url: &str) -> bool {
    match (normalize_base_url(url), normalize_base_url(&hosted_base_url())) {
        (Ok(url), Ok(hosted)) => url == hosted,
        _ => false,
    }
}
```

- [ ] **Step 5: `ownServer` from the hosted address.** In `engine/status.rs` change the import `is_default_relay, is_insecure_address, normalize_base_url` to `is_hosted_address, is_insecure_address, normalize_base_url`, and line 82 to:

```rust
    let own_server = address.as_deref().is_some_and(|url| !is_hosted_address(url));
```

Update the doc of `SyncStatus::own_server` in `models/sync.rs` to: "The stored server is not Moony cloud (`relay::http::is_hosted_address`): a person's own sync server."

- [ ] **Step 6: CI.** In `.github/workflows/ci.yml`, the step "Release builds ignore the sync dev variables" gains two lines in `env:` and a new name:

```yaml
      - name: Release builds ignore the sync dev variables
        working-directory: src-tauri
        env:
          MOONY_DEV_SYNC: "1"
          MOONY_RELAY_URL: "http://127.0.0.1:8787"
          MOONY_DEV_HOSTED: "1"
          MOONY_HOSTED_URL: "http://127.0.0.1:8788"
```

(the rest of the step unchanged).

- [ ] **Step 7: Run to see them pass**

Run: `cd src-tauri && cargo test --lib services::sync::feature && cargo test --lib services::sync::relay::http && cargo test --lib services::sync::engine::tests::server && cargo test --lib services::sync::engine::status`
Expected: PASS. Then once: `MOONY_DEV_HOSTED=1 MOONY_HOSTED_URL=http://127.0.0.1:8788 cargo test --release --lib services::sync::feature` → PASS (the release test).

- [ ] **Step 8: Commit**

```bash
git add src-tauri/src/services/sync src-tauri/src/models/sync.rs .github/workflows/ci.yml
git commit -m "feat(sync): a flag for Moony cloud sign-up and one test of its address"
```

---

### Task 2: The relay contract and the fake speak Moony cloud

**Files:**
- Modify: `src-tauri/src/models/sync.rs` (three enums at the end)
- Modify: `src-tauri/src/services/sync/relay/mod.rs` (`AccountBilling`, `AccountStatus.billing`, `RelayError`, `by_code`, the `Relay` trait, the code table test)
- Modify: `src-tauri/src/services/sync/relay/http.rs` (wire structs, `read_account_billing`, `account_status`, two new calls, `mod hosted_tests;`)
- Create: `src-tauri/src/services/sync/relay/http/hosted_tests.rs`
- Modify: `src-tauri/src/services/sync/relay/http/tests.rs:543` (`billing: None` in the `AccountStatus` literal)
- Modify: `src-tauri/src/services/sync/relay/fake.rs` (hosted mode), create `src-tauri/src/services/sync/relay/fake/hosted_tests.rs`
- Modify: `src-tauri/src/services/sync/error.rs` (mapping and keys)

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `models::sync::SyncAccessSource { None /* "none" */, Gift /* "gift" */, Paid /* "paid" */ }`, `SyncAccessState { None /* "none" */, Active /* "active" */, Ended /* "ended" */ }`, `SyncAccessPlan { Basic /* "basic" */, Plus /* "plus" */, Other /* "other" */ }` (all `Copy`, `specta::Type`)
  - `relay::AccountBilling { source: SyncAccessSource, plan: Option<SyncAccessPlan>, state: SyncAccessState, ends_at: Option<i64>, deletes_at: Option<i64> }` (`Copy`); `AccountStatus.billing: Option<AccountBilling>`
  - `RelayError::{VoucherNotFound, VoucherSpent, AlreadySubscribed, ManagedByOperator, OtherProfilesExist}`
  - `Relay::redeem_voucher(&self, account: &str, code: &str) -> impl Future<Output = RelayResult<AccountStatus>> + Send`
  - `Relay::delete_account(&self, account: &str, vault: &VaultAuth) -> impl Future<Output = RelayResult<()>> + Send`
  - `fake::Route::{RedeemVoucher, DeleteAccount}`; `FakeRelay::{set_hosted(), add_voucher(code, plan, days), add_given_account(plan, ends_at) -> String, end_access(account, at), set_paid_subscription(account), set_self_delete(bool), billing_of(account) -> Option<AccountBilling>, has_account(account) -> bool}`
  - Validation keys: `validation.syncVoucherNotFound`, `validation.syncVoucherSpent`, `validation.syncVoucherAlreadySubscribed`, `validation.syncHostedDeleteManaged`, `validation.syncHostedDeleteOtherProfiles`

How the wire is read (design §3): `source` "none"/"gift", any other string is `Paid` (the app never spells a provider); `state` "none"/"ended", and "trialing"/"active"/"past_due"/"canceling" are `Active`; any other state makes the whole `billing` unreadable (`None`, like a broken `usage`); `plan` "basic"/"plus", another string `Other`, `null` none; `endsAt`/`deletesAt` non-negative integers or `null`. Other fields are ignored.

- [ ] **Step 1: The models.** At the end of `models/sync.rs`:

```rust
/// Where a Moony cloud account's access comes from (`billing.source`, cloud flows part 1): none
/// yet, given (by the operator or a voucher), or paid. Any source but "none" and "gift" reads as
/// paid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SyncAccessSource {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "gift")]
    Gift,
    #[serde(rename = "paid")]
    Paid,
}

/// Whether a Moony cloud account may sync (`billing.state`): it never had access, access runs (the
/// four running states of the wire), or access ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SyncAccessState {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "active")]
    Active,
    #[serde(rename = "ended")]
    Ended,
}

/// The plan of a Moony cloud account (`billing.plan`) as the app names it; `Other` for an ID this
/// app does not know (shown without a name).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SyncAccessPlan {
    #[serde(rename = "basic")]
    Basic,
    #[serde(rename = "plus")]
    Plus,
    #[serde(rename = "other")]
    Other,
}
```

- [ ] **Step 2: Write the failing HTTP tests.** Create `relay/http/hosted_tests.rs`:

```rust
//! How `HttpRelay` reads Moony cloud (cloud flows part 1, design §3): the `billing` of the account
//! answer, redeeming a voucher and deleting one's own account.

use super::tests::{answer, json_answer, serve_once};
use super::*;
use crate::models::sync::{SyncAccessPlan, SyncAccessSource, SyncAccessState};

const ACCOUNT: &str = "1234567890123456";
const VAULT_ID: &str = "AAECAwQFBgcICQoLDA0ODw";
const TOKEN: &str = "dG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9";

fn relay(base: &str) -> HttpRelay {
    HttpRelay::new(base).expect("relay")
}

fn auth() -> VaultAuth {
    VaultAuth {
        vault_id: VAULT_ID.into(),
        token: Zeroizing::new(TOKEN.into()),
    }
}

fn billing(
    source: SyncAccessSource,
    plan: Option<SyncAccessPlan>,
    state: SyncAccessState,
    ends_at: Option<i64>,
    deletes_at: Option<i64>,
) -> AccountBilling {
    AccountBilling { source, plan, state, ends_at, deletes_at }
}

#[tokio::test]
async fn account_status_reads_the_billing_and_ignores_a_broken_one() {
    use SyncAccessPlan as P;
    use SyncAccessSource as S;
    use SyncAccessState as St;
    let cases = [
        (
            r#","billing":{"source":"gift","plan":"plus","interval":null,"state":"active","renewsAt":null,"endsAt":1800000000,"retryUntil":null,"deletesAt":null}"#,
            Some(billing(S::Gift, Some(P::Plus), St::Active, Some(1_800_000_000), None)),
        ),
        (
            r#","billing":{"source":"none","plan":null,"state":"none","endsAt":null,"deletesAt":null}"#,
            Some(billing(S::None, None, St::None, None, None)),
        ),
        (
            r#","billing":{"source":"elsewhere","plan":"basic","state":"canceling","endsAt":1800000000,"deletesAt":null}"#,
            Some(billing(S::Paid, Some(P::Basic), St::Active, Some(1_800_000_000), None)),
        ),
        (
            r#","billing":{"source":"gift","plan":"huge","state":"ended","endsAt":1700000000,"deletesAt":1707776000}"#,
            Some(billing(S::Gift, Some(P::Other), St::Ended, Some(1_700_000_000), Some(1_707_776_000))),
        ),
        ("", None),
        (r#","billing":{"source":"gift","plan":"plus","state":"paused","endsAt":null}"#, None),
        (r#","billing":{"source":"gift","plan":"plus","state":"active","endsAt":-5}"#, None),
        (r#","billing":{"source":7,"plan":"plus","state":"active"}"#, None),
        (r#","billing":"lots""#, None),
    ];
    for (field, expected) in cases {
        let (base, server) = serve_once(json_answer(
            "200 OK",
            &format!(r#"{{"paidUntil":1800000000,"active":true,"vaults":1{field}}}"#),
        ));
        let status = relay(&base).account_status(ACCOUNT).await.expect("status");
        assert_eq!(status.billing, expected, "{field}");
        server.join().expect("server");
    }
}

#[tokio::test]
async fn a_voucher_is_redeemed_on_the_account() {
    let (base, server) = serve_once(json_answer(
        "200 OK",
        r#"{"paidUntil":1800000000,"active":true,"vaults":0,"billing":{"source":"gift","plan":"basic","state":"active","endsAt":1800000000,"deletesAt":null}}"#,
    ));
    let status = relay(&base)
        .redeem_voucher(ACCOUNT, "moony-ab23-cd45")
        .await
        .expect("redeemed");
    assert!(status.active);
    assert_eq!(status.billing.map(|b| b.state), Some(SyncAccessState::Active));
    let request = server.join().expect("server");
    assert_eq!(request.request_line(), "POST /v1/accounts/me/redeem HTTP/1.1");
    assert_eq!(request.header("moony-account").as_deref(), Some(ACCOUNT));
    let body: serde_json::Value = serde_json::from_slice(&request.body).expect("json");
    assert_eq!(body, serde_json::json!({ "code": "moony-ab23-cd45" }));
}

#[tokio::test]
async fn a_refused_voucher_names_why() {
    for (status, code, expected) in [
        ("404 Not Found", "voucher_not_found", RelayError::VoucherNotFound),
        ("410 Gone", "voucher_spent", RelayError::VoucherSpent),
        ("409 Conflict", "already_subscribed", RelayError::AlreadySubscribed),
        ("404 Not Found", "account_not_found", RelayError::AccountNotFound),
        ("429 Too Many Requests", "rate_limited", RelayError::RateLimited),
    ] {
        let (base, server) = serve_once(json_answer(status, &format!(r#"{{"error":"{code}"}}"#)));
        let error = relay(&base)
            .redeem_voucher(ACCOUNT, "MOONY-AB23-CD45")
            .await
            .expect_err("refused");
        assert_eq!(error, expected, "{code}");
        server.join().expect("server");
    }
}

#[tokio::test]
async fn deleting_the_account_sends_the_account_and_the_profiles_token() {
    let (base, server) = serve_once(answer("204 No Content", &[], b""));
    relay(&base)
        .delete_account(ACCOUNT, &auth())
        .await
        .expect("deleted");
    let request = server.join().expect("server");
    assert_eq!(request.request_line(), "DELETE /v1/accounts/me HTTP/1.1");
    assert_eq!(request.header("moony-account").as_deref(), Some(ACCOUNT));
    assert!(request
        .header("authorization")
        .is_some_and(|value| value.starts_with("Bearer ")));
}

#[tokio::test]
async fn a_refused_deletion_names_why() {
    for (status, code, expected) in [
        ("401 Unauthorized", "unauthorized", RelayError::Unauthorized),
        ("403 Forbidden", "managed_by_operator", RelayError::ManagedByOperator),
        ("409 Conflict", "other_profiles_exist", RelayError::OtherProfilesExist),
        ("404 Not Found", "account_not_found", RelayError::AccountNotFound),
    ] {
        let (base, server) = serve_once(json_answer(status, &format!(r#"{{"error":"{code}"}}"#)));
        let error = relay(&base)
            .delete_account(ACCOUNT, &auth())
            .await
            .expect_err("refused");
        assert_eq!(error, expected, "{code}");
        server.join().expect("server");
    }
}
```

`answer()`, `json_answer()` and `serve_once()` are the `pub(super)` helpers of `http/tests.rs`. Register the file in `http.rs` next to `mod usage_tests;`: `#[cfg(test)] mod hosted_tests;`.

- [ ] **Step 3: Run to see them fail**

Run: `cd src-tauri && cargo test --lib services::sync::relay::http::hosted_tests`
Expected: compile errors (`AccountBilling`, `billing`, `redeem_voucher`, `delete_account`, the new variants missing).

- [ ] **Step 4: The contract.** In `relay/mod.rs`:

1. After `AccountUsage`:

```rust
/// `GET /v1/accounts/me` → `billing` (Moony cloud, feature `billing`; cloud flows part 1, design
/// §3): where the access comes from, the plan, whether it runs, when it ends (`None`: no end) and,
/// once it ended, when the server deletes the profile (`deletes_at`). The wire's other fields are
/// not read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AccountBilling {
    pub source: SyncAccessSource,
    pub plan: Option<SyncAccessPlan>,
    pub state: SyncAccessState,
    pub ends_at: Option<i64>,
    pub deletes_at: Option<i64>,
}
```

with `use crate::models::sync::{SyncAccessPlan, SyncAccessSource, SyncAccessState};` at the top.

2. `AccountStatus` gains, after `usage`:

```rust
    /// `None` from a server without the `billing` feature (an own server), or with a `billing`
    /// outside the contract.
    pub billing: Option<AccountBilling>,
```

3. `RelayError` gains, after `RegistrationClosed`:

```rust
    /// `404 voucher_not_found`: no voucher with that code (a malformed code too).
    #[error("voucher not found")]
    VoucherNotFound,
    /// `410 voucher_spent`: the voucher is used up, cancelled or past its last day.
    #[error("voucher spent")]
    VoucherSpent,
    /// `409 already_subscribed`: the account pays; a voucher cannot be put on it.
    #[error("already subscribed")]
    AlreadySubscribed,
    /// `403 managed_by_operator`: the server does not let people delete their own account.
    #[error("managed by operator")]
    ManagedByOperator,
    /// `409 other_profiles_exist`: the account has another profile; it is not deleted.
    #[error("other profiles exist")]
    OtherProfilesExist,
```

4. In `by_code`, replace the row `(403, "managed_by_operator") => RelayError::BadRequest("managed_by_operator".into()),` with `(403, "managed_by_operator") => RelayError::ManagedByOperator,` and add:

```rust
            (404, "voucher_not_found") => RelayError::VoucherNotFound,
            (410, "voucher_spent") => RelayError::VoucherSpent,
            (409, "already_subscribed") => RelayError::AlreadySubscribed,
            (409, "other_profiles_exist") => RelayError::OtherProfilesExist,
```

5. In the code table test `every_documented_status_and_code_maps_to_its_variant`, change `(403, "managed_by_operator", bad("managed_by_operator"))` to `(403, "managed_by_operator", E::ManagedByOperator)` and add after it:

```rust
            // Moony cloud (cloud flows part 1): vouchers and deleting one's own account.
            (404, "voucher_not_found", E::VoucherNotFound),
            (410, "voucher_spent", E::VoucherSpent),
            (409, "already_subscribed", E::AlreadySubscribed),
            (409, "other_profiles_exist", E::OtherProfilesExist),
```

6. The `Relay` trait gains, after `checkout`:

```rust
    /// `POST /v1/accounts/me/redeem {"code"}` (Moony cloud): the account answer after the voucher
    /// (the same body as `account_status`). `VoucherNotFound`, `VoucherSpent`, `AlreadySubscribed`,
    /// `AccountNotFound`, `RateLimited`.
    fn redeem_voucher(
        &self,
        account: &str,
        code: &str,
    ) -> impl Future<Output = RelayResult<AccountStatus>> + Send;
    /// `DELETE /v1/accounts/me` with the profile's current token: the account, its profile and its
    /// files are deleted. `Unauthorized`, `ManagedByOperator`, `OtherProfilesExist`,
    /// `AccountNotFound`.
    fn delete_account(
        &self,
        account: &str,
        vault: &VaultAuth,
    ) -> impl Future<Output = RelayResult<()>> + Send;
```

- [ ] **Step 5: The HTTP client.** In `relay/http.rs`:

1. `AccountStatusWire` gains:

```rust
    /// Read loosely (`read_account_billing`), as `usage`.
    #[serde(rename = "billing", default)]
    billing: Option<serde_json::Value>,
```

2. After `read_account_usage`, add:

```rust
/// The account's `billing` (Moony cloud, design §3): a string `source` (any but "none" and "gift"
/// is paid), a documented `state`, a `plan` that is a string or `null`, `endsAt` and `deletesAt`
/// that are non-negative integers or `null`/absent. Anything else is `None`: the access row is then
/// not shown, and the account answer stays readable.
fn read_account_billing(value: Option<&serde_json::Value>) -> Option<AccountBilling> {
    let billing = value?.as_object()?;
    let source = match billing.get("source")?.as_str()? {
        "none" => SyncAccessSource::None,
        "gift" => SyncAccessSource::Gift,
        _ => SyncAccessSource::Paid,
    };
    let state = match billing.get("state")?.as_str()? {
        "none" => SyncAccessState::None,
        "ended" => SyncAccessState::Ended,
        "trialing" | "active" | "past_due" | "canceling" => SyncAccessState::Active,
        _ => return None,
    };
    let plan = match billing.get("plan") {
        None | Some(serde_json::Value::Null) => None,
        Some(value) => Some(match value.as_str()? {
            "basic" => SyncAccessPlan::Basic,
            "plus" => SyncAccessPlan::Plus,
            _ => SyncAccessPlan::Other,
        }),
    };
    let time = |name: &str| -> Option<Option<i64>> {
        match billing.get(name) {
            None | Some(serde_json::Value::Null) => Some(None),
            Some(value) => value.as_i64().filter(|at| *at >= 0).map(Some),
        }
    };
    Some(AccountBilling {
        source,
        plan,
        state,
        ends_at: time("endsAt")?,
        deletes_at: time("deletesAt")?,
    })
}

/// The account answer of `GET /v1/accounts/me` and of a redemption.
fn account_status_of(answer: AccountStatusWire) -> AccountStatus {
    AccountStatus {
        paid_until: answer.paid_until,
        active: answer.active,
        vaults: answer.vaults,
        usage: read_account_usage(answer.usage.as_ref()),
        billing: read_account_billing(answer.billing.as_ref()),
    }
}

#[derive(Serialize)]
struct RedeemWire<'a> {
    #[serde(rename = "code")]
    code: &'a str,
}
```

(import `AccountBilling` from `super` and the three model enums; `Serialize` is already imported for `CheckoutWire`).

3. `account_status` ends with `Ok(account_status_of(answer))`. After `checkout`, add:

```rust
    async fn redeem_voucher(&self, account: &str, code: &str) -> RelayResult<AccountStatus> {
        let request = self
            .account_request(Method::POST, "v1/accounts/me/redeem", account)?
            .json(&RedeemWire { code });
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: AccountStatusWire = read_json(response, MAX_JSON_BODY).await?;
        Ok(account_status_of(answer))
    }

    async fn delete_account(&self, account: &str, vault: &VaultAuth) -> RelayResult<()> {
        let request = self
            .account_request(Method::DELETE, "v1/accounts/me", account)?
            .header(AUTHORIZATION, bearer(vault)?);
        expect_status(send(request).await?, &[204]).await?;
        Ok(())
    }
```

4. In `http/tests.rs` the `AccountStatus { … }` literal (line 543) gains `billing: None,`.

- [ ] **Step 6: Errors in the person's words.** In `error.rs`: add the five new variants to the `refused @ (...)` list of `From<RelayError>`, and to `to_app_error` before `SyncError::Refused(_) =>`:

```rust
            SyncError::Refused(RelayError::VoucherNotFound) => "validation.syncVoucherNotFound",
            SyncError::Refused(RelayError::VoucherSpent) => "validation.syncVoucherSpent",
            SyncError::Refused(RelayError::AlreadySubscribed) => {
                "validation.syncVoucherAlreadySubscribed"
            }
            SyncError::Refused(RelayError::ManagedByOperator) => "validation.syncHostedDeleteManaged",
            SyncError::Refused(RelayError::OtherProfilesExist) => {
                "validation.syncHostedDeleteOtherProfiles"
            }
```

In the table test `relay_errors_fall_into_the_sync_error_classes` add one row per variant in the table's own shape: `(E::VoucherNotFound, "Refused(VoucherNotFound)", false, "validation.syncVoucherNotFound")` and likewise for the other four with their keys.

- [ ] **Step 7: The fake plays Moony cloud.** In `relay/fake.rs`:

1. `Route` gains `RedeemVoucher` and `DeleteAccount` (at the end of the enum).
2. `FakeState` gains (with `Default` values `false`, empty maps):

```rust
    /// Plays Moony cloud (`set_hosted`): accounts carry a `billing`, vouchers can be redeemed.
    hosted: bool,
    /// Each account's access as Moony cloud reports it (`billing`); absent = no access yet.
    billing: HashMap<String, AccountBilling>,
    /// Vouchers by code (upper case): the plan and the days of access each gives.
    vouchers: HashMap<String, (SyncAccessPlan, i64)>,
    /// Which account redeemed each voucher (one use each).
    redeemed: HashMap<String, String>,
    /// People may delete their own account (`set_self_delete`); else `ManagedByOperator`.
    self_delete: bool,
```

3. Helpers on `FakeState`:

```rust
    /// Access that never was: Moony cloud's answer for a new account.
    fn no_access() -> AccountBilling {
        AccountBilling {
            source: SyncAccessSource::None,
            plan: None,
            state: SyncAccessState::None,
            ends_at: None,
            deletes_at: None,
        }
    }

    fn set_paid_until_of(&mut self, account: &str, paid_until: i64) {
        if let Some(stored) = self.accounts.get_mut(account) {
            stored.paid_until = paid_until;
        }
    }

    /// `GET /v1/accounts/me` as the server answers it now.
    fn account_status_of(&self, account: &str) -> RelayResult<AccountStatus> {
        let stored = self.accounts.get(account).ok_or(RelayError::AccountNotFound)?;
        Ok(AccountStatus {
            paid_until: (stored.paid_until != 0).then_some(stored.paid_until),
            active: stored.paid_until > now(),
            vaults: stored.vaults.len() as u32,
            usage: self.reports_usage().then(|| self.account_usage(account)),
            billing: self
                .hosted
                .then(|| self.billing.get(account).copied().unwrap_or_else(Self::no_access)),
        })
    }
```

`account_status` then becomes `check_account(account)?; let mut state = self.lock(); state.enter(Route::AccountStatus)?; state.account_status_of(account)`.

4. `create_account`: when `state.hosted`, the new account is made with `paid_until: now()` (no access: the server refuses a profile on it, as Moony cloud's sync server does) instead of `Account::default()`.

5. Public knobs on `FakeRelay`:

```rust
    /// Plays Moony cloud: `server_info` answers `mode: cloud` with `usage`, accounts carry a
    /// `billing`, new accounts have no access, vouchers can be redeemed, people may delete their own
    /// account.
    pub fn set_hosted(&self) {
        let mut state = self.lock();
        state.hosted = true;
        state.self_delete = true;
        state.server_info = Some(ServerInfo {
            version: "1.1.0".into(),
            protocol: 3,
            mode: ServerMode::Cloud,
            blobs: true,
            kit: true,
            usage: true,
        });
    }

    /// A voucher of `plan` giving `days` days of access, one use.
    pub fn add_voucher(&self, code: &str, plan: SyncAccessPlan, days: i64) {
        self.lock().vouchers.insert(code.to_ascii_uppercase(), (plan, days));
    }

    /// An account the operator gave away: access with `plan` until `ends_at` (`None`: no end).
    pub fn add_given_account(&self, plan: SyncAccessPlan, ends_at: Option<i64>) -> String {
        let account = self.add_person();
        let mut state = self.lock();
        state.set_paid_until_of(&account, ends_at.unwrap_or(PERSON_PAID_UNTIL));
        state.billing.insert(
            account.clone(),
            AccountBilling {
                source: SyncAccessSource::Gift,
                plan: Some(plan),
                state: SyncAccessState::Active,
                ends_at,
                deletes_at: None,
            },
        );
        account
    }

    /// The access of `account` ended at `at`: writes are refused, `deletesAt` is 90 days later.
    pub fn end_access(&self, account: &str, at: i64) {
        let mut state = self.lock();
        state.set_paid_until_of(account, at);
        let plan = state.billing.get(account).and_then(|b| b.plan);
        state.billing.insert(
            account.to_string(),
            AccountBilling {
                source: SyncAccessSource::Gift,
                plan,
                state: SyncAccessState::Ended,
                ends_at: Some(at),
                deletes_at: Some(at + 90 * 86_400),
            },
        );
    }

    /// The account pays: a voucher answers `AlreadySubscribed`.
    pub fn set_paid_subscription(&self, account: &str) {
        let mut state = self.lock();
        state.set_paid_until_of(account, now() + PAID_FOR_SECONDS);
        state.billing.insert(
            account.to_string(),
            AccountBilling {
                source: SyncAccessSource::Paid,
                plan: Some(SyncAccessPlan::Basic),
                state: SyncAccessState::Active,
                ends_at: Some(now() + PAID_FOR_SECONDS),
                deletes_at: None,
            },
        );
    }

    pub fn set_self_delete(&self, allowed: bool) {
        self.lock().self_delete = allowed;
    }

    pub fn billing_of(&self, account: &str) -> Option<AccountBilling> {
        self.lock().billing.get(account).copied()
    }

    pub fn has_account(&self, account: &str) -> bool {
        self.lock().accounts.contains_key(account)
    }
```

(`add_person` is the existing knob that makes an own-server person; it takes the lock itself, so it is called before `self.lock()`.)

6. The two `Relay` calls:

```rust
    fn redeem_voucher(
        &self,
        account: &str,
        code: &str,
    ) -> impl Future<Output = RelayResult<AccountStatus>> + Send {
        let result = (|| {
            check_account(account)?;
            let mut state = self.lock();
            state.enter(Route::RedeemVoucher)?;
            if !state.hosted {
                return Err(RelayError::BadRequest("not_found".into()));
            }
            if !state.accounts.contains_key(account) {
                return Err(RelayError::AccountNotFound);
            }
            let code = code.trim().to_ascii_uppercase();
            let (plan, days) = *state.vouchers.get(&code).ok_or(RelayError::VoucherNotFound)?;
            match state.redeemed.get(&code) {
                // The same account again: a success that changes nothing.
                Some(by) if by == account => return state.account_status_of(account),
                Some(_) => return Err(RelayError::VoucherSpent),
                None => {}
            }
            let running = state
                .billing
                .get(account)
                .copied()
                .filter(|b| b.state == SyncAccessState::Active);
            if running.is_some_and(|b| b.source == SyncAccessSource::Paid) {
                return Err(RelayError::AlreadySubscribed);
            }
            // A running gift is extended from its end and keeps the larger plan.
            let ends_at = match running {
                Some(b) if b.ends_at.is_none() => None,
                Some(b) => Some(b.ends_at.unwrap_or_else(now).max(now()) + days * 86_400),
                None => Some(now() + days * 86_400),
            };
            let plan = match running.and_then(|b| b.plan) {
                Some(SyncAccessPlan::Plus) => SyncAccessPlan::Plus,
                _ => plan,
            };
            state.redeemed.insert(code, account.to_string());
            state.billing.insert(
                account.to_string(),
                AccountBilling {
                    source: SyncAccessSource::Gift,
                    plan: Some(plan),
                    state: SyncAccessState::Active,
                    ends_at,
                    deletes_at: None,
                },
            );
            state.set_paid_until_of(account, ends_at.unwrap_or(PERSON_PAID_UNTIL));
            state.account_status_of(account)
        })();
        async move { result }
    }

    fn delete_account(
        &self,
        account: &str,
        vault: &VaultAuth,
    ) -> impl Future<Output = RelayResult<()>> + Send {
        let result = (|| {
            check_account(account)?;
            let mut state = self.lock();
            state.enter(Route::DeleteAccount)?;
            if !state.self_delete {
                return Err(RelayError::ManagedByOperator);
            }
            let vaults = state
                .accounts
                .get(account)
                .ok_or(RelayError::AccountNotFound)?
                .vaults
                .clone();
            let owns = vaults.iter().any(|id| {
                *id == vault.vault_id
                    && state.vaults.get(id).is_some_and(|v| v.token == *vault.token)
            });
            if !owns {
                return Err(RelayError::Unauthorized);
            }
            if vaults.len() > 1 {
                return Err(RelayError::OtherProfilesExist);
            }
            for id in &vaults {
                state.vaults.remove(id);
            }
            state.accounts.remove(account);
            state.billing.remove(account);
            Ok(())
        })();
        async move { result }
    }
```

7. Create `relay/fake/hosted_tests.rs` (register it in `fake.rs` next to its existing `mod tests;` as `#[cfg(test)] mod hosted_tests;`):

```rust
//! The fake as Moony cloud (cloud flows part 1): what the app's hosted service relies on.

use super::*;
use crate::models::sync::{SyncAccessPlan, SyncAccessSource, SyncAccessState};
use crate::services::sync::keys::VaultAuth;
use zeroize::Zeroizing;

const VAULT: &str = "AAECAwQFBgcICQoLDA0ODw";
const TOKEN: &str = "dG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9";

fn auth() -> VaultAuth {
    VaultAuth { vault_id: VAULT.into(), token: Zeroizing::new(TOKEN.into()) }
}

#[tokio::test]
async fn a_new_account_has_no_access_until_a_voucher() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.create_account().await.expect("account");
    let status = fake.account_status(&account).await.expect("status");
    assert!(!status.active);
    assert_eq!(status.billing.map(|b| b.state), Some(SyncAccessState::None));
    assert_eq!(
        fake.create_vault(&account, &auth()).await,
        Err(RelayError::PaymentRequired)
    );

    fake.add_voucher("MOONY-AB23-CD45", SyncAccessPlan::Basic, 30);
    let after = fake.redeem_voucher(&account, " moony-ab23-cd45 ").await.expect("redeemed");
    assert!(after.active);
    let billing = after.billing.expect("billing");
    assert_eq!(billing.source, SyncAccessSource::Gift);
    assert_eq!(billing.plan, Some(SyncAccessPlan::Basic));
    assert!(billing.ends_at.is_some());
    assert!(fake.create_vault(&account, &auth()).await.expect("vault"));
}

#[tokio::test]
async fn a_voucher_is_spent_by_its_first_account_and_repeats_for_it() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    fake.add_voucher("MOONY-AB23-CD45", SyncAccessPlan::Plus, 30);
    let first = fake.create_account().await.expect("account");
    let second = fake.create_account().await.expect("account");
    let once = fake.redeem_voucher(&first, "MOONY-AB23-CD45").await.expect("first");
    let again = fake.redeem_voucher(&first, "MOONY-AB23-CD45").await.expect("repeat");
    assert_eq!(once.billing, again.billing);
    assert_eq!(
        fake.redeem_voucher(&second, "MOONY-AB23-CD45").await,
        Err(RelayError::VoucherSpent)
    );
    assert_eq!(
        fake.redeem_voucher(&second, "MOONY-ZZZZ-ZZZZ").await,
        Err(RelayError::VoucherNotFound)
    );
    fake.set_paid_subscription(&second);
    fake.add_voucher("MOONY-EF67-GH89", SyncAccessPlan::Basic, 30);
    assert_eq!(
        fake.redeem_voucher(&second, "MOONY-EF67-GH89").await,
        Err(RelayError::AlreadySubscribed)
    );
}

#[tokio::test]
async fn a_voucher_extends_running_access_and_keeps_the_larger_plan() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let end = now() + 10 * 86_400;
    let account = fake.add_given_account(SyncAccessPlan::Plus, Some(end));
    fake.add_voucher("MOONY-AB23-CD45", SyncAccessPlan::Basic, 30);
    let billing = fake
        .redeem_voucher(&account, "MOONY-AB23-CD45")
        .await
        .expect("redeemed")
        .billing
        .expect("billing");
    assert_eq!(billing.plan, Some(SyncAccessPlan::Plus));
    assert_eq!(billing.ends_at, Some(end + 30 * 86_400));
}

#[tokio::test]
async fn deleting_ones_own_account_needs_the_current_token_and_one_profile() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    assert!(fake.create_vault(&account, &auth()).await.expect("vault"));
    let stranger = VaultAuth { vault_id: VAULT.into(), token: Zeroizing::new("x".repeat(43)) };
    assert_eq!(fake.delete_account(&account, &stranger).await, Err(RelayError::Unauthorized));
    fake.set_self_delete(false);
    assert_eq!(fake.delete_account(&account, &auth()).await, Err(RelayError::ManagedByOperator));
    fake.set_self_delete(true);
    fake.delete_account(&account, &auth()).await.expect("deleted");
    assert!(!fake.has_account(&account));
    assert_eq!(fake.account_status(&account).await, Err(RelayError::AccountNotFound));
}
```

- [ ] **Step 8: Run to see them pass**

Run: `cd src-tauri && cargo test --lib services::sync::relay && cargo test --lib services::sync::error`
Expected: PASS (the old `relay` tests too: an own server's answer has `billing: None`).

- [ ] **Step 9: Commit**

```bash
git add src-tauri/src/models/sync.rs src-tauri/src/services/sync/relay src-tauri/src/services/sync/error.rs
git commit -m "feat(sync): the relay reads Moony cloud's access, redeems vouchers and deletes an account"
```

---

### Task 3: A Moony cloud connection code, and turning sync off keeps the account

**Files:**
- Modify: `src-tauri/src/services/sync/server.rs` (`check_server`, shared helpers)
- Modify: `src-tauri/src/models/sync.rs` (`SyncServerCheck.hosted`)
- Create: `src-tauri/src/services/sync/hosted.rs` (first part); modify `src-tauri/src/services/sync/mod.rs` (`pub mod hosted;` after `pub mod held_blobs;`)
- Modify: `src-tauri/src/services/sync/setup.rs` (`connect_own_server`, `turn_off_keeping_binding_file`, `on_db_mut` → `pub(super)`)
- Modify: `src-tauri/src/commands/sync.rs` (`sync_check_server` calls `check_server`)
- Create: `src-tauri/src/services/sync/engine/tests/hosted.rs`; modify `engine/tests/mod.rs` (`mod hosted;`), `engine/tests/server.rs` (the `SyncServerCheck` literal gains `hosted: false`)

**Interfaces:**
- Consumes (Task 1): `is_hosted_address(&str) -> bool`. (Task 2): `AccountStatus.billing`, `AccountBilling`, `SyncAccessState`, `FakeRelay::{set_hosted, add_given_account, end_access}`.
- Produces:
  - `SyncServerCheck { address, host, version, insecure, hosted: bool /* "hosted" */ }`
  - `pub async fn server::check_server<R: Relay>(relay: &R, address: &str) -> SyncResult<SyncServerCheck>`
  - `hosted::KEPT_ACCOUNT_KEY: &str = "sync.hosted_account"`
  - `pub fn hosted::remember_account(conn: &Connection) -> Result<()>`, `pub fn hosted::kept_account(conn: &Connection) -> Result<Option<String>>`, `pub fn hosted::forget_account(conn: &Connection) -> Result<()>`
  - `pub struct hosted::KnownAccount { pub account: String, pub connected: bool }`; `pub fn hosted::known_account(conn: &Connection) -> Result<Option<KnownAccount>>`
  - `pub fn hosted::inactive_key(billing: Option<&AccountBilling>) -> &'static str` and the keys `hosted::NO_ACCESS = "validation.syncHostedNoAccess"`, `hosted::ACCESS_ENDED = "validation.syncHostedAccessEnded"`, `hosted::NOT_READY = "validation.syncHostedNotReady"`
  - `setup::connect_own_server` (same signature) accepts a Moony cloud code.

The rules (design §1 A, §4): a code is checked with `check_server`: `mode: "cloud"` passes only at the Moony cloud address and `mode: "self_hosted"` only elsewhere; anything else is `validation.syncServerNotOwn` before any account call. A Moony cloud account that may not write is refused with its reason (`inactive_key`: never had access, ended, or given but not yet in force). Turning sync off (also cancelling a setup) keeps a Moony cloud account's number in the Local `app_config` key `sync.hosted_account`; an own server's account is never kept. `state::disable` does not delete that key.

- [ ] **Step 1: The model.** In `models/sync.rs`, `SyncServerCheck` gains after `insecure`:

```rust
    /// The server is Moony cloud (cloud flows part 1): setup names it so instead of its version.
    #[serde(rename = "hosted")]
    pub hosted: bool,
```

and in `engine/tests/server.rs` the literal in `an_own_server_passes_the_check` gains `hosted: false,`.

- [ ] **Step 2: Write the failing tests.** Create `engine/tests/hosted.rs` and add `mod hosted;` to `engine/tests/mod.rs`:

```rust
//! Moony cloud (cloud flows part 1, design §1 A–D) against a `FakeRelay` that plays it: a
//! connection code is checked and adopted, an account without access is refused with its reason,
//! turning sync off keeps the account; vouchers, the access answer and deleting the account
//! (Task 4).

use super::join::validation_key;
use super::setup::{enabled, fresh, printed_kit};
use super::*;
use crate::models::sync::SyncAccessPlan;
use crate::services::sync::keys;
use crate::services::sync::relay::{Relay, RelayError};
use crate::services::sync::connection_code::{encode_connection_code, parse_connection_code, ConnectionCode};
use crate::services::sync::error::SyncResult;
use crate::services::sync::hosted::{self, known_account, kept_account, KnownAccount};
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::http::DEFAULT_RELAY_URL;
use crate::services::sync::server::check_server;
use crate::services::sync::setup::{connect_own_server, finish_setup, turn_off_between_rounds};

const OWN: &str = "https://relay.example.org";

fn code_at(server: &str, account: &str) -> ConnectionCode {
    parse_connection_code(&encode_connection_code(server, account)).expect("code")
}

/// The `validation.*` key of a refusal made on this device.
fn key_of<T: std::fmt::Debug>(result: SyncResult<T>) -> String {
    let error = result.expect_err("refused");
    validation_key(&error)
        .unwrap_or_else(|| panic!("not a local validation error: {error:?}"))
        .to_string()
}

pub(super) async fn finish(relay: &FakeRelay, device: &TestConn, dir: &std::path::Path) {
    let kit = printed_kit(&device.lock());
    finish_setup(relay, device, "Laptop", &kit, dir, &super::join::XorNative, NOW)
        .await
        .expect("finish");
}

#[tokio::test]
async fn moony_cloud_passes_the_check_only_at_its_address() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let check = check_server(&fake, DEFAULT_RELAY_URL).await.expect("hosted");
    assert!(check.hosted);
    assert_eq!(check.address, DEFAULT_RELAY_URL);
    assert_eq!(
        validation_key(&check_server(&fake, OWN).await.expect_err("not here")),
        Some("validation.syncServerNotOwn")
    );

    let own = FakeRelay::new();
    assert!(!check_server(&own, OWN).await.expect("own").hosted);
    assert_eq!(
        validation_key(&check_server(&own, DEFAULT_RELAY_URL).await.expect_err("not here")),
        Some("validation.syncServerNotOwn")
    );
}

#[tokio::test]
async fn a_moony_cloud_code_adopts_its_account() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(SyncAccessPlan::Plus, None);

    let adopted = connect_own_server(&fake, &device, &code_at(DEFAULT_RELAY_URL, &account))
        .await
        .expect("connect");
    assert_eq!(adopted.account_number, account);
    assert!(adopted.active);
    assert_eq!(fake.calls(), [Route::ServerInfo, Route::AccountStatus]);
    assert_eq!(
        keys::account(&device.lock()).expect("account"),
        Some((DEFAULT_RELAY_URL.to_string(), account.clone()))
    );
    finish(&fake, &device, dir.path()).await;
    let status = crate::services::sync::engine::status::status_at(
        &device.lock(),
        &crate::services::sync::engine::status::Runtime::default(),
        NOW,
    )
    .expect("status");
    assert!(!status.own_server);
}

#[tokio::test]
async fn a_moony_cloud_account_that_may_not_write_is_refused_with_its_reason() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    let never = fake.create_account().await.expect("account");
    assert_eq!(
        key_of(connect_own_server(&fake, &device, &code_at(DEFAULT_RELAY_URL, &never)).await),
        hosted::NO_ACCESS
    );
    let ended = fake.add_given_account(SyncAccessPlan::Basic, None);
    fake.end_access(&ended, NOW - 60);
    assert_eq!(
        key_of(connect_own_server(&fake, &device, &code_at(DEFAULT_RELAY_URL, &ended)).await),
        hosted::ACCESS_ENDED
    );
    assert_eq!(keys::account(&device.lock()).expect("account"), None);
}

#[tokio::test]
async fn turning_sync_off_keeps_a_moony_cloud_account_and_never_an_own_one() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    connect_own_server(&fake, &device, &code_at(DEFAULT_RELAY_URL, &account))
        .await
        .expect("connect");
    finish(&fake, &device, dir.path()).await;
    assert_eq!(
        known_account(&device.lock()).expect("known"),
        Some(KnownAccount { account: account.clone(), connected: true })
    );

    turn_off_between_rounds(&device, dir.path()).await.expect("off");
    assert_eq!(kept_account(&device.lock()).expect("kept"), Some(account.clone()));
    assert_eq!(
        known_account(&device.lock()).expect("known"),
        Some(KnownAccount { account, connected: false })
    );

    let own = FakeRelay::new();
    let other = fresh();
    let person = own.add_person();
    connect_own_server(&own, &other, &code_at(OWN, &person)).await.expect("own");
    finish(&own, &other, dir.path()).await;
    turn_off_between_rounds(&other, dir.path()).await.expect("off");
    assert_eq!(kept_account(&other.lock()).expect("kept"), None);
    assert_eq!(known_account(&other.lock()).expect("known"), None);
}

#[test]
fn the_kept_account_never_syncs() {
    assert!(!crate::services::sync::registry::APP_CONFIG_SYNCED_KEYS
        .contains(&hosted::KEPT_ACCOUNT_KEY));
}
```

(`enabled`, `fresh` and `printed_kit` are `pub(super)` in `engine/tests/setup.rs`; `XorNative` is `pub(super)` in `engine/tests/join.rs`, as `setup.rs` uses it. `enabled` and `RelayError` are first used in Task 4; if clippy flags them as unused in this task, add them to the imports in Task 4 instead.)

- [ ] **Step 3: Run to see them fail**

Run: `cd src-tauri && cargo test --lib services::sync::engine::tests::hosted`
Expected: compile errors (`check_server`, `hosted` missing).

- [ ] **Step 4: `check_server`.** In `server.rs`, replace the body of `check_own_server` and add `check_server`, sharing two helpers:

```rust
/// Asks `relay` (the server at `address`) what it is, for a change of address: only an own Moony
/// sync server passes. `RateLimited` stays itself; any other failure reads as "no sync server
/// here"; an old protocol asks for an update; Moony cloud or an unknown mode is not an own server.
pub async fn check_own_server<R: Relay>(relay: &R, address: &str) -> SyncResult<SyncServerCheck> {
    let address = normalize_base_url(address)?;
    let info = asked(relay).await?;
    if info.mode != ServerMode::SelfHosted {
        return Err(refusal("validation.syncServerNotOwn"));
    }
    checked(address, info.version, false)
}

/// Asks `relay` (the server at `address`) what it is, for a connection code (cloud flows part 1,
/// design §4): an own Moony sync server anywhere but at the Moony cloud address, or Moony cloud
/// exactly there (`is_hosted_address`). A `mode` that disagrees with the address, or one this app
/// does not know, is `validation.syncServerNotOwn`, before any account call.
pub async fn check_server<R: Relay>(relay: &R, address: &str) -> SyncResult<SyncServerCheck> {
    let address = normalize_base_url(address)?;
    let info = asked(relay).await?;
    let hosted = match info.mode {
        ServerMode::Cloud if is_hosted_address(&address) => true,
        ServerMode::SelfHosted if !is_hosted_address(&address) => false,
        _ => return Err(refusal("validation.syncServerNotOwn")),
    };
    checked(address, info.version, hosted)
}

/// `GET /v1/server`, read as the setup needs it.
async fn asked<R: Relay>(relay: &R) -> SyncResult<ServerInfo> {
    let info = match relay.server_info().await {
        Ok(info) => info,
        Err(RelayError::RateLimited) => return Err(SyncError::RateLimited),
        Err(_) => return Err(refusal("validation.syncServerNotFound")),
    };
    if info.protocol < MIN_PROTOCOL {
        return Err(refusal("validation.syncServerNeedsUpdate"));
    }
    Ok(info)
}

fn checked(address: String, version: String, hosted: bool) -> SyncResult<SyncServerCheck> {
    let host = display_host(&address).ok_or_else(|| refusal("validation.syncRelayUrlInvalid"))?;
    Ok(SyncServerCheck {
        host,
        insecure: is_insecure_address(&address),
        address,
        version,
        hosted,
    })
}
```

Imports: add `is_hosted_address` to the `relay::http` import and `ServerInfo` to the `relay` import. Update the module doc's first sentence to "…Only a Moony sync server of the person's own, or Moony cloud at its own address (`check_server`), speaking a protocol this app knows, passes…". In `commands/sync.rs`, `sync_check_server` calls `server::check_server(&relay, &address)` and its doc says "(`server::check_server`: an own server or Moony cloud)".

- [ ] **Step 5: The kept account.** Create `services/sync/hosted.rs`:

```rust
//! Moony cloud in the app (cloud flows part 1, `docs/specs/2026-12-11-cloud-flows-part-1-design.md`):
//! the account a profile keeps after sync goes off, the refusals of an account that may not write,
//! vouchers, the access answer and deleting the account (Task 4). Moony cloud is the stored address
//! `relay::http::is_hosted_address` names; nothing here asks the server what it is.

use rusqlite::{Connection, OptionalExtension};

use super::keys;
use super::relay::http::is_hosted_address;
use super::relay::AccountBilling;
use crate::error::Result;
use crate::models::sync::SyncAccessState;

/// The Moony cloud account number kept after sync went off on this device (design §1 D). A Local
/// `app_config` key, never synced (not in `registry::APP_CONFIG_SYNCED_KEYS`): the next setup on
/// this device offers to continue with it. `state::disable` leaves it; deleting the account forgets
/// it.
pub const KEPT_ACCOUNT_KEY: &str = "sync.hosted_account";

/// The account never had access (a new account, or one whose voucher was refused).
pub const NO_ACCESS: &str = "validation.syncHostedNoAccess";
/// The account's access ended (its server copy stays readable until the deletion date).
pub const ACCESS_ENDED: &str = "validation.syncHostedAccessEnded";
/// Access was given but the sync server does not apply it yet (the hosted service writes it there
/// within a minute).
pub const NOT_READY: &str = "validation.syncHostedNotReady";

/// The Moony cloud account this profile knows: the one stored for sync (`connected`: on or being
/// set up), else the one kept after sync went off.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnownAccount {
    pub account: String,
    pub connected: bool,
}

/// Before sync goes off (`setup::turn_off_keeping_binding_file`): a Moony cloud account stored for
/// this profile is kept; an own server's account is not.
pub fn remember_account(conn: &Connection) -> Result<()> {
    let Some((url, account)) = keys::account(conn)? else {
        return Ok(());
    };
    if !is_hosted_address(&url) {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![KEPT_ACCOUNT_KEY, account],
    )?;
    Ok(())
}

/// The kept account number; a value that is not 16 digits reads as none.
pub fn kept_account(conn: &Connection) -> Result<Option<String>> {
    let value = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [KEPT_ACCOUNT_KEY],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    Ok(value.filter(|v| v.len() == 16 && v.bytes().all(|b| b.is_ascii_digit())))
}

pub fn forget_account(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM app_config WHERE key = ?1", [KEPT_ACCOUNT_KEY])?;
    Ok(())
}

/// The stored account when it is Moony cloud's (`connected`); none when the profile uses an own
/// server; else the kept one.
pub fn known_account(conn: &Connection) -> Result<Option<KnownAccount>> {
    match keys::account(conn)? {
        Some((url, account)) if is_hosted_address(&url) => Ok(Some(KnownAccount {
            account,
            connected: true,
        })),
        Some(_) => Ok(None),
        None => Ok(kept_account(conn)?.map(|account| KnownAccount {
            account,
            connected: false,
        })),
    }
}

/// Why a Moony cloud account may not write, by its `billing`.
pub fn inactive_key(billing: Option<&AccountBilling>) -> &'static str {
    match billing.map(|b| b.state) {
        Some(SyncAccessState::None) => NO_ACCESS,
        Some(SyncAccessState::Ended) => ACCESS_ENDED,
        _ => NOT_READY,
    }
}
```

- [ ] **Step 6: Connect and keep.** In `setup.rs`:

1. Import `use super::hosted;` and `use super::server::{check_own_server, check_server};` (keep `check_own_server` only if still used in this file; it is not after this change, so import only `check_server`).
2. Replace the body of `connect_own_server` from `check_own_server(relay, &code.server_url).await?;` to the end with:

```rust
    let check = check_server(relay, &code.server_url).await?;
    let status = match relay.account_status(&code.account).await {
        Ok(status) => status,
        Err(RelayError::AccountNotFound) => return Err(refused(CONNECTION_CODE_REVOKED)),
        Err(error) => return Err(error.into()),
    };
    if !status.active {
        // Moony cloud says why (no access yet, ended, not in force yet); an own server's operator
        // blocked the person.
        return Err(refused(if check.hosted {
            hosted::inactive_key(status.billing.as_ref())
        } else {
            ACCOUNT_BLOCKED
        }));
    }
    if !same {
        let (url, number) = (code.server_url.clone(), code.account.clone());
        on_db(db, move |conn| keys::save_account(conn, &url, &number)).await?;
        log::info!(
            "[SYNC] Adopted an account on {}",
            if check.hosted { "Moony cloud" } else { "an own server" }
        );
    }
    Ok(SyncAccount {
        account_number: code.account.clone(),
        active: status.active,
        paid_until: status.paid_until,
    })
```

and extend its doc: "Since cloud flows part 1 the code may also be Moony cloud's (`check_server`); an account there that may not write is refused with `hosted::inactive_key`."

3. In `turn_off_keeping_binding_file`, inside the `in_savepoint(conn, "sync_turn_off", || { … })` closure, as the first statement: `hosted::remember_account(conn)?;` with the comment `// A Moony cloud account stays known here (design §1 D): a later setup continues with it.`
4. `async fn on_db_mut` becomes `pub(super) async fn on_db_mut` (Task 4 uses it).

- [ ] **Step 7: Run to see them pass**

Run: `cd src-tauri && cargo test --lib services::sync::engine::tests::hosted && cargo test --lib services::sync::engine::tests::server && cargo test --lib services::sync::engine::tests::setup && cargo test --lib services::sync::state`
Expected: PASS (the own-server setup tests unchanged: an own server's code still calls `ServerInfo` then `AccountStatus`).

- [ ] **Step 8: Commit**

```bash
git add src-tauri/src/services/sync src-tauri/src/models/sync.rs src-tauri/src/commands/sync.rs
git commit -m "feat(sync): accept a Moony cloud connection code and keep its account when sync goes off"
```

---

### Task 4: Vouchers, the access answer and deleting the account (service)

**Files:**
- Modify: `src-tauri/src/services/sync/hosted.rs` (second part)
- Modify: `src-tauri/src/models/sync.rs` (`SyncHostedAccess`, `InsertVoucher`)
- Modify: `src-tauri/src/services/sync/engine/tests/hosted.rs` (more tests)

**Interfaces:**
- Consumes (Task 2): `Relay::{create_account, account_status, redeem_voucher, delete_account}`, `AccountStatus.{active, paid_until, usage, billing}`, `FakeRelay::{set_hosted, add_voucher, add_given_account, end_access, set_self_delete, has_account}`. (Task 3): `known_account`, `KnownAccount`, `forget_account`, `inactive_key`, `NO_ACCESS`, `setup::on_db`, `setup::on_db_mut`, `setup::turn_off`.
- Produces:
  - `models::sync::SyncHostedAccess { connected: bool, source: SyncAccessSource, plan: Option<SyncAccessPlan>, state: SyncAccessState, ends_at: Option<i64> /* endsAt */, deletes_at: Option<i64> /* deletesAt */, quota_bytes: Option<u64> /* quotaBytes */ }` (`specta::Type`)
  - `models::sync::InsertVoucher { pub code: String }` with `pub fn validate(&self) -> Result<()>` (`validation.syncVoucherInvalid`) and `pub fn trimmed(&self) -> &str`; `MAX_VOUCHER_CHARS: usize = 64`
  - `pub fn hosted::access_of(status: &AccountStatus, connected: bool) -> Option<SyncHostedAccess>`
  - `pub async fn hosted::hosted_access<R: Relay, D: ConnAccess>(relay: &R, db: &D) -> SyncResult<Option<SyncHostedAccess>>`
  - `pub async fn hosted::hosted_setup<R: Relay, D: ConnAccess>(relay: &R, db: &D, hosted_base: &str, voucher: Option<&str>) -> SyncResult<SyncAccount>`
  - `pub async fn hosted::redeem<R: Relay, D: ConnAccess>(relay: &R, db: &D, code: &str) -> SyncResult<SyncHostedAccess>`
  - `pub async fn hosted::delete_account<R: Relay, D: ConnAccess>(relay: &R, db: &D, data_dir: &Path) -> SyncResult<()>`
  - Keys `hosted::ACCOUNT_GONE = "validation.syncHostedAccountGone"`, `hosted::VOUCHER_TOO_MANY = "validation.syncVoucherTooManyTries"`

The rules (design §1 C, D, §3): setup without a code takes the account the profile knows (stored or kept); with a voucher and no known account it creates one (`POST /v1/accounts`) and stores it **before** redeeming, so a mistyped code is tried again on the same account (the server limits new accounts per client). An account the server no longer knows is forgotten here (`validation.syncHostedAccountGone`), so the next try starts fresh. Redeeming needs a connected Moony cloud account. A redemption's rate limit reads as "too many tries", not "the server is busy". Deleting the account sends this profile's current token; an account the server no longer knows counts as deleted; then sync goes off and the kept account is forgotten. The access answer is the `billing` with the plan's size (`usage.quotaBytes`); a kept account the server no longer knows is forgotten and answers `None`.

- [ ] **Step 1: The models.** At the end of `models/sync.rs`:

```rust
/// What a Moony cloud account may do (`sync_hosted_access`, cloud flows part 1, design §3–4): where
/// its access comes from, the plan, whether it runs, the end (`None`: no end), the day the server
/// deletes the copy once access ended (`None` before), and the plan's size in bytes (the server's
/// `quotaBytes`). `connected`: the profile syncs (or is being set up) with this account; `false`:
/// it is the account kept after sync went off on this device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SyncHostedAccess {
    #[serde(rename = "connected")]
    pub connected: bool,
    #[serde(rename = "source")]
    pub source: SyncAccessSource,
    #[serde(rename = "plan")]
    pub plan: Option<SyncAccessPlan>,
    #[serde(rename = "state")]
    pub state: SyncAccessState,
    #[serde(rename = "endsAt")]
    pub ends_at: Option<i64>,
    #[serde(rename = "deletesAt")]
    pub deletes_at: Option<i64>,
    #[serde(rename = "quotaBytes")]
    pub quota_bytes: Option<u64>,
}

/// The most characters a voucher code may have as typed (the server's own cap).
pub const MAX_VOUCHER_CHARS: usize = 64;

/// A voucher code as typed (`sync_hosted_setup`, `sync_redeem_voucher`); not a wire type. The
/// server reads the code without regard to case, spaces or dashes and answers
/// `voucher_not_found` for anything it does not know, so only the obvious is refused here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InsertVoucher {
    pub code: String,
}

impl InsertVoucher {
    /// `validation.syncVoucherInvalid` when the trimmed code is empty, longer than
    /// `MAX_VOUCHER_CHARS`, or holds anything but ASCII letters, digits, spaces and dashes.
    pub fn validate(&self) -> crate::error::Result<()> {
        let code = self.trimmed();
        let fine = !code.is_empty()
            && code.chars().count() <= MAX_VOUCHER_CHARS
            && code
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == ' ');
        if fine {
            Ok(())
        } else {
            Err(crate::error::AppError::Validation(
                "validation.syncVoucherInvalid".into(),
            ))
        }
    }

    pub fn trimmed(&self) -> &str {
        self.code.trim()
    }
}
```

and a unit test at the end of the `models/sync.rs` tests module (create `#[cfg(test)] mod voucher_tests { … }` if the file has none):

```rust
#[cfg(test)]
mod voucher_tests {
    use super::InsertVoucher;

    #[test]
    fn a_voucher_is_refused_only_when_it_cannot_be_one() {
        for good in ["MOONY-AB23-CD45", " moony ab23 cd45 ", "MOONYAB23CD45"] {
            assert!(InsertVoucher { code: good.into() }.validate().is_ok(), "{good}");
        }
        for bad in ["", "   ", "MOONY-AB23-CD45!", &"A".repeat(65), "MOONY–AB23"] {
            assert!(InsertVoucher { code: bad.into() }.validate().is_err(), "{bad}");
        }
        assert_eq!(InsertVoucher { code: " X-1 ".into() }.trimmed(), "X-1");
    }
}
```

- [ ] **Step 2: Write the failing service tests.** Append to `engine/tests/hosted.rs`:

```rust
use crate::models::sync::{SyncAccessSource, SyncAccessState, SyncHostedAccess};
use crate::services::sync::hosted::{delete_account, hosted_access, hosted_setup, redeem};

const VOUCHER: &str = "MOONY-AB23-CD45";

#[tokio::test]
async fn a_voucher_is_a_way_in_and_a_mistyped_one_keeps_the_new_account() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    fake.add_voucher(VOUCHER, SyncAccessPlan::Basic, 30);
    let device = fresh();

    let unknown = hosted_setup(&fake, &device, DEFAULT_RELAY_URL, Some("MOONY-ZZZZ-ZZZZ"))
        .await
        .expect_err("unknown voucher");
    assert!(matches!(
        unknown.to_app_error(),
        crate::error::AppError::Validation(key) if key == "validation.syncVoucherNotFound"
    ));
    let stored = keys::account(&device.lock()).expect("account").expect("stored");
    assert_eq!(stored.0, DEFAULT_RELAY_URL);

    let account = hosted_setup(&fake, &device, DEFAULT_RELAY_URL, Some(VOUCHER))
        .await
        .expect("redeemed");
    assert_eq!(account.account_number, stored.1, "the same account, not a second one");
    assert!(account.active);
    assert_eq!(
        fake.calls()
            .iter()
            .filter(|route| **route == Route::CreateAccount)
            .count(),
        1
    );
}

#[tokio::test]
async fn without_a_voucher_setup_continues_with_the_kept_account_only() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    assert_eq!(
        key_of(hosted_setup(&fake, &device, DEFAULT_RELAY_URL, None).await),
        hosted::NO_ACCESS
    );

    let account = fake.add_given_account(SyncAccessPlan::Plus, None);
    device
        .lock()
        .execute(
            "INSERT INTO app_config (key, value) VALUES (?1, ?2)",
            rusqlite::params![hosted::KEPT_ACCOUNT_KEY, account],
        )
        .expect("kept");
    let again = hosted_setup(&fake, &device, DEFAULT_RELAY_URL, None)
        .await
        .expect("continued");
    assert_eq!(again.account_number, account);
    assert!(!fake.calls().contains(&Route::CreateAccount));

    fake.end_access(&account, NOW - 60);
    assert_eq!(
        key_of(hosted_setup(&fake, &device, DEFAULT_RELAY_URL, None).await),
        hosted::ACCESS_ENDED
    );
}

#[tokio::test]
async fn an_account_the_server_forgot_is_forgotten_here() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    device
        .lock()
        .execute(
            "INSERT INTO app_config (key, value) VALUES (?1, '4999999999999999')",
            [hosted::KEPT_ACCOUNT_KEY],
        )
        .expect("kept");
    assert_eq!(hosted_access(&fake, &device).await.expect("access"), None);
    assert_eq!(kept_account(&device.lock()).expect("kept"), None);

    device
        .lock()
        .execute(
            "INSERT INTO app_config (key, value) VALUES (?1, '4999999999999999')",
            [hosted::KEPT_ACCOUNT_KEY],
        )
        .expect("kept");
    assert_eq!(
        key_of(hosted_setup(&fake, &device, DEFAULT_RELAY_URL, None).await),
        hosted::ACCOUNT_GONE
    );
    assert_eq!(known_account(&device.lock()).expect("known"), None);
}

#[tokio::test]
async fn the_access_answer_has_the_plan_its_size_and_its_dates() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let end = NOW + 400 * 86_400;
    let account = fake.add_given_account(SyncAccessPlan::Plus, Some(end));
    fake.set_person_quota(&account, Some(5_368_709_120));
    connect_own_server(&fake, &device, &code_at(DEFAULT_RELAY_URL, &account))
        .await
        .expect("connect");
    finish(&fake, &device, dir.path()).await;

    assert_eq!(
        hosted_access(&fake, &device).await.expect("access"),
        Some(SyncHostedAccess {
            connected: true,
            source: SyncAccessSource::Gift,
            plan: Some(SyncAccessPlan::Plus),
            state: SyncAccessState::Active,
            ends_at: Some(end),
            deletes_at: None,
            quota_bytes: Some(5_368_709_120),
        })
    );

    // An own server has no access row.
    let own = FakeRelay::new();
    let other = fresh();
    let person = own.add_person();
    connect_own_server(&own, &other, &code_at(OWN, &person)).await.expect("own");
    assert_eq!(hosted_access(&own, &other).await.expect("access"), None);
}

#[tokio::test]
async fn a_voucher_extends_the_connected_account() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let end = chrono::Utc::now().timestamp() + 5 * 86_400;
    let account = fake.add_given_account(SyncAccessPlan::Basic, Some(end));
    connect_own_server(&fake, &device, &code_at(DEFAULT_RELAY_URL, &account))
        .await
        .expect("connect");
    finish(&fake, &device, dir.path()).await;
    fake.add_voucher(VOUCHER, SyncAccessPlan::Basic, 30);

    let access = redeem(&fake, &device, VOUCHER).await.expect("redeemed");
    assert_eq!(access.ends_at, Some(end + 30 * 86_400));

    fake.fail_next(Route::RedeemVoucher, RelayError::RateLimited);
    assert_eq!(
        key_of(redeem(&fake, &device, VOUCHER).await),
        hosted::VOUCHER_TOO_MANY
    );
}

#[tokio::test]
async fn deleting_the_account_turns_sync_off_and_forgets_it() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(SyncAccessPlan::Basic, None);
    connect_own_server(&fake, &device, &code_at(DEFAULT_RELAY_URL, &account))
        .await
        .expect("connect");
    finish(&fake, &device, dir.path()).await;

    fake.set_self_delete(false);
    let refused = delete_account(&fake, &device, dir.path()).await.expect_err("managed");
    assert_eq!(
        refused.to_app_error().to_string(),
        crate::error::AppError::Validation("validation.syncHostedDeleteManaged".into()).to_string()
    );
    assert!(enabled(&device.lock()), "nothing changed here");

    fake.set_self_delete(true);
    delete_account(&fake, &device, dir.path()).await.expect("deleted");
    assert!(!fake.has_account(&account));
    assert!(!enabled(&device.lock()));
    assert_eq!(known_account(&device.lock()).expect("known"), None);
}
```

(`enabled` is the engine tests' helper that reads `sync_state.enabled`, as `engine/tests/setup.rs` uses it; `set_person_quota` and `fail_next` are existing fake knobs.)

- [ ] **Step 3: Run to see them fail**

Run: `cd src-tauri && cargo test --lib services::sync::engine::tests::hosted && cargo test --lib models::sync`
Expected: compile errors (`hosted_setup`, `hosted_access`, `redeem`, `delete_account`, `SyncHostedAccess` missing).

- [ ] **Step 4: Implement.** Append to `hosted.rs` (and extend its imports):

```rust
use std::path::Path;

use super::engine::{self, ConnAccess};
use super::error::{SyncError, SyncResult, Transient};
use super::relay::http::normalize_base_url;
use super::relay::{AccountStatus, Relay, RelayError};
use super::setup::{self, on_db, on_db_mut};
use super::state;
use crate::error::AppError;
use crate::models::sync::{SyncAccount, SyncHostedAccess};

/// The account this profile knew is gone on the server: forgotten here, the next try starts anew.
pub const ACCOUNT_GONE: &str = "validation.syncHostedAccountGone";
/// The server's limit on redemptions per client was reached.
pub const VOUCHER_TOO_MANY: &str = "validation.syncVoucherTooManyTries";
const ALREADY_ENABLED: &str = "validation.syncAlreadyEnabled";
const SETUP_INCOMPLETE: &str = "validation.syncSetupIncomplete";

fn refused(key: &str) -> SyncError {
    SyncError::Local(AppError::Validation(key.into()))
}

/// A refused redemption in the person's words: the rate limit is the voucher limit (a few tries
/// an hour), not a busy server.
fn voucher_error(error: RelayError) -> SyncError {
    match error {
        RelayError::RateLimited => refused(VOUCHER_TOO_MANY),
        other => other.into(),
    }
}

/// A unix time the UI can show as a date (year 0 to 9999), as `SyncStatus` filters its own.
fn displayable(at: i64) -> bool {
    (0..=super::engine::status::MAX_DISPLAY_SECS).contains(&at)
}

/// The access row's facts from an account answer (design §3–4); `None` without a `billing`.
pub fn access_of(status: &AccountStatus, connected: bool) -> Option<SyncHostedAccess> {
    let billing = status.billing?;
    Some(SyncHostedAccess {
        connected,
        source: billing.source,
        plan: billing.plan,
        state: billing.state,
        ends_at: billing.ends_at.filter(|at| displayable(*at)),
        deletes_at: billing.deletes_at.filter(|at| displayable(*at)),
        quota_bytes: status.usage.and_then(|usage| usage.quota_bytes),
    })
}

/// What the Moony cloud account this profile knows may do (`known_account`), asked on demand
/// (design §4, ADR 0039's reasoning); `None` without one, or from a server that sends no
/// `billing`. A kept account the server no longer knows is forgotten and answers `None`. The
/// database is released before the server is asked.
pub async fn hosted_access<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
) -> SyncResult<Option<SyncHostedAccess>> {
    let Some(known) = on_db(db, known_account).await? else {
        return Ok(None);
    };
    match relay.account_status(&known.account).await {
        Ok(status) => Ok(access_of(&status, known.connected)),
        Err(RelayError::AccountNotFound) if !known.connected => {
            on_db(db, forget_account).await?;
            Ok(None)
        }
        Err(error) => Err(error.into()),
    }
}

/// Setup's way into Moony cloud without a connection code (design §1 C, D). `relay` is Moony
/// cloud, `hosted_base` its address (`relay::http::hosted_base_url`):
/// 1. sync on: `validation.syncAlreadyEnabled`;
/// 2. the account this profile knows (stored or kept), else with a voucher a new one
///    (`POST /v1/accounts`), else `NO_ACCESS`;
/// 3. the account is stored for setup (`keys::save_account`) before the voucher is tried, so a
///    mistyped code is tried again on the same account;
/// 4. the voucher is redeemed, or without one the account is asked for its status; an account the
///    server no longer knows is forgotten here (`ACCOUNT_GONE`); one that may not write is refused
///    with `inactive_key`.
pub async fn hosted_setup<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    hosted_base: &str,
    voucher: Option<&str>,
) -> SyncResult<SyncAccount> {
    let base = normalize_base_url(hosted_base)?;
    let (known, on) = on_db(db, |conn| {
        Ok((
            known_account(conn)?,
            state::load(conn)?.is_some_and(|sync| sync.enabled),
        ))
    })
    .await?;
    if on {
        return Err(refused(ALREADY_ENABLED));
    }
    let account = match (known, voucher) {
        (Some(known), _) => known.account,
        (None, Some(_)) => {
            let created = relay.create_account().await?;
            log::info!("[SYNC] Created a Moony cloud account");
            created
        }
        (None, None) => return Err(refused(NO_ACCESS)),
    };
    let number = account.clone();
    on_db(db, move |conn| keys::save_account(conn, &base, &number)).await?;
    let answer = match voucher {
        Some(code) => relay.redeem_voucher(&account, code).await.map_err(voucher_error),
        None => relay.account_status(&account).await.map_err(SyncError::from),
    };
    let status = match answer {
        Ok(status) => status,
        Err(SyncError::Refused(RelayError::AccountNotFound)) => {
            // Deleted, or removed for never having access: nothing of it stays here.
            on_db(db, |conn| {
                forget_account(conn)?;
                state::disable(conn)
            })
            .await?;
            return Err(refused(ACCOUNT_GONE));
        }
        Err(error) => return Err(error),
    };
    if !status.active {
        return Err(refused(inactive_key(status.billing.as_ref())));
    }
    Ok(SyncAccount {
        account_number: account,
        active: true,
        paid_until: status.paid_until,
    })
}

/// "Uplatnit poukaz" on the Moony cloud account this profile syncs with (design §1 C): the access
/// after it. Without a connected Moony cloud account, `validation.syncSetupIncomplete`.
pub async fn redeem<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    code: &str,
) -> SyncResult<SyncHostedAccess> {
    let known = on_db(db, known_account)
        .await?
        .filter(|known| known.connected)
        .ok_or_else(|| refused(SETUP_INCOMPLETE))?;
    let status = relay
        .redeem_voucher(&known.account, code)
        .await
        .map_err(voucher_error)?;
    log::info!("[SYNC] Redeemed a voucher on Moony cloud");
    access_of(&status, true).ok_or(SyncError::Transient(Transient::Relay))
}

/// "Smazat data v Moony cloudu" (design §1 D; the command checks the device password first):
/// under the round lock, `DELETE /v1/accounts/me` with this profile's current token deletes the
/// account, its profile and its files for every device (an account the server no longer knows
/// counts as deleted); then sync goes off here (`setup::turn_off`) and the kept account is
/// forgotten. Any other answer is returned and nothing changes here. Without a Moony cloud profile,
/// `validation.syncSetupIncomplete`.
pub async fn delete_account<R: Relay, D: ConnAccess>(
    relay: &R,
    db: &D,
    data_dir: &Path,
) -> SyncResult<()> {
    let _no_round = engine::exclusive(db).await;
    let creds = on_db(db, keys::credentials)
        .await?
        .filter(|creds| is_hosted_address(&creds.relay_url))
        .ok_or_else(|| refused(SETUP_INCOMPLETE))?;
    match relay.delete_account(&creds.account, &creds.auth()).await {
        Ok(()) | Err(RelayError::AccountNotFound) => {}
        Err(error) => return Err(error.into()),
    }
    log::info!("[SYNC] Deleted the Moony cloud account and its synced data");
    let dir = data_dir.to_path_buf();
    on_db_mut(db, move |conn| {
        setup::turn_off(conn, &dir)?;
        forget_account(conn)
    })
    .await
}
```

(`engine::status` is a public module and `MAX_DISPLAY_SECS` is `pub(crate)`.)

- [ ] **Step 5: Run to see them pass**

Run: `cd src-tauri && cargo test --lib services::sync::engine::tests::hosted && cargo test --lib models::sync::voucher_tests`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/services/sync/hosted.rs src-tauri/src/services/sync/engine/tests/hosted.rs src-tauri/src/models/sync.rs
git commit -m "feat(sync): vouchers, the access answer and deleting a Moony cloud account"
```

---

### Task 5: "Access ended" and "runs again" once per episode and device

**Files:**
- Create: `src-tauri/src/services/sync/access_notice.rs`; modify `src-tauri/src/services/sync/mod.rs` (`pub mod access_notice;` first in the list)
- Modify: `src-tauri/src/services/sync/state.rs` (`disable` forgets the mark; one test)
- Modify: `src-tauri/src/models/sync.rs` (`SyncAccessNoticeKind`, `SyncAccessNotice`)

**Interfaces:**
- Consumes: `SyncStatus { phase, problem, own_server, paid_until, last_success_at }`, `SyncProblem::Lapsed`.
- Produces:
  - `models::sync::SyncAccessNoticeKind { Ended /* "ended" */, Restored /* "restored" */ }`, `models::sync::SyncAccessNotice { kind: SyncAccessNoticeKind /* kind */ }` (`Copy`, `specta::Type`)
  - `access_notice::ACCESS_ENDED_KEY: &str = "sync.access_ended_since"`
  - `pub fn access_notice::access_ended(status: &SyncStatus, now: i64) -> bool`
  - `pub fn access_notice::access_edge(conn: &Connection, status: &SyncStatus, now: i64) -> Result<Option<SyncAccessNoticeKind>>`

The rule (design §1 B, §4). A Moony cloud profile (`!own_server`) has **ended** when the engine met `402` on a write (`problem == Lapsed`) or when the vault's end, as the last round read it (`SyncStatus.paid_until`, from `GET /v1/vaults/:id`), is past. The second half matters: a device with nothing to send only reads, reads stay allowed for 90 days, and it would never meet `402`. **Restored** needs positive evidence: the mark is set, access has not ended, the vault's end is known and in the future, and a round succeeded after the mark was set (`last_success_at > since`). After a restart `paid_until` is unknown until a round reads the vault, so a restart can tell neither edge falsely. The mark is a Local `app_config` key holding the time it was set. Sync off, being set up, or an own server: the mark goes silently.

- [ ] **Step 1: The models.** At the end of `models/sync.rs`:

```rust
/// Which edge of a Moony cloud access episode `sync_access_notice` reports (design §1 B).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SyncAccessNoticeKind {
    /// Access ended (`access_notice::access_ended`).
    #[serde(rename = "ended")]
    Ended,
    /// A round succeeded again after access had ended, and access runs.
    #[serde(rename = "restored")]
    Restored,
}

/// One system notification to show now (`sync_access_notice`): the edge. The notification says
/// no date; the sync screen does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SyncAccessNotice {
    #[serde(rename = "kind")]
    pub kind: SyncAccessNoticeKind,
}
```

- [ ] **Step 2: Write the failing tests.** Create `services/sync/access_notice.rs` with its doc and tests:

```rust
//! One system notification when Moony cloud access ends and one when sync runs again (cloud flows
//! part 1, design §1 B), once per episode and per device, as `storage_notice` does for a full
//! server. The mark is a Local `app_config` key (never synced: each device tells its person once).
//! Turning sync off forgets it (`state::disable`).

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::sync::{SyncPhase, SyncProblem, SyncStatus};

    const NOW: i64 = 1_800_000_000;
    const DAY: i64 = 86_400;

    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch("CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);")
            .expect("schema");
        conn
    }

    fn hosted(
        phase: SyncPhase,
        problem: Option<SyncProblem>,
        paid_until: Option<i64>,
        last_success_at: Option<i64>,
    ) -> SyncStatus {
        SyncStatus {
            phase,
            problem,
            paid_until,
            last_success_at,
            own_server: false,
            ..SyncStatus::default()
        }
    }

    /// A write met 402.
    fn lapsed() -> SyncStatus {
        hosted(SyncPhase::Paused, Some(SyncProblem::Lapsed), Some(NOW - DAY), Some(NOW - 2 * DAY))
    }

    fn marked(conn: &Connection) -> bool {
        conn.query_row(
            "SELECT COUNT(*) FROM app_config WHERE key = ?1",
            [ACCESS_ENDED_KEY],
            |r| r.get::<_, i64>(0),
        )
        .expect("count")
            > 0
    }

    #[test]
    fn an_ended_access_is_told_once_and_its_return_once() {
        let conn = setup_test_db();
        assert_eq!(access_edge(&conn, &lapsed(), NOW).unwrap(), Some(SyncAccessNoticeKind::Ended));
        assert!(marked(&conn));
        assert_eq!(access_edge(&conn, &lapsed(), NOW + 60).unwrap(), None);
        // A redeemed voucher: the vault's end moved and the next round succeeded.
        let back = hosted(SyncPhase::Idle, None, Some(NOW + 30 * DAY), Some(NOW + 120));
        assert_eq!(
            access_edge(&conn, &back, NOW + 121).unwrap(),
            Some(SyncAccessNoticeKind::Restored)
        );
        assert!(!marked(&conn));
        assert_eq!(access_edge(&conn, &back, NOW + 180).unwrap(), None);
    }

    #[test]
    fn a_device_that_only_reads_learns_it_from_the_vaults_end() {
        let conn = setup_test_db();
        // Nothing to send: reads are still allowed, no 402, but the vault's end is past.
        let reading = hosted(SyncPhase::Idle, None, Some(NOW - 60), Some(NOW - 30));
        assert!(access_ended(&reading, NOW));
        assert_eq!(access_edge(&conn, &reading, NOW).unwrap(), Some(SyncAccessNoticeKind::Ended));
        // Rounds keep succeeding (reads) while the end is past: no "restored".
        let later = hosted(SyncPhase::Idle, None, Some(NOW - 60), Some(NOW + 600));
        assert_eq!(access_edge(&conn, &later, NOW + 601).unwrap(), None);
    }

    #[test]
    fn a_restart_tells_neither() {
        let conn = setup_test_db();
        access_edge(&conn, &lapsed(), NOW).unwrap();
        // A new engine has read nothing yet: no problem, no vault end, even a newer success.
        for success in [Some(NOW - 2 * DAY), Some(NOW + 60)] {
            let restarted = hosted(SyncPhase::Idle, None, None, success);
            assert_eq!(access_edge(&conn, &restarted, NOW + 120).unwrap(), None);
        }
        assert!(marked(&conn));
    }

    #[test]
    fn an_own_server_or_sync_off_ends_the_episode_silently() {
        let conn = setup_test_db();
        let own = SyncStatus { own_server: true, ..lapsed() };
        assert!(!access_ended(&own, NOW));
        assert_eq!(access_edge(&conn, &own, NOW).unwrap(), None);
        assert!(!marked(&conn));
        access_edge(&conn, &lapsed(), NOW).unwrap();
        for phase in [SyncPhase::Off, SyncPhase::SettingUp] {
            assert_eq!(
                access_edge(&conn, &hosted(phase, None, None, None), NOW + 60).unwrap(),
                None
            );
            assert!(!marked(&conn), "{phase:?}");
            access_edge(&conn, &lapsed(), NOW).unwrap();
        }
    }

    #[test]
    fn the_mark_never_syncs() {
        assert!(!crate::services::sync::registry::APP_CONFIG_SYNCED_KEYS.contains(&ACCESS_ENDED_KEY));
    }
}
```

(`SyncPhase::Paused` is the phase `engine::status::phase_of` gives a `Lapsed` problem.)

In `state.rs` tests, next to `disable_forgets_the_storage_full_mark`:

```rust
    #[test]
    fn disable_forgets_the_access_ended_mark() {
        let conn = migrated();
        enable(&conn, DEVICE).unwrap();
        conn.execute(
            "INSERT INTO app_config (key, value) VALUES (?1, '1800000000')",
            [super::super::access_notice::ACCESS_ENDED_KEY],
        )
        .unwrap();
        disable(&conn).unwrap();
        assert_eq!(
            count(&conn, "SELECT COUNT(*) FROM app_config WHERE key = 'sync.access_ended_since'"),
            0
        );
    }
```

- [ ] **Step 3: Run to see them fail**

Run: `cd src-tauri && cargo test --lib services::sync::access_notice && cargo test --lib services::sync::state::tests::disable_forgets_the_access_ended_mark`
Expected: compile errors; after Step 4's first half, the `state` test FAILS with count 1.

- [ ] **Step 4: Implement** above the tests of `access_notice.rs`:

```rust
use rusqlite::{Connection, OptionalExtension};

use crate::error::Result;
use crate::models::sync::{SyncAccessNoticeKind, SyncPhase, SyncProblem, SyncStatus};

/// When this device told its person that Moony cloud access ended (unix seconds); absent outside
/// such an episode.
pub const ACCESS_ENDED_KEY: &str = "sync.access_ended_since";

/// Whether a Moony cloud profile's access has ended: a write met `402` (`Lapsed`), or the vault's
/// end as the last round read it is past. An own server: never (its operator blocks instead).
pub fn access_ended(status: &SyncStatus, now: i64) -> bool {
    !status.own_server
        && (status.problem == Some(SyncProblem::Lapsed)
            || status.paid_until.is_some_and(|until| until <= now))
}

/// The edge `status` makes, recorded at `now`:
/// - sync off, being set up, or an own server: the mark goes, silently;
/// - access ended without the mark: the mark is set, `Ended`;
/// - the mark set, access not ended, the vault's end known and ahead, and a round succeeded after
///   the mark: the mark goes, `Restored`;
/// - anything else: nothing.
pub fn access_edge(
    conn: &Connection,
    status: &SyncStatus,
    now: i64,
) -> Result<Option<SyncAccessNoticeKind>> {
    let since: Option<i64> = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [ACCESS_ENDED_KEY],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .map(|value| value.parse().unwrap_or(0));
    if matches!(status.phase, SyncPhase::Off | SyncPhase::SettingUp) || status.own_server {
        if since.is_some() {
            forget(conn)?;
        }
        return Ok(None);
    }
    let ended = access_ended(status, now);
    match since {
        None if ended => {
            conn.execute(
                "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                rusqlite::params![ACCESS_ENDED_KEY, now.to_string()],
            )?;
            Ok(Some(SyncAccessNoticeKind::Ended))
        }
        Some(since)
            if !ended
                && status.paid_until.is_some_and(|until| until > now)
                && status.last_success_at.is_some_and(|at| at > since) =>
        {
            forget(conn)?;
            Ok(Some(SyncAccessNoticeKind::Restored))
        }
        _ => Ok(None),
    }
}

fn forget(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM app_config WHERE key = ?1", [ACCESS_ENDED_KEY])?;
    Ok(())
}
```

In `state::disable`, add `super::access_notice::ACCESS_ENDED_KEY,` after `super::storage_notice::STORAGE_FULL_KEY,`.

- [ ] **Step 5: Run to see them pass**

Run: `cd src-tauri && cargo test --lib services::sync::access_notice && cargo test --lib services::sync::state`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/services/sync src-tauri/src/models/sync.rs
git commit -m "feat(sync): tell an ended Moony cloud access once per episode and device"
```

---

### Task 6: Six commands through the type contract

**Files:**
- Create: `src-tauri/src/commands/sync_hosted.rs`; modify `src-tauri/src/commands/mod.rs` (`pub mod sync_hosted;` after `pub mod sync_gaps;`)
- Modify: `src-tauri/src/commands/sync.rs` (`forgets_pairing_on_turn_off` → `pub(super)`; the flag test)
- Modify: `src-tauri/src/lib.rs` (six registrations after `commands::sync::sync_storage_notice,`)
- Modify: `src-tauri/src/bindings.rs` (register the new types after `SyncStorageNotice`)
- Modify: `shared/schema.ts`, `shared/generated-types.ts` (regenerated), `src/lib/tauri-api.ts`

**Interfaces:**
- Consumes (Tasks 1–5): `feature::hosted_offered`, `relay::http::{hosted_base_url, HttpRelay}`, `hosted::{hosted_access, hosted_setup, redeem, delete_account}`, `access_notice::access_edge`, `InsertVoucher`, `SyncHostedAccess`, `SyncAccessNotice`, `SyncServerCheck.hosted`.
- Produces — commands (all `pub async fn`, in `commands/sync_hosted.rs`):
  - `sync_hosted_offered() -> Result<bool>`
  - `sync_hosted_access(db) -> Result<Option<SyncHostedAccess>>`
  - `sync_hosted_setup(db, voucher: Option<String>) -> Result<SyncAccount>` (demo-gated; a voucher needs the flag)
  - `sync_redeem_voucher(app, db, code: String) -> Result<SyncHostedAccess>` (demo-gated; needs the flag)
  - `sync_delete_hosted_account(app, db, password: String) -> Result<()>`
  - `sync_access_notice(app, db) -> Result<Option<SyncAccessNotice>>`
- Produces — TypeScript (`shared/schema.ts`): `SyncAccessSource = 'none' | 'gift' | 'paid'`, `SyncAccessState = 'none' | 'active' | 'ended'`, `SyncAccessPlan = 'basic' | 'plus' | 'other'`, `SyncHostedAccess { connected; source; plan: SyncAccessPlan | null; state; endsAt: number | null; deletesAt: number | null; quotaBytes: number | null }`, `SyncAccessNoticeKind = 'ended' | 'restored'`, `SyncAccessNotice { kind }`, `SyncServerCheck.hosted: boolean`.
- Produces — wrappers on `deviceSyncApi` (`src/lib/tauri-api.ts`): `hostedOffered(): Promise<boolean>`, `hostedAccess(): Promise<SyncHostedAccess | null>`, `hostedSetup(voucher?: string): Promise<SyncAccount>`, `redeemVoucher(code: string): Promise<SyncHostedAccess>`, `deleteHostedAccount(password: string): Promise<void>`, `accessNotice(): Promise<SyncAccessNotice | null>`.
- Validation key `validation.syncHostedUnavailable` (the flag is off).

- [ ] **Step 1: The flag test first.** In `commands/sync.rs` tests:
  - `commands_and_their_first_statements` gains `include_str!("sync_hosted.rs"),` after `include_str!("sync_devices.rs"),` (and its doc names the file);
  - the `registered` scan gains `.or_else(|| line.strip_prefix("commands::sync_hosted::"))`;
  - `assert_eq!(found.len(), 46);` becomes `52`;
  - `DEMO_GATED` becomes `[&str; 14]` with `"sync_hosted_setup", "sync_redeem_voucher",` added after `"sync_connect_own_server",`.

Run: `cd src-tauri && cargo test --lib commands::sync::tests::every_sync_command_checks_the_flag_first`
Expected: FAIL (the file does not exist / the count is 46).

- [ ] **Step 2: The commands.** Create `commands/sync_hosted.rs`:

```rust
//! Moony cloud commands (cloud flows part 1, `docs/specs/2026-12-11-cloud-flows-part-1-design.md`).
//! Thin: the rules live in `services::sync::hosted` and `services::sync::access_notice`. Every one
//! checks the sync flag first (`every_sync_command_checks_the_flag_first` in `sync.rs`); the
//! voucher commands also need the hosted flag (`feature::hosted_offered`).

use tauri::{AppHandle, State};
use zeroize::Zeroizing;

use super::sync::{
    app_error, current_status, data_dir, forgets_pairing_on_turn_off, guarded_change,
    password_given, profile_relay, require_feature, require_feature_outside_demo, sync_on,
    verify_password, wake_engine, AppEngine,
};
use crate::db::Database;
use crate::error::{AppError, Result};
use crate::models::sync::{InsertVoucher, SyncAccessNotice, SyncAccount, SyncHostedAccess};
use crate::services::sync::relay::http::{hosted_base_url, HttpRelay};
use crate::services::sync::{access_notice, feature, hosted};

/// The hosted flag is off in this build: no voucher and no Moony cloud sign-up.
const HOSTED_UNAVAILABLE: &str = "validation.syncHostedUnavailable";

fn require_hosted_offer() -> Result<()> {
    if feature::hosted_offered() {
        Ok(())
    } else {
        Err(AppError::Validation(HOSTED_UNAVAILABLE.into()))
    }
}

/// Whether Moony cloud's sign-up is offered in this build (`feature::hosted_offered`): the Moony
/// cloud card in the desktop setup and every voucher field.
#[tauri::command]
pub async fn sync_hosted_offered() -> Result<bool> {
    require_feature()?;
    Ok(feature::hosted_offered())
}

/// What the Moony cloud account this profile knows may do (`hosted::hosted_access`): `None`
/// without one (an own server, sync off without a kept account) or from a server without
/// `billing`. Asked when a screen shows it, never in a sync round.
#[tauri::command]
pub async fn sync_hosted_access(db: State<'_, Database>) -> Result<Option<SyncHostedAccess>> {
    require_feature()?;
    let session = db.current_session()?;
    let relay = HttpRelay::new(&hosted_base_url())?;
    hosted::hosted_access(&relay, &session)
        .await
        .map_err(app_error)
}

/// Setup's way into Moony cloud without a connection code (`hosted::hosted_setup`): the account
/// this profile knows, or with a voucher a new one. A voucher needs the hosted flag.
#[tauri::command]
pub async fn sync_hosted_setup(
    db: State<'_, Database>,
    voucher: Option<String>,
) -> Result<SyncAccount> {
    require_feature_outside_demo()?;
    let voucher = voucher.map(|code| InsertVoucher { code });
    if let Some(voucher) = &voucher {
        require_hosted_offer()?;
        voucher.validate()?;
    }
    let session = db.current_session()?;
    let base = hosted_base_url();
    let relay = HttpRelay::new(&base)?;
    hosted::hosted_setup(&relay, &session, &base, voucher.as_ref().map(InsertVoucher::trimmed))
        .await
        .map_err(app_error)
}

/// "Uplatnit poukaz" on the Moony cloud account this profile syncs with (`hosted::redeem`); a
/// paused engine (access had ended) tries again at once.
#[tauri::command]
pub async fn sync_redeem_voucher(
    app: AppHandle,
    db: State<'_, Database>,
    code: String,
) -> Result<SyncHostedAccess> {
    require_feature_outside_demo()?;
    require_hosted_offer()?;
    let voucher = InsertVoucher { code };
    voucher.validate()?;
    let session = db.current_session()?;
    let relay = profile_relay(&session)?;
    let access = hosted::redeem(&relay, &session, voucher.trimmed())
        .await
        .map_err(app_error)?;
    wake_engine(&app);
    Ok(access)
}

/// Deletes the Moony cloud account and its synced data for every device, then turns sync off here
/// (`hosted::delete_account`), once the device password is checked.
#[tauri::command]
pub async fn sync_delete_hosted_account(
    app: AppHandle,
    db: State<'_, Database>,
    password: String,
) -> Result<()> {
    let password = Zeroizing::new(password);
    require_feature()?;
    password_given(&password)?;
    verify_password(&app, password).await?;
    let session = db.current_session()?;
    let relay = profile_relay(&session)?;
    let dir = data_dir(&app)?;
    super::sync::forget_kit_window();
    if forgets_pairing_on_turn_off(sync_on(&db)?) {
        super::sync_pairing::forget_pairing();
    }
    guarded_change(
        &AppEngine { app: &app, db: &db },
        hosted::delete_account(&relay, &session, &dir),
    )
    .await
}

/// Whether Moony cloud access just ended or sync runs again, once per episode on this device
/// (`access_notice::access_edge`); the shells show the system notification.
#[tauri::command]
pub async fn sync_access_notice(
    app: AppHandle,
    db: State<'_, Database>,
) -> Result<Option<SyncAccessNotice>> {
    require_feature()?;
    let status = current_status(&app, &db)?;
    let now = chrono::Utc::now().timestamp();
    let kind = db.with_conn(|conn| access_notice::access_edge(conn, &status, now))?;
    Ok(kind.map(|kind| SyncAccessNotice { kind }))
}
```

In `commands/sync.rs`, `fn forgets_pairing_on_turn_off` becomes `pub(super) fn`. (`forget_kit_window` is `pub(crate)`, the other helpers are `pub(super)` already.)

- [ ] **Step 3: Register.** In `lib.rs`, after `commands::sync::sync_storage_notice,`:

```rust
            commands::sync_hosted::sync_hosted_offered,
            commands::sync_hosted::sync_hosted_access,
            commands::sync_hosted::sync_hosted_setup,
            commands::sync_hosted::sync_redeem_voucher,
            commands::sync_hosted::sync_delete_hosted_account,
            commands::sync_hosted::sync_access_notice,
```

In `bindings.rs`, after `types.register::<crate::models::SyncStorageNotice>();`:

```rust
    types.register::<crate::models::SyncAccessSource>();
    types.register::<crate::models::SyncAccessState>();
    types.register::<crate::models::SyncAccessPlan>();
    types.register::<crate::models::SyncHostedAccess>();
    types.register::<crate::models::SyncAccessNoticeKind>();
    types.register::<crate::models::SyncAccessNotice>();
```

Run: `cd src-tauri && cargo test --lib commands::sync::tests::every_sync_command_checks_the_flag_first && cargo test generate_bindings -- --ignored`
Expected: PASS; `shared/generated-types.ts` gains the six types and `hosted: boolean` in `SyncServerCheck`.

- [ ] **Step 4: Hand-mirror** into `shared/schema.ts`, next to `SyncStorageNotice`:

```ts
/** Where a Moony cloud account's access comes from (cloud flows part 1). */
export type SyncAccessSource = 'none' | 'gift' | 'paid';
/** Whether a Moony cloud account may sync: never had access, runs, or ended. */
export type SyncAccessState = 'none' | 'active' | 'ended';
/** A Moony cloud plan as the app names it; `other` is shown without a name. */
export type SyncAccessPlan = 'basic' | 'plus' | 'other';

/** `sync_hosted_access`: what the Moony cloud account this profile knows may do. */
export interface SyncHostedAccess {
  /** The profile syncs (or is set up) with it; `false`: kept after sync went off. */
  connected: boolean;
  source: SyncAccessSource;
  plan: SyncAccessPlan | null;
  state: SyncAccessState;
  /** The end of access (unix seconds); `null`: no end. */
  endsAt: number | null;
  /** Once access ended: the day the server deletes its copy (unix seconds). */
  deletesAt: number | null;
  /** The plan's size in bytes. */
  quotaBytes: number | null;
}

export type SyncAccessNoticeKind = 'ended' | 'restored';

/** `sync_access_notice`: one system notification to show now. */
export interface SyncAccessNotice {
  kind: SyncAccessNoticeKind;
}
```

and `SyncServerCheck` gains `/** The server is Moony cloud. */ hosted: boolean;`.

- [ ] **Step 5: Wrappers** in `src/lib/tauri-api.ts`, in `deviceSyncApi` after `storageNotice` (import the new types from `@shared/schema`):

```ts
  /** Whether Moony cloud's sign-up (its setup card and the voucher fields) is offered in this build. */
  hostedOffered: () => tauriInvoke<boolean>('sync_hosted_offered'),

  /** What the Moony cloud account this profile knows may do; `null` without one. */
  hostedAccess: () => tauriInvoke<SyncHostedAccess | null>('sync_hosted_access'),

  /**
   * Setup's way into Moony cloud without a connection code: the account this profile knows, or
   * with a voucher (desktop only) a new one.
   */
  hostedSetup: (voucher?: string) =>
    tauriInvoke<SyncAccount>('sync_hosted_setup', { voucher: voucher ?? null }),

  /** Redeems a voucher on the Moony cloud account this profile syncs with (desktop only). */
  redeemVoucher: (code: string) => tauriInvoke<SyncHostedAccess>('sync_redeem_voucher', { code }),

  /** Deletes the Moony cloud account and its synced data, then turns sync off here. */
  deleteHostedAccount: (password: string) =>
    tauriInvoke<void>('sync_delete_hosted_account', { password }),

  /** The access notice to show now, once per episode on this device; usually `null`. */
  accessNotice: () => tauriInvoke<SyncAccessNotice | null>('sync_access_notice'),
```

- [ ] **Step 6: Gates**

Run: `npm run typecheck && npm run lint && cd src-tauri && cargo clippy --all-targets -- -D warnings && cargo test --lib commands::sync`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src-tauri shared src/lib/tauri-api.ts
git commit -m "feat(sync): six Moony cloud commands through the type contract"
```

---

### Task 7: The copy in ten languages

**Files:**
- Modify: `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/deviceSync.json`
- Modify: `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/common.json` (`validation`)
- Modify: `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/settings.json` (`storage`)

**Interfaces:**
- Produces the keys every later task uses. `deviceSync`: `setup.server.{hostedFound, haveVoucher, haveCode, voucherLabel, voucherHint, hostedResume, hostedKept, otherServer}`; `access.plan.{basic, plus}`, `access.{givenUntil, paidUntil, noEnd, endedOn, deletesOn, none, redeem}`, `access.endsSoon.{title, body}`, `access.ended.{title, body, bodyNoDate, toOwnServer}`, `access.deleted.{title, body}`, `access.notice.{endedTitle, endedBody, restoredTitle, restoredBody}`; `voucher.{title, description, label, confirm, successUntil, successNoEnd}`; `turnOff.hintHosted`; `hostedDelete.{button, hint, title, description, confirm, success}`; `indicator.accessEnded`; `phone.row.accessEnded`. `common`: `validation.{syncVoucherInvalid, syncVoucherNotFound, syncVoucherSpent, syncVoucherAlreadySubscribed, syncVoucherTooManyTries, syncHostedNoAccess, syncHostedAccessEnded, syncHostedNotReady, syncHostedAccountGone, syncHostedUnavailable, syncHostedDeleteManaged, syncHostedDeleteOtherProfiles}`. `settings`: `storage.hosted.more`.
- Interpolations: `{{date}}` and `{{deletes}}` are formatted dates (`useFormat().date(…, { dateStyle: 'long' })`). No counts, so no plural forms.

Merge each block into the existing objects (`setup.server`, `turnOff`, `indicator`, `phone.row`, `validation`, `storage` exist; `access`, `voucher`, `hostedDelete` are new top-level objects of `deviceSync.json`). Keep each file's key order otherwise; run `npm run format` afterwards. `src/i18n/locales.test.ts` fails if any language misses a key.

- [ ] **Step 1: English** (`en`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "Moony cloud found",
    "haveVoucher": "I have a voucher",
    "haveCode": "I have a connection code",
    "voucherLabel": "Voucher code",
    "voucherHint": "A voucher works once and gives access for the time it states.",
    "hostedResume": "Setup started with Moony cloud",
    "hostedKept": "Your Moony cloud account from before is still there. Continue to connect to it again.",
    "otherServer": "Choose another server"
  } },
  "access": {
    "plan": { "basic": "Basic", "plus": "Plus" },
    "givenUntil": "Given until {{date}}",
    "paidUntil": "Valid until {{date}}",
    "noEnd": "No end date",
    "endedOn": "Ended {{date}}",
    "deletesOn": "The server copy is deleted {{date}}",
    "none": "No access yet",
    "redeem": "Redeem a voucher…",
    "endsSoon": {
      "title": "Access to Moony cloud ends {{date}}",
      "body": "Until then everything syncs as before. Then sync stops; your data stays on your devices, and the server deletes its copy {{deletes}}."
    },
    "ended": {
      "title": "Access to Moony cloud has ended, sync is paused",
      "body": "Your data is still complete on every device; only changes no longer move between them. The server deletes its copy {{date}}.",
      "bodyNoDate": "Your data is still complete on every device; only changes no longer move between them.",
      "toOwnServer": "Move to your own server…"
    },
    "deleted": {
      "title": "The copy in Moony cloud was deleted",
      "body": "The data on this device is complete. You can turn sync off and turn it on again later."
    },
    "notice": {
      "endedTitle": "Sync has stopped",
      "endedBody": "Access to Moony cloud has ended. The data on this device stays.",
      "restoredTitle": "Sync is running again",
      "restoredBody": "Changes move between your devices again."
    }
  },
  "voucher": {
    "title": "Redeem a voucher",
    "description": "A voucher extends your access to Moony cloud, or moves it to a larger plan.",
    "label": "Voucher code",
    "confirm": "Redeem",
    "successUntil": "Voucher redeemed. Access is valid until {{date}}.",
    "successNoEnd": "Voucher redeemed. Access has no end date."
  },
  "turnOff": { "hintHosted": "Local data stays. Other devices keep syncing, and your Moony cloud account stays." },
  "hostedDelete": {
    "button": "Delete data in Moony cloud",
    "hint": "Deletes the account and the synced data on the server for all devices. The data on your devices stays.",
    "title": "Delete your data in Moony cloud?",
    "description": "This deletes your Moony cloud account and, with it, the synced data for all devices. Local data on each device stays. Sync turns off here; your other devices stop syncing.",
    "confirm": "Delete account and data",
    "success": "Data in Moony cloud deleted"
  },
  "indicator": { "accessEnded": "Access ended" },
  "phone": { "row": { "accessEnded": "Access ended" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "That voucher code is not valid. Check it and try again.",
  "syncVoucherNotFound": "There is no voucher with this code. Check the code.",
  "syncVoucherSpent": "This voucher has been used up, cancelled or has expired.",
  "syncVoucherAlreadySubscribed": "A voucher cannot be redeemed on an account with a subscription.",
  "syncVoucherTooManyTries": "Too many tries. Try again in an hour.",
  "syncHostedNoAccess": "This Moony cloud account has no access yet.",
  "syncHostedAccessEnded": "Access of this Moony cloud account has ended.",
  "syncHostedNotReady": "Access is still being set up on the server. Try again in a minute.",
  "syncHostedAccountGone": "This Moony cloud account no longer exists.",
  "syncHostedUnavailable": "Moony cloud is not available in this version of Moony.",
  "syncHostedDeleteManaged": "This server does not let you delete the account from the app.",
  "syncHostedDeleteOtherProfiles": "Another profile belongs to this account. Delete that profile's data from its devices first."
}
```

`settings.json` → `storage`: `"hosted": { "more": "Free up space, or redeem a voucher for a larger plan." }`

- [ ] **Step 2: Czech** (`cs`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "Moony cloud nalezen",
    "haveVoucher": "Mám poukaz",
    "haveCode": "Mám připojovací kód",
    "voucherLabel": "Kód poukazu",
    "voucherHint": "Poukaz platí jednou a dává přístup na dobu, kterou uvádí.",
    "hostedResume": "Nastavení začalo s Moony cloudem",
    "hostedKept": "Váš dřívější účet v Moony cloudu stále existuje. Pokračováním se k němu znovu připojíte.",
    "otherServer": "Zvolit jiný server"
  } },
  "access": {
    "plan": { "basic": "Základní", "plus": "Plus" },
    "givenUntil": "Darováno do {{date}}",
    "paidUntil": "Platí do {{date}}",
    "noEnd": "Bez data konce",
    "endedOn": "Skončilo {{date}}",
    "deletesOn": "Kopie na serveru se smaže {{date}}",
    "none": "Zatím bez přístupu",
    "redeem": "Uplatnit poukaz…",
    "endsSoon": {
      "title": "Přístup k Moony cloudu končí {{date}}",
      "body": "Do té doby se synchronizuje jako dosud. Potom se synchronizace zastaví; data zůstanou ve vašich zařízeních a server svou kopii smaže {{deletes}}."
    },
    "ended": {
      "title": "Přístup k Moony cloudu skončil, synchronizace stojí",
      "body": "Data jsou dál celá ve všech zařízeních, jen se mezi nimi nepřenášejí změny. Server svou kopii smaže {{date}}.",
      "bodyNoDate": "Data jsou dál celá ve všech zařízeních, jen se mezi nimi nepřenášejí změny.",
      "toOwnServer": "Přejít na vlastní server…"
    },
    "deleted": {
      "title": "Kopie v Moony cloudu byla smazána",
      "body": "Data v tomto zařízení jsou celá. Synchronizaci můžete vypnout a později zapnout znovu."
    },
    "notice": {
      "endedTitle": "Synchronizace se zastavila",
      "endedBody": "Přístup k Moony cloudu skončil. Data v tomto zařízení zůstávají.",
      "restoredTitle": "Synchronizace znovu běží",
      "restoredBody": "Změny se zase přenášejí mezi vašimi zařízeními."
    }
  },
  "voucher": {
    "title": "Uplatnit poukaz",
    "description": "Poukaz prodlouží přístup k Moony cloudu, případně ho převede na větší tarif.",
    "label": "Kód poukazu",
    "confirm": "Uplatnit",
    "successUntil": "Poukaz uplatněn. Přístup platí do {{date}}.",
    "successNoEnd": "Poukaz uplatněn. Přístup platí bez data konce."
  },
  "turnOff": { "hintHosted": "Místní data zůstanou. Ostatní zařízení se synchronizují dál a účet v Moony cloudu zůstává." },
  "hostedDelete": {
    "button": "Smazat data v Moony cloudu",
    "hint": "Smaže účet a synchronizovaná data na serveru pro všechna zařízení. Data v zařízeních zůstanou.",
    "title": "Smazat data v Moony cloudu?",
    "description": "Smaže se váš účet v Moony cloudu a s ním synchronizovaná data pro všechna zařízení. Místní data na každém zařízení zůstanou. Synchronizace se tu vypne a ostatní zařízení přestanou synchronizovat.",
    "confirm": "Smazat účet a data",
    "success": "Data v Moony cloudu smazána"
  },
  "indicator": { "accessEnded": "Přístup skončil" },
  "phone": { "row": { "accessEnded": "Přístup skončil" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "Kód poukazu není platný. Zkontrolujte ho a zkuste to znovu.",
  "syncVoucherNotFound": "Poukaz s tímto kódem neexistuje. Zkontrolujte kód.",
  "syncVoucherSpent": "Tento poukaz je vyčerpaný, zrušený nebo prošlý.",
  "syncVoucherAlreadySubscribed": "Na účet s předplatným se poukaz uplatnit nedá.",
  "syncVoucherTooManyTries": "Příliš mnoho pokusů. Zkuste to znovu za hodinu.",
  "syncHostedNoAccess": "Tento účet v Moony cloudu zatím nemá přístup.",
  "syncHostedAccessEnded": "Přístup tohoto účtu v Moony cloudu skončil.",
  "syncHostedNotReady": "Přístup se na serveru ještě nastavuje. Zkuste to za minutu.",
  "syncHostedAccountGone": "Tento účet v Moony cloudu už neexistuje.",
  "syncHostedUnavailable": "Moony cloud není v této verzi Moony dostupný.",
  "syncHostedDeleteManaged": "Tento server nedovoluje smazat účet z aplikace.",
  "syncHostedDeleteOtherProfiles": "K účtu patří ještě jiný profil. Nejdřív smažte data toho profilu z jeho zařízení."
}
```

`settings.json` → `storage`: `"hosted": { "more": "Uvolněte místo, nebo uplatněte poukaz na větší tarif." }`

- [ ] **Step 3: German** (`de`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "Moony cloud gefunden",
    "haveVoucher": "Ich habe einen Gutschein",
    "haveCode": "Ich habe einen Verbindungscode",
    "voucherLabel": "Gutscheincode",
    "voucherHint": "Ein Gutschein gilt einmal und gibt Zugang für die angegebene Zeit.",
    "hostedResume": "Einrichtung mit Moony cloud begonnen",
    "hostedKept": "Ihr früheres Konto bei Moony cloud besteht noch. Fahren Sie fort, um sich wieder damit zu verbinden.",
    "otherServer": "Anderen Server wählen"
  } },
  "access": {
    "plan": { "basic": "Basis", "plus": "Plus" },
    "givenUntil": "Geschenkt bis {{date}}",
    "paidUntil": "Gültig bis {{date}}",
    "noEnd": "Ohne Enddatum",
    "endedOn": "Beendet am {{date}}",
    "deletesOn": "Die Kopie auf dem Server wird am {{date}} gelöscht",
    "none": "Noch kein Zugang",
    "redeem": "Gutschein einlösen…",
    "endsSoon": {
      "title": "Der Zugang zu Moony cloud endet am {{date}}",
      "body": "Bis dahin wird wie bisher synchronisiert. Danach stoppt die Synchronisierung; Ihre Daten bleiben auf Ihren Geräten, und der Server löscht seine Kopie am {{deletes}}."
    },
    "ended": {
      "title": "Der Zugang zu Moony cloud ist beendet, die Synchronisierung ist pausiert",
      "body": "Ihre Daten sind auf allen Geräten weiterhin vollständig; nur Änderungen werden nicht mehr übertragen. Der Server löscht seine Kopie am {{date}}.",
      "bodyNoDate": "Ihre Daten sind auf allen Geräten weiterhin vollständig; nur Änderungen werden nicht mehr übertragen.",
      "toOwnServer": "Zum eigenen Server wechseln…"
    },
    "deleted": {
      "title": "Die Kopie in Moony cloud wurde gelöscht",
      "body": "Die Daten auf diesem Gerät sind vollständig. Sie können die Synchronisierung ausschalten und später wieder einschalten."
    },
    "notice": {
      "endedTitle": "Synchronisierung gestoppt",
      "endedBody": "Der Zugang zu Moony cloud ist beendet. Die Daten auf diesem Gerät bleiben.",
      "restoredTitle": "Synchronisierung läuft wieder",
      "restoredBody": "Änderungen werden wieder zwischen Ihren Geräten übertragen."
    }
  },
  "voucher": {
    "title": "Gutschein einlösen",
    "description": "Ein Gutschein verlängert Ihren Zugang zu Moony cloud oder wechselt ihn auf einen größeren Tarif.",
    "label": "Gutscheincode",
    "confirm": "Einlösen",
    "successUntil": "Gutschein eingelöst. Der Zugang gilt bis {{date}}.",
    "successNoEnd": "Gutschein eingelöst. Der Zugang gilt ohne Enddatum."
  },
  "turnOff": { "hintHosted": "Lokale Daten bleiben. Andere Geräte synchronisieren weiter, und Ihr Konto bei Moony cloud bleibt bestehen." },
  "hostedDelete": {
    "button": "Daten in Moony cloud löschen",
    "hint": "Löscht das Konto und die synchronisierten Daten auf dem Server für alle Geräte. Die Daten auf Ihren Geräten bleiben.",
    "title": "Daten in Moony cloud löschen?",
    "description": "Damit werden Ihr Konto bei Moony cloud und mit ihm die synchronisierten Daten für alle Geräte gelöscht. Lokale Daten auf jedem Gerät bleiben. Die Synchronisierung wird hier ausgeschaltet; Ihre anderen Geräte synchronisieren nicht mehr.",
    "confirm": "Konto und Daten löschen",
    "success": "Daten in Moony cloud gelöscht"
  },
  "indicator": { "accessEnded": "Zugang beendet" },
  "phone": { "row": { "accessEnded": "Zugang beendet" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "Dieser Gutscheincode ist ungültig. Prüfen Sie ihn und versuchen Sie es erneut.",
  "syncVoucherNotFound": "Einen Gutschein mit diesem Code gibt es nicht. Prüfen Sie den Code.",
  "syncVoucherSpent": "Dieser Gutschein ist aufgebraucht, storniert oder abgelaufen.",
  "syncVoucherAlreadySubscribed": "Auf ein Konto mit Abonnement lässt sich kein Gutschein einlösen.",
  "syncVoucherTooManyTries": "Zu viele Versuche. Versuchen Sie es in einer Stunde erneut.",
  "syncHostedNoAccess": "Dieses Konto bei Moony cloud hat noch keinen Zugang.",
  "syncHostedAccessEnded": "Der Zugang dieses Kontos bei Moony cloud ist beendet.",
  "syncHostedNotReady": "Der Zugang wird auf dem Server noch eingerichtet. Versuchen Sie es in einer Minute erneut.",
  "syncHostedAccountGone": "Dieses Konto bei Moony cloud gibt es nicht mehr.",
  "syncHostedUnavailable": "Moony cloud ist in dieser Version von Moony nicht verfügbar.",
  "syncHostedDeleteManaged": "Dieser Server erlaubt nicht, das Konto in der App zu löschen.",
  "syncHostedDeleteOtherProfiles": "Zu diesem Konto gehört noch ein anderes Profil. Löschen Sie zuerst dessen Daten auf seinen Geräten."
}
```

`settings.json` → `storage`: `"hosted": { "more": "Geben Sie Speicherplatz frei oder lösen Sie einen Gutschein für einen größeren Tarif ein." }`

- [ ] **Step 4: Spanish** (`es`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "Moony cloud encontrado",
    "haveVoucher": "Tengo un cupón",
    "haveCode": "Tengo un código de conexión",
    "voucherLabel": "Código del cupón",
    "voucherHint": "Un cupón sirve una vez y da acceso durante el tiempo que indica.",
    "hostedResume": "La configuración empezó con Moony cloud",
    "hostedKept": "Su cuenta anterior de Moony cloud sigue existiendo. Continúe para volver a conectarse a ella.",
    "otherServer": "Elegir otro servidor"
  } },
  "access": {
    "plan": { "basic": "Básico", "plus": "Plus" },
    "givenUntil": "Regalado hasta el {{date}}",
    "paidUntil": "Válido hasta el {{date}}",
    "noEnd": "Sin fecha de fin",
    "endedOn": "Terminó el {{date}}",
    "deletesOn": "La copia del servidor se borra el {{date}}",
    "none": "Aún sin acceso",
    "redeem": "Canjear un cupón…",
    "endsSoon": {
      "title": "El acceso a Moony cloud termina el {{date}}",
      "body": "Hasta entonces todo se sincroniza como siempre. Después la sincronización se detiene; sus datos siguen en sus dispositivos y el servidor borra su copia el {{deletes}}."
    },
    "ended": {
      "title": "El acceso a Moony cloud ha terminado y la sincronización está en pausa",
      "body": "Sus datos siguen completos en todos los dispositivos; solo los cambios ya no pasan entre ellos. El servidor borra su copia el {{date}}.",
      "bodyNoDate": "Sus datos siguen completos en todos los dispositivos; solo los cambios ya no pasan entre ellos.",
      "toOwnServer": "Pasar a un servidor propio…"
    },
    "deleted": {
      "title": "Se borró la copia en Moony cloud",
      "body": "Los datos de este dispositivo están completos. Puede desactivar la sincronización y volver a activarla más tarde."
    },
    "notice": {
      "endedTitle": "La sincronización se ha detenido",
      "endedBody": "El acceso a Moony cloud ha terminado. Los datos de este dispositivo se conservan.",
      "restoredTitle": "La sincronización vuelve a funcionar",
      "restoredBody": "Los cambios vuelven a pasar entre sus dispositivos."
    }
  },
  "voucher": {
    "title": "Canjear un cupón",
    "description": "Un cupón amplía su acceso a Moony cloud o lo pasa a un plan mayor.",
    "label": "Código del cupón",
    "confirm": "Canjear",
    "successUntil": "Cupón canjeado. El acceso es válido hasta el {{date}}.",
    "successNoEnd": "Cupón canjeado. El acceso no tiene fecha de fin."
  },
  "turnOff": { "hintHosted": "Los datos locales se conservan. Los demás dispositivos siguen sincronizando y su cuenta de Moony cloud se mantiene." },
  "hostedDelete": {
    "button": "Borrar los datos en Moony cloud",
    "hint": "Borra la cuenta y los datos sincronizados del servidor para todos los dispositivos. Los datos de sus dispositivos se conservan.",
    "title": "¿Borrar sus datos en Moony cloud?",
    "description": "Se borran su cuenta de Moony cloud y, con ella, los datos sincronizados de todos los dispositivos. Los datos locales de cada dispositivo se conservan. La sincronización se desactiva aquí; sus otros dispositivos dejan de sincronizar.",
    "confirm": "Borrar cuenta y datos",
    "success": "Datos de Moony cloud borrados"
  },
  "indicator": { "accessEnded": "Acceso terminado" },
  "phone": { "row": { "accessEnded": "Acceso terminado" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "El código del cupón no es válido. Revíselo e inténtelo de nuevo.",
  "syncVoucherNotFound": "No existe ningún cupón con este código. Revise el código.",
  "syncVoucherSpent": "Este cupón está agotado, cancelado o caducado.",
  "syncVoucherAlreadySubscribed": "No se puede canjear un cupón en una cuenta con suscripción.",
  "syncVoucherTooManyTries": "Demasiados intentos. Inténtelo de nuevo dentro de una hora.",
  "syncHostedNoAccess": "Esta cuenta de Moony cloud aún no tiene acceso.",
  "syncHostedAccessEnded": "El acceso de esta cuenta de Moony cloud ha terminado.",
  "syncHostedNotReady": "El acceso aún se está configurando en el servidor. Inténtelo de nuevo en un minuto.",
  "syncHostedAccountGone": "Esta cuenta de Moony cloud ya no existe.",
  "syncHostedUnavailable": "Moony cloud no está disponible en esta versión de Moony.",
  "syncHostedDeleteManaged": "Este servidor no permite borrar la cuenta desde la aplicación.",
  "syncHostedDeleteOtherProfiles": "Esta cuenta tiene otro perfil. Borre primero los datos de ese perfil desde sus dispositivos."
}
```

`settings.json` → `storage`: `"hosted": { "more": "Libere espacio o canjee un cupón para un plan mayor." }`

- [ ] **Step 5: Italian** (`it`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "Moony cloud trovato",
    "haveVoucher": "Ho un buono",
    "haveCode": "Ho un codice di connessione",
    "voucherLabel": "Codice del buono",
    "voucherHint": "Un buono vale una volta e dà accesso per il periodo indicato.",
    "hostedResume": "Configurazione iniziata con Moony cloud",
    "hostedKept": "Il tuo account Moony cloud precedente esiste ancora. Continua per ricollegarti.",
    "otherServer": "Scegli un altro server"
  } },
  "access": {
    "plan": { "basic": "Base", "plus": "Plus" },
    "givenUntil": "Regalato fino al {{date}}",
    "paidUntil": "Valido fino al {{date}}",
    "noEnd": "Senza data di fine",
    "endedOn": "Terminato il {{date}}",
    "deletesOn": "La copia sul server viene eliminata il {{date}}",
    "none": "Ancora senza accesso",
    "redeem": "Usa un buono…",
    "endsSoon": {
      "title": "L'accesso a Moony cloud termina il {{date}}",
      "body": "Fino ad allora tutto si sincronizza come prima. Poi la sincronizzazione si ferma; i tuoi dati restano sui tuoi dispositivi e il server elimina la sua copia il {{deletes}}."
    },
    "ended": {
      "title": "L'accesso a Moony cloud è terminato, la sincronizzazione è in pausa",
      "body": "I tuoi dati restano completi su tutti i dispositivi; solo le modifiche non passano più tra loro. Il server elimina la sua copia il {{date}}.",
      "bodyNoDate": "I tuoi dati restano completi su tutti i dispositivi; solo le modifiche non passano più tra loro.",
      "toOwnServer": "Passa a un server tuo…"
    },
    "deleted": {
      "title": "La copia in Moony cloud è stata eliminata",
      "body": "I dati su questo dispositivo sono completi. Puoi disattivare la sincronizzazione e riattivarla più tardi."
    },
    "notice": {
      "endedTitle": "La sincronizzazione si è fermata",
      "endedBody": "L'accesso a Moony cloud è terminato. I dati su questo dispositivo restano.",
      "restoredTitle": "La sincronizzazione è di nuovo attiva",
      "restoredBody": "Le modifiche passano di nuovo tra i tuoi dispositivi."
    }
  },
  "voucher": {
    "title": "Usa un buono",
    "description": "Un buono prolunga il tuo accesso a Moony cloud o lo porta a un piano più grande.",
    "label": "Codice del buono",
    "confirm": "Usa",
    "successUntil": "Buono usato. L'accesso è valido fino al {{date}}.",
    "successNoEnd": "Buono usato. L'accesso non ha data di fine."
  },
  "turnOff": { "hintHosted": "I dati locali restano. Gli altri dispositivi continuano a sincronizzarsi e il tuo account Moony cloud resta." },
  "hostedDelete": {
    "button": "Elimina i dati in Moony cloud",
    "hint": "Elimina l'account e i dati sincronizzati sul server per tutti i dispositivi. I dati sui tuoi dispositivi restano.",
    "title": "Eliminare i tuoi dati in Moony cloud?",
    "description": "Vengono eliminati il tuo account Moony cloud e con esso i dati sincronizzati per tutti i dispositivi. I dati locali su ogni dispositivo restano. Qui la sincronizzazione si disattiva; gli altri dispositivi smettono di sincronizzarsi.",
    "confirm": "Elimina account e dati",
    "success": "Dati in Moony cloud eliminati"
  },
  "indicator": { "accessEnded": "Accesso terminato" },
  "phone": { "row": { "accessEnded": "Accesso terminato" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "Il codice del buono non è valido. Controllalo e riprova.",
  "syncVoucherNotFound": "Non esiste un buono con questo codice. Controlla il codice.",
  "syncVoucherSpent": "Questo buono è esaurito, annullato o scaduto.",
  "syncVoucherAlreadySubscribed": "Un buono non si può usare su un account con abbonamento.",
  "syncVoucherTooManyTries": "Troppi tentativi. Riprova tra un'ora.",
  "syncHostedNoAccess": "Questo account Moony cloud non ha ancora accesso.",
  "syncHostedAccessEnded": "L'accesso di questo account Moony cloud è terminato.",
  "syncHostedNotReady": "L'accesso è ancora in configurazione sul server. Riprova tra un minuto.",
  "syncHostedAccountGone": "Questo account Moony cloud non esiste più.",
  "syncHostedUnavailable": "Moony cloud non è disponibile in questa versione di Moony.",
  "syncHostedDeleteManaged": "Questo server non permette di eliminare l'account dall'app.",
  "syncHostedDeleteOtherProfiles": "A questo account appartiene un altro profilo. Elimina prima i dati di quel profilo dai suoi dispositivi."
}
```

`settings.json` → `storage`: `"hosted": { "more": "Libera spazio oppure usa un buono per un piano più grande." }`

- [ ] **Step 6: Norwegian Bokmål** (`nb`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "Moony cloud funnet",
    "haveVoucher": "Jeg har et gavekort",
    "haveCode": "Jeg har en tilkoblingskode",
    "voucherLabel": "Gavekortkode",
    "voucherHint": "Et gavekort gjelder én gang og gir tilgang i tiden det oppgir.",
    "hostedResume": "Oppsettet startet med Moony cloud",
    "hostedKept": "Den tidligere Moony cloud-kontoen din finnes fortsatt. Fortsett for å koble til den igjen.",
    "otherServer": "Velg en annen server"
  } },
  "access": {
    "plan": { "basic": "Basis", "plus": "Plus" },
    "givenUntil": "Gitt til {{date}}",
    "paidUntil": "Gyldig til {{date}}",
    "noEnd": "Uten sluttdato",
    "endedOn": "Avsluttet {{date}}",
    "deletesOn": "Kopien på serveren slettes {{date}}",
    "none": "Ingen tilgang ennå",
    "redeem": "Løs inn et gavekort…",
    "endsSoon": {
      "title": "Tilgangen til Moony cloud slutter {{date}}",
      "body": "Fram til da synkroniseres alt som før. Deretter stopper synkroniseringen; dataene blir på enhetene dine, og serveren sletter kopien sin {{deletes}}."
    },
    "ended": {
      "title": "Tilgangen til Moony cloud er avsluttet, synkroniseringen er satt på pause",
      "body": "Dataene er fortsatt fullstendige på alle enheter; bare endringer flyttes ikke lenger mellom dem. Serveren sletter kopien sin {{date}}.",
      "bodyNoDate": "Dataene er fortsatt fullstendige på alle enheter; bare endringer flyttes ikke lenger mellom dem.",
      "toOwnServer": "Bytt til egen server…"
    },
    "deleted": {
      "title": "Kopien i Moony cloud ble slettet",
      "body": "Dataene på denne enheten er fullstendige. Du kan slå av synkroniseringen og slå den på igjen senere."
    },
    "notice": {
      "endedTitle": "Synkroniseringen har stoppet",
      "endedBody": "Tilgangen til Moony cloud er avsluttet. Dataene på denne enheten blir værende.",
      "restoredTitle": "Synkroniseringen går igjen",
      "restoredBody": "Endringer flyttes igjen mellom enhetene dine."
    }
  },
  "voucher": {
    "title": "Løs inn et gavekort",
    "description": "Et gavekort forlenger tilgangen til Moony cloud eller flytter den til en større plan.",
    "label": "Gavekortkode",
    "confirm": "Løs inn",
    "successUntil": "Gavekortet er løst inn. Tilgangen gjelder til {{date}}.",
    "successNoEnd": "Gavekortet er løst inn. Tilgangen har ingen sluttdato."
  },
  "turnOff": { "hintHosted": "Lokale data blir værende. Andre enheter fortsetter å synkronisere, og Moony cloud-kontoen din blir værende." },
  "hostedDelete": {
    "button": "Slett data i Moony cloud",
    "hint": "Sletter kontoen og de synkroniserte dataene på serveren for alle enheter. Dataene på enhetene dine blir værende.",
    "title": "Slette dataene dine i Moony cloud?",
    "description": "Dette sletter Moony cloud-kontoen din og med den de synkroniserte dataene for alle enheter. Lokale data på hver enhet blir værende. Synkroniseringen slås av her; de andre enhetene dine slutter å synkronisere.",
    "confirm": "Slett konto og data",
    "success": "Data i Moony cloud slettet"
  },
  "indicator": { "accessEnded": "Tilgang avsluttet" },
  "phone": { "row": { "accessEnded": "Tilgang avsluttet" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "Gavekortkoden er ikke gyldig. Sjekk den og prøv igjen.",
  "syncVoucherNotFound": "Det finnes ikke noe gavekort med denne koden. Sjekk koden.",
  "syncVoucherSpent": "Dette gavekortet er brukt opp, kansellert eller utløpt.",
  "syncVoucherAlreadySubscribed": "Et gavekort kan ikke løses inn på en konto med abonnement.",
  "syncVoucherTooManyTries": "For mange forsøk. Prøv igjen om en time.",
  "syncHostedNoAccess": "Denne Moony cloud-kontoen har ingen tilgang ennå.",
  "syncHostedAccessEnded": "Tilgangen for denne Moony cloud-kontoen er avsluttet.",
  "syncHostedNotReady": "Tilgangen settes fortsatt opp på serveren. Prøv igjen om et minutt.",
  "syncHostedAccountGone": "Denne Moony cloud-kontoen finnes ikke lenger.",
  "syncHostedUnavailable": "Moony cloud er ikke tilgjengelig i denne versjonen av Moony.",
  "syncHostedDeleteManaged": "Denne serveren lar deg ikke slette kontoen fra appen.",
  "syncHostedDeleteOtherProfiles": "En annen profil hører til denne kontoen. Slett dataene til den profilen fra enhetene dens først."
}
```

`settings.json` → `storage`: `"hosted": { "more": "Frigjør plass, eller løs inn et gavekort for en større plan." }`

- [ ] **Step 7: Polish** (`pl`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "Znaleziono Moony cloud",
    "haveVoucher": "Mam voucher",
    "haveCode": "Mam kod połączenia",
    "voucherLabel": "Kod vouchera",
    "voucherHint": "Voucher działa raz i daje dostęp na podany w nim czas.",
    "hostedResume": "Konfiguracja rozpoczęta z Moony cloud",
    "hostedKept": "Twoje wcześniejsze konto w Moony cloud nadal istnieje. Kontynuuj, aby ponownie się z nim połączyć.",
    "otherServer": "Wybierz inny serwer"
  } },
  "access": {
    "plan": { "basic": "Podstawowy", "plus": "Plus" },
    "givenUntil": "Podarowany do {{date}}",
    "paidUntil": "Ważny do {{date}}",
    "noEnd": "Bez daty końca",
    "endedOn": "Zakończony {{date}}",
    "deletesOn": "Kopia na serwerze zostanie usunięta {{date}}",
    "none": "Jeszcze bez dostępu",
    "redeem": "Zrealizuj voucher…",
    "endsSoon": {
      "title": "Dostęp do Moony cloud kończy się {{date}}",
      "body": "Do tego czasu wszystko synchronizuje się jak dotąd. Potem synchronizacja się zatrzyma; dane zostaną na Twoich urządzeniach, a serwer usunie swoją kopię {{deletes}}."
    },
    "ended": {
      "title": "Dostęp do Moony cloud się zakończył, synchronizacja jest wstrzymana",
      "body": "Dane są nadal kompletne na wszystkich urządzeniach; tylko zmiany nie przechodzą już między nimi. Serwer usunie swoją kopię {{date}}.",
      "bodyNoDate": "Dane są nadal kompletne na wszystkich urządzeniach; tylko zmiany nie przechodzą już między nimi.",
      "toOwnServer": "Przejdź na własny serwer…"
    },
    "deleted": {
      "title": "Kopia w Moony cloud została usunięta",
      "body": "Dane na tym urządzeniu są kompletne. Możesz wyłączyć synchronizację i włączyć ją ponownie później."
    },
    "notice": {
      "endedTitle": "Synchronizacja się zatrzymała",
      "endedBody": "Dostęp do Moony cloud się zakończył. Dane na tym urządzeniu zostają.",
      "restoredTitle": "Synchronizacja znów działa",
      "restoredBody": "Zmiany znów przechodzą między Twoimi urządzeniami."
    }
  },
  "voucher": {
    "title": "Zrealizuj voucher",
    "description": "Voucher przedłuża dostęp do Moony cloud lub przenosi go na większy plan.",
    "label": "Kod vouchera",
    "confirm": "Zrealizuj",
    "successUntil": "Voucher zrealizowany. Dostęp jest ważny do {{date}}.",
    "successNoEnd": "Voucher zrealizowany. Dostęp nie ma daty końca."
  },
  "turnOff": { "hintHosted": "Dane lokalne zostają. Inne urządzenia dalej się synchronizują, a Twoje konto w Moony cloud zostaje." },
  "hostedDelete": {
    "button": "Usuń dane w Moony cloud",
    "hint": "Usuwa konto i zsynchronizowane dane na serwerze dla wszystkich urządzeń. Dane na Twoich urządzeniach zostają.",
    "title": "Usunąć Twoje dane w Moony cloud?",
    "description": "Zostanie usunięte Twoje konto w Moony cloud, a wraz z nim zsynchronizowane dane dla wszystkich urządzeń. Dane lokalne na każdym urządzeniu zostają. Synchronizacja zostanie tu wyłączona; pozostałe urządzenia przestaną się synchronizować.",
    "confirm": "Usuń konto i dane",
    "success": "Dane w Moony cloud usunięte"
  },
  "indicator": { "accessEnded": "Dostęp zakończony" },
  "phone": { "row": { "accessEnded": "Dostęp zakończony" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "Kod vouchera jest nieprawidłowy. Sprawdź go i spróbuj ponownie.",
  "syncVoucherNotFound": "Nie ma vouchera o tym kodzie. Sprawdź kod.",
  "syncVoucherSpent": "Ten voucher został wykorzystany, anulowany lub wygasł.",
  "syncVoucherAlreadySubscribed": "Vouchera nie można zrealizować na koncie z subskrypcją.",
  "syncVoucherTooManyTries": "Zbyt wiele prób. Spróbuj ponownie za godzinę.",
  "syncHostedNoAccess": "To konto w Moony cloud nie ma jeszcze dostępu.",
  "syncHostedAccessEnded": "Dostęp tego konta w Moony cloud się zakończył.",
  "syncHostedNotReady": "Dostęp jest jeszcze konfigurowany na serwerze. Spróbuj ponownie za minutę.",
  "syncHostedAccountGone": "To konto w Moony cloud już nie istnieje.",
  "syncHostedUnavailable": "Moony cloud nie jest dostępny w tej wersji Moony.",
  "syncHostedDeleteManaged": "Ten serwer nie pozwala usunąć konta z aplikacji.",
  "syncHostedDeleteOtherProfiles": "Do tego konta należy jeszcze inny profil. Najpierw usuń dane tego profilu z jego urządzeń."
}
```

`settings.json` → `storage`: `"hosted": { "more": "Zwolnij miejsce albo zrealizuj voucher na większy plan." }`

- [ ] **Step 8: Swedish** (`sv`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "Moony cloud hittades",
    "haveVoucher": "Jag har en kupong",
    "haveCode": "Jag har en anslutningskod",
    "voucherLabel": "Kupongkod",
    "voucherHint": "En kupong gäller en gång och ger åtkomst under den tid den anger.",
    "hostedResume": "Konfigurationen började med Moony cloud",
    "hostedKept": "Ditt tidigare Moony cloud-konto finns kvar. Fortsätt för att ansluta till det igen.",
    "otherServer": "Välj en annan server"
  } },
  "access": {
    "plan": { "basic": "Bas", "plus": "Plus" },
    "givenUntil": "Given till {{date}}",
    "paidUntil": "Giltig till {{date}}",
    "noEnd": "Inget slutdatum",
    "endedOn": "Avslutades {{date}}",
    "deletesOn": "Kopian på servern raderas {{date}}",
    "none": "Ingen åtkomst än",
    "redeem": "Lös in en kupong…",
    "endsSoon": {
      "title": "Åtkomsten till Moony cloud slutar {{date}}",
      "body": "Fram till dess synkroniseras allt som vanligt. Sedan stannar synkroniseringen; dina data finns kvar på dina enheter och servern raderar sin kopia {{deletes}}."
    },
    "ended": {
      "title": "Åtkomsten till Moony cloud har upphört, synkroniseringen är pausad",
      "body": "Dina data är fortfarande fullständiga på alla enheter; bara ändringar förs inte längre över mellan dem. Servern raderar sin kopia {{date}}.",
      "bodyNoDate": "Dina data är fortfarande fullständiga på alla enheter; bara ändringar förs inte längre över mellan dem.",
      "toOwnServer": "Byt till egen server…"
    },
    "deleted": {
      "title": "Kopian i Moony cloud har raderats",
      "body": "Data på den här enheten är fullständiga. Du kan stänga av synkroniseringen och slå på den igen senare."
    },
    "notice": {
      "endedTitle": "Synkroniseringen har stannat",
      "endedBody": "Åtkomsten till Moony cloud har upphört. Data på den här enheten finns kvar.",
      "restoredTitle": "Synkroniseringen går igen",
      "restoredBody": "Ändringar förs åter över mellan dina enheter."
    }
  },
  "voucher": {
    "title": "Lös in en kupong",
    "description": "En kupong förlänger din åtkomst till Moony cloud eller flyttar den till en större plan.",
    "label": "Kupongkod",
    "confirm": "Lös in",
    "successUntil": "Kupongen är inlöst. Åtkomsten gäller till {{date}}.",
    "successNoEnd": "Kupongen är inlöst. Åtkomsten har inget slutdatum."
  },
  "turnOff": { "hintHosted": "Lokala data finns kvar. Andra enheter fortsätter att synkronisera och ditt Moony cloud-konto finns kvar." },
  "hostedDelete": {
    "button": "Radera data i Moony cloud",
    "hint": "Raderar kontot och synkroniserade data på servern för alla enheter. Data på dina enheter finns kvar.",
    "title": "Radera dina data i Moony cloud?",
    "description": "Ditt Moony cloud-konto raderas och med det synkroniserade data för alla enheter. Lokala data på varje enhet finns kvar. Synkroniseringen stängs av här; dina andra enheter slutar synkronisera.",
    "confirm": "Radera konto och data",
    "success": "Data i Moony cloud raderade"
  },
  "indicator": { "accessEnded": "Åtkomsten upphörde" },
  "phone": { "row": { "accessEnded": "Åtkomsten upphörde" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "Kupongkoden är inte giltig. Kontrollera den och försök igen.",
  "syncVoucherNotFound": "Det finns ingen kupong med den här koden. Kontrollera koden.",
  "syncVoucherSpent": "Den här kupongen är förbrukad, annullerad eller har gått ut.",
  "syncVoucherAlreadySubscribed": "En kupong kan inte lösas in på ett konto med prenumeration.",
  "syncVoucherTooManyTries": "För många försök. Försök igen om en timme.",
  "syncHostedNoAccess": "Det här Moony cloud-kontot har ingen åtkomst än.",
  "syncHostedAccessEnded": "Åtkomsten för det här Moony cloud-kontot har upphört.",
  "syncHostedNotReady": "Åtkomsten konfigureras fortfarande på servern. Försök igen om en minut.",
  "syncHostedAccountGone": "Det här Moony cloud-kontot finns inte längre.",
  "syncHostedUnavailable": "Moony cloud är inte tillgängligt i den här versionen av Moony.",
  "syncHostedDeleteManaged": "Den här servern låter dig inte radera kontot från appen.",
  "syncHostedDeleteOtherProfiles": "En annan profil hör till det här kontot. Radera först den profilens data från dess enheter."
}
```

`settings.json` → `storage`: `"hosted": { "more": "Frigör utrymme eller lös in en kupong för en större plan." }`

- [ ] **Step 9: Japanese** (`ja`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "Moony cloud が見つかりました",
    "haveVoucher": "クーポンを持っている",
    "haveCode": "接続コードを持っている",
    "voucherLabel": "クーポンコード",
    "voucherHint": "クーポンは1回だけ使え、記載された期間のアクセスを提供します。",
    "hostedResume": "Moony cloud で設定を開始しました",
    "hostedKept": "以前の Moony cloud アカウントはまだあります。続行すると再び接続します。",
    "otherServer": "別のサーバーを選ぶ"
  } },
  "access": {
    "plan": { "basic": "ベーシック", "plus": "プラス" },
    "givenUntil": "{{date}} まで提供",
    "paidUntil": "{{date}} まで有効",
    "noEnd": "終了日なし",
    "endedOn": "{{date}} に終了",
    "deletesOn": "サーバー上のコピーは {{date}} に削除されます",
    "none": "まだアクセスがありません",
    "redeem": "クーポンを使う…",
    "endsSoon": {
      "title": "Moony cloud へのアクセスは {{date}} に終了します",
      "body": "それまではこれまでどおり同期されます。その後は同期が止まります。データはお使いのデバイスに残り、サーバーは {{deletes}} にコピーを削除します。"
    },
    "ended": {
      "title": "Moony cloud へのアクセスが終了し、同期は一時停止中です",
      "body": "データはすべてのデバイスでそのまま揃っています。変更がデバイス間で送られなくなるだけです。サーバーは {{date}} にコピーを削除します。",
      "bodyNoDate": "データはすべてのデバイスでそのまま揃っています。変更がデバイス間で送られなくなるだけです。",
      "toOwnServer": "自分のサーバーに移る…"
    },
    "deleted": {
      "title": "Moony cloud 上のコピーは削除されました",
      "body": "このデバイスのデータはそのまま揃っています。同期をオフにして、あとで再びオンにできます。"
    },
    "notice": {
      "endedTitle": "同期が止まりました",
      "endedBody": "Moony cloud へのアクセスが終了しました。このデバイスのデータは残ります。",
      "restoredTitle": "同期が再開しました",
      "restoredBody": "変更が再びデバイス間で送られます。"
    }
  },
  "voucher": {
    "title": "クーポンを使う",
    "description": "クーポンで Moony cloud へのアクセスを延長するか、より大きなプランに移せます。",
    "label": "クーポンコード",
    "confirm": "使う",
    "successUntil": "クーポンを使いました。アクセスは {{date}} まで有効です。",
    "successNoEnd": "クーポンを使いました。アクセスに終了日はありません。"
  },
  "turnOff": { "hintHosted": "ローカルデータは残ります。ほかのデバイスは同期を続け、Moony cloud アカウントも残ります。" },
  "hostedDelete": {
    "button": "Moony cloud のデータを削除",
    "hint": "サーバー上のアカウントと同期データをすべてのデバイス分削除します。デバイス上のデータは残ります。",
    "title": "Moony cloud のデータを削除しますか？",
    "description": "Moony cloud アカウントと、それに伴いすべてのデバイスの同期データが削除されます。各デバイスのローカルデータは残ります。ここでは同期がオフになり、ほかのデバイスも同期しなくなります。",
    "confirm": "アカウントとデータを削除",
    "success": "Moony cloud のデータを削除しました"
  },
  "indicator": { "accessEnded": "アクセス終了" },
  "phone": { "row": { "accessEnded": "アクセス終了" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "クーポンコードが正しくありません。確認してもう一度お試しください。",
  "syncVoucherNotFound": "このコードのクーポンはありません。コードを確認してください。",
  "syncVoucherSpent": "このクーポンは使用済み、取り消し済み、または期限切れです。",
  "syncVoucherAlreadySubscribed": "サブスクリプションのあるアカウントではクーポンを使えません。",
  "syncVoucherTooManyTries": "試行回数が多すぎます。1時間後にもう一度お試しください。",
  "syncHostedNoAccess": "この Moony cloud アカウントにはまだアクセスがありません。",
  "syncHostedAccessEnded": "この Moony cloud アカウントのアクセスは終了しました。",
  "syncHostedNotReady": "サーバーでアクセスを準備中です。1分後にもう一度お試しください。",
  "syncHostedAccountGone": "この Moony cloud アカウントはもう存在しません。",
  "syncHostedUnavailable": "このバージョンの Moony では Moony cloud を利用できません。",
  "syncHostedDeleteManaged": "このサーバーではアプリからアカウントを削除できません。",
  "syncHostedDeleteOtherProfiles": "このアカウントには別のプロファイルもあります。先にそのプロファイルのデータをそのデバイスから削除してください。"
}
```

`settings.json` → `storage`: `"hosted": { "more": "空き容量を増やすか、クーポンでより大きなプランにしてください。" }`

- [ ] **Step 10: Chinese** (`zh`).

`deviceSync.json`:

```json
{
  "setup": { "server": {
    "hostedFound": "已找到 Moony cloud",
    "haveVoucher": "我有兑换券",
    "haveCode": "我有连接码",
    "voucherLabel": "兑换券代码",
    "voucherHint": "兑换券只能使用一次，提供其注明期限内的访问权限。",
    "hostedResume": "已开始使用 Moony cloud 设置",
    "hostedKept": "你之前的 Moony cloud 账户仍然存在。继续即可重新连接。",
    "otherServer": "选择其他服务器"
  } },
  "access": {
    "plan": { "basic": "基础版", "plus": "增强版" },
    "givenUntil": "赠送至 {{date}}",
    "paidUntil": "有效期至 {{date}}",
    "noEnd": "无结束日期",
    "endedOn": "已于 {{date}} 结束",
    "deletesOn": "服务器上的副本将于 {{date}} 删除",
    "none": "尚无访问权限",
    "redeem": "使用兑换券…",
    "endsSoon": {
      "title": "Moony cloud 访问权限将于 {{date}} 结束",
      "body": "在此之前一切照常同步。之后同步将停止；数据保留在你的设备上，服务器将于 {{deletes}} 删除其副本。"
    },
    "ended": {
      "title": "Moony cloud 访问权限已结束，同步已暂停",
      "body": "所有设备上的数据仍然完整，只是更改不再在设备之间传递。服务器将于 {{date}} 删除其副本。",
      "bodyNoDate": "所有设备上的数据仍然完整，只是更改不再在设备之间传递。",
      "toOwnServer": "改用自己的服务器…"
    },
    "deleted": {
      "title": "Moony cloud 中的副本已被删除",
      "body": "此设备上的数据完整无缺。你可以关闭同步，以后再重新开启。"
    },
    "notice": {
      "endedTitle": "同步已停止",
      "endedBody": "Moony cloud 访问权限已结束。此设备上的数据会保留。",
      "restoredTitle": "同步已恢复",
      "restoredBody": "更改再次在你的设备之间传递。"
    }
  },
  "voucher": {
    "title": "使用兑换券",
    "description": "兑换券可延长你的 Moony cloud 访问权限，或将其升级到更大的套餐。",
    "label": "兑换券代码",
    "confirm": "使用",
    "successUntil": "兑换券已使用。访问权限有效期至 {{date}}。",
    "successNoEnd": "兑换券已使用。访问权限没有结束日期。"
  },
  "turnOff": { "hintHosted": "本地数据会保留。其他设备继续同步，你的 Moony cloud 账户也会保留。" },
  "hostedDelete": {
    "button": "删除 Moony cloud 中的数据",
    "hint": "删除服务器上所有设备的账户和同步数据。你设备上的数据会保留。",
    "title": "删除你在 Moony cloud 中的数据？",
    "description": "这将删除你的 Moony cloud 账户，以及所有设备的同步数据。每台设备上的本地数据会保留。此设备将关闭同步，其他设备也将停止同步。",
    "confirm": "删除账户和数据",
    "success": "已删除 Moony cloud 中的数据"
  },
  "indicator": { "accessEnded": "访问已结束" },
  "phone": { "row": { "accessEnded": "访问已结束" } }
}
```

`common.json` → `validation`:

```json
{
  "syncVoucherInvalid": "兑换券代码无效。请检查后重试。",
  "syncVoucherNotFound": "没有使用此代码的兑换券。请检查代码。",
  "syncVoucherSpent": "此兑换券已用完、已取消或已过期。",
  "syncVoucherAlreadySubscribed": "有订阅的账户无法使用兑换券。",
  "syncVoucherTooManyTries": "尝试次数过多。请一小时后再试。",
  "syncHostedNoAccess": "此 Moony cloud 账户尚无访问权限。",
  "syncHostedAccessEnded": "此 Moony cloud 账户的访问权限已结束。",
  "syncHostedNotReady": "服务器仍在设置访问权限。请一分钟后再试。",
  "syncHostedAccountGone": "此 Moony cloud 账户已不存在。",
  "syncHostedUnavailable": "此版本的 Moony 无法使用 Moony cloud。",
  "syncHostedDeleteManaged": "此服务器不允许在应用中删除账户。",
  "syncHostedDeleteOtherProfiles": "此账户下还有另一个配置文件。请先在其设备上删除该配置文件的数据。"
}
```

`settings.json` → `storage`: `"hosted": { "more": "请释放空间，或使用兑换券升级到更大的套餐。" }`

- [ ] **Step 11: Run the parity gate**

Run: `npm run format && npm test -- src/i18n && npm run lint`
Expected: PASS (`locales.test.ts` finds every key in every language).

- [ ] **Step 12: Commit**

```bash
git add src/i18n/locales
git commit -m "feat(i18n): Moony cloud access, vouchers and deletion in ten languages"
```

---

### Task 8: The rules as pure functions, shared by desktop and phone

**Files:**
- Create: `src/utils/hosted-access.ts`, `src/utils/hosted-access.test.ts`
- Modify: `src/utils/sync-state.ts` (+ `sync-state.test.ts`): the `accessEnded` state
- Modify: `src/utils/storage-overview.ts` (+ `storage-overview.test.ts`): `storageActionKey`, next to `freeKey`
- Modify: `src/utils/device-sync-problem.ts` (+ `device-sync-problem.test.ts`): `'renew'` leaves `SyncProblemAction`; Moony cloud's `lapsed` is the access notice's, not the problem alert's
- Modify: `src/components/settings/sync/SyncProblemAlert.tsx`, `src/mobile/components/sync/SyncStatusBlock.tsx`: drop their `case 'renew':` line (two-line changes that keep the types whole; Tasks 11 and 12 do the rest)

**Interfaces:**
- Consumes (Task 6): `SyncHostedAccess`, `SyncAccessPlan`, `SyncAccessNoticeKind`, `SyncStatus` from `@shared/schema`. (Task 7): the `deviceSync` keys named below.
- Produces (`src/utils/hosted-access.ts`):
  - `ENDS_SOON_DAYS = 14`, `KEEP_DAYS = 90`, `MAX_VOUCHER_CHARS = 64`
  - `planKey(plan: SyncAccessPlan | null): 'access.plan.basic' | 'access.plan.plus' | null`
  - `type AccessPart = { key: 'access.givenUntil' | 'access.paidUntil' | 'access.endedOn' | 'access.deletesOn'; at: number } | { key: 'access.noEnd' | 'access.none' }`
  - `deletionAt(access: Pick<SyncHostedAccess, 'endsAt' | 'deletesAt'>): number | null`
  - `accessLine(access: SyncHostedAccess): AccessPart[]`
  - `type AccessNotice = { kind: 'endsSoon'; endsAt: number; deletesAt: number } | { kind: 'ended'; deletesAt: number | null } | { kind: 'deleted' }`
  - `type AccessStatus = Pick<SyncStatus, 'phase' | 'problem' | 'ownServer' | 'paidUntil' | 'deletesAt'>`
  - `accessEnded(status: Pick<SyncStatus, 'problem' | 'ownServer' | 'paidUntil'>, now: number): boolean` (the mirror of Rust `access_notice::access_ended`)
  - `accessNotice(status: AccessStatus | undefined, access: SyncHostedAccess | null | undefined, now: number): AccessNotice | null`
  - `type AccessNoticeKey = 'off' | 'ended' | 'running'`; `accessNoticeKey(status: AccessStatus | undefined, now: number): AccessNoticeKey | null`
  - `ACCESS_NOTICE_IDS: Record<SyncAccessNoticeKind, number>`
  - `voucherProblem(text: string): 'validation.syncVoucherInvalid' | null`
- Produces (`sync-state.ts`): `SyncStateKind` gains `'accessEnded'` (tone `stale`, label `indicator.accessEnded`, phone row `phone.row.accessEnded`): a Moony cloud profile whose access ended (`accessEnded`), whatever the phase, right after "out of reach" in the precedence.
- Produces (`device-sync-problem.ts`): `SyncProblemAction` without `'renew'`; `problemAction('lapsed', false) === 'none'`.
- Produces (`storage-overview.ts`): `storageActionKey(ownServer: boolean, level: ServerLevel, offered: boolean): 'storage.hosted.more' | null`

Both shells import these; neither words the access on its own. The wording that depends on the kind of server stays in one place per surface: `freeKey(ownServer)` and now `storageActionKey(ownServer, …)` in `storage-overview.ts`; the sync status label stays derived once (`syncState`), and the storage card's status stays `activeSyncStatus`.

- [ ] **Step 1: Write the failing tests.** Create `src/utils/hosted-access.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { SyncHostedAccess, SyncStatus } from '@shared/schema';
import {
  ACCESS_NOTICE_IDS,
  ENDS_SOON_DAYS,
  KEEP_DAYS,
  accessEnded,
  accessLine,
  accessNotice,
  accessNoticeKey,
  deletionAt,
  planKey,
  voucherProblem,
} from './hosted-access';
import { STORAGE_NOTICE_IDS } from './storage-overview';

const D = 86_400;
const now = 20_000 * D;

const access = (a: Partial<SyncHostedAccess> = {}): SyncHostedAccess => ({
  connected: true,
  source: 'gift',
  plan: 'basic',
  state: 'active',
  endsAt: null,
  deletesAt: null,
  quotaBytes: 1_073_741_824,
  ...a,
});

type Shown = Pick<SyncStatus, 'phase' | 'problem' | 'ownServer' | 'paidUntil' | 'deletesAt'>;
const status = (s: Partial<Shown> = {}): Shown => ({
  phase: 'idle',
  problem: null,
  ownServer: false,
  paidUntil: null,
  deletesAt: null,
  ...s,
});

describe('planKey', () => {
  it('names the two plans the app knows and no other', () => {
    expect(planKey('basic')).toBe('access.plan.basic');
    expect(planKey('plus')).toBe('access.plan.plus');
    expect(planKey('other')).toBeNull();
    expect(planKey(null)).toBeNull();
  });
});

describe('accessLine', () => {
  it('says until when a gift runs, or that it has no end', () => {
    expect(accessLine(access({ endsAt: now + 30 * D }))).toEqual([
      { key: 'access.givenUntil', at: now + 30 * D },
    ]);
    expect(accessLine(access({ source: 'paid', endsAt: now + 30 * D }))).toEqual([
      { key: 'access.paidUntil', at: now + 30 * D },
    ]);
    expect(accessLine(access())).toEqual([{ key: 'access.noEnd' }]);
  });

  it('says when access ended and when the server deletes the copy', () => {
    expect(
      accessLine(access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D }))
    ).toEqual([
      { key: 'access.endedOn', at: now - D },
      { key: 'access.deletesOn', at: now + 89 * D },
    ]);
  });

  it('says there is no access yet', () => {
    expect(accessLine(access({ source: 'none', plan: null, state: 'none' }))).toEqual([
      { key: 'access.none' },
    ]);
  });
});

describe('deletionAt', () => {
  it("is the server's date, else the end plus the days the copy is kept", () => {
    expect(deletionAt({ endsAt: now, deletesAt: now + 5 })).toBe(now + 5);
    expect(deletionAt({ endsAt: now, deletesAt: null })).toBe(now + KEEP_DAYS * D);
    expect(deletionAt({ endsAt: null, deletesAt: null })).toBeNull();
  });
});

describe('accessEnded', () => {
  it('is a write that met 402, or a vault end that is past, on Moony cloud only', () => {
    expect(accessEnded(status({ problem: 'lapsed' }), now)).toBe(true);
    // A device with nothing to send only reads: the vault's end tells it
    expect(accessEnded(status({ paidUntil: now - 1 }), now)).toBe(true);
    expect(accessEnded(status({ paidUntil: now + 1 }), now)).toBe(false);
    expect(accessEnded(status(), now)).toBe(false);
    expect(accessEnded(status({ ownServer: true, problem: 'lapsed' }), now)).toBe(false);
  });
});

describe('accessNotice', () => {
  it('says nothing for an own server or with sync off', () => {
    const ended = access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D });
    expect(accessNotice(status({ ownServer: true, problem: 'lapsed' }), ended, now)).toBeNull();
    expect(accessNotice(status({ phase: 'off' }), ended, now)).toBeNull();
    expect(accessNotice(undefined, ended, now)).toBeNull();
  });

  it('puts a deleted copy first, then an ended access, then an end that comes soon', () => {
    expect(accessNotice(status({ phase: 'paused', problem: 'vaultGone' }), access(), now)).toEqual({
      kind: 'deleted',
    });
    expect(
      accessNotice(
        status({ phase: 'paused', problem: 'lapsed', deletesAt: now + 80 * D }),
        access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D }),
        now
      )
    ).toEqual({ kind: 'ended', deletesAt: now + 89 * D });
    // Without the on-demand answer the status's own date stands in
    expect(
      accessNotice(status({ phase: 'paused', problem: 'lapsed', deletesAt: now + 80 * D }), null, now)
    ).toEqual({ kind: 'ended', deletesAt: now + 80 * D });
    // A device that only reads: the vault's end, or the server's answer, says it ended
    expect(accessNotice(status({ paidUntil: now - D }), null, now)).toEqual({
      kind: 'ended',
      deletesAt: now - D + KEEP_DAYS * D,
    });
    expect(
      accessNotice(status(), access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D }), now)
    ).toEqual({ kind: 'ended', deletesAt: now + 89 * D });
    const soon = now + ENDS_SOON_DAYS * D;
    expect(accessNotice(status(), access({ endsAt: soon }), now)).toEqual({
      kind: 'endsSoon',
      endsAt: soon,
      deletesAt: soon + KEEP_DAYS * D,
    });
    expect(accessNotice(status(), access({ endsAt: soon + 1 }), now)).toBeNull();
    expect(accessNotice(status(), access(), now)).toBeNull();
  });
});

describe('accessNoticeKey', () => {
  it('changes exactly when the access edge could move', () => {
    expect(accessNoticeKey(undefined, now)).toBeNull();
    expect(accessNoticeKey(status({ phase: 'off' }), now)).toBe('off');
    expect(accessNoticeKey(status({ ownServer: true, problem: 'lapsed' }), now)).toBe('off');
    expect(accessNoticeKey(status({ phase: 'paused', problem: 'lapsed' }), now)).toBe('ended');
    expect(accessNoticeKey(status({ paidUntil: now - 1 }), now)).toBe('ended');
    expect(accessNoticeKey(status(), now)).toBe('running');
  });

  it('has notification ids of its own', () => {
    const ids = [...Object.values(ACCESS_NOTICE_IDS), ...Object.values(STORAGE_NOTICE_IDS)];
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('voucherProblem', () => {
  it('refuses only what cannot be a code, as the backend does', () => {
    expect(voucherProblem('')).toBeNull();
    expect(voucherProblem(' moony-ab23 cd45 ')).toBeNull();
    expect(voucherProblem('MOONY-AB23-CD45!')).toBe('validation.syncVoucherInvalid');
    expect(voucherProblem('A'.repeat(65))).toBe('validation.syncVoucherInvalid');
  });
});
```

In `sync-state.test.ts` add (using the file's `status(...)` factory):

```ts
describe('syncState of Moony cloud', () => {
  it('names an ended access, and keeps "paused" for an own server that blocked the person', () => {
    const hosted = status('paused', 'lapsed', now - D);
    expect(syncState(hosted, now)).toMatchObject({
      kind: 'accessEnded',
      tone: 'stale',
      labelKey: 'indicator.accessEnded',
      rowKey: 'phone.row.accessEnded',
    });
    expect(syncState({ ...hosted, ownServer: true }, now)?.kind).toBe('paused');
  });

  it('names it on a device that only reads, from the vault end', () => {
    const reading = { ...status('idle', null, now - 60), paidUntil: now - D };
    expect(syncState(reading, now)?.kind).toBe('accessEnded');
    expect(syncState({ ...reading, paidUntil: now + D }, now)?.kind).toBe('synced');
  });
});
```

In `storage-overview.test.ts` add:

```ts
describe('storageActionKey', () => {
  it('offers a voucher on Moony cloud near or at the limit, and only when vouchers are offered', () => {
    expect(storageActionKey(false, 'near', true)).toBe('storage.hosted.more');
    expect(storageActionKey(false, 'full', true)).toBe('storage.hosted.more');
    expect(storageActionKey(false, 'ok', true)).toBeNull();
    expect(storageActionKey(false, 'full', false)).toBeNull();
    expect(storageActionKey(true, 'full', true)).toBeNull();
  });
});
```

(import `storageActionKey` in the test's import list).

In `sync-state.test.ts`, the two existing rows that build `status('paused', 'lapsed', now…)` and expect `'paused'` (the table near line 92 and the one near line 172) model a lapse on the old cloud design; they become an own server that blocked the person: `[{ ...status('paused', 'lapsed', now), ownServer: true }, 'paused', 'stale']` and `[{ ...status('paused', 'lapsed', now, null, waiting), ownServer: true }, 'paused']`.

In `device-sync-problem.test.ts`, the table row `lapsed: ['renew', 'askOperator'],` becomes `lapsed: ['none', 'askOperator'],` with the comment `// Moony cloud's ended access is the access notice's (hosted-access.ts)`.

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run src/utils/hosted-access.test.ts src/utils/sync-state.test.ts src/utils/storage-overview.test.ts`
Expected: FAIL (module and functions missing).

- [ ] **Step 3: Implement.** Create `src/utils/hosted-access.ts`:

```ts
/**
 * Moony cloud's access as every surface words it (cloud flows part 1, design §1 B, §4), shared by
 * the desktop and the phone. Pure: callers translate the `deviceSync` keys and format the dates
 * (`useFormat().date(…, { dateStyle: 'long' })`, the person's time zone) and sizes.
 */
import type {
  SyncAccessNoticeKind,
  SyncAccessPlan,
  SyncHostedAccess,
  SyncStatus,
} from '@shared/schema';

const DAY_SECONDS = 86_400;

/** From this many days before the end of access, a quiet notice says so. */
export const ENDS_SOON_DAYS = 14;
/** The server keeps the copy readable this many days after access ends, then deletes it. */
export const KEEP_DAYS = 90;
/** The most characters a voucher code may have as typed (Rust `MAX_VOUCHER_CHARS`). */
export const MAX_VOUCHER_CHARS = 64;

/** The `deviceSync` key naming a plan; `null` for one the app does not know (shown without a name). */
export function planKey(plan: SyncAccessPlan | null): 'access.plan.basic' | 'access.plan.plus' | null {
  if (plan === 'basic') return 'access.plan.basic';
  if (plan === 'plus') return 'access.plan.plus';
  return null;
}

/** One part of the access row's line: a `deviceSync` key, with its date (unix seconds) when it has one. */
export type AccessPart =
  | {
      key: 'access.givenUntil' | 'access.paidUntil' | 'access.endedOn' | 'access.deletesOn';
      at: number;
    }
  | { key: 'access.noEnd' | 'access.none' };

/** When the server deletes the copy: its own date once access ended, else the end plus `KEEP_DAYS`; `null` without an end. */
export function deletionAt(access: Pick<SyncHostedAccess, 'endsAt' | 'deletesAt'>): number | null {
  if (access.deletesAt !== null) return access.deletesAt;
  return access.endsAt === null ? null : access.endsAt + KEEP_DAYS * DAY_SECONDS;
}

/** The access row's line (design §5), in parts the caller joins with " · ". */
export function accessLine(access: SyncHostedAccess): AccessPart[] {
  switch (access.state) {
    case 'none':
      return [{ key: 'access.none' }];
    case 'ended': {
      const parts: AccessPart[] = [];
      if (access.endsAt !== null) parts.push({ key: 'access.endedOn', at: access.endsAt });
      const deletes = deletionAt(access);
      if (deletes !== null) parts.push({ key: 'access.deletesOn', at: deletes });
      return parts;
    }
    case 'active':
      if (access.endsAt === null) return [{ key: 'access.noEnd' }];
      return [
        {
          key: access.source === 'gift' ? 'access.givenUntil' : 'access.paidUntil',
          at: access.endsAt,
        },
      ];
    default: {
      const unhandled: never = access.state;
      return unhandled;
    }
  }
}

export type AccessNotice =
  | { kind: 'endsSoon'; endsAt: number; deletesAt: number }
  | { kind: 'ended'; deletesAt: number | null }
  | { kind: 'deleted' };

/** What the access rules read of the status. */
export type AccessStatus = Pick<
  SyncStatus,
  'phase' | 'problem' | 'ownServer' | 'paidUntil' | 'deletesAt'
>;

/**
 * Whether a Moony cloud profile's access has ended (Rust `access_notice::access_ended`): a write
 * met the server's 402 (`lapsed`), or the vault's end as the last round read it is past (a device
 * with nothing to send only reads, which stays allowed, and never meets the 402). An own server:
 * never.
 */
export function accessEnded(
  status: Pick<SyncStatus, 'problem' | 'ownServer' | 'paidUntil'>,
  now: number
): boolean {
  return (
    !status.ownServer &&
    (status.problem === 'lapsed' || (status.paidUntil !== null && status.paidUntil <= now))
  );
}

/**
 * The notice of a Moony cloud profile (design §1 B), by precedence: the server copy was deleted
 * (the engine's `vaultGone`); access ended (`accessEnded`, or the on-demand answer says so; the
 * deletion date from that answer, else the status's, else the vault end plus `KEEP_DAYS`); access
 * ends within `ENDS_SOON_DAYS` (from the on-demand answer); else `null`. An own server, sync off or
 * being set up: `null`.
 */
export function accessNotice(
  status: AccessStatus | undefined,
  access: SyncHostedAccess | null | undefined,
  now: number
): AccessNotice | null {
  if (!status || status.ownServer || status.phase === 'off' || status.phase === 'settingUp') {
    return null;
  }
  if (status.problem === 'vaultGone') return { kind: 'deleted' };
  if (accessEnded(status, now) || access?.state === 'ended') {
    const fromVault =
      status.paidUntil !== null ? status.paidUntil + KEEP_DAYS * DAY_SECONDS : null;
    return { kind: 'ended', deletesAt: access?.deletesAt ?? status.deletesAt ?? fromVault };
  }
  if (
    access &&
    access.state === 'active' &&
    access.endsAt !== null &&
    access.endsAt > now &&
    access.endsAt - now <= ENDS_SOON_DAYS * DAY_SECONDS
  ) {
    return {
      kind: 'endsSoon',
      endsAt: access.endsAt,
      deletesAt: access.endsAt + KEEP_DAYS * DAY_SECONDS,
    };
  }
  return null;
}

export type AccessNoticeKey = 'off' | 'ended' | 'running';

/**
 * A summary of the status that changes whenever the access edge (`sync_access_notice`) could have
 * moved, so the shells ask Rust only then. Rust decides the edge.
 */
export function accessNoticeKey(
  status: AccessStatus | undefined,
  now: number
): AccessNoticeKey | null {
  if (!status) return null;
  if (status.phase === 'off' || status.phase === 'settingUp' || status.ownServer) return 'off';
  return accessEnded(status, now) ? 'ended' : 'running';
}

/** Fixed ids of the two notices (signed 32-bit; the storage notices use …0001 and …0002). */
export const ACCESS_NOTICE_IDS: Record<SyncAccessNoticeKind, number> = {
  ended: 0x5354_0003,
  restored: 0x5354_0004,
};

/**
 * What is wrong with a typed voucher code before it is sent, as the backend's
 * `InsertVoucher::validate` reads it: too long, or anything but letters, digits, spaces and
 * dashes. An empty field is no problem (the button is simply off).
 */
export function voucherProblem(text: string): 'validation.syncVoucherInvalid' | null {
  const code = text.trim();
  if (code === '') return null;
  return [...code].length <= MAX_VOUCHER_CHARS && /^[A-Za-z0-9 -]+$/.test(code)
    ? null
    : 'validation.syncVoucherInvalid';
}
```

In `sync-state.ts`: add `| 'accessEnded'` to `SyncStateKind`, `accessEnded: 'stale',` to `TONES`, import `accessEnded` from `@/utils/hosted-access`, and in `syncState`, right after the `if (days !== null) { … }` block of "out of reach", add:

```ts
  // Moony cloud's access ended (a write met 402, or the vault's end is past): its own words on
  // every surface, the top bar included. An own server that blocked the person stays "paused".
  if (accessEnded(status, now)) return view('accessEnded', status);
```

Extend the doc of `syncState`'s precedence with "then Moony cloud's ended access".

In `storage-overview.ts`, right after `freeKey`:

```ts
/**
 * The line under the server block (design §1 E): on Moony cloud near or at the limit, what can be
 * done in part 1 (free space, or redeem a voucher for a larger plan), only while vouchers are
 * offered (`useHostedOffered`). An own server's limit is its operator's: nothing.
 */
export function storageActionKey(
  ownServer: boolean,
  level: ServerLevel,
  offered: boolean
): 'storage.hosted.more' | null {
  return !ownServer && offered && level !== 'ok' ? 'storage.hosted.more' : null;
}
```

In `device-sync-problem.ts`: `SyncProblemAction` loses `'renew'`; in `problemAction`, `case 'lapsed': return ownServer ? 'askOperator' : 'none';` and its doc says: "Moony cloud's ended access is not answered here: the access notice says it (`hosted-access.ts`, cloud flows part 1), with what part 1 can do; nothing in the app pays." In `SyncProblemAlert.tsx` the line `case 'renew':` above `case 'askOperator':` goes, and so does the `if (action === 'renew') { … }` block under it; in `src/mobile/components/sync/SyncStatusBlock.tsx` the line `case 'renew':` above `case 'askOperator':` goes and that case's `body` becomes `t('alert.lapsed.selfHosted')`. (Tasks 11 and 12 then give Moony cloud its own notice; until then a Moony cloud lapse shows the problem's plain text.)

- [ ] **Step 4: Run to see them pass**

Run: `npx vitest run src/utils && npm run typecheck && npm run lint && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils src/components/settings/sync/SyncProblemAlert.tsx src/mobile/components/sync/SyncStatusBlock.tsx
git commit -m "feat(sync): Moony cloud access as pure rules for both shells"
```

---

### Task 9: Queries, mutations and the access notifications

**Files:**
- Create: `src/hooks/use-hosted-access.ts`, `src/hooks/use-access-notices.ts`, `src/lib/sync-notification.ts`
- Modify: `src/hooks/use-device-sync-mutations.ts` (three mutations)
- Modify: `src/hooks/use-storage-notices.ts` (uses the shared notification helper)
- Modify: `src/components/shell/AppShell.tsx`, `src/mobile/shell/MobileShell.tsx` (mount the access notices)

**Interfaces:**
- Consumes (Task 6): `deviceSyncApi.{hostedOffered, hostedAccess, hostedSetup, redeemVoucher, deleteHostedAccount, accessNotice}`. (Task 8): `accessNoticeKey`, `ACCESS_NOTICE_IDS`, `AccessNoticeKey`.
- Produces:
  - `HOSTED_ACCESS_KEY = ['sync-hosted-access']`, `HOSTED_OFFERED_KEY = ['sync-hosted-offered']`
  - `useHostedOffered(): boolean`
  - `useHostedAccess(enabled: boolean): UseQueryResult<SyncHostedAccess | null>`
  - `useDeviceSyncMutations()` gains `hostedSetup` (`mutateAsync(voucher?: string) → SyncAccount`), `redeemVoucher` (`mutateAsync(code: string) → SyncHostedAccess`), `deleteHostedAccount` (`mutateAsync(password: string) → void`)
  - `showSyncNotification(notice: { id: number; title: string; body: string; path?: string })` in `src/lib/sync-notification.ts`
  - `useAccessNotices({ allowed, ready, path }: { allowed: boolean; ready: boolean; path?: string }): void`

Hooks and components are not unit-tested (repository policy); the logic they call is (Task 8).

- [ ] **Step 1: The queries.** Create `src/hooks/use-hosted-access.ts`:

```ts
import { useQuery } from '@tanstack/react-query';
import { deviceSyncApi } from '@/lib/tauri-api';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';

export const HOSTED_ACCESS_KEY = ['sync-hosted-access'] as const;
export const HOSTED_OFFERED_KEY = ['sync-hosted-offered'] as const;

/**
 * Whether Moony cloud's sign-up (the setup card and every voucher field) is offered in this build
 * (`feature::hosted_offered`); `false` while loading or when asking fails, so nothing unusable shows.
 */
export function useHostedOffered(): boolean {
  const featureOn = useDeviceSyncFeature();
  const { data } = useQuery({
    queryKey: HOSTED_OFFERED_KEY,
    queryFn: () => deviceSyncApi.hostedOffered(),
    enabled: featureOn,
    staleTime: Infinity,
  });
  return data === true;
}

/**
 * The Moony cloud account this profile knows (`sync_hosted_access`), asked while `enabled`: the
 * sync screens of a Moony cloud profile and the setup (the kept account). Never in the demo. A
 * minute old is fresh; every five minutes while shown (ADR 0039's rhythm).
 */
export function useHostedAccess(enabled: boolean) {
  const featureOn = useDeviceSyncFeature();
  const { profileOpen, isDemo } = useAuth();
  return useQuery({
    queryKey: HOSTED_ACCESS_KEY,
    queryFn: () => deviceSyncApi.hostedAccess(),
    enabled: featureOn && profileOpen && !isDemo && enabled,
    refetchOnMount: 'always',
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}
```

- [ ] **Step 2: The mutations.** In `use-device-sync-mutations.ts` import `HOSTED_ACCESS_KEY` from `@/hooks/use-hosted-access` and add after `connectOwnServer`:

```ts
  const refreshHostedAccess = () => queryClient.invalidateQueries({ queryKey: HOSTED_ACCESS_KEY });
  // gcTime 0: a voucher code is in the variables; setup also `reset()`s it when it closes.
  const hostedSetup = useMutation({
    mutationFn: (voucher?: string) => deviceSyncApi.hostedSetup(voucher),
    onSuccess: async () => {
      await refreshSyncState();
      await refreshHostedAccess();
    },
    gcTime: 0,
  });
  const redeemVoucher = useMutation({
    mutationFn: (code: string) => deviceSyncApi.redeemVoucher(code),
    onSuccess: async () => {
      await Promise.all([
        refreshSyncState(),
        refreshHostedAccess(),
        // A larger plan changes the storage card's limit
        queryClient.invalidateQueries({ queryKey: ['sync-server-usage'] }),
      ]);
    },
    gcTime: 0,
  });
```

and after `deleteSyncedData`:

```ts
  const deleteHostedAccount = useMutation({
    mutationFn: (password: string) => deviceSyncApi.deleteHostedAccount(password),
    gcTime: 0,
    onSuccess: async () => {
      // Sync went off here: the rule-7 refresh, as deleting the synced data does
      await refreshLocalData();
      await Promise.all([
        refreshHostedAccess(),
        queryClient.invalidateQueries({ queryKey: ['sync-server-usage'] }),
      ]);
    },
  });
```

Return them with the others (`hostedSetup`, `redeemVoucher`, `deleteHostedAccount`).

- [ ] **Step 3: One way to show a sync notification.** Create `src/lib/sync-notification.ts`:

```ts
import { notificationsApi } from '@/lib/tauri-api';

/**
 * One system notification of sync (a full server, Moony cloud access): the phone screen a tap
 * opens (`path`), and Android's status-bar icon as the phone's reminders use it.
 */
export function showSyncNotification(notice: {
  id: number;
  title: string;
  body: string;
  path?: string;
}) {
  const platform: string = import.meta.env.TAURI_ENV_PLATFORM ?? '';
  return notificationsApi.schedule({
    id: notice.id,
    title: notice.title,
    body: notice.body,
    ...(platform.startsWith('android') ? { icon: 'ic_stat_moony' } : {}),
    ...(notice.path ? { extra: { path: notice.path } } : {}),
  });
}
```

In `use-storage-notices.ts`, replace the `notificationsApi.schedule({ … })` call and the `platform` constant with:

```ts
        return showSyncNotification({
          id: STORAGE_NOTICE_IDS[notice.kind],
          title: t(filled ? 'storage.full.title' : 'storage.notice.clearedTitle'),
          body: filled
            ? t('storage.notice.filledBody', { count: notice.waiting })
            : t('storage.notice.clearedBody'),
          path,
        });
```

(import `showSyncNotification` from `@/lib/sync-notification`; drop the now unused `notificationsApi` import).

- [ ] **Step 4: The access notices.** Create `src/hooks/use-access-notices.ts`:

```ts
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { deviceSyncApi } from '@/lib/tauri-api';
import { showSyncNotification } from '@/lib/sync-notification';
import { ACCESS_NOTICE_IDS, accessNoticeKey, type AccessNoticeKey } from '@/utils/hosted-access';

/**
 * One system notification when Moony cloud access ends and one when sync runs again (design §1 B),
 * once per episode and per device: Rust keeps the mark (`sync_access_notice`) and answers the edge
 * once. Mounted once in each shell, beside `useStorageNotices`, with the same `allowed` / `ready` /
 * `path` rules. A failure is a console warning, never a toast.
 */
export function useAccessNotices({
  allowed,
  ready,
  path,
}: {
  allowed: boolean;
  ready: boolean;
  path?: string;
}): void {
  const { t } = useTranslation('deviceSync');
  const featureOn = useDeviceSyncFeature();
  const { isDemo } = useAuth();
  const { data: status } = useDeviceSyncStatus();
  // The status is re-read at least every few minutes, so the vault's end is weighed often enough
  const key = accessNoticeKey(status, Math.floor(Date.now() / 1000));
  const asked = useRef<AccessNoticeKey | null>(null);

  useEffect(() => {
    if (!featureOn || isDemo || !ready || !allowed || key === null || key === asked.current) return;
    asked.current = key;
    void deviceSyncApi
      .accessNotice()
      .then((notice) => {
        if (!notice) return;
        const ended = notice.kind === 'ended';
        return showSyncNotification({
          id: ACCESS_NOTICE_IDS[notice.kind],
          title: t(ended ? 'access.notice.endedTitle' : 'access.notice.restoredTitle'),
          body: t(ended ? 'access.notice.endedBody' : 'access.notice.restoredBody'),
          path,
        });
      })
      .catch((error: unknown) => console.warn('[sync] the access notice failed', error));
  }, [featureOn, isDemo, ready, allowed, key, path, t]);
}
```

- [ ] **Step 5: Mount them.** In `AppShell.tsx`, after `useStorageNotices({ allowed: true, ready: true });` add `useAccessNotices({ allowed: true, ready: true });` (import from `@/hooks/use-access-notices`). In `MobileShell.tsx`, inside `StorageNotices()` after the `useStorageNotices(...)` call add:

```ts
  useAccessNotices({
    allowed: state === 'granted',
    ready: !isPending,
    path: settingsPath('sync'),
  });
```

and update that component's doc comment to "The sync server's storage notices and Moony cloud's access notices, with the system's permission; draws nothing."

- [ ] **Step 6: Gates**

Run: `npm run typecheck && npm run lint && npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/hooks src/lib/sync-notification.ts src/components/shell/AppShell.tsx src/mobile/shell/MobileShell.tsx
git commit -m "feat(sync): Moony cloud queries, mutations and access notifications"
```

---

### Task 10: The desktop setup — a Moony cloud card with a voucher, the kept account

**Files:**
- Create: `src/components/settings/sync/VoucherField.tsx`
- Modify: `src/components/settings/sync/ServerChoice.tsx`
- Modify: `src/components/settings/sync/SyncSetupDialog.tsx` (rewritten below)
- Modify: `src/utils/sync-setup.ts` (+ `sync-setup.test.ts`): one list of steps, `serverStepReady`
- Modify: `src/mobile/components/sync/SetupSheet.tsx:24,49` (the new names only)

**Interfaces:**
- Consumes (Task 8): `voucherProblem`, `MAX_VOUCHER_CHARS`. (Task 9): `useHostedOffered`, `useHostedAccess`, `useDeviceSyncMutations().hostedSetup`. (Task 6): `SyncServerCheck.hosted`, `SyncAccount`.
- Produces:
  - `sync-setup.ts`: `type SetupStep = 'server' | 'kit' | 'device'`; `SETUP_STEPS: readonly SetupStep[]`; `accountQueryEnabled(step: SetupStep): boolean`; `interface ServerStepState { kept; resuming; resumeHosted; resumeBlocked; kind: ServerKind; hostedMode: HostedMode; voucher: string; codeReady: boolean }`; `type HostedMode = 'voucher' | 'code'`; `serverStepReady(s: ServerStepState): boolean`. `setupSteps(kind)` is removed (both kinds have the same steps since part 1).
  - `VoucherField({ id, value, onChange, after? })` (desktop only).
  - `ServerChoice` gains an optional `cloud?: { kind; onKind; mode; onMode; voucher; onVoucher }`; with it the Moony cloud card can be chosen.

What changes for the person (design §5): with the flag on, the server step shows Moony cloud first and chosen, with a voucher field and "Mám připojovací kód" (the connection-code field inside the card); "Mám poukaz" switches back. The own-server card is unchanged. With the flag off, the dialog is today's (the disabled "coming soon" card) and a Moony cloud code works in the own-server field. A kept account (sync went off earlier) or a half-done Moony cloud setup is offered as "continue" without any flag. The account and payment steps of the old cloud design are removed: nothing in setup calls checkout.

- [ ] **Step 1: Write the failing tests.** In `sync-setup.test.ts`, replace the `setupSteps` and `accountQueryEnabled` blocks with:

```ts
describe('SETUP_STEPS', () => {
  it('is the same three steps for an own server and Moony cloud', () => {
    expect(SETUP_STEPS).toEqual(['server', 'kit', 'device']);
  });
});

describe('accountQueryEnabled', () => {
  it('never asks the server on the server step (a plain-http server is acknowledged first)', () => {
    expect(accountQueryEnabled('server')).toBe(false);
    expect(accountQueryEnabled('kit')).toBe(true);
    expect(accountQueryEnabled('device')).toBe(true);
  });
});

describe('serverStepReady', () => {
  const base: ServerStepState = {
    kept: false,
    resuming: false,
    resumeHosted: false,
    resumeBlocked: false,
    kind: 'own',
    hostedMode: 'voucher',
    voucher: '',
    codeReady: false,
  };

  it('goes on with a kept or half-set-up Moony cloud account at once', () => {
    expect(serverStepReady({ ...base, kept: true })).toBe(true);
    expect(serverStepReady({ ...base, resuming: true, resumeHosted: true })).toBe(true);
  });

  it('waits for the plain-http acknowledgement of a resumed own server', () => {
    expect(serverStepReady({ ...base, resuming: true, resumeBlocked: true })).toBe(false);
    expect(serverStepReady({ ...base, resuming: true })).toBe(true);
  });

  it('needs a voucher that can be one, or a server that answered', () => {
    const cloud = { ...base, kind: 'cloud' as const };
    expect(serverStepReady(cloud)).toBe(false);
    expect(serverStepReady({ ...cloud, voucher: 'MOONY-AB23-CD45' })).toBe(true);
    expect(serverStepReady({ ...cloud, voucher: 'MOONY!' })).toBe(false);
    expect(serverStepReady({ ...cloud, hostedMode: 'code', codeReady: true })).toBe(true);
    expect(serverStepReady({ ...base, codeReady: true })).toBe(true);
  });
});
```

(import `SETUP_STEPS`, `serverStepReady`, `type ServerStepState` instead of `setupSteps`).

Run: `npx vitest run src/utils/sync-setup.test.ts` → FAIL.

- [ ] **Step 2: The rules.** In `sync-setup.ts`, replace `SetupStep`, `setupSteps` and `accountQueryEnabled` with:

```ts
export type SetupStep = 'server' | 'kit' | 'device';

/**
 * The steps of first-device setup, the same for an own server and Moony cloud since cloud flows
 * part 1: the connection code or the voucher names the account, and nothing is paid in the app.
 */
export const SETUP_STEPS: readonly SetupStep[] = ['server', 'kit', 'device'];

/**
 * Whether setup may read the sync account now: never on the server step, where a resumed setup
 * would otherwise contact a stored plain-http server before the warning is acknowledged.
 */
export function accountQueryEnabled(step: SetupStep): boolean {
  return step !== 'server';
}

/** How the Moony cloud card takes the account: a voucher, or a connection code. */
export type HostedMode = 'voucher' | 'code';

export interface ServerStepState {
  /** A Moony cloud account kept when sync went off is offered ("continue"). */
  kept: boolean;
  /** A setup that was started is resumed with its stored server. */
  resuming: boolean;
  /** That stored server is Moony cloud. */
  resumeHosted: boolean;
  /** A resumed plain-http own server whose warning is not acknowledged yet. */
  resumeBlocked: boolean;
  kind: ServerKind;
  hostedMode: HostedMode;
  voucher: string;
  /** The code field names a server that answered (and, for plain http, was acknowledged). */
  codeReady: boolean;
}

/** Whether the server step's button may go on (design §5). */
export function serverStepReady(s: ServerStepState): boolean {
  if (s.kept || (s.resuming && s.resumeHosted)) return true;
  if (s.resuming) return !s.resumeBlocked;
  if (s.kind === 'cloud' && s.hostedMode === 'voucher') {
    return s.voucher.trim() !== '' && voucherProblem(s.voucher) === null;
  }
  return s.codeReady;
}
```

(import `voucherProblem` from `@/utils/hosted-access`). In `src/mobile/components/sync/SetupSheet.tsx`: `const STEPS = setupSteps('own');` becomes `const STEPS = SETUP_STEPS;` and `accountQueryEnabled(step, 'own')` becomes `accountQueryEnabled(step)` (update the import).

Run: `npx vitest run src/utils/sync-setup.test.ts` → PASS.

- [ ] **Step 3: The voucher field.** Create `src/components/settings/sync/VoucherField.tsx`:

```tsx
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { MAX_VOUCHER_CHARS, voucherProblem } from '@/utils/hosted-access';

/**
 * A voucher code field: its label, the hint or what is wrong with the code, and `after` under it.
 * Desktop only: the phone never offers one (`src/mobile/no-voucher.test.ts`).
 */
export function VoucherField({
  id,
  value,
  onChange,
  after,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  after?: ReactNode;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const hintId = `${id}-hint`;
  const problem = voucherProblem(value);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{t('setup.server.voucherLabel')}</Label>
      <Input
        id={id}
        className="font-mono"
        value={value}
        maxLength={MAX_VOUCHER_CHARS}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={hintId}
        autoCapitalize="characters"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
      />
      <p
        id={hintId}
        className={cn('m-0 text-micro font-500', problem ? 'text-loss' : 'text-ink-4')}
        role={problem ? 'alert' : undefined}
      >
        {problem ? tc(problem) : t('setup.server.voucherHint')}
      </p>
      {after}
    </div>
  );
}
```

- [ ] **Step 4: The server choice.** In `ServerChoice.tsx`:

1. `ServerStatus`: the found line becomes `{check.hosted ? t('setup.server.hostedFound') : t('setup.server.found', { version: check.version })}`.
2. Move the own card's field into a local component (same markup as today):

```tsx
/** The connection-code field with what the server answered and, for plain http, the warning. */
function CodeField({ state, id }: { state: ServerChoiceState; id: string }) {
  const { t } = useTranslation('deviceSync');
  const fieldId = `${id}-code`;
  const hintId = `${fieldId}-hint`;
  // Joining takes an address or a code, with its own label and hint
  const own = state.accepts === 'addressOrCode';
  return (
    <>
      <div className="mt-3.5 grid gap-1.5">
        <Label htmlFor={fieldId}>
          {own ? t('join.serverLabel') : t('setup.server.codeLabel')}
        </Label>
        <Input
          id={fieldId}
          className="font-mono"
          value={state.input}
          onChange={(event) => state.setInput(event.target.value)}
          aria-invalid={state.problem ? true : undefined}
          aria-describedby={hintId}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
        />
        <ServerStatus state={state} id={hintId} />
      </div>
      {state.check?.insecure && !state.problem && (
        <InsecureNotice id={id} acknowledged={state.acknowledged} onChange={state.setAcknowledged} />
      )}
    </>
  );
}
```

3. Replace `ServerChoiceProps` and `ServerChoice` with:

```tsx
/** The Moony cloud card when it can be chosen (the hosted flag is on). */
export interface CloudChoice {
  kind: ServerKind;
  onKind: (kind: ServerKind) => void;
  mode: HostedMode;
  onMode: (mode: HostedMode) => void;
  voucher: string;
  onVoucher: (voucher: string) => void;
}

interface ServerChoiceProps {
  state: ServerChoiceState;
  /** Prefix of the element ids; unique on the page. */
  id: string;
  /** Whether a Moony cloud card is shown above the own server. */
  showCloud: boolean;
  /** With it the Moony cloud card can be chosen; without it, it is the disabled "coming soon" card. */
  cloud?: CloudChoice;
}

/**
 * Where the data syncs (design §5): Moony cloud (a voucher, or its connection code) when it can be
 * chosen, else the disabled "coming soon" card; and the person's own server with the connection
 * code field. Either code field takes either kind of code: the backend decides by the server's
 * answer and its address.
 */
export function ServerChoice({ state, id, showCloud, cloud }: ServerChoiceProps) {
  const { t } = useTranslation('deviceSync');
  const kind: ServerKind = cloud?.kind ?? 'own';
  return (
    <div className="grid gap-2.5">
      <p className="m-0 text-micro font-500 text-ink-3">{t('setup.server.encrypted')}</p>
      <RadioGroup
        value={kind}
        aria-label={t('setup.server.title')}
        className="gap-2.5"
        onValueChange={(value) => cloud?.onKind(value === 'cloud' ? 'cloud' : 'own')}
      >
        {showCloud && !cloud && (
          <ChoiceCard
            value="cloud"
            id={`${id}-cloud`}
            disabled
            title={t('setup.server.cloud')}
            badge={<Badge>{t('setup.server.soon')}</Badge>}
            description={t('setup.server.cloudHint')}
          />
        )}
        {showCloud && cloud && (
          <ChoiceCard
            value="cloud"
            id={`${id}-cloud`}
            selected={kind === 'cloud'}
            title={t('setup.server.cloud')}
            description={t('setup.server.cloudHint')}
          >
            {kind === 'cloud' &&
              (cloud.mode === 'voucher' ? (
                <div className="mt-3.5">
                  <VoucherField
                    id={`${id}-voucher`}
                    value={cloud.voucher}
                    onChange={cloud.onVoucher}
                    after={
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="justify-self-start"
                        onClick={() => cloud.onMode('code')}
                      >
                        {t('setup.server.haveCode')}
                      </Button>
                    }
                  />
                </div>
              ) : (
                <>
                  <CodeField state={state} id={`${id}-cloud`} />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="mt-1.5"
                    onClick={() => cloud.onMode('voucher')}
                  >
                    {t('setup.server.haveVoucher')}
                  </Button>
                </>
              ))}
          </ChoiceCard>
        )}
        <ChoiceCard value="own" id={`${id}-own`} selected={kind === 'own'} title={t('setup.server.own')}>
          {kind === 'own' && <CodeField state={state} id={id} />}
        </ChoiceCard>
      </RadioGroup>
    </div>
  );
}
```

Imports: `Button` from `@/components/ui/button`, `VoucherField`, and `type HostedMode, type ServerKind` from `@/utils/sync-setup`.

- [ ] **Step 5: The dialog.** Replace `SyncSetupDialog.tsx` with:

```tsx
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { RecoveryKit, SyncAccount } from '@shared/schema';
import { useDeviceSyncAccount, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useHostedAccess, useHostedOffered } from '@/hooks/use-hosted-access';
import { translateApiError } from '@/lib/translate-api-error';
import { useServerChoice } from '@/hooks/use-server-choice';
import { NewKitDialog } from '@/components/settings/sync/NewKitDialog';
import { RecoveryKitPanel } from '@/components/settings/sync/RecoveryKitPanel';
import { InsecureNotice, ServerChoice } from '@/components/settings/sync/ServerChoice';
import { SyncPasswordDialog } from '@/components/settings/sync/SyncPasswordDialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { defaultDeviceKey } from '@/utils/sync-devices';
import { afterSetup } from '@/utils/sync-kit';
import {
  SETUP_STEPS,
  accountQueryEnabled,
  hostOf,
  serverStepReady,
  type HostedMode,
  type ServerKind,
  type SetupStep,
} from '@/utils/sync-setup';

interface SyncSetupDialogProps {
  /** Mounted only while open: closing unmounts it, which also forgets the kit. */
  onClose: () => void;
  /** "Přidat druhé zařízení" on the done screen: the caller replaces this dialog with the add-device one. */
  onAddDevice: () => void;
}

/**
 * First-device setup (design §5): the server (an own server's connection code; with the hosted
 * flag, Moony cloud by a voucher or its connection code; a kept or half-set-up Moony cloud account
 * is offered as "continue"), the recovery kit (print, save or copy it before "Sadu mám,
 * pokračovat"), then this device's name; then "Synchronizace je zapnutá". When the sync server
 * already held another kit, the person goes straight to "Vytvořit novou sadu". Nothing here pays.
 */
export function SyncSetupDialog({ onClose, onAddDevice }: SyncSetupDialogProps) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { data: status } = useDeviceSyncStatus();
  const offered = useHostedOffered();
  // Moony cloud is chosen first while it is offered, until the person picks
  const [chosenKind, setKind] = useState<ServerKind | null>(null);
  const kind: ServerKind = chosenKind ?? (offered ? 'cloud' : 'own');
  const [hostedMode, setHostedMode] = useState<HostedMode>('voucher');
  const [voucher, setVoucher] = useState('');
  const [step, setStep] = useState<SetupStep>(SETUP_STEPS[0]);
  const accountQuery = useDeviceSyncAccount({ enabled: accountQueryEnabled(step) });
  const { connectOwnServer, hostedSetup, prepareRecoveryKit, prepareKitWithPassword, finishSetup } =
    useDeviceSyncMutations();

  const choice = useServerChoice('connectionCode', 'setup');
  /** Setup was started with this server before (the dialog was closed): continue with it. */
  const resumeAddress = status?.phase === 'settingUp' ? status.serverAddress : null;
  const resumeHosted = status?.phase === 'settingUp' && !status.ownServer;
  // The Moony cloud account this profile knows: the one kept when sync went off
  const hostedAccess = useHostedAccess(status?.phase === 'off');
  const kept =
    status?.phase === 'off' && hostedAccess.data && !hostedAccess.data.connected
      ? hostedAccess.data
      : null;
  const [otherServer, setOtherServer] = useState(false);
  const resuming = resumeAddress !== null && !otherServer;
  const keptShown = kept !== null && !otherServer;
  /** The resumed server is plain http: the warning is shown and acknowledged again. */
  const resumeInsecure = resuming && !resumeHosted && status?.serverInsecure === true;
  /** Why the server step could not go on (a refused voucher, a revoked code, no access), translated. */
  const [connectError, setConnectError] = useState<string | null>(null);
  const [createdNumber, setCreatedNumber] = useState<string | null>(null);
  const [kit, setKit] = useState<RecoveryKit | null>(null);
  /** The person closed the password question: the kit step waits for "Show the kit". */
  const [kitPromptClosed, setKitPromptClosed] = useState(false);
  /** The kit left the screen (expired, copy window over): the question says so. */
  const [kitAskedAgain, setKitAskedAgain] = useState(false);
  const [kitKept, setKitKept] = useState(false);
  /** Sync is on: the done screen, or (the server's own kit beat this setup) the new-kit dialog. */
  const [finished, setFinished] = useState<'done' | 'newKit' | null>(null);
  const [deviceName, setDeviceName] = useState(() => t(`setup.defaultName.${defaultDeviceKey()}`));

  const toastError = (error: unknown) =>
    toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });

  // Step 2 asks the device password before it shows the kit (audit M11), every time the kit has
  // left the screen.
  const askingForKit = step === 'kit' && !kit && !kitPromptClosed;
  // Continuing forgets the kit (state and mutation result): nothing later in setup reads it, the
  // device step needs only `kitKept`. No re-ask, unlike `dropKit`.
  const leaveKitStep = () => {
    prepareRecoveryKit.reset();
    setKit(null);
    setStep('device');
  };
  const dropKit = () => {
    prepareRecoveryKit.reset();
    setKit(null);
    setKitPromptClosed(false);
    setKitAskedAgain(true);
  };

  // The kit holds the vault key: when the dialog closes it leaves the mutation's result too.
  const resetPreparedKit = prepareRecoveryKit.reset;
  useEffect(() => resetPreparedKit, [resetPreparedKit]);
  // The connection code and the voucher leave the mutations' state with the dialog too.
  const resetConnection = connectOwnServer.reset;
  useEffect(() => resetConnection, [resetConnection]);
  const resetHosted = hostedSetup.reset;
  useEffect(() => resetHosted, [resetHosted]);

  /** A different account than the one shown: whatever was prepared for the old one is void. */
  const forgetKit = () => {
    prepareRecoveryKit.reset();
    setKit(null);
    setKitPromptClosed(false);
    setKitAskedAgain(false);
    setKitKept(false);
  };
  const adopt = (account: SyncAccount) => {
    if (account.accountNumber !== createdNumber) forgetKit();
    setCreatedNumber(account.accountNumber);
  };

  const handleServer = async () => {
    setConnectError(null);
    try {
      if (keptShown || (resuming && resumeHosted)) {
        // The Moony cloud account this profile knows, asked whether it may still sync
        adopt(await hostedSetup.mutateAsync(undefined));
      } else if (resuming) {
        if (resumeInsecure && !choice.acknowledged) return;
        // A server that does not answer is its own message; only "not active" is "blocked".
        const { data: current } = await accountQuery.refetch({ throwOnError: true });
        if (!current?.active) {
          setConnectError(tc('validation.syncAccountBlocked'));
          return;
        }
      } else if (kind === 'cloud' && hostedMode === 'voucher') {
        adopt(await hostedSetup.mutateAsync(voucher.trim()));
        // The voucher is spent: it does not stay in the field
        setVoucher('');
      } else {
        adopt(await connectOwnServer.mutateAsync(choice.input.trim()));
        // The code carries the account: it does not stay in the field once it was used
        choice.setInput('');
      }
      setStep('kit');
    } catch (error) {
      setConnectError(translateApiError(error as Error, tc));
    }
  };

  const handleFinish = async () => {
    try {
      const done = await finishSetup.mutateAsync({ deviceName: deviceName.trim() });
      // No usable kit after setup (the server held another): make one at once
      setFinished(afterSetup(done));
    } catch (error) {
      toastError(error);
    }
  };

  const stepNumber = SETUP_STEPS.indexOf(step) + 1;
  const busy = connectOwnServer.isPending || hostedSetup.isPending || finishSetup.isPending;

  let primary: { label: string; onClick: () => void; disabled?: boolean; loading?: boolean };
  switch (step) {
    case 'server':
      primary = {
        label: t('setup.account.continue'),
        onClick: handleServer,
        loading:
          connectOwnServer.isPending ||
          hostedSetup.isPending ||
          (resuming && !resumeHosted && accountQuery.isFetching),
        disabled: !serverStepReady({
          kept: keptShown,
          resuming,
          resumeHosted,
          resumeBlocked: resumeInsecure && !choice.acknowledged,
          kind,
          hostedMode,
          voucher,
          codeReady: choice.ready,
        }),
      };
      break;
    case 'kit':
      primary = {
        label: t('setup.kit.continue'),
        onClick: leaveKitStep,
        disabled: !kitKept,
      };
      break;
    default:
      primary = {
        label: t('setup.device.turnOn'),
        onClick: handleFinish,
        loading: finishSetup.isPending,
        disabled: deviceName.trim() === '',
      };
  }

  if (finished === 'newKit') return <NewKitDialog missing onClose={onClose} />;
  if (finished === 'done') {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{t('setup.done.title')}</DialogTitle>
            <DialogDescription>{t('setup.done.body')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('setup.done.later')}
            </Button>
            <Button
              type="button"
              className="h-auto min-h-control whitespace-normal py-1.5"
              onClick={onAddDevice}
            >
              {t('setup.done.addDevice')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const chooseOther = () => {
    setOtherServer(true);
    choice.setAcknowledged(false);
    setConnectError(null);
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
        <DialogContent className="max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{t('setup.title')}</DialogTitle>
            <DialogDescription>
              {t('setup.step', { current: stepNumber, total: SETUP_STEPS.length })}
              {' · '}
              {t(
                step === 'server'
                  ? 'setup.server.title'
                  : step === 'kit'
                    ? 'setup.kit.stepTitle'
                    : 'setup.device.description'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            {step === 'server' && (
              <>
                {keptShown ? (
                  <div className="grid justify-items-start gap-2">
                    <p className="m-0 text-body text-ink-2">{t('setup.server.hostedKept')}</p>
                    <Button type="button" variant="ghost" size="sm" onClick={chooseOther}>
                      {t('setup.server.otherServer')}
                    </Button>
                  </div>
                ) : resuming ? (
                  <div className="grid justify-items-start gap-2">
                    <p className="m-0 text-body text-ink-2">
                      {resumeHosted
                        ? t('setup.server.hostedResume')
                        : t('setup.server.resume', { host: hostOf(resumeAddress ?? '') })}
                    </p>
                    <Button type="button" variant="ghost" size="sm" onClick={chooseOther}>
                      {resumeHosted ? t('setup.server.otherServer') : t('setup.server.other')}
                    </Button>
                    {resumeInsecure && (
                      <InsecureNotice
                        id="sync-server-resume"
                        acknowledged={choice.acknowledged}
                        onChange={choice.setAcknowledged}
                      />
                    )}
                  </div>
                ) : (
                  <ServerChoice
                    state={choice}
                    id="sync-server"
                    showCloud
                    cloud={
                      offered
                        ? {
                            kind,
                            onKind: (next) => {
                              setKind(next);
                              setConnectError(null);
                            },
                            mode: hostedMode,
                            onMode: setHostedMode,
                            voucher,
                            onVoucher: setVoucher,
                          }
                        : undefined
                    }
                  />
                )}
                {connectError && (
                  <p className="m-0 text-micro font-500 text-loss" role="alert">
                    {connectError}
                  </p>
                )}
              </>
            )}

            {step === 'kit' &&
              (kit ? (
                <>
                  <p className="m-0 text-body text-ink-2">{t('setup.kit.intro')}</p>
                  <RecoveryKitPanel
                    kit={kit}
                    onKept={() => setKitKept(true)}
                    onPasswordRequired={dropKit}
                    onExpired={dropKit}
                  />
                  <p className="m-0 text-micro font-500 text-ink-3">{t('setup.kit.shownOnce')}</p>
                  {!kitKept && (
                    <p className="m-0 text-micro font-500 text-ink-4">{t('setup.kit.keepFirst')}</p>
                  )}
                </>
              ) : (
                <div className="grid justify-items-start gap-2">
                  <p className="m-0 text-body text-ink-3">
                    {kitAskedAgain ? t('showKit.again') : t('showKit.description')}
                  </p>
                  <Button type="button" variant="outline" onClick={() => setKitPromptClosed(false)}>
                    {t('showKit.confirm')}
                  </Button>
                </div>
              ))}

            {step === 'device' && (
              <div className="grid gap-1.5">
                <Label htmlFor="sync-device-name">{t('setup.device.name')}</Label>
                <Input
                  id="sync-device-name"
                  value={deviceName}
                  maxLength={60}
                  onChange={(event) => setDeviceName(event.target.value)}
                />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {t('setup.cancel')}
            </Button>
            <Button
              type="button"
              className="h-auto min-h-control whitespace-normal py-1.5"
              onClick={primary.onClick}
              disabled={primary.disabled}
              loading={primary.loading}
            >
              {primary.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {askingForKit && (
        <SyncPasswordDialog
          title={t('showKit.title')}
          description={kitAskedAgain ? t('showKit.again') : t('showKit.description')}
          confirmLabel={t('showKit.confirm')}
          closeOnSuccess={false}
          onSubmit={async (password) => {
            setKit(await prepareKitWithPassword(password));
            setKitAskedAgain(false);
          }}
          onClose={() => setKitPromptClosed(true)}
        />
      )}
    </>
  );
}
```

(Removed against today: the account and pay steps, `createAccount`, `startCheckout`, the plan switch, the account-number box and its copy button. Their wrappers and commands stay for a later part; nothing calls them.)

- [ ] **Step 6: Gates**

Run: `npm run typecheck && npm run lint && npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/components/settings/sync src/utils/sync-setup.ts src/utils/sync-setup.test.ts src/mobile/components/sync/SetupSheet.tsx
git commit -m "feat(sync): Moony cloud in the desktop setup, by voucher, code or the kept account"
```

---

### Task 11: The desktop sync screen, the top bar, the storage line and deleting the account

**Files:**
- Create: `src/hooks/use-access-text.ts` (also used by the phone in Task 12)
- Create: `src/components/settings/sync/HostedAccessRow.tsx`, `HostedAccessNotice.tsx`, `RedeemVoucherDialog.tsx`
- Modify: `src/components/settings/sync/SyncStatusCard.tsx`, `SyncProblemAlert.tsx`, `SyncDangerCard.tsx`
- Delete: `src/components/settings/sync/SyncRenewDialog.tsx`
- Modify: `src/components/settings/storage/StorageSeams.tsx`, `StorageServerBlock.tsx`

**Interfaces:**
- Consumes (Task 8): `accessNotice`, `accessLine`, `planKey`, `storageActionKey`, `serverLevel`. (Task 9): `useHostedAccess`, `useHostedOffered`, `useDeviceSyncMutations().{redeemVoucher, deleteHostedAccount}`. (Task 10): `VoucherField`. Existing: `SettingsRow`, `ChangeServerDialog`, `TurnOffSyncDialog`, `SyncPasswordDialog`, `Alert`/`AlertActions`.
- Produces:
  - `useAccessText(): { day(seconds: number): string; plan(access: SyncHostedAccess): string; line(access: SyncHostedAccess): string }`
  - `HostedAccessRow()`, `HostedAccessNotice({ status }: { status: SyncStatus })`, `RedeemVoucherDialog({ onClose }: { onClose: () => void })`
  - `StorageServerActions({ usage, status }: { usage: SyncServerUsage; status: SyncStatus })` (was `{ usage }`)

The top bar needs no change of its own: its sync label comes from `syncState` (`indicator.accessEnded` since Task 8), as does the desktop sidebar's sync section.

- [ ] **Step 1: The shared wording.** Create `src/hooks/use-access-text.ts`:

```ts
import { useTranslation } from 'react-i18next';
import type { SyncHostedAccess } from '@shared/schema';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';
import { accessLine, planKey } from '@/utils/hosted-access';
import { secondsToDate } from '@/utils/sync-status';

/**
 * Moony cloud's access in words, the same on the desktop and the phone (design §5): dates are the
 * person's local day of the instant (`dateStyle: 'long'`), sizes as the storage card shows them.
 */
export function useAccessText() {
  const { t } = useTranslation('deviceSync');
  const fmt = useFormat();
  /** A day in the person's time zone; '' for a date that cannot be shown. */
  const day = (seconds: number): string => {
    const when = secondsToDate(seconds);
    return when ? fmt.date(when, { dateStyle: 'long' }) : '';
  };
  /** "Plus · <size>": the plan and its size, as far as the server says them. */
  const plan = (access: SyncHostedAccess): string => {
    const key = planKey(access.plan);
    return [
      key ? t(key) : null,
      access.quotaBytes !== null ? formatBytes(access.quotaBytes, fmt.locale) : null,
    ]
      .filter((part): part is string => part !== null)
      .join(' · ');
  };
  /** "Given until 10 December 2027", or "Ended … · The server copy is deleted …". */
  const line = (access: SyncHostedAccess): string =>
    accessLine(access)
      .map((part) => ('at' in part ? t(part.key, { date: day(part.at) }) : t(part.key)))
      .join(' · ');
  return { day, plan, line };
}
```

- [ ] **Step 2: The voucher dialog.** Create `src/components/settings/sync/RedeemVoucherDialog.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useAccessText } from '@/hooks/use-access-text';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { translateApiError } from '@/lib/translate-api-error';
import { VoucherField } from '@/components/settings/sync/VoucherField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { voucherProblem } from '@/utils/hosted-access';

/**
 * "Uplatnit poukaz" on the Moony cloud account this profile syncs with (design §1 C; desktop only,
 * opened only while vouchers are offered). A refusal is said under the field; success says until
 * when access now runs.
 */
export function RedeemVoucherDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { redeemVoucher } = useDeviceSyncMutations();
  const { day } = useAccessText();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The code leaves the mutation's state with the dialog
  const resetRedeem = redeemVoucher.reset;
  useEffect(() => resetRedeem, [resetRedeem]);
  const ready = code.trim() !== '' && voucherProblem(code) === null;

  const submit = async () => {
    setError(null);
    try {
      const access = await redeemVoucher.mutateAsync(code.trim());
      toast(
        access.endsAt !== null
          ? t('voucher.successUntil', { date: day(access.endsAt) })
          : t('voucher.successNoEnd')
      );
      onClose();
    } catch (failure) {
      setError(translateApiError(failure as Error, tc));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !redeemVoucher.isPending && onClose()}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t('voucher.title')}</DialogTitle>
          <DialogDescription>{t('voucher.description')}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) void submit();
          }}
        >
          <VoucherField
            id="sync-redeem-voucher"
            value={code}
            onChange={(value) => {
              setCode(value);
              setError(null);
            }}
          />
          {error && (
            <p className="m-0 text-micro font-500 text-loss" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={redeemVoucher.isPending}
            >
              {t('setup.cancel')}
            </Button>
            <Button type="submit" disabled={!ready} loading={redeemVoucher.isPending}>
              {t('voucher.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 3: The access row.** Create `src/components/settings/sync/HostedAccessRow.tsx`:

```tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccessText } from '@/hooks/use-access-text';
import { useHostedAccess, useHostedOffered } from '@/hooks/use-hosted-access';
import { SettingsRow } from '@/components/settings/SettingsCard';
import { RedeemVoucherDialog } from '@/components/settings/sync/RedeemVoucherDialog';
import { Button } from '@/components/ui/button';

/**
 * Settings → Synchronizace of a Moony cloud profile (design §5): one row, "Moony cloud · plan ·
 * size" and what holds (given until, no end, ended with the deletion date, no access yet), and
 * "Uplatnit poukaz…" while vouchers are offered. Nothing until the server answered. Rendered only
 * for a Moony cloud profile (`!status.ownServer`).
 */
export function HostedAccessRow() {
  const { t } = useTranslation('deviceSync');
  const { data: access } = useHostedAccess(true);
  const offered = useHostedOffered();
  const text = useAccessText();
  const [redeeming, setRedeeming] = useState(false);
  if (!access) return null;
  const plan = text.plan(access);
  return (
    <>
      <SettingsRow
        label={plan ? `${t('setup.server.cloud')} · ${plan}` : t('setup.server.cloud')}
        hint={text.line(access)}
      >
        {offered && (
          <Button type="button" variant="outline" onClick={() => setRedeeming(true)}>
            {t('access.redeem')}
          </Button>
        )}
      </SettingsRow>
      {redeeming && <RedeemVoucherDialog onClose={() => setRedeeming(false)} />}
    </>
  );
}
```

- [ ] **Step 4: The notices.** Create `src/components/settings/sync/HostedAccessNotice.tsx`:

```tsx
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Info } from 'lucide-react';
import type { SyncStatus } from '@shared/schema';
import { useAccessText } from '@/hooks/use-access-text';
import { useHostedAccess, useHostedOffered } from '@/hooks/use-hosted-access';
import { ChangeServerDialog } from '@/components/settings/sync/ChangeServerDialog';
import { RedeemVoucherDialog } from '@/components/settings/sync/RedeemVoucherDialog';
import { TurnOffSyncDialog } from '@/components/settings/sync/TurnOffSyncDialog';
import { Alert, AlertActions, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { accessNotice } from '@/utils/hosted-access';

type Open = 'redeem' | 'changeServer' | 'turnOff' | null;

/**
 * The notice of a Moony cloud profile on the desktop (design §1 B): access ends soon (quiet), or
 * it ended (red; the server copy stays readable until the deletion date) with what part 1 can do:
 * redeem a voucher (while offered), move to an own server (today's change of address), turn sync
 * off. A deleted server copy is the problem alert's (`vaultGone`). The dialogs live here, outside
 * the box, so a notice that clears does not take an open dialog with it.
 */
export function HostedAccessNotice({ status }: { status: SyncStatus }) {
  const { t } = useTranslation('deviceSync');
  const offered = useHostedOffered();
  const { data: access } = useHostedAccess(!status.ownServer);
  const { day } = useAccessText();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const notice = accessNotice(status, access, Math.floor(Date.now() / 1000));

  let box: ReactNode = null;
  if (notice?.kind === 'endsSoon') {
    box = (
      <Alert data-testid="access-ends-soon">
        <Info />
        <AlertTitle>{t('access.endsSoon.title', { date: day(notice.endsAt) })}</AlertTitle>
        <AlertDescription>
          {t('access.endsSoon.body', { deletes: day(notice.deletesAt) })}
        </AlertDescription>
        {offered && (
          <AlertActions>
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen('redeem')}>
              {t('access.redeem')}
            </Button>
          </AlertActions>
        )}
      </Alert>
    );
  } else if (notice?.kind === 'ended') {
    const deletes = notice.deletesAt !== null ? day(notice.deletesAt) : '';
    box = (
      <Alert variant="destructive" data-testid="access-ended">
        <AlertTriangle />
        <AlertTitle>{t('access.ended.title')}</AlertTitle>
        <AlertDescription>
          {deletes ? t('access.ended.body', { date: deletes }) : t('access.ended.bodyNoDate')}
        </AlertDescription>
        <AlertActions className="flex-wrap">
          {offered && (
            <Button type="button" size="sm" onClick={() => setOpen('redeem')}>
              {t('access.redeem')}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen('changeServer')}>
            {t('access.ended.toOwnServer')}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen('turnOff')}>
            {t('turnOff.confirm')}
          </Button>
        </AlertActions>
      </Alert>
    );
  }

  return (
    <>
      {box}
      {open === 'redeem' && <RedeemVoucherDialog onClose={close} />}
      {open === 'changeServer' && <ChangeServerDialog onClose={close} />}
      {open === 'turnOff' && <TurnOffSyncDialog onClose={close} />}
    </>
  );
}
```

- [ ] **Step 5: The sync card and the problem alert.**
  - `SyncStatusCard.tsx`: after `<SyncProblemAlert status={status} onRejoin={onRejoin} />` add `<HostedAccessNotice status={status} />`; replace the block `{!status.ownServer && paidUntil && ( <SettingsRow label={t('status.subscription')} … /> )}` with `{!status.ownServer && <HostedAccessRow />}`; remove the now unused `paidUntil` constant (keep `secondsToDate` for `clockAheadUntil`).
  - `SyncProblemAlert.tsx`: `type Open` loses `'renew'`; remove `{open === 'renew' && <SyncRenewDialog onClose={close} />}` and its import; in `ProblemBox`, right after `if (!problem) return null;` add:

```tsx
  // Moony cloud's ended access is HostedAccessNotice's, with what part 1 can do
  if (problem === 'lapsed' && !status.ownServer) return null;
```

  and in `case 'turnOffOrRetry':` replace `body = t('alert.vaultGone.text');` with:

```tsx
      if (status.ownServer) {
        body = t('alert.vaultGone.text');
      } else {
        // Moony cloud deleted its copy (90 days after access ended, or the account was deleted)
        title = t('access.deleted.title');
        body = t('access.deleted.body');
      }
```

  Remove the now unused `deletesAt` constant of `ProblemBox` if nothing else reads it.
  - Delete `src/components/settings/sync/SyncRenewDialog.tsx` (`git rm`); it called the closed checkout. `grep -rn SyncRenewDialog src` must print nothing.

- [ ] **Step 6: Leaving.** In `SyncDangerCard.tsx`:

```tsx
  const { deleteSyncedData, deleteHostedAccount } = useDeviceSyncMutations();
  const { data: status } = useDeviceSyncStatus();
  /** A Moony cloud profile: turning off keeps the account, deleting deletes the account (design §1 D). */
  const hosted = status !== undefined && !status.ownServer;
  const deleteAfterwards = t(
    status?.ownServer ? 'delete.afterwardsOwnServer' : 'delete.afterwards'
  );
  const resetDelete = deleteSyncedData.reset;
  useEffect(() => resetDelete, [resetDelete]);
  const resetHostedDelete = deleteHostedAccount.reset;
  useEffect(() => resetHostedDelete, [resetHostedDelete]);
```

  The turn-off row's hint becomes `hosted ? t('turnOff.hintHosted') : t('turnOff.hint')`; the delete row's label and button become `hosted ? t('hostedDelete.button') : t('delete.button')`, its hint's first part `hosted ? t('hostedDelete.hint') : t('delete.hint')`; and the dialog:

```tsx
      {open === 'delete' &&
        (hosted ? (
          <SyncPasswordDialog
            needsServer
            title={t('hostedDelete.title')}
            description={t('hostedDelete.description')}
            confirmLabel={t('hostedDelete.confirm')}
            destructive
            onSubmit={async (password) => {
              await deleteHostedAccount.mutateAsync(password);
              toast(t('hostedDelete.success'));
            }}
            onClose={close}
          />
        ) : (
          <SyncPasswordDialog
            needsServer
            title={t('delete.title')}
            description={`${t('delete.description')} ${deleteAfterwards}`}
            confirmLabel={t('delete.confirm')}
            destructive
            onSubmit={async (password) => {
              await deleteSyncedData.mutateAsync(password);
              toast(t('delete.success'));
            }}
            onClose={close}
          />
        ))}
```

  Update the component's doc: "…turn it off here (a Moony cloud account stays), delete what the sync server keeps (on Moony cloud: the account with it). Moving to an own server is the server row's "Změnit" (today's change of address)."

- [ ] **Step 7: The storage card's named place (design §1 E).** Replace `StorageServerActions` in `StorageSeams.tsx`:

```tsx
/**
 * A named place of the storage card (storage spec §3): under the sync server's block. Since cloud
 * flows part 1 (design §1 E): on Moony cloud near or at the limit, one line of what can be done
 * (free space, or redeem a voucher for a larger plan) and "Uplatnit poukaz…", while vouchers are
 * offered (`storageActionKey`). Nothing on an own server. Desktop only: the phone offers nothing
 * that buys.
 */
export function StorageServerActions({
  usage,
  status,
}: {
  usage: SyncServerUsage;
  status: SyncStatus;
}) {
  const { t } = useTranslation('settings');
  const { t: tSync } = useTranslation('deviceSync');
  const offered = useHostedOffered();
  const [redeeming, setRedeeming] = useState(false);
  const key = storageActionKey(status.ownServer, serverLevel(usage, status.attachments), offered);
  if (key === null) return null;
  return (
    <div
      className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
      data-testid="storage-hosted-actions"
    >
      <p className="m-0 text-micro font-500 text-ink-3">{t(key)}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => setRedeeming(true)}>
        {tSync('access.redeem')}
      </Button>
      {redeeming && <RedeemVoucherDialog onClose={() => setRedeeming(false)} />}
    </div>
  );
}
```

  (imports: `useState`, `useTranslation`, `SyncStatus`, `useHostedOffered`, `RedeemVoucherDialog`, `Button`, `serverLevel`, `storageActionKey`). `StorageFullActions` keeps rendering nothing; its doc adds "Moony cloud's action sits under the server block (`StorageServerActions`), so near and full share one place." In `StorageServerBlock.tsx`: `<StorageServerActions usage={usage} status={status} />`.

- [ ] **Step 8: Gates**

Run: `npm run typecheck && npm run lint && npm test`
Expected: PASS. `grep -rn "startCheckout\|createAccount" src --include=*.tsx` prints nothing outside `src/lib/tauri-api.ts` and `use-device-sync-mutations.ts`.

- [ ] **Step 9: Commit**

```bash
git add -A src/components/settings src/hooks/use-access-text.ts
git commit -m "feat(sync): Moony cloud access, notices, vouchers and deletion on the desktop"
```

---

### Task 12: The phone

**Files:**
- Modify: `src/mobile/components/sync/ServerChoiceBlock.tsx` (the found line)
- Modify: `src/mobile/components/sync/SetupSheet.tsx` (resume and kept account)
- Modify: `src/mobile/components/sync/SyncStatusBlock.tsx` (row, notices, the problem alert)
- Modify: `src/mobile/pages/settings/SyncSection.tsx` (turn-off and delete rows)
- Create: `src/mobile/no-voucher.test.ts`

**Interfaces:**
- Consumes (Task 8): `accessNotice`. (Task 9): `useHostedAccess`, `useDeviceSyncMutations().{hostedSetup, deleteHostedAccount}`. (Task 11): `useAccessText`. Existing: `KeyValueRow`, `InlineAlert`.
- Produces: no new exports. The phone never imports `VoucherField`, `RedeemVoucherDialog` or `redeemVoucher`, never passes a voucher to `hostedSetup`, and shows no `access.redeem` (the gate below).

What the phone does (design §1, §5): accepts a Moony cloud code in the existing field and names it; continues a half-set-up or kept Moony cloud account; shows the access row and the notices without anything that buys; deletes the Moony cloud account (deleting is not buying). The setup's hint keeps saying the code comes from whoever runs the sync server and never names where a Moony cloud code comes from.

- [ ] **Step 1: The gate first.** Create `src/mobile/no-voucher.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

// The phone never offers a voucher (owner, cloud flows part 1): store rules allow a free app that
// accompanies a cloud service only without purchases or calls to buy inside it. The phone shows
// the access; vouchers are redeemed on the desktop.
//
// The frontend tsconfig has no Node typings, so fs is imported through a variable specifier and
// typed by hand (the pattern of src/index.test.ts).
type Dirent = { name: string; isDirectory(): boolean; isFile(): boolean };
type Fs = {
  readdirSync(url: URL, options: { withFileTypes: true }): Dirent[];
  readFileSync(url: URL, encoding: 'utf8'): string;
};
const fsSpecifier = 'node:fs';
const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as Fs;

const ROOT = new URL('./', import.meta.url);

/** Every non-test `.ts` / `.tsx` file below `dir`, as a path relative to src/mobile/. */
function sources(dir: URL, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      out.push(...sources(new URL(`${entry.name}/`, dir), `${prefix}${entry.name}/`));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(`${prefix}${entry.name}`);
    }
  }
  return out.sort();
}

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['a voucher redemption', /\bredeemVoucher\b/],
  ['the desktop voucher field or dialog', /\bVoucherField\b|\bRedeemVoucherDialog\b/],
  ['a voucher passed to setup', /hostedSetup\.mutateAsync\((?!undefined\))/],
  [
    'a voucher string',
    /['"`](?:voucher\.|access\.redeem|setup\.server\.(?:haveVoucher|voucherLabel|voucherHint))/,
  ],
];

describe('the phone offers no voucher', () => {
  it.each(sources(ROOT))('%s', (path) => {
    const text = readFileSync(new URL(path, ROOT), 'utf8');
    for (const [what, pattern] of FORBIDDEN) {
      expect(pattern.test(text), `${path} contains ${what}`).toBe(false);
    }
  });
});
```

Run: `npx vitest run src/mobile/no-voucher.test.ts` → PASS already (nothing on the phone uses them); it guards the steps below and later work.

- [ ] **Step 2: The found line.** In `ServerChoiceBlock.tsx`'s `ServerStatusLine`, the found text becomes `check.hosted ? t('setup.server.hostedFound') : t('setup.server.found', { version: check.version })`.

- [ ] **Step 3: Setup.** In `SetupSheet.tsx`:
  - take `hostedSetup` from `useDeviceSyncMutations()` and reset it on unmount like `connectOwnServer` (`const resetHosted = hostedSetup.reset; useEffect(() => resetHosted, [resetHosted]);`);
  - `resumeAddress` drops its own-server condition: `status?.phase === 'settingUp' ? status.serverAddress : null`; add `const resumeHosted = status?.phase === 'settingUp' && !status.ownServer;` and make `resumeInsecure` `resuming && !resumeHosted && status?.serverInsecure === true`;
  - the kept account: `const hostedAccess = useHostedAccess(status?.phase === 'off'); const keptShown = status?.phase === 'off' && hostedAccess.data != null && !hostedAccess.data.connected && !otherServer;`
  - `handleServer` starts with:

```tsx
      if (keptShown || (resuming && resumeHosted)) {
        // The Moony cloud account this profile knows, asked whether it may still sync
        const account = await hostedSetup.mutateAsync(undefined);
        if (account.accountNumber !== createdNumber) forgetKit();
        setCreatedNumber(account.accountNumber);
      } else if (resuming) {
```

    (the rest of the existing branches unchanged);
  - the server step's primary: `loading: connectOwnServer.isPending || hostedSetup.isPending || (resuming && !resumeHosted && accountQuery.isFetching)`, `disabled: keptShown || (resuming && resumeHosted) ? false : resuming ? resumeInsecure && !choice.acknowledged : !choice.ready`; `busy` adds `hostedSetup.isPending`;
  - the server step's body: before the `resuming ? …` branch, a `keptShown` branch with `<p className="m-0 text-m-lead text-ink-2">{t('setup.server.hostedKept')}</p>` and the existing ghost button's markup labelled `t('setup.server.otherServer')`, which sets `setOtherServer(true)`; in the resuming branch the text is `resumeHosted ? t('setup.server.hostedResume') : t('setup.server.resume', { host: hostOf(resumeAddress ?? '') })` and the button label `resumeHosted ? t('setup.server.otherServer') : t('setup.server.other')`.

- [ ] **Step 4: The sync screen.** In `SyncStatusBlock.tsx`:
  - in `SyncStatusBlock`: `const { data: access } = useHostedAccess(!status.ownServer); const text = useAccessText(); const notice = accessNotice(status, access, now);` (after `now` is computed; import `Info` and `AlertTriangle` from `lucide-react` if the file does not yet);
  - after `<SyncNotices status={status} />`:

```tsx
      {notice?.kind === 'endsSoon' && (
        <InlineAlert icon={Info} title={t('access.endsSoon.title', { date: text.day(notice.endsAt) })}>
          {t('access.endsSoon.body', { deletes: text.day(notice.deletesAt) })}
        </InlineAlert>
      )}
      {notice?.kind === 'ended' && (
        <InlineAlert icon={AlertTriangle} title={t('access.ended.title')}>
          {notice.deletesAt !== null && text.day(notice.deletesAt)
            ? t('access.ended.body', { date: text.day(notice.deletesAt) })
            : t('access.ended.bodyNoDate')}
        </InlineAlert>
      )}
```

    (an ended access offers nothing to do on the phone beyond the existing "Vypnout synchronizaci" of the danger rows: no renewal, no voucher);
  - in the card, after the server row:

```tsx
        {!status.ownServer && access && (
          <KeyValueRow
            label={t('setup.server.cloud')}
            value={text.plan(access) || t('setup.server.cloud')}
            sub={text.line(access)}
            wrap
          />
        )}
```

  - in `ProblemAlert`: after its "no problem" early return add `if (status.problem === 'lapsed' && !status.ownServer) return null;` (the notice above says it), and in `case 'turnOffOrRetry':` use `status.ownServer ? t('alert.vaultGone.text') : t('access.deleted.body')` for `body` and, when not own, `title = t('access.deleted.title')`;
  - update the component doc: "…a Moony cloud profile also shows its access (plan, size, end) and the access notices, without anything that buys (design §5)."

- [ ] **Step 5: Leaving.** In `src/mobile/pages/settings/SyncSection.tsx` (the rows near `deleteAfterwards`): add `const hosted = status !== undefined && !status.ownServer;`; the turn-off row's sub is `hosted ? t('turnOff.hintHosted') : <today's sub>`; the delete row's title, its sheet's title, description and confirm label come from `hostedDelete.*` when `hosted`, and its submit calls `deleteHostedAccount.mutateAsync(password)` then toasts `t('hostedDelete.success')` (else today's `deleteSyncedData` path unchanged). Take `deleteHostedAccount` from `useDeviceSyncMutations()`.

- [ ] **Step 6: Gates**

Run: `npm run typecheck && npm run lint && npm test`
Expected: PASS, `no-voucher.test.ts` included.

- [ ] **Step 7: Commit**

```bash
git add src/mobile
git commit -m "feat(mobile): Moony cloud codes, access and deletion on the phone, without vouchers"
```

---

### Task 13: Records — ADR, privacy, changelog, deprecations, overview, playbook

**Files:**
- Create: `docs/architecture/decisions/0040-hosted-sync-part-1.md`; modify `docs/architecture/decisions/README.md` (index row)
- Modify: `PRIVACY.md` ("Device sync (optional)")
- Modify: `CHANGELOG.md` (`## [Unreleased]` → `### Added`)
- Modify: `docs/DEPRECATED.md` ("Retired with device sync")
- Modify: `docs/architecture/overview.md` (the device sync paragraph)
- Modify: `docs/playbooks/add-tauri-command.md`
- Modify: `docs/specs/2026-12-11-cloud-flows-part-1-design.md` (status line)

No code. Everything below must stay free of prices, payment providers, tax and operations detail.

- [ ] **Step 1: The ADR.** Create `docs/architecture/decisions/0040-hosted-sync-part-1.md`:

```markdown
# 0040. Moony cloud, part 1: hosted accounts before payments

Date: 2026-12-11

## Status

Accepted. Builds on 0029 (own sync servers and connection codes), 0035 (sync released for own
servers) and 0039 (the server's usage on demand, notices once per device). Design:
`docs/specs/2026-12-11-cloud-flows-part-1-design.md`; plan:
`docs/plans/2026-12-11-cloud-flows-part-1-plan.md`. Implementation: `services/sync/hosted.rs`,
`services/sync/access_notice.rs`, `services/sync/server.rs` (`check_server`),
`commands/sync_hosted.rs`.

## Context

Moony cloud is a sync server the project runs. It speaks the sync protocol like an own server and
adds accounts that the operator gives away, vouchers, an access state per account and deleting
one's own account. Payments do not exist yet. A store rejects an app that shows a choice that
cannot be used, and the phone apps may not sell or point at buying.

Rejected: storing the kind of server in a new column (a migration for what the stored address
already says, and `docs/DEPRECATED.md` retires recognising a server by its answers at run time);
reading the access in every sync round (ADR 0039's reasoning: a request per round on every device
for one row); deriving "access ended" only from a write's `402` (a device with nothing to send only
reads, which stays allowed, and would never know).

## Decision

1. **Moony cloud is its address.** `relay::http::is_hosted_address` (the constant
   `DEFAULT_RELAY_URL`, or `MOONY_HOSTED_URL` in a debug build) decides it everywhere
   (`SyncStatus.ownServer`). When a connection code is entered, the server's `mode` must agree:
   `cloud` only at that address, `self_hosted` only elsewhere.
2. **One flag for the sign-up.** `feature::HOSTED_RELEASED` (off) gates the Moony cloud card in
   the desktop setup and every voucher command; a debug build has it on unless
   `MOONY_DEV_HOSTED=0`. A Moony cloud connection code, the access row, the notices and deleting
   the account are not gated.
3. **The access is asked on demand** (`sync_hosted_access`): the `billing` of
   `GET /v1/accounts/me`, read loosely (any source but "none" and "gift" is paid; an unknown state
   makes the answer unreadable, never an error).
4. **"Access ended" is the engine's word or the vault's end:** a write met `402`, or the vault's
   end that the last round read is past. One notification when it ends and one when a round
   succeeds after it with a known end ahead, once per episode and device (Local `app_config` key
   `sync.access_ended_since`).
5. **The account outlives turning sync off.** Its number is kept in the Local `app_config` key
   `sync.hosted_account`; a later setup continues with it. Deleting the account
   (`DELETE /v1/accounts/me` with the profile's current token) forgets it.
6. **Vouchers only on the desktop.** A new account is created only with a voucher and stored before
   the voucher is tried, so a mistyped code reuses it.

## Consequences

- No migration. A profile on Moony cloud is recognised by every build that knows the address.
- The production address must be final before the flag goes on: a Recovery Kit made on Moony cloud
  does not carry the address.
- A device that neither writes nor reads the vault in a round learns of an ended access at its next
  round that reads the vault's info.
- The checkout and account-creation commands of the old cloud design stay registered but unused;
  the renew dialog that called checkout is gone (`docs/DEPRECATED.md`).
```

Add to `README.md`'s table: `| [0040](0040-hosted-sync-part-1.md) | Moony cloud, part 1: hosted accounts before payments | 2026-12-11 | Accepted; builds on 0029, 0039 |`.

- [ ] **Step 2: Privacy.** In `PRIVACY.md`, replace the sentence "The Moony cloud, a server run by the project, does not exist yet: the desktop setup shows it as a choice that cannot be picked, and the phone app does not show it." with "Moony cloud is a sync server run by the project (see below)." and add, after the bullet "**Turning it off** …":

```markdown
**Moony cloud.** A sync server run by the project, for people who receive a connection code or a
voucher from it; nothing can be bought in this version. Your data reach it end-to-end encrypted,
exactly as on an own server, and it sees what an own server sees (above). For your account it
also keeps: the account number, where your access came from (given by the project or a voucher,
and which voucher), your plan's size, when your access ends, and how many profiles and bytes it
last saw for you. It keeps no name for an account made in the app. When your access ends, your
encrypted data stay readable on the server for 90 days and are then deleted with the account;
"Delete data in Moony cloud" in the app deletes them at once, for every device. Turning sync off on
one device keeps your account number on that device, so you can turn sync on again later.
```

- [ ] **Step 3: Changelog.** Under `## [Unreleased]` → `### Added`, first bullet:

```markdown
- **Moony cloud, before payments.** A connection code from Moony cloud now works in the sync setup on the computer and the phone. The sync screen shows your access (the plan, until when it runs, and the day the server deletes its copy after it ends), a notice when access ends soon or has ended, and one notification when sync stops and when it runs again. On the computer you can redeem a voucher, also as a way in during setup. Turning sync off keeps your account; "Delete data in Moony cloud" deletes it. The phone shows the access and never offers a voucher.
```

- [ ] **Step 4: Deprecations.** In `docs/DEPRECATED.md`, "Retired with device sync", add a row:

```markdown
| `SyncRenewDialog` and the `renew` action of a lapsed subscription (`problemAction`), which opened a checkout on the default relay | The checkout route of Moony cloud answers 503 until payments exist; an ended Moony cloud access offers a voucher, a move to an own server or turning sync off | `HostedAccessNotice` (desktop) and the access notice of `SyncStatusBlock` (phone), from `utils/hosted-access.ts` (ADR 0040) |
```

- [ ] **Step 5: Overview and playbook.** In `docs/architecture/overview.md`, in the device sync paragraph, after "(the Moony cloud is a disabled choice in the setup)" add: "A second flag, `HOSTED_RELEASED` (ADR 0040), offers Moony cloud's sign-up (its setup card and vouchers); off in release builds, on in debug builds unless `MOONY_DEV_HOSTED=0`; `MOONY_HOSTED_URL` points a debug build at a development Moony cloud." In `docs/playbooks/add-tauri-command.md`, after the step that writes the command, add: "**A sync command** (`commands/sync*.rs`) starts with `require_feature()?`, or `require_feature_outside_demo()?` when it sets sync up, pairs, joins or syncs, within its first three statements, and is counted in `every_sync_command_checks_the_flag_first` (`commands/sync.rs`: the file list, the registered prefixes, the count and `DEMO_GATED`)."

- [ ] **Step 6: The design's status.** In `docs/specs/2026-12-11-cloud-flows-part-1-design.md`, the status line becomes "Status: **approved** (owner, <date of the ruling>); built per the plan. See ADR 0040." — only after the owner's ruling on the open questions; until then leave it.

- [ ] **Step 7: Check and commit**

Run: `npm run format:check && git add docs PRIVACY.md CHANGELOG.md && git diff --cached -U0 | grep '^+' | grep -iwE 'str[i]pe|v[a]t|d[p]h|t[a]x|e[u]r|usd|czk'; git diff --cached -U0 | grep '^+' | grep -P '\x{20AC}|\x{24}[0-9]'`
Expected: format passes; both greps print nothing (no provider, tax word, currency or amount was added).

```bash
git commit -m "docs: ADR 0040, privacy and changelog for Moony cloud part 1"
```

---

### Task 14: Verification

**Files:** none changed unless a check fails (fix it in a new commit in the area that owns it).

- [ ] **Step 1: Frontend gates**

Run: `npm run lint && npm run typecheck && npm run format:check && npm test`
Expected: all PASS (the locale parity gate and `no-voucher.test.ts` included).

- [ ] **Step 2: Rust gates, filtered** — one after another, never the whole `cargo test`:

```bash
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --lib services::sync::feature
cargo test --lib services::sync::relay
cargo test --lib services::sync::error
cargo test --lib services::sync::access_notice
cargo test --lib services::sync::state
cargo test --lib services::sync::usage
cargo test --lib services::sync::storage_notice
cargo test --lib services::sync::engine::status
cargo test --lib services::sync::engine::tests::server
cargo test --lib services::sync::engine::tests::setup
cargo test --lib services::sync::engine::tests::hosted
cargo test --lib services::sync::engine::tests::server_address
cargo test --lib services::sync::registry
cargo test --lib models::sync
cargo test --lib commands::sync
MOONY_DEV_SYNC=1 MOONY_RELAY_URL=http://127.0.0.1:8787 MOONY_DEV_HOSTED=1 MOONY_HOSTED_URL=http://127.0.0.1:8788 cargo test --release --lib services::sync::feature
```

Expected: PASS.

- [ ] **Step 3: The drift detector**

Run: `cd src-tauri && cargo test generate_bindings -- --ignored && git diff --exit-code ../shared/generated-types.ts`
Expected: PASS, no diff.

- [ ] **Step 4: Public-safety scan of the branch**

Run: `git diff feat/storage-overview -U0 | grep '^+' | grep -iwE 'str[i]pe|v[a]t|d[p]h|t[a]x|e[u]r|usd|czk|price|prices'; git diff feat/storage-overview -U0 | grep '^+' | grep -P '\x{20AC}|\x{24}[0-9]'`
Expected: both print nothing: no line this branch adds names a payment provider, tax, a currency, a price or an amount.

- [ ] **Step 5: Live checks left to a human** (they need a running Moony cloud stack — the hosted service with a sync server 1.1 behind it — reachable at `MOONY_HOSTED_URL`, its admin to give accounts and vouchers, and a demo-free test profile, never the owner's real one):
  1. Desktop debug build, flag on: setup shows Moony cloud first; a voucher of the admin's creates the account, the Kit and device steps follow, sync runs; a mistyped voucher says "no such voucher" and a second try with the right code does not create a second account (admin's account list).
  2. Desktop: "Mám připojovací kód" with a code the admin gave away: found line "Moony cloud nalezen", setup finishes. The same code typed into the own-server card works too.
  3. Flag off (`MOONY_DEV_HOSTED=0`): the setup shows today's disabled "Připravujeme" card; a Moony cloud code still works in the own-server field; no "Uplatnit poukaz…" anywhere.
  4. Sync screen: the row "Moony cloud · Základní · <the plan's size>" with "Darováno do …"; an account given without an end says "Bez data konce"; the admin sets the end 10 days ahead: the quiet notice with both dates; "Uplatnit poukaz…" extends it and the row changes.
  5. The admin ends the access: on the next rounds the red notice with the deletion date, the top bar "Přístup skončil", one system notification; on a second device that only reads, the same after its next vault read. A voucher brings sync back: one "runs again" notification, once.
  6. Turn sync off on the desktop: the danger row says the account stays; setup then offers "continue" with the kept account and finishes without a code.
  7. "Smazat data v Moony cloudu" with the password: the account is gone in the admin; the other device shows "Kopie v Moony cloudu byla smazána". With the server's self-delete setting off: the refusal is shown and nothing changes.
  8. Storage card near the limit (admin: a small plan): the line and "Uplatnit poukaz…" under the server block; an own server shows neither.
  9. Phone (simulator, phone shell): the code is accepted and named; the row and the notices show; there is no voucher field or redeem button anywhere; the delete row deletes the account. At 320 pt width in English, Czech, German and Japanese nothing is cut.
  10. Dark mode on both shells for the new alerts and rows.

- [ ] **Step 6: Report.** What was checked live, what is owed (the list above, Windows and Linux notifications, Android), and that nothing is pushed.

---

## Self-review (performed while writing)

**Spec coverage** (`docs/specs/2026-12-11-cloud-flows-part-1-design.md`):
- §1 A, a Moony cloud code accepted on desktop and phone, recognised and remembered → Task 1 (`is_hosted_address`, `ownServer`), Task 3 (`check_server`, `connect_own_server`), Task 6 (`sync_check_server`), Task 10 Step 4 (found line, both fields), Task 12 Steps 2–3.
- §1 B, the access row and notices on the sync screen, the top bar and the phone → Task 4 (`hosted_access`), Task 8 (`accessLine`, `accessNotice`, `accessEnded`, `syncState` `accessEnded`), Task 11 Steps 3–5, Task 12 Step 4; notifications once per episode and device → Task 5, Task 9 Steps 3–5.
- §1 C, vouchers on the desktop on an account and as a way in; errors per the wire; never on the phone → Tasks 2, 4, 6, 10, 11 Step 2; the phone gate → Task 12 Step 1.
- §1 D, turning off keeps the account; delete with the password and the three refusals; move to an own server stays today's path → Task 3 Step 6, Task 4 (`delete_account`), Task 6, Task 11 Steps 4 and 6 ("Přejít na vlastní server…" opens `ChangeServerDialog`), Task 12 Step 5.
- §1 E, the storage card's named place → Task 8 (`storageActionKey`), Task 11 Step 7; nothing on the phone.
- §1 F, ten locales, ADR, privacy, changelog → Tasks 7 and 13.
- §2, one flag; a code not gated; B, D, E only for Moony cloud → Task 1, Task 6 (`require_hosted_offer`), Tasks 10–12 (`useHostedOffered`, `!ownServer`).
- §3, the wire contract → Task 2 (reading, two calls, error codes), Task 4 (account creation, kept account, 404 account).
- §4, how the app reads it → Tasks 1, 3, 4, 5, 8.
- §5, what a person sees → Tasks 10–12.

**Placeholder scan:** no "TBD", "TODO", "implement later", "similar to Task N". Two steps describe edits in prose where the file's surrounding code was not quoted (Task 12 Steps 3 and 5; Task 11 Steps 5–6): each names the exact expression to replace and gives the replacement. `DEFAULT_RELAY_URL` is a deliberate, named placeholder (open question 1).

**Type consistency:** `SyncAccessSource/State/Plan`, `AccountBilling` (Task 2) feed `access_of` and `SyncHostedAccess` (Task 4) and the TS mirror (Task 6); `SyncHostedAccess { connected, source, plan, state, endsAt, deletesAt, quotaBytes }` is the same in Rust, `schema.ts`, `hosted-access.ts` and its tests; `SyncAccessNotice { kind }` and `ACCESS_NOTICE_IDS: Record<SyncAccessNoticeKind, number>` match (Tasks 5, 6, 8, 9); `SyncServerCheck.hosted` (Task 3) is read in Tasks 10 and 12; `hostedSetup(voucher?: string)`, `redeemVoucher(code)`, `deleteHostedAccount(password)` match between Task 6's wrappers and Task 9's mutations; `accessNoticeKey(status, now)` and `accessNotice(status, access, now)` match between Tasks 8, 9, 11 and 12; `ServerStepState`, `HostedMode`, `SETUP_STEPS`, `accountQueryEnabled(step)` match between Task 10's util, dialog and the phone sheet; the Rust command names match `lib.rs`, the flag test (count 52, `DEMO_GATED` 14) and `tauri-api.ts`. Every `deviceSync`/`common`/`settings` key used in Tasks 8–12 is in Task 7.

## Deviations and open questions

For each: what this plan chose, why, and what the alternative costs. The owner rules before the build.

1. **The production address.** The plan keeps the one existing constant `DEFAULT_RELAY_URL` (already in the public code, the Moony cloud address of the earlier cloud design) and marks it as a placeholder. A new constant beside it would split "the default relay" (plain-http ban, Kits that omit the address) from "Moony cloud". **It must be final before the flag goes on**: a Recovery Kit made on Moony cloud does not carry the address, so a later change strands those Kits. Owner: confirm the address, or name it now.
2. **The development override.** A new `MOONY_HOSTED_URL`, not the existing `MOONY_RELAY_URL`: earlier plans point `MOONY_RELAY_URL` at a local own server for phone and pairing runs, and reusing it would make those read as Moony cloud. Cost: one more variable (CI sets both in the release-build test).
3. **The flag's name and reach.** `HOSTED_RELEASED` / `MOONY_DEV_HOSTED` / `hosted_offered()`, gating the setup card and every voucher command. With it off, the setup still shows today's disabled "Připravujeme" card (the owner's call of 2026-11-22). The brief says a release must not show a choice that cannot be used: owner, hide that card in release builds too (one line: `showCloud={offered}`)?
4. **Where the voucher sits in the setup.** Inside the Moony cloud card of the server step (part 1 has no plan step), with "Mám připojovací kód" switching the card to the code field. The visual reference puts "Mám poukaz" under the plan step. Alternative: a separate voucher step — one more step and a stepper change for one field.
5. **Two code fields.** Both the Moony cloud card (code mode) and the own-server card accept either kind of code; the backend decides by the server's answer and its address. Alternative: only the own-server field accepts both and the Moony cloud card takes vouchers only — simpler, but a person with a Moony cloud code would look for it under "own server".
6. **An account that never had access.** It cannot sync: the server refuses a profile on it. The setup says "Tento účet v Moony cloudu zatím nemá přístup." A voucher-created account is stored before the voucher is tried and reused on the next try; the hosted service removes accounts that never had access after its own days, after which the app says "už neexistuje" and the next try starts a new one. Alternative: check the voucher before creating the account — needs a server route that checks a code without an account (the website has one, the app does not).
7. **What the phone says to a person without a code.** Nothing new: the field's hint still says the code comes from whoever runs the sync server, and the phone never says where a Moony cloud code comes from (store rules). The visual reference shows a second phone card "Moony cloud — I have a connection code"; it leads to the same field. Owner: add that card (ungated, it sells nothing)?
8. **`already_subscribed`.** Cannot happen in part 1 (no paid subscriptions). Worded "A voucher cannot be redeemed on an account with a subscription." Whether a voucher should instead apply after a subscription is a stage-2 question.
9. **Dates.** Shown as the person's local day of the instant (`endsAt` is an instant: the redemption time plus months), so an end at 23:30 UTC reads as the next day in Central Europe. Alternative: UTC days (as the milestones' "whole UTC days") — the same day on every device, but a day off from the person's clock near midnight.
10. **"Ends soon" and the deletion date before the end.** From 14 days before `endsAt`; before access ends the deletion date is computed in the app as the end plus 90 days (the server sends `deletesAt` only once it ended). If the server's retention ever differs, the "ends soon" sentence is wrong until the end.
11. **"Access ended" from the vault's end.** A write's `402` alone would miss a device with nothing to send, so the vault's end as the last round read it counts too (Rust and TS share the rule). Such a device learns it at the next round that reads the vault's info, not at once.
12. **Plan labels.** `basic` → "Základní / Basic", `plus` → "Plus" in every language; an unknown plan is shown by its size only. Owner: name them.
13. **The deleted copy** is the existing "vault gone" pause worded for Moony cloud ("Vypnout synchronizaci" / "Zkusit znovu"); the visual reference shows sync already off with one sentence. Turning sync off by itself on a `404` would be new engine behaviour.
14. **Deleting on the phone.** The phone's delete row deletes the Moony cloud account too (deleting is not buying; stores expect account deletion to be possible in the app). `403 managed_by_operator` shows "Tento server nedovoluje smazat účet z aplikace." and changes nothing; there is no fallback to deleting only the vault.
15. **Names kept from the old design.** `sync_connect_own_server` / `connect_own_server` now take a Moony cloud code too; renaming them (`…_with_code`) touches the flag test, `lib.rs`, the wrappers and many tests, so it is left. `sync_create_account`, `sync_start_checkout` and their `setup.account.*` / `setup.pay.*` / `renew.*` strings stay unused until payments are designed. Owner: remove them now?
16. **Notifications say no date.** The two notifications carry no deletion date (a sentence fragment joined across languages reads badly); the sync screen shows it.
17. **A redemption before the server applies it.** The hosted service applies a voucher to the sync server within a minute; a setup finished in that window can meet a `402` on the first write. Setup refuses such an account up front ("Přístup se na serveru ještě nastavuje"), but a voucher redeemed on an ended account may leave one round paused until then.
