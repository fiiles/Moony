import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SyncHostedAccess, SyncHostedPlan, SyncPortalFlow } from '@shared/schema';
import { deviceSyncApi } from '@/lib/tauri-api';
import { translateApiError } from '@/lib/translate-api-error';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import {
  HOSTED_ACCESS_KEY,
  useHostedOffered,
  useHostedOfferedState,
} from '@/hooks/use-hosted-access';
import { SERVER_USAGE_KEY } from '@/hooks/use-storage';
import {
  PAY_POLL_MS,
  finalReadDue,
  paymentWaitArrived,
  payWaitOver,
  paymentsOfferedNow,
  plansQueryEnabled,
  waitStartedAt,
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

/**
 * Whether buying, managing and changing a plan are offered here (design §2.2), and the plans.
 * `payments` holds only while the plans may be asked for now (never from a cache of earlier);
 * `loading` also covers the hosted offer still being read, so nothing flashes in.
 */
export function usePaymentsOffered(enabled: boolean): {
  payments: boolean;
  plans: SyncHostedPlan[];
  loading: boolean;
} {
  const featureOn = useDeviceSyncFeature();
  const { profileOpen, isDemo } = useAuth();
  const { offered, loading: offerLoading } = useHostedOfferedState();
  const { data, isLoading } = useHostedPlans(enabled);
  const queryEnabled = plansQueryEnabled({ featureOn, profileOpen, isDemo, offered, enabled });
  const plans = queryEnabled && data?.checkout ? data.plans : NO_PLANS;
  return {
    payments: paymentsOfferedNow({
      queryEnabled,
      checkout: data?.checkout === true,
      planCount: plans.length,
    }),
    plans,
    loading: (enabled && offerLoading) || isLoading,
  };
}

/**
 * The payment wait (design §2.7): while `waiting`, the access is asked every `PAY_POLL_MS`, for at
 * most `PAY_WAIT_MS` from the last `restart()`; `arrived` only from an answer read after it. It keeps
 * asking while the window is in the background (the person is paying in the browser).
 */
export function usePaymentWait(waiting: boolean): {
  arrived: boolean;
  timedOut: boolean;
  restart: () => void;
  updatedAt: number;
} {
  const featureOn = useDeviceSyncFeature();
  const { profileOpen, isDemo } = useAuth();
  const queryClient = useQueryClient();
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  // Waiting turning on starts a fresh wait, even after an earlier one timed out
  const [wasWaiting, setWasWaiting] = useState(waiting);
  if (wasWaiting !== waiting) {
    const at = Date.now();
    setWasWaiting(waiting);
    setStartedAt(waitStartedAt(wasWaiting, waiting, startedAt, at));
    if (waiting) setNow(at);
  }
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
  // The timers may have been throttled while the window sat behind the browser: one last read
  // when the wait runs out, so a payment that arrived is not shown as missing. It lands in the same
  // cache entry, so `arrived` below sees it.
  const lastFinalFor = useRef<number | null>(null);
  useEffect(() => {
    if (!finalReadDue({ waiting, timedOut, startedAt, lastFinalFor: lastFinalFor.current })) return;
    lastFinalFor.current = startedAt;
    queryClient
      .fetchQuery({
        queryKey: HOSTED_ACCESS_KEY,
        queryFn: () => deviceSyncApi.hostedAccess(),
        staleTime: 0,
      })
      .catch(() => undefined);
  }, [waiting, timedOut, startedAt, queryClient]);
  const { data, dataUpdatedAt } = useQuery({
    queryKey: HOSTED_ACCESS_KEY,
    queryFn: () => deviceSyncApi.hostedAccess(),
    enabled: featureOn && profileOpen && !isDemo && waiting && !timedOut,
    refetchInterval: PAY_POLL_MS,
    // The person is in the browser while the dialog waits: the wait moves on by itself
    refetchIntervalInBackground: true,
    staleTime: 0,
  });
  const arrived = paymentWaitArrived({
    waiting,
    startedAt,
    updatedAt: dataUpdatedAt,
    access: data,
  });
  // A new plan changes the storage limit the storage card shows
  useEffect(() => {
    if (arrived) void queryClient.invalidateQueries({ queryKey: SERVER_USAGE_KEY });
  }, [arrived, queryClient]);
  return {
    arrived,
    timedOut,
    restart,
    updatedAt: dataUpdatedAt,
  };
}

/**
 * A fresh, awaited read of the access (`undefined` when it fails), for the one decision after a
 * refused checkout (`paymentStartOutcome`).
 */
export function useReadAccessOnce(): () => Promise<SyncHostedAccess | null | undefined> {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      queryClient
        .fetchQuery({
          queryKey: HOSTED_ACCESS_KEY,
          queryFn: () => deviceSyncApi.hostedAccess(),
          staleTime: 0,
        })
        .catch(() => undefined),
    [queryClient]
  );
}

/** Opens the subscription page (`sync_hosted_portal`); says it opened, or why not. */
export function usePortal(): {
  open: (flow: SyncPortalFlow) => Promise<boolean>;
  pending: boolean;
} {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { hostedPortal } = useDeviceSyncMutations();
  // A second activation before the render shows `isPending` must not open a second page
  const opening = useRef(false);
  const open = async (flow: SyncPortalFlow): Promise<boolean> => {
    if (opening.current || hostedPortal.isPending) return false;
    opening.current = true;
    try {
      await hostedPortal.mutateAsync(flow);
      toast(t('cloudPay.portalOpened'));
      return true;
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
      return false;
    } finally {
      opening.current = false;
    }
  };
  return { open, pending: hostedPortal.isPending };
}
