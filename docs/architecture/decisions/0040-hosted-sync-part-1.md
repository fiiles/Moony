# 0040. Moony cloud, part 1: hosted accounts before payments

Date: 2026-12-11

## Status

Accepted. Builds on 0029 (own sync servers and connection codes), 0035 (sync released for own
servers) and 0039 (the server's usage on demand, notices once per device). Design:
`docs/specs/2026-12-11-cloud-flows-part-1-design.md` (its "As built" section lists the differences
decided during the build); plan: `docs/plans/2026-12-11-cloud-flows-part-1-plan.md`.
Implementation: `services/sync/hosted.rs`, `services/sync/access_notice.rs`,
`services/sync/server.rs` (`check_server`), `services/sync/feature.rs`, `commands/sync_hosted.rs`;
on the screens `utils/hosted-access.ts`, `hooks/use-hosted-access.ts`, `hooks/use-access-text.ts`,
`hooks/use-access-notices.ts`, `components/settings/sync/` (`HostedAccessRow`,
`HostedAccessNotice`, `RedeemVoucherDialog`) and the phone's `mobile/components/sync/`.

## Context

Moony cloud is a sync server the project runs. It speaks the sync protocol like an own server and
adds accounts that the operator gives away, vouchers, an access state per account and deleting
one's own account. Payments do not exist yet, and this decision builds none. A store rejects an
app that shows a choice that cannot be used, and the phone apps may not sell or point at buying.

Rejected: storing the kind of server in a new column (a migration for what the stored address
already says, and `docs/DEPRECATED.md` retires recognising a server by its answers at run time);
reading the access in every sync round (ADR 0039's reasoning: a request per round on every device
for one row); deriving "access ended" only from a write's `402` (a device with nothing to send only
reads, which stays allowed, and would never know).

## Decision

1. **Moony cloud is its address.** `relay::http::is_hosted_address` (the constant
   `DEFAULT_RELAY_URL`, or `MOONY_HOSTED_URL` in a debug build) decides it everywhere
   (`SyncStatus.ownServer`). When a connection code is entered, the server's `mode` must agree:
   `cloud` only at that address, `self_hosted` only elsewhere (`server::check_server`; the answer
   carries `hosted`). The constant is a placeholder until the production address is final.
   `is_default_relay` stays only where a Recovery Kit or a pairing code leaves the default address
   out; it is not a test of "is this Moony cloud".
2. **One flag for the sign-up.** `feature::HOSTED_RELEASED` (off) gates the Moony cloud card in the
   desktop setup and the voucher commands (`sync_redeem_voucher`, and `sync_hosted_setup` with a
   voucher); `sync_hosted_offered` is not gated, it answers whether the flag is on; a debug build has it on unless `MOONY_DEV_HOSTED=0`. A
   Moony cloud connection code, the access row, the notices and deleting the account are not
   gated, because they exist only once the service runs.
3. **The access is asked on demand** (`sync_hosted_access`): the `billing` of
   `GET /v1/accounts/me`, read loosely (any source but "none" and "gift" is paid; an unknown state
   makes the answer unreadable, never an error; the plan travels as a known value and as its id,
   `planId`, so an unknown plan shows its id). The command makes no network call for a profile on
   an own server. The end of access and the day the server deletes its copy are shown as UTC
   calendar days.
4. **"Access ended" is the engine's word or the vault's end:** a write met `402`, or the vault's
   end that the last round read is past (an end of 0 or less is "no end"). The sync state
   `accessEnded` ranks after out-of-reach, data deleted, the rejoin problems, a newer schema and a
   broken capture, and before the ordinary states. One notification when it ends and one when a
   round succeeds after it with a known end ahead, once per episode and device (Local `app_config`
   key `sync.access_ended_since`, decided from the mark and the status alone, so a restart cannot
   fake an edge). The caller asks regardless of notification permission and only skips showing.
5. **The account outlives turning sync off.** Its number is kept in the Local `app_config` key
   `sync.hosted_account` (never synced; not in the JSON export; it is inside the encrypted profile backup and the sync backups, like the sync account itself); a later setup offers to continue with it.
   An account refused for having no write access is kept too, so a voucher can be redeemed on it
   later. Deleting the account (`DELETE /v1/accounts/me` with the profile's current token, after
   the password) forgets it; so does moving the profile to an own server.
6. **Vouchers only on the desktop.** A new account is created only with a voucher and stored before
   the voucher is tried, so a mistyped code reuses it. The phone never offers a voucher: a Vitest
   gate (`src/mobile/no-voucher.test.ts`) fails if code under `src/mobile` redeems one, renders a
   voucher key or the storage card's action line. The phone shows the access, accepts a Moony
   cloud code, continues with a kept account and can delete the account (the App Store requires
   in-app account deletion).
7. **Each fact once on a screen.** While an "ends soon" or "ended" notice shows, the access row
   keeps the plan and the state and drops the date the notice states; the rule lives in
   `useAccessText`, used by both shells.
8. **Deleting is one flow.** It reuses the password dialog and the engine's exclusive lock, changes
   nothing locally on any refusal, and removes the sync state and keys of the profile (local
   finance data and attachments stay). A server that does not let people delete their own account,
   or another profile on the same account, is refused with a message that also reads right for an
   own server.

## Consequences

- No migration. A profile on Moony cloud is recognised by every build that knows the address.
- The production address must be final before the first Moony cloud connection code is handed out,
  not only before the flag: every build from this branch accepts a code (a code at another host is
  refused by `check_server`), and a Recovery Kit made on Moony cloud does not carry the address.
- A device that neither writes nor reads the vault in a round learns of an ended access at its next
  round that reads the vault's info.
- Six sync commands were added; the flag test counts 55 and the demo-gated set 15
  (`docs/playbooks/add-tauri-command.md`).
- The checkout and account-creation commands of the old cloud design (`sync_start_checkout`,
  `sync_create_account`, their wrappers and mutations) stay registered but unused; the renew
  dialog that called checkout is gone, and so are the setup's account and pay steps
  (`docs/DEPRECATED.md`). The locale keys only they used are left for a clean-up.
- The kept account is a convenience on one device: it is not synced, and a device that never had
  the account must be given its number (a connection code) again.
- Releasing the sign-up is a switch plus checks (`docs/playbooks/release.md`,
  `docs/playbooks/release-ios.md`), not a build change.
- A hosted account holds one profile: a device that turned sync off comes back by joining that
  profile, not by a first-device setup (`hosted_setup` refuses a known account that has its profile
  with `validation.syncHostedProfileExists`; both shells then offer the join).
