import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { DEMO_OUTLINE } from '@/components/common/DemoMark';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';

/** The sample notice at the top of Přehled in the demo: not dismissable (spec 2026-12-04 §2). */
export function DemoCard() {
  const { t } = useTranslation('common');
  const { closeDemoMutation } = useAuth();
  const pending = closeDemoMutation.isPending;
  return (
    <section
      data-testid="mobile-demo-card"
      className={cn('mb-3.5 rounded-[15px] px-4 py-3.5', DEMO_OUTLINE)}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            'rounded-[6px] px-[7px] py-0.5 text-m-sub font-600 text-ink-2',
            DEMO_OUTLINE
          )}
        >
          {t('demo.badge')}
        </span>
        <h2 className="m-0 text-m-row font-600 text-ink">{t('demo.popoverTitle')}</h2>
      </div>
      <p className="m-0 mt-2 text-m-sub text-ink-3">{t('demo.popoverText')}</p>
      <Button
        disabled={pending}
        loading={pending}
        className="mt-3 h-auto min-h-12 w-full whitespace-normal rounded-[10px] py-3 text-m-row"
        onClick={() => closeDemoMutation.mutate('ownProfile')}
      >
        {t('demo.createProfile')}
      </Button>
    </section>
  );
}
