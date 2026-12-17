import { useTranslation } from 'react-i18next';
import type { SyncHostedAccess, SyncStatus } from '@shared/schema';
import { usePaymentsOffered, usePortal } from '@/hooks/use-hosted-plans';
import { useSyncServerUsage } from '@/hooks/use-storage';
import { useFormat } from '@/lib/use-format';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatBytes } from '@/utils/format-bytes';
import { planLabel } from '@/utils/hosted-access';
import { formatMinorAmount, planAmount, planFits, sortedPlans } from '@/utils/hosted-plans';

/**
 * "Změnit tarif" (design §5): the plans of the current period with size and price, the current one
 * marked, one the data do not fit marked too small, the rule, then the subscription page's
 * change-plan flow, where the plan is chosen and confirmed.
 */
export function ChangePlanDialog({
  access,
  status,
  onClose,
}: {
  access: SyncHostedAccess;
  status: SyncStatus;
  onClose: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const fmt = useFormat();
  const { plans } = usePaymentsOffered(true);
  const { data: usage } = useSyncServerUsage(status);
  const usedBytes = usage?.usedBytes ?? null;
  const interval = access.interval ?? 'monthly';
  const portal = usePortal();
  const go = async () => {
    if (await portal.open('changePlan')) onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !portal.pending && onClose()}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{t('cloudChange.title')}</DialogTitle>
          <DialogDescription>{t('cloudChange.rule')}</DialogDescription>
        </DialogHeader>
        <ul className="m-0 grid list-none gap-0 p-0">
          {sortedPlans(plans).map((plan) => {
            const label = planLabel(plan);
            const facts = [
              formatBytes(plan.bytes, fmt.locale),
              t(interval === 'yearly' ? 'access.price.yearly' : 'access.price.monthly', {
                price: formatMinorAmount(planAmount(plan, interval), plan.currency, fmt.locale),
              }),
              plan.planId === access.planId ? t('cloudPlan.current') : null,
              planFits(plan, usedBytes) ? null : t('cloudPlan.tooSmall'),
            ].filter((part): part is string => part !== null);
            return (
              <li
                key={plan.planId}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line-soft py-2.5 last:border-b-0"
              >
                <span className="text-body font-650 text-ink">
                  {label === null ? plan.planId : 'key' in label ? t(label.key) : label.text}
                </span>
                <span className="text-micro font-500 text-ink-3">{facts.join(' · ')}</span>
              </li>
            );
          })}
        </ul>
        {usedBytes !== null && (
          <p className="m-0 text-micro font-500 text-ink-3">
            {t('cloudPlan.usage', { size: formatBytes(usedBytes, fmt.locale) })}
          </p>
        )}
        <p className="m-0 text-micro font-500 text-ink-3">{t('cloudChange.confirmNote')}</p>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={portal.pending}>
            {t('setup.cancel')}
          </Button>
          <Button type="button" onClick={go} loading={portal.pending}>
            {t('cloudChange.continue')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
