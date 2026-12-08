import { useState } from 'react';
import { Pencil } from 'lucide-react';

/** The value typed in place of the slider (`SliderRow`'s `edit`). */
interface SliderEdit {
  /** What the field starts with: the value without grouping, in the UI language's decimals. */
  text: string;
  /** The unit after the field ("%", "Kč"). */
  unit: string;
  /** The typed text as a value; `null` when it cannot be one (the old value then stays). */
  parse: (text: string) => number | null;
  /** The button's accessible name ("Napsat vlastní hodnotu"); the label and the value follow it. */
  label: string;
}

interface SliderRowProps {
  id: string;
  label: string;
  /** The value as written ("7,0 %", "5 000 Kč"): shown beside the label and spoken for the slider. */
  valueText: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Only the person's own move calls it; a value off the grid is shown as it is and changes nothing. */
  onChange: (value: number) => void;
  disabled?: boolean;
  /**
   * The value can also be typed: a tap on it opens a field in its place, so a value past the
   * slider's end (35 % on stocks, 80 000 Kč a month) can be set; the caller's range then widens
   * to hold it. Enter or leaving the field sets it, Escape keeps the old one.
   */
  edit?: SliderEdit;
}

/**
 * A labelled slider of the phone's what-if screens: the 15 / 600 label and its value on one line, a
 * native range input under them with a 44 pt hit area. The `<output>` belongs to the input
 * (`htmlFor`), and `aria-valuetext` says the value the way it is written. With `edit` the value is a
 * button (a pencil beside it) that turns into a decimal field.
 */
export function SliderRow({
  id,
  label,
  valueText,
  value,
  min,
  max,
  step,
  onChange,
  disabled = false,
  edit,
}: SliderRowProps) {
  // The typed text while the field is open; null while the value is shown
  const [typing, setTyping] = useState<string | null>(null);

  const commit = () => {
    if (typing === null || !edit) return;
    const next = edit.parse(typing);
    setTyping(null);
    if (next !== null && next !== value) onChange(next);
  };

  return (
    <div className="py-2">
      <div className="flex min-h-8 min-w-0 items-center justify-between gap-2.5">
        <label htmlFor={id} className="min-w-0 text-m-body font-semibold text-ink">
          {label}
        </label>
        {typing !== null && edit ? (
          <span className="flex flex-none items-center gap-1.5">
            <input
              // Opened by the person's own tap: the keypad comes up at once
              autoFocus
              type="text"
              inputMode="decimal"
              autoComplete="off"
              autoCorrect="off"
              enterKeyHint="done"
              aria-label={label}
              value={typing}
              onChange={(e) => setTyping(e.currentTarget.value)}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') setTyping(null);
              }}
              className="h-9 w-28 rounded-[10px] border border-line-strong bg-paper px-2.5 text-right text-m-row text-ink num focus:border-focus focus:shadow-focus focus-visible:outline-none"
            />
            <span className="text-m-sub font-semibold text-ink-4">{edit.unit}</span>
          </span>
        ) : edit ? (
          <button
            type="button"
            disabled={disabled}
            aria-label={`${edit.label}: ${label}, ${valueText}`}
            onClick={() => setTyping(edit.text)}
            className="-mr-2 inline-flex min-h-11 flex-none items-center gap-1.5 whitespace-nowrap rounded-[10px] px-2 text-m-row text-ink num [-webkit-touch-callout:none] active:bg-well-2 disabled:opacity-45"
          >
            <output htmlFor={id}>{valueText}</output>
            <Pencil aria-hidden className="size-3.5 text-ink-4" strokeWidth={1.75} />
          </button>
        ) : (
          <output htmlFor={id} className="flex-none whitespace-nowrap text-m-row text-ink num">
            {valueText}
          </output>
        )}
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
        aria-valuetext={valueText}
        className="mt-0.5 block h-11 w-full accent-[var(--dark)] disabled:opacity-45"
      />
    </div>
  );
}
