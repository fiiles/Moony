import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useServerGate } from '@/hooks/use-server-gate';
import { SettingsCard, SettingsRow } from '@/components/settings/SettingsCard';
import { SyncPasswordDialog } from '@/components/settings/sync/SyncPasswordDialog';
import { TurnOffSyncDialog } from '@/components/settings/sync/TurnOffSyncDialog';
import { Button } from '@/components/ui/button';

type Open = 'turnOff' | 'delete' | null;

/**
 * Settings → Sync, sync on: turn it off here (a Moony cloud account stays), delete what the sync
 * server keeps (on Moony cloud: the account with it). Moving to an own server from Moony cloud is:
 * turn sync off, then set it up with the own server's code (the kept account is forgotten). "Synchronizovat toto zařízení znovu" is a repair, not a way
 * out: it sits under the problem it answers (`SyncProblemAlert`).
 */
export function SyncDangerCard() {
  const { t } = useTranslation('deviceSync');
  const { deleteSyncedData, deleteHostedAccount } = useDeviceSyncMutations();
  const { data: status } = useDeviceSyncStatus();
  /** A Moony cloud profile: turning off keeps the account, deleting deletes the account (design §1 D). */
  const hosted = status !== undefined && !status.ownServer;
  const deleteAfterwards = t(
    status?.ownServer ? 'delete.afterwardsOwnServer' : 'delete.afterwards'
  );
  const resetDelete = deleteSyncedData.reset;
  useEffect(() => resetDelete, [resetDelete]);
  const resetHostedDelete = deleteHostedAccount.reset;
  useEffect(() => resetHostedDelete, [resetHostedDelete]);
  const [open, setOpen] = useState<Open>(null);
  // Deleting what the server keeps needs the server; turning sync off here does not
  const server = useServerGate();
  const close = () => setOpen(null);

  return (
    <>
      <SettingsCard danger title={t('danger.title')} description={t('danger.description')}>
        <SettingsRow
          label={t('turnOff.button')}
          hint={hosted ? t('turnOff.hintHosted') : t('turnOff.hint')}
        >
          <Button type="button" variant="outline" onClick={() => setOpen('turnOff')}>
            {t('turnOff.button')}
          </Button>
        </SettingsRow>
        <SettingsRow
          label={hosted ? t('hostedDelete.button') : t('delete.button')}
          hint={
            <>
              {hosted ? t('hostedDelete.hint') : t('delete.hint')}
              {server.blocked && (
                <span id={server.noteId} className="block" data-testid="server-needed">
                  {t('status.needsServer')}
                </span>
              )}
            </>
          }
        >
          <Button
            type="button"
            variant="danger"
            onClick={() => setOpen('delete')}
            {...server.props}
          >
            {hosted ? t('hostedDelete.button') : t('delete.button')}
          </Button>
        </SettingsRow>
      </SettingsCard>
      {open === 'turnOff' && <TurnOffSyncDialog onClose={close} />}
      {open === 'delete' &&
        (hosted ? (
          <SyncPasswordDialog
            needsServer
            title={t('hostedDelete.title')}
            description={t('hostedDelete.description')}
            confirmLabel={t('hostedDelete.confirm')}
            destructive
            onSubmit={async (password) => {
              await deleteHostedAccount.mutateAsync(password);
              toast(t('hostedDelete.success'));
            }}
            onClose={close}
          />
        ) : (
          <SyncPasswordDialog
            needsServer
            title={t('delete.title')}
            description={`${t('delete.description')} ${deleteAfterwards}`}
            confirmLabel={t('delete.confirm')}
            destructive
            onSubmit={async (password) => {
              await deleteSyncedData.mutateAsync(password);
              toast(t('delete.success'));
            }}
            onClose={close}
          />
        ))}
    </>
  );
}
