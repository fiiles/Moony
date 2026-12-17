import { useTranslation } from 'react-i18next';
import type { SyncServerUsage } from '@shared/schema';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';
import { serverFigure, type ServerLevel } from '@/utils/storage-overview';

/** The sync server block's figure ("1,5 GB z 10 GB · 15 %"), shared by the desktop card and the phone. */
export function useServerFigureText(): (usage: SyncServerUsage, level: ServerLevel) => string {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  return (usage, level) => {
    const figure = serverFigure(usage, level);
    const limit = usage.limitBytes;
    return t(figure.key, {
      used: formatBytes(usage.usedBytes, fmt.locale),
      limit: limit === null ? '' : formatBytes(limit, fmt.locale),
      percent: figure.percent === null ? '' : fmt.percent(figure.percent / 100, 0),
    });
  };
}
