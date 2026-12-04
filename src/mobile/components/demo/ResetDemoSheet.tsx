import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { InlineAlert } from '@/mobile/components/InlineAlert';
import { Sheet } from '@/mobile/components/Sheet';

/**
 * "Obnovit původní data" on the phone (ADR 0037): the demo's only confirmation, because it is the
 * only thing there that throws work away. The provider toasts success and failure itself.
 */
export function ResetDemoSheet({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful reset, e.g. to close a sheet this one was opened from. */
  onDone?: () => void;
}) {
  const { t } = useTranslation('common');
  const { resetDemoMutation } = useAuth();
  const pending = resetDemoMutation.isPending;
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('demo.reset.title')}
      description={t('demo.reset.lead')}
      locked={pending}
      footer={
        <>
          <Button
            variant="ghost"
            disabled={pending}
            className="h-auto min-h-12 whitespace-normal rounded-[10px] px-[18px] py-2 text-center text-m-row"
            onClick={() => onOpenChange(false)}
          >
            {t('buttons.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={pending}
            loading={pending}
            className="h-auto min-h-12 flex-1 whitespace-normal rounded-[10px] py-2 text-center text-m-row"
            onClick={() =>
              resetDemoMutation.mutate(undefined, {
                onSettled: () => onOpenChange(false),
                onSuccess: () => onDone?.(),
              })
            }
          >
            {t('demo.reset.confirm')}
          </Button>
        </>
      }
    >
      <InlineAlert icon={RotateCcw} title={t('demo.reset.noticeTitle')}>
        {t('demo.reset.noticeText')}
      </InlineAlert>
    </Sheet>
  );
}
