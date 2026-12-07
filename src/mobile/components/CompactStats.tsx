import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { useFitText } from '@/mobile/hooks/use-fit-text';
import type { StatItem } from './StatRow';

/** A fixed 12 px floor, like `StatRow`: a floor that grew with the text size would cut a figure. */
const FLOOR = '12px';

/**
 * The stats of a class in one compact line (spec H2, prototype `.x-mini`): one card, three cells
 * on `minmax(0, 1fr)` tracks, label above value, no note line. Every value shrinks (one size for
 * the line, floor 12 px) to hold its cell rather than widen it or end in an ellipsis; the label is
 * the only thing that may be cut.
 */
export function CompactStats({ stats }: { stats: Omit<StatItem, 'note'>[] }) {
  const { t } = useTranslation('common');
  const ref = useRef<HTMLDivElement>(null);
  const fit = useFitText(ref, stats.map((stat) => (stat.loading ? '' : stat.value)).join('\n'));

  return (
    <div
      ref={ref}
      className="mb-3 grid grid-cols-3 rounded-r3 border border-line bg-[linear-gradient(180deg,var(--paper),var(--paper-2))] py-2.5 shadow-e1"
    >
      {stats.map((stat, index) => (
        <div
          key={stat.label}
          className={cn('min-w-0 px-3', index > 0 && 'border-l border-line-soft')}
        >
          <span className="block truncate text-m-caption text-ink-3">{stat.label}</span>
          {stat.loading ? (
            <span aria-busy="true" className="flex h-[1.25em] items-center text-m-row">
              <span aria-hidden className="skeleton block h-[0.8em] w-4/5" />
              <span className="sr-only">{t('status.loading')}</span>
            </span>
          ) : (
            <span
              data-fit-text
              className={cn(
                'block overflow-hidden whitespace-nowrap text-m-row num',
                stat.tone === 'gain' ? 'text-gain' : stat.tone === 'loss' ? 'text-loss' : 'text-ink'
              )}
              style={{
                fontSize: fit === null ? undefined : `clamp(${FLOOR}, ${fit}px, var(--m-fs-row))`,
              }}
            >
              <span>{stat.value}</span>
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
