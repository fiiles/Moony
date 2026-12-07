import { useTranslation } from 'react-i18next';
import { ChartColumn, ChartLine, TrendingUp, type LucideIcon } from 'lucide-react';
import { DEMO_OUTLINE } from '@/components/common/DemoMark';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import { EntityRow, EntityRows, RowChip } from '@/mobile/components/EntityRow';
import { demoQuestions, type DemoQuestionKey } from '@/mobile/lib/demo-questions';

const QUESTION_ICON: Record<DemoQuestionKey, LucideIcon> = {
  cashflow: ChartColumn,
  stocks: TrendingUp,
  projection: ChartLine,
};

/**
 * The sample notice at the top of Přehled in the demo: not dismissable (spec 2026-12-04 §2). It asks
 * the questions the sample can answer as rows (`demoQuestions`), each opening the screen that does;
 * the way to an own profile is a quiet link under them. The pill's sheet still holds every action.
 */
export function DemoCard() {
  const { t: tc } = useTranslation('common');
  const { t: td } = useTranslation('dashboard');
  const { t: tm } = useTranslation('mobile');
  const { user, closeDemoMutation } = useAuth();
  const questions = demoQuestions(user?.menuPreferences);
  return (
    <section
      data-testid="mobile-demo-card"
      className={cn('mb-3.5 rounded-[15px] px-4 pb-1.5 pt-3.5', DEMO_OUTLINE)}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            'rounded-[6px] px-[7px] py-0.5 text-m-sub font-600 text-ink-2',
            DEMO_OUTLINE
          )}
        >
          {tc('demo.badge')}
        </span>
        <h2 className="m-0 text-m-row font-600 text-ink">{tc('demo.popoverTitle')}</h2>
      </div>
      <p className="m-0 mb-2.5 mt-1.5 text-m-sub text-ink-3">{tm('demo.cardLead')}</p>
      {questions.length > 0 && (
        <EntityRows className="mb-1">
          {questions.map((q) => {
            const Icon = QUESTION_ICON[q.key];
            return (
              <EntityRow
                key={q.key}
                chip={
                  <RowChip square>
                    <Icon strokeWidth={1.75} />
                  </RowChip>
                }
                title={td(`demoWelcome.links.${q.key}`)}
                sub={tm(`demo.questions.${q.key}`)}
                href={q.href}
                from={tm('tabs.overview')}
                wrap
                chevron
              />
            );
          })}
        </EntityRows>
      )}
      <button
        type="button"
        disabled={closeDemoMutation.isPending}
        className="inline-flex min-h-11 items-center px-0.5 text-m-sub font-semibold text-ink-2 underline decoration-line-hover underline-offset-[3px] [-webkit-touch-callout:none] active:text-ink disabled:pointer-events-none disabled:opacity-45"
        onClick={() => closeDemoMutation.mutate('ownProfile')}
        data-testid="mobile-demo-create-profile"
      >
        {tc('demo.createProfile')}
      </button>
    </section>
  );
}
