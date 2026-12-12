import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SyncServerUsage, SyncStatus } from '@shared/schema';
import { BuyPlanDialog } from '@/components/settings/sync/BuyPlanDialog';
import { ChangePlanDialog } from '@/components/settings/sync/ChangePlanDialog';
import { RedeemVoucherDialog } from '@/components/settings/sync/RedeemVoucherDialog';
import { Button } from '@/components/ui/button';
import { useHostedAccess, useHostedOffered } from '@/hooks/use-hosted-access';
import { usePaymentsOffered } from '@/hooks/use-hosted-plans';
import { mayOpenBuyDialog, mayOpenChangeDialog } from '@/utils/hosted-access';
import { serverLevel, storageActions, type StorageAction } from '@/utils/storage-overview';

/**
 * A named place of the storage card (spec `docs/specs/2026-12-10-storage-overview-design.md` §3):
 * actions a later piece of work may add next to "Co zabírá místo" in the full notice. Renders
 * nothing; Moony cloud's action sits under the server block (`StorageServerActions`), so near and
 * full share one place.
 */
export function StorageFullActions(props: { usage: SyncServerUsage | null | undefined }): null {
  void props;
  return null;
}

/**
 * A named place of the storage card (spec §3): under the sync server's block. On Moony cloud near
 * or at the limit, one line of what can be done and its actions (`storageActions`, design §5): a
 * larger plan or a subscription (the same dialogs as the sync screen) where payments are offered,
 * else part 1's voucher. Nothing on an own server. Desktop only: the phone offers nothing that buys.
 */
export function StorageServerActions({
  usage,
  status,
}: {
  usage: SyncServerUsage;
  status: SyncStatus;
}) {
  // The hooks mount only for a Moony cloud profile
  if (status.ownServer) return null;
  return <HostedStorageActions usage={usage} status={status} />;
}

function HostedStorageActions({ usage, status }: { usage: SyncServerUsage; status: SyncStatus }) {
  const { t } = useTranslation('settings');
  const { t: tSync } = useTranslation('deviceSync');
  const vouchers = useHostedOffered();
  const { payments, plans, loading } = usePaymentsOffered(vouchers);
  const { data: access } = useHostedAccess(true);
  const [open, setOpen] = useState<StorageAction | null>(null);
  const result = storageActions({
    ownServer: false,
    level: serverLevel(usage, status.attachments),
    offers: { vouchers, payments: payments && !loading },
    shell: 'desktop',
    access,
    plans,
  });
  const close = () => setOpen(null);
  const label: Record<StorageAction, string> = {
    redeem: tSync('access.redeem'),
    subscribe: tSync('access.subscribe'),
    changePlan: tSync('access.changePlan'),
  };
  // The dialogs stay mounted while open even if the card's own line goes (a payment changes the
  // access and the usage under it): the gate is on opening (`mayOpenBuyDialog`), not on rendering
  return (
    <>
      {result !== null && (
        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
          data-testid="storage-hosted-actions"
        >
          <p className="m-0 text-micro font-500 text-ink-3">{t(result.key)}</p>
          {result.actions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {result.actions.map((action) => (
                <Button
                  key={action}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (action === 'subscribe' && !mayOpenBuyDialog(access)) return;
                    if (action === 'changePlan' && !mayOpenChangeDialog(access)) return;
                    setOpen(action);
                  }}
                >
                  {label[action]}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {open === 'redeem' && <RedeemVoucherDialog onClose={close} />}
      {open === 'subscribe' && access && (
        <BuyPlanDialog kind="subscribe" access={access} status={status} onClose={close} />
      )}
      {open === 'changePlan' && access && (
        <ChangePlanDialog access={access} status={status} onClose={close} />
      )}
    </>
  );
}
