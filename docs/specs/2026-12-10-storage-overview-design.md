# Storage overview — design

Date: 2026-12-10. Status: **approved for planning** (owner, 2026-12-10). Built; see "As built" at the end.

A card in Settings shows how much space the profile takes on the device and, with sync on, how
much of the sync server's limit is used. The visual reference was a prototype kept outside the
repository (desktop card, the two dialogs, notifications). Its "quota exceeded" states describe the
whole sync pausing; the owner replaced that the same day with §3 below.

Decisions the owner made are marked **(owner)**.

## 1. What the card shows

- **On this device** **(owner)**: the database, each kind of attachment (real estate photos, real
  estate documents, insurance documents) and the backups Moony made itself, with one total and a
  bar split by kind. The line "… on disk" moves here from the "Data a zálohy" card.
- **Information only** **(owner)**: the card deletes nothing. "Co zabírá místo" lists the largest
  documents and photo groups, read-only, with "Otevřít" leading to the place where they can be
  deleted as usual. "Zálohy uložené v Moony" is the existing list of backups made before sync
  replaced data and before updates.
- **On the server**, with sync on: used bytes of the limit and the percentage. It counts
  attachments, the newest snapshot and the stored changes; backups never go to the server.
- It lives in Settings → Data a zálohy on the desktop and with the data and backup pages in the
  phone's settings.

## 2. Where the numbers come from

- Local sizes are measured by the app.
- Server numbers come from a sync server that announces the feature `usage` (sync server 1.1, see
  `2026-12-10-sync-server-1-1-design.md`):
  - `GET /v1/accounts/me` → `"usage": {"usedBytes","attachmentBytes","dataBytes","quotaBytes"}`;
    `quotaBytes` is the person's limit or `null`.
  - `GET /v1/vaults/:id` → `"attachmentBytes"`, `"attachmentQuotaBytes"` (the server's limit per
    profile, or `null`).
- The limit shown is `quotaBytes` when the server gives one (used = `usedBytes`), else
  `attachmentQuotaBytes` (used = `attachmentBytes`). An older server gives neither: the card shows
  the device part only.

## 3. Near the limit and at the limit

- **From 80 %**: a quiet notice in the card. No notification, no change elsewhere.
- **Full** **(owner, 2026-12-10)**: only new documents and photos wait on the device where they
  were added. Accounts, transactions and every other change keep syncing, including the deletion
  of an attachment. This is what the sync engine does already when the server refuses an
  attachment for lack of room.
  - The card: a red notice saying how many documents and photos wait, that everything else syncs,
    and how much to free.
  - Settings → Synchronizace: the state stays "Synchronizováno" with one line about the waiting
    attachments and a link to the card. The top bar says the same in a few words.
  - One system notification when attachments start waiting and one when they have all been sent.
    Once per episode and per device.
- The wording fits two kinds of server: one whose limit the person cannot change themself (an own
  server: "ask whoever runs it for more room") and one where the limit belongs to the person. The
  card leaves a named place for actions that a later piece of work may add next to "Co zabírá
  místo"; this piece renders nothing there.

## 4. Phone

The same numbers and states in the phone's layout. The phone offers the list of what takes space
and nothing else.

## 5. Out of scope

Deleting from the storage dialogs, changing how backups are made, anything on the sync server.

## As built

What differs from the design above, and why. The decisions are the plan's rulings.

- **Free disk space is not shown.** It cannot be read portably without a new crate or per-OS
  calls; one number did not justify either.
- **"Co zabírá místo" lists what this device holds.** The sizes are those of the blobs this device
  stores, not of everything the server has for the profile.
- **Other backups are listed read-only.** Copies made before an update and the folders a restore
  moved aside are listed and counted with Moony's own backups, without "save elsewhere" or
  "delete": deleting them would be new behaviour outside this piece of work.
- **The top bar says that attachments wait for room, without a count.** The count is on the sync
  screen's line and in the card.
- **The server's numbers are asked when the card is shown**, not on every sync round (a minute old
  is fresh, every five minutes while shown). The sync round never reads them. A server that does
  not report usage shows the device part only.
- **"Full" is the engine's word.** The red notice, the sync line, the top bar and the notifications
  follow documents and photos waiting for room, not the numbers, so an older server that refuses
  uploads is covered too. The state stays "synchronised".
- **When space comes back**, the copy follows ADR 0030: the daily pass of a caught-up device frees
  it, and only once a deleted blob is 7 days old on the server's clock.
- **On the phone, notices are asked for only while notifications are allowed.** Without permission
  the app does not spend the once-per-episode mark, so allowing notifications later still tells a
  running episode. On the desktop the plugin always reports "granted", so the desktop always asks
  (a desktop with the system's notifications off for Moony spends the mark silently).
  The mark is a Local `app_config` key per profile (ADR 0039).
- **The desktop gained the notification plugin** the phone already had. A notification showing on
  macOS is the expectation; it has not been verified live on Windows and Linux.
- **No notification switch** and no actions beside "Co zabírá místo": the card keeps a named place
  for them that renders nothing.
