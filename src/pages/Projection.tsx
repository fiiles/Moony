import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  Bitcoin,
  CreditCard,
  HomeIcon,
  Landmark,
  Settings2,
  TriangleAlert,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import type { ProjectionSettings } from '@shared/schema';
import { projectionApi } from '@/lib/tauri-api';
import { useAuth } from '@/hooks/use-auth';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import { useShellPage } from '@/components/shell/shell-context';
import { horizonAxisLabels, payoffIndex, roundMilestones } from '@/utils/projection-milestones';
import { toBand, weightedRate } from '@/utils/projection-band';
import { useProjectionRuns } from '@/hooks/use-projection-runs';
import {
  useProjectionSliderSave,
  useSaveProjectionSettings,
} from '@/hooks/use-projection-mutations';
import { translateApiError } from '@/lib/translate-api-error';
import { projectionEmptyOffers, type ProjectionOffer } from '@/utils/getting-started';
import { PageHead } from '@/components/shell/PageHead';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Segmented } from '@/components/ui/segmented';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { HeroCard, HeroValue } from '@/components/common/HeroCard';
import { SeriesDot, Stat, StatSkeleton, Stats } from '@/components/common/Stat';
import { EmptyState } from '@/components/common/EmptyState';
import { MoonyBandChart, type BandMilestone } from '@/components/charts/MoonyBandChart';
import { ChartLegend } from '@/components/charts/ChartLegend';
import { ProjectionParamsDialog } from '@/components/projection/ProjectionParamsDialog';
import { resolveClassParams } from '@/utils/projection-classes';
import { ProjectionControls } from '@/components/projection/ProjectionControls';
import {
  EMPTY_DRAFT,
  EMPTY_TRACK,
  contributionScale,
  draftAfterChange,
  endInteraction,
  overlaySettings,
  promptClass,
  resolveOpenClass,
  settleAfterSave,
  trackQueued,
  type SaveTrack,
  paramsOfShownRuns,
  projectionScreen,
  undoStillPress,
  type ControlClassKey,
  type ProjectionDraft,
  type InteractionEnd,
  type SliderChange,
} from '@/utils/projection-controls';
import { ProjectionPrompt } from '@/components/projection/ProjectionPrompt';
import { ConversionQualityNote } from '@/components/reports/ReportQualityNote';
import { cn } from '@/lib/utils';

const HORIZONS = ['5', '10', '20', '30'] as const;
type Horizon = (typeof HORIZONS)[number];
/**
 * Net-worth projection (design system §7 Outlook, prototype `projection.html`):
 * horizon segment, hero with the expected line, the ± 2 p.p. scenario band,
 * the dashed "today + contributions" reference and milestones, four stats,
 * the asset-class table, three scenarios and the parameters modal.
 */
export default function Projection() {
  const { t } = useTranslation('reports');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const { currencyCode, convert } = useCurrency();
  const { user } = useAuth();

  const [horizon, setHorizon] = useState<Horizon>('20');
  const [paramsOpen, setParamsOpen] = useState(false);
  const years = Number(horizon);
  const excludePersonalRE = user?.excludePersonalRealEstate ?? false;

  const { data: settings = [] } = useQuery<ProjectionSettings[]>({
    queryKey: ['projection-settings'],
    queryFn: () => projectionApi.getSettings(),
  });

  // Three runs of the same model: expected, and every active rate ± 2 p.p.
  // The unsaved slider rows. The ref is the source of truth for the handlers: Radix fires
  // `onValueChange` and `onValueCommit` in the same event for a key step.
  const draftRef = useRef<ProjectionDraft>(EMPTY_DRAFT);
  const [draft, setDraftState] = useState<ProjectionDraft>(EMPTY_DRAFT);
  const setDraft = (next: ProjectionDraft) => {
    draftRef.current = next;
    setDraftState(next);
  };
  const { runs, isLoading, fromDraft, draftFailed, shownDraft, loadFailed, loadError, reload } =
    useProjectionRuns({
      years,
      excludePersonalRealEstate: excludePersonalRE,
      draft: draft.rows,
    });
  const band = useMemo(() => (runs ? toBand(runs) : undefined), [runs]);
  const saveSettings = useSaveProjectionSettings();

  useShellPage({
    status: { text: t('projection.status', { date: fmt.date(new Date()) }), tone: 'neutral' },
  });

  // The dialog and the sliders both read the stored parameters with the unsaved rows over them
  const params = useMemo(
    () =>
      resolveClassParams(
        overlaySettings(settings, draft.rows),
        runs?.mid.calculatedDefaults ?? { savingsRate: 0, bondsRate: 0 }
      ),
    [settings, draft.rows, runs]
  );

  // The table and the weighted-return note read the parameters of the SHOWN runs; the panel and
  // the sliders stay on the live draft
  const shownParams = useMemo(
    () =>
      paramsOfShownRuns(
        settings,
        shownDraft,
        runs?.mid.calculatedDefaults ?? { savingsRate: 0, bondsRate: 0 }
      ),
    [settings, shownDraft, runs]
  );

  // Everything below is in the report currency the backend valued the projection in
  const reportCurrency = runs?.mid.currency ?? currencyCode;

  const [openChoice, setOpenChoice] = useState<ControlClassKey | null | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);

  // The saves handed to the saver (see SaveTrack): decides which outcomes count
  const trackRef = useRef<SaveTrack>(EMPTY_TRACK);
  const pointerDown = useRef(false);
  const queryClient = useQueryClient();
  // The stored rows read from the query cache, which the saving mutation has refetched before
  // it reports: a handler's closure may still hold the render from before the save
  const storedRows = () =>
    queryClient.getQueryData<ProjectionSettings[]>(['projection-settings']) ?? [];
  const settle = (end: InteractionEnd) => {
    if (end.action === 'clear') setDraft(end.draft);
    if (end.action === 'commit') sendDraft(end.draft);
  };
  const saveSlider = useProjectionSliderSave({
    onSaved: (save) => {
      const { outcome, end } = settleAfterSave(
        draftRef.current,
        trackRef.current,
        save,
        'saved',
        storedRows(),
        pointerDown.current
      );
      trackRef.current = outcome.track;
      setDraft(outcome.draft);
      settle(end);
      if (!outcome.showSaved) return;
      setSaved(true);
      window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setSaved(false), 1600);
    },
    onFailed: (save, error, mounted) => {
      const message = () =>
        toast.error(t('projection.controls.saveFailed'), {
          description:
            error instanceof Error || typeof error === 'string'
              ? translateApiError(error, tc)
              : undefined,
        });
      if (!mounted) {
        message();
        return;
      }
      const { outcome, end } = settleAfterSave(
        draftRef.current,
        trackRef.current,
        save,
        'failed',
        storedRows(),
        pointerDown.current
      );
      trackRef.current = outcome.track;
      setDraft(outcome.draft);
      settle(end);
      if (!outcome.notifyFailure) return;
      window.clearTimeout(savedTimer.current);
      setSaved(false);
      message();
    },
  });
  const sendDraft = (next: ProjectionDraft) => {
    trackRef.current = trackQueued(trackRef.current, next.generation);
    saveSlider({ rows: next.rows, generation: next.generation });
  };
  // Radix fires a key step's change and commit in either order; the same change counts once
  const applyChange = (key: ControlClassKey, change: SliderChange): ProjectionDraft => {
    const next = draftAfterChange(settings, draftRef.current, key, change, reportCurrency);
    setDraft(next);
    return next;
  };
  const commitChange = (key: ControlClassKey, change: SliderChange) => {
    sendDraft(applyChange(key, change));
  };
  // Pointer up or cancel, blur: Radix commits only a changed value, a drag back to the start
  // leaves a draft that nothing would clear. Runs after Radix's own pointer-up commit.
  const downRow = useRef<{
    key: ControlClassKey;
    before: ProjectionSettings | undefined;
    settledAtDown: number;
  } | null>(null);
  const interactionStarted = (key: ControlClassKey) => {
    pointerDown.current = true;
    downRow.current = {
      key,
      before: draftRef.current.rows.find((r) => r.assetType === key),
      settledAtDown: trackRef.current.settled,
    };
  };
  const interactionEnded = (kind: 'pointer' | 'blur', still?: boolean) => {
    if (kind === 'pointer') {
      pointerDown.current = false;
      const down = downRow.current;
      downRow.current = null;
      // A click on a thumb without a drag changes and saves nothing
      if (still && down) {
        setDraft(undoStillPress(draftRef.current, down.key, down, trackRef.current));
      }
    }
    settle(endInteraction(draftRef.current, trackRef.current, storedRows(), pointerDown.current));
  };
  // A pointer released outside the page, a swallowed pointer-up or a lost window focus must not
  // leave the flag set: the window settles it once (listeners added once, removed on unmount)
  const endedRef = useRef(interactionEnded);
  useEffect(() => {
    endedRef.current = interactionEnded;
  });
  useEffect(() => {
    // Deferred past the slider's own end, so a click's change is dropped before this settles
    const reset = () =>
      window.setTimeout(() => {
        if (pointerDown.current) endedRef.current('pointer');
      }, 0);
    window.addEventListener('pointerup', reset);
    window.addEventListener('pointercancel', reset);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('pointerup', reset);
      window.removeEventListener('pointercancel', reset);
      window.removeEventListener('blur', reset);
    };
  }, []);
  const target = promptClass(params);
  // After a pick the prompt stays until the first draft result arrives (fromDraft), then the
  // chart replaces it; the focus has gone to the slider the pick set, not to a removed button.
  const pick = (amount: number) => {
    if (!target) return;
    setOpenChoice(target);
    commitChange(target, { field: 'contribution', value: amount, currency: reportCurrency });
    requestAnimationFrame(() =>
      document.getElementById(`projection-${target}-contribution`)?.focus()
    );
  };
  const money = (v: number) => fmt.money(v, reportCurrency, { decimals: 0 });
  const short = (v: number) => fmt.money(v, reportCurrency, { compact: true });
  const signed = (v: number) => fmt.money(v, reportCurrency, { decimals: 0, signed: true });

  const timeline = useMemo(() => band?.timeline ?? [], [band]);

  // A stored contribution in the report currency; null while no quote converts it (the
  // projection leaves it out as well)
  const contributionInReport = (p: { contribution: number; contributionCurrency: string }) =>
    p.contribution > 0 && p.contributionCurrency
      ? convert(p.contribution, p.contributionCurrency, reportCurrency)
      : 0;
  const points = band?.points ?? [];

  const yearOf = (index: number) =>
    timeline[index] ? fmt.day(timeline[index].date, { year: 'numeric' }) : '';

  const payoff = useMemo(
    () =>
      payoffIndex(timeline.map((p) => ({ value: p.netWorth, liabilities: p.totalLiabilities }))),
    [timeline]
  );
  const milestones = useMemo<BandMilestone[]>(() => {
    const list: BandMilestone[] = [];
    if (payoff !== null) {
      list.push({
        x: payoff,
        title: t('projection.milestones.payoff'),
        lines: [t('projection.milestones.payoffLine', { year: yearOf(payoff) })],
      });
    }
    for (const m of roundMilestones(
      timeline.map((p) => p.netWorth),
      payoff !== null ? [payoff] : []
    )) {
      list.push({
        x: m.index,
        title: short(m.value),
        lines: [t('projection.milestones.roundLine', { year: yearOf(m.index) })],
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeline, payoff, fmt.locale]);

  const head = (
    <PageHead
      eyebrow={t('projection.eyebrow')}
      title={t('projection.title')}
      description={t('projection.subtitle')}
      actions={
        <>
          <Segmented
            size="lg"
            value={horizon}
            onValueChange={setHorizon}
            options={HORIZONS.map((h) => ({
              value: h,
              label: t('projection.horizon', { count: Number(h) }),
            }))}
          />
          <Button variant="outline" onClick={() => setParamsOpen(true)}>
            <Settings2 />
            {t('projection.params')}
          </Button>
        </>
      }
    />
  );

  const dialog = (
    <ProjectionParamsDialog
      open={paramsOpen}
      onOpenChange={setParamsOpen}
      params={params}
      onSave={(next) =>
        saveSettings.mutate(next, {
          onSuccess: () => {
            toast.success(t('projection.dialog.saved'));
            setParamsOpen(false);
          },
          onError: (error) => toast.error(error.message),
        })
      }
      isPending={saveSettings.isPending}
    />
  );

  const screen = projectionScreen({
    isLoading,
    loadFailed,
    mid: runs?.mid,
    fromDraft,
    draftFailed,
    target,
  });
  if (screen === 'loading' || screen === 'error' || !runs || !band) {
    return (
      <>
        {head}
        <>
          {screen === 'error' ? (
            <EmptyState
              icon={<TriangleAlert />}
              title={t('projection.loadError.title')}
              descriptionClassName="whitespace-pre-line"
              description={[
                loadError instanceof Error || typeof loadError === 'string'
                  ? translateApiError(loadError, tc)
                  : '',
                t('projection.loadError.hint'),
              ]
                .filter(Boolean)
                .join('\n')}
              action={
                <Button variant="outline" onClick={reload}>
                  {t('projection.loadError.retry')}
                </Button>
              }
            />
          ) : (
            <Stats columns={4}>
              <StatSkeleton />
              <StatSkeleton />
              <StatSkeleton />
              <StatSkeleton />
            </Stats>
          )}
        </>
        {dialog}
      </>
    );
  }

  const first = timeline[0];
  const last = timeline[timeline.length - 1];
  const { today, projected, contributions, monthlyContribution, lastLo, lastHi, delta, returns } =
    band;

  // Nothing to project: no assets, no liabilities and no configured contributions. The buttons
  // lead only to pages of areas the person tracks (never bank accounts with the area off).
  const emptyOffers = projectionEmptyOffers(user?.menuPreferences);
  const emptyOffer: Record<ProjectionOffer, { href: string; label: string; Icon: LucideIcon }> = {
    bankAccounts: {
      href: '/bank-accounts',
      label: t('projection.empty.bankAccounts'),
      Icon: Landmark,
    },
    stocks: { href: '/stocks', label: t('projection.empty.stocks'), Icon: TrendingUp },
    crypto: { href: '/crypto', label: t('projection.empty.crypto'), Icon: Bitcoin },
    realEstate: { href: '/real-estate', label: t('projection.empty.realEstate'), Icon: HomeIcon },
    loans: { href: '/loans', label: t('projection.empty.loans'), Icon: CreditCard },
  };
  if (screen === 'empty') {
    return (
      <>
        {head}
        <>
          <EmptyState
            icon={<TrendingUp />}
            title={t('projection.empty.title')}
            description={t('projection.empty.description')}
            action={
              emptyOffers.length > 0 ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {emptyOffers.map((offer, index) => {
                    const { href, label, Icon } = emptyOffer[offer];
                    return (
                      <Button key={offer} asChild variant={index === 0 ? 'default' : 'outline'}>
                        <Link href={href}>
                          {index === 0 && <Icon />}
                          {label}
                        </Link>
                      </Button>
                    );
                  })}
                </div>
              ) : undefined
            }
          />
        </>
        {dialog}
      </>
    );
  }

  if (screen === 'prompt') {
    const targetLabelKey = params.find((p) => p.cls.key === target)?.cls.labelKey ?? 'savings';
    return (
      <>
        {head}
        <>
          <ConversionQualityNote quality={runs.mid.fxQuality} currency={reportCurrency} />
          <div className="grid items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_320px]">
            <HeroCard
              chart={
                <ProjectionPrompt
                  years={years}
                  scale={contributionScale(reportCurrency, convert)}
                  classLabel={t(`projection.categories.${targetLabelKey}`)}
                  onPick={pick}
                  onOpenParams={() => setParamsOpen(true)}
                />
              }
            >
              <HeroValue
                label={t('projection.prompt.heroLabel')}
                value={money(today)}
                deltaNote={t('projection.prompt.heroNote')}
              />
            </HeroCard>
            <ProjectionControls
              params={params}
              today={first}
              reportCurrency={reportCurrency}
              open={resolveOpenClass(openChoice, params, first)}
              onOpenChange={setOpenChoice}
              onChange={applyChange}
              onCommit={commitChange}
              onInteractionStart={interactionStarted}
              onInteractionEnd={interactionEnded}
              saved={saved}
              draftFailed={draftFailed}
            />
          </div>
        </>
        {dialog}
      </>
    );
  }

  const share = (part: number) => (delta > 0 ? fmt.percent(part / delta, 0) : null);

  // Weighted expected return over today's active holdings
  const expectedReturn = weightedRate(shownParams, first);

  const startYear = new Date().getUTCFullYear();
  const activeCount = shownParams.filter((p) => p.enabled).length;
  const scenarios = [
    { key: 'pessimistic', value: lastLo, expected: false },
    { key: 'expected', value: projected, expected: true },
    { key: 'optimistic', value: lastHi, expected: false },
  ] as const;
  const scenarioMax = Math.max(lastHi, projected, lastLo, 1);

  return (
    <>
      {head}
      <>
        <ConversionQualityNote quality={runs.mid.fxQuality} currency={reportCurrency} />

        <div className="grid items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_320px]">
          <HeroCard
            aside={
              <HeroValue
                compact
                label={t('projection.hero.today')}
                value={money(today)}
                deltaNote={t('projection.hero.weightedReturn', {
                  rate: fmt.percent(expectedReturn / 100, 1),
                })}
              />
            }
            chart={
              <>
                <MoonyBandChart
                  className="-mx-1 mt-[18px]"
                  points={points}
                  height={230}
                  formatValue={money}
                  axisLabels={horizonAxisLabels(startYear, years, tc('charts.today'))}
                  milestones={milestones}
                  renderTip={(p) => ({
                    title: money(p.value),
                    lines: [
                      t('projection.tip.scenarios', {
                        year: yearOf(p.x),
                        lo: short(p.lo),
                        hi: short(p.hi),
                      }),
                      t('projection.tip.assetsLiabilities', {
                        assets: short(timeline[p.x]?.totalAssets ?? 0),
                        liabilities: short(timeline[p.x]?.totalLiabilities ?? 0),
                      }),
                    ],
                  })}
                />
                <ChartLegend
                  items={[
                    { label: t('projection.legend.expected'), swatch: { kind: 'line' } },
                    {
                      label: t('projection.legend.band'),
                      swatch: { kind: 'block', color: 'var(--s4)' },
                    },
                    { label: t('projection.legend.base'), swatch: { kind: 'dash' } },
                    { label: t('projection.legend.milestone'), swatch: { kind: 'ring' } },
                  ]}
                />
              </>
            }
          >
            <HeroValue
              label={t('projection.hero.label', { count: years })}
              value={money(projected)}
              tone={delta >= 0 ? 'gain' : 'loss'}
              delta={`${delta >= 0 ? '↗' : '↘'} ${signed(delta)}`}
              deltaNote={t('projection.hero.deltaNote', { lo: short(lastLo), hi: short(lastHi) })}
            />
          </HeroCard>
          <ProjectionControls
            params={params}
            today={first}
            reportCurrency={reportCurrency}
            open={resolveOpenClass(openChoice, params, first)}
            onOpenChange={setOpenChoice}
            onChange={applyChange}
            onCommit={commitChange}
            onInteractionStart={interactionStarted}
            onInteractionEnd={interactionEnded}
            saved={saved}
            draftFailed={draftFailed}
          />
        </div>

        <Stats columns={4} className="mt-[17px]">
          <Stat
            label={t('projection.stats.contributions', { count: years })}
            value={money(contributions)}
            note={
              share(contributions)
                ? t('projection.stats.contributionsNote', {
                    monthly: money(monthlyContribution),
                    share: share(contributions),
                  })
                : t('projection.stats.contributionsNoteNoShare', {
                    monthly: money(monthlyContribution),
                  })
            }
          />
          <Stat
            label={t('projection.stats.growth')}
            value={signed(returns)}
            tone={returns > 0 ? 'gain' : returns < 0 ? 'loss' : 'neutral'}
            noteTone="neutral"
            note={
              share(returns)
                ? t('projection.stats.growthNote', { share: share(returns) })
                : t('projection.stats.growthNoteNoShare')
            }
          />
          <Stat
            label={t('projection.stats.assets', { count: years })}
            value={money(last?.totalAssets ?? 0)}
            note={t('projection.stats.assetsNote', { amount: money(first?.totalAssets ?? 0) })}
          />
          <Stat
            label={t('projection.stats.liabilities', { count: years })}
            value={money(last?.totalLiabilities ?? 0)}
            note={
              (first?.totalLiabilities ?? 0) === 0
                ? t('projection.stats.noLiabilities')
                : payoff !== null
                  ? t('projection.stats.paidOff', { year: yearOf(payoff) })
                  : t('projection.stats.remaining')
            }
          />
        </Stats>

        <div className="grid grid-cols-[1.5fr_0.5fr] items-start gap-[18px]">
          <Card variant="table">
            <CardHeader>
              <div>
                <CardTitle>{t('projection.table.title')}</CardTitle>
                <CardDescription>{t('projection.table.sub')}</CardDescription>
              </div>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[28%]">{t('projection.table.class')}</TableHead>
                  <TableHead className="text-right">{t('projection.table.today')}</TableHead>
                  <TableHead className="text-right">{t('projection.table.growth')}</TableHead>
                  <TableHead className="text-right">{t('projection.table.contribution')}</TableHead>
                  <TableHead className="text-right">
                    {t('projection.table.at', { count: years })}
                  </TableHead>
                  <TableHead className="w-[10%] text-right">
                    {t('projection.table.share')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shownParams.map((p) => {
                  const now = first?.[p.cls.field] ?? 0;
                  const then = last?.[p.cls.field] ?? 0;
                  const totalThen = last?.totalAssets ?? 0;
                  return (
                    <TableRow
                      key={p.cls.key}
                      className={cn('h-[50px]', !p.enabled && 'text-ink-4')}
                    >
                      <TableCell>
                        <span className="inline-flex items-center gap-2">
                          <SeriesDot className="size-2" color={p.cls.color} />
                          <b
                            className={cn(
                              'text-caption font-650',
                              p.enabled ? 'text-ink' : 'text-ink-4'
                            )}
                          >
                            {t(`projection.categories.${p.cls.labelKey}`)}
                          </b>
                          {!p.enabled && (
                            <Badge variant="outline">{t('projection.table.excluded')}</Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="text-right num">{money(now)}</TableCell>
                      <TableCell className="text-right num">
                        {p.enabled ? fmt.percent(p.rate / 100, 1) : '—'}
                      </TableCell>
                      <TableCell className="text-right num">
                        {p.enabled && p.contribution > 0 ? (
                          (() => {
                            const converted = contributionInReport(p);
                            // No quote: the stored amount stays visible in its own currency
                            return converted !== null
                              ? money(converted)
                              : fmt.money(p.contribution, p.contributionCurrency, { decimals: 0 });
                          })()
                        ) : (
                          <span className="text-ink-5">—</span>
                        )}
                      </TableCell>
                      <TableCell className={cn('text-right font-650 num', p.enabled && 'text-ink')}>
                        {money(then)}
                      </TableCell>
                      <TableCell className="text-right num">
                        {fmt.percent(totalThen > 0 ? then / totalThen : 0, 0)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <div className="flex items-center justify-between gap-4 border-t border-line px-[14px] py-3 text-micro font-500 text-ink-4">
              <span className="num">
                {t('projection.table.classes', { count: shownParams.length })} ·{' '}
                {t('projection.table.active', { count: activeCount })} ·{' '}
                {t('projection.table.assetsAt', {
                  count: years,
                  amount: money(last?.totalAssets ?? 0),
                })}
              </span>
              <span>{t('projection.table.loansNote')}</span>
            </div>
          </Card>

          <Card variant="flat">
            <CardHeader className="pb-1.5">
              <div>
                <CardTitle className="text-[16px]">{t('projection.scenarios.title')}</CardTitle>
                <CardDescription>{t('projection.scenarios.sub', { count: years })}</CardDescription>
              </div>
            </CardHeader>
            <div className="grid gap-[14px] px-[21px] pb-5 pt-[10px]">
              {scenarios.map((s) => (
                <div
                  key={s.key}
                  className="grid grid-cols-[110px_1fr_auto] items-center gap-3 text-table text-ink-2"
                >
                  <span>
                    {t(`projection.scenarios.${s.key}`)}
                    <small className="block text-micro font-500 text-ink-4">
                      {t(`projection.scenarios.${s.key}Note`)}
                    </small>
                  </span>
                  <div className="h-2 overflow-hidden rounded-[4px] bg-well-3">
                    <i
                      className={cn('block h-full rounded-[4px]', s.expected ? 'bg-s1' : 'bg-s3')}
                      style={{ width: `${Math.max(0, (s.value / scenarioMax) * 100)}%` }}
                    />
                  </div>
                  <b className="font-650 text-ink num">{short(s.value)}</b>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </>
      {dialog}
    </>
  );
}
