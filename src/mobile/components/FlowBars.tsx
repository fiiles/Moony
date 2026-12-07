import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { clamp01 } from '@/mobile/lib/clamp01';

interface FlowBarsProps {
  /** 0–1, scaled to the larger of the two (`AccountGraphic` `flow`). */
  incomeShare: number;
  expenseShare: number;
  /** The amounts as written ("12 400 Kč"). */
  incomeText: string;
  expenseText: string;
  /** Text alternative of both bars ("Tento měsíc: příjmy …, výdaje …"), worded by the caller. */
  label: string;
}

/**
 * This month's money in and out of a current account as two bars (spec H1). One grid holds both
 * rows (a subgrid each), so the tracks have the same width and the lengths are comparable.
 */
export function FlowBars({
  incomeShare,
  expenseShare,
  incomeText,
  expenseText,
  label,
}: FlowBarsProps) {
  const rows = [
    { Icon: ArrowDownRight, share: incomeShare, text: incomeText, fill: 'bg-s1' },
    { Icon: ArrowUpRight, share: expenseShare, text: expenseText, fill: 'bg-s3' },
  ];
  return (
    <span
      role="img"
      aria-label={label}
      className="grid min-w-0 flex-1 grid-cols-[14px_minmax(0,1fr)_auto] gap-x-2 gap-y-1.5"
    >
      {rows.map(({ Icon, share, text, fill }, i) => (
        <span
          key={i}
          className="col-span-3 grid items-center gap-x-2 text-ink-4 [grid-template-columns:subgrid]"
        >
          <Icon aria-hidden className="size-3.5" strokeWidth={1.75} />
          <span className="block h-1.5 overflow-hidden rounded-[3px] bg-well-2">
            <span
              className={`block h-full rounded-[3px] ${fill}`}
              style={{ width: `${clamp01(share) * 100}%` }}
            />
          </span>
          <span className="whitespace-nowrap text-m-sub font-semibold text-ink num">{text}</span>
        </span>
      ))}
    </span>
  );
}
