import { useTranslation } from 'react-i18next';
import type { SyncServerUsage, SyncStatus } from '@shared/schema';
import { Progress } from '@/components/ui/progress';
import { StorageServerActions } from '@/components/settings/storage/StorageSeams';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { formatBytes } from '@/utils/format-bytes';
import { hostOf } from '@/utils/sync-setup';
import { serverFigure, serverLevel, serverNoteKey, usagePercent } from '@/utils/storage-overview';

/**
 * The sync server's part of the card (spec §1, §2): the server's name, what counts against its
 * limit and the percentage, a bar, and what the limit counts. Shown only when the server reports
 * its usage.
 */
export function StorageServerBlock({
  usage,
  status,
}: {
  usage: SyncServerUsage;
  status: SyncStatus;
}) {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);
  const level = serverLevel(usage, status.attachments);
  const figure = serverFigure(usage, level);
  const note = serverNoteKey(usage);
  const limit = usage.limitBytes;
  return (
    <div className="mt-4 border-t border-line-soft pt-4" data-testid="storage-server">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
        <b className="text-body font-650 text-ink">
          {t('storage.server.title', {
            host: status.serverAddress ? hostOf(status.serverAddress) : '',
          })}
        </b>
        <span
          className={cn('num text-table font-600', level === 'full' ? 'text-loss' : 'text-ink-2')}
        >
          {t(figure.key, {
            used: size(usage.usedBytes),
            limit: limit === null ? '' : size(limit),
            percent: figure.percent === null ? '' : fmt.percent(figure.percent / 100, 0),
          })}
        </span>
      </div>
      {limit !== null && (
        <Progress
          value={usagePercent(usage.usedBytes, limit)}
          over={level === 'full'}
          aria-label={t('storage.server.meterLabel')}
        />
      )}
      {note && <p className="mb-0 mt-2 text-micro font-500 text-ink-3">{t(note)}</p>}
      <StorageServerActions usage={usage} />
    </div>
  );
}
