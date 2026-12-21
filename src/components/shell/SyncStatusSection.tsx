import { Link } from 'wouter';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { RefreshCw, Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAccessText } from '@/hooks/use-access-text';
import { useAttachmentsStatusText } from '@/hooks/use-attachments-status-text';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useSyncText } from '@/hooks/use-sync-state';
import { translateApiError } from '@/lib/translate-api-error';
import { hostOf } from '@/utils/sync-setup';
import { useFormat } from '@/lib/use-format';
import { statusPopoverLines, syncAge, type SyncStateView } from '@/utils/sync-state';
import type { SyncStatus } from '@shared/schema';

/**
 * The Synchronizace section of the top-bar "Stav dat" popover: where sync stands in one line and
 * one sentence, what is waiting, the server, and its own action under it (Synchronizovat, Zkusit
 * znovu where a new round may end the wait, or Otevřít nastavení once sync needs the person). Only
 * a state that needs the person reads red and bold. Rendered only while sync is on.
 */
export function SyncStatusSection({
  status,
  indicator,
  now,
  onNavigate,
}: {
  status: SyncStatus;
  indicator: SyncStateView;
  now: number;
  onNavigate: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { syncNow } = useDeviceSyncMutations();
  const attachments = useAttachmentsStatusText(status.attachments);
  const accessText = useAccessText();
  const text = useSyncText();
  const { date } = useFormat();

  const label = t(indicator.labelKey, { count: indicator.days });
  const age = indicator.ageFrom === null ? null : syncAge(indicator.ageFrom, now);
  const stale = indicator.tone === 'stale';
  // A wait a new round may end keeps its button; whatever else is red is answered in Settings
  const tryAgain = indicator.action === 'tryAgain';
  const needsPerson = stale && !tryAgain;
  // A round that takes too long reads "taking longer than usual": the button then tries again
  const running =
    indicator.kind !== 'syncingLong' && (syncNow.isPending || status.phase === 'syncing');
  // One sentence under the label: what the state says in the open (the waiting panel's title;
  // Moony cloud's own wording for a server copy it deleted and for an access that ended)
  const [first] = indicator.open;
  const sentence =
    status.problem === 'vaultGone' && !status.ownServer
      ? accessText.notice({ kind: 'deleted' }).title
      : status.problem === 'lapsed' && indicator.kind === 'accessEnded'
        ? t('access.ended.bodyNoDate')
        : indicator.title && indicator.kind === 'waitingDevice'
          ? text(indicator.title)
          : first
            ? text(first)
            : null;
  const lines = statusPopoverLines(status);

  const handleSyncNow = async () => {
    if (running) return;
    try {
      await syncNow.mutateAsync();
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
    }
  };

  return (
    <section>
      <div className="text-eyebrow uppercase text-ink-4">{t('popover.title')}</div>
      <p
        className={stale ? 'mt-1 text-caption font-650 text-loss' : 'mt-1 text-caption text-ink-3'}
        data-testid="popover-sync-state"
      >
        {age ? `${label} · ${t(`age.${age.key}`, { count: age.count })}` : label}
      </p>
      {sentence && (
        <p className="mt-1 text-caption text-ink-3" data-testid="popover-sync-sentence">
          {sentence}
        </p>
      )}
      {lines.map((line) => (
        <p
          key={line.kind}
          className="mt-1 text-caption text-ink-3"
          data-testid={`popover-line-${line.kind}`}
        >
          {t(line.key, {
            ...line.values,
            ...Object.fromEntries(
              line.dates.map((name) => [
                name,
                date(new Date(Number(line.values[name]) * 1000), { dateStyle: 'long' }),
              ])
            ),
          })}
        </p>
      ))}
      {/* Documents and photos are data like any other: a line only when there is something to say */}
      {attachments.waiting && <p className="mt-1 text-caption text-ink-3">{attachments.waiting}</p>}
      {attachments.failedUpload && (
        <p className="mt-1 text-caption text-ink-3">{attachments.failedUpload}</p>
      )}
      {attachments.problem && (
        <p className="mt-1 text-caption font-650 text-loss">{attachments.problem}</p>
      )}

      <div className="mt-1 divide-y divide-line-soft text-table">
        <div className="flex items-center justify-between gap-4 py-2">
          <span className="text-ink-3">{t('popover.pending')}</span>
          <span className="font-600 text-ink">{status.pendingChanges}</span>
        </div>
        {status.serverAddress && (
          <div className="flex items-center justify-between gap-4 py-2">
            <span className="text-ink-3">{t('popover.server')}</span>
            <span className="font-600 text-ink">
              {hostOf(status.serverAddress)}
              {status.serverInsecure && ` · ${t('server.insecure')}`}
            </span>
          </div>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-4">
        {needsPerson ? (
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/sync" onClick={onNavigate}>
              <Settings />
              {t('popover.openSettings')}
            </Link>
          </Button>
        ) : (
          <>
            <Button variant="outline" size="sm" onClick={handleSyncNow} loading={running}>
              <RefreshCw />
              {running
                ? t('indicator.syncing')
                : tryAgain
                  ? t('pairing.tryAgain')
                  : t('status.syncNow')}
            </Button>
            <Link
              href="/settings/sync"
              onClick={onNavigate}
              className="rounded-r1 text-caption font-650 text-ink-2 underline-offset-[3px] hover:text-ink hover:underline focus-visible:outline-none focus-visible:shadow-focus"
            >
              {t('popover.settings')} →
            </Link>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * The Synchronizace section of the popover while sync is off but this device was removed (or left):
 * the one line that says so, until "Rozumím" in Settings, with the way to Settings.
 */
export function SyncRemovedSection({
  status,
  onNavigate,
}: {
  status: SyncStatus;
  onNavigate: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const lines = statusPopoverLines(status);
  if (lines.length === 0) return null;
  return (
    <section>
      <div className="text-eyebrow uppercase text-ink-4">{t('popover.title')}</div>
      {lines.map((line) => (
        <p
          key={line.kind}
          className="mt-1 text-caption text-ink-3"
          data-testid={`popover-line-${line.kind}`}
        >
          {t(line.key, line.values)}
        </p>
      ))}
      <div className="mt-2.5">
        <Button asChild variant="outline" size="sm">
          <Link href="/settings/sync" onClick={onNavigate}>
            <Settings />
            {t('popover.openSettings')}
          </Link>
        </Button>
      </div>
    </section>
  );
}
