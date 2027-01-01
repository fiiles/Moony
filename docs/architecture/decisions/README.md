# Architecture Decision Records

One ADR records one decision: the context that forced it, what was decided,
and what it costs. ADRs are dated point-in-time records — facts in them
(file names, counts) are true as of the ADR's date and are not kept fresh.

## Index

| # | Title | Date | Status |
|---|-------|------|--------|
| [0001](0001-czk-base-currency-and-money-as-text.md) | CZK base currency and money as TEXT | 2026-07-07 | Partially superseded by 0011 and 0012 (decimal TEXT storage remains) |
| [0002](0002-schema-ts-is-the-wire-contract.md) | schema.ts is the wire contract | 2026-07-07 | Accepted |
| [0003](0003-tiered-ai-workflow.md) | Tiered AI workflow | 2026-07-07 | Accepted |
| [0004](0004-local-api-token-gated-writes.md) | Local API token-gated writes | 2026-07-07 | Superseded by 0006 |
| [0005](0005-yahoo-finance-for-prices.md) | Yahoo Finance for stock prices | 2026-07-07 | Accepted; CoinGecko sentence superseded by 0020 |
| [0006](0006-embedded-mcp-server.md) | Embedded MCP server over Streamable HTTP | 2026-08-12 | Accepted |
| [0007](0007-one-write-path-ui-and-mcp.md) | One write path for UI and MCP | 2026-08-12 | Accepted; renderer refresh superseded by 0014; coingeckoId requirement superseded by 0020 |
| [0008](0008-utc-calendar-days.md) | Calendar days are UTC-midnight epochs; periods bounded in UTC | 2026-10-02 | Accepted |
| [0009](0009-key-derivation-parameters.md) | Versioned scrypt parameters for the password key file | 2026-10-02 | Accepted; re-wrap follow-up taken up by 0018 |
| [0010](0010-new-identifier-and-single-schema-baseline.md) | New app identifier and a single schema baseline | 2026-10-04 | Accepted; identifier rule amended by 0015 |
| [0011](0011-native-money-and-report-currencies.md) | Native money and explicit report currencies | 2026-10-08 | Accepted; CZK cache clause superseded by 0012 |
| [0012](0012-explicit-currencies-and-eur-rate-reference.md) | Explicit currencies and the EUR rate reference | 2026-10-09 | Accepted |
| [0013](0013-tag-groups-partition-the-portfolio.md) | Tag groups partition the portfolio | 2026-10-11 | Accepted |
| [0014](0014-durable-mcp-bookkeeping.md) | Durable MCP bookkeeping | 2026-10-12 | Accepted |
| [0015](0015-identifier-not-bound-to-a-person.md) | App identifier not bound to a person | 2026-10-13 | Accepted; amends the identifier rule of 0010 |
| [0016](0016-history-from-dated-facts.md) | History days derive from dated facts; manual values hold | 2026-10-13 | Accepted |
| [0017](0017-encrypted-attachments-store.md) | Attachments live in a second SQLCipher database | 2026-10-15 | Accepted |
| [0018](0018-rewrap-key-file-after-unlock.md) | Re-wrap the password key file at the current cost after unlock | 2026-10-15 | Accepted; amends 0009 |
| [0019](0019-statement-files-share-the-import-pipeline.md) | Statement files share the bank import pipeline | 2026-10-15 | Accepted |
| [0020](0020-yahoo-finance-for-crypto-prices.md) | Yahoo Finance for crypto prices; CoinGecko removed | 2026-10-25 | Accepted; supersedes the CoinGecko sentence of 0005 |
| [0021](0021-desktop-biometric-key-storage.md) | Desktop biometric unlock: a device-bound copy of the master key | 2026-10-28 | Accepted; reverses ruling R22 on macOS and Windows |
| [0022](0022-stock-dividends-in-their-own-table.md) | Stock dividends: Yahoo events and manual payouts in their own tables | 2026-10-30 | Accepted |
| [0023](0023-stock-performance-follows-gips.md) | Stock performance follows GIPS: daily time-weighted return and IRR | 2026-11-05 | Accepted |
| [0024](0024-device-sync-capture-clocks-merge.md) | Device sync: trigger capture, hybrid clocks and a per-column merge | 2026-11-07 | Accepted; amended by 0027 |
| [0025](0025-device-sync-relay-client.md) | Device sync: the relay client, the device binding and the Recovery Kit | 2026-11-09 | Accepted; builds on 0024; amended by 0027, 0029 and 0032 (Kit v2) |
| [0026](0026-device-sync-pairing.md) | Device sync: pairing a second device, joining it and the phone | 2026-11-10 | Accepted; builds on 0024 and 0025; amended by 0027 (protocol 2), 0032 (typed codes, Kit v2), 0034 (protocol 4) and 0044 (a phone shows a code) |
| [0027](0027-device-sync-audit-fixes.md) | Device sync: what the security audit found and what was done about it | 2026-11-12 | Accepted; amends 0024, 0025 and 0026; amended by 0029, 0030, 0032 (H1: removal), 0034 and 0043 (the skip of a held change) |
| [0028](0028-asset-logos.md) | Asset logos: only from a party that already knows the ticker, or bundled | 2026-11-14 | Accepted; the Yahoo-only rule is superseded by 0031 |
| [0029](0029-self-hosted-sync-server-in-the-app.md) | Device sync: own sync servers in the app | 2026-11-14 | Accepted; amends 0025 and 0027; amended by 0034 (plain http and the Kit) |
| [0030](0030-device-sync-documents-and-photos.md) | Device sync: documents and photos | 2026-11-15 | Accepted; builds on 0017 and 0024; replaces the replace carry of 0027 (H3) |
| [0031](0031-financial-modeling-prep-logo-fallback.md) | Asset logos: Financial Modeling Prep when Yahoo has none | 2026-11-15 | Accepted; supersedes the Yahoo-only rule of 0028 |
| [0032](0032-device-sync-device-removal-and-the-recovery-kit.md) | Device sync: removing a device, and the Recovery Kit as a paper device | 2026-11-17 | Accepted; builds on 0024–0027, 0029 and 0030; amends 0025, 0026 and 0027; amended by 0034 |
| [0033](0033-finished-days-settle-to-closing-prices.md) | Finished days settle to closing prices | 2026-11-17 | Accepted; adds a rule to 0016, narrows a known cost of 0024 |
| [0034](0034-device-sync-second-audit-fixes.md) | Device sync: the second security audit's fixes | 2026-11-20 | Accepted; amends 0026, 0027, 0029 and 0032; amended by 0042 (open item 1) |
| [0035](0035-device-sync-released-for-own-servers.md) | Device sync released, own servers only | 2026-11-22 | Accepted; turns on the flag of 0025, setup path of 0029 |
| [0036](0036-stock-report-fifo-lots.md) | Stock transactions report: oldest-first lots derived on read | 2026-11-23 | Accepted; beside `cost_basis.rs`, conversion by 0012 |
| [0037](0037-demo-profile-in-its-own-folder.md) | Demo profile: its own folder, a fixed key and gates in Rust | 2026-11-23 | Accepted |
| [0038](0038-balance-history-from-statement-balances.md) | Balance history from a statement's own balances | 2026-12-06 | Accepted; adds a write path and a precedence rule to 0016 |
| [0039](0039-storage-overview-usage-on-demand.md) | Storage overview: the server's usage on demand, notices once per device | 2026-12-10 | Accepted; builds on 0030 |
| [0040](0040-hosted-sync-part-1.md) | Moony cloud, part 1: hosted accounts before payments | 2026-12-11 | Accepted; builds on 0029, 0039 |
| [0041](0041-hosted-sync-part-2-payments.md) | Moony cloud, part 2: plans and payments in the desktop app | 2026-12-12 | Accepted; builds on 0040, 0039 |
| [0042](0042-device-sync-finishing-an-unfinished-key-change.md) | Device sync: finishing a key change its maker never finished | 2026-12-21 | Accepted; amends 0034 (its open item 1; head record version 3; the first look; R2-H1 holds for a day against a dishonest server, accepted for own servers); builds on 0032 |
| [0043](0043-device-sync-what-a-person-meets.md) | Device sync: what a person meets | 2026-12-21 | Accepted; amends 0027 (a held change is skipped by the device itself); builds on 0032 and 0042 |
| [0044](0044-device-sync-a-phone-shows-a-pairing-code.md) | Device sync: a phone can show a pairing code | 2027-01-01 | Accepted; amends 0026 |

## Rules

- **ADRs are immutable.** An accepted ADR is never rewritten to say something
  different. To change a decision, write a **new ADR** with the next number
  that links back to the one it supersedes. The only edit ever made to an old
  ADR is flipping its `## Status` to `Superseded by [NNNN](NNNN-....md)`.
- Numbering is sequential and zero-padded; the next free number is `0044`.
- Filename: `NNNN-short-kebab-title.md`. Add every new ADR to the index table
  above.
- Keep each ADR to one page or less.

## Template

````markdown
# NNNN. Title

Date: YYYY-MM-DD

## Status

Accepted

## Context

The situation that forced a decision: facts, constraints, and the
alternatives that were on the table.

## Decision

What was decided, stated actively ("We use X", "Writes are Y").

## Consequences

What becomes easier, what becomes harder, what must now always be done,
and which risks are knowingly accepted.
````
