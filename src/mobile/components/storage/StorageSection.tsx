import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Info } from 'lucide-react';
import { StorageMeter } from '@/components/settings/storage/StorageMeter';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useServerFigureText } from '@/hooks/use-server-figure-text';
import { useStorageOverview, useSyncServerUsage } from '@/hooks/use-storage';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { InlineAlert } from '@/mobile/components/InlineAlert';
import { LoadError } from '@/mobile/components/LoadError';
import { RowsSkeleton } from '@/mobile/components/RowsSkeleton';
import { SectionHead } from '@/mobile/components/SectionHead';
import { ProgressBar } from '@/mobile/components/cashflow/ProgressBar';
import { WhatTakesSpaceSheet } from '@/mobile/components/storage/WhatTakesSpaceSheet';
import { formatBytes } from '@/utils/format-bytes';
import { hostOf } from '@/utils/sync-setup';
import {
  SEGMENT_CLASS,
  SEGMENT_LABEL_KEY,
  activeSyncStatus,
  freeKey,
  serverLevel,
  serverNoteKey,
  storageParts,
  storageSegments,
  usagePercent,
} from '@/utils/storage-overview';

/** The card the rows sit in (`.m-card`), rows `line-soft` apart. */
const CARD =
  'mb-3.5 divide-y divide-line-soft rounded-r4 border border-line bg-paper px-3 shadow-e1';

/**
 * Nastavení → Záloha a přenos → Úložiště (`docs/specs/2026-12-10-storage-overview-design.md` §4):
 * the notice, what this phone holds by kind, and with sync on the sync server's part. The only
 * action is the list of what takes space.
 */
export function StorageSection() {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);
  const figureText = useServerFigureText();
  const overviewQuery = useStorageOverview();
  const overview = overviewQuery.data;
  const featureOn = useDeviceSyncFeature();
  const { data: status } = useDeviceSyncStatus();
  const syncStatus = activeSyncStatus(featureOn, status);
  const { data: usage } = useSyncServerUsage(syncStatus);
  const [whatOpen, setWhatOpen] = useState(false);

  if (!overview) {
    return (
      <>
        <SectionHead title={t('storage.title')} />
        {overviewQuery.isError ? (
          <LoadError
            message={t('storage.loadError')}
            onRetry={() => void overviewQuery.refetch()}
          />
        ) : (
          <RowsSkeleton count={3} />
        )}
      </>
    );
  }

  const level = syncStatus ? serverLevel(usage, syncStatus.attachments) : 'ok';
  const waitingSize = syncStatus ? size(syncStatus.attachments.waitingUploadBytes) : '';
  const limit = usage?.limitBytes ?? null;
  const noteKey = usage ? serverNoteKey(usage) : null;

  return (
    <>
      {syncStatus && level === 'full' && (
        <InlineAlert
          icon={AlertTriangle}
          title={t('storage.full.title')}
          action={{ label: t('storage.whatTakesSpace'), onClick: () => setWhatOpen(true) }}
        >
          {`${t('storage.full.body', { count: syncStatus.attachments.waitingUpload, size: waitingSize })} ${t(freeKey(syncStatus.ownServer), { size: waitingSize })} ${t('storage.full.whenBack')}`}
        </InlineAlert>
      )}
      {level === 'near' && usage && limit !== null && (
        <InlineAlert
          icon={Info}
          muted
          title={t('storage.near.title', {
            percent: fmt.percent(usagePercent(usage.usedBytes, limit) / 100, 0),
          })}
        >
          {t('storage.near.body', { left: size(Math.max(0, limit - usage.usedBytes)) })}
        </InlineAlert>
      )}

      <SectionHead title={t('storage.title')} />
      <div className={CARD} data-testid="phone-storage">
        <div className="px-1 pb-3 pt-3.5">
          <b className="num text-m-title-lg text-ink">{size(overview.totalBytes)}</b>
          <span className="ml-1.5 text-m-lead text-ink-3">{t('storage.onThisPhone')}</span>
          <StorageMeter
            className="mt-2.5 h-2 rounded-[4px]"
            segments={storageSegments(overview)}
            label={t('storage.meterLabel')}
          />
        </div>
        {storageParts(overview).map((part) => (
          <div key={part.key} className="flex min-h-11 items-center gap-3 px-1 py-2.5">
            <i
              aria-hidden
              className={cn('size-2 shrink-0 rounded-[2px]', SEGMENT_CLASS[part.key])}
            />
            <span className="min-w-0 flex-1 break-words text-m-row text-ink">
              {t(SEGMENT_LABEL_KEY[part.key])}
            </span>
            <span className="num shrink-0 text-m-body text-ink">{size(part.bytes)}</span>
          </div>
        ))}
      </div>

      {syncStatus && usage && (
        <>
          <SectionHead
            title={t('storage.server.title', {
              host: syncStatus.serverAddress ? hostOf(syncStatus.serverAddress) : '',
            })}
          />
          <div className={CARD}>
            <div className="px-1 py-3">
              <p
                className={cn(
                  'm-0 mb-2 num text-m-sub',
                  level === 'full' ? 'font-semibold text-loss' : 'text-ink-3'
                )}
              >
                {figureText(usage, level)}
              </p>
              {limit !== null && (
                <ProgressBar
                  value={usage.usedBytes / limit}
                  tone={level === 'full' ? 'over' : 'limit'}
                />
              )}
              {noteKey && <p className="m-0 mt-2 text-m-caption text-ink-4">{t(noteKey)}</p>}
            </div>
          </div>
        </>
      )}
      <WhatTakesSpaceSheet open={whatOpen} onOpenChange={setWhatOpen} />
    </>
  );
}
