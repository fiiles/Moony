import type { HeldGapKind, HeldGapView, SyncProblem, SyncStatus } from '@shared/schema';

/** The action the problem alert offers. */
export type SyncProblemAction = 'askOperator' | 'turnOffOrRetry' | 'repair' | 'updateApp' | 'none';

const DAY_SECONDS = 86_400;

/** How long after a skip made on this device the missed-changes line stays in the open. */
export const MISSED_LINE_SECS = 30 * DAY_SECONDS;

/** A translation function, as `useTranslation('deviceSync').t` gives it. */
type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The `deviceSync` key of the status text for `problem`: a key change this device made itself
 * that is still finishing (`ownChangeFinishing`) has its own text under `keyChangeWaiting`; a
 * lapsed Moony cloud profile (not `ownServer`) gets the access wording. `null` for a change held
 * for its date: its sentence names the device (`heldOpenText`), and without the list of held
 * changes the label stands alone.
 */
export function problemTextKey(
  problem: SyncProblem,
  status: Pick<SyncStatus, 'ownChangeFinishing' | 'ownServer'>
): string | null {
  if (problem === 'clockAhead') return null;
  // An ended Moony cloud access reads as access (a given or voucher account has no subscription);
  // an own server keeps its text
  if (problem === 'lapsed' && !status.ownServer) return 'access.ended.bodyNoDate';
  return problem === 'keyChangeWaiting' && status.ownChangeFinishing
    ? 'status.problem.keyChangeWaitingOwn'
    : `status.problem.${problem}`;
}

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

/** The oldest held change dated more than ten years ahead, or `null`. */
export function aheadGap(gaps: readonly HeldGapView[] | undefined): HeldGapView | null {
  const ahead = heldFor('clockAhead', gaps);
  if (ahead.length === 0) return null;
  return ahead.reduce((best, gap) => (gap.since < best.since ? gap : best));
}

/**
 * The alert's text for a held change dated more than ten years ahead: its device and the date it
 * carries (`dateText` formats unix seconds), and that the wait goes on after that device's clock
 * is corrected.
 */
export function aheadText(
  gap: HeldGapView,
  t: Translate,
  dateText: (seconds: number) => string
): string {
  const device = heldGapDevice(gap);
  const date = gap.datedAt === null ? '' : dateText(gap.datedAt);
  return date
    ? t('alert.clockAhead.text', { device, date })
    : t('alert.clockAhead.textFar', { device });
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

/**
 * The problems whose alert also offers "Synchronizovat toto zařízení znovu" (it replaces this
 * device's data with the synchronised ones, after a backup): the changes of other devices cannot
 * be used here and nothing else fixes it. Not the gap (the answer is to wait),
 * not the problems of the server or the subscription, and not the ones with their own card.
 */
export function offersResync(problem: SyncProblem): boolean {
  switch (problem) {
    case 'undecryptable':
    case 'invalidChain':
    case 'missingParent':
    case 'quarantined':
    case 'internal':
      return true;
    default:
      return false;
  }
}

/**
 * Which action the alert shows for a problem; a lapsed account on an own server is for its
 * operator (the app has no Renew). A held change (`gap`, `clockAhead`) offers nothing, however
 * long it has waited: this device keeps syncing and sending its own changes meanwhile, and a sync
 * round goes on without the change by itself once it has waited long enough (ADR 0043). Re-sync
 * is never the gap's answer (it would replace this device's data, and the gap would come back
 * with the same missing change); the alert offers it only after a repair that could not send
 * every change.
 */
export function problemAction(problem: SyncProblem, ownServer: boolean): SyncProblemAction {
  switch (problem) {
    case 'lapsed':
      // Moony cloud's ended access is not answered here: the access notice says it
      // (hosted-access.ts, cloud flows part 1), with what part 1 can do; nothing in the app pays.
      return ownServer ? 'askOperator' : 'none';
    case 'vaultGone':
      return 'turnOffOrRetry';
    case 'captureBroken':
      return 'repair';
    case 'gap':
    case 'clockAhead':
      return 'none';
    case 'newerSchema':
      return 'updateApp';
    case 'serverWentBack':
      // No action yet: the text says how to bring the devices back together (turn sync off,
      // set it up again on the device with the most complete data, join the others) and not to
      // re-sync, which would replace this device's data with the server's older copy.
      return 'none';
    // `keyNotGiven`, `keyChangeUnverified`, `unauthorized` and a long `keyChangeWaiting` are
    // answered by the rejoin and waiting states (`syncProblemState`), which the alert shows
    // before it asks for an action.
    case 'quotaExceeded':
    case 'snapshotTooLarge':
    case 'undecryptable':
    case 'invalidChain':
    case 'missingParent':
    case 'quarantined':
    case 'offline':
    case 'relayError':
    case 'rateLimited':
    case 'unauthorized':
    case 'keyRotated':
    case 'keyNotGiven':
    case 'keyChangeUnverified':
    case 'keyChangeWaiting':
    case 'secureStorage':
    case 'internal':
      return 'none';
    default: {
      // A new SyncProblem must be placed above: this fails to compile until it is
      const unhandled: never = problem;
      return unhandled;
    }
  }
}
