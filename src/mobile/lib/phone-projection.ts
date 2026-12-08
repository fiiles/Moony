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
import { parseAmountInput } from './amount-input';

/**
 * Whether the screen still waits: the stored runs load, or the stored parameters are not read yet.
 * Přehled's row may have warmed the runs, but until the parameters arrive the sub-lines would show
 * defaults and a slider would build its draft row from them.
 */
export function projectionLoading(runsLoading: boolean, settingsPending: boolean): boolean {
  return runsLoading || settingsPending;
}

/**
 * The horizon of Přehled's Projekce row ("Čisté jmění za 20 let"). The screen itself takes its
 * horizon from its own state (`DEFAULT_PROJECTION_HORIZON`, also 20), so opening it finds the
 * row's runs already in the cache.
 */
export const OVERVIEW_PROJECTION_YEARS = 20;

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
 * The draft rows that differ from what is held, the ones the screen saves. A slider dragged away
 * and back is no change, nor is a row that equals the defaults of a class without a stored row,
 * nor a currency that differs at an amount of 0.
 */
export function rowsToSave(
  stored: readonly ProjectionSettings[],
  draft: ProjectionDraft,
  defaults?: CalculatedDefaults
): ProjectionSettings[] {
  return draft.rows.filter(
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

/**
 * The row that is open: the one the person tapped (or the prompt's amount chose), if it still has
 * a row; none otherwise. No row is open on entry, and only one is open at a time.
 */
export function phoneOpenClass(
  choice: ControlClassKey | null,
  rows: readonly ClassParams[]
): ControlClassKey | null {
  return choice !== null && rows.some((p) => p.cls.key === choice) ? choice : null;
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

/** A typed rate is refused outside these bounds: below −100 % nothing is left, above 1 000 % is a typo. */
export const TYPED_RATE_MIN = -100;
export const TYPED_RATE_MAX = 1000;

/**
 * A growth rate typed in place of the slider ("35", "7,5", "-2"), in percent with at most two
 * decimals (as a moved rate is stored); null for text that is not a number or is out of bounds.
 */
export function typedRate(text: string, locale?: string): number | null {
  const parsed = parseAmountInput(text.replace(/%/g, ''), locale);
  if (parsed === null) return null;
  const value = Math.round(Number(parsed) * 100) / 100;
  if (!Number.isFinite(value) || value <= TYPED_RATE_MIN || value > TYPED_RATE_MAX) return null;
  return value;
}

/**
 * A monthly contribution typed in place of the slider, rounded to cents; null for text that is not
 * a number or is negative. No upper bound: the slider widens to hold it.
 */
export function typedContribution(text: string, locale?: string): number | null {
  const parsed = parseAmountInput(text, locale);
  if (parsed === null) return null;
  const value = Math.round(Number(parsed) * 100) / 100;
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}
