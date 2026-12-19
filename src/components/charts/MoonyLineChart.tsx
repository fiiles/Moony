import { useMemo, useState, type ReactNode } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useFormat } from '@/lib/use-format';
import { useChartTokens } from '@/theme/ThemeProvider';
import {
  clusterEvents,
  niceTicks,
  valueAt,
  valueDomain,
  type ChartEvent,
  type EventCluster,
} from '@/utils/chart-scale';
import { ChartTip, FloatingTip } from '@/components/charts/ChartTip';
import { TimeAxis } from '@/components/charts/ChartAxis';
import { useTickFormatter } from '@/components/charts/use-tick-formatter';
import { EventMark } from '@/components/charts/EventMarkers';
import { cn } from '@/lib/utils';

export interface LinePoint {
  /** Unix seconds. */
  t: number;
  value: number;
  /** Cost basis ("Vloženo"), drawn as a dashed step line when present. */
  cost?: number;
}

export interface LineTip {
  title: ReactNode;
  lines?: ReactNode[];
}

/** A horizontal reference line with its label (above the line unless `labelBelow`). */
export interface ChartReference {
  value: number;
  label?: string;
  color?: string;
  labelBelow?: boolean;
}
export interface MoonyLineChartProps<E extends ChartEvent = ChartEvent> {
  points: LinePoint[];
  /** Zero baseline for "Vše"; otherwise truncated with 15 % headroom below (README §8). */
  zeroBaseline?: boolean;
  height?: number;
  /** Money formatter for ticks and the default tooltip (caller decides the currency). */
  formatValue: (value: number) => string;
  /** Compact formatter for the value ticks ("250 tis."); defaults to the locale's compact number. */
  formatTick?: (value: number) => string;
  /** Tooltip for a hovered point; default: value + date (+ cost and return when `cost` exists). */
  renderTip?: (point: LinePoint) => LineTip;
  /** Horizontal reference ("Cílová cena", a target line). */
  reference?: ChartReference;
  /** Several horizontal references (a watch's buy and sell target); drawn after `reference`. */
  references?: readonly ChartReference[];
  /** Time-trace events (single-entity charts only, README §9). */
  events?: E[];
  renderEventTip?: (cluster: EventCluster<E>) => LineTip;
  /** Id of the event highlighted from outside (hovered table row). */
  hotEventId?: string | null;
  onHotEventChange?: (id: string | null) => void;
  onEventClick?: (cluster: EventCluster<E>) => void;
  /** Hide the time axis under the chart (when the caller draws its own). */
  hideAxis?: boolean;
  /**
   * Unix seconds from which the series is a plan (a schedule, a forecast): points
   * after it are drawn dashed, the area fade and the end ring stop at the last
   * actual point (README §8 "projected").
   */
  projectedFrom?: number;
  /**
   * Unix seconds the time axis extends to when later than the last point: a balance
   * line that stops at the newest record while the axis still ends with "Dnes".
   */
  axisEnd?: number;
  /**
   * Draw the value as a step line: it holds until the next point and jumps there (a
   * bank balance known only from records), instead of sloping between points.
   */
  step?: boolean;
  className?: string;
}

/** Above Recharts' active dot (1200) and cursor line (1100), below labels (2000). */
const MARK_Z_INDEX = 1300;

interface Row extends LinePoint {
  cost?: number;
  /** The actual part of the series (all of it without `projectedFrom`). */
  actual?: number;
  /** The projected part, sharing the split point with `actual`. */
  projected?: number;
}

/** Rows split at `projectedFrom`, with an interpolated reading at the split when none exists. */
function splitRows(points: LinePoint[], projectedFrom: number | undefined): Row[] {
  if (projectedFrom === undefined) return points.map((p) => ({ ...p, actual: p.value }));
  const withSplit =
    points.length > 1 &&
    projectedFrom > points[0].t &&
    projectedFrom < points[points.length - 1].t &&
    !points.some((p) => p.t === projectedFrom)
      ? [...points, { t: projectedFrom, value: valueAt(points, projectedFrom) }].sort(
          (a, b) => a.t - b.t
        )
      : points;
  return withSplit.map((p) => ({
    ...p,
    actual: p.t <= projectedFrom ? p.value : undefined,
    projected: p.t >= projectedFrom ? p.value : undefined,
  }));
}

/** Value of the last point on or before `t` (the first point's before it): a step line's height. */
function heldValueAt(points: readonly { t: number; value: number }[], t: number): number {
  let value = points[0]?.value ?? 0;
  for (const p of points) {
    if (p.t > t) break;
    value = p.value;
  }
  return value;
}

/**
 * Value line over time (design system §8): one right-hand value axis with
 * nice ticks, light grid, 2.25 px line in `chart-line` with an area fade,
 * dashed "Vloženo" step line, last point as a white ring, crosshair and dark
 * tooltip on hover. With `events` it carries the time trace (§9).
 */
export function MoonyLineChart<E extends ChartEvent = ChartEvent>({
  points,
  zeroBaseline = false,
  height = 200,
  formatValue,
  formatTick,
  renderTip,
  reference,
  references,
  events,
  renderEventTip,
  hotEventId = null,
  onHotEventChange,
  onEventClick,
  hideAxis = false,
  projectedFrom,
  axisEnd,
  step = false,
  className,
}: MoonyLineChartProps<E>) {
  const fmt = useFormat();
  const tk = useChartTokens();
  const [hover, setHover] = useState<{ cluster: EventCluster<E>; x: number; y: number } | null>(
    null
  );
  const [width, setWidth] = useState(0);

  const data: Row[] = useMemo(() => splitRows(points, projectedFrom), [points, projectedFrom]);
  const t0 = data[0]?.t ?? 0;
  const lastT = data[data.length - 1]?.t ?? t0;
  const t1 = axisEnd !== undefined && axisEnd > lastT ? axisEnd : lastT;
  const hasCost = data.some((p) => p.cost !== undefined);
  const hasProjected = data.some((p) => p.projected !== undefined);
  const curve = step ? 'stepAfter' : 'linear';

  const lines = useMemo(
    () => [...(reference ? [reference] : []), ...(references ?? [])],
    [reference, references]
  );
  const domain = useMemo(() => {
    const values = data.flatMap((p) => (p.cost !== undefined ? [p.value, p.cost] : [p.value]));
    values.push(...lines.map((line) => line.value));
    return valueDomain(values, { zeroBaseline });
  }, [data, zeroBaseline, lines]);
  const ticks = useMemo(() => niceTicks(domain[0], domain[1], 4), [domain]);

  const clusters = useMemo(
    () => (events && events.length > 0 ? clusterEvents(events, t0, t1) : []),
    [events, t0, t1]
  );
  const markers = useMemo(
    () =>
      clusters.map((c) => ({
        t: c.t,
        y: step ? heldValueAt(data, c.t) : valueAt(data, c.t),
        cluster: c,
      })),
    [clusters, data, step]
  );

  const { tickFormatter, axisWidth } = useTickFormatter(ticks, formatTick);
  // The end ring sits on the last actual reading ("Dnes" when the rest is a plan).
  const last = [...data].reverse().find((p) => p.actual !== undefined);

  const defaultTip = (p: LinePoint): LineTip => {
    const lines: ReactNode[] = [fmt.day(p.t)];
    if (p.cost !== undefined) {
      lines.push(formatValue(p.cost));
      lines.push(formatValue(p.value - p.cost));
    }
    return { title: formatValue(p.value), lines };
  };
  const tip = renderTip ?? defaultTip;

  const clearHover = () => {
    setHover(null);
    onHotEventChange?.(null);
  };

  if (data.length === 0) return <div className={className} style={{ height }} />;

  return (
    <div className={cn('relative', className)}>
      <div
        style={{ height }}
        className="[&_.recharts-surface]:overflow-visible"
        onMouseLeave={() => {
          // Safety net: a mark that vanished under the pointer never fires its own leave.
          if (hover) clearHover();
        }}
      >
        <ResponsiveContainer width="100%" height="100%" onResize={(w) => setWidth(w)} debounce={50}>
          <ComposedChart data={data} margin={{ top: 14, right: 0, bottom: 6, left: 0 }}>
            <CartesianGrid vertical={false} stroke={tk.grid} strokeDasharray="0" />
            <XAxis
              dataKey="t"
              type="number"
              domain={[t0, t1]}
              hide
              allowDataOverflow
              scale="linear"
            />
            <YAxis
              orientation="right"
              width={axisWidth}
              domain={domain}
              ticks={ticks}
              axisLine={false}
              tickLine={false}
              tickMargin={10}
              tick={{ fill: tk.axis, fontSize: 10, fontWeight: 500 }}
              tickFormatter={tickFormatter}
              allowDataOverflow
            />
            <Tooltip
              cursor={{ stroke: tk.crosshair, strokeDasharray: '2 3', strokeWidth: 1 }}
              isAnimationActive={false}
              active={hover ? false : undefined}
              wrapperStyle={{ outline: 'none', zIndex: 6 }}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as Row | undefined;
                if (!active || !row || hover) return null;
                const { title, lines } = tip(row);
                return <ChartTip title={title} lines={lines} />;
              }}
            />
            <Area
              type={curve}
              dataKey="actual"
              stroke="none"
              fill={tk.fill}
              fillOpacity={1}
              isAnimationActive={false}
              activeDot={false}
              baseValue={domain[0]}
            />
            {hasCost && (
              <Line
                type="stepAfter"
                dataKey="cost"
                stroke={tk.cost}
                strokeWidth={1.5}
                strokeDasharray="3 4"
                dot={false}
                activeDot={false}
                isAnimationActive={false}
                connectNulls
              />
            )}
            <Line
              type={curve}
              dataKey="actual"
              stroke={tk.line}
              strokeWidth={2.25}
              strokeLinecap="round"
              strokeLinejoin="round"
              dot={false}
              activeDot={{ r: 4, fill: tk.paper, stroke: tk.line, strokeWidth: 2 }}
              isAnimationActive={false}
            />
            {hasProjected && (
              <Line
                type={curve}
                dataKey="projected"
                stroke={tk.line}
                strokeWidth={2}
                strokeDasharray="4 4"
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={false}
                activeDot={{ r: 4, fill: tk.paper, stroke: tk.line, strokeWidth: 2 }}
                isAnimationActive={false}
              />
            )}
            {lines.map((line, i) => (
              <ReferenceLine
                key={i}
                y={line.value}
                stroke={line.color ?? tk.gain}
                strokeDasharray="4 4"
                strokeWidth={1.5}
                ifOverflow="extendDomain"
                label={
                  line.label
                    ? {
                        value: line.label,
                        position: line.labelBelow ? 'insideBottomRight' : 'insideTopRight',
                        fill: line.color ?? tk.gain,
                        fontSize: 10,
                        fontWeight: 650,
                      }
                    : undefined
                }
              />
            ))}
            {last && (
              <ReferenceDot
                x={last.t}
                y={last.value}
                r={4.5}
                fill={tk.paper}
                stroke={tk.line}
                strokeWidth={2}
                ifOverflow="visible"
              />
            )}
            {/* Marks are reference dots, not a Scatter: in Recharts 3 a graphical item with its
                own `data` replaces the chart data as the axis data, so the tooltip would resolve
                against the marks and stop following the line. Reference elements hold no data.
                They sit above the active dot (z-index 1200), which would otherwise cover a mark
                that falls on a data point and swallow its hover. */}
            {markers.map(({ t, y, cluster }) => {
              const hot =
                hover?.cluster.id === cluster.id ||
                (hotEventId !== null && cluster.events.some((e) => e.id === hotEventId));
              return (
                <ReferenceDot
                  key={cluster.id}
                  x={t}
                  y={y}
                  r={8}
                  ifOverflow="visible"
                  zIndex={MARK_Z_INDEX}
                  shape={({ cx, cy }) =>
                    cx === undefined || cy === undefined ? (
                      <g />
                    ) : (
                      <EventMark
                        cx={cx}
                        cy={cy}
                        type={cluster.type}
                        count={cluster.events.length}
                        hot={hot}
                        onEnter={() => {
                          setHover({ cluster, x: cx, y: cy });
                          onHotEventChange?.(cluster.events[0].id);
                        }}
                        onLeave={clearHover}
                        onClick={() => onEventClick?.(cluster)}
                      />
                    )
                  }
                />
              );
            })}
          </ComposedChart>
        </ResponsiveContainer>
        {hover && renderEventTip && (
          <FloatingTip x={hover.x} y={hover.y + 14} width={width}>
            <ChartTip {...renderEventTip(hover.cluster)} />
          </FloatingTip>
        )}
      </div>
      {!hideAxis && <TimeAxis t0={t0} t1={t1} gutter={axisWidth} />}
    </div>
  );
}
