# 0043. Device sync: what a person meets

Date: 2026-12-21

## Status

Accepted. Amends [ADR 0027](0027-device-sync-audit-fixes.md): the alternative it rejected by name,
"accepting a change as lost after a time without the person", is adopted for a held change, with
the conditions below. Builds on [ADR 0032](0032-device-sync-device-removal-and-the-recovery-kit.md)
(removal, the Recovery Kit) and [ADR 0042](0042-device-sync-finishing-an-unfinished-key-change.md)
(the takeover). Records the build of the design
`docs/specs/2026-11-21-sync-ux-simplify-design.md` ("the design"), which the owner approved on
2026-11-21 and, after seeing a prototype of it, asked to have built on 2026-12-21 as an exception to
the freeze on new features. Sync was released between the two dates
([ADR 0035](0035-device-sync-released-for-own-servers.md)); the design's §12 says what that changed.
Where the design differs from the code, the code and this ADR win; "Where the build departed from
the design" lists each difference. No change to the sync server, to pairing, to the snapshot format
or to anything devices send each other.

## Context

A review of the sync screens in plain words found that a person met 24 problem texts and several
questions nobody could answer from the screen. The design answers with four changes. Three of them
change only what is shown. One changes what the sync engine does: a change held because something
it needs never arrived was, until now, given up only when the person confirmed it with the password
after 14 days. The question on that dialog ("the change is lost if no device has it") could not be
answered by the person asked, so the answer was always "skip".

Words as in ADR 0027: a **hold** is an author's envelope this device keeps back because an earlier
envelope of that author is missing (`missing`), a row it refers to was brought by no envelope
(`parent`), or it is dated more than ten years ahead (`ahead`). A **skip** moves that author's head
past what is missing, records the miss (`sync.skipped_miss`), and lets the envelopes behind it
apply. A **clean snapshot** is one from a device that has the change; it fills the miss in
(`heal_missed`).

## Decision

### 1. A held change is skipped by the device itself

**The rule.** A sync round skips a hold once it is **due**: it has stood for 3 days
(`gaps::GAP_SKIP_AFTER_SECS`) **and** a pull found it standing on 3 distinct days of this device's
clock (`gaps::GAP_SKIP_AFTER_DAYS`; the record counts a day when its number is greater than the
last one counted). The skip itself is unchanged: the same head move, the same miss record, the same
mark in the header of every snapshot this device uploads, the same healing from a clean snapshot.
The dialogs, their buttons, the password for this, the command `sync_skip_missing_change` and the
refusal `validation.syncGapNotSkippableYet` are gone. Nothing new is stored in the database schema:
the hold's record (`app_config` `sync.held_gap.<device hex>`, Local) gains two JSON fields, and a
record without them reads as seen on one day.

**Why three days and three distinct days.** On an honest server a gap older than a day is
permanent: a change is not delivered days late, and the device that wrote it does not send it again.
Waiting longer loses nothing less. The days are counted, and not only compared with the clock,
because the wait must not be something a change of this device's clock brings forward: a clock set a
month ahead passes the first test at once and adds one day to the second. A clock set back counts
nothing. A device opened once a week skips at its third opening.

**When a round may skip (`engine::may_skip`).** Only when the hold is all the round found:

- the round ran to its end without an error, and its problem is exactly `gap` or `clockAhead`.
  Every stop of the pull (`invalidChain`, `undecryptable`, `newerSchema`, a key change that waits),
  every held device chain the pull met (`quarantined`) and a sync server that went back
  (`serverWentBack`) outrank those two, by the order ADR 0027 set (`PullReport::end`,
  `status::problem_of_pull`, `status::went_back`); a round that failed (the network, a refusal, a
  rate limit) returns before the skip;
- no device chain is held on this device at all (`sync_heads.quarantined`), also when the pull did
  not meet its envelopes. A server that stops serving a forked chain leaves the pull with the gap
  alone; the hold on the chain still stands in the database, and it blocks the skip;
- the server is not marked as gone back (asked again from the store, not only from the problem);
- the round is not the repair's drain (`RoundMode::Drain`), which only sends.

A round that owes the vault a snapshot (`FirstSnapshot`) may skip: while a hold stands no snapshot
is uploaded, so that round would otherwise wait for good.

A round that skipped reports the authors (`RoundReport::skipped`), and the loop runs the next round
at once; that round applies what was held.

**A change built on a skipped one.** A change newly held for a parent within 14 days after a skip
made on this device (`gaps::PARENT_INHERITS_SECS`) is due at once, as it was skippable at once
before: its parent may be a row the skipped change created, which is not coming. Not for a miss
that only came with a snapshot, not for a hold noted later, not for a missing change, and not when
this device's clock stands before the skip.

**What a person sees.** While a change is held: the state "waiting for another device", one sentence
that names the device (`status.wait.heldChanges`, or `status.wait.heldDate` for a wrong date, which
asks to check that device's clock), and nothing to press. After a skip, while the miss is not
filled in: one quiet line (`status.note.missed`), in the open for 30 days after the skip
(`SyncStatus::missed_changes`, `MISSED_LINE_SECS`). A skip leaves a visible trace for the first
time. When a clean snapshot fills the miss in, the line goes.

**Checked against ADR 0027 and the threat model.** The sync server sees ciphertext, cannot forge an
envelope and cannot read one; what it can do is withhold. Asked of this change:

- *Can a server force a skip earlier than the rule?* No. The three days and the three distinct
  days are this device's own; nothing the server sends moves either. The one way to be due at once
  is the parent rule above, which needs a skip this device already made after its own full wait.
- *Can a server use a skip to hide another problem?* The conditions of `may_skip` are there for
  this. A held device chain, a server that went back, an invalid or undecryptable op, a newer
  schema and a waiting key change all block the skip, and each is still shown as before. The second
  condition closes the case ADR 0027's order alone did not: a server that forks a chain and then
  stops serving it.
- *Can a skip carry a device past a key change or a removal?* A removal is a key change. The new
  key and its signed head reach a device through the key pickup and the look-ahead
  (`rekey/pickup.rs`, `rekey/head.rs`), which read positions from the server and do not depend on
  any author's chain being whole, and a pull that waits for a key change stops with a problem that
  blocks the skip. What a skipped change itself contained is unknown to the device that skips it,
  since it never arrived. If it carried rows of the device list, this device gets them from a
  clean snapshot, as after a confirmed skip before.
- *Does a skip change what another device holds?* No. Only this device goes on without the change;
  its snapshots say so in their header, so no device heals from them.

**What is given up.** Before, a server that withheld one change of device A made device B show
"waiting" for as long as it liked, and B went on without the change only when the person agreed.
Now B goes on by itself after three days and reads as synced, with the quiet line under it, until a
clean snapshot fills the miss in. The server chooses which snapshots it serves, so it can delay
that too. What the person loses is the refusal: the power to leave A's later changes unapplied
rather than apply them without the withheld one. They could not tell when to use it. A server that
withholds could already withhold everything; this gives it nothing to read or forge.

**Residual, accepted for a person's own server.** After B's first skip the parent rule lets a
withholding server have a change of one device given up at once, when it refers to a row whose
creating change (of another device) the server withholds, for 14 days after each skip. Before this
decision the same hold was skippable at once too, but only by the person. The loss is again a
change on device B alone, recorded as a miss and filled in from a clean snapshot. It is the price
of not making a person wait three days per layer for changes that are honestly not coming. To be
looked at again before a server run by anyone else is offered (`feature::HOSTED_RELEASED`), with
open item 1 of ADR 0042.

### 2. The removal dialog asks one question and names every device it touches

`RemovalPlanBody` (desktop) and `RemovalPlanBlock` (phone) render the plan the backend already
computed (`rotate::Plan`), in this order: the question about devices that would stay connected
without anyone having confirmed them here (pre-ticked, one line), every device that drops out by
name, the Recovery Kit line, and the explanation behind "Details". The confirm button counts what
it removes ("Remove 2 devices"). Two rules, both about the screen and neither about the check in
Rust, which is unchanged: a device that drops out is always named, never summed; and the dialog
never offers to keep a device the plan says cannot be kept.

### 3. The device list is the record

A device verified here outside a join, a removal this device picked up and a new Recovery Kit are
written to a Local store (`sync.list_news`, `services/sync/news.rs`) and shown on their rows of the
device list ("New", a former device under "Earlier devices") for 7 days after the row was first on
screen. The boxes that said the same things are gone. Four stay, where the person has to act and
nothing else would tell them: the Recovery Kit was used and no device joined, a device joined with
the Recovery Kit, changes arrived after a removal, and a removal or a new Kit that did not happen.
"Data are back" after a Kit join and the notice on a removed device are outside this change. The screen reports the rows it showed (`sync_list_shown`, device IDs and the Kit's row), so
news that arrived between the list's load and the report is not taken as read, and a former
device's row counts only while its group is open. The store is cleared with the other review keys
when sync is turned off and by a join's replace.

## Where the build departed from the design

1. **The skip's conditions are narrower** than the design's rule 2 ("not while a held device chain
   or a server that went back stands"): the round's problem must be exactly the hold, the round must
   have run to its end, no chain may be held on the device even when the pull did not meet it, and
   the repair's drain never skips. Reasons above.
2. **A record from before the day count** waits three distinct days from the day it is next seen,
   not two: it reads as seen on one day, and that day is the first sighting after the update.
3. **The parent rule also needs this device's clock not to stand before the skip** (the design keeps
   "today's bound"; today's code let a clock that went back inherit).
4. **The list is stamped by what was on screen**, not by "the list was opened" (decision 3).
5. **Plain new devices stay in `SyncStatus::new_devices`** until their row was shown, so the top
   bar's line still says a device was added; only the boxes are gone.
6. **The first device's date** on its row stays the day it joined, since its certificate was
   verified whenever this device joined.

## Consequences

- A hold no longer needs a person. A hold that a clean snapshot can fill in is filled in without
  anyone acting; one that no device has was lost before the skip.
- A device that only ever holds one author's envelopes behind a far-future one loses one change of
  that author per three days seen, as it lost one per confirmed skip before.
- Devices on 1.4.1 to 1.6.0 are not affected: the hold's record, the miss and the news store are
  Local; nothing sent to the server or to another device changed. A device downgraded to such a
  version reads the hold's record and ignores the two new fields.
- `validation.syncGapNotSkippableYet`, the `skipGap` texts and the skip buttons are removed from all
  ten languages.

## Checks owed on real devices

Not done by the build, which ran the unit and engine tests only:

- two real devices and a real server, one change withheld: the sentence in the open, the skip on
  the third day seen, the quiet line, and the line going after the other device uploads a snapshot;
- a phone opened once a week;
- the removal dialog and the device list on a phone at 360 dp in German and Polish;
- the translations other than Czech and English, read by a speaker.
