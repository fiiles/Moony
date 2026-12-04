import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sheet } from '@/mobile/components/Sheet';
import { DemoActionRows } from './DemoActionRows';
import { ResetDemoSheet } from './ResetDemoSheet';

/** What the demo is and what can be done with it (spec 2026-12-04 §3), opened from the pill. */
export function DemoSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation('common');
  const [resetOpen, setResetOpen] = useState(false);
  return (
    <>
      <Sheet
        open={open}
        onOpenChange={onOpenChange}
        title={t('demo.topBadge')}
        description={t('demo.popoverText')}
        dismiss="done"
      >
        <DemoActionRows
          onReset={() => setResetOpen(true)}
          onBeforeLeave={() => onOpenChange(false)}
        />
      </Sheet>
      <ResetDemoSheet
        open={resetOpen}
        onOpenChange={setResetOpen}
        onDone={() => onOpenChange(false)}
      />
    </>
  );
}
