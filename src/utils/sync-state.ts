import type { HeldGapView, SyncProblem, SyncStatus, SyncWaitingForRemover } from '@shared/schema';
import {
  heldDays,
  heldGapDevice,
  heldOpenText,
  missedLineShown,
  oldestHeld,
  waitingTexts,
} from '@/utils/device-sync-problem';
import { accessEnded } from '@/utils/hosted-access';
import { daysBetween } from '@/utils/milestones';
import { shownProblem, uploadsKeepUnsynced } from '@/utils/sync-attachments';

/** Whole UTC days without a success after which the person is asked to look (Rust: `SYNC_STALE_DAYS`). */
export const SYNC_STALE_DAYS = 7;

/**
 * The engine retries these by itself: the server is out of reach for now (Rust: `TRANSIENT_PROBLEMS`).
 * Every surface names it from the first failed round (`unreachable`, neutral: the person does
 * nothing), red only after `SYNC_STALE_DAYS` (`unreachableLong`); what needs the server waits
 * (`serverOutOfReach`).
 */
export const TRANSIENT_PROBLEMS: readonly SyncProblem[] = ['offline', 'relayError', 'rateLimited'];

/** What the person has to do, in six states (design of 2026-11-21 §2.3, ADR 0043). */
export type PersonState = 'ok' | 'waiting' | 'update' | 'connectAgain' | 'repair' | 'server';

export type SyncStateKind =
  | 'synced'
  | 'uploading'
  | 'syncing'
  | 'syncingLong'
  | 'firstUpload'
  | 'removing'
  | 'unreachable'
  | 'unreachableLong'
  | 'waitingDevice'
  | 'waitingHere'
  | 'update'
  | 'connectAgain'
  | 'repair'
  | 'server'
  | 'accessEnded'
  | 'paused';

/** A round that runs longer than this (seconds) reads "taking longer than usual", with a retry. */
export const SYNC_SLOW_AFTER_SECS = 60;

/** An internal error younger than this (seconds) is waited out; an older one is offered the repair. */
export const INTERNAL_WAITS_SECS = 86_400;

export type SyncTone = 'fresh' | 'neutral' | 'stale';

/**
 * The one button a state has. `syncNow` and `tryAgain` run a sync round; `removeDevice` opens the
 * ordinary removal of the device the waiting panel names (`SyncStateView.remove`); `turnOffOrRetry`
 * is the pair of a server copy that is gone; `none`: nothing to press.
 */
export type SyncAction =
  | 'syncNow'
  | 'tryAgain'
  | 'update'
  | 'connectAgain'
  | 'repair'
  | 'turnOffOrRetry'
  | 'removeDevice'
  | 'none';

/** A text to render: its `deviceSync` key, its values, and which values are unix seconds to format as dates. */
export interface SyncText {
  key: string;
  values?: Record<string, string | number>;
  dates?: string[];
}

export interface SyncStateView {
  /** Which of the six states: what the person has to do. */
  state: PersonState;
  kind: SyncStateKind;
  /** `stale` (red) only when the person has something to do; `neutral` while Moony waits or works. */
  tone: SyncTone;
  /** `deviceSync` key of the label: `indicator.<kind>` (plural for `unreachableLong`, `count: days`); `attachments.uploading` for `uploading`. */
  labelKey: string;
  /** `deviceSync` key of the phone's Settings row: `phone.row.<kind>`; `attachments.uploading` for `uploading`. */
  rowKey: string;
  /** Whole UTC days without a success (`unreachableLong` only), else 0. */
  days: number;
  /** What the age after the label counts from: `lastSuccessAt`; `null` for `unreachableLong` or without a success. */
  ageFrom: number | null;
  /** The panel's title where the state has its own; `null`: the label is the title. */
  title: SyncText | null;
  /** The sentences in the open, in order. */
  open: SyncText[];
  /** What "Podrobnosti" holds, in order: the exact cause in the words it always had, then times and the last resort. Never a decision. */
  details: SyncText[];
  action: SyncAction;
  /** `removeDevice` only: the device its button removes. */
  remove: { id: string; name: string } | null;
}

interface KindRules {
  state: PersonState;
  tone: SyncTone;
  action: SyncAction;
}

/** What each label means for the person, unless the problem behind it says otherwise. */
const KINDS: Record<SyncStateKind, KindRules> = {
  synced: { state: 'ok', tone: 'fresh', action: 'syncNow' },
  uploading: { state: 'ok', tone: 'neutral', action: 'syncNow' },
  syncing: { state: 'ok', tone: 'neutral', action: 'syncNow' },
  firstUpload: { state: 'ok', tone: 'neutral', action: 'syncNow' },
  // Waiting (state 2) is neutral: the person does nothing, Moony keeps trying (the design's S1a,
  // which replaces the ruling of 2026-11-17 that the server out of reach reads red at once)
  syncingLong: { state: 'waiting', tone: 'neutral', action: 'tryAgain' },
  removing: { state: 'waiting', tone: 'neutral', action: 'none' },
  unreachable: { state: 'waiting', tone: 'neutral', action: 'tryAgain' },
  waitingDevice: { state: 'waiting', tone: 'neutral', action: 'none' },
  waitingHere: { state: 'waiting', tone: 'neutral', action: 'tryAgain' },
  // The person has something to do: red
  update: { state: 'update', tone: 'stale', action: 'update' },
  connectAgain: { state: 'connectAgain', tone: 'stale', action: 'connectAgain' },
  repair: { state: 'repair', tone: 'stale', action: 'repair' },
  unreachableLong: { state: 'server', tone: 'stale', action: 'tryAgain' },
  server: { state: 'server', tone: 'stale', action: 'none' },
  accessEnded: { state: 'server', tone: 'stale', action: 'none' },
  paused: { state: 'server', tone: 'stale', action: 'none' },
};

function view(
  kind: SyncStateKind,
  status: SyncStatus,
  over: Partial<SyncStateView> = {}
): SyncStateView {
  return {
    ...KINDS[kind],
    kind,
    // "Uploading documents and photos" has one wording on every surface
    labelKey: kind === 'uploading' ? 'attachments.uploading' : `indicator.${kind}`,
    rowKey: kind === 'uploading' ? 'attachments.uploading' : `phone.row.${kind}`,
    days: 0,
    ageFrom: kind === 'unreachableLong' ? null : status.lastSuccessAt,
    title: null,
    open: [],
    details: [],
    remove: null,
    ...over,
  };
}

/**
 * Whole UTC days the server has been out of reach, counted from the last success (or when sync was
 * turned on); `null` unless the status carries a transient problem. Phase does not matter.
 */
function outOfReachDays(status: SyncStatus, now: number): number | null {
  if (!status.problem || !TRANSIENT_PROBLEMS.includes(status.problem)) return null;
  const anchor = status.lastSuccessAt ?? status.enabledAt;
  return anchor === null ? 0 : Math.max(0, daysBetween(anchor, now));
}

/**
 * The sync server is out of reach (a transient problem, whatever the phase and however long):
 * actions that only the server can carry out (adding or removing a device, a new recovery kit,
 * deleting the synced data, a repair, a checkout, downloading everything) wait, each with the
 * line that says why. `false` while sync is off or being set up.
 */
export function serverOutOfReach(status: SyncStatus | undefined): boolean {
  if (!status || status.phase === 'off' || status.phase === 'settingUp') return false;
  return status.problem !== null && TRANSIENT_PROBLEMS.includes(status.problem);
}

/** What a running round reads as: finishing a removal, the first upload, one that is slow, or plain syncing. */
function syncingKind(status: SyncStatus, now: number): SyncStateKind {
  if (status.removalPending) return 'removing';
  if (status.firstUpload) return 'firstUpload';
  if (status.syncingSince !== null && now - status.syncingSince > SYNC_SLOW_AFTER_SECS) {
    return 'syncingLong';
  }
  return 'syncing';
}

/** The problems that all mean "this device must connect again" (one state, one button). */
export const REJOIN_PROBLEMS: readonly SyncProblem[] = [
  'keyNotGiven',
  'keyChangeUnverified',
  'unauthorized',
];

/** Problems whose own state outranks the ended access (they need an act here, or say more). */
function outranksAccessEnded(problem: SyncProblem | null): boolean {
  return (
    problem !== null &&
    (REJOIN_PROBLEMS.includes(problem) ||
      problem === 'vaultGone' ||
      problem === 'newerSchema' ||
      problem === 'captureBroken')
  );
}

/** The view while nothing is wrong: a round running, the first copy going up, uploads, or synchronised. */
function calm(status: SyncStatus, now: number): SyncStateView {
  if (status.phase === 'syncing') return view(syncingKind(status, now), status);
  // The first copy goes up while the rest of the sync is idle: say so instead of "synchronised"
  if (status.firstUpload) {
    return view('firstUpload', status, { open: [{ key: 'setup.done.body' }] });
  }
  // A key change another device made, not yet confirmed: the ordinary "syncing", not a problem
  if (status.problem === 'keyRotated') return view('syncing', status);
  // A phase the backend gives only with a problem: without one there is nothing to name or do
  if (status.phase === 'waiting') return view('waitingDevice', status);
  if (status.phase === 'paused' || status.phase === 'error') return view('waitingHere', status);
  // While every waiting upload waits for room on the sync server the label stays "synchronised"
  // (storage spec §3): the line under it and the top bar say what waits
  return view(
    uploadsKeepUnsynced(status) && shownProblem(status.attachments) !== 'noRoom'
      ? 'uploading'
      : 'synced',
    status
  );
}

/** The exact cause in the words it always had (`status.problem.<problem>`), for "Podrobnosti". */
function cause(problem: SyncProblem): SyncText {
  return { key: `status.problem.${problem}` };
}

/** A held change (`gap`, `clockAhead`): its sentence in the open, and its own text and the day a round goes on without it behind "Podrobnosti". */
function heldView(
  problem: SyncProblem,
  status: SyncStatus,
  now: number,
  held: readonly HeldGapView[] | undefined
): SyncStateView {
  const gap = oldestHeld(problem, held);
  // The general sentence while the list of held changes loads
  if (!gap) return view('waitingDevice', status, { open: [cause('gap')] });
  const open = heldOpenText(gap);
  const device = heldGapDevice(gap);
  const days = heldDays(gap, now);
  let own: SyncText;
  if (gap.kind === 'missing') {
    own = { key: 'alert.gap.missing', values: { count: gap.missingChanges, device, days } };
  } else if (gap.kind === 'parent') {
    own = { key: 'alert.gap.waiting', values: { device, days } };
  } else if (gap.datedAt === null) {
    own = { key: 'alert.clockAhead.textFar', values: { device } };
  } else {
    own = { key: 'alert.clockAhead.text', values: { device, date: gap.datedAt }, dates: ['date'] };
  }
  return view('waitingDevice', status, {
    open: [{ key: open.key, values: { device: open.device } }],
    details: [own, { key: 'details.heldUntil', values: { date: gap.skipsAt }, dates: ['date'] }],
  });
}

/**
 * The waiting panel: another device has not finished a change of the device list for a day or
 * more. The one late form of waiting that asks for the person, so it reads red. Its texts and its
 * one button ("Odebrat {name}", only when the device can be removed from here) are the takeover's
 * (ADR 0042, `waitingTexts`).
 */
function waitingPanel(status: SyncStatus, waiting: SyncWaitingForRemover): SyncStateView {
  const texts = waitingTexts(waiting);
  const values = texts.name === null ? undefined : { name: texts.name };
  const removable = texts.removable !== null && texts.name !== null;
  return view('waitingDevice', status, {
    tone: 'stale',
    title: { key: texts.titleKey, values },
    open: texts.bodyKeys.map((key) => ({ key, values })),
    action: removable ? 'removeDevice' : 'none',
    remove:
      texts.removable !== null && texts.name !== null
        ? { id: texts.removable, name: texts.name }
        : null,
  });
}

/** State 5: one repair. `open` says what broke; the exact cause is behind "Podrobnosti". */
function repairView(status: SyncStatus, open: string, details: SyncText[]): SyncStateView {
  return view('repair', status, {
    title: { key: 'problem.repair.title' },
    open: [{ key: open }],
    details,
  });
}

/** The state of a status that carries `problem` (the server out of reach and an ended access are placed before). */
function problemView(
  problem: SyncProblem,
  status: SyncStatus,
  now: number,
  held: readonly HeldGapView[] | undefined
): SyncStateView {
  const own = status.ownServer;
  switch (problem) {
    // ---- 2: waiting. The person does nothing.
    case 'offline':
    case 'relayError':
    case 'rateLimited': {
      const days = outOfReachDays(status, now) ?? 0;
      if (days < SYNC_STALE_DAYS) {
        return view('unreachable', status, {
          open: [{ key: 'status.unreachableNote' }],
          details: [cause(problem)],
        });
      }
      // ---- 6: a week without the server is no longer something to wait out
      return view('unreachableLong', status, {
        days,
        open: [cause('offline'), ...(own ? [{ key: 'problem.server.askOperator' }] : [])],
        details: problem === 'offline' ? [] : [cause(problem)],
      });
    }
    case 'secureStorage':
      return view('waitingHere', status, { open: [cause(problem)] });
    case 'gap':
    case 'clockAhead':
      return heldView(problem, status, now, held);
    // No longer produced: a missing parent waits like a gap (`status.rs`)
    case 'missingParent':
      return view('waitingDevice', status, { open: [cause('gap')] });
    case 'keyRotated':
    case 'keyChangeWaiting': {
      if (status.waitingForRemover !== null) return waitingPanel(status, status.waitingForRemover);
      // Only a change still being confirmed reaches here with `keyRotated`; it reads as syncing
      if (problem === 'keyRotated') return view('syncing', status);
      return status.ownChangeFinishing
        ? view('removing', status, {
            open: [{ key: 'status.wait.ownChange' }],
            details: [{ key: 'status.problem.keyChangeWaitingOwn' }],
          })
        : view('waitingDevice', status, {
            open: [{ key: 'status.wait.otherDevice' }],
            details: [cause(problem)],
          });
    }
    case 'internal': {
      const since = status.problemSince;
      if (since !== null && now - since >= INTERNAL_WAITS_SECS) {
        return repairView(status, 'problem.repair.stopped', [cause(problem)]);
      }
      return view('waitingHere', status, {
        open: [cause(problem), { key: 'status.wait.keepsTrying' }],
      });
    }
    // ---- 3: update the app
    case 'newerSchema':
      return view('update', status, { open: [cause(problem)] });
    // ---- 4: connect this device again
    case 'keyNotGiven':
    case 'keyChangeUnverified':
    case 'unauthorized':
      return view('connectAgain', status, {
        title: { key: 'problem.rejoin.title' },
        open: [{ key: 'problem.rejoin.body' }],
        details: [
          { key: 'problem.rejoin.why' },
          ...(problem === 'unauthorized'
            ? [cause(problem)]
            : status.rejoinBy
              ? [{ key: 'problem.rejoin.by', values: { by: status.rejoinBy } }]
              : []),
        ],
      });
    // ---- 5: repair this device
    case 'captureBroken':
      return repairView(status, 'problem.repair.here', [cause(problem)]);
    case 'undecryptable':
    case 'invalidChain':
    case 'quarantined':
      // ---- 6: the repair was made for exactly this and the problem came back. The fault is in
      // the synced data on the server; the repair is not offered again, and the way out is the
      // last resort (removing the device whose chain forked does not help: `quarantine_exit.rs`)
      if (status.repairDidNotHelp) {
        return view('server', status, {
          open: [{ key: 'problem.repairFailed' }],
          details: [cause(problem), { key: 'details.lastResort' }],
        });
      }
      return repairView(status, 'problem.repair.incoming', [cause(problem)]);
    // ---- 6: the server or the account
    case 'lapsed':
      // Moony cloud's ended access is placed before (`accessEnded`), with its own notice
      return own
        ? view('paused', status, {
            title: { key: 'alert.lapsed.titleOwnServer' },
            open: [{ key: 'alert.lapsed.selfHosted' }],
          })
        : view('accessEnded', status);
    case 'vaultGone':
      // On Moony cloud the surfaces say it in the access wording for a deleted copy
      return view('server', status, {
        open: [{ key: 'alert.vaultGone.text' }],
        details: [cause(problem)],
        action: 'turnOffOrRetry',
      });
    case 'quotaExceeded':
      return view('server', status, {
        open: [{ key: 'problem.server.full' }, ...(own ? [{ key: 'problem.server.askRoom' }] : [])],
        details: [cause(problem)],
      });
    case 'snapshotTooLarge':
      return view('server', status, { open: [cause(problem)] });
    case 'serverWentBack':
      return view('server', status, {
        open: [{ key: 'problem.server.wentBack' }],
        details: [cause(problem)],
      });
    default: {
      // A new SyncProblem must be placed above: this fails to compile until it is
      const unhandled: never = problem;
      return unhandled;
    }
  }
}

/**
 * The one function that says where sync stands for a person: which of six states, the label, the
 * sentences in the open, the one button and what "Podrobnosti" holds. The status row, the panel,
 * the top bar and the phone all read it, so they never contradict each other. `now` in unix
 * seconds; `held` is the list of held changes the panel fetches (a held change names its device
 * and its day from it). `null` while sync is off or being set up (no indicator).
 *
 * The backend's order among problems is untouched (`status.rs`): this function only reads the one
 * problem the status reports. Precedence here: the server out of reach (a retry round keeps it, so
 * the label never flickers back to "syncing"); then Moony cloud's ended access, unless the problem
 * needs an act on this device or says more (vault gone, a rejoin, a newer schema, broken change
 * tracking); then a status without a problem (a round running, the first copy, uploads,
 * synchronised); then the problem's own state, which a running round does not hide.
 *
 * A miss this device went on without is a quiet line of the surfaces while it is news
 * (`missedLineShown`); after that it stays behind "Podrobnosti" for as long as it stands.
 */
export function syncState(
  status: SyncStatus | undefined,
  now: number,
  held?: readonly HeldGapView[]
): SyncStateView | null {
  if (!status || status.phase === 'off' || status.phase === 'settingUp') return null;
  const problem = status.problem;
  const waitsForPanel = problem === 'keyRotated' && status.waitingForRemover !== null;
  let shown: SyncStateView;
  if (problem !== null && TRANSIENT_PROBLEMS.includes(problem)) {
    shown = problemView(problem, status, now, held);
  } else if (accessEnded(status, now) && !outranksAccessEnded(problem)) {
    // Moony cloud's access ended (a write met 402, or the vault's end is past): its own words on
    // every surface, and its own notice in place of the panel (`HostedAccessNotice`)
    shown = view('accessEnded', status);
  } else if (problem === null || (problem === 'keyRotated' && !waitsForPanel)) {
    shown = calm(status, now);
  } else {
    shown = problemView(problem, status, now, held);
  }
  if (status.missedChanges && !missedLineShown(status.missedChanges, now)) {
    shown.details.push({ key: 'status.note.missed' });
  }
  return shown;
}

/**
 * The server is out of reach under 7 days (`syncState`'s `unreachable`): the status line says so
 * with the line that sync resumes on its own, and no panel comes with it. `now` in unix seconds.
 */
export function isRecentlyOutOfReach(status: SyncStatus, now: number): boolean {
  const days = outOfReachDays(status, now);
  return days !== null && days < SYNC_STALE_DAYS;
}

export type SyncAgeKey = 'justNow' | 'minutes' | 'hours' | 'days';

/** "před 4 min": whole minutes/hours/days since `from`; under a minute or in the future is `justNow` (count 0). */
export function syncAge(from: number, now: number): { key: SyncAgeKey; count: number } {
  const elapsed = now - from;
  if (elapsed < 60) return { key: 'justNow', count: 0 };
  if (elapsed < 3_600) return { key: 'minutes', count: Math.floor(elapsed / 60) };
  if (elapsed < 86_400) return { key: 'hours', count: Math.floor(elapsed / 3_600) };
  return { key: 'days', count: Math.floor(elapsed / 86_400) };
}

export type SyncProblemStateKind = 'rejoin' | 'waitingForRemover';

export interface SyncProblemState {
  kind: SyncProblemStateKind;
  /** `rejoin`: the device that made the key change, which this device does not know (`rejoinBy`); `waitingForRemover`: the device awaited. */
  by: string | null;
  /** `waitingForRemover`: since when (unix seconds). */
  since: number | null;
  /** `waitingForRemover`: the ID of the awaited device when it can be removed from here, else `null`. */
  removable?: string | null;
  /** `waitingForRemover`: neither removable from here nor finishable by this device. */
  lastResort?: boolean;
}

/**
 * The state the status card shows for a key-change problem: `keyNotGiven`, `keyChangeUnverified`
 * and `unauthorized` are one "connect this device again" state; a confirmation awaited for more
 * than a day (`waitingForRemover`, beside `keyChangeWaiting` or `keyRotated`) is the waiting state.
 * `null` for any other problem. A rejoin wins over waiting.
 */
export function syncProblemState(status: SyncStatus | undefined): SyncProblemState | null {
  if (!status || status.phase === 'off' || status.phase === 'settingUp') return null;
  const problem = status.problem;
  if (problem !== null && REJOIN_PROBLEMS.includes(problem)) {
    return { kind: 'rejoin', by: problem === 'unauthorized' ? null : status.rejoinBy, since: null };
  }
  if (
    status.waitingForRemover !== null &&
    (problem === 'keyChangeWaiting' || problem === 'keyRotated')
  ) {
    return {
      kind: 'waitingForRemover',
      by: status.waitingForRemover.by,
      since: status.waitingForRemover.since,
      removable: status.waitingForRemover.removable,
      lastResort: status.waitingForRemover.lastResort,
    };
  }
  return null;
}

export type PopoverLineKind =
  | 'removed'
  | 'afterKitJoin'
  | 'overrun'
  | 'removalNotDone'
  | 'removalNotice'
  | 'newDevices'
  | 'kitUsed';

/** One extra line of the top-bar "Stav dat" popover: its `deviceSync` key, text values and unix-second dates to format. */
export interface PopoverLine {
  kind: PopoverLineKind;
  key: string;
  values: Record<string, string | number>;
  /** Names of values that are unix seconds the view formats as dates. */
  dates: string[];
}

/**
 * The lines the popover adds for notices: this device was removed (readable with sync off), the
 * Kit joiner's decision, changes applied past a removal, a removal that did not happen, another
 * device's key change, new devices and a used recovery kit; one line each, in that order. The
 * lines of the boxes last as long as their boxes; the two for what the device list records
 * (another device's key change, devices added from another device) end once the list was on
 * screen, without a click.
 */
export function statusPopoverLines(status: SyncStatus | undefined): PopoverLine[] {
  if (!status) return [];
  const lines: PopoverLine[] = [];
  if (status.removedNotice) {
    lines.push({
      kind: 'removed',
      key: status.removedNotice.left ? 'popover.line.left' : 'popover.line.removed',
      values: {},
      dates: [],
    });
  }
  if (status.phase === 'off' || status.phase === 'settingUp') return lines;
  if (status.afterKitJoin) {
    lines.push({ kind: 'afterKitJoin', key: 'popover.line.afterKitJoin', values: {}, dates: [] });
  }
  if (status.keyChangeOverrun) {
    lines.push({ kind: 'overrun', key: 'popover.line.overrun', values: {}, dates: [] });
  }
  if (status.removalNotDone) {
    lines.push({
      kind: 'removalNotDone',
      key: 'popover.line.removalNotDone',
      values: {},
      dates: [],
    });
  }
  const notice = status.removalNotice;
  if (notice) {
    const removedNothing = notice.removed.length === 0;
    lines.push({
      kind: 'removalNotice',
      key:
        removedNothing && notice.kitReplaced ? 'popover.line.newKit' : 'popover.line.removalNotice',
      values: { by: notice.by, names: notice.removed.join(', ') },
      dates: [],
    });
  }
  if (status.newDevices.length > 0) {
    lines.push({
      kind: 'newDevices',
      key: 'popover.line.newDevices',
      values: { names: status.newDevices.map((device) => device.name).join(', ') },
      dates: [],
    });
  }
  if (status.kitUsed !== null) {
    lines.push({
      kind: 'kitUsed',
      key: 'popover.line.kitUsed',
      values: { at: status.kitUsed },
      dates: ['at'],
    });
  }
  return lines;
}
