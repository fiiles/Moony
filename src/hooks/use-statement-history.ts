import { useQueries } from '@tanstack/react-query';
import { bankAccountsApi } from '@/lib/tauri-api';
import { statementSpan } from '@/utils/balance-records';
import { useBankAccounts } from '@/hooks/use-bank-accounts';

/**
 * Where the past of the Overview chart comes from (spec 2026-12-06 C4): the span of the balance
 * records statements wrote over every account that counts in the balance, once it reaches into the
 * chart. Reads nothing unless `enabled` (the chart is drawn, so the note can show). Reads each account's records under their own query key, shared with the account page.
 */
export function useStatementHistorySpan(chartStart: number | null, enabled: boolean) {
  const { accounts } = useBankAccounts();
  const counted = accounts.filter((a) => !a.excludeFromBalance);
  const lists = useQueries({
    queries: counted.map((a) => ({
      queryKey: ['bank-balance-records', a.id],
      queryFn: () => bankAccountsApi.getBalanceRecords(a.id),
      enabled,
    })),
  });
  const records = lists.map((q) => q.data ?? []);
  return statementSpan(records, chartStart);
}
