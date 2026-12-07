import * as React from 'react';
import * as SliderPrimitive from '@radix-ui/react-slider';

import { cn } from '@/lib/utils';
import { pointerMoved } from '@/utils/projection-controls';

type SliderProps = React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> & {
  /** Accessible name of the thumb ("Akcie · Vklad měsíčně"). */
  thumbLabel: string;
  /** The value as read aloud ("5 000 Kč", "7,5 %"). */
  valueText: string;
  thumbId?: string;
  /** A pointer went down on the slider. */
  onInteractionStart?: () => void;
  /** The interaction ended: pointer up or cancel, or the thumb lost focus. After Radix's own commit. */
  onInteractionEnd?: (kind: 'pointer' | 'blur', still?: boolean) => void;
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
    const ended = (kind: 'pointer' | 'blur', still?: boolean) => () => {
      if (onInteractionEnd) queueMicrotask(() => onInteractionEnd(kind, still));
    };
    // A pointer that went down on the thumb and never travelled 3 px is a click: Radix would
    // snap the value to its grid on the first jitter and save it, so its pointer-up (which
    // commits) is skipped (preventDefault) and the page drops the change
    const down = React.useRef<{ x: number; y: number; thumb: boolean; moved: boolean } | null>(
      null
    );
    const stillOf = (d: typeof down.current) => !!d && d.thumb && !d.moved;
    // A press cut off by the window losing focus ends like a cancelled one
    const windowBlur = React.useRef<(() => void) | null>(null);
    const clearWindowBlur = () => {
      if (windowBlur.current) window.removeEventListener('blur', windowBlur.current);
      windowBlur.current = null;
    };
    React.useEffect(() => clearWindowBlur, []);
    return (
      <SliderPrimitive.Root
        ref={ref}
        className={cn(
          'relative flex h-6 w-full touch-none select-none items-center data-[disabled]:opacity-45',
          className
        )}
        onPointerDown={(event) => {
          down.current = {
            x: event.clientX,
            y: event.clientY,
            thumb: (event.target as HTMLElement).getAttribute('role') === 'slider',
            moved: false,
          };
          clearWindowBlur();
          windowBlur.current = () => {
            const d = down.current;
            down.current = null;
            clearWindowBlur();
            if (d) ended('pointer', stillOf(d))();
          };
          window.addEventListener('blur', windowBlur.current);
          onInteractionStart?.();
        }}
        onPointerMove={(event) => {
          const d = down.current;
          if (d && !d.moved) d.moved = pointerMoved(event.clientX - d.x, event.clientY - d.y);
        }}
        onPointerUp={(event) => {
          const d = down.current;
          down.current = null;
          clearWindowBlur();
          const still = stillOf(d);
          if (still) event.preventDefault();
          ended('pointer', still)();
        }}
        onPointerCancel={() => {
          const d = down.current;
          down.current = null;
          clearWindowBlur();
          ended('pointer', stillOf(d))();
        }}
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
