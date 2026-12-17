import { useCallback, useEffect, useMemo, useState } from 'react';
import { undoDescriptionSentences } from '@/components/bank-accounts/csv-import/undo-description';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useLocation, useRoute, useSearch } from 'wouter';
import {
  CalendarSearch,
  Ellipsis,
  FileClock,
  History,
  List,
  ListFilter,
  Pencil,
  Percent,
  Plus,
  SquarePen,
  Trash2,
  Upload,
  WandSparkles,
} from 'lucide-react';
import type {
  BankAccountWithInstitution,
  CsvImportBatch,
  BankBalanceRecord,
  BankTransaction,
  InsertBankAccount,
  SavingsAccountZone,
} from '@shared/schema';
import { recordCurrency } from '@shared/currencies';
import {
  useBankAccountMutations,
  useBankTransactionMutations,
} from '@/hooks/use-bank-account-mutations';
import { useCategories } from '@/hooks/use-categories';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import { calculateZonedInterest } from '@/utils/bank-account-zones';
import {
  hasRecentRows,
  monthLabelDate,
  monthOf,
  monthlyFlows,
  newestMonthWithRows,
  recentWindowStart,
  summarizeFlow,
} from '@/utils/bank-activity';
import {
  averageMonthlyChange,
  balancesRemovedByUndo,
  changeThisYear,
  newestRecord,
} from '@/utils/balance-records';
import { utcDayFloor } from '@/utils/chart-axis';
import type { EventCluster } from '@/utils/chart-scale';
import { completeAccountIdentifier } from '@/utils/iban-utils';
import { CHART_PERIODS, chartPeriodStart, type ChartPeriod } from '@/utils/period';
import { BankAccountFormDialog } from '@/components/bank-accounts/BankAccountFormDialog';
import { InterestDialog } from '@/components/bank-accounts/InterestDialog';
import { MissingOrFailed } from '@/mobile/components/LoadError';
import { ScaledChartLegend, ScaledEmptyState } from '@/mobile/components/Scaled';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { RowMenuItem } from '@/mobile/components/RowMenu';
import { ButtonPair, ButtonStack, type PairButton } from '@/mobile/components/ButtonPair';
import { DetailSub } from '@/mobile/components/DetailSub';
import { DayBlock, DayHead } from '@/mobile/components/DayHead';
import { EntityRows } from '@/mobile/components/EntityRow';
import { FlowStrip } from '@/mobile/components/FlowStrip';
import { Hero } from '@/mobile/components/Hero';
import { LedgerRow } from '@/mobile/components/LedgerRow';
import { SearchField } from '@/mobile/components/SearchField';
import { SectionHead } from '@/mobile/components/SectionHead';
import { Segment } from '@/mobile/components/Segment';
import { StatRow, type StatItem } from '@/mobile/components/StatRow';
import { useAccountDetail } from '@/mobile/hooks/use-account-detail';
import { useAutoCategorize } from '@/mobile/hooks/use-auto-categorize';
import { useBack, useBackLabel } from '@/mobile/hooks/use-back';
import { useDeleteAndLeave } from '@/mobile/hooks/use-delete-and-leave';
import { useDeleteDescription } from '@/mobile/hooks/use-delete-description';
import { leaveAfterSheet } from '@/mobile/hooks/use-leave-after-sheet';
import { useImportSheet } from '@/mobile/hooks/use-import-sheet';
import { useUndoImport } from '@/mobile/hooks/use-undo-import';
import { useSpendingPlanIndex } from '@/hooks/use-spending-plans';
import { useLedger, type Ledger } from '@/mobile/hooks/use-ledger';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { useTransactionDay } from '@/mobile/hooks/use-transaction-day';
import { useRetained } from '@/mobile/hooks/use-retained';
import { useRowIntent } from '@/mobile/hooks/use-row-intent';
import { hasUncategorized, showsInterest } from '@/mobile/lib/account-menu';
import {
  accountActions,
  accountDetailSub,
  hasMonthlyAverage,
  transactionState,
  type AccountAction,
} from '@/mobile/lib/account-detail';
import { balanceLine } from '@/mobile/lib/balance-line';
import { hasDashedSegment, splitDerived } from '@/mobile/lib/scrub';
import { recentCategoryIds } from '@/mobile/lib/category-pick';
import { cashChange } from '@/mobile/lib/finance-rows';
import { transactionFromSearch } from '@/mobile/lib/move-path';
import {
  activeFilterCount,
  DEFAULT_LEDGER,
  groupByDay,
  periodForMonth,
  type LedgerKind,
  type LedgerState,
} from '@/mobile/lib/ledger';
import { NavIconButton, NavTextButton } from '@/mobile/shell/NavBar';
import { accountPath, routes } from '@/mobile/shell/routes';
import { Screen } from '@/mobile/shell/Screen';
import { AddTransactionSheet } from '@/mobile/sheets/AddTransactionSheet';
import { BalanceHistorySheet } from '@/mobile/sheets/BalanceHistorySheet';
import { CategoryPickerSheet } from '@/mobile/sheets/CategoryPickerSheet';
import { ConfirmSheet } from '@/mobile/sheets/ConfirmSheet';
import { FilterSheet } from '@/mobile/sheets/FilterSheet';
import { ImportHistorySheet } from '@/mobile/sheets/ImportHistorySheet';
import { RecordBalancesSheet } from '@/mobile/sheets/RecordBalancesSheet';
import { TransactionSheet } from '@/mobile/sheets/TransactionSheet';
import { useListText } from '@/mobile/hooks/use-list-text';

type SheetKind =
  | 'record'
  | 'edit'
  | 'addTransaction'
  | 'balanceHistory'
  | 'importHistory'
  | 'deleteAccount'
  | 'interest'
  | 'filter';

type RecordEvent = { id: string; t: number; type: 'mark' };

/** The hero opens on a year of the balance line (the desktop's window). */
const DEFAULT_PERIOD: ChartPeriod = '1Y';

/** The `.m-card` material. */
const CARD =
  'mb-3.5 rounded-r4 border border-line bg-[linear-gradient(180deg,var(--paper),var(--paper-2))] shadow-e1';

/** Route entry: another account remounts the page, so its period, filters and sheets start over. */
export default function AccountDetail() {
  const [, params] = useRoute(routes.accountDetail);
  return <AccountDetailPage key={params?.id} id={params?.id} />;
}

/**
 * The bank account detail (spec §8.4, prototype frame 04, note 8): the nav bar with the account's
 * name and `···`, its "banka · měna · číslo" line, the buttons under the hero (`accountActions`: on an
 * account without payments the import leads, with the balance and a new payment beside it; otherwise
 * the balance leads beside the import, or beside a new payment on a hand-kept account), the hero with the balance-record step line and the stats that have data, the flows
 * strip of 12 months (a tapped month filters the ledger), and the ledger: search, the segment, the
 * filter sheet, rows grouped by day under sticky heads, loaded page by page as it scrolls. A row
 * opens the transaction sheet on a tap or a swipe right and the category picker on a swipe left (the
 * sheet's Kategorie row opens the picker over it); a long press is its menu.
 * `?category=uncategorized` (the Finance row) opens the ledger on the payments without a category;
 * `?tx=<id>` (Přehled's "Poslední pohyby") opens that payment's sheet.
 *
 * `···` → Upravit is the desktop's account form; Úročení (accounts with zones or a rate, as on the
 * desktop) is the desktop's interest dialog; Automatická kategorizace runs the rules over the
 * account's payments without a category (`useAutoCategorize`); Smazat účet asks in a confirm sheet; the page owns
 * the delete (`useDeleteAndLeave`, as the loan's): it keeps showing the account until the screen has
 * gone back to Finance, then drops the account's own queries. The writes are the desktop's
 * (`useBankAccountMutations`), which refresh every money flow and record the snapshot.
 */
function AccountDetailPage({ id }: { id: string | undefined }) {
  const { t } = useTranslation('mobile');
  const { t: tb } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const { currencyCode } = useCurrency();
  // Money as text for the flows strip's accessible names and the flows line
  const moneyText = useMoneyText();
  const back = useBack(routes.finance);
  // The page the push came from (another tab, a sheet: `backLabel`), else the parent
  const backText = useBackLabel(t('tabs.finance'));
  const search = useSearch();
  const detail = useAccountDetail(id);
  const { records, zones, history, historyRows, historyLoaded } = detail;
  const { categories } = useCategories();

  const [state, setState] = useState<LedgerState>(() => ({
    ...DEFAULT_LEDGER,
    categoryId:
      new URLSearchParams(search).get('category') === 'uncategorized' ? 'uncategorized' : null,
  }));
  const debouncedSearch = useDebouncedValue(state.search, 300);
  const ledgerState = useMemo(
    () => ({ ...state, search: debouncedSearch }),
    [state, debouncedSearch]
  );
  const ledger = useLedger(id, ledgerState);
  const { deleteTransaction } = useBankTransactionMutations();
  const describeDelete = useDeleteDescription();
  const { openImport } = useImportSheet();

  const [period, setPeriod] = useState<ChartPeriod>(DEFAULT_PERIOD);
  const [sheet, setSheet] = useState<SheetKind | null>(null);
  const { updateAccount, deleteAccount } = useBankAccountMutations();
  const exit = useDeleteAndLeave({
    home: routes.finance,
    pathOf: accountPath,
    keysOf: (accountId) => [
      ['bank-account', accountId],
      ['bank-account-zones', accountId],
      ['bank-balance-records', accountId],
      ['bank-transactions', accountId],
      ['import-batches', accountId],
    ],
    remove: (accountId) => deleteAccount.mutateAsync(accountId),
    closeSheet: () => setSheet(null),
  });
  // An account being deleted stays on screen (as it was) until the screen has left: the refresh
  // after the delete finds no account, and the confirm sheet lives under it
  const keptAccount = useRetained(detail.account ?? null);
  const account = exit.deleting ? keptAccount : detail.account;
  // An account row's menu (README §13, Gestures) opens the balance or the new transaction here
  useRowIntent(
    { record: () => setSheet('record'), addTransaction: () => setSheet('addTransaction') },
    !!account
  );
  // The kept account's own currency: once it is gone the detail falls back to the default one
  const currency = account ? recordCurrency(account.currency) : detail.currency;
  // The row of the transaction sheet and the row of the category picker (the same one while the
  // picker is open over the sheet). They hold the row as the sheets saw it last: a write the
  // sheets make is reported through `patchTx`, since the ledger may no longer list the row once
  // it has a category (the uncategorized filter) and then cannot say what it became.
  const [openTx, setOpenTx] = useState<BankTransaction | null>(null);
  // `?tx=<id>` (a "Poslední pohyby" row on Přehled) opens that payment's sheet once the history
  // has it; the query is then dropped, so the way back here does not open it again
  const [, setLocation] = useLocation();
  const linkedTx = transactionFromSearch(search);
  const [handledTx, setHandledTx] = useState<string | null>(null);
  // Done during render, as the ledger preset of the desktop's account page: React re-renders at once
  if (linkedTx !== null && historyLoaded && handledTx !== linkedTx) {
    setHandledTx(linkedTx);
    const tx = history.find((row) => row.id === linkedTx);
    if (tx) setOpenTx(tx);
  }
  useEffect(() => {
    // The entry's state (the back label of a push from Přehled) stays with it
    if (id && linkedTx !== null && historyLoaded) {
      setLocation(accountPath(id), { replace: true, state: window.history.state });
    }
  }, [id, linkedTx, historyLoaded, setLocation]);
  const [pickFor, setPickFor] = useState<BankTransaction | null>(null);
  const patchTx = (txId: string, patch: Partial<BankTransaction>) => {
    const apply = (tx: BankTransaction | null) => (tx?.id === txId ? { ...tx, ...patch } : tx);
    setOpenTx(apply);
    setPickFor(apply);
  };
  // "Naposledy použité" follows the account's whole history, not the filtered ledger: under
  // "Nezařazené platby" every loaded row is uncategorized and a search or segment narrows the rows
  const recentIds = useMemo(() => recentCategoryIds(history, 5), [history]);
  // The row to delete stays while its sheet slides away, so the sentence does not blank out
  const [pendingDelete, setPendingDelete] = useState<BankTransaction | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Stable, so the ledger's memoized rows are not re-rendered by every render of the page
  const askDelete = useCallback((tx: BankTransaction) => {
    setPendingDelete(tx);
    setDeleteOpen(true);
  }, []);
  const closeSheet = (open: boolean) => !open && setSheet(null);
  // The import to take back is kept until the next opening sets another, so the title, label and
  // sentence do not change while the sheet slides away; `undoOpen` alone opens and closes it
  const [pendingUndo, setPendingUndo] = useState<CsvImportBatch | null>(null);
  const [undoOpen, setUndoOpen] = useState(false);
  const undo = useUndoImport();
  const undoLabel = tb(
    pendingUndo?.linkedCount ? 'readiness.deleteImported' : 'readiness.deleteRecord'
  );
  // Balances the import being taken back wrote (the sentence says they go too)
  const undoBalances = pendingUndo ? balancesRemovedByUndo(records, pendingUndo.id) : 0;
  const undoDescription = undoDescriptionSentences({
    description: tb('readiness.deleteBatchDescription', {
      count: pendingUndo?.linkedCount ?? 0,
      file: pendingUndo?.fileName,
      period: pendingUndo?.dateRange?.from
        ? `${fmt.day(pendingUndo.dateRange.from)} – ${fmt.day(pendingUndo.dateRange.to ?? pendingUndo.dateRange.from)}`
        : tb('readiness.unknownDate'),
    }),
    promoted: pendingUndo?.promotedCount
      ? tb('readiness.deleteBatchPromoted', { count: pendingUndo.promotedCount })
      : null,
    balances:
      undoBalances > 0 ? tb('readiness.deleteBatchBalances', { count: undoBalances }) : null,
    irreversible: tb('readiness.deleteBatchFinal'),
    linkedCount: pendingUndo?.linkedCount ?? 0,
  });

  // "Automatická kategorizace" (the desktop's batch run over the account's payments without a
  // category); one run at a time
  const autoCategorize = useAutoCategorize();
  const [categorizing, setCategorizing] = useState(false);
  const runAutoCategorize = () => {
    if (!id || categorizing) return;
    if (historyLoaded && !hasUncategorized(history)) {
      toast(t('account.autoCategorizeAllDone'));
      return;
    }
    setCategorizing(true);
    void autoCategorize(id).finally(() => setCategorizing(false));
  };

  const today = utcDayFloor(Date.now() / 1000);
  const money0 = (value: number) => moneyText(value, currency, { decimals: 0 });
  const signed0 = (value: number) => moneyText(value, currency, { signed: true, decimals: 0 });

  // Rows of the ledger from a flows month: tapping the selected month again lets it go
  const selectMonth = (month: number) =>
    setState((s) =>
      s.month === month
        ? { ...s, month: null, preset: 'allTime', from: null, to: null }
        : { ...s, month, preset: 'custom', ...periodForMonth(month) }
    );

  const balance = account ? parseFloat(account.balance || '0') || 0 : 0;
  // No balance recorded yet: the hero still stands, saying so, with the actions under it (D8)
  const hasBalance = balance !== 0 || records.length > 0;
  const sub = account
    ? accountDetailSub({
        institution: account.institution?.name,
        currency,
        identifier: completeAccountIdentifier(account.iban, account.bban, null),
        mainCurrency: currencyCode,
        imported: detail.batches.length > 0,
      })
    : null;
  // Whether the account has payments decides its buttons (accountActions, spec 2026-12-06 G):
  // without any, "Importovat výpis" leads whatever the account's kind
  const manual = sub?.manual ?? false;
  const transactions = transactionState({ loaded: historyLoaded, count: history.length });
  const buttons = accountActions({ transactions, manual });
  const currentMonth = monthOf(today);

  const importStatement = () =>
    account && openImport({ accountId: id, source: 'account', from: account.name });
  const action: Record<AccountAction, PairButton> = {
    record: { label: t('account.record'), icon: Pencil, onClick: () => setSheet('record') },
    import: { label: t('account.import'), icon: Upload, onClick: importStatement },
    addTransaction: {
      label: tb('transaction.add'),
      icon: Plus,
      onClick: () => setSheet('addTransaction'),
    },
  };
  // Under the hero (D8): a full-width import over the other two on an empty account, else the pair
  const actions =
    account &&
    (buttons.secondary.length === 2 ? (
      <ButtonStack
        primary={action[buttons.primary]}
        secondary={[action[buttons.secondary[0]], action[buttons.secondary[1]]]}
      />
    ) : (
      <ButtonPair primary={action[buttons.primary]} secondary={action[buttons.secondary[0]]} />
    ));

  return (
    <Screen
      title={account?.name ?? ''}
      large
      leading={<NavTextButton label={backText} onClick={back} chevron />}
      trailing={
        account && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <NavIconButton aria-label={tc('labels.moreActions')}>
                <Ellipsis strokeWidth={1.75} aria-hidden />
              </NavIconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[220px]">
              <RowMenuItem onSelect={() => setSheet('edit')}>
                <SquarePen strokeWidth={1.75} aria-hidden />
                {t('account.menu.edit')}
              </RowMenuItem>
              {/* What the buttons under the hero do not hold (C14) */}
              {buttons.menu.map((key) => {
                const Icon = action[key].icon;
                return (
                  <RowMenuItem key={key} onSelect={action[key].onClick}>
                    <Icon strokeWidth={1.75} aria-hidden />
                    {action[key].label}
                  </RowMenuItem>
                );
              })}
              <RowMenuItem onSelect={() => setSheet('balanceHistory')}>
                <History strokeWidth={1.75} aria-hidden />
                {t('account.menu.balanceHistory')}
              </RowMenuItem>
              <RowMenuItem onSelect={() => setSheet('importHistory')}>
                <FileClock strokeWidth={1.75} aria-hidden />
                {t('account.menu.importHistory')}
              </RowMenuItem>
              {showsInterest(account) && (
                <RowMenuItem onSelect={() => setSheet('interest')}>
                  <Percent strokeWidth={1.75} aria-hidden />
                  {tb('menu.interest')}
                </RowMenuItem>
              )}
              <RowMenuItem disabled={categorizing} onSelect={runAutoCategorize}>
                <WandSparkles strokeWidth={1.75} aria-hidden />
                {tb('categorization.autoCategorize')}
              </RowMenuItem>
              <DropdownMenuSeparator />
              <RowMenuItem variant="danger" onSelect={() => setSheet('deleteAccount')}>
                <Trash2 strokeWidth={1.75} aria-hidden />
                {t('account.menu.delete')}
              </RowMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    >
      {detail.isLoading ? (
        <DetailSkeleton />
      ) : !account ? (
        <MissingOrFailed>{tb('detail.notFound')}</MissingOrFailed>
      ) : (
        <>
          {/* "Fio · 2100123456/2010" under the large title; "Vedeno ručně" for a hand-kept account */}
          {sub && (sub.manual || sub.parts.length > 0) && (
            <DetailSub>
              {[sub.manual ? t('account.manual') : null, ...sub.parts].filter(Boolean).join(' · ')}
            </DetailSub>
          )}
          {hasBalance ? (
            <>
              <BalanceHero
                account={account}
                balance={balance}
                records={records}
                historyRows={historyRows}
                currency={currency}
                today={today}
                period={period}
                onPeriodChange={setPeriod}
              />
              {actions}
              <BalanceStats
                account={account}
                balance={balance}
                records={records}
                zones={zones}
                currency={currency}
                today={today}
              />
            </>
          ) : (
            <>
              <Hero
                label={t('account.noBalance.label')}
                value={0}
                formatValue={money0}
                note={t('account.noBalance.note')}
              />
              {actions}
            </>
          )}
          {/* Toky holds its place while the history loads, so the ledger does not jump down (C11) */}
          {detail.historyPending ? (
            <FlowsSkeleton />
          ) : (
            historyLoaded &&
            hasRecentRows(history, currentMonth) && (
              <section>
                <FlowsSection
                  historyRows={historyRows}
                  currentMonth={currentMonth}
                  selected={state.month ?? newestMonthWithRows(historyRows)}
                  onSelect={selectMonth}
                  money0={money0}
                  signed0={signed0}
                  foreignMissing={detail.foreignMissing}
                />
              </section>
            )
          )}
          {transactions !== 'none' ? (
            <LedgerSection
              ledger={ledger}
              state={state}
              onStateChange={setState}
              categories={categories}
              onFilter={() => setSheet('filter')}
              onOpen={setOpenTx}
              onCategorize={setPickFor}
              onDelete={askDelete}
            />
          ) : (
            <ScaledEmptyState
              bare
              icon={<List />}
              title={t('account.noTransactions.title')}
              description={t('account.noTransactions.text')}
              className="px-5 py-8"
            />
          )}

          <RecordBalancesSheet
            open={sheet === 'record'}
            onOpenChange={closeSheet}
            accountIds={[account.id]}
            title={t('account.record')}
          />
          <AddTransactionSheet
            open={sheet === 'addTransaction'}
            onOpenChange={closeSheet}
            accountId={account.id}
            currency={currency}
            categories={categories}
          />
          <BalanceHistorySheet
            open={sheet === 'balanceHistory'}
            onOpenChange={closeSheet}
            accountId={account.id}
            records={records}
            currency={currency}
          />
          <ImportHistorySheet
            open={sheet === 'importHistory'}
            onOpenChange={closeSheet}
            batches={detail.batches}
            onUndo={(batch) =>
              // The confirm sheet opens once the history sheet has gone, as the desktop's dialog does
              leaveAfterSheet(
                () => setSheet(null),
                () => {
                  setPendingUndo(batch);
                  setUndoOpen(true);
                }
              )
            }
          />
          {/* The desktop's dialog, which the phone shell draws as a sheet */}
          <InterestDialog
            open={sheet === 'interest'}
            onOpenChange={closeSheet}
            account={account}
            zones={zones}
            balance={balance}
            currency={currency}
          />
          <ConfirmSheet
            open={undoOpen}
            onOpenChange={setUndoOpen}
            title={undoLabel}
            description={undoDescription}
            confirmLabel={undoLabel}
            isPending={undo.isPending}
            onConfirm={() =>
              pendingUndo && undo.mutate(pendingUndo.id, { onSuccess: () => setUndoOpen(false) })
            }
          />
          {/* The desktop's account form; a balance is recorded in its own sheet, as on the desktop */}
          <BankAccountFormDialog
            open={sheet === 'edit'}
            onOpenChange={closeSheet}
            account={account}
            formatMoney={moneyText}
            initialZones={zones.map((zone) => ({
              id: zone.id,
              fromAmount: zone.fromAmount,
              toAmount: zone.toAmount || '',
              interestRate: zone.interestRate,
            }))}
            onSubmit={(data, formZones) => {
              const { id: accountId, ...update } = data as InsertBankAccount & { id: string };
              updateAccount.mutate(
                { id: accountId, data: update, zones: formZones },
                { onSuccess: () => setSheet(null) }
              );
            }}
            isLoading={updateAccount.isPending}
            onRecordBalance={() => setSheet('record')}
          />
          <ConfirmSheet
            open={sheet === 'deleteAccount'}
            onOpenChange={closeSheet}
            title={tb('confirmDelete.title')}
            description={tb('confirmDelete.descriptionNamed', { name: account.name })}
            confirmLabel={tb('deleteAccount')}
            isPending={deleteAccount.isPending}
            onConfirm={() => exit.run(account.id)}
          />
          <FilterSheet
            open={sheet === 'filter'}
            onOpenChange={closeSheet}
            state={state}
            categories={categories}
            onApply={setState}
          />
          <TransactionSheet
            tx={openTx}
            open={openTx !== null}
            onOpenChange={(open) => !open && setOpenTx(null)}
            category={categories.find((c) => c.id === openTx?.categoryId)}
            flow={openTx ? ledger.flowById.get(openTx.id) : undefined}
            onPickCategory={() => setPickFor(openTx)}
            onChange={(patch) => openTx && patchTx(openTx.id, patch)}
          />
          <CategoryPickerSheet
            tx={pickFor}
            open={pickFor !== null}
            onOpenChange={(open) => !open && setPickFor(null)}
            categories={categories}
            recentIds={recentIds}
            onChange={(patch) => pickFor && patchTx(pickFor.id, patch)}
          />
          <ConfirmSheet
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
            title={tb('confirmDeleteTransaction.title')}
            description={pendingDelete ? describeDelete(pendingDelete) : ''}
            confirmLabel={tb('transaction.delete')}
            onConfirm={() => {
              if (!pendingDelete) return;
              deleteTransaction.mutate(pendingDelete.id, { onSuccess: () => setDeleteOpen(false) });
            }}
            isPending={deleteTransaction.isPending}
          />
        </>
      )}
    </Screen>
  );
}

/**
 * "Zůstatek k 10. 10.": the balance, the 30-day flow net as the change line, and the step line
 * through the balance records with a ○ mark on each (a tap says its day and source).
 */
function BalanceHero({
  account,
  balance,
  records,
  historyRows,
  currency,
  today,
  period,
  onPeriodChange,
}: {
  account: BankAccountWithInstitution;
  balance: number;
  records: readonly BankBalanceRecord[];
  historyRows: readonly BankTransaction[];
  currency: string;
  today: number;
  period: ChartPeriod;
  onPeriodChange: (period: ChartPeriod) => void;
}) {
  const { t } = useTranslation('mobile');
  const { t: tb } = useTranslation('bank_accounts');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const money0 = (value: number) => moneyText(value, currency, { decimals: 0 });

  const newest = newestRecord(records);
  const asOf = newest?.asOf ?? account.balanceAsOf;
  const last30 = useMemo(
    () =>
      summarizeFlow(
        historyRows.filter((row) => row.bookingDate >= recentWindowStart(today)),
        currency
      ),
    [historyRows, today, currency]
  );
  const change = last30.count > 0 ? cashChange(balance, last30.net) : null;

  // A chart needs a line of two points; one record dated today has none yet
  const charted = useMemo(
    () => balanceLine(records, today, undefined).points.length > 1,
    [records, today]
  );
  const line = useMemo(
    () => balanceLine(records, today, chartPeriodStart(period, today)),
    [records, today, period]
  );
  const events = useMemo<RecordEvent[]>(
    () => line.marks.map((mark) => ({ id: mark.id, t: mark.t, type: 'mark' })),
    [line]
  );
  const recordById = useMemo(() => new Map(records.map((r) => [r.id, r])), [records]);
  const recordTip = (cluster: EventCluster<RecordEvent>) => {
    const record = recordById.get(cluster.events[0].id);
    if (!record) return { title: '', lines: [] };
    return {
      title: money0(Number(record.amount) || 0),
      lines: [
        tb('balanceHero.recordTip', {
          date: fmt.day(record.asOf),
          source: tb(
            record.source === 'statement'
              ? 'balanceHistory.sourceStatement'
              : 'balanceHistory.sourceManual'
          ),
        }),
      ],
    };
  };

  return (
    <Hero<RecordEvent>
      label={
        asOf != null
          ? tb('balanceHero.label', { date: fmt.day(asOf) })
          : tb('balanceHero.unknownDate')
      }
      value={balance}
      formatValue={money0}
      change={
        change
          ? {
              ratio: change.ratio,
              text: t('finance.change30', {
                amount: moneyText(change.delta, currency, { signed: true, decimals: 0 }),
              }),
            }
          : undefined
      }
      note={last30.count === 0 ? t('finance.noMovements') : undefined}
      {...(charted && {
        period,
        periods: CHART_PERIODS,
        onPeriodChange,
        points: line.points,
        step: true,
        events,
        renderEventTip: recordTip,
        chartLabel: tb('chart.balance'),
      })}
    >
      {charted && hasDashedSegment(splitDerived(line.points)) && (
        <ScaledChartLegend
          items={[
            {
              label: tb('balanceHero.fromStatement'),
              swatch: { kind: 'dash', color: 'var(--chart-line)' },
            },
            { label: tb('balanceHero.record'), swatch: { kind: 'event', type: 'mark' } },
          ]}
        />
      )}
    </Hero>
  );
}

/** Změna letos, Průměrně za měsíc, Roční úrok: only the stats that have data, none without any. */
function BalanceStats({
  account,
  balance,
  records,
  zones,
  currency,
  today,
}: {
  account: BankAccountWithInstitution;
  balance: number;
  records: readonly BankBalanceRecord[];
  zones: readonly SavingsAccountZone[];
  currency: string;
  today: number;
}) {
  const { t } = useTranslation('mobile');
  const { t: tb } = useTranslation('bank_accounts');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const signed0 = (value: number) => moneyText(value, currency, { signed: true, decimals: 0 });

  const thisYear = changeThisYear(records, today);
  const avg = averageMonthlyChange(records);
  const zoned = account.hasZoneDesignation && zones.length > 0;
  const simpleRate = parseFloat(account.interestRate ?? '0') || 0;
  const yearlyInterest = zoned
    ? calculateZonedInterest(balance, zones)
    : balance * (simpleRate / 100);

  const stats: StatItem[] = [];
  if (thisYear) {
    stats.push({
      label: t('stat.changeYtd'),
      value: signed0(thisYear.delta),
      note: tb('balanceStats.vsRecordAt', { date: fmt.day(thisYear.baseDay) }),
    });
  }
  // One month's change is no average (D10)
  if (avg && hasMonthlyAverage(avg)) {
    stats.push({
      label: t('stat.avgPerMonth'),
      value: signed0(avg.perMonth),
      note: avg.sinceFirst
        ? tb('balanceStats.sinceFirstRecord', { count: avg.months })
        : tb('balanceStats.last12Months'),
    });
  }
  if (zoned || simpleRate > 0) {
    stats.push({
      label: t('stat.yearlyInterest'),
      value: moneyText(yearlyInterest, currency, { decimals: 0 }),
      note: zoned
        ? tb('balanceStats.effectiveZoned', {
            rate: fmt.percent(balance > 0 ? yearlyInterest / balance : 0, 2),
          })
        : tb('balanceStats.simpleRate', { rate: fmt.percent(simpleRate / 100, 2) }),
    });
  }
  return stats.length > 0 ? <StatRow stats={stats} /> : null;
}

/** Toky: the 12-month strip in a card, the selected month's line under it. */
function FlowsSection({
  historyRows,
  currentMonth,
  selected,
  onSelect,
  money0,
  signed0,
  foreignMissing,
}: {
  historyRows: readonly BankTransaction[];
  currentMonth: number;
  selected: number | null;
  onSelect: (month: number) => void;
  money0: (value: number) => string;
  signed0: (value: number) => string;
  foreignMissing: readonly string[];
}) {
  const { t } = useTranslation('mobile');
  const { t: tb } = useTranslation('bank_accounts');
  const list = useListText();
  const fmt = useFormat();
  const flows = useMemo(() => monthlyFlows(historyRows, currentMonth), [historyRows, currentMonth]);
  const flow = flows.find((f) => f.month === selected);

  return (
    <>
      <SectionHead
        title={t('account.flows.title')}
        note={
          selected !== null
            ? fmt.month(monthLabelDate(selected), { month: 'long', year: 'numeric' })
            : undefined
        }
      />
      <div className={`${CARD} px-4 pb-3 pt-3`}>
        <FlowStrip
          flows={flows}
          selected={selected}
          onSelect={onSelect}
          formatValue={money0}
          labels={{ income: tb('flows.income'), expense: tb('flows.expense') }}
          label={t('account.flows.title')}
        />
        <p className="mb-0 mt-2 text-balance text-m-caption text-ink-3 num">
          {flow && flow.count > 0 ? (
            // Breaks only between the line's parts, never inside one ("· 83 / pohybů", D9)
            <UnbrokenParts
              text={tb('flows.line', {
                credits: signed0(flow.income),
                debits: signed0(-flow.expense),
                count: flow.count,
              })}
            />
          ) : (
            tb('flows.noMoves')
          )}
        </p>
        {/* Rows of a currency without a rate for their day are left out, and said so */}
        {foreignMissing.length > 0 && (
          <p className="mb-0 mt-1 text-m-caption text-loss">
            {tb('readiness.foreignMissing', { currencies: list(foreignMissing) })}
          </p>
        )}
      </div>
    </>
  );
}

/** A " · "-joined line whose parts each keep to one line; the line breaks between them. */
function UnbrokenParts({ text }: { text: string }) {
  const parts = text.split(' · ');
  if (parts.length < 2) return <>{text}</>;
  return (
    <>
      {parts.map((part, index) => (
        <span key={index}>
          {index > 0 && ' · '}
          <span className="whitespace-nowrap">{part}</span>
        </span>
      ))}
    </>
  );
}

/** Toky while the history loads: its head and a card of the strip's height in outline. */
function FlowsSkeleton() {
  const { t } = useTranslation('mobile');
  return (
    <section aria-busy="true">
      <SectionHead title={t('account.flows.title')} />
      <div aria-hidden className={`${CARD} px-4 pb-3 pt-3`}>
        <div className="skeleton h-[140px] w-full" />
        <div className="skeleton mt-2 h-3 w-3/5" />
      </div>
    </section>
  );
}

/** The nearest ancestor that scrolls (the screen's body): the root of the ledger's scroll observer. */
function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return null;
}

/** Pohyby: the search, the segment and the filter button, then the rows by day as they load. */
function LedgerSection({
  ledger,
  state,
  onStateChange,
  categories,
  onFilter,
  onOpen,
  onCategorize,
  onDelete,
}: {
  ledger: Ledger;
  state: LedgerState;
  onStateChange: (update: (state: LedgerState) => LedgerState) => void;
  categories: ReturnType<typeof useCategories>['categories'];
  onFilter: () => void;
  onOpen: (tx: BankTransaction) => void;
  onCategorize: (tx: BankTransaction) => void;
  onDelete: (tx: BankTransaction) => void;
}) {
  const { t } = useTranslation('mobile');
  const { t: tc } = useTranslation('common');
  const filters = activeFilterCount(state);
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  // The plans by id, for the badge of a tagged payment
  const planIndex = useSpendingPlanIndex();
  const planById = useMemo(
    () => new Map((planIndex.data ?? []).map(({ plan }) => [plan.id, plan])),
    [planIndex.data]
  );
  const groups = useMemo(() => groupByDay(ledger.rows), [ledger.rows]);

  // The next page loads when the end of the list comes within 200 px of the screen's bottom.
  // A new observer after every fetch (a page, or the refresh after a write) reports at once if the
  // end is still in view; `loadMore` itself waits out any fetch in flight.
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const { hasMore, isFetching, isFetchingMore, loadMore } = ledger;
  useEffect(() => {
    if (!sentinel || !hasMore || isFetching) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { root: scrollParent(sentinel), rootMargin: '200px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, hasMore, isFetching, loadMore]);

  // The heads word a day as every list of payments does (C11)
  const dayText = useTransactionDay();
  const kinds: { value: LedgerKind; label: string }[] = [
    { value: 'all', label: t('account.ledger.all') },
    { value: 'in', label: t('account.ledger.in') },
    { value: 'out', label: t('account.ledger.out') },
  ];

  return (
    <section>
      <SectionHead
        title={t('bank_accounts:transactions')}
        note={
          ledger.isLoading ? undefined : t('bank_accounts:ledger.footer', { count: ledger.total })
        }
      />
      <SearchField
        value={state.search}
        onChange={(value) => onStateChange((s) => ({ ...s, search: value }))}
        placeholder={t('account.ledger.search')}
        clearLabel={tc('a11y.clearSearch')}
      />
      <div className="mb-3 flex items-center gap-2.5">
        <Segment
          value={state.kind}
          options={kinds}
          onChange={(kind) => onStateChange((s) => ({ ...s, kind }))}
          label={t('bank_accounts:transactions')}
          className="min-w-0 flex-1"
        />
        <NavIconButton
          aria-label={
            filters > 0 ? `${t('account.ledger.filter')} (${filters})` : t('account.ledger.filter')
          }
          onClick={onFilter}
          className="relative border border-line-strong bg-paper shadow-btn [&_svg]:size-5"
        >
          <ListFilter strokeWidth={1.75} aria-hidden />
          {filters > 0 && (
            <span aria-hidden className="absolute right-2 top-2 size-1.5 rounded-full bg-dark" />
          )}
        </NavIconButton>
      </div>

      {ledger.isError ? (
        <div className="mx-0.5 py-6 text-center">
          <p className="mb-3 mt-0 text-m-body text-ink-3">{t('account.ledger.loadError')}</p>
          <Button
            variant="secondary"
            className="h-auto min-h-11 whitespace-normal py-2 text-center rounded-[10px] px-4 text-m-row"
            onClick={ledger.retry}
          >
            {t('account.ledger.retry')}
          </Button>
        </div>
      ) : ledger.isLoading ? (
        <RowsSkeleton />
      ) : groups.length === 0 ? (
        <ScaledEmptyState
          bare
          icon={<CalendarSearch />}
          title={t('account.ledger.empty')}
          description={t('account.ledger.emptyHint')}
          className="px-5 py-8"
          action={
            <Button
              variant="ghost"
              className="h-auto min-h-11 whitespace-normal py-2 text-center rounded-[10px] px-4 text-m-row"
              onClick={() => onStateChange(() => DEFAULT_LEDGER)}
            >
              {t('account.ledger.showAll')}
            </Button>
          }
        />
      ) : (
        <>
          {groups.map((group) => (
            // One block per day: its head sticks while the day's rows pass under it
            <DayBlock key={group.day} rows={group.rows.length}>
              <DayHead>{dayText(group.day)}</DayHead>
              <EntityRows>
                {group.rows.map((tx) => (
                  <LedgerRow
                    key={tx.id}
                    tx={tx}
                    category={tx.categoryId ? categoryById.get(tx.categoryId) : undefined}
                    flow={ledger.flowById.get(tx.id)}
                    plan={tx.spendingPlanId ? planById.get(tx.spendingPlanId) : undefined}
                    onOpen={onOpen}
                    onCategorize={onCategorize}
                    onDelete={onDelete}
                  />
                ))}
              </EntityRows>
            </DayBlock>
          ))}
          {hasMore && <div ref={setSentinel} aria-hidden className="h-px" />}
          {isFetchingMore && <div aria-hidden className="skeleton mb-3.5 h-11 rounded-r4" />}
        </>
      )}
    </section>
  );
}

/** Three rows in outline while a page of the ledger loads. */
function RowsSkeleton() {
  return (
    <div
      aria-hidden
      className="mb-3.5 overflow-hidden rounded-r4 border border-line bg-paper shadow-e1"
    >
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex min-h-[60px] items-center gap-3 px-3.5 py-2.5">
          <div className="skeleton size-9 flex-none rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-3.5 w-2/5" />
            <div className="skeleton mt-2 h-3 w-3/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** While the account loads: the button pair and the hero in outline. */
function DetailSkeleton() {
  return (
    <div aria-hidden>
      <div className="mb-3.5 mt-6 grid grid-cols-2 gap-2.5">
        <div className="skeleton h-12 rounded-[10px]" />
        <div className="skeleton h-12 rounded-[10px]" />
      </div>
      <div className={`${CARD} px-4 pb-3.5 pt-4`}>
        <div className="skeleton h-3 w-32" />
        <div className="skeleton mt-3 h-9 w-48" />
        <div className="skeleton mt-3 h-3 w-40" />
        <div className="skeleton mt-4 h-[160px] w-full" />
      </div>
    </div>
  );
}
