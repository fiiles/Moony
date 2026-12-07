/**
 * The desktop first run's choice (ADR 0037; first-impression spec D1, prototype
 * `docs/specs/2026-12-06-first-impression-desktop-prototype.html` scene 1): between the brand intro
 * and the wizard, the sample profile first with a small picture of the app and the only dark
 * button, an own profile as the lighter second card, one privacy sentence under both. A stored
 * demo turns the sample card into "Pokračovat v ukázce" with when it was last opened, and offers
 * to start again with the original data. The "already use Moony" links lead where the wizard's
 * own links lead.
 */
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Lock, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { MoonMark } from '@/components/common/MoonMark';
import { RestoreBackup } from '@/components/common/RestoreBackup';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { useFormat } from '@/lib/use-format';
import { SAMPLE_NET_WORTH, dayRelation } from '@/utils/demo-profile';

const TEXT_BUTTON =
  'font-650 text-ink underline underline-offset-[3px] hover:text-ink-2 disabled:pointer-events-none disabled:opacity-50';

/** The picture's figures, in euros; the four parts add up to the net worth. */
const SAMPLE_SHOT = {
  netWorth: SAMPLE_NET_WORTH,
  growth: 1.28,
  accounts: 18440,
  investments: 96300,
  home: 345800,
  mortgage: -142120,
} as const;

const SHOT_TILES = [
  { key: 'accounts', value: SAMPLE_SHOT.accounts },
  { key: 'investments', value: SAMPLE_SHOT.investments },
  { key: 'home', value: SAMPLE_SHOT.home },
  { key: 'mortgage', value: SAMPLE_SHOT.mortgage },
] as const;
const OWN_STEPS = ['areas', 'firstItem', 'password', 'import'] as const;
const SAMPLE_ASKS = ['cashflow', 'stocks', 'future'] as const;
const SHOT_LINE =
  'M0,58 C30,54 48,56 70,49 S110,46 130,38 S170,36 190,27 S235,24 255,14 S285,10 300,5';

export function FirstRunChoice({
  language,
  version,
}: {
  language: string;
  version: string | null;
}) {
  const { t } = useTranslation('auth');
  const fmt = useFormat();
  const syncFeature = useDeviceSyncFeature();
  const { storedDemo, openDemoMutation, discardDemoMutation, enterWizard } = useAuth();
  const returning = storedDemo?.exists === true;
  const opening = openDemoMutation.isPending;
  const busy = opening || discardDemoMutation.isPending;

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

  // The tiles hold the figure only, the net worth above carries the currency; the minus is the
  // app's true minus, as `fmt.money` writes it.
  const tileFigure = (value: number) =>
    fmt.number(value, { maximumFractionDigits: 0 }).replace(/^-/, '\u2212');

  return (
    <section
      className="relative grid min-h-svh place-items-center px-6 pb-10 pt-5"
      data-testid="first-run-choice"
    >
      <div className="w-full max-w-[840px]">
        <div className="mb-3 flex items-center justify-center gap-[11px] [@media(max-height:760px)]:mb-2">
          <MoonMark />
          <div>
            <b className="block text-[18px] font-650 leading-tight tracking-[-0.08em] text-ink">
              moony
            </b>
            <small className="block text-micro font-500 text-ink-4">
              {t('onboarding.brandTagline')}
            </small>
          </div>
        </div>
        <h1 className="m-0 text-center text-[30px] font-650 tracking-[-0.05em] text-ink">
          {t('firstRun.title')}
        </h1>
        <p className="mx-auto mb-4 mt-2 [@media(max-height:760px)]:mb-3 max-w-[540px] text-center text-[14px] leading-[1.5] text-ink-3">
          {t('firstRun.lead')}
        </p>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* The sample: Alex Meyer's synthetic data, no password; the one dark button */}
          <Card className="flex flex-col px-6 pb-4 pt-4">
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3">
              <h2 className="m-0 text-h2 text-ink">
                {returning ? t('firstRun.demo.continueTitle') : t('firstRun.demo.title')}
              </h2>
              {returning && (
                <button
                  type="button"
                  className={`${TEXT_BUTTON} text-caption`}
                  disabled={busy}
                  onClick={() =>
                    discardDemoMutation.mutate(undefined, {
                      onSuccess: () => toast(t('firstRun.demo.restarted')),
                    })
                  }
                  data-testid="first-run-restart-demo"
                >
                  {t('firstRun.demo.restart')}
                </button>
              )}
            </div>
            <p className="m-0 mb-3 text-body text-ink-3">
              {returning ? lastOpened : t('firstRun.demo.text')}
            </p>
            <div
              className="mb-3 rounded-r3 border border-line bg-paper px-3.5 py-3"
              aria-hidden="true"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <small className="block text-micro text-ink-4">
                    {t('firstRun.demo.shot.netWorth')}
                  </small>
                  <b className="num text-stat text-ink">
                    {fmt.money(SAMPLE_SHOT.netWorth, 'EUR', { decimals: 0 })}
                  </b>
                </div>
                {/* Decorative mimic of the Overview's change badge (aria-hidden), hence plain text */}
                <span className="text-caption font-650 text-gain">
                  {t('firstRun.demo.shot.growth', {
                    change: fmt.percent(SAMPLE_SHOT.growth, 0, { signed: true }),
                  })}
                </span>
              </div>
              <svg
                viewBox="0 0 300 64"
                preserveAspectRatio="none"
                className="my-1.5 h-10 w-full [@media(max-height:760px)]:h-8"
              >
                <path
                  d={`${SHOT_LINE} L300,64 L0,64 Z`}
                  className="fill-chart-fill"
                  stroke="none"
                />
                <path
                  d={SHOT_LINE}
                  fill="none"
                  stroke="var(--chart-line)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              <div className="grid grid-cols-4 gap-1.5">
                {SHOT_TILES.map(({ key, value }) => (
                  <div key={key} className="min-w-0 rounded-r2 bg-well px-1.5 py-1.5">
                    <small className="block text-micro text-ink-4">
                      {t(`firstRun.demo.shot.${key}`)}
                    </small>
                    <b className="num block text-table font-650 text-ink">{tileFigure(value)}</b>
                  </div>
                ))}
              </div>
            </div>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {SAMPLE_ASKS.map((key) => (
                <Badge key={key} variant="outline">
                  {t(`firstRun.demo.asks.${key}`)}
                </Badge>
              ))}
            </div>
            <Button
              className="mt-auto h-10 text-body"
              disabled={busy}
              loading={opening}
              onClick={() => openDemoMutation.mutate(language)}
              data-testid="first-run-open-demo"
            >
              {opening && <RefreshCw aria-hidden />}
              {opening
                ? t('firstRun.demo.opening')
                : returning
                  ? t('firstRun.demo.continue')
                  : t('firstRun.demo.open')}
            </Button>
          </Card>

          {/* Own profile: the lighter second path */}
          <Card className="flex flex-col px-6 pb-4 pt-4">
            <h2 className="m-0 mb-1.5 text-h2 text-ink">{t('firstRun.own.title')}</h2>
            <p className="m-0 mb-3 text-body text-ink-3">{t('firstRun.own.text')}</p>
            <ol className="mb-4 ml-4 grid list-decimal gap-2 p-0 text-table text-ink-2 marker:text-ink-4">
              {OWN_STEPS.map((key) => (
                <li key={key} className="pl-1">
                  {t(`firstRun.own.steps.${key}`)}
                </li>
              ))}
            </ol>
            {syncFeature && (
              <p className="m-0 mb-4 text-table text-ink-3">{t('firstRun.own.points.devices')}</p>
            )}
            <Button
              variant="outline"
              className="mt-auto h-10 text-body"
              disabled={busy}
              onClick={() => enterWizard({ from: 'choice', path: 'new' })}
              data-testid="first-run-own-profile"
            >
              {t('firstRun.own.button')}
            </Button>
          </Card>
        </div>

        <p className="m-0 mt-5 flex items-center justify-center gap-1.5 text-caption font-500 text-ink-3">
          <Lock className="size-[13px]" aria-hidden />
          {t('firstRun.privacy')}
        </p>

        {/* Already using Moony: the wizard's own two ways in, as a shortcut */}
        <RestoreBackup fresh>
          {(pick, restoring) => (
            <p className="m-0 mt-2.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-caption font-500 text-ink-3">
              <span>
                {syncFeature
                  ? t('onboarding.welcome.otherDeviceLead')
                  : t('onboarding.welcome.restoreLead')}
              </span>
              {syncFeature && (
                <button
                  type="button"
                  className={TEXT_BUTTON}
                  disabled={busy || restoring}
                  onClick={() => enterWizard({ from: 'choice', path: 'join' })}
                  data-testid="first-run-join-sync"
                >
                  {t('onboarding.welcome.joinSync')}
                </button>
              )}
              <button
                type="button"
                className={TEXT_BUTTON}
                disabled={busy || restoring}
                onClick={pick}
                data-testid="first-run-restore-backup"
              >
                {t('onboarding.welcome.restoreBackup')}
              </button>
            </p>
          )}
        </RestoreBackup>
      </div>
      <div className="absolute inset-x-0 bottom-[18px] text-center text-micro font-500 text-ink-5">
        {version ? t('firstRun.meta', { version }) : null}
      </div>
    </section>
  );
}
