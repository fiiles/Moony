import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { ChevronRight, FileText, Images } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useSpaceTakers } from '@/hooks/use-storage';
import { useTakerText } from '@/hooks/use-taker-text';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';
import {
  TAKER_CHIP_KEY,
  filterTakers,
  takerChips,
  takerPath,
  type TakerFilter,
} from '@/utils/storage-overview';

/**
 * "Co zabírá místo" (`docs/specs/2026-12-10-storage-overview-design.md` §1): the photo groups and documents this
 * computer holds, largest first, filtered by kind. Read-only (owner): "Otevřít" leads to the
 * property's or the policy's page, where they are deleted as usual. Open while `filter` is set.
 */
export function WhatTakesSpaceDialog({
  filter,
  onFilterChange,
  onClose,
  syncOn,
}: {
  filter: TakerFilter | null;
  onFilterChange: (filter: TakerFilter) => void;
  onClose: () => void;
  syncOn: boolean;
}) {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const [, navigate] = useLocation();
  const text = useTakerText();
  const open = filter !== null;
  const query = useSpaceTakers(open);
  const takers = query.data ?? [];
  const shown = filterTakers(takers, filter ?? 'all');
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-48px)] max-w-[780px] flex-col">
        <DialogHeader>
          <DialogTitle>{t('storage.whatTakesSpace')}</DialogTitle>
          <DialogDescription>{t('storage.what.description')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {takerChips(takers).map((chip) => (
            <Chip
              key={chip.filter}
              active={(filter ?? 'all') === chip.filter}
              onClick={() => onFilterChange(chip.filter)}
            >
              {chip.filter === 'all' ? t('storage.what.all') : t(TAKER_CHIP_KEY[chip.filter])}
              <span className="num font-500 opacity-70">{size(chip.bytes)}</span>
            </Chip>
          ))}
        </div>
        <div
          className="min-h-[180px] flex-1 overflow-y-auto border-t border-line"
          data-testid="space-takers"
        >
          {query.isError ? (
            <div className="grid gap-2 px-1 py-6">
              <p className="m-0 text-body text-loss" role="alert">
                {t('storage.loadError')}
              </p>
              <div>
                <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                  {t('storage.retry')}
                </Button>
              </div>
            </div>
          ) : query.isPending ? (
            <div className="grid gap-3 py-3" data-testid="space-takers-loading">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : shown.length === 0 ? (
            <p className="px-1 py-10 text-center text-table text-ink-3">
              {t('storage.what.empty')}
            </p>
          ) : (
            shown.map((taker) => (
              <div
                key={`${taker.kind}:${taker.id}`}
                className="grid grid-cols-[36px_minmax(0,1fr)_auto_auto_auto] items-center gap-3.5 border-b border-line-soft py-2.5"
              >
                <span className="grid size-9 place-items-center rounded-r2 bg-well-2 text-ink-3">
                  {taker.kind === 'photos' ? (
                    <Images aria-hidden className="size-4" />
                  ) : (
                    <FileText aria-hidden className="size-4" />
                  )}
                </span>
                <span className="min-w-0">
                  <b className="block truncate text-table font-600 text-ink">{text.name(taker)}</b>
                  <small className="mt-0.5 block truncate text-micro font-500 text-ink-4">
                    {text.place(taker)}
                  </small>
                </span>
                <span className="whitespace-nowrap text-micro font-500 text-ink-4">
                  {text.date(taker)}
                </span>
                <span className="num whitespace-nowrap text-table font-600 text-ink">
                  {size(taker.bytes)}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onClose();
                    navigate(takerPath(taker));
                  }}
                >
                  {t('storage.what.open')}
                  <ChevronRight />
                </Button>
              </div>
            ))
          )}
        </div>
        <DialogFooter>
          {syncOn && (
            <span className="mr-auto text-caption text-ink-3">{t('storage.full.whenBack')}</span>
          )}
          <Button variant="ghost" onClick={onClose}>
            {tc('buttons.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
