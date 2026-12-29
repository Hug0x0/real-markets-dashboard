import { describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS } from "./analytics";
import { buildTimeline, groupDays, liveBuckets, metricBy, metricTotal, oiError, oiPoints, periodChange, rangeBuckets, rangeNote, tradeNetFee, type History } from "./history";
import type { Dataset, Trade } from "./types";

const START = Date.UTC(2026, 9, 5);
const zeros = (length: number) => Array.from({ length }, () => 0);
function history(volumes: number[], toMs = START + volumes.length * DAY_MS): History {
  const bars = { offset: 0, volume: volumes, buys: zeros(volumes.length), trades: volumes.map(() => 1), fees: zeros(volumes.length), rebates: [], accounts: [], open: [], high: [], low: [], close: [] };
  return {
    manifest: { version: 1, generatedAtMs: toMs, coverage: { fromMs: START, toMs, missingHours: [] }, trades: 0, accounts: 0, idCheck: {}, fundingFromMs: null, liquidations: 0, flows: { deposits: 0, withdrawals: 0, currentTvl: null, maxTvl: null } },
    daily: { days: volumes.map((_, index) => START + index * DAY_MS), accounts: { active: [], fresh: [], rolling7: [] }, weekly: { weeks: [], active: [], fresh: [], retained: [] }, markets: { btc: bars }, launch: {}, marketAccounts: {} },
    oi: { fromMs: START, toMs, markets: {}, checks: [] },
    flows: { days: [], deposits: [], withdrawals: [], tvl: [] },
    liquidations: [],
    markets: [],
  };
}
const fill = (at: number, market_id = "btc"): Trade => ({ id: String(at), market_id, side: "Buy", buyer_account_id: "a", seller_account_id: "b", price: "10", volume: "1", buyer_fee_paid: "-0.4", seller_fee_paid: "0.1", created_at_ms: at });
const live = (fromMs: number, toMs: number, trades: Trade[]): Dataset => ({ fetchedAt: toMs, markets: [], tickers: [], trades, coverage: { fromMs, toMs, truncated: false } });

describe("buildTimeline", () => {
  it("adds only the live fills that come after the collected history", () => {
    const end = START + 2 * DAY_MS;
    const timeline = buildTimeline(history([100, 200]), live(end - 20 * HOUR_MS, end + 4 * HOUR_MS, [fill(end - 1), fill(end), fill(end + HOUR_MS, "new")]))!;
    expect(timeline.days).toHaveLength(3);
    expect(timeline.markets.get("btc")!.map((bar) => bar.volume)).toEqual([100, 200, 10]);
    expect(timeline.markets.get("btc")![2].fees).toBeCloseTo(0.3);
    expect(timeline.markets.get("new")!.map((bar) => bar.volume)).toEqual([0, 0, 10]);
    expect(timeline.gapFromMs).toBeNull();
  });
  it("continues a day that was only partly collected", () => {
    const end = START + DAY_MS + 6 * HOUR_MS;
    const timeline = buildTimeline(history([100, 40], end), live(end - HOUR_MS, end + HOUR_MS, [fill(end - 5), fill(end + 5)]))!;
    expect(timeline.markets.get("btc")!.map((bar) => bar.volume)).toEqual([100, 50]);
  });
  it("reports a gap instead of drawing across it", () => {
    const end = START + DAY_MS;
    const timeline = buildTimeline(history([100]), live(end + DAY_MS, end + 2 * DAY_MS, [fill(end + DAY_MS + 1)]))!;
    expect(timeline.gapFromMs).toBe(end);
    expect(timeline.days).toHaveLength(1);
    expect(timeline.toMs).toBe(end);
  });
});

describe("ranges", () => {
  const timeline = buildTimeline(history([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), null)!;
  it("cuts days and groups weeks on Monday", () => {
    expect(metricTotal(rangeBuckets(timeline, "7D", "daily"), "volume")).toEqual([4, 5, 6, 7, 8, 9, 10]);
    const weekly = rangeBuckets(timeline, "All", "weekly");
    // A 7-day range that does not begin on a Monday cuts its first week short.
    expect(rangeBuckets(timeline, "7D", "weekly").cutFirst).toBe(new Date(timeline.days.at(-7)!).getUTCDay() !== 1);
    expect(weekly.cutFirst).toBe(new Date(timeline.days[0]).getUTCDay() !== 1);
    expect(weekly.starts).toEqual([START, START + 7 * DAY_MS]);
    expect(metricTotal(weekly, "volume")).toEqual([28, 27]);
  });
  it("splits a metric by group", () => {
    expect(metricBy(rangeBuckets(timeline, "7D", "daily"), "volume", () => "crypto", ["crypto", "rwa"])[1].values).toEqual(zeros(7));
  });
  it("compares complete days only, and needs a full earlier period", () => {
    const values = [...Array.from({ length: 7 }, () => 1), ...Array.from({ length: 7 }, () => 2), 0.1];
    expect(periodChange(values, "7D")).toBe(1);
    expect(periodChange(values, "30D")).toBeNull();
    expect(periodChange(values, "All")).toBeNull();
  });
  it("says when a range is longer than the history", () => {
    expect(rangeNote("90D", 10)).toContain("10 days");
    expect(rangeNote("7D", 10)).toBeNull();
    expect(rangeNote("All", 1)).toBeNull();
  });
  it("groups nothing when the interval is daily", () => {
    expect(groupDays([1, 2], "daily", (a) => a).values).toEqual([0, 1]);
  });
});

describe("liveBuckets", () => {
  it("aligns on clock hours and keeps every fill of the last 24h", () => {
    const now = START + 30 * HOUR_MS + 12_345;
    const buckets = liveBuckets(live(now - DAY_MS, now, [fill(now - DAY_MS + 1), fill(now - 1), fill(now)]));
    expect(buckets.starts[0] % HOUR_MS).toBe(0);
    expect(metricTotal(buckets, "trades").reduce((a, b) => a + b)).toBe(3);
  });
  it("counts a taker fee as revenue and a rebate as a cost", () => {
    expect(tradeNetFee(fill(0))).toBeCloseTo(0.3);
  });
});

describe("oiPoints", () => {
  const oi = { fromMs: START, toMs: START + 50 * HOUR_MS, markets: { btc: { offset: 0, values: Array.from({ length: 50 }, (_, hour) => hour) }, eth: { offset: 30, values: Array.from({ length: 20 }, () => 100) } }, checks: [{ at: 1, api: 100, rebuilt: 99 }, { at: 2, api: 100, rebuilt: 102 }] };
  it("gives hours for short ranges and UTC midnights plus the last hour for long ones", () => {
    expect(oiPoints(oi, "24H", oi.toMs).starts).toHaveLength(25);
    expect(oiPoints(oi, "All", oi.toMs)).toEqual({ starts: [START + DAY_MS, START + 2 * DAY_MS, oi.toMs], values: [23, 147, 149], stepMs: DAY_MS });
  });
  it("starts one market at its own first hour, and is empty for an unknown one", () => {
    expect(oiPoints(oi, "7D", oi.toMs, "eth").starts[0]).toBe(START + 31 * HOUR_MS);
    expect(oiPoints(oi, "All", oi.toMs, "new").starts).toEqual([]);
  });
  it("reports the largest difference with the API", () => {
    expect(oiError(oi)).toBeCloseTo(0.02);
    expect(oiError({ ...oi, checks: [] })).toBeNull();
  });
});
