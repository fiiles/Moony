/**
 * The phone's projection screen (spec 2026-12-06 H3): its sliders and "V projekci" switches save
 * nothing. They form a draft (F's `ProjectionDraft`, built with `draftAfterChange`) that is laid
 * over the stored parameters for the calculation (`useProjectionRuns`) and lives in the screen's
 * state only, so closing the screen drops it. Everything shared with the desktop (ranges, scale,
 * band, prompt) comes from `@/utils/projection-controls` and `@/utils/projection-band`; only
 * what is phone-only is here.
 */
import type { ProjectionSettings } from '@shared/schema';
import { sameRow, type ProjectionDraft } from '@/utils/projection-controls';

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
