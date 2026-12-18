/**
 * The phone's first run (spec 2026-12-06 D2, open point 8): the desktop wizard's order in one
 * column and without the live preview (Co sledovat → První krok → Jméno a heslo → Klíč), then
 * Biometrie and Záloha, in the "explain first, then the system prompt" pattern; with sync built
 * in, the join path's Připojení after the key (spec 2026-11-14 §5.2). `Lock.tsx` mounts it while
 * the first run lasts, also after the profile exists and the app is unlocked (its writes and the
 * tail run inside it); the language menu floats above it. The flow is `use-first-run.ts`, the
 * order `lib/first-run.ts`, one file per step in `first-run/`. The frame is the lock page's: it
 * scrolls inside itself (the document never does), clears the status bar and the home indicator,
 * and starts every step at its top.
 */
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { MoonMark } from '@/components/common/MoonMark';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { ChevronLeft } from 'lucide-react';
import { StepProgress } from '@/mobile/components/StepProgress';
import { useFirstRun } from '@/mobile/hooks/use-first-run';
import { stepIndex, type FirstRunExit, type TailStep } from '@/mobile/lib/first-run';
import { onboardingStepLabelKey } from '@/utils/onboarding-flow';
import { AccountStep } from '@/mobile/pages/first-run/AccountStep';
import { AreasStep } from '@/mobile/pages/first-run/AreasStep';
import { BackupStep } from '@/mobile/pages/first-run/BackupStep';
import { BiometricsStep } from '@/mobile/pages/first-run/BiometricsStep';
import { ConnectStep } from '@/mobile/pages/first-run/ConnectStep';
import { FirstItemStep } from '@/mobile/pages/first-run/FirstItemStep';
import { RecoveryStep } from '@/mobile/pages/first-run/RecoveryStep';

/** The way back from the first step: to the choice screen, or to the demo the wizard was entered from. */
export interface FirstRunBack {
  label: string;
  onBack: () => void;
  pending?: boolean;
  /** One sentence under the control ("Ukázková data se do vašeho profilu nepřenesou…"). */
  note?: string;
}

interface FirstRunProps {
  /** The UI language (the country names follow it; it is saved with the profile). */
  language: string;
  /**
   * Called once the last step is done; `Lock.tsx` then leaves for the overview, or for Settings →
   * Synchronizace (`sync`: "Nastavit synchronizaci" on the last step).
   */
  onFinished: (to: FirstRunExit) => void;
  /** Where the run starts (`join` skips Co sledovat); set when entered from the choice screen. */
  entryPath?: 'new' | 'join';
  /** The control above the first step, when the run was entered from the choice or the demo. */
  back?: FirstRunBack;
  /**
   * `Lock.tsx` shows the unlock form over the run (the app locked once the profile exists): the run
   * is hidden and inert meanwhile, and its step's heading takes the focus back when it is uncovered.
   */
  covered?: boolean;
}

export function FirstRun({
  language,
  onFinished,
  entryPath,
  back,
  covered = false,
}: FirstRunProps) {
  const { t } = useTranslation('auth');
  const { t: tm } = useTranslation('mobile');
  // With sync built in the last step leads with sync: "Ochrana dat", not "Záloha"
  const syncFeature = useDeviceSyncFeature();
  const flow = useFirstRun({ language, onFinished, entryPath });
  const { step } = flow;
  const scroller = useRef<HTMLDivElement>(null);

  // A step opens at its top, not where the last one was scrolled to
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [step]);

  // Back from the unlock form (the password field it focused is gone): the step's heading takes
  // the focus, as when the step opened (`StepHead`)
  const wasCovered = useRef(covered);
  useEffect(() => {
    if (covered) {
      wasCovered.current = true;
      return;
    }
    if (!wasCovered.current) return;
    wasCovered.current = false;
    scroller.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }, [covered]);

  const tailName: Record<TailStep, string> = {
    biometrics: tm('firstRun.steps.biometrics'),
    backup: tm(syncFeature ? 'firstRun.steps.protect' : 'firstRun.steps.backup'),
  };
  const stepName =
    step === 'biometrics' || step === 'backup'
      ? tailName[step]
      : t(onboardingStepLabelKey(step, flow.state.path));
  const { index, total } = stepIndex(flow.steps, step);

  return (
    <div
      ref={scroller}
      className="h-full overflow-y-auto overscroll-contain bg-canvas text-m-body text-ink-2"
    >
      {/* The page scrolls behind the status bar; this keeps its text from running through the clock */}
      <div
        aria-hidden
        className="sticky top-0 z-[1] -mb-[var(--safe-top)] h-[var(--safe-top)] bg-canvas"
      />
      {/* The top 44 pt belong to the language menu that `Lock.tsx` floats over the first run */}
      <div className="mx-auto w-full max-w-[480px] px-5 pb-[calc(2rem+var(--safe-bottom))] pt-[calc(var(--safe-top)+3.5rem)]">
        {back && step === 'areas' && flow.state.path === 'new' && (
          <div className="-mt-2 mb-4">
            <button
              type="button"
              onClick={back.onBack}
              disabled={back.pending}
              className="inline-flex min-h-11 items-center gap-0.5 rounded-[12px] py-1 pl-1 pr-2 text-left text-m-row text-ink [-webkit-touch-callout:none] active:bg-well-2 disabled:pointer-events-none disabled:opacity-45"
            >
              <ChevronLeft className="size-6 shrink-0" strokeWidth={1.75} aria-hidden />
              <span>{back.label}</span>
            </button>
            {back.note && <p className="mx-1 mt-1 text-m-sub text-ink-3">{back.note}</p>}
          </div>
        )}
        <div className="mb-6 flex items-center gap-[11px]">
          <MoonMark />
          <div>
            <b className="block text-m-title leading-tight text-ink">moony</b>
            <small className="block text-m-caption text-ink-4">
              {t('onboarding.brandTagline')}
            </small>
          </div>
        </div>
        <StepProgress
          index={index}
          total={total}
          label={tm('firstRun.stepLabel', { index, total, step: stepName })}
        />

        {step === 'areas' && <AreasStep flow={flow} />}
        {step === 'firstItem' && <FirstItemStep flow={flow} />}
        {step === 'account' && <AccountStep flow={flow} />}
        {step === 'recovery' && flow.shownKey && (
          <RecoveryStep flow={flow} recoveryKey={flow.shownKey} />
        )}
        {step === 'connect' && <ConnectStep flow={flow} />}
        {step === 'biometrics' && <BiometricsStep flow={flow} />}
        {step === 'backup' && <BackupStep flow={flow} />}
      </div>
    </div>
  );
}
