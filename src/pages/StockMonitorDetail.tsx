import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useRoute } from 'wouter';
import { Trans, useTranslation } from 'react-i18next';
import { Eye, Plus, RefreshCw } from 'lucide-react';
import { currencyDecimals, priceDecimals, type CurrencyCode } from '@shared/currencies';
import type { InvestmentTransaction } from '@shared/schema';
import { investmentsApi } from '@/lib/tauri-api';
import { exchangeName } from '@/utils/exchange-names';
import { useFormat } from '@/lib/use-format';
import { useCurrency } from '@/lib/currency';
import { useShellPage } from '@/components/shell/shell-context';
import { useStockMonitorDetail, useStockPriceRange } from '@/hooks/use-stock-monitor';
import { useStockMonitorMutations } from '@/hooks/use-stock-monitor-mutations';
import {
  CHART_PERIODS,
  changeFromReference,
  dayChange,
  formatMarketCap,
  formatNativePrice,
  percentFromFraction,
  sessionDayBeforeToday,
  SESSION_DAY_FORMAT,
  closestTarget,
  watchTargets,
  type ChartPeriod,
  type WatchTarget,
} from '@/utils/stock-monitor';
import type { ChartEvent, EventCluster } from '@/utils/chart-scale';
import { positionTradeEvents, type PositionTradeEvent } from '@/utils/trade-events';
import { sessionStarts, tradingAxis, withLivePrice } from '@/utils/trading-axis';
import { BackLink, PageHead } from '@/components/shell/PageHead';
import { InstrumentHeadLogo } from '@/components/common/AssetLogo';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { Chip } from '@/components/ui/chip';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { HeroCard, HeroValue } from '@/components/common/HeroCard';
import { Stat, StatSkeleton, Stats } from '@/components/common/Stat';
import { EmptyState } from '@/components/common/EmptyState';
import { ConfirmDeleteDialog } from '@/components/common/ConfirmDeleteDialog';
import { MoonyLineChart } from '@/components/charts/MoonyLineChart';
import { ChartLegend } from '@/components/charts/ChartLegend';
import { AXIS_WIDTH } from '@/components/charts/ChartAxis';
import { StockNotesCard } from '@/components/stock-monitor/StockNotesCard';
import { RangeWithLabels } from '@/components/stock-monitor/RangeBar';
import {
  TargetPriceDialog,
  type TargetPriceTarget,
} from '@/components/stock-monitor/TargetPriceDialog';
import { AddInvestmentModal } from '@/components/stocks/AddInvestmentModal';
import { cn } from '@/lib/utils';

const DAY = 86_400;

/** The watch-start ring and, when switched on, the buys and sells of the held position. */
type MonitorEvent = ChartEvent | PositionTradeEvent<InvestmentTransaction>;

const SHOW_TRADES_KEY = 'moony.stockMonitor.showTrades';

/** `localStorage` can throw on access (blocked storage); the switch then starts off and forgets. */
function readShowTrades(): boolean {
  try {
    return window.localStorage.getItem(SHOW_TRADES_KEY) === '1';
  } catch {
    return false;
  }
}

function writeShowTrades(on: boolean) {
  try {
    window.localStorage.setItem(SHOW_TRADES_KEY, on ? '1' : '0');
  } catch {
    // Remembering the switch is a convenience only.
  }
}

/**
 * ▲ buy and ▽ sell for the chip that switches the trade marks on; drawn in the
 * chip's text color so they stay legible on its light and dark material.
 */
function TradeGlyphs() {
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden>
      <svg viewBox="0 0 10 10">
        <polygon points="5,0 10,10 0,10" fill="currentColor" />
      </svg>
      <svg viewBox="0 0 10 10">
        <polygon
          points="0.75,0.75 9.25,0.75 5,9.25"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      </svg>
    </span>
  );
}

/** Chart range that surely contains the day the stock was followed. */
function periodCovering(followedAt: number): ChartPeriod {
  const age = (Date.now() / 1000 - followedAt) / DAY;
  if (age <= 28) return '1M';
  if (age <= 180) return '6M';
  if (age <= 365) return '1Y';
  if (age <= 5 * 365) return '5Y';
  return 'MAX';
}

/**
 * Watched stock detail (design system §7 Watchlist, prototype
 * `stock-monitor-detail.html`): native price hero with the target line and
 * the watch-start marker, four stats with the 52-week range bar, markdown
 * notes, key data and the change since the stock was followed.
 */
export default function StockMonitorDetail() {
  const { t } = useTranslation('stockMonitor');
  const { t: tc } = useTranslation('common');
  const { t: ts } = useTranslation('stocks');
  const fmt = useFormat();
  const locale = fmt.locale;
  const { currencyCode } = useCurrency();
  const [, params] = useRoute('/stock-monitor/:ticker');
  const ticker = params?.ticker ? decodeURIComponent(params.ticker) : undefined;

  const { data: detail, isLoading, isError } = useStockMonitorDetail(ticker);
  const {
    followMutation,
    unfollowMutation,
    targetsMutation,
    notesMutation,
    refreshDetailMutation,
  } = useStockMonitorMutations();

  const [period, setPeriod] = useState<ChartPeriod>('6M');
  const [target, setTarget] = useState<TargetPriceTarget | null>(null);
  const [confirmUnfollow, setConfirmUnfollow] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [showTrades, setShowTrades] = useState(readShowTrades);
  const toggleShowTrades = () =>
    setShowTrades((on) => {
      writeShowTrades(!on);
      return !on;
    });

  const { data: range = [], isLoading: rangeLoading } = useStockPriceRange(ticker, period);
  const followedAt = detail?.followedAt ?? null;
  const sincePeriod = followedAt ? periodCovering(followedAt) : period;
  const { data: sinceRange = [] } = useStockPriceRange(
    followedAt ? ticker : undefined,
    sincePeriod
  );

  const name = detail?.longName ?? detail?.shortName ?? detail?.ticker ?? ticker ?? '';
  const currency = detail?.currency ?? null;
  const current = parseFloat(detail?.currentPrice ?? '');
  const prevClose = parseFloat(detail?.previousClose ?? '');
  const currentValue = isFinite(current) ? current : null;
  // The buy and the sell target (spec 2026-12-18-watch-buy-sell-targets-design §5).
  const targets = watchTargets(
    currentValue,
    detail?.buyTargetPrice ?? null,
    detail?.sellTargetPrice ?? null
  );
  const hasTarget = targets.length > 0;
  const closest = closestTarget(targets);
  const other = targets.find((x) => x !== closest) ?? null;
  const arrow = (x: WatchTarget) => (x.kind === 'buy' ? '↓' : '↑');
  const low = parseFloat(detail?.fiftyTwoWeekLow ?? '');
  const high = parseFloat(detail?.fiftyTwoWeekHigh ?? '');
  const fetchedAt = detail?.priceFetchedAt ?? null;

  useShellPage({
    crumb: detail ? name : undefined,
    status:
      fetchedAt != null
        ? { text: t('status.updatedShort', { time: fmt.time(fetchedAt) }), tone: 'fresh' }
        : undefined,
  });

  const price = (v: number) => formatNativePrice(v, currency, locale, currencyCode);
  const plain = (n: number) => {
    const d = currencyDecimals(currency);
    return fmt.number(n, { minimumFractionDigits: d, maximumFractionDigits: d });
  };
  const intraday = period === '1D' || period === '5D';

  const points = useMemo(
    () =>
      withLivePrice(
        range.map((p) => ({ t: p.timestamp, value: p.price })),
        current,
        fetchedAt ?? Math.floor(Date.now() / 1000)
      ),
    [range, current, fetchedAt]
  );

  // Intraday (1D, 5D) the chart runs on trading time, as Google Finance does: nights,
  // weekends and lunch breaks shrink to one bar instead of a flat line across them.
  const axis = useMemo(
    () => (intraday ? tradingAxis(points.map((p) => p.t)) : null),
    [intraday, points]
  );
  const realT = (x: number) => (axis ? axis.fromAxis(x) : x);
  const chartPoints = useMemo(
    () => (axis ? points.map((p) => ({ ...p, t: axis.toAxis(p.t) })) : points),
    [axis, points]
  );

  const watchEvents = useMemo<ChartEvent[]>(
    () =>
      followedAt && points.length > 0 && points[0].t <= followedAt
        ? [{ id: 'watch-start', t: followedAt, type: 'expense' }]
        : [],
    [followedAt, points]
  );

  // Same query as the position page, so its mutations refresh these marks too.
  const heldId = detail?.heldInvestmentId ?? null;
  const { data: transactions } = useQuery<InvestmentTransaction[]>({
    queryKey: ['investment-transactions', heldId],
    queryFn: () => investmentsApi.getTransactions(heldId!),
    enabled: !!heldId,
  });
  const tradeEvents = useMemo(() => positionTradeEvents(transactions ?? []), [transactions]);
  const chartEvents = useMemo<MonitorEvent[]>(() => {
    const events = showTrades ? [...watchEvents, ...tradeEvents] : watchEvents;
    return axis ? events.map((e) => ({ ...e, t: axis.toAxis(e.t) })) : events;
  }, [showTrades, watchEvents, tradeEvents, axis]);

  const priceAt = (series: { timestamp: number; price: number }[], at: number) => {
    if (series.length === 0) return null;
    let best = series[0];
    for (const p of series)
      if (Math.abs(p.timestamp - at) < Math.abs(best.timestamp - at)) best = p;
    return best.price;
  };
  const watchPrice = followedAt ? priceAt(sinceRange, followedAt) : null;

  const periodStart = points[0]?.value;
  const periodChange =
    periodStart !== undefined && isFinite(current)
      ? changeFromReference(current, periodStart)
      : null;
  const today = dayChange(detail?.currentPrice ?? null, detail?.previousClose ?? null);
  const sessionDayStart = sessionDayBeforeToday(detail?.priceDate);
  const sessionDay = sessionDayStart === null ? null : fmt.day(sessionDayStart, SESSION_DAY_FORMAT);

  const periodLabel = (p: ChartPeriod) =>
    p === '1Y' ? tc('periods.1Y') : p === '5Y' ? tc('periods.5Y') : p === 'MAX' ? 'Max' : p;

  // Intraday axis: five evenly spaced times for 1D, each session's day at its start for 5D
  const intradayLabels = useMemo(() => {
    if (!axis || chartPoints.length < 2) return [];
    const x0 = chartPoints[0].t;
    const x1 = chartPoints[chartPoints.length - 1].t;
    if (x1 <= x0) return [];
    if (period === '1D') {
      return Array.from({ length: 5 }, (_, i) => ({
        at: i / 4,
        label: fmt.time(axis.fromAxis(x0 + ((x1 - x0) * i) / 4)),
      }));
    }
    const labels: { at: number; label: string }[] = [];
    for (const i of sessionStarts(points.map((p) => p.t))) {
      const at = (chartPoints[i].t - x0) / (x1 - x0);
      // A session too close to the previous label (a short one) stays unnamed.
      if (labels.length > 0 && at - labels[labels.length - 1].at < 0.1) continue;
      labels.push({
        at,
        label: fmt.date(new Date(points[i].t * 1000), { day: 'numeric', month: 'numeric' }),
      });
    }
    return labels;
  }, [axis, chartPoints, points, period, fmt]);

  const openTarget = () =>
    detail &&
    setTarget({
      ticker: detail.ticker,
      currency: detail.currency,
      currentPrice: detail.currentPrice,
      fiftyTwoWeekLow: detail.fiftyTwoWeekLow,
      fiftyTwoWeekHigh: detail.fiftyTwoWeekHigh,
      buyTargetPrice: detail.buyTargetPrice,
      sellTargetPrice: detail.sellTargetPrice,
    });

  if (isError) {
    return (
      <>
        <BackLink href="/stock-monitor">{t('detail.back')}</BackLink>
        <EmptyState icon={<Eye />} title={t('detail.noData')} description={ticker ?? ''} />
      </>
    );
  }

  if (isLoading || !detail) {
    return (
      <>
        <BackLink href="/stock-monitor">{t('detail.back')}</BackLink>
        <PageHead title={ticker ?? ''} />
        <Stats>
          <StatSkeleton />
          <StatSkeleton />
          <StatSkeleton />
          <StatSkeleton />
        </Stats>
      </>
    );
  }

  const dividendPct = percentFromFraction(detail.trailingDividendYield);
  const dividendPerShare =
    dividendPct !== null && isFinite(current) ? (current * dividendPct) / 100 : null;
  const marketCap = formatMarketCap(detail.marketCap, currency, locale, currencyCode);
  const peRatio = parseFloat(detail.peRatio ?? '');
  const sinceDays = followedAt
    ? Math.max(0, Math.floor((Date.now() / 1000 - followedAt) / DAY))
    : 0;
  const sinceChange =
    watchPrice !== null && isFinite(current) ? changeFromReference(current, watchPrice) : null;

  const eventTip = (cluster: EventCluster<MonitorEvent>) => {
    if (cluster.events.length > 1) {
      const first = realT(cluster.events[0].t);
      const last = realT(cluster.events[cluster.events.length - 1].t);
      return {
        title: ts('detail.events.cluster', { count: cluster.events.length }),
        lines: [first === last ? fmt.day(first) : `${fmt.day(first)} – ${fmt.day(last)}`],
      };
    }
    const event = cluster.events[0];
    if ('tx' in event) {
      const { tx } = event;
      const qty = Number(tx.quantity) || 0;
      const paid = Number(tx.pricePerUnit) || 0;
      const cur = (tx.currency || currency || currencyCode) as CurrencyCode;
      return {
        title: ts(tx.type === 'sell' ? 'detail.events.sell' : 'detail.events.buy', {
          quantity: `${fmt.number(qty, { maximumFractionDigits: 4 })} ${ts('table.unit')}`,
          price: fmt.money(paid, cur, { decimals: priceDecimals(paid, cur) }),
        }),
        lines: [
          `${fmt.day(tx.transactionDate)} · ${ts('detail.events.total', { amount: fmt.money(qty * paid, cur) })}`,
        ],
      };
    }
    return {
      title: t('detail.legend.watchStart'),
      lines: [
        [
          fmt.day(realT(cluster.t)),
          watchPrice !== null ? price(watchPrice) : null,
          hasTarget
            ? targets
                .map(
                  (x) => `${arrow(x)} ${t('detail.watchStartTarget', { price: price(x.price) })}`
                )
                .join(' · ')
            : null,
        ]
          .filter(Boolean)
          .join(' · '),
      ],
    };
  };

  const kv: { label: string; value: string | null }[] = [
    { label: t('detail.kv.previousClose'), value: isFinite(prevClose) ? price(prevClose) : null },
    {
      label:
        sessionDay === null
          ? t('detail.kv.changeToday')
          : t('detail.kv.changeOn', { day: sessionDay }),
      value: today
        ? formatNativePrice(today.abs, currency, locale, currencyCode, undefined, true)
        : null,
    },
    { label: t('detail.kv.low'), value: isFinite(low) ? price(low) : null },
    { label: t('detail.kv.high'), value: isFinite(high) ? price(high) : null },
    { label: t('detail.kv.marketCap'), value: marketCap },
    {
      label: t('detail.kv.pe'),
      value: isFinite(peRatio) ? fmt.number(peRatio, { maximumFractionDigits: 1 }) : null,
    },
    {
      label: t('detail.kv.dividend'),
      value: dividendPct !== null ? fmt.percent(dividendPct / 100, 2) : null,
    },
    {
      label: t('detail.kv.exchange'),
      value: detail.exchange ? exchangeName(detail.exchange) : null,
    },
    { label: t('detail.kv.updated'), value: fetchedAt != null ? fmt.dateTime(fetchedAt) : null },
  ];

  return (
    <>
      <BackLink href="/stock-monitor">{t('detail.back')}</BackLink>
      <PageHead
        eyebrow={
          [detail.ticker, detail.exchange ? exchangeName(detail.exchange) : null, currency].filter(
            Boolean
          ) as string[]
        }
        title={name}
        logo={<InstrumentHeadLogo ticker={detail.ticker} type="stock" className="size-10" />}
        description={
          detail.followed
            ? `${followedAt ? t('detail.followedSince', { date: fmt.day(followedAt) }) : ''}${followedAt ? ' · ' : ''}${
                detail.isHeld ? t('detail.held') : t('detail.notHeld')
              }`
            : t('detail.notFollowedShort')
        }
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => refreshDetailMutation.mutate(detail.ticker)}
              loading={refreshDetailMutation.isPending}
              data-testid="refresh-detail"
            >
              <RefreshCw />
              {t('actions.refreshShort')}
            </Button>
            {detail.followed && (
              <Button variant="outline" onClick={openTarget}>
                {hasTarget ? t('actions.editTargets') : t('actions.setTargets')}
              </Button>
            )}
            {detail.isHeld && detail.heldInvestmentId ? (
              <Button variant="outline" asChild>
                <Link href={`/stocks/${detail.heldInvestmentId}`}>
                  {t('actions.openInPortfolio')}
                </Link>
              </Button>
            ) : (
              <Button
                variant={detail.followed ? 'default' : 'outline'}
                onClick={() => setBuyOpen(true)}
              >
                <Plus />
                {t('actions.buy')}
              </Button>
            )}
            {detail.followed ? (
              <Button variant="dangerOutline" onClick={() => setConfirmUnfollow(true)}>
                {t('actions.unfollow')}
              </Button>
            ) : (
              <Button
                onClick={() => followMutation.mutate(detail.ticker)}
                loading={followMutation.isPending}
                data-testid="follow-button"
              >
                <Eye />
                {t('actions.follow')}
              </Button>
            )}
          </>
        }
      />

      <HeroCard
        aside={
          <Segmented
            value={period}
            onValueChange={setPeriod}
            options={CHART_PERIODS.map((p) => ({ value: p, label: periodLabel(p) }))}
            aria-label={tc('periods.label')}
          />
        }
        chart={
          <>
            {rangeLoading ? (
              <div className="skeleton mt-[18px] h-[230px] rounded-r2" />
            ) : points.length === 0 ? (
              <p className="grid h-[230px] place-items-center text-table text-ink-3">
                {t('chart.noData')}
              </p>
            ) : (
              <MoonyLineChart
                className="-mx-1 mt-[18px]"
                points={chartPoints}
                height={230}
                formatValue={price}
                formatTick={(v) => plain(v)}
                hideAxis={intraday}
                references={targets.map((x) => ({
                  value: x.price,
                  label: t(x.kind === 'buy' ? 'chart.buyLabel' : 'chart.sellLabel', {
                    price: plain(x.price),
                  }),
                  color: 'var(--ink-3)',
                  labelBelow: x.kind === 'buy',
                }))}
                events={chartEvents}
                renderTip={(p) => ({
                  title: price(p.value),
                  lines: [intraday ? fmt.dateTime(realT(p.t)) : fmt.day(p.t)],
                })}
                renderEventTip={eventTip}
              />
            )}
            {intraday && intradayLabels.length > 0 && (
              <div
                aria-hidden
                className="mt-1.5 text-micro font-500 text-chart-axis"
                style={{ paddingRight: AXIS_WIDTH }}
              >
                {period === '1D' ? (
                  <div className="flex justify-between">
                    {intradayLabels.map((l, i) => (
                      <span key={i}>{l.label}</span>
                    ))}
                  </div>
                ) : (
                  // Each day's label starts where its session starts; one near the end hangs left.
                  <div className="relative h-[1lh] whitespace-nowrap">
                    {intradayLabels.map((l, i) => (
                      <span
                        key={i}
                        className="absolute top-0"
                        style={{
                          left: `${l.at * 100}%`,
                          transform: l.at > 0.9 ? 'translateX(-100%)' : undefined,
                        }}
                      >
                        {l.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <ChartLegend
                  items={[
                    { label: t('detail.legend.price'), swatch: { kind: 'line' } },
                    ...(hasTarget
                      ? [
                          {
                            label: t('detail.legend.targets'),
                            swatch: { kind: 'dash' as const, color: 'var(--ink-3)' },
                          },
                        ]
                      : []),
                    ...(watchEvents.length > 0
                      ? [
                          {
                            label: t('detail.legend.watchStart'),
                            swatch: { kind: 'ring' as const },
                          },
                        ]
                      : []),
                  ]}
                />
                {tradeEvents.length > 0 && (
                  <Chip
                    className="mt-3"
                    active={showTrades}
                    onClick={toggleShowTrades}
                    leading={<TradeGlyphs />}
                    title={t('detail.showTradesHint')}
                    data-testid="toggle-trades"
                  >
                    {t('detail.legend.trades')}
                  </Chip>
                )}
              </div>
              {periodStart !== undefined && periodChange && (
                <span className="mt-[14px] text-micro font-500 text-ink-4 num">
                  {t('detail.periodStart', {
                    period: periodLabel(period),
                    price: price(periodStart),
                  })}{' '}
                  ·{' '}
                  {t('detail.periodChange', {
                    change: fmt.percent(periodChange.pct / 100, 1, { signed: true }),
                  })}
                </span>
              )}
            </div>
          </>
        }
      >
        <HeroValue
          label={t('detail.price')}
          value={isFinite(current) ? price(current) : '—'}
          tone={today ? (today.abs >= 0 ? 'gain' : 'loss') : 'neutral'}
          delta={
            today
              ? `${today.abs >= 0 ? '↗' : '↘'} ${formatNativePrice(today.abs, currency, locale, currencyCode, undefined, true)}`
              : undefined
          }
          deltaNote={
            today && isFinite(prevClose)
              ? t(sessionDay === null ? 'detail.today' : 'detail.on', {
                  change: fmt.percent(today.pct / 100, 1, { signed: true }),
                  close: plain(prevClose),
                  day: sessionDay ?? undefined,
                })
              : undefined
          }
        />
        <HeroValue
          compact
          label={t(
            targets.length > 1
              ? 'detail.targets'
              : closest?.kind === 'buy'
                ? 'detail.buyTarget'
                : closest?.kind === 'sell'
                  ? 'detail.sellTarget'
                  : 'detail.targets'
          )}
          value={closest ? `${arrow(closest)} ${price(closest.price)}` : '—'}
          deltaNote={
            closest ? (
              <>
                {closest.reached ? (
                  <span className="text-gain">
                    {t(closest.kind === 'buy' ? 'detail.buyReached' : 'detail.sellReached')}
                  </span>
                ) : closest.distance !== null ? (
                  t(closest.kind === 'buy' ? 'detail.toBuy' : 'detail.toSell', {
                    pct: fmt.percent(Math.abs(closest.distance), 1),
                  })
                ) : null}
                {other && (
                  <>
                    {' · '}
                    {t(other.kind === 'buy' ? 'detail.otherBuy' : 'detail.otherSell', {
                      price: price(other.price),
                    })}
                    {other.reached && (
                      <span className="text-gain"> {t('detail.otherReached')}</span>
                    )}
                  </>
                )}
              </>
            ) : detail.followed ? (
              <button
                type="button"
                className="font-650 text-ink-2 underline-offset-[3px] hover:text-ink hover:underline"
                onClick={openTarget}
              >
                {t('actions.setTargets')} →
              </button>
            ) : undefined
          }
        />
      </HeroCard>

      <Stats className="mt-[17px]">
        <Stat
          label={t('detail.marketCap')}
          value={marketCap ?? '—'}
          note={
            detail.exchange
              ? t('detail.stats.exchangeNote', { exchange: exchangeName(detail.exchange) })
              : undefined
          }
        />
        <Stat
          label={t('detail.peRatio')}
          value={isFinite(peRatio) ? fmt.number(peRatio, { maximumFractionDigits: 1 }) : '—'}
          note={t('detail.stats.peNote')}
        />
        <Stat
          label={t('detail.dividendYield')}
          value={dividendPct !== null ? fmt.percent(dividendPct / 100, 2) : '—'}
          note={
            dividendPerShare !== null && dividendPerShare > 0
              ? t('detail.stats.dividendNote', { amount: price(dividendPerShare) })
              : undefined
          }
        />
        <Stat
          label={t('detail.stats.range')}
          value={
            isFinite(low) && isFinite(high) ? (
              // The currency is in the page eyebrow; without it the range fits one line at 1080 px
              <span className="whitespace-nowrap text-[16px]">
                {plain(low)} – {plain(high)}
              </span>
            ) : (
              '—'
            )
          }
          note={
            isFinite(low) && isFinite(high) && isFinite(current) ? (
              <RangeWithLabels
                fluid
                className="mt-1"
                low={low}
                high={high}
                current={current}
                targets={targets.map((x) => x.price)}
                lowLabel={t('detail.stats.min')}
                highLabel={t('detail.stats.max')}
                label={
                  hasTarget
                    ? t('detail.stats.rangeLabelTarget', {
                        low: plain(low),
                        high: plain(high),
                        current: plain(current),
                        target: targets.map((x) => `${arrow(x)} ${plain(x.price)}`).join(', '),
                      })
                    : t('detail.stats.rangeLabel', {
                        low: plain(low),
                        high: plain(high),
                        current: plain(current),
                      })
                }
              />
            ) : undefined
          }
        />
      </Stats>

      <div className="grid grid-cols-[1.5fr_1fr] items-start gap-[18px]">
        {detail.followed ? (
          <StockNotesCard
            notes={detail.notes}
            saving={notesMutation.isPending}
            onSave={(notes) => notesMutation.mutateAsync({ ticker: detail.ticker, notes })}
          />
        ) : (
          <Card variant="flat">
            <EmptyState
              bare
              icon={<Eye />}
              title={t('detail.notFollowedShort')}
              description={t('detail.followPrompt')}
              action={
                <Button
                  onClick={() => followMutation.mutate(detail.ticker)}
                  loading={followMutation.isPending}
                >
                  <Eye />
                  {t('actions.follow')}
                </Button>
              }
            />
          </Card>
        )}
        <div className="grid gap-[14px]">
          <Card variant="flat">
            <CardHeader className="pb-1">
              <CardTitle className="text-[16px]">{t('detail.keyData')}</CardTitle>
            </CardHeader>
            <div className="px-[21px] pb-4 pt-1">
              {kv.map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-[1fr_auto] gap-x-4 border-b border-line-soft py-[9px] text-table text-ink-3 last:border-b-0"
                >
                  <span>{row.label}</span>
                  <b className={cn('font-600 num', row.value ? 'text-ink' : 'text-ink-5')}>
                    {row.value ?? '—'}
                  </b>
                </div>
              ))}
            </div>
          </Card>
          {detail.followed && followedAt && (
            <Card variant="flat" className="px-[21px] py-[18px]">
              <h3 className="m-0 text-h3 text-ink">{t('detail.since.title')}</h3>
              <p className="mt-1.5 text-caption text-ink-3">
                {sinceChange && watchPrice !== null ? (
                  <>
                    <Trans
                      t={t}
                      i18nKey="detail.since.change"
                      values={{
                        days: t('detail.since.days', { count: sinceDays }),
                        price: price(watchPrice),
                        change: fmt.percent(sinceChange.pct / 100, 1, { signed: true }),
                      }}
                      components={{
                        b: (
                          <b
                            className={cn(
                              'font-650',
                              sinceChange.abs >= 0 ? 'text-gain' : 'text-loss'
                            )}
                          />
                        ),
                      }}
                    />
                    {closest && currentValue !== null && !closest.reached && (
                      <>
                        {' '}
                        {t(closest.kind === 'buy' ? 'detail.since.toBuy' : 'detail.since.toSell', {
                          amount: price(Math.abs(closest.price - current)),
                        })}
                      </>
                    )}
                  </>
                ) : (
                  t('detail.since.noData', { days: t('detail.since.days', { count: sinceDays }) })
                )}
              </p>
            </Card>
          )}
        </div>
      </div>

      <TargetPriceDialog
        target={target}
        onClose={() => setTarget(null)}
        onSave={(tk, buyTargetPrice, sellTargetPrice) =>
          targetsMutation.mutateAsync({ ticker: tk, buyTargetPrice, sellTargetPrice })
        }
        saving={targetsMutation.isPending}
      />
      <ConfirmDeleteDialog
        open={confirmUnfollow}
        onOpenChange={setConfirmUnfollow}
        title={t('unfollowConfirm.title', { ticker: detail.ticker })}
        description={t('unfollowConfirm.description')}
        confirmLabel={t('actions.unfollow')}
        isPending={unfollowMutation.isPending}
        onConfirm={() =>
          unfollowMutation.mutate(detail.ticker, { onSuccess: () => setConfirmUnfollow(false) })
        }
      />
      <AddInvestmentModal
        open={buyOpen}
        onOpenChange={setBuyOpen}
        initial={{ ticker: detail.ticker, companyName: name, currency }}
      />
    </>
  );
}
