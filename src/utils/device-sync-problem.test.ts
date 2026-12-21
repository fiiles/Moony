import { describe, expect, it } from 'vitest';
import type { HeldGapView } from '@shared/schema';
import {
  heldFor,
  heldDays,
  heldGapDevice,
  heldOpenText,
  MISSED_LINE_SECS,
  missedLineShown,
  oldestHeld,
  waitingTexts,
} from './device-sync-problem';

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
