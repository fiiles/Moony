import { describe, expect, it } from 'vitest';
import type {
  SpaceTaker,
  StorageOverview,
  SyncAttachments,
  SyncHostedAccess,
  SyncServerUsage,
  SyncStatus,
} from '@shared/schema';
import {
  NEAR_PERCENT,
  activeSyncStatus,
  STORAGE_NOTICE_IDS,
  filterTakers,
  freeKey,
  serverFigure,
  serverLevel,
  serverNoteKey,
  storageActions,
  storageNoticeKey,
  storageParts,
  storageSegments,
  takerChips,
  takerPath,
  usagePercent,
} from './storage-overview';

const attachments = (a: Partial<SyncAttachments> = {}): SyncAttachments => ({
  waitingUpload: 0,
  waitingUploadBytes: 0,
  notHere: 0,
  notOnServer: 0,
  failed: 0,
  notOnDevice: 0,
  failedUpload: 0,
  problem: null,
  ...a,
});

const usage = (u: Partial<SyncServerUsage> = {}): SyncServerUsage => ({
  usedBytes: 100,
  limitBytes: 1000,
  limitScope: 'profileAttachments',
  ...u,
});

const taker = (t: Partial<SpaceTaker>): SpaceTaker => ({
  id: 'x',
  kind: 'photos',
  name: null,
  date: 0,
  bytes: 1,
  photos: 1,
  ownerId: 're-1',
  ownerName: 'Byt',
  ...t,
});

const overview: StorageOverview = {
  totalBytes: 1000,
  databaseBytes: 100,
  photos: { bytes: 600, items: 12, groups: 2 },
  realEstateDocuments: { bytes: 0, items: 0, groups: 0 },
  insuranceDocuments: { bytes: 200, items: 3, groups: 0 },
  backupBytes: 100,
  backups: [],
};

describe('usagePercent', () => {
  it('floors to whole percent and stays within 0–100', () => {
    expect(usagePercent(150, 300)).toBe(50);
    expect(usagePercent(299, 300)).toBe(99);
    expect(usagePercent(300, 300)).toBe(100);
    expect(usagePercent(301, 300)).toBe(100);
    expect(usagePercent(0, 300)).toBe(0);
    expect(usagePercent(1, 0)).toBe(100);
    expect(usagePercent(29, 100)).toBe(29);
    expect(usagePercent(7999, 10000)).toBe(79);
  });
});

describe('serverLevel', () => {
  it('is full only when the engine says documents and photos wait for room', () => {
    const full = attachments({ problem: 'noRoom', waitingUpload: 2 });
    expect(serverLevel(usage(), full)).toBe('full');
    expect(serverLevel(null, full)).toBe('full');
    expect(serverLevel(undefined, full)).toBe('full');
    expect(serverLevel(usage({ usedBytes: 1000 }), attachments({ problem: 'noRoom' }))).toBe(
      'near'
    );
  });

  it('is near from 80 % of a known limit', () => {
    expect(NEAR_PERCENT).toBe(80);
    expect(serverLevel(usage({ usedBytes: 799 }), attachments())).toBe('ok');
    expect(serverLevel(usage({ usedBytes: 800 }), attachments())).toBe('near');
    expect(serverLevel(usage({ limitBytes: null, usedBytes: 10_000 }), attachments())).toBe('ok');
    expect(serverLevel(undefined, attachments())).toBe('ok');
    expect(serverLevel(usage({ usedBytes: 7999, limitBytes: 10000 }), attachments())).toBe('ok');
    expect(serverLevel(usage({ usedBytes: 0, limitBytes: 0 }), attachments())).toBe('near');
    expect(serverLevel(usage({ usedBytes: 900 }), undefined)).toBe('near');
  });
});

describe('server figure and notes', () => {
  it('names the figure for each level', () => {
    expect(serverFigure(usage({ limitBytes: null }), 'ok')).toEqual({
      key: 'storage.server.noLimit',
      percent: null,
    });
    expect(serverFigure(usage(), 'full')).toEqual({ key: 'storage.server.full', percent: 100 });
    expect(serverFigure(usage({ usedBytes: 850 }), 'near')).toEqual({
      key: 'storage.server.used',
      percent: 85,
    });
  });

  it('explains what the limit counts, only when there is one', () => {
    expect(serverNoteKey(usage())).toBe('storage.server.profileNote');
    expect(serverNoteKey(usage({ limitScope: 'person' }))).toBe('storage.server.personNote');
    expect(serverNoteKey(usage({ limitBytes: null }))).toBeNull();
  });

  it('asks for more room on an own server, whichever limit is reported', () => {
    // own server: both kinds of limit keep the advice to ask whoever runs it
    expect(freeKey(true)).toBe('storage.full.freeProfile');
    // any other server: only how much to free
    expect(freeKey(false)).toBe('storage.full.freePerson');
  });
});

describe('storage parts', () => {
  it('lists every part and draws only the ones with bytes', () => {
    expect(storageParts(overview).map((p) => p.key)).toEqual([
      'photos',
      'realEstateDocuments',
      'insuranceDocuments',
      'database',
      'backups',
    ]);
    expect(storageSegments(overview)).toEqual([
      { key: 'photos', bytes: 600, share: 0.6 },
      { key: 'insuranceDocuments', bytes: 200, share: 0.2 },
      { key: 'database', bytes: 100, share: 0.1 },
      { key: 'backups', bytes: 100, share: 0.1 },
    ]);
    expect(storageSegments({ ...overview, totalBytes: 0 }).every((s) => s.share === 0)).toBe(true);
  });
});

describe('what takes space', () => {
  const takers = [
    taker({ id: 'd1', kind: 'realEstateDocument', bytes: 1000 }),
    taker({ id: 'b1', kind: 'photos', bytes: 530 }),
    taker({ id: 'i1', kind: 'insuranceDocument', bytes: 50 }),
    taker({ id: 'd0', kind: 'realEstateDocument', bytes: 70 }),
  ];

  it('filters by kind and keeps the order', () => {
    expect(filterTakers(takers, 'all').map((t) => t.id)).toEqual(['d1', 'b1', 'i1', 'd0']);
    expect(filterTakers(takers, 'realEstateDocument').map((t) => t.id)).toEqual(['d1', 'd0']);
  });

  it('offers a chip per kind present, after All', () => {
    expect(takerChips(takers)).toEqual([
      { filter: 'all', bytes: 1650 },
      { filter: 'photos', bytes: 530 },
      { filter: 'realEstateDocument', bytes: 1070 },
      { filter: 'insuranceDocument', bytes: 50 },
    ]);
    expect(takerChips([takers[2]])).toEqual([
      { filter: 'all', bytes: 50 },
      { filter: 'insuranceDocument', bytes: 50 },
    ]);
    expect(takerChips([])).toEqual([{ filter: 'all', bytes: 0 }]);
  });

  it('opens the place where the item is deleted as usual', () => {
    expect(takerPath(taker({ kind: 'photos', ownerId: 're 1' }))).toBe(
      '/real-estate/re%201?tab=gallery'
    );
    expect(takerPath(taker({ kind: 'realEstateDocument', ownerId: 're-1' }))).toBe(
      '/real-estate/re-1?tab=documents'
    );
    expect(takerPath(taker({ kind: 'photos', ownerId: 're/1?#' }))).toBe(
      '/real-estate/re%2F1%3F%23?tab=gallery'
    );
    expect(takerPath(taker({ kind: 'insuranceDocument', ownerId: 'pol-1' }))).toBe(
      '/insurance/pol-1'
    );
  });
});

describe('storageNoticeKey', () => {
  const status = (
    phase: SyncStatus['phase'],
    a: Partial<SyncAttachments> = {}
  ): Pick<SyncStatus, 'phase' | 'attachments'> => ({ phase, attachments: attachments(a) });

  it('changes only when the edge could have moved', () => {
    expect(storageNoticeKey(undefined)).toBeNull();
    expect(storageNoticeKey(status('off'))).toBe('off');
    expect(storageNoticeKey(status('settingUp'))).toBe('off');
    expect(storageNoticeKey(status('idle', { problem: 'noRoom', waitingUpload: 3 }))).toBe('full');
    expect(storageNoticeKey(status('idle', { waitingUpload: 3 }))).toBe('waiting');
    expect(storageNoticeKey(status('syncing'))).toBe('clear');
    expect(storageNoticeKey(status('idle', { problem: 'noRoom' }))).toBe('clear');
  });

  it('keeps the status only while sync is on and the feature is available', () => {
    const on = status('idle') as SyncStatus;
    expect(activeSyncStatus(true, on)).toBe(on);
    expect(activeSyncStatus(false, on)).toBeUndefined();
    expect(activeSyncStatus(true, undefined)).toBeUndefined();
    expect(activeSyncStatus(true, status('off') as SyncStatus)).toBeUndefined();
    expect(activeSyncStatus(true, status('settingUp') as SyncStatus)).toBeUndefined();
  });

  it('gives the two notices fixed ids the plugin takes', () => {
    const ids = Object.values(STORAGE_NOTICE_IDS);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(Number.isInteger(id) && id > 0 && id <= 0x7fffffff).toBe(true);
    }
  });
});

describe('storageActions', () => {
  const offers = { vouchers: true, payments: true };
  const plans = [
    {
      plan: 'basic',
      planId: 'basic',
      bytes: 1_000_000,
      monthly: 100,
      yearly: 1000,
      currency: 'EUR',
      trialDays: 14,
    },
    {
      plan: 'plus',
      planId: 'plus',
      bytes: 5_000_000,
      monthly: 200,
      yearly: 2000,
      currency: 'EUR',
      trialDays: 14,
    },
  ] as const;
  const access = (a: Partial<SyncHostedAccess>): SyncHostedAccess => ({
    connected: true,
    source: 'paid',
    plan: 'basic',
    planId: 'basic',
    state: 'active',
    endsAt: null,
    deletesAt: null,
    quotaBytes: 1_000_000,
    interval: 'monthly',
    renewsAt: null,
    retryUntil: null,
    ...a,
  });
  const input = (a: Partial<Parameters<typeof storageActions>[0]>) => ({
    ownServer: false,
    level: 'full' as const,
    offers,
    shell: 'desktop' as const,
    access: access({}),
    plans: [...plans],
    ...a,
  });

  it('offers a larger plan to a running paid plan that has one, else only freeing space', () => {
    expect(storageActions(input({}))).toEqual({
      key: 'storage.hosted.larger',
      actions: ['changePlan'],
    });
    expect(
      storageActions(
        input({ access: access({ plan: 'plus', planId: 'plus', quotaBytes: 5_000_000 }) })
      )
    ).toEqual({ key: 'storage.hosted.free', actions: [] });
    expect(storageActions(input({ access: access({ state: 'pastDue' }) }))).toEqual({
      key: 'storage.hosted.free',
      actions: [],
    });
    expect(storageActions(input({ offers: { vouchers: true, payments: false } }))).toEqual({
      key: 'storage.hosted.free',
      actions: [],
    });
  });

  it('keeps the voucher line for a gift and adds buying where it is possible', () => {
    expect(
      storageActions(
        input({ access: access({ source: 'gift', interval: null, endsAt: 2_000_000_000 }) })
      )
    ).toEqual({ key: 'storage.hosted.more', actions: ['redeem', 'subscribe'] });
    expect(
      storageActions(input({ access: access({ source: 'gift', interval: null, endsAt: null }) }))
    ).toEqual({ key: 'storage.hosted.more', actions: ['redeem'] });
    expect(storageActions(input({ access: undefined }))).toEqual({
      key: 'storage.hosted.more',
      actions: ['redeem'],
    });
  });

  it('states the free-space line and no action for a running paid plan without payments', () => {
    // no voucher on a running paid plan, so this is not part 1's voucher line
    expect(storageActions(input({ offers: { vouchers: true, payments: false } }))).toEqual({
      key: 'storage.hosted.free',
      actions: [],
    });
  });

  it('offers nothing that buys while the plans are unknown', () => {
    const gift = access({ source: 'gift', interval: null, endsAt: 2_000_000_000 });
    expect(storageActions(input({ access: gift, plans: [] }))).toEqual({
      key: 'storage.hosted.more',
      actions: ['redeem'],
    });
    expect(storageActions(input({ plans: [] }))).toEqual({
      key: 'storage.hosted.free',
      actions: [],
    });
  });

  it('is exactly part 1 when payments are not offered', () => {
    const gift = access({ source: 'gift', interval: null, endsAt: 2_000_000_000 });
    expect(
      storageActions(input({ access: gift, offers: { vouchers: true, payments: false } }))
    ).toEqual({ key: 'storage.hosted.more', actions: ['redeem'] });
  });

  it('says nothing on an own server, below the notice, without the hosted flag, or on the phone', () => {
    expect(storageActions(input({ ownServer: true }))).toBeNull();
    expect(storageActions(input({ level: 'ok' }))).toBeNull();
    expect(storageActions(input({ offers: { vouchers: false, payments: false } }))).toBeNull();
    expect(storageActions(input({ shell: 'phone' }))).toBeNull();
    expect(storageActions(input({ level: 'near' }))?.key).toBe('storage.hosted.larger');
  });
});
