# Moony cloud in the app, part 1 — design

Date: 2026-12-11. Status: **draft for the owner's ruling** (the open questions were at the end of
the plan, deleted when the work merged; it stays readable in git history).

Moony cloud is a sync server that the project runs and that hands out accounts. Part 1 is what
lets the owner and friends use it before anything can be bought: accounts the operator gives away
as connection codes, and vouchers. Decisions the owner made are marked **(owner)**.

## 1. What part 1 covers

- **A. A connection code of Moony cloud is accepted** on the desktop and on the phone, where today
  only an own server passes. The server is recognised by its answer (`mode: "cloud"`) and only at
  the Moony cloud address; the stored address is what the app remembers it by.
- **B. The access row and its notices** wherever sync status is shown (desktop Settings →
  Synchronizace, the top bar where it speaks about sync, the phone's sync settings): the plan,
  the state, the end, and the date the server copy is deleted. Notices: access ends soon, access
  ended (the server copy stays readable until the deletion date), the server copy deleted. One
  system notification when access ends and one when sync runs again, once per episode and
  device.
- **C. Redeeming a voucher on the desktop**: on an existing Moony cloud account it extends it; in
  setup it is a way in for a person without an account (the app creates the account, redeems,
  and goes on to the unchanged Recovery Kit and device steps). **The phone never offers a
  voucher field (owner)**; it shows the state only.
- **D. Leaving.** Turning sync off on a device keeps the Moony cloud account, so turning it on
  again finds it. "Delete my data in Moony cloud" (device password) deletes the account and the
  server copy for every device. Moving to an own server stays today's change of address.
- **E. The storage card**: for a Moony cloud account at or near its limit, the desktop says what
  can be done in part 1 (free space, or redeem a voucher for a larger plan). The phone offers
  nothing that buys.
- **F.** Ten languages, an ADR, the privacy text for Moony cloud, CHANGELOG.

Not in part 1: plan screens, buying, managing a subscription, changing a plan, the
website, purchases inside the phone apps. The routes for those exist on the server but answer
`503` today and the app does not call them.

## 2. One switch for release

A store rejects an app that shows a choice that cannot be used, so the Moony cloud choice in
setup and every voucher field sit behind one flag in `services/sync/feature.rs`, off in release
builds until the owner switches it, on in debug builds unless `MOONY_DEV_HOSTED=0`. Accepting a
Moony cloud connection code (A) is not behind it: such a code exists only once the service runs.
B, D and E appear only for a profile whose sync server is Moony cloud.

The Moony cloud address is one constant with a debug-only override (`MOONY_HOSTED_URL`). The
production address is not final yet (see the plan's open questions); it must be final before
the flag goes on, because a Recovery Kit made on Moony cloud does not carry the address.

## 3. The wire contract of part 1

Moony cloud speaks the sync protocol 3 like an own sync server; everything below is what part 1
adds. Times are unix seconds, sizes bytes, every error is `{"error":"<code>"}`. Fields and
features the app does not know are ignored.

- **`GET /v1/server`** answers `"mode":"cloud"`; its `features` include `"usage"`, `"billing"` and
  `"vouchers"` (and `"self-delete"` when deleting one's own account is allowed).
- **`POST /v1/accounts`** (no headers) → `201 {"account":"<16 digits>"}`; `429 rate_limited`;
  `503 unavailable`. A new account has **no access**: the server refuses to create a profile on it
  until a voucher (or the operator) gives it access.
- **`GET /v1/accounts/me`** (header `Moony-Account`) → `paidUntil`, `active`, `vaults`, `usage` as
  on an own server 1.1, plus `billing`:
  `{"source","plan","interval","state","renewsAt","endsAt","retryUntil","deletesAt"}`.
  Part 1 reads `source` (`"none"`, `"gift"`; any other value is a paid source), `plan`
  (`"basic"`, `"plus"`; another value is shown without a name), `state` (`"none"`, `"ended"`; the
  four other documented states all mean access runs), `endsAt` (the end of access, `null` = no
  end) and `deletesAt` (set once access ended: the day the server deletes the copy). It ignores
  the rest. The size of the plan is `usage.quotaBytes`.
- **`POST /v1/accounts/me/redeem`** (header `Moony-Account`, body `{"code":"…"}`) → `200` with the
  same body as `GET /v1/accounts/me`. Errors: `404 voucher_not_found` (no such code; a malformed
  one too), `410 voucher_spent` (used up, cancelled or past its last day), `409
  already_subscribed` (the account has a paid subscription), `404 account_not_found`, `429
  rate_limited` (a limit per client). The server reads the code without regard to case,
  spaces or dashes (codes look like `MOONY-XXXX-XXXX`); redeeming the same code on the same
  account again is a success that changes nothing. A voucher on an account whose access runs
  extends it from its current end (and keeps the larger plan).
- **`DELETE /v1/accounts/me`** (header `Moony-Account`, `Authorization: Bearer <the profile's
  current token>`) → `204`: the account, its profile and its files are deleted. `401
  unauthorized` (no valid current token), `403 managed_by_operator` (the server does not let
  people delete their own account), `409 other_profiles_exist`, `404 account_not_found`.
- **After access ends** the profile's routes refuse writes with `402 payment_required` and keep
  reads for **90 days**; then the server deletes the profile (`404 vault_not_found`) and the
  account.
- **One profile per account (owner).** A second profile on the same account is refused
  (`403 vault_limit_reached`).

## 4. How the app reads it

- **Which server a profile uses** is decided by its stored address, as today: an address equal to
  the Moony cloud address is Moony cloud, any other is an own server (`SyncStatus.ownServer`).
  When a connection code is entered, the server's `mode` must agree with that rule, or the code is
  refused.
- **Access is asked on demand**, like the storage card's usage (ADR 0039): when the sync screen,
  the phone's sync settings or setup show it, a minute old is fresh. The sync rounds do not read
  `GET /v1/accounts/me`.
- **"Access ended" comes from the sync rounds**, not from the on-demand answer, so it works
  without the screen open: a write that met `402` (the engine's `SyncProblem::Lapsed` pause), or
  the profile's end as the last round read it (`GET /v1/vaults/:id` → `paidUntil`) being past. The
  second half is needed because a device with nothing to send only reads, which stays allowed, and
  never meets the `402`. "Runs again" is a round that succeeded after the mark was set, with a
  known end ahead.
- **"Ends soon"** is shown from 14 days before `endsAt`; **the deletion date** is `deletesAt`, or
  `endsAt` + 90 days before access has ended.
- **A deleted server copy** reads as the existing "vault gone" pause, worded for Moony cloud.
- **The kept account.** Turning sync off stores the account number in a Local `app_config` key; a
  later setup offers to continue with it. Deleting the account forgets it. No migration.

## 5. What a person sees (part 1)

- **Desktop setup, server step (flag on):** two cards. Moony cloud: a voucher field ("Mám
  poukaz"), or the connection-code field behind "Mám připojovací kód"; a kept or half-set-up
  account is offered as "continue". Own server: unchanged. With the flag off the Moony cloud card
  stays the disabled "coming soon" card of today, and a Moony cloud code still works in the code
  field.
- **Phone setup:** unchanged screens; a Moony cloud code is accepted in the same field and named
  as Moony cloud once checked. No voucher field, no mention of where a code comes from.
- **Sync screen:** one row "Moony cloud" with plan and size, and one line: given until a date,
  without an end, ended on a date with the deletion date, or no access yet. Desktop action:
  "Uplatnit poukaz…" (flag). Notices as in §1 B, with "Uplatnit poukaz…", "Přejít na vlastní
  server…" and "Vypnout synchronizaci" on the desktop when access ended.
- **Vypnutí a smazání:** "turn off here" says the account stays; the delete row becomes "Smazat
  data v Moony cloudu" and deletes the account (password).
- **Storage card (desktop):** under the server block, near or at the limit, one line and
  "Uplatnit poukaz…" (flag).

## As built

What was decided during the build and differs from, or adds to, the text above. ADR 0040 is the
record that stands; where this document and the code disagree, the code wins.

- **Days are UTC days.** The end of access and the day the server deletes its copy are shown as the
  UTC calendar day, formatted in the person's language, because the server ends access at the end
  of a UTC day (ruling H1).
- **Plan labels and `planId`.** The two known plans read "Basic" / "Plus" (cs "Základní" /
  "Pokročilý"), translated in the other languages; the plan id also travels through the wire types
  as text (`planId`), so a plan the app does not know is shown by its id (rulings H3, H7).
- **More commands.** The sync command scan went from 49 to 55 commands and the demo-gated set from
  13 to 15; six commands were added (`sync_hosted_offered`, `sync_hosted_access`,
  `sync_hosted_setup`, `sync_redeem_voucher`, `sync_delete_hosted_account`, `sync_access_notice`)
  and `sync_allow_local_network` joined the demo-gated set that the base had missed (ruling H8).
- **One test of "is this Moony cloud".** Every caller that decided it moved to `is_hosted_address`
  where its file was touched; the pairing and Recovery Kit code that only decides whether an
  address is left out of a code still uses `is_default_relay` (ruling H9).
- **Precedence of the ended access.** In the sync state the ended access comes after "out of
  reach", "data deleted", the rejoin problems, a newer schema and a broken capture, and before the
  ordinary states, so it never hides that the data were deleted (ruling H10).
- **Each fact once.** While an "ends soon" or "ended" notice shows, the access row keeps the plan
  and the state and drops the date the notice already states; the rule lives in one hook
  (`useAccessText`) used by both shells (ruling H11).
- **The kept account is forgotten** when the person moves the profile to an own server.
- **The ended notice offers redeem and turning sync off, nothing else.** Moving to an own server is
  turn sync off, then set up with the own server's code (which forgets the kept account); the
  change of address only moves a vault that already exists at the new address, so it is offered for
  an own server only.
- **Guards against double requests.** The setup submits one request at a time (the button and the
  Enter key use one pure check), focus follows the swap between the voucher and the code field, a
  stale error is cleared, and the step waits for the read of the kept account.
- **Validation before any network call.** The command validates and trims a voucher before it
  talks to the server; the setup and the keeping of an account re-check inside their database
  step that sync is still off.
- **Old pieces left in place.** The checkout and account-creation commands stay registered but
  unused; the renew dialog is gone; the locale keys that only they used were left for a later
  clean-up.
- **One profile per hosted account.** A Moony cloud account holds one synced profile; a device that
  turned sync off comes back by joining it (Recovery Kit or a code from another device), not by a
  first-device setup, which the server refuses (`validation.syncHostedProfileExists`).
