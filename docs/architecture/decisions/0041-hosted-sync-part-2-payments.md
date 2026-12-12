# 0041. Moony cloud, part 2: plans and payments in the desktop app

Date: 2026-12-12

## Status

Accepted. Builds on 0040 (hosted accounts before payments) and 0039 (usage on demand). Design:
`docs/specs/2026-12-12-cloud-flows-part-2-design.md` (its "As built" section lists the differences
decided during the build); plan: `docs/plans/2026-12-12-cloud-flows-part-2-plan.md`.
Implementation: `services/sync/payments.rs`, `relay/mod.rs` (`PaymentRelay`),
`commands/sync_hosted.rs`; on the screens `utils/hosted-plans.ts`, `utils/hosted-access.ts`,
`hooks/use-hosted-plans.ts`, `components/settings/sync/` (`HostedPlanPicker`, `PaymentWaitPanel`,
`BuyPlanDialog`, `ChangePlanDialog`) and the phone's `mobile/components/sync/SyncStatusBlock.tsx`.

## Context

Moony cloud sells two plans through Stripe; the service, not the app, talks to Stripe and keeps the
subscription. The app must let a person buy and manage a plan on the computer and show every state
on every device, while the phone apps may not sell: the App Store accepts a free companion app of a
paid web service (guideline 3.1.3(f)) only when nothing is bought in it and nothing in it calls to
buy outside it, and Google Play has the same carve-out.

Rejected: prices or sizes in the app (they change without a release); a deep link back from the
payment page (a URL scheme to register and protect, for what a 4-second poll does); the old
`Relay::checkout` beside a new one (two paths, one dead); asking the access in sync rounds (ADR
0039's reasoning).

## Decision

1. **Buying is offered only on the desktop, with `HOSTED_RELEASED`, and while the server lists
   `checkout`.** The same gates hold for managing and changing a plan. The three commands
   (`sync_hosted_plans`, `sync_hosted_checkout`, `sync_hosted_portal`) refuse on the phone
   (`cfg!(mobile)`) and in the demo.
2. **The server is the price list.** Sizes, prices (in the currency's minor unit) and free days come
   from `GET /v1/plans`; the app formats money with `Intl.NumberFormat`. A plan id the app does not
   know is shown by its id and is purchasable. An entry whose size or amounts exceed JavaScript's
   largest safe integer is dropped like any other bad entry.
3. **One payment path.** Moony cloud's payment routes are a trait of their own (`PaymentRelay`),
   spoken by `HttpRelay` and the fake; `Relay::checkout`, `CheckoutPlan`, `CheckoutTarget`,
   `SyncPlan`, `setup::checkout_url` and `sync_start_checkout` are gone.
4. **The page is checked and opened by Rust, and the address opened is the address checked.**
   `payments::checked_pay_page` refuses input with whitespace or control characters and returns the
   parser's own serialisation: `https`, default port, no user info, a host on Stripe's domain
   (`PAY_HOSTS`); a debug build also exactly the origin of `MOONY_HOSTED_PAY_ORIGIN`, and only for a
   loopback host. The address never reaches the web view, a log or an error.
5. **A checkout uses the account this profile knows**; a new person's account is made and stored
   for setup before the page is asked for, as a voucher's is, so retries reuse it.
6. **The wait polls**: every 4 seconds for at most 15 minutes, ending when a paid plan runs; setup
   then continues with part 1's `sync_hosted_setup`, and "still being set up" keeps waiting. Any
   other answer is final for that wait. The wait keeps asking while the window is in the
   background and starts a fresh 15 minutes when it starts again.
7. **The billing is read whole**: `trialing`, `past_due`, `canceling` are their own states; the
   interval, the renewal and the last retry travel with them. Paid states are notices from the
   on-demand read only: no new system notification, no top-bar change. While the fresh access
   answer says the access runs, a stored end that is past does not raise the "ended" notice; only a
   refused round does.
8. **The phone states facts only.** Same lines and notices without a price or an action; a Vitest
   gate over `src/mobile` refuses every payment piece in what a phone file itself imports.
9. **Deleting a paid account cancels its subscription without a refund** (the service's
   behaviour); both shells say so before the password.

## Decisions made for the build that the owner has not ruled on

- Buying is offered only with the server's `checkout` feature, so the app never shows a purchase
  the service would refuse.
- No provider name in the interface: "payment page", "subscription page".
- The payment-page rule is a suffix rule (the provider's domain and its subdomains), not a list of
  exact hosts.
- The phone states a failed payment as a fact and does not point to e-mail.
- No "prices include tax" line.
- The change-plan dialog cannot prevent choosing a plan the data do not fit; the subscription page
  chooses.

## Consequences

- No migration.
- Three sync commands were added and one removed: the flag scan counts 57 commands and 17
  demo-gated (`docs/playbooks/add-tauri-command.md`).
- The free period is promised only for a known new account or an account whose access was read and
  has no source; the service may give one in other cases (the rest of a gift), which the payment
  page states.
- After a payment the first sync round may still meet the old block for up to a minute, until the
  service has written the access to the sync server; the periodic round recovers.
- Turning `HOSTED_RELEASED` on now also needs payments configured on the service and the checks in
  `docs/playbooks/release.md`.
