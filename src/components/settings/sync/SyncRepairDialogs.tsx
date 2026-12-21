import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReplaceImpactView, ReplaceOutcomeView } from '@shared/schema';
import { useReplaceImpact } from '@/hooks/use-device-sync';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useServerGate } from '@/hooks/use-server-gate';
import { ApiError } from '@/lib/api-error';
import { translateApiError } from '@/lib/translate-api-error';
import { backupFileName } from '@/utils/sync-status';
import { consentOf } from '@/utils/replace-impact';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { ReplaceImpactNotice } from '@/components/settings/sync/ReplaceImpactNotice';
import {
  IMPACT_CHANGED_KEY,
  replaceOutcomeToast,
} from '@/components/settings/sync/replace-outcome';
import { ServerNeededNote } from '@/components/settings/sync/ServerNeededNote';
import { SyncPasswordDialog } from '@/components/settings/sync/SyncPasswordDialog';

/** The repair's question: what could not be sent, and the password its first step checked. */
interface Unsent {
  impact: ReplaceImpactView;
  password: string;
}

/**
 * "Repair this device": the one repair (after a backup it replaces this device's data with the
 * synced data). First the description, what is at stake and the password. When every waiting
 * change was sent the data are replaced and the dialog closes. When some could not be sent,
 * nothing is replaced yet: the dialog says how many would stay only in the backup and asks once.
 * The dialog stays while the repair runs; a failure shows in it. The password lives in the
 * mutation's variable and this dialog's step, and leaves with the dialog.
 */
export function RepairDeviceDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('deviceSync');
  const { repairDevice } = useDeviceSyncMutations();
  const resetRepair = repairDevice.reset;
  useEffect(() => resetRepair, [resetRepair]);
  const impact = useReplaceImpact();
  const [unsent, setUnsent] = useState<Unsent | null>(null);

  const done = (outcome: ReplaceOutcomeView) => {
    replaceOutcomeToast(
      t,
      t('repair.success', { file: backupFileName(outcome.backupPath) }),
      outcome
    );
    onClose();
  };

  if (unsent) {
    return (
      <RepairUnsentDialog
        unsent={unsent}
        onConfirm={async () => {
          try {
            const step = await repairDevice.mutateAsync({
              password: unsent.password,
              // The consent to exactly the numbers on screen
              consent: consentOf('repair', unsent.impact),
            });
            if (step.outcome) done(step.outcome);
            else if (step.unsent) setUnsent({ ...unsent, impact: step.unsent });
          } catch (error) {
            if (error instanceof ApiError && error.key === IMPACT_CHANGED_KEY) {
              // Something changed since the numbers were shown: the new ones, and the question again
              const fresh = await impact.refetch();
              if (fresh.data) setUnsent({ ...unsent, impact: fresh.data });
            }
            throw error;
          }
        }}
        onClose={onClose}
      />
    );
  }
  return (
    <SyncPasswordDialog
      needsServer
      title={t('repair.title')}
      description={t('repair.description')}
      extra={
        <ReplaceImpactNotice
          flow="repair"
          impact={impact.data}
          error={impact.isError ? (impact.error as Error) : null}
        />
      }
      submitDisabled={!impact.data || impact.isFetching}
      confirmLabel={t('repair.confirm')}
      destructive
      // It closes itself once the data are replaced; the question takes its place otherwise
      closeOnSuccess={false}
      onSubmit={async (password) => {
        const step = await repairDevice.mutateAsync({ password, consent: null });
        if (step.outcome) done(step.outcome);
        else if (step.unsent) setUnsent({ impact: step.unsent, password });
      }}
      onClose={onClose}
    />
  );
}

/**
 * The repair's one question: these changes could not be sent and would stay only in the backup.
 * "Repair anyway" replaces under the consent to the numbers shown; when they changed meanwhile
 * the caller puts the new ones in and the question stays.
 */
function RepairUnsentDialog({
  unsent,
  onConfirm,
  onClose,
}: {
  unsent: Unsent;
  /** Rejects with the failure to show; resolves once the dialog was closed or its numbers replaced. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const server = useServerGate();

  const confirm = async () => {
    if (busy || server.blocked) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (failure) {
      setError(translateApiError(failure as Error, tc));
    }
    setBusy(false);
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent data-testid="repair-unsent">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('repair.unsent.title')}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>{t('repair.unsent.body', { count: unsent.impact.pendingChanges })}</p>
              <ReplaceImpactNotice flow="repair" impact={unsent.impact} error={null} />
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p className="m-0 text-micro font-500 text-loss" role="alert">
            {error}
          </p>
        )}
        {server.blocked && <ServerNeededNote id={server.noteId} />}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{tc('buttons.cancel')}</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            loading={busy}
            onClick={() => void confirm()}
            {...server.props}
          >
            {t('repair.unsent.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
