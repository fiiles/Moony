import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { SyncStatus } from '@shared/schema';
import { useHeldGaps } from '@/hooks/use-device-sync';
import { useFormat } from '@/lib/use-format';
import { syncState, type SyncStateView, type SyncText } from '@/utils/sync-state';

/**
 * The state every surface shows for `status` at `now` (unix seconds): `syncState` with the held
 * changes, which are read only while one is held, so their sentence can name its device.
 */
export function useSyncStateView(
  status: SyncStatus | undefined,
  now: number
): SyncStateView | null {
  const held = useHeldGaps(status?.problem === 'gap' || status?.problem === 'clockAhead');
  return syncState(status, now, held.data);
}

/** Renders a text of the state: its `deviceSync` key with its values, the dates written out. */
export function useSyncText(): (text: SyncText) => string {
  const { t } = useTranslation('deviceSync');
  const { date } = useFormat();
  return useCallback(
    (text: SyncText) => {
      const values: Record<string, string | number> = { ...text.values };
      for (const name of text.dates ?? []) {
        values[name] = date(new Date(Number(values[name]) * 1000), { dateStyle: 'long' });
      }
      return t(text.key, values);
    },
    [t, date]
  );
}
