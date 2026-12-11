import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { RecoveryKit, SyncAccount } from '@shared/schema';
import { useDeviceSyncAccount, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useHostedOffered, useKeptHostedAccount } from '@/hooks/use-hosted-access';
import { translateApiError } from '@/lib/translate-api-error';
import { useServerChoice } from '@/hooks/use-server-choice';
import { NewKitDialog } from '@/components/settings/sync/NewKitDialog';
import { RecoveryKitPanel } from '@/components/settings/sync/RecoveryKitPanel';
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
import {
  SETUP_STEPS,
  accountQueryEnabled,
  errorKeyOf,
  hostOf,
  serverStepSubmittable,
  showJoinOffer,
  type HostedMode,
  type ServerKind,
  type SetupStep,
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
 * already held another kit, the person goes straight to "Vytvořit novou sadu". Nothing here pays.
 */
export function SyncSetupDialog({ onClose, onAddDevice, onJoin }: SyncSetupDialogProps) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { data: status } = useDeviceSyncStatus();
  const offered = useHostedOffered();
  // Moony cloud is chosen first while it is offered, until the person picks
  const [chosenKind, setKind] = useState<ServerKind | null>(null);
  const kind: ServerKind = chosenKind ?? (offered ? 'cloud' : 'own');
  const [hostedMode, setHostedMode] = useState<HostedMode>('voucher');
  // The voucher lives only here: not in storage, a URL or a query key, and it leaves with the dialog
  const [voucher, setVoucher] = useState('');
  const [step, setStep] = useState<SetupStep>(SETUP_STEPS[0]);
  const accountQuery = useDeviceSyncAccount({ enabled: accountQueryEnabled(step) });
  const { connectOwnServer, hostedSetup, prepareRecoveryKit, prepareKitWithPassword, finishSetup } =
    useDeviceSyncMutations();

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

  const busy = connectOwnServer.isPending || hostedSetup.isPending || finishSetup.isPending;
  const serverState = {
    kept: keptShown,
    resuming,
    resumeHosted,
    resumeBlocked: resumeInsecure && !choice.acknowledged,
    kind,
    hostedMode,
    voucher,
    codeReady: choice.ready,
  };
  const serverSubmittable = serverStepSubmittable(serverState, { keptLoading, busy });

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
      // The typed code stays in its field: a wrong one can be corrected and tried again
      setConnectError(translateApiError(error as Error, tc));
      setConnectErrorKey(errorKeyOf(error));
    }
  };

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

  const stepNumber = SETUP_STEPS.indexOf(step) + 1;
  let primary: { label: string; onClick: () => void; disabled?: boolean; loading?: boolean };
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
              {t('setup.step', { current: stepNumber, total: SETUP_STEPS.length })}
              {' · '}
              {t(
                step === 'server'
                  ? 'setup.server.title'
                  : step === 'kit'
                    ? 'setup.kit.stepTitle'
                    : 'setup.device.description'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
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
                            onMode: (next) => {
                              setHostedMode(next);
                              setConnectError(null);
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
