import { HOUR_MS } from "./analytics";
import type { Market } from "./types";

const YEAR_MS = 365 * 24 * HOUR_MS;

/** The market's own settlement interval; null when the API does not report one, so nothing is annualized on a guess. */
export function settlementMs(market?: Pick<Market, "funding">): number | null {
  const value = Number(market?.funding?.settlement_frequency_ms);
  return Number.isFinite(value) && value > 0 ? value : null;
}
/** Simple extrapolation of one settlement to a year, without compounding. */
export function annualizedRate(rate: number | null, intervalMs: number | null): number | null {
  return rate === null || intervalMs === null ? null : rate * (YEAR_MS / intervalMs);
}
export function payer(rate: number): string {
  if (rate > 0) return "Longs pay shorts";
  if (rate < 0) return "Shorts pay longs";
  return "Neutral";
}
/** Positive: the position pays. Negative: it receives. Assumes the rate holds for the whole time. */
export function positionCost(notional: number, side: "long" | "short", rate: number, intervalMs: number, holdMs: number): number {
  const settlements = Math.floor(holdMs / intervalMs);
  return notional * rate * settlements * (side === "long" ? 1 : -1) || 0;
}
export function averageRate(points: [number, number][]): number | null {
  return points.length ? points.reduce((sum, [, rate]) => sum + rate, 0) / points.length : null;
}
/** Mean rate per bucket; null where nothing settled. */
export function bucketRates(points: [number, number][], starts: number[], bucketMs: number): (number | null)[] {
  const sums = starts.map(() => ({ total: 0, count: 0 }));
  if (!starts.length) return [];
  for (const [at, rate] of points) {
    const slot = sums[Math.floor((at - starts[0]) / bucketMs)];
    if (!slot) continue;
    slot.total += rate;
    slot.count += 1;
  }
  return sums.map(({ total, count }) => (count ? total / count : null));
}
