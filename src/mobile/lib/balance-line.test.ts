import { describe, expect, it } from 'vitest';
import { balanceLine } from './balance-line';
const DAY = 86_400;
const TODAY = Date.UTC(2026, 9, 16) / 1000;
const rec = (daysAgo: number, amount: string, id = String(daysAgo)) => ({
  id,
  amount,
  asOf: TODAY - daysAgo * DAY,
});

describe('balanceLine', () => {
  it('steps through the records and holds the newest value until today', () => {
    const { points, marks } = balanceLine([rec(40, '100'), rec(10, '150')], TODAY, undefined);
    expect(points).toEqual([
      { t: TODAY - 40 * DAY, value: 100 },
      { t: TODAY - 10 * DAY, value: 150 },
      { t: TODAY, value: 150 },
    ]);
    expect(marks.map((m) => m.id)).toEqual(['40', '10']);
  });
  it('enters the window with the balance held before it', () => {
    const { points, marks } = balanceLine(
      [rec(40, '100'), rec(10, '150')],
      TODAY,
      TODAY - 30 * DAY
    );
    expect(points[0]).toEqual({ t: TODAY - 30 * DAY, value: 100 });
    expect(marks).toHaveLength(1);
  });
  it('is empty without a record and ignores records after today', () => {
    expect(balanceLine([], TODAY, undefined).points).toEqual([]);
    expect(balanceLine([rec(-3, '1')], TODAY, undefined).points).toEqual([]);
  });
  it('does not duplicate today', () => {
    expect(balanceLine([rec(0, '7')], TODAY, undefined).points).toEqual([{ t: TODAY, value: 7 }]);
  });
  describe('statement segments', () => {
    const st = (daysAgo: number, id: string, source = 'statement') => ({
      ...rec(daysAgo, '100', id),
      source,
      sourceBatchId: source === 'statement' ? 'b' : null,
    });
    const flags = (records: ReturnType<typeof st>[], start?: number) =>
      balanceLine(records, TODAY, start).points.map((p) => p.fromStatement === true);

    it('dashes only from a statement record on (H, H, S)', () => {
      expect(flags([st(40, 'h1', 'manual'), st(30, 'h2', 'manual'), st(10, 's')])).toEqual([
        false,
        false,
        true,
        true,
      ]);
    });
    it('draws two dashed pieces around a hand record (S, H, S)', () => {
      expect(flags([st(40, 's1'), st(30, 'h', 'manual'), st(10, 's2')])).toEqual([
        true,
        false,
        true,
        true,
      ]);
    });
    it('is all dashed for a statement alone and not at all by hand', () => {
      expect(flags([st(40, 'a'), st(10, 'b')]).every(Boolean)).toBe(true);
      expect(flags([st(40, 'a', 'manual'), st(10, 'b', 'manual')]).some(Boolean)).toBe(false);
    });
    it('counts a statement record edited by hand as solid', () => {
      expect(flags([st(40, 'a'), st(10, 'b', 'manual')])).toEqual([true, false, false]);
    });
    it('holds the window start by the record before it', () => {
      const records = [st(60, 's'), st(10, 'h', 'manual')];
      // a statement record before the window dashes the entry point, the hand record after it not
      expect(flags(records, TODAY - 30 * DAY)).toEqual([true, false, false]);
      // all of it before the window: the held value is dashed to today
      expect(flags([st(60, 's')], TODAY - 30 * DAY)).toEqual([true, true]);
    });
    it('keeps one mark per import', () => {
      const { marks } = balanceLine(
        [st(40, 'a'), st(30, 'b'), st(10, 'c', 'manual')],
        TODAY,
        undefined
      );
      expect(marks.map((m) => m.id)).toEqual(['b', 'c']);
    });
  });
});
