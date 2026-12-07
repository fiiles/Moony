import { describe, expect, it } from 'vitest';
import { SAMPLE_PEEK, peekChange } from './sample-peek';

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
