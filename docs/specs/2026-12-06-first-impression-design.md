# First impression: first run, first day, navigation and landing page

Draft of 2026-12-06, awaiting the owner's review. Nothing is built.

Source: the audit `docs/audits/2026-12-06-first-impression-ux-audit.md` (findings W1–W9, D1–D8,
P1–P5, O1–O11) and the owner's review of three prototypes on 6 December:

- `2026-12-06-first-impression-desktop-prototype.html` (eight scenes)
- `2026-12-06-first-impression-mobile-prototype.html` (eight scenes, Dnes / Návrh switch)
- `2026-12-06-first-impression-site-prototype.html` (the whole landing page)
- `2026-12-06-hero-loop/` (the website hero recording in ten languages, with `record.mjs` and
  `encode.py`)

The prototypes are Czech, static, and served by the `docs` launch config at `/specs/…`. They are
the visual reference. Where a prototype and this spec disagree, this spec holds. Item numbers
(1–26) are those of the improvement list the owner answered; each prototype's notes drawer uses
the same numbers.

## Intent and why

A person who meets Moony for the first time, on the website, on a computer or on a phone, should
see within seconds what it does and want to try it. Today the product is good once it holds a
year of data, and nearly mute before that: the website shows small grey screenshots and never
mentions the built-in sample profile, the desktop hides its two most persuasive screens in a
collapsed menu group, charts open on a flat 30 days, and a new profile's first day ends with one
dot on a chart even after a year of statements has been imported.

Success, per surface:

- **Website:** the first screen shows the product moving, says what it is, and says that it opens
  with a sample profile. A visitor can name the three things it answers (where the money goes,
  how the investments are doing, where they will be in twenty years).
- **Sample profile (desktop and phone):** the first minute leads to Cashflow, Stocks and
  Projection, each opening on a view that shows a story (a year, not 30 days).
- **Own profile:** the wizard asks about the person's money first and about security second; the
  first imported statement fills the home chart and ends on "see where the money went".

## Goals, non-goals, anti-goals

- Goals: the 26 items below, in nine work packages that can each be planned, built and merged on
  their own.
- Non-goals: a guided tour or tooltips; new asset classes or reports; a hosted sync server;
  changing the sample profile's data (beyond what a package states); Android-specific design
  (Android follows the phone design as it does today); changing page headings where only the menu
  label is shortened.
- Anti-goals:
  - A number the app made up shown as if the bank had stated it. Balance history comes only from
    a balance the statement itself carries (item 18).
  - A hand-entered value silently replaced. A hand-entered balance holds until the person changes
    it; nothing in this spec estimates over it.
  - A security step made easier to skip by accident. The recovery key is still shown once and
    still has to be confirmed; only the ceremony gets shorter (item 9).
  - A string that exists in one language only. Every new or changed string lands in all ten
    locales (rule 8).
  - A website claim the app cannot keep (speed claims, "connects to your bank").

## Constraints

- AGENTS.md's ten rules apply to every package; the ones this work leans on are rule 2 (the
  seven-step procedure when `shared/schema.ts` changes), rule 4 (logic in services), rule 6
  (append-only migrations), rule 7 (mutation invalidation and `recordSnapshot()`), rule 8 (ten
  locales) and rule 10 (money is TEXT, explicit currencies).
- Workflow tier: each package below is a Feature (spec → plan → TDD → review → verification).
  This document is the spec for all of them; each package gets its own plan in `docs/plans/`.
- The website lives in the sibling repository `Moony-site` (Astro, ten languages, strict
  Content-Security-Policy with no inline script or style and `connect-src 'none'`, size budgets
  checked by `scripts/check-dist.mjs`). The owner pushes it; nothing here pushes.
- The phone app is in the App Store. Phone packages need a device or simulator check before they
  count as done, and reach users only with a new App Store build.
- Today's code facts each package relies on are listed in "Today's code" at the end; a plan
  re-verifies them before building on them.

## Decisions already made by the owner (6 December)

1. First run: the sample profile card comes first and has the only dark button; the own-profile
   button is light. On desktop and phone. (This reverses the call of 23 November.)
2. Wizard: no e-mail and no surname; "Účty a cashflow" can be switched off like any other area;
   the first step offered follows the chosen areas; one checkbox confirms the recovery key.
3. Sidebar: Projection directly under Overview; stocks in their own group "Akcie a ETF" with short
   labels; the rest of the investments under "Další investice".
4. "Protect your data": sync stays the first recommendation; the backup stands beside it as a
   full button.
5. Balance history from a statement: only when the file has a balance column, never estimated
   from movements. The switch is off until the person turns it on, and remembers the last choice.
6. Cashflow always opens on the newest month that has any data, on desktop and phone.
7. Phone: the second tab stays "Finance"; the Cashflow sub-tab is called "Přehled".
8. Projection: parameters per asset class on both platforms. On desktop the inline sliders save
   (they are the same parameters as the Parametry projekce dialog). On the phone nothing is saved.
9. Website headline B: "Celé vaše čisté jmění. Jen na vašich zařízeních."
10. Import help "Kde ten soubor vezmu?" is generic, with no bank names, so that it holds in every
    country.
11. Line charts: an even, lightly tinted fill under the line instead of the gradient (item 26).
12. The website hero is a recording of the real app, in the page's language.
13. Phone Majetek and Finance: separate cards, each with a name, one number, one graphic and at
    most one short caption. Majetek cards keep today's order (Akcie, Krypto, Dluhopisy, Ostatní
    aktiva, Nemovitosti, Hotovost) and carry the class icon. The "Celková aktiva" header keeps
    today's detail. On Finance, "Vývoj hotovosti" sits right under the accounts.

## Work packages

Each package is independent unless "Needs" says otherwise. The order below is the recommended
build order: small, visible changes first, the two that add to the wire contract (C and D) in the
middle, the phone screens last because they reach people only with a store build.

| # | Package | Items | Surfaces | Size |
|---|---|---|---|---|
| A | Navigation, default ranges, chart fill, small fixes | 1, 2, 3, 11, 26 | desktop, phone | S–M |
| B | First day: checklist, empty pages, first budget | 5, 8, 10, 16 | desktop, phone | M |
| C | Statement import: help, unknown CSV, ending, balance history | 4, 15, 18 | desktop, phone | L |
| D | First run and wizard | 9, 12, 17 | desktop, phone | M–L |
| E | First investment | 14 | desktop | M |
| F | Projection with inline controls | 13 | desktop | M |
| G | Phone: first run, sample card, import entry | 6, 7 | phone | M |
| H | Phone: Finance and Majetek cards, Akcie, Projection | 19, 20 | phone | L |
| I | Website | 21–25 | Moony-site | M |

Needs: H's Projection needs F's calculation to be callable from the phone. I's hero recording
should be re-made after A ships (it shows the chart fill and the default range). G shares its
first-run copy with D.

---

### A. Navigation, default ranges, chart fill, small fixes

**A1. Sidebar (item 1, audit D2).** Desktop prototype scene 5, menu variant "B · Akcie zvlášť".

| Group | Items (menu label) |
|---|---|
| (no title) | Přehled, Projekce |
| Peníze | Bankovní účty, Cashflow, Výdajové plány, Plánování cashflow |
| Akcie a ETF | Portfolio, Analýza, Transakce, Sledované |
| Další investice | Krypto, Dluhopisy, Nemovitosti, Ostatní aktiva |
| Závazky a pojištění | Úvěry, Pojištění |
| Kalkulačky (collapsed by default) | the two calculators |

- The short stock labels are menu labels only. Page headings and every other place that names
  these pages keep the full names (Akcie, Analýza akcií, Akciové transakce, Sledování akcií),
  because outside the group nothing says "stocks".
- A group whose every item is hidden by the menu preferences is not drawn. "Akcie a ETF"
  disappears with the stocks preference, as its items do today.
- "Kalkulačky" starts collapsed and remembers its state the way groups do today. The old Tools
  group is gone; a stored state for it is ignored.
- Routes do not change.

**A2. Default chart range (item 2, audit D3).** Every net-worth style chart that opens on 30 days
today opens on one year: desktop Overview, phone Přehled, Majetek, Finance, Akcie and Krypto. The
last range a person picks is remembered per screen on that device (not synced, not in the backup)
and used the next time, also after a restart. Today the desktop Overview forgets it at once and
the phone keeps it only until the app is closed. A profile younger than a year still opens on the
year; the chart draws what exists (see B3 for the empty state). Position and watchlist detail
charts keep their 30 days.

**A3. Cashflow opens on the newest month with data (item 3, audit D4).** Desktop prototype
scene 6, phone scene 5.

- Both platforms open Cashflow on the month of the newest transaction, and on the current month
  when there is none. They do this already; what changes is how a running month reads.
- A month that has not ended is shown as running: the three figures are labelled "Příjmy zatím",
  "Výdaje zatím", "Úspora zatím", with "za 6 dní z 31" beside them, and no savings rate. The
  phone's existing sentence "Období ještě neskončilo, čísla se doplní s dalším výpisem." is shown
  on both platforms (the desktop has no such state today and shows a savings rate of 92 % after
  six days).
- Desktop adds a link "Poslední celý měsíc" that jumps to the newest finished month with data.
  The phone has its period arrows.
- The savings rate appears once the period has ended. The same rule holds for a running quarter
  and a running year.
- Phone: the Cashflow sub-tab that is named like the tab itself becomes "Přehled".

**A4. Chart area fill (item 26).** The area under a line chart is filled with one even, light
tint of the line's colour instead of a gradient that fades to nothing. Applies to every area
chart in the desktop and phone apps (net worth, class and account history, stock value, sparkline
tiles). The tint is one token per theme in the design system, light and dark;
`docs/design-system/` (tokens, charts reference) changes in the same commit. Projection's
scenario band is a band, not an area fill, and stays as it is.

**A5. Small fixes (item 11, audit D8).**

- Allocation chart: the four largest classes keep their own slice and the rest fold into one, as
  today. The folded slice is named by what it holds ("Krypto a dluhopisy") instead of "Ostatní"
  next to the class "Ostatní aktiva". With three or more folded classes the label is "Další
  třídy". Desktop and phone.
- Watchlist on a non-trading day: the daily change shows the last trading day's move with that
  day's date, not 0,00 %. The cause is not known yet; the plan starts by finding it.
- One term on both platforms: "Volné prostředky" (the phone's "Volné peníze" goes).

Acceptance for A: the sample profile's first minute. Open the sample, and without touching a range
switch the Overview shows a year; Projection is the second menu item; Cashflow opens on the
running month without a savings rate; no chart fades to white under its line.

---

### B. First day: checklist, empty pages, first budget

Desktop prototype scenes 3, 6 and 8; phone scene 3.

**B1. Checklist worded as outcomes, opening the task (items 5 and 16, audit O3, D7).**

| Step | Title | Button opens |
|---|---|---|
| Import | "Naimportujte výpis a uvidíte, kam šly peníze za poslední rok" | the import dialog over the account. With one account, no account picker; with none, the add-account dialog first, then the import |
| Investment | "Přidejte první investici a sledujte ji s aktuální cenou" | the add-investment dialog (E) |
| Budget | "Nastavte limit pro jednu kategorii výdajů" (optional) | the limit dialog (B4) on the category with the highest spend |
| Protect | "Ochraňte svá data" | see B2 |

- Steps for an area the person switched off are not shown (no investment step without any
  investment area; no import and budget step without "Účty a cashflow").
- A step is done when its outcome exists (a transaction, a position, a limit, a sync pairing or a
  saved backup), not when its button was clicked.
- The card can be hidden, and disappears when every shown step is done, as today.
- Phone: "Začínáme" is the first block on Přehled, above the number, until every shown step is
  done or the card is hidden. Each step opens its task directly (the import sheet for the
  account, the position form, the limit sheet).

**B2. "Protect your data" (item 8, audit O5).** Sync stays first. The step says in one sentence
what it needs today: the data are only on this device; sync keeps a copy on the person's other
devices and for now needs their own sync server, Moony Cloud is being prepared. "Nastavit
synchronizaci" is the first button and "Uložit zálohu" is a second, full button (today a small
link). The same order and wording in Settings and in the phone wizard's last step. The phone adds
the sentence it has today in the wizard, made visible: the data do not get into the iPhone's own
backup.

**B3. Empty pages show what they will become (item 16, audit D7).**

- Overview chart with no history: instead of one dot and "zatím bez historie", a sentence on how
  to fill in the past (import a statement with a balance column, or enter an earlier balance) with
  the import button.
- Stocks with no positions: faded sample rows as a picture of the filled page (not selectable,
  hidden from assistive technology, marked "ukázka"), with two ways forward: "Přidat investici"
  and "Importovat od brokera".
- The same pattern (a faded picture of the filled state and one or two actions) is the shared
  empty state for the other list pages. This package builds the shared component and applies it
  to Stocks and Bank accounts; the remaining pages take it over when they are next touched.

**B4. First limit (item 10, audit O7).** The limit dialog already computes the category's average
over the last six finished months and shows it as a hint under an empty amount field. New: when a
new limit is opened for a category that has an average, the amount is prefilled with it (rounded
to a sensible step for the currency) and the hint says where the number comes from. Editing an
existing limit never changes its amount. The period fields are folded under "Upřesnit období".
After saving, the row shows the running month's spend against the limit at once. With no finished
month of data, or with amounts that could not be converted, the field stays empty, as today. The
phone's limit sheet gets the same prefill.

---

### C. Statement import

Desktop prototype scene 4, phone scene 4.

**C1. "Kde ten soubor vezmu?" (audit O9).** The first step of the import has a fold-out help in
four generic lines (where: the payment history in internet banking; what to look for: Export,
Download or Statement; format: CSV, otherwise CAMT.053, MT940, OFX or QIF; period: as long as
possible) and one tip (banks' phone apps often have no export; try the bank's website). No bank
names. The phone's file step adds one sentence about sharing a statement from the banking app.

**C2. Unknown CSV (item 15, audit O9).** When the file matches no known format and Moony is
confident about every required column, the mapping step shows a short summary ("Datum → „Datum
zaúčtování“", …) with a few parsed rows, and two actions: "Vypadá to dobře" and "Upravit
sloupce". Today's full form opens only on "Upravit sloupce", or straight away when a required
column could not be recognised. Columns are guessed from headers and, when a header says nothing,
from the content of the rows. The content-based guess exists already and the phone's import uses
it; the desktop import, which today matches headers only, starts using the same one. No second
guesser is written.

**C3. The ending (item 4, audit O2).** The last step is one line instead of four counters
("Naimportováno 453 transakcí · období … · 426 zařazeno do kategorií · bez duplicit a chyb");
counters for duplicates and errors appear only when they are not zero. The primary button is
"Podívat se, kam šly peníze" and opens Cashflow on the newest month of the imported period.
"Zařadit 27 nezařazených" is the second action and is shown only when there are any. On the
phone the same, as the sheet's two buttons.

**C4. Balance from the statement (item 18, audit O1).**

- "Zapsat zůstatek z výpisu: 47 912 Kč k 30. 11. 2026" is today's "Nastavit zůstatek účtu na …"
  as a visible checkbox: one dated balance record at the statement's last balance. It is on at a
  profile's first import and afterwards starts the way it was last left (per device).
- New, under it: "Dokreslit i zůstatek za celé období výpisu". Offered only when the import
  stored a balance with its rows, which today means a CSV with a balance column. CAMT.053, MT940,
  OFX and QIF carry no balance per entry, so the option is not offered for them (see Open
  points). Off until the person turns it on; the next import starts the way the last one was left
  (per device).
- What it writes: for each day of the statement that has rows, one balance record with the
  balance after that day's last transaction, in the account's currency, marked as coming from the
  statement and tied to the import. "Last" follows the statement's own order, by the rule that
  picks the statement's closing balance today. Nothing is computed from movements, nothing is
  interpolated between days, and no record is written for a day without rows.
- A hand-entered balance is never replaced. Where a hand-entered record exists for a day, the
  statement's value for that day is not written (today a new record for the same day replaces the
  old one whatever its source; this writer must not). A record from an earlier statement for the
  same day is replaced. The account's current balance changes only through the first checkbox.
- Records from a statement are told apart from hand-entered ones in the account's balance history
  (a quiet "z výpisu" mark; the phone draws them dashed), and can be edited or deleted like any
  record; an edited one counts as hand-entered from then on.
- Undoing the import removes the balance records that import wrote and that are still marked as
  from the statement, then refreshes the account's balance from what remains. Today the undo
  leaves such a record behind with its link to the import cleared.
- The whole write is one service call in one transaction, with the mutation's usual invalidation
  and snapshot (rule 7).
- The history rebuild that follows covers only the days from the first written record on, as
  balance records do today, and the dialog does not wait for it.
- After this, the Overview chart of a first-day profile starts at the statement's first day
  instead of today. A note under the chart says where the past comes from.

Acceptance for C: a fresh profile with one account, a year-long statement with a balance column
and the option on ends with a year-long line on the Overview and on the account, the hand-entered
balance of today untouched, and one click from the import to Cashflow. The same file without the
balance column never shows the option.

---

### D. First run and wizard

Desktop prototype scenes 1 and 2; phone scene 1.

**D1. First-run choice (item 17, audit D1).** The sample card is on the left (on the phone: on
top), with a small picture of the sample Overview, the three questions it answers and the only
dark button, "Otevřít ukázku". The own-profile card says what happens next in the new wizard
order and has a light button. One sentence about privacy replaces the cipher names on the card
and in the footer ("Data jsou šifrovaná a zůstávají jen v tomto počítači."); the cipher names stay
in Help and on the website's security page. The picture is drawn from the design system's parts,
not a bitmap, so it follows the theme and needs no per-language asset.

**D2. Wizard order (item 12, audit D6).**

1. **Co sledovat.** The areas, with the main currency and the country (moved here from the
   account step). "Účty a cashflow" can be switched off; at least one area stays on. Links to
   "restore from a backup" and "join by sync" stay on this first step.
2. **První krok.** One first item, offered from the chosen areas only: an account with its
   balance, an investment, a property or a loan. Skippable, as the first account is today. The
   live preview on the right fills in from this step on.
3. **Jméno a heslo.** A name (one field) and the password. No e-mail, no surname. Three short
   lines on privacy with a link, instead of three paragraphs. The step is no longer called
   "Založte si účet", so "účet" means only a bank account.
4. **Klíč.** See D3.

- The database comes to exist when the key is confirmed, as today. Today the areas and the first
  account come after that and are written straight away; in the new order they come before it, so
  the wizard only remembers them and writes them once the profile exists: the menu preferences,
  the country and rule packs, then the first item. Closing the app before the end starts over, as
  today.
- The first step's form is short: the kind (only kinds from the chosen areas), a name and the one
  or two numbers that kind needs (an account's balance and currency; an instrument, quantity, date
  and price; a property's value; a loan's outstanding amount and payment). It is written through
  the same command and validation as adding the item later; nothing is written by a second path.
  If writing it fails, the profile still exists and the person lands on the Overview with a
  message and the item's dialog open.
- The statement import that today can be opened from the first-account step is not part of the
  wizard any more (there is no database to import into yet). It is the checklist's first step on
  the Overview the wizard ends on (B1), and opens over the account just created.
- The wizard asks for one name. E-mail and surname are not asked. In Settings → Profile the name
  and an optional surname stay editable, so existing profiles lose nothing; the e-mail field goes.
  The stored columns stay and keep syncing with the profile (no migration); the sidebar and the
  phone's Settings header show the name, with the surname when one is stored, and no e-mail.
- "Účty a cashflow" as a switchable area is a new menu preference, on by default and on for every
  existing profile (stored like the other preferences, per device). With it off: Bank accounts,
  Cashflow, Výdajové plány and Plánování cashflow leave the menu, the checklist drops its import
  and budget steps, the Overview drops "Volné prostředky", and on the phone the Finance tab loses
  its Účty section and the Cashflow tab shows an empty state with a way to turn the area on.
  Settings → menu visibility gets the same switch. At least one area is always on.
- The joining path (a new device joining by sync) keeps its steps: device password, key, connect.
  It takes D3 and loses nothing else. The path of a declined join asks the one name where it asks
  name, surname and e-mail today.
- Phone wizard: the same order (Co sledovat → První krok → Jméno a heslo → Klíč), then the
  biometrics and backup steps it has today. Its separate privacy step becomes the three lines on
  the name step.

**D3. Recovery key (item 9, audit O6).** One shape everywhere: six groups of four characters, in
the wizard, in the Recovery Kit, in the placeholder of the recovery field and in Help. One
ceremony everywhere: the key is shown with Copy and Save, and one checkbox enables the next
button, with the wording the password-recovery path already uses ("Klíč mám bezpečně uložený mimo
tento počítač", on the phone "mimo tento telefon"). Today the desktop wizard, the phone wizard and
the phone's change-password sheet ask to retype two groups that are visible on the same screen,
while password recovery and the desktop's change-password card ask for the checkbox or nothing.
All five places get the checkbox. The retype helper and its strings are removed once nothing uses
them.

---

### E. First investment (item 14, audit O8)

Desktop prototype scene 8.

- One field, "Název nebo ticker", replaces today's two ("Ticker" with the placeholder "AAPL" and
  a search button, and "Název společnosti"). It searches while typing, as the dialog already does
  after two characters, by company or fund name and by ticker. Results show name, ticker, exchange
  and currency; choosing one fills both stored values. The search returns shares and ETFs, as
  today.
- The purchase date is asked plainly and is not prefilled with today (today it is).
- Once an instrument and a date are chosen, the price field is filled with that day's close and
  marked "navržená cena"; typing over it removes the mark. With no price for that day (a
  non-trading day, an instrument without history) the nearest earlier close is proposed and its
  date is said; with none at all the field stays empty.
- Under the fields the dialog shows today's value and the gain since purchase as soon as it can
  be computed.
- A link at the bottom left leads to the broker import.
- The proposed price needs one new thin command over the price lookup the backend already has
  for history ("the close on or before a day"); no new price source.
- Offline or with the price source failing, the dialog still works: the ticker is typed as it is,
  the price is entered by hand, and the dialog says prices could not be loaded.

---

### F. Projection with inline controls (item 13, audit D5)

Desktop prototype scene 7.

- Beside the chart, one row per asset class that takes part in the projection. A click opens the
  row's two sliders: "Vklad měsíčně" and "Růst ročně" (property has growth only). One row is open
  at a time. The number and the chart follow the slider while it moves.
- The sliders change the same stored parameters as the Parametry projekce dialog, which stays for
  exact values and for the "active" switch. While a slider moves, the projection is recalculated
  from the unsaved values (the calculation takes its parameters as input); the change is saved
  when the slider is released, with a quiet "Uloženo" mark. A failed save puts the slider back and
  says so.
- A class whose rate is derived from its holdings by default (savings, bonds) shows the derived
  rate as the slider's start; moving it stores an explicit rate, as the dialog does.
- Too little data (nothing but one account with no deposits and no growth): instead of a flat line
  with a scenario fan, a prompt with three monthly amounts to try in one click. Choosing one sets
  the deposit of the class that prompt names, and it is saved like a slider change.
- The horizon switch and the scenario band (± 2 percentage points) stay as today.

---

### G. Phone: first run, sample card, import entry

Phone prototype scenes 1, 2 and 4.

- **First run (item 7, audit P1).** Both choices fit on one iPhone screen without scrolling; D1's
  card order and buttons, and its privacy sentence as "Data jsou šifrovaná a zůstávají jen v tomto
  telefonu." The language picker is part of the page and scrolls with it.
- **Sample profile's top card (item 7, audit P2).** The three questions as rows: "Kam mizí
  peníze" → Cashflow, "Jak si vedou akcie" → Akcie, "Co bude za dvacet let" → Projection (H3;
  until H ships the third row is not shown). "Založit vlastní profil" becomes a quiet link in the
  card; the "Ukázka" mark in the header and its sheet stay as they are.
- **Import entry (item 6, audit O4).** On an account without transactions "Importovat výpis" is
  the primary button, whatever the account's kind; "Změnit zůstatek" and "Přidat transakci" stay
  beside it. With transactions the import stays where it is today.

---

### H. Phone: Finance and Majetek cards, Akcie, Projection

Phone prototype scenes 6, 7 and 8.

**H1. Cards (item 19, audit P3).** One rule for every card: a name, one number, one graphic, at
most one short caption. Everything else is one tap further, on the class or item page.

Majetek:

- The "Celková aktiva" header keeps today's detail: total, change, range switch, line, allocation
  bar and legend. Here the bar has one segment per class and does not fold the small ones (the
  Overview ring keeps folding, A5), so every card's icon has its colour: the four series colours
  and two tints of them, added to the design system as tokens. A tap on a segment scrolls to that
  class's card and highlights it briefly.
- One card per class the menu preferences leave in, in today's order: Akcie a ETF, Krypto,
  Dluhopisy, Ostatní aktiva, Nemovitosti, Hotovost. Each carries today's class icon on a chip
  tinted with the colour of its segment in the bar.

| Card | Graphic | Caption |
|---|---|---|
| Akcie a ETF, Krypto | the class's value over the last year, as a sparkline | the year's change as a badge |
| Dluhopisy | a time axis with a dot at each issue's maturity | "splatnost 2027 a 2029" |
| Ostatní aktiva | none | the first items' names ("zlato, hodinky") |
| Nemovitosti | a bar of the owner's share (market price against the loans attached to the properties) | "vlastní podíl 52 %" |
| Hotovost | none (a slim card; opens Finance) | none |

- A class without the data its graphic needs shows the name and the number only (a property with
  no attached loan has no bar; one bond has one dot; fewer than two days of history has no
  sparkline).

Finance:

- Sections Účty, Úvěry, Pojištění with their totals in the section heads, as today. "Vývoj
  hotovosti" sits right under the account cards, before Úvěry.

| Card | Graphic | Caption |
|---|---|---|
| Current account | two thin bars, money in and out this month, with the amounts | none |
| Savings account | the balance over the last year, as a sparkline | the interest rate under the name |
| Account in another currency | none | the amount in the account's currency, and ≈ in the report currency under it |
| Loan | a bar of how much is repaid | "splaceno 31 % · do 2044" |
| Insurance | none | the yearly premium as the number, and the one next date |

- From six items in a section, that section's cards shrink to one-line rows (name and number), so
  a long list stays a list. (The author's call; see Open points.)

**H2. Akcie (audit P4).** The chart is lower and the three tiles become one compact line, so the
first positions are visible without scrolling. The default range is the year (A2).

**H3. Projection on the phone (item 20, audit P5).** A new screen, reached from a row "Projekce"
under the tiles on Přehled and from the sample card's third question.

- On top, pinned: one number (net worth at the horizon) and the line with the scenario band
  (± 2 percentage points) and a dashed line "Dnešní jmění + vklady bez růstu". Two tiles under it
  and one line with total deposits and the weighted expected return.
- Below, one row per asset class: tap to open its sliders "Růst ročně" and "Vklad měsíčně"
  (property: growth only) and the switch "V projekci". One class is open at a time; Akcie at the
  start.
- The starting values are the profile's stored projection parameters. Nothing the person changes
  here is saved; "Vrátit původní hodnoty" restores the stored ones, and leaving the screen does
  the same. A line says that parameters are set and saved on the computer.
- Too little data: the same prompt as on desktop (F), without saving.
- The calculation is the desktop's (the backend service, called with the unsaved values), and the
  logic that turns three runs into the band moves out of the desktop page into a shared module.
  No second implementation.

---

### I. Website (Moony-site)

Site prototype; items 21–25, audit W1–W9.

**I1. Page order (item 24, W9).** Hero → three question sections ("Kam mizí peníze", "Jak si
vedou akcie", "Co bude za dvacet let"), each with a large cropped picture of that screen → "Co
dalšího můžete sledovat" (property, loans, insurance, crypto, bonds and other assets, upcoming
deadlines) → iPhone → "Otevřené a vaše" (open source, data in one folder, MCP, sync through your
own server, imports, export, ten languages, 45 currencies) → "Vaše finance zůstávají vaše" with
two compact cards for sync (experimental) and the AI assistant (off by default) → download →
"Jak začít" → FAQ. The caveats that take a third of today's page become those two cards and one
line under the Cashflow section ("Přímé napojení na banku Moony nemá: importujete soubor, který
si z banky stáhnete.").

**I2. Hero (items 22 and 25, W2, W3, W8).** Eyebrow "Osobní finance pro váš počítač a iPhone";
headline "Celé vaše čisté jmění. Jen na vašich zařízeních."; lead "Moony ukládá vaše finanční data
šifrovaně a jen u vás. Bez registrace a bez sledování."; the download button for the visitor's
system, "Také pro iPhone", and one line under them: "Otevře se s ukázkovým profilem. Bez
registrace a bez hesla, se čtyřmi roky historie. Vlastní profil si založíte, až budete chtít."

The picture is the recording: about twenty seconds, silent, looping, three scenes (Overview, Akcie,
Projekce), 1284 × 1050, about 1.5 MB, one file per language with a poster image.

- The page's language picks the file. A language without a recording falls back to English.
- `muted`, `loop`, `playsinline`, `preload="metadata"` and the poster; it starts by the
  `autoplay` attribute, with no inline script. With "reduce motion" set, the poster is shown and
  the video does not start (a small same-origin script, or a `<picture>` fallback; the plan picks
  the one that passes `check-dist`).
- The video files are same-origin and count as pictures for the size budget, as screenshots do;
  `check-dist` and `_headers` (cache rule) are extended for them and stay as strict as today.
- A caption under it: "Skutečná aplikace, ukázková data".

**I3. Pictures (item 23, W3–W5).** New screenshots from the sample profile: cropped to the
content (no sidebar), large, current, and in the page's language for every language (the
recording script already produces a sample profile per language). Added: Cashflow, the stocks
list and Projection. The four old, mixed-language shots go.

**I4. The sample profile is said out loud (item 21, W1).** The line under the hero buttons; a
first step "Nejdřív se rozhlédněte" in "Jak začít"; a first FAQ entry "Můžu si Moony vyzkoušet bez
zadávání svých dat?".

**I5. Projection picture with a handle.** In the third question section the picture has one
slider for the monthly deposit that changes the number and the line (a small same-origin script,
no network; without script the static picture stays). It starts at 300 € and is a model of the
sample profile, labelled "Není to předpověď, je to model."

Copy rules for the site: no speed claim the app cannot keep ("za pár sekund" becomes "hned po
importu"); nothing that reads as a bank connection; every string in all ten languages, with the
site's parity test green.

---

## Testing

Per `docs/standards/testing.md`: services and pure functions get tests; components, hooks and
thin commands do not.

- **A:** the pure functions for a running period (is it finished, its labels, the newest finished
  period with data); the remembered range (read, write, an unknown stored value); the sidebar
  config as data (groups, hidden-group rule); the folded-remainder label; the last-trading-day
  change.
- **B:** the checklist's step list as a pure function of areas and state; the observed-average
  amount (months counted, rounding, no finished month).
- **C:** the rule that chooses the summary or the full form from the guess's confidences; the
  service that writes balance records from a statement: one per day with rows, the day's last
  balance in the statement's order (oldest-first and newest-first files), no record for a day
  without rows, a hand-entered record never replaced, an earlier statement's record replaced, undo
  removes exactly the import's records, an edited record survives the undo.
- **D:** the wizard's step list and the "remember, then write once the profile exists" reducer;
  the default of the new menu preference for a stored profile that lacks it; key grouping.
- **E:** proposed-price selection (exact day, nearest earlier day, none).
- **F and H3:** the projection calculation shared by both platforms, including the "too little
  data" predicate.
- **H1:** the pure functions that turn a class or an item into its card (which graphic, which
  caption, the fall-backs, the six-item rule).
- **I:** the site's i18n parity test, `check-dist` (budget, CSP, video fallback), and a build.
- Every package: `src/i18n/locales.test.ts` green, and a walk through the changed screens in the
  running app in light and dark, on the sample profile and on a fresh profile. Phone packages: the
  simulator, and a device before a store build.

## Rollout

- Each package is merged into local `main` on its own, after its gates and its walk-through.
  Nothing is pushed or released by this work; the owner decides which packages a release carries.
- C and D write to the profile in new ways (balance records from a statement; a new menu
  preference; a wizard that writes after the profile exists). Before a release that carries them,
  a dry run on a copy of the owner's real profile: import a statement with the option on and off,
  undo it, and check the account's history and the Overview before and after.
- G and H reach people only through a new App Store build; A–F that also touch the phone do too.
- I: the text and order can go out at any time. The recording and the new screenshots are made
  again from the release that carries A, with `record.mjs` and `encode.py`, and only then placed
  in the site repository.
- README and the in-app Help follow the features they describe (the import's balance option, the
  wizard's steps, the menu); an ADR is written for C4, because it adds a second way a balance
  record comes to exist and a rule for which one wins.

## Open points

Decisions the author made that the owner has not confirmed. Each has a default the plans will
follow unless changed.

1. **Statement formats without a balance per row** (C4): CAMT.053, MT940, OFX and QIF state only
   an opening and a closing balance per statement. Those two numbers are stated by the bank too.
   Default: only per-row balances count in the first version; the opening and closing balance of
   each statement can be added later without changing the rule. Also later: offering the option
   for statements imported before this feature (their row balances are already stored).
2. **First import's "Zapsat zůstatek z výpisu"** is on by default on a profile's first import, and
   remembered afterwards (C4). The owner's "off by default" was read as the history switch.
3. **Finance cards shrink to rows from six items** in a section (H1).
4. **The buy and sell legend under the Akcie chart on the phone** stays. The prototype dropped it
   to save a row; the marks would then be unexplained at first sight.
5. **The phone's "Projekce" row** sits under the three tiles on Přehled, above "Co vás čeká" (H3).
6. **"Začínáme" on the phone** stays on top until done or hidden (B1), rather than moving under
   the chart after the first step.
7. **Short stock labels are menu-only** (A1); page headings keep the full names.
8. **Phone wizard** follows the desktop's new order without a prototype of its own (D2).
9. **Surname and e-mail** (D2): the wizard asks neither; Settings keeps an optional surname and
   drops the e-mail field; both columns stay in the database and in sync.
10. **Undo of an import removes its balance records** (C4), including the single closing balance
    written by the first checkbox. Today that record survives the undo.
11. **The wizard no longer offers the statement import itself** (D2); the checklist's first step
    does, right after the wizard.
12. **The first step's investment form before the profile exists** (D2) needs the instrument
    search to work without a database. If it cannot, choosing "investice" opens the add-investment
    dialog right after the wizard instead of a form inside it.
13. **Website:** "hned po importu" instead of "za pár sekund"; the projection slider starts at
    300 €.

## Today's code

Facts the packages build on, verified on 2026-12-06 against `main` at v1.5.1. A plan re-checks the
ones it needs.

**Navigation and ranges**

- The sidebar tree is data in the nav config: Overview alone, then the groups money (bank
  accounts, cashflow, spending plans), investments (stocks, crypto, bonds, real estate, other
  assets), liabilities (loans, insurance) and tools (cashflow planning, projection, stock
  analysis, stock transactions, stock monitor, two calculators). Tools is the one group collapsed
  by default. Open and closed groups are kept in the browser storage of the device.
- Menu preferences are a JSON value on the profile, kept per device, with the keys loans,
  insurance, investments, bonds, realEstate, crypto and otherAssets. `investments` also hides the
  three stock tools. There is no key for bank accounts or cashflow. New keys default to on without
  a migration, as crypto and otherAssets did. The phone maps the keys to three tracked areas.
- Chart ranges: the desktop Overview holds its range in component state (30 days, forgotten on
  leaving). The phone's Majetek, Finance, Akcie and Krypto remember theirs in memory only; the
  phone Overview does not remember at all. Nothing is stored. The desktop's list-page trend cards
  already open on a year.
- Cashflow: both platforms open on the month of the newest transaction. The phone shows a
  "period not finished" sentence; the desktop has no such state. The savings rate is net ÷ income
  on both and is shown for a running month too.
- Area charts: one desktop line chart component and one phone chart component draw the gradient,
  from the chart-area tokens; the design system documents the gradient in its README and draws it
  in `charts.js` and the style guide.
- The allocation fold is a count rule (the four largest classes, the rest together) in one shared
  function; its label is one string, "Ostatní", on desktop and phone.
- "Volné prostředky" (desktop) and "Volné peníze" (phone) are two keys in two namespaces.

**First run, wizard, key**

- Desktop first run: two cards side by side; the own-profile card has the primary button, the
  sample card an outline button. The phone stacks the same two cards with the same strings.
- Desktop wizard steps: welcome, account, recovery, areas, first account (a joining device:
  welcome, account, recovery, connect). The account step asks name and surname (both required by
  the form, not by the backend), an optional e-mail, and the password.
- Setup is two commands: the first only prepares keys and returns the recovery key; the second
  writes the key files and the encrypted database and inserts the profile. The database therefore
  exists from the end of the recovery step, and today's areas and first-account steps run
  unlocked after it. The first-account step can open the statement import.
- Name and surname are shown in the sidebar and in the phone's Settings header; the e-mail is
  shown only in the phone's Settings header and the profile forms. All three sync with the
  profile. Nothing else reads them.
- The key is 24 characters in six groups of four. The wizard (desktop and phone) and the phone's
  change-password sheet make the person retype two random groups; password recovery asks for one
  checkbox; the desktop change-password card asks for nothing.
- The phone wizard's steps: privacy, account, recovery, connect (joining only), areas, first
  account, biometrics, backup.
- Sample profile: the desktop welcome card has three chips (Cashflow, Stock analysis, Projection)
  and can be closed. The phone's card has a full-width primary "Založit vlastní profil" and cannot
  be closed; the checklist is hidden in the sample.

**First day**

- The checklist's steps (import statement, add investment, set budget, protect data) and their
  done-rules are one pure function; desktop steps link to list pages (Bank accounts, Stocks or
  Crypto, Cashflow, Settings → Sync), the phone's to the matching tabs and settings pages. On the
  phone the card is the last block of the Overview.
- "Protect your data" opens Settings → Sync, with a small "or save a backup" link.
- The limit dialog (desktop) and the limit sheet (phone) already compute the category average
  over the last six finished months from the cashflow report and show it as a hint.
- One shared empty-state component (icon, title, description, action) serves every list page, and
  the phone reuses it.

**Import and balances**

- The last import step lists up to four next steps ("show", "review", "rule pack", "balance");
  the balance one is the primary button and asks for confirmation. The phone's last step has a
  three-number stat row and a primary button to the categorising queue.
- A CSV's mapped balance column is parsed per row and stored with each imported transaction.
  CAMT.053, MT940, OFX and QIF entries carry no balance; their statements carry an opening and a
  closing one. Only the newest balance is used today.
- Balance records are one row per account and day with a source ("manual", or "statement" when
  tied to an import). Writing a record for a day that has one replaces it, whatever the source.
  The account's shown balance mirrors the newest record. Deleting an import clears the link on
  its record and leaves the record.
- ADR 0016: history is derived from dated facts, and a recorded balance holds until the next one.
- Unknown CSV: the desktop mapping form is prefilled by header synonyms with a confidence per
  role. A content-based guesser exists as a command and is called only by the phone's import.

**Investments and projection**

- The add-investment dialog has two fields (ticker with a search button, company name), searches
  while typing after two characters with a 400 ms debounce, by name or ticker, shares and ETFs
  only, and prefills the date with today.
- No command returns a close for a day. One returns a price series for a period, and the backend
  has an internal "price on or before a day" used for history backfill.
- The projection is calculated in a backend service from an input that carries the parameters;
  the per-class parameters are one table with a get and a save command. The desktop page runs it
  three times (−2, 0, +2 percentage points) for the band. The phone has no projection screen.

**Phone tab roots**

- Majetek: a hero with the net-worth line and range, then sections of rows (investments by class,
  properties, cash) and an allocation section. Its hook gives each class's value and 30-day
  change, counts, the nearest bond maturity and the other assets' names.
- Finance: a hero with the cash trend, then accounts, loans and policies as rows. Loan rows have
  the outstanding amount and payment; the repaid share exists as a helper but is not shown.
  Policy rows have the next payment.
- The portfolio history carries a daily value per class, and a helper already turns one class
  into a line (the Akcie and Krypto heroes use it).
- Properties and loans are linked through their own link table.

**Website**

- Astro, six pages per language, ten languages with a parity test. The landing page is assembled
  from section components (hero, features, tracks, phone, sync, trust, getting started, FAQ,
  download teaser). Screenshots live in `public/screenshots` as 1440 px PNGs with 720 px and WebP
  copies; only English and Czech variants exist.
- `_headers` sets a Content-Security-Policy of `default-src 'self'` with no inline script or
  style and `connect-src 'none'`, and `check-dist` fails the build on a weaker policy, a request
  to another host, or an over-budget group of files (screenshots and social images excluded).
