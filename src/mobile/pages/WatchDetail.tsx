import { InstrumentHeadLogo } from '@/components/common/AssetLogo';
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useRoute } from 'wouter';
import { Ellipsis, Eye, EyeOff, Plus, RefreshCw, Target } from 'lucide-react';
import type { InvestmentTransaction, StockMonitorDetail, StockPricePoint } from '@shared/schema';
import {
  useStockMonitorDetail,
  useStockPriceRange,
  useWatchedStocks,
} from '@/hooks/use-stock-monitor';
import { useStockMonitorMutations } from '@/hooks/use-stock-monitor-mutations';
import { useFormat } from '@/lib/use-format';
import { investmentsApi } from '@/lib/tauri-api';
import { exchangeName } from '@/utils/exchange-names';
import { CHART_PERIODS, chartPeriodStart, type ChartPeriod } from '@/utils/period';
import {
  changeFromReference,
  dayChange,
  SESSION_DAY_FORMAT,
  sessionDayBeforeToday,
  closestTarget,
  watchTargets,
} from '@/utils/stock-monitor';
import { positionTradeEvents } from '@/utils/trade-events';
import { Chip } from '@/components/ui/chip';
import { ScaledChartLegend, ScaledEmptyState } from '@/mobile/components/Scaled';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AddInvestmentModal } from '@/components/stocks/AddInvestmentModal';
import { ButtonPair } from '@/mobile/components/ButtonPair';
import { RowMenuItem } from '@/mobile/components/RowMenu';
import { Hero } from '@/mobile/components/Hero';
import { StatRow, type StatItem } from '@/mobile/components/StatRow';
import { ClassSkeleton } from '@/mobile/components/wealth/ClassSkeleton';
import { WatchKeyData } from '@/mobile/components/wealth/WatchKeyData';
import { WatchNotes } from '@/mobile/components/wealth/WatchNotes';
import { useTradeEventTip } from '@/mobile/hooks/use-trade-event-tip';
import { useBack, useBackLabel } from '@/mobile/hooks/use-back';
import { leaveAfterSheet } from '@/mobile/hooks/use-leave-after-sheet';
import { useRemembered } from '@/mobile/hooks/use-remembered';
import { useRowIntent } from '@/mobile/hooks/use-row-intent';
import { changeSinceDayOptions } from '@/mobile/lib/change';
import { trendChangeBase } from '@/mobile/lib/class-trend';
import { shortDayOptions } from '@/mobile/lib/format-day';
import { statTone } from '@/mobile/lib/stat-money';
import {
  priceOf,
  shownPercent,
  watchPoints,
  watchPriceAt,
  watchPriceText,
  watchRange,
  watchSincePeriod,
} from '@/mobile/lib/watch-detail';
import { ConfirmSheet } from '@/mobile/sheets/ConfirmSheet';
import { WatchTargetSheet } from '@/mobile/sheets/WatchTargetSheet';
import { NavIconButton, NavTextButton } from '@/mobile/shell/NavBar';
import { routes } from '@/mobile/shell/routes';
import { Screen } from '@/mobile/shell/Screen';
import { DetailSub } from '@/mobile/components/DetailSub';

/** A series that is not there yet: one array, so a memo over it does not run on every render. */
const NO_POINTS: StockPricePoint[] = [];
const NO_TRANSACTIONS: InvestmentTransaction[] = [];

/** The ticker of the path: escaped by `watchPath`, and never a reason to crash on a path that is not. */
function tickerOf(param: string | undefined): string {
  if (!param) return '';
  try {
    return decodeURIComponent(param);
  } catch {
    return param;
  }
}

/**
 * ▲ buy and ▽ sell for the chip that switches the trade marks on, in the chip's own text color
 * (the desktop's `TradeGlyphs`).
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

/**
 * A watched ticker, followed or not (spec §8.8, ruling 8: a search result opens it): the ticker in
 * the nav bar with the name and the exchange under it, the price in the stock's own currency with
 * its line over the phone's five periods and the target as the hero's dashed line, then Nastavit
 * cíl (or Sledovat for a ticker that is not followed yet) beside Koupit, three stats — today, the
 * target, since the stock was followed — the notes and the key data. Every price here is Yahoo's
 * public number; the numbers are the desktop
 * detail's (the same queries and helpers). A ticker Yahoo knows nothing about says so instead of
 * showing a blank page, and a followed one can still be unfollowed from `···`.
 */
export default function WatchDetail() {
  const { t } = useTranslation('mobile');
  const { t: tm } = useTranslation('stockMonitor');
  const { t: ts } = useTranslation('stocks');
  const { t: td } = useTranslation('dashboard');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const queryClient = useQueryClient();
  const [, params] = useRoute(routes.watchDetail);
  const ticker = tickerOf(params?.ticker);
  const back = useBack(routes.stocks);
  // The page the push came from (another tab, a sheet: `backLabel`), else the parent
  const backText = useBackLabel(t('wealth.stocks.back'));
  const [period, setPeriod] = useRemembered<ChartPeriod>('watch.period', '30D');
  const [targetOpen, setTargetOpen] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [confirmUnfollow, setConfirmUnfollow] = useState(false);
  // The desktop's "Nákupy a prodeje" chip: the buys and sells of the held position on the line
  const [showTrades, setShowTrades] = useRemembered<boolean>('watch.showTrades', false);
  // One clock for the page: the range and its cut do not move while it is open
  const [nowSec] = useState(() => Math.floor(Date.now() / 1000));

  const { data: detail, isLoading, isError } = useStockMonitorDetail(ticker || undefined);
  const { data: watched } = useWatchedStocks();
  const { followMutation, unfollowMutation, notesMutation, refreshDetailMutation } =
    useStockMonitorMutations();

  const { range, from } = useMemo(() => watchRange(period, nowSec), [period, nowSec]);
  const { data: series } = useStockPriceRange(ticker || undefined, range);
  const followedAt = detail?.followedAt ?? null;
  // The second range of the desktop detail: the shortest that holds the day it was followed
  const { data: sinceSeries } = useStockPriceRange(
    followedAt !== null ? ticker : undefined,
    followedAt !== null ? watchSincePeriod(followedAt, nowSec) : range
  );

  // Same query as the position page, so its mutations refresh these marks too
  const heldId = detail?.heldInvestmentId ?? null;
  const { data: heldTransactions } = useQuery<InvestmentTransaction[]>({
    queryKey: ['investment-transactions', heldId],
    queryFn: () => investmentsApi.getTransactions(heldId!),
    enabled: !!heldId,
  });
  // Marks before the horizon would pile up on the left edge
  const periodStart = chartPeriodStart(period, nowSec);
  const tradeEvents = useMemo(
    () =>
      positionTradeEvents(heldTransactions ?? NO_TRANSACTIONS).filter(
        (event) => periodStart === undefined || event.t >= periodStart
      ),
    [heldTransactions, periodStart]
  );
  const eventTip = useTradeEventTip(ts('table.unit'), 4, detail?.currency ?? '');

  const currency = detail?.currency ?? null;
  const current = priceOf(detail?.currentPrice ?? null);
  // The buy and the sell target; the hero's dashed line is the closest one
  const targets = watchTargets(
    current,
    detail?.buyTargetPrice ?? null,
    detail?.sellTargetPrice ?? null
  );
  const closest = closestTarget(targets);
  const targetValue = closest?.price ?? null;
  const fetchedAt = detail?.priceFetchedAt ?? null;
  const points = useMemo(
    () => watchPoints(series ?? NO_POINTS, from, current, fetchedAt, targetValue, nowSec),
    [series, from, current, fetchedAt, targetValue, nowSec]
  );

  // A ticker whose detail cannot be read may still be on the watchlist: it must be removable
  const followed =
    detail?.followed ??
    watched?.some((row) => row.ticker.toUpperCase() === ticker.toUpperCase()) ??
    false;
  // A watched row's menu (README §13, Gestures) opens the target sheet or the buy dialog here
  useRowIntent(
    {
      target: () => {
        if (followed) setTargetOpen(true);
      },
      buy: () => setBuyOpen(true),
    },
    !!detail
  );
  const name = detail?.longName ?? detail?.shortName ?? detail?.ticker ?? ticker;
  const detailTicker = detail?.ticker;
  // The dialog resets its form whenever it is handed another object, so this one is rebuilt only
  // when what it holds changes — not on every render of the page
  const buyInitial = useMemo(
    () => (detailTicker ? { ticker: detailTicker, companyName: name, currency } : undefined),
    [detailTicker, name, currency]
  );

  const menu = ticker !== '' && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <NavIconButton aria-label={tc('labels.moreActions')}>
          <Ellipsis strokeWidth={1.75} aria-hidden />
        </NavIconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[240px]">
        <RowMenuItem
          disabled={refreshDetailMutation.isPending}
          onSelect={() => refreshDetailMutation.mutate(ticker)}
        >
          <RefreshCw strokeWidth={1.75} aria-hidden />
          {tm('actions.refreshShort')}
        </RowMenuItem>
        {followed && (
          <>
            <DropdownMenuSeparator />
            <RowMenuItem variant="danger" onSelect={() => setConfirmUnfollow(true)}>
              <EyeOff strokeWidth={1.75} aria-hidden />
              {tm('actions.unfollow')}
            </RowMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  let body;
  if ((isError && !detail) || (detail && current === null)) {
    // Yahoo knows nothing of the ticker, or gave no price: said so, not a blank page. A refetch
    // that fails behind a page already loaded leaves that page as it is.
    body = <ScaledEmptyState icon={<Eye />} title={tm('detail.noData')} description={ticker} />;
  } else if (isLoading || !detail || current === null) {
    body = <ClassSkeleton />;
  } else {
    const hasTarget = closest !== null;
    const other = targets.find((x) => x !== closest) ?? null;
    const price = (value: number) => watchPriceText(fmt, value, currency);

    // The change over the shown line; "vs 3. 10." when it starts later than its period
    const periodChange = points.length > 1 ? changeFromReference(current, points[0].value) : null;
    const changeBase = trendChangeBase(points, chartPeriodStart(period, nowSec));
    const changeLabel =
      changeBase === null
        ? t(`dashboard:changePeriod.${period}`)
        : td('changeSince', { date: fmt.day(changeBase, changeSinceDayOptions(changeBase)) });

    const today = dayChange(detail.currentPrice, detail.previousClose);
    const sessionDay = sessionDayBeforeToday(detail.priceDate);
    const watchPrice =
      followedAt !== null && sinceSeries ? watchPriceAt(sinceSeries, followedAt) : null;
    const sinceChange = watchPrice !== null ? changeFromReference(current, watchPrice) : null;

    // The tone and the sign follow the percent as it is written, so a change that rounds to zero is neutral
    const todayPct = shownPercent(today?.pct ?? null);
    const sincePct = shownPercent(sinceChange?.pct ?? null);

    const stats: StatItem[] = [
      {
        label: sessionDay === null ? t('stat.today') : fmt.day(sessionDay, SESSION_DAY_FORMAT),
        value: todayPct === null ? '—' : fmt.percent(todayPct / 100, 1, { signed: true }),
        tone: statTone(todayPct),
        note: today ? watchPriceText(fmt, today.abs, currency, true) : undefined,
      },
      {
        label:
          closest === null || other !== null
            ? tm('detail.targets')
            : tm(closest.kind === 'buy' ? 'detail.buyTarget' : 'detail.sellTarget'),
        value: closest ? `${closest.kind === 'buy' ? '↓' : '↑'} ${price(closest.price)}` : '—',
        // The tile is narrow: the distance as a signed percent, then the other target as the
        // row's badge writes it ("−7,9 % · ↑ 200")
        note: closest
          ? [
              closest.reached
                ? tm('detail.otherReached')
                : closest.distance !== null
                  ? fmt.percent(closest.distance, 1, { signed: true })
                  : null,
              other
                ? `${other.kind === 'buy' ? '↓' : '↑'} ${fmt.number(other.price, {
                    maximumFractionDigits: 2,
                  })}`
                : null,
            ]
              .filter(Boolean)
              .join(' · ') || undefined
          : followed
            ? t('wealth.watch.stats.noTarget')
            : undefined,
      },
      {
        label: t('stat.sinceFollowing'),
        value: sincePct === null ? '—' : fmt.percent(sincePct / 100, 1, { signed: true }),
        tone: statTone(sincePct),
        note:
          followedAt !== null
            ? fmt.day(followedAt, shortDayOptions(followedAt))
            : tm('detail.notFollowedShort'),
      },
    ];

    body = (
      <>
        {/* The name and the exchange under the large title */}
        <DetailSub icon={<InstrumentHeadLogo ticker={ticker} type="stock" className="size-5" />}>
          {[name, detail.exchange ? exchangeName(detail.exchange) : null]
            .filter(Boolean)
            .join(' · ')}
        </DetailSub>
        <Hero
          label={tm('detail.price')}
          value={current}
          formatValue={price}
          change={
            periodChange
              ? {
                  // Rounded as the badge writes it: a change of none is neutral, not a gain
                  ratio: (shownPercent(periodChange.pct) ?? 0) / 100,
                  text: `${watchPriceText(fmt, periodChange.abs, currency, true)} ${changeLabel}`,
                }
              : undefined
          }
          note={series === undefined ? undefined : tm('chart.noData')}
          period={period}
          periods={CHART_PERIODS}
          onPeriodChange={setPeriod}
          points={points}
          cost={hasTarget}
          zeroBaseline={period === 'All'}
          events={showTrades ? tradeEvents : undefined}
          renderEventTip={eventTip}
          chartLabel={`${detail.ticker} · ${tm('detail.price')}`}
        >
          {points.length > 1 && (
            <ScaledChartLegend
              items={[
                { label: tm('detail.legend.price'), swatch: { kind: 'line' } },
                ...(hasTarget
                  ? [
                      {
                        label: tm(
                          closest?.kind === 'buy' ? 'detail.legend.buy' : 'detail.legend.sell'
                        ),
                        swatch: { kind: 'dash' as const },
                      },
                    ]
                  : []),
                ...(showTrades && tradeEvents.length > 0
                  ? [
                      {
                        label: ts('detail.legend.buy'),
                        swatch: { kind: 'event' as const, type: 'buy' as const },
                      },
                      {
                        label: ts('detail.legend.sell'),
                        swatch: { kind: 'event' as const, type: 'sell' as const },
                      },
                    ]
                  : []),
              ]}
            />
          )}
          {points.length > 1 && heldTransactions !== undefined && heldTransactions.length > 0 && (
            <Chip
              className="relative mt-2 after:absolute after:-inset-2.5 after:content-['']"
              active={showTrades}
              onClick={() => setShowTrades(!showTrades)}
              leading={<TradeGlyphs />}
              title={tm('detail.showTradesHint')}
            >
              {tm('detail.legend.trades')}
            </Chip>
          )}
        </Hero>
        <ButtonPair
          primary={
            followed
              ? {
                  label: hasTarget ? tm('actions.editTargets') : tm('actions.setTargets'),
                  icon: Target,
                  onClick: () => setTargetOpen(true),
                }
              : {
                  label: tm('actions.follow'),
                  icon: Eye,
                  onClick: () => followMutation.mutate(detail.ticker),
                  disabled: followMutation.isPending,
                }
          }
          secondary={{ label: ts('detail.buy'), icon: Plus, onClick: () => setBuyOpen(true) }}
        />
        <StatRow stats={stats} />
        {followed && (
          <WatchNotes
            notes={detail.notes}
            saving={notesMutation.isPending}
            onSave={async (notes) => {
              await notesMutation.mutateAsync({ ticker: detail.ticker, notes });
              // The refetch the save triggers lands after this resolves: the card leaves the editor
              // on the saved text, not on the old one for the time it takes
              queryClient.setQueryData<StockMonitorDetail>(
                ['stock-monitor', 'detail', ticker],
                (old) => (old ? { ...old, notes } : old)
              );
            }}
          />
        )}
        <WatchKeyData detail={detail} />
      </>
    );
  }

  return (
    <Screen
      title={ticker}
      large
      leading={<NavTextButton label={backText} onClick={back} chevron />}
      trailing={menu}
    >
      {body}
      {detail && (
        <>
          <WatchTargetSheet
            open={targetOpen}
            onOpenChange={setTargetOpen}
            ticker={detail.ticker}
            currency={currency}
            currentPrice={current}
            low52={priceOf(detail.fiftyTwoWeekLow)}
            high52={priceOf(detail.fiftyTwoWeekHigh)}
            buyTargetPrice={detail.buyTargetPrice}
            sellTargetPrice={detail.sellTargetPrice}
          />
          <AddInvestmentModal open={buyOpen} onOpenChange={setBuyOpen} initial={buyInitial} />
        </>
      )}
      <ConfirmSheet
        open={confirmUnfollow}
        onOpenChange={setConfirmUnfollow}
        title={tm('unfollowConfirm.title', { ticker })}
        description={tm('unfollowConfirm.description')}
        confirmLabel={tm('actions.unfollow')}
        isPending={unfollowMutation.isPending}
        onConfirm={() =>
          unfollowMutation.mutate(ticker, {
            // The sheet takes its own history entry off first, then the page goes back to Akcie
            onSuccess: () => leaveAfterSheet(() => setConfirmUnfollow(false), back),
          })
        }
      />
    </Screen>
  );
}
