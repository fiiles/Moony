import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useAccessText } from '@/hooks/use-access-text';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { translateApiError } from '@/lib/translate-api-error';
import { VoucherField } from '@/components/settings/sync/VoucherField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { voucherProblem } from '@/utils/hosted-access';

/**
 * "Uplatnit poukaz" on the Moony cloud account this profile syncs with (design §1 C; desktop only,
 * opened only while vouchers are offered). The code lives in this component's state only and is
 * trimmed on submit; a refusal is said under the field and keeps what was typed; success says until
 * when access now runs and closes the dialog (the mutation refreshes the access row).
 */
export function RedeemVoucherDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { redeemVoucher } = useDeviceSyncMutations();
  const { day } = useAccessText();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The code leaves the mutation's state with the dialog
  const resetRedeem = redeemVoucher.reset;
  useEffect(() => resetRedeem, [resetRedeem]);
  const ready = code.trim() !== '' && voucherProblem(code) === null;

  const submit = async () => {
    setError(null);
    try {
      const access = await redeemVoucher.mutateAsync(code.trim());
      // Gone from the mutation's state before the dialog closes
      resetRedeem();
      const until = access.endsAt !== null ? day(access.endsAt) : '';
      toast(until ? t('voucher.successUntil', { date: until }) : t('voucher.successNoEnd'));
      onClose();
    } catch (failure) {
      setError(translateApiError(failure as Error, tc));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !redeemVoucher.isPending && onClose()}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t('voucher.title')}</DialogTitle>
          <DialogDescription>{t('voucher.description')}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && !redeemVoucher.isPending) void submit();
          }}
        >
          <VoucherField
            id="sync-redeem-voucher"
            errorId={error ? 'sync-redeem-voucher-error' : undefined}
            value={code}
            onChange={(value) => {
              setCode(value);
              setError(null);
            }}
          />
          {error && (
            <p
              id="sync-redeem-voucher-error"
              className="m-0 text-micro font-500 text-loss"
              role="alert"
            >
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={redeemVoucher.isPending}
            >
              {t('setup.cancel')}
            </Button>
            <Button type="submit" disabled={!ready} loading={redeemVoucher.isPending}>
              {t('voucher.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
