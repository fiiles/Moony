import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { CsvImportResult } from '@shared/schema';
import { Checkbox } from '@/components/ui/checkbox';
import { useCurrency } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { useFormat } from '@/lib/use-format';
import { formatBalance } from './import-config';
import { balanceSectionVisible } from './import-ending';
import type { StatementBalanceChoice } from './use-statement-balance-choice';

interface BalanceOptionsProps {
  balance: StatementBalanceChoice;
  result: CsvImportResult;
  /** Locale for the amounts, e.g. `cs-CZ`. */
  locale: string;
}

/**
 * The import's two balance checkboxes (spec C4, prototype `.opt-box`): the statement's closing
 * balance, and, with it, the balance of every day of the period. Nothing is written here; the
 * dialog writes the choice when the step is left.
 */
export function BalanceOptions({ balance, result, locale }: BalanceOptionsProps) {
  const { t } = useTranslation('bank_accounts');
  const fmt = useFormat();
  const { currencyCode } = useCurrency();
  const closingId = useId();
  const historyId = useId();
  const statement = result.statementBalance;
  const { account, offer, choice, effect } = balance;
  if (!statement) return null;

  const wrongCurrency =
    account != null && statement.currency.toUpperCase() !== account.currency.toUpperCase();
  if (!balanceSectionVisible(offer, wrongCurrency)) return null;
  const amount = formatBalance(statement.amount, statement.currency, locale, currencyCode);
  const accountBalance = account
    ? formatBalance(account.balance, account.currency, locale, currencyCode)
    : '';
  const hint =
    effect === 'kept'
      ? t('csvImport.balance.closingKeptHint', { date: fmt.day(statement.asOf) })
      : effect === 'replacesUndated'
        ? t('csvImport.balance.closingReplacesUndated', { balance: accountBalance })
        : effect === 'history' && account?.balanceAsOf
          ? t('csvImport.balance.closingHistory', {
              balance: accountBalance,
              date: fmt.day(account.balanceAsOf),
            })
          : t('csvImport.balance.closingCurrent');

  return (
    <div className="mt-4 rounded-r3 border border-line bg-paper">
      <div className="px-4 pt-3 text-caption font-700 text-ink-2">
        {t('csvImport.balance.title')}
      </div>
      {wrongCurrency && (
        <p className="m-0 px-4 py-3 text-table text-ink-3">{t('readiness.balanceBlocked')}</p>
      )}
      {offer.closing && (
        <label htmlFor={closingId} className="flex cursor-pointer items-start gap-3 px-4 py-3">
          <Checkbox
            id={closingId}
            className="mt-0.5"
            checked={choice.closing}
            onCheckedChange={(on) => balance.setClosing(on === true)}
          />
          <span className="min-w-0">
            <b className="block text-table font-600 text-ink">
              {t('csvImport.balance.closing', { balance: amount, date: fmt.day(statement.asOf) })}
            </b>
            <small className="mt-0.5 block text-micro text-ink-4">{hint}</small>
          </span>
        </label>
      )}
      {offer.history && result.dateRange && (
        <label
          htmlFor={historyId}
          className={cn(
            'flex items-start gap-3 border-t border-line-soft px-4 py-3',
            choice.closing ? 'cursor-pointer' : 'pointer-events-none opacity-45'
          )}
        >
          <Checkbox
            id={historyId}
            className="mt-0.5"
            checked={choice.history}
            disabled={!choice.closing}
            onCheckedChange={(on) => balance.setHistory(on === true)}
          />
          <span className="min-w-0">
            <b className="block text-table font-600 text-ink">
              {t('csvImport.balance.history', {
                from: fmt.day(result.dateRange.from),
                to: fmt.day(result.dateRange.to),
              })}
            </b>
            <small className="mt-0.5 block text-micro text-ink-4">
              {t('csvImport.balance.historyHint')}
            </small>
          </span>
        </label>
      )}
    </div>
  );
}
