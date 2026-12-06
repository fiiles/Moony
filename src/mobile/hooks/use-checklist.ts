import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { onboardingApi } from '@/lib/tauri-api';
import { exportsOnThisDevice } from '@/mobile/lib/export-file';
import { phoneGettingStartedItems } from '@/mobile/lib/getting-started';
import { syncIsOn } from '@/utils/safe-copy';

/** The progress the desktop card, Nastavení and the backup read: one cache entry. */
export const PROGRESS_KEY = ['onboarding-progress'] as const;

/**
 * The phone's Začínáme steps, read by the card and by Přehled (which decides where the card sits).
 * `items` is null while the checklist is not to be shown: not loaded, hidden or every step done.
 */
export function usePhoneChecklist() {
  const { user } = useAuth();
  const featureOn = useDeviceSyncFeature();
  const { data: syncStatus } = useDeviceSyncStatus();
  const { data: progress } = useQuery({
    queryKey: PROGRESS_KEY,
    queryFn: () => onboardingApi.getProgress(),
    staleTime: 60_000,
  });
  if (!progress || progress.checklistDismissed) return { progress, items: null };
  const sync = { featureOn, syncOn: syncIsOn(featureOn, syncStatus) };
  const canBackup = exportsOnThisDevice(import.meta.env.TAURI_ENV_PLATFORM ?? '');
  const items = phoneGettingStartedItems(progress, user?.menuPreferences, canBackup, sync);
  return { progress, items: items.every((item) => item.done) ? null : items };
}
