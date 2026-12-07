import { useQueryClient } from '@tanstack/react-query';
import { ALL_REAL_ESTATE_VALUATIONS_KEY } from '@/hooks/use-real-estate';
import { useRefreshAfterStockTransaction } from '@/hooks/use-investment-mutations';
import { useLoanRefresh } from '@/hooks/use-loan-mutations';
import { invalidateAfterPriceRefresh } from '@/lib/price-refresh';
import { refreshMoneyFlows } from '@/lib/money-flow-refresh';
import {
  bankAccountsApi,
  investmentsApi,
  loansApi,
  portfolioApi,
  priceApi,
  realEstateApi,
} from '@/lib/tauri-api';
import type { FirstItemPayload } from '@/utils/first-item';

/**
 * Writes the wizard's first item through the create call its own dialog uses and leaves the caches
 * as that dialog's mutation would (docs/standards/typescript-frontend.md, rule 7). Only the create
 * can fail the item: the refresh after it is logged, the item already exists. The wizard's write is
 * not a `useMutation`, so the checklist keys the MutationCache would refresh are invalidated here.
 */
export function useFirstItemWriter() {
  const queryClient = useQueryClient();
  const refreshStocks = useRefreshAfterStockTransaction();
  const refreshLoans = useLoanRefresh();

  const quietly = async (refresh: () => Promise<unknown>) => {
    try {
      await refresh();
    } catch (error) {
      console.error('Refresh after the first item failed:', error);
    }
  };

  const tickChecklist = () => {
    void queryClient.invalidateQueries({ queryKey: ['milestones'] });
    void queryClient.invalidateQueries({ queryKey: ['onboarding-progress'] });
  };

  return async (payload: FirstItemPayload): Promise<void> => {
    switch (payload.kind) {
      case 'account':
        await bankAccountsApi.create(payload.data);
        tickChecklist();
        await quietly(() => refreshMoneyFlows(queryClient));
        return;
      case 'investment':
        await investmentsApi.create(payload.data, payload.initialTransaction);
        tickChecklist();
        await quietly(refreshStocks);
        // Prices and dividends for the new stock, in the background as in the dialog
        priceApi
          .refreshStockPrices()
          .then(() => invalidateAfterPriceRefresh(queryClient))
          .catch(console.error);
        priceApi
          .refreshDividends()
          .then(() => {
            void queryClient.invalidateQueries({ queryKey: ['investments'] });
            void queryClient.invalidateQueries({ queryKey: ['dividend-summary'] });
            void queryClient.invalidateQueries({ queryKey: ['stock-dividends'] });
          })
          .catch(console.error);
        return;
      case 'property': {
        const saved = await realEstateApi.create(payload.data);
        tickChecklist();
        await quietly(async () => {
          const keys: (readonly unknown[])[] = [
            ['real-estate'],
            ['real-estate-valuations', saved.id],
            ALL_REAL_ESTATE_VALUATIONS_KEY,
            ['portfolio-metrics'],
            ['cashflow-report'],
            ['available-insurances'],
          ];
          for (const queryKey of keys)
            void queryClient.invalidateQueries({ queryKey: [...queryKey] });
          await portfolioApi.recordSnapshot();
          await queryClient.invalidateQueries({ queryKey: ['portfolio-history'] });
        });
        return;
      }
      case 'loan': {
        const loan = await loansApi.create(payload.data);
        tickChecklist();
        await quietly(() => refreshLoans(loan.id));
        return;
      }
    }
  };
}
