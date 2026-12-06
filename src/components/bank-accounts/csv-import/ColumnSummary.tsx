import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import type { CsvPreviewRow } from '@shared/schema';
import type { GuessRow } from './column-guess';
import { SURE_CONFIDENCE } from './column-guess';
import { ConfidenceMark } from './ColumnSelect';
import { formatPreviewAmount } from './import-config';

const SHOWN_ROWS = 3;
/** Below this a confidence is not worth showing (as in `suggestionConfidence`). */
const MARK_FROM = 0.7;

interface ColumnSummaryProps {
  rows: GuessRow[];
  previewRows: CsvPreviewRow[];
  previewLoading: boolean;
  accountCurrency: string | undefined;
  locale: string;
}

/**
 * The short columns step for a CSV no preset describes but whose columns were recognised (spec
 * 2026-12-06 C2, prototype scene "Import výpisu", step "map"): what was found, and the first few
 * rows as Moony would read them. "Edit columns" opens the full form.
 */
export function ColumnSummary({
  rows,
  previewRows,
  previewLoading,
  accountCurrency,
  locale,
}: ColumnSummaryProps) {
  const { t } = useTranslation('bank_accounts');
  const fmt = useFormat();
  const { currencyCode } = useCurrency();
  const sample = previewRows.filter((row) => row.status === 'ok').slice(0, SHOWN_ROWS);

  return (
    <div>
      <div className="flex items-center gap-3.5">
        <div className="grid size-11 shrink-0 place-items-center rounded-full bg-gain-soft text-gain">
          <Check className="size-[22px]" aria-hidden />
        </div>
        <div>
          <b className="text-body font-650 text-ink">{t('csvImport.guess.title')}</b>
          <small className="block text-caption text-ink-3">{t('csvImport.guess.lead')}</small>
        </div>
      </div>

      <dl className="mb-0 mt-4">
        {rows.map((row) => (
          <div
            key={row.field}
            className="grid grid-cols-[140px_minmax(0,1fr)_auto] items-center gap-3 border-b border-line-soft py-2 text-table"
          >
            <dt className="text-ink-3">{t(`csvImport.guess.fields.${row.field}`)}</dt>
            <dd className="m-0 min-w-0 font-600 text-ink [overflow-wrap:anywhere]">
              {t('csvImport.guess.column', { column: row.columns.join(', ') })}
            </dd>
            {row.confidence != null && row.confidence >= MARK_FROM ? (
              <ConfidenceMark
                confidence={{
                  level: row.confidence >= SURE_CONFIDENCE ? 'high' : 'medium',
                  percent: Math.round(row.confidence * 100),
                }}
              />
            ) : (
              <span />
            )}
          </div>
        ))}
      </dl>

      <div className="mb-1.5 mt-4 text-caption font-700 text-ink-2">
        {t('csvImport.guess.rows')}
      </div>
      <div className="rounded-r3 border border-line">
        {previewLoading
          ? Array.from({ length: SHOWN_ROWS }, (_, i) => (
              <div key={i} className="px-3 py-2">
                <Skeleton className="h-4" />
              </div>
            ))
          : sample.map((row) => {
              const amount = Number(row.amount);
              return (
                <div
                  key={row.line}
                  className="grid grid-cols-[90px_minmax(0,1fr)_auto] gap-3 border-b border-line-soft px-3 py-2 text-table last:border-b-0"
                >
                  <span className="text-ink-3 num">
                    {row.bookingDate != null ? fmt.day(row.bookingDate) : '—'}
                  </span>
                  <span className="min-w-0 truncate text-ink">
                    {row.counterparty ?? row.description ?? '—'}
                  </span>
                  <span
                    className={cn(
                      'whitespace-nowrap text-right font-600 num',
                      amount > 0 ? 'text-gain' : 'text-ink'
                    )}
                  >
                    {formatPreviewAmount(
                      row.amount,
                      row.currency ?? accountCurrency,
                      locale,
                      currencyCode
                    )}
                  </span>
                </div>
              );
            })}
      </div>
    </div>
  );
}
