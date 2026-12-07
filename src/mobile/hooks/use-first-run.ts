import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import type { CurrencyCode } from '@shared/currencies';
import type { setupSchema } from '@shared/schema';
import { rememberGreetingNameFromProfile, useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { useOnboardingWrites } from '@/hooks/use-onboarding-writes';
import { BIOMETRIC_STATUS_KEY } from '@/lib/biometrics';
import { offerFirstItemRetry } from '@/lib/first-item-retry';
import { biometricApi, onboardingApi } from '@/lib/tauri-api';
import { translateApiError } from '@/lib/translate-api-error';
import {
  emptyFirstItems,
  firstItemKinds,
  followMainCurrency,
  retryableFirstItem,
  shownKind,
  type FirstItemDraft,
  type FirstItemDrafts,
  type FirstItemKind,
} from '@/utils/first-item';
import {
  RULE_PACK_COUNTRY_IDS,
  countryOptionsFromPacks,
  defaultCurrencyForRegion,
  packIdForRegion,
  regionFromLocale,
} from '@/utils/locale-defaults';
import {
  canGoBack,
  initialOnboardingState,
  isKeySaved,
  onboardingReducer,
} from '@/utils/onboarding-flow';
import { planOnboardingWrites } from '@/utils/onboarding-writes';
import { todayIsoUtc, utcDayStart } from '@/utils/period';
import { exportsOnThisDevice } from '@/mobile/lib/export-file';
import {
  firstRunSteps,
  mayStartWrites,
  nextTailStep,
  type FirstRunExit,
  type FirstRunStep,
  type TailStep,
} from '@/mobile/lib/first-run';

/** What the account form holds: the values that become the profile, and the password twice. */
export type SetupFormValues = z.infer<typeof setupSchema>;

/**
 * The phone's first run, step by step (spec 2026-12-06 D2). The flow is the desktop wizard's: the
 * same reducer (`onboarding-flow.ts`: Co sledovat → První krok → Jméno a heslo → Klíč), the same
 * writes after the profile exists (`useOnboardingWrites`), the same first-item drafts, one per
 * kind. On top of it the phone has its own tail: Biometrie and Záloha.
 *
 * The encrypted database exists only once the recovery key is confirmed, so the areas and the
 * first item are remembered and written once, after `profileCreated`; the phone then moves on to
 * its tail while the writes run, and this hook, mounted by `FirstRun` for as long as `Lock.tsx`
 * keeps the wizard up (`wizardActive`), is what finishes them. `onFinished` is called once the last
 * step is done, with where the run ends (the overview, or Settings → Synchronizace).
 *
 * With sync built in, Co sledovat also offers the join path (spec 2026-11-14 §5.2): the account
 * step asks only this device's password, kept in memory for Připojení and dropped when that step
 * ends either way; a join ends the run after Biometrie, Připojení left without sync continues with
 * Co sledovat and První krok, the name asked on the first.
 *
 * The Biometrie step is in the list only where the biometry status (it needs no session, so it is
 * read from the first screen) says biometrics can be used.
 */
export function useFirstRun({
  language,
  onFinished,
  entryPath,
}: {
  language: string;
  onFinished: (to: FirstRunExit) => void;
  /** Where the run starts: `join` opens on the account step (entered from the choice screen). */
  entryPath?: 'new' | 'join';
}) {
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const { t: tSync } = useTranslation('deviceSync');
  const { appStatus, setupMutation, confirmSetupMutation, recoveryKey, clearRecoveryKey } =
    useAuth();
  const runWrites = useOnboardingWrites();

  const [state, dispatch] = useReducer(
    onboardingReducer,
    entryPath ?? 'new',
    initialOnboardingState
  );
  /** The phone's own steps, once the core run is over. */
  const [tail, setTail] = useState<TailStep | null>(null);
  const step: FirstRunStep = tail ?? state.step;

  const systemRegion = useMemo(() => regionFromLocale(navigator.language), []);
  /**
   * Join path: the device password typed on the account step, kept in memory only for Připojení
   * (a scanned pairing starts with it, a Kit join sends it) and dropped when that step ends.
   */
  const [joinPassword, setJoinPassword] = useState<string | null>(null);
  const [currency, setCurrencyState] = useState<CurrencyCode>(() =>
    defaultCurrencyForRegion(systemRegion)
  );
  // A rule-pack id ("cz"), or null for "Jiná / není v seznamu"
  const [country, setCountry] = useState<string | null>(() =>
    packIdForRegion(systemRegion, [...RULE_PACK_COUNTRY_IDS])
  );
  /** The name the declined path asks on Co sledovat (the join path's account step asked none). */
  const [declinedName, setDeclinedName] = useState('');
  // The form's values survive a trip back from the recovery key (the desktop wizard keeps its form)
  const [accountDraft, setAccountDraft] = useState<SetupFormValues | null>(null);
  const [finishing, setFinishing] = useState(false);
  const finishingRef = useRef(false);

  // ---------------- První krok: one draft per kind, nothing typed is lost ----------------
  const [drafts, setDrafts] = useState<FirstItemDrafts>(() => emptyFirstItems(currency));
  const [wantedKind, setWantedKind] = useState<FirstItemKind>('account');
  const kinds = firstItemKinds(state.areas);
  const kind = shownKind(state.areas, wantedKind);
  const draft = drafts[kind];

  const setCurrency = (next: CurrencyCode) => {
    // A first-item form nobody typed into follows the main currency; a typed one keeps its own
    setDrafts((d) => followMainCurrency(d, currency, next));
    setCurrencyState(next);
  };
  const changeDraft = (next: FirstItemDraft) => setDrafts((d) => ({ ...d, [next.kind]: next }));

  const countryName = useMemo(
    () =>
      country === null
        ? null
        : (countryOptionsFromPacks([...RULE_PACK_COUNTRY_IDS], language).find(
            (option) => option.packId === country
          )?.name ?? null),
    [country, language]
  );

  // Whether biometrics can be used here. The status needs neither a session nor a profile, so it is
  // known from the first screen and the step count never changes under the progress line. A status
  // that cannot be read (the desktop shell, a browser tab) is no biometry.
  const biometry = useQuery({ queryKey: BIOMETRIC_STATUS_KEY, queryFn: biometricApi.status });
  const biometryAvailable = biometry.data?.available ?? false;
  // Where a backup cannot be made (not iOS yet) the run ends without the "Záloha" step (audit C7),
  // unless sync is built in: the step then leads with sync, which needs no backup
  const canBackup = exportsOnThisDevice(import.meta.env.TAURI_ENV_PLATFORM ?? '');
  const syncFeature = useDeviceSyncFeature();
  const steps = useMemo(
    () => firstRunSteps({ biometryAvailable, canBackup, syncFeature, path: state.path }),
    [biometryAvailable, canBackup, syncFeature, state.path]
  );
  // The writes' effect ends a long time after it started: it reads the list as it is by then
  const stepsRef = useRef(steps);
  stepsRef.current = steps;

  // Keys are prepared → show the recovery step.
  useEffect(() => {
    if (recoveryKey && state.step === 'account') dispatch({ type: 'keyPrepared' });
  }, [recoveryKey, state.step]);
  // A lock closes the database under Připojení: the step can join no more, the password goes
  if (state.step === 'connect' && appStatus === 'locked' && joinPassword !== null)
    setJoinPassword(null);

  // ---------------- Jméno a heslo: prepare the keys ----------------

  // A double tap or a second Enter must not prepare two keys
  const settingUp = useRef(false);
  const prepare = (name: string, password: string) =>
    setupMutation.mutate(
      { name, password, language, currency },
      { onSettled: () => (settingUp.current = false) }
    );

  const submitAccount = (data: SetupFormValues) => {
    if (settingUp.current || setupMutation.isPending) return;
    settingUp.current = true;
    setAccountDraft(data);
    prepare(data.name, data.password);
  };

  /**
   * Join path: only the device password; the synced profile brings name and currency (the backend
   * checks only the password and the currency here). The password stays in memory for Připojení.
   */
  const submitJoinPassword = (password: string) => {
    if (settingUp.current || setupMutation.isPending) return;
    settingUp.current = true;
    setJoinPassword(password);
    prepare('', password);
  };

  // ---------------- Klíč: discard it, or create the database ----------------

  // The key is shown until the profile is written; `heldKey` outlives the hook's copy only for that
  const [heldKey, setHeldKey] = useState<string | null>(null);
  const shownKey = state.step === 'recovery' ? (recoveryKey ?? heldKey) : null;
  // The tick belongs to one key: a newly prepared key starts unticked
  const [tickedKey, setTickedKey] = useState<string | null>(null);
  const keySaved = isKeySaved(tickedKey, shownKey);
  const creatingProfile = useRef(false);
  const setKeySaved = (saved: boolean) => setTickedKey(saved ? shownKey : null);

  /** Throws the prepared key away; the next "Pokračovat" prepares a new one. */
  const backToAccount = () => {
    setJoinPassword(null);
    clearRecoveryKey();
    // The prepared setup (password and key) lives on in the mutation's variables and data
    setupMutation.reset();
    setTickedKey(null);
    setHeldKey(null);
    dispatch({ type: 'back' });
    toast(t('onboarding.recovery.discarded'));
  };

  const createDatabase = () => {
    // Only the ticked, shown key creates the profile, and only once
    if (!keySaved || creatingProfile.current || confirmSetupMutation.isPending) return;
    if (state.step !== 'recovery' || state.profileExists) return;
    creatingProfile.current = true;
    setHeldKey(recoveryKey);
    confirmSetupMutation.mutate(undefined, {
      onSuccess: () => {
        clearRecoveryKey();
        // The password and the key were held in the mutation's variables and data, and the
        // password in the form's draft: drop them. Only the join path keeps the password, in
        // `joinPassword`, for Připojení.
        setAccountDraft(null);
        setupMutation.reset();
        // The join path leaves the key step now; the others show it until the first writes end
        if (state.path === 'join') setHeldKey(null);
        dispatch({ type: 'profileCreated' });
      },
      onError: () => {
        creatingProfile.current = false;
      },
    });
  };

  const goBack = () => {
    if (setupMutation.isPending || confirmSetupMutation.isPending) return;
    if (!canGoBack(state)) return;
    if (state.step === 'recovery') {
      backToAccount();
      return;
    }
    if (state.step === 'account') {
      // A failed setup keeps the password in the mutation's variables: it goes with the step
      setupMutation.reset();
      // Back from the join path's account step: Co sledovat offers both ways again
      if (state.path === 'join') setJoinPassword(null);
    }
    dispatch({ type: 'back' });
  };

  // ---------------- Připojení (join path) ----------------

  /** The join is done and nothing needs the password any more (a kept backup's sheet comes first). */
  const forgetJoinPassword = () => setJoinPassword(null);

  /** The join is done: the password goes, the run ends after Biometrie (or now). */
  const joined = () => {
    setJoinPassword(null);
    dispatch({ type: 'joined' });
    // The profile was created without a name: the synced one is read for the lock screen's greeting
    void rememberGreetingNameFromProfile();
    toast(tSync('join.firstRunDone'));
    const next = nextTailStep(steps, null);
    if (next) setTail(next);
    else void finish();
  };

  /** "Pokračovat bez synchronizace": the password goes, Co sledovat and První krok follow. */
  const declineJoin = () => {
    setJoinPassword(null);
    dispatch({ type: 'joinDeclined' });
  };

  // ---------------- The writes: once, after the profile exists ----------------

  const writesStarted = useRef(false);
  useEffect(() => {
    // A locked app holds the writes (the database is closed); they run once it is unlocked again
    if (!mayStartWrites(state.writes, appStatus) || writesStarted.current) return;
    writesStarted.current = true;
    dispatch({ type: 'writesStarted' });
    const { areas, firstItem, path } = state;
    void (async () => {
      try {
        const outcome = await runWrites(
          planOnboardingWrites({
            areas,
            country,
            ...(path === 'declined' ? { name: declinedName.trim() } : {}),
            path,
            currency,
            firstItem,
            today: utcDayStart(todayIsoUtc()),
          })
        );
        if (outcome.failed.length > 0) toast.error(t('onboarding.writes.partFailed'));
        if (outcome.firstItem.status === 'failed') {
          const retry = retryableFirstItem(outcome.firstItem.draft, areas);
          if (retry) offerFirstItemRetry(retry);
          toast.error(t('onboarding.firstItem.failed'), {
            description: translateApiError(outcome.firstItem.error as Error, tc),
          });
        }
      } catch (error) {
        console.error('Onboarding writes failed:', error);
        toast.error(t('onboarding.writes.partFailed'));
      } finally {
        dispatch({ type: 'writesFinished' });
        const next = nextTailStep(stepsRef.current, null);
        if (next) {
          // The key step goes; with no tail it stays ("creating") until the wizard leaves
          setHeldKey(null);
          setTail(next);
        } else await finish();
      }
    })();
  }, [state.writes, appStatus]); // eslint-disable-line react-hooks/exhaustive-deps -- runs once per due phase

  // ---------------- The tail and the end ----------------

  /** "Pokračovat" or "Teď ne" of a step of the phone's own tail: the next one, or the end. */
  const goNext = () => {
    if (tail === null) return;
    const next = nextTailStep(steps, tail);
    if (next) setTail(next);
    else void finish();
  };

  /** Marks the onboarding done and hands control back to the lock page, which goes to `to`. */
  const finish = async (to: FirstRunExit = 'overview') => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    setFinishing(true);
    try {
      await onboardingApi.setFlag('onboarding.completedAt', String(Math.floor(Date.now() / 1000)));
    } catch (error) {
      console.error('Failed to store onboarding completion:', error);
    }
    try {
      localStorage.setItem('moony-first-run', '1');
    } catch {
      /* private mode */
    }
    setFinishing(false);
    onFinished(to);
  };

  return {
    state,
    step,
    steps,
    dispatch,
    goNext,
    goBack,
    submitAccount,
    submitJoinPassword,
    joinPassword,
    joined,
    forgetJoinPassword,
    declineJoin,
    declinedName,
    setDeclinedName,
    currency,
    setCurrency,
    country,
    setCountry,
    countryName,
    drafts,
    kinds,
    kind,
    draft,
    changeDraft,
    setWantedKind,
    accountDraft,
    setAccountDraft,
    shownKey,
    keySaved,
    setKeySaved,
    backToAccount,
    createDatabase,
    finish,
    pending: {
      setup: setupMutation.isPending,
      confirm: confirmSetupMutation.isPending,
      /** The profile or its first writes are being made: the recovery and První krok buttons wait. */
      creating:
        confirmSetupMutation.isPending || state.writes === 'due' || state.writes === 'running',
      finishing,
    },
    biometryAvailable,
  };
}

export type FirstRunFlow = ReturnType<typeof useFirstRun>;
