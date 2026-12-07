/**
 * The phone's projection screen (spec 2026-12-06 H3): its sliders and "V projekci" switches save
 * nothing. They form a draft (F's `ProjectionDraft`, built with `draftAfterChange`) that is laid
 * over the stored parameters for the calculation (`useProjectionRuns`) and lives in the screen's
 * state only, so closing the screen drops it. Everything shared with the desktop (ranges, scale,
 * band, prompt) comes from `@/utils/projection-controls` and `@/utils/projection-band`; only
 * what is phone-only is here.
 */
import type { CalculatedDefaults, MenuPreferences, ProjectionSettings } from '@shared/schema';
import { defaultRate, parseRate } from '@/utils/projection-assumptions';
import { areasFromPreferences } from '@/utils/tracked-areas';
import {
  contributionScale,
  contributionStart,
  initialOpenClass,
  slidersUsable,
  type ContributionSlider,
  type ContributionStart,
  type Convert,
  type ControlClassKey,
  type ProjectionDraft,
  type SliderChange,
} from '@/utils/projection-controls';
import {
  isEmptyProjection,
  isTooLittleData,
  toBand,
  type ProjectionRuns,
} from '@/utils/projection-band';
import type { ClassParams } from '@/utils/projection-classes';

/**
 * Whether the screen still waits: the stored runs load, or the stored parameters are not read yet.
 * Přehled's row may have warmed the runs, but until the parameters arrive the sub-lines would show
 * defaults and a slider would build its draft row from them.
 */
export function projectionLoading(runsLoading: boolean, settingsPending: boolean): boolean {
  return runsLoading || settingsPending;
}

/** The phone shows one fixed horizon (the plan's choice); there is no horizon switch. */
export const PHONE_PROJECTION_YEARS = 20;

/** A number text read as a number; empty or unreadable is 0 (a contribution). */
const amountOf = (text: string): number => {
  const value = Number(text);
  return Number.isFinite(value) ? value : 0;
};

/**
 * Whether a draft row says what the class already has: the stored row, or for a class without
 * one the defaults (switched on, the class's default rate, no deposit). A contribution of 0 has
 * no currency that matters; numbers compare as numbers.
 */
function sameAsHeld(
  base: ProjectionSettings | undefined,
  row: ProjectionSettings,
  defaults: CalculatedDefaults | undefined
): boolean {
  const key = row.assetType;
  const fallback = key === 'loans' ? undefined : defaultRate(key, defaults);
  const rateOf = (r: ProjectionSettings | undefined) =>
    parseRate(r?.yearlyGrowthRate) ?? (defaults ? fallback : undefined);
  const baseRate = rateOf(base);
  const rowRate = rateOf(row);
  const sameRate =
    baseRate === undefined || rowRate === undefined
      ? baseRate === rowRate
      : Math.abs(baseRate - rowRate) < 1e-9;
  const baseAmount = amountOf(base?.monthlyContribution ?? '0');
  const rowAmount = amountOf(row.monthlyContribution);
  return (
    (base?.enabled ?? true) === row.enabled &&
    sameRate &&
    baseAmount === rowAmount &&
    (rowAmount === 0 || (base?.contributionCurrency ?? '') === row.contributionCurrency)
  );
}

/**
 * Whether the draft differs from what is held, so "Vrátit původní hodnoty" has something to undo.
 * A slider dragged away and back is no change, nor is a row that equals the defaults of a class
 * without a stored row, nor a currency that differs at an amount of 0.
 */
export function hasDraftChanges(
  stored: readonly ProjectionSettings[],
  draft: ProjectionDraft,
  defaults?: CalculatedDefaults
): boolean {
  return draft.rows.some(
    (row) =>
      !sameAsHeld(
        stored.find((s) => s.assetType === row.assetType),
        row,
        defaults
      )
  );
}

/**
 * The classes that get a row: those whose tracked area is on (Účty → bank accounts, Investice →
 * stocks, crypto, bonds and other assets, Nemovitosti → real estate), in the shared class order.
 * A missing preference is on (`areasFromPreferences`).
 */
export function phoneProjectionClasses(
  params: readonly ClassParams[],
  prefs: MenuPreferences | null | undefined
): ClassParams[] {
  const areas = areasFromPreferences(prefs);
  const on: Record<ControlClassKey, boolean> = {
    savings: areas.accounts,
    investments: areas.investments,
    crypto: areas.investments,
    bonds: areas.investments,
    real_estate: areas.realEstate,
    other_assets: areas.investments,
  };
  return params.filter((p) => on[p.cls.key]);
}

/** What a row's sub line says: left out, growth only, or growth with the deposit as the slider shows it. */
export type ClassSub =
  | { kind: 'off' }
  | { kind: 'growth'; rate: number }
  | { kind: 'growthDeposit'; rate: number; deposit: ContributionStart };

export function classSub(p: ClassParams, reportCurrency: string, convert: Convert): ClassSub {
  if (!p.enabled) return { kind: 'off' };
  if (!p.cls.hasContribution) return { kind: 'growth', rate: p.rate };
  return {
    kind: 'growthDeposit',
    rate: p.rate,
    deposit: contributionStart(p, reportCurrency, convert),
  };
}

/**
 * The change a deposit slider sends: in the slider's own currency (a native amount without a
 * rate is never relabelled as the report currency). A class without a deposit (real estate) and a
 * slider that cannot move (no rate) send nothing.
 */
export function contributionChange(
  p: ClassParams,
  slider: ContributionSlider | null,
  value: number
): SliderChange | null {
  if (!p.cls.hasContribution || slider === null) return null;
  return { field: 'contribution', value, currency: slider.start.currency };
}

/** The row that is open: the person's choice, else the prompt's class while it is flat, else Akcie / the first row. */
export function phoneOpenClass(
  choice: ControlClassKey | null | undefined,
  rows: readonly ClassParams[],
  flat: boolean,
  target: ControlClassKey | null
): ControlClassKey | null {
  if (choice !== undefined) return choice;
  if (flat && target !== null && rows.some((p) => p.cls.key === target)) return target;
  return initialOpenClass(rows);
}

/** The prompt's three amounts in the report currency; null without a rate (text only, no buttons). */
export function promptOffer(
  reportCurrency: string,
  convert: Convert
): { currency: string; amounts: readonly [number, number, number] } | null {
  const scale = contributionScale(reportCurrency, convert);
  return scale ? { currency: scale.currency, amounts: scale.prompt } : null;
}

/** Přehled's Projekce row sub line: loading, the 20-year net worth, or the plain invitation. */
export type OverviewProjectionSub =
  { kind: 'loading' } | { kind: 'amount'; amount: number } | { kind: 'plain' };

export function overviewProjectionSub(args: {
  isLoading: boolean;
  runs: ProjectionRuns | undefined;
}): OverviewProjectionSub {
  const { isLoading, runs } = args;
  if (isLoading) return { kind: 'loading' };
  if (!runs || isEmptyProjection(runs.mid) || isTooLittleData(runs.mid)) return { kind: 'plain' };
  return { kind: 'amount', amount: toBand(runs).projected };
}

/** Why a row's sliders cannot move: the class is switched off, or no rate converts its deposit. */
export type SliderNote = 'off' | 'noRate';

export interface RowSliders {
  rateDisabled: boolean;
  /** `none`: the class has no deposit (real estate), so there is no slider at all. */
  deposit: 'none' | 'enabled' | 'disabled';
  /** The one-line reason under the sliders; a switched-off class comes first. */
  note: SliderNote | null;
}

/**
 * Which of a row's sliders are usable. A switched-off class moves nothing (its switch stays
 * usable); a deposit without a rate for its scale cannot move; real estate has no deposit slider.
 */
export function rowSliders(p: ClassParams, slider: ContributionSlider | null): RowSliders {
  const usable = slidersUsable(p);
  if (!p.cls.hasContribution) {
    return { rateDisabled: !usable, deposit: 'none', note: usable ? null : 'off' };
  }
  return {
    rateDisabled: !usable,
    deposit: usable && slider !== null ? 'enabled' : 'disabled',
    note: !usable ? 'off' : slider === null ? 'noRate' : null,
  };
}

/** Room the rows must keep under a pinned hero: three rows of 60 pt. */
export const MIN_ROWS_ROOM = 180;

/**
 * Whether the hero stays pinned: only while at least three class rows (`MIN_ROWS_ROOM`) are
 * reachable under it in the scroll area. At 390 x 844 the chart state is about 339 pt of 744 pt
 * (405 pt left) and stays pinned; the prompt state or the largest text sizes drop to normal flow.
 * Unmeasured sizes (0) keep it pinned.
 */
export function heroPinned(heroHeight: number, areaHeight: number): boolean {
  if (heroHeight <= 0 || areaHeight <= 0) return true;
  return areaHeight - heroHeight >= MIN_ROWS_ROOM;
}
