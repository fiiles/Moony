import { useTranslation } from 'react-i18next';
import type { ReplaceImpactView } from '@shared/schema';
import { useReplaceImpact } from '@/hooks/use-device-sync';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/mobile/components/Sheet';
import { SyncPasswordSheet } from '@/mobile/components/sync/SyncPasswordSheet';
import { ReplaceImpactBlock } from '@/mobile/components/sync/ReplaceImpactBlock';

interface ReplaceConfirmSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  /** Runs with the typed password, once the numbers the sheet shows are in. */
  onConfirm: (password: string) => Promise<unknown>;
}

/**
 * The repair's confirmation: what the replace puts at stake (read when the sheet opens, and again
 * each time it opens), then the device password. The confirm stays off until the numbers are in
 * and while they are being read again, so what the person sees is what is on this phone.
 */
export function ReplaceConfirmSheet({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: ReplaceConfirmSheetProps) {
  const impact = useReplaceImpact(open);
  // A read that is running is not shown: the numbers of an earlier opening could be out of date
  const shown = impact.isFetching ? undefined : impact.data;
  return (
    <SyncPasswordSheet
      needsServer
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      extra={
        <ReplaceImpactBlock
          flow="repair"
          impact={shown}
          error={impact.isError ? (impact.error as Error) : null}
        />
      }
      submitDisabled={!shown}
      confirmLabel={confirmLabel}
      destructive
      closeOnSuccess={false}
      onSubmit={async (password) => {
        // The confirm is off until the numbers are in; a missing one never closes the sheet
        if (!shown) throw new Error('The numbers to confirm are not loaded.');
        await onConfirm(password);
      }}
    />
  );
}

/**
 * The repair's one question (design of 2026-11-21 §2.6): these changes could not be sent and
 * would stay only in the backup. "Repair anyway" replaces under the consent to the numbers shown;
 * "Cancel" leaves everything as it is.
 */
export function RepairUnsentSheet({
  unsent,
  onConfirm,
  onClose,
}: {
  /** The numbers the repair came back with; `null` keeps the sheet closed. */
  unsent: ReplaceImpactView | null;
  onConfirm: (unsent: ReplaceImpactView) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  return (
    <Sheet
      open={unsent !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('repair.unsent.title')}
      description={unsent ? t('repair.unsent.body', { count: unsent.pendingChanges }) : undefined}
      footer={
        <>
          <Button
            variant="ghost"
            className="h-auto min-h-12 whitespace-normal py-2 text-center rounded-[10px] px-[18px] text-m-row"
            onClick={onClose}
          >
            {tc('buttons.cancel')}
          </Button>
          <Button
            variant="destructive"
            className="h-auto min-h-12 whitespace-normal py-2 text-center flex-1 rounded-[10px] text-m-row"
            onClick={() => {
              if (unsent) onConfirm(unsent);
            }}
          >
            {t('repair.unsent.confirm')}
          </Button>
        </>
      }
    >
      <div data-testid="repair-unsent">
        <ReplaceImpactBlock flow="repair" impact={unsent ?? undefined} error={null} />
      </div>
    </Sheet>
  );
}
