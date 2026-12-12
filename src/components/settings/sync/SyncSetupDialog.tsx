import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { RecoveryKit, SyncAccount, SyncBillingInterval } from '@shared/schema';
import { useDeviceSyncAccount, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useHostedAccess, useHostedOffered, useKeptHostedAccount } from '@/hooks/use-hosted-access';
import {
  useHostedPlans,
  usePaymentWait,
  usePaymentsOffered,
  useReadAccessOnce,
} from '@/hooks/use-hosted-plans';
import { useStorageOverview } from '@/hooks/use-storage';
import { translateApiError } from '@/lib/translate-api-error';
import { useServerChoice } from '@/hooks/use-server-choice';
import { NewKitDialog } from '@/components/settings/sync/NewKitDialog';
import { RecoveryKitPanel } from '@/components/settings/sync/RecoveryKitPanel';
import { HostedPlanPicker } from '@/components/settings/sync/HostedPlanPicker';
import { PaymentWaitPanel } from '@/components/settings/sync/PaymentWaitPanel';
import { InsecureNotice, ServerChoice } from '@/components/settings/sync/ServerChoice';
import { SyncPasswordDialog } from '@/components/settings/sync/SyncPasswordDialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { defaultDeviceKey } from '@/utils/sync-devices';
import { afterSetup } from '@/utils/sync-kit';
import { canPayFor, dataEstimateBytes, defaultPlanId } from '@/utils/hosted-plans';
import {
  accountQueryEnabled,
  afterPaymentOutcome,
  errorKeyOf,
  hostOf,
  payStepPrimary,
  paymentStartOutcome,
  planStepAfterRefusal,
  serverStepSubmittable,
  setupSteps,
  showJoinOffer,
  type DesktopSetupStep,
  type HostedMode,
  type ServerKind,
} from '@/utils/sync-setup';

interface SyncSetupDialogProps {
  /** Mounted only while open: closing unmounts it, which also forgets the kit. */
  onClose: () => void;
  /** "Přidat druhé zařízení" on the done screen: the caller replaces this dialog with the add-device one. */
  onAddDevice: () => void;
  /** The account already has its profile: the caller replaces this dialog with the join one. */
  onJoin: () => void;
}

/**
 * First-device setup (design §5): the server (an own server's connection code; with the hosted
 * flag, Moony cloud by a voucher or its connection code; a kept or half-set-up Moony cloud account
 * is offered as "continue"), the recovery kit (print, save or copy it before "Sadu mám,
 * pokračovat"), then this device's name; then "Synchronizace je zapnutá". When the sync server
 * already held another kit, the person goes straight to "Vytvořit novou sadu". Buying Moony cloud adds
 * a plan step and a payment step (payment happens in the browser; this window waits).
 */
export function SyncSetupDialog({ onClose, onAddDevice, onJoin }: SyncSetupDialogProps) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { data: status } = useDeviceSyncStatus();
  const offered = useHostedOffered();
  // Moony cloud is chosen first while it is offered, until the person picks
  const [chosenKind, setKind] = useState<ServerKind | null>(null);
  const kind: ServerKind = chosenKind ?? (offered ? 'cloud' : 'own');
  const { payments, plans, loading: plansLoading } = usePaymentsOffered(true);
  const plansQuery = useHostedPlans(true);
  // Moony cloud is bought by default while buying is offered; part 1's voucher otherwise
  const [chosenMode, setHostedMode] = useState<HostedMode | null>(null);
  const hostedMode: HostedMode = chosenMode ?? (payments ? 'buy' : 'voucher');
  // The voucher lives only here: not in storage, a URL or a query key, and it leaves with the dialog
  const [voucher, setVoucher] = useState('');
  const [step, setStep] = useState<DesktopSetupStep>('server');
  /** The plan step was entered: the step count includes the plan and the payment. */
  const [buying, setBuying] = useState(false);
  const [interval, setPlanInterval] = useState<SyncBillingInterval>('monthly');
  const [chosenPlan, setChosenPlan] = useState<string | null>(null);
  const { data: overview } = useStorageOverview();
  const usedBytes = dataEstimateBytes(overview);
  const planId = chosenPlan ?? defaultPlanId(plans, usedBytes);
  const planChosen = plans.find((plan) => plan.planId === planId) ?? null;
  // The account the free period is promised for: the one this profile knows, or none yet (a new
  // one: the read answers `null`; a failed or pending read answers nothing and promises nothing)
  const { data: trialFor, isLoading: trialLoading } = useHostedAccess(step === 'plan');
  /** Why the plan or payment step could not go on, translated. */
  const [stepError, setStepError] = useState<string | null>(null);
  /** An answer of the setup after a payment that is not "still being set up": shown once, not retried. */
  const terminalAnswer = useRef<{ key: string | null } | null>(null);
  /** What the setup call said once the payment counted, when it was final (one decision: `afterPaymentOutcome`). */
  const [payOutcome, setPayOutcome] = useState<'join' | 'stop' | null>(null);
  /** A checkout is being started: two activations in the same tick start one (the render's `isPending` is stale). */
  const payingNow = useRef(false);
  /** The step just changed under a pressed button: focus moves to the new step's first control. */
  const stepBody = useRef<HTMLDivElement>(null);
  const focusPending = useRef(false);
  const wait = usePaymentWait(step === 'pay');
  const readAccessOnce = useReadAccessOnce();
  const accountQuery = useDeviceSyncAccount({ enabled: accountQueryEnabled(step) });
  const {
    connectOwnServer,
    hostedSetup,
    hostedCheckout,
    prepareRecoveryKit,
    prepareKitWithPassword,
    finishSetup,
  } = useDeviceSyncMutations();

  const choice = useServerChoice('connectionCode', 'setup');
  /** Setup was started with this server before (the dialog was closed): continue with it. */
  const resumeAddress = status?.phase === 'settingUp' ? status.serverAddress : null;
  const resumeHosted = status?.phase === 'settingUp' && !status.ownServer;
  const [otherServer, setOtherServer] = useState(false);
  // The Moony cloud account this profile knows: the one kept when sync went off
  const { kept, loading: keptLoading } = useKeptHostedAccount(status, otherServer);
  const keptShown = kept !== null;
  const resuming = resumeAddress !== null && !otherServer;
  /** The resumed server is plain http: the warning is shown and acknowledged again. */
  const resumeInsecure = resuming && !resumeHosted && status?.serverInsecure === true;
  /** Why the server step could not go on (a refused voucher, a revoked code, no access), translated. */
  const [connectError, setConnectError] = useState<string | null>(null);
  /** The i18n key of that refusal, when it had one: a profile that exists is joined, not set up. */
  const [connectErrorKey, setConnectErrorKey] = useState<string | null>(null);
  const [createdNumber, setCreatedNumber] = useState<string | null>(null);
  const [kit, setKit] = useState<RecoveryKit | null>(null);
  /** The person closed the password question: the kit step waits for "Show the kit". */
  const [kitPromptClosed, setKitPromptClosed] = useState(false);
  /** The kit left the screen (expired, copy window over): the question says so. */
  const [kitAskedAgain, setKitAskedAgain] = useState(false);
  const [kitKept, setKitKept] = useState(false);
  /** Sync is on: the done screen, or (the server's own kit beat this setup) the new-kit dialog. */
  const [finished, setFinished] = useState<'done' | 'newKit' | null>(null);
  const [deviceName, setDeviceName] = useState(() => t(`setup.defaultName.${defaultDeviceKey()}`));

  const toastError = (error: unknown) =>
    toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });

  // Step 2 asks the device password before it shows the kit (audit M11), every time the kit has
  // left the screen.
  const askingForKit = step === 'kit' && !kit && !kitPromptClosed;
  // Continuing forgets the kit (state and mutation result): nothing later in setup reads it, the
  // device step needs only `kitKept`. No re-ask, unlike `dropKit`.
  const leaveKitStep = () => {
    prepareRecoveryKit.reset();
    setKit(null);
    setStep('device');
  };
  const dropKit = () => {
    prepareRecoveryKit.reset();
    setKit(null);
    setKitPromptClosed(false);
    setKitAskedAgain(true);
  };

  // The kit holds the vault key: when the dialog closes it leaves the mutation's result too.
  const resetPreparedKit = prepareRecoveryKit.reset;
  useEffect(() => resetPreparedKit, [resetPreparedKit]);
  // The connection code and the voucher leave the mutations' state with the dialog too.
  const resetConnection = connectOwnServer.reset;
  useEffect(() => resetConnection, [resetConnection]);
  const resetHosted = hostedSetup.reset;
  useEffect(() => resetHosted, [resetHosted]);

  /** A different account than the one shown: whatever was prepared for the old one is void. */
  const forgetKit = () => {
    prepareRecoveryKit.reset();
    setKit(null);
    setKitPromptClosed(false);
    setKitAskedAgain(false);
    setKitKept(false);
  };
  const adopt = (account: SyncAccount) => {
    if (account.accountNumber !== createdNumber) forgetKit();
    setCreatedNumber(account.accountNumber);
  };

  const busy =
    connectOwnServer.isPending ||
    hostedSetup.isPending ||
    hostedCheckout.isPending ||
    finishSetup.isPending;
  const serverState = {
    kept: keptShown,
    resuming,
    resumeHosted,
    resumeBlocked: resumeInsecure && !choice.acknowledged,
    kind,
    hostedMode,
    voucher,
    codeReady: choice.ready,
    plansReady: payments,
  };
  const serverSubmittable = serverStepSubmittable(serverState, {
    keptLoading,
    plansLoading,
    busy,
  });

  const goToPlans = () => {
    setBuying(true);
    setStepError(null);
    focusPending.current = true;
    setStep('plan');
  };

  const handleServer = async () => {
    // Enter and Space reach a loading button too: one request at a time
    if (!serverSubmittable) return;
    setConnectError(null);
    setConnectErrorKey(null);
    try {
      if (keptShown || (resuming && resumeHosted)) {
        // The Moony cloud account this profile knows, asked whether it may still sync
        adopt(await hostedSetup.mutateAsync(undefined));
      } else if (resuming) {
        if (resumeInsecure && !choice.acknowledged) return;
        // A server that does not answer is its own message; only "not active" is "blocked".
        const { data: current } = await accountQuery.refetch({ throwOnError: true });
        if (!current?.active) {
          setConnectError(tc('validation.syncAccountBlocked'));
          return;
        }
      } else if (kind === 'cloud' && hostedMode === 'buy') {
        goToPlans();
        return;
      } else if (kind === 'cloud' && hostedMode === 'voucher') {
        adopt(await hostedSetup.mutateAsync(voucher.trim()));
        // The voucher is spent: it does not stay in the field
        setVoucher('');
        // ...nor in the mutation's `variables`
        resetHosted();
      } else {
        adopt(await connectOwnServer.mutateAsync(choice.input.trim()));
        // The code carries the account: it does not stay in the field once it was used
        choice.setInput('');
      }
      setStep('kit');
    } catch (error) {
      const key = errorKeyOf(error);
      // A kept or half-set-up account without access is bought for, not refused (design §5)
      if ((keptShown || (resuming && resumeHosted)) && planStepAfterRefusal(key, payments)) {
        goToPlans();
        return;
      }
      // The typed code stays in its field: a wrong one can be corrected and tried again
      setConnectError(translateApiError(error as Error, tc));
      setConnectErrorKey(key);
    }
  };

  /** The person acts on the payment step: whatever it said before is void and the wait goes on. */
  const forgetPaymentAnswer = () => {
    terminalAnswer.current = null;
    setPayOutcome(null);
    setStepError(null);
    setConnectErrorKey(null);
  };

  const handlePay = async () => {
    if (planId === null || hostedCheckout.isPending || payingNow.current) return;
    payingNow.current = true;
    forgetPaymentAnswer();
    try {
      await hostedCheckout.mutateAsync({ planId, interval });
      setStep('pay');
      wait.restart();
    } catch (error) {
      // Paid on an earlier page and applied by the service: the wait sees the paid plan
      if (paymentStartOutcome(errorKeyOf(error), await readAccessOnce()) === 'wait') {
        setStep('pay');
        wait.restart();
      } else {
        setStepError(translateApiError(error as Error, tc));
      }
    } finally {
      payingNow.current = false;
    }
  };

  const checkAgain = () => {
    forgetPaymentAnswer();
    wait.restart();
  };

  const backToPlans = () => {
    forgetPaymentAnswer();
    setStep('plan');
  };

  // Once the payment counts, setup continues with the account (part 1's `hostedSetup` without a
  // voucher). "Still being set up" waits for the next read; any other answer is final for this
  // wait: said once, and not asked again until the person acts.
  const triedAt = useRef<number | null>(null);
  const finishAfterPayment = useEffectEvent((updatedAt: number) => {
    if (hostedSetup.isPending || terminalAnswer.current !== null || triedAt.current === updatedAt) {
      return;
    }
    triedAt.current = updatedAt;
    hostedSetup
      .mutateAsync(undefined)
      .then((account) => {
        adopt(account);
        setStep('kit');
      })
      .catch((error: unknown) => {
        const key = errorKeyOf(error);
        const outcome = afterPaymentOutcome(key);
        if (outcome === 'retry') return;
        terminalAnswer.current = { key };
        setPayOutcome(outcome);
        setStepError(translateApiError(error as Error, tc));
        setConnectErrorKey(key);
      });
  });
  useEffect(() => {
    if (step === 'pay' && wait.arrived) finishAfterPayment(wait.updatedAt);
  }, [step, wait.arrived, wait.updatedAt]);

  // A pressed button of the previous step unmounted: put focus on the new step's first control
  useEffect(() => {
    if (!focusPending.current) return;
    const target = stepBody.current?.querySelector<HTMLElement>(
      step === 'plan'
        ? '[role="radio"][aria-checked="true"]'
        : '[role="radio"][aria-checked="true"], input:not([disabled]), button:not([disabled])'
    );
    if (target) {
      target.focus();
      focusPending.current = false;
    }
  }, [step, plansLoading, trialLoading, plans.length, keptLoading]);

  const handleFinish = async () => {
    if (busy) return;
    try {
      const done = await finishSetup.mutateAsync({ deviceName: deviceName.trim() });
      // No usable kit after setup (the server held another): make one at once
      setFinished(afterSetup(done));
    } catch (error) {
      toastError(error);
    }
  };

  const steps = setupSteps(
    buying ||
      (step === 'server' && kind === 'cloud' && hostedMode === 'buy' && !keptShown && !resuming)
  );
  const stepNumber = steps.indexOf(step) + 1;
  const plansUnusable = plansLoading || trialLoading || plansQuery.isError || plans.length === 0;
  let primary: { label: string; onClick: () => void; disabled?: boolean; loading?: boolean };
  let secondary: { label: string; onClick: () => void } | undefined;
  switch (step) {
    case 'server':
      primary = {
        label: t('setup.account.continue'),
        onClick: handleServer,
        loading:
          connectOwnServer.isPending ||
          hostedSetup.isPending ||
          (resuming && !resumeHosted && accountQuery.isFetching),
        disabled: !serverSubmittable,
      };
      break;
    case 'plan':
      primary = {
        label: t('cloudPlan.continue'),
        onClick: handlePay,
        loading: hostedCheckout.isPending,
        disabled: plansUnusable || !canPayFor(planChosen, usedBytes),
      };
      secondary = {
        label: tc('buttons.back'),
        onClick: () => {
          setStepError(null);
          focusPending.current = true;
          setStep('server');
        },
      };
      break;
    case 'pay': {
      const which = payStepPrimary({ payOutcome, timedOut: wait.timedOut });
      // "Try again" asks the setup again instead of opening a second checkout: the person may
      // have paid already. "Join" comes first once the profile is known to exist.
      if (which === 'join') primary = { label: t('intro.joinButton'), onClick: onJoin };
      else if (which === 'checkAgain') {
        primary = { label: t('cloudPay.checkAgain'), onClick: checkAgain };
      } else if (which === 'tryAgain') {
        primary = { label: t('pairing.tryAgain'), onClick: checkAgain };
      } else {
        primary = {
          label: t('cloudPay.openAgain'),
          onClick: handlePay,
          loading: hostedCheckout.isPending,
        };
      }
      secondary = { label: t('cloudPay.backToPlans'), onClick: backToPlans };
      break;
    }
    case 'kit':
      primary = {
        label: t('setup.kit.continue'),
        onClick: leaveKitStep,
        disabled: !kitKept,
      };
      break;
    default:
      primary = {
        label: t('setup.device.turnOn'),
        onClick: handleFinish,
        loading: finishSetup.isPending,
        disabled: deviceName.trim() === '',
      };
  }

  if (finished === 'newKit') return <NewKitDialog missing onClose={onClose} />;
  if (finished === 'done') {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{t('setup.done.title')}</DialogTitle>
            <DialogDescription>{t('setup.done.body')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('setup.done.later')}
            </Button>
            <Button
              type="button"
              className="h-auto min-h-control whitespace-normal py-1.5"
              onClick={onAddDevice}
            >
              {t('setup.done.addDevice')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const chooseOther = () => {
    setOtherServer(true);
    choice.setAcknowledged(false);
    setConnectError(null);
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
        <DialogContent className="max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{t('setup.title')}</DialogTitle>
            <DialogDescription>
              {t('setup.step', { current: stepNumber, total: steps.length })}
              {' · '}
              {t(
                step === 'server'
                  ? 'setup.server.title'
                  : step === 'plan'
                    ? 'cloudPlan.title'
                    : step === 'pay'
                      ? 'cloudPay.title'
                      : step === 'kit'
                        ? 'setup.kit.stepTitle'
                        : 'setup.device.description'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4" ref={stepBody}>
            {step === 'server' && (
              <form
                className="grid gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleServer();
                }}
              >
                {keptLoading ? (
                  <p className="m-0 text-micro font-500 text-ink-3">{t('setup.server.checking')}</p>
                ) : keptShown ? (
                  <div className="grid justify-items-start gap-2">
                    <p className="m-0 text-body text-ink-2">{t('setup.server.hostedKept')}</p>
                    <Button type="button" variant="ghost" size="sm" onClick={chooseOther}>
                      {t('setup.server.otherServer')}
                    </Button>
                  </div>
                ) : resuming ? (
                  <div className="grid justify-items-start gap-2">
                    <p className="m-0 text-body text-ink-2">
                      {resumeHosted
                        ? t('setup.server.hostedResume')
                        : t('setup.server.resume', { host: hostOf(resumeAddress ?? '') })}
                    </p>
                    <Button type="button" variant="ghost" size="sm" onClick={chooseOther}>
                      {resumeHosted ? t('setup.server.otherServer') : t('setup.server.other')}
                    </Button>
                    {resumeInsecure && (
                      <InsecureNotice
                        id="sync-server-resume"
                        acknowledged={choice.acknowledged}
                        onChange={choice.setAcknowledged}
                      />
                    )}
                  </div>
                ) : (
                  <ServerChoice
                    state={choice}
                    id="sync-server"
                    showCloud
                    cloud={
                      offered
                        ? {
                            kind,
                            onKind: (next) => {
                              setKind(next);
                              setConnectError(null);
                            },
                            mode: hostedMode,
                            payments,
                            onMode: (next) => {
                              setHostedMode(next);
                              setConnectError(null);
                              setConnectErrorKey(null);
                            },
                            voucher,
                            errorId: connectError ? 'sync-server-error' : undefined,
                            onVoucher: (next) => {
                              setVoucher(next);
                              setConnectError(null);
                            },
                          }
                        : undefined
                    }
                  />
                )}
                {connectError && (
                  <p
                    id="sync-server-error"
                    className="m-0 text-micro font-500 text-loss"
                    role="alert"
                  >
                    {connectError}
                  </p>
                )}
                {connectError && showJoinOffer(connectErrorKey) && (
                  <Button
                    type="button"
                    variant="outline"
                    className="justify-self-start"
                    onClick={onJoin}
                  >
                    {t('intro.joinButton')}
                  </Button>
                )}
              </form>
            )}

            {step === 'plan' && (
              <div className="grid gap-3">
                {plansLoading || trialLoading ? (
                  <p className="m-0 text-micro font-500 text-ink-3">{t('setup.server.checking')}</p>
                ) : plansQuery.isError || plans.length === 0 ? (
                  <div className="grid justify-items-start gap-2">
                    <p className="m-0 text-body text-ink-2">
                      {tc('validation.syncCheckoutUnavailable')}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      loading={plansQuery.isFetching}
                      onClick={() => void plansQuery.refetch()}
                    >
                      {t('pairing.tryAgain')}
                    </Button>
                  </div>
                ) : (
                  <HostedPlanPicker
                    id="sync-setup-plan"
                    plans={plans}
                    interval={interval}
                    onInterval={setPlanInterval}
                    planId={planId}
                    onPlan={setChosenPlan}
                    usedBytes={usedBytes}
                    trialFor={trialFor}
                  />
                )}
                {stepError && (
                  <p className="m-0 text-micro font-500 text-loss" role="alert">
                    {stepError}
                  </p>
                )}
              </div>
            )}

            {step === 'pay' && (
              <div className="grid justify-items-start gap-3">
                <PaymentWaitPanel
                  timedOut={wait.timedOut}
                  error={stepError}
                  answered={payOutcome !== null}
                />
              </div>
            )}

            {step === 'kit' &&
              (kit ? (
                <>
                  <p className="m-0 text-body text-ink-2">{t('setup.kit.intro')}</p>
                  <RecoveryKitPanel
                    kit={kit}
                    onKept={() => setKitKept(true)}
                    onPasswordRequired={dropKit}
                    onExpired={dropKit}
                  />
                  <p className="m-0 text-micro font-500 text-ink-3">{t('setup.kit.shownOnce')}</p>
                  {!kitKept && (
                    <p className="m-0 text-micro font-500 text-ink-4">{t('setup.kit.keepFirst')}</p>
                  )}
                </>
              ) : (
                <div className="grid justify-items-start gap-2">
                  <p className="m-0 text-body text-ink-3">
                    {kitAskedAgain ? t('showKit.again') : t('showKit.description')}
                  </p>
                  <Button type="button" variant="outline" onClick={() => setKitPromptClosed(false)}>
                    {t('showKit.confirm')}
                  </Button>
                </div>
              ))}

            {step === 'device' && (
              <div className="grid gap-1.5">
                <Label htmlFor="sync-device-name">{t('setup.device.name')}</Label>
                <Input
                  id="sync-device-name"
                  value={deviceName}
                  maxLength={60}
                  onChange={(event) => setDeviceName(event.target.value)}
                />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {t('setup.cancel')}
            </Button>
            {secondary && (
              <Button type="button" variant="ghost" onClick={secondary.onClick} disabled={busy}>
                {secondary.label}
              </Button>
            )}
            <Button
              type="button"
              className="h-auto min-h-control whitespace-normal py-1.5"
              onClick={primary.onClick}
              disabled={primary.disabled}
              loading={primary.loading}
            >
              {primary.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {askingForKit && (
        <SyncPasswordDialog
          title={t('showKit.title')}
          description={kitAskedAgain ? t('showKit.again') : t('showKit.description')}
          confirmLabel={t('showKit.confirm')}
          closeOnSuccess={false}
          onSubmit={async (password) => {
            setKit(await prepareKitWithPassword(password));
            setKitAskedAgain(false);
          }}
          onClose={() => setKitPromptClosed(true)}
        />
      )}
    </>
  );
}
