# Privacy

Moony is a local-first app: **there is no account and no cloud.** Your financial records stay
on your computer or phone, in an encrypted database. The app talks to the internet only for the few
things listed below, and none of them involves your amounts, balances, names or documents in a
form anyone else can read (an AI client that you connect yourself is the exception, see below).
Device sync is optional and off until you set it up; it goes through a sync server that you or
someone you trust runs, and everything it carries is encrypted on your device first. Links you click
in the app open in your default browser, which makes its own requests.

This page is written to be checked against the code. If you find a statement here that does
not match what the app does, please open a GitHub issue — that is a bug.

## What stays on your computer

Everything you enter or import — bank accounts and transactions, investments, crypto, bonds,
loans, insurance, real estate, budgets, categories and rules, your profile, settings and the
access token of the optional MCP server — is stored in one SQLite database encrypted with
**SQLCipher (AES-256)**. The photos and documents you attach are stored in a second SQLCipher
database next to it, `attachments.db`, encrypted with the same key. A few device-level settings
and your first name are kept outside them; see the next section.

How the encryption key is handled:

- A random 256-bit master key encrypts both databases. The key is never stored in plain text.
- The master key is stored twice, wrapped by a key derived from **your password** (`key.enc`) and by a
  key derived from your **recovery key** (`recovery.enc`), both with scrypt and a shared
  `salt` file. Moony itself cannot read your data without one of the two.
- While the app is unlocked the key lives in memory only. Locking the app closes the databases.
- **Optional Touch ID / Windows Hello (macOS and Windows).** If you switch it on, Moony keeps a
  third, device-bound copy of the master key so you can unlock with your fingerprint instead of
  typing the password. On a Mac, the copy is a file (`moony.master-key.bin`) in the data folder that
  only this Mac's Secure Enclave can open, and only after Touch ID. On Windows, it is a file that
  only a Windows Hello signature (fingerprint, face or the Hello PIN) can open. The file is
  useless without that gesture and on any other computer, and it is never part of a backup or the
  data export. Switch it off in Settings → Security (this deletes the file and the key behind it)
  or by deleting your data. The password always keeps working. Linux has no biometric unlock.
  On macOS and Windows the key stays in memory for the whole unlocked session (the open database
  already needs it), whether or not you switch on biometric unlock.
- The app shows attachments only while it is unlocked; it reads them from `attachments.db` and
  never writes them to disk in readable form, except in the cases listed in the next section.

## What is *not* encrypted

Be aware of these, because the "encrypted database" claim does not cover them:

| What | Where | Notes |
| --- | --- | --- |
| A document you open in another app | A private folder in the app's cache folder (`open/`) | Images and PDFs open inside Moony. Any other type (a spreadsheet, a Word file…) needs its own app, so Moony writes a temporary readable copy there (readable by your user only) and asks you first. Moony deletes the copies when you lock or quit it and at the next start. Whatever the other app keeps on its own (recent files, previews, autosaves) is beyond Moony's reach. |
| Copies you save | Where you choose ("Save a copy…", "Download" in the photo gallery) | A readable copy, like any export. |
| "Export all data (JSON)" | The file you choose | A plain-text JSON dump of your data (the MCP token is left out). Attachments are not part of it. Handle it like a bank statement. |
| Attachments from 0.12 or earlier, briefly | `real_estate_photos/`, `real_estate_documents/`, `insurance_documents/` and then `attachments-converted/` in the data folder | Earlier versions kept attachments as plain files. The first unlock of a newer version moves them into `attachments.db` in the background; the originals wait in `attachments-converted/` until the next unlock checks the encrypted copies and deletes them. Plain files that no attachment uses any more (earlier versions left them behind when you deleted a property or a policy) go the same way. Copies the operating system kept (Time Machine, file-system snapshots) are not affected. Originals that sit outside the data folder (from before an identifier change) are encrypted but never deleted: Settings → Data and backups lists them so you can delete them yourself. |
| Device settings | The operating system's WebView profile (`localStorage`) | The interface language, the theme (System, Light or Dark), auto-lock minutes, the update-check switch, which sidebar groups are open, dismissed tips, whether you have ever picked a payment's category yourself (it only decides when a tip about AI categorization is shown), whether you were already offered Touch ID / Windows Hello unlock (so the offer comes only once), whether you ticked "Don't ask again" on the one-time warning before a document opens in another app, the period, split and custom date range chosen in the stocks analysis, which cashflow-planning rows are expanded, the time the app was last locked, and your **first name** (it is shown in the greeting on the lock screen, which is displayed before the database is unlocked). No balances, amounts or account data. Delete Account clears them. |
| Application logs | The log folder (account menu at the bottom of the sidebar → About → Open logs) | Meant for troubleshooting. They can contain technical details such as ticker symbols and file paths. Read them before attaching them to a public bug report. |

Full-disk encryption (FileVault, BitLocker, LUKS) is the right complement to all of the above.

## What leaves your computer, and when

Moony makes network requests only in these situations. Every request also reveals your IP
address to the service that receives it, as any internet request does.

The requests to the ECB and Frankfurter, the coin search and company logo requests to Yahoo
Finance, and the logo requests to Financial Modeling Prep identify the app as `Moony/<version>`
(for example `Moony/1.0.0`) in the `User-Agent` header, so those services can see which version
is asking. The other Yahoo Finance requests carry the fixed,
browser-style user agent that the price library sets (the same string on every operating
system), not Moony's name. The update check uses the
updater plugin's own user agent, described in the GitHub row.

| Service | What is sent | When | Can you avoid it? |
| --- | --- | --- | --- |
| **Yahoo Finance** (`query1.finance.yahoo.com`, `query2.finance.yahoo.com`, `fc.yahoo.com` and, for company logos, its image server `s.yimg.com`) | The ticker symbols of your stock positions and of the stocks you follow in Stock Monitor (also sent once per ticker to look up the company's logo; the image server is then asked for that logo's picture), search text you type, the symbols and ISINs of the securities in a stock CSV file you import (to find their Yahoo tickers), the Yahoo symbols of your crypto holdings (for example `BTC-USD`), the coin names or tickers you search for or that the app looks up to find a holding's Yahoo listing, and the date ranges needed for price history (which can reveal roughly when you started investing). Before company data is requested, the price library also fetches a session cookie from `fc.yahoo.com` and a one-time token ("crumb") from `query1.finance.yahoo.com`, and sends both back with that request. They are held in memory only while the refresh runs; Moony does not store them. | After unlocking (the first unlock of a day also asks for the daily closing prices of your stocks and crypto for the days that have ended; the first time, for your whole history), when you add or import stock transactions (in the add-investment dialog, once an investment and a purchase day that is not in the future are set and your data does not yet hold both that day's finished closing price and a current price for that ticker, one request asks for its daily closes from two weeks before that day until today, to propose the price; it carries only the ticker and the date range, no amounts, and nothing from it is stored; for text you type yourself it is made only when the search shows no suggestions for it, after a pause, never while suggestions are showing; the dialog's search sends the text you type only while the dialog is open; the review step of a stock CSV import looks the file's securities up as it opens), when you open Stock Monitor or a stock position's detail (company data such as sector and P/E, at most once a day per ticker once Yahoo has answered; this is the only request that needs the cookie and token), when you add a crypto holding or search for a coin, when the app looks up the listing of a crypto holding that has none yet, when the history of a crypto holding is rebuilt, and when you refresh stale prices. | Yes — Moony works offline; prices can be set manually per position. Without refreshes the prices simply go stale. |
| **Financial Modeling Prep** (`financialmodelingprep.com`, company logos only) | The ticker symbol of each stock position and followed stock that Yahoo Finance has no logo for, as part of the address of that logo's picture (for example `/image-stock/BRK-B.png`). Nothing else: no account, no key, no amounts. Index and currency symbols (such as `^GSPC` or `EURUSD=X`) are never sent. | After unlocking and after you add or follow a stock, at most once per ticker: a found logo is kept; a ticker without one is asked again after 30 days. | Only by not tracking stocks; there is no switch for logos. Without it, stocks Yahoo has no logo for show their initials. |
| **European Central Bank** (`www.ecb.europa.eu`) | Nothing from your data; it is a download of the public daily reference rates. The ECB sees your IP address and the `Moony/<version>` user agent. | When exchange rates are stale. | Yes — rates then simply go stale. Currencies the ECB does not publish never get an automatic rate (Settings → General → Currency explains this). |
| **Frankfurter** (`api.frankfurter.dev`, serves ECB historical rates) | The ISO codes of the currencies found in your data (accounts, transactions, stock and crypto positions and their quotes, properties, loans, bonds, insurance, budgets, your profile; the euro itself and currencies without a rate source are left out) and the date range still missing, which can reach back to your earliest dated record (a transaction, a purchase date, a loan start) minus ten days. | When you enter or import transactions in a currency whose history is missing, and on rate refresh. Best effort: failures are ignored. | Yes — without it historical conversions fall back to current rates. |
| **GitHub** (`github.com` and `release-assets.githubusercontent.com`) | A plain request for `latest.json` of the latest release (`github.com/fiiles/Moony/releases/latest/download/latest.json`), which GitHub redirects to its release-asset host. The request carries the user agent of the updater plugin, `tauri-plugin-updater/<plugin version>` (`tauri-plugin-updater/2.14.0` in Moony 1.0.0), and `Accept: application/json`. Moony's own version, your operating system and your CPU architecture are not part of the request. If you accept an update, the installer for your platform is downloaded from the same release with the same user agent (so GitHub can tell which platform's file you fetched), and its signature is verified against the public key built into the app. GitHub decides which host serves release files and can change it, so a firewall rule may need to allow `*.githubusercontent.com`. | Once per app start, after you unlock, and whenever you press the manual check. | Yes — Settings → Security → Updates has a switch for the automatic check. |
| **Your sync server** (device sync, optional) | Your changes, a full copy of your data now and then (a snapshot), the photos and documents you attach, and your Recovery Kit, each encrypted on the device with keys the server never gets; the 16-digit account number of your connection code and an access token. See [Device sync](#device-sync-optional) for what the server can still see. Requests carry the `Moony/<version>` user agent. | Only after you set sync up: after unlocking, every few seconds while changes wait to be sent, every 5 minutes, and when you press "Sync now". Pairing a device and using a Recovery Kit also talk to it. | Yes — sync is off until you set it up, and you can turn it off in Settings → Sync. |
| **Your AI client** (MCP, optional) | Whatever the client asks for and the tools return — potentially your full financial data. | Only while the MCP server is enabled, the app is unlocked and a client connected with your token. | Off by default; see below. |

Notes:

- The web view that renders the interface is restricted by a content-security policy to its
  own files: it does not load fonts, scripts, logos or images from any website. Company logos
  are downloaded by the Rust backend, from Yahoo Finance first (which already receives those
  tickers for prices) and from Financial Modeling Prep for the tickers Yahoo has no logo for,
  then re-encoded and kept in the encrypted database; coin icons ship with the app.
- All data requests go through the Rust backend; the interface itself makes no network calls.

### The optional MCP server (AI assistant)

If you switch on **Settings → Integrations → AI Assistant (MCP Server)**, Moony runs a small
server on `127.0.0.1` only (default port 41414). Every request must carry a bearer token that
is generated once and kept in the encrypted database; anyone holding the token can **read and
change** your data, so treat it like a password. The server runs only while the app is
unlocked and stops when you lock it.

Moony does not send anything to an AI provider itself. But an AI client such as Claude
Desktop or Claude Code that you connect will process whatever it reads — usually in its
provider's cloud, under that provider's terms. Enable the integration only for clients you
trust, and regenerate the token when you stop using one.

### Device sync (optional)

Sync keeps your own devices in step through a sync server: one you run yourself (the server
software is open source, [fiiles/moony-sync](https://github.com/fiiles/moony-sync)) or one run by
someone you trust, who adds you and gives you a connection code. Moony cloud is a sync server run
by the project that is not open yet (see below).

- **What is encrypted before it leaves the device:** every change, every snapshot, every photo and
  document, your device names and the Recovery Kit. The keys stay on your devices (and in the
  Recovery Kit you print or save); the server cannot open any of it.
- **What the server sees anyway:** the account number of your connection code, the name its admin
  typed for you, how many items you store and how big each is, when they arrived, and when your
  devices last talked to it. It sees your IP address on every request. The server's own
  documentation lists everything it stores (`DESIGN.md`, "What the server knows").
- **Space on the server:** with a sync server that reports it, Settings → Data and backups shows
  how many bytes your profiles store there and the server's limit. The app asks the server only
  what it already knows; nothing new is sent for it.
- **Notifications:** when documents and photos start waiting for room on the sync server, and when
  nothing waits any more, Moony shows one system notification on that device. It says how many
  items wait, never their names.
- **Plain `http`:** an own server may be reached without TLS. Your data stays encrypted, but anyone
  on the same network can capture the access token and with it delete or block the synced data on
  the server; the app warns before it accepts such an address.
- **Turning it off** removes the account, the keys and the sync bookkeeping from this device; the
  data on your other devices and on the server stays until you remove it there. For Moony cloud
  the account number stays on this device, so you can turn sync on again with it (below).

**Moony cloud.** A sync server run by the project, for people who receive a connection code or a
voucher from it. It is not open yet: no connection code or voucher has been given out and nothing
can be bought in this version, so this paragraph and the next describe what the app does once it
opens. Your data reach it end-to-end encrypted,
exactly as on an own server, and it sees what an own server sees (above). With it the app also
sends the account number to read your access, the voucher code when you redeem one, and, when you
delete the account, the token of your profile. For your account the server keeps: the account
number, where your access came from (given by the project or by a voucher, and which voucher),
your plan's size, when your access ends, and how many profiles and bytes it last saw for you. It
keeps no name for an account made in the app. When your access ends, your encrypted data stay
readable on the server for 90 days and are then deleted with the account; "Delete data in Moony
cloud" in the app deletes the account and its data at once, for every device, and leaves the data
on your devices. Turning sync off on one device keeps your account number on that device, so you
can turn sync on again later; the account on the server stays until you delete it.

**Paying for Moony cloud** (on a computer, once the app offers it; nothing can be bought in this
version). When the computer shows Moony cloud's plans (the sync setup, the sync screen, the
storage card) it asks Moony cloud for the plan list, without an account number. To open a payment
page the app sends your account number with the chosen plan and billing period (for a new person it
first creates the account, as a voucher does), and to open the subscription page it sends the
account number. The app opens the page it gets in your browser. The payment is
handled by Stripe: your e-mail address and card are entered on Stripe's page and never reach the
app. Moony cloud keeps for your account the plan, the billing period, the subscription's state and
dates, and the Stripe customer and subscription identifiers that link the payment to the account;
it keeps no card data, and it keeps each payment attempt (account, plan, billing period and
Stripe's session identifier) for a limited time. "Manage" opens Stripe's subscription page the same
way. While a payment
page is open, the app asks Moony cloud every few seconds whether the payment arrived. Deleting your
data in Moony cloud cancels a running subscription at once; the period already paid is not
refunded. The phone apps never offer a purchase.

## What Moony does not do

- No account, login or registration in the app, and no server the app needs: device sync goes
  through a server you choose, which can be Moony cloud, run by the project (see above).
- No telemetry: no crash reporting, no analytics, no tracking SDKs.
- No advertising, no tracking cookies and no third-party fonts or images, apart from the
  company logos from Yahoo Finance and Financial Modeling Prep described above. The interface
  sets no cookies; the only cookie is the Yahoo Finance session cookie described above, which the
  price library keeps in memory for its requests.
- No remote configuration and no code that is loaded while the app runs: the only code that
  arrives from outside is a signed update that you choose to install (on the phone, an
update from the App Store or Google Play).
- Nothing for anyone to read remotely: sync, if you set it up, carries only data encrypted on
  your devices. The
  optional MCP server is off by default and listens on `127.0.0.1` only; whoever holds its token
  on your computer can read and change your data (see above).

Today Moony has no bank connection. If another feature that sends data over the internet is ever
added (for example fetching balances and transactions through a bank-data service), it will be optional and off until you turn it on, and this
page will describe what it sends, and to whom, before the release that adds it. The one permanent
promise on this page is: no telemetry.

## Where your data lives

Moony stores its files in the application data folder, whose name comes from the app
identifier `com.moonyfinance.desktop`:

| OS | Data folder |
| --- | --- |
| macOS | `~/Library/Application Support/com.moonyfinance.desktop/` |
| Windows | `%APPDATA%\com.moonyfinance.desktop\` (usually `C:\Users\<you>\AppData\Roaming\…`) |
| Linux | `~/.local/share/com.moonyfinance.desktop/` (or `$XDG_DATA_HOME/com.moonyfinance.desktop/`) |

Inside it:

| Entry | What it is |
| --- | --- |
| `moony.db` | The encrypted database |
| `attachments.db` | Your photos and documents, encrypted with the same key |
| `salt`, `key.enc`, `recovery.enc` | Key material. Useless without your password or recovery key — and your data is unreadable without them |
| `moony.master-key.bin`, `biometric-unlock` | The device-bound copy of the key, only while Touch ID or Windows Hello unlock is on (it opens only with Touch ID or Windows Hello, which also accepts its PIN, on this computer), and a one-word on/off marker, which exists once you switched the unlock on and also after a restore from backup (then it says off) |
| `real_estate_photos/`, `real_estate_documents/`, `insurance_documents/`, `attachments-converted/` | Only after an update from 0.12 or earlier, until the conversion described above is done (**not encrypted**) |
| `moony.db.bak-<timestamp>`, `attachments.db.bak-<timestamp>` | Copies of a database that Moony makes just before applying a database migration after an update (one copy is kept once the update went through, up to three while it fails). Encrypted like the databases |
| `pre-restore-<timestamp>/` | The data you had before a restore from backup, kept so a restore can never destroy anything |

**Settings → Data and backups** shows the exact path on your machine and has an "Open folder"
button. Moony never moves this folder on its own, and uninstalling the app does not delete it
by default.

**Upgrading from 0.10.0 or earlier:** those versions kept the folder under the old identifier
`com.filipkral.moony`, in the same place as in the table above. 0.11.0 and every later version,
including 1.0, look in the folder named `com.moonyfinance.desktop` and do not move anything
themselves. To keep your data, quit Moony and rename the old folder to the new name before the
first start of 0.11.0 or any later version (an in-app update from 0.10.0 to 1.0 counts). If the new
version has already started and created the new folder, quit it, delete the new folder (it holds
only what the new version created there; back it up first if you already entered data in it), then
rename the old one. The old folder is never deleted for you.

Preferences that the web view keeps on your computer may start from their defaults once: the
language of the lock screen, auto-lock and the automatic update check, which is on by default. If
you had turned the update check off, turn it off again under **Settings → Security → Updates**
("Check for updates automatically"). Your data and the settings inside the database are
unchanged.

## The phone app (iPhone and Android)

The phone app (`com.moonyfinance.mobile`) runs the same core as the desktop app: the same
encrypted databases, the same key handling and the same network requests as listed above, with
these differences.

- **No update check and no MCP server.** Updates come from the App Store or Google Play, so the
  phone never contacts GitHub, and the AI-assistant server does not exist on the phone.
- **Not in the phone's own backup.** The data folder, the web view's storage and the files
  Moony stages for saving are excluded from iCloud and computer backups on iOS and from Android's
  cloud backup and device transfer. Outside the phone your data exists only in a Moony backup you
  save yourself and, if you set sync up, encrypted on your sync server and your other devices.
- **Face ID, Touch ID or fingerprint unlock (optional).** On iOS a copy of the master key is kept in
  the Keychain, readable only after Face ID or Touch ID, only on this device, only while a passcode
  is set, and invalidated when the enrolled faces or fingers change. On Android it is encrypted
  with a key in the Android Keystore that needs a strong biometric for every use and is invalidated
  by a new enrolment. Switching the unlock off deletes the copy; the password always keeps working.
- **Notifications are scheduled on the phone**, with no push server. A deadline reminder shows the
  name you gave the loan, policy, bond or account and what is due (for example "Fixed rate ends in
  14 days"), never an amount; it can appear on the lock screen. The other reminders (data upkeep,
  backup) are generic. Each kind can be switched off in Settings → Notifications.
- **Permissions:** the camera (photographing documents and properties, scanning sync pairing codes
  and the Recovery Kit's QR code), Face ID or the fingerprint, notifications and the local network
  (only when sync reaches a server on your home network; on Android 17 and later the permission
  is called "Nearby devices"). Moony does not ask for access to your photo
  library; picking a photo goes through the system picker, which hands over only the photo you
  choose.
- **When the app goes to the background** its screen is covered by a plain page in Moony's
  background colour with the Moony mark in the middle, so the app switcher shows that page and
  not your figures (from Android 13 on, the recent-apps screen gets no picture of the app at all
  and shows a plain page of the system's own), and the app locks after the delay you set
  (1 minute by default). Screenshots are not blocked.

What is readable on the phone outside the encrypted databases:

| What | Notes |
| --- | --- |
| Web view storage | The same kind of device settings as on the desktop: language, theme, your first name (for the lock screen greeting), the lock delay, the notification switches and which upkeep reminders you hid. No amounts or account data. Deleting the profile clears it. |
| A photo or file you just picked or took | The system makes a temporary copy while handing it to Moony; Moony deletes these copies when it locks and at the next start. |
| A statement shared into or opened with Moony | A temporary copy in the app's private inbox, deleted once you finish or cancel the import (or at the next start if the app was closed in between). |
| A file you save to Files | Moony prepares a readable copy (a document, the backup, the recovery key) for the save dialog and deletes it right after, whatever you choose; the copy you save is wherever you put it. |

## Backups and the recovery key

You are the only holder of your data, so you are responsible for keeping copies:

- **Back up regularly** with *Settings → Data and backups → Back up now*. The archive contains
  the encrypted database, the encrypted attachments and the key files, and can be restored on
  another computer with *Restore from backup*. (Attachments of 0.12 or earlier that are not
  converted yet are included as the plain files they still are.) Store it somewhere safe (an external drive, your own
  cloud storage). Restoring never deletes your current data; it is moved to a `pre-restore-…`
  folder first.
- **Save your recovery key** when it is shown (the first-run wizard asks you to verify it). It
  is 24 characters long (shown in groups of four) and is the only way to reset a forgotten
  password. It works **only
  together with the key files** (`salt`, `recovery.enc`) in the data folder, so a backup of the
  whole folder or a Moony backup archive is part of the recovery plan.
- **Biometric unlock is not a backup.** The Touch ID / Windows Hello copy of the key is left out
  of backup archives and works only on the computer that made it. After a restore it is switched
  off, and you can turn it on again in Settings → Security.
- **There is no backdoor.** If you lose both your password and your recovery key, nobody —
  including the author — can decrypt your database **or your attached photos and documents**.
- **Leave the identifier alone** if you build Moony yourself: the data folder is derived from it,
  and changing it makes the app look for your data somewhere else.

## Deleting your data

*Settings → Account → Delete data…* (the Delete Account action; you must type `DELETE`) removes
from the data folder:

- `moony.db` and `attachments.db` with their side files and their pre-migration copies
  (`*.bak-<timestamp>`);
- `salt`, `key.enc` and `recovery.enc`, the Touch ID / Windows Hello unlock copy (`moony.master-key.bin` and the key behind it) if you had switched it on, and its on/off marker (`biometric-unlock`) if there is one;
- the folders of 0.12-era plain attachments (`real_estate_photos/`, `real_estate_documents/`,
  `insurance_documents/`) and `attachments-converted/`, if they are still there;
- the temporary copies of documents opened in another app.

It also clears the device settings described above. It **does not remove** these, which stay in
the data folder:

- `pre-restore-<timestamp>/`: created when you restore a backup. It holds the profile you had
  before the restore: the databases, the key files, and (if that profile came from 0.12 or
  earlier and was not converted yet) attachments as **plain files**.

Delete Account also does not touch backups or exports you created yourself, or the log folder
(*About → Open logs*). To remove everything, open the data folder afterwards (the paths are in
[Where your data lives](#where-your-data-lives)) and delete the `pre-restore-*` folders by hand,
or the whole data folder. There is nothing to delete on any
server because Moony has none.

## Questions and changes

Questions about privacy: open a GitHub Discussion or issue. Vulnerabilities: please follow
[SECURITY.md](./SECURITY.md) instead of filing a public issue. This document changes together
with the code; its history is in git, and notable changes are listed in
[CHANGELOG.md](./CHANGELOG.md).
