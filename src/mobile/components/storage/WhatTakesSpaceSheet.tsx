import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { EntityRow, EntityRows } from '@/mobile/components/EntityRow';
import { LoadError } from '@/mobile/components/LoadError';
import { RowsSkeleton } from '@/mobile/components/RowsSkeleton';
import { Sheet } from '@/mobile/components/Sheet';
import { leaveAfterSheet } from '@/mobile/hooks/use-leave-after-sheet';
import { phoneTakerPath } from '@/mobile/lib/storage-paths';
import { useSpaceTakers } from '@/hooks/use-storage';
import { useTakerText } from '@/hooks/use-taker-text';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';

/**
 * "Co zabírá místo" on the phone (`docs/specs/2026-12-10-storage-overview-design.md` §4): what this
 * phone holds, largest first; a row opens the property or the policy, where it is deleted as
 * usual. Read-only.
 */
export function WhatTakesSpaceSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const [, setLocation] = useLocation();
  const text = useTakerText();
  const query = useSpaceTakers(open);
  const takers = query.data;

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('storage.whatTakesSpace')}
      description={t('storage.what.description')}
      full
    >
      {query.isError ? (
        <LoadError message={t('storage.loadError')} onRetry={() => void query.refetch()} />
      ) : !takers ? (
        <RowsSkeleton count={4} />
      ) : takers.length === 0 ? (
        <p className="m-0 px-1 py-8 text-center text-m-sub text-ink-3">{t('storage.what.empty')}</p>
      ) : (
        <EntityRows>
          {takers.map((taker) => (
            <EntityRow
              key={`${taker.kind}:${taker.id}`}
              wrap
              title={text.name(taker)}
              sub={text.place(taker)}
              value={formatBytes(taker.bytes, fmt.locale)}
              valueSub={text.date(taker)}
              onClick={() =>
                leaveAfterSheet(
                  () => onOpenChange(false),
                  () => setLocation(phoneTakerPath(taker))
                )
              }
            />
          ))}
        </EntityRows>
      )}
    </Sheet>
  );
}
