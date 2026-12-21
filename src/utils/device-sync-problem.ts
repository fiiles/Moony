import type { HeldGapKind, HeldGapView, SyncProblem, SyncStatus } from '@shared/schema';

const DAY_SECONDS = 86_400;

/** How long after a skip made on this device the missed-changes line stays in the open. */
export const MISSED_LINE_SECS = 30 * DAY_SECONDS;

/** What the waiting panel says and offers; the keys are `deviceSync` keys. */
export interface WaitingTexts {
  titleKey: string;
  /** Sentences to run on, in order. */
  bodyKeys: string[];
  /** The `{{name}}` value, `null` without a name. */
  name: string | null;
  /** The button's key; `null` = no button. */
  removeKey: string | null;
  /** The device the button opens the ordinary removal for; `null` = no button. */
  removable: string | null;
}

/**
 * The texts of the waiting panel (a key change another device did not finish). With a name: title
 * and body name it, and the body ends with "if you no longer have it, remove it", which the last
 * resort sentence replaces when neither this device nor a removal can end the wait. Without a
 * name: the texts without one, and no button; the last resort follows the body (which has no
 * remove sentence to replace). The button only when the device can be removed from here.
 */
export function waitingTexts(state: {
  by: string | null;
  removable?: string | null;
  lastResort?: boolean;
}): WaitingTexts {
  const lastResort = state.lastResort === true;
  if (state.by === null) {
    return {
      titleKey: 'problem.waiting.titleNoName',
      bodyKeys: [
        'problem.waiting.bodyNoName',
        ...(lastResort ? ['problem.waiting.lastResort'] : []),
      ],
      name: null,
      removeKey: null,
      removable: null,
    };
  }
  const removable = state.removable ?? null;
  return {
    titleKey: 'problem.waiting.title',
    bodyKeys: [
      'problem.waiting.body',
      lastResort ? 'problem.waiting.lastResort' : 'problem.waiting.bodyRemove',
    ],
    name: state.by,
    removeKey: removable === null ? null : 'problem.waiting.remove',
    removable,
  };
}

/**
 * The held changes an alert for `problem` is about: a gap's are the missing changes and those
 * waiting for a parent; `clockAhead`'s are the changes dated more than ten years ahead; none for
 * any other problem.
 */
export function heldFor(
  problem: SyncProblem,
  gaps: readonly HeldGapView[] | undefined
): HeldGapView[] {
  const kinds: HeldGapKind[] =
    problem === 'gap' ? ['missing', 'parent'] : problem === 'clockAhead' ? ['ahead'] : [];
  return (gaps ?? []).filter((gap) => kinds.includes(gap.kind));
}

/** The oldest held change of the problem's kind (`heldFor`), or `null`. */
export function oldestHeld(
  problem: SyncProblem,
  gaps: readonly HeldGapView[] | undefined
): HeldGapView | null {
  const held = heldFor(problem, gaps);
  if (held.length === 0) return null;
  return held.reduce((best, gap) => (gap.since < best.since ? gap : best));
}

/**
 * The sentence in the open for a held change: its `deviceSync` key and the device's name. Nothing
 * is asked of the person; a change held for its date asks only to check that device's clock.
 */
export function heldOpenText(gap: HeldGapView): {
  key: 'status.wait.heldChanges' | 'status.wait.heldDate';
  device: string;
} {
  return {
    key: gap.kind === 'ahead' ? 'status.wait.heldDate' : 'status.wait.heldChanges',
    device: heldGapDevice(gap),
  };
}

/**
 * Whether the quiet "some changes didn't make it here" line is in the open at `now` (unix
 * seconds): this device went on without a change less than 30 days ago. A miss that came with
 * the copy this device was set up from (`skippedAt` null) is never in the open.
 */
export function missedLineShown(missed: SyncStatus['missedChanges'], now: number): boolean {
  if (!missed || missed.skippedAt === null) return false;
  return now - missed.skippedAt < MISSED_LINE_SECS;
}

/**
 * How a text names a held change's author: its name from the device list,
 * else the start of its device ID (a device whose row never arrived has no name here).
 */
export function heldGapDevice(gap: HeldGapView): string {
  return gap.deviceName ?? gap.deviceId.slice(0, 8);
}

/** Whole days a held change has waited at `now` (unix seconds). */
export function heldDays(gap: HeldGapView, now: number): number {
  return Math.max(0, Math.floor((now - gap.since) / DAY_SECONDS));
}
