import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SyncStatus } from '@shared/schema';
import { useAccessText } from '@/hooks/use-access-text';
import { useHostedAccess, useHostedOffered } from '@/hooks/use-hosted-access';
import { SettingsRow } from '@/components/settings/SettingsCard';
import { RedeemVoucherDialog } from '@/components/settings/sync/RedeemVoucherDialog';
import { Button } from '@/components/ui/button';
import { accessNotice, noticeStatesDates } from '@/utils/hosted-access';

/**
 * Settings → Synchronizace of a Moony cloud profile (design §5): one row, "Moony cloud · plan ·
 * size" and what holds (given until, no end, ended with the deletion date, no access yet), and
 * "Uplatnit poukaz…" while vouchers are offered (the voucher command is gated by the same flag).
 * Nothing until the server answered. Rendered only for a Moony cloud profile (`!status.ownServer`).
 */
export function HostedAccessRow({ status }: { status: SyncStatus }) {
  const { t } = useTranslation('deviceSync');
  const { data: access } = useHostedAccess(true);
  const offered = useHostedOffered();
  const text = useAccessText();
  const [redeeming, setRedeeming] = useState(false);
  if (!access) return null;
  const plan = text.plan(access);
  // The notice above states the dates: the row keeps the plan and the state (each fact once)
  const withNotice = noticeStatesDates(accessNotice(status, access, Math.floor(Date.now() / 1000)));
  return (
    <>
      <SettingsRow
        label={plan ? `${t('setup.server.cloud')} · ${plan}` : t('setup.server.cloud')}
        hint={text.line(access, { withNotice }) || undefined}
      >
        {offered && (
          <Button type="button" variant="outline" onClick={() => setRedeeming(true)}>
            {t('access.redeem')}
          </Button>
        )}
      </SettingsRow>
      {redeeming && <RedeemVoucherDialog onClose={() => setRedeeming(false)} />}
    </>
  );
}
