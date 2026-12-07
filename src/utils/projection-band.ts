/**
 * The projection's three runs (expected, and every active rate ± 2 p.p.) turned into what the
 * screens draw: the band, the dashed "today + contributions" line and the summary numbers.
 * Shared by the desktop page and the phone's projection screen (spec 2026-12-06, F and H3):
 * pure, no React, no desktop imports.
 */
import type { PortfolioProjection, ProjectionInput, ProjectionSettings } from '@shared/schema';
import { amountOf } from '@/utils/positions';
import { toProjectionPoint, type ProjectionPoint } from '@/utils/projection-assumptions';
import type { ClassParams } from '@/utils/projection-classes';

/** Scenario band: every active rate ± this many percentage points (design system §7 Outlook). */
export const SCENARIO_SHIFT = 2;

export interface ProjectionRuns {
  lo: PortfolioProjection;
  mid: PortfolioProjection;
  hi: PortfolioProjection;
}

/** The horizons both platforms offer, in years. */
export const PROJECTION_HORIZONS = [5, 10, 20, 30] as const;
/** The horizon a projection screen opens on (page state only, never remembered). */
export const DEFAULT_PROJECTION_HORIZON = 20;

export type ProjectionViewType = 'monthly' | 'yearly';

/** Monthly points keep the short horizons smooth; yearly points suffice beyond ten years. */
export function projectionViewType(years: number): ProjectionViewType {
  return years <= 10 ? 'monthly' : 'yearly';
}

export function monthsPerPoint(viewType: ProjectionViewType): number {
  return viewType === 'monthly' ? 1 : 12;
}

/** The three inputs of a band, in the order lo, mid, hi. */
export function bandInputs(
  input: Omit<ProjectionInput, 'rateShift'>
): [ProjectionInput, ProjectionInput, ProjectionInput] {
  return [
    { ...input, rateShift: -SCENARIO_SHIFT },
    { ...input, rateShift: 0 },
    { ...input, rateShift: SCENARIO_SHIFT },
  ];
}

/** One chart point; structurally the band chart's `BandPoint`. */
export interface ProjectionBandPoint {
  x: number;
  value: number;
  lo: number;
  hi: number;
  /** Today's assets plus the contributions paid in so far, minus the loans at that point. */
  base: number;
}

export interface ProjectionBand {
  /** The expected run's points as numbers. */
  timeline: ProjectionPoint[];
  points: ProjectionBandPoint[];
  today: number;
  projected: number;
  delta: number;
  lastLo: number;
  lastHi: number;
  /** Contributions over the whole horizon (the expected run's `totalContributions`). */
  contributions: number;
  /** The same per month, in the projection's currency (unconvertible ones are left out). */
  monthlyContribution: number;
  /** Asset growth that is not a contribution. */
  returns: number;
}

export function toBand(runs: ProjectionRuns): ProjectionBand {
  const timeline = runs.mid.timeline.map(toProjectionPoint);
  const netWorths = (p: PortfolioProjection) => p.timeline.map((t) => amountOf(t.netWorth) ?? 0);
  const lo = netWorths(runs.lo);
  const hi = netWorths(runs.hi);
  const perPoint = monthsPerPoint(runs.mid.viewType);
  const contributions = amountOf(runs.mid.totalContributions) ?? 0;
  const months = runs.mid.horizonYears * 12;
  const monthlyContribution = months > 0 ? contributions / months : 0;
  const first = timeline[0];
  const last = timeline[timeline.length - 1];
  const points = timeline.map((p, i) => ({
    x: i,
    value: p.netWorth,
    lo: lo[i] ?? p.netWorth,
    hi: hi[i] ?? p.netWorth,
    base: (first?.totalAssets ?? 0) + monthlyContribution * i * perPoint - p.totalLiabilities,
  }));
  const today = first?.netWorth ?? 0;
  const projected = last?.netWorth ?? 0;
  const assetGrowth = (last?.totalAssets ?? 0) - (first?.totalAssets ?? 0);
  return {
    timeline,
    points,
    today,
    projected,
    delta: projected - today,
    lastLo: lo[lo.length - 1] ?? projected,
    lastHi: hi[hi.length - 1] ?? projected,
    contributions,
    monthlyContribution,
    returns: assetGrowth - contributions,
  };
}

/** Nothing to project: no assets, no liabilities and no contributions (today's empty state). */
export function isEmptyProjection(mid: PortfolioProjection): boolean {
  const band = toBand({ lo: mid, mid, hi: mid });
  const first = band.timeline[0];
  return (
    (first?.totalAssets ?? 0) === 0 &&
    (first?.totalLiabilities ?? 0) === 0 &&
    band.projected === 0 &&
    band.contributions === 0
  );
}

export type ProjectionScreen = 'loading' | 'error' | 'empty' | 'chart';

/**
 * Which screen the desktop projection page shows. A failed latest fetch of the stored runs (a
 * stored value the calculation refuses) is an error even with older runs cached; the page then
 * says so and the parameters stay reachable.
 */
export function projectionScreen(args: {
  isLoading: boolean;
  loadFailed: boolean;
  mid: PortfolioProjection | undefined;
}): ProjectionScreen {
  const { isLoading, loadFailed, mid } = args;
  if (loadFailed && !isLoading) return 'error';
  if (!mid || isLoading) return 'loading';
  return isEmptyProjection(mid) ? 'empty' : 'chart';
}

/** Amounts are rounded to minor units; closer than half a cent is the same amount. */
const SAME_AMOUNT = 0.005;

/**
 * Too little data for a projection (spec F): there are assets, but nothing receives a deposit,
 * nothing grows and no loan is repaid, so the expected line is flat (only the ± 2 p.p. runs fan
 * out). The screens show a prompt with three monthly amounts instead of the chart.
 */
export function isTooLittleData(mid: PortfolioProjection): boolean {
  if (mid.timeline.length < 2) return false;
  const first = toProjectionPoint(mid.timeline[0]);
  const last = toProjectionPoint(mid.timeline[mid.timeline.length - 1]);
  const contributions = amountOf(mid.totalContributions) ?? 0;
  return (
    first.totalAssets > 0 &&
    contributions === 0 &&
    Math.abs(last.netWorth - first.netWorth) < SAME_AMOUNT
  );
}

/** The expected yearly return (percent) over today's active holdings, weighted by their value. */
export function weightedRate(
  params: readonly ClassParams[],
  today: ProjectionPoint | undefined
): number {
  if (!today) return 0;
  let value = 0;
  let weighted = 0;
  for (const p of params) {
    if (!p.enabled) continue;
    const v = Math.max(0, today[p.cls.field]);
    value += v;
    weighted += v * p.rate;
  }
  return value > 0 ? weighted / value : 0;
}

/** What a run's result depends on besides the unsaved rows; a result is shown only while it matches. */
export function projectionBaseKey(base: {
  currency: string;
  fxRevision: number | string;
  years: number;
  excludePersonalRealEstate: boolean;
}): string {
  return JSON.stringify([
    base.currency,
    base.fxRevision,
    base.years,
    base.excludePersonalRealEstate,
  ]);
}

/**
 * Which runs the screen shows, and whether the draft could not be calculated. The draft's latest
 * result is shown while a draft exists and that result was calculated for the current base key.
 * A draft run that failed for the current base key (`failedKey`) shows the stored runs and says
 * so, so the person never reads stale numbers as the draft's; a base key that moved since the
 * failure forgets it (the draft is calculated again for the new base).
 */
export function pickRuns(args: {
  draftActive: boolean;
  draftResult: { key: string; runs: ProjectionRuns; rows: ProjectionSettings[] } | null;
  failedKey: string | null;
  baseKey: string;
  stored: ProjectionRuns | undefined;
}): {
  runs: ProjectionRuns | undefined;
  fromDraft: boolean;
  draftFailed: boolean;
  /** The unsaved rows the shown runs were calculated with (none for the stored runs). */
  shownDraft: ProjectionSettings[];
} {
  const { draftActive, draftResult, failedKey, baseKey, stored } = args;
  const draftFailed = draftActive && failedKey !== null && failedKey === baseKey;
  if (!draftFailed && draftActive && draftResult !== null && draftResult.key === baseKey) {
    return {
      runs: draftResult.runs,
      fromDraft: true,
      draftFailed: false,
      shownDraft: draftResult.rows,
    };
  }
  return { runs: stored, fromDraft: false, draftFailed, shownDraft: [] };
}
