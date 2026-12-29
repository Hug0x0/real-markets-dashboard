import { describe, expect, it } from "vitest";
import { Aggregator, dailyFlows, netFee, publicLiquidation, rebate, weekStart } from "./aggregate.ts";
import type { RawLiquidation } from "./fetch.ts";
import { DAY_MS, HOUR_MS, packSlice, type RawTrade } from "./trades.ts";

const MONDAY = Date.UTC(2026, 9, 5);
let nextId = 0;
const trade = (at: number, over: Partial<RawTrade> = {}): RawTrade => ({ id: String((nextId += 1)), market_id: "btc", side: "Buy", trade_type: "Normal", buyer_account_id: "a", seller_account_id: "b", price: "100", volume: "2", buyer_fee_paid: "0", seller_fee_paid: "0", created_at_ms: at, ...over });
function aggregate(trades: RawTrade[], toMs: number, created: [string, number][] = [["btc", MONDAY]], ids = created.map(([id]) => id)) {
  const aggregator = new Aggregator(MONDAY, new Map(created));
  for (let from = MONDAY; from < toMs; from += HOUR_MS) aggregator.add(packSlice(trades, { from, to: from + HOUR_MS }, 0));
  return aggregator.finish(toMs, ids);
}

describe("fees", () => {
  it("counts a negative field as paid and a positive field as a rebate", () => {
    // Real BTC fill 690835: the taker seller paid 1.92 bps, the maker buyer was credited its 0.5 bps rebate.
    expect(netFee(1.389691, -5.336416)).toBeCloseTo(3.946725, 6);
    expect(rebate(1.389691, -5.336416)).toBeCloseTo(1.389691, 6);
    expect(netFee(0, 0)).toBe(0);
  });
  it("keeps the sign when rebates exceed fees", () => {
    const { daily } = aggregate([trade(MONDAY, { buyer_fee_paid: "0.5", seller_fee_paid: "-0.2" })], MONDAY + DAY_MS);
    expect(daily.markets.btc.fees).toEqual([-0.3]);
    expect(daily.markets.btc.rebates).toEqual([0.5]);
  });
});

describe("Aggregator", () => {
  it("builds daily and hourly bars with zeros where nothing traded", () => {
    const { daily, hourly, trades } = aggregate(
      [trade(MONDAY, { price: "100" }), trade(MONDAY + 1, { price: "120", side: "Sell" }), trade(MONDAY + 2 * DAY_MS + 5, { price: "90" })],
      MONDAY + 3 * DAY_MS,
    );
    expect(trades).toBe(3);
    expect(daily.days).toHaveLength(3);
    expect(daily.markets.btc).toMatchObject({ offset: 0, volume: [440, 0, 180], buys: [200, 0, 180], trades: [2, 0, 1], open: [100, null, 90], high: [120, null, 90], low: [100, null, 90], close: [120, null, 90] });
    expect(hourly[0].volume).toHaveLength(72);
    expect(hourly[0].volume[0]).toBe(440);
    expect(hourly[0].volume[48]).toBe(180);
  });

  it("separates new and returning accounts and measures weekly retention", () => {
    const { daily, accounts } = aggregate(
      [
        trade(MONDAY, { buyer_account_id: "a", seller_account_id: "b" }),
        trade(MONDAY + DAY_MS, { buyer_account_id: "a", seller_account_id: "c" }),
        trade(MONDAY + 7 * DAY_MS, { buyer_account_id: "a", seller_account_id: "d" }),
      ],
      MONDAY + 8 * DAY_MS,
    );
    expect(accounts).toBe(4);
    expect(daily.accounts.active.slice(0, 3)).toEqual([2, 2, 0]);
    expect(daily.accounts.fresh.slice(0, 2)).toEqual([2, 1]);
    expect(daily.accounts.rolling7[1]).toBe(3);
    expect(daily.accounts.rolling7[7]).toBe(3);
    expect(daily.weekly).toEqual({ weeks: [MONDAY, MONDAY + 7 * DAY_MS], active: [3, 2], fresh: [3, 1], retained: [0, 1] });
  });

  it("aligns launch curves on the creation time, not on midnight", () => {
    const created = MONDAY + 15 * HOUR_MS;
    const { daily } = aggregate([trade(created + 1), trade(created + 23 * HOUR_MS), trade(created + 25 * HOUR_MS)], MONDAY + 3 * DAY_MS, [["btc", created]]);
    expect(daily.launch.btc).toEqual({ createdAtMs: created, volume: [400, 200, 0] });
  });

  it("keeps a market the API no longer lists, and one that never traded", () => {
    const { daily } = aggregate([trade(MONDAY + DAY_MS, { market_id: "gone" })], MONDAY + 2 * DAY_MS, [["quiet", MONDAY + DAY_MS]]);
    expect(daily.markets.gone.volume).toEqual([200]);
    expect(daily.markets.quiet).toMatchObject({ offset: 1, volume: [0], close: [null] });
  });

  it("rejects overlapping slices", () => {
    const aggregator = new Aggregator(MONDAY, new Map());
    aggregator.add(packSlice([], { from: MONDAY, to: MONDAY + HOUR_MS }, 0));
    expect(() => aggregator.add(packSlice([], { from: MONDAY, to: MONDAY + HOUR_MS }, 0))).toThrow();
  });

  it("starts weeks on Monday UTC", () => {
    expect(weekStart(MONDAY)).toBe(MONDAY);
    expect(weekStart(MONDAY - 1)).toBe(MONDAY - 7 * DAY_MS);
  });
});

describe("published records", () => {
  it("drops the account from a liquidation and reports the closed size", () => {
    const raw = { liquidation_id: 312, market_id: "eth", account_id: "0xsecret", trigger: "Requested", outcome: "OnBook", mark_price: "1622.58", position_before: { direction: "Short", size: "0.053" }, position_after: { direction: "Short", size: "0.034" }, average_price: "1623.44", filled_value: "30.84536", created_at_ms: 5 } as RawLiquidation;
    const record = publicLiquidation(raw);
    expect(record).toEqual({ id: 312, marketId: "eth", at: 5, direction: "Short", size: 0.019, outcome: "OnBook", trigger: "Requested", price: 1623.44, value: 30.84536, tx: null });
    expect(JSON.stringify(record)).not.toContain("secret");
  });
  it("only counts withdrawals that were paid out", () => {
    const flows = dailyFlows(
      [{ id: "1", amount: "100", deposited_at_ms: MONDAY }],
      [
        { account_id: "a", nonce: 0, amount_withdrawn: "30", status: "Completed", initiated_at_ms: MONDAY, completed_at_ms: MONDAY + DAY_MS },
        { account_id: "a", nonce: 1, amount_withdrawn: null, status: "Expired", initiated_at_ms: MONDAY },
      ],
      MONDAY + 2 * DAY_MS,
    );
    expect(flows).toMatchObject({ deposits: [100, 0], withdrawals: [0, 30], tvl: [100, 70] });
  });
});
