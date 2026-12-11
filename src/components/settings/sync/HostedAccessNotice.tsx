import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Info } from 'lucide-react';
import type { SyncStatus } from '@shared/schema';
import { useAccessText } from '@/hooks/use-access-text';
import { useHostedAccess, useHostedOffered } from '@/hooks/use-hosted-access';
import { ChangeServerDialog } from '@/components/settings/sync/ChangeServerDialog';
import { RedeemVoucherDialog } from '@/components/settings/sync/RedeemVoucherDialog';
import { TurnOffSyncDialog } from '@/components/settings/sync/TurnOffSyncDialog';
import { Alert, AlertActions, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { accessNotice } from '@/utils/hosted-access';

type Open = 'redeem' | 'changeServer' | 'turnOff' | null;

/**
 * The notice of a Moony cloud profile on the desktop (design §1 B): access ends soon (quiet), or
 * it ended (red; the server copy stays readable until the deletion date) with what part 1 can do:
 * redeem a voucher (while offered), move to an own server (today's change of address), turn sync
 * off. A deleted server copy is the problem alert's (`vaultGone`). The wording is
 * `useAccessText().notice`. The dialogs live here, outside the box, so a notice that clears does
 * not take an open dialog with it.
 */
export function HostedAccessNotice({ status }: { status: SyncStatus }) {
  const { t } = useTranslation('deviceSync');
  const offered = useHostedOffered();
  const { data: access } = useHostedAccess(!status.ownServer);
  const text = useAccessText();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const notice = accessNotice(status, access, Math.floor(Date.now() / 1000));

  let box: ReactNode = null;
  if (notice?.kind === 'endsSoon') {
    const { title, body } = text.notice(notice);
    box = (
      <Alert data-testid="access-ends-soon">
        <Info />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{body}</AlertDescription>
        {offered && (
          <AlertActions>
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen('redeem')}>
              {t('access.redeem')}
            </Button>
          </AlertActions>
        )}
      </Alert>
    );
  } else if (notice?.kind === 'ended') {
    const { title, body } = text.notice(notice);
    box = (
      <Alert variant="destructive" data-testid="access-ended">
        <AlertTriangle />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{body}</AlertDescription>
        <AlertActions className="flex-wrap">
          {offered && (
            <Button type="button" size="sm" onClick={() => setOpen('redeem')}>
              {t('access.redeem')}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen('changeServer')}>
            {t('access.ended.toOwnServer')}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen('turnOff')}>
            {t('turnOff.confirm')}
          </Button>
        </AlertActions>
      </Alert>
    );
  }

  return (
    <>
      {box}
      {open === 'redeem' && <RedeemVoucherDialog onClose={close} />}
      {open === 'changeServer' && <ChangeServerDialog onClose={close} />}
      {open === 'turnOff' && <TurnOffSyncDialog onClose={close} />}
    </>
  );
}
