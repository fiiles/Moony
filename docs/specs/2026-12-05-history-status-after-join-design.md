# History after a join, and a visible history status

Date: 2026-12-05. Status: approved by the owner in chat ("všechny 3").

## Problem

Filip joined his iPhone to sync. Its net worth history for 4. 12. read stocks 10 221 996 Kč and
crypto 627 418 Kč, the Mac 10 623 402 Kč and 463 541 Kč. Today's prices matched. After a lock and
unlock of the phone the history matched the Mac.

The history tables are Seed data (device sync spec D5, ADR 0024): a joining device gets the
vault's newest snapshot, which only a device that saw 2,000 envelopes or 8 MiB since the last one
uploads, so its history can be weeks old. A replace forgets the settled-through mark
(ADR 0033), "so the next start settles again", and `repair::full` queues no history work ("a
restored snapshot brings its own"). The start's settle runs after an unlock only
(`SyncProvider`). A join happens after the unlock, so nothing re-derived the copied history until
the next unlock, and each ticker's last copied row carried forward to 4. 12.

Nothing told Filip that the history was a copy waiting for its settle. The desktop names a
running rebuild in Stav dat ("Přepočítávám historii…"), the phone names nothing, and the rebuild a
sync merge queues (`mcp_refresh` worker) sends no status at all.

## Decisions

- **D1. A replace starts the start's work at once.** The four commands that replace the profile
  from a snapshot (`sync_pairing_join`, `sync_join_with_recovery_kit`, `sync_repair_device`,
  `sync_resync_device`) emit `sync-profile-replaced` when they succeed. `SyncProvider` listens and
  runs what an unlock runs: refresh the stale prices, then `start_snapshot_backfill`, which with
  the mark forgotten settles the whole history. One path for both apps; the plan and its marks
  stay where they are.
- **D2. One history status, read from the backend.** `get_history_status` returns
  `{ running, unsettled }`:
  - `running`: the rebuild queue has work or a worker (`HistoryRecalc::is_busy`), or the durable
    refresh worker is draining (`mcp_refresh::is_active`), which is the one a sync merge or an
    MCP write starts.
  - `unsettled`: this device has no settled-through mark and holds a stock or crypto
    transaction (`history_plan::is_unsettled`). That is a profile whose ticker history was never
    settled here: right after a replace, or after a settle that could not reach the provider. A
    mark that is only older than yesterday (an app left open over midnight) is not unsettled: one
    day at a mid-session price is what ADR 0033 accepts.
  - `history-status-changed` fires when either worker starts or goes idle; the frontend also
    refetches on the existing `history-recalculation` and `recalculation-complete` events.
- **D3. Desktop, Stav dat.** `recalculating` comes from `running` (it now covers merges too). A
  new neutral label `historyUnsettled` ("Historie čeká na přepočet") comes after
  `recalculating` in the precedence; the popover's price section explains it in a sentence.
- **D4. Phone.** Under the chart of Přehled's hero and of every class hero (Akcie, Krypto, Ostatní
  majetek) one note line: while `running`, a small turning icon and "Přepočítávám historii…";
  while `unsettled`, "Historie zatím není přepočítaná, minulé dny se můžou lišit." Nothing
  otherwise. The turning icon is the inline-progress precedent of the import stages
  (`StageBodies`), not a page spinner.
- **D5. Strings** land in all ten locales.

## Not changed

History stays derived per device (D5 of the sync spec); finished days are not synced. A fresher
snapshot at pairing time was discussed with the owner as a possible later step, not built here.

## Plan

1. `history_plan::is_unsettled` with tests; `HistoryRecalc::is_busy` with a test; `Notice::Started`
   / `Notice::Idle` from the worker; `mcp_refresh::is_active` and its events.
2. `HistoryStatus` model, `get_history_status` command, bindings, schema, `tauri-api` wrapper.
3. `sync-profile-replaced` from the four replace commands; `SyncProvider` runs the startup work
   on it.
4. `useHistoryStatus` hook; Stav dat label and popover line; `dataStatus` test.
5. Phone note in `Hero` children on Přehled and `ClassHero`.
6. Strings in ten locales; design system row; changelog.
7. Gates; live check on the demo profile (desktop) and the phone simulator where practical.
