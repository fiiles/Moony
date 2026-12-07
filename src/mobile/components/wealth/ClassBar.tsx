import { useTranslation } from 'react-i18next';
import type { ClassSegment } from '@/mobile/lib/wealth-cards';
import type { WealthClass } from '@/mobile/lib/wealth-rows';

interface ClassBarProps {
  segments: ClassSegment[];
  formatPercent: (ratio: number) => string;
  /** Amounts for the accessible name (the legend shows the shares). */
  formatValue: (value: number) => string;
  /** A tap on a segment or a legend entry: the card of the class is brought into view. */
  onSegment: (key: WealthClass) => void;
}

/**
 * The thin 100 % bar of Majetek's header and its legend (README §13, `.m-abar` and `.m-legend`; spec
 * H1): one segment per class in the class's own colour (`CLASS_COLOR`, nothing folded), a 1 px gap
 * between them, and under it a wrapping legend of swatch, name and share — the share is always
 * written, never colour alone. The legend entries are the buttons (a tap scrolls to the card of
 * the class and flashes it; their hit area reaches 44 pt); the bar itself is for the pointer only
 * and hidden from a screen reader, which has the legend. It counts the hero's total, so it takes
 * every class and not only the cards the menu preference leaves in. Nothing without a segment.
 */
export function ClassBar({ segments, formatPercent, formatValue, onSegment }: ClassBarProps) {
  const { t } = useTranslation('mobile');
  if (segments.length === 0) return null;
  return (
    <div>
      <div aria-hidden className="mt-3 flex h-2 gap-px">
        {segments.map((s) => (
          <span
            key={s.key}
            className="block h-full min-w-[3px] first:rounded-l-full last:rounded-r-full"
            style={{ flexBasis: `${s.percent}%`, background: s.color }}
            onClick={() => onSegment(s.key)}
          />
        ))}
      </div>
      <ul className="m-0 mt-2.5 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-m-sub text-ink-2">
        {segments.map((s) => (
          <li key={s.key}>
            <button
              type="button"
              className="relative inline-flex min-h-7 min-w-0 items-center gap-1.5 after:absolute after:-inset-y-2 after:inset-x-0 after:content-['']"
              aria-label={t('mobile:labelValue', {
                label: s.label,
                value: `${formatPercent(s.percent / 100)} (${formatValue(s.value)})`,
              })}
              onClick={() => onSegment(s.key)}
            >
              <i
                aria-hidden
                className="block size-2.5 flex-none rounded-[3px]"
                style={{ background: s.color }}
              />
              <b className="min-w-0 truncate font-semibold text-ink">{s.label}</b>
              <span className="flex-none num">{formatPercent(s.percent / 100)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
