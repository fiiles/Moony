import { describe, expect, it } from 'vitest';
import { allocationPercents, allocationSlices, conjoin, foldedLabel } from './allocation-percent';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const fold = { pair: (a: string, b: string) => a + ' & ' + b, many: 'More classes' };

describe('allocationPercents', () => {
  it('adds up to exactly 100 where per-item rounding gives 99', () => {
    // [33.4, 33.3, 33.3] % rounds to 33 + 33 + 33 = 99
    const result = allocationPercents([334, 333, 333]);
    expect(sum(result)).toBe(100);
    expect(result).toEqual([34, 33, 33]);
  });

  it('adds up to exactly 100 where per-item rounding gives 103', () => {
    // [12.5 x 5, 37.5] % rounds to 13 x 5 + 38 = 103
    const result = allocationPercents([125, 125, 125, 125, 125, 375]);
    expect(sum(result)).toBe(100);
    // the biggest class wins a tie on the remainder
    expect(result[5]).toBe(38);
    expect(result.every((p) => Number.isInteger(p))).toBe(true);
  });

  it('keeps every share within one point of its exact value', () => {
    const values = [123.4, 56.7, 890.1, 2.3, 45.6, 0.5];
    const total = sum(values);
    const result = allocationPercents(values);
    expect(sum(result)).toBe(100);
    result.forEach((p, i) => {
      expect(Math.abs(p - (values[i] / total) * 100)).toBeLessThan(1);
    });
  });

  it('never gives a share to a class without value', () => {
    expect(allocationPercents([1, 1, 1, 0])).toEqual([34, 33, 33, 0]);
    expect(allocationPercents([100, 0, 0])).toEqual([100, 0, 0]);
  });

  it('is zero everywhere when there is nothing to allocate', () => {
    expect(allocationPercents([0, 0, 0])).toEqual([0, 0, 0]);
    expect(allocationPercents([])).toEqual([]);
  });

  it('ignores negative and non-finite values', () => {
    expect(allocationPercents([50, -20, NaN, 50])).toEqual([50, 0, 0, 50]);
  });

  it('supports decimals and still adds up', () => {
    const result = allocationPercents([1, 1, 1], 1);
    expect(result).toEqual([33.4, 33.3, 33.3]);
    expect(Math.round(sum(result) * 10) / 10).toBe(100);
  });

  it('gives equal classes the same share when they divide evenly', () => {
    expect(allocationPercents([1, 1, 1, 1])).toEqual([25, 25, 25, 25]);
  });
});

describe('allocationSlices', () => {
  const seg = (key: string, value: number) => ({ key, label: key.toUpperCase(), value });

  it('sorts by size and keeps the four largest as series', () => {
    const { slices, total } = allocationSlices([seg('a', 10), seg('b', 40), seg('c', 30)], {
      fold,
    });
    expect(slices.map((s) => s.key)).toEqual(['b', 'c', 'a']);
    expect(slices.map((s) => s.series)).toEqual([0, 1, 2]);
    expect(slices.map((s) => s.percent)).toEqual([50, 38, 12]);
    expect(total).toBe(80);
  });

  it('names a fold of two classes by both, largest first', () => {
    const { slices } = allocationSlices(
      [seg('a', 50), seg('b', 20), seg('c', 10), seg('d', 10), seg('e', 6), seg('f', 4)],
      { fold }
    );
    expect(slices.map((s) => s.key)).toEqual(['a', 'b', 'c', 'd', 'other']);
    expect(slices[4]).toMatchObject({ label: 'E & F', value: 10, series: 'other', percent: 10 });
    expect(sum(slices.map((s) => s.percent))).toBe(100);
  });

  it('keeps the name of a single folded class', () => {
    const { slices } = allocationSlices(
      [seg('a', 50), seg('b', 20), seg('c', 10), seg('d', 10), seg('e', 6)],
      { fold }
    );
    expect(slices[4]).toMatchObject({ key: 'other', label: 'E', series: 'other' });
  });

  it('calls three or more folded classes by the general label', () => {
    const { slices } = allocationSlices(
      [
        seg('a', 50),
        seg('b', 20),
        seg('c', 10),
        seg('d', 10),
        seg('e', 6),
        seg('f', 4),
        seg('g', 3),
      ],
      { fold }
    );
    expect(slices[4].label).toBe('More classes');
  });

  it('names a fold together with the extra bucket', () => {
    const { slices } = allocationSlices(
      [seg('a', 50), seg('b', 20), seg('c', 10), seg('d', 10), seg('e', 6)],
      { fold, otherSegment: { key: 'untagged', label: 'Untagged', value: 2 } }
    );
    expect(slices[4].label).toBe('E & Untagged');
  });

  it('leaves out empty and negative classes', () => {
    const { slices } = allocationSlices([seg('a', 0), seg('b', -5), seg('c', 7)], {
      fold,
    });
    expect(slices.map((s) => s.key)).toEqual(['c']);
  });

  it('draws an extra bucket in the other shade under its own label', () => {
    const { slices } = allocationSlices([seg('a', 30)], {
      fold,
      otherSegment: { key: 'untagged', label: 'Untagged', value: 10 },
    });
    expect(slices.map((s) => [s.label, s.series])).toEqual([
      ['A', 0],
      ['Untagged', 'other'],
    ]);
  });

  it('is empty with nothing to allocate', () => {
    expect(allocationSlices([], { fold })).toEqual({ slices: [], total: 0 });
  });
});

describe('foldedLabel', () => {
  it('keeps one name, joins two, and calls more by the general label', () => {
    expect(foldedLabel(['Krypto'], fold)).toBe('Krypto');
    expect(foldedLabel(['Krypto', 'Dluhopisy'], fold)).toBe('Krypto & Dluhopisy');
    expect(foldedLabel(['A', 'B', 'C'], fold)).toBe('More classes');
  });
});

describe('conjoin without Intl.ListFormat', () => {
  it('falls back to a comma list instead of throwing', () => {
    const original = Intl.ListFormat;
    Object.defineProperty(Intl, 'ListFormat', { value: undefined, configurable: true });
    try {
      expect(conjoin('en', 'Crypto', 'bonds')).toBe('Crypto, bonds');
    } finally {
      Object.defineProperty(Intl, 'ListFormat', { value: original, configurable: true });
    }
  });
});

describe('conjoin', () => {
  it("joins two names by the language's own rule", () => {
    expect(conjoin('es', 'Cripto', 'inmuebles')).toBe('Cripto e inmuebles');
    expect(conjoin('es', 'Inmuebles', 'cripto')).toBe('Inmuebles y cripto');
    expect(conjoin('cs', 'Krypto', 'dluhopisy')).toBe('Krypto a\u00a0dluhopisy'); // Czech keeps the conjunction with the next word
    expect(conjoin('de', 'Krypto', 'Anleihen')).toBe('Krypto und Anleihen');
    expect(conjoin('en', 'Crypto', 'bonds')).toBe('Crypto and bonds');
  });
});
