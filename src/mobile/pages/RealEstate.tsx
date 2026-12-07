import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { ArrowUp, House } from 'lucide-react';
import { recordCurrency } from '@shared/currencies';
import { useAuth } from '@/hooks/use-auth';
import { useNetWorthOverview } from '@/hooks/use-net-worth-overview';
import { useFormat } from '@/lib/use-format';
import { amountOf } from '@/utils/positions';
import { LoadError } from '@/mobile/components/LoadError';
import { EntityRow, EntityRows, RowChip } from '@/mobile/components/EntityRow';
import { RowBadge } from '@/mobile/components/RowBadge';
import { RowMenuItem } from '@/mobile/components/RowMenu';
import { RowsSkeleton } from '@/mobile/components/RowsSkeleton';
import { ScaledConversionNote } from '@/mobile/components/Scaled';
import { SectionHead } from '@/mobile/components/SectionHead';
import { useApprox } from '@/mobile/hooks/use-approx';
import { useBack } from '@/mobile/hooks/use-back';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { useOpenWithIntent } from '@/mobile/hooks/use-row-intent';
import { useWealthProperties } from '@/mobile/hooks/use-wealth';
import { shortDayOptions } from '@/mobile/lib/format-day';
import { leavesRealEstatePage } from '@/mobile/lib/wealth-cards';
import { NavTextButton } from '@/mobile/shell/NavBar';
import { propertyPath, routes } from '@/mobile/shell/routes';
import { Screen } from '@/mobile/shell/Screen';

/** Whole amounts: Majetek shows no decimals. */
const WHOLE = { decimals: 0 } as const;

/**
 * Nemovitosti, the class page of Majetek (spec H1; pushed from the card when there is more than one
 * property): a row per property at its own market price, with "≈" its worth in the main currency
 * under it when the price is in another one (README §13; it takes the place of the last
 * revaluation's day); the section's number is the converted total. A long press on a row opens the
 * property's revaluation.
 */
export default function RealEstate() {
  const { t } = useTranslation('mobile');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const approx = useApprox();
  const openWith = useOpenWithIntent();
  const back = useBack(routes.wealth);
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  // Only the properties and the net-worth totals: no other class's query is started here
  const {
    rows: properties,
    loading: propertiesLoading,
    failed: propertiesFailed,
    retry,
  } = useWealthProperties();
  const overview = useNetWorthOverview('30D');
  const { reportCurrency, display } = overview;
  const valueUnknown = overview.portfolioMetrics?.totalRealEstate === null;
  const empty = leavesRealEstatePage(propertiesLoading, propertiesFailed, properties.length);
  // A stale link: nothing to show, back to Majetek (replacing this screen, not pushing)
  useEffect(() => {
    if (empty) setLocation(routes.wealth, { replace: true, state: window.history.state });
  }, [empty, setLocation]);
  const excludePersonal = user?.excludePersonalRealEstate ?? false;

  return (
    <Screen
      title={t('wealth.sections.realEstate')}
      large
      leading={<NavTextButton label={t('tabs.wealth')} onClick={back} chevron />}
    >
      <ScaledConversionNote
        quality={overview.fxQuality}
        currency={reportCurrency}
        className="mx-0.5 mb-3.5"
      />
      {empty ? null : propertiesFailed ? (
        <LoadError message={t('loadError.detail')} onRetry={retry} />
      ) : propertiesLoading ? (
        <section aria-busy="true">
          <SectionHead title={t('wealth.sections.realEstate')} />
          <RowsSkeleton count={1} />
        </section>
      ) : (
        <section>
          <SectionHead
            title={t('wealth.sections.realEstate')}
            note={valueUnknown ? '—' : moneyText(display.realEstate, reportCurrency, WHOLE)}
          />
          <EntityRows>
            {properties.map(({ property, change }) => {
              // A personal residence the profile leaves out of net worth is not in the hero nor in
              // the section's number: the row stays, and says so (the desktop's badge and wording)
              const excluded = excludePersonal && property.type === 'personal';
              const price = amountOf(property.marketPrice);
              const priceCurrency = recordCurrency(property.marketPriceCurrency);
              const rent = amountOf(property.monthlyRent) ?? 0;
              // One fact (C1): the rent when there is one (it says the property earns), else its kind
              const sub =
                rent > 0
                  ? t('wealth.realEstate.rent', {
                      amount: t('period.month', {
                        amount: moneyText(
                          rent,
                          recordCurrency(property.monthlyRentCurrency),
                          WHOLE
                        ),
                      }),
                    })
                  : t(
                      `wealth.realEstate.${property.type === 'personal' ? 'personal' : 'investment'}`
                    );
              return (
                <EntityRow
                  key={property.id}
                  chip={
                    <RowChip>
                      <House strokeWidth={1.75} />
                    </RowChip>
                  }
                  title={
                    excluded ? (
                      <span className="flex min-w-0 items-center">
                        <span className="min-w-0 truncate">{property.name}</span>
                        <RowBadge className="flex-none">{t('realEstate:table.excluded')}</RowBadge>
                      </span>
                    ) : (
                      property.name
                    )
                  }
                  sub={sub}
                  // The property's own price in its own currency; the section's number is the converted total
                  value={price === null ? '—' : moneyText(price, priceCurrency, WHOLE)}
                  // "≈" first; else the day of the last valuation, said as such (D24) — its change
                  // is on the detail
                  valueSub={
                    (price === null ? undefined : approx(price, priceCurrency)) ??
                    (change
                      ? t('wealth.realEstate.revaluedOn', {
                          date: fmt.day(change.day, shortDayOptions(change.day)),
                        })
                      : undefined)
                  }
                  href={propertyPath(property.id)}
                  // The property's revaluation, opened on the property (README §13, Gestures)
                  menu={{
                    label: tc('mobile:labelValue', {
                      label: tc('labels.actions'),
                      value: property.name,
                    }),
                    children: (
                      <RowMenuItem onSelect={() => openWith(propertyPath(property.id), 'revalue')}>
                        <ArrowUp strokeWidth={1.75} aria-hidden />
                        {t('realEstate:actions.revalue')}
                      </RowMenuItem>
                    ),
                  }}
                />
              );
            })}
          </EntityRows>
        </section>
      )}
    </Screen>
  );
}
