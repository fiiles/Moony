import { useTranslation } from 'react-i18next';
import { recordCurrency } from '@shared/currencies';
import type { BankAccountWithInstitution } from '@shared/schema';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { NativeBalance } from '@/components/bank-accounts/NativeBalance';

interface ImportAccountPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: BankAccountWithInstitution[];
  onPick: (account: BankAccountWithInstitution) => void;
}

/**
 * "Which account is the statement from?" Opened by the checklist's "Importovat výpis" when there
 * are several accounts (spec 2026-12-06 B1); choosing one opens that account's import.
 */
export function ImportAccountPickerDialog({
  open,
  onOpenChange,
  accounts,
  onPick,
}: ImportAccountPickerDialogProps) {
  const { t } = useTranslation('bank_accounts');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t('importPicker.title')}</DialogTitle>
          <DialogDescription>{t('importPicker.description')}</DialogDescription>
        </DialogHeader>
        <ul className="m-0 grid list-none gap-1.5 p-0" data-testid="import-account-picker">
          {accounts.map((account) => (
            <li key={account.id}>
              <button
                type="button"
                onClick={() => onPick(account)}
                className="grid w-full grid-cols-[1fr_auto] items-center gap-3 rounded-r2 border border-line-soft bg-paper px-3 py-2.5 text-left transition-colors hover:bg-well focus-visible:outline-none focus-visible:shadow-focus"
              >
                <span className="min-w-0">
                  <b className="block truncate text-table font-650 text-ink">{account.name}</b>
                  {account.institution?.name && (
                    <small className="block truncate text-micro font-500 text-ink-4">
                      {account.institution.name}
                    </small>
                  )}
                </span>
                <span className="text-right text-table font-650 text-ink num">
                  <NativeBalance
                    amount={parseFloat(account.balance || '0')}
                    currency={recordCurrency(account.currency)}
                    secondaryClassName="text-micro font-500 text-ink-4"
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
