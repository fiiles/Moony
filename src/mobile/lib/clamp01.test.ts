import { describe, expect, it } from 'vitest';
import { clamp01 } from './clamp01';

describe('clamp01', () => {
  it('keeps values inside 0–1', () => {
    expect(clamp01(0)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(1)).toBe(1);
  });
  it('clamps below 0 and above 1', () => {
    expect(clamp01(-0.2)).toBe(0);
    expect(clamp01(1.7)).toBe(1);
  });
  it('turns NaN and infinities into 0', () => {
    expect(clamp01(NaN)).toBe(0);
    expect(clamp01(Infinity)).toBe(0);
    expect(clamp01(-Infinity)).toBe(0);
  });
});
