import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HeldGapView, SyncStatus } from '@shared/schema';
import { SyncStatusBlock } from './SyncStatusBlock';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      `${key}|${Object.values(values ?? {}).join('|')}`,
  }),
}));
vi.mock('@/lib/use-format', () => ({
  useFormat: () => ({ date: () => 'D', dateTime: () => 'DT', locale: 'en' }),
}));
vi.mock('@/hooks/use-hosted-access', () => ({ useHostedAccess: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-access-text', () => ({
  useAccessText: () => ({
    day: () => '',
    plan: () => '',
    line: () => '',
    notice: () => ({ title: '', body: '' }),
  }),
}));
vi.mock('@/hooks/use-attachments-status-text', () => ({
  useAttachmentsStatusText: () => ({ waiting: null, failedUpload: null, problem: null }),
}));
const heldGaps = vi.hoisted(() => ({ data: undefined as HeldGapView[] | undefined }));
vi.mock('@/hooks/use-device-sync', () => ({ useHeldGaps: () => heldGaps }));
vi.mock('@/hooks/use-device-sync-mutations', () => ({
  useDeviceSyncMutations: () => ({
    syncNow: { mutateAsync: vi.fn(), isPending: false },
    downloadEverything: { mutateAsync: vi.fn(), isPending: false },
  }),
}));
vi.mock('@/mobile/components/sync/SyncNotices', () => ({ SyncNotices: () => null }));
// The alert's own actions, as labels, apart from the card's "Sync now" button
vi.mock('@/mobile/components/InlineAlert', () => ({
  InlineAlert: (props: {
    title?: string;
    action?: { label: string } | readonly { label: string }[];
    children: React.ReactNode;
  }) => {
    const actions =
      props.action === undefined ? [] : 'label' in props.action ? [props.action] : props.action;
    return (
      <div data-testid="alert">
        {props.title}
        {props.children}
        {actions.map((a) => (
          <span key={a.label} data-action>
            {a.label}
          </span>
        ))}
      </div>
    );
  },
}));

const DAY = 86_400;
const now = Math.floor(Date.now() / 1000);

function status(over: Partial<SyncStatus>): SyncStatus {
  return {
    phase: 'waiting',
    problem: 'keyChangeWaiting',
    lastSuccessAt: now - 3 * DAY,
    pendingChanges: 0,
    serverAddress: null,
    serverInsecure: false,
    clockAheadUntil: null,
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
    ...over,
  } as SyncStatus;
}

const problem = (of: SyncStatus['problem'], over: Partial<SyncStatus> = {}) =>
  status({ phase: 'error', problem: of, waitingForRemover: null, ...over });

/** The card's own "Sync now" / "Try again" button (the alert's actions are `data-action` spans). */
const roundButton = (html: string) =>
  (html.match(/<button[^>]*>.*?<\/button>/g) ?? []).filter((b) => !b.includes('details.toggle'));

const render = (s: SyncStatus) =>
  renderToStaticMarkup(
    <SyncStatusBlock
      status={s}
      onRepair={() => undefined}
      onTurnOff={() => undefined}
      onRejoin={() => undefined}
      onRemove={() => undefined}
    />
  );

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

describe('SyncStatusBlock, in order', () => {
  it('shows the state and "Sync now", with no panel and no "Podrobnosti"', () => {
    const html = render(status({ phase: 'idle', problem: null, waitingForRemover: null }));
    expect(html).toContain('phone.row.synced|');
    expect(html).not.toContain('data-testid="alert"');
    expect(html).not.toContain('sync-state-problem');
    expect(html).not.toContain('details.toggle');
    expect(roundButton(html)).toHaveLength(1);
    expect(html).toContain('status.syncNow|');
  });

  it('says a clock ran ahead as a quiet line, not a box', () => {
    const html = render(
      status({
        phase: 'idle',
        problem: null,
        waitingForRemover: null,
        clockAheadUntil: now + 40 * DAY,
      })
    );
    expect(html).toContain('data-testid="sync-clock-ahead"');
    expect(html).toContain('status.clockAhead|D');
    expect(html).not.toContain('data-testid="alert"');
  });
});

describe('SyncStatusBlock, waiting', () => {
  afterEach(() => {
    heldGaps.data = undefined;
  });
  const held = (of: 'gap' | 'clockAhead') => problem(of, { phase: 'waiting' });

  it('names the device of a held change in one sentence and offers nothing', () => {
    heldGaps.data = [gap()];
    const html = render(held('gap'));
    expect(html).toContain('phone.row.waitingDevice|');
    expect(html).toContain('status.wait.heldChanges|iPhone');
    // Neutral: no panel, no red, nothing to press
    expect(html).not.toContain('data-testid="alert"');
    expect(html).not.toContain('sync-state-problem');
    expect(html).not.toContain('data-action');
    expect(roundButton(html)).toHaveLength(0);
    expect(html).not.toContain('skip');
    // What is held and until when waits behind "Podrobnosti"
    expect(html).toContain('details.toggle|');
    expect(html).not.toContain('details.heldUntil');
  });

  it('asks to check the clock of a device whose change is held for its date', () => {
    heldGaps.data = [gap({ kind: 'ahead', datedAt: 4_000_000_000 })];
    const html = render(held('clockAhead'));
    expect(html).toContain('status.wait.heldDate|iPhone');
    expect(html).not.toContain('data-action');
  });

  it('shows the general sentence while the list of held changes loads', () => {
    for (const of of ['gap', 'clockAhead'] as const) {
      expect(render(held(of))).toContain('status.problem.gap|');
    }
  });

  it('says the server is out of reach without red, and offers to try again', () => {
    const html = render(problem('offline', { lastSuccessAt: now - DAY }));
    expect(html).toContain('phone.row.unreachable|');
    expect(html).toContain('status.unreachableNote|');
    expect(html).not.toContain('sync-state-problem');
    expect(html).not.toContain('data-testid="alert"');
    expect(roundButton(html)).toHaveLength(1);
    expect(html).toContain('pairing.tryAgain|');
  });
});

describe('SyncStatusBlock, a state that needs the person', () => {
  const actionsOf = (html: string) => html.match(/data-action/g) ?? [];

  it('puts the sentence and the one action in the panel, and keeps the row to the red label', () => {
    const html = render(problem('quarantined'));
    expect(html).toContain('data-testid="alert"');
    expect(html).toContain('problem.repair.title|');
    expect(html.match(/problem\.repair\.incoming\|/g)).toHaveLength(1);
    expect(html).toContain('data-testid="sync-state-problem"');
    expect(html).toContain('phone.row.repair|');
    expect(actionsOf(html)).toHaveLength(1);
    expect(html).toContain('repair.button|');
    // No "Sync now" beside the repair; one "Podrobnosti", closed
    expect(roundButton(html)).toHaveLength(0);
    expect(html.match(/details\.toggle\|/g)).toHaveLength(1);
    expect(html).not.toContain('status.problem.quarantined');
  });

  it('offers the one repair for every problem it answers, and none after one that did not help', () => {
    for (const of of ['captureBroken', 'undecryptable', 'invalidChain', 'quarantined'] as const) {
      const html = render(problem(of));
      expect(actionsOf(html), of).toHaveLength(1);
      expect(html).toContain('repair.button|');
    }
    const failed = render(problem('quarantined', { repairDidNotHelp: true }));
    expect(failed).toContain('problem.repairFailed|');
    expect(actionsOf(failed)).toHaveLength(0);
  });

  it('asks for an update without a button: the store updates the app', () => {
    const html = render(problem('newerSchema'));
    expect(html).toContain('indicator.update|');
    expect(html).toContain('status.problem.newerSchema|');
    expect(actionsOf(html)).toHaveLength(0);
    expect(roundButton(html)).toHaveLength(0);
  });

  it('offers to try again in the panel once the server has been out of reach for a week', () => {
    const html = render(problem('offline', { lastSuccessAt: now - 9 * DAY }));
    expect(html).toContain('data-testid="alert"');
    expect(html).toContain('status.problem.offline| problem.server.askOperator|');
    expect(actionsOf(html)).toHaveLength(1);
    expect(html).toContain('pairing.tryAgain|');
    expect(roundButton(html)).toHaveLength(0);
  });

  it('offers to try again in the panel for a blocked account and for a server with no room', () => {
    for (const of of ['lapsed', 'quotaExceeded'] as const) {
      const html = render(problem(of));
      expect(actionsOf(html), of).toHaveLength(1);
      expect(html, of).toContain('pairing.tryAgain|');
      expect(roundButton(html), of).toHaveLength(0);
    }
  });

  it('offers to turn sync off or try again when the server copy is gone', () => {
    const html = render(problem('vaultGone'));
    expect(html).toContain('alert.vaultGone.text|');
    expect(actionsOf(html)).toHaveLength(2);
  });

  it('leaves Moony cloud\'s ended access to its notice, and keeps "Sync now"', () => {
    const html = render(problem('lapsed', { ownServer: false }));
    // The one box is the access notice (mocked empty here), not a panel of the state
    expect(html.match(/data-testid="alert"/g)).toHaveLength(1);
    expect(html).not.toContain('alert.lapsed');
    expect(html).not.toContain('data-action');
    expect(html).toContain('phone.row.accessEnded|');
    expect(roundButton(html)).toHaveLength(1);
  });
});

describe('SyncStatusBlock, the missed-changes line', () => {
  const synced = (missedChanges: SyncStatus['missedChanges']) =>
    status({ phase: 'idle', problem: null, waitingForRemover: null, missedChanges });

  it('says for a month that this device went on without some changes', () => {
    expect(render(synced({ skippedAt: now - 2 * DAY }))).toContain('status.note.missed|');
    expect(render(synced({ skippedAt: now - 31 * DAY }))).not.toContain('status.note.missed');
  });

  it('stays out of the open for a miss that came with a copy, and without a miss', () => {
    expect(render(synced({ skippedAt: null }))).not.toContain('status.note.missed');
    expect(render(synced(null))).not.toContain('status.note.missed');
  });
});

describe('SyncStatusBlock, the waiting state', () => {
  it('shows the named title and body, and offers no action when nothing can be removed here', () => {
    for (const problem of ['keyChangeWaiting', 'keyRotated'] as const) {
      const html = render(status({ problem }));
      expect(html).toContain('problem.waiting.title|Mac');
      expect(html).toContain('problem.waiting.body|Mac');
      expect(html).toContain('problem.waiting.bodyRemove|Mac');
      expect(html).not.toContain('data-action');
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
    expect(html.match(/data-action/g)).toHaveLength(1);
    expect(html).not.toContain('problem.rejoin.button');
  });

  it('uses the texts without a name, with no action', () => {
    const html = render(
      status({
        waitingForRemover: { by: null, since: now - 2 * DAY, removable: null, lastResort: false },
      })
    );
    expect(html).toContain('problem.waiting.titleNoName');
    expect(html).toContain('problem.waiting.bodyNoName');
    expect(html).not.toContain('data-action');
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
