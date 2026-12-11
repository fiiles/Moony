import { notificationsApi } from '@/lib/tauri-api';

/**
 * One system notification of sync (a full server, Moony cloud access): the phone screen a tap
 * opens (`path`), and Android's status-bar icon as the phone's reminders use it.
 */
export function showSyncNotification(notice: {
  id: number;
  title: string;
  body: string;
  path?: string;
}) {
  const platform: string = import.meta.env.TAURI_ENV_PLATFORM ?? '';
  return notificationsApi.schedule({
    id: notice.id,
    title: notice.title,
    body: notice.body,
    ...(platform.startsWith('android') ? { icon: 'ic_stat_moony' } : {}),
    ...(notice.path ? { extra: { path: notice.path } } : {}),
  });
}
