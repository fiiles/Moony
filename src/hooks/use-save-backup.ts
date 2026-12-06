import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { dataApi } from '@/lib/tauri-api';
import { translateApiError } from '@/lib/translate-api-error';
import { todayIsoUtc } from '@/utils/period';

/**
 * Saves a backup through the system save dialog (desktop): the file name of today, the ZIP filter,
 * the toast that names the file. A cancelled dialog does nothing. Used by Settings → Data a zálohy
 * and by the checklist's "Uložit zálohu" (spec 2026-12-06 B2).
 */
export function useSaveBackup(onSaved?: () => void) {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);

  const saveBackup = useCallback(async () => {
    try {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const path = await save({
        defaultPath: `moony-backup-${todayIsoUtc()}.zip`,
        filters: [{ name: 'Moony backup', extensions: ['zip'] }],
      });
      if (!path) return;
      setSaving(true);
      const manifest = await dataApi.createBackup(path);
      // Not a useMutation: the two refreshes the mutation cache would do (milestones, checklist)
      void queryClient.invalidateQueries({ queryKey: ['milestones'] });
      void queryClient.invalidateQueries({ queryKey: ['onboarding-progress'] });
      toast(t('data.backupSaved'), {
        description: t('data.backupSavedDescription', { count: manifest.files.length, path }),
      });
      onSaved?.();
    } catch (error) {
      toast.error(tc('status.error'), {
        description: translateApiError(error instanceof Error ? error : String(error), tc),
      });
    } finally {
      setSaving(false);
    }
  }, [onSaved, queryClient, t, tc]);

  return { saveBackup, saving };
}
