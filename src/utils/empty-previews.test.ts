import { describe, expect, it } from 'vitest';
import { SAMPLE_ACCOUNTS, SAMPLE_POSITIONS, sampleAmount } from './empty-previews';

describe('sampleAmount', () => {
  it('converts from EUR and keeps three significant figures', () => {
    expect(sampleAmount(1590, (eur) => eur * 25.04)).toBe(39_800);
    expect(sampleAmount(1590, (eur) => eur)).toBe(1590);
    expect(sampleAmount(-85, (eur) => eur * 25.04)).toBe(-2_130);
  });
  it('is null without a rate, never 1:1', () => {
    expect(sampleAmount(1590, () => null)).toBeNull();
  });
});

describe('sample rows', () => {
  it('has four positions and three accounts for the pictures', () => {
    expect(SAMPLE_POSITIONS).toHaveLength(4);
    expect(SAMPLE_ACCOUNTS.map((a) => a.key)).toEqual(['current', 'savings', 'travel']);
  });
});
