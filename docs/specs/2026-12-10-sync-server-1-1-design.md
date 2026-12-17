# Sync server 1.1: usage, limits per person, retention, operator interface

Date: 2026-12-10. Status: **approved for planning** (owner, 2026-12-10). Nothing is built.

The sync server (`fiiles/moony-sync`, protocol 3) gains a few general abilities. They are useful on
a home server, and they are everything a companion service needs to manage people on a server
without the server knowing why. The server's principles do not change; in particular it still
makes no outbound connections.

## 1. What is missing today

- A device cannot read how much its profile stores on the server or what the limit is. The app
  therefore cannot show storage or warn before the server refuses an upload.
- Limits are the same for everyone: 10 GiB of attachments per profile (one server-wide setting)
  and five profiles per person. An admin cannot give one person less or more.
- A person's access has no end date; the admin blocks by hand.
- Nothing is ever deleted because of age. A blocked person's data stay until the admin deletes
  the person.
- People are created only in the admin UI by a logged-in admin. A script cannot do it.
- `/health` always answers `{"ok":true}`, also when the database or the disk is in trouble.

## 2. Abilities

1. **Usage for devices.** The server announces the feature `usage` in `GET /v1/server`.
   `GET /v1/accounts/me` gains:

   ```json
   "usage": { "usedBytes": 0, "attachmentBytes": 0, "dataBytes": 0, "quotaBytes": null }
   ```

   `usedBytes = attachmentBytes + dataBytes`, summed over the person's profiles. `dataBytes` is the
   charge of the stored changes plus the newest snapshot of each profile. `quotaBytes` is the
   person's limit when one is set, else `null`.

   `GET /v1/vaults/:id` gains `"attachmentBytes"` and `"attachmentQuotaBytes"` (the server's limit
   per profile; `null` for a person with a limit of their own). Sizes are bytes.

2. **Access per person**, set by the admin or through the operator interface:
   - `validUntil` (a time or none). `people.paidUntil()` answers it for an active person; none
     means no end, as today. A blocked person keeps today's rule.
   - `quotaBytes` (a size or none): a limit on everything the person stores, checked when an
     attachment is uploaded (`413 quota_exceeded`). None keeps today's limit per profile. Changes
     and snapshots keep their own limits and are not refused by this one.
   - `maxProfiles` (a number or none): none keeps 5. Past it: `403 vault_limit_reached`.

3. **Keeping data after access ends**, one server setting `retentionDays`. None (the default) is
   today's behaviour: data are kept, reads are allowed for 30 days. With a number N: reads stay
   allowed N days after the end, and the daily pass then deletes the person's profiles, their files
   and the person.

4. **People may delete their own account**, a server setting, off by default (then
   `403 managed_by_operator` as today). When on, `DELETE /v1/accounts/me` with
   `Authorization: Bearer <current token>` of the person's profile deletes the person
   (`401 unauthorized` without a valid token; `409 other_profiles_exist` when the person has more
   than one profile). The account number alone is never enough to delete. While the setting is on,
   the server lists the feature `self-delete`.

5. **Operator interface** for scripts and companion services. Off unless `OPERATOR_TOKEN` (32 or
   more characters) is set; `Authorization: Bearer`, compared in constant time, never logged;
   under `/operator/v1`; the README says to keep it off the public proxy.
   - `POST /operator/v1/people` `{"name"}` → `201 {"id","account","connectionCode"}`
   - `GET /operator/v1/people/by-account` with the header `Moony-Account` (the account number is a
     credential and stays out of the address) →
     `{"id","name","state","access":{"validUntil","quotaBytes","maxProfiles"},"profiles","usage":{"usedBytes","attachmentBytes","dataBytes"},"lastActivity","createdAt"}`
   - `PUT /operator/v1/people/:id/access` `{"validUntil","quotaBytes","maxProfiles"}` (each a value
     or `null`) → the same view
   - `DELETE /operator/v1/people/:id` → `204`
   - `GET /operator/v1/stats` →
     `{"people","profiles","bytesUsed","bytesFree","lastActivity","version"}`

6. **Admin UI.** A person's page gains "valid until", "storage limit" and "profiles"; Settings
   gains the settings of points 3 and 4. Czech and English.

7. **Health.** `/health` checks that the database answers and that the free space is above the
   floor, and answers 503 when either fails.

## 3. Compatibility

The protocol number stays 3. Apps ignore features and fields they do not know. A server without any
of the new settings behaves exactly as 1.0.0. Existing tests pass unchanged, except the few
assertions that list the features or compare the whole answer of `GET /v1/accounts/me`.

## 4. Not in this version

A second admin, e-mail, WebSocket push, a built-in HTTPS listener, housekeeping off the main
thread, a separate listener for the admin.
