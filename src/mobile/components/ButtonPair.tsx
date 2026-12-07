import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface PairButton {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
}

/**
 * One button of the pair: 48 pt, radius 10, the label in the lead role and allowed a second line,
 * so a larger text makes the button taller, never wider. A label breaks between words only (no
 * automatic hyphenation: "Zaznamenat zůsta-tek" read as a defect on the device), so its wording is
 * kept short enough for half of a 360 pt screen. `CaptureButtons` draws its two with it.
 */
export const PAIR_BUTTON =
  'h-auto min-h-12 min-w-0 whitespace-normal rounded-[10px] px-2.5 py-2 text-center text-m-lead font-semibold leading-tight hyphens-manual break-words [&_svg]:size-4';

/**
 * Two buttons sharing a row (README §13, `.m-btn-pair`): the account detail's "Změnit
 * zůstatek" (primary) and "Importovat výpis" (secondary) under the nav bar — the spec's kept
 * exception to one primary per screen — once it has payments (`ButtonStack` before). A label that does not fit wraps to a second line instead
 * of overflowing (German at 360). A full-width button that belongs under the pair (an other
 * asset's Přecenit) takes the pair's own 10 pt gap: `className="mb-2.5"` (`.m-btn-pair--stack`).
 */
export function ButtonPair({
  primary,
  secondary,
  stacked = false,
  className,
}: {
  primary: PairButton;
  secondary: PairButton;
  /** One full-width button above the other (the account detail, under its chart). */
  stacked?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('mb-3.5 grid gap-2.5', stacked ? 'grid-cols-1' : 'grid-cols-2', className)}>
      <Button className={PAIR_BUTTON} onClick={primary.onClick} disabled={primary.disabled}>
        <primary.icon strokeWidth={1.75} aria-hidden />
        {primary.label}
      </Button>
      <Button
        variant="secondary"
        className={PAIR_BUTTON}
        onClick={secondary.onClick}
        disabled={secondary.disabled}
      >
        <secondary.icon strokeWidth={1.75} aria-hidden />
        {secondary.label}
      </Button>
    </div>
  );
}

/**
 * A full-width primary over a row of two secondaries (`.m-btn-pair--lead`): the account without
 * payments, where "Importovat výpis" leads and "Změnit zůstatek" · "Přidat transakci" share the row
 * under it. The same 48 pt buttons and 10 pt gaps as the pair; labels wrap, never overflow.
 */
export function ButtonStack({
  primary,
  secondary,
  className,
}: {
  primary: PairButton;
  secondary: readonly [PairButton, PairButton];
  className?: string;
}) {
  return (
    <div className={cn('mb-3.5 grid grid-cols-2 gap-2.5', className)}>
      <Button
        className={cn(PAIR_BUTTON, 'col-span-2')}
        onClick={primary.onClick}
        disabled={primary.disabled}
      >
        <primary.icon strokeWidth={1.75} aria-hidden />
        {primary.label}
      </Button>
      {secondary.map((button) => (
        <Button
          key={button.label}
          variant="secondary"
          className={PAIR_BUTTON}
          onClick={button.onClick}
          disabled={button.disabled}
        >
          <button.icon strokeWidth={1.75} aria-hidden />
          {button.label}
        </Button>
      ))}
    </div>
  );
}
