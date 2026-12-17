import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Link } from 'wouter';
import { CheckCircle2, CircleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SettingsCard, SettingsRow } from '@/components/settings/SettingsCard';
import { AttachmentsStatusRow } from '@/components/settings/AttachmentsStatusRow';
import { RestoreBackup } from '@/components/common/RestoreBackup';
import { dataApi } from '@/lib/tauri-api';
import { translateApiError } from '@/lib/translate-api-error';
import { todayIsoUtc } from '@/utils/period';
import { cn } from '@/lib/utils';
import { useSaveBackup } from '@/hooks/use-save-backup';
import { useDeviceSyncFeature, useDeviceSyncStatus, useSyncDevices } from '@/hooks/use-device-sync';
import { protectionLine, protectionMode } from '@/utils/safe-copy';
import { notInBackup } from '@/utils/sync-attachments';
import type { IntegrityReport } from '@shared/schema';

type Busy = 'restore' | 'export' | 'verify' | null;

/**
 * Settings → "Data a zálohy": where the data lives, backup / restore, full JSON export and an
 * integrity check; the sizes are on the Úložiště card (`storage/StorageCard.tsx`). With sync built in, sync is the
 * first way to look after the data and the backup the second (owner, 2026-11-17): while sync is off
 * a row offers "Nastavit synchronizaci" above the backup, which says it is the alternative; while
 * sync is on, the backup is an extra ("Zálohovat nyní" no longer the primary button).
 */
export function DataSection({
  children,
}: {
  /** Rendered after the card, told whether a backup, restore, export or check is under way. */
  children?: (blocked: boolean) => ReactNode;
}) {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const { t: tSync } = useTranslation('deviceSync');

  // Sync on: the line says when sync protects the data (spec §7.3); documents and photos not yet
  // downloaded here are not in a backup made here (attachments §5.7). Nothing is read with the flag
  // or sync off.
  const featureOn = useDeviceSyncFeature();
  const { data: syncStatus } = useDeviceSyncStatus();
  const { data: syncDevices } = useSyncDevices();
  const protection = protectionLine(featureOn, syncStatus, syncDevices, Date.now() / 1000);
  const mode = protectionMode(featureOn, syncStatus);
  const missing = mode === 'synced' && syncStatus ? notInBackup(syncStatus.attachments) : 0;
  const backupHint =
    mode === 'offerSync' ? `${t('data.backupInstead')} ${t('data.hint')}` : t('data.hint');

  const [busy, setBusy] = useState<Busy>(null);
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);

  const { data: location, refetch: refetchLocation } = useQuery({
    queryKey: ['data-location'],
    queryFn: () => dataApi.getDataLocation(),
  });
  const { saveBackup, saving } = useSaveBackup(() => void refetchLocation());

  const blocked = busy !== null || saving;

  const showError = (error: unknown) => {
    const message =
      error instanceof Error ? translateApiError(error, tc) : translateApiError(String(error), tc);
    toast.error(tc('status.error'), { description: message });
  };

  const handleOpenFolder = async () => {
    try {
      await dataApi.openDataFolder();
    } catch (error) {
      showError(error);
    }
  };

  const handleExport = async () => {
    try {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const path = await save({
        defaultPath: `moony-export-${todayIsoUtc()}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!path) return;
      setBusy('export');
      const summary = await dataApi.exportAllData(path);
      toast(t('data.exportSaved'), {
        description: t('data.exportSavedDescription', {
          tables: summary.tableCount,
          rows: summary.rowCount,
          path: summary.path,
        }),
      });
    } catch (error) {
      showError(error);
    } finally {
      setBusy(null);
    }
  };

  const handleVerify = async () => {
    try {
      setBusy('verify');
      const report = await dataApi.verifyDatabase();
      setIntegrity(report);
      if (report.ok) {
        toast(t('data.verifyOk'));
      } else {
        toast.error(t('data.verifyFailed'), { description: report.messages.join('\n') });
      }
    } catch (error) {
      showError(error);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <SettingsCard title={t('data.title')} description={t('data.description')}>
        <SettingsRow
          label={t('data.location')}
          hint={
            <>
              <code
                className="break-all font-mono text-[11px] text-ink-3"
                data-testid="data-folder-path"
              >
                {location?.dataDir ?? '…'}
              </code>
            </>
          }
        >
          <Button variant="outline" size="sm" onClick={handleOpenFolder}>
            {t('data.openFolder')}
          </Button>
        </SettingsRow>

        <AttachmentsStatusRow />

        {protection && (
          <p className="mb-0 mt-1 text-caption text-ink-3" data-testid="sync-protection-line">
            {tSync('protection.line', {
              count: protection.devices,
              age: tSync(`age.${protection.age.key}`, { count: protection.age.count }),
            })}
          </p>
        )}

        {mode === 'offerSync' && (
          <SettingsRow label={t('sections.sync')} hint={t('data.syncOffer')}>
            <Button asChild size="sm" data-testid="data-set-up-sync">
              <Link href="/settings/sync">{tSync('intro.start')}</Link>
            </Button>
          </SettingsRow>
        )}

        <SettingsRow
          label={t('data.backupRow')}
          hint={
            missing > 0 ? (
              <>
                {backupHint}
                <span className="mt-0.5 block">{t('data.notInBackup', { count: missing })}</span>
              </>
            ) : (
              backupHint
            )
          }
        >
          <RestoreBackup onBusyChange={(b) => setBusy(b ? 'restore' : null)}>
            {(pick) => (
              <Button
                variant="outline"
                size="sm"
                onClick={pick}
                loading={busy === 'restore'}
                disabled={blocked}
              >
                {t('data.restore')}
              </Button>
            )}
          </RestoreBackup>
          {/* The primary way only without sync built in; otherwise sync leads and this is the second */}
          <Button
            variant={mode === 'backup' ? 'default' : 'outline'}
            size="sm"
            onClick={() => void saveBackup()}
            loading={saving}
            disabled={blocked}
            data-testid="button-backup-now"
          >
            {t('data.backupNow')}
          </Button>
        </SettingsRow>

        <SettingsRow label={t('data.exportRow')} hint={t('data.exportHint')}>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExport}
            loading={busy === 'export'}
            disabled={blocked}
          >
            {t('data.exportButton')}
          </Button>
        </SettingsRow>

        <SettingsRow
          label={t('data.verifyRow')}
          hint={
            integrity ? (
              <span
                className={cn(
                  'inline-flex items-start gap-1.5 [&_svg]:mt-px [&_svg]:size-3.5 [&_svg]:shrink-0',
                  integrity.ok ? 'text-gain' : 'text-loss'
                )}
                data-testid="integrity-result"
              >
                {integrity.ok ? <CheckCircle2 /> : <CircleAlert />}
                <span>
                  {integrity.ok ? t('data.verifyOk') : t('data.verifyFailed')}
                  {!integrity.ok && (
                    <ul className="mt-1 list-disc pl-4">
                      {integrity.messages.map((m, i) => (
                        <li key={i}>{m}</li>
                      ))}
                    </ul>
                  )}
                </span>
              </span>
            ) : (
              t('data.verifyHint')
            )
          }
        >
          <Button
            variant="outline"
            size="sm"
            onClick={handleVerify}
            loading={busy === 'verify'}
            disabled={blocked}
          >
            {t('data.verify')}
          </Button>
        </SettingsRow>
      </SettingsCard>
      {children?.(blocked)}
    </>
  );
}
