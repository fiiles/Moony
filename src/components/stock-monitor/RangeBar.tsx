import { cn } from '@/lib/utils';

interface RangeBarProps {
  low: number;
  high: number;
  current: number;
  /** The watch's buy and sell target, each a tick in neutral ink (spec 2026-12-18 §5). */
  targets?: readonly number[];
  className?: string;
  /** Accessible description, e.g. "52T rozpětí 86,62 – 184,48, cena 182,40". */
  label?: string;
}

/**
 * 52-week range bar (design system, `.range`): a 2 px track, the current price
 * as a dark dot with a paper halo, each target as a neutral tick.
 */
export function RangeBar({ low, high, current, targets = [], className, label }: RangeBarProps) {
  const span = high - low;
  const pos = (v: number) => (span > 0 ? Math.max(0, Math.min(100, ((v - low) / span) * 100)) : 50);
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      className={cn('relative inline-block h-3 w-[92px] shrink-0 align-middle', className)}
    >
      <i className="absolute inset-x-0 top-[5px] h-0.5 rounded-px bg-well-3" />
      {targets
        .filter((target) => isFinite(target))
        .map((target, i) => (
          <i
            key={i}
            className="absolute top-px h-[10px] w-0.5 -translate-x-1/2 rounded-px bg-ink-3"
            style={{ left: `${pos(target)}%` }}
          />
        ))}
      <i
        className="absolute top-0.5 size-2 -translate-x-1/2 rounded-full bg-chart-line shadow-[0_0_0_2px_var(--paper)]"
        style={{ left: `${pos(current)}%` }}
      />
    </span>
  );
}

/**
 * The bar between its two bounds, as the table and the stat show it. By default it is as wide as
 * its content (the 92 px bar plus both labels, which a table cell can hold). `fluid` fills the
 * container instead: the labels keep their width and the bar takes what is left, so the row can
 * never be wider than a narrow card.
 */
export function RangeWithLabels({
  lowLabel,
  highLabel,
  fluid = false,
  className,
  ...bar
}: RangeBarProps & { lowLabel: string; highLabel: string; fluid?: boolean }) {
  const labelClass = fluid ? 'shrink-0' : undefined;
  return (
    <span
      className={cn(
        'items-center gap-2 text-[10px] font-600 text-ink-4 num',
        fluid ? 'flex w-full' : 'inline-flex',
        className
      )}
    >
      <span className={labelClass}>{lowLabel}</span>
      <RangeBar {...bar} className={fluid ? 'w-auto min-w-0 flex-1 shrink' : undefined} />
      <span className={labelClass}>{highLabel}</span>
    </span>
  );
}
