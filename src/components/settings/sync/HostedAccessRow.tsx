import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SyncStatus } from '@shared/schema';
import { useAccessText } from '@/hooks/use-access-text';
import { useHostedAccess, useHostedOffered } from '@/hooks/use-hosted-access';
import { usePaymentsOffered, usePortal } from '@/hooks/use-hosted-plans';
import { SettingsRow } from '@/components/settings/SettingsCard';
import { BuyPlanDialog } from '@/components/settings/sync/BuyPlanDialog';
import { ChangePlanDialog } from '@/components/settings/sync/ChangePlanDialog';
import { RedeemVoucherDialog } from '@/components/settings/sync/RedeemVoucherDialog';
import { Button } from '@/components/ui/button';
import {
  accessNotice,
  accessRowActionsBesideNotice,
  mayOpenBuyDialog,
  mayOpenChangeDialog,
  type AccessAction,
} from '@/utils/hosted-access';
import { accessPricePart } from '@/utils/hosted-plans';

type Open = 'redeem' | 'subscribe' | 'change' | null;

/**
 * Settings → Synchronizace of a Moony cloud profile (design §5): one row, "Moony cloud · plan ·
 * size" and what holds (given until, no end, ended with the deletion date, no access yet), the
 * price of a trial or an active paid plan, and the actions of `accessRowActionsBesideNotice`:
 * change plan and manage the subscription on a paid plan that runs, "Uplatnit poukaz…" while
 * vouchers are offered, "Předplatit…" where buying is possible and no notice offers it. What the
 * notice above already offers is not repeated here. Nothing that buys, manages or changes a plan
 * shows while the plans are still being asked for. Nothing until the server answered. Rendered
 * only for a Moony cloud profile (`!status.ownServer`).
 */
export function HostedAccessRow({ status }: { status: SyncStatus }) {
  const { t } = useTranslation('deviceSync');
  const { data: access } = useHostedAccess(true);
  const vouchers = useHostedOffered();
  const { payments, plans, loading } = usePaymentsOffered(vouchers);
  const portal = usePortal();
  const text = useAccessText();
  const [open, setOpen] = useState<Open>(null);
  if (!access) return null;
  const plan = text.plan(access);
  // The notice above states the dates: the row keeps the plan and the state (each fact once)
  const notice = accessNotice(status, access, Math.floor(Date.now() / 1000));
  const actions = accessRowActionsBesideNotice(access, notice, {
    vouchers,
    payments: payments && !loading,
  });
  const close = () => setOpen(null);
  const run = (action: AccessAction) => {
    if (action === 'redeem') setOpen('redeem');
    else if (action === 'subscribe') {
      if (mayOpenBuyDialog(access)) setOpen('subscribe');
    } else if (action === 'changePlan') {
      if (mayOpenChangeDialog(access)) setOpen('change');
    } else if (action === 'manage') void portal.open('manage');
  };
  const label: Partial<Record<AccessAction, string>> = {
    changePlan: t('access.changePlan'),
    manage: t('access.manage'),
    redeem: t('access.redeem'),
    subscribe: t('access.subscribe'),
  };
  return (
    <>
      <SettingsRow
        label={plan ? `${t('setup.server.cloud')} · ${plan}` : t('setup.server.cloud')}
        hint={text.line(access, { notice, price: accessPricePart(access, plans) }) || undefined}
      >
        {actions.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2">
            {actions.map((action) => (
              <Button
                key={action}
                type="button"
                variant="outline"
                onClick={() => run(action)}
                loading={action === 'manage' && portal.pending}
              >
                {label[action]}
              </Button>
            ))}
          </div>
        )}
      </SettingsRow>
      {open === 'redeem' && <RedeemVoucherDialog onClose={close} />}
      {open === 'subscribe' && (
        <BuyPlanDialog kind="subscribe" access={access} status={status} onClose={close} />
      )}
      {open === 'change' && <ChangePlanDialog access={access} status={status} onClose={close} />}
    </>
  );
}
