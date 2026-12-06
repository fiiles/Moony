import { describe, expect, it } from 'vitest';
import { SAMPLE_PEEK, peekChange, sparkPath } from './sample-peek';

describe('sparkPath', () => {
  it('spans the width and keeps the padding above and below', () => {
    expect(sparkPath([0, 10], 100, 40)).toEqual({
      line: 'M0,38 L100,2',
      area: 'M0,38 L100,2 L100,40 L0,40 Z',
    });
  });

  it('places the points evenly', () => {
    expect(sparkPath([0, 5, 10], 100, 40).line).toBe('M0,38 L50,20 L100,2');
  });

  it('draws a flat line through the middle when nothing changes', () => {
    expect(sparkPath([7, 7], 100, 40).line).toBe('M0,20 L100,20');
    expect(sparkPath([5], 100, 40).line).toBe('M0,20 L100,20');
  });

  it('draws nothing without values', () => {
    expect(sparkPath([], 100, 40)).toEqual({ line: '', area: '' });
  });

  it('rounds to one decimal', () => {
    expect(sparkPath([0, 1, 3], 10, 10).line).toBe('M0,8 L5,6 L10,2');
  });
});

describe('peekChange', () => {
  it('is the change from the first value to the last', () => {
    expect(peekChange([100, 150])).toBeCloseTo(0.5, 10);
  });

  it('is 0 with one value or a start that is not positive', () => {
    expect(peekChange([100])).toBe(0);
    expect(peekChange([0, 10])).toBe(0);
  });
});

describe('SAMPLE_PEEK', () => {
  it('ends on the net worth it names and shows about + 128 %', () => {
    expect(SAMPLE_PEEK.series[SAMPLE_PEEK.series.length - 1]).toBe(SAMPLE_PEEK.netWorth);
    expect(peekChange(SAMPLE_PEEK.series)).toBeCloseTo(1.2777, 4);
  });
});
