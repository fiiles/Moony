/**
 * What the wizard writes once the profile exists (spec 2026-12-06 D2), in this order: the menu
 * preferences with the country (and the name after a declined join), the country's rule pack,
 * then the first item through the same create command as its dialog. A failed preference write is
 * reported and the run goes on; a failed first item is handed back to be offered again.
 */
import type { MenuPreferences } from '@shared/schema';
import { firstItemPayload, type FirstItemDraft, type FirstItemPayload } from '@/utils/first-item';
import type { FirstItemChoice, OnboardingPath } from '@/utils/onboarding-flow';
import { preferencesWithAreas, type TrackedAreas } from '@/utils/tracked-areas';

export interface ProfileUpdate {
  menuPreferences: MenuPreferences;
  country?: string;
  name?: string;
  /** Only after a declined join: the profile was created with a currency before it was asked. */
  currency?: string;
}

export type OnboardingWrite =
  | { kind: 'profile'; update: ProfileUpdate }
  | { kind: 'rulePack'; packId: string }
  | { kind: 'firstItem'; draft: FirstItemDraft; payload: FirstItemPayload };

export interface OnboardingWriteDeps {
  updateProfile: (update: ProfileUpdate) => Promise<void>;
  enableRulePack: (packId: string) => Promise<void>;
  writeFirstItem: (payload: FirstItemPayload) => Promise<void>;
}

export interface OnboardingWritesOutcome {
  failed: ('profile' | 'rulePack')[];
  firstItem:
    | { status: 'none' }
    | { status: 'written' }
    | { status: 'failed'; draft: FirstItemDraft; error: unknown };
}

export function planOnboardingWrites(input: {
  areas: TrackedAreas;
  /** Rule-pack id (`cz`), or null for "Jiná / není v seznamu". */
  country: string | null;
  /** Only after a declined join: the name asked on Co sledovat. */
  name?: string;
  /** The wizard's path; the main currency is written only on `declined`. */
  path?: OnboardingPath;
  /** The main currency picked on Co sledovat (the profile already exists on the declined path). */
  currency?: string;
  firstItem: FirstItemChoice;
  /** UTC midnight of today (unix seconds). */
  today: number;
}): OnboardingWrite[] {
  const writes: OnboardingWrite[] = [
    {
      kind: 'profile',
      update: {
        menuPreferences: preferencesWithAreas(null, input.areas),
        ...(input.country !== null ? { country: input.country.toUpperCase() } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.path === 'declined' && input.currency !== undefined
          ? { currency: input.currency }
          : {}),
      },
    },
  ];
  if (input.country !== null) writes.push({ kind: 'rulePack', packId: input.country });
  if (input.firstItem.status === 'chosen') {
    const { draft } = input.firstItem;
    writes.push({ kind: 'firstItem', draft, payload: firstItemPayload(draft, input.today) });
  }
  return writes;
}

export async function runOnboardingWrites(
  writes: OnboardingWrite[],
  deps: OnboardingWriteDeps
): Promise<OnboardingWritesOutcome> {
  const outcome: OnboardingWritesOutcome = { failed: [], firstItem: { status: 'none' } };
  for (const write of writes) {
    try {
      if (write.kind === 'profile') await deps.updateProfile(write.update);
      else if (write.kind === 'rulePack') await deps.enableRulePack(write.packId);
      else {
        await deps.writeFirstItem(write.payload);
        outcome.firstItem = { status: 'written' };
      }
    } catch (error) {
      if (write.kind === 'firstItem')
        outcome.firstItem = { status: 'failed', draft: write.draft, error };
      else outcome.failed.push(write.kind);
    }
  }
  return outcome;
}
