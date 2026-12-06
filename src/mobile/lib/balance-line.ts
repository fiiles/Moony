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

/**
 * The account detail hero's step line (spec §8.4, "the balance-record line with ○ marks"): a balance
 * changes only at a record, so the line steps from record to record and holds the newest one until
 * today. A window `start` enters with the balance held from the record before it (no mark there);
 * `undefined` is the whole history. Records dated after today are ignored. The marks are the
 * records inside the window, but of the records a statement wrote only each import's newest
 * (`markedRecords`); the part of the line that comes from statements is `dashedUntil` (drawn dashed).
 */
export function balanceLine(
  records: readonly BalanceRecordPoint[],
  todayDay: number,
  start: number | undefined
): { points: LinePoint[]; marks: { id: string; t: number }[]; dashedUntil: number | undefined } {
  const sorted = records.filter((r) => r.asOf <= todayDay).sort((a, b) => a.asOf - b.asOf);
  const inside = start === undefined ? sorted : sorted.filter((r) => r.asOf >= start);
  const before = start === undefined ? [] : sorted.filter((r) => r.asOf < start);
  const held = before[before.length - 1];

  const points: LinePoint[] = inside.map((r) => ({ t: r.asOf, value: Number(r.amount) || 0 }));
  if (held && start !== undefined && points[0]?.t !== start) {
    points.unshift({ t: start, value: Number(held.amount) || 0 });
  }
  const last = points[points.length - 1];
  if (last && last.t !== todayDay) points.push({ t: todayDay, value: last.value });

  // The statement's part of the line (C4): up to the record after the newest statement record, or
  // to today when that record is the newest; nothing to dash when it ends before the window
  const lastStatement = sorted.map((r) => r.source).lastIndexOf('statement');
  const until = lastStatement < 0 ? undefined : (sorted[lastStatement + 1]?.asOf ?? todayDay);
  const dashedUntil =
    until === undefined || (start !== undefined && until <= start) ? undefined : until;

  return {
    points,
    marks: markedRecords(inside).map((r) => ({ id: r.id, t: r.asOf })),
    dashedUntil,
  };
}
