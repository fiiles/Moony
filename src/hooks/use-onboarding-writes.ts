import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { rememberGreetingName } from '@/hooks/use-auth';
import { useFirstItemWriter } from '@/hooks/use-first-item-writer';
import { offerFirstItemRetry } from '@/lib/first-item-retry';
import { authApi, categorizationApi } from '@/lib/tauri-api';
import { translateApiError } from '@/lib/translate-api-error';
import { once } from '@/utils/once';
import {
  mayStartWrites,
  type OnboardingEvent,
  type OnboardingState,
} from '@/utils/onboarding-flow';
import {
  planOnboardingWrites,
  runOnboardingWrites,
  settleOnboardingWrites,
  type OnboardingWrite,
  type OnboardingWritesOutcome,
} from '@/utils/onboarding-writes';
import { todayIsoUtc, utcDayStart } from '@/utils/period';

/**
 * Runs the wizard's planned writes once the profile exists (both wizards, spec D2). The plan is
 * run once per wizard: a second call on the same hook instance (a double click, a repeated effect)
 * returns the first call's promise and starts nothing, so no second account is created. A failed
 * first item is retried through the hand-over (`offerFirstItemRetry`), never by running the plan
 * again.
 */
export function useOnboardingWrites() {
  const queryClient = useQueryClient();
  const writeFirstItem = useFirstItemWriter();
  const run = useRef<(() => Promise<OnboardingWritesOutcome>) | null>(null);

  return (writes: OnboardingWrite[]): Promise<OnboardingWritesOutcome> => {
    // The first call's writes are the only ones that ever run
    run.current ??= once(() =>
      runOnboardingWrites(writes, {
        updateProfile: async (update) => {
          const profile = await authApi.updateProfile(update);
          queryClient.setQueryData(['user-profile'], profile);
          // The account step asked no name on the declined path: the lock screen greets by it now
          if (update.name) rememberGreetingName(profile.name);
        },
        enableRulePack: async (packId) => {
          const packs = await categorizationApi.getRulePacks();
          const enabled = new Set(packs.filter((p) => p.enabled).map((p) => p.packId));
          enabled.add('global');
          enabled.add(packId);
          await categorizationApi.setRulePacksEnabled([...enabled]);
          // The settings card and the rules page read this key
          await queryClient.invalidateQueries({ queryKey: ['rulePacks'] });
        },
        writeFirstItem,
      })
    );
    return run.current();
  };
}

/** What a wizard holds outside its reducer state, read when the writes start. */
export interface WizardWriteChoices {
  /** Rule-pack id (`cz`), or null for "Jiná / není v seznamu". */
  country: string | null;
  /** The name asked on Co sledovat; written only on the declined path. */
  name: string;
  /** The main currency picked on Co sledovat. */
  currency: string;
}

/**
 * The wizard's writes, once, after the profile exists (both wizards, spec D2): when the reducer
 * makes them `due` and the app is unlocked (`mayStartWrites`; a locked app holds them until the
 * unlock), it plans them from the state and `choices` as they are then, runs them through the
 * single-flight `useOnboardingWrites` and reports the outcome (`settleOnboardingWrites`: the
 * part-failed toast, the first item's toast and its hand-over). `onSettled` is the wizard's own next
 * step, whatever the outcome: the desktop finishes, the phone moves on to its tail.
 */
export function useWizardWrites({
  state,
  appStatus,
  dispatch,
  choices,
  onSettled,
}: {
  state: OnboardingState;
  appStatus: string;
  dispatch: (event: OnboardingEvent) => void;
  choices: WizardWriteChoices;
  onSettled: () => void | Promise<void>;
}): void {
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const runWrites = useOnboardingWrites();
  // The effect below starts once and ends long after: it reads what the wizard holds by then
  const latest = useRef({ state, choices, dispatch, onSettled });
  latest.current = { state, choices, dispatch, onSettled };
  // A repeated effect (a re-render, an unlock, Strict Mode) never starts the writes twice
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !mayStartWrites(state.writes, appStatus)) return;
    started.current = true;
    const { areas, firstItem, path } = latest.current.state;
    const { country, name, currency } = latest.current.choices;
    latest.current.dispatch({ type: 'writesStarted' });
    void (async () => {
      await settleOnboardingWrites(
        () =>
          runWrites(
            planOnboardingWrites({
              areas,
              country,
              ...(path === 'declined' ? { name: name.trim() } : {}),
              path,
              currency,
              firstItem,
              today: utcDayStart(todayIsoUtc()),
            })
          ),
        areas,
        {
          partFailed: () => toast.error(t('onboarding.writes.partFailed')),
          firstItemFailed: (error) =>
            toast.error(t('onboarding.firstItem.failed'), {
              description: translateApiError(error as Error, tc),
            }),
          offerRetry: offerFirstItemRetry,
        }
      );
      latest.current.dispatch({ type: 'writesFinished' });
      try {
        await latest.current.onSettled();
      } catch (error) {
        console.error('The first run could not move on after its writes:', error);
      }
    })();
  }, [state.writes, appStatus]); // eslint-disable-line react-hooks/exhaustive-deps -- runs once per due phase
}
