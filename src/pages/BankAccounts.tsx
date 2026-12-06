import { completeAccountIdentifier } from '@/utils/iban-utils';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Ellipsis,
  Eye,
  Landmark,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import type { BankAccountWithInstitution, InsertBankAccount } from '@shared/schema';
import { recordCurrency } from '@shared/currencies';
import { useBankAccounts } from '@/hooks/use-bank-accounts';
import { useBankAccountMutations } from '@/hooks/use-bank-account-mutations';
import { useBankAccountActivity } from '@/hooks/use-bank-account-activity';
import { useCurrency } from '@/lib/currency';
import { useMainConvert } from '@/hooks/use-fx';
import { accountImportHref, readChecklistQuery } from '@/utils/getting-started';
import { accountTotals } from '@/utils/bank-account-summary';
import { compareConverted } from '@/utils/fx-totals';
import { ConversionQualityNote } from '@/components/reports/ReportQualityNote';
import { ReportTransactionsDialog } from '@/components/reports/ReportTransactionsDialog';
import { cashflowApi } from '@/lib/tauri-api';
import { useFormat } from '@/lib/use-format';
import { useShellPage } from '@/components/shell/shell-context';
import { utcDayFloor } from '@/utils/chart-axis';
import { PageHead } from '@/components/shell/PageHead';
import { Stat, StatSkeleton, Stats } from '@/components/common/Stat';
import { SortableTableHead } from '@/components/common/SortableTableHead';
import PortfolioTrendCard from '@/components/common/PortfolioTrendCard';
import { PreviewEmptyState } from '@/components/common/PreviewEmptyState';
import { AccountsEmptyPreview } from '@/components/bank-accounts/AccountsEmptyPreview';
import { McpTip } from '@/components/common/McpTip';
import { ConfirmDeleteDialog } from '@/components/common/ConfirmDeleteDialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, InputWrap } from '@/components/ui/input';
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
import { ImportAccountPickerDialog } from '@/components/bank-accounts/ImportAccountPickerDialog';
import { BankAccountFormDialog } from '@/components/bank-accounts/BankAccountFormDialog';
import { BalanceRecordDialog } from '@/components/bank-accounts/BalanceRecordDialog';
import { useBalanceRecords } from '@/hooks/use-balance-records';
import { NativeBalance } from '@/components/bank-accounts/NativeBalance';
import { cn } from '@/lib/utils';

type SortColumn = 'name' | 'balance' | 'change' | 'last';

const SERIES = [
  'bg-s1 text-ink-inverse',
  'bg-s2 text-ink-inverse',
  'bg-s3 text-ink-inverse',
  'bg-s4 text-ink',
];

function initials(account: BankAccountWithInstitution): string {
  const source = account.institution?.name || account.name;
  const words = source.split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : source.slice(0, 2)).toUpperCase();
}

/**
 * Bank accounts list (design system §7 List, prototype bank-accounts.html):
 * three stats — total on accounts, 30-day change, uncategorized transactions —
 * and the E3 table with institution · type, currency, balance (native as a
 * sub-line), 30-day change and the latest movement per account.
 */
export default function BankAccounts() {
  const { t } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const [, setLocation] = useLocation();
  const locationSearch = useSearch();
  const { accounts, isLoading } = useBankAccounts();
  const { createAccount, updateAccount, deleteAccount } = useBankAccountMutations();
  const { currencyCode, fxReady, fxRevision } = useCurrency();
  const convert = useMainConvert();
  const fmt = useFormat();
  const money = (value: number) => fmt.money(value, currencyCode);
  const queryClient = useQueryClient();
  const activity = useBankAccountActivity(accounts);

  // Every booked uncategorized payment on every account over all time: the same rows the
  // review dialog lists, so the stat and the list never disagree
  const uncategorizedEnd = utcDayFloor(Date.now() / 1000) + 86400 - 1;
  const { data: uncategorizedRows } = useQuery({
    queryKey: ['bank-transactions', 'uncategorized-all', currencyCode, uncategorizedEnd],
    queryFn: () =>
      cashflowApi.getTransactions(0, uncategorizedEnd, {
        categoryId: 'uncategorized',
        reportCurrency: currencyCode,
      }),
  });
  const uncategorized = uncategorizedRows?.length ?? 0;
  const [reviewOpen, setReviewOpen] = useState(false);

  // A checklist link (`?add=account&then=import`) opens the add dialog once; the query is dropped
  const [checklist] = useState(() => readChecklistQuery(locationSearch));
  const [addDialogOpen, setAddDialogOpen] = useState(checklist.add === 'account');
  const [thenImport, setThenImport] = useState(checklist.thenImport);
  const [pickOpen, setPickOpen] = useState(checklist.importPick);
  useEffect(() => {
    const params = new URLSearchParams(locationSearch);
    if (params.has('add') || params.has('import')) {
      setLocation('/bank-accounts', { replace: true });
    }
  }, [locationSearch, setLocation]);
  const [editing, setEditing] = useState<BankAccountWithInstitution | null>(null);
  const [recording, setRecording] = useState<BankAccountWithInstitution | null>(null);
  const { records: recordingRecords } = useBalanceRecords(recording?.id);
  const [pendingDelete, setPendingDelete] = useState<BankAccountWithInstitution | null>(null);
  const [search, setSearch] = useState('');
  const [sortColumn, setSortColumn] = useState<SortColumn>('balance');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Totals and the 30-day money flow across the accounts counted in net worth,
  // in the main currency at the current quotes. Excluded accounts stay out of them
  // like they do on the dashboard (so the total is its cash) and are reported apart;
  // an account without a rate stays out of every total and is named in the note.
  const totals = useMemo(() => {
    const sums = accountTotals(
      accounts.map((account) => ({ ...account, last30: activity.get(account.id)?.last30 })),
      convert
    );
    let latest: number | null = null;
    const currencies = new Set<string>();
    for (const account of accounts) {
      currencies.add(recordCurrency(account.currency));
      // The newest movement concerns every account
      const last = activity.get(account.id)?.last;
      if (last && (latest === null || last.bookingDate > latest)) latest = last.bookingDate;
    }
    return {
      balance: sums.included,
      excluded: sums.excluded,
      income: sums.income,
      expense: sums.expense,
      net: sums.income - sums.expense,
      missing: sums.missing,
      currencies,
      latest,
    };
  }, [accounts, activity, convert]);

  useShellPage({
    status:
      totals.latest !== null
        ? { text: t('status.lastMovement', { date: fmt.day(totals.latest) }), tone: 'neutral' }
        : undefined,
  });

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = term
      ? accounts.filter(
          (a) =>
            a.name.toLowerCase().includes(term) ||
            (a.institution?.name ?? '').toLowerCase().includes(term)
        )
      : accounts;
    const change = (a: BankAccountWithInstitution) =>
      convert(activity.get(a.id)?.last30.net ?? 0, recordCurrency(a.currency));
    const balance = (a: BankAccountWithInstitution) =>
      convert(parseFloat(a.balance || '0') || 0, recordCurrency(a.currency));
    return [...filtered].sort((a, b) => {
      let c = 0;
      switch (sortColumn) {
        case 'name':
          c = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
          break;
        case 'balance':
          c = compareConverted(balance(a), balance(b));
          break;
        case 'change':
          c = compareConverted(change(a), change(b));
          break;
        case 'last':
          c =
            (activity.get(a.id)?.last?.bookingDate ?? 0) -
            (activity.get(b.id)?.last?.bookingDate ?? 0);
          break;
      }
      return sortDirection === 'asc' ? c : -c;
    });
  }, [accounts, activity, search, sortColumn, sortDirection, convert]);

  const handleSort = (column: SortColumn) => {
    if (sortColumn === column) setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortColumn(column);
      setSortDirection(column === 'name' ? 'asc' : 'desc');
    }
  };

  const sortProps = { sortColumn, sortDirection, onSort: handleSort };

  const today = utcDayFloor(Date.now() / 1000);
  const dayLabel = (ts: number) => {
    const day = utcDayFloor(ts);
    if (day === today) return tc('time.today');
    if (day === today - 86400) return tc('time.yesterday');
    return fmt.day(ts, { day: 'numeric', month: 'short' });
  };

  // Today's point of the cash trend is the page total: the balances counted in net worth
  // through the same converter (an account without a rate stays out and is named)
  const trendValue = totals.balance;
  const foreign = [...totals.currencies].filter((c) => c !== currencyCode);
  const excludedNote =
    totals.excluded !== 0 ? t('metrics.excludedHint', { amount: money(totals.excluded) }) : null;
  const isEmpty = !isLoading && accounts.length === 0;

  return (
    <>
      <PageHead
        eyebrow={t('eyebrow')}
        title={t('title')}
        description={t('subtitle')}
        actions={
          !isEmpty && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" disabled={accounts.length === 0}>
                    <Upload />
                    {t('statementImport.button')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {accounts.map((a) => (
                    <DropdownMenuItem
                      key={a.id}
                      onSelect={() => setLocation(`/bank-accounts/${a.id}?import=1`)}
                    >
                      <Landmark />
                      {a.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button onClick={() => setAddDialogOpen(true)}>
                <Plus />
                {t('addAccount')}
              </Button>
            </>
          )
        }
      />

      {isLoading || !fxReady ? (
        <Stats columns={3}>
          <StatSkeleton />
          <StatSkeleton />
          <StatSkeleton />
        </Stats>
      ) : isEmpty ? (
        <PreviewEmptyState
          preview={<AccountsEmptyPreview />}
          title={t('emptyPreview.title')}
          description={t('emptyPreview.description')}
          actions={
            <>
              <Button onClick={() => setAddDialogOpen(true)}>
                <Plus />
                {t('addAccount')}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setThenImport(true);
                  setAddDialogOpen(true);
                }}
              >
                <Upload />
                {t('emptyPreview.addAndImport')}
              </Button>
            </>
          }
          footer={<McpTip domain="bankAccounts" />}
        />
      ) : (
        <>
          <ConversionQualityNote
            quality={{ missingCurrencies: totals.missing }}
            currency={currencyCode}
            className="mb-3"
          />
          <Stats columns={3}>
            <Stat
              label={t('metrics.totalOnAccounts')}
              value={money(totals.balance)}
              note={[
                `${t('metrics.accounts', { count: accounts.length })} · ${t('metrics.currencies', { count: totals.currencies.size })}`,
                excludedNote,
              ]
                .filter(Boolean)
                .join(' ')}
            />
            <Stat
              label={t('metrics.change30')}
              value={fmt.money(totals.net, currencyCode, { signed: true, decimals: 0 })}
              tone={totals.net > 0 ? 'gain' : totals.net < 0 ? 'loss' : 'neutral'}
              noteTone="neutral"
              note={
                totals.income === 0 && totals.expense === 0
                  ? t('metrics.noMovements30')
                  : totals.net < 0 && totals.income > 0
                    ? t('metrics.expensesOverIncome', {
                        percent: fmt.percent(totals.expense / totals.income - 1, 0),
                      })
                    : totals.net > 0 && totals.expense > 0
                      ? t('metrics.incomeOverExpenses', {
                          percent: fmt.percent(totals.income / totals.expense - 1, 0),
                        })
                      : t('metrics.balanced')
              }
            />
            <Stat
              label={t('metrics.uncategorized')}
              value={fmt.number(uncategorized)}
              note={
                uncategorized > 0 ? (
                  <>
                    {t('metrics.uncategorizedAllTime')} ·{' '}
                    <button
                      type="button"
                      onClick={() => setReviewOpen(true)}
                      className="text-caption font-650 text-ink-2 underline-offset-[3px] hover:text-ink hover:underline focus-visible:outline-none focus-visible:shadow-focus"
                    >
                      {t('metrics.categorize')} →
                    </button>
                  </>
                ) : (
                  t('metrics.allCategorized')
                )
              }
            />
          </Stats>

          <PortfolioTrendCard
            type="cash"
            currentValue={trendValue}
            missingCurrencies={totals.missing}
          />

          <Card variant="table">
            <CardHeader>
              <CardTitle>{t('table.title')}</CardTitle>
              <InputWrap icon={<Search />} className="w-60">
                <Input
                  className="h-[35px] text-table"
                  placeholder={t('table.search')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </InputWrap>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableTableHead {...sortProps} column="name" align="left" className="w-[34%]">
                    {t('table.account')}
                  </SortableTableHead>
                  <TableHead>{t('fields.currency')}</TableHead>
                  <SortableTableHead {...sortProps} column="balance">
                    {t('fields.balance')}
                  </SortableTableHead>
                  <SortableTableHead {...sortProps} column="change">
                    {t('table.change30')}
                  </SortableTableHead>
                  <SortableTableHead {...sortProps} column="last">
                    {t('table.lastMovement')}
                  </SortableTableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">{tc('labels.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6} className="py-12">
                      <div className="grid place-items-center text-center text-ink-3">
                        <Search className="mb-3 size-7 text-ink-5" aria-hidden />
                        <h3 className="mb-1.5 text-h3 text-ink">{t('table.noResults')}</h3>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((account, index) => {
                    const a = activity.get(account.id);
                    const change = a ? a.last30.net : 0;
                    const rate =
                      account.effectiveInterestRate ??
                      (account.interestRate ? parseFloat(account.interestRate) : 0);
                    const sub = [
                      completeAccountIdentifier(account.iban, account.bban),
                      a?.excludedForeignCount
                        ? t('readiness.excludedForeign', { count: a.excludedForeignCount })
                        : null,
                      account.institution?.name,
                      t(`accountTypes.${account.accountType}`),
                      rate > 0 ? fmt.percent(rate / 100, 2) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <TableRow
                        key={account.id}
                        className="h-[62px] cursor-pointer"
                        onClick={() => setLocation(`/bank-accounts/${account.id}`)}
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') setLocation(`/bank-accounts/${account.id}`);
                        }}
                      >
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-[10px] text-ink">
                            <span
                              aria-hidden
                              className={cn(
                                'grid size-[30px] shrink-0 place-items-center rounded-full text-micro font-750 shadow-[inset_0_1px_rgba(255,255,255,0.13)]',
                                SERIES[index % SERIES.length]
                              )}
                            >
                              {initials(account)}
                            </span>
                            <div className="min-w-0">
                              <b className="block truncate text-table font-650">
                                {account.name}
                                {account.excludeFromBalance && (
                                  <Badge
                                    variant="outline"
                                    className="ml-2 align-middle"
                                    title={t('detail.includedInPortfolioHint')}
                                  >
                                    {t('table.excluded')}
                                  </Badge>
                                )}
                              </b>
                              <small className="mt-[3px] block truncate text-micro font-500 text-ink-4">
                                {sub}
                              </small>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>{recordCurrency(account.currency)}</TableCell>
                        <TableCell className="text-right font-650 text-ink num">
                          <NativeBalance
                            amount={parseFloat(account.balance || '0')}
                            currency={recordCurrency(account.currency)}
                            secondaryClassName="text-micro font-500 text-ink-4"
                          />
                        </TableCell>
                        <TableCell
                          className={cn(
                            'text-right num',
                            change > 0 && 'text-gain',
                            change < 0 && 'text-loss',
                            change === 0 && 'text-ink-4'
                          )}
                        >
                          {a?.isLoading ? (
                            <span className="skeleton inline-block h-3 w-16" />
                          ) : change === 0 ? (
                            t('table.noChange')
                          ) : (
                            fmt.money(change, recordCurrency(account.currency), {
                              signed: true,
                              decimals: 0,
                            })
                          )}
                        </TableCell>
                        <TableCell className="text-right num">
                          {a?.last ? (
                            <>
                              <span>{dayLabel(a.last.bookingDate)}</span>
                              <small className="mt-0.5 block truncate text-micro font-500 text-ink-4">
                                {(
                                  a.last.counterpartyName ||
                                  a.last.description ||
                                  t('table.movement')
                                ).slice(0, 28)}
                                {' · '}
                                {fmt.money(
                                  (a.last.type === 'credit' ? 1 : -1) *
                                    Math.abs(Number(a.last.amount) || 0),
                                  a.last.currency || recordCurrency(account.currency),
                                  { signed: true, decimals: 0 }
                                )}
                              </small>
                            </>
                          ) : (
                            <span className="text-ink-4">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div data-row-actions onClick={(e) => e.stopPropagation()}>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={tc('labels.actions')}
                                >
                                  <Ellipsis />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                  onSelect={() => setLocation(`/bank-accounts/${account.id}`)}
                                >
                                  <Eye />
                                  {tc('actions.showDetail')}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => setEditing(account)}>
                                  <Pencil />
                                  {t('editAccount')}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => setRecording(account)}>
                                  <Wallet />
                                  {t('actions.recordBalance')}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onSelect={() =>
                                    setLocation(`/bank-accounts/${account.id}?import=1`)
                                  }
                                >
                                  <Upload />
                                  {t('statementImport.button')}
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant="danger"
                                  onSelect={() => setPendingDelete(account)}
                                >
                                  <Trash2 />
                                  {t('deleteAccount')}
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
            <div className="flex items-center justify-between border-t border-line px-[14px] py-3 text-micro font-500 text-ink-4">
              <span>
                {t('metrics.accounts', { count: rows.length })} · {t('table.total')}{' '}
                <span className="num">{money(totals.balance)}</span>
                {excludedNote && ` ${excludedNote}`}
              </span>
              <span className="num">
                {foreign.length > 0
                  ? foreign
                      .flatMap((c) => {
                        // A currency without a rate has none to show (the note names it)
                        const rate = convert(1, c);
                        return rate === null
                          ? []
                          : [
                              t('table.rate', {
                                currency: c,
                                rate: fmt.money(rate, currencyCode, { decimals: 2 }),
                              }),
                            ];
                      })
                      .join(' · ')
                  : t('table.singleCurrency', { currency: currencyCode })}
              </span>
            </div>
          </Card>
        </>
      )}

      <ImportAccountPickerDialog
        open={pickOpen}
        onOpenChange={setPickOpen}
        accounts={accounts}
        onPick={(account) => {
          setPickOpen(false);
          setLocation(accountImportHref(account.id));
        }}
      />
      <BankAccountFormDialog
        open={addDialogOpen}
        onOpenChange={(next) => {
          setAddDialogOpen(next);
          if (!next) setThenImport(false);
        }}
        onSubmit={(data, zones) => {
          createAccount.mutate(
            { data: data as InsertBankAccount, zones },
            {
              onSuccess: (account) => {
                setAddDialogOpen(false);
                queryClient.invalidateQueries({ queryKey: ['portfolio-metrics'] });
                if (thenImport) {
                  setThenImport(false);
                  setLocation(accountImportHref(account.id));
                }
              },
            }
          );
        }}
        isLoading={createAccount.isPending}
      />
      <BankAccountFormDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        account={editing ?? undefined}
        onRecordBalance={() => setRecording(editing)}
        onSubmit={(data) => {
          const { id, ...updateData } = data as InsertBankAccount & { id: string };
          updateAccount.mutate(
            { id, data: updateData },
            {
              onSuccess: () => {
                setEditing(null);
                queryClient.invalidateQueries({ queryKey: ['bank-accounts'] });
                queryClient.invalidateQueries({ queryKey: ['portfolio-metrics'] });
              },
            }
          );
        }}
        isLoading={updateAccount.isPending}
      />
      {recording && (
        <BalanceRecordDialog
          open
          onOpenChange={(open) => {
            if (!open) setRecording(null);
          }}
          account={recording}
          records={recordingRecords}
        />
      )}
      <ConfirmDeleteDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={t('confirmDelete.title')}
        description={t('confirmDelete.descriptionNamed', { name: pendingDelete?.name ?? '' })}
        onConfirm={() =>
          pendingDelete &&
          deleteAccount.mutate(pendingDelete.id, { onSuccess: () => setPendingDelete(null) })
        }
        isPending={deleteAccount.isPending}
        confirmLabel={t('deleteAccount')}
      />
      <ReportTransactionsDialog
        target={
          reviewOpen ? { name: t('metrics.uncategorized'), categoryId: 'uncategorized' } : null
        }
        start={0}
        end={uncategorizedEnd}
        periodLabel={tc('time.allTime')}
        showContribution={false}
        reportCurrency={currencyCode}
        fxRevision={fxRevision}
        onClose={() => setReviewOpen(false)}
      />
    </>
  );
}
