import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Link } from 'wouter';
import type { SyncStatus } from '@shared/schema';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useAttachmentsStatusText } from '@/hooks/use-attachments-status-text';
import { useFormat } from '@/lib/use-format';
import { translateApiError } from '@/lib/translate-api-error';
import { missedLineShown } from '@/utils/device-sync-problem';
import { shownProblem } from '@/utils/sync-attachments';
import { secondsToDate } from '@/utils/sync-status';
import { hostOf } from '@/utils/sync-setup';
import { isRecentlyOutOfReach, serverOutOfReach, syncState } from '@/utils/sync-state';
import { SettingsCard, SettingsRow } from '@/components/settings/SettingsCard';
import { ChangeServerDialog } from '@/components/settings/sync/ChangeServerDialog';
import { HostedAccessNotice } from '@/components/settings/sync/HostedAccessNotice';
import { HostedAccessRow } from '@/components/settings/sync/HostedAccessRow';
import { KitRow } from '@/components/settings/sync/KitRow';
import { NoticeList } from '@/components/settings/sync/NoticeList';
import { SyncProblemAlert } from '@/components/settings/sync/SyncProblemAlert';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Clock, RefreshCw } from 'lucide-react';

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
  // The server out of reach is a problem from the first failed round: the label in red, and under
  // 7 days the line that sync resumes on its own (the alert box comes after 7 days)
  const outOfReach = serverOutOfReach(status);
  const resumesNote = isRecentlyOutOfReach(status, now);
  // The same label the top bar shows, so the surfaces never contradict each other
  const indicator = syncState(status, now);
  const stateText = indicator ? t(indicator.labelKey, { count: indicator.days }) : '';
  const stateLabel = outOfReach ? (
    <span className="font-650 text-loss" data-testid="sync-state-out-of-reach">
      {stateText}
    </span>
  ) : (
    stateText
  );
  // A round that takes too long reads "taking longer than usual": the button then tries again
  const slow = indicator?.kind === 'syncingLong';
  const running = !slow && (syncNow.isPending || status.phase === 'syncing');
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
          <SyncProblemAlert status={status} onRejoin={onRejoin} />
          {!status.ownServer && <HostedAccessNotice status={status} />}
          <NoticeList status={status} />
          {clockAheadUntil && (
            <Alert>
              <Clock />
              <AlertDescription>
                {t('status.clockAhead', { date: date(clockAheadUntil, { dateStyle: 'long' }) })}
              </AlertDescription>
            </Alert>
          )}
          <div>
            <SettingsRow
              label={stateLabel}
              hint={
                <>
                  {`${lastSynced} · ${t('status.pending', { number: status.pendingChanges })}`}
                  {indicator?.kind === 'firstUpload' && (
                    <span className="block">{t('setup.done.body')}</span>
                  )}
                  {resumesNote && <span className="block">{t('status.unreachableNote')}</span>}
                  {/* This device went on without a change that never arrived: said quietly for
                      a month, with nothing to press (a clean copy of the data fills it in) */}
                  {missedLineShown(status.missedChanges, now) && (
                    <span className="block" data-testid="sync-missed-changes">
                      {t('status.note.missed')}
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
                </>
              }
            >
              <Button type="button" onClick={handleSyncNow} loading={running}>
                <RefreshCw />
                {running
                  ? t('indicator.syncing')
                  : slow || outOfReach
                    ? t('pairing.tryAgain')
                    : t('status.syncNow')}
              </Button>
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
