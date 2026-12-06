import type { LinePoint } from '@/components/charts/MoonyLineChart';
import { markedRecords } from '@/utils/balance-records';

interface BalanceRecordPoint {
  id: string;
  amount: string | number;
  /** UTC day start (unix seconds). */
  asOf: number;
  /** 'statement' for a record a bank statement wrote; absent or 'manual' is entered by hand. */
  source?: string;
  sourceBatchId?: string | null;
}

/** A reading of the balance line and whether its segment comes from a statement record. */
export interface StatementPoint extends LinePoint {
  /** Present (true) only on a statement's segment, so a hand-kept line is plain points. */
  fromStatement?: true;
}

/**
 * The account detail hero's step line (spec §8.4, "the balance-record line with ○ marks"): a balance
 * changes only at a record, so the line steps from record to record and holds the newest one until
 * today. A window `start` enters with the balance held from the record before it (no mark there);
 * `undefined` is the whole history. Records dated after today are ignored. The marks are the
 * records inside the window, but of the records a statement wrote only each import's newest
 * (`markedRecords`). Each point says whether the record holding its segment (the newest on or before
 * it) was written from a statement (`fromStatement`): those segments are drawn dashed, the rest solid.
 */
export function balanceLine(
  records: readonly BalanceRecordPoint[],
  todayDay: number,
  start: number | undefined
): { points: StatementPoint[]; marks: { id: string; t: number }[] } {
  const sorted = records.filter((r) => r.asOf <= todayDay).sort((a, b) => a.asOf - b.asOf);
  const inside = start === undefined ? sorted : sorted.filter((r) => r.asOf >= start);
  const before = start === undefined ? [] : sorted.filter((r) => r.asOf < start);
  const held = before[before.length - 1];

  const fromStatement = (r: BalanceRecordPoint | undefined) =>
    r?.source === 'statement' ? (true as const) : undefined;
  const points: StatementPoint[] = inside.map((r) => ({
    t: r.asOf,
    value: Number(r.amount) || 0,
    fromStatement: fromStatement(r),
  }));
  if (held && start !== undefined && points[0]?.t !== start) {
    points.unshift({
      t: start,
      value: Number(held.amount) || 0,
      fromStatement: fromStatement(held),
    });
  }
  const last = points[points.length - 1];
  if (last && last.t !== todayDay) {
    points.push({ t: todayDay, value: last.value, fromStatement: last.fromStatement });
  }

  return {
    points,
    marks: markedRecords(inside).map((r) => ({ id: r.id, t: r.asOf })),
  };
}
