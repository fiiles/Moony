import { useEffect, useState } from 'react';
import type { InsertBankAccount } from '@shared/schema';
import { BankAccountFormDialog } from '@/components/bank-accounts/BankAccountFormDialog';
import { AddRealEstateModal } from '@/components/real-estate/AddRealEstateModal';
import { LoanFormDialog } from '@/components/loans/LoanFormDialog';
import { AddInvestmentModal } from '@/components/stocks/AddInvestmentModal';
import { useAuth } from '@/hooks/use-auth';
import { useBankAccountMutations } from '@/hooks/use-bank-account-mutations';
import { useLoanMutations } from '@/hooks/use-loan-mutations';
import { clearFirstItemRetry, peekFirstItemRetry } from '@/lib/first-item-retry';
import { investmentRetryInitial } from '@/utils/first-item';
import { todayIsoUtc } from '@/utils/period';
import { tracksMoney } from '@/utils/getting-started';

/**
 * The wizard's first item whose write failed (spec D2): the Overview opens that item's own dialog
 * so the person can try again. The draft is taken on mount (the module forgets it), kept in this
 * component's state and gone when the dialog closes; nothing renders while there is none.
 */
export function FirstItemRetry() {
  const { user } = useAuth();
  const [draft, setDraft] = useState(peekFirstItemRetry);
  const { createAccount } = useBankAccountMutations();
  const { createMutation: createLoan } = useLoanMutations();

  useEffect(() => clearFirstItemRetry(), []);

  if (!draft) return null;
  const close = () => setDraft(null);

  switch (draft.kind) {
    case 'account':
      // The guard: with the accounts area off the wizard never offers an account item, and an
      // account dialog must never open then, so nothing renders
      if (!tracksMoney(user?.menuPreferences)) return null;
      return (
        <BankAccountFormDialog
          open
          onOpenChange={(o) => !o && close()}
          onSubmit={(data, zones) =>
            createAccount.mutate({ data: data as InsertBankAccount, zones }, { onSuccess: close })
          }
          isLoading={createAccount.isPending}
        />
      );
    case 'investment':
      return (
        <AddInvestmentModal
          open
          onOpenChange={(o) => !o && close()}
          initial={investmentRetryInitial(draft, todayIsoUtc())}
        />
      );
    case 'property':
      return <AddRealEstateModal open onOpenChange={(o) => !o && close()} />;
    case 'loan':
      return (
        <LoanFormDialog
          open
          onOpenChange={(o) => !o && close()}
          onSubmit={(data) => {
            if ('id' in data) return;
            createLoan.mutate(data, { onSuccess: close });
          }}
          isLoading={createLoan.isPending}
        />
      );
  }
}
