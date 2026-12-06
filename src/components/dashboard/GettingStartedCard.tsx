/**
 * Dashboard "Getting started" checklist. Done-state comes from
 * `get_onboarding_progress`, the items follow the areas the user chose
 * (`gettingStartedItems`); the card hides when everything is done or the
 * user dismisses it. The empty overview shows it too. Each step is worded as an outcome and its
 * button opens the task itself (spec 2026-12-06 B1, B2).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { Check, Download, Plus, RefreshCw, Target, Upload, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import { useBankAccounts } from '@/hooks/use-bank-accounts';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useSaveBackup } from '@/hooks/use-save-backup';
import { onboardingApi } from '@/lib/tauri-api';
import { cn } from '@/lib/utils';
import { syncIsOn } from '@/utils/safe-copy';
import {
  SET_LIMIT_HREF,
  addInvestmentHref,
  gettingStartedItems,
  importStatementHref,
  importTarget,
} from '@/utils/getting-started';

const ONBOARDING_PROGRESS_KEY = ['onboarding-progress'] as const;

export function GettingStartedCard({ className }: { className?: string }) {
  const { t } = useTranslation('dashboard');
  const { t: tSettings } = useTranslation('settings');
  const { t: tSync } = useTranslation('deviceSync');
  const queryClient = useQueryClient();
  const { user, isDemo } = useAuth();
  const featureOn = useDeviceSyncFeature();
  const { data: syncStatus } = useDeviceSyncStatus();
  const { data: progress } = useQuery({
    queryKey: ONBOARDING_PROGRESS_KEY,
    queryFn: () => onboardingApi.getProgress(),
    staleTime: 60_000,
  });
  const [, setLocation] = useLocation();
  const { accounts, isLoading: accountsLoading } = useBankAccounts();
  const { saveBackup, saving } = useSaveBackup();

  // The demo's generator dismisses the checklist; its backup and sync items need a real profile
  if (isDemo || !progress || progress.checklistDismissed) return null;

  const sync = { featureOn, syncOn: syncIsOn(featureOn, syncStatus) };
  const items = gettingStartedItems(progress, user?.menuPreferences, sync);
  if (items.every((i) => i.done)) return null;

  const dismiss = async () => {
    try {
      await onboardingApi.setFlag('onboarding.checklistDismissed', '1');
    } finally {
      queryClient.invalidateQueries({ queryKey: ONBOARDING_PROGRESS_KEY });
    }
  };

  const importHref = importStatementHref(importTarget(accounts.map((a) => a.id)));
  // The item exists only when one of the two pages is shown (`gettingStartedItems`)
  const investmentHref = addInvestmentHref(user?.menuPreferences) ?? '/stocks';
  // One primary per card: the first step not done yet
  const firstOpen = items.find((i) => !i.done)?.key;

  const doneCount = items.filter((i) => i.done).length;

  return (
    <Card variant="flat" className={cn('mb-[17px]', className)} data-testid="getting-started-card">
      <CardHeader className="items-start pb-2">
        <div>
          <CardTitle className="text-h3">{t('gettingStarted.title')}</CardTitle>
          <CardDescription>
            {t('gettingStarted.subtitle')} · {doneCount}/{items.length}
          </CardDescription>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={dismiss}
          title={t('gettingStarted.dismiss')}
          aria-label={t('gettingStarted.dismiss')}
        >
          <X />
        </Button>
      </CardHeader>
      <ul className="m-0 list-none p-0">
        {items.map((item) => {
          const primary = item.key === firstOpen ? 'default' : 'outline';
          return (
            <li
              key={item.key}
              className={cn(
                'grid grid-cols-[18px_1fr_auto] items-center gap-3 border-t border-line-soft px-[21px] py-3.5',
                item.done && 'opacity-55'
              )}
              data-testid={`getting-started-${item.key}`}
            >
              <span
                className={cn(
                  'grid size-[18px] place-items-center rounded-full border',
                  item.done ? 'border-dark bg-dark text-ink-inverse' : 'border-line-strong bg-paper'
                )}
                aria-hidden
              >
                {item.done && <Check className="size-3" strokeWidth={2.5} />}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      'text-table font-650 text-ink',
                      item.done && 'text-ink-3 line-through'
                    )}
                  >
                    {t(`gettingStarted.${item.key}`)}
                  </span>
                  {item.done && <span className="sr-only">{t('gettingStarted.done')}</span>}
                  {item.optional && !item.done && (
                    <Badge variant="outline">{t('gettingStarted.optional')}</Badge>
                  )}
                </div>
                <p className="mt-0.5 max-w-[620px] text-caption leading-[1.45] text-ink-3">
                  {item.key === 'protectData'
                    ? tSettings('data.syncOffer')
                    : t(`gettingStarted.${item.key}Hint`)}
                </p>
              </div>
              {!item.done && (
                <div className="flex flex-wrap justify-end gap-2">
                  {item.key === 'importStatement' && (
                    <Button
                      size="sm"
                      variant={primary}
                      disabled={accountsLoading}
                      onClick={() => setLocation(importHref)}
                    >
                      <Upload />
                      {t('gettingStarted.importStatementAction')}
                    </Button>
                  )}
                  {item.key === 'addInvestment' && (
                    <Button size="sm" variant={primary} onClick={() => setLocation(investmentHref)}>
                      <Plus />
                      {t('gettingStarted.addInvestmentAction')}
                    </Button>
                  )}
                  {item.key === 'setBudget' && (
                    <Button size="sm" variant={primary} onClick={() => setLocation(SET_LIMIT_HREF)}>
                      <Target />
                      {t('gettingStarted.setBudgetAction')}
                    </Button>
                  )}
                  {item.key === 'protectData' && (
                    <>
                      <Button
                        size="sm"
                        variant={primary}
                        onClick={() => setLocation('/settings/sync')}
                      >
                        <RefreshCw />
                        {tSync('intro.start')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void saveBackup()}
                        loading={saving}
                      >
                        <Download />
                        {t('gettingStarted.saveBackup')}
                      </Button>
                    </>
                  )}
                  {item.key === 'makeBackup' && (
                    <Button
                      size="sm"
                      variant={primary}
                      onClick={() => void saveBackup()}
                      loading={saving}
                    >
                      <Download />
                      {t('gettingStarted.saveBackup')}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
