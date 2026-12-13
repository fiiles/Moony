import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { ChevronRight, Plus } from 'lucide-react';

interface SectionHeadProps {
  title: string;
  /** The trailing link ("Zobrazit vše (7)", "Majetek"), drawn with its chevron; a link to `href`. */
  action?: { label: ReactNode; href: string };
  /**
   * The section's one action in place of a link ("+ Přidat platby"): a plus and the label, 12 / 650
   * `ink-2`, its hit area 44 pt. Never with an `action` or a `note` (say the number in `caption`).
   */
  button?: { label: string; onClick: () => void };
  /** The section's one number ("nesplaceno 2 418 760 Kč", `.m-sec__n`); not tappable, so never with an `action`. */
  note?: ReactNode;
  /** A short line under the head that says once what every row's figure measures ("Změna za 30 dní"). */
  caption?: string;
}

/**
 * Section head (README §13, `.m-sec`): the 16 / 620 title and a 12 / 600 `ink-3` link with a
 * chevron, whose hit area reaches 44 pt (an `::after` extension, as the contract's small buttons
 * do) — or, when there is nothing to open, the section's one number (`.m-sec__n`). One form for
 * every head that leads to a fuller list or screen (audit 2026-11-15 C8): never a text arrow. The
 * title is never cut: when it and the note do not fit on one line, the note wraps under it.
 */
export function SectionHead({ title, action, button, note, caption }: SectionHeadProps) {
  const head = (
    <div
      className={
        caption
          ? 'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5'
          : 'mx-0.5 mb-2 mt-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5'
      }
    >
      <h2 className="m-0 min-w-0 max-w-full break-words text-m-section text-ink">{title}</h2>
      {action && (
        <Link
          href={action.href}
          className="relative flex flex-none items-center gap-0.5 whitespace-nowrap text-m-sub font-semibold text-ink-3 [-webkit-touch-callout:none] after:absolute after:-inset-x-2 after:-inset-y-[14px] after:content-[''] active:text-ink"
        >
          {action.label}
          <ChevronRight aria-hidden strokeWidth={2.25} className="size-3.5 flex-none" />
        </Link>
      )}
      {!action && button && (
        <button
          type="button"
          onClick={button.onClick}
          className="relative flex flex-none items-center gap-[3px] whitespace-nowrap text-m-sub font-semibold text-ink-2 [-webkit-touch-callout:none] after:absolute after:-inset-x-2 after:-inset-y-[14px] after:content-[''] active:text-ink focus-visible:outline-none focus-visible:shadow-focus"
        >
          <Plus aria-hidden strokeWidth={2} className="size-[15px] flex-none" />
          {button.label}
        </button>
      )}
      {!action && !button && note && (
        <span className="min-w-0 max-w-full text-m-sub font-semibold text-ink-3 num">{note}</span>
      )}
    </div>
  );
  if (!caption) return head;
  return (
    <div className="mx-0.5 mb-2 mt-4">
      {head}
      <p className="m-0 mt-0.5 truncate text-m-caption text-ink-4">{caption}</p>
    </div>
  );
}
