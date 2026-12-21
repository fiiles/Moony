import { cn } from '@/lib/utils';

/** Disc and glow circle per size; the 72 px mark is the 36 px one doubled. */
const SIZES = {
  31: ['size-[31px]', 'left-2 top-1.5 size-3.5 shadow-[4px_1px_0_var(--dark)]'],
  36: ['size-9', 'left-[9px] top-[7px] size-4 shadow-[5px_1px_0_var(--dark)]'],
  72: ['size-[72px]', 'left-[18px] top-[14px] size-8 shadow-[10px_2px_0_var(--dark)]'],
} as const;

/**
 * The brand mark (design system §5, `.moon`): a dark disc with the glow
 * crescent. 31 px in the sidebar, 36 px on the lock screen, 72 px alone on the phone's cover
 * (`MobileApp`), where the native covers and the iOS launch screen draw the same mark.
 */
export function MoonMark({
  size = 31,
  className,
}: {
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const [disc, glow] = SIZES[size];
  return (
    <span
      aria-hidden
      className={cn(
        'relative block shrink-0 rounded-full bg-dark shadow-[inset_0_1px_rgba(255,255,255,0.2),0_2px_5px_rgba(33,30,24,0.15)]',
        disc,
        className
      )}
    >
      <span className={cn('absolute block rounded-full bg-canvas-glow', glow)} />
    </span>
  );
}
