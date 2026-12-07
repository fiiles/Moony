/**
 * The projection's inline controls (spec 2026-12-06 F, prototype scene 7), shared with the
 * phone's projection screen (H3): slider ranges and steps, the contribution scale per currency,
 * the prompt's amounts, which classes get a row, and the unsaved rows a slider produces. Pure.
 */
import type { PortfolioProjection, ProjectionSettings } from '@shared/schema';
import { isTooLittleData } from '@/utils/projection-band';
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

/**
 * Whether the "too little data" prompt replaces the chart. Only a settled, calculated result that
 * is flat: not while loading, not when the draft could not be calculated (the chart and the
 * failure note tell that), not while the shown runs come from unsaved slider values (a slider
 * dragged to 0 keeps the chart until release), and only where an amount has a class to go into.
 * An empty profile never gets it: the empty state with its offers comes first.
 */
export function showsPrompt(args: {
  mid: PortfolioProjection | undefined;
  fromDraft: boolean;
  draftFailed: boolean;
  target: ControlClassKey | null;
}): boolean {
  const { mid, fromDraft, draftFailed, target } = args;
  return !!mid && !fromDraft && !draftFailed && target !== null && isTooLittleData(mid);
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

/**
 * The draft after a slider moved: the class's current row (stored with the unsaved ones over it)
 * turned into the row the change stores, added to the draft.
 */
export function draftAfterChange(
  stored: readonly ProjectionSettings[],
  draft: ProjectionDraft,
  key: ControlClassKey,
  change: SliderChange,
  fallbackCurrency: string
): ProjectionDraft {
  const current = overlaySettings(stored, draft.rows).find((s) => s.assetType === key);
  return draftChanged(draft, sliderRow(current, key, change, fallbackCurrency));
}

/** A contribution slider: where it starts and its range; null without a rate for its scale. */
export interface ContributionSlider {
  start: ContributionStart;
  range: SliderRange;
}

export function contributionSlider(
  p: ClassParams,
  reportCurrency: string,
  convert: Convert
): ContributionSlider | null {
  const start = contributionStart(p, reportCurrency, convert);
  const scale = contributionScale(start.currency, convert);
  return scale ? { start, range: contributionRange(scale, start.value) } : null;
}

/** The row that is open: the person's choice (null = all closed), else the initial one. */
export function resolveOpenClass(
  choice: ControlClassKey | null | undefined,
  params: readonly ClassParams[],
  today: ProjectionPoint | undefined
): ControlClassKey | null {
  return choice === undefined ? initialOpenClass(controlClasses(params, today, null)) : choice;
}

export interface SaveOutcome {
  draft: ProjectionDraft;
  /** The quiet "Uloženo" mark. */
  showSaved: boolean;
  /** Tell the person the change was not saved (the draft is gone, so the sliders are back). */
  notifyFailure: boolean;
}

/**
 * What a finished slider save means. A save that is not the newest generation changes nothing:
 * the newer save carries every unsaved row, shows its own mark and reports its own failure.
 * The newest one clears the draft (its values are stored, or the sliders go back to the stored
 * ones) and so leaves a draft that began after it alone.
 */
export function saveOutcome(
  draft: ProjectionDraft,
  generation: number,
  result: 'saved' | 'failed'
): SaveOutcome {
  if (draft.generation !== generation) {
    return { draft, showSaved: false, notifyFailure: false };
  }
  return {
    draft: draftSettled(draft, generation),
    showSaved: result === 'saved',
    notifyFailure: result === 'failed',
  };
}

/** Decimals that show a slider's step: whole units unless the step is a fraction of one. */
export function stepDecimals(step: number): 0 | 2 {
  return Math.abs(step - Math.round(step)) < 1e-9 ? 0 : 2;
}
