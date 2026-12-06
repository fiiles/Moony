import { useTranslation } from 'react-i18next';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import { useMainConvert } from '@/hooks/use-fx';
import { SAMPLE_POSITIONS, sampleAmount } from '@/utils/empty-previews';
import { cn } from '@/lib/utils';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

/** The empty Stocks page's picture: four sample positions (spec B3). Static, never data. */
export function StocksEmptyPreview() {
  const { t } = useTranslation('stocks');
  const fmt = useFormat();
  const { currencyCode } = useCurrency();
  const convert = useMainConvert();

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('table.investment')}</TableHead>
          <TableHead className="text-right">{t('table.quantity')}</TableHead>
          <TableHead className="text-right">{t('table.marketValue')}</TableHead>
          <TableHead className="text-right">{t('table.return')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {SAMPLE_POSITIONS.map((p, i) => {
          const value = sampleAmount(p.valueEur, (eur) => convert(eur, 'EUR'));
          return (
            <TableRow key={p.ticker}>
              <TableCell>
                <div className="flex items-center gap-3">
                  <span
                    className={cn(
                      'grid size-7 shrink-0 place-items-center rounded-[8px] text-micro font-650 text-ink-inverse',
                      i % 2 === 0 ? 'bg-s1' : 'bg-s2'
                    )}
                  >
                    {p.monogram}
                  </span>
                  <div>
                    <div className="text-table font-650 text-ink">{p.name}</div>
                    <div className="text-micro text-ink-4">
                      {p.ticker} · {p.quantity}
                    </div>
                  </div>
                </div>
              </TableCell>
              <TableCell className="num text-right">{fmt.number(p.quantity)}</TableCell>
              <TableCell className="num text-right">
                {value === null ? '—' : fmt.money(value, currencyCode, { decimals: 0 })}
              </TableCell>
              <TableCell className="num text-right text-gain">
                {fmt.percent(p.returnRatio, 1, { signed: true })}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
