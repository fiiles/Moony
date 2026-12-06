# First-impression UX audit: website, desktop app, iPhone app

Date: 2026-12-06 · App 1.5.1 (desktop, local main), 1.5.0 binary on the phone · Site as live on
moonyfinance.com (shows 1.5.0)

The question this audit answers: **does a stranger understand within seconds what Moony does and
what it can do, and do they want to install it and play with it?**

## Verdict

Not yet, and the reason is the same on all three surfaces: **Moony shows its caution first and its
best moments last.**

- The product has a strong "wow" path: a built-in sample profile with four years of history, a
  stocks list with real logos, a projection that says "975 336 € in 20 years", deadlines that tell
  you when to cancel an insurance policy. A newcomer meets almost none of it early.
- What a newcomer meets early is protection: AES-256, recovery keys, "experimental", "coming
  soon", "off by default", an unsigned-installer warning. All true and worth keeping, but it is
  the reason to stay, not the reason to come.
- The visual system is calm and consistent across site, desktop and phone. That part works. The
  work is in order, emphasis and defaults, not in a redesign.

The three changes with the most effect for the least work:

1. Tell website visitors that the app opens with a sample profile they can explore without a
   password. Today the site never says so.
2. Move Projection and Stock analysis out of the collapsed "Nástroje" group. They are the most
   impressive screens and the hardest to find.
3. Change the default chart range from 30 days to a year (or everything). At 30 days four years of
   growth look like a nervous flat line.

The onboarding pass adds one finding of the same weight. The statement import is the best moment in
the product: a year of transactions, 94 % categorised, in about two seconds. But it changes
nothing on the home screen, which stays "one dot, no history yet" for days, and the import's last
step does not point to Cashflow, where the result is. The product does the hard part very well and
then does not show the user what they got (O1, O2).

## How this was done

An expert walkthrough as a first-time user, in Czech, light mode:

- **Website**: the live landing page top to bottom at 1440 px and 375 px, the download page, and
  the English copy in `Moony-site/src/i18n/en.json`.
- **Desktop**: a fresh home folder, so the real first run: welcome animation, the choice screen,
  the sample profile (Overview, Bank accounts, Cashflow, Spending plans, Stocks, Stock analysis,
  Projection, Watchlist, Loans, Real estate, Insurance), then the five-step wizard into an own
  profile and its empty Overview, Stocks, Cashflow and Projection.
- **iPhone**: iPhone 17 simulator, clean install: the choice screen, the sample profile, all four
  tabs and the stocks screen.

A second pass the same day followed the whole onboarding path, from the second launch to the first
real value from own data (section "Onboarding, end to end"):

- **Desktop**: the lock screen and the forgotten-password path with a real recovery key; the
  checklist's steps one by one: a first statement import (a generated 12-month Fio export with 453
  transactions, then two files from banks Moony does not list), a first budget, a first
  investment, the backup and sync settings; the "join sync" and "restore" entries on a clean first
  run.
- **iPhone**: the six-step wizard, the first Overview, the second launch, and the route to the
  statement import.

Not covered: dark mode, the other nine languages, Windows and Linux, the release build's timing,
a real installer, the App Store listing. Not completed because they need something this setup
lacks: pairing with a sync server, restoring a real backup, saving a backup file (system dialogs),
picking a file in the phone's Files app, the Face ID offer (the simulator had no face enrolled).
The phone wizard was driven through the app's phone layout in a browser against the simulator's
backend, because the simulator refused typed text; its screens were then checked on the simulator
where possible.

No real users were observed; this is one reviewer's reading, so treat the ranking as a hypothesis
to test, not a measurement.

## Ranked improvements

Effort: S = hours, M = a day or two, L = needs a design round first.

| # | Change | Where | Effort |
|---|---|---|---|
| 1 | Say on the site that a sample profile is built in; make "look around first" the first step | Site | S |
| 2 | Lift Projection and Stock analysis out of the collapsed Tools group | Desktop | S |
| 3 | Default chart range: a year or all, not 30 days | Desktop, phone | S |
| 4 | Cashflow: do not open on a month that has barely started | Desktop, phone | S |
| 5 | Phone sample profile: exploration links instead of a black "leave" button; sample button above the fold | Phone | S |
| 6 | Re-shoot site screenshots: cropped, larger, current, localized; add Projection and the stocks list | Site | M |
| 7 | Rebuild the landing page around three questions; fold the caveats into short cards | Site | M |
| 8 | Wizard: start with "what do you want to track" and the first balance, security after | Desktop | M |
| 9 | Projection: monthly deposit and return as inline controls | Desktop | M |
| 10 | A 15–20 second silent screen recording in the site hero | Site | M |
| 11 | After the wizard: show what the empty screens will become | Desktop | M |
| 12 | Give the four phone tabs distinct first screens and clearer names | Phone | L |

From the onboarding pass (details in "Onboarding, end to end"). O1 and O2 belong next to items 1–3
in priority:

| # | Change | Where | Effort |
|---|---|---|---|
| O1 | After an import, offer to draw the account's past balance from the statement, so the home chart is not one dot | Desktop, phone | M–L |
| O2 | End the import with "see where the money went", leading to Cashflow | Desktop, phone | S |
| O3 | Checklist steps open the task itself, not a list page | Desktop, phone | S |
| O4 | Phone: "Importovat výpis" as a visible button on an account without transactions | Phone | S |
| O5 | "Protect your data": lead with the backup until a hosted sync server exists | Desktop, phone | S |
| O6 | Recovery key: one grouping everywhere; one kind of confirmation | Desktop, phone | S |
| O7 | First budget: offer the observed average as the amount | Desktop | S |
| O8 | First investment: search by name as you type, propose the price for the chosen date | Desktop | M |
| O9 | Unknown CSV: show the recognised columns as a short summary, the full form on request | Desktop | M |

## The thread that already exists

The sample profile's welcome card on desktop asks three questions and links each to a screen:

> **Kam mizí peníze** → Cashflow · **Jak si vedou akcie** → Analýza akcií · **Co bude za dvacet
> let** → Projekce

This is the best piece of positioning in the whole product. It says what Moony is for in the
user's own words, and each question has a screen that answers it. It appears in exactly one place,
and a user can dismiss it in one click. Most recommendations below amount to: **make these three
questions the spine of the site, the first run and the phone.**

## Website

### W1. The site never mentions the sample profile

Evidence: no occurrence of a demo or "try it" in the landing copy. "Getting started" step 1 reads
"Create your profile. Choose a currency and a password. Save your recovery key."

Why it matters: the first thing the site promises after download is a chore. The actual first
thing in the app is a choice between that chore and a ready-made profile with accounts, stocks,
crypto, a flat with a mortgage and four years of history. That is the single strongest reason to
install "just to look", and it is invisible.

Change:
- Hero note, under the button: "Opens with a sample profile. No sign-up, no password."
- "Getting started" gets a step 0: "Look around first. A sample profile with four years of history
  is built in."
- One FAQ entry: "Can I try it without entering my data?"

### W2. The headline names the category, not the product

"Vaše finance na jednom místě" / "Your finances in one place" fits every finance app ever made.
The second sentence carries the real difference (data on your own devices) but reads as a detail.

Candidates, in the site's plain voice:
- "See everything you own and owe. On your own computer."
- "Your whole net worth, on your own computer."
- "Accounts, investments, property and loans in one picture. Stored only with you."

### W3. Screenshots are too small and too grey to sell anything

Evidence: the hero image shows a full 1400 px app window at 610 px wide. Apart from the net worth
figure nothing is legible. The four feature images are whole-window captures at 662 px. On a phone
they shrink to about 340 px, where a whole desktop window is a grey rectangle. The hero already has
a cropped phone variant (`dashboard-cs-mobile.webp`), and that one works.

Change: crop every image to the part that makes the point (the chart and three tiles; six stock
rows with logos; the projection headline and curve), show it larger, let a click open the full
window. Use the cropped approach at every width, not only on phones.

### W4. Screenshots are out of date and mixed in language

- The sidebar in the screenshots lists "Rozpočty" and "Plánování cashflow". The current sidebar
  has neither (budgets merged into Cashflow; planning moved to Tools).
- On the Czech page the loans image and the phone image are English (`loans.webp`,
  `phone-overview.webp` have no localized variant) next to Czech ones.
- The bank account image shows an account called "Current account 4" with a month balance of
  "+ 31 €". Neither helps.

### W5. The most persuasive screens are not on the site

Missing entirely: Projection, the stocks list with company logos and green gains, Spending plans,
the "Co vás čeká" deadlines. The investments section leads with Stock analysis, which is the
densest screen in the app (time-weighted and money-weighted return, drawdown, contribution in
percentage points). It impresses an expert and tells a newcomer nothing at a glance.

Change: stocks list as the investments image, analysis one click deeper. Give Projection its own
section; it is the screen people will screenshot.

### W6. A third of the page is caveats

After the features come, in order: three long privacy paragraphs; sync (badge "Experimental", own
server required, "Moony Cloud – coming soon", two warning paragraphs); AI integration (badge "Off by
default", cloud-processing disclaimer); Android "coming soon"; a Windows unsigned-installer warning
inside the download teaser. Every statement is honest and should stay true. Together they make the
bottom half of the page read like terms and conditions.

Change: keep one "Yours" block with three one-line facts and a link to the privacy page. Turn sync
and AI into two compact cards with one sentence and a link each; their own pages carry the
warnings. Keep the Windows note on the download page, where the person about to hit it is reading.

### W7. The tinkerer's hooks are at the bottom, phrased defensively

For the audience that installs things to play with them, the bait is: open source, a local
database file, MCP for an AI agent, a self-hosted sync server, CSV/CAMT.053/MT940/OFX/QIF import,
broker imports, export, ten languages, 45 currencies. Today these are spread over a collapsed
"Supported formats" disclosure, a footer line and the two caveat-heavy sections.

Change: one band near the top third, stated as capability, for example "Open and yours to poke at":
open source · your data in one local file · talks to your AI agent over MCP · sync through your own
server · imports from your bank and broker.

### W8. Nothing moves and nothing has colour

The page is static and monochrome; the only colour is the green inside small screenshots. The calm
suits the product, but nothing pulls the eye to the one thing to look at. A short silent loop of the
sample profile (switch the range to "All", open Stocks, open Projection) in the hero would explain
the app faster than any paragraph. One use of the chart indigo or gain green in the hero would be
enough colour.

### W9. Proposed page order

1. Hero: outcome headline, one trust line, download, "opens with a sample profile", large cropped
   image or loop.
2. "Where does the money go" → cashflow and import.
3. "How are my investments doing" → stocks list, then analysis.
4. "Where will I be in twenty years" → net worth and projection.
5. Everything else you can track (property, loans, insurance, deadlines) as a compact grid.
6. On your phone.
7. Open and yours to poke at (W7).
8. Yours: three trust facts, link.
9. Download, FAQ.

## Desktop app

### D1. The first screen is two text cards

The choice screen ("Jak chcete začít?") is clear, and offering the sample profile is the right
call. But both cards are text with four ticks each, the own-profile card has the dark primary
button, and the first screen already carries "AES-256 · bez cloudu" plus a footer "AES-256
(SQLCipher)".

Change: put a small picture of the sample Overview in the sample card, so the user sees what they
get. Make the two buttons equal in weight, or make the sample the primary one; the user who wants
their own profile will find a button that says so. Keep one trust line, drop the cipher names here.

Opening the sample took about 15–20 seconds with only a spinner in the button. That was a debug
build, so the real figure is unknown; if a release build takes more than about three seconds, show
what is being prepared.

### D2. The best screens are in a collapsed group below the fold

Evidence: "Nástroje" is collapsed by default (`src/components/common/nav-config.ts:250`). It
holds Cashflow planning, Projection, Stock analysis, Stock transactions, Watchlist and two
calculators. In the sample profile at the default 1400×850 window the sidebar list is 583 px tall
in a 523 px area, because the sample card occupies the bottom, so the group header sits at the very
edge and its items need scrolling.

Why it matters: two of the three welcome-card questions point into this group. Once the card is
dismissed there is no visible route to the most impressive screens. The name "Tools" also
undersells them; a projection of your net worth is not a tool in the sense a mortgage calculator
is.

Change, smallest first:
- Open the group by default.
- Better: put Stock analysis, Stock transactions and Watchlist under Investments, Cashflow planning
  under Money, Projection directly under Overview. Leave only the two calculators in Tools.
- Shrink the sample card in the sidebar to one line; the top bar already carries a "Ukázková data"
  badge.

### D3. The default 30-day range hides the story

Evidence: Overview opens on 30 days (`src/pages/Dashboard.tsx:44`). In the sample profile that is
"+ 0,2 %" on a jagged line, with the axis zoomed to 312,5–320 thousand so that noise looks like
drama. One click on "Vše" shows a clean rise and "+ 128 %".

The same default costs the phone more: the stocks screen opens with a red "▼ 4,7 %" on a portfolio
that is 47,5 % up.

Change: default to a year, or to the longest range once more than about 90 days of history exist.
Remember the user's last choice.

### D4. Cashflow opens on a month that has barely started

Evidence: on 6 December the screen showed 12 transactions, income 4 195 €, spending 344 € and
"míra úspor 92 %". The welcome card's first link, "Kam mizí peníze", lands exactly here. The phone
adds "Období ještě neskončilo, čísla se doplní s dalším výpisem"; desktop says nothing.

When the current month has no transactions the screen opens on the newest month that has some
(seen after the test import: it opened on November). The problem is only the month with a few
days of data.

Change: for the first days of a month open the last finished month, or keep the current one and
label the figures "so far" with no savings rate. At minimum copy the phone's note to desktop.

### D5. Projection: the peak moment has no handle to grab

The headline "Čisté jmění za 20 let: 975 336 €" is the most emotional number in the app. But in the
sample profile the monthly deposit is 0 €, and changing anything means opening "Parametry
projekce". Playing with "what if I put in 300 a month" is the most natural way to tinker with a
finance app, and it is one dialog away.

In a new own profile with one account the screen draws a flat line from 48 500 Kč to 48 500 Kč
with a scenario fan around it and "0,0 % ročně". That is technically right and says nothing.

Change: monthly deposit and expected return as inline controls beside the chart, updating as they
move. With too little data, replace the fan with a prompt: "Add what you save each month to see
where it leads."

### D6. The wizard asks for trust before it gives anything

Order today:

1. **Soukromí**: three paragraphs naming AES-256, the sync server, Yahoo Finance, ECB, Financial
   Modeling Prep and an encrypted ZIP, plus currency and country.
2. **Účet**: first name, surname, e-mail (optional), password twice.
3. **Klíč**: the recovery key, retyping two of its groups, and a note naming `salt`, `key.enc`
   and `recovery.enc`.
4. **Co sledovat**: four cards (accounts and cashflow, investments, property, loans and
   insurance).
5. **První účet**: name and balance.

Observations:
- The first three steps are about protection. The first moment that concerns the user's money is
  step 4. The preview on the right is a grey wireframe until step 5, where typing a balance makes
  it show "48 500 Kč". That is the nicest moment in the wizard and it comes last.
- Step 4 is also the clearest statement of what the app can do. It would serve as the first
  screen.
- Step 2 is titled "Založte si účet" one screen after "žádný účet u nás", and "účet" then means a
  bank account in step 5. "Jméno a heslo" avoids both collisions.
- E-mail is stored in the profile and, as far as the services show, used for nothing. In an app
  whose promise is that nothing leaves the device, asking for it raises a question it cannot answer
  well. Surname has the same problem to a lesser degree.

Change: What to track → first account and balance (preview fills in) → name and password →
recovery key. Shorten the privacy step to three lines with a "more" link and attach it to the
password step, where it explains why there is a password. Drop e-mail. Move the file names from
step 3 to Help. The recovery-key check itself is sound and should stay.

### D7. After the wizard the reward is one dot

The new Overview shows a net worth figure, an empty chart with a single point, "zatím bez
historie" and a four-item checklist. After about three minutes of setup that is a thin payoff, and
the note says the trend appears only "after the first few daily snapshots".

- The checklist is worded as tasks ("Importovat bankovní výpis"). Wording it as outcomes would
  pull harder: "Import a statement and see a year of spending straight away."
- "Ochránit data" leads with switching on sync, which the site calls experimental, and offers the
  backup as a small link underneath. Backup should lead.
- Empty pages (Stocks, Cashflow) say "nothing here yet" with a button. They do not show what the
  page becomes. A faded sample image or three lines of "what you will see here" would.
- Once an own profile exists the sample profile is deleted, so there is no way back to see a full
  screen for reference. If that decision stands, the empty states are the only place left to show
  it.

### D8. Smaller things

- The allocation donut lists "Ostatní aktiva 4 %" directly above "Ostatní 3 %" (also on the
  phone). Two different "other" rows next to each other; name the remainder by what is in it.
- On a weekend the Watchlist shows 0,00 % for every row and "Dnes nejvíc: Amazon 0,00 %". Show the
  last trading day's move instead.
- The sidebar scroll position shifts on each navigation in the sample profile because the list
  overflows (see D2).
- Every page follows eyebrow, title, description, three or four tiles, chart, table. That
  consistency is a strength. The cost is that each tile carries a third grey line and each title a
  sentence of mechanics; a first-time reader gets a lot of small grey text per screen.

## iPhone app

### P1. The sample button is below the fold

On an iPhone 17 the first screen shows the own-profile card with its black button and only the top
of the sample card; "Otevřít ukázku" needs a scroll. The screen is text only. While scrolling, the
language picker stays fixed and overlaps the card title.

Change: two compact rows or cards that both fit one screen, the sample one with a small picture.
Let the language picker scroll with the page.

### P2. In the sample profile the loudest element is the exit

The top card says "Prohlížíte ukázková data" and its only control is a full-width black "Založit
vlastní profil". The user arrived three seconds ago and the screen's strongest element asks them to
leave. The desktop card offers three things to explore; the phone offers none.

Change: the same three questions as tappable rows; the own-profile action as a quiet link. The
"Ukázka" chip stays in the header on every screen and is the natural home for the exit (its menu
was not opened in this audit).

### P3. Three of four tabs open with the same picture

Přehled opens with net worth and a 30-day line. Finance opens with the cash total and a 30-day
line. Majetek opens with total assets and a 30-day line whose shape is nearly identical to
Přehled's. At a glance the tabs do not look like different places.

The names add to it. "Finance" holds accounts, loans and insurance. "Majetek" is subtitled
"Investice, nemovitosti a hotovost", so cash belongs to both. "Finance" could mean anything in a
finance app.

Change (needs a design round): let each tab open with what is unique to it. Majetek with the
allocation, since the chart is already on Přehled; Finance with the list of accounts. Consider
"Účty" for the Finance tab. The Cashflow tab's title "Cashflow" sits above a sub-tab also called
"Cashflow"; the sub-tab could be "Měsíc" or "Přehled".

### P4. The list you came for is under the fold

The stocks screen stacks the value, the range switch, the chart, three tiles, the Positions/Watchlist
switch and a sort control before the first position. The positions, with their logos, are the
appealing part.

Change: a shorter chart on this screen, or the tiles as one compact row, so that at least two
positions show without scrolling.

### P5. No projection on the phone

There is no projection anywhere in the phone app. It is the screen best suited to a phone: one
number, one curve, one slider. Worth considering as the next phone feature once D5 exists on
desktop.

## Onboarding, end to end

### The path as a new user walks it

| Step | What happens | Reading |
|---|---|---|
| Choice screen | Own profile or sample profile | Clear; see D1, P1 |
| Wizard | 5 steps on desktop, 6 on the phone | Security first; see D6, O10 |
| First Overview | One figure, one dot, a 4-step checklist | Thin; see D7 |
| Checklist → import | Lands on a list page; the import is 2 more clicks (desktop) or hidden in a "⋯" menu (phone) | See O3, O4 |
| Import, known bank | Recognised, 453 rows, 94 % categorised, about 2 seconds | Excellent |
| Import, unknown bank | Columns guessed at "95 %" when headers mean something; a 17-control form either way | See O9 |
| After the import | "Statement imported", links to the rows and to 27 uncategorised | No reward offered; see O2 |
| Overview again | Unchanged: one dot, "zatím bez historie" | The biggest gap; see O1 |
| Cashflow | 12 months of bars, categories, savings rate | The real payoff, unannounced |
| First budget | Dialog knows the average, leaves the amount empty | See O7 |
| First investment | Live price, conversion, dividend estimate at once | Good payoff; see O8 |
| Protect data | Leads to sync, which needs your own server | See O5 |
| Day two | Lock screen, then the same Overview as day one | See O1 |

### What works and should be shown off

The import of a statement from a listed bank is the best moment in the product. A 12-month Fio
export went from drop to a categorised preview in about two seconds, skipping the column step
entirely: 453 transactions, 426 of them categorised, none failed. (The dialog also checks for
duplicates and keeps an import history; neither was exercised here.) Setting a budget afterwards showed "Nad limitem 120 %" immediately. Adding
one ETF gave a live price, a value in CZK and a dividend estimate straight away.

None of this is promised with numbers anywhere. The site says "Start with a bank statement"; it
could say "Drop in a year of statements and see where the money went in seconds". The wizard's
last step could say the same.

Caveat: the Fio file was generated for this test in Fio's format, with common Czech merchants. A
real export with rarer counterparties will categorise less than 94 %.

### O1. A year of imported data changes nothing on the home screen

Evidence: after importing 453 transactions covering December 2025 to November 2026, Overview still
showed "48 500 Kč · zatím bez historie" and a chart with one point. The account page's three tiles
were dashes: "bez záznamu před začátkem roku", "zatím jediný záznam", "bez úročení". After also
adding an investment the figure became 88 323 Kč, still one point. The chart's note says the trend
"appears after the first few daily snapshots". Day two looked the same as day one.

Why: an account's balance is a value the user records by hand, and imported transactions do not
change it or build its past ("Zůstatek se zadává ručně a importované transakce ho nemění"). That
rule protects a hand-entered value, and it should. The side effect is that the home screen, the
one the site's hero shows full of history, stays empty for a new user for days, whatever they
import.

Change to consider: at the end of an import, when the account has one balance record and the
statement covers a period, offer: "Draw this account's balance for the last 12 months from this
statement?" The app knows today's balance and every movement back to the statement's start, and
bank formats such as Fio, CAMT.053 and MT940 carry opening and closing balances as a check. The
user says yes once; the hand-entered value stays authoritative and the derived points are marked
as derived. The result is a real curve on Overview within the first session.

This touches the history model (ADR 0016) and the rule that a manual value holds, so it is an
owner decision and not a quick fix. Whether some of it already exists behind "Historie zůstatku"
was not checked.

### O2. The import ends with housekeeping, not with the reward

The last step says "Výpis naimportován" with four counters (updated, imported, duplicates,
errors) and "Co dál": show the imported rows, or review the 27 uncategorised. The screen that makes
the import worth doing is Cashflow, and nothing points to it. A user has to think of clicking it.

Change: primary button "Podívat se, kam šly peníze" to Cashflow, opened on the newest full month.
The 27 uncategorised as the secondary action. One counter line instead of four tiles when
duplicates and errors are zero.

### O3. Checklist steps lead to list pages

- Desktop, "Importovat bankovní výpis" → the Bank accounts list. From there: the secondary button
  "Importovat výpis" → a dropdown with one account in it → the dialog.
- Desktop, "Nastavit rozpočet" → the Cashflow page. The user has to find "Nastavit limit" in the
  category table.
- Desktop, "Přidat investici" → the Stocks page, where the button is prominent. Fine.
- Phone, "Importovat bankovní výpis" → the Finance tab, which has no import control (see O4).

Change: each step opens its task. The account page already accepts `?import=1`, so the import
step can go straight there when there is one account; with one account the dropdown can be
skipped everywhere.

### O4. On the phone the import is four taps deep behind an icon

Path: checklist → Finance tab → tap the account → "⋯" → second menu item "Importovat výpis". The
Finance tab's own "⋯" holds sorting and export only. On an account with no transactions the two
visible buttons are "Změnit zůstatek" and "Přidat transakci".

The import sheet says "Vyberte soubor, který jste si stáhli z banky" and offers a file picker. It
does not mention sharing a statement from the banking app into Moony, which the site lists as a
headline phone feature.

Change: on an account without transactions make "Importovat výpis" the main button. In the sheet
add one line: "Or open the statement in your banking app and share it to Moony."

Also on the phone: the "Začínáme" checklist is the last block on Overview, under the figure, the
tiles and the allocation. On desktop it is the first. A new phone user sees an almost empty screen
and has to scroll to learn what to do.

### O5. "Protect your data" leads to something most people cannot do

Evidence:
- The checklist's last core step says "Zapněte synchronizaci…" and links to Settings → Sync, with
  the backup as a small second link, "Nebo si uložte zálohu".
- Settings → Data says "Data nejlépe ochrání synchronizace" with the only dark button on the page;
  "Zálohovat nyní" is a plain one.
- Settings → Sync asks for "připojovací kód svého synchronizačního serveru" and does not say what
  a sync server is or where one comes from.
- The phone wizard has a whole sixth step for this, with "Nastavit synchronizaci" as its button
  and "Teď ne" as the way out.

Meanwhile the site calls sync experimental, says a hosted server is "coming soon", and tells
people to keep backing up because sync carries deletions to every device. So the app's first
advice is a path that needs a self-run server, and the site's advice is the path the app plays
down.

The code comment records this order as an owner decision of 17 November. It reads as made for the
time when a hosted server exists. Until then: lead with the backup, name sync as the option for
people who run a server, and link to how to get one.

One sentence in the phone's sixth step deserves better placement: the data is only on this phone
and is not part of the iPhone's own backup. That is the single most important fact for a phone
user and it sits in body text under a sync heading.

### O6. Recovery key: two shapes, two ceremonies

The forgotten-password path works: key, new password, a new key, back in the app.

- The key is shown as six groups of four ("2BKQ-TZUM-ARQM-XJS8-N4YR-JZTC"). The field that asks
  for it shows the placeholder "XXXXXX-XXXXXX-XXXXXX-XXXXXX", four groups of six. Someone
  comparing the paper in their hand to the field sees a different shape.
- The wizard confirms the key by asking the user to retype two groups. The key is on the same
  screen, so the check passes by reading upward; it proves typing, not that a copy exists. The
  recovery path confirms the new key with one checkbox. Two ceremonies for one purpose.
- The button says "Obnovit účet"; see the note on "účet" in D6.
- After recovery the old key is void and a "Zrušit" link sits under the new one. What cancelling
  means at that point is not clear from the screen.

Change: one grouping in the placeholder. One confirmation in both places: either the checkbox, or
a check that hides the key first so that it tests the copy.

### O7. First budget: the app knows the number and does not offer it

The dialog shows "Pozorovaný měsíční průměr: 11 654,58 Kč z 6 celých měsíců" under an empty amount
field. It also asks for "Platí od měsíce" and "Platí do měsíce" with a sentence about replacing
later changes.

Change: put the rounded average in the field, or as a one-tap suggestion. Keep the date range
behind "Upřesnit období"; a first budget needs an amount and nothing else.

### O8. First investment: three things a newcomer has to know

- The field is labelled "Ticker" with the placeholder "AAPL". It does search by name ("vanguard
  all world" found two funds), but only after pressing the magnifier, and nothing says so.
- Choosing a result fills the name and the currency. The price stays 0, so the user needs the
  price they paid per unit.
- The purchase date defaults to today. A holding owned for years, entered quickly, becomes "bought
  today": a one-point chart and a gain measured from whatever price was typed.

Change: label "Název nebo ticker" and search while typing. Ask "Kdy jste nakoupili?" plainly and
propose the market price of that day as the price, marked as an estimate. Offer the broker import
from inside this dialog; for anyone with more than a few trades it is the better door.

### O9. An unlisted bank's CSV: good guesses, shown as a long form

With a file whose headers mean something ("Datum zaúčtování", "Částka", "Název protistrany"…) from
a bank Moony does not list, the columns were filled in with "95 %" next to each. Good. But the
user still gets the whole mapping step: about 17 controls, several paragraphs of explanation
(bank codes, IBAN rules, header rows), and the data preview at the very bottom.

With a file whose headers say nothing ("Pole A" to "Pole E") nothing was filled in, although
column A holds ISO dates, column C signed amounts and column D a running balance. That case is an
extreme and rare.

Change: when the guesses are confident, show a short summary ("Datum: Datum zaúčtování · Částka:
Částka · Protistrana: Název protistrany") over a few preview rows, with "Vypadá to dobře" and
"Upravit". The full form opens on "Upravit". Guess from the content when headers do not help.

The first step of the dialog lists formats and banks but not where the file comes from. The stock
import explains how to get the file from each broker; the bank import could do the same for the
listed banks, at least "Internet banking → Výpisy → Export CSV".

### O10. The phone wizard

- Six steps against the desktop's five; the sixth is the sync step from O5.
- Step 2 puts five text fields on a phone keyboard: name, surname, e-mail, password, password
  again. See D6 on e-mail and surname.
- Face ID is offered by a sheet after the first unlock, according to the code; it could not be
  seen here. Until the user accepts it the second launch asks for the full password, which is
  right.
- The lock screen and the wizard carry the same cipher footers as desktop.

### O11. Arriving from another device

"Připojit k synchronizaci" on the first screen leads to: a password for this device, then a
recovery key, and only in step 4 the pairing. A wrong or expired code is discovered after two
steps of ceremony. The preview panel beside it still reads "Takhle bude vypadat váš přehled …
zaplní se prvním účtem a importem výpisu", which is not what is about to happen to someone whose
data is on its way.

"Obnovit ze zálohy" opens the system file picker with no screen in between. That is quick; one
line on what the file is called and where a backup usually lives would help someone doing this
once in three years.

Neither path was completed.

## Across all three

- **Voice.** "AES-256" appears on the choice screen twice, in the wizard, and under the lock
  screen; "SQLCipher" in two footers. One plain line ("Encrypted, stored only on this computer")
  does the same job for most people. Keep the cipher names in Help and on the privacy page.
- **One story.** Site sections, the choice screen, the welcome card and the phone's sample card
  should use the same three questions in the same order. Today each surface introduces the product
  in its own way.
- **Terms.** "Volné prostředky" on desktop is "Volné peníze" on the phone. "Účet" means both the
  profile and a bank account in the wizard.

## Worth keeping as it is

- One visual language across site, desktop and phone, and it holds up.
- The sample profile itself: real tickers, real prices, real logos, believable transactions.
- "Co vás čeká" on Overview. Deadlines such as "notice period ends in 18 days" are a concrete
  benefit no spreadsheet gives.
- The honesty of the copy. The recommendation is to move the caveats, not to soften them.
- The live preview in the last wizard step.
- The phone's note on an unfinished period.

## Open questions for the owner

1. Is e-mail in the profile used for anything a user would notice? If not, D6 suggests removing it.
2. Is deleting the sample profile once a real one exists still the intended behaviour, given D7?
3. Were the phone tab names "Finance" and "Majetek" a deliberate decision (as "Cashflow" was)?
4. How long does the sample profile take to open in a release build?
5. O1: may the app draw an account's past balance from an imported statement, with the user's
   yes, or does the rule that only hand-entered balances count rule that out?
6. O5: was "sync first, backup second" decided with a hosted server in mind, and should the order
   flip until one exists?

## After the prototype review (6 December)

Prototypes of the changes: `docs/specs/2026-12-06-first-impression-{desktop,mobile,site}-prototype.html`.
Each one lists the owner's decisions of 6 December and what is still open in its notes drawer. The
website hero recording is `docs/specs/2026-12-06-hero-loop/` (ten languages), made with
`record.mjs` and `encode.py` in the same folder.

Added to the list by the owner during the review:

26. **Chart area fill.** The app's line charts fade the area under the line with a gradient. The
    owner prefers the even, lightly tinted fill the prototypes draw (see the charts in the phone and
    website prototypes). Apply it to the app's area charts on desktop and phone, and keep the design
    system reference (`docs/design-system`) in step.
