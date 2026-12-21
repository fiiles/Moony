import { describe, expect, it } from 'vitest';
import type { SyncAttachments, SyncPhase, SyncProblem, SyncStatus } from '@shared/schema';
import {
  isRecentlyOutOfReach,
  serverOutOfReach,
  statusPopoverLines,
  syncAge,
  syncProblemState,
  syncState,
} from './sync-state';
import type { SyncAgeKey, SyncStateKind, SyncTone } from './sync-state';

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

describe('syncState', () => {
  it('maps the spec rows', () => {
    const rows: [SyncStatus | undefined, SyncStateKind | null, SyncTone | null][] = [
      [undefined, null, null],
      [status('off'), null, null],
      [status('settingUp'), null, null],
      [status('idle', null, now - 240), 'synced', 'fresh'],
      [status('syncing'), 'syncing', 'neutral'],
      // A retry round keeps the out-of-reach state: no flicker back to "syncing" between rounds
      [status('syncing', 'offline', now - 30 * D), 'unreachableLong', 'stale'],
      [status('syncing', 'offline', now - D), 'unreachable', 'stale'],
      [status('syncing', 'relayError', now - D), 'unreachable', 'stale'],
      [status('syncing', null, now - 30 * D), 'syncing', 'neutral'],
      [status('idle', null, now - 30 * D), 'synced', 'fresh'],
      [status('waiting', null, now - 30 * D), 'waiting', 'stale'],
      // Out of reach is a problem from the first failed round (owner, 2026-11-17)
      [status('paused', 'offline', now - 6 * D), 'unreachable', 'stale'],
      [status('idle', 'offline', now - 60), 'unreachable', 'stale'],
      [status('paused', 'offline', now - 7 * D), 'unreachableLong', 'stale'],
      [status('error', 'relayError', now - D), 'unreachable', 'stale'],
      [status('paused', 'rateLimited', now - D), 'unreachable', 'stale'],
      [status('waiting', 'gap', now), 'waiting', 'stale'],
      [status('waiting', 'clockAhead', now), 'waiting', 'stale'],
      [{ ...status('paused', 'lapsed', now), ownServer: true }, 'paused', 'stale'],
      [status('paused', null, now), 'paused', 'stale'],
      [status('error', 'internal', now), 'error', 'stale'],
      [status('error', 'captureBroken', now), 'error', 'stale'],
    ];
    for (const [input, kind, tone] of rows) {
      const view = syncState(input, now);
      expect(view?.kind ?? null, JSON.stringify(input)).toBe(kind);
      expect(view?.tone ?? null).toBe(tone);
    }
  });

  it('switches to stale on the seventh UTC day', () => {
    const lateOnDay = 20_000 * D - 60; // 23:59 of the day before `now`'s day
    expect(syncState(status('paused', 'offline', lateOnDay - 5 * D), 20_000 * D + 60)?.kind).toBe(
      'unreachable'
    );
    expect(
      syncState(status('paused', 'offline', lateOnDay - 6 * D), 20_000 * D + 60)
    ).toMatchObject({
      kind: 'unreachableLong',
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

  it('keys the labels and the age by kind', () => {
    expect(syncState(status('idle', null, now - 240), now)).toMatchObject({
      labelKey: 'indicator.synced',
      rowKey: 'phone.row.synced',
      ageFrom: now - 240,
    });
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
      [status('waiting', 'gap', now, null, waiting), 'waiting'],
      [{ ...status('paused', 'lapsed', now, null, waiting), ownServer: true }, 'paused'],
      [status('error', 'internal', now, null, waiting), 'error'],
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

describe('isRecentlyOutOfReach', () => {
  const two = now - 2 * D;
  it('holds for a transient problem under 7 days, whatever the phase', () => {
    expect(isRecentlyOutOfReach(status('syncing', 'offline', two), now)).toBe(true);
    expect(isRecentlyOutOfReach(status('idle', 'offline', two), now)).toBe(true);
    expect(isRecentlyOutOfReach(status('paused', 'offline', two), now)).toBe(true);
    expect(isRecentlyOutOfReach(status('syncing', 'relayError', two), now)).toBe(true);
    expect(isRecentlyOutOfReach(status('idle', 'rateLimited', two), now)).toBe(true);
  });
  it('does not hold after 7 days, even while a round runs', () => {
    expect(isRecentlyOutOfReach(status('syncing', 'offline', now - 8 * D), now)).toBe(false);
  });
  it('does not hold for other problems or none', () => {
    expect(isRecentlyOutOfReach(status('paused', 'lapsed', two), now)).toBe(false);
    expect(isRecentlyOutOfReach(status('waiting', 'gap', now - 30 * D), now)).toBe(false);
    expect(isRecentlyOutOfReach(status('idle', null, two), now)).toBe(false);
  });
  it('counts from enabledAt without a success, and never a negative day count', () => {
    expect(isRecentlyOutOfReach(status('idle', 'offline', null, now - 9 * D), now)).toBe(false);
    expect(isRecentlyOutOfReach(status('idle', 'offline', null, null), now)).toBe(true);
    expect(isRecentlyOutOfReach(status('idle', 'offline', now + 5 * D), now)).toBe(true);
    expect(isRecentlyOutOfReach(status('idle', 'lapsed', now + 5 * D), now)).toBe(false);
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

describe('the key-change states', () => {
  const withStatus = (base: SyncStatus, over: Partial<SyncStatus>): SyncStatus => ({
    ...base,
    ...over,
  });

  it('reads a running removal, the first upload and a slow round', () => {
    const syncing = status('syncing');
    expect(syncState(withStatus(syncing, { removalPending: true }), now)?.kind).toBe('removing');
    expect(
      syncState(withStatus(syncing, { firstUpload: true, syncingSince: now - 600 }), now)?.kind
    ).toBe('firstUpload');
    expect(syncState(withStatus(syncing, { syncingSince: now - 61 }), now)).toMatchObject({
      kind: 'syncingLong',
      tone: 'neutral',
      labelKey: 'indicator.syncingLong',
      rowKey: 'phone.row.syncingLong',
    });
    expect(syncState(withStatus(syncing, { syncingSince: now - 60 }), now)?.kind).toBe('syncing');
    expect(syncState(withStatus(syncing, { syncingSince: null }), now)?.kind).toBe('syncing');
  });

  it('lets the server out of reach win over a removal, the first upload and a slow round', () => {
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
    expect(
      syncState(withStatus(status('idle', 'offline', now - D), { firstUpload: true }), now)?.kind
    ).toBe('unreachable');
  });

  it('says the first copy is going up while idle too', () => {
    expect(syncState(withStatus(status('idle', null, now), { firstUpload: true }), now)?.kind).toBe(
      'firstUpload'
    );
  });

  it('reads keyRotated as ordinary syncing until a confirmation is awaited for a day', () => {
    expect(syncState(status('error', 'keyRotated', now), now)?.kind).toBe('syncing');
    const waiting = withStatus(status('error', 'keyRotated', now), {
      waitingForRemover: { by: 'Mac', since: now - 2 * D, removable: null, lastResort: false },
    });
    expect(syncState(waiting, now)?.kind).toBe('error');
  });

  it('makes the three rejoin problems one state, with the device that changed the key', () => {
    for (const problem of ['keyNotGiven', 'keyChangeUnverified'] as const) {
      expect(
        syncProblemState(withStatus(status('error', problem), { rejoinBy: 'Tablet' }))
      ).toEqual({
        kind: 'rejoin',
        by: 'Tablet',
        since: null,
      });
    }
    expect(
      syncProblemState(withStatus(status('error', 'unauthorized'), { rejoinBy: 'Tablet' }))
    ).toEqual({
      kind: 'rejoin',
      by: null,
      since: null,
    });
  });

  it('shows the waiting state beside keyChangeWaiting and keyRotated, and a rejoin wins', () => {
    const awaited = { by: 'Mac', since: now - 2 * D, removable: null, lastResort: false };
    for (const problem of ['keyChangeWaiting', 'keyRotated'] as const) {
      expect(
        syncProblemState(withStatus(status('waiting', problem), { waitingForRemover: awaited }))
      ).toEqual({
        kind: 'waitingForRemover',
        by: 'Mac',
        since: now - 2 * D,
        removable: null,
        lastResort: false,
      });
    }
    expect(syncProblemState(status('waiting', 'keyChangeWaiting'))).toBeNull();
    expect(
      syncProblemState(withStatus(status('error', 'keyNotGiven'), { waitingForRemover: awaited }))
        ?.kind
    ).toBe('rejoin');
    expect(
      syncProblemState(withStatus(status('waiting', 'gap'), { waitingForRemover: awaited }))
    ).toBeNull();
    expect(syncProblemState(undefined)).toBeNull();
  });

  it('shows the waiting state without a name, and keyRotated is no longer read as syncing, when the waited-for device has no name', () => {
    const awaited = { by: null, since: now - 3 * D, removable: null, lastResort: true };
    const nameless = withStatus(status('waiting', 'keyChangeWaiting'), {
      waitingForRemover: awaited,
    });
    expect(syncProblemState(nameless)).toEqual({
      kind: 'waitingForRemover',
      by: null,
      since: now - 3 * D,
      removable: null,
      lastResort: true,
    });
    const rotated = withStatus(status('error', 'keyRotated', now), { waitingForRemover: awaited });
    expect(syncState(rotated, now)?.kind).toBe('error');
    expect(syncProblemState(rotated)?.kind).toBe('waitingForRemover');
  });

  it('carries the removable device and the last resort into the waiting state', () => {
    const awaited = { by: 'Mac', since: now - 2 * D, removable: 'ab12', lastResort: false };
    expect(
      syncProblemState(
        withStatus(status('waiting', 'keyChangeWaiting'), { waitingForRemover: awaited })
      )
    ).toMatchObject({ removable: 'ab12', lastResort: false });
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
      kind: 'accessEnded',
      tone: 'stale',
      labelKey: 'indicator.accessEnded',
      rowKey: 'phone.row.accessEnded',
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
