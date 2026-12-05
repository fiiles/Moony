import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listen } from '@tauri-apps/api/event';
import type { HistoryStatus } from '@shared/schema';
import { portfolioApi } from '@/lib/tauri-api';
import { HISTORY_RECALCULATION_EVENT } from '@/utils/history-recalculation';
import { PROFILE_REPLACED_EVENT } from './use-device-sync-events';
import { useAuth } from './use-auth';

export const HISTORY_STATUS_KEY = ['history-status'] as const;

/** Emitted when a history worker starts or goes idle (`get_history_status` may have changed). */
const HISTORY_STATUS_EVENT = 'history-status-changed';

/** Every event after which the history status may read differently. */
const STATUS_EVENTS = [
  HISTORY_STATUS_EVENT,
  HISTORY_RECALCULATION_EVENT,
  'recalculation-complete',
  PROFILE_REPLACED_EVENT,
];

const IDLE: HistoryStatus = { running: false, unsettled: false };

/**
 * Where this device's net worth history stands (spec 2026-12-05-history-status-after-join, D2):
 * `running` while a rebuild or the durable refresh of a sync merge runs, `unsettled` while the
 * stock and crypto days are another device's copy that was never settled here. Both read
 * `false` until the backend answered, so nothing flashes on a page that is fine.
 */
export function useHistoryStatus(): HistoryStatus {
  const queryClient = useQueryClient();
  const { profileOpen } = useAuth();

  const { data } = useQuery({
    queryKey: HISTORY_STATUS_KEY,
    queryFn: () => portfolioApi.getHistoryStatus(),
    enabled: profileOpen,
    // The events below only reach a mounted reader. On the phone the note lives on a page, so a
    // worker that went idle while another tab was shown left a cached `running: true` that the
    // app-wide `staleTime: Infinity` kept showing on the way back. The read is one cheap
    // command: ask again on every mount and when the app comes back to the foreground.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });

  useEffect(() => {
    const unlistens = STATUS_EVENTS.map((name) =>
      listen(name, () => {
        queryClient.invalidateQueries({ queryKey: HISTORY_STATUS_KEY });
      })
    );
    return () => {
      for (const unlisten of unlistens) unlisten.then((f) => f());
    };
  }, [queryClient]);

  return data ?? IDLE;
}
