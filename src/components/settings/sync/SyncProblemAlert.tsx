import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle } from 'lucide-react';
import type { SyncStatus } from '@shared/schema';
import { useAccessText } from '@/hooks/use-access-text';
import { useHeldGaps } from '@/hooks/use-device-sync';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useFormat } from '@/lib/use-format';
import { translateApiError } from '@/lib/translate-api-error';
import {
  heldOpenText,
  offersResync,
  oldestHeld,
  problemAction,
  problemTextKey,
  type SyncProblemAction,
  waitingTexts,
} from '@/utils/device-sync-problem';
import { sentences } from '@/utils/sentences';
import { isRecentlyOutOfReach, syncProblemState } from '@/utils/sync-state';
import { Alert, AlertActions, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  RepairDeviceDialog,
  ResyncDeviceDialog,
} from '@/components/settings/sync/SyncRepairDialogs';
import { RemoveDeviceDialog } from '@/components/settings/sync/RemoveDeviceDialog';
import { RejoinDialog } from '@/components/settings/sync/RejoinDialog';
import { TurnOffSyncDialog } from '@/components/settings/sync/TurnOffSyncDialog';

type Open = 'repair' | 'resync' | 'turnOff' | 'rejoin' | null;

/** The unfinished device whose ordinary removal dialog is open. */
interface Removing {
  id: string;
  name: string;
}

/**
 * The problem that paused or stopped sync, next to its cause, with the action that answers it. The
 * dialogs its buttons open live here, outside the box: the problem may clear while one is open
 * (a round succeeded meanwhile) and the dialog must not vanish under the person.
 */
export function SyncProblemAlert({
  status,
  onRejoin,
}: {
  status: SyncStatus;
  /** "Připojit znovu" turned sync off on this device: the join choice follows. */
  onRejoin: () => void;
}) {
  const [open, setOpen] = useState<Open>(null);
  /** A repair that could not send every change: re-syncing is offered next to it. */
  const [offerResync, setOfferResync] = useState(false);
  /** The unfinished device the waiting panel's button removes. */
  const [removing, setRemoving] = useState<Removing | null>(null);
  const close = () => setOpen(null);

  return (
    <>
      <ProblemBox
        status={status}
        offerResync={offerResync}
        onOpen={setOpen}
        onRemove={(id, name) => setRemoving({ id, name })}
      />
      {open === 'repair' && (
        <RepairDeviceDialog onClose={close} onDrainIncomplete={() => setOfferResync(true)} />
      )}
      {open === 'resync' && <ResyncDeviceDialog onClose={close} />}
      {open === 'turnOff' && <TurnOffSyncDialog onClose={close} />}
      {open === 'rejoin' && <RejoinDialog onTurnedOff={onRejoin} onClose={close} />}
      {removing && (
        <RemoveDeviceDialog
          deviceIds={[removing.id]}
          deviceNames={[removing.name]}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

function ProblemBox({
  status,
  offerResync,
  onOpen,
  onRemove,
}: {
  status: SyncStatus;
  offerResync: boolean;
  onOpen: (open: Open) => void;
  onRemove: (id: string, name: string) => void;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { locale } = useFormat();
  const { syncNow } = useDeviceSyncMutations();
  const accessText = useAccessText();
  const heldGaps = useHeldGaps(status.problem === 'gap' || status.problem === 'clockAhead');
  const problem = status.problem;
  if (!problem) return null;
  // Moony cloud's ended access is HostedAccessNotice's, with what part 1 can do
  if (problem === 'lapsed' && !status.ownServer) return null;
  const problemState = syncProblemState(status);
  // A key change another device made, not yet confirmed: the ordinary "Synchronizuji…", no alert
  if (problem === 'keyRotated' && !problemState) return null;
  // Out of reach under 7 days: the engine retries; the status card's own label says so in red, with
  // the line that sync resumes, so no alert box repeats it
  if (isRecentlyOutOfReach(status, Math.floor(Date.now() / 1000))) return null;

  const tryAgain = async () => {
    try {
      await syncNow.mutateAsync();
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
    }
  };

  const action = problemAction(problem, status.ownServer);
  // A held change: one sentence that names its device and asks for nothing (a sync round goes on
  // without the change by itself); the general sentence while the list of held changes loads
  const held = oldestHeld(problem, heldGaps.data);
  const heldText = held ? heldOpenText(held) : null;
  const textKey = problemTextKey(problem, status) ?? 'status.problem.gap';
  let title: string | null = null;
  let body: string | null = heldText ? t(heldText.key, { device: heldText.device }) : t(textKey);
  let actions: React.ReactNode = null;
  const connectAgain = (
    <Button type="button" size="sm" onClick={() => onOpen('rejoin')}>
      {t('problem.rejoin.button')}
    </Button>
  );
  if (problemState?.kind === 'rejoin') {
    title = t('problem.rejoin.title');
    body = sentences(locale, [
      t('problem.rejoin.body'),
      problemState.by ? t('problem.rejoin.by', { by: problemState.by }) : null,
    ]);
    actions = connectAgain;
  } else if (problemState?.kind === 'waitingForRemover') {
    // No rejoin here: it cannot work while the change is unfinished. The one button is the
    // ordinary removal of the unfinished device, only when it can be removed from here.
    const waiting = waitingTexts(problemState);
    const values = waiting.name === null ? undefined : { name: waiting.name };
    title = t(waiting.titleKey, values);
    body = sentences(
      locale,
      waiting.bodyKeys.map((key) => t(key, values))
    );
    const { removable, removeKey, name } = waiting;
    if (removable !== null && removeKey !== null && name !== null) {
      actions = (
        <Button type="button" size="sm" onClick={() => onRemove(removable, name)}>
          {t(removeKey, values)}
        </Button>
      );
    }
  }
  // The rejoin and waiting states have their own (or no) button: the problem's ordinary action is skipped
  const effectiveAction: SyncProblemAction = problemState ? 'none' : action;
  switch (effectiveAction) {
    case 'askOperator':
      // Only an own server reaches here: a Moony cloud profile's ended access is the notice's
      title = t('alert.lapsed.titleOwnServer');
      body = t('alert.lapsed.selfHosted');
      break;
    case 'turnOffOrRetry':
      if (status.ownServer) {
        body = t('alert.vaultGone.text');
      } else {
        // Moony cloud deleted its copy (90 days after access ended, or the account was deleted)
        ({ title, body } = accessText.notice({ kind: 'deleted' }));
      }
      actions = (
        <>
          <Button type="button" size="sm" onClick={() => onOpen('turnOff')}>
            {t('alert.vaultGone.turnOff')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={tryAgain}
            loading={syncNow.isPending}
          >
            {t('alert.vaultGone.retry')}
          </Button>
        </>
      );
      break;
    case 'repair':
      actions = (
        <>
          <Button type="button" size="sm" onClick={() => onOpen('repair')}>
            {t('repair.button')}
          </Button>
          {offerResync && (
            <Button type="button" size="sm" variant="outline" onClick={() => onOpen('resync')}>
              {t('resync.button')}
            </Button>
          )}
        </>
      );
      break;
    case 'updateApp':
      title = t('alert.newerSchema');
      body = null;
      break;
    case 'none':
      if (offersResync(problem)) {
        actions = (
          <Button type="button" size="sm" variant="outline" onClick={() => onOpen('resync')}>
            {t('resync.button')}
          </Button>
        );
      }
      break;
    default: {
      // A new SyncProblemAction must be placed above: this fails to compile until it is
      const unhandled: never = effectiveAction;
      return unhandled;
    }
  }

  return (
    <Alert variant={status.phase === 'error' ? 'destructive' : 'default'}>
      <AlertTriangle />
      {title && <AlertTitle>{title}</AlertTitle>}
      {body && <AlertDescription>{body}</AlertDescription>}
      {actions && <AlertActions className="flex-wrap">{actions}</AlertActions>}
    </Alert>
  );
}
