import { useTranslation } from 'react-i18next';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import { useMainConvert } from '@/hooks/use-fx';
import { SAMPLE_ACCOUNTS, sampleAmount } from '@/utils/empty-previews';
import { cn } from '@/lib/utils';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

/** The empty Bank accounts page's picture: three sample accounts (spec B3). Static, never data. */
export function AccountsEmptyPreview() {
  const { t } = useTranslation('bank_accounts');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const { currencyCode } = useCurrency();
  const convert = useMainConvert();
  const toMain = (eur: number) => convert(eur, 'EUR');
  const nowSeconds = Math.floor(Date.now() / 1000);

  const money = (value: number | null, signed = false) =>
    value === null ? '—' : fmt.money(value, currencyCode, { decimals: 0, signed });

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('table.account')}</TableHead>
          <TableHead>{t('fields.currency')}</TableHead>
          <TableHead className="text-right">{t('fields.balance')}</TableHead>
          <TableHead className="text-right">{t('table.change30')}</TableHead>
          <TableHead className="text-right">{t('table.lastMovement')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {SAMPLE_ACCOUNTS.map((a) => {
          const change = sampleAmount(a.change30Eur, toMain);
          const lastMovement =
            a.lastMovementDaysAgo === 0
              ? tc('time.today')
              : a.lastMovementDaysAgo === 1
                ? tc('time.yesterday')
                : fmt.day(nowSeconds - a.lastMovementDaysAgo * 86_400, {
                    day: 'numeric',
                    month: 'short',
                  });
          return (
            <TableRow key={a.key}>
              <TableCell className="text-table font-650 text-ink">
                {t(`emptyPreview.sample.${a.key}`)}
              </TableCell>
              <TableCell>{currencyCode}</TableCell>
              <TableCell className="num text-right">
                {money(sampleAmount(a.balanceEur, toMain))}
              </TableCell>
              <TableCell
                className={cn(
                  'num text-right',
                  change !== null && (change < 0 ? 'text-loss' : 'text-gain')
                )}
              >
                {money(change, true)}
              </TableCell>
              <TableCell className="text-right text-ink-3">{lastMovement}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
