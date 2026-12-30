/** Pure figures of the Bridge page: transfers of USDT0 between Ethereum and IOTA. */
import { DAY_MS } from "./analytics";
import { dayStart, sum } from "./history";
import type { BridgeTransfer, FlowsFile } from "./history-types";

export type Direction = BridgeTransfer["direction"];
export const amountOf = (transfers: BridgeTransfer[], direction?: Direction) => sum(transfers.filter((item) => !direction || item.direction === direction).map((item) => item.amount));

/** UTC days up to `now`, at most `count` of them, starting with the first transfer. */
export function transferDays(transfers: BridgeTransfer[], now: number, count: number): number[] {
  if (!transfers.length) return [];
  const first = Math.max(dayStart(Math.min(...transfers.map((item) => item.sentAt))), dayStart(now) - (count - 1) * DAY_MS);
  return Array.from({ length: Math.max(0, Math.floor((dayStart(now) - first) / DAY_MS) + 1) }, (_, index) => first + index * DAY_MS);
}
export function dailyAmounts(transfers: BridgeTransfer[], days: number[], direction: Direction): number[] {
  const totals = days.map(() => 0);
  for (const item of transfers) {
    const index = Math.floor((item.sentAt - days[0]) / DAY_MS);
    if (item.direction === direction && index >= 0 && index < totals.length) totals[index] += item.amount;
  }
  return totals;
}
/** USDT0 on IOTA at the end of each day: what has arrived there, minus what has left. */
export function bridgedBalance(transfers: BridgeTransfer[], days: number[]): number[] {
  return days.map((day) => {
    const end = day + DAY_MS;
    return sum(transfers.map((item) => (item.direction === "out" ? (item.sentAt < end ? -item.amount : 0) : item.receivedAt !== null && item.receivedAt < end ? item.amount : 0)));
  });
}
/** REAL's TVL on the same days; zero before its first deposit, null after the last collected day. */
export const tvlOn = (flows: FlowsFile, days: number[]): (number | null)[] => days.map((day) => (flows.days.length && day < flows.days[0] ? 0 : (flows.tvl[flows.days.indexOf(day)] ?? null)));

export const delays = (transfers: BridgeTransfer[], direction: Direction) => transfers.filter((item) => item.direction === direction && item.receivedAt !== null).map((item) => item.receivedAt! - item.sentAt).sort((a, b) => a - b);
/** Nearest-rank quantile of a sorted list. */
export const quantile = (sorted: number[], part: number): number | null => (sorted.length ? sorted[Math.max(0, Math.ceil(part * sorted.length) - 1)] : null);
/** Median delay of the transfers sent each day, in minutes; null on a day without one. */
export function dailyDelay(transfers: BridgeTransfer[], days: number[], direction: Direction): (number | null)[] {
  return days.map((day) => {
    const median = quantile(delays(transfers.filter((item) => item.sentAt >= day && item.sentAt < day + DAY_MS), direction), 0.5);
    return median === null ? null : median / 60_000;
  });
}
export function duration(ms: number | null): string {
  if (ms === null) return "—";
  return ms < 5_400_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : `${(ms / 3_600_000).toFixed(1)} h`;
}

export type State = "delivered" | "moving" | "stuck";
/** LayerZero reports an attempt that failed or cannot proceed; anything else without an arrival is still on its way. */
export const stateOf = (item: Pick<BridgeTransfer, "receivedAt" | "status">): State => (item.receivedAt !== null ? "delivered" : /BLOCKED|FAILED|STORED|MALFORMED/.test(item.status) ? "stuck" : "moving");
export const STATE_LABEL: Record<State, string> = { delivered: "Delivered", moving: "On its way", stuck: "Stuck" };
