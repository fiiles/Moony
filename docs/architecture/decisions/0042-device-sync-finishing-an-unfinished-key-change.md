# 0042. Device sync: finishing a key change its maker never finished

Date: 2026-12-21

## Status

Accepted. Amends [ADR 0034](0034-device-sync-second-audit-fixes.md): its open item 1 ("a head that
is never verified keeps every device from handing keys on for good") is answered for a maker that is
gone, the signed head record has a
third version, and a device holds what it first saw below an unverified head. Builds on
[ADR 0032](0032-device-sync-device-removal-and-the-recovery-kit.md). Records the build of the design
`docs/specs/2026-11-21-sync-key-change-takeover-design.md` ("the design"), whose decisions T1 to T5
the owner approved and changed on 2026-11-21. The build was set aside that day with five of its nine
tasks done and finished on 2026-12-21 at the owner's request, as an exception to the freeze on new
features. Between the two dates sync was released (version 1.4.1, [ADR 0035](0035-device-sync-released-for-own-servers.md)),
so devices that cannot read the new record exist; the section "Mixed versions" says what they do. No
change to the sync server, to pairing or to the snapshot format was needed. Where the design differs
from the code, the code and this ADR win; "Where the build departed from the design" lists each
difference. An independent audit of the finished build showed that the guarantee this decision gives
up for a maker that is gone is given up for every removal on a dishonest server (**open item 1**
under "Residuals and open items"). The owner accepted that on 2026-12-21 for a person's own server,
on the condition that it is settled before a server run by anyone else is offered
(`feature::HOSTED_RELEASED`). Two checks built afterwards narrow the item and do not close it; the
condition stands.

## Context

Words as in ADR 0034. New here: the **stretch** of a key change on a device is every position above
that device's cursor at the moment it took the new key, up to and including the head; the **taker**
is the device that finishes another device's key change.

Since ADR 0034 a key change (a removal, a new Recovery Kit) is finished only when its maker has read
the range below the head and signed what it found. Until then every other device holds still about
it: it pairs nobody, uploads no snapshot, removes nobody, makes no Recovery Kit, and its pull stops
before the first older-key op of the stretch. A maker that never signs (lost, broken, sold, or just
closed for a month) therefore held every device for good. The only exit was to turn sync off
everywhere and set it up again. The waiting panel offered "Rejoin", which cannot work in that state.

The difficulty is the stretch. Nothing signed says what was in it when the key changed, and a server
working with a removed device could fill it afterwards with that device's writes. Whoever finishes
the change in the maker's place must not sign those writes as part of the vault.

## Decision

**T1. A waiting device finishes the change by itself.** A device that holds another device's
unverified head makes a key change of its own, a **takeover**, whose signed head names every key
change it held unverified. It removes nobody and makes no Recovery Kit; nobody is asked and nothing is
shown. It runs in a sync round (`rotate::take_over_if_due`, from `engine::round_steps` in the branch
where a head is still waiting after the look-ahead) when all of this holds (`rotate::takeover_state`):

- no head this device refuted, no key change of its own pending, unsigned or given up;
- the first look (T2) of every unverified head is done;
- every unverified head has been held here for a day (`view::WAITING_AFTER_SECS` since
  `sync_epochs.adopted_at`) plus this device's own delay for that epoch: the first 8 bytes,
  big-endian, of `SHA-256("moony takeover delay v1" ‖ device ID (16) ‖ epoch (u32 BE))` modulo
  21 600 seconds. The delay is fixed per device and epoch, so the waiting devices do not all start in
  the same minute and the first one to finish is picked up by the others;
- this device made no automatic takeover in the last seven days (`sync.last_takeover`), and did not
  try one that did not happen in the last hour (`sync.takeover_tried`);
- the change would not have to make a new Recovery Kit (a device that cannot seal to the vault's Kit
  leaves the takeover to another device), and the round is an ordinary one.

**T2. The first look binds the stretch.** When a device takes a new key it reads its stretch once,
in the round that picked the key up or the next one that can, before it looks for the signed record
and before its pull, applying and opening nothing
(`head::look`), and notes the envelope hash at each position (`sync_seen_ops.looked = 1`; the end of
the furthest stretch in `sync_state.looked_through`). From then on its pull accepts in that stretch
only the op it saw at a position: an op at a position that was empty then, or another op, ends the
pull as `Invalid`. A look that cannot be made (the stretch is longer than one read, or pruned) is
given up; a device with a look pending or given up never takes over. A later look, whose stretch
lies over an earlier one, notes nothing at or below the end of the earlier one.

The taker holds itself to its look twice. Before the rotation is sent it reads every looked stretch
again and sends nothing unless the server shows exactly what the look saw (`rotate::preflight`).
After the rotation it reads the range of its own change, as every remover does, and signs only when
that range holds, inside every stretch it looked at, exactly what the look saw
(`head::verify_own`, `Stretch::agrees_with`). If not, nothing is signed: the taker is then an
ordinary remover with an unsigned head, and another device takes its change over after its own
wait.

**T3. The signed head record, version 3.** `"moony rekey head v3"` (19 bytes) ‖ the fields of
version 2 ‖ `over` (u32) ‖ signature; 183 bytes. It says that the key change to `to_epoch` takes
over every key change from epoch `over` up to `to_epoch - 1`; `1 <= over <= from_epoch`. A device
finds and verifies it exactly like a version-2 record, for the entry of its own `to_epoch` only
(never as the record of an epoch it merely names). In the same step it drops every unverified entry
it holds in that span and marks the epoch (`sync_epochs.taken_over_by`), except an entry it refuted,
an entry whose head lies above the record's, and an epoch it holds as verified. A takeover record is
not verified while the first look of its own entry, or of an entry it would drop, is still to come:
nothing is dropped unlooked. A dropped entry whose head the device had already passed leaves the
same notice its own verification would have left. Migration `044_sync_takeover` adds the three
columns (`sync_seen_ops.looked`, `sync_epochs.taken_over_by`, `sync_state.looked_through`); it
raises the schema number to 44. A taken-over key change has no base of its own: the snapshot rule
uses the lower of the taker's base and its own head.

The pending change of a takeover is stored as version 4 with the lowest epoch it takes over
(`PendingChange::over`); a version-3 value is read as before.

**T4. Removing the device that did not finish.** The ordinary "remove device" works on the maker of
the newest unverified head at any time, without the day's wait and the seven days
(`rotate::removal_takeover`). That removal is a takeover: its plan says so (`Plan::takeover`), the
consent hash covers it (domain `"moony removal consent v4"`), and it needs the first look and the
fresh read like the automatic one. Where it cannot be done from this device it answers
`validation.syncTakeoverNotHere`; where the server shows something else than the look saw,
`validation.syncTakeoverServerChanged`, and nothing is sent. Every other removal and a new Recovery
Kit are still refused while a head is unverified, with a text of their own
(`validation.syncWaitingForDevice`).

**T5. The maker itself, and the last resort.** A device whose own head is unsigned takes nothing
over. When it comes back and finds its change taken over, its own entry is dropped and it signs
nothing for it. Where no device can take over, the exit is what it was: turn sync off everywhere and
set it up again from the device with the most complete data; the waiting panel says so in one
sentence.

**What a person sees.** Nothing, when the takeover works. The waiting panel now appears only after
two days (twice `WAITING_AFTER_SECS`), names the maker of the newest unverified head, and offers one
action where it works: the ordinary removal dialog for that device. "Rejoin" is gone from it. A key
change that removed nobody and made no Recovery Kit leaves no notice on the devices that pick it up.

## Mixed versions

Versions 1.4.1 to 1.6.0 read only a version-2 record. Traced in the code of tag `v1.6.0` before
anything was built (the design's §10 has the trace):

- **Such a device receives a version-3 record:** its look-ahead does not recognise it and reads on.
  The head stays "not verified": neither verified nor refuted. Its pull never decodes the field.
- **A takeover happens around it:** it picks the new key up like any key change and then waits for
  both heads, as any device with an unverified head has since 1.4.1. Because the newer version's
  change sets carry a higher schema number, its pull also stops with "update Moony". Nothing is
  refuted, nothing ends as `Invalid`, and what it had not sent waits in `sync_unsent` and is sealed
  again after the update. After the update it takes its first look, finds the record and goes on.
- **It is itself the device that did not finish and comes back:** it picks the takeover's key up,
  then reads its own range and signs a version-2 record for its own change, late. A device that
  already dropped that head ignores the record. It then waits for the takeover's record until it is
  updated; if the takeover removed it, it learns that from the bundle as from any removal.
- **It cannot take over**, and refuses the removal of the unfinished device with its old text. A
  vault whose other devices are all on an older version behaves as before.

One defect came out of the trace and is fixed: an entry stored by an older version remembers how far
its look-ahead read, which is past the record it could not read. An entry without this build's
format mark (`UnverifiedEpoch::format`) therefore starts its look-ahead again from where it began,
once (`head::restart_older_scans`).

**Going back to an older version on one device is not supported.** Versions 1.4.1 to 1.6.0 refuse
an unverified entry that carries this build's fields, so sync on such a device stops with an error
for as long as a key change waits there. Nothing is lost (what was not sent stays queued), and it
goes on after the update.

What a person on a device that is not updated sees, and this build cannot change: the waiting status
and after a day the old waiting panel, also after another device has finished the change; "update
Moony"; and a key-change notice that names no device when it picks an automatic takeover up.

## Where the build departed from the design

1. **Numbers.** The migration is `044` (main took `043` meanwhile) and this ADR is 0042, not 0035.
2. **A later look adds nothing to an earlier stretch.** Found while the taker was built: the
   stretches of two key changes overlap, and the look of the second noted, as first seen, an op the
   server had placed in an empty position of the first after the device had looked there. The device
   then applied it. Fixed in `head::set_look`; test
   `a_later_look_adds_nothing_to_a_stretch_already_looked_at`.
3. **A takeover record waits for the look** of every entry it would drop, and a dropped entry leaves
   the overrun notice (the two findings the review of the fifth task left open).
4. **The look is asked before the clock** in `takeover_state`: a device that could never take over
   says so whatever the time, which is what the waiting panel's last-resort sentence needs.
5. **A refuted head answers `syncTakeoverNotHere`** to a removal, not `syncWaitingForDevice`: the
   latter now promises that the change finishes by itself, which is false for a refuted head.
6. **A removal that takes over from a device too far behind answers `syncTakeoverNotHere`**, not
   `syncRemovalNeedsSync`: that device's pull stands in the stretch, so syncing first is not
   something it can do.
7. **One hour between tries.** A try that did not happen (a refusal, a relay failure, the fresh read
   differing, too far behind) is not repeated for an hour. The design had no such gap; without it a
   device would try in every round, every few seconds.
8. **No new Recovery Kit in an automatic takeover**, and only in an ordinary round.
9. **A lost race.** An automatic takeover that loses the rotation to another device wipes its
   pending change without a notice and leaves the winner's change to the round's pickup.
10. **No notice for a change that removes nobody and makes no Kit** on the devices that pick it up.
11. **The format mark and the restarted look-ahead** (above).
12. **One existing test changed** because the design changed the rule it stated:
    `rekey_gate::a_device_with_an_unverified_head_starts_no_removal` expected the removal of the
    maker to be refused too; it is now `..._but_of_the_unfinished_device`.
13. **"Three ready devices make one takeover"** is tested with two: in a vault of three, one is the
    maker.

Five more came out of the adversarial reading of 2026-12-21 (an independent, read-only audit of the
finished branch; each has a test that failed first):

14. **A takeover names an unbroken run of key changes, and the taker must hold every one of them
    unverified.** The record's span runs from `over` to its own epoch. A device that held the lowest
    one unverified and a later one verified would have signed a span over the verified one, and the
    other devices would have dropped that head without checking the range its maker signed. Such a
    device now starts no takeover (`rotate::takeable_entries`); the waiting change is finished by a
    device that holds the whole run unverified, or by its maker. One case is left in which a span
    covers a change its signer holds verified: the taker's second look (item 19) verifies a change
    above one that stays unverified, after the rotation. The taker then signs only if its own
    range holds, below that change's head, the range its maker signed.
15. **A record counts only from an envelope whose key fits its position** (`head::key_fits_position`).
    A maker removed by the takeover of its own change, with a server that still takes its writes,
    could place a record for that change above the takeover's head, sealed under the old key; a device
    that had not verified the takeover yet took it. No honest device writes there with that key.
16. **A taker that refuted a head it names signs nothing** (`head::verify_own`).
17. **A stored takeover is sent again only while it still stands** (`rotate::takeover_still_stands`,
    after a fresh look for the records and the same fresh read as before the first try). Before, a
    takeover whose first try failed was sent again in the next round whatever had happened since.
18. **An old-key snapshot inside a looked stretch waits** (`snapshots::snapshot_admissible`, a device
    catching up): restoring it would pass, unseen, the ops the look had noted.
19. **The taker's second look and the comparison of the signed stretch** (open item 1 below):
    `verify_own` takes the time (`now`), looks again before it reads its range, and names from the
    lowest change still unverified, and signs only if its range agrees with the signed range of
    every named change it verified meanwhile; `settle` reads a takeover's range from past the head
    when this device holds the signed range of a change it names.

## Residuals and open items

### Open item 1, accepted by the owner for own servers: a removal the server hides for a day

Before this decision a device applied nothing below a key change's head unless the device that made
the change had signed it. That held against a dishonest server working with a removed device
whatever they did: the other devices waited, for good if need be (ADR 0034, finding R2-H1).

A takeover replaces the maker's signature with the first look of the device that takes over. The
design says what that costs when the maker is gone (§2.2, "What the look is worth, plainly"). The
audit showed the same cost when the maker is there and has signed:

1. The person removes a lost device. The remover signs and sends its record; the server stores it.
2. The server, working with whoever holds the removed device, shows the other devices the key change
   but nothing the remover wrote afterwards, and lets the removed device write below the head (it
   reports a head with room below it).
3. Each other device takes its first look with that write already there. After a day one of them
   takes over and signs it. All of them apply it.
4. The remover never applies the write itself. As first built it verified the takeover and
   reported nothing; see "What was built against it" below.

So against a dishonest server that works with a removed device, a removal now holds for about a day
instead of for good. On an honest server nothing changes, and the removed device still cannot read
anything written after its removal.

**The ruling.** On 2026-12-21 the owner accepted this as the price of T1 and T2 (a vault never
stays held for good by one device). Sync is offered for a person's own server only
([ADR 0035](0035-device-sync-released-for-own-servers.md)), so the dishonest server of this item is
the person's own machine, or whoever has broken into it.

**The condition.** The item is settled before a server run by anyone else is offered:
`feature::HOSTED_RELEASED` is not switched on while it stands as it is, and no Moony cloud
connection code is handed out before then either, since every build accepts such a code with the
flag off. The release playbook's pre-flight for that switch names this item.

**What was built against it** (after the ruling; `rekey/head.rs`, the paragraph "A takeover of a
change whose record the server held"). Two checks. Neither closes the item:

- **The taker looks again.** After its rotation and before it signs, the taker reads on with its
  new token for the record of every change it is about to name (`head::look_again`). A record that
  is there is settled as on any other device: verified when the range the server shows is the one
  its maker signed, refuted when it is not, and then the taker signs nothing. So a record the
  server releases late, over a stretch it changed meanwhile, stops the taker instead of being
  thrown away. The takeover then names from the lowest change still unverified. A verified change
  below every unverified one is no longer taken over. One above an unverified change stays inside
  the span (a record names a run of epochs): a device that holds it verified drops nothing for it,
  and a device that holds it unverified, because the server did not show it that record, drops it
  on the taker's word. Before the taker signs, its own range must hold, below the head of every
  change of the span whose signed range it holds by now, exactly that range; else it signs nothing.
  Around it: the server never shows the taker the record, or ends the read by saying there is no
  more. An entry whose signer the taker cannot name is passed without a read.
- **What was signed below a head stands.** A device that holds the signed range of a change a
  takeover names (the remover itself, or a device that verified the removal by reading) reads the
  taker's range even when it stands past the head. Above the higher of the two bases, up to that
  change's head, the two must hold the same; else it refutes the takeover
  (`head::signed_ranges_stand`) and shows `keyChangeUnverified` for good. In the run above the
  remover now says so. It tells the person after the fact, on that device; it does not undo what
  the others applied. Around it:
  - the server answers that read as pruned or with pages that never end, and a device past the head
    then verifies as before;
  - it makes the device restore a snapshot under the new key, which verifies the head with no
    record looked at;
  - the removed device's write lies at or below the taker's base (the server kept the key change
    from the taker until it had pulled past the write), where nothing is compared;
  - the device holds no range for the change (it verified it from past its head, or after a
    replace);
  - the server hides the takeover's record from the remover for a day: the remover then takes that
    takeover over itself, drops the entry by its own record and never compares anything. Not
    closed: it would take one more read of the earlier signed range before every takeover, with
    its own ways to fail.

The tests are in `engine/tests/rekey_taker.rs`. Seen to fail with the check they name switched off
or the fix undone:
`a_takeover_of_a_removal_whose_record_the_server_hid_is_refuted_by_the_remover` (the run above),
`a_takeover_over_a_stretch_its_maker_signed_otherwise_is_refuted_by_the_maker` (the remover past
the head), `a_maker_that_cannot_read_the_takers_range_goes_along` (the first way around, stated: it
counts the read),
`a_record_that_lands_just_before_the_rotation_is_found_and_nothing_is_taken_over`,
`a_record_released_after_the_rotation_over_a_changed_stretch_stops_the_taker`,
`a_takeover_still_names_a_change_below_one_its_second_look_settled`,
`a_takeover_stops_naming_a_change_its_second_look_settled_below_the_rest` and
`a_taker_signs_nothing_over_a_verified_change_whose_stretch_changed`. Two more only show that
nothing is refuted by mistake and pass with the checks off:
`a_takeover_over_the_stretch_its_maker_signed_is_verified_by_the_maker` and
`the_maker_that_signed_and_never_sent_goes_along_with_the_takeover`. Not covered by a test: pages
that never end on the read from past the head, the snapshot way around, a write at or below the
taker's base, and the remover that takes the takeover over itself.

**Built and taken out.** A third check, the remover noting that the server took its record and
refuting a takeover of that change, was built and removed after an independent audit of this part:
it could stop an honest remover for good after a server fault the design otherwise survives (an
answered push whose envelope the server then lost), any member could set it off, it needed new
Local state, and the server got around it by not taking or not returning the remover's pushes.
Taking it out has a price. Where the server did take the remover's record, the note would have
refuted the takeover also after one made-up "pruned" answer to the remover's read from past the
head, and also when the removed device's write lies at or below the taker's base; both now pass in
silence, so the remover's alarm is cheaper to get around than it was with the note. No released
version ever wrote the note's value (`sync.own_records` in `app_config`); only a profile used with
a development build of this branch between its two commits can hold one, and nothing reads it.

What could still be done to settle the item:

- **A device keeps looking for a takeover's record after a snapshot verified its head**, so that the
  snapshot way around the comparison is closed. It needs new state.
- **The bundle carries the remover's base** (the design's "later, not here"): the stretch the remover
  saw could then be told from what came after even when its record never arrives. It changes the
  bundle's format.

### What else stays open

From the design's §2.5, unchanged: until the first look the stretch is not bound, and the server
decides when that look happens; a device without a look cannot take over; when no device can take
over the last resort remains; a refuted head, a server that went back and finding B1 are untouched;
a member that takes over in bad faith can drop a key change another member started.

From the audit, recorded and not changed:

- **The server chooses which devices have no look** (F4). One made-up "pruned" answer, or a stretch
  it makes longer than one read, ends a device's look for good; that device then cannot take over
  and accepts a taker's signature without a check of its own. A server that does this to every
  device holds the vault as before this decision.
- **A server can leave an automatic taker stuck** (F7): it takes the rotation, loses the answer and
  never lists the bundle; the device gives its change up and stays in `keyChangeUnverified` until
  sync is turned off and joined again. This existed for a removal a person asked for; now a device
  can reach it without anyone having asked.
- **A taker whose pull is stopped may not send its record** (F8, not ruled out by reading). Its
  change then waits like any unfinished one and another device takes it over after its own wait.
  Each such turn costs one of the server's 32 kept rotations in 30 days; a device makes at most one
  automatic takeover in seven days and tries at most once an hour.
- **A removal that takes over removes whoever the request names**, not only the device that did not
  finish (F9). The plan and the consent name them all.
- **Log lines that name a device** (F9, older than this work): `engine/pull.rs` logs a full device ID
  when a chain forks, `rekey/pickup.rs` its first eight hex digits. No key or token is logged.
- **The delay is not a secret.** It is a hash of the device ID and the epoch; whoever knows the IDs
  knows which device goes first. It spreads honest devices out and protects nothing.
- **A copied profile carries the seven-day mark** of its last automatic takeover. It can only make
  that copy wait longer.
- **Tests that stand in for the real thing.** The verifying side is still tested with a hand-made
  taker (`takeover_by`); "a stretch longer than one read" with a limit of no pages; the quit test
  covers three points of the takeover, not every one.

## Checks owed on real devices

Everything above was run as tests against the in-memory sync server. Nothing was tried on two real
devices against a real server.

- A removal whose maker is switched off before it signs, two other devices left running for more
  than a day: the takeover happens, nothing is shown, a device can be paired again.
- The same with one device on version 1.6.0: it waits, shows "update Moony", and goes on after the
  update with nothing lost.
- The waiting panel after two days on the computer and the phone, with and without the button, and
  the removal it opens.
- The translations of the new texts in the eight locales other than Czech and English.
- The waiting panel was never seen in the running app, on the computer or the phone: its state needs
  a key change that has waited two days. Its texts and the choice between its three forms are tested
  as functions.
