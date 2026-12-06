import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { Check, ChevronDown } from 'lucide-react';
import { useFormat } from '@/lib/use-format';
import { formatRowMessage } from '@/utils/csv-import-messages';
import type { BankAccount, CsvImportResult } from '@shared/schema';
import { cn } from '@/lib/utils';
import { translateApiError } from '@/lib/translate-api-error';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { BalanceOptions } from './BalanceOptions';
import { regionName, type ImportKind } from './import-config';
import { importEnding } from './import-ending';
import { useEnableRulePack } from './use-csv-import-mutations';
import type { StatementBalanceChoice } from './use-statement-balance-choice';

function MessageList({
  trigger,
  messages,
  tone,
}: {
  trigger: string;
  messages: string[];
  tone: 'muted' | 'loss';
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <button
        type="button"
        className={cn(
          'flex items-center gap-1.5 text-caption font-600 underline-offset-[3px] hover:underline',
          tone === 'loss' ? 'text-loss' : 'text-ink-3'
        )}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {trigger}
        <ChevronDown
          className={cn('size-3.5 transition-transform duration-fast', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open && (
        <ul className="mt-2 max-h-40 list-none overflow-y-auto rounded-r2 bg-well px-3 py-2 text-micro text-ink-3 num">
          {messages.map((message, i) => (
            <li key={i} className="py-0.5">
              {message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface ImportResultStepProps {
  kind: ImportKind;
  /** The account the dialog was opened for (the page behind it). */
  accountId: string;
  /**
   * The account the import wrote to. Another account than `accountId` when the user switched the
   * target to the statement's own account (D9).
   */
  importedAccountId: string;
  result: CsvImportResult;
  /** The account the import wrote to. */
  account: BankAccount | null | undefined;
  locale: string;
  /** Rows the user categorized by hand in the preview. */
  manualCount: number;
  /** The two balance checkboxes; written by the dialog when this step is left. */
  balance: StatementBalanceChoice;
  /** Runs the page's auto-categorization (after a rule pack was enabled). */
  onAutoCategorize?: () => void | Promise<void>;
  /** Leaves the step the way every exit does (the balances are written first), then runs `next`. */
  onLeave: (next?: () => void) => void;
}

/**
 * The import's last step (spec C3, prototype scene 4 "done"): one line of what happened, the
 * suggested rule pack, and the balance checkboxes. The actions are in the dialog's footer.
 */
export function ImportResultStep({
  kind,
  accountId,
  importedAccountId,
  result,
  account,
  locale,
  manualCount,
  balance,
  onAutoCategorize,
  onLeave,
}: ImportResultStepProps) {
  const { t } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const [, setLocation] = useLocation();
  const fmt = useFormat();
  const enableRulePack = useEnableRulePack();
  const [rulePackDone, setRulePackDone] = useState(false);
  // The page behind the dialog shows another account than the one imported into.
  const otherAccount = importedAccountId !== accountId;
  const ending = importEnding(result);
  const written = result.importedCount > 0;

  const skippedDuplicates = useMemo(
    () => result.skippedDuplicates.map((message) => formatRowMessage(message, t, tc, kind)),
    [result.skippedDuplicates, t, tc, kind]
  );
  const errors = useMemo(
    () => result.errors.map((message) => formatRowMessage(message, t, tc, kind)),
    [result.errors, t, tc, kind]
  );

  const details = [
    result.dateRange &&
      t('csvImport.ending.period', {
        from: fmt.day(result.dateRange.from),
        to: fmt.day(result.dateRange.to),
      }),
    ending.categorized > 0 && t('csvImport.ending.categorized', { count: ending.categorized }),
    ending.promoted > 0 && t('csvImport.ending.promoted', { count: ending.promoted }),
    ending.duplicates === 0 && ending.errors === 0 && t('csvImport.ending.clean'),
    ending.duplicates > 0 && t('csvImport.ending.duplicates', { count: ending.duplicates }),
    ending.errors > 0 && t('csvImport.ending.errors', { count: ending.errors }),
  ].filter((part): part is string => typeof part === 'string');

  const packId = result.suggestedRulePack;
  const country = packId ? regionName(packId, locale) : '';

  const handleRulePack = async () => {
    if (!packId) return;
    try {
      await enableRulePack.mutateAsync(packId);
    } catch (e: unknown) {
      toast.error(tc('status.error'), { description: translateApiError(e as Error, tc) });
      return;
    }
    setRulePackDone(true);
    toast(t('csvImport.next.rulePackEnabled', { country }));
    try {
      await onAutoCategorize?.();
    } catch (e) {
      console.error('Auto-categorization after enabling a rule pack failed:', e);
    }
  };

  return (
    <div>
      <div className="flex items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-full bg-gain-soft text-gain">
          <Check className="size-[22px]" aria-hidden />
        </div>
        <div className="min-w-0">
          <b className="block text-[18px] font-650 tracking-[-0.03em] text-ink">
            {written
              ? t('csvImport.ending.imported', { count: result.importedCount })
              : t('csvImport.done.nothing')}
          </b>
          <p className="m-0 mt-1 text-caption text-ink-3">
            {details.join(' · ')} {manualCount > 0 && t('readiness.oneTimeChoices')}
          </p>
        </div>
      </div>
      {otherAccount && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => onLeave(() => setLocation(`/bank-accounts/${importedAccountId}`))}
        >
          {t('statementImport.openAccount', { account: account?.name ?? '' })}
        </Button>
      )}
      {(result.skippedZero > 0 || result.skippedFiltered > 0 || result.duplicates.length > 0) && (
        <ul className="m-0 mt-3 list-none p-0 text-micro font-500 text-ink-4">
          {result.duplicates.length > 0 && (
            <li>{t('csvImport.forcedDuplicatesNote', { count: result.duplicates.length })}</li>
          )}
          {result.skippedZero > 0 && (
            <li>{t('csvImport.skippedZeroNote', { count: result.skippedZero })}</li>
          )}
          {result.skippedFiltered > 0 && (
            <li>{t('csvImport.skippedFilteredNote', { count: result.skippedFiltered })}</li>
          )}
        </ul>
      )}
      {skippedDuplicates.length > 0 && (
        <MessageList
          trigger={t('csvImport.showDuplicateDetails')}
          messages={skippedDuplicates}
          tone="muted"
        />
      )}
      {errors.length > 0 && (
        <MessageList trigger={t('csvImport.showErrorDetails')} messages={errors} tone="loss" />
      )}
      {packId && !otherAccount && (
        <div className="mt-4 flex items-center gap-3 border-y border-line-soft py-[11px] text-table">
          {rulePackDone && <Check className="size-[15px] shrink-0 text-gain" aria-hidden />}
          <span className="min-w-0 flex-1">
            <b className={cn('block font-600', rulePackDone ? 'text-ink-3' : 'text-ink')}>
              {t('csvImport.next.rulePack', { country })}
            </b>
            <small className="mt-px block text-micro text-ink-4">
              {t('csvImport.next.rulePackHint')}
            </small>
          </span>
          {!rulePackDone && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={enableRulePack.isPending}
              disabled={enableRulePack.isPending}
              onClick={() => void handleRulePack()}
            >
              {t('csvImport.nextRows.rulePackAction')}
            </Button>
          )}
        </div>
      )}
      {result.statementBalance != null && (
        <BalanceOptions balance={balance} result={result} locale={locale} />
      )}
    </div>
  );
}
