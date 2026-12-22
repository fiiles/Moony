import { describe, expect, it } from 'vitest';
import {
  INTERNAL_WAITS_SECS,
  SYNC_STALE_DAYS,
  TRANSIENT_PROBLEMS,
  WAITING_PROBLEMS,
} from './sync-state';

// The backend raises the `sync_stalled` milestone where the sync screen asks the person for
// something (ADR 0043): by the same 7-day rule and the same set of "server out of reach" problems,
// the same list of problems that only wait, and the same day an internal error is waited out. So
// all four must stay the Rust values (`sync-state.test.ts` holds the lists to what the screen
// shows). This test reads the Rust source and fails the moment they part (the pattern of
// src/mobile/lib/upkeep-backend-pin.test.ts; fs is imported through a variable specifier because
// the frontend tsconfig has no Node typings).
type Fs = { readFileSync(url: URL, encoding: 'utf8'): string };
const fsSpecifier = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as Fs;

const UPKEEP_RS = new URL('../../src-tauri/src/services/milestones/upkeep.rs', import.meta.url);

describe('sync-state constants', () => {
  const source = readFileSync(UPKEEP_RS, 'utf8');

  it('SYNC_STALE_DAYS is the backend threshold', () => {
    const match = /const SYNC_STALE_DAYS: i64 = (\d+);/.exec(source);
    expect(match, 'the Rust constant').not.toBeNull();
    expect(SYNC_STALE_DAYS).toBe(Number(match?.[1]));
  });

  /** The problems of a Rust `const NAME: [SyncProblem; n] = [...]`, in the wire spelling. */
  const rustList = (name: string): string[] | null => {
    const block = new RegExp(`const ${name}: \\[SyncProblem; \\d+\\] = \\[([^\\]]*)\\]`).exec(
      source
    );
    if (!block) return null;
    return [...block[1].matchAll(/SyncProblem::(\w+)/g)].map(
      (m) => m[1].charAt(0).toLowerCase() + m[1].slice(1)
    );
  };

  it('TRANSIENT_PROBLEMS are the backend list, in order', () => {
    expect(rustList('TRANSIENT_PROBLEMS')).toEqual([...TRANSIENT_PROBLEMS]);
  });

  it('WAITING_PROBLEMS are the backend list, in order', () => {
    expect(rustList('WAITING_PROBLEMS')).toEqual([...WAITING_PROBLEMS]);
  });

  it('INTERNAL_WAITS_SECS is the backend wait', () => {
    const match = /const INTERNAL_WAITS_SECS: i64 = ([\d_]+);/.exec(source);
    expect(match, 'the Rust constant').not.toBeNull();
    expect(INTERNAL_WAITS_SECS).toBe(Number(match?.[1].replaceAll('_', '')));
  });

  it('the backend asks about a key change only once the waiting panel shows', () => {
    // The one arm of `needs_person` that reads the panel; if it goes, the reminder would ask
    // (or stay quiet) apart from the screen
    expect(source).toMatch(
      /P::KeyRotated \| P::KeyChangeWaiting => sync\.waiting_for_remover\.is_some\(\)/
    );
  });
});
