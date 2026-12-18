import { useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useTranslation } from 'react-i18next';
import { Ellipsis, Eye, Plus, RefreshCw, Search } from 'lucide-react';
import type { WatchedStockRow } from '@shared/schema';
import { currencyDecimals } from '@shared/currencies';
import { exchangeName } from '@/utils/exchange-names';
import { useFormat } from '@/lib/use-format';
import { useCurrency } from '@/lib/currency';
import { useShellPage } from '@/components/shell/shell-context';
import { usePortfolioFollowCandidates, useWatchedStocks } from '@/hooks/use-stock-monitor';
import { useStockMonitorMutations } from '@/hooks/use-stock-monitor-mutations';
import {
  dayChange,
  filterWatchedRows,
  formatNativePrice,
  latestFetchedAt,
  SESSION_DAY_FORMAT,
  sessionDayBeforeToday,
  sortWatchedRows,
  watchTargets,
  watchedDisplayName as displayName,
  type WatchSortColumn,
  type WatchTarget,
} from '@/utils/stock-monitor';
import { PageHead } from '@/components/shell/PageHead';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input, InputWrap } from '@/components/ui/input';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Stat, StatSkeleton, Stats } from '@/components/common/Stat';
import { SortableTableHead } from '@/components/common/SortableTableHead';
import { EmptyState } from '@/components/common/EmptyState';
import { McpTip } from '@/components/common/McpTip';
import { AssetLogo } from '@/components/common/AssetLogo';
import { ConfirmDeleteDialog } from '@/components/common/ConfirmDeleteDialog';
import { StockSearchCombobox } from '@/components/stock-monitor/StockSearchCombobox';
import { RangeWithLabels } from '@/components/stock-monitor/RangeBar';
import {
  TargetPriceDialog,
  type TargetPriceTarget,
} from '@/components/stock-monitor/TargetPriceDialog';
import { AddInvestmentModal } from '@/components/stocks/AddInvestmentModal';
import { ChangeBadge, ChangeNote } from '@/components/common/ChangeBadge';

const num = (v: string | null) => {
  const n = parseFloat(v ?? '');
  return isFinite(n) ? n : null;
};

/**
 * Watchlist (design system §7 Watchlist, prototype `stock-monitor.html`):
 * native-currency prices, day change against the previous close, the 52-week
 * range with the current price and a tick per target, the buy and sell target (spec
 * 2026-12-18-watch-buy-sell-targets-design: one line each, variant A), three stats
 * and a search in the head that starts following a stock. The table card
 * filters the watched stocks and sorts by its column heads, like the stocks list.
 */
export default function StockMonitor() {
  const { t } = useTranslation('stockMonitor');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const locale = fmt.locale;
  const { currencyCode } = useCurrency();
  const [, setLocation] = useLocation();
  const { data: rows = [], isLoading } = useWatchedStocks();
  const { data: portfolioCandidates = [] } = usePortfolioFollowCandidates();
  const { unfollowMutation, refreshMutation, followPortfolioMutation, targetsMutation } =
    useStockMonitorMutations();

  const [search, setSearch] = useState('');
  const [sortColumn, setSortColumn] = useState<WatchSortColumn>('name');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [target, setTarget] = useState<TargetPriceTarget | null>(null);
  const [pendingUnfollow, setPendingUnfollow] = useState<WatchedStockRow | null>(null);
  const [buy, setBuy] = useState<WatchedStockRow | null>(null);

  const fetchedAt = latestFetchedAt(rows);
  const fetchedAtLabel =
    fetchedAt == null
      ? null
      : new Date(fetchedAt * 1000).toDateString() === new Date().toDateString()
        ? fmt.time(fetchedAt)
        : fmt.dateTime(fetchedAt);
  useShellPage({
    status: isLoading
      ? undefined
      : fetchedAtLabel
        ? { text: t('status.updated', { time: fetchedAtLabel }), tone: 'fresh' }
        : { text: t('status.never'), tone: 'stale' },
  });

  const price = (v: string | null, currency: string | null) => {
    const n = num(v);
    return n === null ? '—' : formatNativePrice(n, currency, locale, currencyCode);
  };
  const plain = (n: number, currency: string | null) => {
    const d = currencyDecimals(currency);
    return fmt.number(n, { minimumFractionDigits: d, maximumFractionDigits: d });
  };

  const handleSort = (column: WatchSortColumn) => {
    if (sortColumn === column) setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortColumn(column);
      // The alphabet and the closest target start from the top; the rest from the largest.
      setSortDirection(column === 'name' || column === 'target' ? 'asc' : 'desc');
    }
  };

  const sorted = useMemo(
    () => sortWatchedRows(filterWatchedRows(rows, search), sortColumn, sortDirection, locale),
    [rows, search, sortColumn, sortDirection, locale]
  );

  const sortProps = { sortColumn, sortDirection, onSort: handleSort };

  // Stats
  const heldCount = rows.filter((r) => r.isHeld).length;
  // Every target of every watch with a price: the reached ones, and the rest by distance.
  const allTargets = rows.flatMap((row) =>
    watchTargets(num(row.currentPrice), row.buyTargetPrice, row.sellTargetPrice)
      .filter((target) => target.distance !== null)
      .map((target) => ({ row, target }))
  );
  const reached = allTargets.filter((x) => x.target.reached);
  const pending = allTargets
    .filter((x) => !x.target.reached)
    .sort((a, b) => Math.abs(a.target.distance ?? 0) - Math.abs(b.target.distance ?? 0));
  const changes = rows
    .map((r) => ({ row: r, change: dayChange(r.currentPrice, r.previousClose) }))
    .filter(
      (x): x is { row: WatchedStockRow; change: NonNullable<typeof x.change> } => x.change !== null
    )
    .sort((a, b) => b.change.pct - a.change.pct);
  const best = changes[0];
  const bestDay = best ? sessionDayBeforeToday(best.row.priceDate) : null;
  const worst = changes[changes.length - 1];
  const toTarget = (target: WatchTarget) =>
    t(target.kind === 'buy' ? 'stats.toBuy' : 'stats.toSell', {
      pct: fmt.percent(Math.abs(target.distance ?? 0), 1),
    });
  const reachedNote = (x: { row: WatchedStockRow; target: WatchTarget }) =>
    t(x.target.kind === 'buy' ? 'stats.buyReached' : 'stats.sellReached', {
      price: price(String(x.target.price), x.row.currency),
    });

  const openTarget = (row: WatchedStockRow) =>
    setTarget({
      ticker: row.ticker,
      currency: row.currency,
      currentPrice: row.currentPrice,
      fiftyTwoWeekLow: row.fiftyTwoWeekLow,
      fiftyTwoWeekHigh: row.fiftyTwoWeekHigh,
      buyTargetPrice: row.buyTargetPrice,
      sellTargetPrice: row.sellTargetPrice,
    });

  const head = (
    <PageHead
      eyebrow={t('eyebrow')}
      title={t('title')}
      description={t('subtitle')}
      actions={
        <>
          <StockSearchCombobox />
          <Button
            variant="outline"
            onClick={() => refreshMutation.mutate()}
            loading={refreshMutation.isPending}
            data-testid="refresh-watched-prices"
          >
            <RefreshCw />
            {t('actions.refresh')}
          </Button>
          {portfolioCandidates.length > 0 && (
            <Button
              variant="outline"
              onClick={() => followPortfolioMutation.mutate()}
              loading={followPortfolioMutation.isPending}
              data-testid="follow-portfolio-stocks"
            >
              <Plus />
              {t('actions.followPortfolio', { count: portfolioCandidates.length })}
            </Button>
          )}
        </>
      }
    />
  );

  const dialogs = (
    <>
      <TargetPriceDialog
        target={target}
        onClose={() => setTarget(null)}
        onSave={(ticker, buyTargetPrice, sellTargetPrice) =>
          targetsMutation.mutateAsync({ ticker, buyTargetPrice, sellTargetPrice })
        }
        saving={targetsMutation.isPending}
      />
      <ConfirmDeleteDialog
        open={pendingUnfollow !== null}
        onOpenChange={(o) => !o && setPendingUnfollow(null)}
        title={t('unfollowConfirm.title', { ticker: pendingUnfollow?.ticker ?? '' })}
        description={t('unfollowConfirm.description')}
        confirmLabel={t('actions.unfollow')}
        isPending={unfollowMutation.isPending}
        onConfirm={() =>
          pendingUnfollow &&
          unfollowMutation.mutate(pendingUnfollow.ticker, {
            onSuccess: () => setPendingUnfollow(null),
          })
        }
      />
      <AddInvestmentModal
        open={buy !== null}
        onOpenChange={(open) => !open && setBuy(null)}
        initial={
          buy
            ? { ticker: buy.ticker, companyName: displayName(buy), currency: buy.currency }
            : undefined
        }
      />
    </>
  );

  if (isLoading) {
    return (
      <>
        {head}
        <Stats columns={3}>
          <StatSkeleton />
          <StatSkeleton />
          <StatSkeleton />
        </Stats>
      </>
    );
  }

  if (rows.length === 0) {
    return (
      <>
        {head}
        <EmptyState
          icon={<Eye />}
          title={t('empty.title')}
          description={t('empty.description')}
          action={
            <div className="flex flex-col items-center gap-4">
              {portfolioCandidates.length > 0 && (
                <Button
                  onClick={() => followPortfolioMutation.mutate()}
                  loading={followPortfolioMutation.isPending}
                >
                  <Plus />
                  {t('actions.followPortfolio', { count: portfolioCandidates.length })}
                </Button>
              )}
              <McpTip domain="watchlist" />
            </div>
          }
        />
        {dialogs}
      </>
    );
  }

  return (
    <>
      {head}

      <Stats columns={3}>
        <Stat
          label={t('stats.watched')}
          value={fmt.number(rows.length)}
          note={heldCount > 0 ? t('stats.heldNote', { count: heldCount }) : t('stats.heldNoteNone')}
        />
        <Stat
          label={t('stats.atTarget')}
          value={
            reached[0]
              ? displayName(reached[0].row)
              : pending[0]
                ? displayName(pending[0].row)
                : '—'
          }
          tone={reached[0] ? 'gain' : 'neutral'}
          noteTone={reached[0] ? 'gain' : 'neutral'}
          note={
            reached[0]
              ? [
                  reachedNote(reached[0]),
                  reached.length > 1 ? t('stats.moreReached', { count: reached.length - 1 }) : null,
                  pending[0] ? `${pending[0].row.ticker} ${toTarget(pending[0].target)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : pending[0]
                ? toTarget(pending[0].target)
                : t('stats.noTargets')
          }
        />
        <Stat
          label={
            bestDay === null
              ? t('stats.topToday')
              : t('stats.topOn', { day: fmt.day(bestDay, SESSION_DAY_FORMAT) })
          }
          value={best ? displayName(best.row) : '—'}
          note={
            best ? (
              <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <ChangeBadge ratio={best.change.pct / 100} digits={2} />
                {worst && changes.length > 1 && (
                  <>
                    <span aria-hidden>·</span>
                    <ChangeNote
                      ratio={worst.change.pct / 100}
                      digits={2}
                      render={(change) =>
                        t('stats.worstNote', { name: displayName(worst.row), change })
                      }
                    />
                  </>
                )}
              </span>
            ) : (
              t('stats.noChanges')
            )
          }
        />
      </Stats>

      <Card variant="table">
        <CardHeader>
          <div>
            <CardTitle>{t('table.title')}</CardTitle>
            <CardDescription>{t('table.sub')}</CardDescription>
          </div>
          <InputWrap icon={<Search />} className="w-60">
            <Input
              className="h-[35px] text-table"
              placeholder={t('table.search')}
              aria-label={t('table.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="input-search-watched"
            />
          </InputWrap>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <SortableTableHead {...sortProps} column="name" align="left" className="w-[26%]">
                {t('table.stock')}
              </SortableTableHead>
              {/* Prices are in each stock's own currency, so they don't sort against each other. */}
              <TableHead className="text-right">{t('table.price')}</TableHead>
              <SortableTableHead {...sortProps} column="change">
                {t('table.changeToday')}
              </SortableTableHead>
              <SortableTableHead {...sortProps} column="range">
                {t('table.range')}
              </SortableTableHead>
              <SortableTableHead {...sortProps} column="target">
                {t('table.target')}
              </SortableTableHead>
              <SortableTableHead {...sortProps} column="held">
                {t('table.held')}
              </SortableTableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="py-12">
                  <div className="grid place-items-center text-center text-ink-3">
                    <Search className="mb-3 size-7 text-ink-5" aria-hidden />
                    <h3 className="mb-1.5 text-h3 text-ink">{t('table.noResults.title')}</h3>
                    <p className="m-0 max-w-[320px] text-table">
                      {t('table.noResults.description')}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            )}
            {sorted.map((row) => {
              const change = dayChange(row.currentPrice, row.previousClose);
              const sessionDay = sessionDayBeforeToday(row.priceDate);
              const current = num(row.currentPrice);
              const low = num(row.fiftyTwoWeekLow);
              const high = num(row.fiftyTwoWeekHigh);
              const targets = watchTargets(current, row.buyTargetPrice, row.sellTargetPrice);
              return (
                <TableRow
                  key={row.id}
                  className="h-[60px] cursor-pointer"
                  onClick={() => setLocation(`/stock-monitor/${encodeURIComponent(row.ticker)}`)}
                  data-testid={`watched-row-${row.ticker}`}
                >
                  <TableCell>
                    <div className="flex min-w-0 items-center gap-[10px] text-ink">
                      <AssetLogo ticker={row.ticker} type="stock" />
                      <div className="min-w-0">
                        <b className="block truncate text-table font-650">{displayName(row)}</b>
                        <small className="mt-[3px] block text-micro font-500 text-ink-4">
                          {row.ticker}
                          {row.exchange ? ` · ${exchangeName(row.exchange)}` : ''}
                        </small>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-650 text-ink num">
                    {price(row.currentPrice, row.currency)}
                  </TableCell>
                  <TableCell className="text-right num">
                    {change ? (
                      <>
                        {/* The day's change is what this screen is read for: larger than a badge. */}
                        <ChangeBadge
                          ratio={change.pct / 100}
                          digits={2}
                          className="h-[23px] gap-[5px] px-2 text-[12px] [&>span:first-child]:text-[10px]"
                        />
                        <small className="mt-[3px] block text-[10px] font-500 text-ink-4">
                          {formatNativePrice(
                            change.abs,
                            row.currency,
                            locale,
                            currencyCode,
                            undefined,
                            true
                          )}
                          {sessionDay !== null && ` · ${fmt.day(sessionDay, SESSION_DAY_FORMAT)}`}
                        </small>
                      </>
                    ) : (
                      <span className="text-ink-5">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {low !== null && high !== null && current !== null ? (
                      <RangeWithLabels
                        low={low}
                        high={high}
                        current={current}
                        targets={targets.map((x) => x.price)}
                        lowLabel={plain(low, row.currency)}
                        highLabel={plain(high, row.currency)}
                        label={`${t('table.range')} ${plain(low, row.currency)} – ${plain(high, row.currency)}`}
                      />
                    ) : (
                      <span className="text-ink-5">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right num">
                    <TargetCell
                      targets={targets}
                      currency={row.currency}
                      onEdit={() => openTarget(row)}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    {row.isHeld && row.heldInvestmentId ? (
                      <Link
                        href={`/stocks/${row.heldInvestmentId}`}
                        onClick={(e) => e.stopPropagation()}
                        title={t('actions.openInPortfolio')}
                      >
                        <Badge>{t('table.held')}</Badge>
                      </Link>
                    ) : (
                      <span className="text-ink-5">—</span>
                    )}
                  </TableCell>
                  <TableCell className="pr-3 text-right">
                    <div data-row-actions onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={tc('labels.moreActions')}
                          >
                            <Ellipsis />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => openTarget(row)}>
                            {targets.length === 0
                              ? t('actions.setTargets')
                              : t('actions.editTargets')}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              setLocation(`/stock-monitor/${encodeURIComponent(row.ticker)}`)
                            }
                          >
                            {t('actions.notes')}
                          </DropdownMenuItem>
                          {!row.isHeld && (
                            <DropdownMenuItem onSelect={() => setBuy(row)}>
                              {t('actions.buy')}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="danger"
                            onSelect={() => setPendingUnfollow(row)}
                          >
                            {t('actions.unfollow')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="flex items-center justify-between gap-4 border-t border-line px-[14px] py-3 text-micro font-500 text-ink-4">
          <span>{t('table.footer', { count: sorted.length })}</span>
          <span>{t('table.source')}</span>
        </div>
      </Card>

      {dialogs}
    </>
  );
}

/**
 * The "Cíle" cell (variant A of the prototype): one line per target, the buy target first, with
 * its arrow, kind, price and distance; a reached one as a green badge. Without a target a link
 * sets them; with one, the missing one is offered on row hover.
 */
function TargetCell({
  targets,
  currency,
  onEdit,
}: {
  targets: WatchTarget[];
  currency: string | null;
  onEdit: () => void;
}) {
  const { t } = useTranslation('stockMonitor');
  const fmt = useFormat();
  const { currencyCode } = useCurrency();
  const edit = (e: React.MouseEvent) => {
    e.stopPropagation();
    onEdit();
  };
  if (targets.length === 0) {
    return (
      <button
        type="button"
        className="text-micro font-600 text-ink-4 underline-offset-[3px] hover:text-ink hover:underline"
        onClick={edit}
      >
        {t('table.setTargets')}
      </button>
    );
  }
  const price = (value: number) => formatNativePrice(value, currency, fmt.locale, currencyCode);
  const missing = targets.length === 1 ? (targets[0].kind === 'buy' ? 'sell' : 'buy') : null;
  return (
    <span className="inline-grid justify-items-end gap-1">
      {targets.map((target) =>
        target.reached ? (
          <Badge key={target.kind} variant="gain">
            <span aria-hidden>{target.kind === 'buy' ? '↓' : '↑'}</span>
            {t(target.kind === 'buy' ? 'table.buyReached' : 'table.sellReached', {
              price: price(target.price),
            })}
          </Badge>
        ) : (
          <span key={target.kind} className="flex items-baseline gap-[7px] whitespace-nowrap">
            <span className="text-micro font-650 text-ink-4">
              <span aria-hidden className="text-ink-3">
                {target.kind === 'buy' ? '↓ ' : '↑ '}
              </span>
              {t(target.kind === 'buy' ? 'table.buy' : 'table.sell')}
            </span>
            <b className="text-table font-650 text-ink">{price(target.price)}</b>
            {target.distance !== null && (
              <small className="min-w-[44px] text-[10px] font-500 text-ink-4">
                {fmt.percent(target.distance, 1, { signed: true })}
              </small>
            )}
          </span>
        )
      )}
      {missing && (
        <button
          type="button"
          className="text-[10px] font-600 text-ink-4 opacity-0 transition-opacity duration-fast hover:text-ink hover:underline focus-visible:opacity-100 group-hover/row:opacity-100"
          onClick={edit}
        >
          {t(missing === 'buy' ? 'table.addBuy' : 'table.addSell')}
        </button>
      )}
    </span>
  );
}
