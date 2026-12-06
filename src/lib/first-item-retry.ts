import type { FirstItemDraft } from '@/utils/first-item';

/**
 * The wizard's first item whose write failed, for the Overview to open in its dialog (spec D2).
 * Memory only, never localStorage or disk: the draft can hold a balance or a loan amount, and
 * Moony's data lives only in the encrypted database. Closing the app forgets it ("starts over").
 */
let pending: FirstItemDraft | null = null;

export function offerFirstItemRetry(draft: FirstItemDraft): void {
  pending = draft;
}

/** Read without taking: a remounted Overview still finds it until `clearFirstItemRetry`. */
export function peekFirstItemRetry(): FirstItemDraft | null {
  return pending;
}

export function clearFirstItemRetry(): void {
  pending = null;
}
