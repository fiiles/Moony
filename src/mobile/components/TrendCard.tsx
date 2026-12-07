import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LinePoint } from '@/components/charts/MoonyLineChart';
import type { ChartPeriod } from '@/utils/period';
import { useFormat } from '@/lib/use-format';
import { ScrubChart } from './ScrubChart';
import { Segment } from './Segment';

interface TrendCardProps<P extends ChartPeriod> {
  /** Accessible name of the card and of its chart ("Vývoj hotovosti"). */
  label: string;
  period: P;
  periods: readonly P[];
  onPeriodChange: (period: P) => void;
  points: LinePoint[];
  /** The line starts at zero ("Vše"). */
  zeroBaseline?: boolean;
  formatValue: (value: number) => string;
}

/**
 * A value line on a card with its period control (`.m-trend`, Finance's "Vývoj hotovosti"): a
 * finger on the chart names the day and its value above it, which keeps its height while empty so
 * the chart never jumps. A new period clears the scrub.
 */
export function TrendCard<P extends ChartPeriod>({
  label,
  period,
  periods,
  onPeriodChange,
  points,
  zeroBaseline,
  formatValue,
}: TrendCardProps<P>) {
  const { t } = useTranslation('common');
  const fmt = useFormat();
  const [scrub, setScrub] = useState<LinePoint | null>(null);
  return (
    <section
      aria-label={label}
      className="mb-3.5 rounded-r4 border border-line bg-paper px-4 pb-2 pt-3 shadow-e1"
    >
      <Segment
        value={period}
        options={periods.map((p) => ({ value: p, label: t(`periodsLong.${p}`) }))}
        onChange={(next) => {
          setScrub(null);
          onPeriodChange(next);
        }}
        label={t('periods.label')}
        className="mb-2"
      />
      {/* Always real text (a no-break space while idle), so its height never changes with the text size */}
      <div aria-hidden className="flex min-h-5 gap-1 whitespace-nowrap text-m-sub text-ink-3 num">
        {scrub ? (
          <>
            <span className="min-w-0 truncate">{fmt.day(scrub.t)} ·</span>
            <span className="flex-none">{formatValue(scrub.value)}</span>
          </>
        ) : (
          '\u00a0'
        )}
      </div>
      <ScrubChart
        key={period}
        height={120}
        points={points}
        zeroBaseline={zeroBaseline}
        onScrub={setScrub}
        label={label}
      />
    </section>
  );
}
