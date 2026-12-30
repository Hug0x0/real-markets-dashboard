import { describe, expect, it } from "vitest";
import { DAY_MS } from "./analytics";
import { bridgedBalance, dailyAmounts, dailyDelay, delays, duration, quantile, stateOf, transferDays, tvlOn } from "./bridge";
import type { BridgeTransfer } from "./history-types";

const D0 = Date.UTC(2026, 8, 17);
const transfer = (direction: "in" | "out", amount: number, sentAt: number, receivedAt: number | null): BridgeTransfer => ({ direction, nonce: 1, amount, sentAt, receivedAt, status: receivedAt ? "DELIVERED" : "INFLIGHT", ethereumTx: null, iotaTx: null, deposited: false });
const list = [transfer("in", 100, D0 + DAY_MS - 1000, D0 + DAY_MS + 1000), transfer("out", 30, D0 + 2 * DAY_MS, D0 + 2 * DAY_MS + 400_000), transfer("in", 5, D0 + 2 * DAY_MS, null)];
const days = [D0, D0 + DAY_MS, D0 + 2 * DAY_MS];

describe("bridge figures", () => {
  it("counts days from the first transfer, or fewer for a short range", () => {
    expect(transferDays(list, D0 + 2 * DAY_MS + 5, Infinity)).toEqual(days);
    expect(transferDays(list, D0 + 2 * DAY_MS + 5, 2)).toEqual(days.slice(1));
    expect(transferDays([], D0, 7)).toEqual([]);
  });
  it("dates amounts by departure, and the balance by arrival on IOTA", () => {
    expect(dailyAmounts(list, days, "in")).toEqual([100, 0, 5]);
    expect(dailyAmounts(list, days.slice(1), "in")).toEqual([0, 5]);
    expect(bridgedBalance(list, days)).toEqual([0, 100, 70]);
  });
  it("aligns TVL on the days", () => {
    expect(tvlOn({ days: [D0 + DAY_MS], deposits: [], withdrawals: [], tvl: [90] }, days)).toEqual([0, 90, null]);
  });
  it("measures delays of delivered transfers only", () => {
    expect(delays(list, "in")).toEqual([2000]);
    expect(dailyDelay(list, days, "in")).toEqual([2000 / 60_000, null, null]);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(quantile([], 0.5)).toBeNull();
    expect([duration(977_000), duration(37_775_000), duration(null)]).toEqual(["16 min", "10.5 h", "—"]);
  });
  it("tells a stuck transfer from one on its way", () => {
    expect([stateOf({ receivedAt: 1, status: "DELIVERED" }), stateOf({ receivedAt: null, status: "INFLIGHT" }), stateOf({ receivedAt: null, status: "BLOCKED" })]).toEqual(["delivered", "moving", "stuck"]);
  });
});
