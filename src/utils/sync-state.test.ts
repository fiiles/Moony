import { describe, expect, it } from 'vitest';
import deviceSyncEn from '@/i18n/locales/en/deviceSync.json';
import type {
  HeldGapView,
  SyncAttachments,
  SyncPhase,
  SyncProblem,
  SyncStatus,
} from '@shared/schema';
import {
  INTERNAL_WAITS_SECS,
  TRANSIENT_PROBLEMS,
  WAITING_PROBLEMS,
  serverOutOfReach,
  statusPopoverLines,
  syncAge,
  syncState,
} from './sync-state';
import type {
  PersonState,
  SyncAction,
  SyncAgeKey,
  SyncStateKind,
  SyncStateView,
  SyncTone,
} from './sync-state';

const D = 86_400;
const now = 20_000 * D + 43_200;

function status(
  phase: SyncPhase,
  problem: SyncProblem | null = null,
  lastSuccessAt: number | null = null,
  enabledAt: number | null = null,
  attachments: Partial<SyncAttachments> = {}
): SyncStatus {
  return {
    phase,
    problem,
    lastSuccessAt,
    pendingChanges: 0,
    heldDevices: 0,
    refusedRows: 0,
    paidUntil: null,
    deletesAt: null,
    clockAheadUntil: null,

    ownServer: false,
    serverAddress: null,
    serverInsecure: false,
    enabledAt,
    attachments: {
      waitingUpload: 0,
      waitingUploadBytes: 0,
      notHere: 0,
      notOnServer: 0,
      failed: 0,
      notOnDevice: 0,
      failedUpload: 0,
      problem: null,
      ...attachments,
    },
    lastCompleteAt: null,
    protectsData: false,
    removalSupported: false,
    removalPending: false,
    ownChangeFinishing: false,
    removalNotice: null,
    removalNotDone: null,
    keyChangeOverrun: null,
    removedNotice: null,
    rejoinBy: null,
    waitingForRemover: null,
    newDevices: [],
    recoveryKit: null,
    kitUsed: null,
    afterKitJoin: null,
    syncingSince: null,
    firstUpload: false,
    missedChanges: null,
    problemSince: null,
    repairDidNotHelp: false,
  };
}

const withStatus = (base: SyncStatus, over: Partial<SyncStatus>): SyncStatus => ({
  ...base,
  ...over,
});

/** A status with `problem`, in the phase the backend gives it, last synced two days ago. */
function problem(of: SyncProblem, over: Partial<SyncStatus> = {}): SyncStatus {
  return withStatus(status('error', of, now - 2 * D), over);
}

function gap(over: Partial<HeldGapView> = {}): HeldGapView {
  return {
    deviceId: '02'.repeat(16),
    deviceName: 'iPhone',
    kind: 'missing',
    missingChanges: 2,
    since: now - 2 * D,
    skipsAt: now + D,
    datedAt: null,
    ...over,
  };
}

const keys = (view: SyncStateView | null, of: 'open' | 'details') =>
  (view?.[of] ?? []).map((text) => text.key);

const awaited = { by: 'MacBook', since: now - 2 * D, removable: null, lastResort: false };

describe('syncState: the six states', () => {
  type Row = [
    what: string,
    status: SyncStatus,
    held: HeldGapView[] | undefined,
    state: PersonState,
    kind: SyncStateKind,
    tone: SyncTone,
    open: string[],
    action: SyncAction,
  ];
  const rows: Row[] = [
    // 1: in order
    ['idle', status('idle', null, now - 240), undefined, 'ok', 'synced', 'fresh', [], 'syncNow'],
    ['a round running', status('syncing'), undefined, 'ok', 'syncing', 'neutral', [], 'syncNow'],
    [
      'key rotated, no panel',
      status('error', 'keyRotated', now),
      undefined,
      'ok',
      'syncing',
      'neutral',
      [],
      'syncNow',
    ],
    [
      'the first copy going up',
      withStatus(status('idle', null, now), { firstUpload: true }),
      undefined,
      'ok',
      'firstUpload',
      'neutral',
      ['setup.done.body'],
      'syncNow',
    ],
    // 2: waiting. Neutral: the person does nothing
    [
      'a removal finishing',
      withStatus(status('syncing'), { removalPending: true }),
      undefined,
      'waiting',
      'removing',
      'neutral',
      [],
      'none',
    ],
    [
      'a slow round',
      withStatus(status('syncing'), { syncingSince: now - 61 }),
      undefined,
      'waiting',
      'syncingLong',
      'neutral',
      [],
      'tryAgain',
    ],
    [
      'server out of reach 2 d',
      problem('offline'),
      undefined,
      'waiting',
      'unreachable',
      'neutral',
      ['status.unreachableNote'],
      'tryAgain',
    ],
    [
      'relay error 2 d',
      problem('relayError'),
      undefined,
      'waiting',
      'unreachable',
      'neutral',
      ['status.unreachableNote'],
      'tryAgain',
    ],
    [
      'secure storage',
      problem('secureStorage'),
      undefined,
      'waiting',
      'waitingHere',
      'neutral',
      ['status.problem.secureStorage'],
      'tryAgain',
    ],
    [
      'own change finishing',
      problem('keyChangeWaiting', { ownChangeFinishing: true }),
      undefined,
      'waiting',
      'removing',
      'neutral',
      ['status.wait.ownChange'],
      'none',
    ],
    [
      'another device, under a day',
      problem('keyChangeWaiting'),
      undefined,
      'waiting',
      'waitingDevice',
      'neutral',
      ['status.wait.otherDevice'],
      'none',
    ],
    [
      'a held change',
      withStatus(status('waiting', 'gap', now), {}),
      [gap()],
      'waiting',
      'waitingDevice',
      'neutral',
      ['status.wait.heldChanges'],
      'none',
    ],
    [
      'a change held for its date',
      status('waiting', 'clockAhead', now),
      [gap({ kind: 'ahead', missingChanges: 1, datedAt: now + 4000 * D })],
      'waiting',
      'waitingDevice',
      'neutral',
      ['status.wait.heldDate'],
      'none',
    ],
    [
      'a held change, its list still loading',
      status('waiting', 'gap', now),
      undefined,
      'waiting',
      'waitingDevice',
      'neutral',
      ['status.problem.gap'],
      'none',
    ],
    [
      'internal, 2 h old',
      problem('internal', { problemSince: now - 7200 }),
      undefined,
      'waiting',
      'waitingHere',
      'neutral',
      ['status.problem.internal', 'status.wait.keepsTrying'],
      'tryAgain',
    ],
    [
      'internal, its age unknown',
      problem('internal'),
      undefined,
      'waiting',
      'waitingHere',
      'neutral',
      ['status.problem.internal', 'status.wait.keepsTrying'],
      'tryAgain',
    ],
    // 2, late: the one form of waiting that asks for the person
    [
      'another device, a day or more',
      problem('keyChangeWaiting', { waitingForRemover: awaited }),
      undefined,
      'waiting',
      'waitingDevice',
      'stale',
      ['problem.waiting.body', 'problem.waiting.bodyRemove'],
      'none',
    ],
    [
      'key rotated, a day or more',
      problem('keyRotated', { waitingForRemover: awaited }),
      undefined,
      'waiting',
      'waitingDevice',
      'stale',
      ['problem.waiting.body', 'problem.waiting.bodyRemove'],
      'none',
    ],
    // 3: update
    [
      'a newer app elsewhere',
      problem('newerSchema'),
      undefined,
      'update',
      'update',
      'stale',
      ['status.problem.newerSchema'],
      'update',
    ],
    // 4: connect again
    [
      'key not given',
      problem('keyNotGiven', { rejoinBy: 'iPad' }),
      undefined,
      'connectAgain',
      'connectAgain',
      'stale',
      ['problem.rejoin.body'],
      'connectAgain',
    ],
    [
      'a key change it cannot verify',
      problem('keyChangeUnverified'),
      undefined,
      'connectAgain',
      'connectAgain',
      'stale',
      ['problem.rejoin.body'],
      'connectAgain',
    ],
    [
      'unauthorized',
      problem('unauthorized'),
      undefined,
      'connectAgain',
      'connectAgain',
      'stale',
      ['problem.rejoin.body'],
      'connectAgain',
    ],
    // 5: repair
    [
      'change tracking broken',
      problem('captureBroken'),
      undefined,
      'repair',
      'repair',
      'stale',
      ['problem.repair.here'],
      'repair',
    ],
    [
      'internal, 25 h old',
      problem('internal', { problemSince: now - 25 * 3600 }),
      undefined,
      'repair',
      'repair',
      'stale',
      ['problem.repair.stopped'],
      'repair',
    ],
    [
      'changes that could not be opened',
      problem('undecryptable'),
      undefined,
      'repair',
      'repair',
      'stale',
      ['problem.repair.incoming'],
      'repair',
    ],
    [
      'changes that could not be verified',
      problem('invalidChain'),
      undefined,
      'repair',
      'repair',
      'stale',
      ['problem.repair.incoming'],
      'repair',
    ],
    [
      'a held device chain',
      problem('quarantined'),
      undefined,
      'repair',
      'repair',
      'stale',
      ['problem.repair.incoming'],
      'repair',
    ],
    // 6: the server or the account
    [
      'a held device chain, the repair did not help',
      problem('quarantined', { repairDidNotHelp: true }),
      undefined,
      'server',
      'server',
      'stale',
      ['problem.repairFailed'],
      'none',
    ],
    [
      'out of reach 9 d, own server',
      withStatus(status('paused', 'offline', now - 9 * D), { ownServer: true }),
      undefined,
      'server',
      'unreachableLong',
      'stale',
      ['status.problem.offline', 'problem.server.askOperator'],
      'tryAgain',
    ],
    [
      'out of reach 9 d, Moony cloud',
      status('paused', 'relayError', now - 9 * D),
      undefined,
      'server',
      'unreachableLong',
      'stale',
      ['status.problem.offline'],
      'tryAgain',
    ],
    [
      'blocked on an own server',
      problem('lapsed', { ownServer: true }),
      undefined,
      'server',
      'paused',
      'stale',
      ['alert.lapsed.selfHosted'],
      // Whoever runs the server unblocks the account: a new round finds out
      'tryAgain',
    ],
    [
      'the server copy is gone',
      problem('vaultGone', { ownServer: true }),
      undefined,
      'server',
      'server',
      'stale',
      ['alert.vaultGone.text'],
      'turnOffOrRetry',
    ],
    [
      'no room, own server',
      problem('quotaExceeded', { ownServer: true }),
      undefined,
      'server',
      'server',
      'stale',
      ['problem.server.full', 'problem.server.askRoom'],
      // Room made on the server ends it: a new round finds out
      'tryAgain',
    ],
    [
      'no room, Moony cloud',
      problem('quotaExceeded'),
      undefined,
      'server',
      'server',
      'stale',
      ['problem.server.full'],
      'tryAgain',
    ],
    [
      'too large',
      problem('snapshotTooLarge'),
      undefined,
      'server',
      'server',
      'stale',
      ['status.problem.snapshotTooLarge'],
      'none',
    ],
    [
      'the server went back',
      problem('serverWentBack'),
      undefined,
      'server',
      'server',
      'stale',
      ['problem.server.wentBack'],
      'none',
    ],
  ];

  it.each(rows)('%s', (_what, input, held, state, kind, tone, open, action) => {
    const view = syncState(input, now, held);
    expect(view).toMatchObject({ state, kind, tone, action });
    expect(keys(view, 'open')).toEqual(open);
  });

  it('is red exactly when the person has something to do', () => {
    for (const [what, input, held, state, , tone, , action] of rows) {
      const latePanel = input.waitingForRemover !== null;
      const asksForThePerson = (state !== 'ok' && state !== 'waiting') || latePanel;
      expect(tone === 'stale', what).toBe(asksForThePerson);
      // A calm or waiting state offers a sync round at most
      if (!asksForThePerson) expect(['syncNow', 'tryAgain', 'none'], what).toContain(action);
      expect(syncState(input, now, held)?.remove ?? null, what).toBeNull();
    }
  });

  it('returns null while sync is off or being set up', () => {
    expect(syncState(undefined, now)).toBeNull();
    expect(syncState(status('off'), now)).toBeNull();
    expect(syncState(status('settingUp'), now)).toBeNull();
  });

  it('gives every SyncProblem a state, a label and a row label', () => {
    const all: Record<SyncProblem, true> = {
      captureBroken: true,
      vaultGone: true,
      lapsed: true,
      quotaExceeded: true,
      snapshotTooLarge: true,
      newerSchema: true,
      gap: true,
      clockAhead: true,
      undecryptable: true,
      invalidChain: true,
      missingParent: true,
      quarantined: true,
      offline: true,
      relayError: true,
      rateLimited: true,
      unauthorized: true,
      keyRotated: true,
      keyNotGiven: true,
      keyChangeUnverified: true,
      keyChangeWaiting: true,
      secureStorage: true,
      serverWentBack: true,
      internal: true,
    };
    for (const of of Object.keys(all) as SyncProblem[]) {
      for (const ownServer of [true, false]) {
        const view = syncState(problem(of, { ownServer }), now);
        expect(view?.state, of).toBeDefined();
        expect(view?.labelKey, of).toMatch(/^indicator\./);
        expect(view?.rowKey, of).toMatch(/^phone\.row\./);
      }
    }
  });

  // The reminder in upkeep (Rust `upkeep::sync_stalled`) asks by these lists, pinned to the Rust
  // source in `sync-state-backend-pin.test.ts`: this is what holds the lists to the screen
  it('reads red exactly the problems that are not on a list of those that wait', () => {
    const all: Record<SyncProblem, true> = {
      captureBroken: true,
      vaultGone: true,
      lapsed: true,
      quotaExceeded: true,
      snapshotTooLarge: true,
      newerSchema: true,
      gap: true,
      clockAhead: true,
      undecryptable: true,
      invalidChain: true,
      missingParent: true,
      quarantined: true,
      offline: true,
      relayError: true,
      rateLimited: true,
      unauthorized: true,
      keyRotated: true,
      keyNotGiven: true,
      keyChangeUnverified: true,
      keyChangeWaiting: true,
      secureStorage: true,
      serverWentBack: true,
      internal: true,
    };
    const waits = (of: SyncProblem) =>
      TRANSIENT_PROBLEMS.includes(of) || WAITING_PROBLEMS.includes(of) || of === 'internal';
    for (const of of Object.keys(all) as SyncProblem[]) {
      for (const ownServer of [true, false]) {
        for (const phase of ['paused', 'error', 'waiting', 'syncing', 'idle'] as const) {
          const view = syncState(withStatus(problem(of, { ownServer }), { phase }), now);
          expect(view?.tone === 'stale', `${of} ${phase}`).toBe(!waits(of));
        }
      }
    }
    // The exceptions among those that wait: the waiting panel, and an internal error after a day
    for (const of of ['keyRotated', 'keyChangeWaiting'] as const) {
      expect(syncState(problem(of, { waitingForRemover: awaited }), now)?.tone, of).toBe('stale');
    }
    const internal = (age: number) =>
      syncState(problem('internal', { problemSince: now - age }), now)?.tone;
    expect(internal(INTERNAL_WAITS_SECS - 1)).toBe('neutral');
    expect(internal(INTERNAL_WAITS_SECS)).toBe('stale');
  });

  it('asks for nothing in a stopped phase without a problem', () => {
    for (const phase of ['paused', 'error', 'waiting'] as const) {
      expect(syncState(status(phase, null, now - 2 * D), now)?.tone, phase).toBe('neutral');
    }
  });

  it('reads red once Moony cloud access ended, with or without a problem that waits', () => {
    const ended = { ownServer: false, paidUntil: now - 60 };
    expect(syncState(withStatus(status('idle', null, now - 600), ended), now)?.tone).toBe('stale');
    expect(syncState(problem('gap', ended), now)?.tone).toBe('stale');
    // The server out of reach is said first, and waits its week
    expect(syncState(problem('offline', ended), now)?.tone).toBe('neutral');
    expect(
      syncState(withStatus(status('idle', null, now - 600), { ...ended, ownServer: true }), now)
        ?.tone
    ).toBe('fresh');
  });

  it('keeps a problem named while a round runs, so the label does not flicker', () => {
    for (const of of ['offline', 'quarantined', 'gap', 'keyNotGiven', 'newerSchema'] as const) {
      const idle = syncState(problem(of), now);
      const running = syncState(withStatus(problem(of), { phase: 'syncing' }), now);
      expect(running?.kind, of).toBe(idle?.kind);
    }
  });

  it('waits an internal error out for a day, then offers the repair', () => {
    const at = (age: number) =>
      syncState(problem('internal', { problemSince: now - age }), now)?.state;
    expect(at(INTERNAL_WAITS_SECS - 1)).toBe('waiting');
    expect(at(INTERNAL_WAITS_SECS)).toBe('repair');
  });
});

describe('syncState: its texts', () => {
  const ALL: SyncProblem[] = [
    'captureBroken',
    'vaultGone',
    'lapsed',
    'quotaExceeded',
    'snapshotTooLarge',
    'newerSchema',
    'gap',
    'clockAhead',
    'undecryptable',
    'invalidChain',
    'missingParent',
    'quarantined',
    'offline',
    'relayError',
    'rateLimited',
    'unauthorized',
    'keyRotated',
    'keyNotGiven',
    'keyChangeUnverified',
    'keyChangeWaiting',
    'secureStorage',
    'serverWentBack',
    'internal',
  ];

  /** Whether `key` is a string of the English locale, in any plural form. */
  function exists(key: string): boolean {
    const parts = key.split('.');
    const last = parts.pop() as string;
    let node: unknown = deviceSyncEn;
    for (const part of parts) {
      if (typeof node !== 'object' || node === null) return false;
      node = (node as Record<string, unknown>)[part];
    }
    if (typeof node !== 'object' || node === null) return false;
    const group = node as Record<string, unknown>;
    return typeof group[last] === 'string' || typeof group[`${last}_other`] === 'string';
  }

  it('shows only texts the locale has, in every state a status can give', () => {
    const variants: Partial<SyncStatus>[] = [
      {},
      { ownServer: true },
      { ownChangeFinishing: true },
      { repairDidNotHelp: true },
      { rejoinBy: 'iPad' },
      { problemSince: now - 2 * D },
      { lastSuccessAt: now - 9 * D },
      { lastSuccessAt: now - 9 * D, ownServer: true },
      { waitingForRemover: awaited },
      { waitingForRemover: { ...awaited, removable: 'ab12' } },
      { waitingForRemover: { ...awaited, by: null, lastResort: true } },
      { waitingForRemover: { ...awaited, lastResort: true } },
      { missedChanges: { skippedAt: null } },
      { firstUpload: true },
      { removalPending: true },
      { syncingSince: now - 600, phase: 'syncing' },
      { paidUntil: now - D },
    ];
    const helds: (HeldGapView[] | undefined)[] = [
      undefined,
      [gap()],
      [gap({ kind: 'parent' })],
      [gap({ kind: 'ahead', datedAt: now + 4000 * D })],
      [gap({ kind: 'ahead', datedAt: null })],
    ];
    const seen = new Set<string>();
    for (const of of [null, ...ALL]) {
      for (const over of variants) {
        for (const held of helds) {
          const base = of === null ? status('idle', null, now - 240) : problem(of);
          const view = syncState({ ...base, ...over }, now, held);
          if (!view) continue;
          for (const key of [
            view.labelKey,
            view.rowKey,
            ...(view.title ? [view.title.key] : []),
            ...keys(view, 'open'),
            ...keys(view, 'details'),
          ]) {
            seen.add(key);
          }
        }
      }
    }
    const missing = [...seen].filter((key) => !exists(key)).sort();
    expect(missing).toEqual([]);
    // The walk really reached the states
    expect(seen.size).toBeGreaterThan(60);
  });
});

describe('syncState: behind "Podrobnosti"', () => {
  it("puts today's exact text there", () => {
    expect(keys(syncState(problem('captureBroken'), now), 'details')).toEqual([
      'status.problem.captureBroken',
    ]);
    expect(keys(syncState(problem('quarantined'), now), 'details')).toEqual([
      'status.problem.quarantined',
    ]);
    expect(keys(syncState(problem('serverWentBack'), now), 'details')).toEqual([
      'status.problem.serverWentBack',
    ]);
    expect(keys(syncState(problem('relayError'), now), 'details')).toEqual([
      'status.problem.relayError',
    ]);
    expect(keys(syncState(problem('keyChangeWaiting'), now), 'details')).toEqual([
      'status.problem.keyChangeWaiting',
    ]);
    expect(
      keys(syncState(problem('keyChangeWaiting', { ownChangeFinishing: true }), now), 'details')
    ).toEqual(['status.problem.keyChangeWaitingOwn']);
    // What is said in the open is not said again
    expect(keys(syncState(problem('secureStorage'), now), 'details')).toEqual([]);
    expect(keys(syncState(problem('newerSchema'), now), 'details')).toEqual([]);
  });

  it('says why a device must connect again, and which device changed the key', () => {
    const named = syncState(problem('keyNotGiven', { rejoinBy: 'iPad' }), now);
    expect(named?.title).toEqual({ key: 'problem.rejoin.title' });
    expect(named?.details).toEqual([
      { key: 'problem.rejoin.why' },
      { key: 'problem.rejoin.by', values: { by: 'iPad' } },
    ]);
    expect(keys(syncState(problem('keyChangeUnverified'), now), 'details')).toEqual([
      'problem.rejoin.why',
    ]);
    // The server refused this device: nobody "made the change"
    expect(keys(syncState(problem('unauthorized', { rejoinBy: 'iPad' }), now), 'details')).toEqual([
      'problem.rejoin.why',
      'status.problem.unauthorized',
    ]);
  });

  it("gives a held change its hold's text and the day a round goes on without it", () => {
    const missing = syncState(status('waiting', 'gap', now), now, [gap()]);
    expect(missing?.open).toEqual([
      { key: 'status.wait.heldChanges', values: { device: 'iPhone' } },
    ]);
    expect(missing?.details).toEqual([
      { key: 'alert.gap.missing', values: { count: 2, device: 'iPhone', days: 2 } },
      { key: 'details.heldUntil', values: { date: now + D }, dates: ['date'] },
    ]);
    const parent = syncState(status('waiting', 'gap', now), now, [gap({ kind: 'parent' })]);
    expect(parent?.details[0]).toEqual({
      key: 'alert.gap.waiting',
      values: { device: 'iPhone', days: 2 },
    });
    const dated = gap({ kind: 'ahead', datedAt: now + 4000 * D });
    expect(syncState(status('waiting', 'clockAhead', now), now, [dated])?.details[0]).toEqual({
      key: 'alert.clockAhead.text',
      values: { device: 'iPhone', date: now + 4000 * D },
      dates: ['date'],
    });
    const far = gap({ kind: 'ahead', datedAt: null, deviceName: null });
    expect(syncState(status('waiting', 'clockAhead', now), now, [far])?.details[0]).toEqual({
      key: 'alert.clockAhead.textFar',
      values: { device: '02020202' },
    });
    // The oldest hold of the problem's kind speaks
    const older = gap({ deviceName: 'iPad', since: now - 5 * D, skipsAt: now - 2 * D });
    expect(syncState(status('waiting', 'gap', now), now, [gap(), older, dated])?.open).toEqual([
      { key: 'status.wait.heldChanges', values: { device: 'iPad' } },
    ]);
  });

  it('names the last resort only after a repair that did not help', () => {
    for (const of of ['undecryptable', 'invalidChain', 'quarantined'] as const) {
      expect(keys(syncState(problem(of, { repairDidNotHelp: true }), now), 'details')).toEqual([
        `status.problem.${of}`,
        'details.lastResort',
      ]);
      expect(keys(syncState(problem(of), now), 'details')).not.toContain('details.lastResort');
    }
  });

  it('keeps a miss this device went on without there once it is no longer news', () => {
    const fresh = withStatus(status('idle', null, now), {
      missedChanges: { skippedAt: now - 2 * D },
    });
    expect(keys(syncState(fresh, now), 'details')).toEqual([]);
    for (const skippedAt of [now - 31 * D, null]) {
      const old = withStatus(status('idle', null, now), { missedChanges: { skippedAt } });
      expect(syncState(old, now)).toMatchObject({ state: 'ok', kind: 'synced' });
      expect(keys(syncState(old, now), 'details')).toEqual(['status.note.missed']);
    }
  });
});

describe('syncState: the waiting panel', () => {
  it('names the device, and offers its removal only where it can be removed from here', () => {
    const view = syncState(problem('keyChangeWaiting', { waitingForRemover: awaited }), now);
    expect(view).toMatchObject({
      title: { key: 'problem.waiting.title', values: { name: 'MacBook' } },
      action: 'none',
      remove: null,
    });
    const removable = syncState(
      problem('keyChangeWaiting', { waitingForRemover: { ...awaited, removable: 'ab12' } }),
      now
    );
    expect(removable).toMatchObject({
      tone: 'stale',
      action: 'removeDevice',
      remove: { id: 'ab12', name: 'MacBook' },
    });
    expect(keys(removable, 'open')).toEqual(['problem.waiting.body', 'problem.waiting.bodyRemove']);
  });

  it('says the last resort in the open when nothing else ends the wait', () => {
    const stuck = syncState(
      problem('keyChangeWaiting', { waitingForRemover: { ...awaited, lastResort: true } }),
      now
    );
    expect(keys(stuck, 'open')).toEqual(['problem.waiting.body', 'problem.waiting.lastResort']);
    expect(stuck?.action).toBe('none');
  });

  it('has its own words, and no button, for a device without a name', () => {
    const nameless = syncState(
      problem('keyRotated', {
        waitingForRemover: { by: null, since: now - 3 * D, removable: 'ab12', lastResort: true },
      }),
      now
    );
    expect(nameless).toMatchObject({
      kind: 'waitingDevice',
      tone: 'stale',
      title: { key: 'problem.waiting.titleNoName' },
      action: 'none',
      remove: null,
    });
    expect(keys(nameless, 'open')).toEqual([
      'problem.waiting.bodyNoName',
      'problem.waiting.lastResort',
    ]);
  });

  it('gives way to a rejoin and is not shown beside any other problem', () => {
    const over = { waitingForRemover: awaited };
    expect(syncState(problem('keyNotGiven', over), now)?.kind).toBe('connectAgain');
    expect(syncState(withStatus(status('waiting', 'gap', now), over), now)?.tone).toBe('neutral');
  });
});

describe('syncState: the server out of reach', () => {
  it('turns red on the seventh UTC day', () => {
    const lateOnDay = 20_000 * D - 60; // 23:59 of the day before `now`'s day
    expect(
      syncState(status('paused', 'offline', lateOnDay - 5 * D), 20_000 * D + 60)
    ).toMatchObject({ kind: 'unreachable', tone: 'neutral' });
    expect(
      syncState(status('paused', 'offline', lateOnDay - 6 * D), 20_000 * D + 60)
    ).toMatchObject({
      kind: 'unreachableLong',
      tone: 'stale',
      days: 7,
      labelKey: 'indicator.unreachableLong',
      ageFrom: null,
    });
  });

  it('counts a device that never synced from when sync was turned on', () => {
    expect(syncState(status('paused', 'offline', null, now - 8 * D), now)).toMatchObject({
      kind: 'unreachableLong',
      days: 8,
    });
    expect(syncState(status('paused', 'offline', null, null), now)).toMatchObject({
      kind: 'unreachable',
      days: 0,
      ageFrom: null,
    });
  });

  it('never counts negative days for a success in the future', () => {
    expect(syncState(status('paused', 'offline', now + 3 * D), now)).toMatchObject({
      kind: 'unreachable',
      days: 0,
    });
  });

  it('wins over a removal, the first upload and a slow round', () => {
    const offline = status('syncing', 'offline', now - D);
    for (const over of [
      { removalPending: true },
      { firstUpload: true },
      { syncingSince: now - 600 },
    ]) {
      expect(syncState(withStatus(offline, over), now)?.kind, JSON.stringify(over)).toBe(
        'unreachable'
      );
    }
  });

  it('keeps the exact answer of the server behind "Podrobnosti" after a week too', () => {
    const view = syncState(status('paused', 'rateLimited', now - 9 * D), now);
    expect(keys(view, 'open')).toEqual(['status.problem.offline']);
    expect(keys(view, 'details')).toEqual(['status.problem.rateLimited']);
    expect(keys(syncState(status('paused', 'offline', now - 9 * D), now), 'details')).toEqual([]);
  });
});

describe('syncState: labels', () => {
  it('keys the labels and the age by kind', () => {
    expect(syncState(status('idle', null, now - 240), now)).toMatchObject({
      labelKey: 'indicator.synced',
      rowKey: 'phone.row.synced',
      ageFrom: now - 240,
    });
    expect(syncState(problem('quarantined'), now)).toMatchObject({
      labelKey: 'indicator.repair',
      rowKey: 'phone.row.repair',
      title: { key: 'problem.repair.title' },
    });
  });

  it('reads a running removal, the first upload and a slow round', () => {
    const syncing = status('syncing');
    expect(syncState(withStatus(syncing, { removalPending: true }), now)?.kind).toBe('removing');
    expect(
      syncState(withStatus(syncing, { firstUpload: true, syncingSince: now - 600 }), now)?.kind
    ).toBe('firstUpload');
    expect(syncState(withStatus(syncing, { syncingSince: now - 60 }), now)?.kind).toBe('syncing');
    expect(syncState(withStatus(syncing, { syncingSince: null }), now)?.kind).toBe('syncing');
  });
});

describe('uploads keep a device unsynchronised', () => {
  const waiting = { waitingUpload: 3, waitingUploadBytes: 12_000_000 };

  // Precedence: a named problem or the server out of reach (stale after 7 days) > uploading >
  // synchronised. Uploads only ever replace the idle "synced" state.
  it('maps idle with uploads waiting to the neutral uploading state, idle without to synced', () => {
    expect(syncState(status('idle', null, now - 240, null, waiting), now)).toMatchObject({
      kind: 'uploading',
      tone: 'neutral',
      labelKey: 'attachments.uploading',
      rowKey: 'attachments.uploading',
      ageFrom: now - 240,
    });
    expect(syncState(status('idle', null, now - 240), now)).toMatchObject({
      kind: 'synced',
      tone: 'fresh',
    });
  });

  it('lets a problem or an unreachable server win over uploading', () => {
    const rows: [SyncStatus, SyncStateKind][] = [
      [status('idle', 'offline', now - D, null, waiting), 'unreachable'],
      [status('idle', 'offline', now - 8 * D, null, waiting), 'unreachableLong'],
      [status('syncing', null, now - 8 * D, null, waiting), 'syncing'],
      [status('waiting', 'gap', now, null, waiting), 'waitingDevice'],
      [{ ...status('paused', 'lapsed', now, null, waiting), ownServer: true }, 'paused'],
      [status('error', 'internal', now, null, waiting), 'waitingHere'],
    ];
    for (const [input, kind] of rows) {
      expect(syncState(input, now)?.kind, JSON.stringify(input)).toBe(kind);
    }
  });

  it('reads synchronised while the waiting uploads wait for room, and leaves the label alone otherwise', () => {
    const rows: [Partial<SyncAttachments>, SyncStateKind][] = [
      [{ ...waiting, problem: 'noRoom' }, 'synced'],
      [{ ...waiting, problem: 'serverNeedsUpdate' }, 'uploading'],
      [{ problem: 'noRoom' }, 'synced'],
      [{ failed: 2, notHere: 4, notOnServer: 1, notOnDevice: 7 }, 'synced'],
    ];
    for (const [attachments, kind] of rows) {
      const view = syncState(status('idle', null, now, null, attachments), now);
      expect(view?.kind, JSON.stringify(attachments)).toBe(kind);
    }
  });

  it('shows nothing while sync is off or being set up, whatever waits', () => {
    expect(syncState(status('off', null, null, null, waiting), now)).toBeNull();
    expect(syncState(status('settingUp', null, null, null, waiting), now)).toBeNull();
  });
});

describe('syncAge', () => {
  it('gives the age in whole units', () => {
    const cases: [number, SyncAgeKey, number][] = [
      [0, 'justNow', 0],
      [59, 'justNow', 0],
      [60, 'minutes', 1],
      [3_599, 'minutes', 59],
      [3_600, 'hours', 1],
      [86_399, 'hours', 23],
      [86_400, 'days', 1],
      [-500, 'justNow', 0],
    ];
    for (const [elapsed, key, count] of cases) {
      expect(syncAge(now - elapsed, now)).toEqual({ key, count });
    }
  });
});

describe('serverOutOfReach', () => {
  it('holds for a transient problem in any phase sync is on, however long', () => {
    for (const phase of ['idle', 'syncing', 'waiting', 'paused', 'error'] as SyncPhase[]) {
      expect(serverOutOfReach(status(phase, 'offline', now - D)), phase).toBe(true);
    }
    expect(serverOutOfReach(status('paused', 'relayError', now - 30 * D))).toBe(true);
    expect(serverOutOfReach(status('idle', 'rateLimited', null))).toBe(true);
  });
  it('does not hold without a problem, for any other problem, or while sync is off or set up', () => {
    expect(serverOutOfReach(undefined)).toBe(false);
    expect(serverOutOfReach(status('idle', null, now))).toBe(false);
    expect(serverOutOfReach(status('syncing', null, now - 30 * D))).toBe(false);
    for (const problem of [
      'lapsed',
      'gap',
      'captureBroken',
      'keyRotated',
      'unauthorized',
    ] as SyncProblem[]) {
      expect(serverOutOfReach(status('paused', problem, now)), problem).toBe(false);
    }
    expect(serverOutOfReach(status('off', 'offline', now))).toBe(false);
    expect(serverOutOfReach(status('settingUp', 'offline', now))).toBe(false);
  });
});

describe('statusPopoverLines', () => {
  const base = status('idle', null, now);

  it('has no lines without a notice', () => {
    expect(statusPopoverLines(base)).toEqual([]);
    expect(statusPopoverLines(undefined)).toEqual([]);
  });

  it('adds one line per notice, in order', () => {
    const lines = statusPopoverLines({
      ...base,
      afterKitJoin: { devices: [{ id: 'a', name: 'Mac' }], newestChangeAt: now },
      removalNotice: { by: 'Mac', at: now, removed: ['Phone', 'Tablet'], kitReplaced: false },
      newDevices: [
        { id: 'a', name: 'Pad', by: 'Mac', at: now, viaKit: false, lateVouch: false },
        { id: 'b', name: 'Laptop', by: '', at: now, viaKit: true, lateVouch: false },
      ],
      kitUsed: now - 100,
    });
    expect(lines.map((l) => l.kind)).toEqual([
      'afterKitJoin',
      'removalNotice',
      'newDevices',
      'kitUsed',
    ]);
    expect(lines[1].values).toEqual({ by: 'Mac', names: 'Phone, Tablet' });
    expect(lines[2].values).toEqual({ names: 'Pad, Laptop' });
    expect(lines[3]).toMatchObject({ key: 'popover.line.kitUsed', dates: ['at'] });
  });

  it('adds a line for changes after a removal and for a removal that did not finish', () => {
    const lines = statusPopoverLines({
      ...base,
      keyChangeOverrun: { at: now },
      removalNotDone: { by: 'Mac', devices: ['Phone'], alreadyRemoved: false, kitReplaced: false },
    });
    expect(lines).toEqual([
      { kind: 'overrun', key: 'popover.line.overrun', values: {}, dates: [] },
      { kind: 'removalNotDone', key: 'popover.line.removalNotDone', values: {}, dates: [] },
    ]);
  });

  it('orders the lines: afterKitJoin, overrun, removalNotDone, removalNotice, newDevices, kitUsed', () => {
    const lines = statusPopoverLines({
      ...base,
      removedNotice: { by: 'Mac', at: now, unsent: 0, left: false },
      afterKitJoin: { devices: [{ id: 'a', name: 'Mac' }], newestChangeAt: now },
      keyChangeOverrun: { at: null },
      removalNotDone: { by: null, devices: ['Phone'], alreadyRemoved: false, kitReplaced: false },
      removalNotice: { by: 'Mac', at: now, removed: ['Phone'], kitReplaced: false },
      newDevices: [{ id: 'a', name: 'Pad', by: 'Mac', at: now, viaKit: false, lateVouch: false }],
      kitUsed: now - 100,
    });
    expect(lines.map((l) => l.kind)).toEqual([
      'removed',
      'afterKitJoin',
      'overrun',
      'removalNotDone',
      'removalNotice',
      'newDevices',
      'kitUsed',
    ]);
  });

  it('says a new kit when the key change removed nobody', () => {
    const [line] = statusPopoverLines({
      ...base,
      removalNotice: { by: 'Mac', at: now, removed: [], kitReplaced: true },
    });
    expect(line.key).toBe('popover.line.newKit');
  });

  it('shows the removed line with sync off, and the left wording for an own leave', () => {
    const off = { ...status('off'), removedNotice: { by: 'Mac', at: now, unsent: 0, left: false } };
    expect(statusPopoverLines(off).map((l) => l.key)).toEqual(['popover.line.removed']);
    expect(
      statusPopoverLines({ ...off, removedNotice: { ...off.removedNotice, left: true } })[0].key
    ).toBe('popover.line.left');
  });
});

describe('syncState of Moony cloud', () => {
  it('names an ended access, and keeps "paused" for an own server that blocked the person', () => {
    const hosted = status('paused', 'lapsed', now - D);
    expect(syncState(hosted, now)).toMatchObject({
      state: 'server',
      kind: 'accessEnded',
      tone: 'stale',
      labelKey: 'indicator.accessEnded',
      rowKey: 'phone.row.accessEnded',
      // Its notice (`HostedAccessNotice`) stands in place of the panel
      open: [],
      action: 'none',
    });
    expect(syncState({ ...hosted, ownServer: true }, now)?.kind).toBe('paused');
  });

  it('names it on a device that only reads, from the vault end', () => {
    const reading = { ...status('idle', null, now - 60), paidUntil: now - D };
    expect(syncState(reading, now)?.kind).toBe('accessEnded');
    expect(syncState({ ...reading, paidUntil: now + D }, now)?.kind).toBe('synced');
  });

  // Ruling H10: the ended access comes after what needs the person on this device
  it.each(['vaultGone', 'unauthorized', 'keyNotGiven', 'newerSchema', 'captureBroken'] as const)(
    'does not hide %s',
    (problem) => {
      const both = { ...status('paused', problem, now - 60), paidUntil: now - D };
      expect(syncState(both, now)?.kind).not.toBe('accessEnded');
      expect(syncState({ ...both, problem: 'lapsed' }, now)?.kind).toBe('accessEnded');
    }
  );

  it('is shown over a running round and over waiting attachments', () => {
    const ended = { paidUntil: now - D };
    expect(syncState({ ...status('syncing', null, now - 60), ...ended }, now)?.kind).toBe(
      'accessEnded'
    );
    const waiting = status('idle', null, now - 60, null, { waitingUpload: 2 });
    expect(syncState({ ...waiting, ...ended }, now)?.kind).toBe('accessEnded');
  });
});
