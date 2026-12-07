import { useTranslation } from 'react-i18next';
import { ChartLine } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { useProjectionRuns } from '@/hooks/use-projection-runs';
import { useCurrency } from '@/lib/currency';
import { EntityRow, EntityRows, RowChip } from '@/mobile/components/EntityRow';
import { LineSkeleton } from '@/mobile/components/LineSkeleton';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { overviewProjectionSub, OVERVIEW_PROJECTION_YEARS } from '@/mobile/lib/phone-projection';
import { WHOLE } from '@/mobile/lib/money-rule';
import { isCompactAmount } from '@/mobile/lib/stat-money';
import { routes } from '@/mobile/shell/routes';

/** No draft: the row reads the stored band, the query the screen shares. */
const NO_DRAFT: never[] = [];

/** Přehled's "Projekce" row (spec H3): the 20-year net worth in its sub line, a tap opens the screen. */
export function ProjectionRow() {
  const { t } = useTranslation('mobile');
  const { t: tc } = useTranslation('common');
  const { user } = useAuth();
  const { currencyCode } = useCurrency();
  const moneyText = useMoneyText();
  const { runs, isLoading } = useProjectionRuns({
    years: OVERVIEW_PROJECTION_YEARS,
    excludePersonalRealEstate: user?.excludePersonalRealEstate ?? false,
    draft: NO_DRAFT,
  });
  const reportCurrency = runs?.mid.currency ?? currencyCode;
  const sub = overviewProjectionSub({ isLoading, runs });
  return (
    <EntityRows>
      <EntityRow
        chip={
          <RowChip>
            <ChartLine strokeWidth={1.75} />
          </RowChip>
        }
        title={tc('nav.projection')}
        sub={
          sub.kind === 'loading' ? (
            <LineSkeleton />
          ) : sub.kind === 'amount' ? (
            t('overview.projection.sub', {
              amount: moneyText(
                sub.amount,
                reportCurrency,
                isCompactAmount(sub.amount) ? { compact: true, decimals: 1 } : WHOLE
              ),
            })
          ) : (
            t('overview.projection.subPlain')
          )
        }
        href={routes.projection}
        from={t('tabs.overview')}
        chevron
        wrap
      />
    </EntityRows>
  );
}
