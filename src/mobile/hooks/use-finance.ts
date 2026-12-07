import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { BankAccountWithInstitution } from '@shared/schema';
import type { ConvertFn } from '@shared/fx';
import { recordCurrency } from '@shared/currencies';
import type { LinePoint } from '@/components/charts/MoonyLineChart';
import { useBankAccountActivity, type AccountActivity } from '@/hooks/use-bank-account-activity';
import { useBankAccounts } from '@/hooks/use-bank-accounts';
import { useMainConvert } from '@/hooks/use-fx';
import { useInsurance } from '@/hooks/use-insurance';
import { useLoans } from '@/hooks/use-loans';
import { useCurrency } from '@/lib/currency';
import { bankAccountsApi } from '@/lib/tauri-api';
import { utcDayFloor } from '@/utils/chart-axis';
import { chartPeriodStart } from '@/utils/period';
import { accountTotals } from '@/utils/bank-account-summary';
import { useLastImports } from '@/mobile/hooks/use-account-upkeep';
import { useCategorizeQueue } from '@/mobile/hooks/use-categorize-queue';
import { useAuth } from '@/hooks/use-auth';
import { areasFromPreferences } from '@/utils/tracked-areas';
import { balanceLine } from '@/mobile/lib/balance-line';
import { needsBalanceLines } from '@/mobile/lib/finance-cards';
import { queueSummary } from '@/mobile/lib/categorize-queue';

export interface Finance {
  accounts: BankAccountWithInstitution[];
  /** Each account's 30-day and this-month flow and newest movement (native currency). */
  activity: Map<string, AccountActivity>;
  /**
   * The balance line of the last year of each savings account in the main currency (its card's
   * sparkline); an account whose records have not arrived yet has an empty line.
   */
  balanceLines: Map<string, LinePoint[]>;
  /** Unix seconds of each account's newest import. */
  lastImportByAccount: Record<string, number | null>;
  /**
   * Main-currency total of the accounts counted in net worth, and the currencies left out of it for
   * want of a rate.
   */
  totals: { balance: number; missing: string[] };
  /** Every booked payment without a category that is not put off (the queue's total), and the accounts that hold them. */
  uncategorized: { count: number; accountIds: string[] };
  loans: ReturnType<typeof useLoans>;
  insurance: ReturnType<typeof useInsurance>;
  mainCurrency: string;
  fxReady: boolean;
  convert: ConvertFn;
  /** The first load is not complete yet (a skeleton, not an empty state); later refetches do not set it. */
  isLoading: boolean;
  /**
   * What could not be read at all (no earlier answer; a failed refetch behind data already shown
   * does not count): the page says so with a retry rather than "no accounts yet" (audit C6).
   */
  failed: { accounts: boolean; loans: boolean; insurance: boolean; queue: boolean };
}

/**
 * What the Finance tab shows (spec §8.4): the accounts with their 30-day activity and totals, the
 * payments without a category, the loans and the policies. Everything comes from the hooks and
 * query keys of the desktop's Bankovní účty, Úvěry and Pojištění pages, so a write on either side
 * (`refreshMoneyFlows`) refreshes both. The uncategorized count is the categorize queue's, the one
 * `useUpkeep` reads (same key, one cache entry). The first paint waits for all of it — rates
 * included, for until they load a foreign balance would be named as missing — so the page's parts
 * do not trickle in and push it down.
 */
export function useFinance(): Finance {
  const { accounts, isLoading: accountsLoading, loadFailed: accountsFailed } = useBankAccounts();
  const { currencyCode, fxReady } = useCurrency();
  const convert = useMainConvert();
  const activity = useBankAccountActivity(accounts);
  const loans = useLoans();
  const insurance = useInsurance();

  const { lastImportByAccount, isPending: importsPending } = useLastImports(accounts);
  const queueQuery = useCategorizeQueue();

  const totals = useMemo(() => {
    const sums = accountTotals(accounts, convert);
    return { balance: sums.included, missing: sums.missing };
  }, [accounts, convert]);

  // A savings account's card draws its balance over the last year: its records, under the key
  // `useBalanceRecords` reads, so a balance written anywhere refreshes the line. Not part of
  // `pending`: the card draws the line when it arrives.
  const savings = useMemo(
    () =>
      accounts.filter(
        (a) => a.accountType === 'savings' && recordCurrency(a.currency) === currencyCode
      ),
    [accounts, currencyCode]
  );
  // Read only where the cards that draw them are shown: not as one-line rows, not with the
  // accounts area off
  const { user } = useAuth();
  const linesNeeded = needsBalanceLines(
    accounts.length,
    areasFromPreferences(user?.menuPreferences).accounts
  );
  const records = useQueries({
    queries: savings.map((a) => ({
      queryKey: ['bank-balance-records', a.id],
      queryFn: () => bankAccountsApi.getBalanceRecords(a.id),
      enabled: linesNeeded,
    })),
  });
  const recordsSignature = records.map((q) => q.dataUpdatedAt).join(',');
  const balanceLines = useMemo(() => {
    const today = utcDayFloor(Date.now() / 1000);
    const start = chartPeriodStart('1Y', today);
    return new Map(
      savings.map((a, i) => [a.id, balanceLine(records[i]?.data ?? [], today, start).points])
    );
    // the query array is new every render; its data changes exactly with the signature
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savings, recordsSignature]);

  const uncategorized = useMemo(() => queueSummary(queueQuery.data), [queueQuery.data]);

  const pending =
    accountsLoading ||
    !fxReady ||
    loans.isLoading ||
    insurance.isLoading ||
    queueQuery.isPending ||
    importsPending ||
    [...activity.values()].some((a) => a.isLoading);
  // Only the first load is a skeleton: the queries of an account added later must not blank the
  // page (and lose its scroll) while they answer.
  const [loaded, setLoaded] = useState(false);
  if (!pending && !loaded) setLoaded(true);
  const isLoading = pending && !loaded;

  return {
    accounts,
    activity,
    balanceLines,
    lastImportByAccount,
    totals,
    uncategorized,
    loans,
    insurance,
    mainCurrency: currencyCode,
    fxReady,
    convert,
    isLoading,
    failed: {
      accounts: accountsFailed,
      loans: loans.loadFailed,
      insurance: insurance.loadFailed,
      queue: queueQuery.isLoadingError,
    },
  };
}
