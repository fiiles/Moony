# 0038. Balance history from a statement's own balances

Date: 2026-12-06

## Status

Accepted. Builds on 0016 (balance records hold until the next one; history derives from dated
facts). Spec: `docs/specs/2026-12-06-first-impression-design.md` (C4); plan:
`docs/plans/2026-12-06-first-impression-c-statement-import.md`. Implementation:
`services/statement_balances.rs`, `csv_import::undo_import_batch`, the command
`record_statement_balances`.

## Context

A first-day profile ends with one dot on the Overview after a year of statements is imported. Many
CSVs state the bank's own balance after every line, and the import stores it per row. A balance
record is one per account and day (`source` `manual` or `statement`), and until now a new record
for a day replaced the old one whatever its source; undoing an import left its record behind with
the batch link cleared.

Rejected: balances computed from movements (a number the bank never stated, an anti-goal),
interpolation between records, using the opening and closing balances of CAMT.053, MT940, OFX and
QIF (not covered yet, see below), and a new per-day table (records already carry source and batch).

## Decision

1. **Only stated balances.** A record written from a statement comes from the balance the
   statement itself states on a row, one per day with rows: the balance after the day's last line
   in the statement's order (`statement_balances::newest_first`, the rule the import's closing
   balance uses), in the account's currency, `source = 'statement'`, `source_batch_id` = the
   batch. Nothing is computed from movements and nothing is interpolated. Days after the closing
   day or after today are never written. The history is written only when the stored lines' days
   run one way in that order (`days_in_order`: non-decreasing oldest-first, non-increasing
   newest-first); a file whose date column lists a day after a later one has no "day's last
   balance" (the bank's balance follows posting order), so none of its days is written and they
   count as `skippedUnproven`. The closing balance is not affected by this.
2. **Who wins.** A hand-entered record is never replaced, neither by the history nor by the
   closing balance. A record from an earlier statement for the same day is replaced when its
   amount differs; one that already holds the same amount (same currency, within 0.005) is left
   alone, keeps its tie to the earlier import and is not counted as written, so importing the
   same statement again ties nothing to the new import. Editing a record by hand makes it
   `manual`.
3. **The whole-day rule.** A day is written only when every transaction the account has on that
   day came from this import; a day shared with a hand-entered transaction or another import is
   left out.
4. **The chain check.** A day is written only when the next stored statement line satisfies
   `balance(next) = balance(day's closing line) + amount(next)` within 0.005, so a line that was
   skipped, errored or filtered out between the two cannot hide behind a stated balance. A day
   with no stored line after it proves nothing (duplicates, zero lines or a later-dated closing
   may follow it), so it is written from the history only when it is the closing balance's own
   day, where the closing writes it anyway. A skipped day leaves a gap rather than a
   point the check can disprove; the one residual case is named under "Known limits" (unstored
   lines summing to zero across a day boundary). The outcome counts the skipped days
   (`skippedUnproven`, the closing's own day excluded).
5. **Together with the closing balance.** The history can be written only together with the
   statement's closing balance (`InsertStatementBalances.closing`), so the account's current
   balance changes only through it. If a hand-entered record holds the closing day, the closing
   balance is not written (`closingKept`).
6. **Undo.** Undoing an import deletes the records it wrote that are still marked `statement`,
   including a day it had taken over from an earlier statement with another amount (the earlier
   value is not restored; import the earlier statement again to get it back). A record edited by
   hand survives. Undo never leaves an account that had records with none: when the import's
   records are all the account has, the newest of them stays, untied from the import, and the
   current balance stays at its value instead of falling to 0. The account is re-mirrored from
   the newest remaining record and the history is rebuilt from the earliest removed day.
7. **Rebuild.** Both commands queue the history rebuild from the first day written or removed
   (`history_plan::balance_record_job`, read as for a single record) and return without waiting.
8. **Not yet covered:** statements that state only an opening and a closing balance (CAMT.053,
   MT940, OFX, QIF), and statements imported before this feature (their rows carry no stored
   balances).

## Known limits

- The check passes by coincidence when unstored lines that sum to zero straddle a day boundary
  (for example -100 at the end of a day and +100 on the next, both unstored); that day is then
  written wrong by that amount. Closing this would need the import to record the unstored
  movements per day, which this decision does not do.
- A file whose days run newest-first while the lines within a day run oldest-first makes the
  "closing line" the day's earliest, and the check then passes only by the same zero-sum
  coincidence, stored lines included.
- An older statement imported after a newer one may replace the newer import's record for the
  older statement's last day with the older statement's closing balance (allowed by rule 2; wrong
  only if the older statement was exported mid-day).
- The closing balance of a file whose days are out of order is still its last line in posting
  order, dated by that line's date column, which need not be the day the bank stated it on.
- Correct days can be skipped before a fee line, a promoted pending line or a same-date
  duplicate that the import did not store. These are gaps, never wrong points.

## Consequences

- A year-long CSV with a balance column draws a year on the Overview. The account's history can
  hold hundreds of `statement` records; the screens mark only each import's newest one.
- Balance records are plain synced rows with natural ids, so two devices importing the same
  statement write the same ids. An undo on one device and a hand edit of the same record on
  another meet as a delete and an update under the sync engine's row rules.
- A day shared with another import or a hand-entered transaction keeps its earlier record, so a
  gap in the history can mean either a skipped day or a shared one.
- Re-importing an earlier statement is the way back after an undo took over its day.
