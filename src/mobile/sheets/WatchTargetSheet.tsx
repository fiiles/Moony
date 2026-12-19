import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useStockMonitorMutations } from '@/hooks/use-stock-monitor-mutations';
import { useFormat } from '@/lib/use-format';
import { TARGET_DIRECTION, targetReached, type TargetKind } from '@/utils/stock-monitor';
import { AmountField } from '@/mobile/components/AmountField';
import { FOOTER_GHOST, FOOTER_PRIMARY } from '@/mobile/components/import/styles';
import { Sheet } from '@/mobile/components/Sheet';
import { limitAmountText } from '@/mobile/lib/budget-limit';
import { amountInputText } from '@/mobile/lib/amount-input';
import { priceOf, watchPriceText, watchTargetsForm } from '@/mobile/lib/watch-detail';

interface WatchTargetSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ticker: string;
  /** The stock's own currency: the unit of the fields and of every price the sheet writes. */
  currency: string | null;
  /** Today's price; `null` when there is none. */
  currentPrice: number | null;
  /** The 52-week range, a hint for how far a target may reach. */
  low52: number | null;
  high52: number | null;
  /** The targets the stock has now, decimal text; `null` where there is none. */
  buyTargetPrice: string | null;
  sellTargetPrice: string | null;
}

/**
 * "Cílové ceny" (spec 2026-12-18-watch-buy-sell-targets-design, the desktop's `TargetPriceDialog`
 * as a sheet): a buy target that waits for the price to fall to it and a sell target that waits
 * for it to rise to it, each its own field with the stock's currency inside it and a sentence on
 * what Moony will remind the person of. An empty field is no target; both set, the buy target must
 * be below the sell target. When a target exists, "Smazat oba cíle" removes both. The prices are
 * Yahoo's public numbers; a target is a price of that stock, not an amount of the person's. The
 * errors stand under their field once a save has been tried. Every opening starts over from the
 * stored targets.
 */
export function WatchTargetSheet({
  open,
  onOpenChange,
  ticker,
  currency,
  currentPrice,
  low52,
  high52,
  buyTargetPrice,
  sellTargetPrice,
}: WatchTargetSheetProps) {
  const { t: tm } = useTranslation('stockMonitor');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const { targetsMutation } = useStockMonitorMutations();
  const formId = useId();

  const locale = useTranslation().i18n.language;
  const draftOf = (stored: string | null) =>
    stored ? amountInputText(limitAmountText(stored), locale) : '';
  const initial = () => ({ buy: draftOf(buyTargetPrice), sell: draftOf(sellTargetPrice) });
  const [drafts, setDrafts] = useState<Record<TargetKind, string>>(initial);
  const [attempted, setAttempted] = useState(false);

  // Every opening starts over
  const [openedFor, setOpenedFor] = useState(open);
  if (open !== openedFor) {
    setOpenedFor(open);
    if (open) {
      setDrafts(initial());
      setAttempted(false);
    }
  }

  const form = watchTargetsForm(drafts.buy, drafts.sell);
  const current = currentPrice !== null && currentPrice > 0 ? currentPrice : null;
  const hasTarget = priceOf(buyTargetPrice) !== null || priceOf(sellTargetPrice) !== null;
  const price = (value: number) => watchPriceText(fmt, value, currency);

  const explain = (kind: TargetKind) => {
    const text = form[kind];
    if (text === null) return null;
    const value = Number(text);
    const below = kind === 'buy';
    if (current === null) {
      return tm(below ? 'target.explainBelowNoPrice' : 'target.explainAboveNoPrice', {
        price: price(value),
      });
    }
    if (targetReached(current, value, TARGET_DIRECTION[kind])) {
      return tm(below ? 'target.explainBuyReached' : 'target.explainSellReached');
    }
    return tm(below ? 'target.explainBelow' : 'target.explainAbove', {
      price: price(value),
      pct: fmt.percent(value / current - 1, 1, { signed: true }),
    });
  };
  const errorOf = (kind: TargetKind) => {
    const error = kind === 'buy' ? form.buyError : form.sellError;
    if (error === undefined) return undefined;
    // The order is said at once, like the desktop; a typo only once a save was tried
    if (error === 'order') {
      return form.buy !== null
        ? tm('target.errorOrder', { price: price(Number(form.buy)) })
        : undefined;
    }
    if (!attempted) return undefined;
    return error === 'invalid' ? tc('validation.invalidPrice') : tc('validation.pricePositive');
  };
  const hint = [
    current !== null ? tm('target.hintCurrent', { price: price(current) }) : null,
    low52 !== null && high52 !== null
      ? tm('target.hintRange', { low: price(low52), high: price(high52) })
      : null,
  ].filter(Boolean);
  const invalid = form.buyError !== undefined || form.sellError !== undefined;

  const close = () => onOpenChange(false);
  const submit = () => {
    // A second Enter while the save runs must not save twice (`loading` only blocks taps)
    if (targetsMutation.isPending) return;
    setAttempted(true);
    if (invalid) return;
    targetsMutation.mutate(
      { ticker, buyTargetPrice: form.buy, sellTargetPrice: form.sell },
      { onSuccess: close }
    );
  };
  const remove = () =>
    targetsMutation.mutate(
      { ticker, buyTargetPrice: null, sellTargetPrice: null },
      { onSuccess: close }
    );

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={tm('target.title')}
      description={tm('target.description')}
      footer={
        <>
          <Button type="button" variant="ghost" className={FOOTER_GHOST} onClick={close}>
            {tc('buttons.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            className={FOOTER_PRIMARY}
            loading={targetsMutation.isPending}
          >
            {tm('target.save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {hint.length > 0 && (
          <p className="mx-0.5 mb-3 mt-0 text-m-caption text-ink-3">{`${hint.join(' · ')}.`}</p>
        )}
        {(['buy', 'sell'] as const).map((kind) => {
          const name = tm(kind === 'buy' ? 'target.buyLabel' : 'target.sellLabel');
          const error = errorOf(kind);
          const note = error === undefined ? explain(kind) : null;
          return (
            <div key={kind} className={kind === 'sell' ? 'mt-4' : undefined}>
              <AmountField
                label={`${kind === 'buy' ? '↓' : '↑'} ${name}`}
                aria-label={name}
                unit={currency ?? ''}
                value={drafts[kind]}
                onChange={(event) => setDrafts((d) => ({ ...d, [kind]: event.target.value }))}
                placeholder={tm(kind === 'buy' ? 'target.buyHint' : 'target.sellHint')}
                error={error}
              />
              {note && <p className="mx-0.5 mb-0 mt-1.5 text-m-caption text-ink-3">{note}</p>}
            </div>
          );
        })}
        {hasTarget && (
          <Button
            type="button"
            variant="ghost"
            className="mt-3 h-auto min-h-11 w-full whitespace-normal rounded-[10px] py-2 text-m-row text-loss"
            disabled={targetsMutation.isPending}
            onClick={remove}
          >
            {tm('target.clearBoth')}
          </Button>
        )}
      </form>
    </Sheet>
  );
}
