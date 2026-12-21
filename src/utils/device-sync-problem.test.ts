import { describe, expect, it } from 'vitest';
import type { HeldGapView, SyncProblem } from '@shared/schema';
import {
  aheadGap,
  aheadText,
  heldFor,
  heldDays,
  heldGapDevice,
  heldOpenText,
  MISSED_LINE_SECS,
  missedLineShown,
  offersResync,
  oldestHeld,
  problemAction,
  problemTextKey,
  waitingTexts,
  type SyncProblemAction,
} from './device-sync-problem';

const TABLE: Record<SyncProblem, [SyncProblemAction, SyncProblemAction]> = {
  // [normal server, self-hosted]
  captureBroken: ['repair', 'repair'],
  vaultGone: ['turnOffOrRetry', 'turnOffOrRetry'],
  // Moony cloud's ended access is the access notice's (hosted-access.ts)
  lapsed: ['none', 'askOperator'],
  quotaExceeded: ['none', 'none'],
  snapshotTooLarge: ['none', 'none'],
  newerSchema: ['updateApp', 'updateApp'],
  gap: ['none', 'none'],
  clockAhead: ['none', 'none'],
  undecryptable: ['none', 'none'],
  invalidChain: ['none', 'none'],
  missingParent: ['none', 'none'],
  quarantined: ['none', 'none'],
  offline: ['none', 'none'],
  relayError: ['none', 'none'],
  rateLimited: ['none', 'none'],
  unauthorized: ['none', 'none'],
  keyRotated: ['none', 'none'],
  keyNotGiven: ['none', 'none'],
  keyChangeUnverified: ['none', 'none'],
  keyChangeWaiting: ['none', 'none'],
  secureStorage: ['none', 'none'],
  serverWentBack: ['none', 'none'],
  internal: ['none', 'none'],
};

describe('problemAction', () => {
  it.each(Object.entries(TABLE) as [SyncProblem, [SyncProblemAction, SyncProblemAction]][])(
    '%s',
    (problem, [normal, selfHosted]) => {
      expect(problemAction(problem, false)).toBe(normal);
      expect(problemAction(problem, true)).toBe(selfHosted);
    }
  );

  it('offers nothing for a held change, however long it has waited', () => {
    for (const ownServer of [false, true]) {
      expect(problemAction('gap', ownServer)).toBe('none');
      expect(problemAction('clockAhead', ownServer)).toBe('none');
    }
    // The skip is the device's own (ADR 0043): no action of the alert names it
    const actions = new Set(Object.values(TABLE).flat());
    expect([...actions].sort()).toEqual([
      'askOperator',
      'none',
      'repair',
      'turnOffOrRetry',
      'updateApp',
    ]);
  });
});

const DAY = 86_400;
const SINCE = 1_772_323_200;

function gap(overrides: Partial<HeldGapView> = {}): HeldGapView {
  const since = overrides.since ?? SINCE;
  return {
    deviceId: '02'.repeat(16),
    deviceName: 'Work laptop',
    kind: 'missing',
    missingChanges: 1,
    since,
    skipsAt: since + 3 * DAY,
    datedAt: null,
    ...overrides,
  };
}

describe('oldestHeld and heldOpenText', () => {
  it('names the device of the oldest held change in the open sentence', () => {
    const older = gap({ deviceId: 'aa'.repeat(16), deviceName: 'iPhone', since: SINCE - 5 * DAY });
    const younger = gap({ deviceId: 'bb'.repeat(16), kind: 'parent', since: SINCE });
    const held = oldestHeld('gap', [younger, older]);
    expect(held).toBe(older);
    expect(heldOpenText(older)).toEqual({ key: 'status.wait.heldChanges', device: 'iPhone' });
    expect(heldOpenText(younger)).toEqual({
      key: 'status.wait.heldChanges',
      device: 'Work laptop',
    });
    expect(heldOpenText(gap({ kind: 'ahead', datedAt: 4_000_000_000 }))).toEqual({
      key: 'status.wait.heldDate',
      device: 'Work laptop',
    });
    // A device whose row never arrived has no name here: the start of its ID stands for it
    expect(heldOpenText(gap({ deviceName: null })).device).toBe('02020202');
  });

  it("picks only holds of the problem's kind", () => {
    const missing = gap({ deviceId: 'aa'.repeat(16), since: SINCE });
    const parent = gap({ deviceId: 'bb'.repeat(16), kind: 'parent', since: SINCE - DAY });
    const ahead = gap({ deviceId: 'cc'.repeat(16), kind: 'ahead', since: SINCE - 9 * DAY });
    const all = [missing, parent, ahead];
    expect(oldestHeld('gap', all)).toBe(parent);
    expect(oldestHeld('clockAhead', all)).toBe(ahead);
    expect(oldestHeld('clockAhead', [missing, parent])).toBeNull();
    expect(oldestHeld('gap', [ahead])).toBeNull();
    expect(oldestHeld('quarantined', all)).toBeNull();
    expect(oldestHeld('gap', undefined)).toBeNull();
  });
});

describe('missedLineShown', () => {
  const NOW = SINCE + 100 * DAY;

  it('shows the missed line for 30 days after a skip made here', () => {
    expect(MISSED_LINE_SECS).toBe(30 * DAY);
    expect(missedLineShown({ skippedAt: NOW }, NOW)).toBe(true);
    expect(missedLineShown({ skippedAt: NOW - 29 * DAY }, NOW)).toBe(true);
    expect(missedLineShown({ skippedAt: NOW - 30 * DAY }, NOW)).toBe(false);
    expect(missedLineShown({ skippedAt: NOW - 31 * DAY }, NOW)).toBe(false);
  });

  it('shows it for a skip stamped after now (a clock that went back)', () => {
    expect(missedLineShown({ skippedAt: NOW + DAY }, NOW)).toBe(true);
  });

  it('never shows the missed line in the open for an inherited miss', () => {
    expect(missedLineShown({ skippedAt: null }, NOW)).toBe(false);
  });

  it('shows no line without a miss', () => {
    expect(missedLineShown(null, NOW)).toBe(false);
  });
});

describe('heldDays', () => {
  it('counts whole days', () => {
    expect(heldDays(gap(), SINCE + 14 * DAY + 3600)).toBe(14);
    expect(heldDays(gap(), SINCE - 10)).toBe(0);
  });
});

describe('heldGapDevice', () => {
  it('is the device name, else the start of its ID', () => {
    expect(heldGapDevice(gap())).toBe('Work laptop');
    expect(heldGapDevice(gap({ deviceName: null }))).toBe('02020202');
  });
});

describe('heldFor', () => {
  it('gives a gap its missing and parent changes, clockAhead its changes dated ahead', () => {
    const missing = gap({ deviceId: 'aa'.repeat(16) });
    const parent = gap({ deviceId: 'bb'.repeat(16), kind: 'parent' });
    const ahead = gap({ deviceId: 'cc'.repeat(16), kind: 'ahead' });
    const all = [missing, parent, ahead];
    expect(heldFor('gap', all)).toEqual([missing, parent]);
    expect(heldFor('clockAhead', all)).toEqual([ahead]);
    expect(heldFor('quarantined', all)).toEqual([]);
    expect(heldFor('gap', undefined)).toEqual([]);
  });
});

describe('aheadGap and aheadText', () => {
  const t = (key: string, options?: Record<string, unknown>) =>
    `${key} ${JSON.stringify(options ?? {})}`;
  const dateText = (seconds: number) => `day ${seconds}`;

  it('is the oldest change dated ahead, named with its device and date', () => {
    const older = gap({ kind: 'ahead', since: SINCE - DAY, datedAt: 4_000_000_000 });
    const younger = gap({ deviceId: 'dd'.repeat(16), kind: 'ahead', since: SINCE });
    expect(aheadGap([gap(), younger, older])).toBe(older);
    expect(aheadGap([gap()])).toBeNull();
    expect(aheadText(older, t, dateText)).toBe(
      'alert.clockAhead.text {"device":"Work laptop","date":"day 4000000000"}'
    );
    expect(aheadText(younger, t, dateText)).toBe(
      'alert.clockAhead.textFar {"device":"Work laptop"}'
    );
  });
});

describe('offersResync', () => {
  it('is offered for the problems only a re-sync answers, never for a gap or the server', () => {
    for (const problem of [
      'undecryptable',
      'invalidChain',
      'missingParent',
      'quarantined',
      'internal',
    ] as const) {
      expect(offersResync(problem)).toBe(true);
    }
    for (const problem of [
      'gap',
      'clockAhead',
      'serverWentBack',
      'lapsed',
      'offline',
      'keyNotGiven',
      'captureBroken',
    ] as const) {
      expect(offersResync(problem)).toBe(false);
    }
  });
});

describe('problemTextKey', () => {
  it('gives a key change this device made itself its own text, and only that', () => {
    expect(problemTextKey('keyChangeWaiting', { ownChangeFinishing: true, ownServer: false })).toBe(
      'status.problem.keyChangeWaitingOwn'
    );
    expect(
      problemTextKey('keyChangeWaiting', { ownChangeFinishing: false, ownServer: false })
    ).toBe('status.problem.keyChangeWaiting');
    expect(problemTextKey('offline', { ownChangeFinishing: true, ownServer: false })).toBe(
      'status.problem.offline'
    );
  });

  it('has no sentence for a change held for its date: the old one promised a manual skip', () => {
    expect(problemTextKey('clockAhead', { ownChangeFinishing: false, ownServer: true })).toBeNull();
    expect(problemTextKey('gap', { ownChangeFinishing: false, ownServer: true })).toBe(
      'status.problem.gap'
    );
  });

  it('reads an ended Moony cloud access as access, never as a subscription; an own server keeps its text', () => {
    expect(problemTextKey('lapsed', { ownChangeFinishing: false, ownServer: false })).toBe(
      'access.ended.bodyNoDate'
    );
    expect(problemTextKey('lapsed', { ownChangeFinishing: false, ownServer: true })).toBe(
      'status.problem.lapsed'
    );
  });
});

describe('waitingTexts', () => {
  const named = { by: 'Mac', removable: null, lastResort: false };

  it('names the device in the title and the body, and ends the body with the remove sentence', () => {
    expect(waitingTexts(named)).toEqual({
      titleKey: 'problem.waiting.title',
      bodyKeys: ['problem.waiting.body', 'problem.waiting.bodyRemove'],
      name: 'Mac',
      removeKey: null,
      removable: null,
    });
  });

  it('offers the button only when the device can be removed from here', () => {
    const texts = waitingTexts({ ...named, removable: 'ab12' });
    expect(texts.removeKey).toBe('problem.waiting.remove');
    expect(texts.removable).toBe('ab12');
    expect(waitingTexts(named).removeKey).toBeNull();
  });

  it('has no button for a device without a name, even if an ID were given', () => {
    expect(waitingTexts({ by: null, removable: 'ab12', lastResort: false })).toMatchObject({
      titleKey: 'problem.waiting.titleNoName',
      bodyKeys: ['problem.waiting.bodyNoName'],
      name: null,
      removeKey: null,
      removable: null,
    });
  });

  it('replaces the remove sentence with the last resort for a named device', () => {
    expect(waitingTexts({ ...named, lastResort: true }).bodyKeys).toEqual([
      'problem.waiting.body',
      'problem.waiting.lastResort',
    ]);
  });

  it('adds the last resort after the no-name body, which has no remove sentence to replace', () => {
    expect(waitingTexts({ by: null, removable: null, lastResort: true }).bodyKeys).toEqual([
      'problem.waiting.bodyNoName',
      'problem.waiting.lastResort',
    ]);
  });
});
