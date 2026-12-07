import { clamp01 } from '@/mobile/lib/clamp01';

/**
 * The bonds card's axis (spec H1): a line from today to the last maturity with one dot per maturity.
 * `dots` are fractions, 0 = today, 1 = the last maturity (`maturityDots`). With a `label` it is an
 * image with that text alternative; without one it is decorative (the card's caption says it).
 */
export function MaturityAxis({ dots, label }: { dots: readonly number[]; label?: string }) {
  return (
    <span
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className="relative block h-3.5 min-w-0 flex-1 before:absolute before:inset-x-0 before:top-1.5 before:border-t-2 before:border-line-strong before:content-['']"
    >
      {dots.map((dot, i) => (
        <i
          key={i}
          className="absolute top-0.5 -ml-[5px] size-2.5 rounded-full bg-chart-line shadow-[0_0_0_2px_var(--paper)]"
          style={{ left: `calc(5px + ${clamp01(dot)} * (100% - 10px))` }}
        />
      ))}
    </span>
  );
}
