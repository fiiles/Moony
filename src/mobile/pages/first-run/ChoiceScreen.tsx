import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, RefreshCw } from 'lucide-react';
import type { BackupInspection } from '@shared/schema';
import { Button } from '@/components/ui/button';
import { DemoAvatar, DEMO_OUTLINE } from '@/components/common/DemoMark';
import { MoonMark } from '@/components/common/MoonMark';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { useRestoreBackup } from '@/mobile/hooks/use-restore-backup';
import { RestoreBackupSheet } from '@/mobile/sheets/RestoreBackupSheet';
import { DEMO_PERSONA, dayRelation } from '@/utils/demo-profile';
import { primaryButton, textLink } from './styles';

const OWN_POINTS = ['password', 'currency', 'firstAccount'] as const;
const DEMO_POINTS = ['content', 'change', 'separate', 'prices'] as const;

const card = 'mb-4 rounded-[15px] border border-line bg-paper p-4 shadow-e1';
/** The sample's card: the dashed outline means "sample, not yours" (design system README). */
const demoCard = cn('mb-4 rounded-[15px] p-4', DEMO_OUTLINE);

/**
 * The phone's first-run choice (ADR 0037, spec 2026-12-04 §1): between the brand intro and the
 * wizard, an own profile (the primary button) or the demo, one under the other in the first run's
 * frame. A stored demo turns its card into "Pokračovat v ukázce" with when it was last opened and
 * offers to start again with the original data. The "already use Moony" line leads where the
 * wizard's own links lead.
 */
export function ChoiceScreen({ language }: { language: string }) {
  const { t } = useTranslation('auth');
  const { t: tm } = useTranslation('mobile');
  const fmt = useFormat();
  const syncFeature = useDeviceSyncFeature();
  const { storedDemo, openDemoMutation, discardDemoMutation, enterWizard } = useAuth();
  const { pickRestore, restore, restoring } = useRestoreBackup();
  const [inspection, setInspection] = useState<BackupInspection | null>(null);
  const returning = storedDemo?.exists === true;
  const opening = openDemoMutation.isPending;
  const busy = opening || discardDemoMutation.isPending;

  const chooseRestore = async () => {
    const picked = await pickRestore();
    if (picked) setInspection(picked);
  };
  // `restore` has told the person what went wrong: the sheet stays open to try again or cancel
  const confirmRestore = () => {
    if (inspection) void restore(inspection).catch(() => undefined);
  };

  const lastOpened = (() => {
    const at = storedDemo?.lastOpenedAt;
    if (at == null) return t('firstRun.demo.continueText');
    switch (dayRelation(at, new Date())) {
      case 'today':
        return t('firstRun.demo.lastOpenedToday', { time: fmt.time(at) });
      case 'yesterday':
        return t('firstRun.demo.lastOpenedYesterday', { time: fmt.time(at) });
      default:
        return t('firstRun.demo.lastOpenedOn', { date: fmt.dateTime(at) });
    }
  })();

  const ownPoints: string[] = OWN_POINTS.map((key) => t(`firstRun.own.points.${key}`));
  if (syncFeature) ownPoints.push(t('firstRun.own.points.devices'));

  return (
    <div
      className="h-full overflow-y-auto overscroll-contain bg-canvas text-m-body text-ink-2"
      data-testid="mobile-first-run-choice"
    >
      {/* The top 44 pt belong to the language menu that `Lock.tsx` floats over the first run */}
      <div className="mx-auto w-full max-w-[480px] px-5 pb-[calc(2rem+var(--safe-bottom))] pt-[calc(var(--safe-top)+3.5rem)]">
        <div className="mb-6 flex items-center gap-[11px]">
          <MoonMark />
          <div>
            <b className="block text-m-title leading-tight text-ink">moony</b>
            <small className="block text-m-caption text-ink-4">
              {t('onboarding.brandTagline')}
            </small>
          </div>
        </div>
        <h1 className="m-0 text-m-title-lg text-ink">{t('firstRun.title')}</h1>
        <p className="mb-5 mt-2 text-m-lead text-ink-3">{t('firstRun.lead')}</p>

        {/* Own profile: the primary path */}
        <section className={card} data-testid="mobile-choice-own">
          <h2 className="m-0 mb-1.5 text-m-section text-ink">{t('firstRun.own.title')}</h2>
          <p className="m-0 mb-3 text-m-lead text-ink-3">{tm('firstRun.choice.ownText')}</p>
          <Points items={ownPoints} />
          <Button
            className={primaryButton}
            disabled={busy || restoring}
            onClick={() => enterWizard({ from: 'choice', path: 'new' })}
          >
            {t('firstRun.own.button')}
          </Button>
        </section>

        {/* The demo: Alex Meyer's synthetic data, no password */}
        <section className={demoCard} data-testid="mobile-choice-demo">
          <h2 className="m-0 mb-1.5 text-m-section text-ink">
            {returning ? t('firstRun.demo.continueTitle') : t('firstRun.demo.title')}
          </h2>
          <p className="m-0 mb-3 text-m-lead text-ink-3">
            {returning ? lastOpened : t('firstRun.demo.text')}
          </p>
          <div className="mb-3 flex items-center gap-2.5 rounded-r3 bg-well px-3 py-[11px]">
            <DemoAvatar initials={DEMO_PERSONA.initials} />
            <div className="min-w-0">
              <b className="block text-m-row text-ink">{DEMO_PERSONA.name}</b>
              <small className="mt-0.5 block text-m-caption text-ink-4">
                {t('firstRun.demo.peekText')}
              </small>
            </div>
          </div>
          <Points items={DEMO_POINTS.map((key) => t(`firstRun.demo.points.${key}`))} />
          <Button
            variant="outline"
            className={primaryButton}
            disabled={busy || restoring}
            loading={opening}
            onClick={() => openDemoMutation.mutate(language)}
          >
            {opening && <RefreshCw aria-hidden />}
            {opening
              ? t('firstRun.demo.opening')
              : returning
                ? t('firstRun.demo.continue')
                : t('firstRun.demo.open')}
          </Button>
          {returning && (
            <button
              type="button"
              className={textLink}
              disabled={busy || restoring}
              onClick={() =>
                discardDemoMutation.mutate(undefined, {
                  onSuccess: () => toast(t('firstRun.demo.restarted')),
                })
              }
              data-testid="mobile-choice-restart"
            >
              {t('firstRun.demo.restart')}
            </button>
          )}
        </section>

        {/* Already using Moony: the wizard's own two ways in, as a shortcut */}
        <p className="m-0 mt-5 text-center text-m-sub font-500 text-ink-3">
          {syncFeature
            ? t('onboarding.welcome.otherDeviceLead')
            : t('onboarding.welcome.restoreLead')}
        </p>
        {syncFeature && (
          <button
            type="button"
            className={cn(textLink, 'mt-0')}
            disabled={busy || restoring}
            onClick={() => enterWizard({ from: 'choice', path: 'join' })}
            data-testid="first-run-join-sync"
          >
            {t('onboarding.welcome.joinSync')}
          </button>
        )}
        <button
          type="button"
          className={cn(textLink, 'mt-0')}
          disabled={busy || restoring}
          onClick={() => void chooseRestore()}
          data-testid="first-run-restore-backup"
        >
          {t('onboarding.welcome.restoreBackup')}
        </button>
      </div>

      <RestoreBackupSheet
        fresh
        inspection={inspection}
        onOpenChange={(open) => {
          if (!open) setInspection(null);
        }}
        onConfirm={confirmRestore}
        isPending={restoring}
      />
    </div>
  );
}

function Points({ items }: { items: ReactNode[] }) {
  return (
    <ul className="m-0 mb-4 grid list-none gap-2 p-0 text-m-sub font-500 text-ink-2">
      {items.map((item, index) => (
        <li key={index} className="flex items-start gap-2">
          <Check className="mt-px size-3.5 shrink-0 text-ink-4" aria-hidden />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
