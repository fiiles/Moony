import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HeldGapView, SyncStatus } from '@shared/schema';
import { syncState } from '@/utils/sync-state';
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
const updater = vi.hoisted(() => ({
  status: 'idle' as string,
  update: null as { version: string } | null,
  showPrompt: () => undefined,
}));
vi.mock('@/hooks/use-updater', () => ({ useUpdater: () => updater }));
vi.mock('@/hooks/use-access-text', () => ({
  useAccessText: () => ({
    notice: () => ({ title: 'cloud.deleted.title', body: 'cloud.deleted' }),
  }),
}));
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

function status(over: Partial<SyncStatus>): SyncStatus {
  return {
    phase: 'waiting',
    problem: 'keyChangeWaiting',
    lastSuccessAt: now - 3 * DAY,
    waitingForRemover: { by: 'Mac', since: now - 2 * DAY, removable: null, lastResort: false },
    rejoinBy: null,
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
    attachments: { waitingUpload: 0, problem: null },
    ...over,
  } as SyncStatus;
}

const render = (s: SyncStatus) =>
  renderToStaticMarkup(
    <SyncProblemAlert
      status={s}
      view={syncState(s, now, heldGaps.data)}
      onRejoin={() => undefined}
    />
  );

const problem = (of: SyncStatus['problem'], over: Partial<SyncStatus> = {}) =>
  status({ phase: 'error', problem: of, waitingForRemover: null, ...over });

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

describe('SyncProblemAlert, what does not need the person', () => {
  afterEach(() => {
    heldGaps.data = undefined;
  });

  it('shows no panel while Moony waits or works', () => {
    heldGaps.data = [gap()];
    const calm: SyncStatus[] = [
      status({ phase: 'idle', problem: null, waitingForRemover: null }),
      problem('gap', { phase: 'waiting' }),
      problem('clockAhead', { phase: 'waiting' }),
      problem('offline', { lastSuccessAt: now - 2 * DAY }),
      problem('secureStorage'),
      problem('keyChangeWaiting'),
      problem('keyRotated'),
      problem('internal', { problemSince: now - 3600 }),
    ];
    for (const s of calm) expect(render(s), JSON.stringify(s.problem)).toBe('');
  });

  it("leaves Moony cloud's ended access to its own notice", () => {
    expect(render(problem('lapsed', { ownServer: false }))).toBe('');
  });
});

describe('SyncProblemAlert, the states that need the person', () => {
  afterEach(() => {
    updater.status = 'idle';
    updater.update = null;
  });

  const buttons = (html: string) => html.match(/<button[^>]*>.*?<\/button>/g) ?? [];
  /** The panel's own buttons: all but the "Podrobnosti" toggle. */
  const actions = (html: string) => buttons(html).filter((b) => !b.includes('details.toggle'));

  it('asks for an update, with the button only once the updater holds one', () => {
    const waiting = render(problem('newerSchema'));
    expect(waiting).toContain('indicator.update|');
    expect(waiting).toContain('status.problem.newerSchema|');
    expect(actions(waiting)).toHaveLength(0);
    updater.status = 'available';
    updater.update = { version: '1.7.0' };
    const ready = render(problem('newerSchema'));
    expect(actions(ready)).toHaveLength(1);
    expect(ready).toContain('update.dialogTitle|1.7.0');
  });

  it('offers "Connect again", and says why behind "Podrobnosti"', () => {
    const html = render(problem('keyNotGiven', { rejoinBy: 'Tablet' }));
    expect(html).toContain('problem.rejoin.title|');
    expect(html).toContain('problem.rejoin.body|');
    expect(actions(html)).toHaveLength(1);
    expect(html).toContain('problem.rejoin.button|');
    // Closed until the person opens it
    expect(html).toContain('details.toggle|');
    expect(html).not.toContain('problem.rejoin.why');
    expect(html).not.toContain('problem.rejoin.by');
  });

  it('offers the one repair for every problem it answers', () => {
    const repairs: SyncStatus[] = [
      problem('captureBroken'),
      problem('undecryptable'),
      problem('invalidChain'),
      problem('quarantined'),
      problem('internal', { problemSince: now - 2 * DAY }),
    ];
    for (const s of repairs) {
      const html = render(s);
      expect(html, String(s.problem)).toContain('problem.repair.title|');
      expect(actions(html), String(s.problem)).toHaveLength(1);
      expect(html).toContain('repair.button|');
      // The exact text of the problem waits behind "Podrobnosti"
      expect(html).not.toContain(`status.problem.${s.problem}|`);
    }
  });

  it('offers no second repair after one that did not help', () => {
    const html = render(problem('quarantined', { repairDidNotHelp: true }));
    expect(html).toContain('indicator.server|');
    expect(html).toContain('problem.repairFailed|');
    expect(actions(html)).toHaveLength(0);
  });

  it('offers to try again once the server has been out of reach for a week', () => {
    const html = render(problem('offline', { lastSuccessAt: now - 9 * DAY }));
    expect(html).toContain('indicator.unreachableLong|9');
    expect(html).toContain('status.problem.offline| problem.server.askOperator|');
    expect(actions(html)).toHaveLength(1);
    expect(html).toContain('pairing.tryAgain|');
  });

  it('says a blocked account on an own server is for whoever runs it, and offers to try again', () => {
    const html = render(problem('lapsed'));
    expect(html).toContain('alert.lapsed.titleOwnServer|');
    expect(html).toContain('alert.lapsed.selfHosted|');
    // Once the account is unblocked on the server, the person need not wait for the next round
    expect(actions(html)).toHaveLength(1);
    expect(html).toContain('pairing.tryAgain|');
  });

  it('offers to turn sync off or try again when the server copy is gone', () => {
    const own = render(problem('vaultGone'));
    expect(own).toContain('alert.vaultGone.text|');
    expect(actions(own)).toHaveLength(2);
    // Moony cloud deleted its copy: the access wording
    const cloud = render(problem('vaultGone', { ownServer: false }));
    expect(cloud).toContain('cloud.deleted.title');
    expect(cloud).not.toContain('alert.vaultGone.text');
    expect(actions(cloud)).toHaveLength(2);
  });

  it('offers to try again once the server has no room, for when room was made', () => {
    const html = render(problem('quotaExceeded'));
    expect(html).toContain('problem.server.full| problem.server.askRoom|');
    expect(actions(html)).toHaveLength(1);
    expect(html).toContain('pairing.tryAgain|');
  });

  it('names what a new round cannot mend, with no button', () => {
    expect(render(problem('serverWentBack'))).toContain('problem.server.wentBack|');
    for (const of of ['snapshotTooLarge', 'serverWentBack'] as const) {
      expect(actions(render(problem(of))), of).toHaveLength(0);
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

  it('gives way to "Connect again" in the rejoin state', () => {
    const html = render(status({ problem: 'keyNotGiven', rejoinBy: 'Tablet' }));
    expect(html).toContain('problem.rejoin.button');
    expect(html).not.toContain('problem.waiting');
  });
});
