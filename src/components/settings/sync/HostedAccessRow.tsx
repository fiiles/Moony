import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccessText } from '@/hooks/use-access-text';
import { useHostedAccess, useHostedOffered } from '@/hooks/use-hosted-access';
import { SettingsRow } from '@/components/settings/SettingsCard';
import { RedeemVoucherDialog } from '@/components/settings/sync/RedeemVoucherDialog';
import { Button } from '@/components/ui/button';

/**
 * Settings → Synchronizace of a Moony cloud profile (design §5): one row, "Moony cloud · plan ·
 * size" and what holds (given until, no end, ended with the deletion date, no access yet), and
 * "Uplatnit poukaz…" while vouchers are offered (the voucher command is gated by the same flag).
 * Nothing until the server answered. Rendered only for a Moony cloud profile (`!status.ownServer`).
 */
export function HostedAccessRow() {
  const { t } = useTranslation('deviceSync');
  const { data: access } = useHostedAccess(true);
  const offered = useHostedOffered();
  const text = useAccessText();
  const [redeeming, setRedeeming] = useState(false);
  if (!access) return null;
  const plan = text.plan(access);
  return (
    <>
      <SettingsRow
        label={plan ? `${t('setup.server.cloud')} · ${plan}` : t('setup.server.cloud')}
        hint={text.line(access)}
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
