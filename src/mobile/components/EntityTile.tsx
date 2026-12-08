import {
  Children,
  cloneElement,
  isValidElement,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Link } from 'wouter';
import { cn } from '@/lib/utils';
import { useSwipeActions } from '@/mobile/hooks/use-swipe-actions';
import { backState } from '@/mobile/lib/back-label';
import { tileColumns, tileSpansRow } from '@/mobile/lib/tile-columns';
import { RowMenu } from './RowMenu';
import type { EntityRowMenu } from './EntityRow';

/** The raw Dynamic Type factor `useTypeScale` publishes on `<html>` (1 where it is not known). */
function typeScale(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--m-type-scale');
  const value = parseFloat(raw);
  return Number.isFinite(value) ? value : 1;
}

/**
 * The grid of tiles of a section (owner's pick B, 8. 12.): two tiles a row while each stays wide
 * enough for its text (`tileColumns`), else one; the last of an odd count spans the row and lays
 * its figure beside its number. Its children are `EntityTile`s.
 */
export function EntityTiles({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState<1 | 2>(2);

  useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    const measure = () => setColumns(tileColumns(grid.clientWidth, typeScale()));
    measure();
    // The text size changes only while the app is away (`useTypeScale` reads it on return)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') measure();
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(grid);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const tiles = Children.toArray(children).filter(
    isValidElement
  ) as ReactElement<EntityTileProps>[];
  return (
    <div
      ref={ref}
      className={cn('mb-3.5 grid gap-2.5', columns === 2 ? 'grid-cols-2' : 'grid-cols-1')}
    >
      {tiles.map((tile, i) =>
        tileSpansRow(i, tiles.length, columns) ? cloneElement(tile, { wide: true }) : tile
      )}
    </div>
  );
}

/**
 * The class icon chip of a tile: a 34 pt rounded square tinted with the class's colour, an 18 pt
 * icon in it. `color` is always a `var(--…)` token string (`CLASS_COLOR`), never a colour literal:
 * the tint and the icon are mixed from it for both light and dark mode.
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

export interface EntityTileProps {
  /** The tile's id: the anchor a notification or a flash scrolls to. */
  id?: string;
  /** Leading `ClassChip` (or a `RowChip`). */
  chip?: ReactNode;
  /** The name; it wraps to two lines and ends with an ellipsis, the number never does. */
  title: ReactNode;
  /** One short line under the name (the bank, the insurer); cut when long. */
  sub?: ReactNode;
  /** The one number of the tile (tabular, never cut). */
  value?: ReactNode;
  /** A line under the number: the rate of a loan, "ročně". */
  valueSub?: ReactNode;
  /** What the key figure is ("Za 30 dní", "Příští kupon"); the figure may stand without it. */
  label?: ReactNode;
  /** The one key figure under the number: a change, a date and an amount, a share. */
  figure?: ReactNode;
  /** The whole tile is the tap target: a link … */
  href?: string;
  /** With `href` to a screen of another tab: the label of the screen the tile is on (`backState`). */
  from?: string;
  /** … or an action. Without either the tile is not interactive. */
  onClick?: () => void;
  /** The tile's menu: a long press opens it, its hidden `···` trigger is the way in for a screen reader. */
  menu?: EntityRowMenu;
  /** The tile has just been reached (a flash): the focus border and ring. */
  flash?: boolean;
  /** Set by `EntityTiles`: the tile spans the row, its figure beside its number. */
  wide?: boolean;
}

const has = (node: ReactNode) => node !== undefined && node !== null && node !== false;

/**
 * The entity tile of Majetek and Finance (owner's pick B, 8. 12., prototype
 * `docs/prototypes/2026-12-08-instrument-cards.html`): a name, one number and one labelled key
 * figure — no graphic, so nothing is left to decode. A link, a button or a plain box; with a
 * `menu` the long press opens it, as on `EntityRow`. Its accessible name is its text in reading
 * order: the name, its sub, the number, the label and the figure.
 */
export function EntityTile({
  id,
  chip,
  title,
  sub,
  value,
  valueSub,
  label,
  figure,
  href,
  from,
  onClick,
  menu,
  flash = false,
  wide = false,
}: EntityTileProps) {
  const [ownMenuOpen, setOwnMenuOpen] = useState(false);
  const menuOpen = menu?.open ?? ownMenuOpen;
  const setMenuOpen = menu?.onOpenChange ?? setOwnMenuOpen;
  const swipe = useSwipeActions({ onLongPress: menu ? () => setMenuOpen(true) : undefined });
  const gestureProps = menu ? swipe.bind : {};

  const className = cn(
    'relative flex w-full min-w-0 flex-col rounded-r4 border border-line bg-[linear-gradient(180deg,var(--paper),var(--paper-2))] px-3 pb-[11px] pt-3 text-left text-inherit shadow-e1 transition-[box-shadow,border-color] duration-base ease-moony [-webkit-touch-callout:none]',
    wide ? 'col-span-2 min-h-11' : 'h-full min-h-[132px]',
    (href || onClick || menu) && 'select-none',
    (href || onClick) && 'active:bg-well',
    flash ? 'border-focus shadow-focus' : null
  );
  const style = menu ? { touchAction: 'pan-y' as const } : undefined;

  const head = (
    <span className="flex min-w-0 items-center gap-2">
      {chip}
      <span className="block min-w-0 flex-1">
        <span className="line-clamp-2 break-words text-m-row text-ink">{title}</span>
        {has(sub) && <span className="block truncate text-m-caption text-ink-4">{sub}</span>}
      </span>
    </span>
  );
  const number = (has(value) || has(valueSub)) && (
    <span className="block min-w-0">
      {has(value) && (
        <span className="block whitespace-nowrap text-m-stat text-ink num">{value}</span>
      )}
      {has(valueSub) && (
        <span className="block whitespace-nowrap text-m-caption text-ink-4 num">{valueSub}</span>
      )}
    </span>
  );
  const keyFigure = has(figure) && (
    <span
      className={cn('block min-w-0', wide ? 'text-right' : 'mt-2 border-t border-line-soft pt-2')}
    >
      {has(label) && (
        <span className="block truncate text-m-caption text-ink-4 first-letter:uppercase">
          {label}
        </span>
      )}
      <span
        className={cn(
          'mt-px flex min-w-0 items-center gap-1.5 text-m-sub font-semibold text-ink num',
          wide && 'justify-end'
        )}
      >
        <span className="min-w-0 truncate">{figure}</span>
      </span>
    </span>
  );

  const content = wide ? (
    <>
      {head}
      <span className="mt-2.5 flex min-w-0 items-end justify-between gap-3">
        {number}
        {keyFigure}
      </span>
    </>
  ) : (
    <>
      {head}
      <span className="mt-auto block pt-2.5">{number}</span>
      {keyFigure}
    </>
  );

  const tile = href ? (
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

  if (!menu) return tile;
  return (
    <div className={cn('relative min-w-0', wide && 'col-span-2')}>
      {tile}
      <RowMenu open={menuOpen} onOpenChange={setMenuOpen} label={menu.label}>
        {menu.children}
      </RowMenu>
    </div>
  );
}
