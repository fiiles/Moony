import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { useHistoryStatus } from '@/hooks/use-history-status';
import { cn } from '@/lib/utils';

/**
 * One line under a history chart (spec 2026-12-05-history-status-after-join, D4): while history
 * work runs, a turning icon and "Přepočítávám historii…"; while the stock and crypto days are
 * another device's copy never settled here, that past days may differ. Nothing otherwise. The
 * turning icon is the inline progress of the import stages, not a page spinner.
 */
export function HistoryStatusNote({ className }: { className?: string }) {
  const { t } = useTranslation('common');
  const { running, unsettled } = useHistoryStatus();
  if (!running && !unsettled) return null;
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn('mx-0.5 mb-0 mt-2 flex items-center gap-2 text-m-sub text-ink-3', className)}
    >
      {running && (
        <RefreshCw
          aria-hidden
          className="size-3.5 flex-none animate-spin motion-reduce:animate-none"
        />
      )}
      {running ? t('sync.recalculatingHistory') : t('sync.historyUnsettledDetail')}
    </p>
  );
}
