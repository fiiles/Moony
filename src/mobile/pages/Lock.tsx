/**
 * Lock screen and first run on the phone (spec §8.1, §8.2; prototype frame 01).
 *
 * The same states as the desktop `auth-page.tsx` — first-run wizard, unlock, three-step recovery —
 * on phone surfaces: the lock is centred under the status bar and above the home indicator, the
 * recovery is a pushed full-height screen with a back button, the first run is the phone's own
 * (`FirstRun`: up to eight steps in one column, no live preview).
 * Credential failures show inline under the field; the provider toasts everything else.
 *
 * With biometric unlock switched on, "Odemknout obličejem" comes first and the system prompt opens
 * by itself once per lock (once the app is visible, so a lock at the moment the app returns from
 * the background still gets a prompt that is not cancelled by the transition), except after
 * "Zamknout aplikaci", where only the button opens it; "Použít heslo"
 * shows the password form. A key the keychain can no longer read falls back to the password with
 * the reason under the button, never a loop.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { zodResolver } from '@hookform/resolvers/zod';
import { useIsMutating, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Download, Lock as LockIcon, RefreshCw } from 'lucide-react';
import { z } from 'zod';
import { recoverSchema, unlockSchema, type BackupInspection } from '@shared/schema';
import { greetingNameToShow } from '@/utils/greeting-name';
import { DEMO_AVAILABLE, GREETING_NAME_KEY, LOCKED_AT_KEY, useAuth } from '@/hooks/use-auth';
import { REPLACE_DEVICE_MUTATION_KEY } from '@/hooks/use-device-sync-mutations';
import { useSettingsMutations } from '@/hooks/use-settings-mutations';
import { useFormat } from '@/lib/use-format';
import { isAuthApiError } from '@/lib/api-error';
import { translateApiError } from '@/lib/translate-api-error';
import { queryClient } from '@/lib/queryClient';
import { biometricApi } from '@/lib/tauri-api';
import { cn } from '@/lib/utils';
import { deviceStorage } from '@/utils/device-storage';
import { vocative } from '@/utils/vocative';
import { isSupportedLanguage, type SupportedLanguage } from '@/i18n/index';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { MoonMark } from '@/components/common/MoonMark';
import { LanguageSelect } from '@/components/common/LanguageSelect';
import { OnboardingWelcome } from '@/components/auth/OnboardingWelcome';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { RecoveryKeyBox } from '@/components/auth/RecoveryKeyBox';
import { RecoverySteps } from '@/components/auth/RecoverySteps';
import { recoveryKeyFileContents } from '@/utils/recovery-key-check';
import { BiometryIcon } from '@/mobile/components/BiometryIcon';
import {
  BIOMETRIC_STATUS_KEY,
  biometricCopy,
  biometricFailure,
  biometricNotice,
  canUnlockWithBiometrics,
  clearEnrolmentAsked,
  shouldAutoPrompt,
} from '@/lib/biometrics';
import { leaveLock } from '@/mobile/hooks/leave-lock';
import { useExportTextFile } from '@/mobile/hooks/use-export-text-file';
import { useRestoreBackup } from '@/mobile/hooks/use-restore-backup';
import { changedRecoveryKeyFileName, exportsOnThisDevice } from '@/mobile/lib/export-file';
import { takeQuietLock } from '@/mobile/lib/quiet-lock';
import { whenVisible } from '@/mobile/lib/when-visible';
import { FirstRun } from '@/mobile/pages/FirstRun';
import { ChoiceScreen } from '@/mobile/pages/first-run/ChoiceScreen';
import { firstRunScreen } from '@/utils/demo-profile';
import { wizardSurface } from '@/utils/onboarding-flow';
import { RestoreBackupSheet } from '@/mobile/sheets/RestoreBackupSheet';
import { NavTextButton } from '@/mobile/shell/NavBar';
import { routes, settingsPath } from '@/mobile/shell/routes';
import { Screen } from '@/mobile/shell/Screen';
import { phoneCopyKey } from '@/mobile/lib/platform-copy';

type Panel = 'unlock' | 'recover';

/**
 * The lock event (`lockMutation.submittedAt`) the system prompt was last opened for. Module-level,
 * so a lock page that mounts again during the same lock (Android back from `/auth` pops into a
 * protected route, which redirects back) does not prompt again, even after a cancel.
 */
let promptedLockEvent: number | null = null;

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Canvas with the glow, under the status bar and above the home indicator. The screen scrolls
 * inside itself (the document never does) and ends where the keyboard begins.
 */
function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex h-full flex-col overflow-y-auto overscroll-contain bg-canvas bg-[radial-gradient(520px_320px_at_100%_0%,var(--canvas-glow),transparent_70%)] pb-[var(--safe-bottom)] pt-[var(--safe-top)] text-m-body text-ink-2">
      {children}
    </div>
  );
}

/** The phone's primary button (README §13): 48 pt, radius 10, 15 / 600. */
const primaryButton =
  'h-auto min-h-12 whitespace-normal py-2 text-center w-full rounded-[10px] text-m-row';
/**
 * Fields on the lock and recovery screens: 48 pt, `text-m-field` (never under 16 px, growing with
 * the system text size). iOS zooms into a focused field whose text is under 16 px, which is why
 * every phone field uses that role, so the viewport needs no `maximum-scale` and pinch zoom stays
 * allowed (Dynamic Type, spec §10.2).
 */
const field48 = 'h-12 rounded-[10px] text-m-field';
const fieldMessage = 'text-left text-m-sub';
/** The text links under the form ("Použít heslo", "Zapomenuté heslo?"): 44 pt tall. */
const textLink =
  'mt-2.5 h-auto min-h-11 px-3 py-2 text-m-lead font-650 text-ink-2 underline underline-offset-[3px] [-webkit-touch-callout:none] active:text-ink disabled:pointer-events-none disabled:opacity-45';

export default function Lock() {
  const {
    user,
    appStatus,
    recoveryKey,
    isDemo,
    storedDemo,
    wizardEntry,
    leaveWizard,
    openDemoMutation,
  } = useAuth();
  const [, setLocation] = useLocation();
  const { t, i18n } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const { updateProfile } = useSettingsMutations();
  // The first run's Připojení step replaces this profile's data: no language save meanwhile
  const replacingData = useIsMutating({ mutationKey: REPLACE_DEVICE_MUTATION_KEY }) > 0;
  const [panel, setPanel] = useState<Panel>('unlock');

  // First-run wizard: once `needs_setup` has been seen it stays mounted until it reports
  // completion (its last steps run after the account exists).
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

  // Leaves once, back to the screen the lock covered (or a tapped notification's), never before a
  // successful unlock: `leaveLock` reads what the shell recorded when the app locked.
  const left = useRef(false);
  useEffect(() => {
    // Only leave once unlocked AND neither the wizard nor a new recovery key is still showing; the
    // demo opened from the first run goes straight to Přehled.
    if (
      left.current ||
      !user ||
      appStatus !== 'unlocked' ||
      recoveryKey ||
      (wizardActive && !isDemo)
    )
      return;
    left.current = true;
    if (isDemo) setLocation(routes.overview, { replace: true });
    else leaveLock(setLocation);
  }, [user, appStatus, setLocation, recoveryKey, wizardActive, isDemo]);

  if (wizardActive) {
    const screen = firstRunScreen({
      demoAvailable: DEMO_AVAILABLE,
      introDone,
      demoExists: storedDemo?.exists === true,
      wizardEntry,
    });
    const fromDemo = wizardEntry?.from === 'demo';
    const languagePicker = (
      <LanguageSelect
        className="pointer-events-auto h-11 text-m-note"
        showFormatSample={false}
        value={selectedLanguage}
        onChange={handleLanguageChange}
        disabled={updateProfile.isPending || replacingData || openDemoMutation.isPending}
      />
    );
    // A locked app (the background lock, after the profile exists) shows the unlock form; the
    // wizard below stays mounted, hidden and inert, so its state and its held writes survive and
    // the same step is there after the unlock. Always the same two siblings: no remount.
    const unlocking =
      wizardSurface({
        wizardActive,
        appStatus,
        profileExists: appStatus !== 'needs_setup',
      }) === 'unlock';
    return (
      <>
        <div
          hidden={unlocking}
          inert={unlocking}
          className="relative h-full overflow-y-auto overscroll-contain bg-canvas"
        >
          {/* The choice screen carries the picker in its own top row and scrolls it with the page
              (spec 2026-12-06 G); the intro and the wizard keep it floating */}
          {screen !== 'choice' && (
            <header className="pointer-events-none absolute inset-x-0 top-[var(--safe-top)] z-10 flex h-11 items-center justify-end px-3">
              {languagePicker}
            </header>
          )}
          {screen === 'wizard' ? (
            <FirstRun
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
              onFinished={(to) => {
                setWizardDone(true);
                leaveWizard();
                setLocation(to === 'sync' ? settingsPath('sync') : routes.overview, {
                  replace: true,
                });
              }}
            />
          ) : screen === 'choice' ? (
            <ChoiceScreen language={selectedLanguage} languagePicker={languagePicker} />
          ) : (
            <OnboardingWelcome onContinue={finishIntro} />
          )}
        </div>
        {unlocking && (
          <UnlockScreen
            language={selectedLanguage}
            onLanguageChange={handleLanguageChange}
            onForgot={() => {
              // The wizard ends cleanly: what was not written yet is dropped, and the recovery
              // screens take over as on any locked profile
              setWizardDone(true);
              leaveWizard();
              setPanel('recover');
            }}
          />
        )}
      </>
    );
  }

  // A new recovery key (step 3) is always shown on its own screen, wherever the flow was left.
  if (recoveryKey)
    return <NewKeyScreen recoveryKey={recoveryKey} onDone={() => setPanel('unlock')} />;
  if (panel === 'recover') return <RecoverScreen onBack={() => setPanel('unlock')} />;
  return (
    <UnlockScreen
      language={selectedLanguage}
      onLanguageChange={handleLanguageChange}
      onForgot={() => setPanel('recover')}
    />
  );
}

function UnlockScreen({
  language,
  onLanguageChange,
  onForgot,
}: {
  language: SupportedLanguage;
  onLanguageChange: (language: SupportedLanguage) => void;
  onForgot: () => void;
}) {
  const {
    unlockMutation,
    unlockWithPassword,
    unlockWithBiometricsMutation,
    lockMutation,
    appStatus,
    isLoading,
  } = useAuth();
  const { t, i18n } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const { t: tm } = useTranslation('mobile');
  const fmt = useFormat();

  const form = useForm<z.infer<typeof unlockSchema>>({
    resolver: zodResolver(unlockSchema),
    defaultValues: { password: '' },
  });

  // The mutation lives in AuthProvider, so `isPending` survives re-renders of this page. While
  // it runs (the KDF takes seconds), the form stays put.
  const pending = unlockMutation.isPending;
  const biometricPending = unlockWithBiometricsMutation.isPending;

  // Biometrics switched on: "Odemknout obličejem" first, the password behind a link. Until the
  // status is known neither path shows, so the password form never flashes first.
  const biometrics = useQuery({ queryKey: BIOMETRIC_STATUS_KEY, queryFn: biometricApi.status });
  const status = biometrics.data;
  const biometricReady = canUnlockWithBiometrics(status);
  const [passwordChosen, setPasswordChosen] = useState(false);
  const [biometricMessage, setBiometricMessage] = useState<string | null>(null);
  const showBiometric = biometricReady && !passwordChosen;
  const copy = biometricCopy(status?.biometryType ?? 'none');

  const { mutate: unlockWithBiometrics } = unlockWithBiometricsMutation;
  const promptBiometrics = useCallback(() => {
    unlockWithBiometrics(tm('lock.reason'), {
      onError: (error) => {
        const failure = biometricFailure(isAuthApiError(error) ? error.key : undefined);
        // A dismissed prompt changes nothing, and nothing prompts again by itself.
        if (failure === 'cancelled') return;
        // The reason under the button: the backend's words, or a generic one for an auth error
        // without a key (the password form never appears in silence)
        const notice = biometricNotice(failure, isAuthApiError(error));
        if (notice === 'backend') setBiometricMessage(error.message);
        if (notice === 'generic') setBiometricMessage(tc('auth.biometricFailed'));
        setPasswordChosen(true);
        // Invalidated: the backend switched biometrics off; the screen follows, and the next
        // password unlock offers to turn them on again ("zapněte ji znovu").
        if (failure === 'invalidated') {
          clearEnrolmentAsked(deviceStorage() ?? null);
          void queryClient.invalidateQueries({ queryKey: BIOMETRIC_STATUS_KEY });
        }
      },
    });
  }, [unlockWithBiometrics, tm, tc]);
  /** A tap on "Odemknout obličejem": the last message goes, the prompt opens. */
  const tapBiometrics = () => {
    if (biometricPending) return;
    setBiometricMessage(null);
    setPasswordChosen(false);
    promptBiometrics();
  };

  // The prompt opens by itself once per lock event, as soon as biometrics turn out to be on and
  // the app is visible: a prompt opened while the app is still coming back from the background
  // would be dismissed by the transition, and by the rule above nothing would prompt again.
  // A lock from "Zamknout aplikaci" counts as prompted already: only the button opens it.
  const lockEvent = lockMutation.submittedAt;
  useEffect(() => {
    if (takeQuietLock()) promptedLockEvent = lockEvent;
    if (!biometricReady || !shouldAutoPrompt(lockEvent, promptedLockEvent)) return;
    return whenVisible(() => {
      promptedLockEvent = lockEvent;
      promptBiometrics();
    });
  }, [biometricReady, lockEvent, promptBiometrics]);

  const submit = (data: z.infer<typeof unlockSchema>) => {
    if (pending || biometricPending) return;
    unlockWithPassword(data, {
      onError: (error) => {
        if (!isAuthApiError(error)) return;
        form.resetField('password');
        form.setError('password', { type: 'server', message: error.message });
        form.setFocus('password');
      },
    });
  };

  // "Obnovit ze zálohy…": the archive is read, confirmed, and replaces this profile; the app then
  // reloads to the lock of the restored one. `restore` has said what went wrong: the sheet stays.
  const { pickRestore, restore, restoring } = useRestoreBackup();
  const [inspection, setInspection] = useState<BackupInspection | null>(null);
  const chooseRestore = async () => {
    const picked = await pickRestore();
    if (picked) setInspection(picked);
  };
  const confirmRestore = () => {
    if (inspection) void restore(inspection).catch(() => undefined);
  };

  // Neutral until the backend has said what the profile's state is (the first paint)
  const greetingName = greetingNameToShow(readStorage(GREETING_NAME_KEY), {
    statusKnown: !isLoading,
    profileExists: appStatus !== 'needs_setup',
  });
  const lockedAt = Number(readStorage(LOCKED_AT_KEY)) || null;
  const lockedToday =
    lockedAt !== null && new Date(lockedAt).toDateString() === new Date().toDateString();

  return (
    <Frame>
      <main className="flex flex-1 flex-col items-center px-7 pb-6 pt-4 text-center">
        {/* `my-auto` centres the group and still lets it scroll from the top when the keyboard is up. */}
        <div className="my-auto flex w-full flex-col items-center">
          <div className="mb-11 flex items-center gap-2.5">
            <MoonMark size={36} />
            <b className="text-m-title text-ink">moony</b>
          </div>

          <div className="mb-[18px] grid size-[76px] place-items-center rounded-[22px] border border-line bg-paper text-ink shadow-e2">
            {showBiometric && status ? (
              <BiometryIcon type={status.biometryType} className="size-9" />
            ) : (
              <LockIcon className="size-9" strokeWidth={1.5} aria-hidden />
            )}
          </div>

          <h1 className="m-0 text-[length:calc(22px*var(--m-text-k))] font-650 tracking-[-0.04em] text-ink">
            {greetingName
              ? t('login.titleNamed', { name: vocative(greetingName, i18n.language) })
              : t('login.title')}
          </h1>
          <p className="mb-[26px] mt-1.5 text-m-sub text-ink-3">
            {lockedAt !== null
              ? lockedToday
                ? t('lock.lockedToday', { time: fmt.time(lockedAt / 1000) })
                : t('lock.lockedOn', { date: fmt.dateTime(lockedAt / 1000) })
              : t('lock.encrypted')}
          </p>

          {biometrics.isPending ? null : showBiometric && status ? (
            <div className="w-full max-w-[360px] space-y-3">
              <Button
                className={`${primaryButton} [&_svg]:size-[18px]`}
                aria-busy={biometricPending || undefined}
                onClick={tapBiometrics}
              >
                <BiometryIcon type={status.biometryType} />
                {tm(copy.unlock)}
              </Button>
              <BiometricMessage message={biometricMessage} />
              <button
                type="button"
                onClick={() => {
                  setBiometricMessage(null);
                  setPasswordChosen(true);
                }}
                disabled={biometricPending}
                className={textLink}
              >
                {tm('lock.usePassword')}
              </button>
            </div>
          ) : (
            <>
              <Form {...form}>
                <form
                  onSubmit={form.handleSubmit(submit)}
                  aria-busy={pending}
                  className="w-full max-w-[360px] space-y-3"
                >
                  <FormField
                    control={form.control}
                    name="password"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="sr-only">{t('login.password')}</FormLabel>
                        <FormControl>
                          <PasswordInput
                            touch
                            autoComplete="current-password"
                            enterKeyHint="go"
                            placeholder={t('login.password')}
                            readOnly={pending}
                            className={field48}
                            {...field}
                          />
                        </FormControl>
                        {!pending && <FormMessage className={fieldMessage} />}
                      </FormItem>
                    )}
                  />
                  <Button
                    type="submit"
                    className={primaryButton}
                    disabled={pending || biometricPending}
                    loading={pending}
                  >
                    {pending ? t('login.unlocking') : t('login.unlock')}
                  </Button>
                  <div aria-live="polite" className="empty:hidden">
                    {pending && (
                      <p className="m-0 flex items-start justify-center gap-2 text-m-sub text-ink-3">
                        <RefreshCw className="mt-px size-3.5 shrink-0 animate-spin" aria-hidden />
                        <span>{t('login.decrypting')}</span>
                      </p>
                    )}
                  </div>
                  {!pending && <BiometricMessage message={biometricMessage} />}
                </form>
              </Form>

              {biometricReady && (
                <button
                  type="button"
                  onClick={tapBiometrics}
                  disabled={pending || biometricPending}
                  className={textLink}
                >
                  {tm(copy.unlock)}
                </button>
              )}
              <button
                type="button"
                onClick={onForgot}
                disabled={pending || biometricPending}
                className={cn(textLink, biometricReady && 'mt-0')}
              >
                {t('login.forgotPassword')}
              </button>
              {/* The desktop lock's "Máte zálohu? Obnovit ze zálohy…": the restored profile
                  replaces this one, and its own password unlocks it */}
              <p className="m-0 mt-3 text-m-sub text-ink-3">{t('login.restoreLead')}</p>
              <button
                type="button"
                onClick={() => void chooseRestore()}
                disabled={pending || biometricPending || restoring}
                className={cn(textLink, 'mt-0')}
                data-testid="lock-restore-backup"
              >
                {t('login.restoreBackup')}
              </button>
              <RestoreBackupSheet
                inspection={inspection}
                onOpenChange={(open) => {
                  if (!open) setInspection(null);
                }}
                onConfirm={confirmRestore}
                isPending={restoring}
              />
            </>
          )}
        </div>
      </main>

      <footer className="flex flex-col items-center gap-2 px-7 pb-6">
        <LanguageSelect className="h-11 text-m-note" value={language} onChange={onLanguageChange} />
        <span className="inline-flex items-center gap-1 text-m-caption text-ink-4">
          <LockIcon className="size-[11px]" aria-hidden />
          {tm('lock.caption')}
        </span>
      </footer>
    </Frame>
  );
}

/**
 * Why the biometric path is not there right now ("Biometrie se změnila, odemkněte heslem a
 * zapněte ji znovu."): under the primary, announced politely.
 */
function BiometricMessage({ message }: { message: string | null }) {
  return (
    <p role="status" className="m-0 text-balance text-m-sub text-ink-2 empty:hidden">
      {message}
    </p>
  );
}

/** Recovery steps 1 and 2: the old recovery key and the new password (a pushed screen). */
function RecoverScreen({ onBack }: { onBack: () => void }) {
  const { recoverMutation } = useAuth();
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');

  const form = useForm<z.infer<typeof recoverSchema>>({
    resolver: zodResolver(recoverSchema),
    defaultValues: { recoveryKey: '', newPassword: '', confirmPassword: '' },
  });
  const pending = recoverMutation.isPending;

  const submit = (data: z.infer<typeof recoverSchema>) => {
    if (pending) return;
    recoverMutation.mutate(data, {
      onError: (error) => {
        if (!isAuthApiError(error)) return;
        form.setError('recoveryKey', { type: 'server', message: error.message });
        form.setFocus('recoveryKey', { shouldSelect: true });
      },
    });
  };

  return (
    <Screen
      title={t('recover.title')}
      tabBar={false}
      leading={
        <NavTextButton label={tc('buttons.back')} onClick={onBack} disabled={pending} chevron />
      }
    >
      <div className="mx-0.5 mt-2">
        <RecoverySteps current={pending ? 2 : 1} />
        <p className="mb-5 mt-0 text-m-body text-ink-3">{t('recover.lead')}</p>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)} aria-busy={pending} className="space-y-4">
            <FormField
              control={form.control}
              name="recoveryKey"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('recover.recoveryKey')}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                      autoComplete="off"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="next"
                      className={`${field48} uppercase tracking-[0.06em] num`}
                      readOnly={pending}
                      {...field}
                    />
                  </FormControl>
                  <p className="!mt-1.5 text-m-sub text-ink-4">{t('recover.keyHint')}</p>
                  {!pending && <FormMessage className={fieldMessage} />}
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="newPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('recover.newPassword')}</FormLabel>
                  <FormControl>
                    <PasswordInput
                      touch
                      placeholder={t('recover.newPasswordPlaceholder')}
                      autoComplete="new-password"
                      className={field48}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className={fieldMessage} />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('recover.confirmPassword')}</FormLabel>
                  <FormControl>
                    <PasswordInput
                      touch
                      autoComplete="new-password"
                      enterKeyHint="go"
                      className={field48}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className={fieldMessage} />
                </FormItem>
              )}
            />
            <Button type="submit" className={primaryButton} disabled={pending} loading={pending}>
              {pending ? t('recover.recovering') : t('recover.recoverAccount')}
            </Button>
          </form>
        </Form>
        <p className="mb-0 mt-4 flex items-start gap-1.5 text-m-sub text-ink-4">
          {pending && <RefreshCw className="mt-px size-3.5 shrink-0 animate-spin" aria-hidden />}
          <span>{pending ? t('recover.verifying') : t('recover.takesSeconds')}</span>
        </p>
      </div>
    </Screen>
  );
}

/** Recovery step 3: the new recovery key, shown once, then confirmed. */
function NewKeyScreen({ recoveryKey, onDone }: { recoveryKey: string; onDone: () => void }) {
  const { confirmRecoveryMutation, clearRecoveryKey } = useAuth();
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const { t: tm } = useTranslation('mobile');
  const [keySaved, setKeySaved] = useState(false);
  const pending = confirmRecoveryMutation.isPending;
  const fmt = useFormat();
  const { exportText } = useExportTextFile();
  const [saving, setSaving] = useState(false);
  // The day the key was made: this screen mounts when it arrives
  const [madeAt] = useState(() => new Date());

  /**
   * "Uložit do Souborů", as the first run and "Změnit heslo" offer it: the new key replaces the old
   * one, so the file is named and titled as the changed key of "Změnit heslo".
   */
  const saveToFiles = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const outcome = await exportText(
        changedRecoveryKeyFileName(madeAt),
        recoveryKeyFileContents(recoveryKey, {
          title: tm('settings.password.fileTitle', { date: fmt.date(madeAt) }),
          note: `${tm('settings.password.fileNote')}\n\n${tm('firstRun.recoveryFileNote')}`,
        })
      );
      if (outcome === 'saved') toast(t('onboarding.recovery.saved'));
    } catch (error) {
      toast.error(tc('status.error'), {
        description: translateApiError(error instanceof Error ? error : String(error), tc),
      });
    } finally {
      setSaving(false);
    }
  };

  const leave = () => {
    clearRecoveryKey();
    setKeySaved(false);
    onDone();
  };

  return (
    <Screen
      title={t('recover.newKeyTitle')}
      tabBar={false}
      leading={<NavTextButton label={tc('buttons.cancel')} onClick={leave} disabled={pending} />}
    >
      <div className="mx-0.5 mt-2">
        <RecoverySteps current={3} />
        <p className="mb-5 mt-0 text-m-body text-ink-3">{t('recover.newKeyLead')}</p>
        <RecoveryKeyBox recoveryKey={recoveryKey} touch />
        {/* Where the Files picker does not export (not iOS) the key is copied; no button that only apologises */}
        {exportsOnThisDevice(import.meta.env.TAURI_ENV_PLATFORM ?? '') && (
          <Button
            type="button"
            variant="secondary"
            className={cn(primaryButton, 'mt-3 [&_svg]:size-[18px]')}
            loading={saving}
            disabled={saving || pending}
            onClick={() => void saveToFiles()}
          >
            <Download aria-hidden />
            {tm(phoneCopyKey('firstRun.saveToFiles'))}
          </Button>
        )}
        {/* The whole row is the label, 44 pt tall at least, so one line of text is still easy to hit. */}
        <label className="my-3 flex min-h-11 cursor-pointer items-center gap-3 py-1 text-m-body text-ink-2">
          <Checkbox
            className="size-5"
            checked={keySaved}
            onCheckedChange={(v) => setKeySaved(v === true)}
          />
          {tm('lock.keySaved')}
        </label>
        <Button
          className={primaryButton}
          disabled={!keySaved || pending}
          loading={pending}
          onClick={() =>
            confirmRecoveryMutation.mutate(undefined, {
              onSuccess: () => {
                clearRecoveryKey();
                setKeySaved(false);
                onDone();
              },
            })
          }
        >
          {pending ? t('recover.recovering') : t('recover.continueToApp')}
        </Button>
        <p className="mb-0 mt-4 text-m-sub text-ink-4">{t('recoveryKey.shownOnce')}</p>
      </div>
    </Screen>
  );
}
