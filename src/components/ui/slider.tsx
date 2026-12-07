import * as React from 'react';
import * as SliderPrimitive from '@radix-ui/react-slider';

import { cn } from '@/lib/utils';

type SliderProps = React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> & {
  /** Accessible name of the thumb ("Akcie · Vklad měsíčně"). */
  thumbLabel: string;
  /** The value as read aloud ("5 000 Kč", "7,5 %"). */
  valueText: string;
  thumbId?: string;
  /** A pointer went down on the slider. */
  onInteractionStart?: () => void;
  /** The interaction ended: pointer up or cancel, or the thumb lost focus. After Radix's own commit. */
  onInteractionEnd?: (kind: 'pointer' | 'blur') => void;
};

/**
 * Slider (design system §6): a 4 px `well-3` track with the `dark` range and a 16 px paper thumb
 * with a `line-strong` hairline, inside a 24 px touch target; keyboard focus draws the focus
 * border and ring. Radix gives the keyboard: arrows one step, Page Up/Down and Shift+arrows ten
 * steps, Home/End the ends.
 */
const Slider = React.forwardRef<React.ComponentRef<typeof SliderPrimitive.Root>, SliderProps>(
  (
    { className, thumbLabel, valueText, thumbId, onInteractionStart, onInteractionEnd, ...props },
    ref
  ) => {
    // A microtask, so Radix's pointer-up commit (which runs after this handler) is seen first
    const ended = (kind: 'pointer' | 'blur') => () => {
      if (onInteractionEnd) queueMicrotask(() => onInteractionEnd(kind));
    };
    return (
      <SliderPrimitive.Root
        ref={ref}
        className={cn(
          'relative flex h-6 w-full touch-none select-none items-center data-[disabled]:opacity-45',
          className
        )}
        onPointerDown={onInteractionStart}
        onPointerUp={ended('pointer')}
        onPointerCancel={ended('pointer')}
        onBlur={ended('blur')}
        {...props}
      >
        <SliderPrimitive.Track className="relative h-1 w-full grow overflow-hidden rounded-full bg-well-3">
          <SliderPrimitive.Range className="absolute h-full bg-dark" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          id={thumbId}
          aria-label={thumbLabel}
          aria-valuetext={valueText}
          className="relative block size-4 cursor-grab rounded-full border border-line-strong bg-paper shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-[box-shadow,border-color] duration-fast after:absolute after:-inset-1 after:content-[''] focus-visible:border-focus focus-visible:shadow-focus focus-visible:outline-none active:cursor-grabbing motion-reduce:transition-none data-[disabled]:cursor-not-allowed"
        />
      </SliderPrimitive.Root>
    );
  }
);
Slider.displayName = SliderPrimitive.Root.displayName;

export { Slider };
