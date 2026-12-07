import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Lock as LockIcon, RefreshCw } from 'lucide-react';
import type { BackupInspection } from '@shared/schema';
import { Button } from '@/components/ui/button';
import { DEMO_OUTLINE } from '@/components/common/DemoMark';
import { MoonMark } from '@/components/common/MoonMark';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { useRestoreBackup } from '@/mobile/hooks/use-restore-backup';
import { RestoreBackupSheet } from '@/mobile/sheets/RestoreBackupSheet';
import { dayRelation } from '@/utils/demo-profile';
import { primaryButton, textLink } from './styles';
import { SamplePeek } from './SamplePeek';

/** The two "already use Moony" links: one 44 pt row, side by side (README §13). */
const inlineLink =
  'inline-flex min-h-11 items-center px-1 text-m-sub font-semibold text-ink-2 underline decoration-line-hover underline-offset-[3px] [-webkit-touch-callout:none] active:text-ink disabled:pointer-events-none disabled:opacity-45';

/**
 * The phone's first-run choice (ADR 0037; first-impression spec 2026-12-06 G, D1): between the
 * brand intro and the wizard, the sample first (its dashed card with a small picture of its
 * Overview and the screen's only dark button), the own profile second on paper with a light
 * button, one privacy sentence, then the "already use Moony" links on one line. The language
 * picker is in the page's top row and scrolls with it (`Lock.tsx` floats it only over the intro
 * and the wizard). Fit, at 100 % text size: at 390 x 844 pt everything down to "Obnovit ze
 * zálohy"; at 375 x 667 pt both cards with both buttons (the picture's tile row is dropped under
 * 700 pt of height); otherwise the page scrolls, nothing is clipped or pinned. A stored sample
 * turns its card into "Pokračovat v ukázce" with when it was last opened and a "Začít znovu s
 * původními daty" link.
 */
export function ChoiceScreen({
  language,
  languagePicker,
}: {
  language: string;
  languagePicker: ReactNode;
}) {
  const { t } = useTranslation('auth');
  const { t: tm } = useTranslation('mobile');
  const fmt = useFormat();
  const syncFeature = useDeviceSyncFeature();
  const { storedDemo, openDemoMutation, discardDemoMutation, enterWizard } = useAuth();
  const { pickRestore, restore, restoring } = useRestoreBackup();
  const [inspection, setInspection] = useState<BackupInspection | null>(null);
  const joinRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<HTMLButtonElement>(null);
  // The "·" between the two links belongs to the pair: it is hidden when they stand on two lines
  const [stacked, setStacked] = useState(false);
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

  useLayoutEffect(() => {
    const join = joinRef.current;
    const restoreLink = restoreRef.current;
    if (!join || !restoreLink || !join.parentElement?.parentElement) return;
    const measure = () =>
      setStacked(restoreLink.getBoundingClientRect().top > join.getBoundingClientRect().top + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(join.parentElement.parentElement);
    return () => observer.disconnect();
  }, [syncFeature]);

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

  return (
    <div
      className="h-full overflow-y-auto overscroll-contain bg-canvas text-m-body text-ink-2"
      data-testid="mobile-first-run-choice"
    >
      <div className="mx-auto w-full max-w-[480px] px-5 pb-[calc(1rem+var(--safe-bottom))] pt-[calc(var(--safe-top)+0.5rem)]">
        <div className="mb-4 flex min-h-11 items-center justify-between gap-3">
          <div className="flex items-center gap-[11px]">
            <MoonMark />
            <div>
              <b className="block text-m-title leading-tight text-ink">moony</b>
              <small className="block text-m-caption text-ink-4">
                {t('onboarding.brandTagline')}
              </small>
            </div>
          </div>
          {languagePicker}
        </div>
        <h1 className="m-0 text-m-title-lg text-ink">{t('firstRun.title')}</h1>
        <p className="mb-4 mt-2 text-m-lead text-ink-3">{tm('firstRun.choice.lead')}</p>

        {/* The sample first: Alex Meyer's synthetic data, no password, the only dark button */}
        <section
          className={cn('mb-3 rounded-[15px] px-4 pb-4 pt-3.5', DEMO_OUTLINE)}
          data-testid="mobile-choice-demo"
        >
          <h2 className="m-0 mb-1 text-m-section text-ink">
            {returning ? t('firstRun.demo.continueTitle') : t('firstRun.demo.title')}
          </h2>
          <p className="m-0 mb-3 text-m-lead text-ink-3">
            {returning ? lastOpened : tm('firstRun.choice.demoText')}
          </p>
          <SamplePeek />
          <Button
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

        {/* Own profile: second, lighter */}
        <section
          className="mb-3 rounded-[15px] border border-line bg-paper px-4 pb-4 pt-3.5 shadow-e1"
          data-testid="mobile-choice-own"
        >
          <h2 className="m-0 mb-1 text-m-section text-ink">{t('firstRun.own.title')}</h2>
          <p className="m-0 mb-3 text-m-lead text-ink-3">{tm('firstRun.choice.ownText')}</p>
          <Button
            variant="secondary"
            className={primaryButton}
            disabled={busy || restoring}
            onClick={() => enterWizard({ from: 'choice', path: 'new' })}
          >
            {t('firstRun.own.button')}
          </Button>
        </section>

        <p className="m-0 mt-3.5 flex items-center justify-center gap-1.5 text-center text-m-sub font-500 text-ink-3">
          <LockIcon className="size-3.5 shrink-0 text-ink-4" aria-hidden />
          {t('firstRun.privacyPhone')}
        </p>

        {/* Already using Moony: the wizard's own two ways in, as a shortcut */}
        <p className="m-0 mt-2 text-center text-m-sub text-ink-4">
          {syncFeature
            ? t('onboarding.welcome.otherDeviceLead')
            : t('onboarding.welcome.restoreLead')}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-x-4">
          {syncFeature && (
            <span className="relative">
              <button
                ref={joinRef}
                type="button"
                className={inlineLink}
                disabled={busy || restoring}
                onClick={() => enterWizard({ from: 'choice', path: 'join' })}
                data-testid="first-run-join-sync"
              >
                {t('onboarding.welcome.joinSync')}
              </button>
              {/* Out of the flow, in the gap: it never ends a line of its own */}
              <span
                aria-hidden
                className={cn(
                  'pointer-events-none absolute right-[-0.625rem] top-1/2 -translate-y-1/2 text-ink-5',
                  stacked && 'invisible'
                )}
              >
                ·
              </span>
            </span>
          )}
          <button
            ref={restoreRef}
            type="button"
            className={inlineLink}
            disabled={busy || restoring}
            onClick={() => void chooseRestore()}
            data-testid="first-run-restore-backup"
          >
            {t('onboarding.welcome.restoreBackup')}
          </button>
        </div>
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
