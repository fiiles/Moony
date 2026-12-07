/**
 * The projection's inline controls (spec 2026-12-06 F, prototype scene 7), shared with the
 * phone's projection screen (H3): slider ranges and steps, the contribution scale per currency,
 * the prompt's amounts, which classes get a row, and the unsaved rows a slider produces. Pure.
 */
import type { PortfolioProjection, ProjectionSettings } from '@shared/schema';
import { isEmptyProjection, isTooLittleData } from '@/utils/projection-band';
import type { ProjectionPoint } from '@/utils/projection-assumptions';
import {
  resolveClassParams,
  type ClassParams,
  type ProjectionClass,
} from '@/utils/projection-classes';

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

/** The empty state is decided from stored results only: a draft never flips the page to it mid-drag. */
export function showsEmpty(args: { mid: PortfolioProjection; fromDraft: boolean }): boolean {
  return !args.fromDraft && isEmptyProjection(args.mid);
}

export type ProjectionScreen = 'loading' | 'error' | 'empty' | 'prompt' | 'chart';

/** Which screen the projection page shows. */
export function projectionScreen(args: {
  isLoading: boolean;
  /** The latest fetch of the stored runs failed (a stored value the calculation refuses), even with stale data cached. */
  loadFailed: boolean;
  mid: PortfolioProjection | undefined;
  fromDraft: boolean;
  draftFailed: boolean;
  target: ControlClassKey | null;
}): ProjectionScreen {
  const { isLoading, loadFailed, mid, fromDraft, draftFailed, target } = args;
  if (loadFailed && !isLoading) return 'error';
  if (!mid || isLoading) return 'loading';
  if (showsEmpty({ mid, fromDraft })) return 'empty';
  return showsPrompt({ mid, fromDraft, draftFailed, target }) ? 'prompt' : 'chart';
}

/**
 * The parameters the table, the weighted-return note and the summary read: those the SHOWN runs
 * were calculated with (the draft rows that went into the shown draft result, none for the
 * stored runs), not the live draft the sliders are on.
 */
export function paramsOfShownRuns(
  stored: readonly ProjectionSettings[],
  shownDraft: readonly ProjectionSettings[],
  defaults: { savingsRate: number; bondsRate: number }
): ClassParams[] {
  return resolveClassParams(overlaySettings(stored, shownDraft), defaults);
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
  | { field: 'rate'; value: number }
  | { field: 'contribution'; value: number; currency: string }
  /** The "V projekci" switch of the phone's projection screen (the desktop switches in the dialog). */
  | { field: 'enabled'; value: boolean };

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
  if (change.field === 'enabled') return { ...base, enabled: change.value };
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
  const row = sliderRow(current, key, change, fallbackCurrency);
  // The same change twice (a key step fires the change and the commit, in either order) is one
  const held = draft.rows.find((r) => r.assetType === key);
  return held && sameRow(held, row) ? draft : draftChanged(draft, row);
}

const sameNumber = (a: string, b: string) =>
  a === b || (a !== '' && b !== '' && Number(a) === Number(b));

/** Two settings rows of a class say the same (numbers compared as numbers; the id is not part of it). */
export function sameRow(a: ProjectionSettings, b: ProjectionSettings): boolean {
  return (
    a.assetType === b.assetType &&
    a.enabled === b.enabled &&
    a.contributionCurrency === b.contributionCurrency &&
    sameNumber(a.yearlyGrowthRate, b.yearlyGrowthRate) &&
    sameNumber(a.monthlyContribution, b.monthlyContribution)
  );
}

/** Whether a class's sliders can be moved: a switched-off class is switched on in the dialog only. */
export function slidersUsable(p: ClassParams): boolean {
  return p.enabled;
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

/**
 * The saves handed to the saver: the newest queued generation and the newest one whose outcome
 * arrived. A save is pending while `queued > settled`; saves replaced while waiting never report,
 * which is why only the newest queued generation counts.
 */
export interface SaveTrack {
  queued: number;
  settled: number;
}

export const EMPTY_TRACK: SaveTrack = { queued: 0, settled: 0 };

export const savePending = (track: SaveTrack) => track.queued > track.settled;

export const trackQueued = (track: SaveTrack, generation: number): SaveTrack => ({
  ...track,
  queued: Math.max(track.queued, generation),
});

export interface SaveOutcome {
  draft: ProjectionDraft;
  track: SaveTrack;
  /** The quiet "Uloženo" mark. */
  showSaved: boolean;
  /** Tell the person the change was not saved (the draft is gone, so the sliders are back). */
  notifyFailure: boolean;
}

/**
 * What a finished slider save means, row by row against what the save carried. While a newer
 * save is queued the outcome of an older one is skipped: the newer save carries every unsaved
 * row, shows its own mark and reports its own failure. With nothing newer queued, the rows still
 * equal to the carried ones leave the draft (after a save they are stored, after a failure the
 * sliders go back to the stored values and the person is told); rows changed since (another
 * class mid-drag, the same class moved again) stay, and their release commits them.
 */
export function saveOutcome(
  draft: ProjectionDraft,
  track: SaveTrack,
  save: { rows: readonly ProjectionSettings[]; generation: number },
  result: 'saved' | 'failed'
): SaveOutcome {
  if (save.generation < track.queued) {
    return { draft, track, showSaved: false, notifyFailure: false };
  }
  const rows = draft.rows.filter((r) => !save.rows.some((c) => sameRow(c, r)));
  // The mark only while no class that save carried is mid-change at a newer unsaved value
  const carriedClassLeft = rows.some((r) => save.rows.some((c) => c.assetType === r.assetType));
  return {
    draft: { rows, generation: draft.generation },
    track: { ...track, settled: save.generation },
    showSaved: result === 'saved' && !carriedClassLeft,
    notifyFailure: result === 'failed',
  };
}

export type InteractionEnd =
  | { action: 'none' }
  | { action: 'clear'; draft: ProjectionDraft }
  | { action: 'commit'; draft: ProjectionDraft };

/**
 * A slider interaction ended (pointer up or cancel, blur). Radix commits only when the value
 * differs from the one at pointer-down, but every move changed the draft. With no save pending
 * and a draft newer than the last queued save: a draft equal to the stored rows (dragged away and
 * back) goes, any other is saved as it stands.
 */
export function endInteraction(
  draft: ProjectionDraft,
  track: SaveTrack,
  stored: readonly ProjectionSettings[],
  pointerDown = false
): InteractionEnd {
  // A pointer still down on any slider: that interaction settles the draft when it ends
  if (
    pointerDown ||
    savePending(track) ||
    draft.rows.length === 0 ||
    draft.generation <= track.queued
  ) {
    return { action: 'none' };
  }
  const unchanged = draft.rows.every((r) => {
    const base = stored.find((s) => s.assetType === r.assetType);
    return base !== undefined && sameRow(base, r);
  });
  return unchanged
    ? { action: 'clear', draft: { rows: [], generation: draft.generation } }
    : { action: 'commit', draft };
}

/**
 * A finished save followed by the interaction-end settling: an end that was ignored while this
 * save was pending (another slider released with nothing to commit) is settled now, so no draft
 * outlives the save it waited for. `stored` must be the refetched rows.
 */
export function settleAfterSave(
  draft: ProjectionDraft,
  track: SaveTrack,
  save: { rows: readonly ProjectionSettings[]; generation: number },
  result: 'saved' | 'failed',
  stored: readonly ProjectionSettings[],
  pointerDown: boolean
): { outcome: SaveOutcome; end: InteractionEnd } {
  const outcome = saveOutcome(draft, track, save, result);
  return { outcome, end: endInteraction(outcome.draft, outcome.track, stored, pointerDown) };
}

/** Decimals that show a slider's step: whole units unless the step is a fraction of one. */
export function stepDecimals(step: number): 0 | 2 {
  return Math.abs(step - Math.round(step)) < 1e-9 ? 0 : 2;
}

/** A pointer that travelled this far (px) between going down and up is a drag, not a click. */
export const DRAG_THRESHOLD = 3;

export function pointerMoved(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) >= DRAG_THRESHOLD;
}

/**
 * A press on a thumb that never travelled changes and saves nothing (Radix snaps the value to its
 * grid on the first jitter). This undoes only what THAT PRESS changed: the class's row goes back
 * to what it was at pointer-down, unless a save outcome arrived during the press (`track.settled`
 * moved), which may have settled that row: then the row the press produced is dropped and what
 * the outcome left stands.
 */
export function undoStillPress(
  draft: ProjectionDraft,
  key: ControlClassKey,
  press: { before: ProjectionSettings | undefined; settledAtDown: number },
  track: SaveTrack
): ProjectionDraft {
  const rows = draft.rows.filter((r) => r.assetType !== key);
  const outcomeSince = track.settled !== press.settledAtDown;
  return {
    rows: press.before && !outcomeSince ? [...rows, press.before] : rows,
    generation: draft.generation,
  };
}
