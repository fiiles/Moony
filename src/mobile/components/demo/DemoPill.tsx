import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { DEMO_OUTLINE } from '@/components/common/DemoMark';
import { cn } from '@/lib/utils';
import { DemoSheet } from './DemoSheet';

/** The demo's mark in the nav bar's leading slot (spec 2026-12-04, prototype variant A). */
export function DemoPill() {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        data-testid="mobile-demo-pill"
        className={cn(
          DEMO_OUTLINE,
          'relative mx-1 inline-flex h-[30px] items-center gap-[5px] whitespace-nowrap rounded-full px-[11px] text-m-sub font-600 text-ink-2 [-webkit-touch-callout:none] after:absolute after:inset-x-0 after:-inset-y-[7px] active:bg-well-2 [&_svg]:size-3.5 [&_svg]:text-ink-4'
        )}
      >
        <Sparkles strokeWidth={1.75} aria-hidden />
        {t('demo.badge')}
      </button>
      <DemoSheet open={open} onOpenChange={setOpen} />
    </>
  );
}
