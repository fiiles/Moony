import { useEffect, useMemo, useState, type ReactNode } from 'react';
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
import { useFormat } from '@/lib/use-format';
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
import { EntityTile, EntityTiles } from '@/mobile/components/EntityTile';
import { EntityRow, EntityRows, RowChip } from '@/mobile/components/EntityRow';
import { RowBadge } from '@/mobile/components/RowBadge';
import { UpcomingPremiums } from '@/mobile/components/finance/UpcomingPremiums';
import { SectionHead } from '@/mobile/components/SectionHead';
import { SubFacts } from '@/mobile/components/SubFacts';
import { Hero } from '@/mobile/components/Hero';
import { Money } from '@/mobile/components/Money';
import { useCashTrend } from '@/mobile/hooks/use-cash-trend';
import { useRefetchShown } from '@/mobile/hooks/use-refetch-shown';
import { useClassExport } from '@/mobile/hooks/use-class-export';
import { useFinance, type Finance as FinanceData } from '@/mobile/hooks/use-finance';
import { useImportSheet } from '@/mobile/hooks/use-import-sheet';
import { useApprox } from '@/mobile/hooks/use-approx';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { useOpenWithIntent } from '@/mobile/hooks/use-row-intent';
import { useRemembered } from '@/mobile/hooks/use-remembered';
import { useChartRange } from '@/hooks/use-chart-range';
import { CHART_RANGE_DEFAULT } from '@/utils/chart-range-memory';
import { changeSinceDayOptions, lineChange } from '@/mobile/lib/change';
import {
  accountTile,
  loanRate,
  loanTile,
  policyTile,
  sectionLayout,
} from '@/mobile/lib/finance-tiles';
import {
  accountSub,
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
import { SettingsButton } from '@/mobile/shell/SettingsButton';
import { movesWithRates, WHOLE } from '@/mobile/lib/money-rule';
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
 * Finance tab root (spec §8.4, H1): the cash hero on top (the accounts' total with its trend, in
 * one card as Majetek's; owner 2026-12-08), the payments without a category, then the accounts,
 * loans and policies as tiles two a row — a name, one number and one labelled key figure, the
 * detail one tap further (owner's pick B, 8. 12.) — and as one-line rows (name and number) from
 * six items in a section. Each section head carries its one number. `+`
 * adds an account, a loan or a policy (the desktop's dialogs); `···` sorts the accounts, filters the
 * policies by type and shows the paid-off loans and ended policies. The desktop's list pages have no
 * phone equivalent beyond this (summary stats, trajectory); its payment calendar is "Nejbližší
 * platby" under the policies.
 */
export default function Finance() {
  const { t } = useTranslation('mobile');
  const { t: tb } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  // Money as text (the trend's head, the tiles and the rows only render it)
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

  // The cash trend is drawn once there is one (or a period other than the default was picked, so
  // the segment stays to switch back); its head's change follows the chart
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
          <SettingsButton from={t('tabs.finance')} />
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
              {/* Vývoj hotovosti as Majetek's hero (owner, 2026-12-08): the accounts' total, its
                  change over the picked period, the period segment and the chart in one card */}
              <Hero
                label={t('dashboard:cards.savings')}
                value={totalUnknown ? null : totals.balance}
                formatValue={money0}
                change={
                  trendChange
                    ? {
                        ratio: trendChange.ratio ?? 0,
                        text: (
                          <>
                            <Money
                              value={trendChange.delta}
                              currency={mainCurrency}
                              options={{ signed: true, ...WHOLE }}
                            />{' '}
                            {trendLabel}
                            {fxTail}
                          </>
                        ),
                      }
                    : undefined
                }
                note={totalUnknown ? undefined : t('overview.stats.noHistory')}
                // Without a line yet the segment would switch an empty card: it comes with the chart
                {...(charted
                  ? {
                      period,
                      periods: CHART_PERIODS,
                      onPeriodChange: setPeriod,
                      points: trend.points,
                      zeroBaseline: period === 'All',
                      chartLabel: t('finance.cashTrendLabel'),
                    }
                  : {})}
              />
              <UncategorizedRow finance={finance} />
              <AccountsSection
                finance={finance}
                sort={sort}
                note={
                  totalUnknown
                    ? '—'
                    : t('finance.cards.accountsTotal', { amount: money0(totals.balance) }) + fxTail
                }
              />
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

/**
 * Účty: a tile per account up to five (chip, name, the bank, the balance and one labelled figure:
 * this month's money in less out, a savings account's rate or its last 30 days, a foreign
 * account's balance in the main currency), one-line rows from six. The head carries the total.
 */
function AccountsSection({
  finance,
  sort,
  note,
}: {
  finance: FinanceData;
  sort: AccountSort;
  note: string;
}) {
  const { t } = useTranslation('mobile');
  const { t: tb } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const { t: td } = useTranslation('dashboard');
  const fmt = useFormat();
  const openWith = useOpenWithIntent();
  const { openImport } = useImportSheet();
  const moneyText = useMoneyText();
  const approx = useApprox();
  const { accounts, activity, lastImportByAccount, mainCurrency, convert } = finance;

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
  const layout = sectionLayout(sorted.length);

  const entry = (account: BankAccountWithInstitution) => {
    const sub = accountSub(account, lastImportByAccount[account.id] ?? null);
    const balance = parseFloat(account.balance || '0') || 0;
    const flow = activity.get(account.id);
    const settled = flow && !flow.isLoading ? flow : undefined;
    const tile = accountTile({
      accountType: account.accountType,
      currency: sub.currency,
      mainCurrency,
      interestRate: account.interestRate,
      month: settled && { income: settled.month.income, expense: settled.month.expense },
      last30: settled?.last30.net,
    });
    const title = (
      <>
        {account.name}
        {account.excludeFromBalance && <RowBadge>{tb('table.excluded')}</RowBadge>}
      </>
    );
    const value = moneyText(balance, sub.currency, WHOLE);
    // The account's two buttons and its new transaction, opened on the account (README §13)
    const menu = {
      label: tc('mobile:labelValue', { label: tc('labels.actions'), value: account.name }),
      children: (
        <>
          <RowMenuItem onSelect={() => openWith(accountPath(account.id), 'record')}>
            <Pencil strokeWidth={1.75} aria-hidden />
            {t('account.record')}
          </RowMenuItem>
          <RowMenuItem onSelect={() => openImport({ accountId: account.id, source: 'account' })}>
            <Upload strokeWidth={1.75} aria-hidden />
            {t('account.import')}
          </RowMenuItem>
          <RowMenuItem onSelect={() => openWith(accountPath(account.id), 'addTransaction')}>
            <Plus strokeWidth={1.75} aria-hidden />
            {tb('transaction.add')}
          </RowMenuItem>
        </>
      ),
    };
    if (layout === 'rows') {
      return (
        <EntityRow
          key={account.id}
          chip={<AccountChip type={account.accountType} />}
          title={title}
          value={value}
          href={accountPath(account.id)}
          menu={menu}
        />
      );
    }
    let label: string | undefined;
    let figure: ReactNode = null;
    switch (tile.fact?.kind) {
      case 'month':
        label = tc('time.thisMonth');
        figure = <SignedAmount value={tile.fact.net} currency={sub.currency} />;
        break;
      case 'last30':
        label = td('changePeriod.30D');
        figure = <SignedAmount value={tile.fact.net} currency={sub.currency} />;
        break;
      case 'rate':
        label = tb('fields.interestRate');
        figure = t('finance.cards.rate', { rate: fmt.percent(tile.fact.rate / 100, 1) });
        break;
      case 'converted': {
        const converted = approx(balance, sub.currency);
        if (converted) {
          label = t('tiles.converted');
          figure = converted;
        }
        break;
      }
    }
    return (
      <EntityTile
        key={account.id}
        chip={<AccountChip type={account.accountType} />}
        title={title}
        // The bank, or "ručně" for an account kept by hand
        sub={sub.institution ?? (sub.manual ? t('finance.manual') : null)}
        value={value}
        label={label}
        figure={figure}
        href={accountPath(account.id)}
        menu={menu}
      />
    );
  };

  return (
    <section>
      <SectionHead title={t('finance.sections.accounts')} note={note} />
      {layout === 'tiles' ? (
        <EntityTiles>{sorted.map(entry)}</EntityTiles>
      ) : (
        <EntityRows>{sorted.map(entry)}</EntityRows>
      )}
    </section>
  );
}

/**
 * Úvěry: the head carries what is outstanding; a tile is the name, the rate, the balance and the
 * next payment (without a schedule how much is repaid, "splaceno 38 % · do 2041"); rows from six.
 */
function LoansSection({
  finance,
  rows,
}: {
  finance: FinanceData;
  rows: FinanceData['loans']['rows'];
}) {
  const { t } = useTranslation('mobile');
  const { t: tc } = useTranslation('common');
  const { t: tl } = useTranslation('loans');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const approx = useApprox();
  const openWith = useOpenWithIntent();
  if (rows.length === 0) return null;
  const { loans, mainCurrency } = finance;
  const layout = sectionLayout(rows.length);

  const entry = (row: FinanceData['loans']['rows'][number]) => {
    const chip = (
      <RowChip>
        <CreditCard strokeWidth={1.75} />
      </RowChip>
    );
    const value = moneyText(row.outstanding, row.currency, WHOLE);
    // The loan's event dialogs, opened on the loan (README §13)
    const menu = {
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
    };
    if (layout === 'rows') {
      return (
        <EntityRow
          key={row.loan.id}
          chip={chip}
          title={row.loan.name}
          value={value}
          href={loanPath(row.loan.id)}
          menu={menu}
        />
      );
    }
    const fact = loanTile({
      principal: row.principal,
      repaidShare: row.repaidShare,
      matured: row.matured,
      payoffDay: row.payoffDay,
      endDate: row.loan.endDate,
      next: row.trajectory.upcoming[0] ?? null,
    });
    const rate = loanRate(row.loan.interestRate);
    let label: string | undefined;
    let figure: string | null = null;
    if (fact?.kind === 'next') {
      label = tl('detail.stats.nextPayment');
      figure = `${fmt.day(fact.day, shortDayOptions(fact.day))} · ${moneyText(fact.payment, row.currency, WHOLE)}`;
    } else if (fact?.kind === 'repaid') {
      const percent = fmt.percent(fact.ratio, 0);
      figure =
        fact.endYear === null
          ? t('finance.cards.repaidNoEnd', { percent })
          : t('finance.cards.repaid', { percent, year: fact.endYear });
    } else if (fact?.kind === 'matured') {
      figure = tl('table.matured');
    }
    return (
      <EntityTile
        key={row.loan.id}
        chip={chip}
        title={row.loan.name}
        sub={rate === null ? undefined : fmt.percent(rate / 100, 2)}
        value={value}
        valueSub={approx(row.outstanding, row.currency)}
        label={label}
        figure={figure}
        href={loanPath(row.loan.id)}
        menu={menu}
      />
    );
  };

  return (
    <section>
      <SectionHead
        title={t('finance.sections.loans')}
        note={t('loans:table.footer.outstanding', {
          amount: moneyText(loans.metrics.totalOutstanding, mainCurrency, WHOLE),
        })}
      />
      {layout === 'tiles' ? (
        <EntityTiles>{rows.map(entry)}</EntityTiles>
      ) : (
        <EntityRows>{rows.map(entry)}</EntityRows>
      )}
    </section>
  );
}

/**
 * Pojištění: the head carries the yearly premium; a tile is the name, the provider, the yearly
 * premium and the next payment with its amount (else the anniversary); rows from six.
 */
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
  const approx = useApprox();
  const { t: tc } = useTranslation('common');
  const { t: ti } = useTranslation('insurance');
  const openWith = useOpenWithIntent();
  if (rows.length === 0) return null;
  const { insurance, mainCurrency } = finance;
  const layout = sectionLayout(rows.length);

  const entry = (row: FinanceData['insurance']['rows'][number]) => {
    const Icon = POLICY_ICONS[row.policy.type] ?? Shield;
    const chip = (
      <RowChip>
        <Icon strokeWidth={1.75} />
      </RowChip>
    );
    const tile = policyTile(row);
    const amount = moneyText(tile.amount.amount, tile.amount.currency, WHOLE);
    const value = tile.perYear ? t('period.year', { amount }) : amount;
    // The policy's form and its end, opened on the policy (README §13)
    const menu = {
      label: tc('mobile:labelValue', { label: tc('labels.actions'), value: row.policy.policyName }),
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
    };
    if (layout === 'rows') {
      return (
        <EntityRow
          key={row.policy.id}
          chip={chip}
          title={row.policy.policyName}
          value={value}
          href={policyPath(row.policy.id)}
          menu={menu}
        />
      );
    }
    const date = (day: number) => fmt.day(day, shortDayOptions(day));
    let label: string | undefined;
    let figure: string | null = null;
    if (tile.date?.kind === 'next') {
      label = ti('table.nextPayment');
      figure = `${date(tile.date.day)} · ${moneyText(tile.premium.amount, tile.premium.currency, WHOLE)}`;
    } else if (tile.date?.kind === 'anniversary') {
      label = ti('table.anniversary');
      figure = date(tile.date.day);
    } else if (tile.date?.kind === 'ended') {
      figure = ti('table.ended');
    }
    return (
      <EntityTile
        key={row.policy.id}
        chip={chip}
        title={row.policy.policyName}
        sub={row.policy.provider}
        value={value}
        valueSub={approx(tile.amount.amount, tile.amount.currency)}
        label={label}
        figure={figure}
        href={policyPath(row.policy.id)}
        menu={menu}
      />
    );
  };

  return (
    <section>
      <SectionHead
        title={t('finance.sections.insurance')}
        note={t('period.year', {
          amount: moneyText(insurance.metrics.yearlyTotal, mainCurrency, WHOLE),
        })}
      />
      {layout === 'tiles' ? (
        <EntityTiles>{rows.map(entry)}</EntityTiles>
      ) : (
        <EntityRows>{rows.map(entry)}</EntityRows>
      )}
    </section>
  );
}

/** While the numbers settle: four account tiles in outline (Finance has no hero yet). */
function FinanceSkeleton({ accounts }: { accounts: boolean }) {
  // Without "Účty a cashflow" there are no account tiles to wait for
  if (!accounts) return null;
  return (
    <div aria-hidden className="mb-3.5 grid grid-cols-2 gap-2.5">
      {[0, 1, 2, 3].map((i) => (
        <div
          key={i}
          className="flex min-h-[132px] flex-col rounded-r4 border border-line bg-paper px-3 pb-[11px] pt-3 shadow-e1"
        >
          <div className="flex items-center gap-2">
            <div className="skeleton size-[34px] flex-none rounded-[10px]" />
            <div className="skeleton h-3.5 w-3/5" />
          </div>
          <div className="skeleton mt-auto h-4 w-4/5" />
          <div className="skeleton mt-3 h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

/** A signed amount in the gain or loss colour; the sign carries the direction, never the colour alone. */
function SignedAmount({ value, currency }: { value: number; currency: string }) {
  return (
    <Money
      value={value}
      currency={currency}
      options={{ signed: true, ...WHOLE }}
      className={value > 0 ? 'text-gain' : value < 0 ? 'text-loss' : undefined}
    />
  );
}
