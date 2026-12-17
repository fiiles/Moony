import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SyncHostedAccess, SyncStatus } from '@shared/schema';
import { deviceSyncApi } from '@/lib/tauri-api';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { keptAccountPending } from '@/utils/hosted-access';
import { takePageReturn } from '@/utils/hosted-plans';

export const HOSTED_ACCESS_KEY = ['sync-hosted-access'] as const;
export const HOSTED_OFFERED_KEY = ['sync-hosted-offered'] as const;

/**
 * Whether Moony cloud's sign-up (the setup card and every voucher field) is offered in this build
 * (`feature::hosted_offered`); `false` while loading or when asking fails, so nothing unusable shows.
 */
export function useHostedOffered(): boolean {
  return useHostedOfferedState().offered;
}

/** The hosted offer and whether it is still being read (callers that must not flash wait on it). */
export function useHostedOfferedState(): { offered: boolean; loading: boolean } {
  const featureOn = useDeviceSyncFeature();
  const { data, isPending } = useQuery({
    queryKey: HOSTED_OFFERED_KEY,
    queryFn: () => deviceSyncApi.hostedOffered(),
    enabled: featureOn,
    staleTime: Infinity,
  });
  return { offered: data === true, loading: featureOn && isPending };
}

/**
 * After a payment or subscription page was opened from this window, the next time the window gets
 * focus (or becomes visible) the access is read once more, so a cancellation, a renewal or a new
 * plan shows at once (the global refetch on focus stays off). Armed only by `markPaymentPageOpened`.
 */
function useAccessReadOnReturn(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const onReturn = (event: 'focus' | 'visibilitychange') => {
      if (takePageReturn(event, document.visibilityState)) {
        void queryClient.invalidateQueries({ queryKey: HOSTED_ACCESS_KEY });
      }
    };
    const onFocus = () => onReturn('focus');
    const onVisible = () => onReturn('visibilitychange');
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [queryClient]);
}

/**
 * The Moony cloud account this profile knows (`sync_hosted_access`), asked while `enabled`: the
 * sync screens of a Moony cloud profile and the setup (the kept account). Never in the demo. A
 * minute old is fresh; every five minutes while shown (ADR 0039's rhythm).
 */
export function useHostedAccess(enabled: boolean) {
  const featureOn = useDeviceSyncFeature();
  const { profileOpen, isDemo } = useAuth();
  useAccessReadOnReturn();
  return useQuery({
    queryKey: HOSTED_ACCESS_KEY,
    queryFn: () => deviceSyncApi.hostedAccess(),
    enabled: featureOn && profileOpen && !isDemo && enabled,
    refetchOnMount: 'always',
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

/**
 * The Moony cloud account kept from before (sync was turned off, the account stays): the one place
 * that derives it, for the desktop setup dialog and the phone setup sheet. Asked only while sync is
 * off. `otherServer`: the person chose "another server" in the setup, which hides the kept account.
 *
 * - `kept`: the access to show (never `connected`), or `null` when there is none to offer;
 * - `loading`: no answer since this screen mounted (sync off; the first read or the refetch of a
 *   cached answer is pending), so a screen that must not flash the wrong choice can wait.
 */
export function useKeptHostedAccount(
  status: Pick<SyncStatus, 'phase'> | undefined,
  otherServer = false
): { kept: SyncHostedAccess | null; loading: boolean } {
  const off = status?.phase === 'off';
  const { data, isLoading, isFetching, isFetchedAfterMount } = useHostedAccess(off);
  const kept = off && !otherServer && data && !data.connected ? data : null;
  return {
    kept,
    loading: keptAccountPending({ off, isLoading, isFetching, isFetchedAfterMount }),
  };
}
