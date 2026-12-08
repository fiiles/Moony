import { describe, expect, it } from 'vitest';
import { tileColumns, tileSpansRow } from './tile-columns';

describe('tileColumns', () => {
  it('keeps two tiles on a 390 pt and a 360 pt phone at the default text size', () => {
    expect(tileColumns(358, 1)).toBe(2);
    expect(tileColumns(328, 1)).toBe(2);
  });

  it('falls back to one column once the text grows past what a tile holds', () => {
    expect(tileColumns(358, 1.1)).toBe(2);
    expect(tileColumns(358, 1.15)).toBe(1);
    expect(tileColumns(328, 1.05)).toBe(1);
  });

  it('never shrinks the text factor below 1 nor grows it past the clamp', () => {
    expect(tileColumns(328, 0.8)).toBe(2);
    expect(tileColumns(10_000, 3)).toBe(2);
    expect(tileColumns(358, Number.NaN)).toBe(2);
  });

  it('keeps two columns while the grid is not measured yet', () => {
    expect(tileColumns(0, 1.3)).toBe(2);
  });
});

describe('tileSpansRow', () => {
  it('spans the last tile of an odd count in two columns only', () => {
    expect(tileSpansRow(2, 3, 2)).toBe(true);
    expect(tileSpansRow(1, 3, 2)).toBe(false);
    expect(tileSpansRow(3, 4, 2)).toBe(false);
    expect(tileSpansRow(2, 3, 1)).toBe(false);
    expect(tileSpansRow(0, 1, 2)).toBe(true);
  });
});
