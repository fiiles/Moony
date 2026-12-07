import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { cn } from '@/lib/utils';
import { useSwipeActions } from '@/mobile/hooks/use-swipe-actions';
import { backState } from '@/mobile/lib/back-label';
import { RowMenu } from './RowMenu';
import type { EntityRowMenu } from './EntityRow';

/** The stack of cards of a section (`.x-acards`): the cards of Majetek and Finance. */
export function EntityCards({ children }: { children: ReactNode }) {
  return <div className="mb-3.5 grid grid-cols-1 gap-2.5">{children}</div>;
}

/**
 * The class icon chip of a card (`.x-acard__ic`): a 34 pt rounded square tinted with the class's
 * colour, an 18 pt icon in it. `color` is always a `var(--…)` token string (`CLASS_COLOR`), never a
 * colour literal: the tint and the icon are mixed from it for both light and dark mode.
 */
export function ClassChip({ color, children }: { color: `var(--${string})`; children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="grid size-[34px] flex-none place-items-center rounded-[10px] [&_svg]:size-[18px]"
      style={{
        background: `color-mix(in oklab, ${color} 22%, var(--paper))`,
        color: `color-mix(in oklab, ${color} 62%, var(--ink))`,
      }}
    >
      {children}
    </span>
  );
}

interface EntityCardProps {
  /** The card's id: the anchor a notification or a flash scrolls to. */
  id?: string;
  /** Leading `ClassChip` (or a `RowChip`). */
  chip?: ReactNode;
  /** The name; it ends with an ellipsis when the width is short, the number never does. */
  title: ReactNode;
  sub?: ReactNode;
  /** The one number of the card (tabular, never cut). */
  value?: ReactNode;
  valueSub?: ReactNode;
  /** The one graphic: a `Sparkline`, `ShareBar`, `MaturityAxis` or `FlowBars`. */
  graphic?: ReactNode;
  /** At most one short caption, beside the graphic (or alone). */
  caption?: ReactNode;
  /** The caption is words that may wrap (the names of other assets) and takes the whole line. */
  captionOnly?: boolean;
  /** The whole card is the tap target: a link … */
  href?: string;
  /** With `href` to a screen of another tab: the label of the screen the card is on (`backState`). */
  from?: string;
  /** … or an action. Without either the card is not interactive. */
  onClick?: () => void;
  /** The card's menu: a long press opens it, its hidden `···` trigger is the way in for a screen reader. */
  menu?: EntityRowMenu;
  /** The card has just been reached (a flash): the focus border and ring. */
  flash?: boolean;
}

/**
 * The entity card of the phone (spec H1, README §13, `.x-acard`): a name, one number, one graphic
 * and at most one caption, the detail one tap further. A link, a button or a plain box; with a
 * `menu` the long press opens it, as on `EntityRow`. The card has one accessible name: its text in
 * reading order — the name, its sub, the number, the graphic's text alternative, the caption.
 */
export function EntityCard({
  id,
  chip,
  title,
  sub,
  value,
  valueSub,
  graphic,
  caption,
  captionOnly = false,
  href,
  from,
  onClick,
  menu,
  flash = false,
}: EntityCardProps) {
  const [ownMenuOpen, setOwnMenuOpen] = useState(false);
  const menuOpen = menu?.open ?? ownMenuOpen;
  const setMenuOpen = menu?.onOpenChange ?? setOwnMenuOpen;
  const swipe = useSwipeActions({ onLongPress: menu ? () => setMenuOpen(true) : undefined });
  const gestureProps = menu ? swipe.bind : {};
  const hasValue = value !== undefined && value !== null;
  const hasValueSub = valueSub !== undefined && valueSub !== null;
  const hasCaption = caption !== undefined && caption !== null;

  const className = cn(
    'relative block w-full min-w-0 min-h-11 rounded-r4 border border-line bg-[linear-gradient(180deg,var(--paper),var(--paper-2))] px-4 py-3 text-left text-inherit shadow-e1 transition-[box-shadow,border-color] duration-base ease-moony [-webkit-touch-callout:none]',
    (href || onClick || menu) && 'select-none',
    (href || onClick) && 'active:bg-well',
    flash ? 'border-focus shadow-focus' : null
  );
  const style = menu ? { touchAction: 'pan-y' as const } : undefined;

  const content = (
    <>
      <span className="flex min-h-6 items-center gap-3">
        {chip}
        <span className="block min-w-0 flex-1">
          <span className="block truncate text-m-row text-ink">{title}</span>
          {sub && <span className="mt-px block truncate text-m-sub text-ink-4">{sub}</span>}
        </span>
        {(hasValue || hasValueSub) && (
          <span className="ml-auto flex max-w-full flex-none flex-col items-end text-right">
            {hasValue && (
              <span className="whitespace-nowrap text-m-stat text-ink num">{value}</span>
            )}
            {hasValueSub && (
              <span className="whitespace-nowrap text-m-caption text-ink-4 num">{valueSub}</span>
            )}
          </span>
        )}
      </span>
      {(graphic || hasCaption) && (
        <span className="mt-2.5 flex min-h-8 items-center gap-3">
          {graphic && <span className="flex min-w-0 flex-1 items-center">{graphic}</span>}
          {hasCaption && (
            <span
              className={cn(
                'text-m-sub font-medium text-ink-3 num',
                captionOnly
                  ? 'min-w-0 flex-1 whitespace-normal break-words'
                  : 'min-w-0 max-w-full truncate'
              )}
            >
              {caption}
            </span>
          )}
        </span>
      )}
    </>
  );

  const card = href ? (
    <Link
      href={href}
      state={backState(from)}
      id={id}
      className={className}
      style={style}
      {...gestureProps}
    >
      {content}
    </Link>
  ) : onClick ? (
    <button
      type="button"
      onClick={onClick}
      id={id}
      className={className}
      style={style}
      {...gestureProps}
    >
      {content}
    </button>
  ) : (
    <div id={id} className={className} style={style} {...gestureProps}>
      {content}
    </div>
  );

  if (!menu) return card;
  return (
    <div className="relative min-w-0">
      {card}
      <RowMenu open={menuOpen} onOpenChange={setMenuOpen} label={menu.label}>
        {menu.children}
      </RowMenu>
    </div>
  );
}
