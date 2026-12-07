/**
 * The phone's projection screen (spec 2026-12-06 H3): its sliders and "V projekci" switches save
 * nothing. They form a draft (F's `ProjectionDraft`, built with `draftAfterChange`) that is laid
 * over the stored parameters for the calculation (`useProjectionRuns`) and lives in the screen's
 * state only, so closing the screen drops it. Everything shared with the desktop (ranges, scale,
 * band, prompt) comes from `@/utils/projection-controls` and `@/utils/projection-band`; only
 * what is phone-only is here.
 */
import type { MenuPreferences, ProjectionSettings } from '@shared/schema';
import { areasFromPreferences } from '@/utils/tracked-areas';
import {
  contributionScale,
  contributionStart,
  initialOpenClass,
  sameRow,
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

/** The phone shows one fixed horizon (the plan's choice); there is no horizon switch. */
export const PHONE_PROJECTION_YEARS = 20;

/**
 * Whether the draft differs from what is stored, so "Vrátit původní hodnoty" has something to
 * undo. A slider dragged away and back to the stored value is no change; a class with no stored
 * row counts as changed once it has a draft row.
 */
export function hasDraftChanges(
  stored: readonly ProjectionSettings[],
  draft: ProjectionDraft
): boolean {
  return draft.rows.some((row) => {
    const base = stored.find((s) => s.assetType === row.assetType);
    return base === undefined || !sameRow(base, row);
  });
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
