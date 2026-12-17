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
  accessNoticeActions,
  accessNoticeKey,
  accessRowActions,
  accessRowActionsBesideNotice,
  canBuy,
  hasPaidSubscription,
  mayOpenBuyDialog,
  mayOpenChangeDialog,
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
});

describe('accessLine of a paid plan', () => {
  const paid = (a: Partial<SyncHostedAccess>) =>
    access({ source: 'paid', interval: 'monthly', ...a });
  it('words each state with its own date', () => {
    expect(accessLine(paid({ state: 'trialing', renewsAt: now + D }))).toEqual([
      { key: 'access.trialUntil', at: now + D },
    ]);
    expect(accessLine(paid({ state: 'active', renewsAt: now + D }))).toEqual([
      { key: 'access.renewsOn', at: now + D },
    ]);
    expect(accessLine(paid({ state: 'pastDue', retryUntil: now + D }))).toEqual([
      { key: 'access.paymentFailed' },
      { key: 'access.retryUntil', at: now + D },
    ]);
    expect(accessLine(paid({ state: 'pastDue' }))).toEqual([{ key: 'access.paymentFailed' }]);
    expect(accessLine(paid({ state: 'canceling', endsAt: now + D }))).toEqual([
      { key: 'access.cancelled' },
      { key: 'access.runsUntil', at: now + D },
    ]);
  });

  it('falls back to part 1 wording without a renewal date, and a gift keeps it', () => {
    expect(accessLine(paid({ state: 'active', renewsAt: null, endsAt: now + D }))).toEqual([
      { key: 'access.paidUntil', at: now + D },
    ]);
    expect(accessLine(paid({ state: 'trialing', renewsAt: null }))).toEqual([
      { key: 'access.noEnd' },
    ]);
    expect(accessLine(access({ state: 'active', endsAt: now + D }))).toEqual([
      { key: 'access.givenUntil', at: now + D },
    ]);
  });
});

describe('accessNotice of a paid plan', () => {
  it('states a failed payment and a cancelled plan, whatever their dates', () => {
    expect(
      accessNotice(status(), access({ source: 'paid', state: 'pastDue', retryUntil: now + D }), now)
    ).toEqual({
      kind: 'pastDue',
      retryUntil: now + D,
    });
    expect(
      accessNotice(
        status(),
        access({ source: 'paid', state: 'canceling', endsAt: now + 100 * D }),
        now
      )
    ).toEqual({
      kind: 'canceling',
      endsAt: now + 100 * D,
      deletesAt: now + (100 + KEEP_DAYS) * D,
    });
  });

  it('keeps the precedence: deleted, ended, then the paid states, then ends soon', () => {
    const pastDue = access({ source: 'paid', state: 'pastDue' });
    expect(accessNotice(status({ problem: 'vaultGone' }), pastDue, now)).toEqual({
      kind: 'deleted',
    });
    expect(accessNotice(status({ problem: 'lapsed' }), pastDue, now)?.kind).toBe('ended');
    expect(
      accessNotice(status(), access({ source: 'paid', state: 'canceling', endsAt: null }), now)
    ).toBeNull();
    expect(accessNotice(status({ ownServer: true }), pastDue, now)).toBeNull();
  });

  // Ruling U16: the row and the notice never contradict each other
  it('does not call a running access ended because the stored end is past', () => {
    const stale = status({ paidUntil: now - D });
    expect(
      accessNotice(stale, access({ source: 'paid', state: 'pastDue', retryUntil: now + D }), now)
    ).toEqual({ kind: 'pastDue', retryUntil: now + D });
    expect(
      accessNotice(stale, access({ source: 'paid', state: 'canceling', endsAt: now + D }), now)
    ).toEqual({ kind: 'canceling', endsAt: now + D, deletesAt: now + (1 + KEEP_DAYS) * D });
    expect(accessNotice(stale, access({ source: 'gift', state: 'active' }), now)).toBeNull();
    expect(
      accessNotice(stale, access({ source: 'gift', state: 'active', endsAt: now + 5 * D }), now)
        ?.kind
    ).toBe('endsSoon');
    expect(
      accessNotice(stale, access({ source: 'paid', state: 'active', renewsAt: now + D }), now)
    ).toBeNull();
  });

  it('still ends on a refused round, or on a past stored end without an access answer', () => {
    const lapsed = status({ problem: 'lapsed' });
    expect(accessNotice(lapsed, access({ source: 'gift', state: 'active' }), now)?.kind).toBe(
      'ended'
    );
    expect(accessNotice(status({ paidUntil: now - D }), null, now)?.kind).toBe('ended');
    expect(accessNotice(status({ paidUntil: now - D }), undefined, now)?.kind).toBe('ended');
    expect(
      accessNotice(status({ paidUntil: now - D }), access({ state: 'ended', endsAt: now - D }), now)
        ?.kind
    ).toBe('ended');
  });

  it('leaves the row the facts the notice does not state', () => {
    const due = access({ source: 'paid', state: 'pastDue', retryUntil: now + D });
    expect(accessLineBesideNotice(due, { kind: 'pastDue', retryUntil: now + D })).toEqual([
      { key: 'access.paymentFailed' },
    ]);
    const cancelled = access({ source: 'paid', state: 'canceling', endsAt: now + D });
    expect(
      accessLineBesideNotice(cancelled, {
        kind: 'canceling',
        endsAt: now + D,
        deletesAt: now + 91 * D,
      })
    ).toEqual([{ key: 'access.cancelled' }]);
  });
});

describe('buying and actions', () => {
  const offers = { vouchers: true, payments: true };
  it('buys only where the server lets it', () => {
    expect(canBuy(access({ source: 'none', state: 'none' }))).toBe(true);
    expect(canBuy(access({ source: 'gift', state: 'active', endsAt: now + D }))).toBe(true);
    expect(canBuy(access({ source: 'gift', state: 'active', endsAt: null }))).toBe(false);
    expect(canBuy(access({ source: 'gift', state: 'ended', endsAt: now - D }))).toBe(true);
    expect(canBuy(access({ source: 'paid', state: 'ended' }))).toBe(true);
    for (const state of ['trialing', 'active', 'pastDue', 'canceling'] as const) {
      expect(canBuy(access({ source: 'paid', state }))).toBe(false);
    }
  });

  it('may open the buy dialog exactly where buying is possible and the access is known', () => {
    expect(mayOpenBuyDialog(undefined)).toBe(false);
    expect(mayOpenBuyDialog(null)).toBe(false);
    // the three payments that turn this very answer false stay the dialog's business, not the gate's
    expect(mayOpenBuyDialog(access({ source: 'gift', state: 'active', endsAt: now + D }))).toBe(
      true
    );
    expect(mayOpenBuyDialog(access({ source: 'none', state: 'none' }))).toBe(true);
    expect(mayOpenBuyDialog(access({ source: 'paid', state: 'ended' }))).toBe(true);
    expect(mayOpenBuyDialog(access({ source: 'paid', state: 'trialing' }))).toBe(false);
    expect(mayOpenBuyDialog(access({ source: 'paid', state: 'active' }))).toBe(false);
  });

  it('may open change plan only for a running paid subscription', () => {
    expect(mayOpenChangeDialog(access({ source: 'paid', state: 'active' }))).toBe(true);
    expect(mayOpenChangeDialog(access({ source: 'paid', state: 'ended' }))).toBe(false);
    expect(mayOpenChangeDialog(access({ source: 'gift', state: 'active' }))).toBe(false);
    expect(mayOpenChangeDialog(undefined)).toBe(false);
  });

  it('lets a cancelled plan without an end date be managed from the row', () => {
    expect(
      accessRowActions(access({ source: 'paid', state: 'canceling', endsAt: null }), null, offers)
    ).toEqual(['manage']);
    expect(
      accessRowActions(access({ source: 'paid', state: 'canceling', endsAt: null }), null, {
        vouchers: true,
        payments: false,
      })
    ).toEqual([]);
  });

  it('knows a paid subscription that runs', () => {
    expect(hasPaidSubscription(access({ source: 'paid', state: 'canceling' }))).toBe(true);
    expect(hasPaidSubscription(access({ source: 'paid', state: 'ended' }))).toBe(false);
    expect(hasPaidSubscription(access({ source: 'gift' }))).toBe(false);
    expect(hasPaidSubscription(undefined)).toBe(false);
  });

  it('puts change plan and manage on a running paid row, and buying where nothing else offers it', () => {
    expect(accessRowActions(access({ source: 'paid', state: 'active' }), null, offers)).toEqual([
      'changePlan',
      'manage',
    ]);
    expect(
      accessRowActions(
        access({ source: 'paid', state: 'pastDue' }),
        { kind: 'pastDue', retryUntil: null },
        offers
      )
    ).toEqual([]);
    expect(
      accessRowActions(access({ source: 'gift', endsAt: now + 100 * D }), null, offers)
    ).toEqual(['redeem', 'subscribe']);
    expect(accessRowActions(access({ source: 'gift', endsAt: null }), null, offers)).toEqual([
      'redeem',
    ]);
    expect(accessRowActions(access({ source: 'none', state: 'none' }), null, offers)).toEqual([
      'redeem',
      'subscribe',
    ]);
    expect(
      accessRowActions(
        access({ source: 'gift', endsAt: now + D }),
        { kind: 'endsSoon', endsAt: now + D, deletesAt: now + 91 * D },
        offers
      )
    ).toEqual(['redeem']);
  });

  it('shows each action once: the row drops what the visible notice offers', () => {
    const soon = { kind: 'endsSoon', endsAt: now + D, deletesAt: now + 91 * D } as const;
    const gift = access({ source: 'gift', endsAt: now + D });
    expect(accessRowActionsBesideNotice(gift, soon, offers)).toEqual([]);
    const ended = { kind: 'ended', deletesAt: now } as const;
    expect(
      accessRowActionsBesideNotice(access({ source: 'none', state: 'ended' }), ended, offers)
    ).toEqual([]);
    // No notice: the row keeps everything
    expect(accessRowActionsBesideNotice(gift, null, offers)).toEqual(['redeem', 'subscribe']);
    // A notice that offers nothing (a deleted copy) takes nothing from the row (and buying stays off)
    expect(
      accessRowActionsBesideNotice(
        access({ source: 'none', state: 'none' }),
        { kind: 'deleted' },
        offers
      )
    ).toEqual(['redeem']);
    // Manage on a running paid plan is the row's own: the canceling notice offers resume
    expect(
      accessRowActionsBesideNotice(
        access({ source: 'paid', state: 'canceling', endsAt: now + D }),
        { kind: 'canceling', endsAt: now + D, deletesAt: now + 91 * D },
        offers
      )
    ).toEqual([]);
  });

  it('offers nothing that buys without payments, and part 1 without vouchers either', () => {
    const none = { vouchers: false, payments: false };
    expect(
      accessRowActions(access({ source: 'paid', state: 'active' }), null, {
        vouchers: true,
        payments: false,
      })
    ).toEqual([]);
    expect(accessRowActions(access({ source: 'none', state: 'none' }), null, none)).toEqual([]);
    expect(
      accessNoticeActions({ kind: 'ended', deletesAt: null }, access({ state: 'ended' }), none)
    ).toEqual(['turnOff']);
  });

  it('gives each notice its way on', () => {
    const ended = { kind: 'ended', deletesAt: now } as const;
    expect(accessNoticeActions(ended, access({ source: 'paid', state: 'ended' }), offers)).toEqual([
      'renew',
      'redeem',
      'turnOff',
    ]);
    expect(accessNoticeActions(ended, access({ source: 'gift', state: 'ended' }), offers)).toEqual([
      'subscribe',
      'redeem',
      'turnOff',
    ]);
    expect(accessNoticeActions(ended, undefined, offers)).toEqual(['redeem', 'turnOff']);
    expect(accessNoticeActions({ kind: 'pastDue', retryUntil: null }, undefined, offers)).toEqual([
      'manage',
    ]);
    expect(
      accessNoticeActions({ kind: 'canceling', endsAt: now, deletesAt: now }, undefined, offers)
    ).toEqual(['resume']);
    expect(
      accessNoticeActions(
        { kind: 'endsSoon', endsAt: now + D, deletesAt: now },
        access({ source: 'gift', endsAt: now + D }),
        offers
      )
    ).toEqual(['redeem', 'subscribe']);
    expect(accessNoticeActions({ kind: 'deleted' }, undefined, offers)).toEqual([]);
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

describe('accessNotice for paid and cancelled plans', () => {
  const offers = { payments: true, vouchers: true };
  it('never says "ends soon" about a running paid plan', () => {
    const paid = access({
      source: 'paid',
      state: 'active',
      endsAt: now + 5 * D,
      interval: 'monthly',
    });
    expect(accessNotice(status(), paid, now)).toBeNull();
    expect(accessRowActions(paid, null, offers)).toEqual(['changePlan', 'manage']);
    expect(accessLineBesideNotice(paid, null).length).toBeGreaterThan(0);
  });

  it('dates the cancelled notice by the server when it says, else the end plus the keep days', () => {
    const base = { source: 'paid', state: 'canceling', endsAt: now + 10 * D } as const;
    expect(accessNotice(status(), access({ ...base, deletesAt: now + 50 * D }), now)).toEqual({
      kind: 'canceling',
      endsAt: now + 10 * D,
      deletesAt: now + 50 * D,
    });
    expect(accessNotice(status(), access({ ...base, deletesAt: null }), now)).toEqual({
      kind: 'canceling',
      endsAt: now + 10 * D,
      deletesAt: now + (10 + KEEP_DAYS) * D,
    });
  });
});
