import { useTranslation } from 'react-i18next';
import type { CsvImportResult } from '@shared/schema';
import { balanceSectionVisible } from '@/components/bank-accounts/csv-import/import-ending';
import type { StatementBalanceChoice } from '@/components/bank-accounts/csv-import/use-statement-balance-choice';
import { SwitchRow } from '@/mobile/components/SwitchRow';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { exactMoneyText } from '@/mobile/lib/import-flow';
import { useFormat } from '@/lib/use-format';

interface BalanceSwitchesProps {
  balance: StatementBalanceChoice;
  result: CsvImportResult;
}

/**
 * The import's two balance switches (spec C4): the statement's closing balance and, with it, the
 * balance of every day of the period (offered only when the rows carried one). Nothing is written
 * here; the sheet writes the choice when it is left. A statement in another currency than the
 * account's says so instead of offering a switch.
 */
export function BalanceSwitches({ balance, result }: BalanceSwitchesProps) {
  const { t } = useTranslation('bank_accounts');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const statement = result.statementBalance;
  const { account, offer, choice, effect } = balance;
  if (!statement || !account) return null;

  const wrongCurrency = statement.currency.toUpperCase() !== account.currency.toUpperCase();
  if (!balanceSectionVisible(offer, wrongCurrency)) return null;
  const accountBalance = exactMoneyText(moneyText, account.balance, account.currency);
  const hint =
    effect === 'kept'
      ? t('csvImport.balance.closingKeptHint', { date: fmt.day(statement.asOf) })
      : effect === 'replacesUndated'
        ? t('csvImport.balance.closingReplacesUndated', { balance: accountBalance })
        : effect === 'history' && account.balanceAsOf
          ? t('csvImport.balance.closingHistory', {
              balance: accountBalance,
              date: fmt.day(account.balanceAsOf),
            })
          : t('csvImport.balance.closingCurrent');

  return (
    <section className="mt-1.5 mb-3.5">
      <h3 className="m-0 mx-1 mb-1 text-m-section text-ink">{t('csvImport.balance.title')}</h3>
      {wrongCurrency && (
        <p className="m-0 mx-1 text-m-sub text-ink-3">{t('readiness.balanceBlocked')}</p>
      )}
      {offer.closing && (
        <SwitchRow
          id="import-balance-closing"
          label={t('csvImport.balance.closing', {
            balance: exactMoneyText(moneyText, statement.amount, statement.currency),
            date: fmt.day(statement.asOf),
          })}
          sub={hint}
          checked={choice.closing}
          onCheckedChange={balance.setClosing}
        />
      )}
      {offer.history && result.dateRange && (
        <SwitchRow
          id="import-balance-history"
          label={t('csvImport.balance.history', {
            from: fmt.day(result.dateRange.from),
            to: fmt.day(result.dateRange.to),
          })}
          sub={t('csvImport.balance.historyHint')}
          checked={choice.history}
          disabled={!choice.closing}
          onCheckedChange={balance.setHistory}
        />
      )}
    </section>
  );
}
