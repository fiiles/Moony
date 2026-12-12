import { describe, expect, it } from 'vitest';
import type { SyncHostedAccess, SyncStatus } from '@shared/schema';
import {
  ACCESS_NOTICE_IDS,
  ENDS_SOON_DAYS,
  KEEP_DAYS,
  accessEnded,
  accessLine,
  accessLineBesideNotice,
  accessNotice,
  accessNoticeKey,
  deletionAt,
  keptAccountPending,
  planKey,
  planLabel,
  runs,
  utcDay,
  voucherProblem,
} from './hosted-access';
import { STORAGE_NOTICE_IDS } from './storage-overview';

const D = 86_400;
const now = 20_000 * D;

const access = (a: Partial<SyncHostedAccess> = {}): SyncHostedAccess => ({
  connected: true,
  source: 'gift',
  plan: 'basic',
  planId: 'basic',
  state: 'active',
  endsAt: null,
  deletesAt: null,
  interval: null,
  renewsAt: null,
  retryUntil: null,
  quotaBytes: 1_073_741_824,
  ...a,
});

type Shown = Pick<
  SyncStatus,
  'phase' | 'problem' | 'ownServer' | 'paidUntil' | 'deletesAt' | 'lastSuccessAt'
>;
const status = (s: Partial<Shown> = {}): Shown => ({
  phase: 'idle',
  problem: null,
  ownServer: false,
  paidUntil: null,
  deletesAt: null,
  lastSuccessAt: null,
  ...s,
});

describe('planKey', () => {
  it('names the two plans the app knows and no other', () => {
    expect(planKey('basic')).toBe('access.plan.basic');
    expect(planKey('plus')).toBe('access.plan.plus');
    expect(planKey('other')).toBeNull();
    expect(planKey(null)).toBeNull();
  });
});

describe('planLabel', () => {
  it('is a key for a known plan and the raw id as text for an unknown one', () => {
    expect(planLabel({ plan: 'basic', planId: 'basic' })).toEqual({ key: 'access.plan.basic' });
    expect(planLabel({ plan: 'plus', planId: 'plus' })).toEqual({ key: 'access.plan.plus' });
    expect(planLabel({ plan: 'other', planId: 'team-5' })).toEqual({ text: 'team-5' });
    expect(planLabel({ plan: 'other', planId: null })).toBeNull();
    expect(planLabel({ plan: null, planId: null })).toBeNull();
  });
});

describe('utcDay of a value that is no date', () => {
  it('is null, never NaN-NaN-NaN', () => {
    expect(utcDay(Number.NaN)).toBeNull();
    expect(utcDay(Number.POSITIVE_INFINITY)).toBeNull();
    expect(utcDay(1e20)).toBeNull();
  });
});

describe('utcDay', () => {
  it('is the UTC calendar day of the instant, whatever the machine time zone', () => {
    const lastSecond = Date.UTC(2027, 2, 31, 23, 59, 59) / 1000;
    expect(utcDay(lastSecond)).toEqual({ year: 2027, month: 3, day: 31, iso: '2027-03-31' });
    expect(utcDay(lastSecond + 1)).toEqual({ year: 2027, month: 4, day: 1, iso: '2027-04-01' });
    expect(utcDay(Date.UTC(2027, 0, 1, 0, 0, 0) / 1000)?.iso).toBe('2027-01-01');
  });
});

describe('accessLine of a state it does not know', () => {
  it('is empty, not an error', () => {
    const unknown = access({ state: 'future' as unknown as SyncHostedAccess['state'] });
    expect(accessLine(unknown)).toEqual([]);
  });
});

describe('accessLine', () => {
  it('says until when a gift runs, or that it has no end', () => {
    expect(accessLine(access({ endsAt: now + 30 * D }))).toEqual([
      { key: 'access.givenUntil', at: now + 30 * D },
    ]);
    expect(accessLine(access({ source: 'paid', endsAt: now + 30 * D }))).toEqual([
      { key: 'access.paidUntil', at: now + 30 * D },
    ]);
    expect(accessLine(access())).toEqual([{ key: 'access.noEnd' }]);
  });

  it('says when access ended and when the server deletes the copy', () => {
    expect(
      accessLine(access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D }))
    ).toEqual([
      { key: 'access.endedOn', at: now - D },
      { key: 'access.deletesOn', at: now + 89 * D },
    ]);
  });

  it('says there is no access yet', () => {
    expect(accessLine(access({ source: 'none', plan: null, state: 'none' }))).toEqual([
      { key: 'access.none' },
    ]);
  });
});

describe('runs', () => {
  it('is true for the four running states only', () => {
    expect(['trialing', 'active', 'pastDue', 'canceling'].every((s) => runs(s as never))).toBe(
      true
    );
    expect(runs('none')).toBe(false);
    expect(runs('ended')).toBe(false);
  });

  it('reads every running state like a running access until each has its own line', () => {
    for (const state of ['trialing', 'pastDue', 'canceling'] as const) {
      expect(accessLine(access({ state, endsAt: now + D }))).toEqual([
        { key: 'access.givenUntil', at: now + D },
      ]);
    }
  });
});

describe('deletionAt', () => {
  it("is the server's date, else the end plus the days the copy is kept", () => {
    expect(deletionAt({ endsAt: now, deletesAt: now + 5 })).toBe(now + 5);
    expect(deletionAt({ endsAt: now, deletesAt: null })).toBe(now + KEEP_DAYS * D);
    expect(deletionAt({ endsAt: null, deletesAt: null })).toBeNull();
  });
});

describe('accessEnded', () => {
  it('is a write that met 402, or a vault end that is past, on Moony cloud only', () => {
    expect(accessEnded(status({ problem: 'lapsed' }), now)).toBe(true);
    // A device with nothing to send only reads: the vault's end tells it
    expect(accessEnded(status({ paidUntil: now - 1 }), now)).toBe(true);
    expect(accessEnded(status({ paidUntil: now + 1 }), now)).toBe(false);
    expect(accessEnded(status(), now)).toBe(false);
    expect(accessEnded(status({ ownServer: true, problem: 'lapsed' }), now)).toBe(false);
  });
});

describe('the deletion date has one rule', () => {
  it('the access line and the ended notice give the same day when only the end is known', () => {
    const ended = access({ state: 'ended', endsAt: now - D, deletesAt: null });
    const fromLine = accessLine(ended).find((p) => p.key === 'access.deletesOn');
    const notice = accessNotice(status({ phase: 'paused', problem: 'lapsed' }), ended, now);
    expect(fromLine).toEqual({ key: 'access.deletesOn', at: now - D + KEEP_DAYS * D });
    expect(notice).toEqual({ kind: 'ended', deletesAt: now - D + KEEP_DAYS * D });
  });
});

describe('accessNotice', () => {
  it('says nothing for an own server or with sync off', () => {
    const ended = access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D });
    expect(accessNotice(status({ ownServer: true, problem: 'lapsed' }), ended, now)).toBeNull();
    expect(accessNotice(status({ phase: 'off' }), ended, now)).toBeNull();
    expect(accessNotice(undefined, ended, now)).toBeNull();
  });

  it('puts a deleted copy first, then an ended access, then an end that comes soon', () => {
    expect(accessNotice(status({ phase: 'paused', problem: 'vaultGone' }), access(), now)).toEqual({
      kind: 'deleted',
    });
    expect(
      accessNotice(
        status({ phase: 'paused', problem: 'lapsed', deletesAt: now + 80 * D }),
        access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D }),
        now
      )
    ).toEqual({ kind: 'ended', deletesAt: now + 89 * D });
    // Without the on-demand answer the status's own date stands in
    expect(
      accessNotice(
        status({ phase: 'paused', problem: 'lapsed', deletesAt: now + 80 * D }),
        null,
        now
      )
    ).toEqual({ kind: 'ended', deletesAt: now + 80 * D });
    // A device that only reads: the vault's end, or the server's answer, says it ended
    expect(accessNotice(status({ paidUntil: now - D }), null, now)).toEqual({
      kind: 'ended',
      deletesAt: now - D + KEEP_DAYS * D,
    });
    expect(
      accessNotice(
        status(),
        access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D }),
        now
      )
    ).toEqual({ kind: 'ended', deletesAt: now + 89 * D });
    const soon = now + ENDS_SOON_DAYS * D;
    expect(accessNotice(status(), access({ endsAt: soon }), now)).toEqual({
      kind: 'endsSoon',
      endsAt: soon,
      deletesAt: soon + KEEP_DAYS * D,
    });
    expect(accessNotice(status(), access({ endsAt: soon + 1 }), now)).toBeNull();
    expect(accessNotice(status(), access(), now)).toBeNull();
  });
});

describe('accessNoticeKey', () => {
  it('changes exactly when the access edge could move', () => {
    expect(accessNoticeKey(undefined, now)).toBeNull();
    expect(accessNoticeKey(status({ phase: 'off' }), now)).toBe('off');
    expect(accessNoticeKey(status({ ownServer: true, problem: 'lapsed' }), now)).toBe('off');
    expect(accessNoticeKey(status({ phase: 'paused', problem: 'lapsed' }), now)).toBe('ended');
    expect(accessNoticeKey(status({ paidUntil: now - 1 }), now)).toBe('ended');
    expect(accessNoticeKey(status(), now)).toBe('running:never');
  });

  it('stays the same while ended, and moves when a round succeeds after a restart', () => {
    const ended = status({ phase: 'paused', problem: 'lapsed', lastSuccessAt: now - D });
    expect(accessNoticeKey(ended, now)).toBe(accessNoticeKey(ended, now + 60));
    expect(accessNoticeKey({ ...ended, lastSuccessAt: now }, now)).toBe('ended');
    const before = accessNoticeKey(status({ lastSuccessAt: null }), now);
    const after = accessNoticeKey(status({ lastSuccessAt: now - 5 }), now);
    const later = accessNoticeKey(status({ lastSuccessAt: now - 1 }), now);
    expect(new Set([before, after, later]).size).toBe(3);
    expect(accessNoticeKey(status({ lastSuccessAt: now - 5 }), now + 600)).toBe(after);
  });

  it('has notification ids of its own', () => {
    const ids = [...Object.values(ACCESS_NOTICE_IDS), ...Object.values(STORAGE_NOTICE_IDS)];
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('voucherProblem', () => {
  it('refuses only what cannot be a code, as the backend does', () => {
    expect(voucherProblem('')).toBeNull();
    expect(voucherProblem(' moony-ab23 cd45 ')).toBeNull();
    expect(voucherProblem('MOONY-AB23-CD45!')).toBe('validation.syncVoucherInvalid');
    expect(voucherProblem('A'.repeat(65))).toBe('validation.syncVoucherInvalid');
    expect(voucherProblem('A'.repeat(64))).toBeNull();
  });
});

describe('accessLineBesideNotice (each fact once)', () => {
  const endsSoon = { kind: 'endsSoon', endsAt: now + 5 * D, deletesAt: now + 95 * D } as const;

  it('drops the end date and the deletion an "ends soon" notice states', () => {
    expect(accessLineBesideNotice(access({ endsAt: now + 5 * D }), endsSoon)).toEqual([]);
    expect(
      accessLineBesideNotice(access({ source: 'paid', endsAt: now + 5 * D }), endsSoon)
    ).toEqual([]);
  });

  it('keeps "ended on" of an ended access and drops the deletion the notice states', () => {
    const ended = access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D });
    expect(accessLineBesideNotice(ended, { kind: 'ended', deletesAt: now + 89 * D })).toEqual([
      { key: 'access.endedOn', at: now - D },
    ]);
  });

  it('keeps every date the notice does not state', () => {
    const ended = access({ state: 'ended', endsAt: now - D, deletesAt: now + 89 * D });
    // An ended notice without a date states no deletion
    expect(accessLineBesideNotice(ended, { kind: 'ended', deletesAt: null })).toEqual(
      accessLine(ended)
    );
    // Stale data: the notice says ended, the access still reads active: its date stays
    const stale = access({ endsAt: now + 30 * D });
    expect(accessLineBesideNotice(stale, { kind: 'ended', deletesAt: now + 90 * D })).toEqual(
      accessLine(stale)
    );
    expect(accessLineBesideNotice(stale, { kind: 'deleted' })).toEqual(accessLine(stale));
    expect(accessLineBesideNotice(access(), endsSoon)).toEqual([{ key: 'access.noEnd' }]);
  });
});

describe('keptAccountPending', () => {
  const q = { off: true, isLoading: false, isFetching: false, isFetchedAfterMount: true };

  it('waits for the first read', () => {
    expect(keptAccountPending({ ...q, isLoading: true, isFetchedAfterMount: false })).toBe(true);
  });

  it('waits while a cached answer is being refetched after mount', () => {
    expect(keptAccountPending({ ...q, isFetching: true, isFetchedAfterMount: false })).toBe(true);
  });

  it('is done once the answer of this mount is in, and a later background refetch does not wait', () => {
    expect(keptAccountPending(q)).toBe(false);
    expect(keptAccountPending({ ...q, isFetching: true })).toBe(false);
  });

  it('does not wait when the query is disabled (nothing is fetching)', () => {
    expect(keptAccountPending({ ...q, isFetchedAfterMount: false })).toBe(false);
  });

  it('does not wait while sync is on (the query is disabled)', () => {
    expect(
      keptAccountPending({
        off: false,
        isLoading: false,
        isFetching: false,
        isFetchedAfterMount: false,
      })
    ).toBe(false);
  });
});
