import type { LinePoint } from '@/components/charts/MoonyLineChart';
import { sparkPaths } from '@/mobile/lib/sparkline';

/** The card's value line in a 100 × 32 box, stretched to the card's width. */
const WIDTH = 100;
const HEIGHT = 32;

interface SparklineProps {
  /** `CardGraphic` `spark` / `AccountGraphic` `spark`: sorted by `t`; under two points nothing is drawn. */
  points: readonly LinePoint[];
  /** A balance that changes only at a record: each value holds until the next point. */
  step?: boolean;
  /** Its text alternative; without one the line is decorative (the card's number and caption say it). */
  label?: string;
}

/** The sparkline of a card (spec H1): the value line with the even `chart-fill` tint under it. */
export function Sparkline({ points, step = false, label }: SparklineProps) {
  const paths = sparkPaths(points, WIDTH, HEIGHT, step);
  if (!paths) return null;
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className="block h-8 w-full"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d={paths.area} className="fill-chart-fill" />
      <path
        d={paths.line}
        className="fill-none stroke-chart-line"
        strokeWidth={1.75}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
