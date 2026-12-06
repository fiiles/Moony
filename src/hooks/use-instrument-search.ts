import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { priceApi, type StockSearchResult } from '@/lib/tauri-api';

const MIN_CHARS = 2;
const DEBOUNCE_MS = 400;
/** The add-investment dialog's rule: a result is cached for the session. */
const SEARCH_STALE_MS = 5 * 60 * 1000;

/**
 * Yahoo ticker search for the wizards' investment field, on the add-investment dialog's rules. The
 * command needs no database, so it works before the profile exists.
 */
export function useInstrumentSearch(query: string): {
  results: StockSearchResult[];
  searching: boolean;
  failed: boolean;
  tooShort: boolean;
} {
  const trimmed = query.trim();
  const debounced = useDebouncedValue(trimmed, DEBOUNCE_MS);
  const tooShort = trimmed.length < MIN_CHARS;
  const { data, isFetching, isError } = useQuery<StockSearchResult[]>({
    queryKey: ['stock-ticker-search', debounced],
    queryFn: () => priceApi.searchStockTickers(debounced),
    enabled: !tooShort && debounced === trimmed,
    staleTime: SEARCH_STALE_MS,
  });
  return {
    // While the typed text is still debouncing, the data belongs to the previous text
    results: tooShort || debounced !== trimmed ? [] : (data ?? []),
    searching: !tooShort && (isFetching || debounced !== trimmed),
    failed: !tooShort && isError,
    tooShort,
  };
}
