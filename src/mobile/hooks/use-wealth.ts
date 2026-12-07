import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { todayUtcDay } from '@shared/calculations';
import type { AssetValuation, CryptoPositions, OtherAsset, RealEstate } from '@shared/schema';
import { useAuth } from '@/hooks/use-auth';
import { useBankAccounts } from '@/hooks/use-bank-accounts';
import { useBonds } from '@/hooks/use-bonds';
import { useNetWorthOverview } from '@/hooks/use-net-worth-overview';
import { useMainConvert } from '@/hooks/use-fx';
import { usePortfolioHistory } from '@/hooks/use-portfolio';
import { useAllRealEstateValuations } from '@/hooks/use-real-estate';
import { useCurrency } from '@/lib/currency';
import { cryptoApi, otherAssetsApi, realEstateApi } from '@/lib/tauri-api';
import { isMatured } from '@/utils/bonds';
import { chartPeriodStart } from '@/utils/period';
import { toCryptoRow } from '@/utils/positions';
import { tickerSummary } from '@/utils/trade-events';
import { useStockPositions } from '@/mobile/hooks/use-stock-positions';
import type { LinePoint } from '@/components/charts/MoonyLineChart';
import { classTrendPoints, heldTrendPoints, trendChangeBase } from '@/mobile/lib/class-trend';
import {
  allPropertiesExcluded,
  loansReading,
  realEstateOwnShare,
  type LoansReading,
} from '@/mobile/lib/wealth-cards';
import {
  propertyChange,
  visibleClasses,
  type InvestmentClass,
  type WealthClass,
} from '@/mobile/lib/wealth-rows';
import { movesWithRates } from '@/mobile/lib/money-rule';

/** Names of other assets named on their card before "+N". */
const NAMES_SHOWN = 2;

/** The key of a class in `portfolioMetrics`: `null` there means held, but nothing converted. */
const TOTAL_KEY = {
  savings: 'totalSavings',
  investments: 'totalInvestments',
  bonds: 'totalBonds',
  crypto: 'totalCrypto',
  otherAssets: 'totalOtherAssets',
  realEstate: 'totalRealEstate',
} as const satisfies Record<WealthClass, string>;

const WEALTH_CLASSES = Object.keys(TOTAL_KEY) as WealthClass[];

/** One property row of Majetek: the property and its last revaluation's change (`null` without one). */
export interface PropertyRow {
  property: RealEstate;
  change: { ratio: number | null; day: number } | null;
}

/**
 * The properties and their last revaluations, from the desktop Nemovitosti page's queries (one
 * cache entry); `loading` is true while the list is read, `failed` when it could not be. The Nemovitosti page reads only this.
 */
export function useWealthProperties(): {
  rows: PropertyRow[];
  loading: boolean;
  /** The list could not be read and nothing was loaded before: not "no property". */
  failed: boolean;
  retry: () => void;
} {
  const {
    data: properties = [],
    isLoading,
    isError,
    data,
    refetch,
  } = useQuery<RealEstate[]>({
    queryKey: ['real-estate'],
    queryFn: () => realEstateApi.getAll(),
  });
  const { data: valuations = [] } = useAllRealEstateValuations();
  const rows = useMemo(() => {
    const byProperty = new Map<string, AssetValuation[]>();
    for (const valuation of valuations) {
      const own = byProperty.get(valuation.assetId);
      if (own) own.push(valuation);
      else byProperty.set(valuation.assetId, [valuation]);
    }
    return properties.map((property) => ({
      property,
      change: propertyChange(byProperty.get(property.id) ?? []),
    }));
  }, [properties, valuations]);
  return {
    rows,
    loading: isLoading,
    failed: isError && data === undefined,
    retry: () => void refetch(),
  };
}

export interface WealthData {
  overview: ReturnType<typeof useNetWorthOverview>;
  reportCurrency: string;
  /** Per class: today's value (0 while unknown) and whether it is unknown (held, none converted). */
  classes: Record<WealthClass, { value: number; unknown: boolean }>;
  /**
   * Per class: `records` is every record of the class, closed or matured too — what decides
   * whether the class is empty; `loading` is true until its list has answered.
   */
  stocks: { records: number; loading: boolean };
  crypto: { records: number; loading: boolean };
  bonds: {
    records: number;
    /** The maturity day of every issue still ahead (unix seconds): the bonds card's axis. */
    maturities: number[];
    loading: boolean;
  };
  otherAssets: { records: number; names: string; loading: boolean };
  properties: PropertyRow[];
  /**
   * The last year of the two classes that draw a sparkline, from the class's first holding (as its
   * own page starts it), today's value last; empty under two points of holding.
   */
  trends: { investments: LinePoint[]; crypto: LinePoint[] };
  /** The day a trend's change is measured from when its line starts later than a year ago; else `null`. */
  trendSince: { investments: number | null; crypto: number | null };
  /**
   * The properties card: the owner's share (`null` without a linked loan, and while the loans are
   * read or could not be: never a share from missing data), the ids it leads to, and whether every
   * property is left out of net worth.
   */
  realEstate: {
    ownShare: number | null;
    loans: LoansReading;
    propertyIds: string[];
    allExcluded: boolean;
  };
  /** Something is held in another currency than the report's: the total moves with rates (A8). */
  movesWithRates: boolean;
  /** The properties' list could not be read (never "no property"). */
  propertiesFailed: boolean;
  /** The properties' list is still being read: the card stands in outline, never missing (E1). */
  propertiesLoading: boolean;
  visible: InvestmentClass[];
  isLoading: boolean;
}

/**
 * Everything Majetek's cards show (spec §8.8, H1), from the queries the desktop pages use so the
 * cache is shared: the class totals from `useNetWorthOverview('30D')`, the list queries for each
 * class's record count and the other assets' names, the classes' last year (the stocks and crypto
 * sparklines), the live maturities (the bonds axis), the properties and the owner's share from the
 * linked loans. The values are the backend's, in the report currency; a class it could not convert
 * is `unknown`, never 0.
 */
export function useWealth(): WealthData {
  const { user } = useAuth();
  const { currencyCode, fxRevision } = useCurrency();
  const overview = useNetWorthOverview('30D');
  const { portfolioMetrics, display, reportCurrency } = overview;

  // The query of the Akcie page: one definition, one cache entry
  const { rows: stockRows, isLoading: stocksLoading } = useStockPositions();
  const { data: cryptoPositions, isLoading: cryptoLoading } = useQuery<CryptoPositions>({
    queryKey: ['crypto', currencyCode, fxRevision],
    queryFn: () => cryptoApi.getAll(currencyCode),
    refetchOnMount: true,
    staleTime: 60 * 1000,
  });
  const { bonds: bondRecords, isLoading: bondsLoading } = useBonds();
  const { data: otherAssets = [], isLoading: otherLoading } = useQuery<OtherAsset[]>({
    queryKey: ['other-assets'],
    queryFn: () => otherAssetsApi.getAll(),
  });
  const {
    rows: propertyRows,
    loading: propertiesLoading,
    failed: propertiesFailed,
  } = useWealthProperties();
  const properties = useMemo(() => propertyRows.map((row) => row.property), [propertyRows]);
  const { accounts } = useBankAccounts();

  const classes = Object.fromEntries(
    WEALTH_CLASSES.map((cls) => {
      const unknown = portfolioMetrics?.[TOTAL_KEY[cls]] === null;
      return [cls, { value: display[cls], unknown }];
    })
  ) as WealthData['classes'];

  // One year of history for the sparklines: the hero's query and cache entry at "1 rok"
  const yearStart = chartPeriodStart('1Y', Date.now() / 1000);
  const { data: yearHistory } = usePortfolioHistory(yearStart);
  const investmentsValue = classes.investments.unknown ? null : classes.investments.value;
  const cryptoValue = classes.crypto.unknown ? null : classes.crypto.value;
  const trends = useMemo(
    () => ({
      investments: heldTrendPoints(
        classTrendPoints(
          yearHistory,
          'investments',
          reportCurrency,
          investmentsValue,
          Date.now() / 1000
        )
      ),
      crypto: heldTrendPoints(
        classTrendPoints(yearHistory, 'crypto', reportCurrency, cryptoValue, Date.now() / 1000)
      ),
    }),
    [yearHistory, reportCurrency, investmentsValue, cryptoValue]
  );
  const trendSince = {
    investments: trendChangeBase(trends.investments, yearStart),
    crypto: trendChangeBase(trends.crypto, yearStart),
  };
  // The linked loans: the desktop Nemovitosti page's key, so the loan mutations reach it
  const { lists: loanLists, reading: loans } = useQueries({
    queries: properties.map((p) => ({
      queryKey: ['real-estate-loans', p.id],
      queryFn: () => realEstateApi.getLoans(p.id),
      staleTime: 60 * 1000,
    })),
    combine: (results) => ({
      lists: results.map((r) => r.data ?? []),
      reading: loansReading(
        results.map((r) => ({ hasData: r.data !== undefined, isError: r.isError }))
      ),
    }),
  });
  const convert = useMainConvert();
  const excludePersonal = user?.excludePersonalRealEstate ?? false;
  const shareInput = properties.map((p, i) => ({
    marketPrice: p.marketPrice,
    marketPriceCurrency: p.marketPriceCurrency,
    personal: p.type === 'personal',
    loans: loanLists[i] ?? [],
  }));
  // A loan not read yet (or not readable) is not "no loan": no share rather than an overstated one
  const ownShare =
    loans === 'loaded' ? realEstateOwnShare(shareInput, excludePersonal, convert) : null;

  const cryptoRows = useMemo(
    () => (cryptoPositions?.items ?? []).map(toCryptoRow),
    [cryptoPositions]
  );

  const openCrypto = cryptoRows.filter((row) => row.quantity > 0);

  return {
    overview,
    reportCurrency,
    classes,
    stocks: { records: stockRows.length, loading: stocksLoading },
    crypto: { records: cryptoRows.length, loading: cryptoLoading },
    bonds: {
      records: bondRecords.length,
      maturities: bondRecords
        .filter((b) => b.maturityDate !== null && !isMatured(b, todayUtcDay()))
        .map((b) => b.maturityDate as number),
      loading: bondsLoading,
    },
    otherAssets: {
      records: otherAssets.length,
      names: tickerSummary(
        otherAssets.map((asset) => asset.name),
        NAMES_SHOWN
      ),
      loading: otherLoading,
    },
    properties: propertyRows,
    trends,
    trendSince,
    realEstate: {
      ownShare,
      loans,
      propertyIds: properties.map((p) => p.id),
      allExcluded: allPropertiesExcluded(shareInput, excludePersonal),
    },
    movesWithRates: movesWithRates(
      [
        ...accounts.filter((account) => !account.excludeFromBalance).map((a) => a.currency),
        ...stockRows.filter((row) => row.quantity > 0).map((row) => row.originalCurrency),
        ...openCrypto.map((row) => row.originalCurrency),
        ...properties.map((property) => property.marketPriceCurrency),
        ...otherAssets.map((asset) => asset.marketPriceCurrency),
      ],
      reportCurrency
    ),
    propertiesLoading,
    propertiesFailed,
    visible: visibleClasses(user?.menuPreferences ?? { investments: true, bonds: true }),
    isLoading: overview.isCheckingPortfolio,
  };
}
