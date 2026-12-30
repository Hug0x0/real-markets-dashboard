/** Reads the collector's files, joins them with the live 24h window, and cuts them into the ranges the charts use. */
import { coversWindow } from "./api";
import { DAY_MS, HOUR_MS, isTakerBuy, notional, num } from "./analytics";
import { HISTORY_VERSION, type BridgeFile, type DailyFile, type FlowsFile, type HourlyFile, type LiquidationRecord, type Manifest, type MarketRecord, type OiFile } from "./history-types";
import type { Dataset, Trade } from "./types";

export type History = { manifest: Manifest; daily: DailyFile; oi: OiFile; flows: FlowsFile; liquidations: LiquidationRecord[]; markets: MarketRecord[]; /** Null when the transfers were never collected: every other page still works. */ bridge: BridgeFile | null };
export const RANGES = ["24H", "7D", "30D", "90D", "All"] as const;
export type Range = (typeof RANGES)[number];
export type Interval = "hourly" | "daily" | "weekly";
export const RANGE_DAYS: Record<Range, number> = { "24H": 1, "7D": 7, "30D": 30, "90D": 90, All: Infinity };

const WEEK_MS = 7 * DAY_MS;
const MONDAY_MS = 4 * DAY_MS;
export const dayStart = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;
export const weekStart = (ms: number) => Math.floor((ms - MONDAY_MS) / WEEK_MS) * WEEK_MS + MONDAY_MS;
export const sum = (values: (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);

/** Protocol revenue of one fill. The indexer reports fees as balance changes: negative when paid, positive when rebated. */
export const tradeNetFee = (trade: Trade) => -(num(trade.buyer_fee_paid) + num(trade.seller_fee_paid)) || 0;

async function readFile<T>(name: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/${name}`, { signal, cache: "no-cache" });
  if (!response.ok) throw new Error(`${name} returned ${response.status}`);
  return (await response.json()) as T;
}
/** Null when the collector has never run, or wrote a version this app does not read. */
export async function loadHistory(signal?: AbortSignal): Promise<History | null> {
  try {
    const manifest = await readFile<Manifest>("manifest.json", signal);
    if (manifest.version !== HISTORY_VERSION) return null;
    const [daily, oi, flows, liquidations, markets, bridge] = await Promise.all([readFile<DailyFile>("daily.json", signal), readFile<OiFile>("oi.json", signal), readFile<FlowsFile>("flows.json", signal), readFile<LiquidationRecord[]>("liquidations.json", signal), readFile<MarketRecord[]>("markets.json", signal), readFile<BridgeFile>("bridge.json", signal).catch(() => null)]);
    return { manifest, daily, oi, flows, liquidations, markets, bridge };
  } catch {
    return null;
  }
}
export async function loadHourly(marketId: string, signal?: AbortSignal): Promise<HourlyFile | null> {
  try {
    return await readFile<HourlyFile>(`hourly/${encodeURIComponent(marketId)}.json`, signal);
  } catch {
    return null;
  }
}

export type Metric = "volume" | "buys" | "trades" | "fees";
export type Bars = Record<Metric, number>;
const noBars = (): Bars => ({ volume: 0, buys: 0, trades: 0, fees: 0 });

/** Day bars for every market: collected history, then live fills after the end of coverage. */
export type Timeline = {
  days: number[];
  markets: Map<string, Bars[]>;
  /** First moment without data between the collected history and the live window; null when they join. */
  gapFromMs: number | null;
  /** End of the data: live time when joined, otherwise the end of coverage. */
  toMs: number;
};

function addFill(bar: Bars, trade: Trade) {
  const value = notional(trade);
  bar.volume += value;
  if (isTakerBuy(trade)) bar.buys += value;
  bar.trades += 1;
  bar.fees += tradeNetFee(trade);
}

export function buildTimeline(history: History | null, data: Dataset | null): Timeline | null {
  if (!history) return null;
  const { daily, manifest } = history;
  const coverageEnd = manifest.coverage.toMs;
  const joined = data !== null && data.coverage.fromMs <= coverageEnd;
  const toMs = joined ? Math.max(coverageEnd, data.coverage.toMs) : coverageEnd;
  const days = [...daily.days];
  for (let day = (days.at(-1) ?? dayStart(coverageEnd)) + DAY_MS; joined && day < toMs; day += DAY_MS) days.push(day);

  const markets = new Map<string, Bars[]>();
  const barsOf = (id: string) => {
    let bars = markets.get(id);
    if (!bars) markets.set(id, (bars = days.map(noBars)));
    return bars;
  };
  for (const [id, file] of Object.entries(daily.markets)) {
    const bars = barsOf(id);
    file.volume.forEach((volume, index) => (bars[file.offset + index] = { volume, buys: file.buys[index], trades: file.trades[index], fees: file.fees[index] }));
  }
  if (joined) {
    for (const trade of data.trades) {
      if (trade.created_at_ms < coverageEnd) continue;
      const index = Math.floor((trade.created_at_ms - days[0]) / DAY_MS);
      const bar = barsOf(trade.market_id)[index];
      if (bar) addFill(bar, trade);
    }
  }
  return { days, markets, gapFromMs: data !== null && !joined && (coversWindow(data) || data.coverage.truncated) ? coverageEnd : null, toMs };
}

export type Buckets = { starts: number[]; bucketMs: number; /** The first week begins before the range, so its bar is cut off. */ cutFirst?: boolean; /** Per market, aligned with `starts`. */ markets: Map<string, Bars[]> };

/** Hourly buckets over the last 24h, from live fills. The first and last hours are partial. */
export function liveBuckets(data: Dataset): Buckets {
  const from = Math.floor(Math.max(data.coverage.fromMs, data.coverage.toMs - DAY_MS) / HOUR_MS) * HOUR_MS;
  const starts: number[] = [];
  for (let at = from; at < data.coverage.toMs; at += HOUR_MS) starts.push(at);
  const markets = new Map<string, Bars[]>();
  for (const trade of data.trades) {
    const index = Math.floor((trade.created_at_ms - from) / HOUR_MS);
    if (index < 0 || trade.created_at_ms <= data.coverage.toMs - DAY_MS) continue;
    let bars = markets.get(trade.market_id);
    if (!bars) markets.set(trade.market_id, (bars = starts.map(noBars)));
    addFill(bars[Math.min(index, starts.length - 1)], trade);
  }
  return { starts, bucketMs: HOUR_MS, markets };
}

/** First index of the last `range` in a list of days that ends today. */
export const rangeStart = (length: number, range: Range) => Math.max(0, length - RANGE_DAYS[range]);

/** Groups day values by week (Monday UTC), or keeps them as they are. */
export function groupDays<T>(days: number[], interval: Interval, merge: (from: number, to: number) => T): { starts: number[]; bucketMs: number; values: T[] } {
  if (interval !== "weekly") return { starts: days, bucketMs: DAY_MS, values: days.map((_, index) => merge(index, index + 1)) };
  const starts: number[] = [];
  const values: T[] = [];
  for (let from = 0; from < days.length; ) {
    const week = weekStart(days[from]);
    let to = from;
    while (to < days.length && weekStart(days[to]) === week) to += 1;
    starts.push(week);
    values.push(merge(from, to));
    from = to;
  }
  return { starts, bucketMs: WEEK_MS, values };
}

export function rangeBuckets(timeline: Timeline, range: Range, interval: Interval): Buckets {
  const from = rangeStart(timeline.days.length, range);
  const days = timeline.days.slice(from);
  const markets = new Map<string, Bars[]>();
  let starts = days;
  let bucketMs = DAY_MS;
  for (const [id, all] of timeline.markets) {
    const bars = all.slice(from);
    const grouped = groupDays(days, interval, (a, b) => bars.slice(a, b).reduce((total, bar) => ({ volume: total.volume + bar.volume, buys: total.buys + bar.buys, trades: total.trades + bar.trades, fees: total.fees + bar.fees }), noBars()));
    ({ starts, bucketMs } = grouped);
    markets.set(id, grouped.values);
  }
  return { starts, bucketMs, markets, cutFirst: starts.length > 0 && starts[0] < days[0] };
}

/** Open interest over the range: at the end of each hour up to 7 days, at each UTC midnight beyond, and at the end of the collected data. */
export function oiPoints(oi: OiFile, range: Range, now: number, marketId?: string): { starts: number[]; values: (number | null)[]; stepMs: number } {
  const stepMs = RANGE_DAYS[range] <= 7 ? HOUR_MS : DAY_MS;
  const from = now - RANGE_DAYS[range] * DAY_MS;
  const series = marketId ? [oi.markets[marketId]].filter(Boolean) : Object.values(oi.markets);
  const starts: number[] = [];
  const values: (number | null)[] = [];
  const hours = Math.round((oi.toMs - oi.fromMs) / HOUR_MS);
  for (let hour = series.length ? Math.min(...series.map((item) => item.offset)) : hours; hour < hours; hour += 1) {
    const at = oi.fromMs + (hour + 1) * HOUR_MS;
    if (at < from || (at % stepMs !== 0 && at !== oi.toMs)) continue;
    starts.push(at);
    values.push(sum(series.map((item) => item.values[hour - item.offset] ?? null)));
  }
  return { starts, values, stepMs };
}
/** Largest relative difference between the rebuilt open interest and what the API reported; null without a comparison. */
export const oiError = (oi: OiFile) => (oi.checks.length ? Math.max(...oi.checks.map((check) => Math.abs(check.rebuilt / check.api - 1))) : null);

/** Sums one metric over markets, per bucket. */
export function metricTotal(buckets: Buckets, metric: Metric, include: (marketId: string) => boolean = () => true): number[] {
  const totals = buckets.starts.map(() => 0);
  for (const [id, bars] of buckets.markets) if (include(id)) bars.forEach((bar, index) => (totals[index] += bar[metric]));
  return totals;
}
/** One series per group (asset class, market…), in the order the groups are given. */
export function metricBy(buckets: Buckets, metric: Metric, groupOf: (marketId: string) => string, order: string[]): { key: string; values: number[] }[] {
  return order.map((key) => ({ key, values: metricTotal(buckets, metric, (id) => groupOf(id) === key) }));
}

/**
 * Change of the last N complete days against the N before. Today is left out, so a partial day never looks like a drop.
 * Null when the history does not reach back far enough.
 */
export function periodChange(values: number[], range: Range): number | null {
  const days = RANGE_DAYS[range];
  const complete = values.slice(0, -1);
  if (!Number.isFinite(days) || complete.length < days * 2) return null;
  const current = sum(complete.slice(-days));
  const previous = sum(complete.slice(-days * 2, -days));
  return previous > 0 ? current / previous - 1 : null;
}

/** Says how much of the range really has data; null when it is fully covered. */
export function rangeNote(range: Range, availableDays: number): string | null {
  const days = RANGE_DAYS[range];
  return Number.isFinite(days) && availableDays < days ? `Only ${availableDays} day${availableDays === 1 ? "" : "s"} of history available` : null;
}
