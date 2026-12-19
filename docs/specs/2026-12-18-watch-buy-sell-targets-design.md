# Watchlist: buy and sell target on one stock — design

Date: 2026-12-18 · Status: approved by the owner on 2026-12-18 (meaning, sync approach, table
variant, colours and validation chosen in the brainstorming session; prototype
`docs/prototypes/2026-12-18-buy-sell-targets.html`; implementation delegated).

## 1. Context

A watched stock has one target with a direction (`below` = waiting for a dip to buy, `above` =
waiting for a rise to sell, spec 2026-10-05-milestones-design). The owner wants both at once on one
stock: the price to buy at and the price to sell at.

### Owner decisions (2026-12-18)

- **Meaning:** two fixed targets. The **buy target** waits for the price to fall to it (reached at
  `price <= buy`), the **sell target** for it to rise to it (reached at `price >= sell`). The
  direction choice leaves the dialog: the kind of target is the direction.
- **Sync:** additive. Devices on an older version (iPhone 1.4.1 from the App Store) keep syncing and
  see and edit one of the two targets. No barrier.
- **Overview table:** variant A, both targets in the "Cíle" cell, one line each, with the distance
  from the price; a missing one is offered on row hover ("+ prodejní cíl").
- **Colours:** both marks neutral ink; the arrow (↓ buy, ↑ sell) and the word tell them apart. Green
  stays for "reached" and positive change only.
- **Validation:** a buy target at or above the sell target cannot be saved (UI, service, MCP).

## 2. Storage (migration `043_watch_second_target`, additive)

`watched_stocks` keeps `target_price`, `entry_target_price` and `target_direction` as the **primary**
target and gains:

| Column | Meaning |
|---|---|
| `entry_second_target_price` | The sell target as entered, set only while the primary is a buy target (`target_direction = 'below'`). NULL otherwise. Synced. |
| `second_target_price` | Its current-unit value, derived from the entry value by the split reconcile like `target_price`. Recomputed on every device, not synced. |

**Canonical write** (every write from this version):

| Buy | Sell | primary (`target_price`, `target_direction`) | second |
|---|---|---|---|
| set | set | buy, `below` | sell |
| set | — | buy, `below` | NULL |
| — | set | sell, `above` | NULL |
| — | — | NULL, NULL | NULL |

Both values are entered together, so they share `entry_basis` and `entry_at`.

**Reading** (`resolve_targets`, one pure function the list, detail, milestones and MCP use):

- buy = primary when `target_direction = 'below'`;
- sell = primary when the direction is `above` or NULL (NULL with a price keeps the meaning of the
  earliest versions); otherwise sell = second;
- a primary `above` with a second present: the second is ignored. Only an older device can leave
  this state (it rewrote the buy target it saw into a sell target); its edit wins, and the next save
  writes the canonical form;
- a primary NULL with a second present: sell = second (an older device cleared the buy target it
  saw; the sell target it never saw stays).

**Sync registry:** `entry_second_target_price` joins the `watched_stocks` column group (with
`entry_target_price`, `target_direction`, `entry_basis`, `entry_at`), so a newer write takes both
targets whole; `second_target_price` joins `recomputed`. An older device's group write carries no
`entry_second_target_price`, and the merge keeps the local value (absent members are not written),
which is the "sell target it never saw stays" above. Known limit: if a split was applied between the
sell target's entry and an older device's later edit of the buy target, the kept sell entry value is
read against the newer `entry_basis`; this needs an older device, a split and an edit in that order,
and the next save from this version rewrites both.

**Splits:** `SPLIT_SCALED` lists both value columns of `watched_stocks`; the side-table derivation
handles any number of columns per table.

## 3. API

- `WatchedStock`, `WatchedStockRow`, `StockMonitorDetail`: `buyTargetPrice` and `sellTargetPrice`
  (TEXT money, current units) replace `targetPrice` and `targetDirection`.
- Command `set_watched_targets(ticker, buyTargetPrice, sellTargetPrice)` replaces
  `set_watched_target_price`; both values are written (NULL clears). Errors:
  `validation.targetPricePositive`, `validation.buyTargetNotBelowSell`.
- MCP `watchlist_set_targets` replaces `watchlist_set_target_price`: `buyTargetPrice` and
  `sellTargetPrice`, each omitted = keep, `null` = clear, a decimal string = set; the result must
  still have buy below sell. `watchlist_list`, `watchlist_follow` and the notes tools return
  `buyTargetPrice` and `sellTargetPrice`.

## 4. Milestones

One `watch_target` milestone per reached target, keyed `watch_target:<ticker>:<target>:<direction>`
as before (`below` for buy, `above` for sell), so a "done" or "snoozed" state stored for an existing
target carries over.

## 5. UI

Desktop overview: stat "U cílové ceny" counts targets (`reached of all`), its note names the reached
ones or the closest pending one; the 52-week range bar carries one neutral tick per target; the
"Cíle" cell shows one line per target (`↓ Nákup 170,00 USD −6,8 %` / `↑ Prodej …`), a reached one as
a green badge; sorting by the cell uses the closest target. Dialog "Cílové ceny": two fields with
the native currency, a live explanation each, "Vymazat" per field, "Smazat oba cíle", save blocked
while buy ≥ sell. Detail: the target stat shows both targets. iPhone: the watched row shows one badge
per target (`↓ 170`, `↑ 230`, `↓ dosažen`), the target sheet has the same two fields, the watch
detail shows both.

As built (2026-12-18): the stat "U cílové ceny" keeps its shape (value = the stock with a reached
target, else the one closest to a target; the note names the target's kind, "dosažené další: N" for
further reached ones, and the closest pending one). The desktop detail chart draws a dashed neutral
line per target (`MoonyLineChart.references`, the buy label below its line); the phone's hero has
one dashed line, so it draws the closest target and its legend names which one. The detail stats
show the closest target as the value and the other one in the note.

## 6. Testing

Rust: `resolve_targets` table (all states incl. the two older-device states), the service write
(canonical form, validation), the migration on an old row, split apply/revert scaling both targets,
milestones for two reached targets, MCP keep/clear semantics, sync registry. TypeScript: pure helpers
(`targetReached` per kind, the closest target), dialog validation. Manual: the running app on the
demo profile, desktop and the mobile layout.
