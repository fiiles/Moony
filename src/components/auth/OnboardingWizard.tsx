/**
 * First-run onboarding, desktop (spec 2026-12-06 D2).
 *
 * Two columns: the steps on the left, a live miniature of the future overview on the right.
 * The order asks about the person's money first: Co sledovat → První krok → Jméno a heslo → Klíč.
 * The database exists only once the key is confirmed, so the areas and the first item are kept in
 * the shared reducer (`onboarding-flow.ts`) and written once, after `profileCreated`
 * (`useOnboardingWrites`). The wizard stays mounted after the profile is created (the writes run
 * unlocked); `onFinished` hands control back to the auth page.
 *
 * With sync built in, Co sledovat also offers the join path (spec 2026-11-14 §5.1): the account
 * step asks only this device's password, and Připojení replaces the money steps. Left without
 * sync, Připojení is followed by Co sledovat and První krok, with the name asked on the first.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Info, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { setupSchema, MIN_PASSWORD_LENGTH, type ReplaceOutcomeView } from '@shared/schema';
import { FX_SUPPORTED_CODES, type CurrencyCode } from '@shared/currencies';
import { CurrencyCombobox } from '@/components/common/CurrencyCombobox';
import { MoonMark } from '@/components/common/MoonMark';
import { WizardSteps } from '@/components/common/WizardSteps';
import { rememberGreetingNameFromProfile, useAuth } from '@/hooks/use-auth';
import { replaceOutcomeToast } from '@/components/settings/sync/replace-outcome';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { useOnboardingWrites } from '@/hooks/use-onboarding-writes';
import { offerFirstItemRetry } from '@/lib/first-item-retry';
import { onboardingApi } from '@/lib/tauri-api';
import { translateApiError } from '@/lib/translate-api-error';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import {
  clearEditedErrors,
  emptyFirstItems,
  firstItemKinds,
  followMainCurrency,
  retryableFirstItem,
  shownKind,
  validateFirstItem,
  type FirstItemDraft,
  type FirstItemDrafts,
  type FirstItemErrors,
  type FirstItemKind,
} from '@/utils/first-item';
import {
  canGoBack,
  initialOnboardingState,
  isKeySaved,
  onboardingReducer,
  onboardingSteps,
  wizardPreviewItem,
  type OnboardingStep,
} from '@/utils/onboarding-flow';
import { planOnboardingWrites } from '@/utils/onboarding-writes';
import { passwordStrength } from '@/utils/password-strength';
import { profileNameSchema } from '@/utils/form-schemas';
import { todayIsoUtc, utcDayStart } from '@/utils/period';
import {
  RULE_PACK_COUNTRY_IDS,
  countryOptionsFromPacks,
  defaultCurrencyForRegion,
  packIdForRegion,
  regionFromLocale,
} from '@/utils/locale-defaults';
import { canSwitchArea, onlyOneAreaOn } from '@/utils/tracked-areas';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { RecoveryKeyBox } from '@/components/auth/RecoveryKeyBox';
import { OnboardingPreview } from '@/components/auth/OnboardingPreview';
import { RestoreBackup } from '@/components/common/RestoreBackup';
import { ConnectStep } from '@/components/auth/onboarding/ConnectStep';
import { DevicePasswordForm } from '@/components/auth/onboarding/DevicePasswordForm';
import { FirstItemStep } from '@/components/auth/onboarding/FirstItemStep';
import { PrivacyFacts } from '@/components/auth/onboarding/PrivacyFacts';
import { StepFrame, StepNav } from '@/components/auth/onboarding/StepFrame';
import { StepHead } from '@/components/auth/onboarding/StepHead';
import './onboarding.css';

const NONE = '__none__';

const AREA_CARDS = ['accounts', 'investments', 'realEstate', 'liabilities'] as const;

interface OnboardingWizardProps {
  language: string;
  onFinished: () => void;
  /** The live miniature beside (desktop) or below the steps; the phone leaves it out (spec §8.2). */
  preview?: boolean;
  /** Phone: the recovery-key actions are 48 pt buttons (`RecoveryKeyBox touch`); the rest stays as is. */
  touch?: boolean;
  /** Desktop, entered from the choice screen's "Připojit k synchronizaci": start on the join path. */
  entryPath?: 'new' | 'join';
  /**
   * Desktop (ADR 0037): the first step's back control, back to the choice screen ("Zpět") or into
   * the demo ("Zpět do ukázky", with `note` under it). Absent, the step has none, as on the phone.
   */
  back?: WizardBack;
}

export interface WizardBack {
  label: string;
  onBack: () => void;
  pending?: boolean;
  /** One sentence under the step's buttons. */
  note?: string;
}

export function OnboardingWizard({
  language,
  onFinished,
  preview = true,
  touch = false,
  entryPath = 'new',
  back,
}: OnboardingWizardProps) {
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const { t: tSync } = useTranslation('deviceSync');
  const fmt = useFormat();
  const syncFeature = useDeviceSyncFeature();
  const { appStatus, setupMutation, confirmSetupMutation, recoveryKey, clearRecoveryKey } =
    useAuth();
  const runWrites = useOnboardingWrites();
  const wizardRef = useRef<HTMLDivElement>(null);

  const [state, dispatch] = useReducer(onboardingReducer, entryPath, initialOnboardingState);

  const systemRegion = useMemo(() => regionFromLocale(navigator.language), []);
  /**
   * Join path: the device password typed on the account step, kept in memory only for Připojení
   * (a pairing starts with it, a Kit join sends it) and dropped when that step ends either way.
   */
  const joinPassword = useRef<string | null>(null);
  const [currency, setCurrency] = useState<CurrencyCode>(() =>
    defaultCurrencyForRegion(systemRegion)
  );
  const [country, setCountry] = useState<string>(
    () => packIdForRegion(systemRegion, [...RULE_PACK_COUNTRY_IDS]) ?? NONE
  );

  const countryOptions = useMemo(
    () => countryOptionsFromPacks([...RULE_PACK_COUNTRY_IDS], language),
    [language]
  );
  const countryName = countryOptions.find((o) => o.packId === country)?.name ?? null;

  const stepLabels: Record<OnboardingStep, string> = {
    areas: t('onboarding.steps.areas'),
    firstItem: t('onboarding.steps.firstItem'),
    account: t(
      state.path === 'join' ? 'onboarding.steps.devicePassword' : 'onboarding.steps.account'
    ),
    recovery: t('onboarding.steps.recovery'),
    connect: t('onboarding.steps.connect'),
  };

  // ---------------- Co sledovat: the declined path asks the name here ----------------
  const nameForm = useForm<z.infer<typeof profileNameSchema>>({
    resolver: zodResolver(profileNameSchema),
    defaultValues: { name: '' },
  });

  // ---------------- První krok: one draft per kind, nothing typed is lost ----------------
  const [drafts, setDrafts] = useState<FirstItemDrafts>(() => emptyFirstItems(currency));
  const [wantedKind, setWantedKind] = useState<FirstItemKind>('account');
  const [itemErrors, setItemErrors] = useState<FirstItemErrors>({});
  const [focusInvalid, setFocusInvalid] = useState(0);
  const kinds = firstItemKinds(state.areas);
  const kind = shownKind(state.areas, wantedKind);
  const draft = drafts[kind];

  const changeCurrency = (next: CurrencyCode) => {
    // A first-item form nobody typed into follows the main currency; a typed one keeps its own
    setDrafts((d) => followMainCurrency(d, currency, next));
    setCurrency(next);
  };

  const changeDraft = (next: FirstItemDraft) => {
    setItemErrors((errors) => clearEditedErrors(errors, drafts[next.kind], next));
    setDrafts((d) => ({ ...d, [next.kind]: next }));
  };
  const changeKind = (next: FirstItemKind) => {
    setWantedKind(next);
    setItemErrors({});
  };
  const continueFirstItem = () => {
    // Like every dialog of the app: "not in the future" is the UTC day, the write's day too
    const errors = validateFirstItem(draft, todayIsoUtc());
    setItemErrors(errors);
    if (Object.keys(errors).length === 0) dispatch({ type: 'firstItemChosen', draft });
    else setFocusInvalid((n) => n + 1);
  };
  useEffect(() => {
    if (focusInvalid === 0) return;
    wizardRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusInvalid]);

  // ---------------- Jméno a heslo ----------------
  const setupForm = useForm<z.infer<typeof setupSchema>>({
    resolver: zodResolver(setupSchema),
    defaultValues: { name: '', password: '', confirmPassword: '' },
  });
  // Set once the profile exists, when the form is emptied: the name the preview greets by
  const [confirmedName, setConfirmedName] = useState<string | null>(null);
  const passwordValue = setupForm.watch('password');
  const strength = passwordStrength(passwordValue);
  // A double click or a second Enter must not prepare two keys
  const settingUp = useRef(false);

  const submitSetup = (data: z.infer<typeof setupSchema>) => {
    if (settingUp.current || setupMutation.isPending) return;
    settingUp.current = true;
    setupMutation.mutate(
      { name: data.name, password: data.password, language, currency },
      { onSettled: () => (settingUp.current = false) }
    );
  };
  // Join path: only the device password; the synced profile brings the name and the currency
  // (the backend checks only the password and the currency here).
  const submitDevicePassword = (password: string) => {
    if (settingUp.current || setupMutation.isPending) return;
    settingUp.current = true;
    joinPassword.current = password;
    setupMutation.mutate(
      { name: '', password, language, currency },
      { onSettled: () => (settingUp.current = false) }
    );
  };
  const leaveJoinPath = () => {
    joinPassword.current = null;
    // A failed setup keeps the password in the mutation's variables
    setupMutation.reset();
    dispatch({ type: 'back' });
  };
  const backFromAccount = () => {
    // A failed setup keeps the password in the mutation's variables
    setupMutation.reset();
    dispatch({ type: 'back' });
  };

  // Keys are prepared → show the recovery step.
  useEffect(() => {
    if (recoveryKey && state.step === 'account') dispatch({ type: 'keyPrepared' });
  }, [recoveryKey, state.step]);

  // ---------------- Klíč ----------------
  // The key is shown until the profile is written; `heldKey` outlives the hook's copy only for that
  const [heldKey, setHeldKey] = useState<string | null>(null);
  const shownKey = recoveryKey ?? heldKey;
  // The tick belongs to one key: a newly prepared key starts unticked
  const [tickedKey, setTickedKey] = useState<string | null>(null);
  const keySaved = isKeySaved(tickedKey, shownKey);
  const creatingProfile = useRef(false);

  const backToAccount = () => {
    joinPassword.current = null;
    clearRecoveryKey();
    // The prepared setup (password and key) lives on in the mutation's variables and data
    setupMutation.reset();
    setTickedKey(null);
    setHeldKey(null);
    dispatch({ type: 'back' });
    toast(t('onboarding.recovery.discarded'));
  };

  const createProfile = () => {
    if (!keySaved || creatingProfile.current || confirmSetupMutation.isPending) return;
    if (state.step !== 'recovery' || state.profileExists) return;
    creatingProfile.current = true;
    setHeldKey(recoveryKey);
    confirmSetupMutation.mutate(undefined, {
      onSuccess: () => {
        clearRecoveryKey();
        // The password and the key were held in the mutation's variables and data: drop them
        setupMutation.reset();
        // The form held the typed password for the wizard's life: only the first name is kept
        // (the preview greets by it); nothing reads the form's values after this
        setConfirmedName(setupForm.getValues('name'));
        setupForm.reset();
        dispatch({ type: 'profileCreated' });
      },
      onError: () => {
        creatingProfile.current = false;
      },
    });
  };

  // ---------------- Připojení (join path) ----------------
  const unlocked = appStatus === 'unlocked';
  const connectShown = state.step === 'connect' && unlocked;
  // However the step ends (joined, left without sync, the wizard unmounted), the password goes.
  useEffect(() => {
    if (!connectShown) return;
    return () => {
      joinPassword.current = null;
    };
  }, [connectShown]);

  const declineSync = useCallback(() => {
    joinPassword.current = null;
    dispatch({ type: 'joinDeclined' });
  }, []);

  const [finishing, setFinishing] = useState(false);
  // Until the wizard hands over, the key step stays inert (also between the writes and `finish`)
  const creating =
    confirmSetupMutation.isPending ||
    state.writes === 'due' ||
    state.writes === 'running' ||
    finishing;
  const finish = async () => {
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
    onFinished();
  };

  const joinedSync = async (outcome: ReplaceOutcomeView) => {
    joinPassword.current = null;
    dispatch({ type: 'joined' });
    toast(tSync('join.firstRunDone'));
    // A backup the backend kept (the wizard was left on Připojení for a day) says where it is
    if (outcome.kept) {
      replaceOutcomeToast(tSync, tSync('pairing.joined', { path: outcome.backupPath }), outcome);
    }
    // The profile was created without a name: the synced one is read for the lock screen's greeting
    void rememberGreetingNameFromProfile();
    await finish();
  };

  // ---------------- The writes: once, after the profile exists ----------------
  const writesStarted = useRef(false);
  useEffect(() => {
    if (state.writes !== 'due' || writesStarted.current) return;
    writesStarted.current = true;
    dispatch({ type: 'writesStarted' });
    void (async () => {
      try {
        const outcome = await runWrites(
          planOnboardingWrites({
            areas: state.areas,
            country: country === NONE ? null : country,
            ...(state.path === 'declined' ? { name: nameForm.getValues('name').trim() } : {}),
            path: state.path,
            currency,
            firstItem: state.firstItem,
            today: utcDayStart(todayIsoUtc()),
          })
        );
        if (outcome.failed.length > 0) toast.error(t('onboarding.writes.partFailed'));
        if (outcome.firstItem.status === 'failed') {
          const retry = retryableFirstItem(outcome.firstItem.draft, state.areas);
          if (retry) offerFirstItemRetry(retry);
          toast.error(t('onboarding.firstItem.failed'), {
            description: translateApiError(outcome.firstItem.error as Error, tc),
          });
        }
      } finally {
        dispatch({ type: 'writesFinished' });
        await finish();
      }
    })();
  }, [state.writes]); // eslint-disable-line react-hooks/exhaustive-deps -- runs once per due phase

  // ---------------- Focus: the step's first field, else its heading ----------------
  useEffect(() => {
    const root = wizardRef.current;
    if (!root) return;
    const active = document.activeElement;
    // A field that took focus itself (autoFocus) keeps it
    if (active && active !== document.body && root.contains(active)) return;
    const target =
      root.querySelector<HTMLElement>('[data-first-field]') ??
      root.querySelector<HTMLElement>('h1');
    target?.focus({ preventScroll: true });
  }, [state.step, state.path, connectShown]);

  // ---------------- The preview ----------------
  const previewItem = wizardPreviewItem(state, draft);
  const item = previewItem
    ? {
        slot: previewItem.slot,
        text: fmt.money(previewItem.amount, previewItem.currency, { decimals: 0 }),
      }
    : undefined;
  const firstName = (
    state.path === 'declined' ? nameForm.watch('name') : (confirmedName ?? setupForm.watch('name'))
  ).trim();

  const submitAreas = () => {
    if (state.path !== 'declined') {
      dispatch({ type: 'areasDone' });
      return;
    }
    void nameForm.handleSubmit(() => dispatch({ type: 'areasDone' }))();
  };

  return (
    <div
      ref={wizardRef}
      className="onboarding-wizard grid min-h-svh grid-cols-1 lg:h-svh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
    >
      {/* --safe-top / --safe-bottom are 0 on the desktop; on the phone they clear the status bar and the home indicator. */}
      <section className="flex min-h-0 flex-col px-6 pb-[calc(2rem+var(--safe-bottom))] pt-[calc(5rem+var(--safe-top))] lg:px-10 lg:pb-8 lg:pt-12 xl:px-14">
        <div className="mx-auto flex min-h-0 w-full max-w-[480px] flex-1 flex-col">
          <div className="mb-7 flex shrink-0 items-center gap-[11px]">
            <MoonMark />
            <div>
              <b className="block text-[18px] font-650 leading-tight tracking-[-0.08em] text-ink">
                moony
              </b>
              <small className="block text-micro font-500 text-ink-4">
                {t('onboarding.brandTagline')}
              </small>
            </div>
          </div>
          <WizardSteps
            className="mb-[22px] shrink-0"
            steps={onboardingSteps(state.path).map((id) => ({ id, label: stepLabels[id] }))}
            current={state.step}
          />

          {/* ---------------- Co sledovat ---------------- */}
          {state.step === 'areas' && (
            <Form {...nameForm}>
              <StepFrame
                testId="onboarding-areas"
                onSubmit={submitAreas}
                nav={
                  <>
                    <StepNav
                      back={
                        state.path === 'new' && back ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={back.onBack}
                            disabled={back.pending}
                            loading={back.pending}
                            data-testid="onboarding-back-out"
                          >
                            <ArrowLeft aria-hidden />
                            {back.label}
                          </Button>
                        ) : undefined
                      }
                      forward={
                        <Button
                          type="submit"
                          disabled={back?.pending}
                          data-testid="onboarding-areas-continue"
                        >
                          {tc('buttons.continue')}
                        </Button>
                      }
                    />
                    {state.path === 'new' && back?.note && (
                      <p className="m-0 mt-3 text-micro font-500 text-ink-4">{back.note}</p>
                    )}
                  </>
                }
              >
                <StepHead
                  title={t('onboarding.areas.title')}
                  lead={t('onboarding.areas.subtitle')}
                />
                {state.path === 'declined' && (
                  <div className="mb-5 space-y-3" data-testid="onboarding-areas-name">
                    <p className="m-0 text-caption font-500 text-ink-3">
                      {t('onboarding.areas.nameLead')}
                    </p>
                    <FormField
                      control={nameForm.control}
                      name="name"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('onboarding.account.name')}</FormLabel>
                          <FormControl>
                            <Input data-first-field autoComplete="given-name" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                )}
                <div className="mb-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {AREA_CARDS.map((area) => (
                    <AreaCard
                      key={area}
                      title={t(`onboarding.areas.${area}.title`)}
                      description={t(`onboarding.areas.${area}.description`)}
                      checked={state.areas[area]}
                      disabled={state.areas[area] && !canSwitchArea(state.areas, area, false)}
                      onChange={(on) => dispatch({ type: 'toggleArea', area, on })}
                    />
                  ))}
                </div>
                {onlyOneAreaOn(state.areas) && (
                  <p className="mb-3 text-micro font-500 text-ink-4">
                    {t('onboarding.areas.atLeastOne')}
                  </p>
                )}
                <div className="mb-4 mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="onboarding-currency">{t('onboarding.welcome.currency')}</Label>
                    <CurrencyCombobox
                      id="onboarding-currency"
                      data-testid="onboarding-currency"
                      value={currency}
                      onChange={changeCurrency}
                      options={FX_SUPPORTED_CODES}
                    />
                    <p className="text-micro font-500 text-ink-4">
                      {t('onboarding.welcome.currencyHint')}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="onboarding-country">{t('onboarding.welcome.country')}</Label>
                    <Select value={country} onValueChange={setCountry}>
                      <SelectTrigger id="onboarding-country" data-testid="onboarding-country">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>{t('onboarding.welcome.countryNone')}</SelectItem>
                        {countryOptions.map((o) => (
                          <SelectItem key={o.packId} value={o.packId}>
                            {o.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-micro font-500 text-ink-4">
                      {t('onboarding.welcome.countryHint')}
                    </p>
                  </div>
                </div>
                {countryName ? (
                  <Alert className="mb-1">
                    <Info aria-hidden />
                    <AlertTitle>
                      {t('onboarding.areas.rulesTitle', { country: countryName })}
                    </AlertTitle>
                    <AlertDescription>{t('onboarding.areas.rulesNote')}</AlertDescription>
                  </Alert>
                ) : (
                  <p className="mb-1 text-micro font-500 text-ink-4">
                    {t('onboarding.areas.hint')}
                  </p>
                )}
                {/* Moving from another device or reinstalling: join sync or restore a backup */}
                {state.path === 'new' && (
                  <RestoreBackup fresh>
                    {(pick, busy) => {
                      const restore = (
                        <button
                          type="button"
                          onClick={pick}
                          disabled={busy}
                          className={TEXT_BUTTON}
                          data-testid="onboarding-restore-backup"
                        >
                          {t('onboarding.welcome.restoreBackup')}
                        </button>
                      );
                      return (
                        <p className="m-0 mt-4 border-t border-line-soft pt-4 text-caption font-500 text-ink-3">
                          {syncFeature ? (
                            <>
                              {t('onboarding.welcome.otherDeviceLead')}
                              <span className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
                                <button
                                  type="button"
                                  onClick={() => dispatch({ type: 'startJoin' })}
                                  disabled={busy}
                                  className={TEXT_BUTTON}
                                  data-testid="onboarding-join-sync"
                                >
                                  {t('onboarding.welcome.joinSync')}
                                </button>
                                {restore}
                              </span>
                            </>
                          ) : (
                            <>
                              {t('onboarding.welcome.restoreLead')} {restore}
                            </>
                          )}
                        </p>
                      );
                    }}
                  </RestoreBackup>
                )}
              </StepFrame>
            </Form>
          )}

          {/* ---------------- První krok ---------------- */}
          {state.step === 'firstItem' && (
            <FirstItemStep
              kinds={kinds}
              draft={draft}
              errors={itemErrors}
              onDraftChange={changeDraft}
              onKindChange={changeKind}
              onContinue={continueFirstItem}
              onSkip={() => dispatch({ type: 'firstItemSkipped' })}
              onBack={() => dispatch({ type: 'back' })}
              pending={creating}
            />
          )}

          {/* ---------------- Join path: this device's password ---------------- */}
          {state.step === 'account' && state.path === 'join' && (
            <div
              className="onboarding-step min-h-0 flex-1 overflow-y-auto"
              data-testid="onboarding-join-account"
            >
              <StepHead
                title={t('onboarding.joinAccount.title')}
                lead={t('onboarding.joinAccount.subtitle')}
              />
              <DevicePasswordForm
                pending={setupMutation.isPending}
                onSubmit={submitDevicePassword}
                onBack={leaveJoinPath}
              />
            </div>
          )}

          {/* ---------------- Jméno a heslo ---------------- */}
          {state.step === 'account' && state.path !== 'join' && (
            <Form {...setupForm}>
              <StepFrame
                testId="onboarding-account"
                onSubmit={() => void setupForm.handleSubmit(submitSetup)()}
                nav={
                  <StepNav
                    back={
                      canGoBack(state) ? (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={backFromAccount}
                          disabled={setupMutation.isPending}
                        >
                          {tc('buttons.back')}
                        </Button>
                      ) : undefined
                    }
                    forward={
                      <Button
                        type="submit"
                        disabled={setupMutation.isPending}
                        loading={setupMutation.isPending}
                        data-testid="onboarding-account-continue"
                      >
                        {tc('buttons.continue')}
                      </Button>
                    }
                  />
                }
              >
                <StepHead
                  title={t('onboarding.account.title')}
                  lead={t('onboarding.account.subtitle')}
                />
                <div className="space-y-4">
                  <FormField
                    control={setupForm.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('onboarding.account.name')}</FormLabel>
                        <FormControl>
                          <Input
                            data-first-field
                            autoComplete="given-name"
                            maxLength={100}
                            placeholder={t('onboarding.account.namePlaceholder')}
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <FormField
                      control={setupForm.control}
                      name="password"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('onboarding.account.password')}</FormLabel>
                          <FormControl>
                            <PasswordInput autoComplete="new-password" {...field} />
                          </FormControl>
                          {strength && (
                            <FormDescription
                              className={cn(
                                strength === 'weak' && 'text-loss',
                                strength === 'strong' && 'text-gain'
                              )}
                            >
                              {t(`onboarding.account.strength.${strength}`, {
                                min: MIN_PASSWORD_LENGTH,
                              })}
                            </FormDescription>
                          )}
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={setupForm.control}
                      name="confirmPassword"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('onboarding.account.confirmPassword')}</FormLabel>
                          <FormControl>
                            <PasswordInput autoComplete="new-password" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                  <PrivacyFacts />
                </div>
              </StepFrame>
            </Form>
          )}

          {/* ---------------- Klíč ---------------- */}
          {state.step === 'recovery' && shownKey && (
            <StepFrame
              testId="onboarding-recovery"
              onSubmit={createProfile}
              nav={
                <StepNav
                  back={
                    canGoBack(state) && !creating ? (
                      <Button type="button" variant="ghost" onClick={backToAccount}>
                        {tc('buttons.back')}
                      </Button>
                    ) : undefined
                  }
                  forward={
                    creating ? (
                      <span
                        className="flex items-center gap-2 text-caption font-500 text-ink-3"
                        role="status"
                      >
                        <RefreshCw className="size-[13px] animate-spin" aria-hidden />
                        {t('onboarding.recovery.creating')}
                      </span>
                    ) : (
                      <Button
                        type="submit"
                        disabled={!keySaved}
                        data-testid="onboarding-create-account"
                      >
                        {t('onboarding.recovery.create')}
                      </Button>
                    )
                  }
                />
              }
            >
              <StepHead
                title={t('onboarding.recovery.title')}
                lead={t('onboarding.recovery.subtitle')}
              />
              <RecoveryKeyBox recoveryKey={shownKey} touch={touch} />
              <label className="mt-4 flex cursor-pointer items-start gap-[9px] text-table font-500 text-ink-2">
                <Checkbox
                  className="mt-0.5"
                  checked={keySaved}
                  disabled={creating}
                  onCheckedChange={(v) => setTickedKey(v === true ? shownKey : null)}
                  data-testid="recovery-key-saved"
                />
                {t('recoveryKey.savedElsewhere')}
              </label>
              <p className="mb-2 mt-3 text-micro font-500 text-ink-4">
                {t('recoveryKey.folderNote')}
              </p>
            </StepFrame>
          )}

          {/* ---------------- Připojení (join path) ---------------- */}
          {connectShown && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ConnectStep
                password={joinPassword.current ?? ''}
                onJoined={(outcome) => void joinedSync(outcome)}
                onDecline={declineSync}
              />
            </div>
          )}
        </div>
      </section>

      {preview && (
        <OnboardingPreview
          areas={state.areas}
          name={firstName || undefined}
          item={item}
          profileExists={state.profileExists || state.path === 'declined'}
          caption={item ? t('onboarding.preview.captionAccount') : t('onboarding.preview.caption')}
        />
      )}
    </div>
  );
}

const TEXT_BUTTON =
  'font-650 text-ink underline underline-offset-[3px] hover:text-ink-2 disabled:pointer-events-none disabled:opacity-50';

function AreaCard({
  title,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** The last area that is on cannot be switched off. */
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-3 rounded-r3 border border-line-strong bg-paper px-3.5 py-[13px] transition-[border-color,box-shadow] duration-fast hover:border-ink-5',
        checked && 'border-dark shadow-[inset_0_0_0_1px_var(--dark)] hover:border-dark',
        disabled && 'cursor-default'
      )}
    >
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)}
        className="mt-px"
      />
      <span>
        <b className="block text-body font-650 text-ink">{title}</b>
        <small className="mt-[3px] block text-micro leading-[1.4] text-ink-4">{description}</small>
      </span>
    </label>
  );
}
