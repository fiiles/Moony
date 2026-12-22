import { describe, expect, it } from 'vitest';
import { dataStatus, type DataStatusInput } from './data-status';
import type { SyncStatus } from '@shared/schema';
import { syncState, type SyncStateView } from './sync-state';

const sync = (kind: SyncStateView['kind'], tone: SyncStateView['tone']): SyncStateView => ({
  kind,
  tone,
  labelKey: `indicator.${kind}`,
  rowKey: `phone.row.${kind}`,
  days: 0,
  ageFrom: null,
  state: tone === 'stale' ? 'repair' : tone === 'fresh' ? 'ok' : 'waiting',
  title: null,
  open: [],
  details: [],
  action: 'none',
  remove: null,
});

const calm: DataStatusInput = {
  pricesStale: false,
  sync: null,
  loadingHistory: false,
  recalculating: false,
  historyUnsettled: false,
};

describe('dataStatus', () => {
  it('is fresh when nothing is wrong or running', () => {
    expect(dataStatus(calm)).toEqual({ tone: 'fresh', label: { kind: 'fresh' } });
    expect(dataStatus({ ...calm, sync: sync('synced', 'fresh') })).toEqual({
      tone: 'fresh',
      label: { kind: 'fresh' },
    });
  });

  it('names documents and photos waiting for room while sync itself reads calm', () => {
    const synced = sync('synced', 'fresh');
    expect(dataStatus({ ...calm, sync: synced, attachmentsWaitForRoom: true })).toEqual({
      tone: 'stale',
      label: { kind: 'attachmentsWaitForRoom' },
    });
    // A page's own status never hides it
    expect(
      dataStatus({ ...calm, sync: synced, attachmentsWaitForRoom: true, page: { text: 'X' } })
    ).toEqual({ tone: 'stale', label: { kind: 'attachmentsWaitForRoom' } });
    // A stale sync state already names a problem: the room is not counted twice
    const broken = sync('repair', 'stale');
    expect(dataStatus({ ...calm, sync: broken, attachmentsWaitForRoom: true }).label).toEqual({
      kind: 'sync',
      sync: broken,
    });
    // Sync off: nothing to say
    expect(dataStatus({ ...calm, attachmentsWaitForRoom: true })).toEqual({
      tone: 'fresh',
      label: { kind: 'fresh' },
    });
  });

  it('names a single problem', () => {
    expect(dataStatus({ ...calm, pricesStale: true })).toEqual({
      tone: 'stale',
      label: { kind: 'pricesStale' },
    });
    const broken = sync('unreachableLong', 'stale');
    expect(dataStatus({ ...calm, sync: broken })).toEqual({
      tone: 'stale',
      label: { kind: 'sync', sync: broken },
    });
  });

  // The views `syncState` really gives, so the top bar follows the six states
  const DAY = 86_400;
  const now = 20_000 * DAY + 3600;
  const viewOf = (over: Partial<SyncStatus>): SyncStateView => {
    const view = syncState(
      {
        phase: 'error',
        problem: null,
        lastSuccessAt: now - 2 * DAY,
        syncEnabledAt: null,
        ownServer: true,
        ownChangeFinishing: false,
        removalPending: false,
        firstUpload: false,
        syncingSince: null,
        waitingForRemover: null,
        rejoinBy: null,
        paidUntil: null,
        missedChanges: null,
        problemSince: null,
        repairDidNotHelp: false,
        attachments: { waitingUpload: 0, problem: null },
        ...over,
      } as SyncStatus,
      now
    );
    if (!view) throw new Error('sync is on in these cases');
    return view;
  };

  it('is not red while sync only waits: Moony carries on by itself', () => {
    const waiting: Partial<SyncStatus>[] = [
      { problem: 'offline' },
      { problem: 'relayError' },
      { phase: 'waiting', problem: 'gap' },
      { phase: 'waiting', problem: 'clockAhead' },
      { phase: 'waiting', problem: 'keyChangeWaiting' },
      { problem: 'secureStorage' },
      { problem: 'internal', problemSince: now - 3600 },
    ];
    for (const over of waiting) {
      const view = viewOf(over);
      expect(dataStatus({ ...calm, sync: view }), String(over.problem)).toEqual({
        tone: 'neutral',
        label: { kind: 'sync', sync: view },
      });
      // …and is no problem to count beside another
      expect(dataStatus({ ...calm, pricesStale: true, sync: view }).label).toEqual({
        kind: 'pricesStale',
      });
      // A page's own status stands before it
      expect(dataStatus({ ...calm, sync: view, page: { text: 'Příští platba 1. 12.' } })).toEqual({
        tone: 'neutral',
        label: { kind: 'page', text: 'Příští platba 1. 12.' },
      });
    }
  });

  it('is red once sync needs the person, on every page', () => {
    const needs: Partial<SyncStatus>[] = [
      { problem: 'newerSchema' },
      { problem: 'keyNotGiven' },
      { problem: 'captureBroken' },
      { problem: 'quarantined' },
      { problem: 'quarantined', repairDidNotHelp: true },
      { problem: 'internal', problemSince: now - 2 * DAY },
      { problem: 'offline', lastSuccessAt: now - 9 * DAY },
      { problem: 'quotaExceeded' },
      { problem: 'lapsed' },
      {
        phase: 'waiting',
        problem: 'keyChangeWaiting',
        waitingForRemover: { by: 'Mac', since: now - 2 * DAY, removable: null, lastResort: false },
      },
    ];
    for (const over of needs) {
      const view = viewOf(over);
      expect(dataStatus({ ...calm, sync: view }), String(over.problem)).toEqual({
        tone: 'stale',
        label: { kind: 'sync', sync: view },
      });
      expect(dataStatus({ ...calm, sync: view, page: { text: 'Příští platba 1. 12.' } }).tone).toBe(
        'stale'
      );
      expect(dataStatus({ ...calm, pricesStale: true, sync: view }).label).toEqual({
        kind: 'problems',
        count: 2,
      });
    }
  });

  it('counts two problems', () => {
    expect(dataStatus({ ...calm, pricesStale: true, sync: sync('repair', 'stale') })).toEqual({
      tone: 'stale',
      label: { kind: 'problems', count: 2 },
    });
  });

  it('lets a problem win over the page status', () => {
    expect(
      dataStatus({ ...calm, sync: sync('paused', 'stale'), page: { text: 'Příští platba' } }).tone
    ).toBe('stale');
  });

  it('shows the page status over work in progress and the fresh state', () => {
    const page = { text: 'Příští platba 1. 12.', tone: 'neutral' as const };
    expect(
      dataStatus({ ...calm, recalculating: true, sync: sync('syncing', 'neutral'), page })
    ).toEqual({ tone: 'neutral', label: { kind: 'page', text: page.text } });
    expect(dataStatus({ ...calm, page: { text: 'Hotovo', tone: 'fresh' } }).tone).toBe('fresh');
    expect(dataStatus({ ...calm, page: { text: 'Bez tónu' } }).tone).toBe('neutral');
  });

  it('shows work in progress as neutral, history first', () => {
    expect(dataStatus({ ...calm, loadingHistory: true, recalculating: true }).label).toEqual({
      kind: 'loadingHistory',
    });
    expect(dataStatus({ ...calm, recalculating: true, sync: sync('syncing', 'neutral') })).toEqual({
      tone: 'neutral',
      label: { kind: 'recalculating' },
    });
    const running = sync('syncing', 'neutral');
    expect(dataStatus({ ...calm, sync: running })).toEqual({
      tone: 'neutral',
      label: { kind: 'sync', sync: running },
    });
  });

  it('names a history that waits for its recalculation after the running work', () => {
    expect(dataStatus({ ...calm, historyUnsettled: true })).toEqual({
      tone: 'neutral',
      label: { kind: 'historyUnsettled' },
    });
    expect(dataStatus({ ...calm, historyUnsettled: true, recalculating: true }).label).toEqual({
      kind: 'recalculating',
    });
    expect(
      dataStatus({ ...calm, historyUnsettled: true, sync: sync('syncing', 'neutral') }).label
    ).toEqual({ kind: 'historyUnsettled' });
    expect(dataStatus({ ...calm, historyUnsettled: true, pricesStale: true }).label).toEqual({
      kind: 'pricesStale',
    });
  });
});
