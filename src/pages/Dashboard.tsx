import { useMemo } from 'react';
import { useLocation } from 'wouter';
import { useTranslation } from 'react-i18next';
import { Landmark, Plus, Target, Wallet } from 'lucide-react';
import { useFormat } from '@/lib/use-format';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncFeature, useDeviceSyncStatus } from '@/hooks/use-device-sync';
import { useChartRange } from '@/hooks/use-chart-range';
import { useBankAccounts } from '@/hooks/use-bank-accounts';
import { useStatementHistorySpan } from '@/hooks/use-statement-history';
import { useFoldNaming } from '@/hooks/use-fold-naming';
import { useGreeting } from '@/hooks/use-greeting';
import {
  ASSET_CLASSES,
  type AssetClass,
  useNetWorthOverview,
} from '@/hooks/use-net-worth-overview';
import { useNetWorthJumpTip } from '@/hooks/use-net-worth-jump-tip';
import { useRecentMoves } from '@/hooks/use-recent-moves';
import type { JumpEvent } from '@/utils/net-worth-jumps';
import { syncIsOn } from '@/utils/safe-copy';
import {
  ADD_ACCOUNT_THEN_IMPORT_HREF,
  SET_LIMIT_HREF,
  addInvestmentHref,
  importStatementHref,
  importTarget,
  tracksMoney,
} from '@/utils/getting-started';
import { heroHistoryState } from '@/utils/hero-history';
import { CHART_PERIODS } from '@/utils/period';
import TimePeriodSelector from '@/components/cashflow/TimePeriodSelector';
import { PageHead, SectionHead } from '@/components/shell/PageHead';
import { HeroCard, HeroValue } from '@/components/common/HeroCard';
import { MoonyLineChart } from '@/components/charts/MoonyLineChart';
import { ChartLegend } from '@/components/charts/ChartLegend';
import { SeriesDot, Stat, StatSkeleton, Stats } from '@/components/common/Stat';
import { EmptyState } from '@/components/common/EmptyState';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { NoHistoryNote } from '@/components/dashboard/NoHistoryNote';
import { GettingStartedCard } from '@/components/dashboard/GettingStartedCard';
import { DemoWelcomeCard } from '@/components/dashboard/DemoWelcomeCard';
import { FirstItemRetry } from '@/components/dashboard/FirstItemRetry';
import { AllocationRing } from '@/components/dashboard/AllocationRing';
import { RecentMoves } from '@/components/dashboard/RecentMoves';
import { UpcomingCard } from '@/components/dashboard/UpcomingCard';
import { ConversionQualityNote } from '@/components/reports/ReportQualityNote';

export default function Dashboard() {
  const { t } = useTranslation('dashboard');
  const fold = useFoldNaming();
  const syncFeature = useDeviceSyncFeature();
  const { data: syncStatus } = useDeviceSyncStatus();
  const syncOn = syncIsOn(syncFeature, syncStatus);
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const fmt = useFormat();
  const { accounts } = useBankAccounts();
  // "Účty a cashflow" switched off: no "Volné prostředky" tile, the other two share the row
  const showFreeCash = tracksMoney(user?.menuPreferences);
  const [selectedPeriod, setSelectedPeriod] = useChartRange('overview');

  const greeting = useGreeting();
  const asOf = t('asOf', {
    date: fmt.date(new Date(), { day: 'numeric', month: 'long', year: 'numeric' }),
  });

  const {
    portfolioMetrics,
    reportCurrency,
    fxQuality,
    display,
    unknown,
    isCheckingPortfolio,
    isEmptyPortfolio,
    oldest,
    shortHistoryBase,
    hasHistory,
    historyReady,
    netWorthDelta,
    netWorthPct,
    assetsDelta,
    liabilitiesDelta,
    points,
    jumps,
  } = useNetWorthOverview(selectedPeriod);

  // Everything below is in the report currency the backend valued it in (ADR 0011)
  const money = (value: number) => fmt.money(value, reportCurrency, { decimals: 0 });
  const totalMoney = (value: number, isUnknown: boolean) => (isUnknown ? '—' : money(value));

  const changeLabel =
    shortHistoryBase === null
      ? t(`changePeriod.${selectedPeriod}`)
      : t('changeSince', {
          date: fmt.day(shortHistoryBase, {
            month: 'short',
            day: 'numeric',
            year:
              new Date(shortHistoryBase * 1000).getUTCFullYear() !== new Date().getUTCFullYear()
                ? 'numeric'
                : undefined,
          }),
        });

  // Insight: the asset class with the largest absolute contribution to the change
  const insight = useMemo(() => {
    if (!oldest || !hasHistory) return null;
    // An unknown net worth today has no change to explain
    if (unknown.netWorth) return null;
    const deltas: { cls: AssetClass | 'liabilities'; delta: number }[] = ASSET_CLASSES.map(
      (cls) => ({ cls, delta: display[cls] - oldest[cls] })
    );
    deltas.push({ cls: 'liabilities', delta: -(display.liabilities - oldest.liabilities) });
    const top = deltas.reduce((a, b) => (Math.abs(b.delta) > Math.abs(a.delta) ? b : a));
    const cls = t(`classes.${top.cls}`);
    if (netWorthPct > 0.005) return t('insight.up', { class: cls });
    if (netWorthPct < -0.005) return t('insight.down', { class: cls });
    return t('insight.flat', { class: cls });
    // display is rebuilt every render; its input is the metrics response
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oldest, hasHistory, netWorthPct, t, portfolioMetrics, unknown.netWorth]);

  // Loading keeps the hero as it always was; the note is only for a loaded, empty history
  const heroState = heroHistoryState({ ready: historyReady, hasHistory });
  const statementHistory = useStatementHistorySpan(points[0]?.t ?? null, heroState === 'chart');

  // The import button needs somewhere to land: only when money is tracked
  const importHref = tracksMoney(user?.menuPreferences)
    ? importStatementHref(importTarget(accounts.map((a) => a.id)))
    : null;

  const jumpTip = useNetWorthJumpTip(reportCurrency);

  const allocation = ASSET_CLASSES.map((cls) => ({
    key: cls,
    label: t(`cards.${cls}`),
    value: display[cls],
  }));

  const { moves, isLoading: movesLoading } = useRecentMoves(5);

  const tone = (delta: number) => (delta > 0 ? 'gain' : delta < 0 ? 'loss' : 'neutral');
  const signedMoney = (value: number) =>
    fmt.money(value, reportCurrency, { signed: true, decimals: 0 });

  // The demo profile's one-time welcome sits above the head (nothing outside the demo)
  const head = (
    <>
      <FirstItemRetry />
      <DemoWelcomeCard />
      <PageHead
        eyebrow={t('eyebrow')}
        title={greeting}
        description={asOf}
        actions={
          !isEmptyPortfolio && (
            <TimePeriodSelector
              value={selectedPeriod}
              onChange={setSelectedPeriod}
              options={CHART_PERIODS}
              size="lg"
              labels="long"
            />
          )
        }
      />
    </>
  );

  if (isCheckingPortfolio) {
    return (
      <>
        {head}
        <Card className="px-6 pb-4 pt-6">
          <div className="skeleton h-3 w-24" />
          <div className="skeleton mt-3 h-10 w-64" />
          <div className="skeleton mt-3 h-3 w-48" />
          <div className="skeleton mt-6 h-[220px] w-full" />
        </Card>
        <Stats columns={showFreeCash ? 3 : 2} className="mt-[15px]">
          <StatSkeleton />
          <StatSkeleton />
          {showFreeCash && <StatSkeleton />}
        </Stats>
      </>
    );
  }

  if (isEmptyPortfolio) {
    // Only the areas chosen in the wizard / Settings get a shortcut
    const investmentHref = addInvestmentHref(user?.menuPreferences);
    const money = tracksMoney(user?.menuPreferences);
    return (
      <>
        {head}
        <GettingStartedCard />
        <EmptyState
          icon={<Wallet />}
          title={t('empty.title')}
          description={
            money
              ? syncOn
                ? t('empty.descriptionSync')
                : t('empty.description')
              : syncOn
                ? t('empty.descriptionNoAccountsSync')
                : t('empty.descriptionNoAccounts')
          }
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {money && (
                <Button onClick={() => setLocation(ADD_ACCOUNT_THEN_IMPORT_HREF)}>
                  <Landmark />
                  {t('empty.addAccount')}
                </Button>
              )}
              {investmentHref && (
                <Button variant="outline" onClick={() => setLocation(investmentHref)}>
                  <Plus />
                  {t('empty.addInvestment')}
                </Button>
              )}
              {money && (
                <Button variant="outline" onClick={() => setLocation(SET_LIMIT_HREF)}>
                  <Target />
                  {t('empty.setBudget')}
                </Button>
              )}
            </div>
          }
        />
      </>
    );
  }

  return (
    <>
      {head}

      {/* Amounts the backend could not convert into the report currency (left out) */}
      <ConversionQualityNote quality={fxQuality} currency={reportCurrency} />

      {/* Getting started checklist (hides itself when done or dismissed) */}
      <GettingStartedCard />

      <HeroCard
        aside={
          heroState !== 'none' && (
            <p className="m-0 mt-0.5 max-w-[220px] text-right text-caption leading-[1.5] text-ink-4">
              {/* While loading the slot keeps its line, empty, so nothing jumps when the insight arrives */}
              {heroState === 'loading' ? '\u00a0' : insight}
            </p>
          )
        }
        chart={
          heroState !== 'none' ? (
            <>
              <MoonyLineChart<JumpEvent>
                points={points}
                zeroBaseline={selectedPeriod === 'All'}
                height={220}
                className="mt-[18px] -mx-1"
                formatValue={money}
                renderTip={(p) => ({ title: money(p.value), lines: [fmt.day(p.t)] })}
                events={jumps}
                renderEventTip={jumpTip}
              />
              {jumps.length > 0 && (
                <ChartLegend
                  items={[{ label: t('jumps.legend'), swatch: { kind: 'event', type: 'mark' } }]}
                />
              )}
              {statementHistory && (
                <p className="m-0 mt-2 text-micro text-ink-3">
                  {t('statementHistory', {
                    from: fmt.day(statementHistory.from),
                    to: fmt.day(statementHistory.to),
                  })}
                </p>
              )}
            </>
          ) : (
            <NoHistoryNote importHref={importHref} />
          )
        }
      >
        <HeroValue
          label={t('hero.label')}
          value={totalMoney(display.netWorth, unknown.netWorth)}
          tone={tone(netWorthDelta)}
          delta={
            hasHistory && !unknown.netWorth
              ? `${netWorthDelta >= 0 ? '↗' : '↘'} ${fmt.percent(netWorthPct, 1, { signed: true })}`
              : undefined
          }
          deltaNote={
            unknown.netWorth
              ? undefined
              : hasHistory
                ? `${signedMoney(netWorthDelta)} ${changeLabel}`
                : undefined
          }
        />
      </HeroCard>

      <Stats columns={showFreeCash ? 3 : 2} className="mt-[15px]">
        <Stat
          label={t('stats.totalAssets')}
          aside={<SeriesDot className="bg-s1" />}
          value={totalMoney(display.assets, unknown.assets)}
          note={
            unknown.assets
              ? undefined
              : hasHistory
                ? `${signedMoney(assetsDelta)} ${changeLabel}`
                : t('stats.noHistory')
          }
        />
        <Stat
          label={t('stats.totalLiabilities')}
          aside={<SeriesDot className="bg-s3" />}
          value={totalMoney(display.liabilities, unknown.liabilities)}
          note={
            unknown.liabilities
              ? undefined
              : !hasHistory
                ? t('stats.noHistory')
                : Math.abs(liabilitiesDelta) < 1
                  ? t('stats.unchanged')
                  : `${signedMoney(liabilitiesDelta)} ${changeLabel}`
          }
        />
        {showFreeCash && (
          <Stat
            label={t('stats.freeCash')}
            aside={<SeriesDot className="bg-s4" />}
            value={money(display.savings)}
            note={t('stats.freeCashNote')}
          />
        )}
      </Stats>

      <UpcomingCard />

      <div className="mt-9 grid grid-cols-[1.15fr_0.85fr] gap-[18px]">
        <section className="flex flex-col">
          <SectionHead title={t('allocation.title')} />
          {/* Stretches to the height of "Poslední pohyby"; the ring centers vertically */}
          <Card variant="flat" className="flex flex-1 items-center">
            <CardContent className="w-full pt-5">
              <AllocationRing
                size="lg"
                segments={allocation}
                centerLabel={t('allocation.center')}
                centerValue={fmt.number(display.assets, {
                  notation: 'compact',
                  maximumFractionDigits: 2,
                })}
                fold={fold}
                formatValue={money}
                formatPercent={(r) => fmt.percent(r, 0)}
              />
            </CardContent>
          </Card>
        </section>
        <section className="flex flex-col">
          <SectionHead title={t('moves.title')} />
          <Card variant="flat" className="flex-1">
            <CardContent className="pb-2 pt-2">
              <RecentMoves moves={moves} isLoading={movesLoading} />
            </CardContent>
          </Card>
        </section>
      </div>
    </>
  );
}
