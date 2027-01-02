# Changelog

All notable changes to Moony are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- **Sync: a phone can add another phone.** "Add a device" on a phone and "Connect this device" on the new phone both opened the camera, and neither showed a code to scan. The phone that syncs now asks what you are adding: for a phone it shows the code, for a computer it scans the code the computer shows. Only the phone that already syncs needs this version.
- **Security updates of dependencies.** `zbus` 5.19.3 and `zvariant` 5.15.3 (RUSTSEC-2026-0724, RUSTSEC-2026-0740, RUSTSEC-2026-0741, RUSTSEC-2026-0752), which only the Linux app uses: another program on the same computer could stop notifications, or showing a file in the file manager, until Moony was restarted. Other dependencies are updated too, among them Tauri 2.13.1.

### Built, switched off

In the code and off in release builds. An entry stays here, under *Unreleased*, when a version is
cut, and moves into a version's section with the release that switches it on.

- **Moony cloud connection codes.** Moony cloud is not open yet and hands out no codes, so nobody meets this. Unlike the rest of this list it is not behind a flag: every build accepts a connection code from Moony cloud in the sync setup on the computer and the phone, and the sync screen shows what it knows about your access: the plan and its size, until when it runs or that it has no end, and, once it ended, the day the server deletes its copy. A notice tells you when access ends soon or has ended, and one notification when sync stops because of it and one when it runs again. Turning sync off keeps your Moony cloud account number on that device so you can continue with it later; "Delete data in Moony cloud", on the computer and the phone, deletes the account and its data on the server for every device and leaves your data on the devices.
- **Moony cloud plans and payments.** On the computer, the sync screen lets you choose a Moony cloud plan and pay on the payment page in your browser; the app moves on by itself once the payment arrives. You can manage the subscription and change the plan from the subscription page, and every state is shown: a free trial and when it ends, the next renewal, a failed payment and until when it is retried, a cancelled subscription and until when it runs, and an ended one with "Renew". The storage card offers a larger plan when your data come near the limit. Deleting your data in Moony cloud says that the subscription is cancelled with it and that the paid period is not refunded. The phone shows the same states as facts and never offers a purchase. This is behind the Moony cloud flag, which is off in release builds.

## [1.7.1] - 2026-12-27

### Changed

- **Bank statements: a description that tells you which payment it was.** The bank presets now put into a payment's description every column that helps to recognize it, where the bank's file has it: the message for the recipient, your own notes, the name of a standing order, the merchant and its place, the variable and specific symbol, references and mandates, and the type of the payment. Empty symbols ("0") and "NOTPROVIDED" are left out. Payments you already have keep their description. Importing a period you imported before still recognizes them as duplicates, also when they were stored with the shorter description; only a payment that was stored with neither a description nor a counterparty cannot be recognized this way, so check the preview.

### Fixed

- **Bank statements: exports of ČSOB, mBank (Czech Republic), MONETA, Komerční banka from KB+ and ING Germany are recognized.** Their presets expected column names these banks do not use today. KB+ has a preset of its own; when the account's bank is Komerční banka, Moony picks the one that fits the file. Air Bank's dates (day/month/year) are no longer ambiguous. The column names come from public descriptions of the exports, not yet from a statement of a customer.
- **Bank statements: accented column names in a file with an older text encoding** are read correctly also when the profile's country is not the bank's.

## [1.7.0] - 2026-12-22

**If you use sync, update Moony on all your devices.** This version fixes a repair that could replace a device's data with an older copy (see *Fixed*). The iPhone app gets this version once Apple has reviewed it.

### Added

- **Storage overview.** Settings → Data and backups shows how much space your data take on this device: the database, the photos and documents of your properties, insurance documents and the backups Moony made itself. "What takes up space" lists the largest items and opens the place where each can be deleted. With sync on it also shows how much of the sync server's limit is used (a sync server 1.1 or newer), with a quiet notice from 80 %. When the server is full, only new documents and photos wait on the device where they were added while everything else keeps syncing, and you get one notification when they start waiting and one when they have been sent. The phone shows the same in its settings.
- **Phone: add payments to a spending plan from every account at once.** An open plan has "Add payments" by its payments and in its menu. The sheet lists the payments of all accounts by day; you can search by counterparty or category and narrow the list to payments without a plan, to one account or to a period, and what you chose stays chosen when a filter changes. Incoming payments are offered too and lower what the plan has spent. The button shows the total in the plan's currency, and Undo takes the step back.

### Changed

- **Sync: one of six states in place of two dozen problem texts.** The sync screen, the top bar and the phone now say where sync stands in one line and one sentence: in order, waiting, update Moony, connect this device again, repair, or a problem with the server. A state that needs you offers the action that answers it, and the exact technical text is one tap away under "Details". Red now means there is something for you to do. While Moony only waits (the server out of reach for less than a week, a change another device has not sent yet, another device finishing a change of the device list) the state reads calmly, says that it carries on by itself and no longer turns the data status red on every page.
- **Sync: the reminder under "Data upkeep" asks only when there is something for you to do.** The reminder to check sync used to appear at once for anything but an unreachable server, also where the sync screen says Moony is only waiting: a change another device has not sent yet, another device finishing a change of the device list, a short internal error. It now follows the sync screen: quiet while Moony waits, shown when you need to update Moony, connect this device again, repair it or deal with the server, and it no longer disappears for a moment each time Moony tries again.
- **Sync: a change that never arrived no longer asks you anything.** When a change from another device was missing, Moony used to wait 14 days and then ask you, behind your password, whether to skip it, a question nobody could answer from the screen. It now goes on without the change by itself once it has waited three days and seen it missing on three different days, and says so in one quiet line. If one of your devices still has the change, Moony fills it in later without your help; if none has, the change was already lost before Moony went on. Nothing is skipped while something more serious stands.
- **Sync: one repair.** "Repair this device" and "Sync this device again" are one action. It first sends everything this device has. Only when some changes cannot be sent does it ask, with their number, whether to repair anyway; those changes then stay in the backup it makes first. After a repair that did not help, Moony says the fault is in the synced data on the server and no longer offers the same repair again.
- **Sync: a shorter removal dialog.** Removing a device asks one question, names every device that will be removed or will drop out with it, and the button says how many devices it removes. The explanation of how removal works is under "Details".
- **Sync: the device list is the record.** A device that was added, a device that was removed and a new Recovery Kit are marked on their rows in the device list for a week after you first saw them, in place of separate notices to dismiss. Notices remain where you have to act.
- **Sync: a change of the device list that one device never finished now finishes by itself.** When a device removed another one or made a new Recovery Kit and then never came online again, your other devices used to wait for it for good: they could not add a device, remove one or make a Recovery Kit. One of the waiting devices now finishes the change by itself, a day after it began at the earliest and usually within two days, and you are not asked anything. If it has not happened after two days, the sync screen names the device that did not finish and, where that is possible, offers to remove it, which finishes the change at once; the "Rejoin" button that could not work there is gone. A device on version 1.6.0 or older keeps waiting until it is updated.
- **Watchlist: a buy target and a sell target.** A watched stock can now have both: a buy target that waits for the price to fall to it and a sell target that waits for it to rise to it, each optional, the buy target below the sell target. The direction choice is gone; each target is its own milestone once reached. The table shows both targets under each other with their distance, the 52-week bar a tick for each, and the detail chart a line for each; the phone shows a badge for each. The AI assistant's `watchlist_set_target_price` tool is replaced by `watchlist_set_targets` with `buyTargetPrice` and `sellTargetPrice`. Devices on an older version keep syncing; they see and edit the first target only and leave the second one as it is.
- **Phone: the privacy policy and the source code** are linked from the end of Settings.
- **Phone: Moony's own page in place of a white one.** When the app goes to the background, the page that covers it is now Moony's background colour with the Moony mark in the middle, in the light and the dark look alike. On the iPhone it replaces the blurred, almost white card in the app switcher, and the app starts on the same page instead of a white screen. On Android the cover carries the mark too; from Android 13 on the recent-apps screen still gets no picture of the app and shows the system's own plain page, now in the colour of the look you use. What the app switcher can show of your figures is unchanged: nothing.

### Fixed

- **Sync: a repair could replace a device's data with an older copy.** This could happen after the sync server had been restored from an older backup, in version 1.6.0 and earlier with "Repair this device" or "Sync this device again". Moony now stops, replaces nothing and says how to go on: turn sync off on every device, set it up again on the device with the most complete data, and connect the others. Connecting replaces a device's data with the synced data, after a backup of what it had. If records went missing after an earlier repair, they are in the backup made just before it, under Settings → Data and backups → "Backups made before sync replaced data".
- **Android (not in a store yet).** Preparations for the Android app. The QR scanner of the sync setup no longer uses Google's ML Kit, which reported device details and usage to Google and needed Google Play services: codes are now read by the open-source ZXing inside the app, and nothing is reported to anyone. On phones with an older system WebView the tab bar no longer lies under the system navigation and the keyboard no longer covers the fields of a form; where the WebView is too old to run Moony, the app says what to update instead of showing an empty screen. Devices without a camera can install the app, and the system's date picker has Moony's colours. If you run a test build, delete and reinstall it to remove what ML Kit left behind.
- **Phone: a form field near the bottom** scrolls fully above the form's buttons when the keyboard opens.
- **Phone: first run.** Its text no longer runs through the clock while you scroll.
- **Phone: a long payment list stays smooth.** A list of payments scrolled a year back no longer slows down, and the thin light lines between its rows in dark mode are gone.
- **Phone: a spending plan category that brought money back** shows the amount as a gain instead of a negative spend with 0 %.

## [1.6.0] - 2026-12-11

### Added

- **Android: sync as on the iPhone.** Before the phone first talks to a sync server on your home network it asks for the local network permission that Android 17 requires ("Nearby devices"); without it the server could not be reached at all. Sync is now tied to the phone it was set up on (a copy of the profile on another phone has to join again), and the Recovery Kit code is copied so that it stays out of the clipboard preview and is cleared after a minute.
- **Balance history from a statement.** The import's last step can record the statement's balance and, for a CSV with a balance column, the balance of every day the statement proves, so the Overview can start at the statement's first day. A day is written only when all its transactions came from this import, the file lists its days in order and the statement's next line confirms the day's closing balance. A skipped day leaves a gap; a wrong point is still possible in rare cases (lines the import did not store that cancel each other out across a day boundary, a file that sorts each day's lines the other way round), as ADR 0038 lists under its known limits. Importing the same statement again changes nothing, and taking an import back never leaves an account without a balance. Balances you entered by hand are never replaced; the result says how many days were written, whether your own balance of the closing day stayed and how many days were left out. On the phone the statement's part of an account's balance line is dashed.
- **Adding an investment.** One "Name or ticker" field finds shares and ETFs from two typed characters, and a typed ticker works without picking it, also offline. The purchase date is empty until you choose it (opened for a stock you follow, or to retry a first investment, it starts on today or the day you gave). Once you have an instrument and a day, Moony proposes that day's closing price, or the nearest earlier one within 14 days with its date, marked "proposed price" until you type over it; a link brings the proposal back and a price you typed is never replaced. For an investment you already hold, the currency is set to the one you hold it in and a price in another currency is never proposed. Below the fields it shows what the position is worth today and the gain since purchase, in the price's own currency. When prices cannot be loaded, type the price yourself. On the desktop Stocks page a link leads to the broker import. Looking up the price asks Yahoo Finance for that ticker's daily closes; see PRIVACY.md.
- **Unknown CSV files** open on a short summary of the recognised columns when Moony is sure of them; **the import ends** on one line and "See where the money went"; the file step says where to get a statement.
- **Projection on the phone.** From the Overview, a Projection screen shows where your net worth goes in 5, 10, 20 or 30 years (your choice, 20 to start), with the range of scenarios. Each asset class has a yearly growth rate and a monthly deposit: move the slider, or tap the value and type any rate or amount; a switch leaves the class out. What you set is saved shortly after the last change, into the same parameters the computer's projection dialog edits. When nothing grows or gets added, it offers three monthly amounts to try. The sample's Overview card asks the same question.

### Changed

- Undoing an import now also removes the balance records it wrote.
- **Menu.** Projection sits right under Overview; stocks have their own group "Stocks & ETFs" with short labels; Cashflow planning moved to Money; the calculators have their own collapsed group.
- **Charts open on a year** and remember the last range you picked on each screen of this device (desktop Overview; phone Overview, Assets, Finance, Stocks, Crypto, Other assets).
- **Cashflow's running month** shows its figures "so far" with the days elapsed and no savings rate until it ends; the desktop links to the last full month. On the phone the sub-tab is now "Overview".
- **Charts** have an even, light fill under the line instead of a fading gradient.
- **A first day that leads somewhere.** Getting started now says what each step gives you and opens the task itself: the statement import over your account, the add-investment dialog, a first spending limit prefilled from what you usually spend. Protecting your data offers sync and a backup side by side. Empty Stocks and Bank accounts pages show a sample of what they will hold, and the Overview says how to fill in the past. On the phone, Getting started is the first thing on the Overview.
- **A first run that leads with the sample.** The sample profile is the first card, with a small picture of what it shows and the screen's only dark button; your own profile is the second card, with its four steps listed. One sentence says the data is encrypted and stays on this computer, and the footer shows only the version.
- **A shorter wizard, in a new order.** What to track (four areas, your main currency and banking country) → one first item (an account, an investment, a property or a loan, or none; the investment field searches instruments and also works offline with a typed ticker) → one name and a password → your recovery key. The e-mail and surname fields are gone, and the statement import is no longer part of the wizard: it is the first step of "Getting started" on the Overview. Nothing is saved until the profile exists. If the first item cannot be saved you still get in, see a message, and the Overview opens that item's dialog again (only the investment dialog is prefilled). The phone follows the same order and then asks about Face ID and a backup.
- **"Accounts & cashflow" can be switched off.** All four areas are now optional, at least one stays on. With it off the money pages leave the menu, Getting started has no import or budget step, the Overview has no "Free cash", and on the phone Finance has no accounts section while Cashflow offers a button to turn the area back on. Nothing is deleted, and net worth still counts the cash. Existing profiles keep it on.
- **The recovery key is confirmed with one checkbox** instead of retyping two groups, in the wizard on both platforms and in both places that change the password. The recovery screen's example shows the key's six groups.
- **Unlock during the wizard.** If the app locks while the wizard is open after the profile exists (on the computer after the idle time, on the phone in the background), the unlock form shows in its place; after the unlock the wizard is back on the same step with what you entered, and what is left to save waits until then.
- **Phone: a first run that leads with the sample.** The sample profile is the first choice, with a small picture of its Overview, and both choices fit on one screen of an ordinary phone. In the sample, the Overview card asks "Where the money goes", "How the stocks are doing" and "What twenty years bring" and opens the screen that answers each; a question is left out when the area it belongs to is switched off. An account without transactions offers "Import statement" as its first button, with "Update balance" and "Add transaction" in a row under it.
- **Phone: Wealth and Finance as tiles.** Each asset class and each account is a tile, two in a row, with its name, one number and one labelled figure: the 30-day change for stocks, crypto and cash, the next coupon or maturity for bonds, your equity and share for real estate, this month's net for a current account, the rate of a savings account, the converted balance of a foreign one. Loans and policies are one-line rows with a name and one number, and when and how much is paid next is said once, under "Upcoming payments". Finance opens with the cash total, its change over the period you pick and the balance line, as Wealth opens with net worth. Wealth's bar has one colour per class with nothing folded into "Other classes". With more than one property, the Real estate tile opens a list of them. Stocks shows a lower chart and its three figures in one line, so more positions show without scrolling.
- **Phone: Cashflow says each thing once.** An expense category is one line with its name and amount; with a limit, a second line holds the bar and what is left or how far over it is. Income and transfers are one line each. The spending plans are the tab's other view and no longer repeat in the report, and a category's share and pace moved to its own page.
- **Phone: the same buttons in every header.** Add (+) comes first, then more (···), then the settings cog, on Overview, Finance, Cashflow and Wealth; the back button of Settings names the tab you came from.
- **Phone: a tab with nothing to show leaves the tab bar.** Finance hides when accounts and liabilities are switched off, Cashflow when accounts are off, Wealth when investments, real estate and accounts are off.
- **Stock positions start sorted by name**, A to Z, on the computer and the phone.

### Fixed

- **Android: the app no longer locks behind its own file picker or camera.** With the lock set to "Immediately" (or after a slow pick) Android locked Moony while you chose a file, took a photo or answered a permission prompt, and the import, photo or export was lost; the first scan of a pairing code also closed when the camera prompt appeared. Leaving the app locks it as before.
- **The first item's purchase date** is checked against the UTC day, like every other date in the app.
- **Allocation:** the folded slice is named by what it holds instead of "Other" next to "Other assets".
- **Watchlist on a weekend** shows the last trading day's move with its date; the sample profile no longer shows 0.00 %.
- **Phone:** "Free cash" uses the desktop's term.
- **Sync: a device that joins shows what arrived.** A phone set up without bank accounts kept hiding the profile's accounts after it joined. Joining now switches on every area that has data; nothing is switched off.
- **Lock screen:** the greeting uses your name only once the profile is known, never a name from an earlier profile.
- **Security updates of dependencies.** `serde_json` 1.0.157 (RUSTSEC-2026-0649, RUSTSEC-2026-0650, RUSTSEC-2026-0659) and `serde` 1.0.230 (the previous release was yanked).

## [1.5.1] - 2026-12-05

### Added

- **History status.** While Moony recalculates your net worth history, the phone says so under the
  Overview and asset charts, and the desktop's data status now also counts the recalculation that
  follows a sync. When the history is still another device's copy that this device has not
  recalculated yet, both say that past days may differ.
- **Demo profile on iPhone and Android.** The phone's first run now offers the same demo household
  as the desktop. The demo is marked by a dashed "Sample" pill and an Overview card, can be reset
  or exited from either, and never locks or notifies; Settings pages that need a real profile say
  so. Creating your own profile removes it.

### Fixed

- **History right after joining a device.** A newly joined device showed the history copied from
  the other device, possibly weeks old, until the app was locked and unlocked. It now
  recalculates the history straight after the join, a repair or a re-sync.
- **"Recalculating history" no longer sticks on the phone.** The note stayed after the
  recalculation had finished when you had left the Overview in the meantime; it now checks again
  whenever a screen shows it or the app comes back to the foreground. The note also shows on the
  Assets screen.
- **The same "Account balances" reminder on every device.** An account without a balance record
  was dated differently on each synced device, so a reminder you had hidden on the Mac came back
  on the phone. It is now dated by when the account was created, on every device, and a reminder
  you had already hidden stays hidden.
- **Security updates of dependencies.** `curve25519-dalek` 5.1.0 (RUSTSEC-2026-0620) and
  `pin-project-lite` 0.2.19 (the previous release was yanked).

## [1.5.0] - 2026-11-23

### Added

- **Stock transactions report.** A new page lists every sale in a period with its result, the
  cost basis worked out by FIFO or by average cost, and an optional holding-time test that marks
  lots held long enough. It shows the open lots, activity charts and totals reconciled to the
  minor unit, and exports to CSV. It is a record of your own trades; it does not name a country
  or give tax advice.
- **A demo profile on first run.** The first screen lets you start your own profile or try a demo
  one, a made-up household (Alex Meyer, EUR) with years of history built on real historical
  prices, dividends and rates. The demo lives in its own data folder, is marked in the top bar,
  and your own data is never touched. Settings and the profile menu tell you when you are in it.
- **Instrument logos and category chips in Recent movements.** Trades show the stock's logo and
  payments show their category.

### Changed

- **Row menus have one "Show detail" item**, and loans can record a balance from their menu.
- **Settings opens from the profile menu only.**

### Security

- `cookie` 0.18.3 (RUSTSEC-2026-0594: private cookie nonces could repeat in forked processes).

## [1.4.1] - 2026-11-22

### Added

- **Sync between your own devices.** Settings → Sync sets it up with the connection code of a
  sync server you run yourself (or someone you trust runs). Changes, photos and documents are
  encrypted on your device before they leave it, so the server cannot read them; a Recovery Kit
  lets you get back in if you lose every device. The server is
  [moony-sync](https://github.com/fiiles/moony-sync), open source, version 1.0.0 or newer. On the
  desktop the Moony cloud is shown but cannot be chosen yet; the phone does not show it until it
  runs. What the server can still see is in PRIVACY.md.
- **Spending plans on the phone.** The Cashflow tab shows a card with what is left in this year's
  plans and which ones run over, and opens the list of plans for any year. Each plan has a detail
  with what is left, spend per month, spend per category and its payments. From a payment's
  detail you can tag it with a plan or take it out. You can create, edit, close or reopen and
  delete plans, and take over last year's open plans into an empty year. Tagging several payments
  at once, adding payments from other accounts to a plan and choosing which plans to take over
  stay on the desktop.

### Changed

- **One copy of the database from before an update instead of three.** Moony copies the database
  next to itself before an update changes it (`moony.db.bak-…` in the data folder). Once the
  update has gone through, only that newest copy stays and the older ones are deleted. While an
  update fails, up to three stay, so the copy from before it survives a few restarts.

### Fixed

- **A photo taken with the phone shows upright.** The app turns it the way the camera says
  (its EXIF orientation) before saving it, so a photo taken holding the phone upright no longer
  lies on its side or upside down. Photos saved before stay as they are; add them again.
- **A password-protected PDF opens on the phone.** The phone asks for the PDF's password instead
  of failing to show it, and a document can be saved to the Files app.
- A document's description shows on the phone.

### Security

- `url` 2.5.9 (RUSTSEC-2026-0592: a stack overflow on nested `blob:` URLs).

## [1.4.0] - 2026-11-20

### Added

- **Logos for stocks and coins.** Stocks, ETFs and followed stocks show their company's logo, from
  Yahoo Finance or, where Yahoo has none (most European stocks and ETFs, and many US companies),
  from Financial Modeling Prep, which then learns those tickers (see PRIVACY.md). Logos are kept in
  the encrypted database and left out of the full export; coin icons ship with the app.
- **One data status indicator in the top bar.** Prices, exchange rates and the recalculation of
  your history share one indicator. Click it to see each source, when it was last updated and
  what is wrong; with more than one problem it shows their count.
- **Stock Monitor charts on trading time.** The 1D and 5D charts of a followed stock run over
  trading hours only, without flat lines across the hours the exchange is closed.

### Changed

- **Finished days settle to closing prices.** At the first start of a day, after you unlock,
  Moony re-values the stocks and crypto of the days that have ended at their daily closing prices
  from Yahoo Finance. The first start after this update does it once for your whole history, with
  one request per ticker you hold or held, so past values (yesterday's most often) can shift
  slightly.
- **Deadlines in the top bar are counted** ("4 deadlines · first in 4 days"), and one that is
  due within a week shows how far away it is.
- **Recording or deleting a balance is faster**: it recalculates only the days it moves.
- **Crypto prices count as out of date after 24 hours**, the same rule as stocks (it was 12).
- **Stock splits apply and revert exactly.** Each trade, manual price and watched stock records
  which splits it already includes, so applying or reverting a split never adjusts a figure twice.
- **Deleted records are overwritten** in the database file instead of staying in its free space.
- The word you type to confirm deleting your profile is in the app's language, and capital
  letters do not matter. A message confirms a changed main currency.
- The lock screen greets you without the paragraph under the greeting.

### Fixed

- A bond bought inside its coupon year pays a coupon for the days you held it, not for the whole
  year, in "What's ahead" and in the bonds ladder.
- No two ticks of a chart axis print the same label, and a value axis is as wide as its widest
  label.
- Semi-bold and bold text is shown in the weight it was designed with; in many places it was
  shown lighter.

### Security

- **A newer database engine.** Moony moves to SQLCipher 4.20.0 (SQLite 3.54.1), which fixes
  [CVE-2026-119375](https://nvd.nist.gov/vuln/detail/CVE-2026-119375): a database opened together
  with a crafted write-ahead-log file could return stray memory of the app. The format of your
  database does not change.

## [1.3.0] - 2026-11-06

### Added

- **Stock dividends.** Moony loads the dividends of your stocks from Yahoo Finance and counts each
  payout as the dividend per share times the shares you held the day before its ex-date, gross
  (before any withholding tax). A position's page lists its dividends with their source. You can
  record a dividend by hand only for a ticker Yahoo Finance has no dividends for.
- **Trading fees.** Buy, sell, add and edit forms have an optional fee, and the stock import maps
  a fee column (and a fee currency column; Degiro and Trading 212 are pre-filled). A fee in
  another currency is converted at the trade date.
- **Explanations of both returns.** An info button next to the time-weighted and the
  money-weighted return shows a short summary on hover and, on click, what the figure shows, how
  it is computed and what to keep in mind.
- **Your trades on the watched stock's chart.** On a Stock Monitor detail, the "Buys and sells"
  chip draws each buy (▲) and sell (▽) of the position on the price line at its date, with
  quantity, price and total in the tooltip.
- **MCP:** a new `stock_dividends` tool lists the dividends of your positions, and
  `investment_detail` includes the position's dividends.

### Changed

- **Stock performance follows the GIPS method.** The time-weighted return now counts positions
  you have sold for the days you held them, values each trade at its own price plus fee instead of
  the day's close, and includes gross dividends. Sold positions appear in the analysis with a
  value of 0.
- **The money-weighted return is an IRR.** It shows the rate for the chosen period, with the
  yearly rate under it for a period longer than a year (the same way as the time-weighted return),
  and the gap between the two compares the same basis.
- **The change of value** on the analysis page gains a "dividends paid" line.
- **Realized gain** of a stock position now includes the gross dividends it has received, in
  the app and in the MCP tools.
- **Quality notes** under the performance figures name tickers valued at trade prices (no
  market price), tickers whose dividends are not loaded yet, and tickers with a trade priced more
  than 50 % away from that day's close (often a price in pence recorded as pounds, or in the wrong
  currency), which can distort the return.

## [1.2.0] - 2026-10-29

### Added

- **Spending plans.** A yearly plan for one purpose (a holiday, a renovation, gifts) with its own
  planned amount, currency, icon and color, under Money → Spending plans. Tag payments from any
  account to a plan in the account ledger, one by one or several at once (with undo), or pick
  them in the plan's "Add payments" dialog. A plan sits next to the payment's category and never
  changes it. The overview lists every plan of the year by risk with what is spent and left, and
  shows where the plan money goes; a plan's detail shows spending by month and by category
  against the planned amount. Plans can be closed and reopened, and next year's plans can be
  taken over from this year's. What is left at the end of a year is not carried over.
- **Quarterly cashflow planning.** Cashflow planning shows quarterly totals next to monthly and
  yearly ones, and a planned item can recur every quarter.
- **Eight new category icons**, and one icon and color picker shared by categories and plans.
- **Touch ID and Windows Hello unlock.** On a Mac or a Windows PC you can open Moony with your
  fingerprint instead of typing the password, at start and after auto-lock. Moony offers it once
  after a password unlock and never asks again; the switch lives in Settings → Security. The
  password always keeps working. The key is kept in a file that only this computer's Secure
  Enclave (Mac) or Windows Hello can open, and it is not part of backups or exports. Windows Hello
  also accepts your Hello PIN. A changed fingerprint set on a Mac switches Touch ID unlock off
  until you turn it on again. Linux has no biometric unlock.

### Changed

- **Budgets are part of Cashflow.** The separate Budgets page is gone: the "Expenses by
  category" card in Cashflow shows each category's limit for the period with spent, usage and
  what is left, filters for over-limit and categories without a limit, and "Manage limits" and
  category management in its head. Old links to the Budgets page open Cashflow. The budget export
  was removed with the page.
- **MCP:** `cashflow_report` accepts `quarterly` as its `viewType`.
- **macOS 10.15 or newer is required.** Touch ID unlock uses system features that older macOS
  versions lack, so macOS 10.13 and 10.14 are no longer supported.
- While Moony is unlocked on macOS and Windows, the encryption key now stays in memory for the whole
  session (the open database already needed it there), so switching on biometric unlock does not
  ask for the password again.

### Fixed

- **Password change and recovery** write the new recovery key before the new password, so an
  interruption between the two (a crash, a dead battery) can no longer leave a new password next
  to a recovery key that opens nothing.
- **Partly selected checkboxes** show a dash instead of a check mark.

## [1.1.0] - 2026-10-25

### Added

- **Stock splits.** Moony finds stock splits in the Yahoo Finance history of your positions and
  shows a banner on the stock and in the overview agenda. Nothing changes until you confirm: you
  can apply a split (the earlier trades are rewritten to today's share count and price), revert
  it, dismiss it or enter one by hand. The broker CSV import checks the file's prices against the
  splits Yahoo reports and offers to convert rows dated before a split or keep them as they are.
- **Linux on ARM.** Every release now also ships ARM64 (aarch64) builds for Linux: an AppImage,
  a `.deb` and an `.rpm`, updated through the built-in updater like the x86_64 builds.

### Changed

- **Crypto prices come from Yahoo Finance.** Rates, the coin search and the price history of your
  crypto holdings now come from Yahoo Finance, the same source as stock prices. Your existing
  holdings are matched to their Yahoo listing by name and ticker the first time prices refresh;
  where Moony cannot tell which coin is meant (for example two listings with the same name), it
  never guesses: the crypto page asks you to pick the listing ("Rate source…", "Zdroj kurzu…" in
  Czech). Every coin whose listing is set or matched this way has its price history rebuilt from
  its first transaction on Yahoo's daily closes; only a coin that stays unmatched keeps the
  history already stored.
- **MCP:** `crypto_transactions_create` takes an optional `yahooSymbol` (the Yahoo symbol of the
  coin's USD pair, for example `BTC-USD`) instead of `coingeckoId`. A new coin no longer needs an
  identifier; when the symbol is omitted Moony looks it up from the ticker and name. A client that
  still sends `coingeckoId` has it ignored.
- **Cashflow planning moved to Tools.** It now opens from the top of the Tools menu instead of
  Money. Stock analysis and Stock monitor follow the Stocks switch in Settings, so hiding Stocks
  hides them too.
- **"AI assistant" in Settings.** The section that sets up the MCP connection was called
  Integrations; it is now named for what it does.

### Fixed

- **CSV lines wrapped in quotes.** A CSV that a spreadsheet re-saved with each line packed into one
  quoted cell imported no rows; the bank and the broker import now split such lines into their
  columns.
- **Security updates** of the TLS certificate checks (`rustls-webpki`, `webpki-root-certs`) and a
  constant-time helper (`ctutils`) used by the app's network and crypto libraries.

### Removed

- **CoinGecko.** The service, its optional API key, the CoinGecko card in Settings → Integrations
  and the banner that asked for a key are gone; Moony makes no request to CoinGecko any more.

## [1.0.0] - 2026-10-19

The first stable release.

### Added

- **Signed and notarized for macOS.** The Mac app is signed with an Apple Developer ID and
  notarized by Apple, so it opens like any other app; the `xattr` step from earlier versions is
  no longer needed. The Windows installer is not signed yet.
- **Dark mode.** Settings → General → Appearance offers System, Light and Dark. System follows the
  macOS, Windows or Linux setting; the lock screen follows it too, and the window no longer
  flashes white at start.
- **Restore from backup before you unlock.** The lock screen and the first-run wizard have a
  "Restore from backup" button, so a new computer or a reinstall needs no throwaway profile first.
- **Search and sorting in the watchlist.** The Stock Monitor's "Watched" table has a search field
  (ticker or company name) and sortable column heads: stock, day change, place in the 52-week
  range, distance to the target and holding. The field that starts following a stock moved next to
  "Refresh prices".

### Changed

- **Stock analysis tables show amounts.** In the Tags and the Positions tables, the return over the
  period shows how much money it was next to its percent, and the Positions table shows the
  unrealized gain as an amount too, the way the Tags table already did. In a narrow window the
  percent moves under the amount, and long company names are shortened instead of widening the
  table.
- **Subtotals in the Tags table.** Each tag group ends with a "Total" row for its tags together,
  so you can see that the rows of one group add up to the portfolio (rows of different groups
  count the same positions again and must not be added up).
- **Filter badge.** While the tag filter is on, the widgets it narrows (the split under the
  performance chart, contribution, tags and positions) show a "Filter: …" badge with the chosen
  tags.
- **"Getting started" follows what you track.** The overview checklist lists only the steps for the
  areas you picked in the wizard, marks the optional ones, and also shows on an empty overview.
- **One story on encryption.** The welcome step, the backup and export texts and the saved-copy
  notice now all say the same: the database and the attachments are encrypted, a backup ZIP stays
  encrypted, JSON exports and saved copies are not.
- The allocation card on the overview no longer links to the Stocks page, because the ring covers
  every asset class.
- The language field in Settings uses the same select as every other setting.

### Fixed

- Deleting a manual dividend or a manual price showed the English word "Delete" in every language.
- Renaming a stock showed a raw text key while saving.
- Sorting a table by its column heads with the keyboard no longer loses focus after each change.
- The Spanish translation addresses you the same way (tú) everywhere.

### Security

- Dependency updates (Tauri 2.12.4 and its plugins, React 19.3.1, tokio, zip 9.0.5 and others).

### Upgrading

- The update migrates your database (migration 022) after copying it next to itself
  (`moony.db.bak-<time>`, the newest three are kept). After the update an earlier version cannot
  open the profile.
- Coming from 0.10.0 or older? Read
  [Where your data lives](https://github.com/fiiles/Moony/blob/main/PRIVACY.md#where-your-data-lives)
  before the first start: the data folder was renamed in 0.11.0.

## [0.13.0] - 2026-10-16

### Added

- **Encrypted attachments.** Photos and documents you attach are stored in a second encrypted
  database, `attachments.db`, under the same key as your records; nothing readable is written to
  the data folder any more. Images and PDFs open in an in-app viewer. Any other type opens in its
  own app through a temporary copy that Moony deletes when you lock or quit it, after a one-time
  warning. "Save a copy…" writes a readable file where you choose.
- On the first unlock after the update, attachments from earlier versions move into the
  encrypted store in the background. The originals are deleted at the next unlock, once the
  encrypted copies check out, together with plain files earlier versions left behind when a
  property or a policy was deleted. Originals outside the data folder (from before an identifier
  change) are never deleted: Settings → Data and backups lists them so you can remove them
  yourself, and shows how many attachments are stored encrypted.
- **CAMT.053 statements.** The bank import reads ISO 20022 CAMT.053 XML statements: it recognizes
  the account, checks that the payments add up to the closing balance, offers that balance,
  imports pending payments as pending, and warns when new payments fall in a period an earlier
  import already covers (CSV too). The dialog and the buttons that open it are now called "Import
  statement" instead of "Import CSV". CSV files import as before.
- **MT940 statements**, including the common German, Dutch and free-text payment details.
- **OFX and QFX statements** (bank and credit card), from banks and from other finance apps.
- **QIF files** from Quicken, GnuCash and other apps: categories are matched to yours by name in
  the preview, and the opening balance record is recognized.
- **Import history for stocks.** Once a stock import is recorded, an "Import history" button on
  the Stocks page lists every import, from CSV files and through MCP, with its file, source and
  the trades still there. Deleting an import deletes the trades it brought in.

### Changed

- **Backups are fully encrypted.** A backup holds encrypted snapshots of both databases and the
  key files; backups of earlier versions still restore. An older Moony cannot restore a backup
  made by this version.
- Losing both the password and the recovery key now also means losing your attached photos and
  documents. The recovery-key screen says so.
- After the update an earlier version cannot open the profile any more (as after every update that
  changes the database). To go back, restore a backup made with the earlier version.
- Delete Account also removes the pre-migration copies of the databases.
- **HEIC photos are no longer accepted.** Their conversion never finished in the installed app (the
  upload stayed on "Converting HEIC files…"). The gallery now names such files and suggests saving
  them as JPG; on an iPhone, Settings → Camera → Formats → Most Compatible.
- **A shorter update dialog.** It names the new and the current version, says what the update
  does (download, restart, unlock again) and links "What's new" to the release page, which now
  starts with that version's changelog. The raw release text with download instructions is gone.

### Fixed

- Deleting a property or an insurance policy left its photos and documents on disk.
- The import history dialog of a bank account is wide enough for its undo button.
- The evaluation order in the categorization settings matches what Moony does: transfers between
  your own accounts come first, and every enabled rule pack is listed.

### Security

- **Stronger password protection for older profiles.** A profile whose password was set before
  0.9.0 still had its key file protected with the old, weaker key derivation (scrypt N = 2¹⁴)
  until the password was changed. The first unlock after the update now re-protects it at the
  current cost (N = 2¹⁷) under the same password, so it takes a moment longer once. Backups made
  afterwards carry the stronger key file. The key files are now replaced atomically: a crash or
  a power cut while one is being rewritten leaves the old or the new file, never a damaged one.
- **No readable photo copies in the temp folder.** Uploading a property photo no longer leaves a
  copy of it in the system temp folder, and the copies earlier versions left there are deleted
  once at startup (macOS clears that folder after a few days, Windows never does).
- The master key generated during first-run setup stays in the app's backend; only the recovery
  key is passed to the window that shows it.

## [0.12.2] - 2026-10-14

### Added

- **Manage budgets in one dialog.** The Budgets page always shows spending; "Manage budgets"
  opens one row per category with the limit in effect, its validity and upcoming changes, and the
  earlier limits behind a chevron.
- A limit can run from one month to another ("From" / "Until"). After the last month the limit
  that applied before comes back; without an end month the limit runs for good.
- Category icons on the Budgets page and in the manage dialog.

### Changed

- The newest limit wins: saving replaces every limit it overlaps and shortens one it overlaps
  only in part. The form first lists the limits it would replace and saves on a second click.
  Equal neighbouring limits merge into one interval.
- "Delete whole budget" removes every limit of a category, past months included; "Delete
  interval" removes a single one. The separate view of configured budgets and its multi-select
  delete are gone.

### Fixed

- A category whose limit has run out can get a new budget again.
- Extending a limit to an earlier month no longer reports that nothing changed.
- rustls 0.23.46 fixes RUSTSEC-2026-0346, -0347, -0348 and -0349.

## [0.12.1] - 2026-10-14

### Added

- **Milestones on the net-worth chart.** A big day-over-day jump gets a marker that explains it:
  the classes that moved and that day's events (a property bought, a loan drawn, a manual loan
  balance, an extra payment, a balance record, trades, a bond bought). A move of stocks or crypto
  alone, without a trade that day, is marked only from 10 % as a market move.
- The real-estate chart marks every purchase and revaluation.

### Changed

- A property's value runs straight between its purchase price and its valuations (in the history
  and on the property detail) instead of jumping on the day a valuation was entered.
- Loans in the history always follow their schedule and your manual balances, also on days the
  app recorded while open.

### Fixed

- Entering a purchase date, valuation, balance record or any other change to accounts, real
  estate, loans, bonds or other assets rebuilds the whole history, so days before a newly entered
  purchase date no longer keep a stale value.
- Loan totals recorded by the previous valuation model no longer add a phantom debt to the
  history.
- Crypto days older than the year CoinGecko serves use daily prices from Yahoo Finance instead of
  one flat price.
- On the first start of this version Moony rebuilds the history once more.

## [0.12.0] - 2026-10-14

### Added

- **Net-worth history from dated facts.** Every past day of the history is now derived from what
  you entered with a date: transactions, balance records, valuations, purchase dates and loan
  balances. Importing stocks into a new profile, or entering a bank balance dated a year back,
  now fills the whole history instead of a single point. Any dated change (a new valuation, an
  edited purchase date, a changed currency) rebuilds the history from that day on; on the first
  start of this version Moony fills and rebuilds the history once.
- **Loan balances you enter hold.** "Enter balance as of a date" on a loan records the real
  balance; it holds exactly until you change it, and Moony no longer estimates amortization over
  it (migration 019).
- **Bond purchase date.** A bond can carry an optional purchase date; the history counts it from
  that day. A bond without one is counted across the whole history as before (migration 020).
- **Real estate valuation history.** The create form asks for the date of the market price, and
  "Valuation history" lists every revaluation of a property.
- The tags table of the stock analysis shows the unrealized gain as an amount next to its percent.
- Budgets open on the month of your newest transaction.
- Every page the MCP assistant can fill offers its tip while it is empty.

### Changed

- The balance chart of a bank account holds each recorded balance until the next record (a step
  line) instead of sloping between records.

### Fixed

- Other assets value today's price in the currency of their newest valuation, not in the asset's
  purchase currency.
- A property without any valuation is no longer counted on any day of the history.
- Stock and crypto history is created for days a fresh profile does not have yet, and quotes are
  fetched only for tickers held in the window.
- Exchange rates are extended before each history batch, so older days no longer miss a rate.
- The startup market-data sync waits for the unlock.
- The password hint of the first-run wizard rates a password "weak" only below the minimum length.
- Navigation labels in the sidebar no longer clip descenders.

## [0.11.0] - 2026-10-13

### Added

- **Banking country in the profile.** Settings → General has a "Country" select under the e-mail
  field; the first-run wizard already asked for it and now saves it with the profile. The country
  puts your bank's statement formats first in the import and chooses the text encoding of files
  that are not UTF-8. A profile that predates the field takes the country of its single enabled
  country rule pack, or Czechia when it has the Czech interface or CZK as main currency; everyone
  else picks a country in Settings (migration 017).
- **Own-account transfers without IBANs.** "Online Transfer to Savings", "Transfer from CHK
  ...5678", "Credit Card Payment", "Payment Thank You", "TFR-FR SAV", UK savings pots and card
  repayments (Barclaycard, MBNA, Amex) and the Japanese, Chinese and Korean wording for your own
  account, a time deposit or a card bill are categorized as Internal Transfers in every country
  (the global pack carries the English wording, the US, UK, Canadian, Australian, New Zealand,
  Irish, Singapore, Hong Kong, Japanese, Chinese and Korean packs the local one). A counterparty
  written as sort code + account, routing + account or BSB + account (11 digits or more) is
  recognised as one of your own accounts the way an IBAN is. Payments to people (Zelle, Venmo,
  Faster Payment), card purchases, direct debits and standing orders are left alone on purpose.
- **Text encoding of a CSV file.** The import dialog has a "Text encoding" select next to the date
  and decimal formats (Auto, UTF-8, Windows-1250, 1251, 1252, 1253, 1254, 1257, ISO-8859-1,
  ISO-8859-2, Shift_JIS, GBK, Big5, EUC-KR). A file that is not UTF-8 is read with the encoding
  usual in your country instead of always Windows-1250: Central Europe 1250, Cyrillic 1251, Greek
  1253, Turkish 1254, Baltic 1257, Japan Shift_JIS, China GBK, Korea EUC-KR, Taiwan and Hong Kong
  Big5, everything else 1252, so `£` and `ø` of a UK or Nordic export no longer turn into `Ł` and
  `ř`.
- **Insurance cancellation notice in Settings.** "Insurance cancellation notice (days)" sets how
  many days before the yearly anniversary a cancellation must reach the insurer (migration 018).
  It is preset to 50 days for every profile; 0 turns the anniversary reminder off.
- **Bank formats grouped by country.** The preset list of the CSV import shows the banks under
  their country name, your country first.
- **More stock exchanges.** Warsaw, Budapest, Lisbon, Dublin, Athens, Istanbul, Tel Aviv,
  Johannesburg, Singapore, Korea, Taiwan, New Zealand, Shanghai, Shenzhen, Bangkok, Jakarta, Kuala
  Lumpur, São Paulo, Mexico, Santiago, Buenos Aires and TSX Venture prefill their own currency
  instead of USD, and the ticker suffix fallback (`.WA`, `.MC`, `.TO`, `.AX`, `.NS`, `.SI`, `.KS`,
  `.TW`, `.SA`, ...) knows the same currencies.
- **Dates with month names and CJK dates in imports.** `05 Jan 2024`, `Jan 5, 2024`,
  `5. Januar 2024`, `5 de enero de 2024`, `2024年1月5日` and `2024년 1월 5일` are detected and read in
  bank and stock CSV imports, also when the cell carries a time (`Jan 5, 2024 14:30`). Month names
  are understood in English, German, French, Spanish, Italian, Dutch, Portuguese, Swedish,
  Norwegian, Danish, Polish and Czech (`5. ledna 2026`). A date column that mixes numeric and
  written-out dates asks you to confirm the format instead of guessing.
- **Column detection for more languages.** Statement headers in Swedish, Norwegian, Danish,
  Finnish, Portuguese, Japanese and Chinese (date, amount, in and out, balance, description,
  counterparty, currency) are mapped automatically.
- **Everyday words for Swedish, Norwegian, Danish, Finnish, Portuguese, Japanese and Chinese.**
  Rent, insurance, loan repayments, interest, electricity and water, pharmacies and salary
  lines are categorized in those languages without a brand rule. Japanese and Chinese interest
  lines tell interest earned from loan and card interest paid; an interest-free (無利息) line is
  not counted as income.

### Changed

- **New app identifier.** The app identifier is `com.moonyfinance.desktop` (was
  `com.filipkral.moony`), so the data folder has a new name. Moony does not move it: to keep your
  data, rename the old folder before the first start (PRIVACY.md → Where your data lives).
  Preferences kept by the web view (lock-screen language, auto-lock, the automatic update check)
  may start from their defaults. On Windows, an install in a custom folder gets a fresh copy in
  the default folder; remove the old one in Settings → Apps.
- PRIVACY.md lists every outbound host and describes what Delete Account leaves behind.
- **Delete Account says what stays.** The confirmation dialog and the hint next to the button, in
  all ten languages, no longer promise that all data is removed: the database, the key files and
  the attachments go, while the copies Moony keeps next to the database (`moony.db.bak-…`,
  `pre-restore-…`) stay in the data folder, which *Data and backups → Open folder* opens.
- **Insurance anniversary reminders follow your notice period.** The reminder with its deadline
  used to count back the Czech six weeks (43 days) for everyone. It now counts back from the notice
  period in Settings, 50 days unless you change it, and is labelled "Cancellation notice deadline";
  with 0 there is no anniversary reminder. Contract ends and payments are unchanged.
- **Errors from the backend are translated.** "Currency mismatch", "Cannot sell - no existing
  position found", the tiered-interest and budget form messages, the stock import errors (with
  the file line) and similar sentences appeared in English in every language; they are now
  translated like the rest of the interface.
- **"Fixed rate" instead of "fixation" in English.** The loan pages say "Fixed rate ends" and
  "fixed-rate period" (the other languages already used their own term).
- **Wizard hint about the country.** It says the country picks the categorization rules and lists
  its banks first when importing a statement, which is what it does; it used to claim that the
  country filters statement formats.

### Fixed

- **Dates with a time in the Czech spaced format.** `14. 1. 2026 10:00` was cut to `14.` before
  parsing, so every row of such a file failed; the time is now removed correctly.
- **Rules with ø, æ, ł, ß or đ never matched.** `Lønn`, `Løn`, `Føtex`, `Elkjøp`, `Hævning`,
  `Storebælt` and `Spłata kredytu` stayed uncategorized because the built-in rules are written
  without those letters and the matcher did not fold them. Norwegian, Danish and Polish payments
  that contain them are now categorized by the rules that were already there.
- **Photo upload errors were English-only.** The messages for a file that cannot be converted, an
  unsupported format and an empty selection are translated.
- **Months in the middle of a sentence.** The status line of Budgets and Cashflow read
  "Septiembre 2026" in Spanish and likewise in Italian, Norwegian, Polish and Swedish; each language
  now uses its own casing ("septiembre de 2026").
- **Deleting a document attached before 0.9.0 left its file behind.** The database keeps the
  absolute path a document had when it was attached, and for old documents that path points into a
  folder that no longer exists; deleting now looks the file up under the current data folder, as
  opening already did, and removes it.

## [0.10.0] - 2026-10-12

This is the beta for 1.0.0. It changes how amounts in other currencies are counted and runs
several data migrations on the first start (the database is copied next to itself first, see
below), so keep the `moony.db.bak-<time>` copy until you have checked your numbers.

### Added

- **Ten languages.** Besides English and Czech, the app speaks German, Spanish, Italian, Norwegian
  (bokmål), Polish, Swedish, Japanese and Simplified Chinese. The language picker in Settings is a
  dropdown; the translations are machine-made, so reports of awkward wording are welcome.
- **Main currency from 36 currencies.** The main currency can be any currency with an
  exchange-rate source: the 30 the ECB publishes plus AED, SAR, QAR, BHD, OMR (fixed pegs to the
  US dollar) and BGN (fixed peg to the euro), whose rates Moony derives from the dollar or euro rate
  of each day. The picker in Settings and the first-run wizard list only these; a profile that
  already uses another main currency keeps working for amounts in that currency and shows a
  prompt in Settings. Accounts, holdings and contracts can still use any of the 45 selectable
  currencies.
- **Missing and estimated rates are named.** An amount whose currency has no usable rate stays
  visible in its own currency, is left out of the totals and the page says which currency is
  missing, instead of being counted as if one unit were worth one crown. A cost converted at
  today's rate because its purchase day had no rate is marked as estimated. Rates older than 14
  days are reported as stale.
- **Remembered corrections reach other payments.** The category picker in the bank ledger and in
  the cashflow report's drilldown says how many other payments of the same payee the remembered
  rule covers, broken down by their current category, and categorizes them in the same step; the
  toast offers "Undo". The same offer appears when a learned rule's category is changed on
  the rules page.
- **Cashflow planning: categories as groups, rows in or out of the plan.** The planning page lists
  every category as a collapsible row with its total, count and origin (the investment section opens
  as a handful of rows instead of one line per dividend). Any row — automatic or manual — and any whole
  category can be left out of the plan from its "···" menu without deleting it: it stays visible,
  muted and labelled "Out of plan", and stops counting in the totals, stats and flow bar. A category left
  out also covers items that appear later. The menu of an automatic row also opens the existing
  "replace with my own amount" flow and the source module. The add dialog offers every category
  (income or expense) in one grouped list and no longer asks for an automatic source to replace. The
  MCP tool `cashflow_report` carries `included` per item and its totals follow the same rule.
- **Bank account detail rebuilt around dated balance records.** The balance history is a list of
  dated records (recorded by hand or confirmed from a statement); the account's balance mirrors the
  newest record. The page draws a balance line through the records, a 12-month flows chart, and
  the ledger opens on the newest month with movements. Balance history, import history and
  interest tiers moved to the ··· menu. The balance field left the edit form; new accounts take an
  optional opening balance with a date.
- **Stocks analysis rebuilt around performance.** One wide card shows the time-weighted return of
  the whole portfolio, the money-weighted return (which reflects when you deposited) with its gap
  to the time-weighted one, and the change of value split into net deposits and portfolio gain. The
  return chart is larger and has a drawdown panel under it; both share a date axis with labels at
  real dates (month starts, quarters, years). "Split by" splits the selected positions by a
  tag group or by the automatic groups Sector and Currency (offered only when they split your
  portfolio), or not at all with "Don't split": the chart then shows the whole portfolio as one
  solid line, and with a filter on the selected positions as one solid line against the dashed
  portfolio; the table under the chart is the legend and shows each part's return, difference to
  the portfolio, contribution in percentage points, maximum drawdown, share and value. Hovering
  the chart rewrites the figures and the table to that day. New cards show each position's
  contribution to the return (its "Other" row opens a list of the positions it folds) and
  deposits against portfolio gain per week, month, quarter or year; the tag and holdings tables
  gain the return for the period. "Which positions to analyse"
  replaces the chip filters with a summary and a rule sentence. The stats row and the allocation
  ring are gone.
- **Custom periods in the stocks analysis.** Besides 3 months, This year, Year, 3 years and All there is
  Custom: type the dates or drag a range in the chart. The page remembers the period and the
  chosen split per device.
- **Compare with an index.** The stocks analysis can draw S&P 500 (through CSPX.L) or MSCI World
  (through IWDA.L) as a dotted line and name how far ahead or behind it you were. The prices are
  fetched from Yahoo when you switch the index on and are not stored; offline the page says the
  index could not be loaded.
- **First-run welcome.** The first run opens with a short brand animation that you can skip
  (reduced motion skips it) and that leads into the setup wizard. The language choice has a
  header of its own in the intro and in the wizard, the fourth step is called "What to track", and
  the currency fields look like the other selects while staying searchable. Closing the statement
  import in the last step no longer finishes the setup: the account you created stays, its fields
  become read-only, the import can be reopened for the same account without creating a duplicate,
  and a separate button enters the app.
- **Page transitions.** A page fades and slides in over 0.4 seconds when you move between pages in
  the main window; reduced motion turns it off.

### Fixed

- **Attached documents open again.** Insurance and real estate documents attached before 0.9.0
  pointed at the old data folder, so opening them did nothing. Moony now finds the file in the
  current data folder and says so when a file is really missing.
- **Lists inside dialogs scroll with the wheel in the app window.** A select opened inside a modal
  (the planning item's category, the settings category selects) no longer freezes under the dialog's
  scroll lock in the Tauri webview; the same guard the currency picker already had.

- **The category picker stays inside the window.** When a row sits near the top or bottom of the
  screen the picker is capped to the space on its side and its list scrolls, instead of running
  past the edge where its footer could not be reached. A toast's "Undo" can be clicked while
  a dialog is open and no longer closes the dialog.
- **Stock prices lost their third decimal.** Adding a position, buying or selling rounded the price
  per share to two decimals, so a London share quoted in pence (0.953 £) was recorded as 0.95 £;
  the buy dialog also pre-filled the rounded price. The price is now kept as typed.
- **Every enabled rule pack has its own tab** on the categorization rules page. Before, only the
  first enabled pack was visible as a tab and the others hid behind a selector inside it.

### Changed

- **No base currency.** CZK is no longer the unit Moony sums in. Net worth, history, positions,
  tags, stock analysis, returns (TWR) and the projection are computed from the native amounts of
  every account and holding and are shown in your main currency; an EUR profile holding only EUR
  assets sees the same numbers whatever the CZK rate does.
- **Gains in your currency.** The gain of a foreign stock or coin is the value today minus what you
  paid, each purchase converted at its own day's rate, in your main currency. An EUR profile no
  longer sees the CZK/EUR move inside the gain of a USD stock; the time-weighted return is
  computed in your main currency the same way. The dividend per share keeps its own currency; the
  yearly dividend of a position is shown in your main currency.
- **Portfolio history comes from the stored breakdowns.** The history chart is computed from the
  per-currency breakdowns stored for each day, converted in your main currency. Past days can shift
  slightly where the old CZK totals disagreed with their own breakdowns.
- **Pages convert historical values at their own day.** The debt trajectory, the real estate value
  trace and purchase price, other-asset cost and recent moves use the rate of the day of each
  value instead of today's; every page refreshes when rates are refreshed, without unlocking.
- **Exchange rates are stored against the euro.** Rates are kept as published by the ECB, with
  CZK as an ordinary quote, so the app no longer depends on the CZK feed. Rate history is now also
  downloaded for every currency you hold (balances, properties, loans, bonds, other assets,
  insurance, budgets), not only for transaction currencies.
- **Symbols.** Only the main currency is shown with its compact symbol ("$", "€"); every other
  currency is shown with its ISO code, so "$" and "kr" can no longer mean several currencies.
- **Calculator defaults** (annuity, real estate, the what-if step) scale to your main currency or
  start empty instead of using crown-sized numbers.
- **Data migrations 011 and 012.** On the first start after the update Moony rewrites stored
  exchange rates to euro quotes and removes the CZK copies of net worth history and per-ticker
  values (native breakdowns stay; an old history day that had no breakdown keeps its CZK figure
  as a CZK amount). Before it runs, the database is copied next to itself as
  `moony.db.bak-<time>` (the newest three are kept), so keep that copy until you have checked
  your history. After the update an older Moony version can no longer open the database.
- **MCP server (breaking for MCP clients).** Aggregates are computed by the same services as
  the app, in your main currency (`mainCurrency`), as decimal strings at the currency's own
  precision. An amount that cannot be converted is `null` and its currency is listed in
  `missingCurrencies`; `fxEstimated` is true when a cost used today's rate. `investments_list` and
  `crypto_list` return an object (`{mainCurrency, investments | crypto, summary, missingCurrencies,
  fxEstimated}`) instead of an array and add `value`, `costBasis`, `unrealizedGain`,
  `unrealizedGainPct` and `realizedGain` per row, plus `annualDividend` for dividend-paying
  stocks. `stock_value_history` and
  `crypto_value_history` rows no longer carry `id` and add `costBasis`. `stocks_analysis`,
  `tag_metrics`, `portfolio_get_metrics` and `portfolio_get_history` report gains in the main
  currency with the cost at each purchase day's rate. `exchange_rates_list` quotes against an
  explicit `baseCurrency` (EUR; was CZK), marks derived rates and lists `supportedCurrencies`.
- **Cashflow by month, quarter or year.** The Cashflow report now uses the same period switch as
  Budgets instead of 6 months / 12 months / year to date, and it no longer compares with a previous
  range. The chart shows twelve months and highlights the chosen period.
- **Income by category.** Income is grouped by category instead of by counterparty, so a friend paying
  you back no longer shows up as an income source. Uncategorized credits have their own row.
- **Investments, savings and transfers have their own card.** They count as neither income nor
  expenses and are listed by category.
- **Fix categories from the report.** Clicking any row opens its transactions, and each one can be
  recategorized right there; the report updates while the list stays put.
- **Three category roles.** A category now counts as income, expense or money transfer. The former
  investment, financing and adjustment roles became money transfer; no total changes.
- **Salary and new income categories.** "Income" is renamed "Salary" (unless you renamed it), and
  "Investment income" and "Other income" are added.
- **Savings no longer count as spending.** The Savings category is now a money transfer, unless you
  had chosen another role. Past months change accordingly: spending drops and the savings rate rises.
  A budget limit on Savings stops tracking anything; remove it on the Budgets page.
- **Automatic categorization knows the new income categories.** Interest keywords now go to
  Investment income, and pensions, benefits and tax refunds go to Other income instead of Salary. The
  Czech "vratka" and "dobropis" keywords no longer file a refund as income: a refund belongs in the
  category of the original purchase, so it stays uncategorized for you to assign.
- **A correction under a custom rule rewrites that rule.** When one of your own rules decides a
  payee's category, remembering a correction changes the rule's category (it has precedence over
  learned choices) and the picker says so, with a link to the rule. A payment that cannot be
  remembered, or a transfer between your own accounts, now says why instead of silently learning
  nothing.
- **One tag per group.** A tag group now splits your portfolio into parts, so a position has at
  most one tag from each group; tags without a group stay free labels that can overlap and
  filter but never split. The assign dialog offers one choice per group, and moving a tag into a
  group is refused when a position would then carry two tags of it (the dialog names them). Before
  this rule a position could carry several tags of one group and the same tag showed different
  values in the ring, the table and the chart. Migration 015 resolves such duplicates from
  earlier versions on the first start after the update: the tag assigned first stays, the other
  assignments of that group are removed (tags themselves are kept); the database is copied next
  to itself first, as for any migration. For overlapping labels use tags without a group, or
  two groups.
- **Tags are assigned one position at a time.** The assign dialog lists your positions with a search
  box: click a position and pick its tags (one choice per group, any number of tags without a
  group). The dialog counts the changed positions, and one "Save tags" writes the changes of all
  of them together.
- **MCP imports keep the same rules as the app.** Writes through the MCP server are validated
  like the app's own forms: a sale above the holding (counted in date order over the whole
  batch), an unknown or conflicting coin ID, a non-finite number, an invalid date or a case
  variant of an enum is refused with the offending row named. Stock imports through MCP are
  recorded as import batches that can be undone. Duplicates are compared by value, currency and
  day. Exchange rates, prices and history are refreshed by a background job that survives a
  locked app and resumes after unlock (migration 016). Positions that were already oversold
  before this version cannot be edited, deleted or undone until the sale is corrected.
- **Dependencies.** Tauri 2.12.3 and its plugins, Yahoo Finance client 5, zip 9 for backups and
  the usual minor updates; two unused front-end packages were removed.

## [0.9.1] - 2026-10-05

### Added

- **Stock import from brokers.** A wizard (file, columns, review, done) replaces the old import
  table. It reads exports from XTB, Trading 212, Degiro and Interactive Brokers, and your own
  table made in Excel (Czech or English headers, any delimiter and encoding); other layouts are
  mapped column by column and can be remembered. Before anything is written it confirms the
  securities on Yahoo Finance, shows what happens to every row and catches duplicates (by the
  broker's trade ID, the same values, or a trade you entered by hand with a rounded price) and
  sells above the holding. Every import is recorded and can be undone. Fees are not imported.
- **Year to date.** The dashboard, the list trend cards and the stock, crypto and bank account
  charts offer the horizons 30 days · 3 months · This year · Year · All, bounded on UTC days.
- **Cash over time.** Bank accounts get a trend card with the recorded cash history, the same
  data that feeds net worth.
- **Buys and sells on the stocks trend.** The portfolio chart on Stocks marks each trading day
  (tickers and amount in the tooltip), as Crypto already did.
- **New loans on the debt trajectory.** Each loan start is marked where the debt steps up (paid-off
  loans included), and the step is drawn as a step instead of a ramp.
- **Purchase date for real estate.** An optional purchase date starts the value trace with the
  purchase and is part of the real estate CSV export; the first estimate of a new property or
  other asset is recorded when it is created.
- **Company data on the position detail.** Sector, industry, P/E, market cap and the other key
  figures of a holding are downloaded (at most once a day) and shown on the stock detail.
- **Upcoming items on the overview.** A "What's coming up" card on the dashboard is an agenda of what
  is coming: each item has a date chip with the day and how far away it is (dark only for a deadline
  at most a week off), in two columns, six at first and "Show all" for the rest. It covers
  insurance anniversaries with the last day to give notice, contract ends and larger insurance
  payments, fixed-rate ends, loan payoff, bond maturity and coupons, term-account and
  promotional-rate ends, and watchlist targets the price has reached. Information (insurance
  payments, bond coupons, loan payoff) appears only inside its reminder window. Data upkeep (a stale
  backup, bank balances, property valuations, loan balances to compare with a statement) is folded
  into one quiet line under it. The "···" menu of every item offers "Hide" (until the data changes,
  for upkeep), "Remind me in a week" (not for an item at most a week off; "Remind me in a month" for upkeep)
  and "Don't remind me about …" for a whole group, each confirmed by a toast with "Undo". Settings → General
  has a card "Overview reminders" to turn a group back on. The top bar shows only a deadline
  (notice, contract or fixed-rate end, maturity, account or promotional-rate end) at most 14 days
  away, as "Savings account · in 10 days".
- **Rate valid until on bank accounts.** An account can carry the date its promotional rate ends
  ("Rate valid until"); it shows up among the upcoming items.
- **Watchlist targets that wait for a dip or a rise.** A target now remembers whether it waits for
  the price to fall (a buy) or to rise (a sell), is pre-selected from the typed price and can be
  switched in the target dialog.

### Changed

- **Charts.** The net worth chart is taller (220 px) and every list-page trend card shares one
  card and a 170 px chart (Stocks, Crypto, Real estate, Other assets, Bank accounts, Loans, Bonds,
  Insurance).
- **Stocks analysis.** The tag chips filter everything below them (allocation, TWR per tag, tag
  and holdings tables); the two cards are equally tall; TWR is shown in percent with the whole
  portfolio as a dark dashed reference and its return in the card head.
- **Insurance and real estate tables** have fewer, denser columns (type and insurer, type and
  address, the purchase price under the market value) and never scroll horizontally.
- **Recent moves** on the dashboard no longer has a "Show all" link that opened bank accounts.
- **Import CSV** is a button in the head of the Stocks page instead of the footer of the add
  dialog.
- **Bank accounts total** leaves out accounts excluded from net worth, as the dashboard does; the
  excluded amount is shown next to it.
- **Amounts follow the main currency.** Gain, yield, appreciation, rent and savings totals on
  Other assets, Real estate, Cashflow, Cashflow planning and Projection were shown in CZK
  whatever main currency you chose; they now follow it. The cashflow CSV export writes its
  amounts in the main currency and its headers end in the currency code (for example
  `income_eur`). The projection's monthly contributions are entered in the main currency, and
  new other-asset forms default to it.
- **MCP server (breaking for MCP clients).** The aggregate tools report amounts in your main
  currency and name it in a top-level `mainCurrency` field. The `*_czk` / `*Czk` keys lost the
  suffix (for example `net_worth_czk` is now `net_worth`, `valueCzk` is now `value`). History
  tools convert each day at that day's exchange rate. `tag_metrics`, `portfolio_get_history`,
  `stock_value_history` and `crypto_value_history` now return an object (`{mainCurrency, tags}`
  or `{mainCurrency, history}`) instead of a bare array. Create tools default a missing
  currency to the main currency.
- **Real estate investment calculator.** The rental property calculator is now called the real
  estate investment calculator ("Investice do nemovitosti" in Czech), since it values the whole
  investment: rent and cashflow, loan repayment, price growth and the gain from a future sale.

### Fixed

- **A watchlist target below the current price showed as reached.** A target set under the price
  is now a target for a dip and is reported only once the price falls to it.
- **London-listed stocks were valued in the wrong currency.** A quote was labelled with the
  currency its ticker suffix suggests, so a London share quoted in pence (BARC.L, LLOY.L) was a
  hundred times too high and a dollar ETF listed in London (CSPX.L, VWRA.L, IWDA.L, EIMI.L) was
  valued as pounds. Prices, the previous close, dividends, the charts and the 52-week range now
  use the currency Yahoo reports, and the value history of the affected holdings is rebuilt once
  in the background. If you entered the purchase prices of such a holding in pence to match the
  old display, edit them to pounds.
- **Chart tooltips froze after a buy or sell mark.** On every chart with marks the price tooltip
  kept showing the first day while the cursor moved; it now follows the cursor, and a mark's own
  tooltip appears on hover and stays inside the card at the edges.
- **Real estate and other assets value charts showed a single point** and asked the database for
  the history about 34 times a second; they now load the history once per day and horizon.
- **A first revaluation lost the original estimate.** Every property and other asset now has a
  valuation log from its creation (existing ones are seeded once with their current value), so
  the trace shows each estimate; same-day revaluations no longer scramble the line.
- **Company data on the stock detail was always empty**; it was only downloaded for watched
  stocks and never read for holdings.
- **The 52-week range overflowed its card** on the watchlist detail.
- **Stocks analysis switches did nothing visible**: the tag chips only filtered the holdings table
  at the bottom of the page; the whole-portfolio TWR line was drawn in nearly the colour of a tag.
- **Net worth history after saving a property.** Adding or editing a property now records
  today's snapshot right away, as every other change does, instead of waiting for the next one.
- **Insurance limits in another currency** were labelled as Czech crowns in the policies table
  and ranked by their raw amount (a yen limit above a euro one) there and on the policy detail.
- **MCP cashflow and budget reports.** The `cashflow_report` and `budgeting_report` tools
  returned empty lists because they read money stored as text as numbers.
- **Loading a property into the investment calculator brings its loans.** The loan amount,
  term and interest rate now come from the loans linked to the property (summed, rate and term
  weighted by principal); a property without a linked loan sets the loan to 0 instead of
  keeping the example mortgage. Prices, rent, costs and loans are converted to the main
  currency.
- **Calculator numbers in English.** The annuity and real estate calculators read
  "5,400,000" as 5.4, so amounts loaded from a loan or a property were wrong in the English
  interface; thousands separators of the interface language are now understood.
- **Real estate calculator chart amounts.** The sale milestone and the chart tooltips converted
  the calculator's amounts from CZK a second time when the main currency was not CZK.

### Security

- **Tauri 2.12.** The Tauri version in 0.9.0 (2.11.5) had an IPC access-control flaw in its fetch
  command ([GHSA-w28w-mhc8-qvjv](https://github.com/advisories/GHSA-w28w-mhc8-qvjv)); 0.9.1 ships
  Tauri 2.12 with the fix, together with updated Tauri plugins, Rust crates and npm packages.

## [0.9.0] - 2026-10-04

First public release of Moony, published as a pre-1.0 version for a round of testing on all
three platforms before 1.0.0. Moony started as a private project; this version is a fresh start
with a new repository, a new application identifier and a single database schema, so it does
not open databases written by earlier private builds (the owner's data is converted once by a
local tool). Everything below is new to the public.

### What Moony does

- **Net worth in one place.** Bank accounts, stocks, crypto, bonds, real estate, loans,
  insurance and other assets, with a net-worth history chart, asset allocation and a
  *Getting started* checklist on the dashboard.
- **Local and encrypted.** All records live in one SQLCipher (AES-256) database in your user
  profile, protected by your password and a 24-character recovery key. No account, no cloud,
  no sync. Market data is the only thing fetched from the internet (Yahoo Finance, CoinGecko,
  ECB and Frankfurter exchange rates); see `PRIVACY.md` for the exact list. Moony sends no
  telemetry: no analytics, no usage statistics and no crash reports.
- **Bank statements.** CSV import with bank presets detected from the header row (Revolut,
  Wise, N26, Fio, Česká spořitelna, Komerční banka, Air Bank, ČSOB, mBank, Raiffeisenbank,
  Moneta, Chase, Sparkasse, DKB, ING Germany and a generic UK debit/credit layout), multilingual
  column detection with a parsed preview, duplicate skipping and one-click undo of an import.
- **Categorization.** Your own rules, rules learned from your choices, and rule packs for many
  countries; a rules page with hit counts, automation rate and a live match preview.
- **Investments.** Stock and crypto positions with live prices (no API key needed for stocks),
  cost basis from transactions, dividends, tags and tag groups, a stock analysis page, a stock
  monitor watchlist that never counts toward net worth, and per-ticker value history rebuilt in
  the background.
- **Loans, real estate, insurance.** Amortized loan balances with a repayment schedule and
  loan events (extra payments, rate changes, balance checks), dated property valuations, photo
  and document attachments, recurring costs, linked loans and insurance policies.
- **Planning.** Budgets by category, actual cashflow from bank transactions, cashflow planning,
  a net-worth projection with explicit assumptions, and annuity and rental-property calculators.
- **International.** English and Czech interface; money, numbers and dates follow the UI
  language; every ECB currency plus common others, each account in its own currency and totals
  in the one you choose.
- **Data and backups.** One-click backup to a ZIP, restore that keeps your current data in a
  `pre-restore-…` folder, full JSON export and a database integrity check, all in Settings.
- **AI assistant (optional).** A built-in MCP server on `127.0.0.1`, off by default, token
  protected, with read tools and a small set of write tools.
- **Updates.** A one-click in-app update checked after unlock, verified against the project's
  updater key; the check can be switched off.
- **Security.** Webview access to the data folder is denied except for photos; strict
  content-security policy; owner-only key files; scrypt N = 2¹⁷ key derivation; constant-time
  token comparison; validated backup archives.

### Known limitations

- Installers are not signed by Apple or Microsoft; the README explains the one-time Gatekeeper
  and SmartScreen steps. The in-app updater still verifies its own signature.
- Attachments (photos and documents) are stored as plain files next to the encrypted database.
- The updater only offers versions higher than the installed one, so a machine running an
  older 1.x build from the previous private repository must install 0.9.0 by hand.

[Unreleased]: https://github.com/fiiles/Moony/compare/v1.7.1...HEAD
[1.7.1]: https://github.com/fiiles/Moony/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/fiiles/Moony/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/fiiles/Moony/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/fiiles/Moony/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/fiiles/Moony/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/fiiles/Moony/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/fiiles/Moony/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/fiiles/Moony/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/fiiles/Moony/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/fiiles/Moony/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/fiiles/Moony/compare/v0.13.0...v1.0.0
[0.13.0]: https://github.com/fiiles/Moony/compare/v0.12.2...v0.13.0
[0.12.2]: https://github.com/fiiles/Moony/compare/v0.12.1...v0.12.2
[0.12.1]: https://github.com/fiiles/Moony/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/fiiles/Moony/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/fiiles/Moony/releases/tag/v0.11.0
[0.10.0]: https://github.com/fiiles/Moony/compare/v0.9.1...v0.10.0
[0.9.1]: https://github.com/fiiles/Moony/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/fiiles/Moony/releases/tag/v0.9.0
