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
questions nobody could answer from the screen. The design answers with four changes. Two of them
change only what is shown (the removal dialog, the device list). The states and the repair change
what a command does and add two marks to the profile, both Local. One changes what the sync engine
does: a change held because something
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
because the wait must not be something one change of this device's clock brings forward: a clock
set a month ahead passes the first test at once and adds one day to the second. A clock set back
counts nothing. A device opened once a week skips at its third opening.

The day count is no proof that time passed. A hold seen on one day needs two jumps of the clock to
be due, and a hold already seen on two days needs one (the audit of 2026-12-21, A1). That is
accepted: nothing on the device tells a jump from days that passed (a clock that does not run while
the computer sleeps would stop counting the nights, which is how days pass for a laptop), it takes a
wrong clock and a missing change at once, and a sync server gains nothing by it that withholding
for three days does not give.

**A hold has one reason.** The record of an author's hold keeps its first time when a lower
envelope of that author is held for the same reason (the same one is still missing). A lower
envelope held for another reason (the missing one arrived and now waits for a parent, or is dated
too far ahead) starts a record of its own, as a first hold does: it waits its own three days and
does not take over the age of the hold it replaces (the audit of 2026-12-21, A2). The parent rule
after a skip made on this device applies to it as to any new record: not in the pull that first
noted it (below).

**When a round may skip (`engine::may_skip`).** Only when the hold is all the round found:

- the round did not fail, and its problem is exactly `gap` or `clockAhead`. A pull that ended at
  its page bound with the hold behind it counts (the audit of 2026-12-21, A3): the cursor stays
  before a hold, so each pull starts there again, and behind a tail longer than one pull the hold
  would otherwise never be let go. A server that pads the tail gains what withholding gives.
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
made on this device (`gaps::PARENT_INHERITS_SECS`) does not wait three days of its own, as it was
skippable at once before: its parent may be a row the skipped change created, which is not coming.
Not for a miss that only came with a snapshot, not for a hold noted later, not for a missing
change, and not when this device's clock stands before the skip.

It is due at its second sighting, never in the pull that first held it (`gaps::inherit`, the
re-read of 2026-12-21, F1). A pull handles each envelope once, in the server's order, and a round
with nothing to send pulls once. Had the hold been due when it was noted, the round that first met
a change would have given it up although its parent stood later in the same pull, and a hold that
replaced another would have been due at once too, which undid the fix of A2 for 14 days after
every skip. When a later pull meets the same envelope and it is still held, everything the server
had up to its head was handled before: the parent is not there. (Behind a tail longer than one
pull, "everything" is one pull's bound of it, as for any skip; see A3 in the audit below.) Of the two fixes the re-read
named, this is the narrower. The other, to ask before a skip whether the parent exists by now,
needs the held change's contents, which the device does not keep (the envelope stays on the
server; the hold's record has its sequence, hashes and position only), so it would mean a new
stored field or a fetch inside the skip. The price is one round: a change that is honestly not
coming is given up at the next round after the one that met it.

**What a person sees.** While a change is held: the state "waiting for another device", one sentence
that names the device (`status.wait.heldChanges`, or `status.wait.heldDate` for a wrong date, which
asks to check that device's clock), and nothing to press. After a skip, while the miss is not
filled in: one quiet line (`status.note.missed`), in the open for 30 days after the skip
(`SyncStatus::missed_changes`, `MISSED_LINE_SECS`). A skip leaves a visible trace for the first
time. When a clean snapshot fills the miss in, the line goes.

**Checked against ADR 0027 and the threat model.** The sync server sees ciphertext, cannot forge an
envelope and cannot read one; what it can do is withhold. Asked of this change:

- *Can a server force a skip earlier than the rule?* No. The three days and the three distinct
  days are this device's own; nothing the server sends moves either. The one way to be due sooner
  is the parent rule above, which needs a skip this device already made after its own full wait
  and a second pull that still finds the change held.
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
withholding server have a change of one device given up at the second pull that meets it, when it
refers to a row whose creating change (of another device) the server withholds, for 14 days after
each skip. Before this decision the same hold was skippable at once, but only by the person. The loss is again a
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
"Data are back" after a Kit join and the notice on a removed device are outside this change. The screen reports the rows it showed (`sync_list_shown`: the IDs of the rows shown as connected,
the IDs of the rows shown among the former devices, and the Kit's row), so
news that arrived between the list's load and the report is not taken as read, and a former
device's row counts only while its group is open. Past its cap of 64 entries the store lets the
shown entries go first, then unseen added devices, and an unseen removal or Kit last, since the
line about the key change waits for those (the re-read of 2026-12-21, F3). A former device the
person took off the list is back on it while it is news, so a removal by another device is read
on its row like any other, and can then be taken off again (the re-read, F2). A removal is read on
a former row only: when
another device's removal arrives after the list was loaded, the row was still shown as connected,
and its removal stays unseen until the row was shown among the former devices (the audit of
2026-12-21, B1). The store is cleared with the other review keys
when sync is turned off and by a join's replace.

### 4. Six states, and red only for what needs the person

One function, `syncState` (`src/utils/sync-state.ts`), turns a `SyncStatus` into the whole of what a
surface shows: which of six states, the label, the sentence in the open, at most one action, and
what stands behind "Podrobnosti". The desktop's status card and its panel, the top bar and the
phone's sync screen and Settings row all read it, so they cannot contradict each other. Every
`SyncProblem` maps to exactly one state (the `switch` ends in a `never` check, and a test walks all
of them against the English locale).

| State | Means | Tone | The one action |
| --- | --- | --- | --- |
| 1 in order | synced, a round running, the first copy going up, uploads | fresh or neutral | "Synchronizovat" |
| 2 waiting | Moony carries on by itself: the server out of reach for under 7 days, a held change, a key change another device or this one is finishing, the secure storage locked, an internal error under a day old | neutral | none, or "Zkusit znovu" where a new round can end the wait |
| 3 update | another device runs a newer Moony | red | the app's own update on the desktop, once the updater holds one; none on the phone, which the store updates |
| 4 connect again | this device cannot reconnect by itself (`keyNotGiven`, `keyChangeUnverified`, `unauthorized`) | red | "Připojit znovu" |
| 5 repair | change tracking broke; incoming changes cannot be read safely; an internal error a day old | red | "Opravit toto zařízení" |
| 6 server or account | out of reach for 7 days, no room, too large, the server went back, the server copy is gone, the account blocked or the access ended, a repair that did not help | red | "Zkusit znovu", or turning sync off, or none |

**The tone rule.** Red (`stale`) means the person has something to do, and only that. It replaces
the owner's ruling of 2026-11-17, which made the server out of reach a red problem from the first
failed round: such a wait now reads in the ordinary ink, with the sentence that sync resumes by
itself, and turns red on the seventh day (`SYNC_STALE_DAYS`, unchanged). The top bar counts a sync
state as a problem under the same rule (`utils/data-status.ts` reads the tone), so a held change or
a short outage no longer turns "Stav dat" red on every page.

**One form of waiting is red.** A key change another device has not finished for a day
(`SyncStatus::waiting_for_remover`, ADR 0042) keeps the panel that was built for it, with its texts
and, where the device can be removed from here, its button. It is the late form of state 2: the
wait can now be ended by the person.

**The exact text is kept, behind "Podrobnosti".** What the screen said in the open before
(`status.problem.<problem>`) is one click away, with the day a round goes on without a held change
(`details.heldUntil`) and, after a repair that did not help, the last resort. A state that is said
whole in the open has no "Podrobnosti". State 4 is the exception in what there was to keep: its
three problems read "This device needs to connect again" before, which is the state's own name, so
their Details say why in general (`problem.rejoin.why`) and who removed the device where that is
known; only the server's refusal (`unauthorized`) has a sentence of its own. A key change this
device could not verify (`keyChangeUnverified`) is not told apart from the other two on screen, as
it was not before.

**A running round does not hide a problem.** Before, any round in progress read "syncing", so a
state that needs the person flickered away for the length of each retry.

### 5. One repair, which asks before a change is left only in the backup

Two actions did the same thing in two steps: "repair" (send everything, then replace this device's
data with the synced ones) and "re-sync" (replace even though not everything could be sent),
the second offered only after the first refused. There is now one command, `sync_repair_device`
(`join::repair_device`), and one dialog:

1. Without consent it tries the full repair. If every change this device holds reached the server,
   it replaces and is done.
2. If some could not be sent, it replaces nothing and answers with what would stay only in the
   backup (`RepairStep::Unsent`, the same `ReplaceImpact` a join shows). The dialog asks one
   question with that number; "Opravit i tak" sends the consent back.
3. With consent it runs the former re-sync: one connection hold checks that nothing changed since
   the person agreed (`impact::check_consent`, `validation.syncReplaceImpactChanged` otherwise),
   writes the verified backup and replaces.

`sync_resync_device` is gone. The consent is the watermark it always was; the number in the
question (`ReplaceImpact::pending_changes`: outbox rows and the rows inside every unsent batch,
opened with this device's own keys) is for the person only and decides nothing. A repair with
nothing left to send replaces even where the drain did not end cleanly, since nothing can be lost.

*(Amended after the audit of 2026-12-22, below: that last sentence does not hold for a sync server
that went back. There the repair replaces nothing, with or without consent.)*

### 6. The status says when a problem began and whether a repair for it helped

Two Local marks in `app_config` (`services/sync/problem_marks.rs`), written at the end of every
round in the round's last database hold:

- `sync.problem_since`: the problem the last round ended with and when it first did. It makes an
  internal error wait a day before the repair is offered (`INTERNAL_WAITS_SECS`), instead of
  offering to replace the device's data for a fault that usually passes.
- `sync.repaired_for`: the problem a repair was made for, when the repair finished, and whether a
  later round met the same problem again. Remembered only for the three problems of incoming
  changes (`undecryptable`, `invalidChain`, `quarantined`). `SyncStatus::repair_did_not_help` moves
  the state from 5 to 6: the fault is in the synced data on the server, a second repair would do
  the same again, and the repair is not offered a second time.

Both are cleared when sync is turned off and by a join's replace (`state::REVIEW_KEYS`), and survive
a repair's own replace. Neither is sent anywhere or read by the sync engine: they change a label
and whether a button is offered. A mark that failed to write is logged and the round goes on.

**A held device chain is not ended by removing its device.** The design asked whether removing the
device whose chain forked lets the others go on (its Details would then have said so).
`engine/tests/quarantine_exit.rs` records what the code does: removing that device does not end
the hold on a device that already holds the chain; a repair ends it only from a snapshot made by a
device that never saw the fork, and only until the forked device writes on the other branch; and a
device that holds the chain uploads no snapshot, so once every device holds it a repair brings the
hold back at the next pull. That last case is what `repair_did_not_help` reports. Details therefore
name the last resort (turn sync off everywhere and on again from the device with the most complete
data), and the text that would have promised that a removal helps is not in the app.

## Where the build departed from the design

1. **The skip's conditions are narrower** than the design's rule 2 ("not while a held device chain
   or a server that went back stands"): the round's problem must be exactly the hold, the round must
   not have failed, no chain may be held on the device even when the pull did not meet it, and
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
7. **The repaired mark is forgotten only by a round that ends in order or with a held change.** The
   design said "by a round without that problem"; a round that failed on the network would then
   have cleared the mark and offered the repair again.
8. **The number in the repair's question** counts the rows inside unsent batches too, not only the
   outbox rows, so it matches what the person changed.
9. **Moony cloud's ended access** keeps its own state name and its notice (`HostedAccessNotice`)
   instead of a panel of state 6 with a renew button: nothing in a release build buys or renews
   (`feature::HOSTED_RELEASED` is false).
10. **Details for a held device chain do not list the devices**: the status carries only how many.
11. **A miss older than 30 days** leaves the open and stays behind "Podrobnosti" for as long as it
    stands.
12. **The top bar's popover keeps "Synchronizovat"** in a waiting state, as the plan says; the
    Settings card and the phone offer a round only where it can help.
13. **The reminder in Údržba (`sync_stalled`) follows the sync screen, further than the plan's
    task said.** The task (Plan 4, Task 4; not in the design, built on the owner's yes of
    2026-12-21) kept "everything else as today". Held to that, the reminder would still have parted
    from the screen in four places, so it reads the status the way `syncState` does instead (see
    "The reminder in Údržba" below):
    - *a round running over a problem* no longer hides it. The reminder used to go quiet for the
      length of every retry, as the label once read "syncing"; the screen now keeps the problem
      named, and so does the reminder.
    - *a stopped phase without a problem* no longer asks: the screen has nothing to name or to do
      there and reads it as waiting.
    - *Moony cloud's ended access* asks also when no write was refused (a device with nothing to
      send only reads), since every surface reads it red.
    - *the list of problems that wait* has six entries, not the plan's five: `missingParent`, which
      the engine no longer produces, reads as a held change on the screen and is listed with it.

    What the plan called "the waiting panel after 48 hours" is on the branch the panel the status
    carries (`waitingForRemover`, set after `WAITING_PANEL_AFTER_SECS`): the reminder asks exactly
    when the status carries it, and holds no time of its own.
14. **The parent rule waits for a second pull.** The design keeps the rule as it was ("due at
    once"). With nobody asked any more, that would have given a change up in the round that first
    met it; it is now due when a later pull still finds it held (the re-read of 2026-12-21, F1).

## The reminder in Údržba

`sync_stalled` (`services/milestones/upkeep.rs`) is the one place outside the sync surfaces that
says "look at sync". It is raised exactly where the sync screen asks the person for something, and
is quiet where the screen says there is nothing to do:

| What the status carries | The screen | The reminder |
| --- | --- | --- |
| the server out of reach (`TRANSIENT_PROBLEMS`) | waiting; red after 7 days | after 7 days |
| Moony cloud access ended, unless the server is out of reach | red | asks |
| no problem, whatever the phase | calm or waiting | quiet |
| a held change, secure storage not ready (`WAITING_PROBLEMS`) | waiting | quiet |
| a key change another device has not finished | waiting; red once the waiting panel shows | once the status carries the panel |
| an internal error | waiting for a day, then the repair | after the same day |
| every other problem | update, connect again, repair or the server: red | asks at once |

The two never read the status through shared code (one is Rust, one is TypeScript), so they are
held together by tests: `sync-state.test.ts` checks, for every problem and phase, that the screen
reads red exactly the problems that are on none of the lists of those that wait, and
`sync-state-backend-pin.test.ts` reads the Rust source and fails when a list, the day of an
internal error or the arm that reads the waiting panel parts from the TypeScript values. A problem
added later asks in Údržba until it is placed; if the screen reads it as waiting, the first test
fails.

The reminder reads the instant, not the day (`list_milestones_at`): the day an internal error is
waited out and the end of Moony cloud access are counted in seconds, as on the screen. The week of
a server out of reach is still counted in whole UTC days.

`sync_protects` (the "your data are safe" verdict) did not change with this: a problem that only
waits still withdraws it, since what waits is not on the server yet, or the copy here misses what
other devices made. The reminder being quiet does not mean protected.

One thing the reminder cannot say: its row reads "sync needs a look" with the date of the last
success, whatever the state. The words for the state are on the sync screen it opens.

## The audit of 2026-12-21

An independent read of the build (the report is kept outside this repository) found nothing
critical, high or medium. What it found and what was done:

- **A1, a clock set forward shortens the wait** when the hold was already seen on two days.
  Accepted, with the reason under "Why three days and three distinct days"; the texts that said one
  jump is never enough are corrected, and a test pins the limit.
- **A2, a lower envelope held for another reason took over the age of the record it replaced**, so
  it could be given up in the round that first met it. Fixed: it starts a record of its own.
- **A3, a round skips after a pull that ended at its page bound.** Kept, with the reason under
  "When a round may skip".
- **B1, a removal that arrived between the list's load and its report was stamped as shown.**
  Fixed: the former rows are reported apart, and a removal is read on a former row only.
- **B2, a device without a `sync_devices` row has no name anywhere**: it is not among the devices
  the removal dialog says keep syncing (as before this change; the consent still covers it), and
  news of its removal is dropped with the next showing of the list, which then ends the key-change
  notice. Open: naming such a device needs a text, which is the owner's to give.
- The mapping of a refuted key change to state 4, and `keyRotated` reading as "syncing", are as
  they were before this change.
- F1 of the takeover audit (ADR 0042) is not made worse: the takeover's timing is untouched. What
  changed is what the other devices show while they wait: nothing to do for the first two days,
  then the waiting panel, where before the top bar turned red as soon as the wait began.

### The re-read of the two fixes

A second independent read, of the fixes for A2 and B1 (also kept outside this repository), found
one low finding and two notes. Each was first shown by a test that failed:

- **F1 (low), the fix of A2 did not hold for 14 days after a skip made on this device**: the new
  hold took the skipped gap's age when it was noted. The same was true of any change newly held
  for a parent in that window whose parent stood later in the same pull. Fixed: the age is taken
  at the hold's second sighting ("A change built on a skipped one").
- **F3 (note), the cap of the news store could let an unseen removal go.** Fixed: it goes last.
- **F2 (note), a hidden former device that another device removes.** Fixed: its row is back while
  it is news.
- **F2, a device that was already among the former devices** (it turned sync off itself) when
  another device removed it: a report of the list built before that removal was picked up, and
  handled after it, stamps the removal as shown, because the row was on screen as former. Known
  and left: the backend cannot tell which came first from the IDs alone, the window is the wait
  for the database between the two, and what is lost is small. The mark on the row still stands
  seven days from that moment, so the person sees it when the list is read again; only the line in
  the top bar ends that much sooner.

## The audit of 2026-12-22

An independent read of everything since the takeover (the report is kept outside this repository)
found one medium finding, three low ones and six notes.

- **F1 (medium), a repair put the server's older data over this device's.** A repair whose drain
  did not end clean replaced anyway when nothing of this device was pending, and a sync server
  that went back was one of the reasons a drain does not end clean. So did a repair on a device
  that already carried the went-back mark, where a problem that offers the repair outranks it
  (broken change tracking, an undecryptable change, a held device chain), and so did the confirmed
  replace. The screen said "the data on this device are fine" and the repair then replaced them
  with the snapshot of a server restored from an older backup; the newer data survived only in the
  kept backup, and the replace cleared the mark. A server that is not honest could bring the
  repair's offer about (an envelope this device cannot read) and then do the same. Released
  versions up to 1.6.0 did this through "sync this device again", against ADR 0027's own "re-sync
  is no remedy".

  Fixed, in two steps. First: while the mark stands (`state::vault_went_back_at`), a repair and
  its confirmed replace replace nothing (`join::refuse_went_back`,
  `validation.syncRepairServerWentBack`). The mark is asked before the repair's backup, after
  every drain round (the backup is then left `-unused`) and once more inside the connection hold
  of the replace.

  A second independent read of that step found that it rested on a pull having got an answer, and
  on the cursor. Both were shown by tests that failed. Second step:

  - **The repair reads the server's head itself** (`join::refuse_server_behind`, the vault's
    info): before the drain sends anything, again before each replace with every round held off,
    and in the confirmed replace, which runs no pull, before its push. A head below this device's
    place sets the mark and refuses; a head that cannot be read refuses with the relay's error.
    Before, a drain whose pulls all failed still replaced when nothing was pending, and a server
    restored between the repair's question and its answer was never asked anything.
  - **The comparison is with the device's place, not its cursor** (`seen::place`: the highest
    position it handled), in the pull, in the repair's own reading and in the change of the
    server's address. While something is held the cursor stays before it and later positions are
    still handled, so a head restored to between the two passed as healthy; a held device chain,
    for which the repair is offered, is exactly that state. A page whose head is below the place
    now ends the pull as one below the cursor always did.

  The message says that nothing was replaced, and gives the way on, which is the
  one ADR 0027 already describes: sync off on every device, on again on the device with the most
  complete data, and the others connected to it. It adds that turning sync off lets changes be
  saved again, for a device whose change tracking broke.

  What this leaves. Only the fourth point is new with this fix:

  - **A server that is not honest can still have a repair put older data over newer.** It serves
    one envelope this device cannot read, which brings the repair's offer about, answers the
    repair with an older genuine snapshot, and afterwards withholds the log above it. It need not
    lie about its head. The person has to press the repair and type the password, and the data
    replaced are in the kept backup, but nothing says so. Noticing it needs what this device knew
    of every author's chain, and of its own last echoed change, to be compared with what the
    snapshot and the log above it hold, before the replace; envelopes are authenticated, positions
    are not. Skipped, held and below-barrier authors need exceptions. Low for a server the person
    runs; owed before Moony cloud opens, the first server whose operator is not the person.
  - **A restored server that other devices have since filled past this device's place** shows no
    low head. This device then meets a gap, or an envelope that breaks a chain, and a repair
    replaces: the one offered for the broken chain, or one for broken change tracking in either
    case. The same comparison answers it.
  - **Connecting again and the Recovery Kit say nothing of the server's age.** A join shows this
    device's own numbers and keeps its backup; it starts from a device that is not syncing, so no
    mark stands in front of it.
  - **The mark ends only with sync turned off** (a completed repair used to clear it). One page
    with a low head is enough to set it, and
    that number is not authenticated; a healthy server after a change of address, or a newer copy
    restored by the operator, does not clear it. While it stands the repair refuses and no
    snapshot leaves the device. A server can deny service anyway, and this is the side to err on.
  - Where the repair is offered over the mark, it is still offered, and refuses each time with the
    message above.
  - **A server restored between the repair's last reading of the head and its fetch of the
    snapshot** is not noticed: one request in the repair, the push as well in the confirmed
    replace. The backup made first holds what was replaced.
  - No test fails if the re-check inside the hold is removed (it guards a mark set between the
    drain and the hold; no test stages that), and none looks at the guard and the capture mark
    after a refusal.
- **F2 (low), a member device can hide its own row** by writing `platform = "recoveryKit"` into it
  (the filter is older than this change; `platform` is not write-once), and the news of a device
  that is not listed is dropped with the next showing of the list. It needs a modified client that
  is already a trusted member; the top bar's "New devices" line and the removal dialog still name
  it. Open: what is a kit should be decided from the verified certificate alone.
- **F3 (low), device names from other devices are not bounded** (the 60 characters are checked
  where a name is typed, not where a synced one is merged) and the removal dialog joins them with
  commas, so a name can read as two devices. The removal itself is bound to device IDs and the
  devices to tick are separate rows. Open: clean names where they are shown, one item per device.
- **F4 (low), a forged high sequence under another device's ID is given up after three days** like
  any hold, and that device's real later changes are then dropped as replays. It needs the current
  vault key; the device named meets an envelope it never sealed and re-joins under a new ID, and
  the miss is recorded and shown. The manual skip had the same effect after 14 days. Open: no
  automatic skip over an implausible distance.
- **Notes.** N1: a pull made while the clock was far ahead dates the hold's `seen_day` in the
  future, and no day counts until then (no manual skip is left). N2: notices stored before the
  update have no news entry, so the first showing of the list ends them unmarked; the former row
  stays listed. N3: the kit's news is stamped as seen whenever any kit row was on screen. N4: the
  parent rule can fire in the round that first met the held change, because the pull after a push
  is a later pull; "the next round" above reads more than the code promises. N5: who made a key
  change this device cannot verify is behind Details; the state is still red and asks to connect
  again. N6: a device that newly appears and is not a recipient can drop out without the consent
  being asked again. All open; none is a way to lose or expose data on its own.

## Consequences

- A hold no longer needs a person. A hold that a clean snapshot can fill in is filled in without
  anyone acting; one that no device has was lost before the skip.
- A device that only ever holds one author's envelopes behind a far-future one loses one change of
  that author per three days seen, as it lost one per confirmed skip before.
- Devices on 1.4.1 to 1.6.0 are not affected: the hold's record, the miss and the news store are
  Local; nothing sent to the server or to another device changed. A device downgraded to such a
  version reads the hold's record and ignores the two new fields.
- `validation.syncGapNotSkippableYet`, the `skipGap` texts and the skip buttons are removed from all
  ten languages; so are the `resync` texts and the labels and problem texts no state shows any
  more. `validation.syncRepairDrainIncomplete` stays: the backend still names it, though the repair
  now turns it into its question.
- `SyncStatus` gains `problemSince` and `repairDidNotHelp`; `sync_repair_device` takes an optional
  consent and answers with a step; `sync_resync_device` is removed. These are between the app's own
  two halves, which ship together.
- A server out of reach, a held change and another device's unfinished key change no longer turn
  the top bar red. A person who watched for red to learn that sync has stopped now learns it on the
  seventh day of an outage, or at once from the label.

## Checks owed on real devices

Not done by the build, which ran the unit and engine tests only:

- two real devices and a real server, one change withheld: the sentence in the open, the skip on
  the third day seen, the quiet line, and the line going after the other device uploads a snapshot;
- a phone opened once a week;
- the removal dialog and the device list on a phone at 360 dp in German and Polish;
- each of the six states in a running app on both shells, with "Podrobnosti" open and closed, in
  Czech and one long language;
- the repair with the network pulled between its two steps, an edit made between them, and a
  restart between them;
- the update button of state 3 against a real pending update;
- the translations other than Czech and English, read by a speaker.
