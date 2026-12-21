import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HeldGapView, SyncStatus } from '@shared/schema';
import { SyncProblemAlert } from './SyncProblemAlert';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      `${key}|${Object.values(values ?? {}).join('|')}`,
  }),
}));
vi.mock('@/lib/use-format', () => ({
  useFormat: () => ({ date: () => 'D', locale: 'en' }),
}));
const heldGaps = vi.hoisted(() => ({ data: undefined as HeldGapView[] | undefined }));
vi.mock('@/hooks/use-device-sync', () => ({ useHeldGaps: () => heldGaps }));
vi.mock('@/hooks/use-device-sync-mutations', () => ({
  useDeviceSyncMutations: () => ({ syncNow: { mutateAsync: vi.fn(), isPending: false } }),
}));
vi.mock('@/components/settings/sync/SyncRepairDialogs', () => ({
  RepairDeviceDialog: () => null,
  ResyncDeviceDialog: () => null,
}));
vi.mock('@/components/settings/sync/RemoveDeviceDialog', () => ({
  RemoveDeviceDialog: () => null,
}));
vi.mock('@/components/settings/sync/RejoinDialog', () => ({ RejoinDialog: () => null }));
vi.mock('@/components/settings/sync/TurnOffSyncDialog', () => ({ TurnOffSyncDialog: () => null }));

const DAY = 86_400;
const now = Math.floor(Date.now() / 1000);

function status(over: Partial<SyncStatus>): SyncStatus {
  return {
    phase: 'waiting',
    problem: 'keyChangeWaiting',
    lastSuccessAt: now - 3 * DAY,
    waitingForRemover: { by: 'Mac', since: now - 2 * DAY, removable: null, lastResort: false },
    rejoinBy: null,
    ...over,
  } as SyncStatus;
}

const render = (s: SyncStatus) =>
  renderToStaticMarkup(<SyncProblemAlert status={s} onRejoin={() => undefined} />);

function gap(over: Partial<HeldGapView> = {}): HeldGapView {
  return {
    deviceId: '02'.repeat(16),
    deviceName: 'iPhone',
    kind: 'missing',
    missingChanges: 2,
    since: now - 20 * DAY,
    skipsAt: now - 17 * DAY,
    datedAt: null,
    ...over,
  };
}

describe('SyncProblemAlert, a held change', () => {
  afterEach(() => {
    heldGaps.data = undefined;
  });
  const held = (problem: 'gap' | 'clockAhead') =>
    status({ problem, waitingForRemover: null, ownServer: true });

  it('names the device in one sentence and offers nothing, however long it has waited', () => {
    heldGaps.data = [gap()];
    const html = render(held('gap'));
    expect(html).toContain('status.wait.heldChanges|iPhone');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('skip');
  });

  it('asks to check the clock of a device whose change is held for its date', () => {
    heldGaps.data = [gap({ kind: 'ahead', datedAt: 4_000_000_000 })];
    const html = render(held('clockAhead'));
    expect(html).toContain('status.wait.heldDate|iPhone');
    expect(html).not.toContain('<button');
  });

  it('shows the general sentence while the list of held changes loads', () => {
    for (const problem of ['gap', 'clockAhead'] as const) {
      const html = render(held(problem));
      expect(html).toContain('status.problem.gap|');
      expect(html).not.toContain('<button');
    }
  });
});

describe('SyncProblemAlert, the waiting state', () => {
  it('shows the named title and body, and offers no button when nothing can be removed here', () => {
    for (const problem of ['keyChangeWaiting', 'keyRotated'] as const) {
      const html = render(status({ problem }));
      expect(html).toContain('problem.waiting.title|Mac');
      expect(html).toContain('problem.waiting.body|Mac');
      expect(html).toContain('problem.waiting.bodyRemove|Mac');
      expect(html).not.toContain('<button');
      expect(html).not.toContain('problem.rejoin.button');
    }
  });

  it('offers "Remove {name}" only with a removable device, and never "Connect again"', () => {
    const html = render(
      status({
        waitingForRemover: {
          by: 'Mac',
          since: now - 2 * DAY,
          removable: 'ab12',
          lastResort: false,
        },
      })
    );
    expect(html).toContain('problem.waiting.remove|Mac');
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).not.toContain('problem.rejoin.button');
  });

  it('uses the texts without a name, with no button', () => {
    const html = render(
      status({
        waitingForRemover: { by: null, since: now - 2 * DAY, removable: null, lastResort: false },
      })
    );
    expect(html).toContain('problem.waiting.titleNoName');
    expect(html).toContain('problem.waiting.bodyNoName');
    expect(html).not.toContain('problem.waiting.title|');
    expect(html).not.toContain('<button');
  });

  it('puts the last resort in place of the remove sentence', () => {
    const html = render(
      status({
        waitingForRemover: { by: 'Mac', since: now - 2 * DAY, removable: null, lastResort: true },
      })
    );
    expect(html).toContain('problem.waiting.lastResort');
    expect(html).not.toContain('problem.waiting.bodyRemove');
  });

  it('still offers "Connect again" in the rejoin state', () => {
    const html = render(
      status({ problem: 'keyNotGiven', waitingForRemover: null, rejoinBy: 'Tablet' })
    );
    expect(html).toContain('problem.rejoin.button');
  });
});
