import { describe, expect, it } from "vitest";
import { OpenInterest } from "./open-interest.ts";
import { HOUR_MS, packSlice, type RawTrade } from "./trades.ts";

const START = Date.UTC(2026, 9, 5);
let id = 0;
const fill = (at: number, buyer: string, seller: string, volume: string, price = "10", market_id = "btc"): RawTrade => ({ id: String((id += 1)), market_id, side: "Buy", buyer_account_id: buyer, seller_account_id: seller, price, volume, created_at_ms: START + at });
const slice = (hour: number, trades: RawTrade[]) => packSlice(trades, { from: START + hour * HOUR_MS, to: START + (hour + 1) * HOUR_MS }, 0);

describe("OpenInterest", () => {
  it("counts one side: opening adds, handing over changes nothing, closing removes", () => {
    const oi = new OpenInterest(START);
    oi.add(slice(0, [fill(1, "a", "b", "3")]));
    oi.add(slice(1, [fill(HOUR_MS + 1, "c", "a", "3")])); // a hands its long to c
    oi.add(slice(2, [fill(2 * HOUR_MS + 1, "b", "c", "2")])); // both close 2
    oi.add(slice(3, []));
    expect(oi.finish().markets.btc).toEqual({ offset: 0, values: [30, 30, 10, 10] });
  });
  it("handles a position that flips from long to short", () => {
    const oi = new OpenInterest(START);
    oi.add(slice(0, [fill(1, "a", "b", "1"), fill(2, "c", "a", "3")])); // a: +1, then -2
    expect(oi.finish().markets.btc.values).toEqual([30]);
  });
  it("ends at exactly zero once everything is closed", () => {
    const oi = new OpenInterest(START);
    oi.add(slice(0, [...Array.from({ length: 1000 }, (_, index) => fill(index, "a", "b", "0.1")), fill(5000, "b", "a", "100", "1000000")]));
    expect(oi.finish().markets.btc.values).toEqual([0]);
  });
  it("starts each market at its first fill and values it at the last price", () => {
    const oi = new OpenInterest(START);
    oi.add(slice(0, [fill(1, "a", "b", "1")]));
    oi.add(slice(1, [fill(HOUR_MS + 1, "a", "b", "1", "7", "eth")]));
    expect(oi.finish().markets.eth).toEqual({ offset: 1, values: [7] });
  });
  it("stops at a missing hour instead of giving wrong values", () => {
    const oi = new OpenInterest(START);
    oi.add(slice(0, [fill(1, "a", "b", "1")]));
    oi.add(slice(2, [fill(2 * HOUR_MS + 1, "a", "b", "1")]));
    expect(oi.finish()).toMatchObject({ toMs: START + HOUR_MS, markets: { btc: { values: [10] } } });
  });
  it("compares with the API at the exact moment of each snapshot, and never publishes an account", () => {
    const oi = new OpenInterest(START, [{ at: START + 9 * HOUR_MS, markets: { btc: 1 } }, { at: START + 50, markets: { btc: 21 } }]);
    oi.add(slice(0, [fill(1, "0xsecret", "b", "2"), fill(99, "0xsecret", "b", "5")]));
    expect(oi.finish().checks).toEqual([{ at: START + 50, api: 21, rebuilt: 20 }]);
    expect(JSON.stringify(oi.finish())).not.toContain("secret");
  });
});
