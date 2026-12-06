import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useFoldNaming } from '@/hooks/use-fold-naming';
import {
  ArrowUp,
  Bitcoin,
  Briefcase,
  FileText,
  Gem,
  House,
  Landmark,
  Plus,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import { recordCurrency } from '@shared/currencies';
import { useAuth } from '@/hooks/use-auth';
import { useNetWorthOverview } from '@/hooks/use-net-worth-overview';
import { useFormat } from '@/lib/use-format';
import { CHART_PERIODS } from '@/utils/period';
import { amountOf } from '@/utils/positions';
import { Button } from '@/components/ui/button';
import { LoadError } from '@/mobile/components/LoadError';
import { ScaledConversionNote, ScaledEmptyState } from '@/mobile/components/Scaled';
import { EntityRow, EntityRows, RowChip } from '@/mobile/components/EntityRow';
import { RowBadge } from '@/mobile/components/RowBadge';
import { RowMenuItem } from '@/mobile/components/RowMenu';
import { Hero } from '@/mobile/components/Hero';
import { HistoryStatusNote } from '@/mobile/components/HistoryStatusNote';
import { Money } from '@/mobile/components/Money';
import { SectionHead } from '@/mobile/components/SectionHead';
import { SubFacts } from '@/mobile/components/SubFacts';
import { AddAssetMenu, type AddKind } from '@/mobile/components/wealth/AddAssetMenu';
import { AllocationBar } from '@/mobile/components/wealth/AllocationBar';
import { ChangeLine } from '@/mobile/components/wealth/ChangeLine';
import { useApprox } from '@/mobile/hooks/use-approx';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { useRefetchShown } from '@/mobile/hooks/use-refetch-shown';
import { useChartRange } from '@/hooks/use-chart-range';
import { useOpenWithIntent } from '@/mobile/hooks/use-row-intent';
import { useWealth, type WealthData } from '@/mobile/hooks/use-wealth';
import { changeSinceDayOptions, periodChange } from '@/mobile/lib/change';
import { shortDayOptions } from '@/mobile/lib/format-day';
import {
  ALLOCATION_ORDER,
  allocationInput,
  classRowState,
  type InvestmentClass,
  type WealthClass,
} from '@/mobile/lib/wealth-rows';
import { NavIconButton } from '@/mobile/shell/NavBar';
import { propertyPath, routes } from '@/mobile/shell/routes';
import { LockButton } from '@/mobile/shell/LockButton';
import { Screen } from '@/mobile/shell/Screen';
import { LineSkeleton } from '@/mobile/components/LineSkeleton';

/** Whole amounts: Majetek shows no decimals. */
const WHOLE = { decimals: 0 } as const;

/** What differs between the four investment classes: the chip, where a row leads, what its empty row adds. */
const INVESTMENT_ROWS: Record<
  InvestmentClass,
  { icon: LucideIcon; href: string; add: AddKind | null }
> = {
  investments: { icon: TrendingUp, href: routes.stocks, add: null },
  crypto: { icon: Bitcoin, href: routes.cryptoList, add: 'crypto' },
  bonds: { icon: FileText, href: routes.bondsList, add: 'bond' },
  otherAssets: { icon: Gem, href: routes.otherAssetsList, add: 'asset' },
};

/**
 * Majetek tab root (spec §8.8, prototype frame 10): the Aktiva hero with its line over the picked
 * period (the class rows keep their 30-day change) and the allocation bar, then
 * what is owned as rows — Investice (a row per class the menu preference leaves in), Nemovitosti
 * and a last section Hotovost whose one row opens Finance — so the rows add up to the hero. Assets
 * only: loans and policies live on Finance. The trailing `+` is the typed add menu.
 */
export default function Wealth() {
  const { t } = useTranslation('mobile');
  const { t: td } = useTranslation('dashboard');
  const fold = useFoldNaming();
  const fmt = useFormat();
  // Money as text where a string is needed, <Money> elsewhere
  const moneyText = useMoneyText();
  const wealth = useWealth();
  // A pull from the top reads again what Majetek shows (spec §8.8)
  const refetchShown = useRefetchShown();
  const [addKind, setAddKind] = useState<AddKind | null>(null);
  const { overview, reportCurrency, classes, isLoading } = wealth;
  const [period, setPeriod] = useChartRange('wealth');
  // The hero's own period (the rows keep their 30-day change); at 30 days it is the same query as theirs
  const hero = useNetWorthOverview(period);
  const { display, unknown } = overview;

  const money = (value: number) => moneyText(value, reportCurrency, WHOLE);

  // The change over the picked period: "za 30 dní", or "od 3. 10." when the history is shorter
  // than that — as Přehled says it
  const assetsChange =
    hero.hasHistory && !unknown.assets ? periodChange(display.assets, hero.oldest?.assets) : null;
  const changeLabel =
    hero.shortHistoryBase === null
      ? t(`dashboard:changePeriod.${period}`)
      : td('changeSince', {
          date: fmt.day(hero.shortHistoryBase, changeSinceDayOptions(hero.shortHistoryBase)),
        });

  // The bar shows the hero's total, so every class counts, also one hidden from the rows
  const byClass = <T,>(pick: (cls: WealthClass) => T) =>
    Object.fromEntries(ALLOCATION_ORDER.map((cls) => [cls, pick(cls)])) as Record<WealthClass, T>;
  const segments = allocationInput(
    byClass((cls) => classes[cls].value),
    byClass((cls) => classes[cls].unknown),
    byClass((cls) => td(`cards.${cls}`))
  );

  return (
    <Screen
      onRefresh={refetchShown}
      title={t('tabs.wealth')}
      large
      leading={<LockButton />}
      subtitle={t('wealth.subtitle')}
      trailing={
        <AddAssetMenu
          trigger={
            <NavIconButton aria-label={t('wealth.add.label')}>
              <Plus strokeWidth={1.75} aria-hidden />
            </NavIconButton>
          }
          open={addKind}
          onOpenChange={setAddKind}
        />
      }
    >
      {isLoading ? (
        <WealthSkeleton />
      ) : overview.metricsError ? (
        // A failed load is not "no assets yet" (audit C6)
        <LoadError message={t('loadError.wealth')} />
      ) : overview.isEmptyPortfolio ? (
        <EmptyWealth />
      ) : (
        <>
          {/* Amounts the backend could not convert into the report currency (left out) */}
          <ScaledConversionNote
            quality={overview.fxQuality}
            currency={reportCurrency}
            className="mx-0.5 mb-3.5"
          />
          <Hero
            // The total-assets word of the tile on Přehled (B3: in German not the tab's "Vermögen")
            label={t('stat.assets')}
            value={unknown.assets ? null : display.assets}
            formatValue={money}
            change={
              assetsChange
                ? {
                    ratio: assetsChange.ratio ?? 0,
                    text: (
                      <>
                        <Money
                          value={assetsChange.delta}
                          currency={reportCurrency}
                          options={{ signed: true, ...WHOLE }}
                        />{' '}
                        {changeLabel}
                        {wealth.movesWithRates && ` · ${t('money.inclFx')}`}
                      </>
                    ),
                  }
                : undefined
            }
            note={unknown.assets ? undefined : t('overview.stats.noHistory')}
            period={period}
            periods={CHART_PERIODS}
            onPeriodChange={setPeriod}
            points={hero.assetPoints}
            zeroBaseline={period === 'All'}
            chartLabel={t('wealth.assetsTrendLabel')}
          >
            {/* A rebuild running, or a copied history not yet recalculated here (spec 2026-12-05) */}
            <HistoryStatusNote />
            <AllocationBar
              segments={segments}
              fold={fold}
              formatPercent={(ratio) => fmt.percent(ratio, 0)}
              formatValue={money}
            />
          </Hero>
          <InvestmentSection wealth={wealth} onAdd={setAddKind} />
          <PropertySection wealth={wealth} />
          <CashSection wealth={wealth} />
        </>
      )}
    </Screen>
  );
}

/** Investice (spec §8.8): a row per visible class; the section's number is their sum. */
function InvestmentSection({
  wealth,
  onAdd,
}: {
  wealth: WealthData;
  onAdd: (kind: AddKind) => void;
}) {
  const { t } = useTranslation('mobile');
  const { t: td } = useTranslation('dashboard');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const { reportCurrency, classes, visible } = wealth;
  if (visible.length === 0) return null;

  const money = (value: number) => moneyText(value, reportCurrency, WHOLE);
  const known = visible.filter((cls) => !classes[cls].unknown);
  const total = known.reduce((sum, cls) => sum + classes[cls].value, 0);

  const title = (cls: InvestmentClass) =>
    cls === 'investments' ? t('stocks:title') : td(`cards.${cls}`);
  // The count stays; the names after it show whole or are left to the list one tap away (C1)
  const positions = (count: number, tickers: string) => (
    <SubFacts mode="drop" lead={t('stocks:summary.positions', { count })} tail={tickers} />
  );

  const rowFor = (cls: InvestmentClass) => {
    const { icon: Icon, href, add } = INVESTMENT_ROWS[cls];
    const { value, unknown, change } = classes[cls];
    const { records, loading } = wealth[cls === 'investments' ? 'stocks' : cls];
    // Until the class's list has answered, its row is held, not empty (E1): the total is the
    // hero's, the count and names stand in outline
    const state = classRowState({ records, value, unknown, loading });
    const common = {
      chip: (
        <RowChip>
          <Icon strokeWidth={1.75} />
        </RowChip>
      ),
      title: title(cls),
      chevron: true,
    };

    // No record of the class at all: a row that leads to adding the first one (stocks keep their
    // page, which has the empty state). A class with only closed records keeps its list.
    if (state === 'empty') {
      return (
        <EntityRow
          key={cls}
          {...common}
          sub={t('wealth.empty.class')}
          href={add === null ? href : undefined}
          onClick={add === null ? undefined : () => onAdd(add)}
        />
      );
    }

    // Held, but nothing converted: "—", and no change that would be measured against nothing
    const shown = state === 'unknown' ? '—' : money(value);
    // The 30-day share alone: the period is said once, in the section head (D23); the position
    // rows one screen down show the gain since purchase
    const changeLine = change ? (
      <ChangeLine
        change={change}
        currency={reportCurrency}
        trail={null}
        srLabel={t('dashboard:changePeriod.30D')}
      />
    ) : undefined;
    let sub: ReactNode;
    let valueSub: ReactNode;
    if (loading) {
      sub = <LineSkeleton />;
      valueSub = changeLine;
    } else
      switch (cls) {
        case 'investments':
          sub = positions(wealth.stocks.count, wealth.stocks.tickers);
          valueSub = changeLine;
          break;
        case 'crypto':
          sub = positions(wealth.crypto.count, wealth.crypto.tickers);
          valueSub = changeLine;
          break;
        case 'bonds': {
          const { count, nearestMaturity, yearlyCoupon } = wealth.bonds;
          sub = (
            <SubFacts
              mode="drop"
              lead={t('wealth.bonds.count', { count })}
              tail={
                nearestMaturity !== null &&
                t('wealth.bonds.nearest', {
                  month: fmt.monthInSentence(new Date(nearestMaturity * 1000)),
                })
              }
            />
          );
          valueSub =
            yearlyCoupon > 0
              ? t('wealth.bonds.coupon', {
                  amount: t('period.year', { amount: money(yearlyCoupon) }),
                })
              : undefined;
          break;
        }
        case 'otherAssets': {
          const { count, names, valuedAt } = wealth.otherAssets;
          sub = (
            <SubFacts mode="drop" lead={t('wealth.otherAssets.count', { count })} tail={names} />
          );
          valueSub =
            valuedAt !== null
              ? t('wealth.otherAssets.valuedOn', {
                  date: fmt.day(valuedAt, shortDayOptions(valuedAt)),
                })
              : undefined;
          break;
        }
      }
    return (
      <EntityRow
        key={cls}
        {...common}
        sub={sub}
        value={shown}
        valueSub={state === 'unknown' ? undefined : valueSub}
        href={href}
      />
    );
  };

  return (
    <section>
      <SectionHead
        title={t('wealth.sections.investments')}
        note={known.length > 0 ? money(total) : '—'}
        caption={visible.some((cls) => classes[cls].change) ? t('wealth.changeCaption') : undefined}
      />
      <EntityRows>{visible.map(rowFor)}</EntityRows>
    </section>
  );
}

/**
 * Nemovitosti: a row per property at its own market price, with "≈" its worth in the main currency
 * under it when the price is in another one (README §13; it takes the place of the last
 * revaluation's change); the section's number is the converted total.
 */
function PropertySection({ wealth }: { wealth: WealthData }) {
  const { t } = useTranslation('mobile');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const approx = useApprox();
  const openWith = useOpenWithIntent();
  const { user } = useAuth();
  const { reportCurrency, classes, properties, propertiesLoading } = wealth;
  if (!(user?.menuPreferences?.realEstate ?? true)) return null;
  // While the list is read, a section the hero says holds something stands in outline (E1)
  if (propertiesLoading) {
    return classes.realEstate.value > 0 || classes.realEstate.unknown ? (
      <section aria-busy="true">
        <SectionHead title={t('wealth.sections.realEstate')} />
        <RowsSkeleton count={1} />
      </section>
    ) : null;
  }
  if (properties.length === 0) return null;
  const excludePersonal = user?.excludePersonalRealEstate ?? false;

  return (
    <section>
      <SectionHead
        title={t('wealth.sections.realEstate')}
        note={
          classes.realEstate.unknown
            ? '—'
            : moneyText(classes.realEstate.value, reportCurrency, WHOLE)
        }
      />
      <EntityRows>
        {properties.map(({ property, change }) => {
          // A personal residence the profile leaves out of net worth is not in the hero nor in the
          // section's number: the row stays, and says so (the desktop's badge and wording)
          const excluded = excludePersonal && property.type === 'personal';
          const price = amountOf(property.marketPrice);
          const priceCurrency = recordCurrency(property.marketPriceCurrency);
          const rent = amountOf(property.monthlyRent) ?? 0;
          // One fact (C1): the rent when there is one (it says the property earns), else its kind
          const sub =
            rent > 0
              ? t('wealth.realEstate.rent', {
                  amount: t('period.month', {
                    amount: moneyText(rent, recordCurrency(property.monthlyRentCurrency), WHOLE),
                  }),
                })
              : t(`wealth.realEstate.${property.type === 'personal' ? 'personal' : 'investment'}`);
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
              // "≈" first; else the day of the last valuation, said as such (D24) — its change is
              // on the detail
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
  );
}

/** Hotovost: the one row of the cash on accounts, which opens the Finance tab. */
function CashSection({ wealth }: { wealth: WealthData }) {
  const { t } = useTranslation('mobile');
  const moneyText = useMoneyText();
  const { reportCurrency, classes, cash } = wealth;
  const { value, unknown, change } = classes.savings;
  const shown = unknown ? '—' : moneyText(value, reportCurrency, WHOLE);

  return (
    <section>
      <SectionHead
        title={t('wealth.sections.cash')}
        note={shown}
        caption={change ? t('wealth.changeCaption') : undefined}
      />
      <EntityRows>
        <EntityRow
          chip={
            <RowChip>
              <Landmark strokeWidth={1.75} />
            </RowChip>
          }
          title={t('wealth.cash.title')}
          sub={cash.loading ? <LineSkeleton /> : t('upkeep.accounts', { count: cash.accounts })}
          value={shown}
          // The same 30 days as the investment rows, said in the section head (D23)
          valueSub={
            change ? (
              <ChangeLine
                change={change}
                currency={reportCurrency}
                trail={null}
                srLabel={t('dashboard:changePeriod.30D')}
              />
            ) : undefined
          }
          href={routes.finance}
        />
      </EntityRows>
    </section>
  );
}

/** A brand-new profile: the empty state with the typed add menu as its one action. */
function EmptyWealth() {
  const { t } = useTranslation('mobile');
  return (
    <ScaledEmptyState
      icon={<Briefcase />}
      title={t('wealth.empty.title')}
      description={t('wealth.empty.description')}
      className="px-5 py-10"
      action={
        <AddAssetMenu
          trigger={
            <Button className="h-auto min-h-12 w-full whitespace-normal rounded-[10px] py-3 text-m-row">
              <Plus aria-hidden />
              {t('wealth.add.label')}
            </Button>
          }
        />
      }
    />
  );
}

/** Rows in outline: a card of `count` rows, as a section stands while its list is read. */
function RowsSkeleton({ count }: { count: number }) {
  return (
    <div
      aria-hidden
      className="mb-3.5 overflow-hidden rounded-r4 border border-line bg-paper shadow-e1"
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex min-h-[60px] items-center gap-3 px-3.5 py-2.5">
          <div className="skeleton size-9 flex-none rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-3.5 w-2/5" />
            <div className="skeleton mt-2 h-3 w-3/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** While the metrics settle: the hero and three rows in outline. */
function WealthSkeleton() {
  return (
    <div aria-hidden>
      <div className="mb-3.5 rounded-r4 border border-line bg-paper px-4 pb-3.5 pt-4 shadow-e1">
        <div className="skeleton h-3 w-24" />
        <div className="skeleton mt-3 h-9 w-56" />
        <div className="skeleton mt-3 h-3 w-40" />
        <div className="skeleton mt-4 h-2 w-full" />
      </div>
      <RowsSkeleton count={3} />
    </div>
  );
}
