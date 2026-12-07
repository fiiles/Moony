import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { Card, CardTitle } from '@/components/ui/card';
import { Slider } from '@/components/ui/slider';
import { rateDigits, type ProjectionPoint } from '@/utils/projection-assumptions';
import type { ClassParams } from '@/utils/projection-classes';
import {
  contributionSlider,
  contributionStart,
  controlClasses,
  rateRange,
  slidersUsable,
  stepDecimals,
  type ControlClassKey,
  type SliderChange,
} from '@/utils/projection-controls';

interface ProjectionControlsProps {
  /** Resolved parameters with the draft over the stored ones. */
  params: ClassParams[];
  /** Today's class values in the report currency (the expected run's first point). */
  today: ProjectionPoint | undefined;
  reportCurrency: string;
  open: ControlClassKey | null;
  onOpenChange: (key: ControlClassKey | null) => void;
  /** While a slider moves (pointer or key): recalculate, do not save. */
  onChange: (key: ControlClassKey, change: SliderChange) => void;
  /** Released (pointer up) or a key step: save. */
  onCommit: (key: ControlClassKey, change: SliderChange) => void;
  /** A slider interaction ended (pointer up or cancel, blur): settles a draft without a commit. */
  onInteractionEnd: (kind: 'pointer' | 'blur', still?: boolean) => void;
  /** A pointer went down on a slider. */
  onInteractionStart: (key: ControlClassKey) => void;
  /** Shows "Uloženo" (a polite live region). */
  saved: boolean;
  /** The projection could not be calculated with the unsaved values. */
  draftFailed: boolean;
}

/**
 * "Zkuste si to" (spec F, prototype scene 7): one row per asset class with its two sliders. A
 * slider moving recalculates the projection; releasing it (or a key step) saves the class's
 * parameters. Values off the slider's grid (a derived rate, a converted amount) are shown at their
 * exact position and change nothing until the slider is moved: only Radix's interaction callbacks
 * call `onChange`/`onCommit`.
 */
export function ProjectionControls({
  params,
  today,
  reportCurrency,
  open,
  onOpenChange,
  onChange,
  onCommit,
  onInteractionStart,
  onInteractionEnd,
  saved,
  draftFailed,
}: ProjectionControlsProps) {
  const { t } = useTranslation('reports');
  const fmt = useFormat();
  const { convert } = useCurrency();
  const rows = controlClasses(params, today, open);

  return (
    <Card variant="flat" className="px-[21px] py-5">
      <CardTitle className="text-[16px]">{t('projection.controls.title')}</CardTitle>
      <p className="mb-3 mt-1 text-micro font-500 text-ink-4">
        {t('projection.controls.sub')}{' '}
        <span role="status" aria-live="polite" className="font-650 text-gain">
          {saved ? t('projection.controls.saved') : ''}
        </span>
      </p>
      <div role="status" aria-live="polite">
        {draftFailed && (
          <p className="mb-3 text-micro font-500 text-loss">
            {t('projection.controls.draftFailed')}
          </p>
        )}
      </div>

      {rows.length === 0 && (
        <p className="text-caption text-ink-3">{t('projection.controls.noneActive')}</p>
      )}

      {rows.map((p) => {
        const key = p.cls.key;
        const usable = slidersUsable(p);
        const isOpen = open === key;
        const label = t(`projection.categories.${p.cls.labelKey}`);
        const start = contributionStart(p, reportCurrency, convert);
        const contribution = p.cls.hasContribution
          ? contributionSlider(p, reportCurrency, convert)
          : null;
        const rate = rateRange(p.rate);
        const rateText = fmt.percent(p.rate / 100, rateDigits(p.rate));
        const money = (v: number, currency: string, step: number) =>
          fmt.money(v, currency, { decimals: stepDecimals(step) });
        const rowValue = fmt.money(today?.[p.cls.field] ?? 0, reportCurrency, { decimals: 0 });

        return (
          <div
            key={key}
            className={cn(
              'mb-2 rounded-[10px] border border-line',
              isOpen && 'border-line-strong bg-well'
            )}
          >
            <button
              type="button"
              id={`projection-row-${key}`}
              aria-expanded={isOpen}
              aria-controls={`projection-row-${key}-body`}
              onClick={() => onOpenChange(isOpen ? null : key)}
              className="flex w-full items-center justify-between gap-2 px-3 py-[11px] text-left"
            >
              <span className="min-w-0">
                <b className="block text-[13px] font-650 text-ink">{label}</b>
                <small className="mt-[3px] block text-micro font-500 text-ink-4 num">
                  {p.cls.hasContribution
                    ? t('projection.controls.rowLine', {
                        value: rowValue,
                        rate: rateText,
                        contribution: fmt.money(start.value, start.currency, { decimals: 0 }),
                      })
                    : t('projection.controls.rowLineGrowthOnly', {
                        value: rowValue,
                        rate: rateText,
                      })}
                </small>
              </span>
              <ChevronDown
                size={14}
                aria-hidden
                className={cn(
                  'shrink-0 text-ink-4 motion-safe:transition-transform motion-safe:duration-fast',
                  isOpen && 'rotate-180'
                )}
              />
            </button>

            {isOpen && (
              <div
                id={`projection-row-${key}-body`}
                role="group"
                aria-labelledby={`projection-row-${key}`}
                className="border-t border-line-soft px-3 pb-0.5 pt-1"
              >
                {!usable && (
                  <p className="mt-3 text-micro font-500 text-ink-4">
                    {t('projection.controls.switchedOff')}
                  </p>
                )}
                {p.cls.hasContribution && (
                  <div className="my-3">
                    <div className="mb-2 flex items-baseline justify-between text-caption font-700 text-ink-2">
                      <span>{t('projection.dialog.contribution')}</span>
                      <b
                        aria-hidden
                        className="text-[15px] font-650 tracking-[-0.03em] text-ink num"
                      >
                        {money(start.value, start.currency, contribution?.range.step ?? 1)}
                      </b>
                    </div>
                    {contribution ? (
                      <Slider
                        disabled={!usable}
                        onInteractionStart={() => onInteractionStart(key)}
                        onInteractionEnd={onInteractionEnd}
                        thumbId={`projection-${key}-contribution`}
                        thumbLabel={`${label} · ${t('projection.dialog.contribution')}`}
                        valueText={money(start.value, start.currency, contribution.range.step)}
                        min={contribution.range.min}
                        max={contribution.range.max}
                        step={contribution.range.step}
                        value={[start.value]}
                        onValueChange={([v]) =>
                          onChange(key, {
                            field: 'contribution',
                            value: v,
                            currency: start.currency,
                          })
                        }
                        onValueCommit={([v]) =>
                          onCommit(key, {
                            field: 'contribution',
                            value: v,
                            currency: start.currency,
                          })
                        }
                      />
                    ) : (
                      <>
                        <Slider
                          disabled
                          thumbId={`projection-${key}-contribution`}
                          thumbLabel={`${label} · ${t('projection.dialog.contribution')}`}
                          valueText={money(start.value, start.currency, 1)}
                          min={0}
                          max={1}
                          step={1}
                          value={[0]}
                        />
                        <p className="mt-1 text-micro text-ink-4">
                          {t('projection.controls.noRate')}
                        </p>
                      </>
                    )}
                  </div>
                )}

                <div className="my-3">
                  <div className="mb-2 flex items-baseline justify-between text-caption font-700 text-ink-2">
                    <span>{t('projection.dialog.growth')}</span>
                    <b aria-hidden className="text-[15px] font-650 tracking-[-0.03em] text-ink num">
                      {rateText}
                    </b>
                  </div>
                  <Slider
                    disabled={!usable}
                    onInteractionStart={() => onInteractionStart(key)}
                    onInteractionEnd={onInteractionEnd}
                    thumbId={`projection-${key}-growth`}
                    thumbLabel={`${label} · ${t('projection.dialog.growth')}`}
                    valueText={rateText}
                    min={rate.min}
                    max={rate.max}
                    step={rate.step}
                    value={[p.rate]}
                    onValueChange={([v]) => onChange(key, { field: 'rate', value: v })}
                    onValueCommit={([v]) => onCommit(key, { field: 'rate', value: v })}
                  />
                  {p.derived && (key === 'savings' || key === 'bonds') && (
                    <p className="mt-1 text-micro font-500 text-ink-4">
                      {t(
                        key === 'savings'
                          ? 'projection.controls.derivedSavings'
                          : 'projection.controls.derivedBonds'
                      )}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </Card>
  );
}
