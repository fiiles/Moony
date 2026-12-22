import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Link } from 'wouter';
import type { SyncStatus } from '@shared/schema';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useAttachmentsStatusText } from '@/hooks/use-attachments-status-text';
import { useSyncStateView, useSyncText } from '@/hooks/use-sync-state';
import { useFormat } from '@/lib/use-format';
import { translateApiError } from '@/lib/translate-api-error';
import { missedLineShown } from '@/utils/device-sync-problem';
import { shownProblem } from '@/utils/sync-attachments';
import { secondsToDate } from '@/utils/sync-status';
import { hostOf } from '@/utils/sync-setup';
import { hasPanel, offersRound } from '@/utils/sync-state';
import { SettingsCard, SettingsRow } from '@/components/settings/SettingsCard';
import { ChangeServerDialog } from '@/components/settings/sync/ChangeServerDialog';
import { HostedAccessNotice } from '@/components/settings/sync/HostedAccessNotice';
import { HostedAccessRow } from '@/components/settings/sync/HostedAccessRow';
import { KitRow } from '@/components/settings/sync/KitRow';
import { NoticeList } from '@/components/settings/sync/NoticeList';
import { SyncDetails } from '@/components/settings/sync/SyncDetails';
import { SyncProblemAlert } from '@/components/settings/sync/SyncProblemAlert';
import { Button } from '@/components/ui/button';
import { RefreshCw } from 'lucide-react';

/** Settings → Sync, sync on: where sync stands, what is waiting, and the two everyday actions. */
export function SyncStatusCard({
  status,
  onRejoin,
}: {
  status: SyncStatus;
  /** The password question of "Připojit znovu" turned sync off: the join choice opens. */
  onRejoin: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { t: tSettings } = useTranslation('settings');
  const { dateTime, date } = useFormat();
  const { syncNow } = useDeviceSyncMutations();
  const [serverOpen, setServerOpen] = useState(false);

  const attachments = useAttachmentsStatusText(status.attachments);

  const handleSyncNow = async () => {
    if (running) return;
    try {
      await syncNow.mutateAsync();
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
    }
  };

  const now = Math.floor(Date.now() / 1000);
  // The same state the top bar shows, so the surfaces never contradict each other
  const view = useSyncStateView(status, now);
  const text = useSyncText();
  // A state that needs the person has its panel above, with the one button that answers it; the
  // row then keeps the label, in red, and offers no sync round of its own
  const panel = view !== null && hasPanel(view);
  const stale = view?.tone === 'stale';
  const stateText = view ? t(view.labelKey, { count: view.days }) : '';
  const stateLabel = stale ? (
    <span className="font-650 text-loss" data-testid="sync-state-problem">
      {stateText}
    </span>
  ) : (
    stateText
  );
  // A round that takes too long, or a wait a new round may end: the button then tries again
  const tryAgain = view?.action === 'tryAgain';
  const running = view?.kind !== 'syncingLong' && (syncNow.isPending || status.phase === 'syncing');
  // A note, never a problem: this device's clock stands more than a day ahead (audit M6)
  const clockAheadUntil = secondsToDate(status.clockAheadUntil);
  const lastSynced =
    status.lastSuccessAt === null
      ? t('status.neverSynced')
      : t('status.lastSynced', {
          date: dateTime(status.lastSuccessAt, { dateStyle: 'medium', timeStyle: 'short' }),
        });

  return (
    <>
      <SettingsCard title={t('title')} description={t('description')}>
        <div className="grid gap-3">
          <SyncProblemAlert status={status} view={view} onRejoin={onRejoin} />
          {!status.ownServer && <HostedAccessNotice status={status} />}
          <NoticeList status={status} />
          <div>
            <SettingsRow
              label={stateLabel}
              hint={
                <>
                  {`${lastSynced} · ${t('status.pending', { number: status.pendingChanges })}`}
                  {/* What Moony is waiting for or doing, in a sentence; a panel says its own */}
                  {!panel &&
                    view?.open.map((line) => (
                      <span
                        key={line.key}
                        className={view.state === 'waiting' ? 'block text-ink-2' : 'block'}
                        data-testid="sync-state-sentence"
                      >
                        {text(line)}
                      </span>
                    ))}
                  {/* This device went on without a change that never arrived: said quietly for
                      a month, with nothing to press (a clean copy of the data fills it in) */}
                  {missedLineShown(status.missedChanges, now) && (
                    <span className="block" data-testid="sync-missed-changes">
                      {t('status.note.missed')}
                    </span>
                  )}
                  {/* A note, never a problem: a clock ran ahead, so changes from here carry a
                      later date (audit M6) */}
                  {clockAheadUntil && (
                    <span className="block" data-testid="sync-clock-ahead">
                      {t('status.clockAhead', {
                        date: date(clockAheadUntil, { dateStyle: 'long' }),
                      })}
                    </span>
                  )}
                  {/* Documents and photos are data like any other: a line only when there is
                      something to say */}
                  {attachments.waiting && <span className="block">{attachments.waiting}</span>}
                  {attachments.failedUpload && (
                    <span className="block">{attachments.failedUpload}</span>
                  )}
                  {attachments.problem && (
                    <span className="block font-650 text-loss" data-testid="attachments-problem">
                      {attachments.problem}
                    </span>
                  )}
                  {shownProblem(status.attachments) === 'noRoom' && (
                    <Link
                      href="/settings/data"
                      className="block text-ink-3 underline underline-offset-2 hover:text-ink"
                      data-testid="attachments-room-details"
                    >
                      {t('attachments.roomDetails', { place: tSettings('sections.data') })}
                    </Link>
                  )}
                  {!panel && view && <SyncDetails texts={view.details} className="mt-1.5" />}
                </>
              }
            >
              {view && offersRound(view) && (
                <Button type="button" onClick={handleSyncNow} loading={running}>
                  <RefreshCw />
                  {running
                    ? t('indicator.syncing')
                    : tryAgain
                      ? t('pairing.tryAgain')
                      : t('status.syncNow')}
                </Button>
              )}
            </SettingsRow>
            {!status.ownServer && <HostedAccessRow status={status} />}
            {status.serverAddress && (
              <SettingsRow
                label={t('server.label')}
                hint={
                  <>
                    <span className="font-mono">{hostOf(status.serverAddress)}</span>
                    {status.serverInsecure && <span> · {t('server.insecure')}</span>}
                  </>
                }
              >
                {status.ownServer && (
                  <Button type="button" variant="outline" onClick={() => setServerOpen(true)}>
                    {t('server.change')}
                  </Button>
                )}
              </SettingsRow>
            )}
            <KitRow status={status} />
          </div>
        </div>
      </SettingsCard>
      {serverOpen && <ChangeServerDialog onClose={() => setServerOpen(false)} />}
    </>
  );
}
