# Moony Cloud Flows, Part 2 (Plans and Payments) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person buys and manages a Moony cloud plan from the desktop app (a plan step and a payment step in setup; subscribe, renew, change plan and manage from the sync screen and the storage card), and every device shows the paid states (trial, active, payment failed, cancelled, ended) as facts; the phone never buys, manages or points at buying.

**Architecture:** The account answer's `billing` is read whole (three more states, the interval, the renewal and the last retry). Moony cloud's payment routes get their own relay trait (`PaymentRelay`: plans, checkout, portal), spoken only by `HttpRelay` and the fake; the old `Relay::checkout` and everything around it is removed, not kept beside it. A new service `services/sync/payments.rs` holds every rule: whether plans are on sale (the server's `checkout` feature), the checkout on the account this profile knows (creating and storing one for a new person, as part 1's voucher does), the portal, and the check of the payment page's address, which Rust opens itself. Three thin commands (desktop only, hosted flag, demo-gated) expose them. On the screens, pure rules (`utils/hosted-access.ts`, `utils/hosted-plans.ts`) word every state and decide the actions; `useAccessText` stays the one owner of the wording for both shells; desktop components add a plan picker, a payment wait (4 s, 15 min), a buy dialog and a change-plan dialog.

**Tech Stack:** Rust (Tauri 2, rusqlite/SQLCipher, tokio, reqwest through `services/sync/relay/http.rs`, `tauri-plugin-opener`), React 19 + TypeScript (TanStack Query, react-i18next), Vitest.

**Spec:** docs/specs/2026-12-12-cloud-flows-part-2-design.md (decisions §2, wire contract §3, how the app reads it §4, what a person sees §5). Background: docs/specs/2026-12-11-cloud-flows-part-1-design.md with its "As built", ADR 0040, ADR 0039; part 1's rulings H1–H15 stand.

**Working tree:** the git worktree on branch `feat/cloud-payments` (cut from `feat/cloud-flows`). Every path below is relative to its root. One implementer at a time (the pre-commit hook checks the whole tree). Never push. **No database migration** (decision 13): nothing new is stored; the account, its address and the kept account are part 1's, and the payment wait lives in the dialog's state.

## Global Constraints

- **The repository is public.** No price, amount, cost, margin or tax note in code, tests, comments, strings, docs or commit messages; tests use the neutral amounts 100 / 1000 / 200 / 2000 (minor units, currency `EUR`) and the sizes 1_000_000 / 5_000_000. No private repository name or path, no private host name.
- **No provider name in the interface (design §2.6).** Strings say "payment page" / "platební stránka" / "subscription page"; the provider's domain lives only in `payments::PAY_HOSTS` (code) and is named in prose only by `PRIVACY.md` and ADR 0041. Tests build provider addresses from `PAY_HOSTS[0]`, never from a literal.
- **Buying, managing and changing a plan are offered only when all three hold:** the desktop, `feature::hosted_offered()`, and Moony cloud's `GET /v1/server` listing `"checkout"` (`SyncHostedPlans.checkout`). Without them the app is part 1's, and every paid state is still shown.
- **`feature::HOSTED_RELEASED` stays `false`.** Nothing in this plan changes it.
- **The phone never calls `sync_hosted_plans`, `sync_hosted_checkout` or `sync_hosted_portal`, never shows a price, a plan choice, a buy / manage / change action, a link or a hint of where to buy.** Rust refuses the three commands on `cfg!(mobile)`; the Vitest gate `src/mobile/no-voucher.test.ts` (Task 13) refuses the code.
- **The app holds no price, size or trial length**: they come from `GET /v1/plans`. Plan labels stay `access.plan.basic` / `access.plan.plus`; any other id is shown as the id itself (`planLabel`).
- **Payment page addresses** are opened only by Rust, only after `payments::pay_page_allowed`, and never logged, returned to the web view or put in an error.
- **The wait:** `PAY_POLL_MS = 4_000`, `PAY_WAIT_MS = 15 * 60_000`; the text never promises seconds.
- **Days are UTC days** (part 1 ruling H1) for `renewsAt`, `endsAt`, `retryUntil`, `deletesAt`: always through `useAccessText().day`.
- **Each fact once** (ruling H11): a notice's date leaves the row; the rule lives in `accessLineBesideNotice`, used through `useAccessText().line`.
- **No new system notification, no top-bar change.**
- AGENTS.md rule 1: `invoke()` only in `src/lib/tauri-api.ts`.
- AGENTS.md rules 2/3: every wire change follows the 7 steps of `docs/standards/type-contract.md`; per-field `#[serde(rename = "camelCase")]`, never `rename_all`; register new types in `src-tauri/src/bindings.rs`; regenerate with `cd src-tauri && cargo test generate_bindings -- --ignored`; hand-mirror into `shared/schema.ts`. `u64`/`i64` → `number`.
- AGENTS.md rules 4/5: thin commands; rules in `services/sync/payments.rs` and `services/sync/hosted.rs`; `AppError` / `SyncError`, never `Result<_, String>`; `InsertCheckout::validate()` before any network call; no `.unwrap()` outside tests.
- AGENTS.md rule 7: these queries and mutations touch no finance data; they refresh the sync state and the access (`HOSTED_ACCESS_KEY`), as part 1's do.
- AGENTS.md rule 8: every user-facing string lands in all ten locales (`en, cs, de, es, it, nb, pl, sv, ja, zh`) in the task that adds it (Tasks 4, 5 and 7); "sync server", never "relay"; "Moony cloud" untranslated.
- AGENTS.md rule 9: `docs/DEPRECATED.md` checked: the old checkout (`SyncRenewDialog`, the setup's pay step, `sync_start_checkout`) is listed there as removed; this plan finishes removing its last pieces and replaces them with one path.
- AGENTS.md rule 10: amounts from the server are integers in the currency's minor unit, formatted with `Intl.NumberFormat` (`formatMinorAmount`); times are unix seconds.
- Sync rules (`docs/standards/rust-backend.md` §12): network only through `relay/http.rs`; tests use `relay/fake.rs`; never hold the database across a network call (`setup::on_db` per step); relay errors travel as `SyncError` until the command boundary (`commands::sync::app_error`).
- UI: `docs/design-system/README.md` only (`Dialog`, `ChoiceCard` in a `RadioGroup`, `Segmented`, `Alert`, `SettingsRow`, `Button`; phone `InlineAlert`, `SettingsRow`). No colour literals, no new visual language.
- Gates of every task: `npm run lint && npm run typecheck`, the task's filtered `npx vitest run <files>`, `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings` (when Rust changed) and the task's filtered `cargo test --lib <module path>` runs. **Never run the whole `cargo test`** (about 30 minutes) and never pipe `cargo` through `head`; the one whole-suite run is the controller's, after Task 15. Each task ends with one Conventional Commit whose message ends with the `Co-Authored-By:` line the implementer's own session instructions give. No push.

---

## File map

| Path | Responsibility |
|---|---|
| `src-tauri/src/models/sync.rs` | `SyncBillingInterval`, three more `SyncAccessState` values, `SyncHostedAccess.{interval,renewsAt,retryUntil}`, `SyncPortalFlow`, `SyncHostedPlan(s)`, `InsertCheckout`; removes `SyncPlan`, `CheckoutTarget` |
| `src-tauri/src/services/sync/relay/mod.rs` | `AccountBilling` whole, `PlanOffer`, `ServerInfo.checkout`, `RelayError::NoSubscription`, `PaymentRelay`; removes `CheckoutPlan` and `Relay::checkout` |
| `src-tauri/src/services/sync/relay/http.rs`, `relay/http/payment_tests.rs` | reading the billing and the plans, the checkout and portal routes |
| `src-tauri/src/services/sync/relay/fake.rs` | the fake plays the plans, checkout, portal and a confirmed payment |
| `src-tauri/src/services/sync/payments.rs`, `engine/tests/payments.rs` | `PAY_HOSTS`, `pay_page_allowed`, `hosted_plans`, `checkout_page`, `portal_page` |
| `src-tauri/src/services/sync/feature.rs`, `.github/workflows/ci.yml` | `MOONY_HOSTED_PAY_ORIGIN` (debug only) |
| `src-tauri/src/services/sync/{hosted.rs,setup.rs,error.rs}` | access fields; removal of the old checkout; `NoSubscription` mapping |
| `src-tauri/src/commands/sync_hosted.rs`, `commands/sync.rs`, `lib.rs`, `bindings.rs` | three commands; scan 55 → 54 → 57, demo-gated 15 → 14 → 17 |
| `shared/schema.ts`, `shared/generated-types.ts`, `src/lib/tauri-api.ts` | the wire mirror and wrappers |
| `src/utils/hosted-access.ts`, `src/utils/hosted-plans.ts`, `src/hooks/use-access-text.ts` | wording and rules, both shells (hosted-plans: desktop only) |
| `src/hooks/use-hosted-plans.ts`, `src/hooks/use-device-sync-mutations.ts` | plans query, the wait, the portal, the two mutations |
| `src/utils/sync-setup.ts`, `src/components/settings/sync/{ServerChoice,SyncSetupDialog,HostedPlanPicker,PaymentWaitPanel}.tsx` | setup's plan and payment steps |
| `src/components/settings/sync/{HostedAccessRow,HostedAccessNotice,BuyPlanDialog,ChangePlanDialog,SyncDangerCard}.tsx` | the desktop sync screen |
| `src/utils/storage-overview.ts`, `src/components/settings/storage/StorageSeams.tsx` | the storage card's actions |
| `src/mobile/components/sync/SyncStatusBlock.tsx`, `src/mobile/pages/settings/SyncSection.tsx`, `src/mobile/no-voucher.test.ts` | the phone |
| `src/i18n/locales/*/{deviceSync,settings,common}.json` | ten languages |
| `docs/architecture/decisions/0041-hosted-sync-part-2-payments.md`, `PRIVACY.md`, `CHANGELOG.md`, `docs/DEPRECATED.md`, `docs/architecture/overview.md`, `docs/playbooks/{release,release-ios,add-tauri-command}.md` | records |

---

### Task 1: Commit the design and this plan

**Files:**
- Add: `docs/specs/2026-12-12-cloud-flows-part-2-design.md`, `docs/plans/2026-12-12-cloud-flows-part-2-plan.md`

**Interfaces:** none.

- [ ] **Step 1: Public-repository scan of the two files.** Run:
  `grep -n -i -E "€|¥|polar|vnl|192\.168|\.local\b" docs/specs/2026-12-12-cloud-flows-part-2-design.md docs/plans/2026-12-12-cloud-flows-part-2-plan.md`
  Expected: only the neutral test amounts of Task 8 (`€1.00`, `€10.00`, `1,00 €`, `¥100`, made from 100 / 1000 minor units) and the names of the old code Task 4 removes (`is_polar_checkout`, and `polar` in its invariant grep). The provider's domain appears once, as the value of the code constant `PAY_HOSTS` (Task 3); the ADR and privacy texts carry the placeholder «provider».
- [ ] **Step 2: Commit.**
  `git add docs/specs/2026-12-12-cloud-flows-part-2-design.md docs/plans/2026-12-12-cloud-flows-part-2-plan.md`
  `git commit -m "docs(sync): design and plan of Moony cloud in the app, part 2 (plans and payments)"`

---

### Task 2: The account answer carries the whole billing

**Files:**
- Modify: `src-tauri/src/models/sync.rs` (`SyncAccessState` around line 1076, `SyncAccessPlan` 1088, `SyncHostedAccess` 1104; new `SyncBillingInterval` above `SyncAccessSource`)
- Modify: `src-tauri/src/services/sync/relay/mod.rs` (`AccountBilling`, line 51)
- Modify: `src-tauri/src/services/sync/relay/http.rs` (`read_account_billing`, line 621)
- Modify: `src-tauri/src/services/sync/hosted.rs` (`access_of`, line 165)
- Modify: `src-tauri/src/services/sync/relay/fake.rs` (`no_access`, `running`, `end_access`, `set_paid_subscription`; new `set_billing`)
- Modify: `src-tauri/src/bindings.rs` (register `SyncBillingInterval` after `SyncAccessPlan`)
- Modify: `shared/schema.ts`, `shared/generated-types.ts` (regenerated)
- Modify: `src/utils/hosted-access.ts` (`runs`, the `accessLine` switch)
- Test: `src-tauri/src/services/sync/relay/http/hosted_tests.rs`, `src-tauri/src/services/sync/engine/tests/hosted.rs` (two `SyncHostedAccess` literals), `src/utils/hosted-access.test.ts`

**Interfaces:**
- Produces (Rust, `models::sync`): `enum SyncBillingInterval { Monthly /*"monthly"*/, Yearly /*"yearly"*/ }` with `fn as_wire(self) -> &'static str`; `SyncAccessState` = `None | Trialing | Active | PastDue | Canceling | Ended` (serde `none`, `trialing`, `active`, `pastDue`, `canceling`, `ended`) with `fn runs(self) -> bool`; `SyncAccessPlan::from_id(id: &str) -> SyncAccessPlan`; `SyncHostedAccess` gains `interval: Option<SyncBillingInterval>` (`interval`), `renews_at: Option<i64>` (`renewsAt`), `retry_until: Option<i64>` (`retryUntil`).
- Produces (Rust, relay): `AccountBilling` gains `interval: Option<SyncBillingInterval>`, `renews_at: Option<i64>`, `retry_until: Option<i64>`; `FakeRelay::set_billing(&self, account: &str, billing: AccountBilling)`.
- Produces (TS): `SyncBillingInterval = 'monthly' | 'yearly'`; `SyncAccessState = 'none' | 'trialing' | 'active' | 'pastDue' | 'canceling' | 'ended'`; `SyncHostedAccess` gains `interval: SyncBillingInterval | null; renewsAt: number | null; retryUntil: number | null`; `runs(state: SyncAccessState): boolean` in `src/utils/hosted-access.ts`.

- [ ] **Step 1: Failing Rust test.** In `relay/http/hosted_tests.rs`, extend the helper `billing(...)` so every case builds the new fields (`interval: None, renews_at: None, retry_until: None`) and add:

```rust
#[tokio::test]
async fn the_whole_billing_is_read_and_an_unknown_interval_only_loses_the_interval() {
    use SyncAccessPlan as P;
    use SyncAccessSource as S;
    use SyncAccessState as St;
    let full = |state: &str, interval: &str| {
        format!(
            r#","billing":{{"source":"card","plan":"basic","interval":{interval},"state":"{state}","renewsAt":1800000000,"endsAt":1810000000,"retryUntil":1805000000,"deletesAt":null}}"#
        )
    };
    for (state, expected) in [
        ("trialing", St::Trialing),
        ("active", St::Active),
        ("past_due", St::PastDue),
        ("canceling", St::Canceling),
        ("ended", St::Ended),
    ] {
        let (base, server) = serve_once(json_answer(
            "200 OK",
            &format!(r#"{{"paidUntil":1800000000,"active":true,"vaults":1{}}}"#, full(state, r#""yearly""#)),
        ));
        let billing = relay(&base).account_status(ACCOUNT).await.expect("status").billing.expect("billing");
        assert_eq!(billing.source, S::Paid, "{state}");
        assert_eq!(billing.plan, Some(P::Basic), "{state}");
        assert_eq!(billing.state, expected, "{state}");
        assert_eq!(billing.interval, Some(SyncBillingInterval::Yearly), "{state}");
        assert_eq!(billing.renews_at, Some(1_800_000_000), "{state}");
        assert_eq!(billing.retry_until, Some(1_805_000_000), "{state}");
        assert_eq!(billing.ends_at, Some(1_810_000_000), "{state}");
        server.join().expect("server");
    }
    // A period this app does not know: no interval, the rest stays readable.
    let (base, server) = serve_once(json_answer(
        "200 OK",
        &format!(r#"{{"paidUntil":1800000000,"active":true,"vaults":1{}}}"#, full("active", r#""weekly""#)),
    ));
    let billing = relay(&base).account_status(ACCOUNT).await.expect("status").billing.expect("billing");
    assert_eq!(billing.interval, None);
    assert_eq!(billing.state, St::Active);
    server.join().expect("server");
    // A renewal that is not a time makes the billing unreadable, as an end does (part 1).
    let (base, server) = serve_once(json_answer(
        "200 OK",
        r#"{"paidUntil":1800000000,"active":true,"vaults":1,"billing":{"source":"card","plan":"basic","state":"active","renewsAt":"soon","endsAt":null,"deletesAt":null}}"#,
    ));
    assert_eq!(relay(&base).account_status(ACCOUNT).await.expect("status").billing, None);
    server.join().expect("server");
}
```

  (`SyncBillingInterval` joins the file's `use crate::models::sync::{…}` line.) In `models/sync.rs`, add a test module beside `voucher_tests`:

```rust
#[cfg(test)]
mod access_state_tests {
    use super::{SyncAccessPlan, SyncAccessState, SyncBillingInterval};

    #[test]
    fn four_states_run_and_two_do_not() {
        use SyncAccessState as S;
        for state in [S::Trialing, S::Active, S::PastDue, S::Canceling] {
            assert!(state.runs(), "{state:?}");
        }
        assert!(!S::None.runs());
        assert!(!S::Ended.runs());
        assert_eq!(serde_json::to_string(&S::PastDue).expect("json"), r#""pastDue""#);
    }

    #[test]
    fn a_plan_id_names_a_known_plan_or_other() {
        assert_eq!(SyncAccessPlan::from_id("basic"), SyncAccessPlan::Basic);
        assert_eq!(SyncAccessPlan::from_id("plus"), SyncAccessPlan::Plus);
        assert_eq!(SyncAccessPlan::from_id("team"), SyncAccessPlan::Other);
        assert_eq!(SyncBillingInterval::Monthly.as_wire(), "monthly");
        assert_eq!(SyncBillingInterval::Yearly.as_wire(), "yearly");
    }
}
```

- [ ] **Step 2: Run, expect a compile failure** (the variants and fields do not exist):
  `cd src-tauri && cargo test --lib services::sync::relay::http::hosted_tests`
- [ ] **Step 3: Implementation.**
  - `models/sync.rs`: add above `SyncAccessSource`:

```rust
/// The billing period of a paid Moony cloud plan (`billing.interval`, and what a checkout asks
/// for; cloud flows part 2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SyncBillingInterval {
    #[serde(rename = "monthly")]
    Monthly,
    #[serde(rename = "yearly")]
    Yearly,
}

impl SyncBillingInterval {
    /// Its name on the wire.
    pub fn as_wire(self) -> &'static str {
        match self {
            SyncBillingInterval::Monthly => "monthly",
            SyncBillingInterval::Yearly => "yearly",
        }
    }
}
```

    Replace `SyncAccessState` with six variants (doc: "Whether a Moony cloud account may sync (`billing.state`): never had access; a paid plan in its free period; runs; the last payment failed and the provider retries (access runs); cancelled and running out (access runs); ended."), serde names `none`, `trialing`, `active`, `pastDue`, `canceling`, `ended`, plus:

```rust
impl SyncAccessState {
    /// Access runs: a free period, an active plan or gift, a failed payment being retried, or a
    /// cancelled plan running out.
    pub fn runs(self) -> bool {
        matches!(
            self,
            SyncAccessState::Trialing
                | SyncAccessState::Active
                | SyncAccessState::PastDue
                | SyncAccessState::Canceling
        )
    }
}

impl SyncAccessPlan {
    /// The plan an id names; `Other` for an id this app does not know.
    pub fn from_id(id: &str) -> Self {
        match id {
            "basic" => SyncAccessPlan::Basic,
            "plus" => SyncAccessPlan::Plus,
            _ => SyncAccessPlan::Other,
        }
    }
}
```

    `SyncHostedAccess` gains, after `deletes_at` (doc lines as in the Interfaces): `#[serde(rename = "interval")] pub interval: Option<SyncBillingInterval>`, `#[serde(rename = "renewsAt")] pub renews_at: Option<i64>`, `#[serde(rename = "retryUntil")] pub retry_until: Option<i64>`. Extend its doc comment: "`interval`, `renews_at` (the next charge; the end of the free period while trialing) and `retry_until` (the provider's last retry of a failed payment) come with a paid plan."
  - `relay/mod.rs`: `AccountBilling` gains the same three fields (`pub interval: Option<SyncBillingInterval>`, `pub renews_at: Option<i64>`, `pub retry_until: Option<i64>`); import `SyncBillingInterval` beside the other model types; its doc drops "The wire's other fields are not read" and says "read whole (cloud flows part 2)".
  - `relay/http.rs`, `read_account_billing`: the state match becomes `"none" => None, "trialing" => Trialing, "active" => Active, "past_due" => PastDue, "canceling" => Canceling, "ended" => Ended, _ => return None`; the plan uses `SyncAccessPlan::from_id(id)`; add before the `Some(AccountBilling {…})`:

```rust
    // Read loosely: a period this app does not know shows no price; it never hides the access.
    let interval = match billing.get("interval").and_then(serde_json::Value::as_str) {
        Some("monthly") => Some(SyncBillingInterval::Monthly),
        Some("yearly") => Some(SyncBillingInterval::Yearly),
        _ => None,
    };
```

    and build `AccountBilling { source, plan, plan_id, state, interval, renews_at: time("renewsAt")?, ends_at: time("endsAt")?, retry_until: time("retryUntil")?, deletes_at: time("deletesAt")? }`. Update the function's doc comment (the six states, the three new fields).
  - `hosted.rs`, `access_of`: add `interval: billing.interval,`, `renews_at: billing.renews_at.filter(|at| is_real_end(*at)),`, `retry_until: billing.retry_until.filter(|at| is_real_end(*at)),`. `inactive_key` stays as it is (`None` → no access, `Ended` → ended, any running state → not ready).
  - `relay/fake.rs`: `no_access`, `running`, `end_access` and `set_paid_subscription` construct the three new fields as `None`; add:

```rust
    /// The access `account` reports from now on (`billing`), as written; `paid_until` is not changed.
    pub fn set_billing(&self, account: &str, billing: AccountBilling) {
        self.lock().billing.insert(account.to_string(), billing);
    }
```

  - `engine/tests/hosted.rs`: the two `SyncHostedAccess { … }` literals (around lines 295 and 613) gain `interval: None, renews_at: None, retry_until: None`. Every other literal of `AccountBilling` or `SyncHostedAccess` the compiler names gets the same three `None`s.
  - `bindings.rs`: `types.register::<crate::models::SyncBillingInterval>();` after `SyncAccessPlan`. Run `cd src-tauri && cargo test generate_bindings -- --ignored`.
  - `shared/schema.ts`: add `/** The billing period of a paid Moony cloud plan. */ export type SyncBillingInterval = 'monthly' | 'yearly';` before `SyncAccessSource`; `SyncAccessState` becomes `'none' | 'trialing' | 'active' | 'pastDue' | 'canceling' | 'ended'` (doc: "never had access, a free period, runs, a failed payment being retried, cancelled and running out, or ended"); `SyncHostedAccess` gains

```ts
  /** A paid plan's billing period; `null` for a gift. */
  interval: SyncBillingInterval | null;
  /** The next charge (unix seconds); the end of the free period while trialing. */
  renewsAt: number | null;
  /** While a payment failed: the provider's last retry (unix seconds). */
  retryUntil: number | null;
```

  - `src/utils/hosted-access.ts`: add after `deletionAt`:

```ts
/** Access runs (Rust `SyncAccessState::runs`): a free period, active, a failed payment being retried, or cancelled and running out. */
export function runs(state: SyncAccessState): boolean {
  return state === 'trialing' || state === 'active' || state === 'pastDue' || state === 'canceling';
}
```

    (import `SyncAccessState` from `@shared/schema`), and in `accessLine` replace `case 'active':` with `case 'trialing':`, `case 'active':`, `case 'pastDue':`, `case 'canceling':` stacked over the same body (part 1's wording for a running access; Task 8 gives each its own line). Nothing else changes in this task.
  - `src/utils/hosted-access.test.ts`: the `access()` fixture gains `interval: null, renewsAt: null, retryUntil: null`; add:

```ts
describe('runs', () => {
  it('is true for the four running states only', () => {
    expect(['trialing', 'active', 'pastDue', 'canceling'].every((s) => runs(s as never))).toBe(true);
    expect(runs('none')).toBe(false);
    expect(runs('ended')).toBe(false);
  });

  it('reads every running state like a running access until each has its own line', () => {
    for (const state of ['trialing', 'pastDue', 'canceling'] as const) {
      expect(accessLine(access({ state, endsAt: now + D }))).toEqual([
        { key: 'access.givenUntil', at: now + D },
      ]);
    }
  });
});
```

- [ ] **Step 4: Run, expect pass.**
  `cd src-tauri && cargo test --lib services::sync::relay::http::hosted_tests && cargo test --lib models::sync && cargo test --lib services::sync::engine::tests::hosted && cargo test --lib services::sync::relay::fake`
  `cd src-tauri && cargo test generate_bindings -- --ignored && git diff --stat ../shared/generated-types.ts`
  `npx vitest run src/utils/hosted-access.test.ts src/utils/hosted-access-backend-pin.test.ts`
  `npm run typecheck && npm run lint` and `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings`
- [ ] **Step 5: Commit.** `feat(sync): the account answer carries the whole billing (trial, failed payment, cancelled, interval, renewal, last retry)`

---

### Task 3: The payment page check

**Files:**
- Create: `src-tauri/src/services/sync/payments.rs`; modify `src-tauri/src/services/sync/mod.rs` (`pub mod payments;` after `pub mod pairing;`)
- Modify: `src-tauri/src/services/sync/feature.rs` (the debug-only pay origin; header doc; release test)
- Modify: `.github/workflows/ci.yml` (step "Release builds ignore the sync dev variables": one more `env` line)

**Interfaces:**
- Produces: `payments::PAY_HOSTS: &[&str]`; `payments::pay_page_allowed(url: &str) -> bool`; `feature::PAY_ORIGIN_VARIABLE = "MOONY_HOSTED_PAY_ORIGIN"`; `feature::dev_pay_origin() -> Option<String>` (`None` in release builds).

- [ ] **Step 1: Failing tests.** Create `payments.rs` with only its module doc and these tests (the functions come in Step 3):

```rust
#[cfg(test)]
mod tests {
    use super::*;

    fn at(host_prefix: &str, rest: &str) -> String {
        format!("https://{host_prefix}{}{rest}", PAY_HOSTS[0])
    }

    #[test]
    fn a_payment_page_is_https_on_the_providers_domain_only() {
        for allowed in [
            at("checkout.", "/c/pay/cs_test_a1"),
            at("billing.", "/p/session/x"),
            at("", "/x"),
            at("CHECKOUT.", "/x"),
        ] {
            assert!(allowed_with(&allowed, None), "{allowed}");
        }
        let refused = [
            format!("http://checkout.{}/x", PAY_HOSTS[0]),
            format!("https://checkout.{}:8443/x", PAY_HOSTS[0]),
            format!("https://user@checkout.{}/x", PAY_HOSTS[0]),
            format!("https://user:pw@checkout.{}/x", PAY_HOSTS[0]),
            format!("https://{}.evil.example/x", PAY_HOSTS[0]),
            format!("https://checkout.{}.evil.example/x", PAY_HOSTS[0]),
            format!("https://evil{}/x", PAY_HOSTS[0]),
            format!("https://checkout.{}./x", PAY_HOSTS[0]),
            "https://127.0.0.1/x".to_string(),
            "https://[::1]/x".to_string(),
            "javascript:alert(1)".to_string(),
            "file:///etc/passwd".to_string(),
            "moony://open".to_string(),
            "not a url".to_string(),
            String::new(),
        ];
        for url in refused {
            assert!(!allowed_with(&url, None), "{url}");
        }
    }

    #[test]
    fn a_debug_origin_admits_exactly_that_origin() {
        let dev = Some("http://127.0.0.1:8789");
        assert!(allowed_with("http://127.0.0.1:8789/pay/x", dev));
        assert!(!allowed_with("http://127.0.0.1:8790/pay/x", dev));
        assert!(!allowed_with("http://localhost:8789/pay/x", dev));
        assert!(!allowed_with("http://user@127.0.0.1:8789/pay/x", dev));
        assert!(!allowed_with("http://127.0.0.1:8789/pay/x", Some("not a url")));
        assert!(!allowed_with("http://127.0.0.1:8789/pay/x", None));
        // The provider's pages stay allowed beside it.
        assert!(allowed_with(&at("checkout.", "/x"), dev));
    }
}
```

  In `feature.rs`, inside `#[cfg(not(debug_assertions))] fn a_release_build_offers_no_hosted_sign_up`, add `assert_eq!(dev_pay_origin(), None);` and `assert!(!crate::services::sync::payments::pay_page_allowed("http://127.0.0.1:8789/pay"));`; add a debug test:

```rust
    #[test]
    fn the_pay_origin_variable_has_its_own_name() {
        assert_eq!(PAY_ORIGIN_VARIABLE, "MOONY_HOSTED_PAY_ORIGIN");
        if std::env::var(PAY_ORIGIN_VARIABLE).is_err() && BUILT_PAY_ORIGIN.is_none() {
            assert_eq!(dev_pay_origin(), None);
        }
    }
```

- [ ] **Step 2: Run, expect a compile failure:** `cd src-tauri && cargo test --lib services::sync::payments`
- [ ] **Step 3: Implementation.**
  - `feature.rs`: below `HOSTED_URL_VARIABLE` add

```rust
/// The environment variable that lets a debug build open one more payment origin (a stand-in
/// payment page of a development stack on `http://127.0.0.1:<port>`; `payments::pay_page_allowed`).
pub const PAY_ORIGIN_VARIABLE: &str = "MOONY_HOSTED_PAY_ORIGIN";

/// `MOONY_HOSTED_PAY_ORIGIN` as it was when this debug binary was built.
#[cfg(debug_assertions)]
const BUILT_PAY_ORIGIN: Option<&str> = option_env!("MOONY_HOSTED_PAY_ORIGIN");
#[cfg(not(debug_assertions))]
const BUILT_PAY_ORIGIN: Option<&str> = None;
```

    and after `dev_hosted_base`:

```rust
/// The extra payment origin of a debug build: the run-time `MOONY_HOSTED_PAY_ORIGIN`, else the one
/// the binary was built with. `None` in a release build, which never reads either.
pub fn dev_pay_origin() -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    pick_dev_base(
        std::env::var(PAY_ORIGIN_VARIABLE).ok().as_deref(),
        BUILT_PAY_ORIGIN,
    )
}
```

    In the module doc: "`MOONY_HOSTED_PAY_ORIGIN` lets a debug build open a stand-in payment page (cloud flows part 2)." and "CI runs `cargo test --release --lib services::sync::feature` with the five variables set (`MOONY_DEV_SYNC`, `MOONY_RELAY_URL`, `MOONY_DEV_HOSTED`, `MOONY_HOSTED_URL`, `MOONY_HOSTED_PAY_ORIGIN`)." The release test's doc names the new variable too.
  - `payments.rs` (above the tests):

```rust
//! Moony cloud's plans and payments in the app (cloud flows part 2,
//! `docs/specs/2026-12-12-cloud-flows-part-2-design.md`, ADR 0041). The app opens a payment or
//! subscription page only through `pay_page_allowed`; Task 5 adds the plans, the checkout and the
//! portal.

use reqwest::Url;

use super::feature;

/// The payment provider's registrable domain: a payment or subscription page is opened only on it
/// or a subdomain of it (design §2.5). The one place the app names the provider.
pub const PAY_HOSTS: &[&str] = &["stripe.com"];

/// Whether `url` may be opened as a payment or subscription page: `https`, the default port, no
/// user info, and a host in `PAY_HOSTS` (or a subdomain); in a debug build also exactly the origin
/// of `MOONY_HOSTED_PAY_ORIGIN`. Parsed, never prefix-matched.
pub fn pay_page_allowed(url: &str) -> bool {
    allowed_with(url, feature::dev_pay_origin().as_deref())
}

fn allowed_with(url: &str, dev_origin: Option<&str>) -> bool {
    let Ok(parsed) = Url::parse(url) else {
        return false;
    };
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    if let Some(dev) = dev_origin.and_then(|origin| Url::parse(origin).ok()) {
        if parsed.origin() == dev.origin() {
            return true;
        }
    }
    let on_provider = parsed.host_str().is_some_and(|host| {
        PAY_HOSTS
            .iter()
            .any(|allowed| host == *allowed || host.ends_with(&format!(".{allowed}")))
    });
    parsed.scheme() == "https" && parsed.port().is_none() && on_provider
}
```

  - `.github/workflows/ci.yml`, step "Release builds ignore the sync dev variables", `env:` gains `MOONY_HOSTED_PAY_ORIGIN: "http://127.0.0.1:8789"` after `MOONY_HOSTED_URL`.
- [ ] **Step 4: Run, expect pass.**
  `cd src-tauri && cargo test --lib services::sync::payments && cargo test --lib services::sync::feature`
  Release, exactly as CI: `cd src-tauri && MOONY_DEV_SYNC=1 MOONY_RELAY_URL=http://127.0.0.1:8787 MOONY_DEV_HOSTED=1 MOONY_HOSTED_URL=http://127.0.0.1:8788 MOONY_HOSTED_PAY_ORIGIN=http://127.0.0.1:8789 CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test --release --lib services::sync::feature`
  `cargo fmt --check && cargo clippy --all-targets -- -D warnings` (an unused `pay_page_allowed` outside tests is allowed: it is `pub`).
- [ ] **Step 5: Commit.** `feat(sync): a payment page opens only on the provider's domain, or a debug build's stand-in origin`

---

### Task 4: One payment path in the relay contract

Moony cloud's payment routes get their own trait; the old checkout goes, with everything that served it.

**Files:**
- Modify: `src-tauri/src/models/sync.rs` (add `SyncPortalFlow`; remove `SyncPlan` (line 444) and `CheckoutTarget` (line 484))
- Modify: `src-tauri/src/services/sync/relay/mod.rs` (remove `CheckoutPlan` and its test; `PlanOffer`, `MAX_PLANS`, `ServerInfo.checkout`, `RelayError::NoSubscription`, `PaymentRelay`; remove `Relay::checkout`)
- Modify: `src-tauri/src/services/sync/relay/http.rs` (feature `checkout`; `impl PaymentRelay for HttpRelay`; remove the old `checkout`)
- Create: `src-tauri/src/services/sync/relay/http/payment_tests.rs`; register it in `http.rs` beside `hosted_tests` (`#[cfg(all(test, debug_assertions))] mod payment_tests;`)
- Modify: `src-tauri/src/services/sync/relay/http/tests.rs` (remove `checkout_posts_the_plan_and_returns_the_url`, `checkout_accepts_only_an_https_url`, `a_self_hosted_relay_answers_checkout_without_a_url`)
- Modify: `src-tauri/src/services/sync/relay/fake.rs` (`Route::{Plans, Portal}`; `impl PaymentRelay for FakeRelay`; knobs; remove `self_hosted`, `set_self_hosted`)
- Modify: every test wrapper that forwards `checkout` — delete the method and `CheckoutPlan` from its `use` list: `services/sync/relay_e2e.rs` (`Counting`), `services/sync/relay_e2e_blobs.rs` (`CountingBlobs`), `services/sync/blobs/tests/pass.rs` (`Hooked`), `services/sync/blobs/tests/transfer.rs` (`Meddling`), `services/sync/engine/tests/lanes.rs` (the `relay_but_get_blob!` macro and `SlowPuts`), `engine/tests/pull.rs` (`Mangled`), `engine/tests/rekey_leave.rs` (`SlowPush`), `engine/tests/backoff.rs` (`Endless`), `engine/tests/join.rs` (`ServingSnapshot`), `engine/tests/blobs.rs` (`StalledUploads`), `engine/tests/runtime_loop.rs` (`Probe`), `engine/tests/echo.rs` (`FailSecondPull`), `engine/tests/push.rs` (`Inflated`), `engine/tests/replace_safety.rs` (`WritesBeforeSnapshot`) — 15 impls in 14 files
- Modify: every `ServerInfo { … }` literal (21, in `usage.rs`, `relay/mod.rs`, `relay/fake.rs`, `relay/http.rs`, `relay/http/tests.rs`, `relay/fake/kit_tests.rs`, `relay/fake/tests.rs`, `blobs/tests/pass.rs`, `blobs/tests/transfer.rs`, `engine/tests/{server_address,hosted,server,setup}.rs`): add `checkout: false,` after `usage: …,`
- Modify: `src-tauri/src/services/sync/setup.rs` (remove `checkout_url`, `checkout_plan`, `is_polar_checkout`; module doc), `src-tauri/src/services/sync/engine/tests/setup.rs` (remove `the_checkout_url_must_be_polar_https`, `a_self_hosted_relay_answers_checkout_without_a_url`)
- Modify: `src-tauri/src/services/sync/error.rs` (`NoSubscription`)
- Modify: `src-tauri/src/commands/sync.rs` (remove `sync_start_checkout`; the scan), `src-tauri/src/lib.rs` (remove its registration), `src-tauri/src/bindings.rs` (remove `SyncPlan`, `CheckoutTarget`)
- Modify: `shared/schema.ts` (remove `SyncPlan`, `CheckoutTarget`), `shared/generated-types.ts` (regenerated), `src/lib/tauri-api.ts` (remove `startCheckout` and the two type imports), `src/hooks/use-device-sync-mutations.ts` (remove the `startCheckout` mutation and its return entry)
- Modify: `src/i18n/locales/*/common.json` (ten files): `validation.syncHostedNoSubscription`

**Interfaces:**
- Consumes: `payments::PAY_HOSTS` (Task 3), `SyncBillingInterval`, `SyncAccessState::runs`, `FakeRelay::set_billing` (Task 2).
- Produces (models): `enum SyncPortalFlow { Manage /*"manage"*/, ChangePlan /*"changePlan"*/ }` with `fn as_wire(self) -> &'static str` (`"manage"`, `"change_plan"`).
- Produces (relay): `pub const MAX_PLANS: usize = 16;` `pub struct PlanOffer { pub id: String, pub bytes: u64, pub monthly: u64, pub yearly: u64, pub currency: String, pub trial_days: u32 }`; `ServerInfo.checkout: bool`; `RelayError::NoSubscription` (`409 no_subscription`); trait

```rust
pub trait PaymentRelay: Send + Sync {
    fn plans(&self) -> impl Future<Output = RelayResult<Vec<PlanOffer>>> + Send;
    fn checkout(&self, account: &str, plan: &str, interval: SyncBillingInterval)
        -> impl Future<Output = RelayResult<String>> + Send;
    fn portal(&self, account: &str, flow: SyncPortalFlow)
        -> impl Future<Output = RelayResult<String>> + Send;
}
```

- Produces (fake): `Route::Plans`, `Route::Portal` (appended after `DeleteAccount`); `set_hosted_payments(&self, plans: Vec<PlanOffer>)`; `set_checkout_base(&self, base: &str)` (kept); `set_portal_base(&self, base: &str)`; `pay(&self, account: &str, plan: SyncAccessPlan, interval: SyncBillingInterval, trial: bool)`.
- Produces (errors): `SyncError::Refused(RelayError::NoSubscription).to_app_error()` = `validation.syncHostedNoSubscription`.
- Command scan: **55 → 54** commands, `DEMO_GATED` **15 → 14** (`sync_start_checkout` leaves both).

- [ ] **Step 1: Failing tests.** Create `relay/http/payment_tests.rs`:

```rust
//! How `HttpRelay` speaks Moony cloud's payment routes (cloud flows part 2, design §3): the plans,
//! the checkout and the portal, and the `checkout` feature.

use super::tests::{json_answer, serve_once};
use super::*;
use crate::models::sync::{SyncBillingInterval, SyncPortalFlow};

const ACCOUNT: &str = "1234567890123456";

fn relay(base: &str) -> HttpRelay {
    HttpRelay::new(base).expect("relay")
}

#[tokio::test]
async fn the_plans_are_read_and_entries_outside_the_contract_left_out() {
    let body = r#"[
        {"id":"basic","bytes":1000000,"monthly":100,"yearly":1000,"currency":"EUR","trialDays":14},
        {"id":"plus","bytes":5000000,"monthly":200,"yearly":2000,"currency":"EUR"},
        {"id":"Bad Id","bytes":1,"monthly":1,"yearly":1,"currency":"EUR"},
        {"id":"zero","bytes":0,"monthly":1,"yearly":1,"currency":"EUR"},
        {"id":"cur","bytes":1,"monthly":1,"yearly":1,"currency":"eur"},
        {"id":"neg","bytes":1,"monthly":-1,"yearly":1,"currency":"EUR"},
        {"id":"trial","bytes":1,"monthly":1,"yearly":1,"currency":"EUR","trialDays":400},
        "not an object"
    ]"#;
    let (base, server) = serve_once(json_answer("200 OK", body));
    let plans = relay(&base).plans().await.expect("plans");
    assert_eq!(
        plans,
        vec![
            PlanOffer { id: "basic".into(), bytes: 1_000_000, monthly: 100, yearly: 1000, currency: "EUR".into(), trial_days: 14 },
            PlanOffer { id: "plus".into(), bytes: 5_000_000, monthly: 200, yearly: 2000, currency: "EUR".into(), trial_days: 0 },
        ]
    );
    let request = server.join().expect("server");
    assert_eq!(request.request_line(), "GET /v1/plans HTTP/1.1");
    assert_eq!(request.header("moony-account"), None);

    let (base, server) = serve_once(json_answer("200 OK", r#"{"plans":[]}"#));
    assert_eq!(
        relay(&base).plans().await.expect_err("not a list"),
        RelayError::Protocol("unexpected answer".into())
    );
    server.join().expect("server");
}

#[tokio::test]
async fn at_most_sixteen_plans_are_kept() {
    let entry = r#"{"id":"p","bytes":1,"monthly":1,"yearly":1,"currency":"EUR"}"#;
    let body = format!("[{}]", vec![entry; 20].join(","));
    let (base, server) = serve_once(json_answer("200 OK", &body));
    assert_eq!(relay(&base).plans().await.expect("plans").len(), MAX_PLANS);
    server.join().expect("server");
}

#[tokio::test]
async fn checkout_posts_the_plan_and_the_interval_and_returns_the_address_as_written() {
    // The address is checked by `payments::pay_page_allowed` before it opens, not here.
    let (base, server) = serve_once(json_answer("200 OK", r#"{"url":"http://127.0.0.1:8789/pay/x"}"#));
    let url = relay(&base)
        .checkout(ACCOUNT, "plus", SyncBillingInterval::Yearly)
        .await
        .expect("checkout");
    assert_eq!(url, "http://127.0.0.1:8789/pay/x");
    let request = server.join().expect("server");
    assert_eq!(request.request_line(), "POST /v1/accounts/me/checkout HTTP/1.1");
    assert_eq!(request.header("moony-account").as_deref(), Some(ACCOUNT));
    assert_eq!(request.header("authorization"), None);
    let body: serde_json::Value = serde_json::from_slice(&request.body).expect("json");
    assert_eq!(body, serde_json::json!({ "plan": "plus", "interval": "yearly" }));
}

#[tokio::test]
async fn portal_posts_the_flow() {
    for (flow, wire) in [(SyncPortalFlow::Manage, "manage"), (SyncPortalFlow::ChangePlan, "change_plan")] {
        let (base, server) = serve_once(json_answer("200 OK", r#"{"url":"https://example.org/p"}"#));
        relay(&base).portal(ACCOUNT, flow).await.expect("portal");
        let request = server.join().expect("server");
        assert_eq!(request.request_line(), "POST /v1/accounts/me/portal HTTP/1.1");
        let body: serde_json::Value = serde_json::from_slice(&request.body).expect("json");
        assert_eq!(body, serde_json::json!({ "flow": wire }));
    }
}

#[tokio::test]
async fn the_payment_routes_name_their_refusals() {
    for (status, code, expected) in [
        ("502 Bad Gateway", "bad_gateway", RelayError::CheckoutUnavailable),
        ("503 Service Unavailable", "unavailable", RelayError::CheckoutUnavailable),
        ("409 Conflict", "already_subscribed", RelayError::AlreadySubscribed),
        ("409 Conflict", "no_subscription", RelayError::NoSubscription),
        ("404 Not Found", "account_not_found", RelayError::AccountNotFound),
        ("400 Bad Request", "invalid_plan", RelayError::BadRequest("invalid_plan".into())),
        ("429 Too Many Requests", "rate_limited", RelayError::RateLimited),
    ] {
        let body = format!(r#"{{"error":"{code}"}}"#);
        let (base, server) = serve_once(json_answer(status, &body));
        let error = relay(&base)
            .checkout(ACCOUNT, "basic", SyncBillingInterval::Monthly)
            .await
            .expect_err(status);
        assert_eq!(error, expected, "{status} {code}");
        server.join().expect("server");
        let (base, server) = serve_once(json_answer(status, &body));
        let error = relay(&base).portal(ACCOUNT, SyncPortalFlow::Manage).await.expect_err(status);
        assert_eq!(error, expected, "portal {status} {code}");
        server.join().expect("server");
    }
    for body in [r#"{"url":""}"#.to_string(), format!(r#"{{"url":"{}"}}"#, "a".repeat(2049)), r#"{}"#.to_string()] {
        let (base, server) = serve_once(json_answer("200 OK", &body));
        assert!(matches!(
            relay(&base).checkout(ACCOUNT, "basic", SyncBillingInterval::Monthly).await,
            Err(RelayError::Protocol(_))
        ));
        server.join().expect("server");
    }
}

#[tokio::test]
async fn the_checkout_feature_is_read_from_the_server_answer() {
    for (features, expected) in [
        (r#"["usage","billing","vouchers","checkout"]"#, true),
        (r#"["usage","billing","vouchers"]"#, false),
        ("null", false),
    ] {
        let body = format!(r#"{{"name":"moony-sync","version":"1.1.0","protocol":3,"mode":"cloud","features":{features}}}"#);
        let (base, server) = serve_once(json_answer("200 OK", &body));
        assert_eq!(relay(&base).server_info().await.expect("info").checkout, expected, "{features}");
        server.join().expect("server");
    }
}
```

  In `relay/mod.rs` tests, `every_documented_status_and_code_maps_to_its_variant` gains `(409, "no_subscription", E::NoSubscription),`. In `error.rs` tests, the table gains (after the `AlreadySubscribed` row):

```rust
            (
                E::NoSubscription,
                "Refused(NoSubscription)",
                false,
                "validation.syncHostedNoSubscription",
            ),
```

  and the `SelfHosted` row's comment becomes `// Only an own server's checkout answered it; the app no longer asks one.`. In `relay/fake/tests.rs` add:

```rust
#[tokio::test]
async fn the_fake_plays_moony_clouds_payments() {
    use crate::models::sync::{SyncAccessPlan, SyncBillingInterval, SyncPortalFlow};
    let fake = FakeRelay::new();
    let offer = PlanOffer { id: "basic".into(), bytes: 1_000_000, monthly: 100, yearly: 1000, currency: "EUR".into(), trial_days: 14 };
    fake.set_hosted_payments(vec![offer.clone()]);
    assert!(fake.server_info().await.expect("info").checkout);
    assert_eq!(fake.plans().await.expect("plans"), vec![offer]);
    let account = fake.create_account().await.expect("account");
    let url = fake.checkout(&account, "basic", SyncBillingInterval::Monthly).await.expect("page");
    assert!(crate::services::sync::payments::pay_page_allowed(&url), "{url}");
    assert!(url.ends_with("basic/monthly"), "{url}");
    assert_eq!(
        fake.checkout(&account, "team", SyncBillingInterval::Monthly).await,
        Err(RelayError::BadRequest("invalid_plan".into()))
    );
    assert_eq!(fake.portal(&account, SyncPortalFlow::Manage).await, Err(RelayError::NoSubscription));

    fake.pay(&account, SyncAccessPlan::Basic, SyncBillingInterval::Monthly, true);
    let status = fake.account_status(&account).await.expect("status");
    assert!(status.active);
    assert_eq!(status.billing.expect("billing").state, crate::models::sync::SyncAccessState::Trialing);
    assert_eq!(
        fake.checkout(&account, "basic", SyncBillingInterval::Yearly).await,
        Err(RelayError::AlreadySubscribed)
    );
    let portal = fake.portal(&account, SyncPortalFlow::ChangePlan).await.expect("portal");
    assert!(crate::services::sync::payments::pay_page_allowed(&portal), "{portal}");

    let gift = fake.add_given_account(SyncAccessPlan::Plus, None);
    assert_eq!(
        fake.checkout(&gift, "basic", SyncBillingInterval::Monthly).await,
        Err(RelayError::AlreadySubscribed),
        "a gift without an end cannot buy"
    );
    assert_eq!(
        fake.checkout("4999999999999999", "basic", SyncBillingInterval::Monthly).await,
        Err(RelayError::AccountNotFound)
    );
}
```

  (bring `PaymentRelay`, `PlanOffer` into that file's `use super::…` list.) In `commands/sync.rs` tests: `assert_eq!(found.len(), 54);`, `DEMO_GATED: [&str; 14]` without `"sync_start_checkout"`.
- [ ] **Step 2: Run, expect failure** (compile errors): `cd src-tauri && cargo test --lib services::sync::relay`
- [ ] **Step 3: Implementation.**
  - `models/sync.rs`: delete `SyncPlan` and `CheckoutTarget` (and their docs). Add after `SyncBillingInterval`:

```rust
/// Which page of Moony cloud's subscription page a person goes to (cloud flows part 2): managing
/// the subscription (card, invoices, cancelling or undoing a cancellation), or changing the plan.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum SyncPortalFlow {
    #[serde(rename = "manage")]
    Manage,
    #[serde(rename = "changePlan")]
    ChangePlan,
}

impl SyncPortalFlow {
    /// Its name on the wire (`POST /v1/accounts/me/portal {"flow"}`).
    pub fn as_wire(self) -> &'static str {
        match self {
            SyncPortalFlow::Manage => "manage",
            SyncPortalFlow::ChangePlan => "change_plan",
        }
    }
}
```

  - `relay/mod.rs`: delete `CheckoutPlan`, its `impl` and the test `checkout_plans_have_their_wire_names`. Add after `VaultUsage`:

```rust
/// The most plans `GET /v1/plans` is read for; further entries are ignored.
pub const MAX_PLANS: usize = 16;

/// One plan of `GET /v1/plans` (Moony cloud, cloud flows part 2): its id, its size, its prices in
/// the currency's minor unit (tax included) and the free days before the first charge (0: none).
/// The app holds none of these itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanOffer {
    pub id: String,
    pub bytes: u64,
    pub monthly: u64,
    pub yearly: u64,
    pub currency: String,
    pub trial_days: u32,
}
```

    `ServerInfo` gains `/// Moony cloud sells plans now (feature `checkout`; cloud flows part 2). pub checkout: bool,` after `usage`. `RelayError` gains after `AlreadySubscribed`:

```rust
    /// `409 no_subscription`: nothing to manage (never paid), or no running subscription whose plan
    /// could change.
    #[error("no subscription")]
    NoSubscription,
```

    the doc of `CheckoutUnavailable` and of `from_response` say "a `502` / `503` of the checkout or the portal route", `by_code` gains `(409, "no_subscription") => RelayError::NoSubscription,`. Delete `fn checkout` from `trait Relay`; add after the trait:

```rust
/// Moony cloud's payment routes (cloud flows part 2, design §3). Only `HttpRelay` and the fake
/// speak them; the sync engine never does. An address they answer is opened only after
/// `payments::pay_page_allowed`.
pub trait PaymentRelay: Send + Sync {
    /// `GET /v1/plans` (no account): the plans on sale, entries outside the contract left out, at
    /// most `MAX_PLANS`.
    fn plans(&self) -> impl Future<Output = RelayResult<Vec<PlanOffer>>> + Send;
    /// `POST /v1/accounts/me/checkout {"plan","interval"}` → the payment page's address, as
    /// written. `BadRequest("invalid_plan")`, `AlreadySubscribed`, `AccountNotFound`, `RateLimited`,
    /// `CheckoutUnavailable` (`502` / `503`).
    fn checkout(
        &self,
        account: &str,
        plan: &str,
        interval: SyncBillingInterval,
    ) -> impl Future<Output = RelayResult<String>> + Send;
    /// `POST /v1/accounts/me/portal {"flow"}` → the subscription page's address, as written.
    /// `NoSubscription`, `AccountNotFound`, `RateLimited`, `CheckoutUnavailable` (`502` / `503`).
    fn portal(
        &self,
        account: &str,
        flow: SyncPortalFlow,
    ) -> impl Future<Output = RelayResult<String>> + Send;
}
```

    (import `SyncPortalFlow` and `SyncBillingInterval` from `crate::models::sync`.)
  - `relay/http.rs`: import `PaymentRelay`, `PlanOffer`, `MAX_PLANS`, `SyncPortalFlow`; drop `CheckoutPlan`. Add `const CHECKOUT_FEATURE: &str = "checkout";` beside `USAGE_FEATURE`, and in `server_info` `let checkout = has_feature(CHECKOUT_FEATURE);` passed into `ServerInfo`. Replace `CheckoutWire` / `CheckoutAnswerWire` with:

```rust
/// The longest payment or subscription page address accepted.
const MAX_PAY_URL_CHARS: usize = 2048;

#[derive(Serialize)]
struct CheckoutWire<'a> {
    #[serde(rename = "plan")]
    plan: &'a str,
    #[serde(rename = "interval")]
    interval: &'static str,
}

#[derive(Serialize)]
struct PortalWire {
    #[serde(rename = "flow")]
    flow: &'static str,
}

#[derive(Deserialize)]
struct PayPageWire {
    #[serde(rename = "url")]
    url: String,
}

/// One entry of `GET /v1/plans`, or `None` outside the contract (design §3): an id of 1–32
/// characters of `a-z 0-9 _ -`, a size above 0, two non-negative amounts, a currency of three
/// capital letters, and `trialDays` absent, `null` or 0–366.
fn read_plan(value: &serde_json::Value) -> Option<PlanOffer> {
    let plan = value.as_object()?;
    let id = plan.get("id")?.as_str()?;
    let id_ok = (1..=32).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
    let currency = plan.get("currency")?.as_str()?;
    let currency_ok = currency.len() == 3 && currency.bytes().all(|b| b.is_ascii_uppercase());
    let bytes = plan.get("bytes")?.as_u64().filter(|bytes| *bytes > 0)?;
    let monthly = plan.get("monthly")?.as_u64()?;
    let yearly = plan.get("yearly")?.as_u64()?;
    let trial_days = match plan.get("trialDays") {
        None | Some(serde_json::Value::Null) => 0,
        Some(days) => u32::try_from(days.as_u64()?).ok().filter(|days| *days <= 366)?,
    };
    (id_ok && currency_ok).then(|| PlanOffer {
        id: id.to_string(),
        bytes,
        monthly,
        yearly,
        currency: currency.to_string(),
        trial_days,
    })
}

/// The answer of the checkout and portal routes: `{"url"}`, returned as written (1 to
/// `MAX_PAY_URL_CHARS` characters; `payments::pay_page_allowed` decides whether it opens). A `502`
/// or `503` of these routes is `CheckoutUnavailable`: payments cannot be reached now.
async fn pay_page_answer(response: Response) -> RelayResult<String> {
    if matches!(response.status().as_u16(), 502 | 503) {
        return Err(RelayError::CheckoutUnavailable);
    }
    let response = expect_status(response, &[200]).await?;
    let answer: PayPageWire = read_json(response, MAX_JSON_BODY).await?;
    if answer.url.is_empty() || answer.url.chars().count() > MAX_PAY_URL_CHARS {
        return Err(RelayError::Protocol("unexpected answer".into()));
    }
    Ok(answer.url)
}
```

    Delete `async fn checkout` from `impl Relay for HttpRelay`; add:

```rust
impl PaymentRelay for HttpRelay {
    async fn plans(&self) -> RelayResult<Vec<PlanOffer>> {
        let request = no_redirect_client().get(self.url("v1/plans")?);
        let response = expect_status(send(request).await?, &[200]).await?;
        let answer: serde_json::Value = read_json(response, MAX_JSON_BODY).await?;
        let entries = answer
            .as_array()
            .ok_or_else(|| RelayError::Protocol("unexpected answer".into()))?;
        Ok(entries.iter().filter_map(read_plan).take(MAX_PLANS).collect())
    }

    async fn checkout(
        &self,
        account: &str,
        plan: &str,
        interval: SyncBillingInterval,
    ) -> RelayResult<String> {
        let request = self
            .account_request(Method::POST, "v1/accounts/me/checkout", account)?
            .json(&CheckoutWire {
                plan,
                interval: interval.as_wire(),
            });
        pay_page_answer(send(request).await?).await
    }

    async fn portal(&self, account: &str, flow: SyncPortalFlow) -> RelayResult<String> {
        let request = self
            .account_request(Method::POST, "v1/accounts/me/portal", account)?
            .json(&PortalWire {
                flow: flow.as_wire(),
            });
        pay_page_answer(send(request).await?).await
    }
}
```

  - `relay/fake.rs`: `Route` gains `Plans,` and `Portal,` after `DeleteAccount,`. `FakeState`: delete `self_hosted` (and `set_self_hosted`, and its use in the old `checkout`); keep `checkout_base`; add `plans: Vec<PlanOffer>` and `portal_base: Option<String>` (defaults `Vec::new()`, `None`); every `ServerInfo` literal gains `checkout: false`. Delete `fn checkout` from `impl Relay for FakeRelay`. Add to `impl FakeRelay`:

```rust
    /// Plays Moony cloud with payments configured (`set_hosted`, plus the feature `checkout` and
    /// these plans).
    pub fn set_hosted_payments(&self, plans: Vec<PlanOffer>) {
        self.set_hosted();
        let mut state = self.lock();
        if let Some(info) = state.server_info.as_mut() {
            info.checkout = true;
        }
        state.plans = plans;
    }

    /// What the portal answers: this base followed by the flow's wire name.
    pub fn set_portal_base(&self, base: &str) {
        self.lock().portal_base = Some(base.to_string());
    }

    /// The provider confirmed a payment for `account` (what the service applies from its
    /// notification): a paid plan that runs, in its free period when `trial`, renewing in 30 days;
    /// writes are allowed.
    pub fn pay(
        &self,
        account: &str,
        plan: SyncAccessPlan,
        interval: SyncBillingInterval,
        trial: bool,
    ) {
        let mut state = self.lock();
        let renews = now() + 30 * 86_400;
        state.set_paid_until_of(account, renews);
        state.billing.insert(
            account.to_string(),
            AccountBilling {
                source: SyncAccessSource::Paid,
                plan: Some(plan),
                plan_id: Some(FakeState::plan_id(plan).to_string()),
                state: if trial {
                    SyncAccessState::Trialing
                } else {
                    SyncAccessState::Active
                },
                interval: Some(interval),
                renews_at: Some(renews),
                ends_at: None,
                retry_until: None,
                deletes_at: None,
            },
        );
    }
```

    The doc of `set_checkout_base` becomes "What a checkout answers: this base followed by `<plan>/<interval>` (default: a page on `payments::PAY_HOSTS[0]`)". Add:

```rust
/// The fake's payment and subscription pages: on the provider's domain, so they pass
/// `payments::pay_page_allowed`.
fn default_checkout_base() -> String {
    format!("https://checkout.{}/c/pay/", crate::services::sync::payments::PAY_HOSTS[0])
}
fn default_portal_base() -> String {
    format!("https://billing.{}/p/session/", crate::services::sync::payments::PAY_HOSTS[0])
}

impl PaymentRelay for FakeRelay {
    fn plans(&self) -> impl Future<Output = RelayResult<Vec<PlanOffer>>> + Send {
        let result = (|| {
            let mut state = self.lock();
            state.enter(Route::Plans)?;
            Ok(state.plans.clone())
        })();
        async move { result }
    }

    fn checkout(
        &self,
        account: &str,
        plan: &str,
        interval: SyncBillingInterval,
    ) -> impl Future<Output = RelayResult<String>> + Send {
        let result = (|| {
            check_account(account)?;
            let mut state = self.lock();
            state.enter(Route::Checkout)?;
            if !state.accounts.contains_key(account) {
                return Err(RelayError::AccountNotFound);
            }
            if !state.plans.iter().any(|offer| offer.id == plan) {
                return Err(RelayError::BadRequest("invalid_plan".into()));
            }
            if let Some(billing) = state.billing.get(account) {
                let paid = billing.source == SyncAccessSource::Paid && billing.state.runs();
                let endless_gift = billing.source == SyncAccessSource::Gift
                    && billing.state.runs()
                    && billing.ends_at.is_none();
                if paid || endless_gift {
                    return Err(RelayError::AlreadySubscribed);
                }
            }
            let base = state.checkout_base.clone().unwrap_or_else(default_checkout_base);
            Ok(format!("{base}{plan}/{}", interval.as_wire()))
        })();
        async move { result }
    }

    fn portal(
        &self,
        account: &str,
        flow: SyncPortalFlow,
    ) -> impl Future<Output = RelayResult<String>> + Send {
        let result = (|| {
            check_account(account)?;
            let mut state = self.lock();
            state.enter(Route::Portal)?;
            if !state.accounts.contains_key(account) {
                return Err(RelayError::AccountNotFound);
            }
            let billing = state.billing.get(account);
            let customer = billing.is_some_and(|b| b.source == SyncAccessSource::Paid);
            let running = billing.is_some_and(|b| b.source == SyncAccessSource::Paid && b.state.runs());
            if !customer || (flow == SyncPortalFlow::ChangePlan && !running) {
                return Err(RelayError::NoSubscription);
            }
            let base = state.portal_base.clone().unwrap_or_else(default_portal_base);
            Ok(format!("{base}{}", flow.as_wire()))
        })();
        async move { result }
    }
}
```

  - The 15 wrappers: delete each `fn checkout` / `async fn checkout` method and `CheckoutPlan` from the `use` list. Nothing else in them changes.
  - `setup.rs`: delete `checkout_url`, `checkout_plan`, `is_polar_checkout` and the imports and constants the compiler then reports unused (`CheckoutPlan`, `CheckoutTarget`, `SyncPlan`, possibly `Url`); the module doc's step list reads "`create_account` (stores the relay address and the account number), `account_status`, `prepare_kit` …". `engine/tests/setup.rs`: delete the two tests and the imports they alone used (`CheckoutTarget`, `SyncPlan`, `checkout_url`).
  - `error.rs`: `NoSubscription` joins the `refused @ (…)` list; `to_app_error` gains `SyncError::Refused(RelayError::NoSubscription) => "validation.syncHostedNoSubscription",` after the `AlreadySubscribed` arm.
  - `commands/sync.rs`: delete `sync_start_checkout` and the imports only it used (`CheckoutTarget`, `SyncPlan`); `lib.rs`: delete `commands::sync::sync_start_checkout,`. `bindings.rs`: delete the `SyncPlan` and `CheckoutTarget` registrations; the section comment becomes `// Device sync setup (first device, Recovery Kit)`. Regenerate the bindings.
  - `shared/schema.ts`: delete `SyncPlan` and `CheckoutTarget` with their docs. `src/lib/tauri-api.ts`: delete `SyncPlan`, `CheckoutTarget` from the type import and the `startCheckout` wrapper with its doc. `src/hooks/use-device-sync-mutations.ts`: delete the `startCheckout` mutation (lines 76–79) and `startCheckout,` in the returned object.
  - `common.json`, key `validation.syncHostedNoSubscription` (beside `syncHostedAccountGone`):
    - en "This Moony cloud account has no subscription to manage."
    - cs "Tento účet v Moony cloudu nemá předplatné, které by šlo spravovat."
    - de "Dieses Konto bei Moony cloud hat kein Abonnement, das sich verwalten ließe."
    - es "Esta cuenta de Moony cloud no tiene ninguna suscripción que gestionar."
    - it "Questo account Moony cloud non ha un abbonamento da gestire."
    - nb "Denne Moony cloud-kontoen har ikke noe abonnement å administrere."
    - pl "To konto w Moony cloud nie ma subskrypcji do zarządzania."
    - sv "Det här Moony cloud-kontot har ingen prenumeration att hantera."
    - ja "この Moony cloud アカウントには管理できるサブスクリプションがありません。"
    - zh "此 Moony cloud 账户没有可管理的订阅。"
- [ ] **Step 4: Run, expect pass.**
  `cd src-tauri && cargo test --lib --no-run` (the whole test target compiles: every wrapper and literal)
  `cargo test --lib services::sync::relay && cargo test --lib services::sync::error && cargo test --lib services::sync::engine::tests::setup && cargo test --lib services::sync::engine::tests::hosted && cargo test --lib commands::sync::tests::every_sync_command_checks_the_flag_first`
  `cargo test generate_bindings -- --ignored`; `cargo fmt --check && cargo clippy --all-targets -- -D warnings`
  `grep -rn "CheckoutPlan\|CheckoutTarget\|SyncPlan\b\|is_polar_checkout\|checkout_url\|startCheckout\|sync_start_checkout\|polar" src-tauri/src src shared` → no output
  `npx vitest run src/i18n/locales.test.ts && npm run typecheck && npm run lint`
- [ ] **Step 5: Commit.** `refactor(sync): one payment path — Moony cloud's plans, checkout and portal on their own relay trait; the old checkout is gone`

---

### Task 5: Plans, checkout and portal as services

**Files:**
- Modify: `src-tauri/src/services/sync/payments.rs` (the three services and their keys)
- Modify: `src-tauri/src/services/sync/hosted.rs` (`SETUP_INCOMPLETE` becomes `pub(crate)`)
- Modify: `src-tauri/src/models/sync.rs` (`SyncHostedPlan`, `SyncHostedPlans`, `InsertCheckout`)
- Create: `src-tauri/src/services/sync/engine/tests/payments.rs`; register `mod payments;` in `engine/tests/mod.rs` (alphabetical, after `mod lanes;`… i.e. before `mod pull;`)
- Modify: `src/i18n/locales/*/common.json` (ten files): three `validation` keys

**Interfaces:**
- Consumes: `PaymentRelay`, `PlanOffer`, `ServerInfo.checkout`, `FakeRelay::{set_hosted_payments, pay, set_billing}`, `RelayError::NoSubscription` (Task 4); `pay_page_allowed`, `PAY_HOSTS` (Task 3); `hosted::{known_account, store_account_while_off, forget_account, ACCOUNT_GONE, VOUCHER_TOO_MANY}`; `setup::on_db`.
- Produces (models):

```rust
pub struct SyncHostedPlan {          // #[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
    pub plan: SyncAccessPlan,        // "plan"
    pub plan_id: String,             // "planId"
    pub bytes: u64,                  // "bytes"
    pub monthly: u64,                // "monthly"
    pub yearly: u64,                 // "yearly"
    pub currency: String,            // "currency"
    pub trial_days: u32,             // "trialDays"
}
pub struct SyncHostedPlans { pub checkout: bool /*"checkout"*/, pub plans: Vec<SyncHostedPlan> /*"plans"*/ }
pub struct InsertCheckout { pub plan_id: String, pub interval: SyncBillingInterval }  // not a wire type
impl InsertCheckout { pub fn validate(&self) -> crate::error::Result<()> }          // validation.syncPlanUnknown
```

- Produces (service, `services::sync::payments`):
  - `pub const ALREADY_SUBSCRIBED: &str = "validation.syncHostedAlreadySubscribed";`
  - `pub const PAY_PAGE_REFUSED: &str = "validation.syncPayPageRefused";`
  - `pub const PLAN_UNKNOWN: &str = "validation.syncPlanUnknown";`
  - `pub async fn hosted_plans<R: Relay + PaymentRelay>(relay: &R) -> SyncResult<SyncHostedPlans>`
  - `pub async fn checkout_page<R: Relay + PaymentRelay, D: ConnAccess>(relay: &R, db: &D, hosted_base: &str, plan_id: &str, interval: SyncBillingInterval) -> SyncResult<String>`
  - `pub async fn portal_page<R: PaymentRelay, D: ConnAccess>(relay: &R, db: &D, flow: SyncPortalFlow) -> SyncResult<String>`

- [ ] **Step 1: Failing tests.** Create `engine/tests/payments.rs`:

```rust
//! Moony cloud's plans and payments (cloud flows part 2, design §2, §4) against a `FakeRelay` that
//! plays the service: plans only while it sells them, a checkout on the account this profile
//! knows (a new person's account made and kept once), the portal for the connected account only,
//! and every address checked before it would open.

use super::hosted::finish;
use super::join::validation_key;
use super::setup::fresh;
use super::*;
use crate::models::sync::{
    InsertCheckout, SyncAccessPlan, SyncAccessSource, SyncAccessState, SyncBillingInterval,
    SyncPortalFlow,
};
use crate::services::sync::connection_code::{encode_connection_code, parse_connection_code};
use crate::services::sync::error::SyncResult;
use crate::services::sync::hosted;
use crate::services::sync::keys;
use crate::services::sync::payments::{
    self, checkout_page, hosted_plans, portal_page, ALREADY_SUBSCRIBED, PAY_PAGE_REFUSED,
    PLAN_UNKNOWN,
};
use crate::services::sync::relay::fake::Route;
use crate::services::sync::relay::http::hosted_base_url;
use crate::services::sync::relay::{AccountBilling, PlanOffer, RelayError};
use crate::services::sync::setup::connect_own_server;

const OWN: &str = "https://relay.example.org";

fn offer(id: &str, bytes: u64, monthly: u64, yearly: u64, trial_days: u32) -> PlanOffer {
    PlanOffer { id: id.into(), bytes, monthly, yearly, currency: "EUR".into(), trial_days }
}

fn on_sale() -> FakeRelay {
    let fake = FakeRelay::new();
    fake.set_hosted_payments(vec![
        offer("basic", 1_000_000, 100, 1000, 14),
        offer("plus", 5_000_000, 200, 2000, 14),
    ]);
    fake
}

fn key_of<T: std::fmt::Debug>(result: SyncResult<T>) -> String {
    let error = result.expect_err("refused");
    validation_key(&error)
        .map(str::to_string)
        .unwrap_or_else(|| match error.to_app_error() {
            crate::error::AppError::Validation(key) => key,
            other => panic!("not a validation error: {other:?}"),
        })
}

async fn connected(fake: &FakeRelay, device: &TestConn, account: &str, dir: &std::path::Path) {
    let code = parse_connection_code(&encode_connection_code(&hosted_base_url(), account)).expect("code");
    connect_own_server(fake, device, &code).await.expect("connect");
    finish(fake, device, dir).await;
}

#[tokio::test]
async fn plans_are_offered_only_while_the_server_sells_them() {
    let fake = FakeRelay::new();
    fake.set_hosted();
    let none = hosted_plans(&fake).await.expect("plans");
    assert!(!none.checkout);
    assert!(none.plans.is_empty());
    assert!(!fake.calls().contains(&Route::Plans), "no plans asked without the feature");

    fake.set_hosted_payments(vec![offer("basic", 1_000_000, 100, 1000, 14), offer("team", 9_000_000, 300, 3000, 0)]);
    let sold = hosted_plans(&fake).await.expect("plans");
    assert!(sold.checkout);
    assert_eq!(sold.plans.len(), 2);
    assert_eq!(sold.plans[0].plan, SyncAccessPlan::Basic);
    assert_eq!(sold.plans[1].plan, SyncAccessPlan::Other);
    assert_eq!(sold.plans[1].plan_id, "team");
    assert_eq!(sold.plans[1].trial_days, 0);

    fake.set_hosted_payments(Vec::new());
    assert!(!hosted_plans(&fake).await.expect("plans").checkout, "nothing on sale is no offer");

    let own = FakeRelay::new();
    assert!(!hosted_plans(&own).await.expect("own server").checkout);
}

#[tokio::test]
async fn a_new_person_gets_one_account_kept_for_the_next_try() {
    let fake = on_sale();
    let device = fresh();
    let at = hosted_base_url();
    let url = checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly).await.expect("page");
    assert!(payments::pay_page_allowed(&url));
    let (stored_at, account) = keys::account(&device.lock()).expect("account").expect("stored");
    assert_eq!(stored_at, at);
    checkout_page(&fake, &device, &at, "plus", SyncBillingInterval::Yearly).await.expect("again");
    assert_eq!(fake.calls().iter().filter(|r| **r == Route::CreateAccount).count(), 1);
    assert_eq!(keys::account(&device.lock()).expect("account").expect("stored").1, account);
}

#[tokio::test]
async fn a_kept_account_pays_without_being_stored() {
    let fake = on_sale();
    let device = fresh();
    let account = fake.create_account().await.expect("account");
    hosted::keep_account(&device.lock(), &account).expect("kept");
    checkout_page(&fake, &device, &hosted_base_url(), "basic", SyncBillingInterval::Monthly).await.expect("page");
    assert!(!fake.calls().contains(&Route::CreateAccount));
    assert_eq!(keys::account(&device.lock()).expect("account"), None);
}

#[tokio::test]
async fn refusals_have_their_own_words() {
    let fake = on_sale();
    let device = fresh();
    let at = hosted_base_url();
    let account = fake.create_account().await.expect("account");
    hosted::keep_account(&device.lock(), &account).expect("kept");

    assert_eq!(key_of(checkout_page(&fake, &device, &at, "team", SyncBillingInterval::Monthly).await), PLAN_UNKNOWN);
    fake.fail_next(Route::Checkout, RelayError::CheckoutUnavailable);
    assert_eq!(
        key_of(checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly).await),
        "validation.syncCheckoutUnavailable"
    );
    fake.fail_next(Route::Checkout, RelayError::RateLimited);
    assert_eq!(key_of(checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly).await), hosted::VOUCHER_TOO_MANY);
    fake.fail_next(Route::Checkout, RelayError::Network("connect".into()));
    assert_eq!(
        key_of(checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly).await),
        "validation.syncRelayUnreachable"
    );

    fake.pay(&account, SyncAccessPlan::Basic, SyncBillingInterval::Monthly, false);
    assert_eq!(key_of(checkout_page(&fake, &device, &at, "plus", SyncBillingInterval::Monthly).await), ALREADY_SUBSCRIBED);

    fake.set_checkout_base("https://evil.example/pay/");
    let other = fresh();
    assert_eq!(key_of(checkout_page(&fake, &other, &at, "basic", SyncBillingInterval::Monthly).await), PAY_PAGE_REFUSED);
}

#[tokio::test]
async fn a_gone_account_is_forgotten_while_sync_is_off() {
    let fake = on_sale();
    let device = fresh();
    hosted::keep_account(&device.lock(), "4999999999999999").expect("kept");
    assert_eq!(
        key_of(checkout_page(&fake, &device, &hosted_base_url(), "basic", SyncBillingInterval::Monthly).await),
        hosted::ACCOUNT_GONE
    );
    assert_eq!(hosted::known_account(&device.lock()).expect("known"), None);
}

#[tokio::test]
async fn an_own_server_profile_cannot_buy_and_has_no_portal() {
    let own = FakeRelay::new();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let person = own.add_person();
    let code = parse_connection_code(&encode_connection_code(OWN, &person)).expect("code");
    connect_own_server(&own, &device, &code).await.expect("connect");
    finish(&own, &device, dir.path()).await;
    let fake = on_sale();
    assert_eq!(
        key_of(checkout_page(&fake, &device, &hosted_base_url(), "basic", SyncBillingInterval::Monthly).await),
        "validation.syncSetupIncomplete"
    );
    assert_eq!(key_of(portal_page(&fake, &device, SyncPortalFlow::Manage).await), "validation.syncSetupIncomplete");
    assert!(!fake.calls().contains(&Route::CreateAccount));
}

#[tokio::test]
async fn the_portal_opens_for_the_connected_paying_account() {
    let fake = on_sale();
    let device = fresh();
    let dir = tempfile::tempdir().expect("dir");
    let account = fake.add_given_account(SyncAccessPlan::Basic, Some(chrono::Utc::now().timestamp() + 30 * 86_400));
    connected(&fake, &device, &account, dir.path()).await;
    assert_eq!(key_of(portal_page(&fake, &device, SyncPortalFlow::Manage).await), "validation.syncHostedNoSubscription");

    fake.pay(&account, SyncAccessPlan::Basic, SyncBillingInterval::Monthly, false);
    let url = portal_page(&fake, &device, SyncPortalFlow::ChangePlan).await.expect("portal");
    assert!(payments::pay_page_allowed(&url));

    fake.set_billing(
        &account,
        AccountBilling {
            source: SyncAccessSource::Paid,
            plan: Some(SyncAccessPlan::Basic),
            plan_id: Some("basic".into()),
            state: SyncAccessState::Ended,
            interval: Some(SyncBillingInterval::Monthly),
            renews_at: None,
            ends_at: Some(chrono::Utc::now().timestamp() - 86_400),
            retry_until: None,
            deletes_at: None,
        },
    );
    assert_eq!(key_of(portal_page(&fake, &device, SyncPortalFlow::ChangePlan).await), "validation.syncHostedNoSubscription");
    portal_page(&fake, &device, SyncPortalFlow::Manage).await.expect("manage still opens");

    fake.set_portal_base("http://evil.example/p/");
    assert_eq!(key_of(portal_page(&fake, &device, SyncPortalFlow::Manage).await), PAY_PAGE_REFUSED);
}

#[tokio::test]
async fn a_payment_lets_the_kept_account_continue_setup() {
    let fake = on_sale();
    let device = fresh();
    let at = hosted_base_url();
    checkout_page(&fake, &device, &at, "basic", SyncBillingInterval::Monthly).await.expect("page");
    let account = keys::account(&device.lock()).expect("account").expect("stored").1;
    assert_eq!(key_of(hosted::hosted_setup(&fake, &device, &at, None).await), hosted::NO_ACCESS);
    fake.pay(&account, SyncAccessPlan::Basic, SyncBillingInterval::Monthly, true);
    let joined = hosted::hosted_setup(&fake, &device, &at, None).await.expect("continued");
    assert_eq!(joined.account_number, account);
    let access = hosted::hosted_access(&fake, &device).await.expect("access").expect("some");
    assert_eq!(access.state, SyncAccessState::Trialing);
    assert_eq!(access.interval, Some(SyncBillingInterval::Monthly));
    assert!(access.renews_at.is_some());
}

#[test]
fn a_checkout_names_a_plan_id_the_server_could_list() {
    for good in ["basic", "plus", "team_2", "a-b"] {
        assert!(InsertCheckout { plan_id: good.into(), interval: SyncBillingInterval::Monthly }.validate().is_ok(), "{good}");
    }
    for bad in ["", "Basic", "a b", "x".repeat(33).as_str(), "plán"] {
        assert!(InsertCheckout { plan_id: bad.into(), interval: SyncBillingInterval::Yearly }.validate().is_err(), "{bad}");
    }
}
```

  (If a helper used above is private in `engine/tests/hosted.rs`, make it `pub(super)`; `finish` already is.)
- [ ] **Step 2: Run, expect failure:** `cd src-tauri && cargo test --lib services::sync::engine::tests::payments`
- [ ] **Step 3: Implementation.**
  - `models/sync.rs`, after `SyncHostedAccess` (docs: "A plan Moony cloud sells (`sync_hosted_plans`, cloud flows part 2): the plan as the app names it and its id, its size, its prices in the currency's minor unit (tax included) and the free days before the first charge." / "`sync_hosted_plans`: whether Moony cloud sells plans now (`checkout`, the server's feature), and which; no plans when it does not."): `SyncHostedPlan` and `SyncHostedPlans` as in the Interfaces, each field with its `#[serde(rename = "…")]`. Then:

```rust
/// The plan a checkout asks for (`sync_hosted_checkout`); not a wire type. The server lists the
/// plans, so only an id it could list passes: 1–32 characters of `a-z 0-9 _ -`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InsertCheckout {
    pub plan_id: String,
    pub interval: SyncBillingInterval,
}

impl InsertCheckout {
    /// `validation.syncPlanUnknown` for an id no server could list.
    pub fn validate(&self) -> crate::error::Result<()> {
        let id = self.plan_id.as_str();
        let fine = (1..=32).contains(&id.len())
            && id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
        if fine {
            Ok(())
        } else {
            Err(crate::error::AppError::Validation(
                "validation.syncPlanUnknown".into(),
            ))
        }
    }
}
```

  - `hosted.rs`: `const SETUP_INCOMPLETE` → `pub(crate) const SETUP_INCOMPLETE`.
  - `payments.rs` (the module doc drops "Task 5 adds …" and lists the three services):

```rust
use super::engine::ConnAccess;
use super::error::{SyncError, SyncResult};
use super::hosted;
use super::relay::http::normalize_base_url;
use super::relay::{PaymentRelay, PlanOffer, Relay, RelayError, ServerMode};
use super::setup::on_db;
use super::state;
use crate::error::AppError;
use crate::models::sync::{
    SyncAccessPlan, SyncBillingInterval, SyncHostedPlan, SyncHostedPlans, SyncPortalFlow,
};

/// The account already has a plan (a running subscription, or a gift without an end).
pub const ALREADY_SUBSCRIBED: &str = "validation.syncHostedAlreadySubscribed";
/// The server offered a page outside `PAY_HOSTS` (decision 5): not opened.
pub const PAY_PAGE_REFUSED: &str = "validation.syncPayPageRefused";
/// The server does not sell the plan asked for.
pub const PLAN_UNKNOWN: &str = "validation.syncPlanUnknown";

fn refused(key: &str) -> SyncError {
    SyncError::Local(AppError::Validation(key.into()))
}

/// A refusal of the checkout or portal route in the person's words; `AccountNotFound` is the
/// caller's (it decides what is forgotten).
fn payment_error(error: RelayError) -> SyncError {
    match error {
        RelayError::AlreadySubscribed => refused(ALREADY_SUBSCRIBED),
        RelayError::RateLimited => refused(hosted::VOUCHER_TOO_MANY),
        RelayError::BadRequest(code) if code == "invalid_plan" => refused(PLAN_UNKNOWN),
        // CheckoutUnavailable → syncCheckoutUnavailable, NoSubscription → syncHostedNoSubscription,
        // Network → syncRelayUnreachable (`SyncError::to_app_error`)
        other => other.into(),
    }
}

/// The address a payment route answered, when it may open; otherwise `PAY_PAGE_REFUSED` and a
/// warning that never carries the address.
fn checked_page(url: String) -> SyncResult<String> {
    if pay_page_allowed(&url) {
        Ok(url)
    } else {
        log::warn!("[SYNC] Moony cloud offered a payment page outside the allowed hosts: not opened");
        Err(refused(PAY_PAGE_REFUSED))
    }
}

fn plan_of(offer: PlanOffer) -> SyncHostedPlan {
    SyncHostedPlan {
        plan: SyncAccessPlan::from_id(&offer.id),
        plan_id: offer.id,
        bytes: offer.bytes,
        monthly: offer.monthly,
        yearly: offer.yearly,
        currency: offer.currency,
        trial_days: offer.trial_days,
    }
}

/// Whether Moony cloud sells plans now, and which (design §4): `GET /v1/server`, and only when it
/// is Moony cloud listing `checkout`, `GET /v1/plans`. No plan that passes the checks is no offer.
pub async fn hosted_plans<R: Relay + PaymentRelay>(relay: &R) -> SyncResult<SyncHostedPlans> {
    let info = relay.server_info().await?;
    if info.mode != ServerMode::Cloud || !info.checkout {
        return Ok(SyncHostedPlans { checkout: false, plans: Vec::new() });
    }
    let plans: Vec<SyncHostedPlan> = relay.plans().await?.into_iter().map(plan_of).collect();
    Ok(SyncHostedPlans { checkout: !plans.is_empty(), plans })
}

/// The payment page for `plan_id` / `interval` on the account this profile knows (design §4):
/// the stored or kept account; with none and sync off a new account, stored for setup before the
/// page is asked for (as a voucher's), so another try reuses it; with sync on at an own server,
/// `validation.syncSetupIncomplete`. An account the server no longer knows is forgotten here while
/// sync is off (`ACCOUNT_GONE`). The database is never held across a network call.
pub async fn checkout_page<R: Relay + PaymentRelay, D: ConnAccess>(
    relay: &R,
    db: &D,
    hosted_base: &str,
    plan_id: &str,
    interval: SyncBillingInterval,
) -> SyncResult<String> {
    let base = normalize_base_url(hosted_base)?;
    let (known, on) = on_db(db, |conn| {
        Ok((
            hosted::known_account(conn)?,
            state::load(conn)?.is_some_and(|sync| sync.enabled),
        ))
    })
    .await?;
    let account = match known {
        Some(known) => known.account,
        None if on => return Err(refused(hosted::SETUP_INCOMPLETE)),
        None => {
            let created = relay.create_account().await?;
            log::info!("[SYNC] Created a Moony cloud account");
            let number = created.clone();
            on_db(db, move |conn| hosted::store_account_while_off(conn, &base, &number)).await?;
            created
        }
    };
    match relay.checkout(&account, plan_id, interval).await {
        Ok(url) => checked_page(url),
        Err(RelayError::AccountNotFound) => {
            if !on {
                on_db(db, |conn| {
                    hosted::forget_account(conn)?;
                    state::disable(conn)
                })
                .await?;
            }
            Err(refused(hosted::ACCOUNT_GONE))
        }
        Err(error) => Err(payment_error(error)),
    }
}

/// The subscription page of the account this profile syncs with (`flow`: manage, or change the
/// plan); `validation.syncSetupIncomplete` without one.
pub async fn portal_page<R: PaymentRelay, D: ConnAccess>(
    relay: &R,
    db: &D,
    flow: SyncPortalFlow,
) -> SyncResult<String> {
    let known = on_db(db, hosted::known_account)
        .await?
        .filter(|known| known.connected)
        .ok_or_else(|| refused(hosted::SETUP_INCOMPLETE))?;
    match relay.portal(&known.account, flow).await {
        Ok(url) => checked_page(url),
        Err(RelayError::AccountNotFound) => Err(refused(hosted::ACCOUNT_GONE)),
        Err(error) => Err(payment_error(error)),
    }
}
```

  - `common.json` (ten files), beside `syncHostedNoSubscription`:

| key | en | cs |
|---|---|---|
| `validation.syncHostedAlreadySubscribed` | This Moony cloud account already has a plan. | Tento účet v Moony cloudu už má tarif. |
| `validation.syncPayPageRefused` | The server offered a payment page that Moony does not open. | Server nabídl platební stránku, kterou Moony neotevře. |
| `validation.syncPlanUnknown` | This plan is not offered. Choose another one. | Tento tarif se nenabízí. Vyberte jiný. |

    de: "Dieses Konto bei Moony cloud hat bereits einen Tarif." / "Der Server hat eine Zahlungsseite angeboten, die Moony nicht öffnet." / "Dieser Tarif wird nicht angeboten. Wählen Sie einen anderen."
    es: "Esta cuenta de Moony cloud ya tiene un plan." / "El servidor ofreció una página de pago que Moony no abre." / "Este plan no se ofrece. Elige otro."
    it: "Questo account Moony cloud ha già un piano." / "Il server ha offerto una pagina di pagamento che Moony non apre." / "Questo piano non è disponibile. Scegline un altro."
    nb: "Denne Moony cloud-kontoen har allerede en plan." / "Serveren tilbød en betalingsside som Moony ikke åpner." / "Denne planen tilbys ikke. Velg en annen."
    pl: "To konto w Moony cloud ma już plan." / "Serwer zaproponował stronę płatności, której Moony nie otworzy." / "Ten plan nie jest oferowany. Wybierz inny."
    sv: "Det här Moony cloud-kontot har redan en plan." / "Servern erbjöd en betalningssida som Moony inte öppnar." / "Den här planen erbjuds inte. Välj en annan."
    ja: "この Moony cloud アカウントにはすでにプランがあります。" / "サーバーが、Moony では開かない支払いページを示しました。" / "このプランは提供されていません。別のプランを選んでください。"
    zh: "此 Moony cloud 账户已有套餐。" / "服务器提供了 Moony 不会打开的付款页面。" / "此套餐不提供。请选择其他套餐。"
- [ ] **Step 4: Run, expect pass.**
  `cd src-tauri && cargo test --lib services::sync::engine::tests::payments && cargo test --lib services::sync::payments && cargo test --lib services::sync::engine::tests::hosted`
  `cargo fmt --check && cargo clippy --all-targets -- -D warnings`; `npx vitest run src/i18n/locales.test.ts`
- [ ] **Step 5: Commit.** `feat(sync): Moony cloud's plans, checkout and subscription page as services; a new person's account is made once and kept`

---

### Task 6: Three commands through the type contract

**Files:**
- Modify: `src-tauri/src/commands/sync_hosted.rs` (three commands, `require_desktop`, `open_pay_page`)
- Modify: `src-tauri/src/commands/sync.rs` (the scan), `src-tauri/src/lib.rs` (three registrations after `commands::sync_hosted::sync_access_notice,`), `src-tauri/src/bindings.rs` (register `SyncPortalFlow`, `SyncHostedPlan`, `SyncHostedPlans` after `SyncBillingInterval`)
- Modify: `shared/schema.ts`, `shared/generated-types.ts` (regenerated), `src/lib/tauri-api.ts`

**Interfaces:**
- Consumes: `payments::{hosted_plans, checkout_page, portal_page}`, `InsertCheckout`, `SyncHostedPlans`, `SyncPortalFlow`, `SyncBillingInterval`.
- Produces — commands (in `commands/sync_hosted.rs`, all demo-gated):
  - `sync_hosted_plans() -> Result<SyncHostedPlans>`
  - `sync_hosted_checkout(app: AppHandle, db: State<'_, Database>, plan_id: String, interval: SyncBillingInterval) -> Result<()>` — opens the page in the browser
  - `sync_hosted_portal(app: AppHandle, db: State<'_, Database>, flow: SyncPortalFlow) -> Result<()>` — opens the page in the browser
- Produces — TypeScript (`shared/schema.ts`): `SyncPortalFlow = 'manage' | 'changePlan'`; `SyncHostedPlan { plan: SyncAccessPlan; planId: string; bytes: number; monthly: number; yearly: number; currency: string; trialDays: number }`; `SyncHostedPlans { checkout: boolean; plans: SyncHostedPlan[] }`.
- Produces — wrappers on `deviceSyncApi`: `hostedPlans(): Promise<SyncHostedPlans>`, `hostedCheckout(planId: string, interval: SyncBillingInterval): Promise<void>`, `hostedPortal(flow: SyncPortalFlow): Promise<void>`.
- Command scan: **54 → 57** commands; `DEMO_GATED` **14 → 17**.

- [ ] **Step 1: The scan first.** In `commands/sync.rs` tests: `assert_eq!(found.len(), 57);`, `DEMO_GATED: [&str; 17]` with `"sync_hosted_plans", "sync_hosted_checkout", "sync_hosted_portal",` added after `"sync_redeem_voucher",`. In `commands/sync_hosted.rs` add:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_phone_is_refused_before_anything_runs() {
        match require_desktop(true).expect_err("phone") {
            AppError::Validation(key) => assert_eq!(key, HOSTED_UNAVAILABLE),
            other => panic!("{other:?}"),
        }
        assert!(require_desktop(false).is_ok());
    }
}
```

  Run: `cd src-tauri && cargo test --lib commands::sync::tests::every_sync_command_checks_the_flag_first` → FAIL (54 found).
- [ ] **Step 2: The commands.** In `commands/sync_hosted.rs` (module doc gains: "Part 2 (ADR 0041): the plans, the checkout and the subscription page, desktop only, with the hosted flag; Rust opens the page itself and never returns its address."), import `crate::models::sync::{InsertCheckout, SyncBillingInterval, SyncHostedPlans, SyncPortalFlow}` and `crate::services::sync::payments`, then add:

```rust
/// The phone never buys, manages or changes a plan (store rules; ADR 0041): refused before
/// anything runs.
fn require_desktop(on_a_phone: bool) -> Result<()> {
    if on_a_phone {
        Err(AppError::Validation(HOSTED_UNAVAILABLE.into()))
    } else {
        Ok(())
    }
}

/// Hands a checked payment or subscription page to the system browser. The address is never
/// logged or put into the error.
fn open_pay_page(app: &AppHandle, url: &str) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| AppError::Internal("Failed to open the payment page in the browser".into()))
}

/// Whether Moony cloud sells plans now, and which (`payments::hosted_plans`). Asked when a desktop
/// screen shows plans or offers buying, never in a sync round.
#[tauri::command]
pub async fn sync_hosted_plans() -> Result<SyncHostedPlans> {
    require_feature_outside_demo()?;
    require_desktop(cfg!(mobile))?;
    require_hosted_offer()?;
    let relay = HttpRelay::new(&hosted_base_url())?;
    payments::hosted_plans(&relay).await.map_err(app_error)
}

/// Opens Moony cloud's payment page for a plan in the browser (`payments::checkout_page`): on the
/// account this profile knows, or a new one kept for setup. The plan is validated before any
/// network call.
#[tauri::command]
pub async fn sync_hosted_checkout(
    app: AppHandle,
    db: State<'_, Database>,
    plan_id: String,
    interval: SyncBillingInterval,
) -> Result<()> {
    require_feature_outside_demo()?;
    let checkout = InsertCheckout { plan_id, interval };
    checkout.validate()?;
    require_desktop(cfg!(mobile))?;
    require_hosted_offer()?;
    let session = db.current_session()?;
    let base = hosted_base_url();
    let relay = HttpRelay::new(&base)?;
    let url = payments::checkout_page(&relay, &session, &base, &checkout.plan_id, checkout.interval)
        .await
        .map_err(app_error)?;
    open_pay_page(&app, &url)
}

/// Opens Moony cloud's subscription page in the browser (`payments::portal_page`): managing the
/// subscription, or changing its plan.
#[tauri::command]
pub async fn sync_hosted_portal(
    app: AppHandle,
    db: State<'_, Database>,
    flow: SyncPortalFlow,
) -> Result<()> {
    require_feature_outside_demo()?;
    require_desktop(cfg!(mobile))?;
    require_hosted_offer()?;
    let session = db.current_session()?;
    let relay = HttpRelay::new(&hosted_base_url())?;
    let url = payments::portal_page(&relay, &session, flow)
        .await
        .map_err(app_error)?;
    open_pay_page(&app, &url)
}
```

  `lib.rs`: `commands::sync_hosted::sync_hosted_plans,`, `commands::sync_hosted::sync_hosted_checkout,`, `commands::sync_hosted::sync_hosted_portal,` after `commands::sync_hosted::sync_access_notice,`. `bindings.rs`: register `SyncPortalFlow`, `SyncHostedPlan`, `SyncHostedPlans`; regenerate.
- [ ] **Step 3: The TypeScript mirror.** `shared/schema.ts`, after `SyncHostedAccess`:

```ts
/** Which subscription page a person goes to: manage the subscription, or change its plan. */
export type SyncPortalFlow = 'manage' | 'changePlan';

/** A plan Moony cloud sells; amounts in the currency's minor unit, tax included. */
export interface SyncHostedPlan {
  plan: SyncAccessPlan;
  /** The plan's id as the server wrote it; shown as it is for `plan: 'other'`. */
  planId: string;
  bytes: number;
  monthly: number;
  yearly: number;
  currency: string;
  /** Free days before the first charge; 0: none. */
  trialDays: number;
}

/** `sync_hosted_plans`: whether Moony cloud sells plans now, and which. */
export interface SyncHostedPlans {
  checkout: boolean;
  plans: SyncHostedPlan[];
}
```

  `src/lib/tauri-api.ts`: import `SyncBillingInterval`, `SyncHostedPlans`, `SyncPortalFlow`; after `accessNotice`:

```ts
  /** Whether Moony cloud sells plans now, and which (desktop; refused on the phone and in the demo). */
  hostedPlans: () => tauriInvoke<SyncHostedPlans>('sync_hosted_plans'),

  /** Opens the payment page for a plan in the browser (desktop). Its address never reaches the web view. */
  hostedCheckout: (planId: string, interval: SyncBillingInterval) =>
    tauriInvoke<void>('sync_hosted_checkout', { planId, interval }),

  /** Opens the subscription page in the browser (desktop): manage it, or change its plan. */
  hostedPortal: (flow: SyncPortalFlow) => tauriInvoke<void>('sync_hosted_portal', { flow }),
```

- [ ] **Step 4: Run, expect pass.**
  `cd src-tauri && cargo test --lib commands::sync::tests && cargo test --lib commands::sync_hosted && cargo test generate_bindings -- --ignored && cargo fmt --check && cargo clippy --all-targets -- -D warnings`
  `npm run typecheck && npm run lint`
- [ ] **Step 5: Commit.** `feat(sync): plans, checkout and subscription-page commands (desktop only, behind the hosted flag)`

---

### Task 7: The copy in ten languages

Every user-facing string of Tasks 8–13 lands here, before any screen uses it. Merge each fragment into the existing object (`access`, `setup.server`, `hostedDelete`, `turnOff` exist; `cloudPlan`, `cloudChange`, `cloudPay` are new top-level objects of `deviceSync.json`; `storage.hosted` exists in `settings.json`). Keep each file's existing key order and append new keys at the end of their object. No string names the payment provider, a price, a tax or a time of day.

**Files:**
- Modify: `src/i18n/locales/{en,cs,de,es,it,nb,pl,sv,ja,zh}/deviceSync.json`, `src/i18n/locales/{…}/settings.json`
- Test: `src/i18n/locales.test.ts` (existing parity gate)

**Interfaces:** Produces the keys listed below (namespace `deviceSync` unless marked `settings`). Plural: `cloudPlan.trial` (count). Variables: `{{date}}`, `{{price}}`, `{{size}}`, `{{count}}`.

- [ ] **Step 1: Failing test.** Add the English fragment only to `en/deviceSync.json` and `en/settings.json`, run `npx vitest run src/i18n/locales.test.ts` → FAIL (nine languages lack the keys).
- [ ] **Step 2: English and Czech.**

`en/deviceSync.json`:

```json
{
  "access": {
    "trialUntil": "Free trial until {{date}}",
    "renewsOn": "Renews {{date}}",
    "paymentFailed": "Payment failed",
    "retryUntil": "Retrying until {{date}}",
    "cancelled": "Cancelled",
    "runsUntil": "Runs until {{date}}",
    "price": {
      "monthly": "{{price}} a month",
      "yearly": "{{price}} a year",
      "thenMonthly": "Then {{price}} a month",
      "thenYearly": "Then {{price}} a year"
    },
    "pastDue": {
      "title": "Payment for Moony cloud failed",
      "body": "Sync keeps running for now. If the payment does not go through by {{date}}, the subscription ends and sync stops.",
      "bodyNoDate": "Sync keeps running for now. If the payment does not go through, the subscription ends and sync stops."
    },
    "canceling": { "title": "The subscription ends {{date}}" },
    "changePlan": "Change plan…",
    "manage": "Manage…",
    "renew": "Renew…",
    "subscribe": "Subscribe…"
  },
  "cloudPlan": {
    "title": "Choose a plan. You can change it at any time.",
    "monthly": "Monthly",
    "yearly": "Yearly",
    "interval": "Billing period",
    "usage": "Your data take {{size}} now.",
    "tooSmall": "Too small for your data",
    "trial_one": "Free for the first {{count}} day.",
    "trial_other": "Free for the first {{count}} days.",
    "payNote": "You pay in your browser, on the payment page. You enter your e-mail and card there; Moony never receives them.",
    "devicesFree": "Your phone and other devices join without paying again.",
    "continue": "Continue to payment",
    "subscribeTitle": "Subscribe to Moony cloud",
    "renewTitle": "Renew the subscription",
    "afterPay": "Once you have paid, sync starts by itself.",
    "current": "Current plan"
  },
  "cloudChange": {
    "title": "Change plan",
    "rule": "A larger plan applies at once. A smaller one starts with the next period, and only if your data fit in it.",
    "confirmNote": "You confirm the change on the payment page, where your card is saved.",
    "continue": "Continue on the payment page"
  },
  "cloudPay": {
    "title": "Finish the payment in your browser",
    "body": "We opened the payment page. Once the payment is confirmed, this window moves on by itself. That can take a few minutes.",
    "openAgain": "Open the payment page again",
    "backToPlans": "Back to plans",
    "stopped": "No payment has arrived yet. If you have paid, check again in a moment.",
    "checkAgain": "Check again",
    "arrived": "Paid. Sync is running.",
    "portalOpened": "The subscription settings opened in your browser."
  },
  "setup": { "server": { "choosePlan": "Choose a plan instead" } },
  "hostedDelete": { "paidNote": "The subscription is cancelled with it; the period already paid is not refunded." },
  "turnOff": { "hintPaid": "Local data stays. Other devices keep syncing, and your subscription keeps running." }
}
```

`en/settings.json` → `storage.hosted`: `"larger": "Free up space, or change to a larger plan."`, `"free": "Free up space to make room for new documents and photos."`

`cs/deviceSync.json`:

```json
{
  "access": {
    "trialUntil": "Zkušební doba do {{date}}",
    "renewsOn": "Obnoví se {{date}}",
    "paymentFailed": "Platba neprošla",
    "retryUntil": "Zkoušíme ji znovu do {{date}}",
    "cancelled": "Zrušeno",
    "runsUntil": "Běží do {{date}}",
    "price": {
      "monthly": "{{price}} měsíčně",
      "yearly": "{{price}} ročně",
      "thenMonthly": "Potom {{price}} měsíčně",
      "thenYearly": "Potom {{price}} ročně"
    },
    "pastDue": {
      "title": "Platba za Moony cloud neprošla",
      "body": "Synchronizace zatím běží dál. Když se platbu nepodaří strhnout do {{date}}, předplatné skončí a synchronizace se zastaví.",
      "bodyNoDate": "Synchronizace zatím běží dál. Když se platbu nepodaří strhnout, předplatné skončí a synchronizace se zastaví."
    },
    "canceling": { "title": "Předplatné skončí {{date}}" },
    "changePlan": "Změnit tarif…",
    "manage": "Spravovat…",
    "renew": "Obnovit…",
    "subscribe": "Předplatit…"
  },
  "cloudPlan": {
    "title": "Vyberte tarif. Změnit ho můžete kdykoli.",
    "monthly": "Měsíčně",
    "yearly": "Ročně",
    "interval": "Období platby",
    "usage": "Vaše data teď zabírají {{size}}.",
    "tooSmall": "Na vaše data je malý",
    "trial_one": "První {{count}} den zdarma.",
    "trial_few": "První {{count}} dny zdarma.",
    "trial_many": "Prvních {{count}} dne zdarma.",
    "trial_other": "Prvních {{count}} dní zdarma.",
    "payNote": "Platíte v prohlížeči na platební stránce. E-mail a kartu zadáte tam; Moony je nedostane.",
    "devicesFree": "Telefon a další zařízení připojíte bez dalšího placení.",
    "continue": "Pokračovat k platbě",
    "subscribeTitle": "Předplatit Moony cloud",
    "renewTitle": "Obnovit předplatné",
    "afterPay": "Po zaplacení se synchronizace sama rozběhne.",
    "current": "Současný tarif"
  },
  "cloudChange": {
    "title": "Změnit tarif",
    "rule": "Větší tarif platí hned. Menší začne platit od dalšího období, a jen když se do něj vaše data vejdou.",
    "confirmNote": "Změnu potvrdíte na platební stránce, kde máte uloženou kartu.",
    "continue": "Pokračovat na platební stránce"
  },
  "cloudPay": {
    "title": "Dokončete platbu v prohlížeči",
    "body": "Otevřeli jsme platební stránku. Až bude platba potvrzená, toto okno se samo posune dál. Může to trvat pár minut.",
    "openAgain": "Otevřít platbu znovu",
    "backToPlans": "Zpět na tarify",
    "stopped": "Platba zatím nedorazila. Pokud jste zaplatili, zkontrolujte to za chvíli znovu.",
    "checkAgain": "Zkontrolovat znovu",
    "arrived": "Zaplaceno. Synchronizace běží.",
    "portalOpened": "Správa předplatného se otevřela v prohlížeči."
  },
  "setup": { "server": { "choosePlan": "Raději vybrat tarif" } },
  "hostedDelete": { "paidNote": "Předplatné se tím zruší; už zaplacené období se nevrací." },
  "turnOff": { "hintPaid": "Místní data zůstanou. Ostatní zařízení se synchronizují dál a předplatné běží dál." }
}
```

`cs/settings.json` → `storage.hosted`: `"larger": "Uvolněte místo, nebo přejděte na větší tarif."`, `"free": "Uvolněte místo pro nové dokumenty a fotky."`

- [ ] **Step 3: The other eight languages.** Same keys and structure; the values in this order: `access.trialUntil | renewsOn | paymentFailed | retryUntil | cancelled | runsUntil`; `access.price.monthly | yearly | thenMonthly | thenYearly`; `access.pastDue.title | body | bodyNoDate`; `access.canceling.title`; `access.changePlan | manage | renew | subscribe`; `cloudPlan.*`; `cloudChange.*`; `cloudPay.*`; `setup.server.choosePlan`; `hostedDelete.paidNote`; `turnOff.hintPaid`; `settings: storage.hosted.larger | free`.

**de** (plural `one`, `other`):
- access: "Testzeitraum bis {{date}}" | "Verlängert sich am {{date}}" | "Zahlung fehlgeschlagen" | "Neuer Versuch bis {{date}}" | "Gekündigt" | "Läuft bis {{date}}"
- price: "{{price}} pro Monat" | "{{price}} pro Jahr" | "Danach {{price}} pro Monat" | "Danach {{price}} pro Jahr"
- pastDue: "Die Zahlung für Moony cloud ist fehlgeschlagen" | "Die Synchronisierung läuft vorerst weiter. Geht die Zahlung bis {{date}} nicht durch, endet das Abonnement und die Synchronisierung stoppt." | "Die Synchronisierung läuft vorerst weiter. Geht die Zahlung nicht durch, endet das Abonnement und die Synchronisierung stoppt."
- canceling.title: "Das Abonnement endet am {{date}}"
- actions: "Tarif ändern…" | "Verwalten…" | "Erneuern…" | "Abonnieren…"
- cloudPlan: title "Wählen Sie einen Tarif. Sie können ihn jederzeit ändern." · monthly "Monatlich" · yearly "Jährlich" · interval "Abrechnungszeitraum" · usage "Ihre Daten belegen jetzt {{size}}." · tooSmall "Zu klein für Ihre Daten" · trial_one "{{count}} Tag gratis zum Start." · trial_other "{{count}} Tage gratis zum Start." · payNote "Sie bezahlen im Browser auf der Zahlungsseite. E-Mail und Karte geben Sie dort ein; Moony erhält sie nie." · devicesFree "Ihr Telefon und weitere Geräte verbinden Sie ohne weitere Zahlung." · continue "Weiter zur Zahlung" · subscribeTitle "Moony cloud abonnieren" · renewTitle "Abonnement erneuern" · afterPay "Nach der Zahlung startet die Synchronisierung von selbst." · current "Aktueller Tarif"
- cloudChange: "Tarif ändern" | "Ein größerer Tarif gilt sofort. Ein kleinerer gilt ab dem nächsten Zeitraum und nur, wenn Ihre Daten hineinpassen." | "Sie bestätigen die Änderung auf der Zahlungsseite, auf der Ihre Karte gespeichert ist." | "Auf der Zahlungsseite fortfahren"
- cloudPay: "Schließen Sie die Zahlung im Browser ab" | "Wir haben die Zahlungsseite geöffnet. Sobald die Zahlung bestätigt ist, geht dieses Fenster von selbst weiter. Das kann einige Minuten dauern." | "Zahlungsseite erneut öffnen" | "Zurück zu den Tarifen" | "Bisher ist keine Zahlung eingegangen. Wenn Sie bezahlt haben, prüfen Sie es gleich noch einmal." | "Erneut prüfen" | "Bezahlt. Die Synchronisierung läuft." | "Die Abonnementverwaltung wurde im Browser geöffnet."
- "Stattdessen einen Tarif wählen" | "Das Abonnement wird damit gekündigt; der bereits bezahlte Zeitraum wird nicht erstattet." | "Lokale Daten bleiben. Andere Geräte synchronisieren weiter, und Ihr Abonnement läuft weiter."
- settings: "Geben Sie Speicherplatz frei oder wechseln Sie zu einem größeren Tarif." | "Geben Sie Speicherplatz frei, damit neue Dokumente und Fotos Platz haben."

**es** (plural `one`, `many`, `other`; tú):
- access: "Prueba gratuita hasta el {{date}}" | "Se renueva el {{date}}" | "El pago no se ha realizado" | "Se reintentará hasta el {{date}}" | "Cancelada" | "Activa hasta el {{date}}"
- price: "{{price}} al mes" | "{{price}} al año" | "Después, {{price}} al mes" | "Después, {{price}} al año"
- pastDue: "El pago de Moony cloud no se ha realizado" | "La sincronización sigue funcionando por ahora. Si el pago no se completa antes del {{date}}, la suscripción termina y la sincronización se detiene." | "La sincronización sigue funcionando por ahora. Si el pago no se completa, la suscripción termina y la sincronización se detiene."
- canceling.title: "La suscripción termina el {{date}}"
- actions: "Cambiar de plan…" | "Gestionar…" | "Renovar…" | "Suscribirse…"
- cloudPlan: "Elige un plan. Puedes cambiarlo cuando quieras." · "Mensual" · "Anual" · "Periodo de facturación" · "Tus datos ocupan ahora {{size}}." · "Demasiado pequeño para tus datos" · trial_one "Gratis el primer {{count}} día." · trial_many "Gratis los primeros {{count}} días." · trial_other "Gratis los primeros {{count}} días." · "Pagas en el navegador, en la página de pago. Allí introduces tu correo y tu tarjeta; Moony nunca los recibe." · "Tu teléfono y otros dispositivos se unen sin pagar de nuevo." · "Continuar al pago" · "Suscribirse a Moony cloud" · "Renovar la suscripción" · "Cuando hayas pagado, la sincronización empieza sola." · "Plan actual"
- cloudChange: "Cambiar de plan" | "Un plan mayor se aplica al momento. Uno menor empieza en el siguiente periodo y solo si tus datos caben." | "Confirmas el cambio en la página de pago, donde está guardada tu tarjeta." | "Continuar en la página de pago"
- cloudPay: "Termina el pago en el navegador" | "Hemos abierto la página de pago. Cuando se confirme el pago, esta ventana avanzará sola. Puede tardar unos minutos." | "Volver a abrir la página de pago" | "Volver a los planes" | "Todavía no ha llegado ningún pago. Si ya has pagado, vuelve a comprobarlo en un momento." | "Comprobar de nuevo" | "Pagado. La sincronización está en marcha." | "La gestión de la suscripción se ha abierto en el navegador."
- "Elegir un plan en su lugar" | "La suscripción se cancela con ello; el periodo ya pagado no se reembolsa." | "Los datos locales se conservan. Los demás dispositivos siguen sincronizando y tu suscripción sigue activa."
- settings: "Libera espacio o cámbiate a un plan mayor." | "Libera espacio para que quepan nuevos documentos y fotos."

**it** (plural `one`, `many`, `other`; tu):
- access: "Prova gratuita fino al {{date}}" | "Si rinnova il {{date}}" | "Pagamento non riuscito" | "Nuovi tentativi fino al {{date}}" | "Annullato" | "Attivo fino al {{date}}"
- price: "{{price}} al mese" | "{{price}} all'anno" | "Poi {{price}} al mese" | "Poi {{price}} all'anno"
- pastDue: "Il pagamento di Moony cloud non è riuscito" | "Per ora la sincronizzazione continua. Se il pagamento non va a buon fine entro il {{date}}, l'abbonamento termina e la sincronizzazione si ferma." | "Per ora la sincronizzazione continua. Se il pagamento non va a buon fine, l'abbonamento termina e la sincronizzazione si ferma."
- canceling.title: "L'abbonamento termina il {{date}}"
- actions: "Cambia piano…" | "Gestisci…" | "Rinnova…" | "Abbonati…"
- cloudPlan: "Scegli un piano. Puoi cambiarlo in qualsiasi momento." · "Mensile" · "Annuale" · "Periodo di fatturazione" · "I tuoi dati occupano ora {{size}}." · "Troppo piccolo per i tuoi dati" · trial_one "Gratis il primo {{count}} giorno." · trial_many "Gratis i primi {{count}} giorni." · trial_other "Gratis i primi {{count}} giorni." · "Paghi nel browser, sulla pagina di pagamento. Lì inserisci e-mail e carta; Moony non li riceve mai." · "Il telefono e gli altri dispositivi si collegano senza pagare di nuovo." · "Continua al pagamento" · "Abbonati a Moony cloud" · "Rinnova l'abbonamento" · "Dopo il pagamento la sincronizzazione parte da sola." · "Piano attuale"
- cloudChange: "Cambia piano" | "Un piano più grande vale subito. Uno più piccolo parte dal periodo successivo e solo se i tuoi dati ci stanno." | "Confermi la modifica sulla pagina di pagamento, dove è salvata la tua carta." | "Continua sulla pagina di pagamento"
- cloudPay: "Completa il pagamento nel browser" | "Abbiamo aperto la pagina di pagamento. Quando il pagamento sarà confermato, questa finestra andrà avanti da sola. Può richiedere qualche minuto." | "Riapri la pagina di pagamento" | "Torna ai piani" | "Nessun pagamento è ancora arrivato. Se hai pagato, controlla di nuovo tra poco." | "Controlla di nuovo" | "Pagato. La sincronizzazione è attiva." | "La gestione dell'abbonamento si è aperta nel browser."
- "Scegli invece un piano" | "L'abbonamento viene annullato; il periodo già pagato non viene rimborsato." | "I dati locali restano. Gli altri dispositivi continuano a sincronizzarsi e il tuo abbonamento resta attivo."
- settings: "Libera spazio oppure passa a un piano più grande." | "Libera spazio per nuovi documenti e foto."

**nb** (plural `one`, `other`):
- access: "Gratis prøveperiode til {{date}}" | "Fornyes {{date}}" | "Betalingen mislyktes" | "Prøver igjen til {{date}}" | "Avsluttet" | "Løper til {{date}}"
- price: "{{price}} per måned" | "{{price}} per år" | "Deretter {{price}} per måned" | "Deretter {{price}} per år"
- pastDue: "Betalingen for Moony cloud mislyktes" | "Synkroniseringen fortsetter inntil videre. Hvis betalingen ikke går gjennom innen {{date}}, avsluttes abonnementet og synkroniseringen stopper." | "Synkroniseringen fortsetter inntil videre. Hvis betalingen ikke går gjennom, avsluttes abonnementet og synkroniseringen stopper."
- canceling.title: "Abonnementet slutter {{date}}"
- actions: "Bytt plan…" | "Administrer…" | "Forny…" | "Abonner…"
- cloudPlan: "Velg en plan. Du kan bytte når som helst." · "Månedlig" · "Årlig" · "Betalingsperiode" · "Dataene dine tar nå {{size}}." · "For liten for dataene dine" · trial_one "Gratis den første {{count}} dagen." · trial_other "Gratis de første {{count}} dagene." · "Du betaler i nettleseren, på betalingssiden. Der oppgir du e-post og kort; Moony får dem aldri." · "Telefonen og andre enheter kobles til uten å betale på nytt." · "Fortsett til betaling" · "Abonner på Moony cloud" · "Forny abonnementet" · "Når du har betalt, starter synkroniseringen av seg selv." · "Nåværende plan"
- cloudChange: "Bytt plan" | "En større plan gjelder med en gang. En mindre starter fra neste periode, og bare hvis dataene dine får plass." | "Du bekrefter endringen på betalingssiden, der kortet ditt er lagret." | "Fortsett på betalingssiden"
- cloudPay: "Fullfør betalingen i nettleseren" | "Vi har åpnet betalingssiden. Når betalingen er bekreftet, går dette vinduet videre av seg selv. Det kan ta noen minutter." | "Åpne betalingssiden igjen" | "Tilbake til planene" | "Ingen betaling har kommet ennå. Hvis du har betalt, sjekk igjen om litt." | "Sjekk igjen" | "Betalt. Synkroniseringen kjører." | "Abonnementsinnstillingene ble åpnet i nettleseren."
- "Velg en plan i stedet" | "Abonnementet avsluttes samtidig; perioden som allerede er betalt, refunderes ikke." | "Lokale data blir værende. Andre enheter fortsetter å synkronisere, og abonnementet ditt løper videre."
- settings: "Frigjør plass, eller bytt til en større plan." | "Frigjør plass til nye dokumenter og bilder."

**pl** (plural `one`, `few`, `many`, `other`):
- access: "Okres próbny do {{date}}" | "Odnawia się {{date}}" | "Płatność nie powiodła się" | "Ponawiamy do {{date}}" | "Anulowana" | "Działa do {{date}}"
- price: "{{price}} miesięcznie" | "{{price}} rocznie" | "Potem {{price}} miesięcznie" | "Potem {{price}} rocznie"
- pastDue: "Płatność za Moony cloud nie powiodła się" | "Synchronizacja na razie działa dalej. Jeśli płatność nie przejdzie do {{date}}, subskrypcja się skończy, a synchronizacja zatrzyma." | "Synchronizacja na razie działa dalej. Jeśli płatność nie przejdzie, subskrypcja się skończy, a synchronizacja zatrzyma."
- canceling.title: "Subskrypcja kończy się {{date}}"
- actions: "Zmień plan…" | "Zarządzaj…" | "Odnów…" | "Subskrybuj…"
- cloudPlan: "Wybierz plan. Możesz go zmienić w każdej chwili." · "Miesięcznie" · "Rocznie" · "Okres rozliczeniowy" · "Twoje dane zajmują teraz {{size}}." · "Za mały na Twoje dane" · trial_one "Pierwszy {{count}} dzień za darmo." · trial_few "Pierwsze {{count}} dni za darmo." · trial_many "Pierwsze {{count}} dni za darmo." · trial_other "Pierwsze {{count}} dnia za darmo." · "Płacisz w przeglądarce, na stronie płatności. Tam podajesz e-mail i kartę; Moony ich nie dostaje." · "Telefon i inne urządzenia dołączysz bez dodatkowej opłaty." · "Przejdź do płatności" · "Subskrybuj Moony cloud" · "Odnów subskrypcję" · "Po zapłacie synchronizacja ruszy sama." · "Obecny plan"
- cloudChange: "Zmień plan" | "Większy plan obowiązuje od razu. Mniejszy zacznie obowiązywać od kolejnego okresu i tylko wtedy, gdy Twoje dane się zmieszczą." | "Zmianę potwierdzisz na stronie płatności, na której masz zapisaną kartę." | "Kontynuuj na stronie płatności"
- cloudPay: "Dokończ płatność w przeglądarce" | "Otworzyliśmy stronę płatności. Gdy płatność zostanie potwierdzona, to okno samo przejdzie dalej. Może to potrwać kilka minut." | "Otwórz stronę płatności ponownie" | "Wróć do planów" | "Płatność jeszcze nie dotarła. Jeśli płatność została wykonana, sprawdź ponownie za chwilę." | "Sprawdź ponownie" | "Opłacono. Synchronizacja działa." | "Zarządzanie subskrypcją otworzyło się w przeglądarce."
- "Wybierz zamiast tego plan" | "Subskrypcja zostanie przy tym anulowana; za już opłacony okres nie ma zwrotu." | "Dane lokalne zostają. Inne urządzenia dalej się synchronizują, a Twoja subskrypcja trwa dalej."
- settings: "Zwolnij miejsce albo przejdź na większy plan." | "Zwolnij miejsce na nowe dokumenty i zdjęcia."

**sv** (plural `one`, `other`):
- access: "Gratis provperiod till {{date}}" | "Förnyas {{date}}" | "Betalningen misslyckades" | "Försöker igen till {{date}}" | "Uppsagd" | "Löper till {{date}}"
- price: "{{price}} per månad" | "{{price}} per år" | "Därefter {{price}} per månad" | "Därefter {{price}} per år"
- pastDue: "Betalningen för Moony cloud misslyckades" | "Synkroniseringen fortsätter tills vidare. Om betalningen inte går igenom senast {{date}} upphör prenumerationen och synkroniseringen stoppas." | "Synkroniseringen fortsätter tills vidare. Om betalningen inte går igenom upphör prenumerationen och synkroniseringen stoppas."
- canceling.title: "Prenumerationen upphör {{date}}"
- actions: "Byt plan…" | "Hantera…" | "Förnya…" | "Prenumerera…"
- cloudPlan: "Välj en plan. Du kan byta när som helst." · "Månadsvis" · "Årsvis" · "Betalningsperiod" · "Dina data tar nu {{size}}." · "För liten för dina data" · trial_one "Gratis den första {{count}} dagen." · trial_other "Gratis de första {{count}} dagarna." · "Du betalar i webbläsaren, på betalningssidan. Där anger du e-post och kort; Moony får dem aldrig." · "Telefonen och andra enheter ansluts utan att du betalar igen." · "Fortsätt till betalning" · "Prenumerera på Moony cloud" · "Förnya prenumerationen" · "När du har betalat startar synkroniseringen av sig själv." · "Nuvarande plan"
- cloudChange: "Byt plan" | "En större plan gäller direkt. En mindre börjar gälla från nästa period, och bara om dina data får plats." | "Du bekräftar ändringen på betalningssidan, där ditt kort är sparat." | "Fortsätt på betalningssidan"
- cloudPay: "Slutför betalningen i webbläsaren" | "Vi har öppnat betalningssidan. När betalningen är bekräftad går det här fönstret vidare av sig självt. Det kan ta några minuter." | "Öppna betalningssidan igen" | "Tillbaka till planerna" | "Ingen betalning har kommit än. Om du har betalat, kontrollera igen om en stund." | "Kontrollera igen" | "Betalt. Synkroniseringen körs." | "Prenumerationsinställningarna öppnades i webbläsaren."
- "Välj en plan i stället" | "Prenumerationen sägs upp samtidigt; den redan betalda perioden återbetalas inte." | "Lokala data finns kvar. Andra enheter fortsätter att synkronisera och din prenumeration löper vidare."
- settings: "Frigör utrymme eller byt till en större plan." | "Frigör utrymme för nya dokument och foton."

**ja** (plural `other` only):
- access: "無料お試しは {{date}} まで" | "{{date}} に更新" | "支払いに失敗しました" | "{{date}} まで再試行します" | "解約済み" | "{{date}} まで有効"
- price: "月額 {{price}}" | "年額 {{price}}" | "その後は月額 {{price}}" | "その後は年額 {{price}}"
- pastDue: "Moony cloud の支払いに失敗しました" | "同期は当面続きます。{{date}} までに支払いが完了しないと、サブスクリプションが終了し、同期が停止します。" | "同期は当面続きます。支払いが完了しないと、サブスクリプションが終了し、同期が停止します。"
- canceling.title: "サブスクリプションは {{date}} に終了します"
- actions: "プランを変更…" | "管理…" | "更新…" | "購読する…"
- cloudPlan: "プランを選んでください。いつでも変更できます。" · "月払い" · "年払い" · "支払い間隔" · "現在のデータ量は {{size}} です。" · "データに対して容量が足りません" · trial_other "最初の {{count}} 日間は無料です。" · "お支払いはブラウザの支払いページで行います。メールアドレスとカードはそこで入力し、Moony には渡りません。" · "スマートフォンやほかのデバイスは追加料金なしで参加できます。" · "支払いへ進む" · "Moony cloud を購読" · "サブスクリプションを更新" · "支払いが済むと、同期は自動的に始まります。" · "現在のプラン"
- cloudChange: "プランを変更" | "大きいプランはすぐに適用されます。小さいプランは次の期間から、データが収まる場合にのみ適用されます。" | "変更は、カードが保存されている支払いページで確定します。" | "支払いページで続ける"
- cloudPay: "ブラウザで支払いを完了してください" | "支払いページを開きました。支払いが確認されると、この画面は自動的に次へ進みます。数分かかることがあります。" | "支払いページをもう一度開く" | "プランに戻る" | "まだ支払いが届いていません。支払い済みの場合は、少ししてからもう一度確認してください。" | "もう一度確認" | "支払いが完了しました。同期中です。" | "サブスクリプションの管理画面をブラウザで開きました。"
- "代わりにプランを選ぶ" | "サブスクリプションも同時に解約されます。支払い済みの期間は返金されません。" | "ローカルデータは残ります。ほかのデバイスは同期を続け、サブスクリプションも継続します。"
- settings: "空き容量を増やすか、より大きなプランに変更してください。" | "新しい書類や写真のために空き容量を増やしてください。"

**zh** (plural `other` only; 您):
- access: "免费试用至 {{date}}" | "{{date}} 续订" | "付款失败" | "将重试至 {{date}}" | "已取消" | "有效至 {{date}}"
- price: "每月 {{price}}" | "每年 {{price}}" | "之后每月 {{price}}" | "之后每年 {{price}}"
- pastDue: "Moony cloud 付款失败" | "同步暂时继续。如果在 {{date}} 前付款仍未成功，订阅将结束，同步也会停止。" | "同步暂时继续。如果付款仍未成功，订阅将结束，同步也会停止。"
- canceling.title: "订阅将于 {{date}} 结束"
- actions: "更改套餐…" | "管理…" | "续订…" | "订阅…"
- cloudPlan: "请选择套餐。您可以随时更改。" · "按月" · "按年" · "计费周期" · "您的数据目前占用 {{size}}。" · "容量不足以存放您的数据" · trial_other "前 {{count}} 天免费。" · "您将在浏览器的付款页面上付款。电子邮件和银行卡信息在那里填写，Moony 不会收到。" · "手机和其他设备加入无需再次付费。" · "继续付款" · "订阅 Moony cloud" · "续订" · "付款后，同步将自动开始。" · "当前套餐"
- cloudChange: "更改套餐" | "更大的套餐立即生效。更小的套餐从下一个周期开始生效，且仅在您的数据放得下时可用。" | "您将在保存了银行卡的付款页面上确认更改。" | "在付款页面继续"
- cloudPay: "请在浏览器中完成付款" | "我们已打开付款页面。付款确认后，此窗口会自动继续。这可能需要几分钟。" | "重新打开付款页面" | "返回套餐" | "尚未收到付款。如果您已付款，请稍后再检查一次。" | "再次检查" | "已付款。同步正在运行。" | "订阅管理已在浏览器中打开。"
- "改为选择套餐" | "订阅将随之取消；已付费的期间不予退款。" | "本地数据会保留。其他设备继续同步，您的订阅也会继续。"
- settings: "请释放空间，或更换为更大的套餐。" | "请释放空间，为新的文档和照片腾出位置。"

- [ ] **Step 4: Run, expect pass.** `npx vitest run src/i18n/locales.test.ts src/i18n/languages.test.ts && npm run format:check && npm run lint`
  Then `grep -rn -i "€\|vat\|dph\|mwst" src/i18n/locales` → no output, and no locale names the provider: grep `src/i18n/locales` for the name in `payments::PAY_HOSTS` (without its `.com`) → no output.
- [ ] **Step 5: Commit.** `feat(i18n): copy of Moony cloud's plans, payment and subscription states in ten languages`

---

### Task 8: The rules as pure functions — every state, its notice, its actions, its price

**Files:**
- Create: `src/utils/hosted-plans.ts`, `src/utils/hosted-plans.test.ts`
- Modify: `src/utils/hosted-access.ts`, `src/utils/hosted-access.test.ts`
- Modify: `src/hooks/use-access-text.ts`

**Interfaces:**
- Consumes: `runs` (Task 2); the keys of Task 7.
- Produces (`src/utils/hosted-plans.ts`):
  - `PAY_POLL_MS = 4_000`, `PAY_WAIT_MS = 900_000`
  - `sortedPlans(plans: readonly SyncHostedPlan[]): SyncHostedPlan[]` (by `bytes`, then `planId`)
  - `planAmount(plan: SyncHostedPlan, interval: SyncBillingInterval): number`
  - `formatMinorAmount(minor: number, currency: string, locale: string): string`
  - `planFits(plan: Pick<SyncHostedPlan, 'bytes'>, usedBytes: number | null): boolean`
  - `defaultPlanId(plans: readonly SyncHostedPlan[], usedBytes: number | null): string | null`
  - `largerPlanExists(plans: readonly SyncHostedPlan[], quotaBytes: number | null): boolean`
  - `trialDaysShown(plan: Pick<SyncHostedPlan, 'trialDays'>, access: Pick<SyncHostedAccess, 'source'> | null | undefined): number | null`
  - `dataEstimateBytes(overview: Pick<StorageOverview, 'databaseBytes' | 'photos' | 'realEstateDocuments' | 'insuranceDocuments'> | undefined): number | null`
  - `paymentArrived(access: Pick<SyncHostedAccess, 'source' | 'state'> | null | undefined): boolean`
  - `payWaitOver(startedAtMs: number, nowMs: number): boolean`
  - `type AccessPricePart = { key: 'access.price.monthly' | 'access.price.yearly' | 'access.price.thenMonthly' | 'access.price.thenYearly'; minor: number; currency: string }`
  - `accessPricePart(access: SyncHostedAccess, plans: readonly SyncHostedPlan[]): AccessPricePart | null`
- Produces (`src/utils/hosted-access.ts`):
  - `AccessPart` keys: `'access.givenUntil' | 'access.paidUntil' | 'access.endedOn' | 'access.deletesOn' | 'access.trialUntil' | 'access.renewsOn' | 'access.retryUntil' | 'access.runsUntil'` (with `at`), `'access.noEnd' | 'access.none' | 'access.paymentFailed' | 'access.cancelled'`
  - `AccessNotice` adds `{ kind: 'pastDue'; retryUntil: number | null }` and `{ kind: 'canceling'; endsAt: number; deletesAt: number }`
  - `canBuy(access: Pick<SyncHostedAccess, 'source' | 'state' | 'endsAt'>): boolean`
  - `hasPaidSubscription(access: Pick<SyncHostedAccess, 'source' | 'state'> | null | undefined): boolean`
  - `type AccessAction = 'redeem' | 'subscribe' | 'renew' | 'resume' | 'manage' | 'changePlan' | 'turnOff'`
  - `interface AccessOffers { vouchers: boolean; payments: boolean }`
  - `accessRowActions(access: SyncHostedAccess, notice: AccessNotice | null, offers: AccessOffers): AccessAction[]`
  - `accessNoticeActions(notice: AccessNotice, access: SyncHostedAccess | null | undefined, offers: AccessOffers): AccessAction[]`
- Produces (`useAccessText`): `line(access, options?: { notice?: AccessNotice | null; price?: AccessPricePart | null }): string` (the price part last, only when given); `notice(n)` words `pastDue` (`access.pastDue.title`, `body` with `{date}` or `bodyNoDate`) and `canceling` (`access.canceling.title` with `{date: endsAt}`, body `access.endsSoon.body` with `{deletes}`).

Action meaning (for Tasks 11–12): `redeem` → the voucher dialog; `subscribe` → the buy dialog titled `cloudPlan.subscribeTitle`, label `access.subscribe`; `renew` → the buy dialog titled `cloudPlan.renewTitle`, label `access.renew`; `resume` → subscription page `manage`, label `access.renew`; `manage` → subscription page `manage`, label `access.manage`; `changePlan` → the change-plan dialog, label `access.changePlan`; `turnOff` → the turn-off dialog, label `turnOff.confirm`.

- [ ] **Step 1: Failing tests.** `src/utils/hosted-plans.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { SyncHostedAccess, SyncHostedPlan } from '@shared/schema';
import {
  PAY_POLL_MS,
  PAY_WAIT_MS,
  accessPricePart,
  dataEstimateBytes,
  defaultPlanId,
  formatMinorAmount,
  largerPlanExists,
  paymentArrived,
  payWaitOver,
  planAmount,
  planFits,
  sortedPlans,
  trialDaysShown,
} from './hosted-plans';

const plan = (p: Partial<SyncHostedPlan> = {}): SyncHostedPlan => ({
  plan: 'basic',
  planId: 'basic',
  bytes: 1_000_000,
  monthly: 100,
  yearly: 1000,
  currency: 'EUR',
  trialDays: 14,
  ...p,
});
const PLANS = [
  plan({ plan: 'plus', planId: 'plus', bytes: 5_000_000, monthly: 200, yearly: 2000 }),
  plan(),
];
const access = (a: Partial<SyncHostedAccess> = {}): SyncHostedAccess => ({
  connected: true,
  source: 'paid',
  plan: 'basic',
  planId: 'basic',
  state: 'active',
  endsAt: null,
  deletesAt: null,
  quotaBytes: 1_000_000,
  interval: 'monthly',
  renewsAt: 2_000_000_000,
  retryUntil: null,
  ...a,
});

describe('the wait', () => {
  it('asks every 4 seconds for at most 15 minutes', () => {
    expect(PAY_POLL_MS).toBe(4_000);
    expect(PAY_WAIT_MS).toBe(15 * 60_000);
    expect(payWaitOver(0, PAY_WAIT_MS - 1)).toBe(false);
    expect(payWaitOver(0, PAY_WAIT_MS)).toBe(true);
  });

  it('ends only on a paid plan that runs, never on a running gift', () => {
    for (const state of ['trialing', 'active', 'pastDue', 'canceling'] as const) {
      expect(paymentArrived(access({ state }))).toBe(true);
    }
    expect(paymentArrived(access({ state: 'ended' }))).toBe(false);
    expect(paymentArrived(access({ source: 'gift', state: 'active' }))).toBe(false);
    expect(paymentArrived(access({ source: 'none', state: 'none' }))).toBe(false);
    expect(paymentArrived(null)).toBe(false);
    expect(paymentArrived(undefined)).toBe(false);
  });
});

describe('plans', () => {
  it('sort by size and pick the smallest that fits', () => {
    expect(sortedPlans(PLANS).map((p) => p.planId)).toEqual(['basic', 'plus']);
    expect(defaultPlanId(PLANS, null)).toBe('basic');
    expect(defaultPlanId(PLANS, 2_000_000)).toBe('plus');
    expect(defaultPlanId(PLANS, 9_000_000)).toBe('plus');
    expect(defaultPlanId([], 1)).toBeNull();
  });

  it('fit when the data are not larger than the plan', () => {
    expect(planFits(plan(), 1_000_000)).toBe(true);
    expect(planFits(plan(), 1_000_001)).toBe(false);
    expect(planFits(plan(), null)).toBe(true);
    expect(largerPlanExists(PLANS, 1_000_000)).toBe(true);
    expect(largerPlanExists(PLANS, 5_000_000)).toBe(false);
    expect(largerPlanExists(PLANS, null)).toBe(false);
    expect(largerPlanExists([], 1)).toBe(false);
  });

  it('price by interval in the currency minor unit', () => {
    expect(planAmount(plan(), 'monthly')).toBe(100);
    expect(planAmount(plan(), 'yearly')).toBe(1000);
    expect(formatMinorAmount(100, 'EUR', 'en')).toBe('€1.00');
    expect(formatMinorAmount(1000, 'EUR', 'en')).toBe('€10.00');
    expect(formatMinorAmount(100, 'EUR', 'cs').replace(/\s/g, ' ')).toBe('1,00 €');
    expect(formatMinorAmount(100, 'JPY', 'en')).toBe('¥100');
    expect(formatMinorAmount(100, 'NOT A CODE', 'en')).toBe('100 NOT A CODE');
  });

  it('promise the free period only to a new account or one without a source', () => {
    expect(trialDaysShown(plan(), null)).toBe(14);
    expect(trialDaysShown(plan(), undefined)).toBe(14);
    expect(trialDaysShown(plan(), { source: 'none' })).toBe(14);
    expect(trialDaysShown(plan(), { source: 'gift' })).toBeNull();
    expect(trialDaysShown(plan(), { source: 'paid' })).toBeNull();
    expect(trialDaysShown(plan({ trialDays: 0 }), null)).toBeNull();
  });

  it('estimate the data from this device without the backups', () => {
    const kind = (bytes: number) => ({ bytes, items: 1, groups: 0 });
    expect(
      dataEstimateBytes({
        databaseBytes: 10,
        photos: kind(20),
        realEstateDocuments: kind(30),
        insuranceDocuments: kind(40),
      })
    ).toBe(100);
    expect(dataEstimateBytes(undefined)).toBeNull();
  });
});

describe('accessPricePart', () => {
  it('names the price of a running paid plan by its interval', () => {
    expect(accessPricePart(access(), PLANS)).toEqual({ key: 'access.price.monthly', minor: 100, currency: 'EUR' });
    expect(accessPricePart(access({ interval: 'yearly' }), PLANS)).toEqual({ key: 'access.price.yearly', minor: 1000, currency: 'EUR' });
    expect(accessPricePart(access({ state: 'trialing' }), PLANS)?.key).toBe('access.price.thenMonthly');
    expect(accessPricePart(access({ state: 'trialing', interval: 'yearly' }), PLANS)?.key).toBe('access.price.thenYearly');
  });

  it('says nothing without a running paid plan, an interval or a listed plan', () => {
    expect(accessPricePart(access({ state: 'pastDue' }), PLANS)).toBeNull();
    expect(accessPricePart(access({ state: 'canceling' }), PLANS)).toBeNull();
    expect(accessPricePart(access({ source: 'gift', interval: null }), PLANS)).toBeNull();
    expect(accessPricePart(access({ interval: null }), PLANS)).toBeNull();
    expect(accessPricePart(access({ planId: 'team' }), PLANS)).toBeNull();
    expect(accessPricePart(access(), [])).toBeNull();
  });
});
```

  In `src/utils/hosted-access.test.ts` replace the Task-2 test "reads every running state like a running access…" with:

```ts
describe('accessLine of a paid plan', () => {
  const paid = (a: Partial<SyncHostedAccess>) =>
    access({ source: 'paid', interval: 'monthly', ...a });
  it('words each state with its own date', () => {
    expect(accessLine(paid({ state: 'trialing', renewsAt: now + D }))).toEqual([
      { key: 'access.trialUntil', at: now + D },
    ]);
    expect(accessLine(paid({ state: 'active', renewsAt: now + D }))).toEqual([
      { key: 'access.renewsOn', at: now + D },
    ]);
    expect(accessLine(paid({ state: 'pastDue', retryUntil: now + D }))).toEqual([
      { key: 'access.paymentFailed' },
      { key: 'access.retryUntil', at: now + D },
    ]);
    expect(accessLine(paid({ state: 'pastDue' }))).toEqual([{ key: 'access.paymentFailed' }]);
    expect(accessLine(paid({ state: 'canceling', endsAt: now + D }))).toEqual([
      { key: 'access.cancelled' },
      { key: 'access.runsUntil', at: now + D },
    ]);
  });

  it('falls back to part 1 wording without a renewal date, and a gift keeps it', () => {
    expect(accessLine(paid({ state: 'active', renewsAt: null, endsAt: now + D }))).toEqual([
      { key: 'access.paidUntil', at: now + D },
    ]);
    expect(accessLine(paid({ state: 'trialing', renewsAt: null }))).toEqual([{ key: 'access.noEnd' }]);
    expect(accessLine(access({ state: 'active', endsAt: now + D }))).toEqual([
      { key: 'access.givenUntil', at: now + D },
    ]);
  });
});

describe('accessNotice of a paid plan', () => {
  it('states a failed payment and a cancelled plan, whatever their dates', () => {
    expect(accessNotice(status(), access({ source: 'paid', state: 'pastDue', retryUntil: now + D }), now)).toEqual({
      kind: 'pastDue',
      retryUntil: now + D,
    });
    expect(accessNotice(status(), access({ source: 'paid', state: 'canceling', endsAt: now + 100 * D }), now)).toEqual({
      kind: 'canceling',
      endsAt: now + 100 * D,
      deletesAt: now + (100 + KEEP_DAYS) * D,
    });
  });

  it('keeps the precedence: deleted, ended, then the paid states, then ends soon', () => {
    const pastDue = access({ source: 'paid', state: 'pastDue' });
    expect(accessNotice(status({ problem: 'vaultGone' }), pastDue, now)).toEqual({ kind: 'deleted' });
    expect(accessNotice(status({ problem: 'lapsed' }), pastDue, now)?.kind).toBe('ended');
    expect(accessNotice(status(), access({ source: 'paid', state: 'canceling', endsAt: null }), now)).toBeNull();
    expect(accessNotice(status({ ownServer: true }), pastDue, now)).toBeNull();
  });

  it('leaves the row the facts the notice does not state', () => {
    const due = access({ source: 'paid', state: 'pastDue', retryUntil: now + D });
    expect(accessLineBesideNotice(due, { kind: 'pastDue', retryUntil: now + D })).toEqual([
      { key: 'access.paymentFailed' },
    ]);
    const cancelled = access({ source: 'paid', state: 'canceling', endsAt: now + D });
    expect(
      accessLineBesideNotice(cancelled, { kind: 'canceling', endsAt: now + D, deletesAt: now + 91 * D })
    ).toEqual([{ key: 'access.cancelled' }]);
  });
});

describe('buying and actions', () => {
  const offers = { vouchers: true, payments: true };
  it('buys only where the server lets it', () => {
    expect(canBuy(access({ source: 'none', state: 'none' }))).toBe(true);
    expect(canBuy(access({ source: 'gift', state: 'active', endsAt: now + D }))).toBe(true);
    expect(canBuy(access({ source: 'gift', state: 'active', endsAt: null }))).toBe(false);
    expect(canBuy(access({ source: 'gift', state: 'ended', endsAt: now - D }))).toBe(true);
    expect(canBuy(access({ source: 'paid', state: 'ended' }))).toBe(true);
    for (const state of ['trialing', 'active', 'pastDue', 'canceling'] as const) {
      expect(canBuy(access({ source: 'paid', state }))).toBe(false);
    }
  });

  it('knows a paid subscription that runs', () => {
    expect(hasPaidSubscription(access({ source: 'paid', state: 'canceling' }))).toBe(true);
    expect(hasPaidSubscription(access({ source: 'paid', state: 'ended' }))).toBe(false);
    expect(hasPaidSubscription(access({ source: 'gift' }))).toBe(false);
    expect(hasPaidSubscription(undefined)).toBe(false);
  });

  it('puts change plan and manage on a running paid row, and buying where nothing else offers it', () => {
    expect(accessRowActions(access({ source: 'paid', state: 'active' }), null, offers)).toEqual(['changePlan', 'manage']);
    expect(accessRowActions(access({ source: 'paid', state: 'pastDue' }), { kind: 'pastDue', retryUntil: null }, offers)).toEqual([]);
    expect(accessRowActions(access({ source: 'gift', endsAt: now + 100 * D }), null, offers)).toEqual(['redeem', 'subscribe']);
    expect(accessRowActions(access({ source: 'gift', endsAt: null }), null, offers)).toEqual(['redeem']);
    expect(accessRowActions(access({ source: 'none', state: 'none' }), null, offers)).toEqual(['redeem', 'subscribe']);
    expect(
      accessRowActions(access({ source: 'gift', endsAt: now + D }), { kind: 'endsSoon', endsAt: now + D, deletesAt: now + 91 * D }, offers)
    ).toEqual(['redeem']);
  });

  it('offers nothing that buys without payments, and part 1 without vouchers either', () => {
    const none = { vouchers: false, payments: false };
    expect(accessRowActions(access({ source: 'paid', state: 'active' }), null, { vouchers: true, payments: false })).toEqual([]);
    expect(accessRowActions(access({ source: 'none', state: 'none' }), null, none)).toEqual([]);
    expect(accessNoticeActions({ kind: 'ended', deletesAt: null }, access({ state: 'ended' }), none)).toEqual(['turnOff']);
  });

  it('gives each notice its way on', () => {
    const ended = { kind: 'ended', deletesAt: now } as const;
    expect(accessNoticeActions(ended, access({ source: 'paid', state: 'ended' }), offers)).toEqual(['renew', 'redeem', 'turnOff']);
    expect(accessNoticeActions(ended, access({ source: 'gift', state: 'ended' }), offers)).toEqual(['subscribe', 'redeem', 'turnOff']);
    expect(accessNoticeActions(ended, undefined, offers)).toEqual(['redeem', 'turnOff']);
    expect(accessNoticeActions({ kind: 'pastDue', retryUntil: null }, undefined, offers)).toEqual(['manage']);
    expect(accessNoticeActions({ kind: 'canceling', endsAt: now, deletesAt: now }, undefined, offers)).toEqual(['resume']);
    expect(
      accessNoticeActions({ kind: 'endsSoon', endsAt: now + D, deletesAt: now }, access({ source: 'gift', endsAt: now + D }), offers)
    ).toEqual(['redeem', 'subscribe']);
    expect(accessNoticeActions({ kind: 'deleted' }, undefined, offers)).toEqual([]);
  });
});
```

  (import `canBuy`, `hasPaidSubscription`, `accessRowActions`, `accessNoticeActions` in the test file.)
- [ ] **Step 2: Run, expect failure:** `npx vitest run src/utils/hosted-plans.test.ts src/utils/hosted-access.test.ts`
- [ ] **Step 3: Implementation.**
  - `src/utils/hosted-plans.ts`:

```ts
/**
 * Moony cloud's plans as the desktop shows and sells them (cloud flows part 2, design §2–5). Pure.
 * The app holds no price, size or free period: all come from `sync_hosted_plans`. The phone never
 * imports this module (`src/mobile/no-voucher.test.ts`).
 */
import type {
  StorageOverview,
  SyncBillingInterval,
  SyncHostedAccess,
  SyncHostedPlan,
} from '@shared/schema';
import { runs } from '@/utils/hosted-access';

/** While the payment wait shows, the access is asked this often (the server allows 60 lookups a minute). */
export const PAY_POLL_MS = 4_000;
/** The wait asks at most this long, then offers "Check again". */
export const PAY_WAIT_MS = 15 * 60_000;

export function sortedPlans(plans: readonly SyncHostedPlan[]): SyncHostedPlan[] {
  return [...plans].sort((a, b) => a.bytes - b.bytes || a.planId.localeCompare(b.planId));
}

export function planAmount(plan: SyncHostedPlan, interval: SyncBillingInterval): number {
  return interval === 'yearly' ? plan.yearly : plan.monthly;
}

/** An amount in the currency's minor unit, in the person's language (`€1.00`, `1,00 €`, `¥100`). */
export function formatMinorAmount(minor: number, currency: string, locale: string): string {
  let format: Intl.NumberFormat;
  try {
    format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  } catch {
    return `${minor} ${currency}`;
  }
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(minor / 10 ** digits);
}

/** The data fit the plan; unknown data fit any. */
export function planFits(plan: Pick<SyncHostedPlan, 'bytes'>, usedBytes: number | null): boolean {
  return usedBytes === null || usedBytes <= plan.bytes;
}

/** The smallest plan the data fit, else the largest; `null` without plans. */
export function defaultPlanId(
  plans: readonly SyncHostedPlan[],
  usedBytes: number | null
): string | null {
  const sorted = sortedPlans(plans);
  const fitting = sorted.find((plan) => planFits(plan, usedBytes));
  return (fitting ?? sorted[sorted.length - 1])?.planId ?? null;
}

/** A plan larger than the one the account has (its `quotaBytes`) is on sale. */
export function largerPlanExists(
  plans: readonly SyncHostedPlan[],
  quotaBytes: number | null
): boolean {
  return quotaBytes !== null && plans.some((plan) => plan.bytes > quotaBytes);
}

/**
 * The free days the plan step may promise (design §2.4): only for a new account or one without a
 * source, and only when the plan has some. Otherwise the payment page states the terms.
 */
export function trialDaysShown(
  plan: Pick<SyncHostedPlan, 'trialDays'>,
  access: Pick<SyncHostedAccess, 'source'> | null | undefined
): number | null {
  const fresh = access === null || access === undefined || access.source === 'none';
  return fresh && plan.trialDays > 0 ? plan.trialDays : null;
}

/** What this device's data will take on the server, at most: the database, documents and photos (backups stay here). */
export function dataEstimateBytes(
  overview:
    | Pick<StorageOverview, 'databaseBytes' | 'photos' | 'realEstateDocuments' | 'insuranceDocuments'>
    | undefined
): number | null {
  if (!overview) return null;
  return (
    overview.databaseBytes +
    overview.photos.bytes +
    overview.realEstateDocuments.bytes +
    overview.insuranceDocuments.bytes
  );
}

/** The wait ends (design §2.7): a paid plan that runs; a gift that already ran never ends it. */
export function paymentArrived(
  access: Pick<SyncHostedAccess, 'source' | 'state'> | null | undefined
): boolean {
  return access !== null && access !== undefined && access.source === 'paid' && runs(access.state);
}

export function payWaitOver(startedAtMs: number, nowMs: number): boolean {
  return nowMs - startedAtMs >= PAY_WAIT_MS;
}

export type AccessPricePart = {
  key: 'access.price.monthly' | 'access.price.yearly' | 'access.price.thenMonthly' | 'access.price.thenYearly';
  minor: number;
  currency: string;
};

/** The price beside a trial or an active paid plan, from the list the server sells now; `null` when unknown. */
export function accessPricePart(
  access: SyncHostedAccess,
  plans: readonly SyncHostedPlan[]
): AccessPricePart | null {
  if (access.source !== 'paid' || access.interval === null) return null;
  if (access.state !== 'trialing' && access.state !== 'active') return null;
  const plan = plans.find((p) => p.planId === access.planId);
  if (!plan) return null;
  const yearly = access.interval === 'yearly';
  const key =
    access.state === 'trialing'
      ? yearly
        ? 'access.price.thenYearly'
        : 'access.price.thenMonthly'
      : yearly
        ? 'access.price.yearly'
        : 'access.price.monthly';
  return { key, minor: planAmount(plan, access.interval), currency: plan.currency };
}
```

  - `src/utils/hosted-access.ts`: extend `AccessPart` as in the Interfaces. Rewrite `accessLine`'s switch:

```ts
    case 'trialing':
      return access.renewsAt !== null
        ? [{ key: 'access.trialUntil', at: access.renewsAt }]
        : runningLine(access);
    case 'active':
      return access.source === 'paid' && access.renewsAt !== null
        ? [{ key: 'access.renewsOn', at: access.renewsAt }]
        : runningLine(access);
    case 'pastDue':
      return [
        { key: 'access.paymentFailed' },
        ...(access.retryUntil !== null
          ? [{ key: 'access.retryUntil' as const, at: access.retryUntil }]
          : []),
      ];
    case 'canceling':
      return [
        { key: 'access.cancelled' },
        ...(access.endsAt !== null ? [{ key: 'access.runsUntil' as const, at: access.endsAt }] : []),
      ];
```

    with `runningLine` (part 1's active branch, moved verbatim into a function above `accessLine`):

```ts
/** Part 1's line of an access that runs: no end, given until, or valid until. */
function runningLine(access: SyncHostedAccess): AccessPart[] {
  if (access.endsAt === null) return [{ key: 'access.noEnd' }];
  return [
    { key: access.source === 'gift' ? 'access.givenUntil' : 'access.paidUntil', at: access.endsAt },
  ];
}
```

    `AccessNotice` gains the two kinds. In `accessNotice`, after the `ended` block and before the `endsSoon` block:

```ts
  if (access?.state === 'pastDue') return { kind: 'pastDue', retryUntil: access.retryUntil };
  if (access?.state === 'canceling' && access.endsAt !== null) {
    return {
      kind: 'canceling',
      endsAt: access.endsAt,
      deletesAt: access.endsAt + KEEP_DAYS * DAY_SECONDS,
    };
  }
```

    (the `endsSoon` condition keeps `access.state === 'active'`, so it is a gift's; update the function's doc: "…the paid states: a failed payment (`pastDue`), a cancelled plan running out (`canceling`, whatever its date); access ends within …"). In `accessLineBesideNotice`, the dropped list:

```ts
  const dropped: ReadonlyArray<AccessPart['key']> =
    notice?.kind === 'endsSoon'
      ? ['access.givenUntil', 'access.paidUntil', 'access.deletesOn']
      : notice?.kind === 'ended' && notice.deletesAt !== null
        ? ['access.deletesOn']
        : notice?.kind === 'pastDue' && notice.retryUntil !== null
          ? ['access.retryUntil']
          : notice?.kind === 'canceling'
            ? ['access.runsUntil', 'access.deletesOn']
            : [];
```

    Add at the end of the file:

```ts
/** Buying is possible (the service's rule): no access yet, an ended access, or a gift with an end. A gift without an end and a running paid plan cannot buy. */
export function canBuy(access: Pick<SyncHostedAccess, 'source' | 'state' | 'endsAt'>): boolean {
  if (access.state === 'none' || access.state === 'ended') return true;
  return access.source === 'gift' && access.state === 'active' && access.endsAt !== null;
}

/** A paid subscription that runs: deleting the account cancels it; turning sync off keeps it running. */
export function hasPaidSubscription(
  access: Pick<SyncHostedAccess, 'source' | 'state'> | null | undefined
): boolean {
  return access !== null && access !== undefined && access.source === 'paid' && runs(access.state);
}

export type AccessAction =
  | 'redeem'
  | 'subscribe'
  | 'renew'
  | 'resume'
  | 'manage'
  | 'changePlan'
  | 'turnOff';

/** What this desktop may offer: vouchers (the hosted flag) and payments (the flag and the server's `checkout`). */
export interface AccessOffers {
  vouchers: boolean;
  payments: boolean;
}

/**
 * The access row's actions (design §5): change plan and manage on a trial or an active paid plan;
 * a voucher unless a paid plan runs; subscribe where buying is possible and no notice offers it.
 */
export function accessRowActions(
  access: SyncHostedAccess,
  notice: AccessNotice | null,
  offers: AccessOffers
): AccessAction[] {
  const out: AccessAction[] = [];
  const paid = access.source === 'paid';
  if (offers.payments && paid && (access.state === 'trialing' || access.state === 'active')) {
    out.push('changePlan', 'manage');
  }
  if (offers.vouchers && !(paid && runs(access.state))) out.push('redeem');
  if (offers.payments && notice === null && canBuy(access)) out.push('subscribe');
  return out;
}

/** A notice's actions (design §5); the first of an ended notice is its primary one. */
export function accessNoticeActions(
  notice: AccessNotice,
  access: SyncHostedAccess | null | undefined,
  offers: AccessOffers
): AccessAction[] {
  const buy = offers.payments && access !== null && access !== undefined && canBuy(access);
  switch (notice.kind) {
    case 'endsSoon':
      return [...(offers.vouchers ? ['redeem' as const] : []), ...(buy ? ['subscribe' as const] : [])];
    case 'ended':
      return [
        ...(buy ? [access?.source === 'paid' ? ('renew' as const) : ('subscribe' as const)] : []),
        ...(offers.vouchers ? ['redeem' as const] : []),
        'turnOff',
      ];
    case 'pastDue':
      return offers.payments ? ['manage'] : [];
    case 'canceling':
      return offers.payments ? ['resume'] : [];
    case 'deleted':
      return [];
    default: {
      const unhandled: never = notice;
      void unhandled;
      return [];
    }
  }
}
```

  - `src/hooks/use-access-text.ts`: import `formatMinorAmount`, `type AccessPricePart` from `@/utils/hosted-plans`. `line` becomes:

```ts
  const line = (
    access: SyncHostedAccess,
    options?: { notice?: AccessNotice | null; price?: AccessPricePart | null }
  ): string => {
    const parts = (
      options?.notice ? accessLineBesideNotice(access, options.notice) : accessLine(access)
    ).map(part);
    const price = options?.price;
    if (price) {
      parts.push(t(price.key, { price: formatMinorAmount(price.minor, price.currency, fmt.locale) }));
    }
    return parts.join(' · ');
  };
```

    (doc: "`price`: the desktop's price part (`accessPricePart`); the phone never passes one.") and `notice` gains two cases before `deleted`:

```ts
      case 'pastDue':
        return {
          title: t('access.pastDue.title'),
          body:
            n.retryUntil === null
              ? t('access.pastDue.bodyNoDate')
              : t('access.pastDue.body', { date: day(n.retryUntil) }),
        };
      case 'canceling':
        return {
          title: t('access.canceling.title', { date: day(n.endsAt) }),
          body: t('access.endsSoon.body', { deletes: day(n.deletesAt) }),
        };
```

- [ ] **Step 4: Run, expect pass.** `npx vitest run src/utils/hosted-plans.test.ts src/utils/hosted-access.test.ts src/utils/hosted-access-backend-pin.test.ts src/mobile/components/sync/SyncStatusBlock.test.tsx src/mobile/no-voucher.test.ts && npm run typecheck && npm run lint`
- [ ] **Step 5: Commit.** `feat(sync): the paid states, their notices, actions and prices as shared pure rules`

---

### Task 9: Queries, mutations, the wait and the subscription page

**Files:**
- Create: `src/hooks/use-hosted-plans.ts`
- Modify: `src/hooks/use-device-sync-mutations.ts` (two mutations)
- Modify: `src/utils/hosted-plans.ts`, `src/utils/hosted-plans.test.ts` (`plansQueryEnabled`)

**Interfaces:**
- Consumes: `deviceSyncApi.{hostedPlans, hostedCheckout, hostedPortal, hostedAccess}` (Task 6); `PAY_POLL_MS`, `payWaitOver`, `paymentArrived` (Task 8); `HOSTED_ACCESS_KEY`, `useHostedOffered` (`use-hosted-access.ts`).
- Produces:
  - `plansQueryEnabled(s: { featureOn: boolean; profileOpen: boolean; isDemo: boolean; offered: boolean; enabled: boolean }): boolean` (`hosted-plans.ts`)
  - `HOSTED_PLANS_KEY = ['sync-hosted-plans'] as const`
  - `useHostedPlans(enabled: boolean)` → the `useQuery` result of `SyncHostedPlans`
  - `usePaymentsOffered(enabled: boolean): { payments: boolean; plans: SyncHostedPlan[]; loading: boolean }`
  - `usePaymentWait(waiting: boolean): { arrived: boolean; timedOut: boolean; restart: () => void; updatedAt: number }` — the caller calls `restart()` whenever a wait begins (after a page opened)
  - `usePortal(): { open: (flow: SyncPortalFlow) => Promise<boolean>; pending: boolean }` — toasts `cloudPay.portalOpened` on success, the translated error on failure
  - mutations on `useDeviceSyncMutations()`: `hostedCheckout` (`mutate({ planId, interval })`), `hostedPortal` (`mutate(flow)`); both re-read the sync state and the access when settled.

- [ ] **Step 1: Failing test** in `hosted-plans.test.ts`:

```ts
describe('plansQueryEnabled', () => {
  const on = { featureOn: true, profileOpen: true, isDemo: false, offered: true, enabled: true };
  it('asks only with sync and the hosted flag on, a profile open, outside the demo, where a screen needs it', () => {
    expect(plansQueryEnabled(on)).toBe(true);
    for (const off of ['featureOn', 'profileOpen', 'offered', 'enabled'] as const) {
      expect(plansQueryEnabled({ ...on, [off]: false })).toBe(false);
    }
    expect(plansQueryEnabled({ ...on, isDemo: true })).toBe(false);
  });
});
```

  Run `npx vitest run src/utils/hosted-plans.test.ts` → FAIL.
- [ ] **Step 2: Implementation.**
  - `hosted-plans.ts`:

```ts
/** Whether the plans may be asked for now (a network call; never in the demo, never without the hosted flag). */
export function plansQueryEnabled(s: {
  featureOn: boolean;
  profileOpen: boolean;
  isDemo: boolean;
  offered: boolean;
  enabled: boolean;
}): boolean {
  return s.featureOn && s.profileOpen && !s.isDemo && s.offered && s.enabled;
}
```

  - `use-device-sync-mutations.ts`, after `redeemVoucher` (import `SyncBillingInterval`, `SyncPortalFlow`):

```ts
  // The checkout may make and store a Moony cloud account for setup; both pages may change the access
  const hostedCheckout = useMutation({
    mutationFn: (choice: { planId: string; interval: SyncBillingInterval }) =>
      deviceSyncApi.hostedCheckout(choice.planId, choice.interval),
    onSettled: async () => {
      await Promise.all([refreshSyncState(), refreshHostedAccess()]);
    },
  });
  const hostedPortal = useMutation({
    mutationFn: (flow: SyncPortalFlow) => deviceSyncApi.hostedPortal(flow),
    onSettled: async () => {
      await refreshHostedAccess();
    },
  });
```

    and both in the returned object.
  - `src/hooks/use-hosted-plans.ts`:

```ts
import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SyncHostedPlan, SyncPortalFlow } from '@shared/schema';
import { deviceSyncApi } from '@/lib/tauri-api';
import { translateApiError } from '@/lib/translate-api-error';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { HOSTED_ACCESS_KEY, useHostedOffered } from '@/hooks/use-hosted-access';
import {
  PAY_POLL_MS,
  paymentArrived,
  payWaitOver,
  plansQueryEnabled,
} from '@/utils/hosted-plans';

/**
 * Moony cloud's plans and payments on the desktop (cloud flows part 2). Never imported under
 * `src/mobile` (`no-voucher.test.ts`): the phone never buys, manages or names a price.
 */
export const HOSTED_PLANS_KEY = ['sync-hosted-plans'] as const;
const NO_PLANS: SyncHostedPlan[] = [];

/** The plans on sale (`sync_hosted_plans`), asked while a screen needs them; a minute old is fresh. */
export function useHostedPlans(enabled: boolean) {
  const featureOn = useDeviceSyncFeature();
  const { profileOpen, isDemo } = useAuth();
  const offered = useHostedOffered();
  return useQuery({
    queryKey: HOSTED_PLANS_KEY,
    queryFn: () => deviceSyncApi.hostedPlans(),
    enabled: plansQueryEnabled({ featureOn, profileOpen, isDemo, offered, enabled }),
    staleTime: 60_000,
    retry: false,
  });
}

/** Whether buying, managing and changing a plan are offered here (design §2.2), and the plans. */
export function usePaymentsOffered(enabled: boolean): {
  payments: boolean;
  plans: SyncHostedPlan[];
  loading: boolean;
} {
  const { data, isLoading } = useHostedPlans(enabled);
  const plans = data?.checkout ? data.plans : NO_PLANS;
  return { payments: plans.length > 0, plans, loading: isLoading };
}

/**
 * The payment wait (design §2.7): while `waiting`, the access is asked every `PAY_POLL_MS`, for at
 * most `PAY_WAIT_MS` from the last `restart()`; `arrived` only from an answer read after it.
 */
export function usePaymentWait(waiting: boolean): {
  arrived: boolean;
  timedOut: boolean;
  restart: () => void;
  updatedAt: number;
} {
  const featureOn = useDeviceSyncFeature();
  const { profileOpen, isDemo } = useAuth();
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const restart = useCallback(() => {
    const at = Date.now();
    setStartedAt(at);
    setNow(at);
  }, []);
  const timedOut = waiting && payWaitOver(startedAt, now);
  useEffect(() => {
    if (!waiting || timedOut) return;
    const id = window.setInterval(() => setNow(Date.now()), PAY_POLL_MS);
    return () => window.clearInterval(id);
  }, [waiting, timedOut]);
  const { data, dataUpdatedAt } = useQuery({
    queryKey: HOSTED_ACCESS_KEY,
    queryFn: () => deviceSyncApi.hostedAccess(),
    enabled: featureOn && profileOpen && !isDemo && waiting && !timedOut,
    refetchInterval: PAY_POLL_MS,
    refetchIntervalInBackground: true,
    staleTime: 0,
  });
  return {
    arrived: waiting && dataUpdatedAt >= startedAt && paymentArrived(data),
    timedOut,
    restart,
    updatedAt: dataUpdatedAt,
  };
}

/** Opens the subscription page (`sync_hosted_portal`); says it opened, or why not. */
export function usePortal(): { open: (flow: SyncPortalFlow) => Promise<boolean>; pending: boolean } {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { hostedPortal } = useDeviceSyncMutations();
  const open = async (flow: SyncPortalFlow): Promise<boolean> => {
    if (hostedPortal.isPending) return false;
    try {
      await hostedPortal.mutateAsync(flow);
      toast(t('cloudPay.portalOpened'));
      return true;
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
      return false;
    }
  };
  return { open, pending: hostedPortal.isPending };
}
```

- [ ] **Step 3: Run, expect pass.** `npx vitest run src/utils/hosted-plans.test.ts && npm run typecheck && npm run lint` (the lint runs with `--max-warnings 0`: no `set-state-in-effect`, no missing dependency).
- [ ] **Step 4: Commit.** `feat(sync): plans query, the payment wait and the subscription page for the desktop`

---

### Task 10: The desktop setup — a plan step and a payment step

**Files:**
- Modify: `src/utils/sync-setup.ts`, `src/utils/sync-setup.test.ts`
- Create: `src/components/settings/sync/HostedPlanPicker.tsx`, `src/components/settings/sync/PaymentWaitPanel.tsx`
- Modify: `src/components/settings/sync/ServerChoice.tsx`, `src/components/settings/sync/SyncSetupDialog.tsx`

**Interfaces:**
- Consumes: Tasks 8–9 (`usePaymentsOffered`, `usePaymentWait`, `hostedCheckout`, `formatMinorAmount`, `planAmount`, `planFits`, `sortedPlans`, `defaultPlanId`, `trialDaysShown`, `dataEstimateBytes`, `planLabel`); `useStorageOverview` (`@/hooks/use-storage`); keys `cloudPlan.*`, `cloudPay.*`, `setup.server.choosePlan`, `access.price.monthly|yearly`, `common:actions.back`.
- Produces (`sync-setup.ts`): `HostedMode = 'buy' | 'voucher' | 'code'`; `DesktopSetupStep = SetupStep | 'plan' | 'pay'`; `BUYING_STEPS: readonly DesktopSetupStep[] = ['server', 'plan', 'pay', 'kit', 'device']`; `setupSteps(buying: boolean): readonly DesktopSetupStep[]`; `accountQueryEnabled(step: DesktopSetupStep): boolean` (true only on `kit` and `device`); `ServerStepState.plansReady: boolean`; `NOT_READY_KEY = 'validation.syncHostedNotReady'`; `planStepAfterRefusal(errorKey: string | null, payments: boolean): boolean`.
- Produces (components): `HostedPlanPicker({ id, plans, interval, onInterval, planId, onPlan, usedBytes, trialFor })`; `PaymentWaitPanel({ timedOut, error })`. Both desktop only.

- [ ] **Step 1: Failing tests** in `sync-setup.test.ts` (the `base` state of `serverStepReady` gains `plansReady: false`):

```ts
describe('setupSteps', () => {
  it('adds the plan and the payment only when buying', () => {
    expect(setupSteps(false)).toEqual(['server', 'kit', 'device']);
    expect(setupSteps(true)).toEqual(['server', 'plan', 'pay', 'kit', 'device']);
    expect(BUYING_STEPS).toEqual(setupSteps(true));
  });
});

describe('accountQueryEnabled on the buying steps', () => {
  it('never asks the account while a plan is chosen or paid', () => {
    expect(accountQueryEnabled('plan')).toBe(false);
    expect(accountQueryEnabled('pay')).toBe(false);
    expect(accountQueryEnabled('kit')).toBe(true);
  });
});

describe('the buy mode of the Moony cloud card', () => {
  it('goes on once the plans are known', () => {
    const buy = { ...base, kind: 'cloud' as const, hostedMode: 'buy' as const };
    expect(serverStepReady(buy)).toBe(false);
    expect(serverStepReady({ ...buy, plansReady: true })).toBe(true);
  });
});

describe('planStepAfterRefusal', () => {
  it('turns no access or ended access into the plan step while payments are offered', () => {
    expect(planStepAfterRefusal('validation.syncHostedNoAccess', true)).toBe(true);
    expect(planStepAfterRefusal('validation.syncHostedAccessEnded', true)).toBe(true);
    expect(planStepAfterRefusal('validation.syncHostedNoAccess', false)).toBe(false);
    expect(planStepAfterRefusal('validation.syncHostedProfileExists', true)).toBe(false);
    expect(planStepAfterRefusal(null, true)).toBe(false);
    expect(NOT_READY_KEY).toBe('validation.syncHostedNotReady');
  });
});
```

  Run `npx vitest run src/utils/sync-setup.test.ts` → FAIL.
- [ ] **Step 2: `sync-setup.ts`.** `HostedMode` gains `'buy'`; add:

```ts
/** The desktop's steps: setup's, plus a plan and a payment when Moony cloud is bought (part 2). */
export type DesktopSetupStep = SetupStep | 'plan' | 'pay';
export const BUYING_STEPS: readonly DesktopSetupStep[] = ['server', 'plan', 'pay', 'kit', 'device'];

export function setupSteps(buying: boolean): readonly DesktopSetupStep[] {
  return buying ? BUYING_STEPS : SETUP_STEPS;
}

/** Access is still being written to the sync server (part 1): the payment wait tries again. */
export const NOT_READY_KEY = 'validation.syncHostedNotReady';
const NO_ACCESS_KEY = 'validation.syncHostedNoAccess';
const ACCESS_ENDED_KEY = 'validation.syncHostedAccessEnded';

/** A kept or half-set-up account without access goes to the plan step instead of the refusal, while payments are offered. */
export function planStepAfterRefusal(errorKey: string | null, payments: boolean): boolean {
  return payments && (errorKey === NO_ACCESS_KEY || errorKey === ACCESS_ENDED_KEY);
}
```

  `accountQueryEnabled(step: DesktopSetupStep)` returns `step === 'kit' || step === 'device'` (doc: "…never on the server step, nor while a plan is chosen or paid"). `ServerStepState` gains `/** The plans on sale are known (buy mode). */ plansReady: boolean;` and `serverStepReady` gains, after the `if (s.resuming) …` line: `if (s.kind === 'cloud' && s.hostedMode === 'buy') return s.plansReady;`. The phone keeps `SETUP_STEPS` and `SetupStep` unchanged.
- [ ] **Step 3: `HostedPlanPicker.tsx`:**

```tsx
import { useTranslation } from 'react-i18next';
import type { SyncBillingInterval, SyncHostedAccess, SyncHostedPlan } from '@shared/schema';
import { useFormat } from '@/lib/use-format';
import { ChoiceCard } from '@/components/ui/choice-card';
import { RadioGroup } from '@/components/ui/radio-group';
import { Segmented } from '@/components/ui/segmented';
import { formatBytes } from '@/utils/format-bytes';
import { planLabel } from '@/utils/hosted-access';
import {
  formatMinorAmount,
  planAmount,
  planFits,
  sortedPlans,
  trialDaysShown,
} from '@/utils/hosted-plans';

interface HostedPlanPickerProps {
  /** Prefix of the element ids; unique on the page. */
  id: string;
  plans: readonly SyncHostedPlan[];
  interval: SyncBillingInterval;
  onInterval: (interval: SyncBillingInterval) => void;
  planId: string | null;
  onPlan: (planId: string) => void;
  /** What the data take now (bytes), or `null` when unknown. */
  usedBytes: number | null;
  /** The account the free period is promised for (design §2.4); `null` for a new one. */
  trialFor: SyncHostedAccess | null | undefined;
}

/**
 * The plan choice of Moony cloud (design §5): monthly or yearly, one card per plan with its size and
 * price from the server, a plan the data do not fit disabled, what the data take now, the free
 * period where it may be promised, and that payment happens on the payment page. Desktop only.
 */
export function HostedPlanPicker({
  id,
  plans,
  interval,
  onInterval,
  planId,
  onPlan,
  usedBytes,
  trialFor,
}: HostedPlanPickerProps) {
  const { t } = useTranslation('deviceSync');
  const fmt = useFormat();
  const sorted = sortedPlans(plans);
  const chosen = sorted.find((plan) => plan.planId === planId) ?? null;
  const trial = chosen ? trialDaysShown(chosen, trialFor) : null;
  return (
    <div className="grid gap-3">
      <Segmented
        value={interval}
        onValueChange={onInterval}
        aria-label={t('cloudPlan.interval')}
        options={[
          { value: 'monthly', label: t('cloudPlan.monthly') },
          { value: 'yearly', label: t('cloudPlan.yearly') },
        ]}
      />
      <RadioGroup
        value={planId ?? ''}
        onValueChange={onPlan}
        aria-label={t('cloudPlan.title')}
        className="gap-2.5"
      >
        {sorted.map((plan) => {
          const label = planLabel(plan);
          const fits = planFits(plan, usedBytes);
          const price = t(interval === 'yearly' ? 'access.price.yearly' : 'access.price.monthly', {
            price: formatMinorAmount(planAmount(plan, interval), plan.currency, fmt.locale),
          });
          return (
            <ChoiceCard
              key={plan.planId}
              value={plan.planId}
              id={`${id}-${plan.planId}`}
              selected={plan.planId === planId}
              disabled={!fits}
              title={label === null ? plan.planId : 'key' in label ? t(label.key) : label.text}
              description={[
                formatBytes(plan.bytes, fmt.locale),
                price,
                fits ? null : t('cloudPlan.tooSmall'),
              ]
                .filter((part): part is string => part !== null)
                .join(' · ')}
            />
          );
        })}
      </RadioGroup>
      <div className="grid gap-1">
        {usedBytes !== null && (
          <p className="m-0 text-micro font-500 text-ink-3">
            {t('cloudPlan.usage', { size: formatBytes(usedBytes, fmt.locale) })}
          </p>
        )}
        {trial !== null && (
          <p className="m-0 text-micro font-500 text-ink-2">{t('cloudPlan.trial', { count: trial })}</p>
        )}
        <p className="m-0 text-micro font-500 text-ink-3">{t('cloudPlan.payNote')}</p>
        <p className="m-0 text-micro font-500 text-ink-3">{t('cloudPlan.devicesFree')}</p>
      </div>
    </div>
  );
}
```

  (If `Segmented` needs another prop for its accessible name, follow its own props; nothing else changes.)
- [ ] **Step 4: `PaymentWaitPanel.tsx`:**

```tsx
import { useTranslation } from 'react-i18next';

/**
 * The payment wait (design §2.7): the payment page is open in the browser and this window moves on
 * by itself; after the wait's limit, that no payment has arrived yet. A refusal of the last step
 * shows under it. The buttons are the caller's (open again, back to plans, check again).
 */
export function PaymentWaitPanel({ timedOut, error }: { timedOut: boolean; error: string | null }) {
  const { t } = useTranslation('deviceSync');
  return (
    <div className="grid gap-2">
      <p className="m-0 text-body font-650 text-ink">{t('cloudPay.title')}</p>
      <p className="m-0 text-body text-ink-2" role="status" aria-live="polite">
        {timedOut ? t('cloudPay.stopped') : t('cloudPay.body')}
      </p>
      {error && (
        <p className="m-0 text-micro font-500 text-loss" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
```

- [ ] **Step 5: `ServerChoice.tsx`.** `CloudChoice` gains `/** Buying is offered: the card leads to the plan step, and the other ways offer it back. */ payments: boolean;`. Inside the selectable Moony cloud card, replace the `cloud.mode === 'voucher' ? … : …` block with three cases:

```tsx
            {kind === 'cloud' &&
              (cloud.mode === 'buy' ? (
                <div className="mt-3.5 flex flex-wrap gap-1.5">
                  <Button type="button" variant="ghost" size="sm" onClick={() => cloud.onMode('voucher')}>
                    {t('setup.server.haveVoucher')}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => cloud.onMode('code')}>
                    {t('setup.server.haveCode')}
                  </Button>
                </div>
              ) : cloud.mode === 'voucher' ? (
                /* part 1's VoucherField; its `after` holds the "haveCode" button and, when
                   cloud.payments, a ghost button `setup.server.choosePlan` → cloud.onMode('buy') */
              ) : (
                /* part 1's CodeField and "haveVoucher" button, then, when cloud.payments, the
                   same `setup.server.choosePlan` button */
              ))}
```

  (Keep part 1's markup of the two existing cases exactly and add only the `choosePlan` button.) The focus effect skips `buy`: `if (mode === previousMode.current) return; previousMode.current = mode; if (mode === 'buy') return;`.
- [ ] **Step 6: `SyncSetupDialog.tsx`.** Changes, in order:
  1. Imports: `useEffect, useEffectEvent, useRef, useState` from React; `SyncBillingInterval` type; `useHostedAccess` beside the existing hosted hooks; `usePaymentWait, usePaymentsOffered` from `@/hooks/use-hosted-plans`; `useStorageOverview` from `@/hooks/use-storage`; `HostedPlanPicker`, `PaymentWaitPanel`; `dataEstimateBytes, defaultPlanId` from `@/utils/hosted-plans`; from `@/utils/sync-setup` add `NOT_READY_KEY, planStepAfterRefusal, setupSteps, type DesktopSetupStep` (keep the others; drop `SETUP_STEPS`).
  2. State after `const offered = useHostedOffered();`:

```tsx
  const { payments, plans, loading: plansLoading } = usePaymentsOffered(offered);
  // Moony cloud is bought by default while buying is offered; part 1's voucher otherwise
  const [chosenMode, setHostedMode] = useState<HostedMode | null>(null);
  const hostedMode: HostedMode = chosenMode ?? (payments ? 'buy' : 'voucher');
  const [step, setStep] = useState<DesktopSetupStep>('server');
  /** The plan step was entered: the step count includes the plan and the payment. */
  const [buying, setBuying] = useState(false);
  const [interval, setPlanInterval] = useState<SyncBillingInterval>('monthly');
  const [chosenPlan, setChosenPlan] = useState<string | null>(null);
  const { data: overview } = useStorageOverview();
  const usedBytes = dataEstimateBytes(overview);
  const planId = chosenPlan ?? defaultPlanId(plans, usedBytes);
  // The account the free period is promised for: the one this profile knows, or none yet (a new one)
  const { data: trialFor } = useHostedAccess(step === 'plan');
  /** Why the plan or payment step could not go on, translated. */
  const [stepError, setStepError] = useState<string | null>(null);
  const wait = usePaymentWait(step === 'pay');
```

     and take `hostedCheckout` from `useDeviceSyncMutations()` too. Remove part 1's `const [hostedMode, setHostedMode] = useState<HostedMode>('voucher');` and `const [step, setStep] = useState<SetupStep>(SETUP_STEPS[0]);`.
  3. `busy` adds `|| hostedCheckout.isPending`; `serverState` adds `plansReady: payments`; `serverStepSubmittable(serverState, { keptLoading: keptLoading || (offered && plansLoading), busy })` (the card must not flip from voucher to buy under the person's hands).
  4. `const goToPlans = () => { setBuying(true); setStepError(null); setStep('plan'); };`. In `handleServer`: before the `kind === 'cloud' && hostedMode === 'voucher'` branch add `} else if (kind === 'cloud' && hostedMode === 'buy') { goToPlans(); return; }`; in `catch`, first:

```tsx
      const key = errorKeyOf(error);
      // A kept or half-set-up account without access is bought for, not refused (design §5)
      if ((keptShown || (resuming && resumeHosted)) && planStepAfterRefusal(key, payments)) {
        goToPlans();
        return;
      }
```

     then part 1's two `setConnectError…` lines (using `key`).
  5. Paying and the arrival:

```tsx
  const handlePay = async () => {
    if (planId === null || hostedCheckout.isPending) return;
    setStepError(null);
    try {
      await hostedCheckout.mutateAsync({ planId, interval });
      setStep('pay');
      wait.restart();
    } catch (error) {
      setStepError(translateApiError(error as Error, tc));
    }
  };

  // Once the payment counts, setup continues with the account (part 1's `hostedSetup` without a
  // voucher); "still being set up" waits for the next read, anything else is said on the step
  const triedAt = useRef<number | null>(null);
  const finishAfterPayment = useEffectEvent((updatedAt: number) => {
    if (hostedSetup.isPending || triedAt.current === updatedAt) return;
    triedAt.current = updatedAt;
    hostedSetup
      .mutateAsync(undefined)
      .then((account) => {
        adopt(account);
        setStep('kit');
      })
      .catch((error: unknown) => {
        if (errorKeyOf(error) !== NOT_READY_KEY) setStepError(translateApiError(error as Error, tc));
      });
  });
  useEffect(() => {
    if (step === 'pay' && wait.arrived) finishAfterPayment(wait.updatedAt);
  }, [step, wait.arrived, wait.updatedAt]);
```

  6. Steps and the counter: `const steps = setupSteps(buying || (step === 'server' && kind === 'cloud' && hostedMode === 'buy' && !keptShown && !resuming));` `const stepNumber = steps.indexOf(step) + 1;` and the description uses `total: steps.length`; the step title is `setup.server.title` / `cloudPlan.title` (plan) / `cloudPay.title` (pay) / `setup.kit.stepTitle` / `setup.device.description`.
  7. `primary` gains a `secondary?: { label: string; onClick: () => void }` beside it; cases:

```tsx
    case 'plan':
      primary = {
        label: t('cloudPlan.continue'),
        onClick: handlePay,
        loading: hostedCheckout.isPending,
        disabled: planId === null,
      };
      secondary = { label: tc('actions.back'), onClick: () => setStep('server') };
      break;
    case 'pay':
      primary = wait.timedOut
        ? { label: t('cloudPay.checkAgain'), onClick: wait.restart }
        : { label: t('cloudPay.openAgain'), onClick: handlePay, loading: hostedCheckout.isPending };
      secondary = { label: t('cloudPay.backToPlans'), onClick: () => setStep('plan') };
      break;
```

     The footer renders `secondary` as a `variant="ghost"` button between "Zrušit" and the primary.
  8. The body:

```tsx
            {step === 'plan' && (
              <div className="grid gap-3">
                {plans.length === 0 ? (
                  <p className="m-0 text-body text-ink-3">{tc('validation.syncCheckoutUnavailable')}</p>
                ) : (
                  <HostedPlanPicker
                    id="sync-setup-plan"
                    plans={plans}
                    interval={interval}
                    onInterval={setPlanInterval}
                    planId={planId}
                    onPlan={setChosenPlan}
                    usedBytes={usedBytes}
                    trialFor={trialFor ?? null}
                  />
                )}
                {stepError && (
                  <p className="m-0 text-micro font-500 text-loss" role="alert">
                    {stepError}
                  </p>
                )}
              </div>
            )}
            {step === 'pay' && <PaymentWaitPanel timedOut={wait.timedOut} error={stepError} />}
```

  9. `ServerChoice`'s `cloud` prop gains `payments`, and its `onMode` also clears `connectError` (as today). The dialog can be closed during `pay` (only `busy` blocks closing): the account stays kept or stored, and a later setup resumes with it (design §2.7).
- [ ] **Step 7: Run, expect pass.** `npx vitest run src/utils/sync-setup.test.ts src/utils/hosted-plans.test.ts src/mobile/no-voucher.test.ts && npm run typecheck && npm run lint && npm run format:check`
- [ ] **Step 8: Commit.** `feat(sync): the desktop setup buys Moony cloud — a plan step and a payment step that waits for the payment`

---

### Task 11: The desktop sync screen — the row, the notices, buying later and changing the plan

**Files:**
- Create: `src/components/settings/sync/BuyPlanDialog.tsx`, `src/components/settings/sync/ChangePlanDialog.tsx`
- Modify: `src/components/settings/sync/HostedAccessRow.tsx`, `src/components/settings/sync/HostedAccessNotice.tsx`

**Interfaces:**
- Consumes: `accessRowActions`, `accessNoticeActions`, `accessNotice`, `AccessAction`, `accessPricePart`, `useAccessText().line(access, { notice, price })`, `usePaymentsOffered`, `usePaymentWait`, `usePortal`, `hostedCheckout`, `syncNow` (`useDeviceSyncMutations`), `useSyncServerUsage` (`@/hooks/use-storage`), `HostedPlanPicker`, `PaymentWaitPanel`, `defaultPlanId`, `sortedPlans`, `planFits`, `planAmount`, `formatMinorAmount`, `planLabel`, `formatBytes`.
- Produces: `BuyPlanDialog({ kind: 'subscribe' | 'renew', access: SyncHostedAccess, status: SyncStatus, onClose })`; `ChangePlanDialog({ access: SyncHostedAccess, status: SyncStatus, onClose })` (both reused by Task 12).

- [ ] **Step 1: The pure rules are Task 8's; this task's check is the type and lint gate plus the existing tests.** Run first: `npx vitest run src/utils/hosted-access.test.ts src/utils/hosted-plans.test.ts` → pass (no new pure logic here; components are not unit-tested, `docs/standards/testing.md`).
- [ ] **Step 2: `BuyPlanDialog.tsx`:**

```tsx
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SyncBillingInterval, SyncHostedAccess, SyncStatus } from '@shared/schema';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { usePaymentsOffered, usePaymentWait } from '@/hooks/use-hosted-plans';
import { useSyncServerUsage } from '@/hooks/use-storage';
import { translateApiError } from '@/lib/translate-api-error';
import { HostedPlanPicker } from '@/components/settings/sync/HostedPlanPicker';
import { PaymentWaitPanel } from '@/components/settings/sync/PaymentWaitPanel';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { defaultPlanId } from '@/utils/hosted-plans';

/**
 * Buying Moony cloud after setup (design §5): "Předplatit…" for no access or a gift, "Obnovit…"
 * for an ended paid plan. The plan choice, the payment page in the browser, the same wait as setup;
 * when the payment counts the dialog closes and a sync round starts. Closing loses nothing.
 */
export function BuyPlanDialog({
  kind,
  access,
  status,
  onClose,
}: {
  kind: 'subscribe' | 'renew';
  access: SyncHostedAccess;
  status: SyncStatus;
  onClose: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { plans } = usePaymentsOffered(true);
  const { data: usage } = useSyncServerUsage(status);
  const usedBytes = usage?.usedBytes ?? null;
  const [interval, setPlanInterval] = useState<SyncBillingInterval>(access.interval ?? 'monthly');
  const [chosenPlan, setChosenPlan] = useState<string | null>(null);
  const planId = chosenPlan ?? defaultPlanId(plans, usedBytes);
  const [step, setStep] = useState<'plans' | 'pay'>('plans');
  const [error, setError] = useState<string | null>(null);
  const { hostedCheckout, syncNow } = useDeviceSyncMutations();
  const wait = usePaymentWait(step === 'pay');

  const pay = async () => {
    if (planId === null || hostedCheckout.isPending) return;
    setError(null);
    try {
      await hostedCheckout.mutateAsync({ planId, interval });
      setStep('pay');
      wait.restart();
    } catch (failure) {
      setError(translateApiError(failure as Error, tc));
    }
  };

  const done = useRef(false);
  const arrived = useEffectEvent(() => {
    if (done.current) return;
    done.current = true;
    toast.success(t('cloudPay.arrived'));
    // The paused engine tries at once; the next periodic round catches a late write of the access
    syncNow.mutate();
    onClose();
  });
  useEffect(() => {
    if (step === 'pay' && wait.arrived) arrived();
  }, [step, wait.arrived]);

  return (
    <Dialog open onOpenChange={(open) => !open && !hostedCheckout.isPending && onClose()}>
      <DialogContent className="max-w-[560px]">
        <DialogHeader>
          <DialogTitle>
            {t(kind === 'renew' ? 'cloudPlan.renewTitle' : 'cloudPlan.subscribeTitle')}
          </DialogTitle>
          <DialogDescription>{`${t('cloudPlan.title')} ${t('cloudPlan.afterPay')}`}</DialogDescription>
        </DialogHeader>
        {step === 'plans' ? (
          <div className="grid gap-3">
            <HostedPlanPicker
              id="sync-buy-plan"
              plans={plans}
              interval={interval}
              onInterval={setPlanInterval}
              planId={planId}
              onPlan={setChosenPlan}
              usedBytes={usedBytes}
              trialFor={access}
            />
            {error && (
              <p className="m-0 text-micro font-500 text-loss" role="alert">
                {error}
              </p>
            )}
          </div>
        ) : (
          <PaymentWaitPanel timedOut={wait.timedOut} error={error} />
        )}
        <DialogFooter>
          {step === 'plans' ? (
            <>
              <Button type="button" variant="ghost" onClick={onClose} disabled={hostedCheckout.isPending}>
                {t('setup.cancel')}
              </Button>
              <Button type="button" onClick={pay} loading={hostedCheckout.isPending} disabled={planId === null}>
                {t('cloudPlan.continue')}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={() => setStep('plans')}>
                {t('cloudPay.backToPlans')}
              </Button>
              {wait.timedOut ? (
                <Button type="button" onClick={wait.restart}>
                  {t('cloudPay.checkAgain')}
                </Button>
              ) : (
                <Button type="button" onClick={pay} loading={hostedCheckout.isPending}>
                  {t('cloudPay.openAgain')}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 3: `ChangePlanDialog.tsx`** (the subscription page offers the plans itself; this dialog informs and continues there):

```tsx
import { useTranslation } from 'react-i18next';
import type { SyncHostedAccess, SyncStatus } from '@shared/schema';
import { usePaymentsOffered, usePortal } from '@/hooks/use-hosted-plans';
import { useSyncServerUsage } from '@/hooks/use-storage';
import { useFormat } from '@/lib/use-format';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatBytes } from '@/utils/format-bytes';
import { planLabel } from '@/utils/hosted-access';
import { formatMinorAmount, planAmount, planFits, sortedPlans } from '@/utils/hosted-plans';

/**
 * "Změnit tarif" (design §5): the plans of the current period with size and price, the current one
 * marked, one the data do not fit marked too small, the rule, then the subscription page's
 * change-plan flow, where the plan is chosen and confirmed.
 */
export function ChangePlanDialog({
  access,
  status,
  onClose,
}: {
  access: SyncHostedAccess;
  status: SyncStatus;
  onClose: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const fmt = useFormat();
  const { plans } = usePaymentsOffered(true);
  const { data: usage } = useSyncServerUsage(status);
  const usedBytes = usage?.usedBytes ?? null;
  const interval = access.interval ?? 'monthly';
  const portal = usePortal();
  const go = async () => {
    if (await portal.open('changePlan')) onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !portal.pending && onClose()}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{t('cloudChange.title')}</DialogTitle>
          <DialogDescription>{t('cloudChange.rule')}</DialogDescription>
        </DialogHeader>
        <ul className="m-0 grid list-none gap-0 p-0">
          {sortedPlans(plans).map((plan) => {
            const label = planLabel(plan);
            const facts = [
              formatBytes(plan.bytes, fmt.locale),
              t(interval === 'yearly' ? 'access.price.yearly' : 'access.price.monthly', {
                price: formatMinorAmount(planAmount(plan, interval), plan.currency, fmt.locale),
              }),
              plan.planId === access.planId ? t('cloudPlan.current') : null,
              planFits(plan, usedBytes) ? null : t('cloudPlan.tooSmall'),
            ].filter((part): part is string => part !== null);
            return (
              <li
                key={plan.planId}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line-soft py-2.5 last:border-b-0"
              >
                <span className="text-body font-650 text-ink">
                  {label === null ? plan.planId : 'key' in label ? t(label.key) : label.text}
                </span>
                <span className="text-micro font-500 text-ink-3">{facts.join(' · ')}</span>
              </li>
            );
          })}
        </ul>
        {usedBytes !== null && (
          <p className="m-0 text-micro font-500 text-ink-3">
            {t('cloudPlan.usage', { size: formatBytes(usedBytes, fmt.locale) })}
          </p>
        )}
        <p className="m-0 text-micro font-500 text-ink-3">{t('cloudChange.confirmNote')}</p>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={portal.pending}>
            {t('setup.cancel')}
          </Button>
          <Button type="button" onClick={go} loading={portal.pending}>
            {t('cloudChange.continue')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 4: `HostedAccessRow.tsx`.** Replace the body (keep the doc's first lines; add: "Part 2: the price of a trial or an active paid plan, and the actions of `accessRowActions`"):

```tsx
type Open = 'redeem' | 'subscribe' | 'change' | null;

export function HostedAccessRow({ status }: { status: SyncStatus }) {
  const { t } = useTranslation('deviceSync');
  const { data: access } = useHostedAccess(true);
  const vouchers = useHostedOffered();
  const { payments, plans } = usePaymentsOffered(vouchers);
  const portal = usePortal();
  const text = useAccessText();
  const [open, setOpen] = useState<Open>(null);
  if (!access) return null;
  const plan = text.plan(access);
  // The notice above states the dates: the row keeps the plan and the state (each fact once)
  const notice = accessNotice(status, access, Math.floor(Date.now() / 1000));
  const actions = accessRowActions(access, notice, { vouchers, payments });
  const close = () => setOpen(null);
  const run = (action: AccessAction) => {
    if (action === 'redeem') setOpen('redeem');
    else if (action === 'subscribe') setOpen('subscribe');
    else if (action === 'changePlan') setOpen('change');
    else if (action === 'manage') void portal.open('manage');
  };
  const label: Partial<Record<AccessAction, string>> = {
    changePlan: t('access.changePlan'),
    manage: t('access.manage'),
    redeem: t('access.redeem'),
    subscribe: t('access.subscribe'),
  };
  return (
    <>
      <SettingsRow
        label={plan ? `${t('setup.server.cloud')} · ${plan}` : t('setup.server.cloud')}
        hint={text.line(access, { notice, price: accessPricePart(access, plans) }) || undefined}
      >
        {actions.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2">
            {actions.map((action) => (
              <Button
                key={action}
                type="button"
                variant="outline"
                onClick={() => run(action)}
                loading={action === 'manage' && portal.pending}
              >
                {label[action]}
              </Button>
            ))}
          </div>
        )}
      </SettingsRow>
      {open === 'redeem' && <RedeemVoucherDialog onClose={close} />}
      {open === 'subscribe' && (
        <BuyPlanDialog kind="subscribe" access={access} status={status} onClose={close} />
      )}
      {open === 'change' && <ChangePlanDialog access={access} status={status} onClose={close} />}
    </>
  );
}
```

  (imports: `usePaymentsOffered`, `usePortal`; `BuyPlanDialog`, `ChangePlanDialog`; `accessNotice`, `accessRowActions`, `type AccessAction`; `accessPricePart`.)
- [ ] **Step 5: `HostedAccessNotice.tsx`.** `type Open = 'redeem' | 'turnOff' | 'subscribe' | 'renew' | null;` Read `const { payments } = usePaymentsOffered(offered);` and `const portal = usePortal();`. Compute `const actions = notice ? accessNoticeActions(notice, access, { vouchers: offered, payments }) : [];`. One renderer for the buttons:

```tsx
  const buttons = (primaryFirst: boolean) =>
    actions.length > 0 && (
      <AlertActions className="flex-wrap">
        {actions.map((action, index) => (
          <Button
            key={action}
            type="button"
            size="sm"
            variant={primaryFirst && index === 0 ? undefined : 'outline'}
            loading={(action === 'manage' || action === 'resume') && portal.pending}
            onClick={() => {
              if (action === 'manage' || action === 'resume') void portal.open('manage');
              else if (action === 'redeem' || action === 'turnOff' || action === 'subscribe' || action === 'renew') setOpen(action);
            }}
          >
            {
              {
                redeem: t('access.redeem'),
                subscribe: t('access.subscribe'),
                renew: t('access.renew'),
                resume: t('access.renew'),
                manage: t('access.manage'),
                changePlan: t('access.changePlan'),
                turnOff: t('turnOff.confirm'),
              }[action]
            }
          </Button>
        ))}
      </AlertActions>
    );
```

  The boxes: `endsSoon` (part 1's quiet `Alert` with `Info`, `buttons(false)`), `ended` (part 1's destructive `Alert`, `buttons(true)`), and new:

```tsx
  } else if (notice?.kind === 'pastDue' || notice?.kind === 'canceling') {
    const { title, body } = text.notice(notice);
    box = (
      <Alert data-testid={notice.kind === 'pastDue' ? 'access-past-due' : 'access-canceling'}>
        <Info />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{body}</AlertDescription>
        {buttons(false)}
      </Alert>
    );
  }
```

  Dialogs outside the box: part 1's two, plus `{(open === 'subscribe' || open === 'renew') && access && <BuyPlanDialog kind={open} access={access} status={status} onClose={close} />}`. Update the component's doc: the paid notices and their actions (`accessNoticeActions`).
- [ ] **Step 6: Run, expect pass.** `npx vitest run src/utils/hosted-access.test.ts src/utils/hosted-plans.test.ts src/components/settings/sync/SyncProblemAlert.test.tsx src/mobile/no-voucher.test.ts && npm run typecheck && npm run lint && npm run format:check`
- [ ] **Step 7: Commit.** `feat(sync): the desktop sync screen shows every paid state and subscribes, renews, manages and changes the plan`

---

### Task 12: The storage card and leaving

**Files:**
- Modify: `src/utils/storage-overview.ts`, `src/utils/storage-overview.test.ts` (`storageActions` replaces `storageActionKey`)
- Modify: `src/components/settings/storage/StorageSeams.tsx`
- Modify: `src/components/settings/sync/SyncDangerCard.tsx`
- Modify: `src/mobile/no-voucher.test.ts` (the token `storageActionKey` becomes `/\bstorageAction(?:Key|s)\b/`, so the gate keeps biting)

**Interfaces:**
- Consumes: `canBuy`, `runs`, `hasPaidSubscription`, `AccessOffers` (`hosted-access.ts`), `largerPlanExists` (`hosted-plans.ts`), `BuyPlanDialog`, `ChangePlanDialog`, `RedeemVoucherDialog`, keys `settings:storage.hosted.{more,larger,free}`, `access.{redeem,subscribe,changePlan}`, `hostedDelete.paidNote`, `turnOff.hintPaid`.
- Produces: `type StorageAction = 'redeem' | 'subscribe' | 'changePlan'`; `storageActions(input: { ownServer: boolean; level: ServerLevel; offers: AccessOffers; shell: 'desktop' | 'phone'; access: SyncHostedAccess | null | undefined; plans: readonly SyncHostedPlan[] }): { key: 'storage.hosted.more' | 'storage.hosted.larger' | 'storage.hosted.free'; actions: StorageAction[] } | null`.

- [ ] **Step 1: Failing test.** Replace the `storageActionKey` block of `storage-overview.test.ts`:

```ts
describe('storageActions', () => {
  const offers = { vouchers: true, payments: true };
  const plans = [
    { plan: 'basic', planId: 'basic', bytes: 1_000_000, monthly: 100, yearly: 1000, currency: 'EUR', trialDays: 14 },
    { plan: 'plus', planId: 'plus', bytes: 5_000_000, monthly: 200, yearly: 2000, currency: 'EUR', trialDays: 14 },
  ] as const;
  const access = (a: Partial<SyncHostedAccess>): SyncHostedAccess => ({
    connected: true, source: 'paid', plan: 'basic', planId: 'basic', state: 'active', endsAt: null,
    deletesAt: null, quotaBytes: 1_000_000, interval: 'monthly', renewsAt: null, retryUntil: null, ...a,
  });
  const input = (a: Partial<Parameters<typeof storageActions>[0]>) => ({
    ownServer: false, level: 'full' as const, offers, shell: 'desktop' as const, access: access({}), plans: [...plans], ...a,
  });

  it('offers a larger plan to a running paid plan that has one, else only freeing space', () => {
    expect(storageActions(input({}))).toEqual({ key: 'storage.hosted.larger', actions: ['changePlan'] });
    expect(storageActions(input({ access: access({ plan: 'plus', planId: 'plus', quotaBytes: 5_000_000 }) }))).toEqual({ key: 'storage.hosted.free', actions: [] });
    expect(storageActions(input({ access: access({ state: 'pastDue' }) }))).toEqual({ key: 'storage.hosted.free', actions: [] });
    expect(storageActions(input({ offers: { vouchers: true, payments: false } }))).toEqual({ key: 'storage.hosted.free', actions: [] });
  });

  it('keeps the voucher line for a gift and adds buying where it is possible', () => {
    expect(storageActions(input({ access: access({ source: 'gift', interval: null, endsAt: 2_000_000_000 }) }))).toEqual({ key: 'storage.hosted.more', actions: ['redeem', 'subscribe'] });
    expect(storageActions(input({ access: access({ source: 'gift', interval: null, endsAt: null }) }))).toEqual({ key: 'storage.hosted.more', actions: ['redeem'] });
    expect(storageActions(input({ access: undefined }))).toEqual({ key: 'storage.hosted.more', actions: ['redeem'] });
  });

  it('says nothing on an own server, below the notice, without the hosted flag, or on the phone', () => {
    expect(storageActions(input({ ownServer: true }))).toBeNull();
    expect(storageActions(input({ level: 'ok' }))).toBeNull();
    expect(storageActions(input({ offers: { vouchers: false, payments: false } }))).toBeNull();
    expect(storageActions(input({ shell: 'phone' }))).toBeNull();
    expect(storageActions(input({ level: 'near' }))?.key).toBe('storage.hosted.larger');
  });
});
```

  Run `npx vitest run src/utils/storage-overview.test.ts` → FAIL.
- [ ] **Step 2: `storage-overview.ts`.** Replace `storageActionKey` with:

```ts
export type StorageAction = 'redeem' | 'subscribe' | 'changePlan';

/**
 * Moony cloud's line and actions under the server block near or at the limit (design §5): a
 * running paid plan gets "change plan" when a larger plan is on sale, else only the line to free
 * space; anything else part 1's voucher line, plus "subscribe" where buying is possible. Nothing on
 * an own server, below the notice, without the hosted flag, or on the phone.
 */
export function storageActions(input: {
  ownServer: boolean;
  level: ServerLevel;
  offers: AccessOffers;
  shell: 'desktop' | 'phone';
  access: SyncHostedAccess | null | undefined;
  plans: readonly SyncHostedPlan[];
}): { key: 'storage.hosted.more' | 'storage.hosted.larger' | 'storage.hosted.free'; actions: StorageAction[] } | null {
  const { ownServer, level, offers, shell, access, plans } = input;
  if (ownServer || shell !== 'desktop' || level === 'ok' || !offers.vouchers) return null;
  if (access && access.source === 'paid' && runs(access.state)) {
    const larger =
      offers.payments &&
      (access.state === 'trialing' || access.state === 'active') &&
      largerPlanExists(plans, access.quotaBytes);
    return larger
      ? { key: 'storage.hosted.larger', actions: ['changePlan'] }
      : { key: 'storage.hosted.free', actions: [] };
  }
  const buy = offers.payments && access !== null && access !== undefined && canBuy(access);
  return { key: 'storage.hosted.more', actions: buy ? ['redeem', 'subscribe'] : ['redeem'] };
}
```

  (imports from `@shared/schema`, `@/utils/hosted-access` (`canBuy`, `runs`, `type AccessOffers`) and `@/utils/hosted-plans` (`largerPlanExists`).)
- [ ] **Step 3: `StorageSeams.tsx`.** `StorageServerActions` returns `null` for an own server before any hook, and renders `HostedStorageActions` otherwise (part 1's deferred finding: the hooks mount only for a Moony cloud profile):

```tsx
export function StorageServerActions({ usage, status }: { usage: SyncServerUsage; status: SyncStatus }) {
  if (status.ownServer) return null;
  return <HostedStorageActions usage={usage} status={status} />;
}

function HostedStorageActions({ usage, status }: { usage: SyncServerUsage; status: SyncStatus }) {
  const { t } = useTranslation('settings');
  const { t: tSync } = useTranslation('deviceSync');
  const vouchers = useHostedOffered();
  const { payments, plans } = usePaymentsOffered(vouchers);
  const { data: access } = useHostedAccess(true);
  const [open, setOpen] = useState<StorageAction | null>(null);
  const result = storageActions({
    ownServer: false,
    level: serverLevel(usage, status.attachments),
    offers: { vouchers, payments },
    shell: 'desktop',
    access,
    plans,
  });
  if (result === null) return null;
  const close = () => setOpen(null);
  const label: Record<StorageAction, string> = {
    redeem: tSync('access.redeem'),
    subscribe: tSync('access.subscribe'),
    changePlan: tSync('access.changePlan'),
  };
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-testid="storage-hosted-actions">
      <p className="m-0 text-micro font-500 text-ink-3">{t(result.key)}</p>
      {result.actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {result.actions.map((action) => (
            <Button key={action} type="button" variant="outline" size="sm" onClick={() => setOpen(action)}>
              {label[action]}
            </Button>
          ))}
        </div>
      )}
      {open === 'redeem' && <RedeemVoucherDialog onClose={close} />}
      {open === 'subscribe' && access && <BuyPlanDialog kind="subscribe" access={access} status={status} onClose={close} />}
      {open === 'changePlan' && access && <ChangePlanDialog access={access} status={status} onClose={close} />}
    </div>
  );
}
```

  Update the doc comment of `StorageServerActions` (part 2: a larger plan, or subscribing).
- [ ] **Step 4: `SyncDangerCard.tsx`.** Add `const { data: access } = useHostedAccess(hosted);` and `const paid = hasPaidSubscription(access);`. The turn-off hint: `hosted ? t(paid ? 'turnOff.hintPaid' : 'turnOff.hintHosted') : t('turnOff.hint')`; the delete hint: `{hosted ? (paid ? `${t('hostedDelete.hint')} ${t('hostedDelete.paidNote')}` : t('hostedDelete.hint')) : t('delete.hint')}`; the hosted delete dialog's `description`: `paid ? `${t('hostedDelete.description')} ${t('hostedDelete.paidNote')}` : t('hostedDelete.description')`. Doc: "A paid subscription keeps running when sync is turned off here; deleting the account cancels it without a refund (design §5, how the service behaves)."
- [ ] **Step 5: The phone gate.** In `src/mobile/no-voucher.test.ts`, `['the desktop storage seam', /\bstorageActionKey\b/]` becomes `['the desktop storage seam', /\bstorageAction(?:Key|s)\b/]`.
- [ ] **Step 6: Run, expect pass.** `npx vitest run src/utils/storage-overview.test.ts src/mobile/no-voucher.test.ts src/utils/hosted-access.test.ts && npm run typecheck && npm run lint && npm run format:check`
- [ ] **Step 7: Commit.** `feat(sync): the storage card offers a larger plan or a subscription; leaving says what happens to a paid subscription`

---

### Task 13: The phone — paid states as facts, and a gate that covers payments

**Files:**
- Modify: `src/mobile/components/sync/SyncStatusBlock.tsx` (the notice block, around line 155)
- Modify: `src/mobile/pages/settings/SyncSection.tsx` (the danger rows around line 400, the delete sheet around line 593)
- Modify: `src/mobile/no-voucher.test.ts`
- Test: `src/mobile/components/sync/SyncStatusBlock.test.tsx` (still passes)

**Interfaces:**
- Consumes: `accessNotice` with `pastDue` / `canceling` and `useAccessText().notice` (Task 8), `hasPaidSubscription` (Task 8), `useHostedAccess`.
- Produces: the gate's new `FORBIDDEN` rows and its self-test.

- [ ] **Step 1: Failing test.** In `no-voucher.test.ts`: the header comment says "The phone never offers a voucher, a purchase, a price or a way to manage or change a plan (owner, cloud flows parts 1 and 2) …"; `FORBIDDEN` gains:

```ts
  ['a payment wrapper or mutation', /\b(?:hostedPlans|hostedCheckout|hostedPortal)\b/],
  ['a payment hook', /\b(?:useHostedPlans|usePaymentsOffered|usePaymentWait|usePortal)\b/],
  [
    'a desktop payment screen',
    /\b(?:HostedPlanPicker|PaymentWaitPanel|BuyPlanDialog|ChangePlanDialog)\b/,
  ],
  [
    'a price or a buying rule',
    /\b(?:formatMinorAmount|accessPricePart|accessRowActions|accessNoticeActions|trialDaysShown|paymentArrived|canBuy)\b/,
  ],
  [
    'a payment locale key',
    new RegExp(
      `${KEY}(?:cloudPlan\\.|cloudPay\\.|cloudChange\\.|access\\.(?:changePlan|manage|renew|subscribe|price\\.)|setup\\.server\\.choosePlan)`
    ),
  ],
  ['the desktop plans modules', /['"]@\/(?:hooks\/use-hosted-plans|utils\/hosted-plans)['"]/],
```

  the `keyPrefix` row's alternation gains `|cloudPlan|cloudPay|cloudChange`, and `WHY` says "…never offer a voucher, a purchase, a price, a way to manage or change a plan, or where a code comes from. Buying and managing are done on the computer…". Add, after the `describe` that scans files:

```ts
describe('the gate bites', () => {
  const samples: ReadonlyArray<readonly [string, string]> = [
    ['a payment wrapper or mutation', "await deviceSyncApi.hostedCheckout('basic', 'monthly');"],
    ['a payment hook', 'const { payments } = usePaymentsOffered(true);'],
    ['a desktop payment screen', '<BuyPlanDialog kind="subscribe" />'],
    ['a price or a buying rule', 'formatMinorAmount(100, "EUR", "en")'],
    ['a payment locale key', "t('access.price.monthly', { price })"],
    ['a payment locale key', "t('cloudPay.title')"],
    ['the desktop plans modules', "import { sortedPlans } from '@/utils/hosted-plans';"],
    ['the desktop storage seam', 'storageActions({})'],
  ];
  it.each(samples)('%s', (what, sample) => {
    const pattern = FORBIDDEN.find(([name]) => name === what)?.[1];
    expect(pattern, what).toBeDefined();
    expect(pattern?.test(sample), sample).toBe(true);
  });
});
```

  Run `npx vitest run src/mobile/no-voucher.test.ts` → the self-test passes and every phone file passes (nothing on the phone uses these yet); then **prove the gate bites** once by adding `// t('cloudPay.title')` to `src/mobile/components/sync/SyncStatusBlock.tsx`, running it (FAIL naming that file), and removing the line.
- [ ] **Step 2: The paid notices on the phone.** In `SyncStatusBlock.tsx`, the notice block becomes:

```tsx
      {notice && notice.kind !== 'deleted' && (
        <InlineAlert
          icon={notice.kind === 'ended' ? AlertTriangle : Info}
          title={text.notice(notice).title}
        >
          {text.notice(notice).body}
        </InlineAlert>
      )}
```

  (the row keeps `text.line(access, { notice })` — no price; the comment above it says "a fact only: the phone shows no price and offers nothing (ADR 0041)"). Nothing else in the file changes.
- [ ] **Step 3: Leaving on the phone.** In `SyncSection.tsx` add `import { useHostedAccess } from '@/hooks/use-hosted-access';` and `import { hasPaidSubscription } from '@/utils/hosted-access';`; after `const hosted = …` add `const { data: access } = useHostedAccess(hosted);` and `const paid = hasPaidSubscription(access);`. The turn-off row's `sub`: `hosted ? t(paid ? 'turnOff.hintPaid' : 'turnOff.hintHosted') : t('turnOff.hint')`; the delete row's hosted `sub`: `paid ? `${t('hostedDelete.hint')} ${t('hostedDelete.paidNote')}` : t('hostedDelete.hint')`; the delete sheet's hosted `description`: `paid ? `${t('hostedDelete.description')} ${t('hostedDelete.paidNote')}` : t('hostedDelete.description')`. These are facts about cancelling, not a purchase.
- [ ] **Step 4: Run, expect pass.** `npx vitest run src/mobile/no-voucher.test.ts src/mobile/components/sync/SyncStatusBlock.test.tsx src/utils/hosted-access.test.ts && npm run typecheck && npm run lint && npm run format:check`
- [ ] **Step 5: Commit.** `feat(mobile): the phone states every paid Moony cloud state as a fact and offers nothing; the gate covers payments`

---

### Task 14: Records — ADR 0041, privacy, changelog, deprecations, overview, playbooks

**Files:**
- Create: `docs/architecture/decisions/0041-hosted-sync-part-2-payments.md`; modify `docs/architecture/decisions/README.md` (row 0041; "the next free number is `0042`")
- Modify: `PRIVACY.md`, `CHANGELOG.md`, `docs/DEPRECATED.md`, `docs/architecture/overview.md`, `docs/playbooks/release.md`, `docs/playbooks/release-ios.md`, `docs/playbooks/add-tauri-command.md`
- Modify: `docs/specs/2026-12-12-cloud-flows-part-2-design.md` ("As built": the differences the build decided, from the ledger; "None" when there are none)

**Interfaces:** none.

This plan writes the payment provider as «provider» (and its domain as «provider's domain»); in
ADR 0041 and `PRIVACY.md` only, replace them with the provider's name and the domain in
`payments::PAY_HOSTS` (design §2.6: those two records name it; no other file does).

- [ ] **Step 1: ADR 0041.**

```markdown
# 0041. Moony cloud, part 2: plans and payments in the desktop app

Date: 2026-12-12

## Status

Accepted. Builds on 0040 (hosted accounts before payments) and 0039 (usage on demand). Design:
`docs/specs/2026-12-12-cloud-flows-part-2-design.md`; plan:
`docs/plans/2026-12-12-cloud-flows-part-2-plan.md`. Implementation: `services/sync/payments.rs`,
`relay/mod.rs` (`PaymentRelay`), `commands/sync_hosted.rs`; on the screens
`utils/hosted-plans.ts`, `utils/hosted-access.ts`, `hooks/use-hosted-plans.ts`,
`components/settings/sync/` (`HostedPlanPicker`, `PaymentWaitPanel`, `BuyPlanDialog`,
`ChangePlanDialog`) and the phone's `mobile/components/sync/SyncStatusBlock.tsx`.

## Context

Moony cloud sells two plans through «provider»; the service, not the app, talks to «provider» and
keeps the subscription. The app must let a person buy and manage a plan on the computer and show every
state on every device, while the phone apps may not sell: the App Store accepts a free companion
app of a paid web service (guideline 3.1.3(f)) only when nothing is bought in it and nothing in it
calls to buy outside it, and Google Play has the same carve-out.

Rejected: prices or sizes in the app (they change without a release); a deep link back from the
payment page (a URL scheme to register and protect, for what a 4-second poll does); the old
`Relay::checkout` beside a new one (two paths, one dead); asking the access in sync rounds (ADR
0039's reasoning).

## Decision

1. **Buying is offered only on the desktop, with `HOSTED_RELEASED`, and while the server lists
   `checkout`.** The same gates hold for managing and changing a plan. The three commands
   (`sync_hosted_plans`, `sync_hosted_checkout`, `sync_hosted_portal`) refuse on the phone
   (`cfg!(mobile)`) and in the demo.
2. **The server is the price list.** Sizes, prices (minor units, tax included) and free days come
   from `GET /v1/plans`; the app formats money with `Intl.NumberFormat`. A plan id the app does not
   know is shown by its id and is purchasable.
3. **One payment path.** Moony cloud's payment routes are a trait of their own (`PaymentRelay`),
   spoken by `HttpRelay` and the fake; `Relay::checkout`, `CheckoutPlan`, `CheckoutTarget`,
   `SyncPlan`, `setup::checkout_url` and `sync_start_checkout` are gone.
4. **The page is checked and opened by Rust.** `payments::pay_page_allowed`: `https`, default
   port, no user info, a host on «provider's domain» (`PAY_HOSTS`); a debug build also exactly the origin
   of `MOONY_HOSTED_PAY_ORIGIN`. The address never reaches the web view, a log or an error.
5. **A checkout uses the account this profile knows**; a new person's account is made and stored
   for setup before the page is asked for, as a voucher's is, so retries reuse it.
6. **The wait polls**: every 4 seconds for at most 15 minutes, ending when a paid plan runs; setup
   then continues with part 1's `sync_hosted_setup`, and "still being set up" keeps waiting.
7. **The billing is read whole**: `trialing`, `past_due`, `canceling` are their own states; the
   interval, the renewal and the last retry travel with them. Paid states are notices from the
   on-demand read only: no new system notification, no top-bar change.
8. **The phone states facts only.** Same lines and notices without a price or an action; a Vitest
   gate over `src/mobile` refuses every payment piece.
9. **Deleting a paid account cancels its subscription without a refund** (the service's
   behaviour); both shells say so before the password.

## Consequences

- No migration.
- Three sync commands were added and one removed: the flag scan counts 57 commands and 17
  demo-gated (`docs/playbooks/add-tauri-command.md`).
- The free period is promised only for an account without a source; the service may give one in
  other cases (the rest of a gift), which the payment page states.
- After a payment the first sync round may still meet the old block for up to a minute, until the
  service has written the access to the sync server; the periodic round recovers.
- The change-plan dialog cannot choose the target plan: the subscription page offers the plans.
- Turning `HOSTED_RELEASED` on now also needs payments configured on the service and the checks in
  `docs/playbooks/release.md`.
```

- [ ] **Step 2: PRIVACY.md.** After the "**Moony cloud.**" paragraph add:

```markdown
**Paying for Moony cloud** (on a computer, once the app offers it; nothing can be bought in this
version). The app asks Moony cloud for a payment page and opens it in your browser; the payment is
handled by «provider», which receives your e-mail address and card there. Moony never sees them.
Moony cloud sends «provider» a random reference for the checkout, never your account number, and
keeps for your account: the plan, the billing period, the subscription's state and dates, and the
«provider» customer and subscription identifiers that link the payment to the account. "Manage"
opens «provider»'s subscription page the same way. While a payment page is open, the app asks Moony cloud
every few seconds whether the payment arrived. Deleting your data in Moony cloud cancels a running
subscription at once; the period already paid is not refunded. The phone apps never offer a
purchase.
```

- [ ] **Step 3: CHANGELOG.md**, under `## [Unreleased]` → `### Added`, after the Moony cloud entry:

```markdown
- **Moony cloud subscriptions on every device.** For a Moony cloud account with a subscription, the sync screen on the computer and the phone shows its state: a free trial and when it ends, the next renewal, a failed payment and until when it is retried, a cancelled subscription and until when it runs. Turning sync off says the subscription keeps running, and deleting your data in Moony cloud says the subscription is cancelled with it and the paid period is not refunded.
```

- [ ] **Step 4: docs/DEPRECATED.md**, in the Moony cloud table: the row "The setup's account and pay steps …" is rewritten as "The setup's old account and pay steps (`setup.account.*` except `continue`, `setup.pay.*`) and `deviceSyncApi.createAccount` / `sync_create_account` (still registered, nothing calls them)" with "Use instead": "Part 2's plan and payment steps (`HostedPlanPicker`, `PaymentWaitPanel`, `sync_hosted_checkout`, ADR 0041) or a voucher / connection code (ADR 0040)". Add rows:

| Removed | Why it was removed | Use instead |
|---|---|---|
| `Relay::checkout`, `CheckoutPlan`, `CheckoutTarget`, `SyncPlan`, `setup::checkout_url`, `is_polar_checkout`, the command `sync_start_checkout` and `deviceSyncApi.startCheckout` | Written for another body and another payment provider; the engine never pays | `PaymentRelay` (`plans`, `checkout`, `portal`), `payments::{hosted_plans, checkout_page, portal_page, pay_page_allowed}`, `sync_hosted_{plans,checkout,portal}` (ADR 0041) |
| `storageActionKey` | One voucher line could not offer a larger plan or a subscription | `storageActions` (`utils/storage-overview.ts`) |
| A price, a plan size or a trial length written in the app | The server is the price list | `GET /v1/plans` through `sync_hosted_plans` |

  The `SyncRenewDialog` row's "Use instead" gains: "; since ADR 0041 "Obnovit…" opens `BuyPlanDialog` (ended) or the subscription page (`canceling`)".
- [ ] **Step 5: Overview and playbooks.** `docs/architecture/overview.md`, the device-sync paragraph after the `HOSTED_RELEASED` sentence: "Part 2 (ADR 0041) adds buying and managing a plan on the desktop, behind the same flag and only while Moony cloud lists `checkout` (`services/sync/payments.rs`, `commands/sync_hosted.rs`); payment pages are checked and opened by Rust (`pay_page_allowed`), and `MOONY_HOSTED_PAY_ORIGIN` lets a debug build open a stand-in page." `docs/playbooks/add-tauri-command.md`, the sync-command paragraph: "(today 57 commands, 17 of them demo-gated)". `docs/playbooks/release.md`, the `HOSTED_RELEASED` item gains: "With payments (ADR 0041): the service lists `checkout` only with its payments configured; check by hand on a test profile against the service in test mode: the plan step with real plans, the payment page opens on the provider's domain, the wait ends by itself, the trial, the renewal, a failed payment, a cancellation and "Obnovit…", "Změnit tarif…" and "Spravovat…" open the subscription page, deleting a paid account cancels it; remove "nothing can be bought in this version" from `PRIVACY.md` and move the subscriptions entry of the changelog to the release." `docs/playbooks/release-ios.md`: "The phone shows paid states as facts and never buys (`no-voucher.test.ts` covers payments, ADR 0041); in App Review notes say that the app sells nothing and links to no purchase."
- [ ] **Step 6: The design's "As built".** Fill it from the ledger of this build (rulings and deviations), or write "None so far."
- [ ] **Step 7: Check and commit.** Public-repository scan of the touched records: `grep -n -i -E "€|polar|vnl|192\.168" PRIVACY.md CHANGELOG.md docs/DEPRECATED.md docs/architecture/overview.md docs/architecture/decisions/0041-hosted-sync-part-2-payments.md docs/playbooks/release.md docs/playbooks/release-ios.md docs/playbooks/add-tauri-command.md` → no output. The provider's name (the name in `PAY_HOSTS`, written as «provider» in this plan) appears in `PRIVACY.md` and ADR 0041 only: grep `docs CHANGELOG.md src` for it → only ADR 0041 and this plan's one code line. `npm run format:check`. Commit: `docs(sync): ADR 0041, privacy and changelog for Moony cloud's plans and payments`

---

### Task 15: Verification

Changes no tracked file. The controller runs the whole `cargo test` once afterwards; this task does not.

- [ ] **Step 1: Front end.** `npm run lint && npm run typecheck && npm run format:check && npm test`
- [ ] **Step 2: Rust, filtered.**
  `cd src-tauri && cargo fmt --check && cargo clippy --lib -- -D warnings && cargo clippy --all-targets -- -D warnings`
  `cargo test --lib services::sync::payments`
  `cargo test --lib services::sync::engine::tests::payments`
  `cargo test --lib services::sync::engine::tests::hosted`
  `cargo test --lib services::sync::engine::tests::setup`
  `cargo test --lib services::sync::relay`
  `cargo test --lib services::sync::error`
  `cargo test --lib services::sync::feature`
  `cargo test --lib models::sync`
  `cargo test --lib commands::sync::tests::every_sync_command_checks_the_flag_first` (57 commands, 17 demo-gated)
  `cargo test --lib commands::sync_hosted`
- [ ] **Step 3: Bindings in sync.** `cargo test generate_bindings -- --ignored && git diff --exit-code ../shared/generated-types.ts`
- [ ] **Step 4: The release-build flag test exactly as CI runs it.**
  `cd src-tauri && MOONY_DEV_SYNC=1 MOONY_RELAY_URL=http://127.0.0.1:8787 MOONY_DEV_HOSTED=1 MOONY_HOSTED_URL=http://127.0.0.1:8788 MOONY_HOSTED_PAY_ORIGIN=http://127.0.0.1:8789 CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test --release --lib services::sync::feature`
  Expected: passes; a release build offers no hosted sign-up, reads none of the five variables and refuses the stand-in origin.
- [ ] **Step 5: Invariants by grep.**
  - `grep -rn "CheckoutPlan\|CheckoutTarget\|SyncPlan\b\|startCheckout\|sync_start_checkout\|is_polar_checkout\|polar" src-tauri/src src shared` → none
  - grep `src`, `src-tauri/src` and `shared` for the provider's name (the name in `PAY_HOSTS`) → only the constant's line in `payments.rs` (nothing in `src/`, the locales or `shared/`)
  - `grep -rn "hostedPlans\|hostedCheckout\|hostedPortal\|use-hosted-plans\|utils/hosted-plans\|cloudPlan\.\|cloudPay\.\|cloudChange\." src/mobile` → none
  - `grep -rn "is_default_relay" src-tauri/src --include='*.rs' -l` → the same five files as part 1 (H9a: `commands/sync_pairing.rs`, `pairing/mod.rs`, `pairing/session.rs`, `recovery.rs`, `setup.rs`) plus `relay/http.rs`
  - `git grep -n "HOSTED_RELEASED: bool = false"` → still `false`
- [ ] **Step 6: Report** what passed, counts (vitest total, each filtered Rust run), and the live checks left for a human: a debug build with `MOONY_DEV_HOSTED=1 MOONY_HOSTED_URL=… MOONY_HOSTED_PAY_ORIGIN=…` against a local hosted stack whose payments run in test mode or behind a stand-in page — the plan step, the payment page opening, the wait ending, "Check again" after 15 minutes, a kept account going to the plan step, every paid state on the desktop row and notices and on the phone (simulator), the storage card near and at the limit, both delete confirmations.

---

## Self-review (performed while writing)

- Spec coverage: A → Tasks 2, 4, 5, 6; B → 10; C → 8, 11; D → 11; E → 8, 11; F → 12; G → 12, 13; H → 8, 13; I → 4, 5, 7, 14. Decisions 1–16 of the brief: 1 (Global Constraints), 2 (Tasks 5, 6, 9), 3 (Tasks 4, 5, 8), 4 (`trialDaysShown`), 5 (Task 3), 6 (Global Constraints, Tasks 1, 7, 14), 7 (Tasks 8, 9, 10, 11), 8 (Task 5 `payment_error`, mutations re-read the access), 9 (Task 13), 10 (no notification task), 11 (`accessLineBesideNotice`), 12 (`useAccessText().day`), 13 (Tasks 4, 6), 14 (no migration), 15 (filtered runs only), 16 (no new dependency).
- Type consistency: `SyncBillingInterval` (Task 2) is used by the relay, the fake, the services, the commands and the TS wrappers; `SyncPortalFlow` (Task 4) serialises `changePlan` in TS and `change_plan` on the wire; `AccessNotice` kinds match between `accessNotice`, `accessLineBesideNotice`, `accessNoticeActions` and `useAccessText().notice`.
- Each task keeps the tree compiling: Task 2 makes the new states fall through to part 1's line before Task 8 words them; Task 4 removes the old TS wrapper in the same task as the command; Task 8 adds the notice kinds and their wording in the hook together; `storageActionKey` is replaced in the task that changes its only caller.

## Open questions (each with the answer this plan takes, so the build does not wait)

1. **A plan id the app does not know, listed by `/v1/plans`** — shown by its id (`planLabel`) and purchasable: the server is the price list. (Today's service accepts only its two ids in a checkout; a third would have to be listed and accepted together.)
2. **Change plan cannot pick the target plan** — the service's `change_plan` flow names no plan, the subscription page offers them. The dialog therefore informs (sizes, prices, current, "too small") and continues there; it cannot stop a person from choosing a plan the data do not fit (the prototype's disabled card is advisory). The rule sentence states the service's policy.
3. **"Prices include tax"** — not shown: decision 6 bans tax notes from the public repository; the payment page states the tax. The owner may want the sentence back as a locale string (it would be a tax note in a public file).
4. **Yearly "2 months free"** — not shown: it would be a discount claim computed from server prices.
5. **Gift row "then ends unless you subscribe"** (prototype state 9) — not added: the ends-soon notice and the "Předplatit…" button say it with fewer strings.
6. **Phone past due "details are in your e-mail"** (mobile prototype) — dropped: it points outside the app.
7. **PRIVACY.md** keeps "nothing can be bought in this version" while `HOSTED_RELEASED` is off; the payments paragraph describes what applies once it is on; the release playbook says to remove the sentence when the flag flips.
8. **Too many tries (429)** of checkout and portal reuses `validation.syncVoucherTooManyTries` ("Too many tries. Try again later."), the same sentence.
9. **After the payment** the buy dialog starts a sync round (`syncNow`); if the service has not yet written the access to the sync server (up to a minute), that round may still meet the old block; the periodic round recovers. Setup instead retries `hostedSetup` on each new read while it answers "still being set up".
10. **Trial promise** — for a kept or half-set-up account the plan step reads its access (`source`); a brand-new person sees the promise.
11. **"Your data take … now"** in setup is this device's database file plus documents and photos (an upper bound of the server copy); after setup it is the server's own `usedBytes`.
12. **Managing an ended paid subscription** (invoices) is not offered in the app; the service's e-mail link covers it.
13. **Manage on `past_due` and Renew on `canceling`** sit on the notice, not the row (each action once where the fact is).
14. **`sync_create_account`** stays registered and unused (part 1's leftover), with the dead locale keys, for a later clean-up.
15. **Desktop gate for managing** — "Spravovat…" and "Změnit tarif…" follow the same three conditions as buying; a paid account from the website on a release build with the flag off manages through the service's e-mail link.

## Not verified

- The service's `"checkout"` feature and the `trialDays` field of `GET /v1/plans`: being added outside this plan; the code read lists only `billing` and `vouchers` and omits `trialDays`. Until both land, the app offers no buying (by design) and promises no free period.
- The hosts of the provider's checkout and subscription pages (`checkout.` / `billing.` subdomains of `PAY_HOSTS[0]`): the service returns the provider's URL as given; the subdomain check accepts any subdomain.
- `useEffectEvent` under the project's React 19 and the `react-hooks` lint rules (it is already used in `PerformanceChart.tsx`).
- `Segmented`'s accessible name prop (`aria-label` passed through) and `ChoiceCard`'s disabled look on a plan the data do not fit.
- That the system browser returning focus to the app refreshes the access row (TanStack's `refetchOnWindowFocus` in the Tauri web view); the row's 5-minute refresh covers it either way.
- The behaviour of the subscription page's change-plan flow (larger at once, smaller from the next period, only if the data fit): it depends on the service's portal configuration, not on code read here.
- `cfg!(mobile)` in expression position inside `commands/sync_hosted.rs` (the same form compiles in `commands/sync_kit.rs`).
