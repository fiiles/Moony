import type { StoredBackup } from '@shared/schema';

/** "Zálohy uložené v Moony" (a later task of the storage plan fills it). */
export function StoredBackupsDialog(props: {
  open: boolean;
  onClose: () => void;
  backups: readonly StoredBackup[];
}): null {
  void props;
  return null;
}
