import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

/**
 * Day head of the ledger (README §13, `.m-dayhead`): "Dnes", "Včera", "14. 10." in 11 / 600
 * uppercase `ink-3`, sticky at the top of the scroll area while its day's rows pass under it,
 * above the rows' dividers (z 2), below the nav bar. It reaches the screen edges as translucent
 * canvas material with a blur (audit C11): the page's glow shows through, so the head draws no
 * flat band over it, and a row sliding under it stays visible, blurred, instead of being cut off
 * by an opaque edge (the system bars' material).
 */
export function DayHead({
  surface = 'canvas',
  children,
}: {
  /** What the list lies on: the screen's canvas, or a sheet's paper (the material is paper then). */
  surface?: 'canvas' | 'paper';
  children: ReactNode;
}) {
  return (
    <h3
      className={cn(
        'sticky top-0 z-[3] -mx-4 px-[18px] pb-1.5 pt-3 text-m-caption font-semibold uppercase tracking-[0.06em] text-ink-3 backdrop-blur-md backdrop-saturate-150',
        surface === 'paper'
          ? 'bg-[color-mix(in_srgb,var(--paper)_84%,transparent)]'
          : 'bg-[color-mix(in_srgb,var(--canvas)_78%,transparent)]'
      )}
    >
      {children}
    </h3>
  );
}

/** The estimate of a skipped day before it was drawn once: head, 60 px rows with dividers, gap. */
const DAY_HEAD_PX = 33;
const ROW_PX = 61;
const CARD_GAP_PX = 16;

/**
 * One day of a long list of payments: its `DayHead` and its rows. A day off screen is not drawn
 * (`content-visibility: auto`): a ledger scrolled a year back holds hundreds of days, and every
 * head's backdrop blur is a layer of its own, so drawing them all made the scroll stutter in
 * WKWebView. A skipped day keeps the height it last had (`contain-intrinsic-size: auto`), or until
 * then an estimate from its row count, so the scroll position holds. The block reaches the screen
 * edges (`-mx-4 px-4`) because its paint containment clips: the head's edge-to-edge material and
 * the card's shadow stay inside it.
 */
export function DayBlock({ rows, children }: { rows: number; children: ReactNode }) {
  return (
    <div
      className="-mx-4 px-4"
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: `auto ${DAY_HEAD_PX + rows * ROW_PX + CARD_GAP_PX}px`,
      }}
    >
      {children}
    </div>
  );
}
