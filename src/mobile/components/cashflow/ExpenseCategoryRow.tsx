import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { List, Pencil, Plus } from 'lucide-react';
import type { TransactionCategory } from '@shared/schema';
import type { ExpenseRow } from '@/utils/cashflow-budget-rows';
import { cn } from '@/lib/utils';
import { EntityRow } from '@/mobile/components/EntityRow';
import { RowMenuItem } from '@/mobile/components/RowMenu';
import { useApprox } from '@/mobile/hooks/use-approx';
import type { LimitMode } from '@/mobile/lib/budget-limit';
import { expenseRowMoney, limitStatus, type RowLimitAction } from '@/mobile/lib/budget-rows';
import { CategoryChip } from './CategoryChip';
import { ProgressBar } from './ProgressBar';
import { navigateFromMenu } from '@/mobile/lib/menu-navigate';

/** The desktop's words for a limit whose usage cannot be worked out (`ExpensesByCategoryCard`). */
const UNAVAILABLE_KEY = 'readiness.usageUnavailable';

interface ExpenseCategoryRowProps {
  row: ExpenseRow;
  /** The translated name ("Potraviny", "Nezařazeno"). */
  title: string;
  /** The category's icon and hue; `null` for the uncategorized group. */
  category: TransactionCategory | null;
  /** The currency of the report: the row's amount, unless its limit is in another one. */
  reportCurrency: string;
  /** A whole amount in the given currency (the report's or the limit's). */
  native: (amount: number, currency: string, opts?: { signed?: boolean }) => string;
  /** The category's transactions in the period; `undefined` when it has none (a limit alone). */
  href: string | undefined;
  /** The limit covers only some months of the quarter or year ("Jen část období"). */
  partial: boolean;
  /** "Nastavit limit" or the limit that edits it; `null` for a row that cannot have a limit. */
  action: RowLimitAction | null;
  /**
   * The list is filtered to "Bez limitu": a row without a limit shows the compact "Nastavit limit"
   * line. Elsewhere it is reached through Spravovat limity and the long press.
   */
  offerSetLimit: boolean;
  /** The row still belongs to the previous period, while the next loads: nothing opens. */
  busy: boolean;
  onLimit: (mode: LimitMode) => void;
}

/**
 * An expense category of the Cashflow report (the desktop's `ExpensesByCategoryCard` row, spec
 * `2026-11-07-mobile-cashflow-parity-design.md`; lightened by the audit of 2026-12-09, step 1):
 * chip, name and what was spent ("—" when no payment could be converted; never red, as on the
 * desktop). A row without a limit is that one line. A row with a limit adds one more: the usage
 * bar (red when over) and beside it what is left of the limit ("zbývá 1 229 Kč"), how far over it
 * is ("o 2 796 Kč nad limitem", red) or "vyčerpáno" (`limitStatus`). The category's share, its
 * payments, the limit itself and the pace of the period are on its own page, one tap further.
 * Every amount of a row is in one currency (`expenseRowMoney`, README §13): the report's, or —
 * when the limit is in another one — the limit's, with the report amount as the "≈" under what
 * was spent. All amounts are whole (a summary). A line under the row appears only for what needs
 * saying: "Čerpání nelze vyhodnotit · Upravit limit", "Jen část období", and in the "Bez limitu"
 * filter (`offerSetLimit`) "Bez limitu · Nastavit limit". Every row ends on the same edge: no
 * visible `···`. Swipe right sets or edits the limit; the long press keeps its menu, "Zobrazit
 * transakce" and the same limit action; "Rozpočty" in the section's head lists every limit.
 * Colour is never the only signal: the words beside the bar say the state.
 */
export function ExpenseCategoryRow({
  row,
  title,
  category,
  reportCurrency,
  native,
  href,
  partial,
  action,
  offerSetLimit,
  busy,
  onLimit,
}: ExpenseCategoryRowProps) {
  const { t: tr } = useTranslation('reports');
  const { t: tb } = useTranslation('budgeting');
  const { t } = useTranslation('mobile');
  const approx = useApprox();
  const [, setLocation] = useLocation();
  const { limit } = row;
  const amounts = expenseRowMoney(row, reportCurrency);
  const evaluated = limit && limit.state !== 'unavailable' && limit.percentage !== null;
  const over = limit?.state === 'over';
  const canOpen = !busy && href !== undefined;
  const limitMode = busy ? null : (action?.mode ?? null);

  const fxUnavailable = tr('readiness.fxUnavailable');
  const value =
    amounts.spent === null ? (
      <span title={fxUnavailable}>
        —<span className="sr-only">{fxUnavailable}</span>
      </span>
    ) : (
      // A net refund reads "− 100 Kč" with the minus sign of the signed amounts
      native(amounts.spent, amounts.currency, amounts.spent < 0 ? { signed: true } : undefined)
    );
  // Written in the limit's currency: the report amount (the one the total adds up) is its "≈"
  const valueSub =
    amounts.currency === reportCurrency || amounts.spent === null
      ? undefined
      : amounts.approx !== null
        ? approx(amounts.spent, amounts.currency, { converted: amounts.approx, pending: false })
        : row.amountUnavailable
          ? fxUnavailable
          : undefined;

  // Beside the bar: what is left or how far over, in the limit's currency; no minus
  const status = limit ? limitStatus(limit, amounts.limitAmounts) : null;
  const caption =
    status === null || status.kind === 'unavailable' ? null : (
      <span
        className={cn(
          'flex-none whitespace-nowrap text-m-caption num',
          status.kind === 'over' ? 'font-semibold text-loss' : 'font-medium text-ink-4'
        )}
      >
        {t(`cashflow.limitShort.${status.kind}`, {
          amount: native(status.amount, status.currency),
        })}
      </span>
    );
  const editLabel = tr(
    action?.hasLimit ? 'actuals.expenses.editLimitFor' : 'actuals.expenses.setLimitFor',
    { name: title }
  );
  const limitButton = (text: string) =>
    action ? (
      <button
        type="button"
        disabled={limitMode === null}
        aria-label={editLabel}
        onClick={() => limitMode && onLimit(limitMode)}
        className="relative whitespace-nowrap font-semibold text-ink [-webkit-touch-callout:none] after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] active:text-ink-3 disabled:opacity-45"
      >
        {text}
      </button>
    ) : (
      <span className="whitespace-nowrap">{text}</span>
    );
  // The line under the row, only for what the row cannot say: a limit whose usage cannot be worked
  // out, a limit that covers part of the period, and the offer to set one ("Bez limitu" filter)
  const notes: ReactNode[] = [];
  if (limit && status?.kind === 'unavailable') {
    notes.push(
      <span key="unavailable">
        {tb(UNAVAILABLE_KEY)}
        {action?.hasLimit && (
          <>
            {' · '}
            {limitButton(tb('actions.editLimit'))}
          </>
        )}
      </span>
    );
  }
  if (limit && partial) {
    notes.push(
      <span key="partial" className="whitespace-nowrap">
        {notes.length > 0 && '· '}
        {tr('actuals.expenses.partialPeriod')}
      </span>
    );
  }
  if (!limit && offerSetLimit && action) {
    notes.push(
      <span key="set">
        {tb('noBudget')}
        {' · '}
        {limitButton(tb('actions.setLimit'))}
      </span>
    );
  }
  const limitLine = notes.length > 0 && (
    <p className="m-0 -mt-2 flex min-h-11 flex-wrap items-center gap-x-1 pb-0.5 pl-[62px] pr-3.5 text-m-caption font-semibold leading-[1.35] text-ink-3">
      {notes}
    </p>
  );

  const hasMenu = !busy && (href !== undefined || action !== null);

  return (
    <EntityRow
      chip={<CategoryChip category={category} />}
      title={title}
      value={value}
      valueSub={valueSub}
      bar={
        limit && evaluated ? (
          <span className="flex items-center gap-2.5">
            <span className="min-w-0 flex-1">
              <ProgressBar value={(limit.percentage ?? 0) / 100} tone={over ? 'over' : 'limit'} />
            </span>
            {caption}
          </span>
        ) : undefined
      }
      href={canOpen ? href : undefined}
      onSwipeRight={limitMode ? () => onLimit(limitMode) : undefined}
      swipeRightLabel={tb(action?.hasLimit ? 'actions.editLimit' : 'actions.setLimit')}
      swipeRightIcon={action?.hasLimit ? Pencil : Plus}
      menu={
        hasMenu
          ? {
              label: t('cashflow.rowMenu', { title }),
              // No visible `···` (D18): every row ends on the same edge; the limit is the swipe,
              // the long press and "Spravovat limity"
              shown: false,
              children: (
                <>
                  <RowMenuItem
                    disabled={!canOpen}
                    onSelect={() => href && navigateFromMenu(setLocation, href)}
                  >
                    <List aria-hidden strokeWidth={1.75} />
                    {tb('actions.showTransactions')}
                  </RowMenuItem>
                  {action && (
                    <RowMenuItem
                      disabled={limitMode === null}
                      onSelect={() => limitMode && onLimit(limitMode)}
                    >
                      {action.hasLimit ? (
                        <Pencil aria-hidden strokeWidth={1.75} />
                      ) : (
                        <Plus aria-hidden strokeWidth={1.75} />
                      )}
                      {tb(action.hasLimit ? 'actions.editLimit' : 'actions.setLimit')}
                    </RowMenuItem>
                  )}
                </>
              ),
            }
          : undefined
      }
      below={limitLine || undefined}
    />
  );
}
