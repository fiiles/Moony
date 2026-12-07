import { useEffect, useMemo, useState } from 'react';
import { invalidateAfterPriceRefresh } from '@/lib/price-refresh';
import { useLocation, useSearch } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { History, Plus, RefreshCw, Upload } from 'lucide-react';
import type { InvestmentTransaction, StockImportBatch, StockPositions } from '@shared/schema';
import { exportApi, investmentsApi, priceApi } from '@/lib/tauri-api';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import { useStockTagsByInvestment } from '@/hooks/use-stock-tags';
import { useTransactionFx } from '@/hooks/use-fx';
import { readChecklistQuery } from '@/utils/getting-started';
import type { HoldingData } from '@/utils/stocks';
import { amountOf, toStockRow, topPerformer, totalOf } from '@/utils/positions';
import type { EventCluster } from '@/utils/chart-scale';
import {
  firstTradeDay,
  tickerSummary,
  tradeDayEvents,
  type TradeDayEvent,
} from '@/utils/trade-events';
import { PageHead } from '@/components/shell/PageHead';
import { Button } from '@/components/ui/button';
import { PreviewEmptyState } from '@/components/common/PreviewEmptyState';
import { StocksEmptyPreview } from '@/components/stocks/StocksEmptyPreview';
import { McpTip } from '@/components/common/McpTip';
import { ExportButton } from '@/components/common/ExportButton';
import { ConfirmDeleteDialog } from '@/components/common/ConfirmDeleteDialog';
import { StatSkeleton, Stats } from '@/components/common/Stat';
import PortfolioTrendCard from '@/components/common/PortfolioTrendCard';
import { ChartLegend } from '@/components/charts/ChartLegend';
import { AddInvestmentModal } from '@/components/stocks/AddInvestmentModal';
import { BuyInvestmentModal } from '@/components/stocks/BuyInvestmentModal';
import { SellInvestmentModal } from '@/components/stocks/SellInvestmentModal';
import { ManualPriceModal } from '@/components/stocks/ManualPriceModal';
import { StockImportDialog } from '@/components/stocks/import/StockImportDialog';
import { StockImportHistoryDialog } from '@/components/stocks/StockImportHistoryDialog';
import { useStockImportBatches } from '@/components/stocks/import/use-stock-import-data';
import { useStockImportMutations } from '@/hooks/use-stock-import-mutations';
import { InvestmentsSummary } from '@/components/stocks/InvestmentsSummary';
import { InvestmentsTable } from '@/components/stocks/InvestmentsTable';
import { ConversionQualityNote } from '@/components/reports/ReportQualityNote';

type RowModal = 'buy' | 'sell' | 'price' | 'delete' | null;

export default function Stocks() {
  const tagsByInvestmentId = useStockTagsByInvestment();
  const { t } = useTranslation('stocks');
  const { t: tc } = useTranslation('common');
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { currencyCode, fxRevision } = useCurrency();
  const fmt = useFormat();
  // A checklist link (`?add=investment`) opens the add dialog once; the query is dropped
  const search = useSearch();
  const [addOpen, setAddOpen] = useState(() => readChecklistQuery(search).add === 'investment');
  useEffect(() => {
    if (new URLSearchParams(search).has('add')) setLocation('/stocks', { replace: true });
  }, [search, setLocation]);
  const [importOpen, setImportOpen] = useState(false);
  const [importsOpen, setImportsOpen] = useState(false);
  const [pendingBatch, setPendingBatch] = useState<StockImportBatch | null>(null);
  const [rowModal, setRowModal] = useState<RowModal>(null);
  const [selected, setSelected] = useState<HoldingData | null>(null);

  const { data: positions, isLoading } = useQuery<StockPositions>({
    queryKey: ['investments', currencyCode, fxRevision],
    queryFn: () => investmentsApi.getAll(currencyCode),
    refetchOnMount: true,
    staleTime: 60 * 1000,
  });

  const { data: allTransactions } = useQuery<InvestmentTransaction[]>({
    queryKey: ['all-stock-transactions'],
    queryFn: () => investmentsApi.getAllTransactions(),
    staleTime: 60 * 1000,
  });

  // The trade markers of the trend card: every trade in the report currency at the rates
  // of its own day (common-day rule), like the history line they sit on.
  const { convertAt } = useTransactionFx(allTransactions);

  // No horizon of the trend card starts before the first transaction
  const earliest = useMemo(() => firstTradeDay(allTransactions ?? []), [allTransactions]);

  // Buy and sell days as events on the aggregate trend, like the crypto list:
  // one marker per day and direction, listing the tickers and the day's total.
  const trendEvents = useMemo(
    () =>
      tradeDayEvents(allTransactions ?? [], (amount, currency, date) =>
        convertAt(amount, currency, currencyCode, date)
      ),
    [allTransactions, convertAt, currencyCode]
  );

  const trendEventTip = (cluster: EventCluster<TradeDayEvent>) => {
    if (cluster.events.length > 1) {
      const first = cluster.events[0].t;
      const last = cluster.events[cluster.events.length - 1].t;
      return {
        title: t('chart.events.cluster', { count: cluster.events.length }),
        lines: [`${fmt.day(first)} – ${fmt.day(last)}`],
      };
    }
    const event = cluster.events[0];
    return {
      title: t(event.type === 'sell' ? 'chart.events.sell' : 'chart.events.buy', {
        tickers: tickerSummary(event.tickers),
      }),
      lines: [
        event.amount === null
          ? fmt.day(event.t)
          : `${fmt.day(event.t)} · ${fmt.money(event.amount, currencyCode, { decimals: 0 })}`,
      ],
    };
  };

  const refreshPricesMutation = useMutation({
    mutationFn: async () => {
      const pricesResult = await priceApi.refreshStockPrices(true);
      // The dividends of the held positions arrive with this refresh (daily per ticker).
      priceApi
        .refreshDividends()
        .then(() => queryClient.invalidateQueries({ queryKey: ['stock-dividends'] }))
        .catch(console.error);
      return pricesResult;
    },
    onSuccess: (result) => {
      void invalidateAfterPriceRefresh(queryClient);
      queryClient.invalidateQueries({ queryKey: ['dividend-summary'] });
      if (result.rate_limit_hit) {
        toast(t('toast.rateLimitReached'), { description: t('toast.rateLimitDescription') });
      } else {
        toast(t('toast.pricesRefreshed', { count: result.updated.length }), {
          description: t('toast.pricesRefreshedDescription'),
        });
      }
    },
    onError: (error: Error) => {
      toast.error(t('toast.refreshFailed'), { description: error.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => investmentsApi.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['investments'] });
      queryClient.invalidateQueries({ queryKey: ['portfolio-metrics'] });
      queryClient.invalidateQueries({ queryKey: ['all-stock-transactions'] });
      // The position's imported trades are gone: the history's counts change.
      queryClient.invalidateQueries({ queryKey: ['stock-import-batches'] });
      toast(t('toast.deleted'));
      setRowModal(null);
      setSelected(null);
    },
    onError: (error) => {
      toast.error(tc('status.error'), { description: String(error) });
    },
  });

  // Recorded imports (CSV and MCP) for "Historie importů"; the button shows once there is one.
  const { data: importBatches = [] } = useStockImportBatches(true);
  const { undoBatch } = useStockImportMutations();
  const confirmDeleteBatch = async () => {
    if (!pendingBatch) return;
    try {
      const outcome = await undoBatch.mutateAsync(pendingBatch.id);
      toast(
        pendingBatch.remainingCount > 0
          ? t('importHistory.deleted', { count: outcome.removed })
          : t('importHistory.recordDeleted')
      );
      setPendingBatch(null);
    } catch (error) {
      toast.error(t('importWizard.toast.undoFailed'), { description: String(error) });
    }
  };

  // Positions as the backend values them in the report currency (ADR 0011)
  const reportCurrency = positions?.currency ?? currencyCode;
  const holdings = useMemo(
    () =>
      (positions?.items ?? []).map(toStockRow).sort((a, b) =>
        (a.companyName || '').localeCompare(b.companyName || '', undefined, {
          sensitivity: 'base',
        })
      ),
    [positions]
  );
  const totals = positions?.totals;
  const totalCost = totalOf(totals?.costBasis);
  const unrealizedGain = totalOf(totals?.unrealizedGain);
  const top = topPerformer(holdings);
  const metrics = {
    totalValue: totalOf(totals?.value),
    totalCost,
    overallGainLoss: unrealizedGain,
    overallGainLossPercent: totals?.unrealizedGainPercent ?? 0,
    estimatedDividendYield: totalOf(totals?.yearlyDividend),
    topPerformer: top
      ? {
          ticker: top.ticker,
          companyName: top.companyName,
          gainLossPercent: top.gainLossPercent ?? 0,
        }
      : null,
  };
  const realizedGain = amountOf(totals?.realizedGain) ?? 0;
  const openPositions = holdings.filter((h) => h.quantity > 0);
  const latestFetchedAt = holdings.reduce<Date | undefined>((latest, h) => {
    if (!h.fetchedAt) return latest;
    const date = new Date(h.fetchedAt * 1000);
    return !latest || date > latest ? date : latest;
  }, undefined);

  const openRowModal = (modal: RowModal) => (holding: HoldingData) => {
    setSelected(holding);
    setRowModal(modal);
  };
  const closeRowModal = (open: boolean) => {
    if (!open) {
      setRowModal(null);
      setSelected(null);
    }
  };

  const isEmpty = !isLoading && holdings.length === 0;

  return (
    <>
      <PageHead
        eyebrow={t('eyebrow')}
        title={t('title')}
        description={t('subtitle')}
        actions={
          !isEmpty && (
            <>
              {/* Up to five actions: below 1280 px refresh, export and history show only their icons */}
              <Button
                variant="outline"
                onClick={() => refreshPricesMutation.mutate()}
                disabled={refreshPricesMutation.isPending}
                loading={refreshPricesMutation.isPending}
                title={t('refreshPrices')}
                className="max-xl:px-[11px]"
              >
                <RefreshCw />
                <span className="max-xl:sr-only">{t('refreshPrices')}</span>
              </Button>
              <ExportButton exportFn={exportApi.stockTransactions} label={t('export')} compact />
              {importBatches.length > 0 && (
                <Button
                  variant="outline"
                  onClick={() => setImportsOpen(true)}
                  title={t('importHistory.title')}
                  className="max-xl:px-[11px]"
                >
                  <History />
                  <span className="max-xl:sr-only">{t('importHistory.title')}</span>
                </Button>
              )}
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload />
                {t('importCSV')}
              </Button>
              <Button onClick={() => setAddOpen(true)}>
                <Plus />
                {t('addInvestment')}
              </Button>
            </>
          )
        }
      />

      {isLoading ? (
        <Stats className="grid-cols-[1.2fr_0.9fr_0.9fr_0.9fr]">
          <StatSkeleton />
          <StatSkeleton />
          <StatSkeleton />
          <StatSkeleton />
        </Stats>
      ) : isEmpty ? (
        <PreviewEmptyState
          preview={<StocksEmptyPreview />}
          title={t('emptyPreview.title')}
          description={t('emptyPreview.description')}
          actions={
            <>
              <Button onClick={() => setAddOpen(true)}>
                <Plus />
                {t('addInvestment')}
              </Button>
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload />
                {t('emptyPreview.importBroker')}
              </Button>
            </>
          }
          footer={<McpTip domain="stocks" />}
        />
      ) : (
        <>
          <ConversionQualityNote quality={positions?.fxQuality} currency={reportCurrency} />
          <InvestmentsSummary
            currency={reportCurrency}
            metrics={metrics}
            positionCount={openPositions.length}
            realizedGain={realizedGain}
            isLoading={refreshPricesMutation.isPending}
            latestFetchedAt={latestFetchedAt}
          />

          <PortfolioTrendCard<TradeDayEvent>
            type="investments"
            currentValue={metrics.totalValue}
            missingCurrencies={positions?.fxQuality.missingCurrencies}
            isRefreshing={refreshPricesMutation.isPending}
            earliest={earliest}
            events={trendEvents}
            renderEventTip={trendEventTip}
            legend={
              <ChartLegend
                items={[
                  { label: t('chart.legend.value'), swatch: { kind: 'line' } },
                  { label: t('chart.legend.buy'), swatch: { kind: 'event', type: 'buy' } },
                  { label: t('chart.legend.sell'), swatch: { kind: 'event', type: 'sell' } },
                ]}
              />
            }
          />

          <InvestmentsTable
            currency={reportCurrency}
            totalValue={metrics.totalValue}
            holdings={holdings}
            tagsByInvestmentId={tagsByInvestmentId}
            isLoading={refreshPricesMutation.isPending}
            onViewDetail={(h) => setLocation(`/stocks/${h.id}`)}
            onBuy={openRowModal('buy')}
            onSell={openRowModal('sell')}
            onUpdatePrice={openRowModal('price')}
            onDelete={openRowModal('delete')}
          />
        </>
      )}

      <AddInvestmentModal
        open={addOpen}
        onOpenChange={setAddOpen}
        onOpenImport={() => setImportOpen(true)}
      />
      {/* One instance for both layouts: after the import the table replaces the empty
          state, and the result screen must survive that switch */}
      <StockImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <StockImportHistoryDialog
        open={importsOpen}
        onOpenChange={setImportsOpen}
        batches={importBatches}
        onDelete={(batch) => {
          setImportsOpen(false);
          setPendingBatch(batch);
        }}
      />
      <ConfirmDeleteDialog
        open={pendingBatch != null}
        onOpenChange={(next) => {
          if (!next) setPendingBatch(null);
        }}
        title={t('importHistory.deleteTitle')}
        description={
          pendingBatch && pendingBatch.remainingCount > 0
            ? `${t('importWizard.undo.description', {
                count: pendingBatch.remainingCount,
                file: pendingBatch.fileName,
              })} ${t('importWizard.undo.consequences')}`
            : t('importHistory.recordDescription', { file: pendingBatch?.fileName ?? '' })
        }
        confirmLabel={t(
          pendingBatch && pendingBatch.remainingCount > 0
            ? 'importHistory.deleteConfirm'
            : 'importHistory.deleteRecord'
        )}
        isPending={undoBatch.isPending}
        onConfirm={() => void confirmDeleteBatch()}
      />
      <BuyInvestmentModal
        investment={selected}
        open={rowModal === 'buy'}
        onOpenChange={closeRowModal}
      />
      <SellInvestmentModal
        investment={selected}
        open={rowModal === 'sell'}
        onOpenChange={closeRowModal}
      />
      <ManualPriceModal
        investment={selected}
        open={rowModal === 'price'}
        onOpenChange={closeRowModal}
      />
      <ConfirmDeleteDialog
        open={rowModal === 'delete'}
        onOpenChange={closeRowModal}
        title={t('confirmDelete.title')}
        description={t('confirmDelete.description', { name: selected?.companyName ?? '' })}
        onConfirm={() => selected && deleteMutation.mutate(selected.id)}
        isPending={deleteMutation.isPending}
        confirmLabel={t('actions.deletePosition')}
      />
    </>
  );
}
