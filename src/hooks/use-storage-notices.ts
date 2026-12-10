import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { deviceSyncApi, notificationsApi } from '@/lib/tauri-api';
import {
  STORAGE_NOTICE_IDS,
  storageNoticeKey,
  type StorageNoticeKey,
} from '@/utils/storage-overview';

/**
 * One system notification when documents and photos start waiting for room on the sync server and
 * one when nothing waits any more (storage spec §3), once per episode and per device: Rust keeps
 * the mark (`sync_storage_notice`) and answers the edge once. Mounted once in each shell. `allowed`:
 * this device may show one (the phone: the system permission asked on Nastavení → Oznámení; the
 * desktop: always, the system's own settings decide); `ready`: that is known. The backend is asked
 * only while `allowed`, because asking uses up the mark: a person who allows notifications later
 * still hears about an episode that is running. `path`: the phone screen a tap opens. A failure is
 * a console warning, never a toast: the person did not ask for this.
 */
export function useStorageNotices({
  allowed,
  ready,
  path,
}: {
  allowed: boolean;
  ready: boolean;
  path?: string;
}): void {
  const { t } = useTranslation('settings');
  const featureOn = useDeviceSyncFeature();
  const { isDemo } = useAuth();
  const { data: status } = useDeviceSyncStatus();
  const key = storageNoticeKey(status);
  const asked = useRef<StorageNoticeKey | null>(null);

  useEffect(() => {
    if (!featureOn || isDemo || !ready || !allowed || key === null || key === asked.current) return;
    asked.current = key;
    const platform: string = import.meta.env.TAURI_ENV_PLATFORM ?? '';
    void deviceSyncApi
      .storageNotice()
      .then((notice) => {
        if (!notice) return;
        const filled = notice.kind === 'filled';
        return notificationsApi.schedule({
          id: STORAGE_NOTICE_IDS[notice.kind],
          title: t(filled ? 'storage.full.title' : 'storage.notice.clearedTitle'),
          body: filled
            ? t('storage.notice.filledBody', { count: notice.waiting })
            : t('storage.notice.clearedBody'),
          // Android's status bar icon, as the phone's reminders use it
          ...(platform.startsWith('android') ? { icon: 'ic_stat_moony' } : {}),
          ...(path ? { extra: { path } } : {}),
        });
      })
      .catch((error: unknown) => console.warn('[storage] the storage notice failed', error));
  }, [featureOn, isDemo, ready, allowed, key, path, t]);
}
