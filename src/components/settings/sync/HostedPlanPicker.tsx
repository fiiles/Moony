import { useTranslation } from 'react-i18next';
import type { SyncBillingInterval, SyncHostedAccess, SyncHostedPlan } from '@shared/schema';
import { useFormat } from '@/lib/use-format';
import { ChoiceCard } from '@/components/ui/choice-card';
import { RadioGroup } from '@/components/ui/radio-group';
import { Segmented } from '@/components/ui/segmented';
import { formatBytes } from '@/utils/format-bytes';
import { planLabel } from '@/utils/hosted-access';
import {
  formatMinorAmount,
  planAmount,
  planFits,
  sortedPlans,
  trialDaysShown,
} from '@/utils/hosted-plans';

interface HostedPlanPickerProps {
  /** Prefix of the element ids; unique on the page. */
  id: string;
  plans: readonly SyncHostedPlan[];
  interval: SyncBillingInterval;
  onInterval: (interval: SyncBillingInterval) => void;
  planId: string | null;
  onPlan: (planId: string) => void;
  /** What the data take now (bytes), or `null` when unknown. */
  usedBytes: number | null;
  /** The account the free period is promised for (design §2.4); `null` no account, `undefined` unknown. */
  trialFor: SyncHostedAccess | null | undefined;
}

/**
 * The plan choice of Moony cloud (design §5): monthly or yearly, one card per plan with its size and
 * price from the server, a plan the data do not fit disabled, what the data take now, the free
 * period where it may be promised, and that payment happens on the payment page. Desktop only.
 */
export function HostedPlanPicker({
  id,
  plans,
  interval,
  onInterval,
  planId,
  onPlan,
  usedBytes,
  trialFor,
}: HostedPlanPickerProps) {
  const { t } = useTranslation('deviceSync');
  const fmt = useFormat();
  const sorted = sortedPlans(plans);
  const chosen = sorted.find((plan) => plan.planId === planId) ?? null;
  const trial = chosen ? trialDaysShown(chosen, trialFor) : null;
  return (
    <div className="grid gap-3">
      <Segmented
        value={interval}
        onValueChange={onInterval}
        aria-label={t('cloudPlan.interval')}
        options={[
          { value: 'monthly', label: t('cloudPlan.monthly') },
          { value: 'yearly', label: t('cloudPlan.yearly') },
        ]}
      />
      <RadioGroup
        value={planId ?? ''}
        onValueChange={onPlan}
        aria-label={t('cloudPlan.title')}
        className="gap-2.5"
      >
        {sorted.map((plan) => {
          const label = planLabel(plan);
          const fits = planFits(plan, usedBytes);
          const price = t(interval === 'yearly' ? 'access.price.yearly' : 'access.price.monthly', {
            price: formatMinorAmount(planAmount(plan, interval), plan.currency, fmt.locale),
          });
          return (
            <ChoiceCard
              key={plan.planId}
              value={plan.planId}
              id={`${id}-${plan.planId}`}
              selected={plan.planId === planId}
              disabled={!fits}
              title={label === null ? plan.planId : 'key' in label ? t(label.key) : label.text}
              description={[
                formatBytes(plan.bytes, fmt.locale),
                price,
                fits ? null : t('cloudPlan.tooSmall'),
              ]
                .filter((part): part is string => part !== null)
                .join(' · ')}
            />
          );
        })}
      </RadioGroup>
      <div className="grid gap-1">
        {usedBytes !== null && (
          <p className="m-0 text-micro font-500 text-ink-3">
            {t('cloudPlan.usage', { size: formatBytes(usedBytes, fmt.locale) })}
          </p>
        )}
        {trial !== null && (
          <p className="m-0 text-micro font-500 text-ink-2">
            {t('cloudPlan.trial', { count: trial })}
          </p>
        )}
        <p className="m-0 text-micro font-500 text-ink-3">{t('cloudPlan.payNote')}</p>
        <p className="m-0 text-micro font-500 text-ink-3">{t('cloudPlan.devicesFree')}</p>
      </div>
    </div>
  );
}
