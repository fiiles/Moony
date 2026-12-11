import { useTranslation } from 'react-i18next';
import { AlertTriangle, Info } from 'lucide-react';
import type { SyncAttachments, SyncServerUsage } from '@shared/schema';
import { Alert, AlertActions, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { StorageFullActions } from '@/components/settings/storage/StorageSeams';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';
import { freeKey, usagePercent, type ServerLevel } from '@/utils/storage-overview';

/**
 * The card's notice (spec §3): from 80 % a quiet one; when documents and photos wait for room a
 * red one that says how many wait, that everything else syncs, how much to free and when the
 * server's space comes back. Nothing in the `ok` state.
 */
export function StorageAlert({
  level,
  usage,
  ownServer,
  attachments,
  onWhat,
}: {
  level: ServerLevel;
  usage: SyncServerUsage | null | undefined;
  ownServer: boolean;
  attachments: SyncAttachments;
  onWhat: () => void;
}) {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);

  if (level === 'near' && usage && usage.limitBytes !== null) {
    const percent = fmt.percent(usagePercent(usage.usedBytes, usage.limitBytes) / 100, 0);
    return (
      <Alert data-testid="storage-near">
        <Info />
        <AlertTitle>{t('storage.near.title', { percent })}</AlertTitle>
        <AlertDescription>
          {t('storage.near.body', { left: size(Math.max(0, usage.limitBytes - usage.usedBytes)) })}
        </AlertDescription>
      </Alert>
    );
  }
  if (level !== 'full') return null;
  const waitingSize = size(attachments.waitingUploadBytes);
  return (
    <Alert variant="destructive" data-testid="storage-full">
      <AlertTriangle />
      <AlertTitle>{t('storage.full.title')}</AlertTitle>
      <AlertDescription>
        <p className="m-0">
          {t('storage.full.body', { count: attachments.waitingUpload, size: waitingSize })}{' '}
          {t(freeKey(ownServer), { size: waitingSize })}
        </p>
        <p className="m-0 mt-1">{t('storage.full.whenBack')}</p>
      </AlertDescription>
      <AlertActions>
        <StorageFullActions usage={usage} />
        <Button variant="outline" size="sm" onClick={onWhat}>
          {t('storage.whatTakesSpace')}
        </Button>
      </AlertActions>
    </Alert>
  );
}
