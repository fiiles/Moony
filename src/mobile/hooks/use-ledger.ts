import { useCallback, useMemo } from 'react';
import { useInfiniteQuery, useQueries } from '@tanstack/react-query';
import type { BankTransaction, EffectiveTransactionFlow } from '@shared/schema';
import { bankAccountsApi, cashflowApi } from '@/lib/tauri-api';
import { utcDayFloor } from '@/utils/chart-axis';
import { ledgerFilters, nextOffset, type LedgerState } from '@/mobile/lib/ledger';

/** Rows per ledger page (the desktop's page size). */
const PAGE_SIZE = 100;

/** The meanings of every loaded page by transaction id (module level: `combine` stays stable). */
function flowsById(
  results: readonly { data?: EffectiveTransactionFlow[] }[]
): Map<string, EffectiveTransactionFlow> {
  const byId = new Map<string, EffectiveTransactionFlow>();
  for (const result of results) for (const flow of result.data ?? []) byId.set(flow.id, flow);
  return byId;
}

export interface Ledger {
  /** The loaded rows of every page, newest first. */
  rows: BankTransaction[];
  /** Rows matching the filter, loaded or not. */
  total: number;
  hasMore: boolean;
  /** Loads the next page; a no-op while any fetch (a page or a refresh) runs or when there is none. */
  loadMore: () => void;
  /** The first page of this filter is loading. */
  isLoading: boolean;
  isFetchingMore: boolean;
  /** Any fetch of this ledger runs: a page, or the refresh after a write. */
  isFetching: boolean;
  isError: boolean;
  retry: () => void;
  /** The effective meaning of each loaded row (refund, transfer…), by transaction id. */
  flowById: Map<string, EffectiveTransactionFlow>;
}

/**
 * The account detail's ledger with infinite scroll (spec §8.4: it replaces the desktop's paging):
 * pages of 100 rows of the filtered transactions, newest first, under the `bank-transactions` key
 * that every write refreshes. The search arrives debounced from the page. The filter's "now" is
 * today's UTC day, so the key holds still within a day.
 */
export function useLedger(accountId: string | undefined, state: LedgerState): Ledger {
  const today = utcDayFloor(Date.now() / 1000);
  const filters = useMemo(() => ledgerFilters(state, today), [state, today]);

  const query = useInfiniteQuery({
    queryKey: ['bank-transactions', accountId, 'ledger', filters],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      bankAccountsApi.getTransactions(accountId as string, {
        ...filters,
        limit: PAGE_SIZE,
        offset: pageParam,
      }),
    // An empty page before the total is reached would ask for the same offset forever
    getNextPageParam: (last, pages) =>
      last.transactions.length === 0
        ? undefined
        : nextOffset(
            pages.reduce((n, page) => n + page.transactions.length, 0),
            last.total
          ),
    enabled: !!accountId,
  });
  const { data, hasNextPage, isFetching, isFetchingNextPage, fetchNextPage, refetch } = query;

  const rows = useMemo(() => data?.pages.flatMap((page) => page.transactions) ?? [], [data]);
  const total = data?.pages[data.pages.length - 1]?.total ?? 0;

  // The meanings load page by page: a new page asks for its own rows only, and the pages already
  // shown keep theirs (and their objects, so their memoized rows do not re-render). One query over
  // every loaded id grew with each page and re-rendered the whole ledger a year long.
  const pageIds = useMemo(
    () => (data?.pages ?? []).map((page) => page.transactions.map((tx) => tx.id)),
    [data]
  );
  const flowById = useQueries({
    queries: pageIds.map((ids) => ({
      queryKey: ['effective-transaction-flows', ids],
      queryFn: () => cashflowApi.getEffectiveFlows(ids),
      enabled: ids.length > 0,
      // A refreshed page keeps its badges while its meanings reload
      placeholderData: (previous: EffectiveTransactionFlow[] | undefined) => previous,
    })),
    combine: flowsById,
  });

  // Stable, so the page's scroll observer is not rebuilt on every render. Never while a refetch
  // runs: the default `cancelRefetch` would cancel the refresh a write triggered, keep the old
  // pages and append the next one to them, leaving stale rows (a deleted payment, a category
  // already set) until the next write, since the app's `staleTime` is `Infinity`. The page's
  // observer re-arms when `isFetching` falls, so a sentinel still in view loads after the refresh.
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage({ cancelRefetch: false });
  }, [hasNextPage, isFetching, fetchNextPage]);
  const retry = useCallback(() => void refetch(), [refetch]);

  return {
    rows,
    total,
    hasMore: hasNextPage,
    loadMore,
    isLoading: query.isLoading,
    isFetchingMore: isFetchingNextPage,
    isFetching,
    isError: query.isError,
    retry,
    flowById,
  };
}
