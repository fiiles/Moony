import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle } from 'lucide-react';
import type { SyncStatus } from '@shared/schema';
import { useAccessText } from '@/hooks/use-access-text';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useSyncText } from '@/hooks/use-sync-state';
import { useUpdater } from '@/hooks/use-updater';
import { useFormat } from '@/lib/use-format';
import { translateApiError } from '@/lib/translate-api-error';
import { sentences } from '@/utils/sentences';
import { hasPanel, type SyncStateView } from '@/utils/sync-state';
import { Alert, AlertActions, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { RepairDeviceDialog } from '@/components/settings/sync/SyncRepairDialogs';
import { RemoveDeviceDialog } from '@/components/settings/sync/RemoveDeviceDialog';
import { RejoinDialog } from '@/components/settings/sync/RejoinDialog';
import { SyncDetails } from '@/components/settings/sync/SyncDetails';
import { TurnOffSyncDialog } from '@/components/settings/sync/TurnOffSyncDialog';

type Open = 'repair' | 'turnOff' | 'rejoin' | null;

/** The unfinished device whose ordinary removal dialog is open. */
interface Removing {
  id: string;
  name: string;
}

/**
 * The panel of a state that needs the person: what happened in one or two sentences, the one
 * action that answers it, and "Podrobnosti" under it. The dialogs its button opens live here,
 * outside the panel: the state may clear while one is open (a round succeeded meanwhile) and the
 * dialog must not vanish under the person.
 */
export function SyncProblemAlert({
  status,
  view,
  onRejoin,
}: {
  status: SyncStatus;
  /** `syncState()` of `status`, as the status row shows it. */
  view: SyncStateView | null;
  /** "Připojit znovu" turned sync off on this device: the join choice follows. */
  onRejoin: () => void;
}) {
  const [open, setOpen] = useState<Open>(null);
  /** The unfinished device the waiting panel's button removes. */
  const [removing, setRemoving] = useState<Removing | null>(null);
  const close = () => setOpen(null);

  return (
    <>
      {view && hasPanel(view) && (
        <Panel status={status} view={view} onOpen={setOpen} onRemove={setRemoving} />
      )}
      {open === 'repair' && <RepairDeviceDialog onClose={close} />}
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

function Panel({
  status,
  view,
  onOpen,
  onRemove,
}: {
  status: SyncStatus;
  view: SyncStateView;
  onOpen: (open: Open) => void;
  onRemove: (device: Removing) => void;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { locale } = useFormat();
  const text = useSyncText();
  const { syncNow } = useDeviceSyncMutations();
  const accessText = useAccessText();
  const updater = useUpdater();

  const tryAgain = async () => {
    try {
      await syncNow.mutateAsync();
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
    }
  };

  let title = view.title ? text(view.title) : t(view.labelKey, { count: view.days });
  let body = sentences(locale, view.open.map(text));
  // Moony cloud deleted its copy (90 days after access ended, or the account was deleted)
  if (status.problem === 'vaultGone' && !status.ownServer) {
    ({ title, body } = accessText.notice({ kind: 'deleted' }));
  }

  let actions: React.ReactNode = null;
  switch (view.action) {
    case 'repair':
      actions = (
        <Button type="button" size="sm" onClick={() => onOpen('repair')}>
          {t('repair.button')}
        </Button>
      );
      break;
    case 'connectAgain':
      actions = (
        <Button type="button" size="sm" onClick={() => onOpen('rejoin')}>
          {t('problem.rejoin.button')}
        </Button>
      );
      break;
    case 'removeDevice': {
      // The ordinary removal of the unfinished device; a rejoin cannot work while its change waits
      const device = view.remove;
      if (device) {
        actions = (
          <Button type="button" size="sm" onClick={() => onRemove(device)}>
            {t('problem.waiting.remove', { name: device.name })}
          </Button>
        );
      }
      break;
    }
    case 'turnOffOrRetry':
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
    case 'update':
      // The app's own update, once the updater holds one: its dialog says what happens
      if (updater.status === 'available' && updater.update) {
        actions = (
          <Button type="button" size="sm" onClick={updater.showPrompt}>
            {tc('update.dialogTitle', { version: updater.update.version })}
          </Button>
        );
      }
      break;
    case 'tryAgain':
      actions = (
        <Button type="button" size="sm" onClick={tryAgain} loading={syncNow.isPending}>
          {t('pairing.tryAgain')}
        </Button>
      );
      break;
    case 'syncNow':
    case 'none':
      break;
    default: {
      // A new SyncAction must be placed above: this fails to compile until it is
      const unhandled: never = view.action;
      return unhandled;
    }
  }

  return (
    <div data-testid="sync-panel">
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>{title}</AlertTitle>
        {body && <AlertDescription>{body}</AlertDescription>}
        {actions && <AlertActions className="flex-wrap">{actions}</AlertActions>}
      </Alert>
      <SyncDetails texts={view.details} className="mt-2" />
    </div>
  );
}
