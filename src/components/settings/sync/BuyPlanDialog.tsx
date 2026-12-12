import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SyncBillingInterval, SyncHostedAccess, SyncStatus } from '@shared/schema';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { usePaymentsOffered, usePaymentWait } from '@/hooks/use-hosted-plans';
import { useSyncServerUsage } from '@/hooks/use-storage';
import { translateApiError } from '@/lib/translate-api-error';
import { HostedPlanPicker } from '@/components/settings/sync/HostedPlanPicker';
import { PaymentWaitPanel } from '@/components/settings/sync/PaymentWaitPanel';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { defaultPlanId } from '@/utils/hosted-plans';

/**
 * Buying Moony cloud after setup (design §5): "Předplatit…" for no access or a gift, "Obnovit…"
 * for an ended paid plan. The plan choice, the payment page in the browser, the same wait as setup;
 * when the payment counts the dialog closes and a sync round starts. Closing loses nothing.
 */
export function BuyPlanDialog({
  kind,
  access,
  status,
  onClose,
}: {
  kind: 'subscribe' | 'renew';
  access: SyncHostedAccess;
  status: SyncStatus;
  onClose: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { plans } = usePaymentsOffered(true);
  const { data: usage } = useSyncServerUsage(status);
  const usedBytes = usage?.usedBytes ?? null;
  const [interval, setPlanInterval] = useState<SyncBillingInterval>(access.interval ?? 'monthly');
  const [chosenPlan, setChosenPlan] = useState<string | null>(null);
  const planId = chosenPlan ?? defaultPlanId(plans, usedBytes);
  const [step, setStep] = useState<'plans' | 'pay'>('plans');
  const [error, setError] = useState<string | null>(null);
  const { hostedCheckout, syncNow } = useDeviceSyncMutations();
  const wait = usePaymentWait(step === 'pay');

  const pay = async () => {
    if (planId === null || hostedCheckout.isPending) return;
    setError(null);
    try {
      await hostedCheckout.mutateAsync({ planId, interval });
      setStep('pay');
      wait.restart();
    } catch (failure) {
      setError(translateApiError(failure as Error, tc));
    }
  };

  const done = useRef(false);
  const arrived = useEffectEvent(() => {
    if (done.current) return;
    done.current = true;
    toast.success(t('cloudPay.arrived'));
    // The paused engine tries at once; the next periodic round catches a late write of the access
    syncNow.mutate();
    onClose();
  });
  useEffect(() => {
    if (step === 'pay' && wait.arrived) arrived();
  }, [step, wait.arrived]);

  return (
    <Dialog open onOpenChange={(open) => !open && !hostedCheckout.isPending && onClose()}>
      <DialogContent className="max-w-[560px]">
        <DialogHeader>
          <DialogTitle>
            {t(kind === 'renew' ? 'cloudPlan.renewTitle' : 'cloudPlan.subscribeTitle')}
          </DialogTitle>
          <DialogDescription>{`${t('cloudPlan.title')} ${t('cloudPlan.afterPay')}`}</DialogDescription>
        </DialogHeader>
        {step === 'plans' ? (
          <div className="grid gap-3">
            <HostedPlanPicker
              id="sync-buy-plan"
              plans={plans}
              interval={interval}
              onInterval={setPlanInterval}
              planId={planId}
              onPlan={setChosenPlan}
              usedBytes={usedBytes}
              trialFor={access}
            />
            {error && (
              <p className="m-0 text-micro font-500 text-loss" role="alert">
                {error}
              </p>
            )}
          </div>
        ) : (
          <PaymentWaitPanel timedOut={wait.timedOut} error={error} />
        )}
        <DialogFooter>
          {step === 'plans' ? (
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={onClose}
                disabled={hostedCheckout.isPending}
              >
                {t('setup.cancel')}
              </Button>
              <Button
                type="button"
                onClick={pay}
                loading={hostedCheckout.isPending}
                disabled={planId === null}
              >
                {t('cloudPlan.continue')}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={() => setStep('plans')}>
                {t('cloudPay.backToPlans')}
              </Button>
              {wait.timedOut ? (
                <Button type="button" onClick={wait.restart}>
                  {t('cloudPay.checkAgain')}
                </Button>
              ) : (
                <Button type="button" onClick={pay} loading={hostedCheckout.isPending}>
                  {t('cloudPay.openAgain')}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
