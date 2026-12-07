/**
 * Lock screen (design system prototype lock.html): one card with the brand,
 * a greeting by name, the password with a decrypting state and an inline
 * error, recovery as a three-step flow inside the same card, and the
 * language as a segmented control. The first run renders the onboarding
 * wizard instead.
 *
 * With biometric unlock switched on (Touch ID, Windows Hello), "Odemknout otiskem" comes first and
 * the password form stays under it as the fallback. The system prompt opens by itself once per
 * lock, and only for a window the person is looking at (otherwise on its next focus); after a
 * cancel it waits for the button. A key that no longer works switches the unlock off in Rust and
 * the screen says once why; the way back is Settings, never an offer.
 *
 * Desktop first run without a profile (ADR 0037): intro → the choice between an own profile and
 * the demo (`FirstRunChoice`) → the wizard; `firstRunScreen` decides which one shows.
 *
 * Should the app lock while the wizard is up and its profile exists (the idle lock on the declined
 * path's last steps), the unlock card shows in place of the wizard, as on the phone (`Lock.tsx`):
 * the wizard stays mounted underneath at the same place in the tree, hidden and inert
 * (`wizardSurface`), so what was typed and the held writes survive and the same step is back after
 * the unlock. "Zapomenuté heslo?" there ends the wizard cleanly and opens the recovery; a restored
 * backup replaces the profile (the app reloads).
 */
import { greetingNameToShow } from '@/utils/greeting-name';
import { useCallback, useEffect, useState } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { CircleAlert, RefreshCw } from 'lucide-react';
import { z } from 'zod';
import { recoverSchema, unlockSchema } from '@shared/schema';
import { DEMO_AVAILABLE, GREETING_NAME_KEY, LOCKED_AT_KEY, useAuth } from '@/hooks/use-auth';
import { REPLACE_DEVICE_MUTATION_KEY } from '@/hooks/use-device-sync-mutations';
import { useSettingsMutations } from '@/hooks/use-settings-mutations';
import { useBiometricStatus } from '@/hooks/use-biometric-status';
import { useFormat } from '@/lib/use-format';
import { isAuthApiError } from '@/lib/api-error';
import { queryClient } from '@/lib/queryClient';
import {
  BIOMETRIC_STATUS_KEY,
  biometricFailure,
  biometricNotice,
  canUnlockWithBiometrics,
  shouldPromptOnLaunch,
} from '@/lib/biometrics';
import { isSupportedLanguage, type SupportedLanguage } from '@/i18n/index';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { MoonMark } from '@/components/common/MoonMark';
import { OnboardingWizard } from '@/components/auth/OnboardingWizard';
import { OnboardingWelcome } from '@/components/auth/OnboardingWelcome';
import { FirstRunChoice } from '@/components/auth/FirstRunChoice';
import { firstRunScreen } from '@/utils/demo-profile';
import { wizardSurface } from '@/utils/onboarding-flow';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { LanguageSelect } from '@/components/common/LanguageSelect';
import { RecoveryKeyBox } from '@/components/auth/RecoveryKeyBox';
import { RecoverySteps } from '@/components/auth/RecoverySteps';
import { BiometricUnlockButton } from '@/components/auth/BiometricUnlockButton';
import { RestoreBackup } from '@/components/common/RestoreBackup';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { vocative } from '@/utils/vocative';

type Panel = 'unlock' | 'recover' | 'newKey';

/**
 * The launch prompt already opened in this run of the app. Module-level, so a lock page that
 * mounts again before the first unlock does not prompt twice, even after a cancel.
 */
let launchPrompted = false;

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export default function AuthPage() {
  const {
    user,
    appStatus,
    isLoading,
    unlockMutation,
    unlockWithPassword,
    unlockWithBiometricsMutation,
    lockMutation,
    recoverMutation,
    confirmRecoveryMutation,
    recoveryKey,
    clearRecoveryKey,
    isDemo,
    storedDemo,
    wizardEntry,
    leaveWizard,
    openDemoMutation,
  } = useAuth();
  const syncFeature = useDeviceSyncFeature();
  const [, setLocation] = useLocation();
  const { t, i18n } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const { updateProfile } = useSettingsMutations();
  // The first run's Připojení step replaces this profile's data: no language save meanwhile
  const replacingData = useIsMutating({ mutationKey: REPLACE_DEVICE_MUTATION_KEY }) > 0;
  const fmt = useFormat();
  const [panel, setPanel] = useState<Panel>('unlock');
  const [keySaved, setKeySaved] = useState(false);
  const [version, setVersion] = useState<string | null>(null);

  // First-run wizard: once `needs_setup` has been seen it stays mounted until
  // it reports completion (its last steps run after the account exists).
  const [sawSetup, setSawSetup] = useState(false);
  const [wizardDone, setWizardDone] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const finishIntro = useCallback(() => setIntroDone(true), []);
  if (appStatus === 'needs_setup' && !sawSetup) setSawSetup(true);
  const wizardActive = sawSetup && !wizardDone;

  // Language: the one i18n detected (stored choice, else the system language, else English).
  const selectedLanguage: SupportedLanguage = isSupportedLanguage(i18n.language)
    ? i18n.language
    : 'en';
  const handleLanguageChange = (lang: SupportedLanguage) => {
    if (lang === selectedLanguage) return;
    if (appStatus === 'unlocked') {
      // The last onboarding steps already have a profile. Save its language first
      // so I18nProvider does not restore the previous choice when the UI switches.
      updateProfile.mutate({ language: lang }, { onSuccess: () => void i18n.changeLanguage(lang) });
    } else {
      void i18n.changeLanguage(lang);
    }
  };

  useEffect(() => {
    import('@tauri-apps/api/app')
      .then(({ getVersion }) => getVersion())
      .then(setVersion)
      .catch(() => setVersion(null));
  }, []);

  useEffect(() => {
    // Only redirect if unlocked AND the first-run wizard is not still running (the demo opened
    // from the first run goes straight in)
    if (user && appStatus === 'unlocked' && !recoveryKey && (!wizardActive || isDemo)) {
      setLocation('/');
    }
  }, [user, appStatus, setLocation, recoveryKey, wizardActive, isDemo]);

  const unlockForm = useForm<z.infer<typeof unlockSchema>>({
    resolver: zodResolver(unlockSchema),
    defaultValues: { password: '' },
  });
  const recoverForm = useForm<z.infer<typeof recoverSchema>>({
    resolver: zodResolver(recoverSchema),
    defaultValues: { recoveryKey: '', newPassword: '', confirmPassword: '' },
  });

  // The unlock/recover mutations live in AuthProvider, so `isPending` survives re-renders of this
  // page. While either runs (the KDF takes seconds), the panels stay put.
  const unlockPending = unlockMutation.isPending;
  const recoverPending = recoverMutation.isPending;
  const biometricPending = unlockWithBiometricsMutation.isPending;

  // Biometric unlock switched on: its button above the password form. The status is read while
  // locked; the lock's `queryClient.clear()` makes every lock screen ask again.
  const { status: biometricStatus, label: biometryLabel } = useBiometricStatus();
  const biometricReady = appStatus === 'locked' && canUnlockWithBiometrics(biometricStatus);
  const [biometricMessage, setBiometricMessage] = useState<string | null>(null);

  const { mutate: unlockWithBiometrics } = unlockWithBiometricsMutation;
  const { setFocus: focusUnlockField, reset: resetUnlockForm } = unlockForm;
  const promptBiometrics = useCallback(() => {
    setBiometricMessage(null);
    unlockWithBiometrics(t('biometric.reason'), {
      // As after a password unlock: nothing typed waits in the form under a wizard
      onSuccess: () => resetUnlockForm(),
      onError: (error) => {
        const failure = biometricFailure(isAuthApiError(error) ? error.key : undefined);
        // A dismissed prompt changes nothing, and nothing prompts again by itself.
        if (failure === 'cancelled') return;
        if (failure === 'invalidated') {
          // Rust switched the unlock off; the screen follows and says once why. No offer comes
          // back for it: the Settings switch is the way back.
          setBiometricMessage(t(`biometric.invalidated.${biometryLabel}`));
          void queryClient.invalidateQueries({ queryKey: BIOMETRIC_STATUS_KEY });
        } else {
          // The backend's words, or a generic line for an auth error without a key, so the
          // password form never takes over in silence. Other errors the provider toasts.
          const notice = biometricNotice(failure, isAuthApiError(error));
          if (notice === 'backend') setBiometricMessage(error.message);
          if (notice === 'generic') setBiometricMessage(tc('auth.biometricFailed'));
        }
        focusUnlockField('password');
      },
    });
  }, [unlockWithBiometrics, t, tc, biometryLabel, focusUnlockField, resetUnlockForm]);

  // The prompt opens by itself only when the app has just started, once, and only for a window in
  // front (a background one waits for its first focus). After a lock, manual or idle, the screen
  // stays quiet until the button is pressed (owner, 2026-10-28).
  const lockEvent = lockMutation.submittedAt;
  const launchPromptAllowed =
    biometricReady && panel === 'unlock' && !recoveryKey && !unlockPending;
  useEffect(() => {
    if (!launchPromptAllowed) return;
    const promptIfDue = () => {
      const due = shouldPromptOnLaunch({
        lockEvent,
        alreadyPrompted: launchPrompted,
        focused: document.hasFocus(),
      });
      if (!due) return;
      launchPrompted = true;
      promptBiometrics();
    };
    promptIfDue();
    window.addEventListener('focus', promptIfDue);
    return () => window.removeEventListener('focus', promptIfDue);
  }, [launchPromptAllowed, lockEvent, promptBiometrics]);

  // Credential failures are shown inline under the field; the provider only toasts the rest.
  const submitUnlock = (data: z.infer<typeof unlockSchema>) => {
    if (unlockPending || biometricPending) return;
    setBiometricMessage(null);
    unlockWithPassword(data, {
      // The page stays mounted under a wizard: the typed password must not wait in the form for
      // the next lock
      onSuccess: () => unlockForm.reset(),
      onError: (error) => {
        if (!isAuthApiError(error)) return;
        unlockForm.resetField('password');
        unlockForm.setError('password', { type: 'server', message: error.message });
        unlockForm.setFocus('password');
      },
    });
  };
  const submitRecover = (data: z.infer<typeof recoverSchema>) => {
    if (recoverPending) return;
    recoverMutation.mutate(data, {
      onError: (error) => {
        if (!isAuthApiError(error)) return;
        recoverForm.setError('recoveryKey', { type: 'server', message: error.message });
        recoverForm.setFocus('recoveryKey', { shouldSelect: true });
      },
    });
  };

  // The app locked under the wizard once its profile exists: the unlock card covers the wizard
  const unlocking =
    wizardSurface({
      wizardActive,
      appStatus,
      profileExists: appStatus !== 'needs_setup',
    }) === 'unlock';
  const showPanel: Panel = unlocking ? 'unlock' : recoveryKey ? 'newKey' : panel;
  const forgotPassword = () => {
    if (unlocking) {
      // The wizard ends cleanly: what was not written yet is dropped, and the recovery takes over
      // as on any locked profile
      setWizardDone(true);
      leaveWizard();
    }
    setPanel('recover');
  };
  // Neutral until the backend has said what the profile's state is (the first paint)
  const greetingName = greetingNameToShow(readStorage(GREETING_NAME_KEY), {
    statusKnown: !isLoading,
    profileExists: appStatus !== 'needs_setup',
  });
  const lockedAt = Number(readStorage(LOCKED_AT_KEY)) || null;
  const lockedToday =
    lockedAt !== null && new Date(lockedAt).toDateString() === new Date().toDateString();

  const lockScreen = (
    <div className="relative grid min-h-screen place-items-center bg-canvas px-6 py-10">
      <LanguageSelect
        className="absolute right-6 top-[22px] z-10"
        value={selectedLanguage}
        onChange={handleLanguageChange}
      />

      <Card className="w-[420px] max-w-full px-9 pb-[30px] pt-[34px]">
        <div className="mb-[26px] flex items-center gap-3">
          <MoonMark size={36} />
          <div>
            <b className="block text-[20px] font-650 leading-tight tracking-[-0.08em] text-ink">
              moony
            </b>
            <small className="block text-micro font-500 text-ink-4">{t('lock.brandTagline')}</small>
          </div>
        </div>

        {showPanel === 'unlock' && (
          <>
            <h1 className="mb-6 mt-0 text-[24px] font-650 tracking-[-0.05em] text-ink">
              {greetingName
                ? t('login.titleNamed', { name: vocative(greetingName, i18n.language) })
                : t('login.title')}
            </h1>
            {biometricReady && (
              <div className="mb-5 space-y-4">
                <BiometricUnlockButton
                  label={biometryLabel}
                  pending={biometricPending}
                  disabled={unlockPending}
                  onClick={() => {
                    if (!biometricPending) promptBiometrics();
                  }}
                />
                <div className="flex items-center gap-3 text-micro font-500 text-ink-4">
                  <span className="h-px flex-1 bg-line-soft" aria-hidden />
                  {t('biometric.orPassword')}
                  <span className="h-px flex-1 bg-line-soft" aria-hidden />
                </div>
              </div>
            )}
            {/* Outside the biometric block: after an invalidation the button goes, the reason stays. */}
            <p role="status" className="m-0 mb-4 text-caption font-500 text-ink-2 empty:hidden">
              {biometricMessage}
            </p>
            <Form {...unlockForm}>
              <form
                onSubmit={unlockForm.handleSubmit(submitUnlock)}
                aria-busy={unlockPending}
                className="space-y-4"
              >
                <FormField
                  control={unlockForm.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('login.password')}</FormLabel>
                      <FormControl>
                        <PasswordInput
                          autoFocus
                          autoComplete="current-password"
                          readOnly={unlockPending}
                          {...field}
                        />
                      </FormControl>
                      {!unlockPending && <FormMessage />}
                    </FormItem>
                  )}
                />
                <Button
                  type="submit"
                  // One primary on the card: with biometrics on, theirs.
                  variant={biometricReady ? 'outline' : 'default'}
                  className="h-10 w-full text-body"
                  disabled={unlockPending || biometricPending}
                  loading={unlockPending}
                >
                  {unlockPending ? t('login.unlocking') : t('login.unlock')}
                </Button>
                <div aria-live="polite" className="empty:hidden">
                  {unlockPending && (
                    <p className="m-0 flex items-center gap-2 text-caption font-500 text-ink-3">
                      <RefreshCw className="size-[13px] shrink-0 animate-spin" aria-hidden />
                      {t('login.decrypting')}
                    </p>
                  )}
                </div>
              </form>
            </Form>
            <div className="mt-[22px] flex items-center justify-between border-t border-line-soft pt-4 text-micro font-500 text-ink-4">
              <span>
                {lockedAt !== null
                  ? lockedToday
                    ? t('lock.lockedToday', { time: fmt.time(lockedAt / 1000) })
                    : t('lock.lockedOn', { date: fmt.dateTime(lockedAt / 1000) })
                  : t('lock.encrypted')}
              </span>
              <button
                type="button"
                onClick={forgotPassword}
                disabled={unlockPending || biometricPending}
                className="font-600 text-ink-3 underline-offset-[3px] hover:text-ink hover:underline disabled:pointer-events-none disabled:opacity-50"
              >
                {t('login.forgotPassword')}
              </button>
            </div>
            <RestoreBackup>
              {(pick, busy) => (
                <p className="m-0 mt-3 text-micro font-500 text-ink-4">
                  {t('login.restoreLead')}{' '}
                  <button
                    type="button"
                    onClick={pick}
                    disabled={unlockPending || biometricPending || busy}
                    className="font-600 text-ink-3 underline-offset-[3px] hover:text-ink hover:underline disabled:pointer-events-none disabled:opacity-50"
                    data-testid="lock-restore-backup"
                  >
                    {t('login.restoreBackup')}
                  </button>
                </p>
              )}
            </RestoreBackup>
          </>
        )}

        {showPanel === 'recover' && (
          <>
            <RecoverySteps current={recoverPending ? 2 : 1} />
            <h1 className="m-0 text-[24px] font-650 tracking-[-0.05em] text-ink">
              {t('recover.title')}
            </h1>
            <p className="mb-6 mt-2 text-body leading-[1.5] text-ink-3">{t('recover.lead')}</p>
            <Form {...recoverForm}>
              <form
                onSubmit={recoverForm.handleSubmit(submitRecover)}
                aria-busy={recoverPending}
                className="space-y-4"
              >
                <FormField
                  control={recoverForm.control}
                  name="recoveryKey"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('recover.recoveryKey')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                          autoFocus
                          autoComplete="off"
                          className="uppercase tracking-[0.06em] num"
                          readOnly={recoverPending}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>{t('recover.keyHint')}</FormDescription>
                      {!recoverPending && <FormMessage />}
                    </FormItem>
                  )}
                />
                <div className="grid grid-cols-2 gap-3">
                  <FormField
                    control={recoverForm.control}
                    name="newPassword"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('recover.newPassword')}</FormLabel>
                        <FormControl>
                          <PasswordInput
                            placeholder={t('recover.newPasswordPlaceholder')}
                            autoComplete="new-password"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={recoverForm.control}
                    name="confirmPassword"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('recover.confirmPassword')}</FormLabel>
                        <FormControl>
                          <PasswordInput autoComplete="new-password" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <Button
                  type="submit"
                  className="h-10 w-full text-body"
                  disabled={recoverPending}
                  loading={recoverPending}
                >
                  {recoverPending ? t('recover.recovering') : t('recover.recoverAccount')}
                </Button>
              </form>
            </Form>
            <div className="mt-[22px] flex items-center justify-between border-t border-line-soft pt-4 text-micro font-500 text-ink-4">
              <span className="flex items-center gap-1.5">
                {recoverPending && (
                  <RefreshCw className="size-[13px] shrink-0 animate-spin" aria-hidden />
                )}
                {recoverPending ? t('recover.verifying') : t('recover.takesSeconds')}
              </span>
              <button
                type="button"
                onClick={() => setPanel('unlock')}
                disabled={recoverPending}
                className="font-600 text-ink-3 underline-offset-[3px] hover:text-ink hover:underline disabled:pointer-events-none disabled:opacity-50"
              >
                {t('recover.backToLogin')}
              </button>
            </div>
          </>
        )}

        {showPanel === 'newKey' && recoveryKey && (
          <>
            <RecoverySteps current={3} />
            <h1 className="m-0 text-[24px] font-650 tracking-[-0.05em] text-ink">
              {t('recover.newKeyTitle')}
            </h1>
            <p className="mb-6 mt-2 text-body leading-[1.5] text-ink-3">
              {t('recover.newKeyLead')}
            </p>
            <RecoveryKeyBox recoveryKey={recoveryKey} />
            <label className="mt-4 flex cursor-pointer items-start gap-[9px] text-table font-500 text-ink-2">
              <Checkbox
                className="mt-0.5"
                checked={keySaved}
                onCheckedChange={(v) => setKeySaved(v === true)}
              />
              {t('recoveryKey.savedElsewhere')}
            </label>
            <p className="mb-4 mt-3 text-micro font-500 text-ink-4">
              {t('recoveryKey.folderNote')}
            </p>
            <Button
              className="h-10 w-full text-body"
              disabled={!keySaved || confirmRecoveryMutation.isPending}
              loading={confirmRecoveryMutation.isPending}
              onClick={() =>
                confirmRecoveryMutation.mutate(undefined, {
                  onSuccess: () => {
                    clearRecoveryKey();
                    setKeySaved(false);
                    setPanel('unlock');
                  },
                })
              }
            >
              {confirmRecoveryMutation.isPending
                ? t('recover.recovering')
                : t('recover.continueToApp')}
            </Button>
            <div className="mt-[22px] flex items-center justify-between border-t border-line-soft pt-4 text-micro font-500 text-ink-4">
              <span className="flex items-center gap-1.5">
                <CircleAlert className="size-3 shrink-0" aria-hidden />
                {t('recoveryKey.shownOnce')}
              </span>
              <button
                type="button"
                onClick={() => {
                  clearRecoveryKey();
                  setKeySaved(false);
                  setPanel('unlock');
                }}
                disabled={confirmRecoveryMutation.isPending}
                className="font-600 text-ink-3 underline-offset-[3px] hover:text-ink hover:underline disabled:pointer-events-none disabled:opacity-50"
              >
                {tc('buttons.cancel')}
              </button>
            </div>
          </>
        )}
      </Card>

      <div className="absolute inset-x-0 bottom-5 text-center text-micro font-500 text-ink-5">
        {version
          ? t(syncFeature ? 'lock.metaSync' : 'lock.meta', { version })
          : t(syncFeature ? 'lock.metaNoVersionSync' : 'lock.metaNoVersion')}
      </div>
    </div>
  );

  if (wizardActive) {
    const screen = firstRunScreen({
      demoAvailable: DEMO_AVAILABLE,
      introDone,
      demoExists: storedDemo?.exists === true,
      wizardEntry,
    });
    const fromDemo = wizardEntry?.from === 'demo';
    // Always the same two siblings, so React never remounts the wizard: the wizard (hidden and
    // inert while the unlock card covers it) and the card itself
    return (
      <>
        <div
          hidden={unlocking}
          inert={unlocking}
          className="onboarding-shell relative min-h-screen bg-canvas"
        >
          <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-16 items-center justify-end px-6">
            <LanguageSelect
              className="pointer-events-auto"
              showFormatSample={false}
              value={selectedLanguage}
              onChange={handleLanguageChange}
              disabled={updateProfile.isPending || replacingData || openDemoMutation.isPending}
            />
          </header>
          {screen === 'wizard' ? (
            <OnboardingWizard
              language={selectedLanguage}
              entryPath={wizardEntry?.path}
              covered={unlocking}
              back={
                wizardEntry
                  ? {
                      label: fromDemo ? t('onboarding.fromDemo.back') : tc('buttons.back'),
                      // From the demo: reopen it in the language chosen here; else the choice screen
                      onBack: fromDemo
                        ? () => openDemoMutation.mutate(selectedLanguage)
                        : leaveWizard,
                      pending: openDemoMutation.isPending,
                      note: fromDemo ? t('onboarding.fromDemo.note') : undefined,
                    }
                  : undefined
              }
              onFinished={() => {
                setWizardDone(true);
                leaveWizard();
                setLocation('/');
              }}
            />
          ) : screen === 'choice' ? (
            <FirstRunChoice language={selectedLanguage} version={version} />
          ) : (
            <OnboardingWelcome onContinue={finishIntro} />
          )}
        </div>
        {unlocking && lockScreen}
      </>
    );
  }

  return lockScreen;
}
