/**
 * What the Overview hero's chart area shows. A history that has not arrived (app start, a range
 * not loaded yet, an FX revision or currency switch) is "loading", never "none": the no-history
 * note is only for a loaded history with fewer than two days (hasHistory).
 */
export type HeroHistoryState = 'loading' | 'none' | 'chart';

export function heroHistoryState({
  ready,
  hasHistory,
}: {
  ready: boolean;
  hasHistory: boolean;
}): HeroHistoryState {
  if (!ready) return 'loading';
  return hasHistory ? 'chart' : 'none';
}
