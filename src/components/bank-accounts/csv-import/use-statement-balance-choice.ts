import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { BankAccount, CsvImportResult } from '@shared/schema';
import { useAuth } from '@/hooks/use-auth';
import { useBankAccount } from '@/hooks/use-bank-accounts';
import { useRecordStatementBalances } from '@/hooks/use-balance-records';
import { translateApiError } from '@/lib/translate-api-error';
import {
  readBalanceChoice,
  rememberBalanceChoice,
  type BalanceChoice,
} from '@/utils/import-balance-choice';
import {
  balanceOffer,
  balanceOutcomeParts,
  choiceToRemember,
  initialBalanceChoice,
  statementBalancesInput,
  withClosing,
  type BalanceOffer,
} from './import-ending';

export interface StatementBalanceChoice {
  offer: BalanceOffer;
  choice: BalanceChoice;
  /** The account the import wrote to. */
  account: BankAccount | null | undefined;
  setClosing(on: boolean): void;
  setHistory(on: boolean): void;
  /**
   * Writes the chosen balances (once per import) when the last step is left. Resolves `false`
   * after a failed write, which keeps the step open; the choice stays as it was.
   */
  commit(): Promise<boolean>;
  isCommitting: boolean;
}

/**
 * The two balance checkboxes of an import's last step (spec C4): what is offered, how it starts
 * (the closing balance on, the history as this device last left it), and the one write that
 * happens when the step is left by any exit.
 */
export function useStatementBalanceChoice({
  result,
  accountId,
}: {
  result: CsvImportResult | null;
  accountId: string | undefined;
}): StatementBalanceChoice {
  const { t } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const { account } = useBankAccount(accountId);
  const { isDemo } = useAuth();
  const batchId = result?.statementBalance?.batchId ?? null;
  // Read per import: the last one may have left the boxes differently.
  const stored = useMemo(() => readBalanceChoice(), [batchId]); // eslint-disable-line react-hooks/exhaustive-deps
  const offer = result
    ? balanceOffer(result, account?.currency)
    : { closing: false, history: false };
  // The person's picks belong to one import, so the next one starts fresh.
  const [picked, setPicked] = useState<{ batchId: string | null; choice: BalanceChoice } | null>(
    null
  );
  const choice =
    picked && picked.batchId === batchId ? picked.choice : initialBalanceChoice(offer, stored);
  const write = useRecordStatementBalances(accountId);
  const committed = useRef<string | null>(null);
  // Set before the first await: two exits fired before a re-render must not both write.
  const inFlight = useRef<Promise<boolean> | null>(null);

  const run = async (): Promise<boolean> => {
    if (!result || committed.current === (batchId ?? '')) return true;
    const input = statementBalancesInput(result, account?.balanceAsOf ?? null, offer, choice);
    if (input) {
      try {
        const outcome = await write.mutateAsync(input);
        const parts = balanceOutcomeParts(outcome).map((part) => {
          switch (part.part) {
            case 'written':
              return t('csvImport.balance.result.written', { count: part.count });
            case 'closingKept':
              return t('csvImport.balance.result.closingKept');
            case 'leftOut':
              return t('csvImport.balance.result.leftOut', { count: part.count });
          }
        });
        if (parts.length > 0) toast(parts.join(' '));
      } catch (error) {
        toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });
        return false;
      }
    }
    if (!isDemo) rememberBalanceChoice(choiceToRemember(offer, choice));
    committed.current = batchId ?? '';
    return true;
  };

  const commit = (): Promise<boolean> => {
    inFlight.current ??= run().finally(() => {
      inFlight.current = null;
    });
    return inFlight.current;
  };

  return {
    offer,
    choice,
    account,
    setClosing: (on) => setPicked({ batchId, choice: withClosing(choice, on) }),
    setHistory: (on) =>
      setPicked({ batchId, choice: { ...choice, history: on && choice.closing } }),
    commit,
    isCommitting: write.isPending,
  };
}
