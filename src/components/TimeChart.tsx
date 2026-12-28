import { useMemo, useState, type ReactNode } from "react";
import { DAY_MS, HOUR_MS } from "../analytics";
import { Empty, Legend, Tooltip, niceTicks, useWidth } from "../charts";
import { timeGaps, timeTicks } from "../timeTicks";

export type ChartSeries = { key: string; label: string; color: string; values: (number | null)[] };
type Props = {
  /** bars: stacked columns. line: one line per series. share: stacked parts of 100%. */
  kind: "bars" | "line" | "share";
  starts: number[];
  bucketMs: number;
  series: ChartSeries[];
  format: (value: number) => string;
  axisFormat?: (value: number) => string;
  label: string;
  height?: number;
  /** Vertical lines for events such as a listing. */
  markers?: { at: number; label: string }[];
  /** Lines start at zero unless this is false. */
  zero?: boolean;
  /** Extra tooltip content for a bucket. */
  detail?: (index: number) => ReactNode;
  /** The last bucket is still filling up: drawn lighter. */
  partialLast?: boolean;
  /** The first bucket is only partly inside the range. */
  partialFirst?: boolean;
  /** For snapshots taken at irregular times: labels follow the clock, and the line breaks where two points are further apart than this. */
  maxGapMs?: number;
  legend?: boolean;
  empty?: string;
};

const UTC = "UTC";
export function bucketLabel(ms: number, bucketMs: number): string {
  if (bucketMs < DAY_MS) return new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const text = new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: UTC });
  return bucketMs > DAY_MS ? `Week of ${text}` : text;
}
/** Hours for short spans, dates once the axis covers more than two days. */
const tickLabel = (ms: number, bucketMs: number, spanMs: number) =>
  bucketMs < DAY_MS && spanMs <= 2 * DAY_MS ? new Date(ms).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false }) : new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: UTC });

/** Columns are at most 24px wide, with a 4px rounded top and a 2px gap between stacked parts. */
function column(x: number, y: number, w: number, h: number, rounded: boolean, down = false) {
  const r = rounded ? Math.min(4, w / 2, h) : 0;
  if (!r) return `M${x},${y}h${w}v${h}h${-w}Z`;
  return down ? `M${x},${y}h${w}v${h - r}q0,${r} ${-r},${r}h${2 * r - w}q${-r},0 ${-r},${-r}Z` : `M${x},${y + h}v${r - h}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}Z`;
}

export function TimeChart({ kind, starts, bucketMs, series, format, axisFormat = format, label, height = 240, markers = [], zero = true, detail, partialLast, partialFirst, maxGapMs, legend = series.length > 1, empty = "No data in this range." }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const totals = useMemo(() => starts.map((_, index) => series.reduce((total, item) => total + (item.values[index] ?? 0), 0)), [starts, series]);
  const present = series.flatMap((item) => item.values.filter((value): value is number => value !== null && Number.isFinite(value)));
  const hasData = kind === "line" ? present.length > 0 : present.some((value) => value !== 0);
  if (!hasData || !starts.length)
    return (
      <div ref={ref} style={{ minHeight: height }}>
        <Empty>{empty}</Empty>
      </div>
    );

  const extremes = (() => {
    if (kind === "share") return [0, 1];
    if (kind === "line") return [zero ? Math.min(0, ...present) : Math.min(...present), zero ? Math.max(0, ...present) : Math.max(...present)];
    const positive = starts.map((_, index) => series.reduce((total, item) => total + Math.max(0, item.values[index] ?? 0), 0));
    const negative = starts.map((_, index) => series.reduce((total, item) => total + Math.min(0, item.values[index] ?? 0), 0));
    return [Math.min(0, ...negative), Math.max(0, ...positive)];
  })();
  const ticks = kind === "share" ? [0, 0.25, 0.5, 0.75, 1] : niceTicks(extremes[0], extremes[1], height < 180 ? 3 : 4);
  const low = ticks[0];
  const high = ticks.at(-1)!;
  const axisWidth = Math.max(...ticks.map((tick) => axisFormat(tick).length)) * 6.6 + 12;
  const pad = { top: markers.length ? 22 : 8, right: 12, bottom: 24, left: Math.min(84, Math.max(34, axisWidth)) };
  const plotW = Math.max(40, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const slot = plotW / starts.length;
  const first = starts[0];
  const spanMs = starts.at(-1)! - first;
  const x = (index: number) => (kind === "bars" ? pad.left + slot * (index + 0.5) : pad.left + (spanMs > 0 ? ((starts[index] - first) / spanMs) * plotW : plotW / 2));
  const y = (value: number) => pad.top + ((high - value) / (high - low || 1)) * plotH;
  const barW = Math.max(1, Math.min(24, slot - (slot > 6 ? 2 : slot > 3 ? 1 : 0.4)));

  const every = Math.max(1, Math.ceil(starts.length / Math.max(2, Math.floor(plotW / 84))));
  const labelled = starts.map((_, index) => index).filter((index) => (starts.length <= 2 ? true : index % every === Math.floor(every / 2)));
  const labels = maxGapMs && kind === "line" ? timeTicks(first, starts.at(-1)!, Math.max(2, Math.floor(plotW / 84))).map((at) => ({ at, x: pad.left + (spanMs > 0 ? ((at - first) / spanMs) * plotW : plotW / 2) })) : labelled.map((index) => ({ at: starts[index], x: x(index) }));
  const gaps = maxGapMs && kind === "line" ? timeGaps(starts, maxGapMs).map(({ from, to }) => ({ from, x: x(starts.indexOf(from)), end: x(starts.indexOf(to)) })) : [];
  const markerX = (at: number) => (kind === "bars" ? pad.left + ((at - first) / bucketMs) * slot : pad.left + (spanMs > 0 ? ((at - first) / spanMs) * plotW : 0));
  const visibleMarkers = markers.filter((marker) => marker.at >= first && marker.at <= starts.at(-1)! + bucketMs).map((marker) => ({ ...marker, x: markerX(marker.at) })).sort((a, b) => a.x - b.x);

  const nearest = (clientX: number, box: DOMRect) => {
    const position = pad.left + ((clientX - box.left) / box.width) * plotW;
    if (kind === "bars") return Math.min(starts.length - 1, Math.max(0, Math.floor((position - pad.left) / slot)));
    let best = 0;
    for (let index = 1; index < starts.length; index += 1) if (Math.abs(x(index) - position) < Math.abs(x(best) - position)) best = index;
    return best;
  };

  let marks: ReactNode;
  if (kind === "bars") {
    marks = starts.map((start, index) => {
      let above = 0;
      let below = 0;
      const parts = series.map((item) => ({ item, value: item.values[index] ?? 0 })).filter(({ value }) => value !== 0);
      const topKey = parts.findLast(({ value }) => value > 0)?.item.key;
      const bottomKey = parts.findLast(({ value }) => value < 0)?.item.key;
      return (
        <g key={start} opacity={(hover === null || hover === index ? 1 : 0.5) * ((partialLast && index === starts.length - 1) || (partialFirst && index === 0) ? 0.6 : 1)}>
          {parts.map(({ item, value }) => {
            const from = value > 0 ? above : below;
            if (value > 0) above += value;
            else below += value;
            const top = y(Math.max(from, from + value));
            const bottom = y(Math.min(from, from + value));
            const gap = from !== 0 && bottom - top > 3 ? 2 : 0;
            const h = Math.max(0.5, bottom - top - gap);
            return <path key={item.key} d={column(x(index) - barW / 2, value > 0 ? top : top + gap, barW, h, item.key === (value > 0 ? topKey : bottomKey), value < 0)} fill={item.color} />;
          })}
        </g>
      );
    });
  } else if (kind === "share") {
    const edges = starts.map((_, index) => {
      let running = 0;
      return series.map((item) => (running += totals[index] > 0 ? (item.values[index] ?? 0) / totals[index] : 0));
    });
    marks = series.map((item, order) => {
      const top = starts.map((_, index) => `${x(index)},${y(edges[index][order])}`);
      const bottom = starts.map((_, index) => `${x(index)},${y(order ? edges[index][order - 1] : 0)}`).reverse();
      return <polygon key={item.key} points={[...top, ...bottom].join(" ")} fill={item.color} stroke="var(--panel)" strokeWidth={1.5} strokeLinejoin="round" />;
    });
  } else {
    marks = series.map((item) => {
      const runs: number[][] = [];
      item.values.forEach((value, index) => {
        if (value === null || !Number.isFinite(value)) return;
        const run = runs.at(-1);
        if (run && run.at(-1) === index - 1 && !(maxGapMs && starts[index] - starts[index - 1] > maxGapMs)) run.push(index);
        else runs.push([index]);
      });
      const end = runs.at(-1)?.at(-1);
      const path = (run: number[]) => run.map((index, order) => `${order ? "L" : "M"}${x(index).toFixed(1)},${y(item.values[index]!).toFixed(1)}`).join("");
      const base = y(Math.min(high, Math.max(low, 0)));
      return (
        <g key={item.key}>
          {series.length === 1 && runs.filter((run) => run.length > 1).map((run) => <path key={run[0]} d={`${path(run)}L${x(run.at(-1)!)},${base}L${x(run[0])},${base}Z`} fill={item.color} opacity={0.12} />)}
          {runs.map((run) => (run.length > 1 ? <path key={run[0]} d={path(run)} fill="none" stroke={item.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /> : <circle key={run[0]} cx={x(run[0])} cy={y(item.values[run[0]]!)} r={3} fill={item.color} />))}
          {end !== undefined && series.length <= 5 && <circle cx={x(end)} cy={y(item.values[end]!)} r={4} fill={item.color} stroke="var(--panel)" strokeWidth={2} />}
        </g>
      );
    });
  }

  const rows = hover === null ? [] : series.map((item) => ({ item, value: item.values[hover] ?? null }));
  const shown = (kind === "bars" ? rows.filter(({ value }) => value || series.length === 1) : rows.filter(({ value }) => value !== null)).reverse();
  const listed = kind === "line" && shown.length > 6 ? shown.sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, 8) : shown;

  return (
    <>
      <div className="chart" ref={ref}>
        <svg width={width} height={height} role="img" aria-label={label}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line className={tick === 0 ? "baseline" : "grid"} x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
              <text className="axis" x={pad.left - 8} y={y(tick) + 4} textAnchor="end">
                {axisFormat(tick || 0)}
              </text>
            </g>
          ))}
          {visibleMarkers.map((marker, index) => {
            const room = (visibleMarkers[index + 1]?.x ?? width) - marker.x > marker.label.length * 6 + 8;
            return (
              <g key={`${marker.at}${marker.label}`}>
                <line className="marker" x1={marker.x} x2={marker.x} y1={8} y2={pad.top + plotH} />
                {room && (
                  <text className="marker" x={marker.x + 4} y={15}>
                    {marker.label}
                  </text>
                )}
              </g>
            );
          })}
          {gaps.map((gap) => (
            <g key={gap.from}>
              <rect className="no-data" x={gap.x} y={pad.top} width={gap.end - gap.x} height={plotH} />
              {gap.end - gap.x > 90 && (
                <text className="axis" x={(gap.x + gap.end) / 2} y={pad.top + plotH / 2 + 4} textAnchor="middle">
                  No snapshots
                </text>
              )}
            </g>
          ))}
          {marks}
          {labels.map((item) => (
            <text key={item.at} className="axis" x={Math.min(width - 24, Math.max(pad.left, item.x))} y={height - 6} textAnchor="middle">
              {tickLabel(item.at, bucketMs, spanMs)}
            </text>
          ))}
          {hover !== null && kind !== "bars" && (
            <>
              <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + plotH} />
              {kind === "line" && rows.map(({ item, value }) => value !== null && <circle key={item.key} cx={x(hover)} cy={y(value)} r={4} fill={item.color} stroke="var(--panel)" strokeWidth={2} />)}
            </>
          )}
          <rect x={pad.left} y={pad.top} width={plotW} height={plotH} fill="transparent" onPointerMove={(event) => setHover(nearest(event.clientX, event.currentTarget.getBoundingClientRect()))} onPointerLeave={() => setHover(null)} />
        </svg>
        <Tooltip
          width={width}
          tip={
            hover === null
              ? null
              : {
                  x: x(hover),
                  y: 8,
                  content: (
                    <>
                      <b>{bucketLabel(starts[hover], bucketMs)}</b>
                      {partialLast && hover === starts.length - 1 && " · so far"}
                      {partialFirst && hover === 0 && " · part of the week"}
                      {listed.map(({ item, value }) => (
                        <div key={item.key} className="tip-row">
                          <i style={{ background: item.color }} />
                          {item.label}
                          <span>{kind === "share" ? `${(totals[hover] > 0 ? ((value ?? 0) / totals[hover]) * 100 : 0).toFixed(1)}%` : format(value ?? 0)}</span>
                        </div>
                      ))}
                      {kind !== "line" && series.length > 1 && (
                        <div className="tip-row">
                          Total<span>{format(totals[hover])}</span>
                        </div>
                      )}
                      {detail?.(hover)}
                    </>
                  ),
                }
          }
        />
      </div>
      {legend && <Legend items={series.map(({ key, label: name, color }) => ({ key, label: name, color }))} />}
    </>
  );
}

/** Rows for a card's table view and CSV export. */
export function seriesTable(starts: number[], bucketMs: number, series: ChartSeries[]) {
  return { columns: [bucketMs < HOUR_MS * 24 ? "Time" : "Date (UTC)", ...series.map((item) => item.label)], rows: starts.map((start, index) => [bucketMs < DAY_MS ? new Date(start).toISOString() : new Date(start).toISOString().slice(0, 10), ...series.map((item) => item.values[index] ?? null)]) };
}
