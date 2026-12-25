# Contributing to Moony

Thank you for your interest in Moony. This document describes how the project is
actually developed and how you can contribute.

## How this project is developed

Moony is maintained by a **solo maintainer working with AI agents**, using
**trunk-based development on `main`** — small, frequent commits, no long-lived
branches. There is no formal review queue; quality is enforced by a tiered set
of automated gates and a documented workflow.

The authoritative process lives in
[`docs/standards/workflow.md`](./docs/standards/workflow.md). In short:

- **Tiered workflow** — features (new command, table, page, or domain, or
  changes over ~150 lines) go through design → spec (`docs/specs/`) →
  plan (`docs/plans/`, deleted once merged) → TDD → code review → verification. Small fixes (bug
  fix, copy change, config tweak) need TDD + gates + verification only.
- **Gates:**
  - **pre-commit** (fast, <10s): lint-staged (staged-file ESLint/Prettier),
    `npm run typecheck`, `cargo fmt --check`
  - **pre-push** (heavy): `npm test`, `cargo clippy -- -D warnings`, `cargo test`
  - **CI** (authoritative): everything above plus generated-types drift check
    and a blocking `cargo audit --deny warnings` through `scripts/cargo-audit.sh` (the few
    known, non-actionable advisories are listed with reasons in `.cargo/audit.toml`, yanked
    crates that cannot be updated yet in `.cargo/audit-yanked.txt`)
- **Coding standards** live in [`docs/standards/`](./docs/standards/)
  (Rust backend, TypeScript frontend, type contract, testing, i18n).
- **Architecture decisions** are recorded as ADRs in
  [`docs/architecture/decisions/`](./docs/architecture/decisions/).
- **Instructions for AI coding agents** live in [`AGENTS.md`](./AGENTS.md)
  (`CLAUDE.md` imports it); they point at the same standards.

## How to contribute

External contributions are welcome, with the caveat that this is primarily a
personal project:

- **Bug reports** — the most valuable contribution (see below)
- **Feature ideas** — open an issue for discussion before writing code
- **Documentation fixes**
- **Translations and i18n improvements** — see [Translations](#translations)

If you want to submit code, open an issue first to align on the approach, then
open a pull request against `main`. The pull-request template asks what changed,
why and how you tested it, and has a checklist that mirrors the gates above
(lint/typecheck/tests/clippy, strings in all ten languages, migration rules,
regenerated types). Add an entry under *Unreleased* in
[`CHANGELOG.md`](./CHANGELOG.md) for user-visible changes, and update
[`PRIVACY.md`](./PRIVACY.md) if a change adds a network request or stores new
personal data. Your change must pass the same gates listed above (CI runs them
on every PR).

Please follow the [Code of Conduct](./CODE_OF_CONDUCT.md). Security problems go
through [`SECURITY.md`](./SECURITY.md), not a public issue.

## Licensing of contributions

Moony is licensed under the **GNU Affero General Public License v3.0** (see
[LICENSE](./LICENSE)). By submitting a contribution you agree that:

1. Your contribution is licensed under the AGPL-3.0, the same terms as the rest
   of the project.
2. You additionally grant Filip Král a perpetual, worldwide, non-exclusive,
   royalty-free, irrevocable license to use, modify, and redistribute your
   contribution **under other license terms as well**, including proprietary or
   commercial licenses.

Point 2 keeps dual licensing possible — without it, every past contributor would
have to be asked for permission before Moony could ever be offered under terms
other than the AGPL.

## Development setup

### Tech stack

Frontend:

- **React 19** with TypeScript, **Vite** for development and building
- **Tailwind CSS** and **shadcn/ui** components (Radix UI primitives)
- **TanStack Query** for data fetching and caching, **wouter** for routing
- **Recharts** for charts, **react-hook-form** and **zod** for forms
- **i18next** for the ten interface languages

Backend:

- **[Tauri 2](https://v2.tauri.app/)**, the cross-platform desktop framework, with **Rust** for
  the backend logic
- **SQLite with SQLCipher**, the encrypted local database
- **reqwest** for the outbound HTTP calls
- **rmcp** for the embedded MCP server (Model Context Protocol)

### Prerequisites

Most people only need the [installers](./README.md#download-and-install). To build or develop
Moony yourself, install:

- [Node.js](https://nodejs.org/) 22 or newer (CI uses Node 22; Vite 8 and ESLint 10 do not run
  on older versions)
- [Rust](https://www.rust-lang.org/tools/install) (latest stable, via rustup)
- The [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS, summarized
  below

#### Windows

1. **Install Rust** from [rustup.rs](https://win.rustup.rs/x86_64), follow the prompts and
   restart your terminal.
2. **Install Microsoft C++ Build Tools** (required by Rust) from
   [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) and
   select the **"Desktop development with C++"** workload. It includes the MSVC compiler and the
   Windows SDK.
3. **Install WebView2** (usually pre-installed on Windows 10/11). If it is missing, download it
   from [Microsoft Edge WebView2](https://developer.microsoft.com/en-us/microsoft-edge/webview2/).
4. **Install OpenSSL** (SQLCipher needs a crypto library; the release build uses a static one
   from vcpkg):

   ```powershell
   vcpkg install openssl:x64-windows-static-md
   $env:OPENSSL_DIR = "<your vcpkg root>\installed\x64-windows-static-md"
   $env:OPENSSL_STATIC = "1"
   ```

5. **Verify** with `rustc --version`, `cargo --version` and `node --version`.

#### macOS

1. **Install the Xcode Command Line Tools:** `xcode-select --install`
2. **Install Rust:**

   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   source $HOME/.cargo/env
   ```

3. **Verify** with `rustc --version`, `cargo --version` and `node --version`.

#### Linux (Ubuntu/Debian)

1. **Install system dependencies:**

   ```bash
   sudo apt update
   sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
   ```

2. **Install Rust** as on macOS above.
3. **Verify** with `rustc --version`, `cargo --version` and `node --version`.

For other distributions, see the
[Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux).

### Commands

Clone the repository (`git clone https://github.com/fiiles/Moony.git && cd Moony`), then:

```bash
# Install frontend dependencies
npm install

# Run in development mode
npm run tauri dev

# Run frontend only (for UI development)
npm run dev

# Build for production without the project's updater signing key
npm run tauri build -- --no-sign

# Quality gates (run before committing)
npm run lint && npm run typecheck && npm run format:check && npm test
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test

# After changing dependencies
npm run licenses                                      # regenerate THIRD_PARTY_LICENSES.md
scripts/cargo-audit.sh                                # from the repo root, as CI does it
```

**Why `--no-sign`.** `src-tauri/tauri.conf.json` turns on `createUpdaterArtifacts`, so a plain
`npm run tauri build` fails at the end with "A public key has been found, but no private key"
unless the environment variable `TAURI_SIGNING_PRIVATE_KEY` holds the project's updater key,
which only the maintainer has. With `--no-sign` the installers are built and the updater
signature is skipped (the build prints a warning). Add `--no-bundle` to build only the binary
(`src-tauri/target/release/`). What you build is not an official release and is not signed with
the project's key. Moony contains no telemetry, in official builds and in builds from source.

### Recommended editor setup

- [VS Code](https://code.visualstudio.com/)
- [Tauri extension](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode)
- [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
- [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint)

### Browser dev bridge (optional)

While `npm run tauri dev` is running you can also open the same app in a regular
browser at `http://localhost:1420`. A dev-only bridge (`src/dev/browser-bridge.ts`
plus the `moonyBrowserBridge` plugin in `vite.config.ts`) relays every Tauri
command from the browser tab to the real Rust backend inside the Tauri window,
which makes browser dev tools, automation and screenshots available. Notes:

- It is never shipped: `main.tsx` imports it only behind `import.meta.env.DEV`
  and the Vite plugin applies to `serve` only.
- Keep the Tauri window visible. A minimized window has its JavaScript
  suspended by the OS; the bridge then fails requests after a few seconds with
  "Tauri window is not responding" instead of hanging.
- Native dialogs (file open/save) cannot be shown from the browser tab; use the
  Tauri window for those flows.
- `.claude/launch.json` describes the dev server for the Claude Code browser
  panel (`moony-dev`).

### Demo data

`seed_demo` builds a complete, encrypted Moony data folder filled with deterministic,
synthetic finances — bank accounts with a year of transactions, stocks, crypto, bonds,
real estate, loans, insurance, exchange-rate and portfolio history. Use it for
screenshots, demos, UI work and reproducing bugs without touching real data. The unlock
password is `demo1234` (the recovery key is printed when the generator finishes).

```bash
cd src-tauri
cargo run --bin seed_demo                       # writes ../demo-home/ (macOS layout)
cargo run --bin seed_demo -- --out <dir>        # writes the data folder into <dir>
MOONY_SEED_OUT=<dir> cargo run --bin seed_demo  # same, through the environment
```

`--product-demo` writes the product demo instead (Alex Meyer, five years in EUR, the app's own
generator); `--lang <code>` sets the language of its texts (`en` default, `cs`, `de`, … `zh`).
Its prices, dividends and rates are real data built in (`src/services/demo/prices_data.rs`);
refresh them with `cargo test --lib refresh_demo_prices -- --ignored` (network, from `src-tauri`).

**An explicit `--out` folder is cleared only when an earlier `seed_demo` run created it** (it
leaves a `.seed_demo` marker); a non-empty folder without that marker is refused, so the tool
cannot overwrite a real profile. Still, never point `--out` at your live data folder.

Moony finds its data through the OS-specific application-data folder, so running the app
against the demo profile means redirecting that folder:

- **macOS** — redirect `HOME` (keep rustup and cargo pointing at the real ones), from the repo root:

  ```bash
  HOME=$(pwd)/demo-home RUSTUP_HOME=~/.rustup CARGO_HOME=~/.cargo npm run tauri dev
  ```

  `.claude/launch.json` has the same thing as the `moony-demo` configuration.
  For an empty profile to test the first-run wizard, use a fresh folder instead
  (`mkdir -p firstrun-home`, then the same command with `HOME=$(pwd)/firstrun-home`; the
  `moony-firstrun` configuration).
- **Linux** — the data folder follows `XDG_DATA_HOME`, so generate into a subfolder named
  after the app identifier and point the variable at its parent:

  ```bash
  (cd src-tauri && cargo run --bin seed_demo -- --out ../demo-data/com.moonyfinance.desktop)
  XDG_DATA_HOME=$(pwd)/demo-data npm run tauri dev
  ```

- **Windows** — the data folder cannot be redirected with an environment variable. Run the
  app under a separate, demo-only identifier so it never touches the real folder, and
  generate the demo data into that identifier's folder:

  ```powershell
  '{"identifier":"com.moonyfinance.desktop.demo"}' | Set-Content -Encoding ascii demo-config.json
  cd src-tauri
  cargo run --bin seed_demo -- --out "$env:APPDATA\com.moonyfinance.desktop.demo"
  cd ..
  npm run tauri dev -- --config demo-config.json
  ```

The Linux and Windows recipes are not tested as regularly as the macOS one; if one does not
work, please open an issue. `demo-home/`, `demo-data/`, `firstrun-home/` and
`demo-config.json` are ignored by git.

### Screenshots

`scripts/screenshots.mjs` captures the README and website screenshots from a running dev app with
headless Chrome (no dependencies beyond Node and Chrome; set `CHROME_PATH` if Chrome is not in a
standard place). It goes through the [browser dev bridge](#browser-dev-bridge-optional), so start
the app first and unlock it (`npm run tauri dev` on the [demo profile](#demo-data), or on an
anonymized copy of a real one):

```bash
node scripts/screenshots.mjs --base http://localhost:1420 --out docs/screenshots           # README, English
node scripts/screenshots.mjs --lang cs --out /tmp/shots --set all                          # Czech, every page
```

| Option | Default | |
|---|---|---|
| `--base` | `http://localhost:1420` | Vite dev URL of the running app |
| `--out` | `docs/screenshots` | Output folder |
| `--lang` | `en` | UI language of the shots (`en`, `cs`, or any shipped code) |
| `--theme` | `system` | Theme of the shots: `system`, `light` or `dark`. The script pins the browser's `prefers-color-scheme` itself (light for `system` and `light`, dark for `dark`), so the host's appearance does not matter. Like the language it is the profile's once unlocked, so under a Tauri backend the script temporarily switches the profile's theme and restores it when it finishes. The dark set: `--theme dark --out docs/screenshots/dark` |
| `--suffix` | empty for `en`, `-<lang>` otherwise | Appended to the file names: `dashboard.png`, `dashboard-cs.png` |
| `--set` | `readme` | `readme`: `dashboard`, `cashflow`, `account-detail`, `stocks-analysis`, `settings` and, with `--fixture`, `import`. `site` (website, LinkedIn): `dashboard`, `account-detail`, `cashflow`, `planning`, `stocks`, `stocks-analysis`, `crypto`, `real-estate`, `settings`. `all`: both |
| `--account` | first account with a balance history, else the first account | Bank account for `account-detail` and `import` |
| `--fixture` | none | CSV for the `import` shot (e.g. `src-tauri/tests/fixtures/csv/revolut.csv`); English only, skipped with a note for other languages. Pass the `--account` of a matching bank to get its preset detected |
| `--width` / `--height` / `--port` | `1440` / `900` / `9333` | Viewport (captured at 2×) and Chrome's debugging port |

Things to know:

- **Language.** An unlocked app takes its language from the profile, not from the browser, so the
  script reads the profile's language through the bridge, sets `--lang` with `update_user_profile`
  when it differs, captures, and puts the original back (also on Ctrl-C or an error; only a hard
  kill leaves it changed, then set it back in Settings → General). The profile is therefore
  written to during a run, once on each side. The lock screen reads `localStorage['moony-language']`;
  the script seeds it too.
- **Profile check.** Before anything is captured or written, the script loads `/` and aborts unless
  the page shows "Alex" (the demo profile and the anonymized sample profiles are all called Alex); any
  other name means a real profile is behind that dev server, and the script stops at once.
- **Readiness** is judged on DOM structure only (charts, table rows, no `.skeleton`, `<html lang>`),
  never on UI words, so one script serves every language. Keep it that way when adding a page.
- The demo profile has no dated balance records, so `account-detail` shows the balance hero without
  a history line there; an anonymized real profile does.

### Mobile (iOS simulator)

The phone shell (in development, not released; release builds are desktop only) is the same crate
and bundle as the desktop app with its own frontend shell (`src/mobile/`, see "Mobile shell" in
`docs/architecture/overview.md`). Only iOS is set up; run it in the simulator on a Mac.

**Prerequisites** (on top of the macOS ones above):

- Full [Xcode](https://developer.apple.com/xcode/) (not only the Command Line Tools), opened once so
  it installs its components, with an iOS simulator runtime and the **iPhone 17 Pro** simulator
  (`npm run ios:dev` names it; `xcrun simctl list devices available` shows what you have)
- The Rust iOS targets: `rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios`
- CocoaPods and XcodeGen from Homebrew: `brew install cocoapods xcodegen`

**Run it:**

```bash
npm install
npm run ios:dev          # Vite on port 1430, Xcode build, install and launch on the iPhone 17 Pro
```

`src-tauri/tauri.mobile-dev.conf.json` gives the loop its own Vite port (1430), so it runs beside
`npm run tauri dev` (1420). The first run compiles every dependency for the simulator and is slow;
later runs are incremental. Frontend edits reach the simulator through Vite's hot reload; a Rust,
Swift or capability change needs the loop restarted. A full reload of the webview (an edit Vite
cannot hot-swap) locks the app: the shell takes an already unlocked backend at start for a webview
iOS restored, and locks it. Stop it with Ctrl-C (or
`pkill -f "tauri ios dev"` and `pkill -f "vite --port 1430"` if it runs in the background). Another
device: `npm run tauri -- ios dev "<device name>" --config src-tauri/tauri.mobile-dev.conf.json`.

A fresh simulator has no profile, so the first launch shows the first-run wizard (still the desktop
wizard in Phase 1). The phone app's data lives in its app container, apart from the desktop's:
`xcrun simctl uninstall <UDID> com.moonyfinance.mobile` removes the app and its data and starts the
next run from the wizard again. The app installs with the identifier `com.moonyfinance.mobile`.

**Several simulators.** With more than one simulator booted, never use `booted` in `simctl`: it
picks one for you. Take the UDID from `xcrun simctl list devices booted` and pass it, e.g.
`xcrun simctl io <UDID> screenshot shot.png`.

**Face ID.** Biometric unlock is offered once, after the first password unlock ("Unlock Moony
with your face?"). Enrol Face ID in the simulator, then answer its prompts with these commands (or
Features → Face ID in the Simulator menu):

```bash
# enrol (needed once per simulator)
xcrun simctl spawn <UDID> notifyutil -s com.apple.BiometricKit.enrollmentChanged 1
xcrun simctl spawn <UDID> notifyutil -p com.apple.BiometricKit.enrollmentChanged
# answer an open prompt: recognised / not recognised
xcrun simctl spawn <UDID> notifyutil -p com.apple.BiometricKit_Sim.pearl.match
xcrun simctl spawn <UDID> notifyutil -p com.apple.BiometricKit_Sim.pearl.nomatch
# remove the enrolment (the next Face ID attempt reports a changed enrolment)
xcrun simctl spawn <UDID> notifyutil -s com.apple.BiometricKit.enrollmentChanged 0
xcrun simctl spawn <UDID> notifyutil -p com.apple.BiometricKit.enrollmentChanged
```

The simulator lets a prompt be retried without limit and its keychain ignores the biometric access
control, so lockout and the OS-level invalidation after a real enrolment change can only be checked
on a device.

**Compile check.** After touching `cfg(mobile)` code, the plugin or the dependencies, run
`cd src-tauri && cargo check --target aarch64-apple-ios-sim --lib` next to the usual gates. `libc`
0.2.190 broke this build and 0.2.191 builds again (see "Mobile shell" in
`docs/architecture/overview.md`); a dependency bump must keep the check green. CI runs the same
check on macOS (`rust-ios-check`).

**Layout work without a simulator.** `VITE_MOONY_SHELL=mobile npm run tauri dev` renders the phone
shell in the desktop window and, through the [browser dev bridge](#browser-dev-bridge-optional), in a
browser tab at phone width. The phone-only commands (biometrics, the keychain, the privacy screen)
do not exist there, so the lock flow cannot be tried that way.

**Android: not yet set up (Phase 7).** The Kotlin half of the keychain plugin is written but has
never been built or run; `npm run android:dev` exists and has not been tried.

### Project structure

```
Moony/
├── src/                    # React frontend (TypeScript)
│   ├── components/         # UI components
│   ├── hooks/              # Custom React hooks
│   ├── i18n/               # Internationalization
│   ├── lib/                # Utilities and API client
│   ├── mobile/             # Phone shell (iOS; see "Mobile (iOS simulator)")
│   ├── pages/              # Page components
│   └── utils/              # Helper functions
├── src-tauri/              # Rust backend
│   ├── src/
│   │   ├── commands/       # Tauri command handlers
│   │   ├── db/             # Database migrations
│   │   ├── models/         # Data models
│   │   └── services/       # Business logic
│   ├── plugins/            # In-repo Tauri plugins (moony-keychain: phone keychain, privacy screen)
│   ├── resources/          # Bank CSV presets and categorization rule packs
│   ├── tests/fixtures/     # Sample bank statements used by the preset tests
│   └── tauri.conf.json     # Tauri configuration
├── shared/                 # Shared types and calculations
├── docs/                   # Standards, architecture, ADRs, playbooks, specs, plans
├── scripts/                # Maintenance scripts (third-party license inventory, screenshots)
└── public/                 # Static assets
```

### Adding a bank preset

Bank CSV formats are data, not code: one JSON file per bank in
[`src-tauri/resources/csv-presets/`](./src-tauri/resources/csv-presets/). The import
detects a preset from the file's header row, so a user with that bank's export
needs no manual column mapping.

1. Export a statement from the bank (a few rows, personal data replaced by fake
   values) and save it as `src-tauri/tests/fixtures/csv/<id>.csv`.
   Encoding and line endings must be what the bank really produces.
2. Add `src-tauri/resources/csv-presets/<id>.json` (`<id>` is kebab-case):

   ```json
   {
     "schemaVersion": 1,
     "id": "revolut",
     "bankName": "Revolut",
     "country": "GB",
     "institutionId": "inst_revolut",
     "matchHeaders": ["Completed Date", "Started Date", "State", "Amount"],
     "delimiter": ",",
     "encoding": "UTF-8",
     "dateColumn": "Completed Date",
     "dateFormat": "%Y-%m-%d %H:%M:%S",
     "amountColumn": "Amount",
     "descriptionColumns": ["Description"],
     "currencyColumn": "Currency",
     "balanceColumn": "Balance",
     "rowFilter": { "column": "State", "equals": "COMPLETED" },
     "exportHelpUrl": "https://…",
     "sampleFixture": "revolut.csv",
     "mobileExport": {
       "route": "web",
       "format": "CSV",
       "webUrl": "https://…",
       "steps": { "en": ["…", "…", "…"], "cs": ["…", "…", "…"] }
     }
   }
   ```

   - `matchHeaders` are compared after normalization (lowercase, diacritics and
     punctuation ignored, text in brackets dropped), and **all** must be present
     for the preset to match; when two presets match, the one with more
     `matchHeaders` wins. List every header that makes this export unmistakable —
     and make sure the date and amount (or debit/credit) columns are among them.
     A preset whose headers are a subset of another bank's will be shadowed by
     it; the validity test below catches that.
   - Use `debitColumn` + `creditColumn` instead of `amountColumn` for two-column
     statements (amount = credit − debit).
   - `dateFormat` is a [chrono format](https://docs.rs/chrono/latest/chrono/format/strftime/index.html);
     it is applied strictly, one format per file. `encoding` only matters for
     files that are not valid UTF-8.
   - `descriptionColumns` lists every column that helps a person recognize the payment,
     most telling first: messages, notes, the name of a standing order, the merchant,
     symbols and references, the payment type last. Columns a file does not have are
     skipped, so names from older exports can stay in the list.
   - `rowFilter` keeps only rows whose column equals the value (pending rows).
   - `transactionIdColumn` only for a column that is unique per transaction at
     the bank; it feeds duplicate detection.
   - `institutionId` ties the preset to a row of the seeded `institutions` table;
     omit it for banks that are not seeded.
   - `mobileExport` is the guide the phone app's import sheet shows ("how to get a
     statement file from this bank on a phone"). Every bank preset whose export
     path is documented carries one; a generic layout (`uk-debit-credit`) does not,
     and Moneta and KB+ have none until a device check (their menu path is not
     documented). `route` is `app` only when the bank's own phone app exports the file
     (mBank, Wise, Revolut), otherwise `web` (the bank's
     internet banking in the phone's browser) and then `webUrl` — the bank's public
     internet-banking address, `https://` — is required. `format` is what the person
     picks in the bank ("CSV"; Revolut's personal statement offers "Excel (CSV)").
     `steps` has an entry for **every** locale the app
     ships (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`), two to four
     short imperative steps each; keep the bank's own menu labels in the language of
     its screens and translate only the words around them (and inflect the bank's
     name where the language needs it: Czech "bankovnictví České spořitelny"). Write only what the
     bank's help pages document — never that an app "cannot" export, only the path
     that works. `appUrlScheme` (a bare scheme such as `fio`, never `fio://`) is set
     only when the bank documents one; none does today.
3. Register the file in `PRESET_SOURCES` in `src-tauri/src/services/csv_presets.rs`.
4. Run `cd src-tauri && cargo test csv` — `all_presets_are_valid` parses every
   preset, checks it is detected from its own headers (and not shadowed), checks
   its `mobileExport` guide (all ten locales, 2–4 steps, an `https://` `webUrl` for
   a `web` route, a bare `appUrlScheme`), and imports its `sampleFixture` (a
   synthetic file when there is none) with zero errors. Presets without a real fixture are best-effort until someone with that
   bank confirms them.

Column names the generic detector does not know yet (a new language) are added to
`src-tauri/src/services/csv_import/columns.rs`, with a test next to them.

### Adding a statement fixture

Statement files (CAMT.053, MT940, OFX/QFX and QIF) are read by one parser per format, a module
under [`src-tauri/src/services/statement_import/`](./src-tauri/src/services/statement_import/). A
bank whose export a parser reads wrongly, or a variant nobody has tried yet, is covered by a fixture
and a test, never by a special case keyed on the bank's name. Everything after the parser
(preview, duplicates, categories, import, undo) is the CSV import's. The design is in
[`docs/specs/2026-10-15-statement-import-formats-design.md`](./docs/specs/2026-10-15-statement-import-formats-design.md)
and [ADR 0019](./docs/architecture/decisions/0019-statement-files-share-the-import-pipeline.md).

1. Save the file as `src-tauri/tests/fixtures/statements/<format>/<name>.<ext>` (`camt053`,
   `mt940`, `ofx`, `qif`). The data is synthetic: write or edit the file by hand with invented
   names, account numbers and amounts. A real export never enters the repository, not even with
   the names replaced. Keep what makes the variant what it is: the namespace version, the element
   placement, the encoding and the line endings the bank really writes. The `mt940/*.sta`,
   `ofx/*.ofx` and `qif/*.qif` fixtures are marked `-text` in `.gitattributes` so that their CRLF
   line endings and trailing spaces survive a checkout; add the same line for a new format whose
   fixtures depend on either.
2. Add one test per fixture in the parser's test module (`camt.rs`, `mt940.rs`, `ofx.rs`,
   `qif.rs`) that parses the file and asserts the parsed entries: how many there are and, for each
   one that matters, its direction, amount, booking and value date, bank ID, counterparty and
   description. Assert the statement's account, period and balances too. A test that only checks
   that parsing succeeds does not count.
3. When the variant needs a parser change, write the failing test first. The parser must accept
   the new variant and still pass every existing fixture test.
4. Add a service test in `service_tests.rs` only when the fixture exercises a rule of the
   pipeline (a pending entry promoted by its booked successor, a repeated bank ID, an account
   match).
5. A new `:86:` layout needs a fixture and a test, never a bank-specific branch. The MT940
   reader chooses its dialect (subfields `?20`, `/TAG/` pairs, free text) from the shape of the
   text, so a bank whose layout fits none of the three is a new shape to recognize.
6. Run `cd src-tauri && cargo test statement_import`.

### Adding a broker format

Stock exports are read by one adapter per source (XTB, Trading 212, Degiro, Interactive
Brokers and Moony's own table), each a module under
[`src-tauri/src/services/stock_import/adapters/`](./src-tauri/src/services/stock_import/adapters/).
An adapter recognizes a file from its headers and produces the configuration the generic
parser reads it with, so a user with that broker's export needs no manual column mapping.
Everything else (preview, duplicates, holdings checks, import, undo) is shared. The design is
in [`docs/specs/2026-10-04-stock-csv-import-wizard-design.md`](./docs/specs/2026-10-04-stock-csv-import-wizard-design.md).

1. Get an export from the broker (a few trades, deposits and dividends included, personal data
   replaced by fake values) and save it as `src-tauri/tests/fixtures/csv/stocks-<id>.csv`.
   Delimiter, encoding, line endings and number and date formats must be what the broker really
   writes. Never commit real data.
2. Add the module `adapters/<id>.rs` with `detect(headers, sample_rows) -> bool` and
   `config(headers, sample_rows) -> StockImportConfig`, and register it in `adapters/mod.rs`.
   - `detect` looks at the headers (with the broker's language variants), and where the headers
     alone are ambiguous at a few sample values. Detection order matters: specific adapters come
     before generic ones, and an adapter whose headers are a subset of another's is shadowed by it,
     so the guard test below fails for it.
   - `config` addresses columns by their 0-based position in the file's own header row (broker
     files have blank and repeated header cells), and sets the date format (a chrono format,
     applied strictly), the decimal separator, how the direction is read (a type column with a
     value table, or the sign of the quantity), where the currency comes from (a column, one
     fixed currency, or the instrument's listing) and the broker's own transaction id when the
     file has one (it feeds duplicate detection).
   - A quirk the generic configuration cannot express (a quantity and price hidden in a comment,
     symbol suffixes that differ from Yahoo Finance's, rows of other asset classes) becomes a
     field of `StockImportTransforms`. That is a change of the wire contract: follow
     `docs/standards/type-contract.md` (the Rust type in `services/stock_import/types.rs`, the
     mirror in `shared/schema.ts`, `cargo test generate_bindings -- --ignored`) and implement it
     in `parse.rs`.
   - Add the source id as a `SOURCE_<ID>` constant in `types.rs` and to `StockImportSourceId` in
     `shared/schema.ts`.
3. Add the fixture to the guard test `all_stock_adapters_detect_their_fixture`. It checks that
   the file is detected as its own source and as no other, that `parse_file` of the detected
   configuration yields no errors, and the number of trades, their directions and the values of
   the first one. Add parse tests for what is special about the format (thousands separators,
   decimal comma, currency signs, `GBX` prices, dates without separators, blank headers).
4. Header words the generic detector does not know yet (a new language) go to
   `services/stock_import/columns.rs`, with a test next to them.
5. Add the source to the wizard:
   - `SOURCE_IDS`, the `BrokerId` union and `SOURCE_HELP_URLS` in
     `src/components/stocks/import/import-config.ts` (the help link opens the broker's own page
     about exporting a history; the test next to it checks every broker has one);
   - `stocks.importWizard.sources.<id>` in **every** `src/i18n/locales/<lang>/stocks.json` (ten
     languages; `src/i18n/locales.test.ts` fails otherwise): `name`, `guideTitle`, `guide` (where to click, which report, which period,
     which format, in one or two sentences) and an optional `note` for the broker's caveats (a
     file with deposits and dividends in it, a limit on the period). The note is shown again on
     the mapping step.
6. Run `cd src-tauri && cargo test stock_import` and `npm test`.

Row messages (`importWizard.row.*`) are i18n keys, never English prose: a new kind of skipped
row or error needs its key in every locale file and a case in the parser.

## Translations

The app ships in ten languages: English, Czech, German, Spanish, Italian, Norwegian (bokmål),
Polish, Swedish, Japanese and Simplified Chinese. English is the source and Czech is the
maintainer's own copy. **The other eight are machine-translated**, so awkward wording is likely
and corrections are welcome.

To fix a translation, edit the string in `src/i18n/locales/<lang>/<namespace>.json` and open a
pull request. An issue that names the screen, the language and the better wording works too.
Keep the keys and the `{{variables}}` unchanged and follow the terminology in
[`docs/standards/i18n-glossary.md`](./docs/standards/i18n-glossary.md). `npm test` runs
`src/i18n/locales.test.ts`, which checks that every language has the same keys, plural forms
and variables as English. A new string must be added to all ten languages in the same change
([`docs/standards/i18n.md`](./docs/standards/i18n.md)).

## Code style

Follow the standards in [`docs/standards/`](./docs/standards/). Highlights:

- **TypeScript/React** — typed components, TanStack Query for data fetching,
  shadcn/ui components, react-hook-form + zod for forms, all user-facing
  strings translated in all ten languages (`docs/standards/i18n.md`)
- **Rust** — commands in `commands/`, business logic in `services/`, proper
  `Result` error handling, tests per `docs/standards/testing.md`
- **CSS** — Tailwind utilities on the design-system tokens (`docs/design-system/`); a light and a dark theme on one token set (`docs/design-system/README.md` §2)

## Commit message guidelines

We follow the [Conventional Commits](https://www.conventionalcommits.org/)
specification:

```
<type>(<scope>): <description>
```

Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`, `build`, `ci`.

Examples:

```
feat(investments): add dividend tracking feature
fix(crypto): resolve price update race condition
docs(readme): update installation instructions
refactor(auth): simplify password validation logic
```

Keep commits small and focused — one logical change per commit.

## Reporting bugs

Use the **Bug report** form when you open an issue; it asks for the same things:

1. **Moony version** — open the account menu at the bottom of the sidebar and choose
   **About**
2. **Operating system and version** (and Apple Silicon vs. Intel on macOS, the
   distribution on Linux), and whether you installed from a release or built
   from source
3. **Steps to reproduce** — a small sample CSV with fake values helps a lot
4. **Expected behavior** vs **actual behavior**, with the exact error message and
   screenshots if applicable
5. **Logs** — in the About dialog, click **Open logs**, and paste the relevant
   lines from the newest log file (they can contain ticker symbols and file
   paths — read them before posting)

Never paste real financial data; reproduce with made-up values or the
[demo profile](#demo-data). Node.js and Rust versions only matter when you
build from source — then please add them too. For security problems, do **not**
file a public issue; see [`SECURITY.md`](./SECURITY.md).

## Suggesting features

For new features:

1. **Check existing issues** to avoid duplicates
2. **Open a feature request issue** (there is a form) before implementing
3. **Describe the feature** and its use case
4. **Wait for discussion** before starting work

## Questions

If you have questions about contributing, feel free to:

- Open a discussion on [GitHub Discussions](https://github.com/fiiles/Moony/discussions)
- Check existing issues and discussions
- Read [SUPPORT.md](./SUPPORT.md) for where to ask what

---

Thank you for contributing to Moony.
