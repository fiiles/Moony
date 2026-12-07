/**
 * The phone's first run (spec 2026-12-06 D2, open point 8): the desktop's order from
 * `onboardingSteps` in one column, then the phone's own Biometrie and Záloha. Pure: the flow's
 * state lives in `use-first-run.ts` (the shared reducer), the steps in `src/mobile/pages/first-run/`.
 */
import { amountInputText, signedAmountInput } from '@/mobile/lib/amount-input';
import {
  onboardingSteps,
  type OnboardingPath,
  type OnboardingState,
  type OnboardingStep,
} from '@/utils/onboarding-flow';

export type TailStep = 'biometrics' | 'backup';
export type FirstRunStep = OnboardingStep | TailStep;

/** Where the run ends: the overview, or Settings → Synchronizace ("Nastavte synchronizaci"). */
export type FirstRunExit = 'overview' | 'sync';

const TAIL: readonly TailStep[] = ['biometrics', 'backup'];

/**
 * The steps this phone goes through: the reducer's list for the path, then "Biometrie" where
 * biometry can be used and "Záloha" where a backup can be made (`canBackup` false: Android for now,
 * audit C7) unless the sync flag is on (`syncFeature`): the step then leads with "Nastavit
 * synchronizaci", which works without backups. A join has no Záloha: the synced profile is the copy.
 */
export function firstRunSteps(input: {
  biometryAvailable: boolean;
  canBackup?: boolean;
  syncFeature?: boolean;
  path?: OnboardingPath;
}): FirstRunStep[] {
  const path = input.path ?? 'new';
  const tail: TailStep[] = [];
  if (input.biometryAvailable) tail.push('biometrics');
  if (path !== 'join' && (input.canBackup !== false || input.syncFeature === true))
    tail.push('backup');
  return [...onboardingSteps(path), ...tail];
}

/**
 * The phone's own step after `current` (`null`: the core run just ended), or `null` at the end.
 * `current` need not be in the list: it is recomputed when the biometry status is read again, and
 * the person on "Biometrie" must still move on when it no longer lists that step.
 */
export function nextTailStep(
  steps: readonly FirstRunStep[],
  current: FirstRunStep | null
): TailStep | null {
  const after =
    current !== null && TAIL.includes(current as TailStep) ? TAIL.indexOf(current as TailStep) : -1;
  return TAIL.find((step, i) => i > after && steps.includes(step)) ?? null;
}

/** "3 / 6": the 1-based place of `current` in the list that is shown, and the list's length. */
export function stepIndex(
  steps: readonly FirstRunStep[],
  current: FirstRunStep
): { index: number; total: number } {
  const i = steps.indexOf(current);
  return { index: (i === -1 ? steps.length - 1 : i) + 1, total: steps.length };
}

/**
 * What an amount field typed as the first item draft's dot-decimal text (`"95 300,50"` becomes
 * `"95300.50"`); `negative` is the ± toggle of an account balance. Blank stays blank; text that is
 * not a number stays as typed, so `validateFirstItem` names the field instead of the draft
 * silently becoming something else.
 */
export function amountFromText(text: string, negative: boolean): string {
  if (text.trim() === '') return '';
  return signedAmountInput(text, negative) ?? text.trim();
}

/**
 * A draft's amount as the text its field starts with (back to the step, another kind): the UI
 * language's decimal separator, no float noise. With `splitSign` the minus goes to the ± toggle
 * (the account balance); otherwise it stays in the text.
 */
export function amountToText(
  value: string,
  locale: string,
  splitSign: boolean
): { text: string; negative: boolean } {
  const negative = splitSign && /^-\d/.test(value.trim());
  const magnitude = negative ? value.trim().slice(1) : value;
  return { text: amountInputText(magnitude, locale), negative };
}

/**
 * Whether the due writes may start now: only while the app is unlocked. After a lock in the
 * background (the declined path has its profile, so the lock can land before the first step is
 * decided) the writes wait and run, once, when the app is unlocked again.
 */
export function mayStartWrites(writes: OnboardingState['writes'], appStatus: string): boolean {
  return writes === 'due' && appStatus === 'unlocked';
}

/**
 * What `Lock.tsx` puts on screen while a first run may be up: `wizard` (its step), `unlock` (the
 * unlock form over the wizard, which stays mounted underneath: the profile exists and the app was
 * locked, e.g. by the background lock) or `none` (no wizard: the lock page's own screens). Before
 * the profile exists nothing can be locked (`needs_setup`), so the wizard is always shown.
 */
export function wizardSurface(input: {
  wizardActive: boolean;
  appStatus: string;
  profileExists: boolean;
}): 'wizard' | 'unlock' | 'none' {
  if (!input.wizardActive) return 'none';
  return input.profileExists && input.appStatus === 'locked' ? 'unlock' : 'wizard';
}
