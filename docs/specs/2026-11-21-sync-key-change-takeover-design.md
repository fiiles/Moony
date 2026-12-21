# Device sync: finishing a key change its maker never finished — design

Date: 2026-11-21. Status: **approved by the owner on 2026-11-21** (T1 to T5), and **changed by him the same day** after an independent review of what a person meets in sync: the takeover happens by itself, nobody is asked (T1 and T4 as they now read; §9). **Built** in December 2026: the build was set aside on 2026-11-21 and finished on 2026-12-21 at the owner's request; §10 says what changed in between (sync is released, so mixed versions meet) and [ADR 0042](../architecture/decisions/0042-device-sync-finishing-an-unfinished-key-change.md) records what was built and where it departs from this text, and what an audit of the finished build found: the cost §2.2 states for a remover that is gone also holds for a remover the server hides (that ADR's open item 1, which the owner accepted on 2026-12-21 for a person's own server, to be settled before a server run by anyone else is offered). This document is a snapshot of the design, not current truth. It follows
`2026-11-20-sync-audit-2-fixes-design.md` ("the audit-2 design") and ADR 0034, whose first open
item it answers. When it was written sync was behind `feature::RELEASED = false`; it has been
released since version 1.4.1 (§10). A reader who was asked to plan the build from this document alone raised nine
questions; §8 says how each was settled.

Words as in the audit-2 design: "the remover" is the device that made a key change (a removal or
a new Recovery Kit); "position" is an op's number in the server's log; "head" is the position at
which a key change happened; "base", "range", "watermark" and "older-key op" as defined in its
§2.3. New here: **the stretch** of a key change on a device is every position above that device's
cursor at the moment it took the new key, up to and including the head.

## 0. What the owner decided

| # | Decision | Decided |
|---|---|---|
| T1 | May another device finish a key change whose maker never signed it? | Yes: a **takeover**, a new key change that a waiting device makes **by itself** after 24 hours. Nobody is asked and nothing is shown (§2.3, §3) |
| T2 | What binds the stretch | The **first look** (§2.2) |
| T3 | The signed head record | A version 3 that names the key changes it takes over; one migration (§2.4). No server or pairing change |
| T4 | Removing the device that did not finish | Not part of the takeover. The ordinary "remove device" works on it at any time and takes the change over as its by-product (§2.3, §3) |
| T5 | The remover itself, alone or unable to finish | No takeover from the remover; where no device can take over, one plain sentence names the last resort (§4) |

## 1. The problem

A device that holds a key-change head it has not verified hands no keys on (audit-2 design §2.3
step 5): it pairs nobody, uploads no snapshot, removes no device and makes no Recovery Kit. The
head is verified by the remover's signed record. If that record never comes, every device stays
in that state for good. Ordinary changes keep syncing, with one exception: a device whose stretch
holds an older-key op stops applying anything, because its pull ends at that op.

How the record can fail to come, on an honest server:

- the remover's device is lost, wiped or uninstalled between the call that changed the key and
  its next push (seconds on a good connection, longer on a bad one);
- the remover stays offline for weeks;
- the remover re-joined under a new ID before it signed, which leaves the change to an identity
  that never speaks again (ADR 0034, departure 7);
- the remover cannot read its range (the server pruned above its base).

Today's exits: the remover comes back, or the person turns sync off on every device and sets the
vault up again. The second loses what the other devices had not sent and replaces the Recovery
Kit. A device stolen during the wait cannot be removed.

Not this problem, and not answered here: a **refuted** head (the record came and does not match
what the server shows: the server is lying, and nothing should be signed over that); a server
that **went back** (its own state and message); the older-key op above a verified head (finding
B1 of the adversarial reading, a different stop with its own decision).

## 2. The design

### 2.1 Approaches

1. **A takeover (chosen).** Another device makes a new key change that covers the unfinished
   one and signs it. One signed statement, the same for every device; reuses the record, the
   range check and the gates of the audit-2 design.
2. *Each device stops waiting on its own.* No signature, so each device accepts what the server
   shows it and two devices can be shown different things without either noticing. Rejected.
3. *Only a guided new set-up.* Changes no protection; costs the person every device by hand, the
   unsent changes elsewhere and the Kit. Kept as the last resort (§4), not as the answer.

Rolling the key change back is not possible: the token is rotated and the removed device is cut
off, as it should be.

### 2.2 The first look (decision T2)

Fact the design rests on: on an honest server the stretch of a key change does not change after
the change. The server takes no write with a retired token, so every older-key op of the stretch
was there at the rotation; positions above the head hold only ops of devices that have the new
key. Positions at or below the last honest op are full, so a later write can only be **added**
above it (a server that reported a head higher than its real end leaves room there) or
**replace** something a device has not read yet.

**Every device looks once.** When a device records a head it has not verified and knows its
number (a key pickup; a replace, a join or a merge restore that leaves a head above its
watermark), it reads its stretch of that key change with the new token, applying and opening
nothing, and remembers the envelope hash at each position where it found an op, whatever key the
op is sealed under. The look runs in the round right after the pickup, before the heads are
verified and before the pull. A read that fails for the network is tried again next round. A
stretch that is longer than one range read, or that the server has pruned (`410`), gets **no
look**, for good: that device is not asked again and is treated as §2.5 says. An entry with no
known head (a Recovery Kit joiner without a bundle) has no look. Until the look is done or given
up, the existing rule already keeps the older-key ops of the stretch from being applied.

**Inside a looked stretch only what was seen counts.** For as long as the stored cursor is below
the end of a looked stretch, an op read at a position of that stretch must be the one seen there:
another hash, or an op at a position where the look found none, ends the pull as `Invalid`. This
is rule 9a of the audit-2 design applied before the first handling instead of after it. It holds
whether or not anyone ever signs, with or without a takeover.

The look's notes are not "handled": they do not move the device's place or its watermark, and
rule 10 (snapshots) does not count them. They and the end of the looked stretch are kept until
the cursor passes them, and go on a replace of the profile and when sync is turned off; not on a
re-join under a new ID and not when the server is found to have gone back.

**What the look is worth, plainly.** With the remover gone, no honest device saw the stretch at
the moment of the change. A removed device working with a dishonest server can add or replace
writes in it until a device first looks, and the server decides when that is, by delaying when it
shows that device the key change. The look does not close that; nothing can, short of the
remover's own signature. What it does: (a) after a device has looked, nothing can be added or
replaced for it, so the wait before a takeover and the takeover itself are not a second window;
(b) the taker signs what it first saw, and a device that was shown something else at its own
first look stops instead of going along (§2.3), so the devices cannot be led apart silently
above the taker's cursor; (c) for a device that is behind the taker's cursor, the positions the
taker's signature does not cover are bound to that device's own first sight, where the audit-2
design left them unbound (its residual R4).

**The alternative (T2, not recommended).** Build no look; the taker signs what its range read
finds at the takeover. Less code. Then everything a removed device and a dishonest server place
during the whole wait is signed, the wait itself is a window, and (b) and (c) are lost.

### 2.3 The takeover

**Who and when.** A device takes a key change over **by itself**, in a sync round, when all of
these hold:

- it holds at least one unverified head, none of them refuted and none its own unsigned one;
- **every** unverified head it holds has waited 24 hours since this device recorded it (the
  existing `WAITING_AFTER_SECS`, counted from the epoch's row in `sync_epochs`; a replace of the
  profile records the rows again and so starts the count again), plus a delay of its own between
  0 and 6 hours, fixed per device and epoch (derived from the device ID and the epoch, so the
  waiting devices do not all start in the same minute). A takeover that is itself unsigned gets
  its own wait before it can be taken over;
- its first look is done for every unverified head it holds, and a fresh read of the looked
  stretches shows what the look saw (below);
- it has not made an automatic takeover in the last 7 days (a server that keeps withholding
  signatures cannot make the devices rotate the key every day);
- the ordinary preconditions of a key change hold (cursor not below the floor, not more than
  `REMOVAL_MAX_BEHIND` behind the server's head, changes not paused, own identity trusted, the
  server's limit of kept rotations: a takeover is a rotation like any other).

Nobody is asked, no password is needed (the device holds what a key change needs while the
profile is open), and it removes nobody. A device that cannot take over (a condition above fails)
does nothing and tries again in a later round; nothing is reported for that alone.

Asking a person would protect nothing: a person cannot tell whether the server is honest, and
what gets signed is bound by the first look either way (§2.2). A server that withholds a
signature can cause a takeover with or without a question.

**The device that did not finish can be removed at any time.** The ordinary removal of that
device (the one whose head is being waited for) is allowed while its head is unverified, without
the 24 hours: the person has said the device is gone. That removal is a takeover that also
removes it, with the removal's usual dialog, password and consent; the first-look conditions
apply to it as to any takeover. Every other change of the device list, pairing as the holder and
snapshot upload stay closed while a head is unverified, as today.

**What it is.** An ordinary key change by this device (the next epoch, a rotation, a bundle to
every remaining device, the Kit's envelope sealed again as for any key change), which may remove
nobody. It may also remove the device that did not finish, and the devices that device added,
through the existing plan (§3).

**What the taker signs.** Its range is, as for any remover, everything above its stored cursor
up to the new head. That covers every position that was empty when the taker passed it, which is
the only place a write can be added after the fact; what lies below the taker's cursor is full
and is covered by each device's own look (§2.2, c).

Before the rotation is sent the taker reads its looked stretches again and compares: every op
must be the one seen, nothing may be added, nothing may be missing. If they differ it sends
nothing: an automatic takeover just does not happen, and the removal of the unfinished device
answers `validation.syncTakeoverServerChanged`. After its provisional commit it reads its range
as any remover does and compares once more for the positions inside looked stretches; if they
differ it does not sign and keeps trying each round, with the status any remover has while its
head is unsigned (it is now itself a device that has not finished, and is taken over in turn
after the wait). Otherwise it stores the notes, signs a version-3
record (§2.4) naming every epoch it holds unverified, and in the same step drops those entries
as taken over (§2.4). Until then it holds still like any remover with an unsigned head.

**What the other devices do.** A device that finds a version-3 record of the key change's maker
verifies it exactly as a version-2 one (the numbers, then its own read of the range from the
signed base, count and digest). When it verifies, and in the same step, every unverified head it
holds for an epoch the record names is dropped as taken over, its own unsigned one included. A
refuted head is not dropped: that device stays in `keyChangeUnverified` (§1). The device's own
look stays in force through its pull: where the taker signed something this device did not see
at its first look, its pull ends `Invalid` and nothing of it is applied.

**The device that did not finish.** If it was not removed and comes back, it picks the takeover
up like any other device. From the moment it holds a later unverified head it no longer signs
its own earlier one; when it verifies the takeover its own entry is dropped as taken over. If it
signed before it saw the takeover, devices that already dropped that head ignore the record
(§2.4), and devices that had not yet verified the takeover verify both; on an honest server the
two cannot disagree. If it was removed, it learns that from the key-change list as today.

**A takeover that is itself never signed** (the taker is lost too) is taken over the same way
after its own 24 hours; that record names every epoch still unverified.

**Two devices take over at once.** The server takes one rotation; the other device meets the
existing lost race, picks the winner's change up and commits nothing of its own.

### 2.4 The record, and what a taken-over key change leaves behind

**Record version 3**: the domain string `"moony rekey head v3"`, the fields of version 2 in
their order, then `over (u32)`, then the signature over everything before it. Fixed length (183
bytes). `over` is the lowest epoch this record takes over; it takes over every epoch from `over`
up to, not including, its own `to_epoch`. A verifier requires `1 <= over <= from_epoch`. The
digest is the version-2 digest, unchanged. A device accepts versions 2 and 3; a record is taken
only from the signer of the key change it belongs to, as today. The plan freezes a test vector.

Why a field and not an inference: a device further behind than the taker cannot tell a takeover
from an ordinary later key change by the numbers, and dropping an unverified head on the
strength of an ordinary later change would skip the check of its range.

**The mark.** A taken-over epoch is marked with the epoch that took it over (one new column of
`sync_epochs`, a migration). The mark is set where the entry is dropped, in the same step. It
means "this key change's range is the taker's", and every rule that asks for the range or base of
a marked epoch uses it so:

- rule 6 does not look for notes of a marked epoch; the taker's range judges the ops (it covers
  them wherever it reaches) and the look judges the rest;
- rule 9 (no skipped position) takes the taker's base for a marked epoch;
- rule 10 (snapshots): for the key that a marked epoch ended, "at or below the base" means at or
  below the lower of the taker's base and the marked epoch's own head;
- after a replace, a join or a merge restore, no unverified entry is made for a marked epoch.
  A device that learns of a taken-over epoch without the mark (a join, a replace: the heads come
  from a holder or a snapshot, which carry no mark) makes entries for it and for the takeover as
  for any two heads, finds the taker's record first or second, and sets the mark when it
  verifies it;
- a record of the original remover for a marked epoch is ignored;
- an epoch this device holds as verified, or does not hold at all, is not marked by a record
  that names it.

The mark goes with its `sync_epochs` row. Nothing else on the wire changes: no server change, no
pairing change, no snapshot format change. Devices hand on the head of a taken-over epoch like
any verified head; it is used only by the epoch rule.

### 2.5 What stays open after this

- **Until the first look.** Stated in §2.2: a removed device with a dishonest server can place
  writes in the stretch before a device first looks, and the server can delay that look. On an
  honest server there is nothing to place.
- **Devices without a look** (a stretch longer than one read; a pruned stretch; a Recovery Kit
  joiner without a bundle): they cannot take over, and below the taker's base they are where the
  audit-2 design left them (residual R4).
- **No device can take over**: one device left; every device without a look; every device more
  than `REMOVAL_MAX_BEHIND` behind because its pull is stopped in the stretch while the others
  keep writing; the server's limit of kept rotations reached. The last resort of §4 remains.
- **A refuted head, a server that went back, finding B1**: unchanged (§1). A device that refuted
  the original remover's record is not released by a takeover.
- **A member that takes over in bad faith** can drop a key change another member started. A
  member holds the key and is trusted throughout this design.
- **Later, not here:** the bundle could carry the remover's base, so that the stretch above it
  could be told apart from what the remover had already seen even when the remover never signs.
  That changes the bundle's format and what happens to honest writes that landed in between; it
  needs its own design.

## 3. What the person sees

As little as possible. An automatic takeover shows nothing, before or after: the waiting status
that is already there for the first day goes away when the change is finished.

What changes on screen:

1. **The waiting panel loses its dead end.** Today, after a day, a panel says sync is waiting for
   device X and offers "Připojit znovu". That button cannot work in this state (no device may
   pair, and a Recovery Kit join needs a server copy nobody may upload). The panel now appears
   only when the takeover has evidently not happened, 48 hours after the head was recorded
   (twice `WAITING_AFTER_SECS`), names the maker of the **newest** unverified head, and offers
   one action when that device can be removed from here: the ordinary removal dialog for it.
2. **One refusal says the truth.** While a head is unverified, adding a device, removing another
   one or making a Recovery Kit is refused; today's text says a change is in progress "on this
   device" and to wait until it ends. For this state it gets its own text.

Texts (Czech binding, English the source for the other eight locales; the glossary forbids
"klíč synchronizace" and "výměna klíče"):

| Key | Czech | English |
|---|---|---|
| waiting panel, title | Synchronizace čeká na zařízení {{name}} | Sync is waiting for {{name}} |
| waiting panel, body | Zařízení {{name}} nedokončilo změnu seznamu zařízení. Otevřete na něm Moony. Pokud ho už nemáte, odeberte ho. | {{name}} did not finish a change of the device list. Open Moony on it. If you no longer have it, remove it. |
| waiting panel, button | Odebrat {{name}} | Remove {{name}} |
| waiting panel without a name, title | Synchronizace čeká na jiné zařízení | Sync is waiting for another device |
| waiting panel without a name, body | Jedno z vašich zařízení nedokončilo změnu seznamu zařízení. Otevřete Moony na svých ostatních zařízeních. | One of your devices did not finish a change of the device list. Open Moony on your other devices. |
| `validation.syncWaitingForDevice` | Synchronizace čeká, až jiné zařízení dokončí změnu. Nejpozději do dvou dnů se dokončí sama; pak to zkuste znovu. | Sync is waiting for another device to finish a change. It finishes by itself within two days at the latest; try again then. |
| `validation.syncTakeoverNotHere` | Z tohoto zařízení to teď nejde. Zkuste to z jiného svého zařízení. | This cannot be done from this device right now. Try from another of your devices. |
| `validation.syncTakeoverServerChanged` | Synchronizační server teď ukazuje jiné změny než dřív. Zařízení neodebírejte a server zkontrolujte. | The sync server now shows other changes than before. Do not remove the device; check the server. |

The two takeover refusals can only answer a person who removes the unfinished device; an
automatic takeover that meets the same conditions does nothing and says nothing. The button is
shown only when the maker has a row this device could remove; where the maker has no name here
(its row is gone, or the key change was learned without a bundle) the texts without a name are
used and there is no button. A device whose own takeover is unsigned shows what any remover
shows.

## 4. The remover itself, and the last resort

A remover whose own head is unsigned takes nothing over (T5): what keeps it from signing would
keep a takeover of its own from signing too. Another device takes its change over after the
wait; when the remover sees that, its own entry is dropped (§2.3) and its "finishing" status
ends. It gets no new text.

Where no device can take over (§2.5), the exit stays what it is today: turn sync off and set it
up again from the device with the best data. No new flow is built for it. The waiting panel
names it, in place of its body's last sentence, on a device from which the unfinished device
cannot be removed either (`syncTakeoverNotHere` would be the answer):

- cs: `Když to nepomůže, vypněte synchronizaci na všech zařízeních a zapněte ji znovu ze zařízení, které má nejúplnější data.`
- en: `If that does not help, turn sync off on every device and turn it on again from the device with the most complete data.`

## 5. Tests

Each written first and seen failing for its reason:

- a remover that never signs: after 24 hours plus its own delay another device takes over **by
  itself in a round**, every device verifies, and pairing, snapshot upload and removal work
  again; a device whose pull was stopped in the stretch applies it and goes on; nothing is shown
  and no password is asked;
- the delay is fixed per device and epoch and lies between 0 and 6 hours; a device makes no
  second automatic takeover within 7 days;
- the ordinary removal of the unfinished device works before the 24 hours and takes the change
  over; the removal of any other device is refused with `syncWaitingForDevice`;
- a removed device's old-key write placed in the stretch **after** the taker's first look: the
  taker refuses before the rotation; placed after the rotation: the taker does not sign; an op
  the look saw that is **missing** later: the same;
- the same write placed before the taker's first look and before everyone else's: accepted (the
  stated residual), with a test that says so;
- another device that was shown something else at its first look than the taker signed: its pull
  ends `Invalid`, nothing of it is applied;
- an op at a position of a looked stretch where the look found none ends the pull, with and
  without a takeover (the first look alone); an op of any key there is noted by the look;
- a device behind the taker's cursor applies below it only what it first saw;
- the unfinished device comes back: before and after it has seen the takeover; it signed before
  it saw it; it holds the takeover unverified and signs nothing for its own;
- an ordinary second key change does **not** drop an earlier unverified head (a joiner below two
  heads waits for both records); a version-3 record with `over` out of bounds is refused;
- the mark: rules 6, 9 and 10 with a marked epoch (an old-key snapshot below the taker's base is
  restored by a device catching up); no entry is made for a marked epoch after a merge restore
  and after a replace; a joiner without the mark sets it; the original remover's late record for
  a marked epoch is ignored; a refuted head survives the takeover;
- no automatic takeover: before the wait for the newest head; with a refuted head; from the
  remover; with the look not done or given up; too far behind; when the looked stretch changed
  (and nothing is reported for it); two takeovers at once; a takeover of a takeover before its
  own wait, and after; the removal of the unfinished device answers `syncTakeoverNotHere` and
  `syncTakeoverServerChanged` in those cases;
- the look: its place in the round; a stretch longer than one read and a pruned one get no look
  and are not asked again; a network failure is retried; the notes do not move the place or the
  watermark, with a snapshot-rule test that shows it; the notes' lifecycle (cursor passing,
  replace, sync off, re-join, server went back);
- the waiting panel appears after 48 hours, names the newest head's maker, offers the removal
  only where that device can be removed from here, has no "Připojit znovu", and uses the texts
  without a name when there is none;
- the frozen version-3 record; a version-2 record still verifies;
- a quit at every await point of the takeover.

## 6. Left to the builder

Where the look's notes are stored (the table of rule 9a's notes with a mark, or a table of their
own: either way they are told apart from handled positions) and where the end of a looked
stretch is kept after its entry is gone; how the removal of the unfinished device is told apart from any other removal (a mode of the
existing plan, or derived from what is being removed); where in the round the automatic takeover
runs; the layout of the waiting panel on desktop and phone; the texts in the other eight
locales.

## 7. The owner's decisions

Approved on 2026-11-21: T1 to T5 as first written (a takeover started by a person from a dialog,
with a "remove it" checkbox). Changed by the owner on the same day (§9): T1 and T4 as they stand
in §0. T2, T3 and T5 are unchanged.

## 8. What the planning reader's questions changed

1. *Which head's age gates a takeover, and whom the notice names.* Every unverified head must
   have waited its 24 hours, so a fresh takeover cannot be overridden at once; the notice names
   the newest one's maker; a replace restarts the count (§2.3, §3).
2. *What a taken-over epoch leaves behind.* The mark, and what rules 6, 9, 10 and the
   after-restore step do with it (§2.4). Without it the existing code would wait for the
   original remover again after a merge restore and would never admit an old-key snapshot.
3. *The taker's and the returning remover's bookkeeping.* The taker drops the named entries
   where it signs; an own unsigned entry is dropped when the takeover is verified; a device that
   holds a later unverified head no longer signs its own earlier one; the exact exception in
   `rotate::check`; no button on the taker (§2.3, §3).
4. *The look's window is longer than first written.* It runs until a device first looks, and a
   dishonest server can delay that. §2.2 now says what the look buys and what it does not, and
   T2 is put to the owner on that footing.
5. *What the takeover's range covers when the taker is up to date.* Everything above its cursor,
   which is where a write can be added; below it each device's own look holds; a missing op
   counts as a difference (§2.3).
6. *When a look ends or is given up, its place in the round, what it notes.* §2.2.
7. *A head whose maker has no name.* Texts without a name, no checkbox (§3).
8. *A refuted head and the bounds of `over`.* A refuted head survives a takeover; `over` is
   bounded; verified and unknown epochs are not marked; a late record for a marked epoch is
   ignored (§2.3, §2.4).
9. *A taker whose pull is stopped may fall too far behind; the server's rotation limit.* Both
   are named among the cases where no device can take over (§2.5).

## 9. What the review of the person's side changed (2026-11-21)

The owner stopped the build to have an independent reviewer judge what a person meets in sync.
The goal he set: sync should feel as little technical as possible. The review found that a
button and a dialog with a checkbox are not the least technical way out of a state the person
did not cause and cannot judge, and it asked four questions of the engineers. The answers and
what followed:

- *Could the takeover run by itself?* Yes, and the person's consent bought no protection (§2.3).
  So the takeover is automatic and silent; the button, the dialog, the checkbox, the "not yet"
  refusal and the remover's extra sentence are gone.
- *Could the ordinary removal do it?* Yes: removing the unfinished device is a takeover that
  removes it, allowed at once. That is the one question a person can answer ("I no longer have
  it"), asked in the dialog they already know.
- *How long is a change unsigned in practice?* On an honest server until the remover's next
  round, seconds. The case is rare; when it happens, the vault no longer stays frozen.
- *Does "Připojit znovu" get a device out today?* No. The panel's button is a dead end and is
  removed.

New against the first approval: the per-device delay and the 7-day limit of automatic takeovers
(§2.3), the 48-hour panel and its texts (§3), `validation.syncWaitingForDevice` (§3).

## 10. Addendum, 2026-12-21: the build is finished, and versions that cannot read a takeover exist

The owner asked on 2026-12-21 for the parked build to be finished. Two things had changed since
the text above was written.

**Sync is released.** Versions 1.4.1 to 1.6.0 (desktop and iPhone) sync and read only a
version-2 head record. So a vault can hold devices on those versions next to a device that takes
a key change over. What such a device does was traced in the code of tag `v1.6.0` before anything
was built (`rekey/head.rs`, `rekey/pickup.rs`, `rekey/rotate.rs`, `rekey/reseal.rs`,
`engine/mod.rs`, `engine/pull.rs`, `changeset.rs`; these files are the same from 1.4.1 on as far
as the paths below go). "Older version" below means 1.4.1 to 1.6.0.

*An older version receives a version-3 record.* The record travels in the `rekey` field of a
change set, whose limit of 256 base64 characters holds its 183 bytes. `HeadRecord::decode` wants
179 bytes and the version-2 domain, so the look-ahead does not see a record in that envelope
(`signed_head_in` returns nothing) and reads on. The head it belongs to stays "not verified":
it is neither verified nor refuted. The pull never decodes the field, so it does not end as
`Invalid` on it.

*A takeover happens around an older version.* The takeover is an ordinary rotation with an
ordinary bundle, so the older version picks the new key up as it picks any key change up and
records the new head as not verified. It then waits for both heads: the original one, whose
maker never signs, and the takeover's, whose record it cannot read. While it waits it behaves as
any device with an unverified head has since 1.4.1: it pairs nobody, uploads no snapshot, removes
no device, and its pull stops before the first older-key op of the stretch
(`keyChangeWaiting`); and because every change set of the newer version carries a higher schema
number, its pull also stops at the first one (`newerSchema`, "update Moony"), as it does after
any update of another device. Nothing is refuted and nothing ends as `Invalid`. What it had not
sent waits in `sync_unsent`: an envelope sealed under an older key is never pushed and is sealed
again only once the device's pull has passed the new head, so nothing is lost and nothing is
sent twice; changes made after the pickup are sealed under the new key and pushed. Once the
device is updated it takes its first look, finds the version-3 record and goes on.

*The older version is itself the device that did not finish, and comes back.* Its token is
retired, so its range read fails and it picks the takeover's key up (a previous token reads the
vault's info and the bundles; a change still pending is first committed from its own bundle, as
after any lost answer). In its next round it reads its own range with the new token and signs a
version-2 record for its own change, late. On an honest server that range cannot have changed
since the rotation, so the record is true. A device that already dropped that head as taken over
ignores the record; one that had not yet verified the takeover verifies both, and the takeover
then marks nothing (§2.3, "if it signed before it saw the takeover"). The returning device then
waits for the takeover's record like any other older version, until it is updated. If the
takeover removed it, it learns that from the bundle as from any removal.

*An older version cannot take over* and refuses the removal of the unfinished device with its
own text for an unverified head. A vault where every other device is on an older version behaves
as before this build.

**What the build does for mixed versions** (no change to the sync server, to pairing or to the
snapshot format was needed):

- An entry stored by a version that could not read a version-3 record remembers how far its
  look-ahead had read, and that is past the record it skipped. Left alone, the updated device
  would search above the record for good. So an entry that was stored without this build's
  format mark starts its look-ahead again from where it began, once, when the updated version
  first meets it. This is the one defect the trace found; it has a test
  (`an_entry_an_older_version_scanned_past_a_takeover_record_finds_it_after_the_update`).
- A key change that removes nobody and makes no Recovery Kit (an automatic takeover) writes no
  key-change notice on the devices that pick it up (§3: nothing is shown).

**What a person sees on a device that is not updated yet**, which this build cannot change: the
waiting status and, after a day, the waiting panel naming the device that did not finish, also
after another device has taken the change over; "update Moony" once it meets a change of the
newer version; and, when it picks an automatic takeover up, a key-change notice with no device in
it (the older version writes that notice for every key change). All of it ends with the update.

**What else is as built and not as written above:** ADR 0042 lists it (the migration is 044; the
second ADR number; where the build departed from this text).
