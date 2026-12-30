import { useState } from "react";
import { Legend, Tooltip, niceTicks, useWidth } from "../charts";
import type { ChartSeries } from "../components/TimeChart";
import { usdCompact } from "../format";
import { usdAxis } from "./shared";

export const MUTED = "#6b6f85";

/** Lines over days since listing. Each line stops at the market's age. */
export function LaunchChart({ curves }: { curves: ChartSeries[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const length = Math.max(...curves.map((curve) => curve.values.length));
  const ticks = niceTicks(0, Math.max(1, ...curves.flatMap((curve) => curve.values.map((value) => value ?? 0))), 5);
  const top = ticks.at(-1)!;
  const height = 340;
  const pad = { top: 10, right: 54, bottom: 38, left: 60 };
  const plotW = Math.max(40, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const x = (day: number) => pad.left + (length > 1 ? (day / (length - 1)) * plotW : 0);
  const y = (value: number) => pad.top + (1 - value / top) * plotH;
  const every = Math.max(1, Math.ceil(length / Math.max(2, Math.floor(plotW / 60))));
  const coloured = curves.filter((curve) => curve.color !== MUTED);
  // Label line ends from the top down, and skip any that would collide.
  const labels: { curve: ChartSeries; y: number }[] = [];
  for (const curve of [...curves].sort((a, b) => Number(a.color === MUTED) - Number(b.color === MUTED))) {
    const at = y(curve.values.at(-1) ?? 0);
    if (labels.every((label) => Math.abs(label.y - at) > 12 || Math.abs(x(label.curve.values.length) - x(curve.values.length)) > 46)) labels.push({ curve, y: at });
  }
  const listed = hover === null ? [] : curves.filter((curve) => curve.values[hover] !== undefined).sort((a, b) => (b.values[hover] ?? 0) - (a.values[hover] ?? 0));

  return (
    <>
      <div className="chart" ref={ref} style={{ marginTop: 10 }}>
        <svg width={width} height={height} role="img" aria-label="Volume by day since listing, one line per market">
          {ticks.map((tick) => (
            <g key={tick}>
              <line className={tick === 0 ? "baseline" : "grid"} x1={pad.left} x2={pad.left + plotW} y1={y(tick)} y2={y(tick)} />
              <text className="axis" x={pad.left - 8} y={y(tick) + 4} textAnchor="end">
                {usdAxis(tick)}
              </text>
            </g>
          ))}
          {Array.from({ length }, (_, day) => day).filter((day) => day % every === 0).map((day) => (
            <text key={day} className="axis" x={x(day)} y={height - 20} textAnchor="middle">
              {day}
            </text>
          ))}
          <text className="axis" x={pad.left + plotW / 2} y={height - 3} textAnchor="middle">
            Days since listing
          </text>
          {[...curves].reverse().map((curve) => (
            <g key={curve.key}>
              <path d={curve.values.map((value, day) => `${day ? "L" : "M"}${x(day).toFixed(1)},${y(value ?? 0).toFixed(1)}`).join("")} fill="none" stroke={curve.color} strokeWidth={curve.color === MUTED ? 1.25 : 2} strokeLinejoin="round" />
              <circle cx={x(curve.values.length - 1)} cy={y(curve.values.at(-1) ?? 0)} r={curve.color === MUTED ? 2.5 : 4} fill={curve.color} stroke="var(--panel)" strokeWidth={curve.color === MUTED ? 0 : 2} />
            </g>
          ))}
          {labels.map(({ curve, y: at }) => (
            <text key={curve.key} className="value" x={x(curve.values.length - 1) + 8} y={at + 4}>
              {curve.label}
            </text>
          ))}
          {hover !== null && <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + plotH} />}
          <rect
            x={pad.left}
            y={pad.top}
            width={plotW}
            height={plotH}
            fill="transparent"
            onPointerMove={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              setHover(Math.min(length - 1, Math.max(0, Math.round(((event.clientX - box.left) / box.width) * (length - 1)))));
            }}
            onPointerLeave={() => setHover(null)}
          />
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
                      <b>Day {hover}</b>
                      {listed.map((curve) => (
                        <div key={curve.key} className="tip-row">
                          <i style={{ background: curve.color }} />
                          {curve.label}
                          <span>{usdCompact(curve.values[hover] ?? 0)}</span>
                        </div>
                      ))}
                    </>
                  ),
                }
          }
        />
      </div>
      <Legend items={[...coloured.map(({ key, label, color }) => ({ key, label, color })), ...(coloured.length < curves.length ? [{ key: "older", label: "Older markets", color: MUTED }] : [])]} />
    </>
  );
}
