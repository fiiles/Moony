import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bandage,
  Car,
  CreditCard,
  Ellipsis,
  Heart,
  House,
  Landmark,
  Lock,
  Pencil,
  Plane,
  Plus,
  Repeat,
  Scale,
  Shield,
  Stethoscope,
  Tag,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import { useLocation, useSearch } from 'wouter';
import type { BankAccountWithInstitution, InsertBankAccount } from '@shared/schema';
import { recordCurrency } from '@shared/currencies';
import { useAuth } from '@/hooks/use-auth';
import { useBankAccountMutations } from '@/hooks/use-bank-account-mutations';
import { useLoanMutations } from '@/hooks/use-loan-mutations';
import { useLoanText } from '@/hooks/use-loan-text';
import { useFormat } from '@/lib/use-format';
import { utcDayFloor } from '@/utils/chart-axis';
import { CHART_PERIODS, chartPeriodStart } from '@/utils/period';
import { BankAccountFormDialog } from '@/components/bank-accounts/BankAccountFormDialog';
import { LoadError } from '@/mobile/components/LoadError';
import { ScaledConversionNote, ScaledEmptyState } from '@/mobile/components/Scaled';
import { InsuranceFormDialog } from '@/components/insurance/InsuranceFormDialog';
import { LoanFormDialog } from '@/components/loans/LoanFormDialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { RowMenuItem, RowMenuRadioItem, RowMenuCheckboxItem } from '@/mobile/components/RowMenu';
import { EntityRow, EntityRows, RowChip } from '@/mobile/components/EntityRow';
import { RowBadge } from '@/mobile/components/RowBadge';
import { UpcomingPremiums } from '@/mobile/components/finance/UpcomingPremiums';
import { Hero } from '@/mobile/components/Hero';
import { SectionHead } from '@/mobile/components/SectionHead';
import { SubFacts } from '@/mobile/components/SubFacts';
import { useCashTrend } from '@/mobile/hooks/use-cash-trend';
import { useRefetchShown } from '@/mobile/hooks/use-refetch-shown';
import { useClassExport } from '@/mobile/hooks/use-class-export';
import { useFinance, type Finance as FinanceData } from '@/mobile/hooks/use-finance';
import { useImportSheet } from '@/mobile/hooks/use-import-sheet';
import { usePeriodText } from '@/mobile/hooks/use-period-text';
import { periodUnit } from '@/mobile/lib/period-unit';
import { useApprox } from '@/mobile/hooks/use-approx';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { useOpenWithIntent } from '@/mobile/hooks/use-row-intent';
import { useRemembered } from '@/mobile/hooks/use-remembered';
import { useChartRange } from '@/hooks/use-chart-range';
import { CHART_RANGE_DEFAULT } from '@/utils/chart-range-memory';
import { changeSinceDayOptions, lineChange } from '@/mobile/lib/change';
import {
  accountSub,
  accountTrail,
  cashChange,
  financeEmptyKind,
  sortAccounts,
  type AccountSort,
} from '@/mobile/lib/finance-rows';
import { queuePath } from '@/mobile/lib/categorize-queue';
import { shortDayOptions } from '@/mobile/lib/format-day';
import { opensAddAccount } from '@/mobile/lib/getting-started';
import { readChecklistQuery } from '@/utils/getting-started';
import { effectiveType, policyTypes } from '@/mobile/lib/upcoming-premiums';
import { areasFromPreferences } from '@/utils/tracked-areas';
import { NavIconButton } from '@/mobile/shell/NavBar';
import { accountPath, loanPath, policyPath, routes } from '@/mobile/shell/routes';
import { LockButton } from '@/mobile/shell/LockButton';
import { Screen } from '@/mobile/shell/Screen';
import { movesWithRates } from '@/mobile/lib/money-rule';
import { AccountChip } from '@/mobile/components/finance/AccountChip';

type AddKind = 'account' | 'loan' | 'policy';

const SORT_LABELS: Record<AccountSort, string> = {
  balance: 'finance.menu.sortBalance',
  name: 'finance.menu.sortName',
  change: 'finance.menu.sortChange',
  last: 'finance.menu.sortLast',
};

/** The icon of a policy row by its type (`insurance:types.*`); an unknown type is the shield. */
const POLICY_ICONS: Record<string, LucideIcon> = {
  life: Heart,
  health: Stethoscope,
  property: House,
  vehicle: Car,
  travel: Plane,
  liability: Scale,
  accident: Bandage,
  other: Shield,
};

/** A policy's next payment day for sorting; one without a payment ahead goes last. */
const nextDay = (row: FinanceData['insurance']['rows'][number]) =>
  row.nextPayment ?? Number.MAX_SAFE_INTEGER;

/**
 * Finance tab root (spec §8.4, prototype frame 03): the total on accounts with its cash trend
 * (the hero's chart and period segment; the compact hero until there is a history to draw), the
 * payments without a category, then accounts, loans and policies as entity rows — each section
 * head carries its one number. `+` adds an account, a loan or a policy (the desktop's
 * dialogs); `···` sorts the accounts, filters the policies by type and shows the paid-off loans and
 * ended policies. The desktop's list pages have no phone equivalent beyond this (summary stats,
 * trajectory); its payment calendar is "Nejbližší platby" under the policies.
 */
export default function Finance() {
  const { t } = useTranslation('mobile');
  const { t: tb } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  // Money as text (the hero sizes itself to the shown text; the trend callout, the change line and
  // the rows only render it)
  const moneyText = useMoneyText();
  const finance = useFinance();
  // A pull from the top reads again what Finance shows (spec §8.8)
  const refetchShown = useRefetchShown();
  const search = useSearch();
  const [, setLocation] = useLocation();
  // Loans and policies the person does not track are hidden (the pages stay reachable by path)
  const { user } = useAuth();
  const showLoans = user?.menuPreferences?.loans ?? true;
  const showInsurance = user?.menuPreferences?.insurance ?? true;
  // "Účty a cashflow" switched off: no accounts, their hero or their payments here (the data stays)
  const showAccounts = areasFromPreferences(user?.menuPreferences).accounts;
  const { accounts, totals, loans, insurance, mainCurrency, fxReady, isLoading } = finance;
  // Nothing to show is a failed load, not an empty Finance: every section shown failed to load
  // (audit C6). A part that failed beside what could be read is said above it.
  const { failed } = finance;
  const blocked =
    (!showAccounts || failed.accounts) &&
    (!showLoans || failed.loans) &&
    (!showInsurance || failed.insurance);
  // A shown part that failed beside what could be read (a hidden section does not count)
  const partError =
    !blocked &&
    ((showAccounts && failed.accounts) ||
      (showLoans && failed.loans) ||
      (showInsurance && failed.insurance) ||
      failed.queue);

  // How the tab was left is kept for the session (a visit to an account remounts it); the add
  // dialog is not, so it does not reopen on return
  const [sort, setSort] = useRemembered<AccountSort>('finance.sort', 'balance');
  const [showMatured, setShowMatured] = useRemembered('finance.showMatured', false);
  const [showEnded, setShowEnded] = useRemembered('finance.showEnded', false);
  const [policyType, setPolicyType] = useRemembered('finance.policyType', 'all');
  const [period, setPeriod] = useChartRange('finance');
  // `?add=account` (the empty Přehled's first action) opens the account form at once; the query
  // is dropped so that coming back to the tab does not open it again
  const [addKind, setAddKind] = useState<AddKind | null>(() =>
    showAccounts && opensAddAccount(search) ? 'account' : null
  );
  // `&then=import` (Začínáme with no account yet): the import opens over the new account
  const [thenImport, setThenImport] = useState(() => readChecklistQuery(search).thenImport);
  const { openImport } = useImportSheet();
  useEffect(() => {
    if (new URLSearchParams(search).has('add')) {
      setLocation(routes.finance, { replace: true, state: window.history.state });
    }
  }, [search, setLocation]);
  const loansExport = useClassExport('loans');
  const policiesExport = useClassExport('insurance');
  const { createAccount } = useBankAccountMutations();
  const { createMutation: createLoan } = useLoanMutations();

  const money0 = (value: number) => moneyText(value, mainCurrency, { decimals: 0 });

  // Every account that counts toward the total is in a currency without a rate: nothing to sum
  const countedAccounts = accounts.filter((a) => !a.excludeFromBalance);
  // Accounts in another currency move the total with the rate: the change line says so (A8)
  const fxTail = movesWithRates(
    countedAccounts.map((a) => a.currency),
    mainCurrency
  )
    ? ` · ${t('money.inclFx')}`
    : '';
  const totalUnknown =
    countedAccounts.length > 0 &&
    countedAccounts.every((a) => totals.missing.includes(recordCurrency(a.currency)));
  const trend = useCashTrend(period, fxReady && !totalUnknown ? totals.balance : null);

  const loanRows = useMemo(
    () =>
      (showLoans ? loans.rows : [])
        .filter((row) => showMatured || !row.matured)
        .sort((a, b) => (b.converted?.outstanding ?? -1) - (a.converted?.outstanding ?? -1)),
    [loans.rows, showLoans, showMatured]
  );
  const shownPolicies = useMemo(
    () => (showInsurance ? insurance.rows : []).filter((row) => showEnded || !row.ended),
    [insurance.rows, showInsurance, showEnded]
  );
  // The type filter offers the types of the policies shown; a remembered type that has gone is none
  const types = useMemo(() => policyTypes(shownPolicies), [shownPolicies]);
  const typeFilter = effectiveType(types, policyType);
  const policyRows = useMemo(
    () =>
      shownPolicies
        .filter((row) => typeFilter === 'all' || row.policy.type === typeFilter)
        .sort((a, b) => nextDay(a) - nextDay(b)),
    [shownPolicies, typeFilter]
  );

  // Currencies the totals, the section heads or the history leave out for want of a rate
  const missing = [
    ...new Set([
      ...(showAccounts ? totals.missing : []),
      ...(showLoans ? loans.metrics.missing : []),
      ...(showInsurance ? insurance.metrics.missing : []),
      ...(showAccounts ? trend.missing : []),
    ]),
  ];

  const subtitle = [
    showAccounts && accounts.length > 0 && t('finance.accounts', { count: accounts.length }),
    loanRows.length > 0 && t('finance.loans', { count: loanRows.length }),
    policyRows.length > 0 && t('finance.policies', { count: policyRows.length }),
  ]
    .filter(Boolean)
    .join(' · ');

  const change = totalUnknown ? null : cashChange(totals.balance, totals.net30);
  // The hero draws the cash trend once there is one (or a period other than the default was
  // picked, so the segment stays to switch back); its change line then follows the chart
  const charted = trend.points.length > 1 || period !== CHART_RANGE_DEFAULT;
  const trendChange = totalUnknown
    ? null
    : lineChange(trend.points, chartPeriodStart(period, Date.now() / 1000));
  const trendLabel =
    trendChange?.sinceDay != null
      ? tc('dashboard:changeSince', {
          date: fmt.day(trendChange.sinceDay, changeSinceDayOptions(trendChange.sinceDay)),
        })
      : t(`dashboard:changePeriod.${period}`);
  const isEmpty =
    !isLoading &&
    !blocked &&
    !partError &&
    (!showAccounts || accounts.length === 0) &&
    (!showLoans || loans.rows.length === 0) &&
    (!showInsurance || insurance.rows.length === 0);
  const emptyKind = financeEmptyKind({
    accounts: showAccounts,
    loans: showLoans,
    insurance: showInsurance,
  });
  const canAdd = emptyKind !== 'nothingToAdd';
  const close = () => {
    setAddKind(null);
    setThenImport(false);
  };

  return (
    <Screen
      onRefresh={refetchShown}
      title={t('tabs.finance')}
      large
      leading={<LockButton />}
      subtitle={subtitle}
      trailing={
        <>
          {canAdd && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <NavIconButton aria-label={t('finance.add.title')}>
                  <Plus strokeWidth={1.75} aria-hidden />
                </NavIconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[200px]">
                {showAccounts && (
                  <RowMenuItem onSelect={() => setAddKind('account')}>
                    {t('finance.add.account')}
                  </RowMenuItem>
                )}
                {showLoans && (
                  <RowMenuItem onSelect={() => setAddKind('loan')}>
                    {t('finance.add.loan')}
                  </RowMenuItem>
                )}
                {showInsurance && (
                  <RowMenuItem onSelect={() => setAddKind('policy')}>
                    {t('finance.add.policy')}
                  </RowMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <NavIconButton aria-label={tc('labels.actions')}>
                <Ellipsis strokeWidth={1.75} aria-hidden />
              </NavIconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[220px]">
              {showAccounts && (
                <>
                  <DropdownMenuLabel>{t('finance.menu.sort')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={sort}
                    onValueChange={(next) => setSort(next as AccountSort)}
                  >
                    {(Object.keys(SORT_LABELS) as AccountSort[]).map((key) => (
                      <RowMenuRadioItem key={key} value={key}>
                        {t(SORT_LABELS[key])}
                      </RowMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                </>
              )}
              {/* Filters the policy rows and "Nejbližší platby", never the head's yearly total */}
              {types.length > 1 && (
                <>
                  <DropdownMenuLabel>{t('finance.insurance.type')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={typeFilter} onValueChange={setPolicyType}>
                    <RowMenuRadioItem value="all">{t('insurance:table.allTypes')}</RowMenuRadioItem>
                    {types.map((type) => (
                      <RowMenuRadioItem key={type} value={type}>
                        {t(`insurance:types.${type}`, { defaultValue: type })}
                      </RowMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                </>
              )}
              {showLoans && (
                <RowMenuCheckboxItem checked={showMatured} onCheckedChange={setShowMatured}>
                  {t('finance.menu.showMatured')}
                </RowMenuCheckboxItem>
              )}
              {showInsurance && (
                <RowMenuCheckboxItem checked={showEnded} onCheckedChange={setShowEnded}>
                  {t('finance.menu.showEnded')}
                </RowMenuCheckboxItem>
              )}
              {(showLoans || showInsurance) && (
                <>
                  <DropdownMenuSeparator />
                  {/* The desktop list pages' CSV exports (accounts have none there either) */}
                  <DropdownMenuLabel>{t('finance.menu.export')}</DropdownMenuLabel>
                  {showLoans && (
                    <RowMenuItem
                      disabled={loansExport.isPending}
                      onSelect={() => void loansExport.exportCsv()}
                    >
                      {t('finance.menu.exportLoans')}
                    </RowMenuItem>
                  )}
                  {showInsurance && (
                    <RowMenuItem
                      disabled={policiesExport.isPending}
                      onSelect={() => void policiesExport.exportCsv()}
                    >
                      {t('finance.menu.exportPolicies')}
                    </RowMenuItem>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      {isLoading ? (
        <FinanceSkeleton accounts={showAccounts} />
      ) : blocked ? (
        // A failed load is not "no accounts yet" with an add button (audit C6)
        <LoadError message={t('loadError.finance')} />
      ) : isEmpty ? (
        <ScaledEmptyState
          icon={<Landmark />}
          title={
            emptyKind === 'normal'
              ? tb('empty.title')
              : emptyKind === 'areaOff'
                ? t('finance.emptyNoAccounts.title')
                : t('finance.emptyNothing.title')
          }
          description={
            emptyKind === 'normal'
              ? tb('empty.description')
              : emptyKind === 'areaOff'
                ? t('finance.emptyNoAccounts.description')
                : t('finance.emptyNothing.description')
          }
          className="px-5 py-10"
          action={
            emptyKind === 'normal' ? (
              <Button
                className="h-auto min-h-12 w-full whitespace-normal rounded-[10px] py-3 text-m-row"
                onClick={() => setAddKind('account')}
              >
                <Plus aria-hidden />
                {t('finance.add.account')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {partError && <LoadError message={t('loadError.finance')} />}
          {/* Amounts left out of the totals for want of a rate (never counted as 0 or 1:1) */}
          <ScaledConversionNote
            quality={{ missingCurrencies: missing }}
            currency={mainCurrency}
            className="mx-0.5 mb-3.5"
          />
          {showAccounts && accounts.length > 0 && (
            <>
              {charted ? (
                <Hero
                  label={t('finance.total')}
                  value={totalUnknown ? null : totals.balance}
                  formatValue={money0}
                  change={
                    trendChange
                      ? {
                          ratio: trendChange.ratio ?? 0,
                          text: `${moneyText(trendChange.delta, mainCurrency, {
                            signed: true,
                            decimals: 0,
                          })} ${trendLabel}${fxTail}`,
                        }
                      : undefined
                  }
                  note={totalUnknown ? undefined : t('overview.stats.noHistory')}
                  period={period}
                  periods={CHART_PERIODS}
                  onPeriodChange={setPeriod}
                  points={trend.points}
                  zeroBaseline={period === 'All'}
                  chartLabel={t('finance.cashTrendLabel')}
                />
              ) : (
                <Hero
                  label={t('finance.total')}
                  value={totalUnknown ? null : totals.balance}
                  formatValue={money0}
                  change={
                    change
                      ? {
                          ratio: change.ratio,
                          text:
                            t('finance.change30', {
                              amount: moneyText(change.delta, mainCurrency, {
                                signed: true,
                                decimals: 0,
                              }),
                            }) + fxTail,
                        }
                      : undefined
                  }
                  note={!totalUnknown && totals.net30 === 0 ? t('finance.noMovements') : undefined}
                />
              )}
              <UncategorizedRow finance={finance} />
              <AccountsSection finance={finance} sort={sort} />
            </>
          )}
          <LoansSection finance={finance} rows={loanRows} />
          <PoliciesSection finance={finance} rows={policyRows} />
          {/* A policy type picked in `···` narrows the list to those policies: no loan payments */}
          <UpcomingPremiums
            rows={policyRows}
            loans={typeFilter === 'all' ? loanRows : undefined}
            today={insurance.today}
          />
        </>
      )}

      {/* The desktop's dialogs, as they are, opened from the `+` menu */}
      <BankAccountFormDialog
        open={addKind === 'account'}
        onOpenChange={(open) => !open && close()}
        onSubmit={(data, zones) =>
          createAccount.mutate(
            { data: data as InsertBankAccount, zones },
            {
              onSuccess: (account) => {
                close();
                if (thenImport) openImport({ accountId: account.id, source: 'checklist' });
              },
            }
          )
        }
        isLoading={createAccount.isPending}
      />
      <LoanFormDialog
        open={addKind === 'loan'}
        onOpenChange={(open) => !open && close()}
        onSubmit={(data) => {
          if ('id' in data) return;
          createLoan.mutate(data, { onSuccess: close });
        }}
        isLoading={createLoan.isPending}
      />
      <InsuranceFormDialog open={addKind === 'policy'} onOpenChange={(open) => !open && close()} />
    </Screen>
  );
}

/**
 * "Nezařazené platby" as a dark row above the accounts, only while there are any: one account
 * names itself (and the statement they came from), several are counted. It opens the categorize
 * queue, of that account when one holds the payments, else of every account.
 */
function UncategorizedRow({ finance }: { finance: FinanceData }) {
  const { t } = useTranslation('mobile');
  const fmt = useFormat();
  const { accounts, lastImportByAccount, uncategorized } = finance;
  if (uncategorized.count === 0) return null;

  const only = uncategorized.accountIds.length === 1 ? uncategorized.accountIds[0] : undefined;
  const name = accounts.find((a) => a.id === only)?.name ?? '';
  const last = only === undefined ? null : lastImportByAccount[only];
  // The account and the statement's day: the name gives way, the day stays (C1)
  const sub =
    only === undefined ? (
      t('upkeep.accounts', { count: uncategorized.accountIds.length })
    ) : (
      <SubFacts
        lead={name}
        tail={
          last != null
            ? t('upkeep.fromStatement', { date: fmt.day(last, shortDayOptions(last)) })
            : null
        }
      />
    );

  return (
    <EntityRows>
      <EntityRow
        chip={
          <RowChip tone="dark">
            <Tag strokeWidth={1.75} />
          </RowChip>
        }
        title={t('bank_accounts:metrics.uncategorized')}
        sub={sub}
        value={fmt.number(uncategorized.count)}
        href={queuePath(uncategorized.accountIds)}
      />
    </EntityRows>
  );
}

/** Účty: one row per account — bank chip, name, the bank ("Fio · EUR" when not in the main currency), balance and one trailing fact. */
function AccountsSection({ finance, sort }: { finance: FinanceData; sort: AccountSort }) {
  const { t } = useTranslation('mobile');
  const { t: tb } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const openWith = useOpenWithIntent();
  const { openImport } = useImportSheet();
  const moneyText = useMoneyText();
  const approx = useApprox();
  const { accounts, activity, lastImportByAccount, mainCurrency, convert } = finance;
  const todayDay = utcDayFloor(Date.now() / 1000);

  const sorted = useMemo(
    () =>
      sortAccounts(accounts, sort, {
        convert,
        activity: (id) => {
          const a = activity.get(id);
          return a ? { net: a.last30.net, lastDay: a.last?.bookingDate ?? null } : undefined;
        },
      }),
    [accounts, sort, convert, activity]
  );

  const row = (account: BankAccountWithInstitution) => {
    const sub = accountSub(account, lastImportByAccount[account.id] ?? null);
    const balance = parseFloat(account.balance || '0') || 0;
    const a = activity.get(account.id);
    const trail = accountTrail({
      currency: sub.currency,
      mainCurrency,
      last30: a ? { net: a.last30.net, count: a.last30.count } : undefined,
      stamp: sub.stamp,
      todayDay,
      balance,
    });
    let valueSub: string | undefined;
    switch (trail.kind) {
      case 'change':
        valueSub = t('finance.trail.change', {
          amount: moneyText(trail.net, sub.currency, { signed: true, decimals: 0 }),
        });
        break;
      case 'converted':
        valueSub = approx(balance, sub.currency);
        break;
      case 'stale':
        valueSub = t(
          trail.what === 'statement'
            ? 'finance.trail.staleStatement'
            : 'finance.trail.staleBalance',
          { count: trail.days }
        );
        break;
      case 'none':
        break;
    }
    return (
      <EntityRow
        key={account.id}
        chip={<AccountChip type={account.accountType} />}
        title={
          <>
            {account.name}
            {account.excludeFromBalance && <RowBadge>{tb('table.excluded')}</RowBadge>}
          </>
        }
        // The bank, and the currency only when it is not the main one (D6); how old the
        // statement is stands on the right when it matters
        sub={
          <SubFacts
            lead={sub.institution ?? (sub.manual ? t('finance.manual') : null)}
            tail={sub.currency !== mainCurrency ? sub.currency : null}
          />
        }
        value={moneyText(balance, sub.currency, { decimals: 0 })}
        valueSub={valueSub}
        href={accountPath(account.id)}
        // The account's two buttons and its new transaction, opened on the account (README §13)
        menu={{
          label: tc('mobile:labelValue', { label: tc('labels.actions'), value: account.name }),
          children: (
            <>
              <RowMenuItem onSelect={() => openWith(accountPath(account.id), 'record')}>
                <Pencil strokeWidth={1.75} aria-hidden />
                {t('account.record')}
              </RowMenuItem>
              <RowMenuItem
                onSelect={() => openImport({ accountId: account.id, source: 'account' })}
              >
                <Upload strokeWidth={1.75} aria-hidden />
                {t('account.import')}
              </RowMenuItem>
              <RowMenuItem onSelect={() => openWith(accountPath(account.id), 'addTransaction')}>
                <Plus strokeWidth={1.75} aria-hidden />
                {tb('transaction.add')}
              </RowMenuItem>
            </>
          ),
        }}
      />
    );
  };

  return (
    <section>
      <SectionHead title={t('finance.sections.accounts')} />
      <EntityRows>{sorted.map(row)}</EntityRows>
    </section>
  );
}

/** Úvěry: the head carries what is outstanding; a row is the name, "2,9 % · fixace do 3/2027", the balance and the payment. */
function LoansSection({
  finance,
  rows,
}: {
  finance: FinanceData;
  rows: FinanceData['loans']['rows'];
}) {
  const { t } = useTranslation('mobile');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const approx = useApprox();
  const { monthYear } = useLoanText();
  const openWith = useOpenWithIntent();
  if (rows.length === 0) return null;
  const { loans, mainCurrency } = finance;

  return (
    <section>
      <SectionHead
        title={t('finance.sections.loans')}
        note={t('loans:table.footer.outstanding', {
          amount: moneyText(loans.metrics.totalOutstanding, mainCurrency, { decimals: 0 }),
        })}
      />
      <EntityRows>
        {rows.map((row) => (
          <EntityRow
            key={row.loan.id}
            chip={
              <RowChip>
                <CreditCard strokeWidth={1.75} />
              </RowChip>
            }
            title={row.loan.name}
            // The rate, then the desktop's loans table wording: the fixation still ahead, else the
            // month an ended one ran out, else a fixed rate — shown whole or left to the detail (C1)
            sub={
              <SubFacts
                mode="drop"
                lead={fmt.percent(Number(row.loan.interestRate) / 100, 2)}
                tail={
                  row.fixationEnd !== null
                    ? t('loans:table.fixedUntil', { month: monthYear(row.fixationEnd) })
                    : row.loan.interestRateValidityDate !== null
                      ? t('loans:table.fixationEnded', {
                          month: monthYear(row.loan.interestRateValidityDate),
                        })
                      : t('loans:table.fixedRate')
                }
              />
            }
            value={moneyText(row.outstanding, row.currency, { decimals: 0 })}
            // A balance in another currency: its "≈" comes before the payment (README §13)
            valueSub={
              row.matured
                ? t('loans:table.matured')
                : (approx(row.outstanding, row.currency) ??
                  t('period.month', {
                    amount: moneyText(row.payment, row.currency, { decimals: 0 }),
                  }))
            }
            href={loanPath(row.loan.id)}
            // The loan's event dialogs, opened on the loan (README §13)
            menu={{
              label: tc('mobile:labelValue', { label: tc('labels.actions'), value: row.loan.name }),
              children: (
                <>
                  <RowMenuItem onSelect={() => openWith(loanPath(row.loan.id), 'balanceCheck')}>
                    <Scale strokeWidth={1.75} aria-hidden />
                    {t('loans:actions.balanceCheck')}
                  </RowMenuItem>
                  <RowMenuItem onSelect={() => openWith(loanPath(row.loan.id), 'rateChange')}>
                    <Repeat strokeWidth={1.75} aria-hidden />
                    {t('loans:actions.rateChange')}
                  </RowMenuItem>
                </>
              ),
            }}
          />
        ))}
      </EntityRows>
    </section>
  );
}

/** Pojištění: the head carries the yearly premium; a row is the name, "Kooperativa · měsíčně", the premium and the next payment. */
function PoliciesSection({
  finance,
  rows,
}: {
  finance: FinanceData;
  rows: FinanceData['insurance']['rows'];
}) {
  const { t } = useTranslation('mobile');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const periodText = usePeriodText();
  const approx = useApprox();
  const { t: tc } = useTranslation('common');
  const openWith = useOpenWithIntent();
  if (rows.length === 0) return null;
  const { insurance, mainCurrency } = finance;

  return (
    <section>
      <SectionHead
        title={t('finance.sections.insurance')}
        note={t('period.year', {
          amount: moneyText(insurance.metrics.yearlyTotal, mainCurrency, { decimals: 0 }),
        })}
      />
      <EntityRows>
        {rows.map((row) => {
          const Icon = POLICY_ICONS[row.policy.type] ?? Shield;
          const { nextPayment } = row;
          return (
            <EntityRow
              key={row.policy.id}
              chip={
                <RowChip>
                  <Icon strokeWidth={1.75} />
                </RowChip>
              }
              title={row.policy.policyName}
              sub={row.policy.provider}
              // The premium with its period next to it, "2 270 Kč / měs." (C6)
              value={periodText(
                moneyText(row.premiumNative.amount, row.premiumNative.currency, { decimals: 0 }),
                periodUnit(row.frequency)
              )}
              // A premium in another currency: its "≈" comes before the next payment's day,
              // which "Nejbližší platby" under the policies lists (README §13)
              valueSub={
                row.ended
                  ? t('insurance:table.ended')
                  : (approx(row.premiumNative.amount, row.premiumNative.currency) ??
                    (nextPayment
                      ? t('finance.nextPayment', {
                          date: fmt.day(nextPayment, shortDayOptions(nextPayment)),
                        })
                      : undefined))
              }
              href={policyPath(row.policy.id)}
              // The policy's form and its end, opened on the policy (README §13)
              menu={{
                label: tc('mobile:labelValue', {
                  label: tc('labels.actions'),
                  value: row.policy.policyName,
                }),
                children: (
                  <>
                    <RowMenuItem onSelect={() => openWith(policyPath(row.policy.id), 'edit')}>
                      <Pencil strokeWidth={1.75} aria-hidden />
                      {t('insurance:actions.editPolicy')}
                    </RowMenuItem>
                    {!row.ended && (
                      <RowMenuItem onSelect={() => openWith(policyPath(row.policy.id), 'end')}>
                        <Lock strokeWidth={1.75} aria-hidden />
                        {t('insurance:actions.end')}
                      </RowMenuItem>
                    )}
                  </>
                ),
              }}
            />
          );
        })}
      </EntityRows>
    </section>
  );
}

/** While the numbers settle: the compact hero and three rows in outline. */
function FinanceSkeleton({ accounts }: { accounts: boolean }) {
  // Without "Účty a cashflow" there is no hero and no account rows to wait for
  if (!accounts) return null;
  return (
    <div aria-hidden>
      <div className="mb-3.5 rounded-r4 border border-line bg-paper px-4 pb-3.5 pt-4 shadow-e1">
        <div className="skeleton h-3 w-24" />
        <div className="skeleton mt-3 h-9 w-56" />
        <div className="skeleton mt-3 h-3 w-40" />
      </div>
      <div className="mb-3.5 overflow-hidden rounded-r4 border border-line bg-paper shadow-e1">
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
    </div>
  );
}
