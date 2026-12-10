import { cn } from '@/lib/utils';
import { SEGMENT_CLASS, type StorageSegment } from '@/utils/storage-overview';

/**
 * The storage bar: one segment per part in its series colour, 2 px apart, on the `well-3` track.
 * An image with a label for assistive technology: the rows beside it say every number (design
 * system §2: a series always has a legend with values).
 */
export function StorageMeter({
  segments,
  label,
  className,
}: {
  segments: readonly StorageSegment[];
  label: string;
  className?: string;
}) {
  return (
    <div
      role="img"
      aria-label={label}
      className={cn('flex h-2.5 gap-0.5 overflow-hidden rounded-[5px] bg-well-3', className)}
    >
      {segments.map((segment) => (
        <i
          key={segment.key}
          className={cn('block h-full min-w-[3px] flex-none', SEGMENT_CLASS[segment.key])}
          style={{ width: `${(segment.share * 100).toFixed(2)}%` }}
        />
      ))}
    </div>
  );
}
