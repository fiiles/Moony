# Device sync: what a person meets — six states, no skip dialogs, a shorter removal dialog, the device list as the record — design

Date: 2026-11-21. Status: **approved by the owner on 2026-11-21**: every recommendation of §0 and
§8 as written (S1 with S1a and S1b, S2 with S2a at 3 days, S3 with "Je moje" only in the device
list, S4 with the four boxes). Nothing here is built; this branch (`spec/sync-ux-simplify`, cut from
`fix/sync-audit-2` at `1ef66c0f`) holds only this document. Sync stays behind
`feature::RELEASED = false`; what the owner approves lands before the flag is turned on, and is
built on `fix/sync-audit-2`. The takeover this document first relied on was parked by the owner
the same day; the last paragraph of §11 says what that changed here. A reader
who was asked to plan the build from this document alone raised eight questions; §11 says how
each was settled. None of them was the owner's to answer.

Sources: an independent review of 2026-11-21 of everything a person can meet in sync (kept
outside this repository; "the review"), whose first four proposals this design works out; the
code and texts of `feat/sync-takeover` at `bb15247c`; ADR 0027, 0032 and 0034; the phase-5
revision (`2026-11-16-device-sync-phase-5-revision-ux.md`, "the revision"); the audit-2 design
(`2026-11-20-sync-audit-2-fixes-design.md`). The review's fifth proposal, a takeover of a
change of the device list its maker never finished, was designed separately and is parked; the
waiting panel that `fix/sync-audit-2` rewords in its place is taken as given.

The owner's goal, in his words: sync should feel as little technical as possible. The review
found the ordinary path short and plain, and everything unusual written in the words of the
mechanism: about 170 situations an honest person can meet, 24 problem texts, three buttons that
replace this device's data, and several decisions a person has no way to judge.

Rule used throughout, from the revision's §6: say what happened in one sentence, say that the data
on this device are fine where that is in doubt, and offer one button; where there is none, say
that Moony keeps trying. Added here: **a text in the open describes the person's situation; how
sync works inside is behind "Podrobnosti" (Details)**; and **nothing is removed, and nothing
stops syncing, that the person was not shown by name**.

Texts: Czech is binding, English is the source for the other eight locales. Key names are
proposals; the builder may rename them.

## 0. What the owner decided

All seven rows were approved as recommended. With them the owner's ruling of 2026-11-17 (the
server out of reach reads red from the first failed round) is replaced by S1a, and the
alternative ADR 0027 rejected ("accepting a change as lost after a time without the person") is
adopted by S2; the build records both in an ADR.

| # | Change | Recommended | What it costs |
|---|---|---|---|
| S1 | Six person-level states; one "repair"; today's texts behind "Podrobnosti" (§2) | Yes | No protection. The name of a device that made a change this one cannot verify, and which of three causes stopped incoming changes, are one tap away |
| S1a | Tone of the "waiting" state | Neutral; red only when the person has something to do | Reverses the owner's ruling of 2026-11-17 (red from the first failed round) |
| S1b | An internal error waits a day before "repair" is offered | Yes | A device that really needs a repair shows "Moony keeps trying" for its first day |
| S2 | A held change is skipped by the device itself, then filled in from a later copy of the data; no dialog (§3) | Yes | Reverses a rejection recorded in ADR 0027. A sync server that withholds one change no longer needs the person's click to make a device carry on without it |
| S2a | How long a change is held before that | 3 days (today the person may skip after 14) | A server has to withhold for 3 days instead of 14 |
| S3 | Removal dialog: one question; reasons and who-added-whom behind "Podrobnosti"; "Je moje" only in the device list (§4) | Yes, with two things kept in the open (§4.2) | "Je moje" is one trip away in a rare case |
| S4 | Device list as the record; boxes only for security cases (§5) | Yes, with four boxes kept, not two (§5.3) | The person no longer confirms having read a notice; opening Settings → Sync counts |

Each change stands alone: any of them can be approved or rejected without the others. Where two
touch (the "Zkontrolujte" row text serves S3 and S4), the section says so.

## 1. Goals, non-goals, anti-goals

Goals: a person who never learns how sync works can tell, on every surface, which of a handful of
situations they are in and what, if anything, to do; no question is asked that the person cannot
answer from what they know (which devices are theirs, whether they still have one, whether they
have their recovery kit).

Non-goals: the setup and pairing path; the Recovery Kit screens; the "Data jsou zpět" decision
after a Kit join; the takeover; turning sync off and deleting synced data; the refusals of
`validation.sync…` other than the three named in §6; the glossary violations of §7 (listed, not
designed).

Anti-goals, any of which makes the result a failure even if every text is shorter:

- a simpler screen that removes a device, or lets one drop out of sync, without naming it;
- a status that reads "synced" while this device is knowingly missing something and says so
  nowhere;
- a cause that can no longer be found at all by someone who looks for it (a self-hoster with a
  faulty server).

## 2. Change 1: six states

### 2.1 Today

`SyncStatus` carries a phase and at most one of 23 problems (`SyncProblem`; a 24th text belongs
to a variant of one of them). Three surfaces read it: the status row and problem panel of
Settings → Sync (`SyncStatusCard`, `SyncProblemAlert`; phone `SyncStatusBlock`), and the top
bar's "Stav dat" popover (`SyncStatusSection`). The label is one of "Synchronizace pozastavena",
"Chyba synchronizace", "Čeká se na změnu z jiného zařízení", "Server mimo dosah" or
"Nesynchronizováno {n} dní", and the panel shows the problem's own text.

Three buttons end in replacing this device's data after a backup:

| Button | What it does | Offered for |
|---|---|---|
| Opravit toto zařízení | Reinstalls change tracking, sends what waits, replaces. Replaces nothing if anything could not be sent | `captureBroken` |
| Synchronizovat toto zařízení znovu | Sends what it can, replaces; what it could not send stays only in the backup, after the person agreed to the numbers | `undecryptable`, `invalidChain`, `missingParent`, `quarantined`, `internal`; and after a repair that could not send everything |
| Připojit znovu | Turns sync off here, then the join: needs another device or the Recovery Kit; this device comes back as a new device | `unauthorized`, `keyNotGiven`, `keyChangeUnverified`; a wait of more than a day |

Read from the code, not visible to the review:

- Repair and re-sync end in the same replace (the device keeps its name, credentials and trust
  store and gets a new ID vouched for by the old one). They differ only in what happens to
  changes that cannot be sent. They are one action with one question.
- Connecting again is a different action. It cannot be folded into "repair" without a button
  that sometimes needs a second device and sometimes does not.
- A re-sync does not always clear what it is offered for. It takes over the copy's own marks, so
  a held device chain (`quarantined`) or an unreadable change above the copy's position comes
  back on the next round, and the button is offered again.
- The offer of a re-sync after a failed repair lives in the screen's memory only: after a
  restart the panel shows "Opravit" alone, which fails the same way again.
- `internal` covers any local failure of a round and clears on the next good round; today it
  shows a data-replacing button at once.
- `missingParent` is no longer produced; its text and button remain.

### 2.2 Approaches

1. **Six states, two actions (recommended).** The review's six states. "Opravit" and
   "Synchronizovat znovu" become one "Opravit toto zařízení"; "Připojit znovu" stays, for the one
   state that needs it.
2. *Five states, one action.* "Opravit" would also cover connecting again. One button fewer, but
   its dialog would have to explain in which case another device is needed. Rejected: it hides a
   difference the person has to act on.
3. *Keep the 24 texts, reword each.* No structural change and no code beyond texts; the person
   still reads the mechanism, and the three surfaces still decide separately what to show.
   Rejected: it is today's design with nicer words.

### 2.3 The states

| # | State | Tone | The person | Button |
|---|---|---|---|---|
| 1 | In order | as today | does nothing | Synchronizovat |
| 2 | Waiting | neutral (S1a) | does nothing; Moony keeps trying | none, or "Zkusit znovu" |
| 3 | Update Moony | red | updates the app | desktop: the app's own update action (the updater it already has); phone: none, the store updates it |
| 4 | Connect this device again | red | connects it again, with another device or the kit | Připojit znovu |
| 5 | Repair this device | red | confirms one repair | Opravit toto zařízení |
| 6 | Server or account | red | acts outside this device, or asks whoever runs the server | per reason |

The tone follows one question: does the person have something to do. State 2 has a single late
form where they do: a wait for another device that has lasted a day shows the waiting panel,
which asks them to open Moony on that device, and reads red. It has no button.

A device another one removed, and a device that left, are not states of running sync: sync is
off there and the existing notice says so (unchanged).

One function turns a `SyncStatus` into a state, a label, the sentence in the open, the button and
what "Podrobnosti" shows; the status row, the panel, the popover and the phone all use it. It
reads the status and, for a held change, the list of held changes the panel already fetches
(`HeldGapView`: the device, since when, until when). A new
`SyncProblem` must fail to compile until it is placed (as `problemAction` does today). The
backend's order of precedence among problems is unchanged (`status.rs`), so a held device chain
still outranks a missing change and a server cannot hide the one behind the other (ADR 0027).

### 2.4 Every status, mapped

"Open" is what the person reads without tapping; "Details" is what moves behind "Podrobnosti".
Text keys are today's unless marked *new* (wording in §2.5).

| Status today | State | Label | Open | Button | Details |
|---|---|---|---|---|---|
| no problem, idle | 1 | Synchronizováno | | Synchronizovat | |
| a round running | 1 | Synchronizuji… | | | |
| `firstUpload` | 1 | Nahrávám první kopii | `setup.done.body` | | |
| documents and photos uploading | 1 | Nahrávám dokumenty a fotky | | | |
| `keyRotated`, before the waiting panel | 1 | Synchronizuji… | | | |
| `removalPending` | 2 | Dokončuji odebrání zařízení… | | | |
| a round longer than 60 s | 2 | Synchronizace trvá déle než obvykle | | Zkusit znovu | |
| `offline`, `relayError`, `rateLimited`, under 7 days | 2 | Server mimo dosah | `status.unreachableNote` | Zkusit znovu | the problem's text |
| `secureStorage` | 2 | Synchronizace čeká *new* | `status.problem.secureStorage` | Zkusit znovu | |
| `keyChangeWaiting`, this device's own change | 2 | Dokončuji odebrání zařízení… | `status.wait.ownChange` *new* | | `status.problem.keyChangeWaitingOwn` |
| `keyChangeWaiting` for another device's change, under a day | 2 | Čeká se na jiné zařízení *new* | `status.wait.otherDevice` *new* | | `status.problem.keyChangeWaiting` |
| a change of another device unverified for a day or more (`waitingForRemover`) | 2, now asking for the person (red) | Čeká se na jiné zařízení | `problem.waiting.title` + `problem.waiting.body`, as `fix/sync-audit-2` rewords them | none | |
| `gap`, `clockAhead` (a held change) | 2 | Čeká se na jiné zařízení | §3.4 | | §3.4 |
| `internal`, less than a day old (S1b) | 2 | Synchronizace čeká | `status.problem.internal` + `status.wait.keepsTrying` *new* | Zkusit znovu | |
| `newerSchema` | 3 | Aktualizujte Moony *new* | `status.problem.newerSchema` | update action | |
| `unauthorized`, `keyNotGiven`, `keyChangeUnverified` | 4 | Připojte toto zařízení znovu *new* | `problem.rejoin.title` + `problem.rejoin.body` *reworded* | Připojit znovu | `problem.rejoin.why` *new key, today's sentence*; `problem.rejoin.by`; for `unauthorized` its text |
| `captureBroken` | 5 | Synchronizaci je potřeba opravit *new* | `problem.repair.here` *new* | Opravit toto zařízení | `status.problem.captureBroken` |
| `internal`, a day old or more | 5 | the same | `problem.repair.stopped` *new* | Opravit toto zařízení | `status.problem.internal` |
| `undecryptable`, `invalidChain`, `quarantined` | 5 | the same | `problem.repair.incoming` *new* | Opravit toto zařízení | the problem's text; for `quarantined` also the devices whose row carries "Změny pozastaveny" |
| the same problem again after a repair (§2.6) | 6 | Problém se serverem *new* | `problem.repairFailed` *new* | none | the problem's text; `details.lastResort` *new* |
| `offline`, `relayError`, `rateLimited`, 7 days or more | 6 | Nesynchronizováno {n} dní | `status.problem.offline`; on an own server + `problem.server.askOperator` *new* | Zkusit znovu | the problem's text |
| `lapsed` | 6 | Synchronizace pozastavena | `alert.lapsed.*` (unchanged) | Obnovit (Moony cloud, desktop) | |
| `vaultGone` | 6 | Problém se serverem | `alert.vaultGone.text` | Vypnout synchronizaci · Zkusit znovu | `status.problem.vaultGone` |
| `quotaExceeded` | 6 | Problém se serverem | `problem.server.full` *new*; on an own server + `problem.server.askRoom` *new* | none | `status.problem.quotaExceeded` |
| `snapshotTooLarge` | 6 | Problém se serverem | `status.problem.snapshotTooLarge` | none | |
| `serverWentBack` | 6 | Problém se serverem | `problem.server.wentBack` *new* | none | `status.problem.serverWentBack` (how to bring the devices back together) |
| `missingParent` | no longer produced: its text, its place in `offersResync` and the variant are removed | | | | |

Two rows share the label "Dokončuji odebrání zařízení…" on purpose: both are this device
finishing its own change, first waiting for the server, then for the changes from before it.
The one-day boundary and the device the panel names are today's (`view::WAITING_AFTER_SECS`,
`waitingForRemover`).

Labels that go: "Chyba synchronizace" / "Zastaveno" (`indicator.error`, `phone.row.error`),
"Čeká se na změnu z jiného zařízení" (`indicator.waiting`, `phone.row.waiting`). "Synchronizace
pozastavena" / "Pozastaveno" stays for a lapsed subscription only.

Three quiet lines can accompany any state, under the status row, never as a box: this device's
clock note (`status.clockAhead`, reworded below; today a box), the missed-changes line of §3.4,
and the documents-and-photos lines (unchanged).

### 2.5 Texts

Labels (`indicator.*`; the phone's row uses the same words unless given):

| Key | Czech | English |
|---|---|---|
| `indicator.waitingDevice` | Čeká se na jiné zařízení | Waiting for another device |
| `indicator.waitingHere` | Synchronizace čeká (phone row: Čeká) | Sync is waiting (phone row: Waiting) |
| `indicator.update` | Aktualizujte Moony | Update Moony |
| `indicator.connectAgain` | Připojte toto zařízení znovu (phone row: Připojte znovu) | Connect this device again (phone row: Connect again) |
| `indicator.repair` | Synchronizaci je potřeba opravit (phone row: Potřebuje opravit) | Sync needs repairing (phone row: Needs repairing) |
| `indicator.server` | Problém se serverem | Server problem |

Sentences:

| Key | Czech | English |
|---|---|---|
| `status.wait.ownChange` | Moony to dokončí sama. Data na tomto zařízení jsou v pořádku. | Moony finishes this by itself. The data on this device are fine. |
| `status.wait.otherDevice` | Jiné vaše zařízení dokončuje změnu seznamu zařízení. Zatím nic dělat nemusíte. | Another of your devices is finishing a change of the device list. You don't need to do anything yet. |
| `status.wait.keepsTrying` | Moony to zkouší dál. | Moony keeps trying. |
| `problem.rejoin.body` | Samo se už nepřipojí. Data v něm jsou v pořádku, jen se nesynchronizují. | It can't reconnect by itself. The data on it are fine; they just don't sync. |
| `problem.rejoin.why` (Details; the first sentence of today's body) | Bylo dlouho bez spojení, nebo se mezitím změnilo, kdo má k datům přístup. | It was offline for a long time, or who can access the data changed meanwhile. |
| `rejoin.description` | Synchronizace se na tomto zařízení vypne a data tady zůstanou. Pak ho připojíte znovu: potřebujete k tomu jiné své zařízení se synchronizací, nebo záchrannou sadu. Data tohoto zařízení se po zálohování nahradí synchronizovanými. Změny, které odsud neodešly, zůstanou v záloze. | Sync will be turned off on this device and your data stays here. Then you connect it again: you need another of your devices with sync, or your recovery kit. This device's data is replaced by the synced data after a backup. Changes that didn't leave this device stay in the backup. |
| `problem.repair.title` | Synchronizaci na tomto zařízení je potřeba opravit | Sync on this device needs repairing |
| `problem.repair.here` | Synchronizace se tu porouchala. Data jsou v pořádku, ale dokud ji neopravíte, nejdou tu ukládat změny. | Sync broke on this device. Your data are fine, but until you repair it, changes can't be saved here. |
| `problem.repair.stopped` | Synchronizace se tu zastavila a sama se neobnovila. Data na tomto zařízení jsou v pořádku. | Sync stopped on this device and did not recover by itself. The data on this device are fine. |
| `problem.repair.incoming` | Změny z jiného zařízení se tu nepodařilo bezpečně načíst. Data na tomto zařízení jsou v pořádku. | Changes from another device couldn't be read safely here. The data on this device are fine. |
| `repair.description` | Moony uloží zálohu dat tohoto zařízení, odešle změny, které ještě čekají, a pak data tohoto zařízení nahradí synchronizovanými daty. | Moony saves a backup of this device's data, sends the changes still waiting, and then replaces this device's data with the synced data. |
| `repair.unsent.title` | Některé změny se nepodařilo odeslat | Some changes couldn't be sent |
| `repair.unsent.body` (plural) | {{count}} změn z tohoto zařízení se nepodařilo odeslat na synchronizační server. Když budete pokračovat, zůstanou jen v záloze. | {{count}} changes from this device couldn't be sent to the sync server. If you continue, they stay only in the backup. |
| `repair.unsent.confirm` | Opravit přesto | Repair anyway |
| `problem.repairFailed` | Oprava nepomohla. Chyba není v tomto zařízení, ale v synchronizovaných datech na serveru. Data tady jsou v pořádku. | The repair didn't help. The fault is not on this device but in the synced data on the server. The data here are fine. |
| `problem.server.askOperator` | Pokud to trvá, obraťte se na toho, kdo server provozuje. | If it lasts, ask whoever runs the server. |
| `problem.server.full` | Na synchronizačním serveru došlo místo. Změny z tohoto zařízení čekají na odeslání. | The sync server has run out of room. Changes from this device are waiting to be sent. |
| `problem.server.askRoom` | Požádejte toho, kdo server provozuje, o víc místa. | Ask whoever runs the server for more room. |
| `problem.server.wentBack` | Synchronizační server má starší data, než která tu už byla. Na vašich dalších zařízeních mohou chybět nedávné změny. Data na tomto zařízení jsou v pořádku. | The sync server holds older data than this device has already seen. Recent changes may be missing on your other devices. The data on this device are fine. |
| `status.clockAhead` | Hodiny tohoto nebo jiného vašeho zařízení šly napřed, takže změny odsud nesou datum {{date}}. Do toho dne mají přednost před úpravami stejné položky jinde. Zkontrolujte na svých zařízeních datum a čas. | The clock of this device, or of another of yours, ran ahead, so changes from here are dated {{date}}. Until that day they win over edits of the same item made elsewhere. Check the date and time on your devices. |
| `details.toggle` | Podrobnosti | Details |
| `details.lastResort` | Když to nepomůže, vypněte synchronizaci na všech zařízeních a zapněte ji znovu ze zařízení, které má nejúplnější data. | If that does not help, turn sync off on every device and turn it on again from the device with the most complete data. |

Unchanged and still in the open: `status.unreachableNote`, `status.problem.secureStorage`,
`status.problem.newerSchema`, `status.problem.offline`, `status.problem.snapshotTooLarge`,
`status.problem.internal`, `alert.lapsed.*`, `alert.vaultGone.*`, `problem.rejoin.title`,
`problem.rejoin.button`, `repair.button`, `repair.title`, `repair.confirm`, `repair.success`.

### 2.6 One repair

"Opravit toto zařízení" opens one dialog: the description above, the numbers at stake (the
existing block: accounts, transactions, items and batches not yet sent, documents, photos), the
Moony password. Then:

1. The backup is written first, as today.
2. Change tracking is reinstalled where it was broken, and what waits is sent.
3. If everything was sent, the data are replaced and the dialog closes with the existing toast.
4. If something could not be sent, nothing is replaced yet. The dialog says how many changes
   would stay only in the backup (`repair.unsent.*`) and asks once: "Opravit přesto" or "Zrušit".
   On "Opravit přesto" the data are replaced under the consent to exactly those numbers (the
   existing consent hash; if they changed meanwhile, the dialog shows the new ones and asks
   again).

This keeps today's stop before a change is left only in a backup, and removes the second button,
the two dialogs with different promises, and the offer that a restart forgets. The backup is
kept whenever anything stayed only in it, as today. The backup, the numbers and the consent hash
are the existing ones; the two commands become one, whose "not everything was sent" is a result
with the numbers, not a refusal (the command and its types may change freely while sync is
unreleased).

**A repair that did not help is not offered again.** For the three problems of incoming changes
(`undecryptable`, `invalidChain`, `quarantined`) the device remembers that it repaired and
for which problem; a repair for broken change tracking or an internal error is not remembered
(their cause is on this device, and the sentence below would be untrue). If the same problem stands after the repair's first full round, the state is
"server" with `problem.repairFailed` and no button; turning sync off and on again from the
device with the most complete data is the way out, named in Details (`details.lastResort`). The mark is cleared by a round without that problem, and it speaks only
while the backend reports the problem it was set for: any other problem shows as itself. What gets a device
past a held device chain (`quarantined`) in general is not established by reading the code; the
builder settles it with a test before this text is final (§10).

### 2.7 "Podrobnosti"

A text toggle under the panel (desktop: a collapsible, as "Dřívější zařízení" is; phone: a row
that opens a sheet), shown whenever the state is not 1 or a quiet line is shown. The popover has
none: it shows the label, the sentence in the open and "Otevřít nastavení" for states 3 to 6.

It holds, in this order: the exact cause in today's words (the "Details" column of §2.4); the
device and the time involved where the status knows them (who made the change this device cannot
verify; since when a change is held; when the hold ends); for the states with no button, what a
person who runs their own server can do. Nothing in it is a decision; it has no buttons.

### 2.8 What it costs

- **Protection: none.** No check changes. The order in which problems outrank each other is the
  backend's and stays.
- **In the open no longer:** the name of the device that made a change this device cannot verify
  (`problem.rejoin.by`: "Změnu provedlo zařízení X, které toto zařízení nezná"); and which of
  three causes stopped incoming changes (could not be opened, could not be verified, a device's
  chain forked). All three can mean a faulty or dishonest server. A person who would have acted
  on those words can still find them; a person who would not is no longer asked to read them.
- **Data: none.** The single repair asks before any change is left only in a backup.
- **S1a.** The owner ruled on 2026-11-17 that the server out of reach reads red from the first
  failed round. With states that mean "do nothing" and states that mean "do something", red on a
  train ride says the wrong one. Recommended: state 2 neutral; "Nesynchronizováno {n} dní" (7
  days) red as today. *No* means: state 2 stays red and only the words change.
- **S1b.** *No* means `internal` shows "Opravit" at once, as it shows "Synchronizovat znovu"
  today.
- **Build:** one shared function and its tests, the merged repair in Rust, the Details toggle on
  two shells. 26 new strings and 4 reworded, each in ten locales; 12 removed.

## 3. Change 2: a held change without a dialog

### 3.1 Today

Each device numbers its changes. When a later change of device A reaches device B and an earlier
one has not (`gap`: `missing`, or `parent` when a change refers to a row no change brought), B
holds A's changes from that point on, keeps applying everyone else's and keeps sending its own.
A change dated more than ten years ahead is held the same way (`clockAhead`). After 14 days the
panel offers "Přeskočit…": a dialog with the password that says the change is lost if no device
has it and that changes depending on it may need skipping too.

Read from the code:

- **What a skip loses, and where.** Only this device goes without the skipped change; the other
  devices keep it. The skip is recorded (`sync.skipped_miss`), this device's later copies of the
  data carry that mark so nobody restores from them, and when a device that has the change
  uploads a clean copy, this device **fills the miss in by itself** (`heal_missed`), with no one
  asked. A change that turns up after its skip is not applied; only a clean copy brings it.
- **When a gap is honest.** A server that acknowledged a change and did not store it, or was
  restored from an older backup; a device whose profile was copied. A device that is merely
  switched off makes no gap. An honest server does not deliver a change days late: a gap older
  than a day is, on an honest server, permanent.
- **Nothing shows a skip afterwards.** No text, no line.
- **ADR 0027 rejected this change by name**: "accepting a change as lost after a time without
  the person".
- A full re-sync does not reliably clear a gap (the same changes are pulled again when they lie
  above the copy's position).

### 3.2 Approaches

1. **The device skips by itself and fills in later (recommended).** After the hold has lasted
   N days the device does what the dialog's "Přeskočit" does today, without the person; the miss
   is filled in from a clean copy when one exists. While a miss stands, a quiet line says so.
2. *Keep the dialogs, reword them.* No engine change and ADR 0027 stands. The person still
   answers a question nobody can answer from the screen ("the change is lost if no device has
   it": which device has it?), and still types a password to do so.
3. *Never skip.* The hold lasts until the server prunes (30 days after a copy) and forces a
   restore that happens to fill the gap. A's changes do not reach B for weeks, and what a held
   device shows at that point is the text for a damaged copy (ADR 0034 lists it as left).
   Rejected.
4. *Fold it into "repair".* A repair does not clear a gap (§3.1). Rejected.

### 3.3 The rules

1. A held change (`missing`, `parent`, `ahead`) is skipped by the device itself once it has been
   held for **N days** (S2a: 3). The skip is today's `skip_missing_change`: same record, same
   mark in the copies this device uploads, same filling-in. A round skips every device's hold
   that has lasted N days, one hold per device as today; what that device holds next starts its
   own wait, except under rule 4.
2. Not while a held device chain (`quarantined`) or `serverWentBack` stands: today no skip is
   offered then, and the automatic one does not happen then.
3. **The N days are real days.** Today the wait compares the hold's first sighting with this
   device's clock, so a clock set forward would skip at once; that was harmless while a person
   had to confirm. The automatic skip must not be brought forward by a change of this device's
   clock. The sync server is not changed for this. The default: the device counts the distinct
   days of its own calendar on which a round found the hold standing, and skips when that
   count has reached N and N days have passed since the first sighting, so one jump adds one
   day at most. A device opened once a week therefore skips at its third opening. The builder may choose another
   device-side measure that passes the same test: a forward jump does not skip.
4. A change held for a parent soon after a skip is skipped at once (today: may be skipped at
   once); today's bound on "soon" (14 days after the skip, and only a skip made on this device)
   stays.
5. A device whose every change is dated more than ten years ahead loses one change per N days
   on the others, as today it would per confirmed skip. The line of §3.4 points at its clock.
6. The dialogs, their buttons, the password for this, the command the dialog called and
   `validation.syncGapNotSkippableYet` go.
7. An ADR records the change against ADR 0027's rejected alternative.

### 3.4 What the person sees

| When | Where | Czech | English |
|---|---|---|---|
| A change of A is held (missing or parent) | state 2, label "Čeká se na jiné zařízení", in the open (`status.wait.heldChanges`) | Část změn ze zařízení {{device}} sem zatím nedorazila. Všechno ostatní se synchronizuje a Moony to zkouší dál. | Some changes from {{device}} haven't arrived here yet. Everything else syncs, and Moony keeps trying. |
| A change of A is held for its date | the same (`status.wait.heldDate`) | Změna ze zařízení {{device}} má chybné datum, a proto se tu zatím nepoužila. Zkontrolujte na zařízení {{device}} datum a čas. | A change from {{device}} carries a wrong date, so it hasn't been used here yet. Check the date and time on {{device}}. |
| Either, in Details | today's text for the hold (`alert.gap.missing`, `alert.gap.waiting`; for a date `alert.clockAhead.text` or `.textFar`), then `details.heldUntil` | Pokud do {{date}} nedorazí, Moony bude pokračovat bez nich a doplní je později z kopie dat. | If they haven't arrived by {{date}}, Moony carries on without them and fills them in later from a copy of the data. |
| After the skip, while the miss is not filled in | a quiet line under the status row, state 1 (`status.note.missed`); in the open for 30 days, in Details as long as the miss stands | Část změn z jiného zařízení se sem nedostala. Moony je doplní sama, jakmile je nahraje některé z vašich zařízení. | Some changes from another device didn't make it here. Moony fills them in by itself once one of your devices uploads them. |
| The miss is filled in | the line goes | | |

No button, no dialog, no password. `status.problem.gap` stays as a Details text;
`status.problem.clockAhead` (which promises a manual skip) goes.

The review asked whether "open Moony on that device" would help. Before the skip, no: the
missing change is not re-sent. After it, yes, indirectly: that device's next copy of the data
fills the miss in. The texts therefore ask for nothing, except to check a clock.

### 3.5 What it costs

- **On an honest server, no data.** What a skip leaves out is either on another device, and is
  filled in without anyone acting, or on no device, and was lost before the skip. The person's
  confirmation never changed which.
- **Against a dishonest or faulty server.** Today a server that withholds one change of A makes
  B show "waiting" for as long as it likes; B carries on without the change only if the person
  agrees. With this change B carries on by itself after N days and reads "Synchronizováno" with
  the quiet line under it, until a clean copy fills the miss in. The server chooses which copies
  it serves, so it can also delay that. What is given up is the person's refusal: the power to
  leave A's later changes unapplied rather than apply them without the withheld one. The review's
  point, which this design accepts, is that the person cannot tell when to use it. A server that
  withholds can already withhold everything; this does not let it read or forge anything.
- **Something gained:** a skip leaves a visible trace for the first time.
- **S2a.** 3 days: the person sees a state they can do nothing about for three days, not
  fourteen; nothing is lost on an honest server by the shorter wait (§3.1). *14* keeps today's
  number. *No to S2* means approach 2: the dialogs stay and get the review's wording
  ("Tyto změny se nepodařilo získat. Pokračovat bez nich? Pokud je nemá žádné jiné zařízení, jsou
  ztracené.").
- **Build:** the trigger in the engine with rule 3, the line, removal of two dialogs on two
  shells. 4 new strings; 17 removed (the `skipGap` group, the skip buttons and dates, one
  refusal, one problem text).

## 4. Change 3: the removal dialog

### 4.1 Today

One screen (desktop dialog, phone sheet), top to bottom: the title; what removal means; "these
keep syncing" with a list; "these also stop syncing" with a reason per device and "Je moje" on
some; "you added these from X (or from them)" with a checkbox per device, a line of who added
each and when, and a note that the ones added in the last 30 days start ticked; "have it with
you? just turn sync off on it"; a sentence about the recovery kit (four variants); the password.

Read from the code:

- **The ticks count whether or not they are on screen.** The dialog's starting ticks are applied
  when it opens and sent with the confirmation. A device ticked by default is removed even if
  the person never saw its row. Putting the checkboxes behind a toggle, as the review proposed,
  would remove devices nobody was shown.
- **A device that "also stops syncing" was already left out** before this removal (the list
  marks such a device "Zkontrolujte"). The removal is the moment it stops getting data. Afterwards it
  has to be connected again: another device or the kit at hand, its data replaced after a
  backup.
- **"Je moje" exists in three places** (the list row, this dialog, a notice) and only for one of
  the three reasons (added by a device that has since left). It needs no password, cannot be
  undone, and a confirmed device is trusted for good and its own changes of the device list
  count again.
- The ticked-by-default rule is the owner's decision D3 of the audit-2 design (a thief's device
  is recent by nature). It stays.
- A new recovery kit after the removal, when the plan says so, is not optional: the person
  cannot leave the kit step without printing, saving or copying it.

### 4.2 Approaches

1. **One question, and two things that stay in the open when they apply (recommended).** In the
   open: the question, what removal means, who keeps syncing, the password. Only when they
   apply: the devices that would be removed with it, each with its checkbox and the date it was
   added; one line naming any device that stops syncing; one line that a new recovery kit
   follows. Behind "Podrobnosti": every reason, who added whom, why some boxes start ticked, the
   "have it with you" hint, why the kit is replaced. "Je moje" is not in the dialog.
2. *Everything else behind the toggle, as the review proposed.* The shortest screen. It removes
   devices and lets devices drop out without naming them (§4.1). Rejected: it is the first
   anti-goal.
3. *Keep "Je moje" in the dialog, hide only the reasons.* One tap instead of a trip to the list.
   But it asks for a confirmation that cannot be undone inside a destructive dialog, at the
   moment a person may be hurrying because a device was stolen, and with less to recognise the
   device by than its row in the list shows. Offered as the alternative to S3 for "Je moje".

### 4.3 The dialog

```
Odebrat zařízení iPhone?

iPhone přestane dostávat nová data a nebude moct nic měnit.
Co už v něm je, tam zůstane; chrání to heslo do Moony.

Synchronizovat dál budou: MacBook (toto zařízení), iPad.

  — only when the removed device added others —
Ze zařízení iPhone byla přidána další zařízení. Odebrat i je?
  [x] Pixel            Přidáno 3. 11. 2026
  [ ] Tablet           Přidáno 12. 5. 2026

  — only when a device drops out —
Synchronizovat se přestane i zařízení Starý iPad.
Co z toho je vaše, potvrďte nejdřív v seznamu zařízení tlačítkem „Je moje“.

  — only when the kit is replaced —
Hned potom si uložíte novou záchrannou sadu. Dřívější přestane platit.

▸ Podrobnosti

Heslo do Moony  [            ]
                              [Zrušit]  [Odebrat 2 zařízení]
```

Rules:

- Every device a confirmation removes is named in the open with its tick, and the confirm button
  counts them when there is more than one ("Odebrat 2 zařízení").
- Every device that stops syncing with the removal is named in the open. The second sentence is
  shown only when one of them can be confirmed.
- The "keep syncing" line follows the ticks (the plan is reloaded on a tick, as today).
- Phone: the same content in the sheet, the toggle as a row that unfolds in place.

| Key | Czech | English |
|---|---|---|
| `remove.title`, `remove.body`, `remove.bodyMany`, `remove.stays`, `remove.thisDevice` | unchanged; the staying devices are joined by commas on the line | |
| `remove.alsoAsk` (replaces `remove.added`) | Ze zařízení {{name}} byla přidána další zařízení. Odebrat i je? | Other devices were added from {{name}}. Remove them too? |
| row under a checkbox | `remove.addedRowNoIssuer` (unchanged): Přidáno {{date}} | Added on {{date}} |
| `remove.dropsLine` (plural by count) | Synchronizovat se přestane i zařízení {{names}}. / Synchronizovat se přestanou i zařízení {{names}}. | {{names}} will also stop syncing. |
| `remove.dropsKeep` | Co z toho je vaše, potvrďte nejdřív v seznamu zařízení tlačítkem „Je moje“. | If one of them is yours, confirm it in the device list first, with “It's mine”. |
| `remove.kit.replaced` | Hned potom si uložíte novou záchrannou sadu. Dřívější přestane platit. | Right after, you'll save a new recovery kit. The earlier one stops working. |
| `remove.details` | Podrobnosti | Details |
| `remove.confirm` | unchanged: Odebrat zařízení | Remove device |
| `remove.confirmMany` (plural) | Odebrat {{count}} zařízení | Remove {{count}} devices |

Behind "Podrobnosti", in today's words: `remove.drops` with `remove.dropReason.*` per device;
`remove.addedRow` per added device (who added it); `remove.recentNote`; `remove.inHand`;
`remove.kit.creatorRemoved`, `.cloud`, `.missing` (why the kit is replaced) and `.notUpdated`.
`remove.keep` goes (the list's `devices.check.keep` stays).

Because "Je moje" now lives only in the list, the row of such a device has to say what is at
stake in words a person can answer. This replaces `devices.check.lateVouch`,
`devices.check.lateVouchNoName` and `devices.check.keepNote`:

| Key | Czech | English |
|---|---|---|
| `devices.check.lateVouch` | Přidalo ho zařízení {{by}}, které už ve vaší synchronizaci není. Poznáváte ho? Dokud ho nepotvrdíte, při příštím odebrání zařízení se přestane synchronizovat. | {{by}} added it, and {{by}} is no longer in your sync. Do you recognise it? Unless you confirm it, it stops syncing the next time you remove a device. |
| `devices.check.lateVouchNoName` | Přidalo ho zařízení, které už ve vaší synchronizaci není. Poznáváte ho? Dokud ho nepotvrdíte, při příštím odebrání zařízení se přestane synchronizovat. | It was added by a device that is no longer in your sync. Do you recognise it? Unless you confirm it, it stops syncing the next time you remove a device. |

### 4.4 What it costs

- **Protection: none**, given the two rules of §4.3. The reasons and who-added-whom are one tap
  away.
- **"Je moje" is a trip away.** In the rare case that one of the person's own devices is about
  to drop out (it was added by a device that has since left, and this device never saw it
  before that), the person closes the dialog, confirms the device in the list and starts the
  removal again. If they do not, that device has to be connected again. Against that: the
  confirmation is permanent, and the list is where the device can be recognised.
- **Build:** texts and layout on two shells; no wire change. 6 new strings, 2 reworded, 3
  removed.

## 5. Change 4: the device list is the record

### 5.1 Today

Changes of the device list are told three times: as a box in Settings → Sync that stays until
"Zavřít" (another device removed devices; another device made a new recovery kit; a device was
added), as a line in the top bar's popover, and in the device list itself, which already says
"Přidáno {date} ze zařízení {name}", "Připojeno záchrannou sadou {date}", "odebráno {date}
zařízením {name}", and in the kit's row "Vytvořena {date} na zařízení {name}".

Read from the code and the earlier designs:

- The removal box is one slot: a second change before "Zavřít" overwrites the first. The list
  has a row per device.
- The revision's threat table lists, as the things that let a person detect an intruder: the
  notice of a device that joined with the recovery kit (for a stolen kit with a dishonest
  server, the **only** detector), the kit-was-used notice, the "Zkontrolujte" row, and the
  new-device notice. The removal notice is informational.
- A box stays until dismissed, however long that takes. A list row of a former device expires
  after 30 days. Nothing marks a row as new.
- The list's "Přidáno {date}" shows a date the added device wrote itself; the removal dialog
  deliberately shows the date this device first verified it. The two can differ, and the first
  is under the added device's control.
- The popover has no line for the two notices that matter most after a removal: changes applied
  past a removal, and a removal that did not happen.

### 5.2 Approaches

1. **Rows, with a mark until seen (recommended).** The list is the one record. A row that is
   news carries a mark until the person has had the list in front of them, and seven days more.
   No "Zavřít". Boxes stay only where the person has to act for their security.
2. *A separate "Historie" list of events.* A real timeline, and a new store, a new surface and
   new texts for what the rows already say. Rejected.
3. *One merged "Co se změnilo" box.* Fewer boxes, still a box and a button for information the
   list holds. Rejected.

### 5.3 The rules

**What becomes a row and nothing else**

| Today's box | Where it is read instead |
|---|---|
| Another device removed devices (`notice.removal.removed`) | their rows under "Dřívější zařízení": odebráno {date} zařízením {name} |
| Another device made a new recovery kit (`notice.removal.newKit`, `.kitToo`) | the kit's row: Vytvořena {date} na zařízení {name}, with "Dřívější sada už neplatí." while it is news |
| A device was added (`notice.newDevice.added`) | its row: Přidáno {date} ze zařízení {name}, with the mark "Nové" |
| A device was added by one that has since left (`notice.newDevice.lateVouch`) | its row, which already carries "Zkontrolujte", "Je moje" and "Odebrat…" (text of §4.3) |
| A removal this device asked for, done meanwhile by another (`notice.notDone.alreadyRemoved`) | the removed devices' rows |

**What stays a box**, because the person has to act and nothing else would tell them:

| Box | Why | Change |
|---|---|---|
| The recovery kit was used and no device joined (`kit.used`) | someone else may hold the kit | none |
| A device joined with the recovery kit (`notice.newDevice.kit*`) | the only detector of a stolen kit | none |
| Changes arrived after a removal (`notice.overrun`) | a removed device may have written | reworded below |
| A removal or a new kit did not happen (`notice.notDone.changed`, `.refused`, `.kit`) | the person believes a device is gone, or a kit valid, and it is not | none |

The review named the first and third. The second and fourth are added here: the second on the
strength of the threat table, the fourth because believing a stolen device removed when it is
not is the costliest misunderstanding this screen can leave. "Data jsou zpět" and the notice on a
removed device are outside this change and stay.

**The mark**

- A device this device learned of other than by adding it itself is news; so are a removal and a
  new recovery kit made by another device.
- News is marked until Settings → Sync has been on screen with the list loaded, and for seven
  days after that. There is no button. The mark is "Nové" on an added device's row and "Nová" on
  the kit's row; a removal needs none: "Dřívější zařízení" opens by itself while it holds news,
  and the row's own line carries the date and the remover.
- A former device's row does not expire (30 days) and cannot be hidden by "Odstranit vše" while
  it is unseen news.
- The popover keeps one line per kind while there is unseen news (today's `popover.line.*`
  texts, unchanged), and gains a line for each box of the table above that has none.
- The date in "Přidáno {date}" is the day this device first verified the added device, the same
  date the removal dialog shows.

| Key | Czech | English |
|---|---|---|
| `devices.new` | Nové | New |
| `kit.newBadge` | Nová | New |
| `kit.replacedNote` | Dřívější sada už neplatí. | The earlier kit no longer works. |
| `notice.overrun` | Po odebrání zařízení {{date}} sem ještě dorazily změny, které už dorazit neměly, a Moony je použila. Pokud jste zařízení odebrali kvůli krádeži, projděte změny z posledních dní. | After a device was removed on {{date}}, changes that should no longer have arrived still reached this device, and Moony applied them. If you removed that device because it was stolen, go through the changes of the last few days. |
| `notice.overrunNoDate` | Po odebrání zařízení sem ještě dorazily změny, které už dorazit neměly, a Moony je použila. Pokud jste zařízení odebrali kvůli krádeži, projděte změny z posledních dní. | After a device was removed, changes that should no longer have arrived still reached this device, and Moony applied them. If you removed that device because it was stolen, go through the changes of the last few days. |
| `popover.line.overrun` | Po odebrání zařízení dorazily další změny. | More changes arrived after a device was removed. |
| `popover.line.removalNotDone` | Odebrání zařízení se nedokončilo. | Removing a device didn't finish. |

### 5.4 What it costs

- **Reading is assumed, not confirmed.** Today "Zavřít" shows the person saw the sentence. Now
  opening Settings → Sync counts, and the row stays marked for a week after. A person who opens
  the screen for something else and does not look at the list has, as far as Moony knows, seen
  it. This applies to information only; everything a person has to act on keeps its box and its
  buttons.
- **The new-device notice is one of the detectors** in the threat table. It keeps its reach:
  the mark and the popover line last until the list was shown, however long that takes, as the
  box did.
- **Something gained:** two changes in a row no longer overwrite each other; the two security
  boxes get a line in the top bar; the list shows a date the added device cannot choose.
- **Build:** a "first shown" time per piece of news, kept on this device beside the notices
  that exist today (no migration; a device already on the list when this lands is not news);
  the first-verified date, which the trust store already holds, and the mark on the wire
  (`SyncDevice`); the expiry rule for former rows. 5 new strings, 2 reworded; 6 removed.

## 6. Every existing text: where it goes

By group of `deviceSync.json`; a group not listed under a change is unchanged.

| Group | What happens |
|---|---|
| `indicator`, `phone.row` | §2.4, §2.5: `waiting` and `error` go; six labels added; the rest unchanged |
| `status.problem` (24 texts) | 5 stay in the open (`secureStorage`, `newerSchema`, `offline`, `snapshotTooLarge`, `internal`); 13 move to Details (`captureBroken`, `vaultGone`, `quotaExceeded`, `gap`, `undecryptable`, `invalidChain`, `quarantined`, `relayError`, `rateLimited`, `unauthorized`, `serverWentBack`, `keyChangeWaiting`, `keyChangeWaitingOwn`); 3 are shown nowhere once the state's own sentence is (`keyNotGiven`, `keyChangeUnverified`, `lapsed`) and the builder may drop them; `keyRotated` unchanged; `missingParent` and `clockAhead` go |
| `status` (other) | `unreachableNote`, `needsServer`, `lastSynced`, `neverSynced`, `pending`, `subscription`, `paidUntil`, `syncNow` unchanged; `clockAhead` reworded, a line instead of a box; `status.wait.*`, `status.note.missed` added |
| `alert.lapsed`, `alert.vaultGone` | unchanged |
| `alert.newerSchema` | goes (the label says it) |
| `alert.gap`, `alert.clockAhead` | `missing`, `waiting`, `text`, `textFar` move to Details; `skip*`, `skipFrom` go |
| `skipGap` | goes |
| `repair` | `description` loses its last sentence; `unsent.*` added; the rest unchanged |
| `resync` | goes |
| `problem.rejoin`, `rejoin` | title and button unchanged; body reworded, its old first sentence to Details as `why`; `by` to Details; `rejoin.description` reworded |
| `problem.waiting` | title unchanged; body reworded and the button removed on `fix/sync-audit-2` (not this design) |
| `problem.repair.*`, `problem.server.*`, `problem.repairFailed`, `details.*` | added |
| `remove` | §4.3: `added`, `keep` go; `drops`, `dropReason.*`, `addedRow`, `recentNote`, `inHand`, `kit.*` move to Details; `alsoAsk`, `dropsLine`, `dropsKeep`, `kit.replaced`, `details`, `confirmMany` added; title, bodies, `stays`, `thisDevice`, `addedRowNoIssuer`, `confirm`, `progress`, `toast.*`, `loadError`, `retry`, `unreachable` unchanged |
| `devices` | `check.lateVouch`, `check.lateVouchNoName` reworded; `check.keepNote` goes; `new` added; the rest unchanged |
| `notice` | `removal.*`, `newDevice.added`, `newDevice.lateVouch` go as boxes (`notDone.alreadyRemoved` too); `newDevice.kit*`, `mine`, `removeAndNew`, `notDone.changed`, `.refused`, `.kit` unchanged; `overrun*` reworded |
| `popover.line` | unchanged; `overrun`, `removalNotDone` added |
| `kit` | `newBadge`, `replacedNote` added; the rest unchanged |
| `title`, `description`, `age`, `popover` (other), `server`, `intro`, `setup`, `renew`, `turnOff`, `delete`, `danger`, `leftover`, `password`, `showKit`, `busy`, `pairing`, `join`, `phone` (other), `replace`, `codes`, `attachments`, `whatSyncs`, `protection`, `newKit`, `check`, `newKitDialog`, `removed`, `afterKit` | unchanged |

Refusals (`validation.sync…` in `common.json`, 73 texts): `syncGapNotSkippableYet` goes (§3);
`syncRepairDrainIncomplete` goes (the repair asks instead of refusing, §2.6);
`syncChangeInProgress` gives way to a new `syncWaitingForDevice` on `fix/sync-audit-2` where the
block is another device's unfinished change (not this design). The other 70 are unchanged.

All four changes together: 41 new strings, 8 reworded, 38 removed, each in ten locales (a text
with plural forms counted once; a phone-row wording that differs from the label counted on its
own; a text that only moves to Details counted as neither). The tables are binding, the counts
are a measure.

## 7. Glossary violations the review found (listed, not designed)

Against `docs/standards/i18n-glossary.md`; each is a text fix on its own.

| Text | Says | The glossary |
|---|---|---|
| `validation.syncPasswordNeeded` | "heslo k tomuto zařízení" / "this device's password" | Moony password, "heslo do Moony"; never "device password" |
| `setup.account.description`, `.number`, `.explain` | "synchronizační účet", "číslo účtu" / "sync account", "account number" | forbidden for a server the person runs themselves |
| `validation.syncVaultLimitReached` | "synchronizační účet" / "sync account" | the same |
| `validation.syncAccountNotFound` | "číslo účtu" / "account number" | the same |
| `setup.kit.differs` | names "obnovovací klíč" beside the recovery kit, a second, different term on the kit's own screen | not forbidden; the review counts it as a term the person has to tell apart |

Seen while reading for this design, same kind: `showKit.title` ("Záchranná sada synchronizace" /
"Sync Recovery Kit") and `setup.kit.file.title` ("Záchranná sada synchronizace Moony" / "Moony
Sync Recovery Kit") put "synchronizace" after the kit, which the glossary's entry for the
recovery kit rules out; the second is the printed page's heading and may be meant.

## 8. Decisions for the owner

Approved as recommended on 2026-11-21. Kept as written, for what each "no" would have meant.

- **S1.** Yes to the six states, the single repair and "Podrobnosti" (§2). *No* means the 24
  texts and three buttons stay; the dead `missingParent` text and the re-sync offer that a
  restart forgets are then fixed on their own.
- **S1a.** State 2 in a neutral tone. *No* keeps the ruling of 2026-11-17: red from the first
  failed round.
- **S1b.** `internal` waits a day before a repair is offered. *No* offers it at once.
- **S2.** Yes to the device skipping by itself and filling in later (§3). *No* keeps the two
  dialogs, reworded (approach 2), and ADR 0027 as it stands.
- **S2a.** 3 days. *14* keeps today's number.
- **S3.** Yes to the dialog of §4.3, with "Je moje" only in the list. *No to the whole* keeps
  today's dialog. *No to "Je moje" only* keeps that one button in the dialog on the "stops
  syncing" line (approach 3). The review's fuller version (the checkboxes behind the toggle) is
  not offered: it removes devices unseen.
- **S4.** Yes to the list as the record (§5), with the four boxes of §5.3. *No* keeps the boxes;
  the list's date and the two missing popover lines are then fixed on their own. *Two boxes
  only*, as the review wrote it, means a device that joined with the recovery kit and a removal
  that did not happen are told by a row and a mark alone; not recommended.

## 9. Not in this design

- The takeover (its own design, parked). The waiting panel as `fix/sync-audit-2` rewords it is
  used as given.
- "Data jsou zpět" after a Kit join: the review counts it among the decisions a person cannot
  judge; it holds back everything this device sends until answered and has no time limit.
- The other "Zkontrolujte" reasons (`unverified`, `copy`, `issuerRemoved`) and their texts.
- The setup path (connection code, 95 characters, six digits) and that Moony cloud is not
  available yet.
- `snapshotTooLarge` has no way out for the person today, and gets none here.
- Found while reading, each a fix on its own: the header comment of `chain/gaps.rs` says the
  server cannot prune while a change is held (the server prunes by age and by the newest copy
  alone); "Připojit znovu" turns sync off first, which drops the list of changes not yet sent,
  so the join that follows counts none of them as left only in the backup, although the data
  themselves are in it.

## 10. Tests, and what is left to the builder

Tests that must exist:

- The state function: every `SyncProblem` and every flag of §2.4 gives the state, label,
  sentence and button of the table, on the three surfaces; a problem not placed fails to
  compile.
- Repair: everything sent replaces without a second question; something unsent asks once and
  replaces nothing until answered; "Zrušit" leaves the data and the backup; a restart between
  the two steps offers the same single button.
- A repair that did not help: the same problem after the repair's first round shows state 6
  without a button, and a clean round clears the mark.
- The automatic skip: happens at N days; not at N days minus one round; not after a forward
  jump of this device's clock; not under a held device chain or `serverWentBack`; a clean copy
  fills the miss in and the line goes; the trace is there after a restart.
- The removal dialog: a device ticked by default is on screen with its tick before the confirm
  is enabled; the confirm counts the devices; a device that drops out is named; no "Je moje".
- The list: news is marked until first shown plus seven days; an unseen former row outlives 30
  days and "Odstranit vše"; two removals in a row both show; the added date is the
  first-verified one.
- Texts: the glossary's forbidden words stay out of every new string (the existing grep); all
  ten locales carry every new key with the right plural forms.

Left to the builder: key names; a measure other than the default of rule 3 of §3.3, if it
passes the same test; where on this device the repair's "for which problem" mark and the news'
"first shown" time are kept, and the status fields that carry them; the Details toggle's look
on each shell within the design system; the wording of the eight other locales from the
English.

To settle with a test before the text is final: what gets a device past a held device chain
(`quarantined`) when a repair does not, and whether removing and re-adding the device whose
chain forked does. If it does, `problem.repairFailed` for that problem should say so in place of
the last resort.

## 11. What the planning reader's questions changed

A reader with only this document and the code was asked what they would still need to know to
plan the build. Eight questions, all settled here without the owner:

1. *How many holds does one automatic skip cover?* Every device's hold that has lasted N days,
   one per device per round (§3.3 rule 1).
2. *Where do clock-proof days come from?* From this device, with a default (§3.3 rule 3). No
   change of the sync server.
3. *Which fields does state 2 read?* The held changes the panel already fetches; today's
   `waitingForRemover` for the wait that has lasted a day (§2.3, §2.4).
4. *What is the "update action"?* The desktop updater; nothing on the phone (§2.3).
5. *Are the backup, consent and counts of the repair reused?* Yes; the commands may change
   (§2.6).
6. *Is the news mark a migration?* No (§5.4).
7. *What if the "repair did not help" mark meets another problem?* The other problem shows
   (§2.6).
8. *Are the string counts binding?* No, the tables are (§6). The count for §2 was corrected.

The reader also pointed out that state 2 was called neutral and one of its rows red (§2.3 now
says why), that two rows share a label (§2.4 says it is meant), and that the Details text of a
change held for its date was given two ways (§3.4).

Planning the build (2026-11-21, the four plans `docs/plans/2026-11-21-sync-ux-plan-1…4`) made
three things in this document more precise; no decision changed:

- `keyRotated` reads "Synchronizuji…" until the waiting panel appears: nothing on the wire
  tells an unverified change apart before that, and none is added for it (§2.4).
- An internal error's day is counted from when the error began, not from the last success, so
  a device that slept for a week does not wake into "repair" (§2.4; the status gains when the
  problem began).
- A repair is remembered as "did not help" only for the three problems of incoming changes
  (§2.6).

One thing is outside this document and waits for the owner: the reminder that sync needs a look
(`milestones::sync_stalled`) fires today for every problem but an unreachable server, so it
would fire in states that mean "do nothing". Plan 4's Task 4 aligns it with the states and is
skipped without his yes.

**The takeover was parked** by the owner later on 2026-11-21, after this document was approved.
What that changed here: the late form of state 2 is the waiting panel after a day, with the body
`fix/sync-audit-2` gives it and no button (§2.3, §2.4), not a panel after 48 hours with "Odebrat
{{name}}"; `status.wait.otherDevice` no longer promises that the change finishes by itself
within two days, because nothing finishes it any more (§2.5: an approved text changed for that
reason, for the owner to see); the last-resort sentence gets a key of its own,
`details.lastResort` (§2.5).

## 12. What changed between the approval and the build (added 2026-12-21)

The owner looked through the clickable prototype
(`2026-12-21-sync-ux-simplify-prototype.html`, beside this file) on 2026-12-21 and said to build
the design. A month had passed since the approval, and three things this document takes for
granted no longer hold. This section says, for each, what the build does. Sections 0 to 11 are
left as approved; where they and this section differ, this section is what was built. The
prototype's notes drawer lists what it made up ("Doplněno v prototypu"); none of that is a binding
text, and the build uses today's texts or this document's for each of them.

### 12.1 Sync is released

The status line, §2.6 and §5.4 say that commands and types "may change freely while sync is
unreleased". Sync has been released for own servers since 1.4.1 (`feature::RELEASED = true`, ADR
0035), and people run devices on 1.4.1 to 1.6.0. What is stored in a profile, sent to the sync
server or read by another device has to stay readable by those versions. Each place where this
design changes something, and which kind it is:

| Change | Kind | Why it is safe |
|---|---|---|
| The two replace commands become one; the skip command, the removal notice's dismissal and `sync_resync_device` go; `SyncStatus`, `SyncDevice`, `SyncKitInfo`, `HeldGapView` gain or rename fields (§2.6, §3.3, §5.4) | The app's own interface between its window and its Rust side. Both ship in one build | No other version ever reads it |
| The held record `sync.held_gap.<device>` gains a day count and the day last counted (§3.3 rule 3) | Stored, Local `app_config` (never synced, never captured) | Both fields have defaults: a record written by 1.4.1 to 1.6.0 reads as seen on one day; an older build reading a new record ignores the two fields and applies its own 14-day rule |
| `sync.list_news`, `sync.problem_since`, `sync.repaired_for` (§5.4, §2.6, plan 4) | Stored, Local `app_config`, new keys | An older build never reads them; turning sync off clears them |
| The automatic skip (§3.3) | Behaviour of this device only | What a skip writes is today's: the author's head, `sync.skipped_miss*`, and the miss in the header of the snapshots this device uploads (`missedSkipped`), which 1.4.1 already reads. A device on an older version keeps its own holds for 14 days and asks its person; nothing depends on two devices skipping alike |
| `SyncProblem::MissingParent` | Stored as a round's reason in `sync_state` | The variant stays; only its text and its button go |
| The sync server, pairing, the snapshot format, the envelope format, the head record | Not touched | `Moony-relay/DESIGN.md` needs no change |

No migration is needed. Migration `044_sync_takeover` is not touched.

### 12.2 The takeover was finished

§9 and the last paragraph of §11 treat the takeover as parked: the waiting panel comes after a
day, names the device and has no button. The takeover is built (ADR 0042, migration
`044_sync_takeover`): a waiting device takes an unfinished change of the device list over by
itself after a day, the panel comes after **two** days (`view::WAITING_PANEL_AFTER_SECS`), and it
carries what the takeover gave it: "Pokud ho už nemáte, odeberte ho." with the button "Odebrat
{{name}}" when the unfinished device can be removed from here, the last-resort sentence in its
place when neither a removal nor this device can end the wait, and a wording without a name when
the device has no row here. All of that stays as built. In the terms of §2:

- The late form of state 2 is that panel: red, title `problem.waiting.title` (or
  `.titleNoName`), in the open `problem.waiting.body` followed by `.bodyRemove` or `.lastResort`
  (or `.bodyNoName`), and **one button, "Odebrat {{name}}"**, only when the status says the device
  is removable. The button opens the ordinary removal dialog of §4. This is the one place where
  state 2 has a button other than "Zkusit znovu".
- `status.wait.otherDevice` keeps the approved wording ("Zatím nic dělat nemusíte."). It is true
  again in the stronger sense the first draft meant: within a day another device finishes the
  change by itself.
- The row "`keyChangeWaiting`, this device's own change" also covers a device that took a change
  over and has not signed it yet (`ownChangeFinishing`); label and sentence are the same.
- `details.lastResort` (§2.5) is used only for a repair that did not help. The waiting panel
  keeps its own `problem.waiting.lastResort`, in the open, as built.

### 12.3 Moony cloud was built (and is switched off)

§2.4 gives a lapsed subscription one row. Since 2026-12-11 the app knows Moony cloud's access
(ADR 0040, 0041; `HOSTED_RELEASED = false`): an ended access has its own label ("Přístup
skončil"), its own notice with what can be done (`HostedAccessNotice`), and a deleted copy has
its own words. None of that is redesigned here. In the terms of §2: an ended access on Moony cloud
is state 6 with today's label and today's notice in place of the panel; `lapsed` on an own server
is state 6 with `alert.lapsed.titleOwnServer` and `alert.lapsed.selfHosted`; `vaultGone` on Moony
cloud keeps the access wording for a deleted copy. No price, plan or payment text is added.

### 12.4 Smaller differences found while building

- The ADR is 0043, not 0035 (0035 to 0042 were taken meanwhile).
- "Documents and photos uploading" and the lines about room on the server (§2.4 "unchanged") are
  as built since ADR 0030 and 0039; state 1 keeps them.
- §3.3 rule 2 names a held device chain and `serverWentBack`. The build's condition is narrower
  and covers both: a round skips only when the problem it ends with is the held change itself
  (`gap` or `clockAhead`), which is exactly when the old dialog was offered. Anything that
  outranks a held change (a held chain, a server that went back, a stop on an unreadable or
  unverifiable change, a key change waiting) also stops the automatic skip. ADR 0043 says why.
- Plan 4's Task 4 (the reminder `sync_stalled` follows the states) waited for the owner's yes,
  which came on 2026-12-21. It is built, and follows the sync screen further than the task said
  (ADR 0043, departure 13 and "The reminder in Údržba").
- §2.4 gives a blocked account on an own server (`lapsed`) and a server with no room
  (`quotaExceeded`) no button. Seen in the running app on 2026-12-22: after the account was
  unblocked on the server the screen stayed red with nothing to press until the next periodic
  round, five minutes later. Both now offer "Zkusit znovu" in the panel, the button a server out
  of reach for a week already had: whoever runs the server mends it, and a new round is how this
  device finds out. `snapshotTooLarge`, `serverWentBack` and a repair that did not help keep no
  button: a new round does not end them. No new text.
