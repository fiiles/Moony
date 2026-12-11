import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { deviceSyncApi } from '@/lib/tauri-api';
import { showSyncNotification } from '@/lib/sync-notification';
import { ACCESS_NOTICE_IDS, accessNoticeKey, type AccessNoticeKey } from '@/utils/hosted-access';

/**
 * One system notification when Moony cloud access ends and one when sync runs again (design §1 B),
 * once per episode and per device: Rust keeps the mark (`sync_access_notice`) and answers the edge
 * once. Mounted once in each shell, beside `useStorageNotices`. Unlike the storage notice, Rust is
 * asked whenever the status summary (`accessNoticeKey`, which includes `lastSuccessAt`) changes,
 * whether or not a notification may be shown: asking consumes the episode, and an "access ended"
 * told after a permission is granted days later would be stale. `allowed` only decides SHOWING;
 * `ready`: the permission is known (the phone asks after it is read). `path`: the phone screen a
 * tap opens. A failure is a console warning, never a toast.
 */
export function useAccessNotices({
  allowed,
  ready,
  path,
}: {
  allowed: boolean;
  ready: boolean;
  path?: string;
}): void {
  const { t } = useTranslation('deviceSync');
  const featureOn = useDeviceSyncFeature();
  const { isDemo } = useAuth();
  const { data: status } = useDeviceSyncStatus();
  // The status is re-read at least every few minutes, so the vault's end is weighed often enough
  const key = accessNoticeKey(status, Math.floor(Date.now() / 1000));
  const asked = useRef<AccessNoticeKey | null>(null);

  useEffect(() => {
    if (!featureOn || isDemo || !ready || key === null || key === asked.current) return;
    asked.current = key;
    void deviceSyncApi
      .accessNotice()
      .then((notice) => {
        if (!notice || !allowed) return;
        const ended = notice.kind === 'ended';
        return showSyncNotification({
          id: ACCESS_NOTICE_IDS[notice.kind],
          title: t(ended ? 'access.notice.endedTitle' : 'access.notice.restoredTitle'),
          body: t(ended ? 'access.notice.endedBody' : 'access.notice.restoredBody'),
          path,
        });
      })
      .catch((error: unknown) => console.warn('[sync] the access notice failed', error));
  }, [featureOn, isDemo, ready, allowed, key, path, t]);
}
