import { useQuery } from '@tanstack/react-query';
import type { SyncStatus } from '@shared/schema';
import { useAuth } from '@/hooks/use-auth';
import { deviceSyncApi, storageApi } from '@/lib/tauri-api';
import { storageNoticeKey } from '@/utils/storage-overview';

export const STORAGE_OVERVIEW_KEY = ['storage-overview'] as const;
export const SPACE_TAKERS_KEY = ['space-takers'] as const;
export const SERVER_USAGE_KEY = ['sync-server-usage'] as const;

/** What the profile takes on this device; read afresh whenever the card appears. */
export function useStorageOverview() {
  const { profileOpen } = useAuth();
  return useQuery({
    queryKey: STORAGE_OVERVIEW_KEY,
    queryFn: () => storageApi.overview(),
    enabled: profileOpen,
    refetchOnMount: 'always',
  });
}

/** "Co zabírá místo", read while the list is open. */
export function useSpaceTakers(enabled: boolean) {
  const { profileOpen } = useAuth();
  return useQuery({
    queryKey: SPACE_TAKERS_KEY,
    queryFn: () => storageApi.spaceTakers(),
    enabled: enabled && profileOpen,
    refetchOnMount: 'always',
  });
}

/**
 * The sync server's part of the card, asked while sync is on (a network call: a minute old is
 * fresh enough, and the card refreshes it every five minutes while it is shown). An error or an
 * older server leaves the device part alone on the card.
 */
export function useSyncServerUsage(status: SyncStatus | undefined) {
  const key = storageNoticeKey(status);
  return useQuery({
    queryKey: SERVER_USAGE_KEY,
    queryFn: () => deviceSyncApi.serverUsage(),
    // `null`: no status yet; `off`: sync is off or being set up
    enabled: key !== null && key !== 'off',
    refetchOnMount: 'always',
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}
