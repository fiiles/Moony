/**
 * The projection's inline controls (spec 2026-12-06 F, prototype scene 7), shared with the
 * phone's projection screen (H3): slider ranges and steps, the contribution scale per currency,
 * the prompt's amounts, which classes get a row, and the unsaved rows a slider produces. Pure.
 */
import type { ProjectionSettings } from '@shared/schema';
import type { ProjectionPoint } from '@/utils/projection-assumptions';
import type { ClassParams, ProjectionClass } from '@/utils/projection-classes';

export type ControlClassKey = ProjectionClass['key'];

/** Growth: 0–12 % in half points (prototype), widened to hold the current rate. */
export const RATE_STEP = 0.5;
export const RATE_MIN = 0;
export const RATE_MAX = 12;

export interface SliderRange {
  min: number;
  max: number;
  step: number;
}

export function rateRange(rate: number): SliderRange {
  return {
    min: Math.min(RATE_MIN, Math.floor(rate / RATE_STEP) * RATE_STEP),
    max: Math.max(RATE_MAX, Math.ceil(rate / RATE_STEP) * RATE_STEP),
    step: RATE_STEP,
  };
}

/** The contribution step, defined once in EUR: 500 Kč at 25 Kč per EUR, the prototype's step. */
export const CONTRIBUTION_STEP_EUR = 20;
/** The slider ends at 60 steps (30 000 Kč); the prompt offers 4, 10 and 20 steps (2 000, 5 000, 10 000 Kč). */
const MAX_STEPS = 60;
const PROMPT_STEPS = [4, 10, 20] as const;

/** The nearest of 1, 2, 5 × 10ⁿ on a log scale (486 → 500, 3 200 → 5 000). */
export function niceStep(value: number): number {
  const base = 10 ** Math.floor(Math.log10(value));
  let best = base;
  for (const m of [2, 5, 10]) {
    const candidate = m * base;
    if (Math.abs(Math.log(candidate / value)) < Math.abs(Math.log(best / value))) best = candidate;
  }
  return best;
}

/** `useCurrency().convert` with an explicit target: null without a rate. */
export type Convert = (amount: number, from: string, to: string) => number | null;

export interface ContributionScale {
  currency: string;
  step: number;
  max: number;
  prompt: readonly [number, number, number];
}

/** The contribution slider's scale in `currency`; null when no rate converts the EUR step. */
export function contributionScale(currency: string, convert: Convert): ContributionScale | null {
  const raw = convert(CONTRIBUTION_STEP_EUR, 'EUR', currency);
  if (raw === null || !Number.isFinite(raw) || raw <= 0) return null;
  const step = niceStep(raw);
  return {
    currency,
    step,
    max: step * MAX_STEPS,
    prompt: [step * PROMPT_STEPS[0], step * PROMPT_STEPS[1], step * PROMPT_STEPS[2]],
  };
}

export function contributionRange(scale: ContributionScale, value: number): SliderRange {
  return {
    min: 0,
    max: Math.max(scale.max, Math.ceil(value / scale.step) * scale.step),
    step: scale.step,
  };
}

export interface ContributionStart {
  value: number;
  currency: string;
}

/**
 * Where a class's contribution slider starts: the stored amount in the report currency, or in its
 * own currency when no rate converts it (as the dialog shows it); 0 in the report currency when
 * nothing is stored.
 */
export function contributionStart(
  p: ClassParams,
  reportCurrency: string,
  convert: Convert
): ContributionStart {
  if (p.contribution <= 0 || !p.contributionCurrency) return { value: 0, currency: reportCurrency };
  const converted = convert(p.contribution, p.contributionCurrency, reportCurrency);
  return converted === null
    ? { value: p.contribution, currency: p.contributionCurrency }
    : { value: converted, currency: reportCurrency };
}

/**
 * The classes that get a row: active ones that hold something today or receive a contribution
 * (spec: "takes part in the projection"), plus the open one, so a row never vanishes under the
 * cursor. Switched-off and empty classes stay in the Parametry projekce dialog.
 */
export function controlClasses(
  params: readonly ClassParams[],
  today: ProjectionPoint | undefined,
  open: ControlClassKey | null
): ClassParams[] {
  return params.filter(
    (p) =>
      p.cls.key === open || (p.enabled && ((today?.[p.cls.field] ?? 0) > 0 || p.contribution > 0))
  );
}

/** Stocks open first (prototype), else the first row. */
export function initialOpenClass(rows: readonly ClassParams[]): ControlClassKey | null {
  return rows.find((p) => p.cls.key === 'investments')?.cls.key ?? rows[0]?.cls.key ?? null;
}

/** The class the "too little data" prompt puts its amount into: bank accounts, else the first active class with a contribution. */
export function promptClass(params: readonly ClassParams[]): ControlClassKey | null {
  const savings = params.find((p) => p.cls.key === 'savings');
  if (savings?.enabled) return 'savings';
  return params.find((p) => p.enabled && p.cls.hasContribution)?.cls.key ?? null;
}

/** The stored rows with the unsaved ones over them (the same rule as the backend's `overlay_rows`). */
export function overlaySettings(
  stored: readonly ProjectionSettings[],
  draft: readonly ProjectionSettings[]
): ProjectionSettings[] {
  const replaced = stored.map((s) => draft.find((d) => d.assetType === s.assetType) ?? s);
  const added = draft.filter((d) => !stored.some((s) => s.assetType === d.assetType));
  return [...replaced, ...added];
}

export type SliderChange =
  { field: 'rate'; value: number } | { field: 'contribution'; value: number; currency: string };

/**
 * The row a slider stores: the class's current row (stored with the unsaved ones over it) or a
 * fresh one, with the moved field set. A moved rate is explicit from then on (as the dialog stores
 * a typed one); a contribution is stored in the currency the slider showed.
 */
export function sliderRow(
  current: ProjectionSettings | undefined,
  key: ControlClassKey,
  change: SliderChange,
  fallbackCurrency: string
): ProjectionSettings {
  const base: ProjectionSettings = current ?? {
    id: '',
    assetType: key,
    yearlyGrowthRate: '',
    monthlyContribution: '0',
    contributionCurrency: fallbackCurrency,
    enabled: true,
  };
  if (change.field === 'rate') {
    return { ...base, yearlyGrowthRate: String(Math.round(change.value * 100) / 100) };
  }
  return {
    ...base,
    monthlyContribution: String(Math.max(0, Math.round(change.value * 100) / 100)),
    contributionCurrency: change.currency,
  };
}

/** Unsaved rows (one per class) and a counter of changes, so a finished save clears only what it saved. */
export interface ProjectionDraft {
  rows: ProjectionSettings[];
  generation: number;
}

export const EMPTY_DRAFT: ProjectionDraft = { rows: [], generation: 0 };

export function draftChanged(draft: ProjectionDraft, row: ProjectionSettings): ProjectionDraft {
  return { rows: overlaySettings(draft.rows, [row]), generation: draft.generation + 1 };
}

/** After a save of `generation` finished (or failed): clear unless something changed since. */
export function draftSettled(draft: ProjectionDraft, generation: number): ProjectionDraft {
  return draft.generation === generation ? { rows: [], generation } : draft;
}
