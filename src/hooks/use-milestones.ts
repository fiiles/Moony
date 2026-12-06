import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/use-auth';
import { milestonesApi } from '@/lib/tauri-api';
import { tracksMoney } from '@/utils/getting-started';
import { withoutBalanceUpkeep } from '@/utils/milestones';

/**
 * Milestones for the dashboard card and the top-bar indicator. Every successful
 * mutation invalidates the key (query client); the interval catches price
 * refreshes and the change of day. Without "Účty a cashflow" the stale-balance reminder is left
 * out for every reader (agenda, Údržba, notifications): nothing is left to ask for.
 */
export function useMilestones() {
  const { user } = useAuth();
  const accountsOn = tracksMoney(user?.menuPreferences);
  return useQuery({
    select: (list) => withoutBalanceUpkeep(list, accountsOn),
    queryKey: ['milestones'],
    queryFn: () => milestonesApi.list(),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: 5 * 60_000,
  });
}

/** Kinds muted in settings or through "Nepřipomínat …". */
export function useMilestoneMutedKinds() {
  return useQuery({
    queryKey: ['milestone-muted-kinds'],
    queryFn: () => milestonesApi.mutedKinds(),
  });
}
