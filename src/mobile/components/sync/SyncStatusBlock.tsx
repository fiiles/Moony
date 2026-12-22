import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Link } from 'wouter';
import { AlertTriangle, Download, Info, RefreshCw } from 'lucide-react';
import type { SyncStatus } from '@shared/schema';
import { Button } from '@/components/ui/button';
import { useAccessText } from '@/hooks/use-access-text';
import { useAttachmentsStatusText } from '@/hooks/use-attachments-status-text';
import { useHostedAccess } from '@/hooks/use-hosted-access';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { useSyncStateView, useSyncText } from '@/hooks/use-sync-state';
import { cn } from '@/lib/utils';
import { translateApiError } from '@/lib/translate-api-error';
import { useFormat } from '@/lib/use-format';
import { accessNotice } from '@/utils/hosted-access';
import { sentences } from '@/utils/sentences';
import { missedLineShown } from '@/utils/device-sync-problem';
import { secondsToDate } from '@/utils/sync-status';
import { hostOf } from '@/utils/sync-setup';
import { offerDownloadEverything, onOtherDevices, shownProblem } from '@/utils/sync-attachments';
import { settingsPath } from '@/mobile/shell/routes';
import { hasPanel, offersRound, serverOutOfReach, type SyncStateView } from '@/utils/sync-state';
import { InlineAlert } from '@/mobile/components/InlineAlert';
import { KeyValueRow } from '@/mobile/components/KeyValueRow';
import { SyncDetailsRow } from '@/mobile/components/sync/SyncDetailsRow';
import { SyncNotices } from '@/mobile/components/sync/SyncNotices';

/** The card the status lines sit in (`.m-card`). */
const CARD = 'mb-3.5 rounded-r4 border border-line bg-paper px-3 shadow-e1';

/** The 48 pt button under the card. */
const BUTTON =
  'h-auto min-h-12 whitespace-normal py-2 text-center w-full rounded-[10px] text-m-row';

interface SyncStatusBlockProps {
  status: SyncStatus;
  /** "Opravit toto zařízení": the repair's sheet opens. */
  onRepair: () => void;
  onTurnOff: () => void;
  /** "Připojit znovu" (the rejoin and waiting cards): the password question opens. */
  onRejoin: () => void;
  /** "Odebrat {name}" (the waiting card): the ordinary removal sheet opens for that device. */
  onRemove: (id: string, name: string) => void;
}

/**
 * Settings → Sync, sync on: the state sync is in. A state that needs the person has its panel on
 * top (one or two sentences, the one action that answers it, "Podrobnosti" under it); otherwise the
 * status row says in a sentence what Moony waits for, with "Sync now" where a round can help. Then
 * when it last finished and what waits to be sent. A lapsed subscription is renewed elsewhere: the
 * phone never opens a checkout (spec §16a), so on a self-hosted server the panel points at the
 * operator. A Moony cloud profile also shows its access (plan, size, end) and the access notices,
 * without anything that buys (design §5).
 */
export function SyncStatusBlock({
  status,
  onRepair,
  onTurnOff,
  onRejoin,
  onRemove,
}: SyncStatusBlockProps) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { t: tm } = useTranslation('mobile');
  const { dateTime, date, locale } = useFormat();
  const syncText = useSyncText();
  const { syncNow, downloadEverything } = useDeviceSyncMutations();
  const attachments = useAttachmentsStatusText(status.attachments);
  const elsewhere = onOtherDevices(status.attachments);
  const needsServerId = useId();

  const run = async () => {
    if (running) return;
    try {
      await syncNow.mutateAsync();
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
    }
  };

  // The phone's button: this shell only runs on a phone (the desktop fetches everything by itself)
  const download = async () => {
    if (downloadEverything.isPending || outOfReach) return;
    try {
      await downloadEverything.mutateAsync();
      toast.success(t('attachments.downloadEverythingStarted'));
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
    }
  };

  const now = Math.floor(Date.now() / 1000);
  const { data: access } = useHostedAccess(!status.ownServer);
  const text = useAccessText();
  const notice = accessNotice(status, access, now);
  const plan = access ? text.plan(access) : '';
  // A fact only: the phone shows no price and offers nothing (ADR 0041). A notice above states its
  // dates: the row keeps the plan and the state
  const accessLine = access ? text.line(access, { notice }) : '';
  // What needs the server waits while it is out of reach
  const outOfReach = serverOutOfReach(status);
  // The same state the top bar shows, in the phone's row wording
  const view = useSyncStateView(status, now);
  // A state that needs the person has its panel on top; the row then keeps the label, in red
  const panel = view !== null && hasPanel(view);
  const stale = view?.tone === 'stale';
  // A round that takes too long, or a wait a new round may end: the button then tries again
  const tryAgain = view?.action === 'tryAgain';
  const running = view?.kind !== 'syncingLong' && (syncNow.isPending || status.phase === 'syncing');
  const stateLabel = view ? t(view.rowKey, { count: view.days }) : '';
  // What Moony is waiting for or doing, in a sentence; a panel says its own
  const sentence = !panel && view ? sentences(locale, view.open.map(syncText)) : '';
  // A note, never a problem: this device's clock stands more than a day ahead (audit M6)
  const clockAheadUntil = secondsToDate(status.clockAheadUntil);
  const lastSynced =
    status.lastSuccessAt === null
      ? t('status.neverSynced')
      : dateTime(status.lastSuccessAt, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <>
      {view && panel && (
        <Panel
          status={status}
          view={view}
          onRepair={onRepair}
          onTurnOff={onTurnOff}
          onRejoin={onRejoin}
          onRemove={onRemove}
          onTryAgain={() => void run()}
          tryingAgain={syncNow.isPending}
        />
      )}
      <SyncNotices status={status} />
      {notice && notice.kind !== 'deleted' && (
        <InlineAlert
          icon={notice.kind === 'ended' ? AlertTriangle : Info}
          title={text.notice(notice).title}
        >
          {text.notice(notice).body}
        </InlineAlert>
      )}
      <div className={CARD}>
        <KeyValueRow
          label={t('phone.status')}
          value={
            stale ? (
              <span className="font-semibold text-loss" data-testid="sync-state-problem">
                {stateLabel}
              </span>
            ) : (
              stateLabel
            )
          }
          sub={sentence || undefined}
          wrap
        />
        <KeyValueRow label={t('phone.lastSynced')} value={lastSynced} wrap />
        <KeyValueRow label={t('phone.pending')} value={status.pendingChanges} wrap />
        {status.serverAddress && (
          <KeyValueRow
            label={t('server.label')}
            value={hostOf(status.serverAddress)}
            sub={status.serverInsecure ? t('server.insecure') : undefined}
            wrap
          />
        )}
        {!status.ownServer && access && (
          <KeyValueRow
            label={t('setup.server.cloud')}
            // No plan and no size: the state is the value, not the label twice
            value={plan || accessLine || t('setup.server.cloud')}
            sub={plan ? accessLine || undefined : undefined}
            wrap
          />
        )}
      </div>
      {!panel && view && <SyncDetailsRow texts={view.details} />}
      {/* This device went on without a change that never arrived: said quietly for a month, with
          nothing to press (a clean copy of the data fills it in) */}
      {missedLineShown(status.missedChanges, now) && (
        <p className="m-0 mb-3 px-1 text-m-sub text-ink-3" data-testid="sync-missed-changes">
          {t('status.note.missed')}
        </p>
      )}
      {/* A note, never a problem: a clock ran ahead, so changes from here carry a later date */}
      {clockAheadUntil && (
        <p className="m-0 mb-3 px-1 text-m-sub text-ink-3" data-testid="sync-clock-ahead">
          {t('status.clockAhead', { date: date(clockAheadUntil, { dateStyle: 'long' }) })}
        </p>
      )}
      {/* Documents and photos are data like any other: lines only when there is something to say */}
      {attachments.waiting && (
        <p className="m-0 mb-3 px-1 text-m-sub text-ink-3">{attachments.waiting}</p>
      )}
      {attachments.failedUpload && (
        <p className="m-0 mb-3 px-1 text-m-sub text-ink-3">{attachments.failedUpload}</p>
      )}
      {attachments.problem && (
        <p className="m-0 mb-3 px-1 text-m-sub font-semibold text-loss">{attachments.problem}</p>
      )}
      {shownProblem(status.attachments) === 'noRoom' && (
        <Link
          href={settingsPath('backup')}
          className="m-0 mb-3 block px-1 text-m-sub text-ink-3 underline underline-offset-2"
        >
          {t('attachments.roomDetails', { place: tm('settings.rows.backup') })}
        </Link>
      )}
      {/* Phones fetch files on demand: what the other devices hold, and the way to fetch it all */}
      {elsewhere > 0 && (
        <p className="m-0 mb-3 px-1 text-m-sub text-ink-3">
          {t('attachments.onOtherDevices', { count: elsewhere })}
        </p>
      )}
      {offerDownloadEverything(status.attachments) && (
        <>
          <Button
            variant="secondary"
            className={cn(BUTTON, 'mb-3')}
            onClick={() => void download()}
            loading={downloadEverything.isPending}
            aria-disabled={outOfReach || undefined}
            aria-describedby={outOfReach ? needsServerId : undefined}
          >
            <Download />
            {t('attachments.downloadEverything')}
          </Button>
          {outOfReach && (
            <p id={needsServerId} className="m-0 mb-3 px-1 text-m-sub text-ink-3">
              {t('status.needsServer')}
            </p>
          )}
        </>
      )}
      {view && offersRound(view) && (
        <Button className={BUTTON} onClick={() => void run()} loading={running}>
          <RefreshCw />
          {running
            ? t('indicator.syncing')
            : tryAgain
              ? t('pairing.tryAgain')
              : t('status.syncNow')}
        </Button>
      )}
    </>
  );
}

/**
 * The panel of a state that needs the person: what happened, the one action that answers it, and
 * "Podrobnosti" under it. An update has no button here: the store updates the app.
 */
function Panel({
  status,
  view,
  onRepair,
  onTurnOff,
  onRejoin,
  onRemove,
  onTryAgain,
  tryingAgain,
}: SyncStatusBlockProps & {
  view: SyncStateView;
  onTryAgain: () => void;
  tryingAgain: boolean;
}) {
  const { t } = useTranslation('deviceSync');
  const { locale } = useFormat();
  const text = useAccessText();
  const syncText = useSyncText();

  let title = view.title ? syncText(view.title) : t(view.labelKey, { count: view.days });
  let body = sentences(locale, view.open.map(syncText));
  // Moony cloud: the account and the server copy are gone
  if (status.problem === 'vaultGone' && !status.ownServer) {
    ({ title, body } = text.notice({ kind: 'deleted' }));
  }

  let actions: Array<{ label: string; onClick: () => void; disabled?: boolean }> = [];
  switch (view.action) {
    case 'repair':
      actions = [{ label: t('repair.button'), onClick: onRepair }];
      break;
    case 'connectAgain':
      actions = [{ label: t('problem.rejoin.button'), onClick: onRejoin }];
      break;
    case 'removeDevice': {
      // The ordinary removal of the unfinished device; a rejoin cannot work while its change waits
      const device = view.remove;
      if (device) {
        actions = [
          {
            label: t('problem.waiting.remove', { name: device.name }),
            onClick: () => onRemove(device.id, device.name),
          },
        ];
      }
      break;
    }
    case 'turnOffOrRetry':
      actions = [
        { label: t('alert.vaultGone.turnOff'), onClick: onTurnOff },
        { label: t('alert.vaultGone.retry'), onClick: onTryAgain, disabled: tryingAgain },
      ];
      break;
    case 'tryAgain':
      actions = [{ label: t('pairing.tryAgain'), onClick: onTryAgain, disabled: tryingAgain }];
      break;
    case 'update':
    case 'syncNow':
    case 'none':
      break;
    default: {
      // A new SyncAction must be placed above: this fails to compile until it is
      const unhandled: never = view.action;
      return unhandled;
    }
  }

  return (
    <>
      <InlineAlert
        icon={AlertTriangle}
        title={title}
        action={actions.length > 0 ? actions : undefined}
      >
        {body}
      </InlineAlert>
      <SyncDetailsRow texts={view.details} />
    </>
  );
}
