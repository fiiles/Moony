import { useTranslation } from 'react-i18next';
import { InstrumentChip } from './InstrumentChip';
import { Plus, Target } from 'lucide-react';
import type { WatchedStockRow } from '@shared/schema';
import { useFormat } from '@/lib/use-format';
import {
  dayChange,
  SESSION_DAY_FORMAT,
  sessionDayBeforeToday,
  watchTargets,
} from '@/utils/stock-monitor';
import { EntityRow } from '@/mobile/components/EntityRow';
import { RowMenuItem } from '@/mobile/components/RowMenu';
import { useOpenWithIntent } from '@/mobile/hooks/use-row-intent';
import { priceOf, watchPriceText } from '@/mobile/lib/watch-detail';
import { watchPath } from '@/mobile/shell/routes';
import { ChangeLine } from './ChangeLine';
import { RowBadge } from '@/mobile/components/RowBadge';

/**
 * A watched stock (spec §8.8, prototype frame 11): the ticker with its name, the price in the
 * stock's own currency and the change since yesterday's close ("▲ 1,2 % dnes"). Each target is a
 * badge after the ticker, the buy target first — "↓ 170" (no currency: the price at the right
 * carries it) while it waits, "↓ dosažen" once the
 * price has reached it (spec 2026-12-18-watch-buy-sell-targets-design) — and nothing without one. A tap opens the watch detail; the long press's menu opens it
 * with the target sheet or the buy dialog (README §13, Gestures).
 *
 * The prices are Yahoo's public numbers, native and never converted.
 */
export function WatchedRow({ row }: { row: WatchedStockRow }) {
  const { t } = useTranslation('mobile');
  const { t: tm } = useTranslation('stockMonitor');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const openWith = useOpenWithIntent();
  const path = watchPath(row.ticker);
  const currency = row.currency ?? '';

  const current = priceOf(row.currentPrice);
  const move = dayChange(row.currentPrice, row.previousClose);
  const day = sessionDayBeforeToday(row.priceDate);
  const targets = watchTargets(current, row.buyTargetPrice, row.sellTargetPrice);

  return (
    <EntityRow
      chip={<InstrumentChip ticker={row.ticker} type="stock" />}
      title={
        <>
          {row.ticker}
          {targets.map((target) => (
            <RowBadge key={target.kind}>
              {target.reached
                ? t(
                    target.kind === 'buy' ? 'wealth.stocks.buyReached' : 'wealth.stocks.sellReached'
                  )
                : t(
                    target.kind === 'buy' ? 'wealth.stocks.buyTarget' : 'wealth.stocks.sellTarget',
                    {
                      // Short, as the prototype has it: the price at the right carries the currency
                      price: fmt.number(target.price, { maximumFractionDigits: 2 }),
                    }
                  )}
            </RowBadge>
          ))}
        </>
      }
      sub={row.shortName ?? row.longName ?? ''}
      value={current === null ? '—' : watchPriceText(fmt, current, currency)}
      valueSub={
        move !== null ? (
          <ChangeLine
            change={{ delta: move.abs, ratio: move.pct / 100 }}
            currency={currency}
            trail={day === null ? t('wealth.stocks.dayChange') : fmt.day(day, SESSION_DAY_FORMAT)}
          />
        ) : undefined
      }
      href={path}
      menu={{
        label: tc('mobile:labelValue', { label: tc('labels.actions'), value: row.ticker }),
        children: (
          <>
            <RowMenuItem onSelect={() => openWith(path, 'target')}>
              <Target strokeWidth={1.75} aria-hidden />
              {tm(targets.length === 0 ? 'actions.setTargets' : 'actions.editTargets')}
            </RowMenuItem>
            <RowMenuItem onSelect={() => openWith(path, 'buy')}>
              <Plus strokeWidth={1.75} aria-hidden />
              {tc('buttons.buy')}
            </RowMenuItem>
          </>
        ),
      }}
    />
  );
}
