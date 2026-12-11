import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SyncServerUsage, SyncStatus } from '@shared/schema';
import { RedeemVoucherDialog } from '@/components/settings/sync/RedeemVoucherDialog';
import { Button } from '@/components/ui/button';
import { useHostedOffered } from '@/hooks/use-hosted-access';
import { serverLevel, storageActionKey } from '@/utils/storage-overview';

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
 * A named place of the storage card (spec §3): under the sync server's block. Since cloud flows
 * part 1 (design §1 E): on Moony cloud near or at the limit, one line of what can be done (free
 * space, or redeem a voucher for a larger plan) and "Uplatnit poukaz…", while vouchers are offered
 * (`storageActionKey`). Nothing on an own server. Desktop only: the phone offers nothing that buys.
 */
export function StorageServerActions({
  usage,
  status,
}: {
  usage: SyncServerUsage;
  status: SyncStatus;
}) {
  const { t } = useTranslation('settings');
  const { t: tSync } = useTranslation('deviceSync');
  const offered = useHostedOffered();
  const [redeeming, setRedeeming] = useState(false);
  const key = storageActionKey(
    status.ownServer,
    serverLevel(usage, status.attachments),
    offered,
    'desktop'
  );
  if (key === null) return null;
  return (
    <div
      className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
      data-testid="storage-hosted-actions"
    >
      <p className="m-0 text-micro font-500 text-ink-3">{t(key)}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => setRedeeming(true)}>
        {tSync('access.redeem')}
      </Button>
      {redeeming && <RedeemVoucherDialog onClose={() => setRedeeming(false)} />}
    </div>
  );
}
