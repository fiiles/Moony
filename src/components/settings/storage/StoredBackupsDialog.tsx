import { useTranslation } from 'react-i18next';
import type { StoredBackup } from '@shared/schema';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SyncBackupsList } from '@/components/settings/SyncBackupsList';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';

/**
 * "Zálohy uložené v Moony" (`docs/specs/2026-12-10-storage-overview-design.md` §1): the backups Moony made by
 * itself. The sync backups keep what `SyncBackupsList` already does (restore, and delete behind a
 * confirmation that says when one holds the only copy); the copies before an update and the data a
 * restore moved aside are listed read-only.
 */
export function StoredBackupsDialog({
  open,
  onClose,
  backups,
  disabled,
}: {
  open: boolean;
  onClose: () => void;
  backups: readonly StoredBackup[];
  /** A backup, restore or export is under way: the sync backups cannot be restored or removed now. */
  disabled: boolean;
}) {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const size = (bytes: number) => formatBytes(bytes, fmt.locale);
  const others = backups.filter((backup) => backup.kind !== 'sync');
  const total = backups.reduce((sum, backup) => sum + backup.bytes, 0);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-48px)] max-w-[680px] flex-col">
        <DialogHeader>
          <DialogTitle>{t('storage.backups')}</DialogTitle>
          <DialogDescription>{t('storage.backupsDialog.description')}</DialogDescription>
        </DialogHeader>
        <div className="min-h-[120px] flex-1 overflow-y-auto" data-testid="stored-backups">
          {backups.length === 0 && (
            <p className="px-1 py-10 text-center text-table text-ink-3">
              {t('storage.backupsDialog.empty')}
            </p>
          )}
          {/* The list pads itself (px-5); the dialog already pads, so its own side padding is taken back */}
          <div className="-mx-5">
            <SyncBackupsList disabled={disabled} />
          </div>
          {others.length > 0 && (
            <ul className="m-0 grid list-none p-0">
              {others.map((backup) => (
                <li
                  key={`${backup.kind}:${backup.createdAt}`}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line-soft py-3 last:border-b-0"
                >
                  <span className="min-w-0">
                    <b className="block text-body font-600 text-ink">
                      {t(
                        backup.kind === 'update'
                          ? 'storage.backupsDialog.update'
                          : 'storage.backupsDialog.restore'
                      )}{' '}
                      · {fmt.dateTime(backup.createdAt)}
                    </b>
                    <small className="mt-0.5 block text-caption text-ink-4">
                      {t(
                        backup.kind === 'update'
                          ? 'storage.backupsDialog.updateHint'
                          : 'storage.backupsDialog.restoreHint'
                      )}
                    </small>
                  </span>
                  <span className="num text-table font-600 text-ink">{size(backup.bytes)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          {backups.length > 0 && (
            <span className="mr-auto text-caption text-ink-3">
              {t('storage.backupsDialog.total', { size: size(total) })}
            </span>
          )}
          <Button variant="ghost" onClick={onClose}>
            {tc('buttons.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
