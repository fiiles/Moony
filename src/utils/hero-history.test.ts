import { describe, expect, it } from 'vitest';
import { heroHistoryState } from './hero-history';

describe('heroHistoryState', () => {
  it('is loading while the history is not in the report currency yet, whatever hasHistory says', () => {
    expect(heroHistoryState({ ready: false, hasHistory: false })).toBe('loading');
    expect(heroHistoryState({ ready: false, hasHistory: true })).toBe('loading');
  });

  it('says there is none only once loaded without two days of history', () => {
    expect(heroHistoryState({ ready: true, hasHistory: false })).toBe('none');
  });

  it('shows the chart once loaded with history', () => {
    expect(heroHistoryState({ ready: true, hasHistory: true })).toBe('chart');
  });
});
