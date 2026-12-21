import { useEffect } from 'react';
import type { SyncKitInfo } from '@shared/schema';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { listOnScreen, type DeviceGroups } from '@/utils/sync-devices';

/**
 * Tells the backend what of the device list is on screen (design of 2026-11-21 §5.3): once the
 * rows are painted, and again whenever a row or a mark changes. That is what "the person has had
 * the list in front of them" means: the marks of the rows reported end seven days later, and the
 * plain notices of the same events end at once. `formerOpen`: the former devices are on screen
 * too (the desktop's group is unfolded, the phone's sheet is open). Nothing is reported while
 * `enabled` is false, before the list is loaded or while it is empty. A failed report is left: the
 * news stays unseen and the next change of the screen reports again.
 */
export function useReportListShown(
  groups: DeviceGroups | undefined,
  formerOpen: boolean,
  kit: SyncKitInfo | null | undefined,
  enabled: boolean
) {
  const { listShown } = useDeviceSyncMutations();
  const onScreen = enabled ? listOnScreen(groups, formerOpen, kit) : null;
  const report = listShown.mutate;
  useEffect(() => {
    if (onScreen === null) return;
    const {
      deviceIds,
      formerIds,
      kit: kitRow,
    } = JSON.parse(onScreen) as {
      deviceIds: string[];
      formerIds: string[];
      kit: boolean;
    };
    report({ deviceIds, formerIds, kit: kitRow });
  }, [onScreen, report]);
}
