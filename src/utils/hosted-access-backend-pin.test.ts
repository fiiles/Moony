import { describe, expect, it } from 'vitest';
import { KEEP_DAYS, MAX_VOUCHER_CHARS, accessEnded, voucherProblem } from './hosted-access';

// The rules hosted-access.ts mirrors from Rust must stay the Rust ones. This test reads the Rust
// source and fails the moment they part (the pattern of sync-state-backend-pin.test.ts; fs is
// imported through a variable specifier because the frontend tsconfig has no Node typings).
type Fs = { readFileSync(url: URL, encoding: 'utf8'): string };
const fsSpecifier = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as Fs;

const read = (path: string) =>
  readFileSync(new URL(`../../src-tauri/src/${path}`, import.meta.url), 'utf8');

const STATUS_RS = read('services/sync/engine/status.rs');
const SYNC_RS = read('models/sync.rs');
const NOTICE_RS = read('services/sync/access_notice.rs');

describe('hosted-access constants', () => {
  it('KEEP_DAYS is the days the server keeps the copy after the end', () => {
    const match = /pub const DELETE_AFTER_LAPSE: i64 = (\d+) \* 86_400;/.exec(STATUS_RS);
    expect(match, 'the Rust constant').not.toBeNull();
    expect(KEEP_DAYS).toBe(Number(match?.[1]));
  });

  it('MAX_VOUCHER_CHARS is the backend limit', () => {
    const match = /pub const MAX_VOUCHER_CHARS: usize = (\d+);/.exec(SYNC_RS);
    expect(match, 'the Rust constant').not.toBeNull();
    expect(MAX_VOUCHER_CHARS).toBe(Number(match?.[1]));
  });

  it('a voucher holds only what the backend allows', () => {
    expect(SYNC_RS).toContain("c.is_ascii_alphanumeric() || c == '-' || c == ' '");
    expect(voucherProblem('ab-12 cd')).toBeNull();
    expect(voucherProblem('ab_12')).not.toBeNull();
    expect(voucherProblem('ab\u00e9')).not.toBeNull();
  });
});

describe('accessEnded', () => {
  it('has the Rust shape: not an own server, lapsed, or a real end that is past', () => {
    expect(NOTICE_RS).toMatch(/!status\.own_server\s*&&/);
    expect(NOTICE_RS).toContain('status.problem == Some(SyncProblem::Lapsed)');
    expect(NOTICE_RS).toContain('is_real_end(until) && until <= now');
    const realEnd = /pub\(crate\) fn is_real_end\(at: i64\) -> bool \{\s*at > 0 &&/.exec(STATUS_RS);
    expect(realEnd, 'an end of 0 or less is no end').not.toBeNull();
  });

  it('agrees on the edges of that shape', () => {
    const base = { problem: null, ownServer: false } as const;
    expect(accessEnded({ ...base, paidUntil: 0 }, 100)).toBe(false);
    expect(accessEnded({ ...base, paidUntil: -5 }, 100)).toBe(false);
    expect(accessEnded({ ...base, paidUntil: 100 }, 100)).toBe(true);
    expect(accessEnded({ ...base, paidUntil: 101 }, 100)).toBe(false);
  });
});
