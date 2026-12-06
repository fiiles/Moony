import { describe, expect, it } from 'vitest';
import { sparkPaths } from './sparkline';

describe('sparkPaths', () => {
  it('draws the line inside 2 px of air and closes the area at the bottom', () => {
    const paths = sparkPaths(
      [
        { t: 0, value: 1 },
        { t: 10, value: 3 },
      ],
      100,
      32
    );
    expect(paths).toEqual({ line: 'M0 30 L100 2', area: 'M0 30 L100 2 L100 32 L0 32 Z' });
  });

  it('puts a flat series in the middle', () => {
    expect(
      sparkPaths(
        [
          { t: 0, value: 5 },
          { t: 10, value: 5 },
        ],
        100,
        32
      )?.line
    ).toBe('M0 16 L100 16');
  });

  it('holds each value until the next point as a step line', () => {
    expect(
      sparkPaths(
        [
          { t: 0, value: 1 },
          { t: 5, value: 3 },
          { t: 10, value: 3 },
        ],
        100,
        32,
        true
      )?.line
    ).toBe('M0 30 L50 30 L50 2 L100 2 L100 2');
  });

  it('draws nothing under two points', () => {
    expect(sparkPaths([{ t: 0, value: 1 }], 100, 32)).toBeNull();
    expect(sparkPaths([], 100, 32)).toBeNull();
  });
});
