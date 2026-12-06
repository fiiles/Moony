import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/common/DemoMark';
import { cn } from '@/lib/utils';

interface PreviewEmptyStateProps {
  /** The filled page in miniature: static markup, drawn faded, hidden from assistive technology. */
  preview: ReactNode;
  title: string;
  description: string;
  /** One or two buttons, the primary first. */
  actions: ReactNode;
  /** Under the actions (an MCP tip). */
  footer?: ReactNode;
  className?: string;
}

/**
 * An empty list page that shows what it becomes (spec 2026-12-06 B3, prototype scene 8): faded
 * sample rows marked "Ukázka", a fade into the card, then the title, one sentence and one or two
 * actions. A sibling of `EmptyState`, which stays the icon-and-sentence empty state.
 */
export function PreviewEmptyState({
  preview,
  title,
  description,
  actions,
  footer,
  className,
}: PreviewEmptyStateProps) {
  return (
    <Card variant="table" className={cn('relative', className)} data-testid="preview-empty-state">
      <div
        aria-hidden
        inert
        className="pointer-events-none relative select-none opacity-50 saturate-[.7]"
      >
        {/* A strip of its own: over the table head the badge covered the last column header */}
        <div className="flex justify-end px-4 pb-1 pt-2.5">
          <DemoBadge />
        </div>
        {preview}
      </div>
      <div className="relative -mt-[84px] grid place-items-center bg-[linear-gradient(180deg,transparent,var(--paper)_84px)] px-6 pb-[34px] pt-[84px] text-center">
        <div className="max-w-[430px]">
          <h3 className="mb-1.5 text-h3 text-ink">{title}</h3>
          <p className="m-0 mb-3.5 text-table leading-[1.5] text-ink-3">{description}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">{actions}</div>
          {footer && <div className="mt-4 flex justify-center">{footer}</div>}
        </div>
      </div>
    </Card>
  );
}
