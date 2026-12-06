import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type {
  BankBalanceRecord,
  InsertBalanceRecord,
  InsertStatementBalances,
} from '@shared/schema';
import { bankAccountsApi } from '@/lib/tauri-api';
import { refreshMoneyFlows } from '@/lib/money-flow-refresh';
import { translateApiError } from '@/lib/translate-api-error';

/** Dated balances of one account, newest first. */
export function useBalanceRecords(accountId?: string) {
  const { data: records = [], isLoading } = useQuery({
    queryKey: ['bank-balance-records', accountId],
    queryFn: () => (accountId ? bankAccountsApi.getBalanceRecords(accountId) : []),
    enabled: !!accountId,
  });
  return { records: records as BankBalanceRecord[], isLoading };
}

/** After any balance write: the money-flow refresh contract (rule 7) and the milestones (stale balances). */
async function refreshAfterBalanceWrite(queryClient: QueryClient) {
  await refreshMoneyFlows(queryClient);
  await queryClient.invalidateQueries({ queryKey: ['milestones'] });
}

/** The account's own queries: what the dialog that wrote the balance leaves on screen. */
const ACCOUNT_KEYS = ['bank-accounts', 'bank-account', 'bank-balance-records'] as const;

/**
 * After a balance write from a dialog: the account's own queries are waited for, so the dialog
 * closes on the new balance. The whole contract (`refreshAfterBalanceWrite`) then runs without
 * holding the dialog: it re-reads every money-flow query of the app, records the snapshot and
 * reloads the history, none of which the dialog shows.
 */
async function refreshAccountThenTheRest(queryClient: QueryClient) {
  await Promise.all(ACCOUNT_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  refreshAfterBalanceWrite(queryClient).catch((error) => {
    console.error('Failed to refresh after a balance write:', error);
  });
}

/**
 * Record or delete a dated balance. Both refresh the money-flow queries, record a
 * portfolio snapshot (rule 7) and the milestones (stale balances); the mutation is done once the
 * account's own queries are fresh (`refreshAccountThenTheRest`).
 */
export function useBalanceRecordMutations(accountId?: string) {
  const queryClient = useQueryClient();
  const { t } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');

  const afterWrite = () => refreshAccountThenTheRest(queryClient);

  const recordBalance = useMutation({
    mutationFn: (data: InsertBalanceRecord) => {
      if (!accountId) throw new Error('validation.accountRequired');
      return bankAccountsApi.recordBalance(accountId, data);
    },
    onSuccess: async () => {
      await afterWrite();
      toast(t('recordDialog.success'));
    },
    onError: (error: Error) => {
      toast.error(t('messages.error'), { description: translateApiError(error, tc) });
    },
  });

  const deleteRecord = useMutation({
    mutationFn: (recordId: string) => bankAccountsApi.deleteBalanceRecord(recordId),
    onSuccess: async () => {
      await afterWrite();
      toast(t('balanceHistory.deleted'));
    },
    onError: (error: Error) => {
      toast.error(t('messages.error'), { description: translateApiError(error, tc) });
    },
  });

  return { recordBalance, deleteRecord };
}

export interface AccountBalanceRecord {
  accountId: string;
  data: InsertBalanceRecord;
}

/**
 * Record a dated balance on several accounts at once (the phone's "Zaznamenat zůstatky" sheet):
 * the writes are `recordBalance`'s, one after the other, followed by one refresh and no success
 * toast of its own (the caller says one thing for all of them). The refresh also runs after a
 * failure, since the writes before it went through; the same day replaces the same day, so
 * saving again is safe.
 */
export function useRecordBalances() {
  const queryClient = useQueryClient();
  const { t } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');

  return useMutation({
    mutationFn: async (records: readonly AccountBalanceRecord[]) => {
      for (const { accountId, data } of records) {
        await bankAccountsApi.recordBalance(accountId, data);
      }
    },
    onSettled: () => refreshAfterBalanceWrite(queryClient),
    onError: (error: Error) => {
      toast.error(t('messages.error'), { description: translateApiError(error, tc) });
    },
  });
}

/**
 * Balance records from an imported statement (spec 2026-12-06 C4): one call writes the closing
 * balance and, when asked, the balance of every day with rows. Rule 7 through
 * `refreshAccountThenTheRest`: the account's own queries are fresh when it resolves; the snapshot,
 * the history and every other money-flow query follow without holding the import's last step.
 * No toast of its own: the caller says what was kept.
 */
export function useRecordStatementBalances(accountId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: InsertStatementBalances) => {
      if (!accountId) throw new Error('validation.accountRequired');
      return bankAccountsApi.recordStatementBalances(accountId, data);
    },
    onSuccess: () => refreshAccountThenTheRest(queryClient),
  });
}
