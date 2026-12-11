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
   restore moved aside). The total is the sum of the parts. Free disk space is not read.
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
   off forgets it silently. The shells ask for the edge and show the notification. On the phone they
   ask only while the system permission is granted, so a denied permission does not spend the mark;
   on the desktop the notification plugin always reports "granted", so the desktop always asks (a
   desktop where the system has Moony's notifications off spends the mark silently); the desktop gains the
   notification plugin the phone has.

## Consequences

- An older sync server shows the device part only; nothing else changes for it.
- The copy about space coming back follows ADR 0030: a deleted document frees server space at the
  next daily pass of a caught-up device, and only once its blob is 7 days old on the server's clock.
- Each device tells its person once per episode; a device whose uploads never waited says nothing.
- The phone shows a notification only while the app runs; an episode that starts while it is
  closed is told at the next run.
- A notification on Windows and Linux desktops has not been verified live.
