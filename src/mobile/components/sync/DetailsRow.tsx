import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * "Podrobnosti" on the phone: a full-width row, at least 44 pt high, that unfolds in place what a
 * person does not have to read (the mechanism behind a sentence in the open). Its state lives
 * here, so content that changes under it leaves it as the person set it. It holds no buttons.
 */
export function DetailsRow({
  label,
  defaultOpen = false,
  children,
}: {
  label: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-m-sub font-semibold text-ink-3"
      >
        <span className="min-w-0 break-words">{label}</span>
        <ChevronDown
          aria-hidden
          strokeWidth={1.75}
          className={cn(
            'size-[18px] flex-none transition-transform duration-base ease-moony motion-reduce:transition-none',
            open && 'rotate-180'
          )}
        />
      </button>
      {open && (
        <div id={bodyId} className="space-y-1.5 pb-1 text-m-sub text-ink-3">
          {children}
        </div>
      )}
    </div>
  );
}
