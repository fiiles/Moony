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
}

/**
 * A labelled slider of the phone's what-if screens: the 15 / 600 label and its value on one line, a
 * native range input under them with a 44 pt hit area. The `<output>` belongs to the input
 * (`htmlFor`), and `aria-valuetext` says the value the way it is written.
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
}: SliderRowProps) {
  return (
    <div className="py-2">
      <div className="flex min-w-0 items-baseline justify-between gap-2.5">
        <label htmlFor={id} className="min-w-0 text-m-body font-semibold text-ink">
          {label}
        </label>
        <output htmlFor={id} className="flex-none whitespace-nowrap text-m-row text-ink num">
          {valueText}
        </output>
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
