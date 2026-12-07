import { describe, expect, it } from 'vitest';
import { isCompactAmount, lineMoneyOptions, statMoneyOptions, statTone } from './stat-money';

describe('statMoneyOptions', () => {
  it('shows whole amounts under a million', () => {
    expect(statMoneyOptions(214_380)).toEqual({ decimals: 0 });
    expect(statMoneyOptions(-999_999)).toEqual({ decimals: 0 });
  });

  it('goes compact with two decimals from a million, by magnitude, and takes a sign by spreading', () => {
    expect(statMoneyOptions(1_054_300)).toEqual({ compact: true, decimals: 2 });
    expect(statMoneyOptions(-6_780_000)).toEqual({ compact: true, decimals: 2 });
    expect({ ...statMoneyOptions(1_000_000), signed: true }).toEqual({
      compact: true,
      decimals: 2,
      signed: true,
    });
  });
});

describe('isCompactAmount', () => {
  it('counts the digits the whole amount would show: seven or more go compact, in any currency', () => {
    expect(isCompactAmount(999_999)).toBe(false);
    expect(isCompactAmount(999_999.6)).toBe(true);
    expect(isCompactAmount(-1_000_000)).toBe(true);
    expect(isCompactAmount(Number.NaN)).toBe(false);
  });
});

describe('statTone', () => {
  it('has no tone at zero or for an unknown result', () => {
    expect(statTone(null)).toBeUndefined();
    expect(statTone(0)).toBeUndefined();
  });

  it('is green above zero and red under it', () => {
    expect(statTone(2)).toBe('gain');
    expect(statTone(-1)).toBe('loss');
  });
});

describe('lineMoneyOptions', () => {
  it('shows whole amounts up to five digits', () => {
    expect(lineMoneyOptions(99_999)).toEqual({ decimals: 0 });
    expect(lineMoneyOptions(-12_345)).toEqual({ decimals: 0 });
    expect(lineMoneyOptions(0)).toEqual({ decimals: 0 });
  });

  it('goes compact from six whole digits, whatever the sign', () => {
    expect(lineMoneyOptions(123_456)).toEqual({ compact: true, decimals: 0 });
    expect(lineMoneyOptions(-123_456)).toEqual({ compact: true, decimals: 0 });
    expect(lineMoneyOptions(1_234_567)).toEqual({ compact: true, decimals: 1 });
    // one decimal only for seven digits: "+12 mil. Kč" and "+123 mil. Kč" fit a cell at 320 pt
    expect(lineMoneyOptions(12_345_678)).toEqual({ compact: true, decimals: 0 });
    expect(lineMoneyOptions(-123_456_789)).toEqual({ compact: true, decimals: 0 });
  });

  it('reads the digits the amount rounds to, and never goes compact on a non-number', () => {
    expect(lineMoneyOptions(99_999.6)).toEqual({ compact: true, decimals: 0 });
    expect(lineMoneyOptions(Number.NaN)).toEqual({ decimals: 0 });
  });

  it('leaves the tiles one digit later', () => {
    expect(isCompactAmount(123_456)).toBe(false);
    expect(isCompactAmount(123_456, 6)).toBe(true);
  });
});
