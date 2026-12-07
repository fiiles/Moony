import { useTranslation } from 'react-i18next';
import { Settings2 } from 'lucide-react';
import { useFormat } from '@/lib/use-format';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import type { ContributionScale } from '@/utils/projection-controls';

interface ProjectionPromptProps {
  years: number;
  /** The amounts to offer; null when no rate converts the scale (only the parameters action). */
  scale: ContributionScale | null;
  /** The asset class the amount is saved into, already translated. */
  classLabel: string;
  onPick: (amount: number) => void;
  onOpenParams: () => void;
}

/**
 * "Too little data" (spec F, prototype scene 7 "Jen jeden účet"): in place of a flat chart, three
 * monthly amounts to try. Picking one goes through the same commit a released slider uses.
 */
export function ProjectionPrompt({
  years,
  scale,
  classLabel,
  onPick,
  onOpenParams,
}: ProjectionPromptProps) {
  const { t } = useTranslation('reports');
  const fmt = useFormat();

  return (
    <section
      aria-labelledby="projection-prompt-title"
      className="mt-4 grid min-h-[250px] place-items-center rounded-r3 border border-dashed border-line-hover px-6 py-8 text-center text-table text-ink-3"
    >
      <div className="grid max-w-[380px] justify-items-center gap-2">
        <h2 id="projection-prompt-title" className="text-[14px] font-650 text-ink">
          {t('projection.prompt.title', { count: years })}
        </h2>
        <p className="m-0 leading-[1.5]">{t('projection.prompt.body')}</p>
        {scale ? (
          <>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              {scale.prompt.map((amount) => (
                <Chip
                  key={amount}
                  role="button"
                  aria-describedby="projection-prompt-target"
                  onClick={() => onPick(amount)}
                >
                  {t('projection.prompt.amount', {
                    amount: fmt.money(amount, scale.currency, { decimals: 0 }),
                  })}
                </Chip>
              ))}
            </div>
            <small id="projection-prompt-target" className="text-micro font-500 text-ink-4">
              {t('projection.prompt.target', { class: classLabel })}
            </small>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={onOpenParams}>
            <Settings2 />
            {t('projection.params')}
          </Button>
        )}
      </div>
    </section>
  );
}
