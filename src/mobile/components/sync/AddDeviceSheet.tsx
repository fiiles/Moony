import { useTranslation } from 'react-i18next';
import { Monitor, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EntityRows } from '@/mobile/components/EntityRow';
import { SettingsRow } from '@/mobile/components/SettingsRow';
import { Sheet } from '@/mobile/components/Sheet';

/** How this phone adds a device: it shows a code (to a phone) or scans the one a computer shows. */
export type AddDeviceMethod = 'show' | 'scan';

interface AddDeviceSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (method: AddDeviceMethod) => void;
}

/** The two ways, by what is added: a new phone only scans, a new computer only shows. */
export function AddDeviceRows({ onPick }: Pick<AddDeviceSheetProps, 'onPick'>) {
  const { t } = useTranslation('deviceSync');
  return (
    <EntityRows>
      <SettingsRow
        icon={Smartphone}
        title={t('phone.addChoice.phone.title')}
        sub={t('phone.addChoice.phone.lead')}
        onClick={() => onPick('show')}
      />
      <SettingsRow
        icon={Monitor}
        title={t('phone.addChoice.computer.title')}
        sub={t('phone.addChoice.computer.lead')}
        onClick={() => onPick('scan')}
      />
    </EntityRows>
  );
}

/**
 * "Add a device" on a phone with sync on: which device is added decides who shows the code, so the
 * two never both wait for one (ADR 0044). Picking closes the sheet and hands the way to the page.
 */
export function AddDeviceSheet({ open, onOpenChange, onPick }: AddDeviceSheetProps) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('pairing.addTitle')}
      footer={
        <Button
          variant="ghost"
          className="h-auto min-h-12 flex-1 whitespace-normal rounded-[10px] py-2 text-center text-m-row"
          onClick={() => onOpenChange(false)}
        >
          {tc('buttons.cancel')}
        </Button>
      }
    >
      <AddDeviceRows
        onPick={(method) => {
          onOpenChange(false);
          onPick(method);
        }}
      />
    </Sheet>
  );
}
