import { useMemo } from "react";
import { HOUR_MS } from "../analytics";
import { assetClassColor, assetClassLabel, sortClasses } from "../assetClass";
import type { ChartSeries } from "../components/TimeChart";
import type { Monitor } from "../context";
import { liveBuckets, metricBy, rangeBuckets, type Buckets, type Interval, type Metric } from "../history";
import { dateTime } from "../format";

export const usdAxis = (value: number) => {
  const abs = Math.abs(value);
  const text = abs >= 1e9 ? `${+(abs / 1e9).toFixed(2)}B` : abs >= 1e6 ? `${+(abs / 1e6).toFixed(2)}M` : abs >= 1e3 ? `${+(abs / 1e3).toFixed(1)}K` : `${+abs.toFixed(2)}`;
  return `${value < 0 ? "−" : ""}$${text}`;
};
export const countAxis = (value: number) => (Math.abs(value) >= 10_000 ? `${+(value / 1000).toFixed(1)}K` : value.toLocaleString("en-US", { maximumFractionDigits: 1 }));
export const runningTotal = (values: number[], start = 0) => values.map(((total) => (value: number) => (total += value))(start));

/** Buckets for the chosen range: hourly live fills for 24H, collected days beyond it. Null when the history is missing. */
export function useBuckets({ data, timeline, range }: Pick<Monitor, "data" | "timeline" | "range">, interval: Interval = "daily"): Buckets | null {
  return useMemo(() => (range === "24H" ? liveBuckets(data) : timeline && rangeBuckets(timeline, range, interval)), [data, timeline, range, interval]);
}

export function classSeries(monitor: Monitor, buckets: Buckets, metric: Metric): ChartSeries[] {
  const classOf = (id: string) => monitor.info(id).assetClass;
  const order = sortClasses([...buckets.markets.keys()].map(classOf));
  return metricBy(buckets, metric, classOf, order).map(({ key, values }) => ({ key, label: assetClassLabel(key), color: assetClassColor(key), values }));
}

export const rangeText = (range: string) => (range === "All" ? "since launch" : `last ${range}`);
/** The bucket that holds the present moment is still filling. */
export const isPartial = (buckets: Pick<Buckets, "starts" | "bucketMs">, toMs: number) => buckets.starts.length > 0 && buckets.starts.at(-1)! + buckets.bucketMs > toMs;

export function NoHistory({ what = "This chart" }: { what?: string }) {
  return (
    <div className="empty">
      <p>
        {what} needs collected history. Run <code>npm run collect</code>, or choose 24H for live data.
      </p>
    </div>
  );
}

export function CoverageNote({ history, timeline }: Pick<Monitor, "history" | "timeline">) {
  if (!history) return null;
  const { missingHours, toMs } = history.manifest.coverage;
  if (!missingHours.length && !timeline?.gapFromMs) return null;
  return (
    <p className="notice">
      {timeline?.gapFromMs && (
        <>
          Collected history ends {dateTime(toMs)}; the live trades do not reach back that far, so longer ranges stop there. Run <code>npm run collect</code> to fill the gap.{" "}
        </>
      )}
      {missingHours.length > 0 && <>{missingHours.length} hour{missingHours.length === 1 ? " is" : "s are"} missing from the collected history: totals over long ranges are too low.</>}
    </p>
  );
}
export const hoursBetween = (from: number, to: number) => Math.round((to - from) / HOUR_MS);
