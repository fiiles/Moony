import { useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { BarChart3, Check, List, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import type { CsvImportResult } from '@shared/schema';
import { regionName } from '@/components/bank-accounts/csv-import/import-config';
import { importEnding } from '@/components/bank-accounts/csv-import/import-ending';
import { useEnableRulePack } from '@/components/bank-accounts/csv-import/use-csv-import-mutations';
import type { StatementBalanceChoice } from '@/components/bank-accounts/csv-import/use-statement-balance-choice';
import { Button } from '@/components/ui/button';
import { useBankAccount } from '@/hooks/use-bank-accounts';
import { useFormat } from '@/lib/use-format';
import { translateApiError } from '@/lib/translate-api-error';
import { EntityRow, EntityRows, RowChip } from '@/mobile/components/EntityRow';
import { BalanceSwitches } from '@/mobile/components/import/BalanceSwitches';
import { ImportNote } from '@/mobile/components/import/ImportNote';
import { useAutoCategorize } from '@/mobile/hooks/use-auto-categorize';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { exactMoneyText } from '@/mobile/lib/import-flow';

interface DoneStepProps {
  result: CsvImportResult;
  /** The account the import wrote to; the rows below act on it. */
  accountId: string;
  fileName: string;
  /** This import saved (or replaced) the CSV layout as a learned format: one quiet line says so. */
  remembered: boolean;
  /** The two balance switches; the sheet writes them when it is left. */
  balance: StatementBalanceChoice;
  /** "Podívat se, kam šly peníze": the sheet closes and Cashflow opens on the imported period. */
  onCashflow: () => void;
  /** "Zařadit M plateb": the sheet closes and the categorize queue of the account opens. */
  onQueue: () => void;
  /** "Zobrazit importované": the sheet closes and the account opens. */
  onShow: () => void;
}

const BUTTON =
  'h-auto min-h-12 w-full whitespace-normal rounded-[10px] py-2 text-center text-m-row';

/**
 * The done step (spec C3 and C4, README §13 "Import done"): one sentence of what was imported
 * (not three tiles), the statement's balance and what the rules did, the primary "Podívat se, kam
 * šly peníze" (Cashflow on the newest month of the period), the categorize queue second while any
 * payments are left, the two balance switches, and the rows: show what was imported and turn the
 * suggested rule pack on. A CSV layout the import just learned is one more quiet sentence.
 */
export function DoneStep({
  result,
  accountId,
  fileName,
  remembered,
  balance,
  onCashflow,
  onQueue,
  onShow,
}: DoneStepProps) {
  const { t } = useTranslation('mobile');
  const { t: tb } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const { account } = useBankAccount(accountId);
  const enableRulePack = useEnableRulePack();
  const autoCategorize = useAutoCategorize();
  const [rulePackDone, setRulePackDone] = useState(false);

  const ending = importEnding(result);
  const statement = result.statementBalance;
  const packId = result.suggestedRulePack;
  const country = packId ? regionName(packId, fmt.locale) : '';
  const balanceText = (amount: string, currency: string) =>
    exactMoneyText(moneyText, amount, currency);
  const sentence =
    result.importedCount > 0
      ? [
          tb('csvImport.ending.imported', { count: result.importedCount }),
          ending.duplicates === 0 && ending.errors === 0
            ? tb('csvImport.ending.clean')
            : [
                ending.duplicates > 0 &&
                  tb('csvImport.ending.duplicates', { count: ending.duplicates }),
                ending.errors > 0 && tb('csvImport.ending.errors', { count: ending.errors }),
              ]
                .filter(Boolean)
                .join(', '),
        ].join(', ')
      : null;

  const handleRulePack = async () => {
    if (!packId || enableRulePack.isPending) return;
    try {
      await enableRulePack.mutateAsync(packId);
    } catch (error) {
      toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
      return;
    }
    setRulePackDone(true);
    toast(tb('csvImport.next.rulePackEnabled', { country }));
    // Reports itself in toasts and never throws
    await autoCategorize(accountId);
  };

  const rows: {
    id: string;
    label: string;
    hint?: string;
    icon: ReactNode;
    onClick: () => void;
    finished?: boolean;
  }[] = [
    ...(result.importedCount > 0
      ? [
          {
            id: 'show',
            label: tb('csvImport.next.show'),
            hint: tb('csvImport.nextRows.showHint', {
              count: result.importedCount,
              file: fileName,
            }),
            icon: <List strokeWidth={1.75} />,
            onClick: onShow,
          },
        ]
      : []),
    // A step that was just carried out stays on screen, ticked, though it no longer applies
    ...(packId || rulePackDone
      ? [
          {
            id: 'rulePack',
            label: tb('csvImport.next.rulePack', { country }),
            hint: tb('csvImport.next.rulePackHint'),
            icon: <Sparkles strokeWidth={1.75} />,
            onClick: () => void handleRulePack(),
            finished: rulePackDone,
          },
        ]
      : []),
  ];

  return (
    <>
      {sentence && <ImportNote tone="ok">{sentence}</ImportNote>}

      <div className="mx-1 mb-3.5 grid gap-1.5 text-m-sub text-ink-3">
        {statement ? (
          <p className="m-0">
            <Trans
              t={tb}
              i18nKey="csvImport.done.statementBalance"
              values={{
                date: fmt.day(statement.asOf),
                balance: balanceText(statement.amount, statement.currency),
              }}
              components={{ b: <b className="font-semibold text-ink num" /> }}
            />
          </p>
        ) : (
          result.lastBalance !== null &&
          account && (
            <p className="m-0">
              <Trans
                t={t}
                i18nKey="import.done.lastBalance"
                values={{ balance: balanceText(result.lastBalance, account.currency) }}
                components={{ b: <b className="font-semibold text-ink num" /> }}
              />
            </p>
          )
        )}
        {result.importedCount > 0 && (
          <p className="m-0">
            {[
              ending.categorized > 0 && t('import.done.categorized', { count: ending.categorized }),
              ending.uncategorized > 0
                ? t('import.done.open', { count: ending.uncategorized })
                : t('import.done.allSorted'),
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
        )}
        {result.promotedCount > 0 && (
          <p className="m-0">{t('import.done.promoted', { count: result.promotedCount })}</p>
        )}
        {remembered && <p className="m-0">{t('import.learned.remembered')}</p>}
      </div>

      {ending.cashflowDay !== null && (
        <Button className={`mb-2.5 ${BUTTON}`} onClick={onCashflow}>
          <BarChart3 aria-hidden strokeWidth={1.75} />
          {tb('csvImport.ending.cashflow')}
        </Button>
      )}
      {ending.uncategorized > 0 && (
        <Button variant="secondary" className={`mb-3.5 ${BUTTON}`} onClick={onQueue}>
          {t('import.done.queue', { count: ending.uncategorized })}
        </Button>
      )}

      {statement && <BalanceSwitches balance={balance} result={result} />}

      {rows.length > 0 && (
        <>
          <h3 className="m-0 mx-1 mt-1.5 mb-1 text-m-section text-ink">
            {tb('csvImport.next.title')}
          </h3>
          <EntityRows>
            {rows.map((row) => (
              <EntityRow
                key={row.id}
                chip={
                  <RowChip tone={row.finished ? 'gain' : 'default'}>
                    {row.finished ? <Check strokeWidth={2} /> : row.icon}
                  </RowChip>
                }
                title={row.label}
                sub={row.hint}
                chevron
                muted={row.finished}
                onClick={row.finished ? undefined : row.onClick}
              />
            ))}
          </EntityRows>
        </>
      )}
    </>
  );
}
