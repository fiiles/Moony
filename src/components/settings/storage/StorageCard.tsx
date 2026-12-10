import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import type { StorageKindTotal } from '@shared/schema';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { StorageAlert } from '@/components/settings/storage/StorageAlert';
import { StorageMeter } from '@/components/settings/storage/StorageMeter';
import { StorageServerBlock } from '@/components/settings/storage/StorageServerBlock';
import { StoredBackupsDialog } from '@/components/settings/storage/StoredBackupsDialog';
import { WhatTakesSpaceDialog } from '@/components/settings/storage/WhatTakesSpaceDialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useStorageOverview, useSyncServerUsage } from '@/hooks/use-storage';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { formatBytes } from '@/utils/format-bytes';
import {
  SEGMENT_CLASS,
  serverLevel,
  storageNoticeKey,
  storageSegments,
  type StorageSegmentKey,
  type TakerFilter,
} from '@/utils/storage-overview';

/** One row of the card: a swatch, the part and what it holds, its size; a button when it opens a list. */
function StorageRow({
  part,
  title,
  sub,
  size,
  onOpen,
}: {
  part: StorageSegmentKey;
  title: string;
  sub: string;
  size: string;
  onOpen?: () => void;
}) {
  const content = (
    <>
      <i aria-hidden className={cn('block size-2 rounded-[2px]', SEGMENT_CLASS[part])} />
      <span className="min-w-0">
        <b className="block text-table font-600 text-ink">{title}</b>
        <small className="mt-0.5 block text-micro font-500 text-ink-4">{sub}</small>
      </span>
      <span className="num whitespace-nowrap text-table font-600 text-ink">{size}</span>
      {onOpen ? <ChevronRight aria-hidden className="size-3.5 text-ink-4" /> : <span />}
    </>
  );
  const layout =
    'grid grid-cols-[10px_minmax(0,1fr)_auto_14px] items-center gap-3 border-b border-line-soft py-2.5 text-left last:border-b-0';
  return onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        layout,
        '-mx-2 w-[calc(100%+16px)] px-2 transition-colors duration-fast hover:rounded-r2 hover:bg-well focus-visible:rounded-r2 focus-visible:shadow-focus focus-visible:outline-none'
      )}
    >
      {content}
    </button>
  ) : (
    <div className={cn(layout, 'w-full')}>{content}</div>
  );
}

/**
 * Settings → Data a zálohy → "Úložiště" (spec `docs/specs/2026-12-10-storage-overview-design.md`
 * §1–§3): what this profile takes on this computer by kind, and with sync on how much of the sync
 * server's limit is used. Information only: the rows open the read-only "Co zabírá místo" and
 * "Zálohy uložené v Moony".
 */
export function StorageCard({ backupsDisabled = false }: { backupsDisabled?: boolean }) {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);
  const overviewQuery = useStorageOverview();
  const overview = overviewQuery.data;
  const featureOn = useDeviceSyncFeature();
  const { data: status } = useDeviceSyncStatus();
  const noticeKey = storageNoticeKey(featureOn ? status : undefined);
  const syncStatus = noticeKey !== null && noticeKey !== 'off' ? status : undefined;
  const { data: usage } = useSyncServerUsage(syncStatus);
  const [what, setWhat] = useState<TakerFilter | null>(null);
  const [backupsOpen, setBackupsOpen] = useState(false);

  if (!overview) {
    return (
      <SettingsCard
        title={t('storage.title')}
        description={t('storage.description')}
        data-testid="storage-card"
      >
        {overviewQuery.isError ? (
          <div className="grid gap-2">
            <p className="m-0 text-body text-loss" role="alert">
              {t('storage.loadError')}
            </p>
            <div>
              <Button variant="outline" size="sm" onClick={() => void overviewQuery.refetch()}>
                {t('storage.retry')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-3" data-testid="storage-loading">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-2.5 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        )}
      </SettingsCard>
    );
  }

  const level = syncStatus ? serverLevel(usage, syncStatus.attachments) : 'ok';
  const kindSub = (total: StorageKindTotal, photos: boolean) => {
    if (total.items === 0) return t('storage.none');
    return photos
      ? `${t('storage.photos', { count: total.items })} · ${t('storage.groups', { count: total.groups })}`
      : t('storage.documents', { count: total.items });
  };
  const kinds = [
    { part: 'photos', filter: 'photos', total: overview.photos, photos: true },
    {
      part: 'realEstateDocuments',
      filter: 'realEstateDocument',
      total: overview.realEstateDocuments,
      photos: false,
    },
    {
      part: 'insuranceDocuments',
      filter: 'insuranceDocument',
      total: overview.insuranceDocuments,
      photos: false,
    },
  ] as const;
  const backupCount = overview.backups.length;

  return (
    <>
      <SettingsCard
        title={t('storage.title')}
        description={t('storage.description')}
        data-testid="storage-card"
      >
        {syncStatus && (
          <div className="mb-3.5">
            <StorageAlert
              level={level}
              usage={usage}
              attachments={syncStatus.attachments}
              onWhat={() => setWhat('all')}
            />
          </div>
        )}
        <div className="mb-2.5 flex flex-wrap items-baseline gap-x-1.5">
          <span className="num text-stat text-ink">{size(overview.totalBytes)}</span>
          <span className="text-body font-500 text-ink-3">{t('storage.onThisComputer')}</span>
        </div>
        <StorageMeter segments={storageSegments(overview)} label={t('storage.meterLabel')} />
        <div className="mt-3">
          {kinds.map((kind) => (
            <StorageRow
              key={kind.part}
              part={kind.part}
              title={t(`storage.kind.${kind.part}`)}
              sub={kindSub(kind.total, kind.photos)}
              size={size(kind.total.bytes)}
              onOpen={kind.total.items > 0 ? () => setWhat(kind.filter) : undefined}
            />
          ))}
          <StorageRow
            part="database"
            title={t('storage.database')}
            sub={t('storage.databaseHint')}
            size={size(overview.databaseBytes)}
          />
          <StorageRow
            part="backups"
            title={t('storage.backups')}
            sub={
              backupCount > 0
                ? t('storage.backupCount', { count: backupCount })
                : t('storage.backupsNone')
            }
            size={size(overview.backupBytes)}
            onOpen={backupCount > 0 ? () => setBackupsOpen(true) : undefined}
          />
        </div>
        <p className="mb-0 mt-3 text-micro font-500 text-ink-3">{t('storage.outsideNote')}</p>
        {syncStatus && usage && <StorageServerBlock usage={usage} status={syncStatus} />}
      </SettingsCard>
      <WhatTakesSpaceDialog
        filter={what}
        onFilterChange={setWhat}
        onClose={() => setWhat(null)}
        syncOn={!!syncStatus}
      />
      <StoredBackupsDialog
        open={backupsOpen}
        onClose={() => setBackupsOpen(false)}
        backups={overview.backups}
        disabled={backupsDisabled}
      />
    </>
  );
}
