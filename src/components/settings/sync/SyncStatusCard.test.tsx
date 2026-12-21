import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HeldGapView, SyncStatus } from '@shared/schema';
import { SyncStatusCard } from './SyncStatusCard';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      `${key}|${Object.values(values ?? {}).join('|')}`,
  }),
}));
vi.mock('wouter', () => ({ Link: () => null }));
vi.mock('@/lib/use-format', () => ({
  useFormat: () => ({ date: () => 'D', dateTime: () => 'DT', locale: 'en' }),
}));
const heldGaps = vi.hoisted(() => ({ data: undefined as HeldGapView[] | undefined }));
vi.mock('@/hooks/use-device-sync', () => ({ useHeldGaps: () => heldGaps }));
vi.mock('@/hooks/use-device-sync-mutations', () => ({
  useDeviceSyncMutations: () => ({ syncNow: { mutateAsync: vi.fn(), isPending: false } }),
}));
vi.mock('@/hooks/use-attachments-status-text', () => ({
  useAttachmentsStatusText: () => ({ waiting: null, failedUpload: null, problem: null }),
}));
vi.mock('@/hooks/use-updater', () => ({
  useUpdater: () => ({ status: 'idle', update: null, showPrompt: () => undefined }),
}));
vi.mock('@/hooks/use-access-text', () => ({
  useAccessText: () => ({ notice: () => ({ title: '', body: '' }) }),
}));
vi.mock('@/components/settings/sync/ChangeServerDialog', () => ({
  ChangeServerDialog: () => null,
}));
vi.mock('@/components/settings/sync/HostedAccessNotice', () => ({
  HostedAccessNotice: () => null,
}));
vi.mock('@/components/settings/sync/HostedAccessRow', () => ({ HostedAccessRow: () => null }));
vi.mock('@/components/settings/sync/KitRow', () => ({ KitRow: () => null }));
vi.mock('@/components/settings/sync/NoticeList', () => ({ NoticeList: () => null }));
vi.mock('@/components/settings/sync/SyncRepairDialogs', () => ({
  RepairDeviceDialog: () => null,
}));
vi.mock('@/components/settings/sync/RemoveDeviceDialog', () => ({
  RemoveDeviceDialog: () => null,
}));
vi.mock('@/components/settings/sync/RejoinDialog', () => ({ RejoinDialog: () => null }));
vi.mock('@/components/settings/sync/TurnOffSyncDialog', () => ({ TurnOffSyncDialog: () => null }));

const DAY = 86_400;
const now = Math.floor(Date.now() / 1000);

function status(over: Partial<SyncStatus> = {}): SyncStatus {
  return {
    phase: 'idle',
    problem: null,
    lastSuccessAt: now - 240,
    pendingChanges: 0,
    serverAddress: null,
    serverInsecure: false,
    clockAheadUntil: null,
    ownServer: true,
    ownChangeFinishing: false,
    removalPending: false,
    firstUpload: false,
    syncingSince: null,
    syncEnabledAt: null,
    paidUntil: null,
    missedChanges: null,
    problemSince: null,
    repairDidNotHelp: false,
    waitingForRemover: null,
    rejoinBy: null,
    attachments: {
      waitingUpload: 0,
      waitingUploadBytes: 0,
      notHere: 0,
      notOnServer: 0,
      failed: 0,
      notOnDevice: 0,
      failedUpload: 0,
      problem: null,
    },
    ...over,
  } as SyncStatus;
}

const render = (s: SyncStatus) =>
  renderToStaticMarkup(<SyncStatusCard status={s} onRejoin={() => undefined} />);

function gap(over: Partial<HeldGapView> = {}): HeldGapView {
  return {
    deviceId: '02'.repeat(16),
    deviceName: 'iPhone',
    kind: 'missing',
    missingChanges: 2,
    since: now - 2 * DAY,
    skipsAt: now + DAY,
    datedAt: null,
    ...over,
  };
}

const buttons = (html: string) => html.match(/<button[^>]*>.*?<\/button>/g) ?? [];
/** Every button but the "Podrobnosti" toggle. */
const actions = (html: string) => buttons(html).filter((b) => !b.includes('details.toggle'));

describe('SyncStatusCard, in order', () => {
  it('shows the label, no sentence, and "Sync now"', () => {
    const html = render(status());
    expect(html).toContain('indicator.synced|');
    expect(html).not.toContain('sync-state-problem');
    expect(html).not.toContain('sync-state-sentence');
    expect(html).not.toContain('sync-panel');
    expect(html).not.toContain('details.toggle');
    expect(actions(html)).toHaveLength(1);
    expect(html).toContain('status.syncNow|');
  });

  it('says a clock ran ahead as a quiet line, not a box', () => {
    const html = render(status({ clockAheadUntil: now + 40 * DAY }));
    expect(html).toContain('data-testid="sync-clock-ahead"');
    expect(html).toContain('status.clockAhead|D');
    expect(html).not.toContain('role="alert"');
  });
});

describe('SyncStatusCard, waiting', () => {
  afterEach(() => {
    heldGaps.data = undefined;
  });

  it('names the device of a held change in one sentence and offers nothing', () => {
    heldGaps.data = [gap()];
    const html = render(status({ phase: 'waiting', problem: 'gap' }));
    expect(html).toContain('indicator.waitingDevice|');
    expect(html).toContain('status.wait.heldChanges|iPhone');
    // Neutral: Moony waits, the person does nothing
    expect(html).not.toContain('sync-state-problem');
    expect(html).not.toContain('role="alert"');
    expect(actions(html)).toHaveLength(0);
    expect(html).not.toContain('skip');
    // What is held and until when waits behind "Podrobnosti"
    expect(html).toContain('details.toggle|');
    expect(html).not.toContain('details.heldUntil');
  });

  it('asks to check the clock of a device whose change is held for its date', () => {
    heldGaps.data = [gap({ kind: 'ahead', datedAt: 4_000_000_000 })];
    const html = render(status({ phase: 'waiting', problem: 'clockAhead' }));
    expect(html).toContain('status.wait.heldDate|iPhone');
    expect(actions(html)).toHaveLength(0);
  });

  it('shows the general sentence while the list of held changes loads', () => {
    for (const problem of ['gap', 'clockAhead'] as const) {
      const html = render(status({ phase: 'waiting', problem }));
      expect(html).toContain('status.problem.gap|');
      expect(actions(html)).toHaveLength(0);
    }
  });

  it('says the server is out of reach without red, and offers to try again', () => {
    const html = render(status({ phase: 'paused', problem: 'offline', lastSuccessAt: now - DAY }));
    expect(html).toContain('indicator.unreachable|');
    expect(html).toContain('status.unreachableNote|');
    expect(html).not.toContain('sync-state-problem');
    expect(html).not.toContain('sync-panel');
    expect(actions(html)).toHaveLength(1);
    expect(html).toContain('pairing.tryAgain|');
  });

  it('offers no round while this device finishes its own change of the device list', () => {
    const html = render(
      status({ phase: 'waiting', problem: 'keyChangeWaiting', ownChangeFinishing: true })
    );
    expect(html).toContain('indicator.removing|');
    expect(html).toContain('status.wait.ownChange|');
    expect(actions(html)).toHaveLength(0);
  });
});

describe('SyncStatusCard, a state that needs the person', () => {
  it('puts the sentence and the one button in the panel, and keeps the row to the red label', () => {
    const html = render(status({ phase: 'error', problem: 'quarantined' }));
    expect(html).toContain('data-testid="sync-panel"');
    expect(html).toContain('data-testid="sync-state-problem"');
    expect(html).toContain('indicator.repair|');
    expect(html.match(/problem\.repair\.incoming\|/g)).toHaveLength(1);
    expect(html).not.toContain('sync-state-sentence');
    // The repair, and no "Sync now" beside it
    expect(actions(html)).toHaveLength(1);
    expect(html).toContain('repair.button|');
    expect(html).not.toContain('status.syncNow');
    // One "Podrobnosti", under the panel
    expect(html.match(/details\.toggle\|/g)).toHaveLength(1);
  });

  it('keeps "Sync now" for an ended Moony cloud access, whose notice stands in for the panel', () => {
    const html = render(status({ phase: 'paused', problem: 'lapsed', ownServer: false }));
    expect(html).toContain('indicator.accessEnded|');
    expect(html).toContain('data-testid="sync-state-problem"');
    expect(html).not.toContain('sync-panel');
    expect(actions(html)).toHaveLength(1);
  });
});

describe('SyncStatusCard, the missed-changes line', () => {
  it('says for a month that this device went on without some changes', () => {
    expect(render(status({ missedChanges: { skippedAt: now - 2 * DAY } }))).toContain(
      'data-testid="sync-missed-changes"'
    );
    const old = render(status({ missedChanges: { skippedAt: now - 31 * DAY } }));
    expect(old).not.toContain('sync-missed-changes');
    // …and keeps it behind "Podrobnosti" after that
    expect(old).toContain('details.toggle|');
  });
});
