# AGENTS.md

Guidance for AI coding agents working in this repository (Claude Code reads it through
`CLAUDE.md`; other agents read it directly). It is a thin router: the ten rules below are
non-negotiable; everything else lives under `docs/` (see the map below).

## Project overview

Moony is a privacy-focused personal finance app for the desktop (macOS, Windows, Linux) and the
phone (iPhone released, Android in development), built with Tauri 2 (Rust backend) and React 19
(TypeScript frontend; the phone has its own shell in `src/mobile/`). All data is stored locally
in AES-256 encrypted SQLite databases (SQLCipher). Optional sync between a user's own devices
goes through a sync server the user runs and carries only data encrypted on the devices. No
telemetry.

This repository is public. The sync server is a separate public repository, `fiiles/moony-sync`;
its `DESIGN.md` is authoritative for the sync API, and the app is built against it, so a change
to what the app sends or expects is made there too, never on one side only. The Moony cloud
service is private: the app takes plan names and prices from the service at run time, and no
price, payment-provider detail or internal note about it is written into this repository.

## Commands

```bash
# Development
npm run tauri dev          # Start the full Tauri app (Rust + React with HMR)
npm run dev                # Frontend only (Vite dev server, no Tauri)

# Build
npm run tauri build        # Production build (Rust + React, creates installers)
npm run build              # Frontend only

# Code quality (run before committing)
npm run lint               # ESLint check
npm run lint:fix           # ESLint auto-fix
npm run format             # Prettier format
npm run format:check       # Prettier validation
npm run typecheck          # TypeScript type check (no emit)
npm test                   # TypeScript tests (Vitest)
npm run test:watch         # Watch mode
npm run test:coverage      # Coverage report

# Rust backend
cd src-tauri && cargo check        # Check Rust compilation
cd src-tauri && cargo clippy       # Rust linting
cd src-tauri && cargo test         # Rust tests
```

## The ten rules (non-negotiable)

1. Never call `invoke()` outside `src/lib/tauri-api.ts` → `docs/standards/typescript-frontend.md`
2. `shared/schema.ts` is the wire contract — follow the 7-step procedure whenever you touch it → `docs/standards/type-contract.md`
3. New Rust types: per-field `#[serde(rename = "camelCase")]`, register in `bindings.rs`, regenerate `generated-types.ts` → `docs/standards/type-contract.md`
4. Thin commands: business logic goes in `src-tauri/src/services/`, taking `&Connection`; use `AppError`, never `Result<_, String>` → `docs/standards/rust-backend.md`
5. `Insert*` structs get `validate()`; commands call it before DB work; no `.unwrap()` outside tests → `docs/standards/rust-backend.md`
6. Migrations are append-only in `migrations.rs`: next number + Vec entry; never edit the baseline or an applied migration → `docs/playbooks/add-db-migration.md`
7. Mutations invalidate domain keys + `["portfolio-metrics"]` + `["cashflow-report"]`, then `recordSnapshot()` + invalidate `["portfolio-history"]` (reference: `use-bank-account-mutations.ts`) → `docs/standards/typescript-frontend.md`
8. Every user-facing string lands in EVERY locale (`en`, `cs`, `de`, `es`, `it`, `nb`, `pl`, `sv`, `ja`, `zh`) — `src/i18n/locales.test.ts` fails otherwise → `docs/standards/i18n.md`
9. Check `docs/DEPRECATED.md` before copying any pattern; never resurrect removed code from history → `docs/DEPRECATED.md`
10. Money is TEXT, timestamps are unix epoch INTEGER, PKs are TEXT UUIDs; native values are authoritative, reports and aggregates declare their currency, and rates are stored against EUR and converted only through `services/fx.rs` (never 1:1, never an implicit CZK) → `docs/architecture/decisions/0012-explicit-currencies-and-eur-rate-reference.md`

## Where the docs live

| Path | Contents |
|---|---|
| `docs/architecture/overview.md` | System map, data flow, canonical examples to copy |
| `docs/architecture/database.md` | Schema and migrations |
| `docs/architecture/decisions/` | ADRs (index in `README.md`) |
| `docs/standards/` | Per-layer rules: rust-backend, typescript-frontend, type-contract, testing, i18n, workflow |
| `docs/playbooks/` | Step-by-step checklists: command, migration, domain, page, release, iPhone and Android store builds |
| `docs/DEPRECATED.md` | **Check before copying any pattern** |
| `docs/design-system/` | UI design reference: tokens, component contract, style guide |
| `docs/specs/` | Frozen snapshots of past designs — never current truth |
| `docs/plans/` | Plans of work not yet merged; deleted once the work is merged |
| `CHANGELOG.md` | What users get: *Unreleased* is merged work no release has yet; its "Built, switched off" part is in the code and off in release builds |

## Workflow

- Tiered process per `docs/standards/workflow.md`: feature → spec + plan; small fix → TDD + verify.
- Specs go in `docs/specs/`, plans in `docs/plans/`; a plan is deleted from `main` once its work is merged.
- Gates: fast pre-commit / heavy pre-push / authoritative CI.
- A user-visible change gets its *Unreleased* entry in `CHANGELOG.md` in the same branch, and the
  public descriptions (README, `ROADMAP.md`, the overview above, `bundle.longDescription`,
  `docs/mcp.md`) change with the code that makes them untrue. `src/public-docs.test.ts` checks the
  claims a machine can compare; the release playbook's pre-flight covers the rest.
- A feature behind a flag that is off in release builds is listed under "Built, switched off" in
  the changelog and under "In development" in the roadmap until the release that switches it on.
- A git worktree whose branch is merged into `main` is removed right away, builds included,
  to save disk space → `docs/standards/workflow.md` section 6.

## Testing policy

Full policy including the thin-command amendment: `docs/standards/testing.md`.

### What to test vs. skip

| Test | Skip |
|---|---|
| Pure utility functions (`src/utils/`, `shared/`) | Tauri command handlers in `src-tauri/src/commands/` |
| Rust service business logic in `src-tauri/src/services/` | React components and hooks (out of scope) |
| | `shared/generated-types.ts` and `shared/schema.ts` (types only) |
| | `src/lib/tauri-api.ts` (thin invoke wrappers) |

### Rust test DB pattern

Each Rust service test module uses `Connection::open_in_memory()` with a hand-written minimal
schema — only the tables needed by that service. Follow the pattern in `services/budgeting.rs`:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch(r#"
            CREATE TABLE ... ;
        "#).expect("schema");
        conn
    }

    #[test]
    fn test_something() {
        let conn = setup_test_db();
        // ...
    }
}
```

Do NOT use the `Database` struct in tests — it requires SQLCipher key setup. Use a raw
`rusqlite::Connection` directly.

## Type regeneration

```bash
cd src-tauri && cargo test generate_bindings -- --ignored
```

Regenerates `shared/generated-types.ts` from the Rust types registered in `bindings.rs`. It is a
drift detector only — `shared/schema.ts` stays the canonical wire contract (ADR 0002). CI fails
if the checked-in file is out of sync.

## Key path aliases

- `@` → `src/`
- `@shared` → `shared/`

## Environment variables

Moony needs none (see `.env.example`). The `npm run tauri` script still uses dotenv to load a
`.env` before running the Tauri CLI.
