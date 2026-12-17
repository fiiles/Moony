import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SyncBillingInterval, SyncHostedAccess, SyncStatus } from '@shared/schema';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { usePaymentsOffered, usePaymentWait, useReadAccessOnce } from '@/hooks/use-hosted-plans';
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
import { canPayFor, defaultPlanId } from '@/utils/hosted-plans';
import { errorKeyOf, paymentStartOutcome } from '@/utils/sync-setup';

/**
 * Buying Moony cloud after setup (design §5): "Předplatit…" for no access or a gift, "Obnovit…"
 * for an ended paid plan. The plan choice, the payment page in the browser, the same wait as setup;
 * when the payment counts the dialog closes and a sync round starts. Closing loses nothing.
 *
 * The host gates OPENING (`mayOpenBuyDialog`), not rendering: the payment turns that very answer
 * false, so the dialog keeps the access as it was when it opened and stays until it closes itself.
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
  const [opened] = useState(access);
  const { plans, loading: plansLoading } = usePaymentsOffered(true);
  const { data: usage } = useSyncServerUsage(status);
  const usedBytes = usage?.usedBytes ?? null;
  const [interval, setPlanInterval] = useState<SyncBillingInterval>(opened.interval ?? 'monthly');
  const [chosenPlan, setChosenPlan] = useState<string | null>(null);
  const planId = chosenPlan ?? defaultPlanId(plans, usedBytes);
  const [step, setStep] = useState<'plans' | 'pay'>('plans');
  const [error, setError] = useState<string | null>(null);
  const { hostedCheckout, syncNow } = useDeviceSyncMutations();
  const wait = usePaymentWait(step === 'pay');
  const readAccessOnce = useReadAccessOnce();

  const chosen = plans.find((plan) => plan.planId === planId) ?? null;
  // A second activation before the render shows `isPending` must not start a second checkout
  const paying = useRef(false);
  const pay = async () => {
    if (planId === null || paying.current || hostedCheckout.isPending) return;
    paying.current = true;
    setError(null);
    try {
      await hostedCheckout.mutateAsync({ planId, interval });
      setStep('pay');
      wait.restart();
    } catch (failure) {
      // Paid on an earlier page and applied by the service: the wait sees the paid plan
      if (paymentStartOutcome(errorKeyOf(failure), await readAccessOnce()) === 'wait') {
        setStep('pay');
        wait.restart();
      } else {
        setError(translateApiError(failure as Error, tc));
      }
    } finally {
      paying.current = false;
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
          <DialogDescription>
            <span className="block">{t('cloudPlan.title')}</span>
            <span className="mt-1 block">{t('cloudPlan.afterPay')}</span>
          </DialogDescription>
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
              trialFor={opened}
            />
            {!plansLoading && plans.length === 0 && (
              <p className="m-0 text-body text-ink-2" role="status">
                {tc('validation.syncCheckoutUnavailable')}
              </p>
            )}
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
                disabled={!canPayFor(chosen, usedBytes)}
              >
                {t('cloudPlan.continue')}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setError(null);
                  setStep('plans');
                }}
              >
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
