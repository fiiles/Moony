/**
 * The first run's flow on both platforms (spec 2026-12-06 D2): Co sledovat → První krok → Jméno a
 * heslo → Klíč. The database exists only once the key is confirmed, so the areas and the first
 * item are remembered and written after `profileCreated` (`writes: 'due'`); a declined join has
 * its profile already and writes as soon as the first step is decided. Pure: the hooks run the
 * commands and dispatch what happened.
 */
import {
  firstItemKinds,
  firstItemPreview,
  type FirstItemDraft,
  type PreviewSlot,
} from '@/utils/first-item';
import { ALL_AREAS, canSwitchArea, type TrackedAreas } from '@/utils/tracked-areas';

export type OnboardingPath = 'new' | 'join' | 'declined';
export type OnboardingStep = 'areas' | 'firstItem' | 'account' | 'recovery' | 'connect';

const STEPS: Record<OnboardingPath, readonly OnboardingStep[]> = {
  new: ['areas', 'firstItem', 'account', 'recovery'],
  join: ['account', 'recovery', 'connect'],
  declined: ['account', 'recovery', 'connect', 'areas', 'firstItem'],
};

export function onboardingSteps(path: OnboardingPath): OnboardingStep[] {
  return [...STEPS[path]];
}

/**
 * The `auth` key of a step's name in the step list (both platforms). The account step is named by
 * what it asked: "Jméno a heslo", or only this device's password on the join path, and still after a
 * declined join, where no name was asked on it (the name comes on Co sledovat).
 */
export function onboardingStepLabelKey(step: OnboardingStep, path: OnboardingPath): string {
  if (step === 'account' && path !== 'new') return 'onboarding.steps.devicePassword';
  return `onboarding.steps.${step}`;
}

export type FirstItemChoice =
  { status: 'open' } | { status: 'skipped' } | { status: 'chosen'; draft: FirstItemDraft };

export interface OnboardingState {
  path: OnboardingPath;
  step: OnboardingStep;
  areas: TrackedAreas;
  firstItem: FirstItemChoice;
  /** `confirm_setup` succeeded: the encrypted database exists. */
  profileExists: boolean;
  /** `waiting` until the profile exists and the first step is decided; `due` → `running` → `done`. */
  writes: 'waiting' | 'due' | 'running' | 'done';
  /** The join brought the synced profile: nothing to write. */
  joined: boolean;
}

export type OnboardingEvent =
  | { type: 'toggleArea'; area: keyof TrackedAreas; on: boolean }
  | { type: 'areasDone' }
  | { type: 'firstItemChosen'; draft: FirstItemDraft }
  | { type: 'firstItemSkipped' }
  | { type: 'startJoin' }
  | { type: 'keyPrepared' }
  | { type: 'back' }
  | { type: 'profileCreated' }
  | { type: 'joined' }
  | { type: 'joinDeclined' }
  | { type: 'writesStarted' }
  | { type: 'writesFinished' };

export function initialOnboardingState(entry: 'new' | 'join' = 'new'): OnboardingState {
  return {
    path: entry,
    step: entry === 'join' ? 'account' : 'areas',
    areas: { ...ALL_AREAS },
    firstItem: { status: 'open' },
    profileExists: false,
    writes: 'waiting',
    joined: false,
  };
}

function fitting(choice: FirstItemChoice, areas: TrackedAreas): FirstItemChoice {
  if (choice.status !== 'chosen') return choice;
  return firstItemKinds(areas).includes(choice.draft.kind) ? choice : { status: 'open' };
}

function decide(state: OnboardingState, firstItem: FirstItemChoice): OnboardingState {
  return state.path === 'declined'
    ? { ...state, firstItem, writes: 'due' }
    : { ...state, firstItem, step: 'account' };
}

function previous(state: OnboardingState): OnboardingState | null {
  if (state.writes !== 'waiting' || state.joined) return null;
  const { path, step, profileExists } = state;
  if (step === 'recovery' && !profileExists) return { ...state, step: 'account' };
  if (path === 'new' && step === 'firstItem') return { ...state, step: 'areas' };
  if (path === 'new' && step === 'account') return { ...state, step: 'firstItem' };
  if (path === 'join' && step === 'account') return { ...state, path: 'new', step: 'areas' };
  if (path === 'declined' && step === 'firstItem') return { ...state, step: 'areas' };
  return null;
}

export function canGoBack(state: OnboardingState): boolean {
  return previous(state) !== null;
}

export function onboardingReducer(state: OnboardingState, event: OnboardingEvent): OnboardingState {
  const open = state.writes === 'waiting';
  switch (event.type) {
    case 'toggleArea': {
      if (state.step !== 'areas' || !open) return state;
      if (!canSwitchArea(state.areas, event.area, event.on)) return state;
      const areas = { ...state.areas, [event.area]: event.on };
      return { ...state, areas, firstItem: fitting(state.firstItem, areas) };
    }
    case 'areasDone':
      return state.step === 'areas' && open ? { ...state, step: 'firstItem' } : state;
    case 'firstItemChosen':
      if (state.step !== 'firstItem' || !open) return state;
      if (!firstItemKinds(state.areas).includes(event.draft.kind)) return state;
      return decide(state, { status: 'chosen', draft: event.draft });
    case 'firstItemSkipped':
      return state.step === 'firstItem' && open ? decide(state, { status: 'skipped' }) : state;
    case 'startJoin':
      return state.path === 'new' && state.step === 'areas'
        ? { ...state, path: 'join', step: 'account' }
        : state;
    case 'keyPrepared':
      return state.step === 'account' && !state.profileExists
        ? { ...state, step: 'recovery' }
        : state;
    case 'back':
      return previous(state) ?? state;
    case 'profileCreated':
      if (state.step !== 'recovery' || state.profileExists) return state;
      return state.path === 'join'
        ? { ...state, profileExists: true, step: 'connect' }
        : { ...state, profileExists: true, writes: 'due' };
    case 'joined':
      return state.step === 'connect' && state.path === 'join'
        ? { ...state, joined: true, writes: 'done' }
        : state;
    case 'joinDeclined':
      return state.step === 'connect' && state.path === 'join' && !state.joined
        ? { ...state, path: 'declined', step: 'areas' }
        : state;
    case 'writesStarted':
      return state.writes === 'due' ? { ...state, writes: 'running' } : state;
    case 'writesFinished':
      return state.writes === 'running' ? { ...state, writes: 'done' } : state;
  }
}

/**
 * What the wizard's preview shows of the first item: the form's value while it is being filled,
 * the chosen item on the later steps, nothing on Co sledovat, on the join path or when the item's
 * area is off. `open` is the draft of the kind the first step shows.
 */
export function wizardPreviewItem(
  state: OnboardingState,
  open: FirstItemDraft
): { slot: PreviewSlot; amount: number; currency: string } | null {
  if (state.step === 'areas') return null;
  const draft =
    state.step === 'firstItem'
      ? open
      : state.firstItem.status === 'chosen'
        ? state.firstItem.draft
        : null;
  if (!draft || !firstItemKinds(state.areas).includes(draft.kind)) return null;
  return firstItemPreview(draft);
}

/** The "I have saved the key" tick counts only for the key that is shown; no key, not saved. */
export function isKeySaved(tickedKey: string | null, shownKey: string | null): boolean {
  return shownKey !== null && tickedKey === shownKey;
}

/**
 * Whether the due writes may start now: only while the app is unlocked (both wizards). After a lock
 * (the phone's background lock, the desktop's idle lock: the declined path has its profile, so the
 * lock can land before the first step is decided) the writes wait and run, once, when the app is
 * unlocked again.
 */
export function mayStartWrites(writes: OnboardingState['writes'], appStatus: string): boolean {
  return writes === 'due' && appStatus === 'unlocked';
}

/**
 * What the auth page (`auth-page.tsx`, the phone's `Lock.tsx`) puts on screen while a first run may
 * be up: `wizard` (its step), `unlock` (the unlock form over the wizard, which stays mounted
 * underneath, hidden and inert: the profile exists and the app was locked, by the phone's background
 * lock or the desktop's idle lock) or `none` (no wizard: the page's own screens). Before the profile
 * exists nothing can be locked (`needs_setup`), so the wizard is always shown.
 */
export function wizardSurface(input: {
  wizardActive: boolean;
  appStatus: string;
  profileExists: boolean;
}): 'wizard' | 'unlock' | 'none' {
  if (!input.wizardActive) return 'none';
  return input.profileExists && input.appStatus === 'locked' ? 'unlock' : 'wizard';
}
