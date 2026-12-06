import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { Check, Download, RefreshCw, Smartphone, X } from 'lucide-react';
import { AddCryptoModal } from '@/components/crypto/AddCryptoModal';
import { AddInvestmentModal } from '@/components/stocks/AddInvestmentModal';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useBankAccounts } from '@/hooks/use-bank-accounts';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { onboardingApi } from '@/lib/tauri-api';
import { cn } from '@/lib/utils';
import { ButtonPair, PAIR_BUTTON } from '@/mobile/components/ButtonPair';
import { EntityRow, EntityRows } from '@/mobile/components/EntityRow';
import { InlineAlert } from '@/mobile/components/InlineAlert';
import { useBackup } from '@/mobile/hooks/use-backup';
import { useBudgetLimitSheet } from '@/mobile/hooks/use-budget-limit-sheet';
import { useImportSheet } from '@/mobile/hooks/use-import-sheet';
import { exportsOnThisDevice } from '@/mobile/lib/export-file';
import { phoneGettingStartedItems, addAccountThenImportPath } from '@/mobile/lib/getting-started';
import { phoneCopyKey } from '@/mobile/lib/platform-copy';
import { settingsPath } from '@/mobile/shell/routes';
import { BudgetLimitSheet } from '@/mobile/sheets/BudgetLimitSheet';
import { importTarget, investmentPage } from '@/utils/getting-started';
import { topSpendCategory } from '@/utils/limit-prefill';
import { syncIsOn } from '@/utils/safe-copy';

/** The progress the desktop card, Nastavení and the backup read: one cache entry. */
const PROGRESS_KEY = ['onboarding-progress'] as const;

/**
 * Začínáme (spec §8.3 item 7, the desktop's `GettingStartedCard`): the checklist of the first
 * steps, the first block on Přehled, done ones ticked and struck through. Each step opens its task
 * in place (spec 2026-12-06 B1): the import sheet (after a first account, when there is none), the
 * position form, the limit sheet on the category with the highest spend, the backup. "Ochránit
 * data" is a block of its own while open: what is at stake, sync, and the backup beside it. The
 * card shows while something is left and until the person hides it (the desktop's flag, so hiding
 * it here hides it there too).
 */
export function GettingStartedCard() {
  const { t } = useTranslation('dashboard');
  const { t: tm } = useTranslation('mobile');
  const { t: tSync } = useTranslation('deviceSync');
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const featureOn = useDeviceSyncFeature();
  const { data: syncStatus } = useDeviceSyncStatus();
  const { data: progress } = useQuery({
    queryKey: PROGRESS_KEY,
    queryFn: () => onboardingApi.getProgress(),
    staleTime: 60_000,
  });
  const [, setLocation] = useLocation();
  const { openImport } = useImportSheet();
  const { accounts, isLoading: accountsLoading } = useBankAccounts();
  const budgetPending =
    progress !== undefined && !progress.hasBudget && !progress.checklistDismissed;
  const limits = useBudgetLimitSheet(budgetPending);
  const { createBackup, busy: backupBusy } = useBackup();
  const [investOpen, setInvestOpen] = useState(false);
  const crypto = investmentPage(user?.menuPreferences) === '/crypto';

  const startImport = () => {
    const target = importTarget(accounts.map((a) => a.id));
    if (target.kind === 'addAccount') return setLocation(addAccountThenImportPath);
    openImport({
      accountId: target.kind === 'account' ? target.accountId : undefined,
      source: 'checklist',
      from: tm('tabs.overview'),
    });
  };
  const startLimit = () =>
    limits.openLimit({
      kind: 'add',
      categoryId: topSpendCategory(
        limits.averages,
        limits.availableCategories.map((c) => c.id)
      ),
    });

  if (!progress || progress.checklistDismissed) return null;
  const sync = { featureOn, syncOn: syncIsOn(featureOn, syncStatus) };
  const canBackup = exportsOnThisDevice(import.meta.env.TAURI_ENV_PLATFORM ?? '');
  const items = phoneGettingStartedItems(progress, user?.menuPreferences, canBackup, sync);
  if (items.every((item) => item.done)) return null;
  const doneCount = items.filter((item) => item.done).length;

  const dismiss = async () => {
    try {
      await onboardingApi.setFlag('onboarding.checklistDismissed', '1');
    } finally {
      void queryClient.invalidateQueries({ queryKey: PROGRESS_KEY });
    }
  };

  // "Ochránit data" while open is a block under the rows, not a row
  const protectItem = items.find((item) => item.key === 'protectData');
  const openSync = () => setLocation(settingsPath('sync'));
  const actionOf = (key: string): { onClick?: () => void; disabled?: boolean } => {
    switch (key) {
      case 'importStatement':
        return accountsLoading ? { disabled: true } : { onClick: startImport };
      case 'addInvestment':
        return { onClick: () => setInvestOpen(true) };
      case 'setBudget':
        return { onClick: startLimit };
      case 'makeBackup':
        return { onClick: () => void createBackup() };
      default:
        return {};
    }
  };

  return (
    <section aria-label={t('gettingStarted.title')}>
      <div className="mb-2 mt-1 flex items-start gap-2">
        <div className="min-w-0 flex-1 pl-0.5">
          <h2 className="m-0 text-m-section text-ink">
            {t('gettingStarted.title')}{' '}
            <span className="text-m-sub font-semibold text-ink-3">
              {doneCount}/{items.length}
            </span>
          </h2>
          <p className="m-0 mt-0.5 text-m-sub text-ink-3">{t('gettingStarted.subtitle')}</p>
        </div>
        <button
          type="button"
          aria-label={t('gettingStarted.dismiss')}
          onClick={() => void dismiss()}
          className="-mr-1.5 -mt-1.5 inline-flex size-11 flex-none items-center justify-center rounded-[12px] text-ink-3 active:bg-well-2 [&_svg]:size-5"
        >
          <X aria-hidden strokeWidth={1.75} />
        </button>
      </div>
      <EntityRows>
        {items
          .filter((item) => item.done || item.key !== 'protectData')
          .map((item) => (
            <EntityRow
              key={item.key}
              chip={<CheckChip done={item.done} />}
              title={
                <span className={cn(item.done && 'text-ink-3 line-through')}>
                  {t(`gettingStarted.${item.key}`)}
                </span>
              }
              sub={[
                item.key === 'makeBackup'
                  ? tm('gettingStarted.makeBackupHint')
                  : item.key === 'protectData'
                    ? null
                    : t(`gettingStarted.${item.key}Hint`),
                item.optional && !item.done ? t('gettingStarted.optional') : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              wrap
              chevron={!item.done}
              {...(item.done ? {} : actionOf(item.key))}
            />
          ))}
      </EntityRows>
      {protectItem && !protectItem.done && (
        <div
          className="mb-3.5 rounded-r4 border border-line bg-paper px-4 py-3.5 shadow-e1"
          data-testid="getting-started-protect"
        >
          <div className="mb-2.5 flex items-center gap-3">
            <CheckChip done={false} />
            <h3 className="m-0 min-w-0 text-m-row font-semibold text-ink">
              {t('gettingStarted.protectData')}
            </h3>
          </div>
          <InlineAlert icon={Smartphone} title={tm('protect.alone.title')}>
            {tm(phoneCopyKey('protect.alone.text'))}
          </InlineAlert>
          <p className="mx-0.5 mb-3 mt-0 text-m-sub text-ink-3">{tm('protect.sync')}</p>
          {canBackup ? (
            <ButtonPair
              className="mb-0"
              primary={{ icon: RefreshCw, label: tSync('intro.start'), onClick: openSync }}
              secondary={{
                icon: Download,
                label: t('gettingStarted.saveBackup'),
                onClick: () => void createBackup(),
                disabled: backupBusy !== null,
              }}
            />
          ) : (
            <Button className={cn(PAIR_BUTTON, 'w-full')} onClick={openSync}>
              <RefreshCw strokeWidth={1.75} aria-hidden />
              {tSync('intro.start')}
            </Button>
          )}
        </div>
      )}
      {crypto ? (
        <AddCryptoModal open={investOpen} onOpenChange={setInvestOpen} />
      ) : (
        <AddInvestmentModal open={investOpen} onOpenChange={setInvestOpen} />
      )}
      <BudgetLimitSheet {...limits.sheetProps} />
    </section>
  );
}

/** The 36 pt tick: filled when done, an empty ring while it is open. */
function CheckChip({ done }: { done: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-9 flex-none items-center justify-center rounded-full border [&_svg]:size-4',
        done
          ? 'border-dark bg-dark text-ink-inverse'
          : 'border-line-strong bg-paper text-transparent'
      )}
    >
      <Check strokeWidth={2.5} />
    </span>
  );
}
