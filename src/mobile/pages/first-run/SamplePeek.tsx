import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormat } from '@/lib/use-format';
import { SAMPLE_PEEK, peekChange } from '@/mobile/lib/sample-peek';
import { sparkPaths } from '@/mobile/lib/sparkline';

const tile = 'min-w-0 rounded-[7px] bg-well px-1.5 py-1 text-m-note text-ink-4';

/**
 * A small picture of the sample Overview for the phone's first-run choice: net worth with its
 * change, a line chart and three figures. The figures are illustrative (see `SAMPLE_PEEK`: the
 * sample itself is generated only when opened). It is drawn from design-system parts, follows the
 * theme and language, and is `aria-hidden`: the choice's caption carries the meaning.
 */
export function SamplePeek() {
  const { t: td } = useTranslation('dashboard');
  const { t: tm } = useTranslation('mobile');
  const fmt = useFormat();
  const paths = useMemo(
    () =>
      sparkPaths(
        SAMPLE_PEEK.series.map((value, t) => ({ t, value })),
        300,
        40
      ),
    []
  );

  return (
    <div aria-hidden className="mb-3 rounded-r3 border border-line bg-paper px-3 py-2.5 shadow-e1">
      <div className="text-m-note font-semibold text-ink-4">{td('hero.label')}</div>
      <div className="flex items-center gap-1.5 text-m-title text-ink num">
        {fmt.money(SAMPLE_PEEK.netWorth, SAMPLE_PEEK.currency, { decimals: 0 })}
        <span className="inline-flex min-h-4 items-center gap-1 whitespace-nowrap rounded-r1 bg-gain-soft px-[5px] py-px text-m-note font-semibold text-gain num">
          ▲ {fmt.percent(peekChange(SAMPLE_PEEK.series), 0)}
        </span>
      </div>
      <svg viewBox="0 0 300 40" preserveAspectRatio="none" className="my-1 block h-10 w-full">
        {paths && (
          <>
            <path d={paths.area} className="fill-chart-fill" />
            <path
              d={paths.line}
              className="fill-none stroke-chart-line"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
      <div className="grid grid-cols-3 gap-1.5 [@media(max-height:700px)]:hidden">
        <span className={tile}>
          {tm('firstRun.choice.peek.assets')}
          <b className="block truncate font-semibold text-ink num">
            {fmt.money(SAMPLE_PEEK.assets, SAMPLE_PEEK.currency, { compact: true, decimals: 0 })}
          </b>
        </span>
        <span className={tile}>
          {tm('firstRun.choice.peek.stocks')}
          <b className="block truncate font-semibold text-ink num">
            {fmt.percent(SAMPLE_PEEK.stocksReturn, 1, { signed: true })}
          </b>
        </span>
        <span className={tile}>
          {tm('firstRun.choice.peek.cashflow')}
          <b className="block truncate font-semibold text-ink num">
            {fmt.money(SAMPLE_PEEK.cashflow, SAMPLE_PEEK.currency, { decimals: 0, signed: true })}
          </b>
        </span>
      </div>
    </div>
  );
}
