import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, InputWrap } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { useFormat } from '@/lib/use-format';
import { useCurrency } from '@/lib/currency';
import { cn } from '@/lib/utils';
import {
  TARGET_DIRECTION,
  formatNativePrice,
  readTargetDraft,
  targetReached,
  targetsOutOfOrder,
  type TargetKind,
} from '@/utils/stock-monitor';

export interface TargetPriceTarget {
  ticker: string;
  currency: string | null;
  currentPrice: string | null;
  fiftyTwoWeekLow: string | null;
  fiftyTwoWeekHigh: string | null;
  buyTargetPrice: string | null;
  sellTargetPrice: string | null;
}

type SaveTargets = (
  ticker: string,
  buyTargetPrice: string | null,
  sellTargetPrice: string | null
) => Promise<unknown>;

interface TargetPriceDialogProps {
  target: TargetPriceTarget | null;
  onClose: () => void;
  onSave: SaveTargets;
  saving: boolean;
}

/**
 * "Cílové ceny" (spec 2026-12-18-watch-buy-sell-targets-design, prototype
 * `docs/prototypes/2026-12-18-buy-sell-targets.html`): a buy target that waits for the price to
 * fall to it and a sell target that waits for it to rise to it, each optional, the buy target
 * below the sell target.
 */
export function TargetPriceDialog({ target, onClose, onSave, saving }: TargetPriceDialogProps) {
  const { t } = useTranslation('stockMonitor');
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>
            {target ? t('target.titleFor', { ticker: target.ticker }) : t('target.title')}
          </DialogTitle>
          <DialogDescription>{t('target.description')}</DialogDescription>
        </DialogHeader>
        {target && <TargetForm target={target} onClose={onClose} onSave={onSave} saving={saving} />}
      </DialogContent>
    </Dialog>
  );
}

function TargetForm({
  target,
  onClose,
  onSave,
  saving,
}: {
  target: TargetPriceTarget;
  onClose: () => void;
  onSave: SaveTargets;
  saving: boolean;
}) {
  const { t } = useTranslation('stockMonitor');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const { currencyCode } = useCurrency();
  const [drafts, setDrafts] = useState<Record<TargetKind, string>>({
    buy: target.buyTargetPrice ?? '',
    sell: target.sellTargetPrice ?? '',
  });
  const price = (value: number) =>
    formatNativePrice(value, target.currency, fmt.locale, currencyCode);
  const current = parseFloat(target.currentPrice ?? '');
  const knownCurrent = isFinite(current) && current > 0 ? current : null;
  const low = parseFloat(target.fiftyTwoWeekLow ?? '');
  const high = parseFloat(target.fiftyTwoWeekHigh ?? '');
  const read = { buy: readTargetDraft(drafts.buy), sell: readTargetDraft(drafts.sell) };
  const outOfOrder = targetsOutOfOrder(read.buy, read.sell);
  const invalid = read.buy === undefined || read.sell === undefined || outOfOrder;
  const hasTarget = target.buyTargetPrice !== null || target.sellTargetPrice !== null;

  const explain = (kind: TargetKind): { text: string; tone: 'muted' | 'gain' | 'loss' } | null => {
    const value = read[kind];
    if (value === undefined) return { text: tc('validation.targetPricePositive'), tone: 'loss' };
    if (kind === 'sell' && outOfOrder && read.buy != null) {
      return { text: t('target.errorOrder', { price: price(parseFloat(read.buy)) }), tone: 'loss' };
    }
    if (value === null) return null;
    const v = parseFloat(value);
    const below = kind === 'buy';
    if (knownCurrent === null) {
      return {
        text: t(below ? 'target.explainBelowNoPrice' : 'target.explainAboveNoPrice', {
          price: price(v),
        }),
        tone: 'muted',
      };
    }
    if (targetReached(knownCurrent, v, TARGET_DIRECTION[kind])) {
      return {
        text: t(below ? 'target.explainBuyReached' : 'target.explainSellReached'),
        tone: 'gain',
      };
    }
    return {
      text: t(below ? 'target.explainBelow' : 'target.explainAbove', {
        price: price(v),
        pct: fmt.percent(v / knownCurrent - 1, 1, { signed: true }),
      }),
      tone: 'muted',
    };
  };

  const save = async (buy: string | null, sell: string | null) => {
    try {
      await onSave(target.ticker, buy, sell);
      onClose();
    } catch {
      // the mutation hook already toasted the error; keep the drafts
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    void save(read.buy ?? null, read.sell ?? null);
  };

  const hint = [
    knownCurrent !== null ? t('target.hintCurrent', { price: price(knownCurrent) }) : null,
    isFinite(low) && isFinite(high)
      ? t('target.hintRange', { low: price(low), high: price(high) })
      : null,
  ].filter(Boolean);

  return (
    <form onSubmit={submit}>
      {hint.length > 0 && (
        <p className="mb-3 text-micro font-500 text-ink-4 num">{hint.join(' · ')}</p>
      )}
      <div className="grid gap-3">
        {(['buy', 'sell'] as const).map((kind, index) => {
          const note = explain(kind);
          const id = `target-${kind}`;
          return (
            <div
              key={kind}
              className={cn(
                'rounded-r3 border bg-paper-2 px-3.5 pb-3 pt-3',
                note?.tone === 'loss' ? 'border-loss' : 'border-line'
              )}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <Label htmlFor={id} className="flex items-baseline gap-1.5 text-table font-650">
                  <span aria-hidden className="text-ink-3">
                    {kind === 'buy' ? '↓' : '↑'}
                  </span>
                  {t(kind === 'buy' ? 'target.buyLabel' : 'target.sellLabel')}
                  <span className="text-micro font-500 text-ink-4">
                    {t(kind === 'buy' ? 'target.buyHint' : 'target.sellHint')}
                  </span>
                </Label>
                {drafts[kind] !== '' && (
                  <button
                    type="button"
                    className="rounded-r1 px-1.5 py-0.5 text-micro font-600 text-ink-4 hover:bg-well-2 hover:text-ink"
                    onClick={() => setDrafts((d) => ({ ...d, [kind]: '' }))}
                  >
                    {t('target.clearField')}
                  </button>
                )}
              </div>
              <InputWrap unit={target.currency ?? ''}>
                <Input
                  id={id}
                  inputMode="decimal"
                  autoFocus={index === 0}
                  placeholder="0"
                  value={drafts[kind]}
                  aria-invalid={note?.tone === 'loss' || undefined}
                  onChange={(e) => setDrafts((d) => ({ ...d, [kind]: e.target.value }))}
                  className="num"
                />
              </InputWrap>
              {note && (
                <p
                  className={cn(
                    'm-0 mt-1.5 text-micro',
                    note.tone === 'muted' && 'font-500 text-ink-4',
                    note.tone === 'gain' && 'font-600 text-gain',
                    note.tone === 'loss' && 'font-600 text-loss'
                  )}
                >
                  {note.text}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <DialogFooter className="mt-5">
        <Button type="button" variant="ghost" onClick={onClose}>
          {tc('buttons.cancel')}
        </Button>
        {hasTarget && (
          <Button
            type="button"
            variant="danger"
            onClick={() => void save(null, null)}
            disabled={saving}
          >
            {t('target.clearBoth')}
          </Button>
        )}
        <Button type="submit" loading={saving} disabled={invalid}>
          {t('target.save')}
        </Button>
      </DialogFooter>
    </form>
  );
}
