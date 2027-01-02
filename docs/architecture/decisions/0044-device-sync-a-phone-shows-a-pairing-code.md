# 0044. Device sync: a phone can show a pairing code

Date: 2027-01-01

## Status

Accepted. Amends [ADR 0026](0026-device-sync-pairing.md): its rule "the phone always scans" no
longer holds for a phone with sync on.

## Context

ADR 0026 had the desktop always show the pairing code and the phone always scan it; two phones were
to join with the Recovery Kit. Nothing in the app said so. A person with sync on a computer and an
iPhone chose "Add a device" on the iPhone and "Connect this device" on a new Android phone: both
opened the camera and neither had a code to show. The new phone's own hint sent the person to "Add a
device" on the other device, which is where the second camera was.

## Decision

"Add a device" on a phone asks what is being added, and the answer decides who shows the code:

- **Phone:** this phone shows the code (QR and text), the new phone scans or types it. It is the
  desktop's "Add a device": `sync_pairing_start` as the holder, then the six digits typed here.
- **Computer:** this phone scans the code the new computer shows, as before.

A phone that joins still only scans, types or pastes, or uses the Recovery Kit. So whoever adds a
phone shows the code, whatever device that is.

Nothing changed in the pairing protocol, the backend or the sync server: a role follows the
device's sync state, and the shower's side was never tied to a platform.

## Consequences

- A new phone on an older version can be added by an updated phone: it scans as it always did.
  Only the phone that shows the code needs the update.
- The pairing texts on one device name rows of another one. `src/i18n/sync-paths.test.ts` checks in
  every language that the rows they name exist under that name.
- Two computers still pair by a typed or pasted code (ADR 0032) or the Recovery Kit.
- A pairing ends when the phone that shows the code locks, as on every device.
