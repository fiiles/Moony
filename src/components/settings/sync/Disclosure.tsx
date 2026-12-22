import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

/**
 * A text toggle that unfolds what a person does not have to read ("Podrobnosti"): the mechanism
 * behind a sentence in the open. Its state lives here, so new content under it (a plan that
 * reloaded, a status that changed) leaves it as the person set it. It holds no buttons.
 */
export function Disclosure({
  label,
  defaultOpen = false,
  className,
  children,
}: {
  label: string;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={className}>
      <CollapsibleTrigger className="inline-flex cursor-pointer items-center gap-1 rounded-r1 border-0 bg-transparent p-0 text-micro font-500 text-ink-3 underline underline-offset-[3px] hover:text-ink focus-visible:shadow-focus focus-visible:outline-none">
        {open ? (
          <ChevronDown className="size-3.5" aria-hidden />
        ) : (
          <ChevronRight className="size-3.5" aria-hidden />
        )}
        {label}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-2 grid gap-1.5 text-caption text-ink-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
