import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SyncHostedPlan, SyncPortalFlow } from '@shared/schema';
import { deviceSyncApi } from '@/lib/tauri-api';
import { translateApiError } from '@/lib/translate-api-error';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { HOSTED_ACCESS_KEY, useHostedOffered } from '@/hooks/use-hosted-access';
import {
  PAY_POLL_MS,
  paymentWaitArrived,
  payWaitOver,
  plansQueryEnabled,
} from '@/utils/hosted-plans';

/**
 * Moony cloud's plans and payments on the desktop (cloud flows part 2). Never imported under
 * `src/mobile` (`no-voucher.test.ts`): the phone never buys, manages or names a price.
 */
export const HOSTED_PLANS_KEY = ['sync-hosted-plans'] as const;
const NO_PLANS: SyncHostedPlan[] = [];

/** The plans on sale (`sync_hosted_plans`), asked while a screen needs them; a minute old is fresh. */
export function useHostedPlans(enabled: boolean) {
  const featureOn = useDeviceSyncFeature();
  const { profileOpen, isDemo } = useAuth();
  const offered = useHostedOffered();
  return useQuery({
    queryKey: HOSTED_PLANS_KEY,
    queryFn: () => deviceSyncApi.hostedPlans(),
    enabled: plansQueryEnabled({ featureOn, profileOpen, isDemo, offered, enabled }),
    staleTime: 60_000,
    retry: false,
  });
}

/** Whether buying, managing and changing a plan are offered here (design §2.2), and the plans. */
export function usePaymentsOffered(enabled: boolean): {
  payments: boolean;
  plans: SyncHostedPlan[];
  loading: boolean;
} {
  const { data, isLoading } = useHostedPlans(enabled);
  const plans = data?.checkout ? data.plans : NO_PLANS;
  return { payments: plans.length > 0, plans, loading: isLoading };
}

/**
 * The payment wait (design §2.7): while `waiting`, the access is asked every `PAY_POLL_MS`, for at
 * most `PAY_WAIT_MS` from the last `restart()`; `arrived` only from an answer read after it. Like
 * part 1's access hook it does not ask while the window is hidden: the window regaining focus
 * reads the access at once.
 */
export function usePaymentWait(waiting: boolean): {
  arrived: boolean;
  timedOut: boolean;
  restart: () => void;
  updatedAt: number;
} {
  const featureOn = useDeviceSyncFeature();
  const { profileOpen, isDemo } = useAuth();
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const restart = useCallback(() => {
    const at = Date.now();
    setStartedAt(at);
    setNow(at);
  }, []);
  const timedOut = waiting && payWaitOver(startedAt, now);
  useEffect(() => {
    if (!waiting || timedOut) return;
    const id = window.setInterval(() => setNow(Date.now()), PAY_POLL_MS);
    return () => window.clearInterval(id);
  }, [waiting, timedOut]);
  const { data, dataUpdatedAt } = useQuery({
    queryKey: HOSTED_ACCESS_KEY,
    queryFn: () => deviceSyncApi.hostedAccess(),
    enabled: featureOn && profileOpen && !isDemo && waiting && !timedOut,
    refetchInterval: PAY_POLL_MS,
    staleTime: 0,
  });
  return {
    arrived: paymentWaitArrived({ waiting, startedAt, updatedAt: dataUpdatedAt, access: data }),
    timedOut,
    restart,
    updatedAt: dataUpdatedAt,
  };
}

/** Opens the subscription page (`sync_hosted_portal`); says it opened, or why not. */
export function usePortal(): {
  open: (flow: SyncPortalFlow) => Promise<boolean>;
  pending: boolean;
} {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { hostedPortal } = useDeviceSyncMutations();
  const open = async (flow: SyncPortalFlow): Promise<boolean> => {
    if (hostedPortal.isPending) return false;
    try {
      await hostedPortal.mutateAsync(flow);
      toast(t('cloudPay.portalOpened'));
      return true;
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
      return false;
    }
  };
  return { open, pending: hostedPortal.isPending };
}
