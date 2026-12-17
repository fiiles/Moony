import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Layers } from 'lucide-react';
import type {
  BankTransaction,
  PlanCandidateFilters,
  SpendingPlan,
  TransactionCategory,
} from '@shared/schema';
import {
  monthDate,
  monthOfDay,
  periodMonths,
  periodRange,
  type PlanPeriod,
} from '@/utils/spending-plans';
import { matchesSearch } from '@/utils/holdings-search';
import { utcDayFloor } from '@/utils/chart-axis';
import { useBankAccounts } from '@/hooks/use-bank-accounts';
import { useCategories, useCategoryName } from '@/hooks/use-categories';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { usePlanCandidates, useSpendingPlanIndex } from '@/hooks/use-spending-plans';
import { useAssignWithUndo } from '@/hooks/use-spending-plan-mutations';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { CategoryChip } from '@/mobile/components/cashflow/CategoryChip';
import { DayBlock, DayHead } from '@/mobile/components/DayHead';
import { NeutralChip, PickRow } from '@/mobile/components/PickRow';
import { RowBadge } from '@/mobile/components/RowBadge';
import { ScaledReportError } from '@/mobile/components/Scaled';
import { SearchField } from '@/mobile/components/SearchField';
import { Sheet } from '@/mobile/components/Sheet';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { dayLabel, groupByDay } from '@/mobile/lib/ledger';
import { selectionTotal, toggleAll } from '@/mobile/lib/plan-add-payments';
import { signedAmountText } from '@/mobile/lib/signed-amount';
import { transactionTitle } from '@/mobile/lib/transaction-title';

const ALL_ACCOUNTS = 'all';
/** Whole amounts in the plan currency, as the plan detail writes them. */
const WHOLE = { decimals: 0 } as const;

interface PlanAddPaymentsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The target plan (an open one: the detail offers the sheet only then). */
  plan: SpendingPlan;
}

/**
 * "Přidat platby do plánu" on the phone (prototype 2026-12-13, the desktop `AddPaymentsDialog`'s
 * backend): payments from every account, newest first by day, searched by counterparty or
 * category and narrowed by "Jen bez plánu" (on), the account and the period (the plan's year).
 * A tap on a row chooses it; the choice survives a change of filters. Incoming payments are
 * offered as well: in the plan they lower its spend, and the button's total counts them so.
 * The footer's primary says "Přidat N plateb" with the total in the plan currency ("≈" when a
 * foreign payment was converted at today's rate); a payment taken from another plan is said above
 * it. Adding closes the sheet and toasts with Undo (`useAssignWithUndo`).
 */
export function PlanAddPaymentsSheet({ open, onOpenChange, plan }: PlanAddPaymentsSheetProps) {
  const { t } = useTranslation('mobile');
  const { t: tp } = useTranslation('spending_plans');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const { convert } = useCurrency();
  const { accounts } = useBankAccounts();
  const { categories } = useCategories();
  const categoryName = useCategoryName();
  const index = useSpendingPlanIndex();
  const { assign, isPending } = useAssignWithUndo();

  const [query, setQuery] = useState('');
  const [accountId, setAccountId] = useState(ALL_ACCOUNTS);
  const [period, setPeriod] = useState<PlanPeriod>('year');
  const [onlyUnassigned, setOnlyUnassigned] = useState(true);
  const [chosen, setChosen] = useState<ReadonlyMap<string, BankTransaction>>(() => new Map());
  const [picker, setPicker] = useState<'account' | 'period' | null>(null);
  const [scrolled, setScrolled] = useState(false);

  // Every opening starts over
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery('');
      setAccountId(ALL_ACCOUNTS);
      setPeriod('year');
      setOnlyUnassigned(true);
      setChosen(new Map());
      setPicker(null);
      setScrolled(false);
    }
  }

  const search = useDebouncedValue(query.trim(), 200);
  // Seeded categories are stored in English and shown translated (the desktop dialog's rule)
  const categoryIds = useMemo(
    () =>
      search
        ? categories.filter((c) => matchesSearch(search, [categoryName(c)])).map((c) => c.id)
        : [],
    [search, categories, categoryName]
  );
  const filters = useMemo<PlanCandidateFilters>(
    () => ({
      planId: plan.id,
      ...periodRange(plan.year, period),
      accountId: accountId === ALL_ACCOUNTS ? null : accountId,
      onlyUnassigned,
      query: search || null,
      categoryIds: categoryIds.length > 0 ? categoryIds : null,
      limit: null,
    }),
    [plan.id, plan.year, period, accountId, onlyUnassigned, search, categoryIds]
  );
  const candidates = usePlanCandidates(filters, open);
  const rows = useMemo(() => candidates.data?.transactions ?? [], [candidates.data]);
  const groups = useMemo(() => groupByDay(rows), [rows]);

  const accountNames = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const planById = useMemo(
    () => new Map((index.data ?? []).map((s) => [s.plan.id, s.plan])),
    [index.data]
  );

  const toggle = useCallback(
    (tx: BankTransaction) =>
      setChosen((prev) => {
        const next = new Map(prev);
        if (next.has(tx.id)) next.delete(tx.id);
        else next.set(tx.id, tx);
        return next;
      }),
    []
  );

  const picked = [...chosen.values()];
  const shownIds = new Set(rows.map((tx) => tx.id));
  const outside = picked.filter((tx) => !shownIds.has(tx.id)).length;
  const moving = picked.filter((tx) => tx.spendingPlanId !== null).length;
  const allShown = rows.length > 0 && rows.every((tx) => chosen.has(tx.id));
  const total = selectionTotal(picked, plan.currency, convert);
  const totalText =
    total.kind === 'one'
      ? `${total.approx ? '≈ ' : ''}${fmt.money(total.amount, plan.currency, { ...WHOLE, signed: true })}`
      : total.totals.map((s) => fmt.money(s.amount, s.currency, { signed: true })).join(' · ');

  const today = utcDayFloor(Date.now() / 1000);
  const dayText = (day: number) => {
    const label = dayLabel(day, today);
    if ('key' in label) return tc(`time.${label.key}`);
    return fmt.day(label.date, {
      day: 'numeric',
      month: 'short',
      year: label.withYear ? 'numeric' : undefined,
    });
  };

  const periodLabel = (value: PlanPeriod) =>
    value === 'year'
      ? tp('addPayments.wholeYear', { year: plan.year })
      : value === 'all'
        ? tp('addPayments.allPeriods')
        : fmt.month(monthDate(value), { month: 'long', year: 'numeric' });
  // The plan year's months up to now, newest first
  const months = periodMonths(plan.year, monthOfDay(Date.now() / 1000)).reverse();
  const accountLabel =
    accountId === ALL_ACCOUNTS
      ? tp('addPayments.allAccounts')
      : (accountNames.get(accountId) ?? tp('addPayments.allAccounts'));

  const submit = async () => {
    if (await assign(picked, plan)) onOpenChange(false);
  };

  const notes = [
    moving > 0 ? tp('addPayments.moving', { count: moving }) : null,
    outside > 0 ? t('plans.add.outside', { count: outside }) : null,
  ].filter(Boolean);

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={onOpenChange}
        title={t('plans.add.title')}
        description={t('plans.add.description', { name: plan.name })}
        full
        fill
        // While the payments are being added, the sheet stays until the write is done
        locked={isPending}
        footer={
          <div className="flex w-full flex-col gap-2">
            {picked.length > 0 && notes.length > 0 && (
              <p className="m-0 text-m-sub text-ink-3">{notes.join(' · ')}</p>
            )}
            <div className="flex items-center gap-2.5">
              {picked.length === 0 && (
                <span className="min-w-0 flex-1 text-m-sub text-ink-4">{t('plans.add.hint')}</span>
              )}
              <Button
                variant="ghost"
                className="h-auto min-h-12 whitespace-normal rounded-[10px] px-[18px] py-2 text-center text-m-row"
                disabled={isPending}
                onClick={() => onOpenChange(false)}
              >
                {tc('buttons.cancel')}
              </Button>
              {picked.length > 0 && (
                <Button
                  className="h-auto min-h-12 flex-1 flex-col gap-0 whitespace-normal rounded-[10px] py-1.5 text-center text-m-row"
                  disabled={isPending}
                  loading={isPending}
                  onClick={() => void submit()}
                >
                  <span>{tp('addPayments.submit', { count: picked.length })}</span>
                  <small className="text-m-caption font-medium text-ink-inverse-2 num">
                    {totalText}
                  </small>
                </Button>
              )}
            </div>
          </div>
        }
      >
        <div
          className={cn(
            'flex-none border-b transition-colors duration-base',
            scrolled ? 'border-line' : 'border-transparent'
          )}
        >
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={tp('addPayments.search')}
            clearLabel={tc('a11y.clearSearch')}
          />
          <div className="mb-1 flex flex-wrap gap-2">
            <FilterPill
              role="switch"
              on={onlyUnassigned}
              onClick={() => setOnlyUnassigned((value) => !value)}
            >
              <span
                aria-hidden
                className={cn(
                  'grid size-4 flex-none place-items-center rounded-[5px] border-[1.5px]',
                  onlyUnassigned ? 'border-transparent bg-ink-inverse' : 'border-line-strong'
                )}
              >
                {onlyUnassigned && <Check className="size-[11px] text-dark" strokeWidth={3} />}
              </span>
              <span className="min-w-0 truncate">{t('plans.add.onlyUnassigned')}</span>
            </FilterPill>
            <FilterPill
              on={accountId !== ALL_ACCOUNTS}
              ariaLabel={tc('mobile:labelValue', {
                label: tp('addPayments.account'),
                value: accountLabel,
              })}
              onClick={() => setPicker('account')}
            >
              <span className="min-w-0 truncate">{accountLabel}</span>
              <ChevronDown aria-hidden className="size-3.5 flex-none opacity-70" strokeWidth={2} />
            </FilterPill>
            <FilterPill
              on={period !== 'year'}
              ariaLabel={tc('mobile:labelValue', {
                label: tp('addPayments.period'),
                value: periodLabel(period),
              })}
              onClick={() => setPicker('period')}
            >
              <span className="min-w-0 truncate">{periodLabel(period)}</span>
              <ChevronDown aria-hidden className="size-3.5 flex-none opacity-70" strokeWidth={2} />
            </FilterPill>
          </div>
          <div className="flex min-h-10 items-center justify-between gap-3">
            <span className="min-w-0 truncate text-m-sub text-ink-4">
              {candidates.isLoading
                ? '…'
                : candidates.data?.truncated
                  ? tp('addPayments.truncated', { count: rows.length })
                  : tp('detail.stats.payments', { count: rows.length })}
            </span>
            <button
              type="button"
              disabled={rows.length === 0}
              onClick={() => setChosen((prev) => toggleAll(prev, rows))}
              className="relative flex-none whitespace-nowrap text-m-sub font-semibold text-ink-2 [-webkit-touch-callout:none] after:absolute after:-inset-x-2 after:-inset-y-[14px] after:content-[''] active:text-ink disabled:text-ink-5"
            >
              {allShown
                ? t('plans.add.deselectAll', { count: rows.length })
                : t('plans.add.selectAll', { count: rows.length })}
            </button>
          </div>
        </div>

        <div
          role="group"
          aria-label={t('plans.add.listLabel')}
          onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 2)}
          className="-mx-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4"
        >
          {candidates.isError ? (
            <div className="pt-4">
              <ScaledReportError onRetry={() => void candidates.refetch()} />
            </div>
          ) : !candidates.isLoading && rows.length === 0 ? (
            <div className="px-2 pb-3 pt-7 text-center">
              <p className="m-0 mx-auto max-w-[280px] text-m-body text-ink-2">
                {tp('addPayments.empty')}
              </p>
              {onlyUnassigned && (
                <Button
                  variant="secondary"
                  className="mt-3.5 h-auto min-h-11 rounded-[10px] px-4 text-m-lead"
                  onClick={() => setOnlyUnassigned(false)}
                >
                  {t('plans.add.showOthers')}
                </Button>
              )}
            </div>
          ) : (
            <>
              {groups.map((group) => (
                <DayBlock key={group.day} rows={group.rows.length}>
                  <DayHead surface="paper">{dayText(group.day)}</DayHead>
                  {group.rows.map((tx, i) => (
                    <PaymentPickRow
                      key={tx.id}
                      tx={tx}
                      first={i === 0}
                      on={chosen.has(tx.id)}
                      category={tx.categoryId ? categoryById.get(tx.categoryId) : undefined}
                      accountName={accountNames.get(tx.bankAccountId)}
                      otherPlan={tx.spendingPlanId ? planById.get(tx.spendingPlanId) : undefined}
                      planCurrency={plan.currency}
                      onToggle={toggle}
                    />
                  ))}
                </DayBlock>
              ))}
              {rows.length > 0 && (
                <p className="m-0 mb-1 mt-3 text-center text-m-caption text-ink-4">
                  {t('plans.add.listNote')}
                </p>
              )}
            </>
          )}
        </div>
      </Sheet>

      <Sheet
        open={picker === 'account'}
        onOpenChange={(next) => !next && setPicker(null)}
        title={tp('addPayments.account')}
        dismiss="cancel"
      >
        {/* The sheet's title names the choice: no second heading over the rows */}
        <div
          role="radiogroup"
          aria-label={tp('addPayments.account')}
          className="divide-y divide-line-soft"
        >
          <PickRow
            icon={<NeutralChip icon={<Layers />} />}
            label={tp('addPayments.allAccounts')}
            checked={accountId === ALL_ACCOUNTS}
            onSelect={() => {
              setAccountId(ALL_ACCOUNTS);
              setPicker(null);
            }}
          />
          {accounts.map((account) => (
            <PickRow
              key={account.id}
              label={account.name}
              sub={account.institution?.name}
              checked={accountId === account.id}
              onSelect={() => {
                setAccountId(account.id);
                setPicker(null);
              }}
            />
          ))}
        </div>
      </Sheet>

      <Sheet
        open={picker === 'period'}
        onOpenChange={(next) => !next && setPicker(null)}
        title={tp('addPayments.period')}
        dismiss="cancel"
        full
      >
        {/* The sheet's title names the choice: no second heading over the rows */}
        <div
          role="radiogroup"
          aria-label={tp('addPayments.period')}
          className="divide-y divide-line-soft"
        >
          {(['year', ...months, 'all'] as PlanPeriod[]).map((value) => (
            <PickRow
              key={value}
              label={periodLabel(value)}
              sub={value === 'all' ? t('plans.add.allPeriodsSub') : undefined}
              checked={period === value}
              onSelect={() => {
                setPeriod(value);
                setPicker(null);
              }}
            />
          ))}
        </div>
      </Sheet>
    </>
  );
}

/**
 * A filter of the sheet (`.fchip`): a 32 pt pill, 12 / 600, its hit area 44 pt. At its default it
 * lies on paper with a `line-strong` edge; a filter that narrows is in the dark material of the
 * plan detail's `FilterChip`.
 */
function FilterPill({
  on,
  role,
  ariaLabel,
  onClick,
  children,
}: {
  on: boolean;
  /** `switch` for the on/off filter; the others open a picker. */
  role?: 'switch';
  ariaLabel?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      {...(role ? { role, 'aria-checked': on } : { 'aria-haspopup': 'dialog' as const })}
      aria-label={ariaLabel}
      onClick={onClick}
      className={cn(
        "relative inline-flex min-h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full border py-1 pl-2.5 pr-2.5 text-m-sub font-semibold [-webkit-touch-callout:none] after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-[''] active:opacity-80 focus-visible:outline-none focus-visible:shadow-focus",
        on
          ? 'border-transparent bg-dark-grad text-ink-inverse shadow-dark'
          : 'border-line-strong bg-paper text-ink-2 shadow-btn'
      )}
    >
      {children}
    </button>
  );
}

interface PaymentPickRowProps {
  tx: BankTransaction;
  /** The day's first row draws no divider above it. */
  first: boolean;
  on: boolean;
  category: TransactionCategory | undefined;
  accountName: string | undefined;
  /** The plan the payment is in now (it moves to this one when added). */
  otherPlan: Pick<SpendingPlan, 'name' | 'color'> | undefined;
  planCurrency: string;
  /** Stable: the rows are memoized. */
  onToggle: (tx: BankTransaction) => void;
}

/**
 * A payment to choose (`.prow`): flat on the sheet's paper and edge to edge, the round mark on the
 * left (filled with a check when chosen, and the row on `well`), the category chip, the title and
 * the signed amount in its own currency (a credit in `gain`), and under them "Účet · Kategorie"
 * with the badge of the plan it is in now; a foreign payment adds its amount in the plan
 * currency ("≈ − 512 Kč"). The whole row is the checkbox.
 */
const PaymentPickRow = memo(function PaymentPickRow({
  tx,
  first,
  on,
  category,
  accountName,
  otherPlan,
  planCurrency,
  onToggle,
}: PaymentPickRowProps) {
  const { t } = useTranslation('mobile');
  const fmt = useFormat();
  const { convert } = useCurrency();
  const moneyText = useMoneyText();
  const categoryName = useCategoryName();
  const credit = tx.type === 'credit';
  const title = transactionTitle(tx) ?? t('bank_accounts:transaction.counterparty');
  const subText = [accountName, category ? categoryName(category) : t('account.ledger.noCategory')]
    .filter(Boolean)
    .join(' · ');
  const value = Math.abs(Number(tx.amount) || 0) * (credit ? 1 : -1);
  const converted = tx.currency === planCurrency ? null : convert(value, tx.currency, planCurrency);

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={() => onToggle(tx)}
      className={cn(
        'relative -mx-4 grid min-h-[60px] w-[calc(100%+32px)] grid-cols-[22px_36px_minmax(0,1fr)] items-center gap-3 px-4 py-2.5 text-left transition-colors duration-fast [-webkit-touch-callout:none] active:bg-well focus-visible:outline-none focus-visible:shadow-[inset_var(--focus-ring)]',
        !first &&
          "before:absolute before:left-[98px] before:right-0 before:top-0 before:border-t before:border-line-soft before:content-['']",
        on ? 'bg-well' : 'bg-paper'
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-[22px] place-items-center rounded-full border-[1.5px] transition-colors duration-fast',
          on ? 'border-transparent bg-dark-grad shadow-dark' : 'border-line-strong bg-paper'
        )}
      >
        {on && <Check className="size-[13px] text-ink-inverse" strokeWidth={3} />}
      </span>
      <CategoryChip category={category} />
      <span className="block min-w-0">
        <span className="flex min-w-0 items-baseline gap-2.5">
          <span className="min-w-0 flex-auto truncate text-m-row text-ink">{title}</span>
          <span
            className={cn(
              'ml-auto max-w-full flex-none whitespace-nowrap text-m-row num',
              credit ? 'text-gain' : 'text-ink'
            )}
          >
            {signedAmountText(moneyText, tx)}
          </span>
        </span>
        <span className="mt-0.5 flex min-w-0 items-baseline gap-2.5">
          <span className="flex min-w-0 flex-auto items-baseline text-m-sub text-ink-4">
            <span className="min-w-0 truncate">{subText}</span>
            {otherPlan && (
              <span className="flex-none whitespace-pre">
                {' · '}
                <RowBadge line="sub">
                  <span
                    aria-hidden
                    className="mr-1 size-1.5 flex-none rounded-full"
                    style={{ backgroundColor: otherPlan.color }}
                  />
                  {otherPlan.name}
                </RowBadge>
              </span>
            )}
          </span>
          {converted !== null && (
            <span className="ml-auto flex-none whitespace-nowrap text-m-caption text-ink-4 num">
              ≈ {fmt.money(converted, planCurrency, { ...WHOLE, signed: true })}
            </span>
          )}
        </span>
      </span>
    </button>
  );
});
