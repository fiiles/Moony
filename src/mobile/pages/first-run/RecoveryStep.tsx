import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Download, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { RecoveryKeyBox } from '@/components/auth/RecoveryKeyBox';
import { translateApiError } from '@/lib/translate-api-error';
import { cn } from '@/lib/utils';
import { recoveryKeyFileContents } from '@/utils/recovery-key-check';
import type { FirstRunFlow } from '@/mobile/hooks/use-first-run';
import { useExportTextFile } from '@/mobile/hooks/use-export-text-file';
import { RECOVERY_KEY_FILE, exportsOnThisDevice } from '@/mobile/lib/export-file';
import { StepHead } from './StepHead';
import { caption, primaryButton, textLink } from './styles';
import { phoneCopyKey } from '@/mobile/lib/platform-copy';

/**
 * Klíč: the recovery key as the dark box with "Zkopírovat" and, on iOS, "Uložit do Souborů" (the
 * key as a text file through the Files picker, staged in Rust), then the one checkbox that the key
 * is saved off this phone. The encrypted database is created only once it is ticked; the tick
 * belongs to the key shown (the flow keeps it, `keySaved`), so a newly prepared key starts
 * unticked. The step stays while the first writes run after the profile exists. The way back
 * discards the prepared key (the next "Pokračovat" prepares a new one), as on the desktop.
 */
export function RecoveryStep({ flow, recoveryKey }: { flow: FirstRunFlow; recoveryKey: string }) {
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const { t: tm } = useTranslation('mobile');
  const { exportText } = useExportTextFile();
  const [saving, setSaving] = useState(false);
  const confirming = flow.pending.creating;
  const { keySaved } = flow;

  const saveToFiles = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const outcome = await exportText(
        RECOVERY_KEY_FILE,
        recoveryKeyFileContents(recoveryKey, {
          title: t('onboarding.recovery.fileTitle'),
          note: tm('firstRun.recoveryFileNote'),
        })
      );
      if (outcome === 'saved') toast(t('onboarding.recovery.saved'));
    } catch (error) {
      toast.error(tc('status.error'), {
        description: translateApiError(error instanceof Error ? error : String(error), tc),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-testid="first-run-recovery">
      <StepHead
        title={t('onboarding.recovery.title')}
        lead={tm(phoneCopyKey('firstRun.recoveryLead'))}
      />

      <RecoveryKeyBox recoveryKey={recoveryKey} touch />
      {/* Where the Files picker does not export (not iOS) the key is copied; no button that only apologises */}
      {exportsOnThisDevice(import.meta.env.TAURI_ENV_PLATFORM ?? '') && (
        <Button
          type="button"
          variant="secondary"
          className={cn(primaryButton, 'mt-3 [&_svg]:size-[18px]')}
          loading={saving}
          disabled={saving || confirming}
          onClick={() => void saveToFiles()}
        >
          <Download aria-hidden />
          {tm(phoneCopyKey('firstRun.saveToFiles'))}
        </Button>
      )}

      {/* The whole row is the label, 44 pt tall at least */}
      <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-3 py-1 text-m-body text-ink-2">
        <Checkbox
          className="mt-0.5 size-5"
          checked={keySaved}
          disabled={confirming}
          onCheckedChange={(v) => flow.setKeySaved(v === true)}
        />
        {tm('lock.keySaved')}
      </label>

      <div className="mt-5">
        <Button
          className={primaryButton}
          disabled={!keySaved || confirming}
          loading={confirming}
          onClick={flow.createDatabase}
        >
          {t('onboarding.recovery.create')}
        </Button>
        <div aria-live="polite" className="empty:hidden">
          {confirming && (
            <p className={cn(caption, 'mt-3 flex items-start justify-center gap-2 text-ink-3')}>
              <RefreshCw className="mt-px size-3.5 shrink-0 animate-spin" aria-hidden />
              <span>{t('onboarding.recovery.creating')}</span>
            </p>
          )}
        </div>
      </div>
      <button type="button" className={textLink} onClick={flow.goBack} disabled={confirming}>
        {tc('buttons.back')}
      </button>
    </div>
  );
}
