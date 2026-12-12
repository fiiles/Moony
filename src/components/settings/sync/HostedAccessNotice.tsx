import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Info } from 'lucide-react';
import type { SyncStatus } from '@shared/schema';
import { useAccessText } from '@/hooks/use-access-text';
import { useHostedAccess, useHostedOffered } from '@/hooks/use-hosted-access';
import { usePaymentsOffered, usePortal } from '@/hooks/use-hosted-plans';
import { BuyPlanDialog } from '@/components/settings/sync/BuyPlanDialog';
import { RedeemVoucherDialog } from '@/components/settings/sync/RedeemVoucherDialog';
import { TurnOffSyncDialog } from '@/components/settings/sync/TurnOffSyncDialog';
import { Alert, AlertActions, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { accessNotice, accessNoticeActions, mayOpenBuyDialog } from '@/utils/hosted-access';

type Open = 'redeem' | 'turnOff' | 'subscribe' | 'renew' | null;

/**
 * The notice of a Moony cloud profile on the desktop (design §1 B, §5): access ends soon (quiet),
 * it ended (red; the server copy stays readable until the deletion date), a payment failed (quiet,
 * with the subscription page to fix it), or a cancelled plan runs out (quiet, with the way to
 * resume it). The actions are `accessNoticeActions`: redeem a voucher (while offered), subscribe or
 * renew (a dialog, only where buying is possible), manage or resume (the subscription page), turn
 * sync off (moving to an own server is: turn off, then set up with that server's code). Nothing
 * that buys or manages shows while the plans are still being asked for. A deleted server copy is
 * the problem alert's (`vaultGone`). The wording is `useAccessText().notice`. The dialogs live
 * here, outside the box, so a notice that clears does not take an open dialog with it.
 */
export function HostedAccessNotice({ status }: { status: SyncStatus }) {
  const { t } = useTranslation('deviceSync');
  const offered = useHostedOffered();
  const { payments, loading } = usePaymentsOffered(offered);
  const portal = usePortal();
  const { data: access } = useHostedAccess(!status.ownServer);
  const text = useAccessText();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const notice = accessNotice(status, access, Math.floor(Date.now() / 1000));

  const actions = notice
    ? accessNoticeActions(notice, access, { vouchers: offered, payments: payments && !loading })
    : [];
  const buttons = (primaryFirst: boolean) => {
    // "Turn off" is never the solid button (part 1): the primary style goes to the first other action
    const primary = primaryFirst ? actions.findIndex((action) => action !== 'turnOff') : -1;
    return (
      actions.length > 0 && (
        <AlertActions className="flex-wrap">
          {actions.map((action, index) => (
            <Button
              key={action}
              type="button"
              size="sm"
              variant={index === primary ? undefined : 'outline'}
              loading={(action === 'manage' || action === 'resume') && portal.pending}
              onClick={() => {
                if (action === 'manage' || action === 'resume') void portal.open('manage');
                else if (
                  action === 'redeem' ||
                  action === 'turnOff' ||
                  action === 'subscribe' ||
                  action === 'renew'
                ) {
                  if ((action === 'subscribe' || action === 'renew') && !mayOpenBuyDialog(access))
                    return;
                  setOpen(action);
                }
              }}
            >
              {
                {
                  redeem: t('access.redeem'),
                  subscribe: t('access.subscribe'),
                  renew: t('access.renew'),
                  resume: t('access.renew'),
                  manage: t('access.manage'),
                  changePlan: t('access.changePlan'),
                  turnOff: t('turnOff.confirm'),
                }[action]
              }
            </Button>
          ))}
        </AlertActions>
      )
    );
  };

  let box: ReactNode = null;
  if (notice?.kind === 'endsSoon') {
    const { title, body } = text.notice(notice);
    box = (
      <Alert data-testid="access-ends-soon">
        <Info />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{body}</AlertDescription>
        {buttons(false)}
      </Alert>
    );
  } else if (notice?.kind === 'ended') {
    const { title, body } = text.notice(notice);
    box = (
      <Alert variant="destructive" data-testid="access-ended">
        <AlertTriangle />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{body}</AlertDescription>
        {buttons(true)}
      </Alert>
    );
  } else if (notice?.kind === 'pastDue' || notice?.kind === 'canceling') {
    const { title, body } = text.notice(notice);
    box = (
      <Alert data-testid={notice.kind === 'pastDue' ? 'access-past-due' : 'access-canceling'}>
        <Info />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{body}</AlertDescription>
        {buttons(false)}
      </Alert>
    );
  }

  return (
    <>
      {box}
      {open === 'redeem' && <RedeemVoucherDialog onClose={close} />}
      {open === 'turnOff' && <TurnOffSyncDialog onClose={close} />}
      {(open === 'subscribe' || open === 'renew') && access && (
        <BuyPlanDialog kind={open} access={access} status={status} onClose={close} />
      )}
    </>
  );
}
