import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Briefcase, Plus } from 'lucide-react';
import { todayUtcDay } from '@shared/calculations';
import { useAuth } from '@/hooks/use-auth';
import { useNetWorthOverview } from '@/hooks/use-net-worth-overview';
import { useFormat } from '@/lib/use-format';
import { CHART_PERIODS } from '@/utils/period';
import { areasFromPreferences } from '@/utils/tracked-areas';
import { Button } from '@/components/ui/button';
import { LoadError } from '@/mobile/components/LoadError';
import { ScaledConversionNote, ScaledEmptyState } from '@/mobile/components/Scaled';
import { CLASS_ICON } from '@/mobile/components/class-icons';
import { ClassChip, EntityTile, EntityTiles } from '@/mobile/components/EntityTile';
import { Hero } from '@/mobile/components/Hero';
import { HistoryStatusNote } from '@/mobile/components/HistoryStatusNote';
import { LineSkeleton } from '@/mobile/components/LineSkeleton';
import { Money } from '@/mobile/components/Money';
import { RowsSkeleton } from '@/mobile/components/RowsSkeleton';
import { AddAssetMenu, type AddKind } from '@/mobile/components/wealth/AddAssetMenu';
import { ChangeLine } from '@/mobile/components/wealth/ChangeLine';
import { ClassBar } from '@/mobile/components/wealth/ClassBar';
import { usePropertyMenu } from '@/mobile/hooks/use-property-menu';
import { useListText } from '@/mobile/hooks/use-list-text';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { useRefetchShown } from '@/mobile/hooks/use-refetch-shown';
import { useChartRange } from '@/hooks/use-chart-range';
import { useWealth, type WealthData } from '@/mobile/hooks/use-wealth';
import { changeSinceDayOptions, periodChange } from '@/mobile/lib/change';
import { shortDayOptions } from '@/mobile/lib/format-day';
import { WHOLE } from '@/mobile/lib/money-rule';
import {
  CLASS_COLOR,
  realEstateCardHref,
  shownWealthCards,
  wealthBarSegments,
  wealthTileFact,
} from '@/mobile/lib/wealth-tiles';
import {
  ALLOCATION_ORDER,
  classRowState,
  type InvestmentClass,
  type WealthClass,
} from '@/mobile/lib/wealth-rows';
import { NavIconButton } from '@/mobile/shell/NavBar';
import { routes } from '@/mobile/shell/routes';
import { LockButton } from '@/mobile/shell/LockButton';
import { Screen } from '@/mobile/shell/Screen';
import { SettingsButton } from '@/mobile/shell/SettingsButton';

/** How long a tile the bar sent the eye to stays marked. */
const FLASH_MS = 1400;

/** What differs between the classes: where a tile leads and what an empty one adds. */
const INVESTMENT_TARGETS: Record<InvestmentClass, { href: string; add: AddKind | null }> = {
  investments: { href: routes.stocks, add: null },
  crypto: { href: routes.cryptoList, add: 'crypto' },
  bonds: { href: routes.bondsList, add: 'bond' },
  otherAssets: { href: routes.otherAssetsList, add: 'asset' },
};

/**
 * Majetek tab root (spec §8.8, H1; tiles: owner's pick B, 8. 12.): the "Celková aktiva" hero with
 * its line over the picked period and the class bar with its tappable legend (a tap scrolls to the
 * class's tile and flashes it), then one tile per class in the app's order — Akcie, Krypto,
 * Dluhopisy, Ostatní aktiva, Nemovitosti, Hotovost — each a name, one number and one labelled key
 * figure; the detail is one tap further (Nemovitosti: the properties, on their own page). Assets
 * only: loans and policies live on Finance. The trailing `+` is the typed add menu.
 */
export default function Wealth() {
  const { t } = useTranslation('mobile');
  const { t: td } = useTranslation('dashboard');
  const fmt = useFormat();
  // Money as text where a string is needed, <Money> elsewhere
  const moneyText = useMoneyText();
  const wealth = useWealth();
  // A pull from the top reads again what Majetek shows (spec §8.8)
  const refetchShown = useRefetchShown();
  const [addKind, setAddKind] = useState<AddKind | null>(null);
  const [flashed, setFlashed] = useState<WealthClass | null>(null);
  const { overview, reportCurrency, classes, isLoading } = wealth;
  const [period, setPeriod] = useChartRange('wealth');
  // The hero's own period; at 30 days it is the same query as the classes' change
  const hero = useNetWorthOverview(period);
  const { display, unknown } = overview;

  useEffect(() => {
    if (flashed === null) return;
    const timer = window.setTimeout(() => setFlashed(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashed]);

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

  // The bar shows the hero's total, so every class counts, also one without a tile
  const byClass = <T,>(pick: (cls: WealthClass) => T) =>
    Object.fromEntries(ALLOCATION_ORDER.map((cls) => [cls, pick(cls)])) as Record<WealthClass, T>;
  const segments = wealthBarSegments(
    byClass((cls) => classes[cls].value),
    byClass((cls) => classes[cls].unknown),
    byClass((cls) => (cls === 'investments' ? t('stocks:title') : td(`cards.${cls}`)))
  );

  // A class without a tile (hidden by a preference) has nothing to scroll to: the tap does nothing
  const flashTile = (cls: WealthClass) => {
    const tile = document.getElementById(`wealth-tile-${cls}`);
    if (!tile) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    tile.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
    setFlashed(cls);
  };

  return (
    <Screen
      onRefresh={refetchShown}
      title={t('tabs.wealth')}
      large
      leading={<LockButton />}
      subtitle={t('wealth.subtitle')}
      trailing={
        <>
          <AddAssetMenu
            trigger={
              <NavIconButton aria-label={t('wealth.add.label')}>
                <Plus strokeWidth={1.75} aria-hidden />
              </NavIconButton>
            }
            open={addKind}
            onOpenChange={setAddKind}
          />
          <SettingsButton from={t('tabs.wealth')} />
        </>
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
            <ClassBar
              segments={segments}
              formatPercent={(ratio) => fmt.percent(ratio, 0)}
              formatValue={money}
              onSegment={flashTile}
            />
          </Hero>
          <WealthTiles wealth={wealth} flashed={flashed} onAdd={setAddKind} />
        </>
      )}
    </Screen>
  );
}

/**
 * One tile per class (owner's pick B, 8. 12.), in the app's order, filtered by what the profile
 * tracks: the name, the number and one labelled key figure — stocks, crypto and cash how they
 * moved in 30 days, bonds the next payment, other assets how many and which, real estate the
 * owner's share.
 */
function WealthTiles({
  wealth,
  flashed,
  onAdd,
}: {
  wealth: WealthData;
  flashed: WealthClass | null;
  onAdd: (kind: AddKind) => void;
}) {
  const { t } = useTranslation('mobile');
  const { t: td } = useTranslation('dashboard');
  const fmt = useFormat();
  const list = useListText();
  const moneyText = useMoneyText();
  const { user } = useAuth();
  const propertyMenu = usePropertyMenu();
  const { reportCurrency, classes, overview } = wealth;

  const shown = shownWealthCards({
    visible: wealth.visible,
    realEstateOn: user?.menuPreferences?.realEstate ?? true,
    hasProperty: wealth.properties.length > 0,
    propertiesFailed: wealth.propertiesFailed,
    propertiesLoading: wealth.propertiesLoading,
    realEstateValue: classes.realEstate.value,
    realEstateUnknown: classes.realEstate.unknown,
    accountsOn: areasFromPreferences(user?.menuPreferences).accounts,
  });
  const money = (value: number) => moneyText(value, reportCurrency, WHOLE);
  // The 30-day change of a class: the overview's oldest day of the last 30 (or of a shorter history)
  const change30 = (cls: WealthClass) =>
    overview.hasHistory && !classes[cls].unknown
      ? periodChange(classes[cls].value, overview.oldest?.[cls])
      : null;
  const changeLabel =
    overview.shortHistoryBase === null
      ? td('changePeriod.30D')
      : td('changeSince', {
          date: fmt.day(
            overview.shortHistoryBase,
            changeSinceDayOptions(overview.shortHistoryBase)
          ),
        });
  const day = (sec: number) => fmt.day(sec, shortDayOptions(sec));

  const tileFor = (cls: WealthClass) => {
    const Icon = CLASS_ICON[cls];
    const { value, unknown } = classes[cls];
    // Until the class's list has answered, its tile is held, not empty (E1): the number is the
    // hero's, the figure stands in outline
    const investment =
      cls === 'investments' || cls === 'crypto' || cls === 'bonds' || cls === 'otherAssets';
    const source = investment ? wealth[cls === 'investments' ? 'stocks' : cls] : null;
    // The properties tile is held while its list is read and while the loans its share needs are
    const loading = source
      ? source.loading
      : cls === 'realEstate' &&
        (wealth.propertiesLoading ||
          (wealth.realEstate.loans === 'pending' && wealth.properties.length > 0));
    const state = source
      ? classRowState({ records: source.records, value, unknown, loading: source.loading })
      : unknown
        ? 'unknown'
        : 'valued';
    const fact = wealthTileFact({
      cls,
      state,
      value,
      change: cls === 'investments' || cls === 'crypto' || cls === 'savings' ? change30(cls) : null,
      nextPayment: wealth.bonds.nextPayment,
      maturities: wealth.bonds.maturities,
      items: { count: wealth.otherAssets.records, names: wealth.otherAssets.names },
      ownShare: wealth.realEstate.ownShare,
      loans: wealth.realEstate.loans,
      allExcluded: wealth.realEstate.allExcluded,
      todaySec: todayUtcDay(),
    });

    let label: string | undefined;
    let figure: ReactNode = null;
    if (loading) figure = <LineSkeleton />;
    else if (fact) {
      switch (fact.kind) {
        case 'change':
          label = changeLabel;
          figure = <ChangeLine change={fact.change} currency={reportCurrency} />;
          break;
        case 'payment': {
          const { payment } = fact;
          label = payment.kind === 'coupon' ? t('tiles.nextCoupon') : t('bonds:table.maturity');
          figure = [
            day(payment.t),
            payment.amount === null ? null : moneyText(payment.amount, payment.currency, WHOLE),
          ]
            .filter(Boolean)
            .join(' · ');
          break;
        }
        case 'maturity':
          label = t('bonds:table.maturity');
          figure =
            fact.years.kind === 'list'
              ? list(fact.years.years.map(String))
              : `${fact.years.from}–${fact.years.to}`;
          break;
        case 'items':
          label = t('tiles.items', { count: fact.count });
          figure = fact.names;
          break;
        case 'ownShare':
          label = t('tiles.ownShare');
          figure = `${money(fact.equity)} · ${fmt.percent(fact.ratio, 0)}`;
          break;
        case 'excluded':
          figure = t('realEstate:table.excluded');
          break;
        case 'empty':
          figure = t('wealth.empty.class');
          break;
      }
    }

    // The tile that opens the one property directly carries that property's menu, as its row does
    const soleProperty =
      cls === 'realEstate' && wealth.properties.length === 1 ? wealth.properties[0].property : null;
    const target =
      cls === 'realEstate'
        ? {
            href: realEstateCardHref(wealth.realEstate.propertyIds),
            menu: soleProperty ? propertyMenu(soleProperty) : undefined,
          }
        : cls === 'savings'
          ? { href: routes.finance }
          : state === 'empty' && INVESTMENT_TARGETS[cls].add !== null
            ? { onClick: () => onAdd(INVESTMENT_TARGETS[cls].add as AddKind) }
            : { href: INVESTMENT_TARGETS[cls].href };

    return (
      <EntityTile
        key={cls}
        id={`wealth-tile-${cls}`}
        flash={flashed === cls}
        chip={
          <ClassChip color={CLASS_COLOR[cls]}>
            <Icon strokeWidth={1.75} />
          </ClassChip>
        }
        title={cls === 'investments' ? t('stocks:title') : td(`cards.${cls}`)}
        value={state === 'unknown' ? '—' : state === 'empty' ? undefined : money(value)}
        label={label}
        figure={figure}
        {...target}
      />
    );
  };

  // Nothing tracked shows no grid (it would leave only its bottom margin)
  if (shown.length === 0) return null;
  return <EntityTiles>{shown.map(tileFor)}</EntityTiles>;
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
