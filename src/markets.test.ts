import { describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS } from "./analytics";
import { assetClassColor, assetClassLabel, assetClassOf, sortClasses } from "./assetClass";
import { annualizedRate, averageRate, bucketRates, payer, positionCost, settlementMs } from "./funding";
import { cumulative, daysLive, isNewListing } from "./listings";
import { filterEvents, outcomeLabel, toEvent } from "./liquidations";
import { cumulativeDepth, depthWithin, estimateFill, spread } from "./slippage";

describe("asset class", () => {
  it("prefers the API, then the documented map, then Other", () => {
    expect(assetClassOf("NVDA-USDT", { extra: { assetClass: "rwa" } })).toBe("rwa");
    expect(assetClassOf("BTC-USDT", { extra: { assetClass: "rwa" } })).toBe("rwa");
    expect(assetClassOf("XAUT-USDT", { extra: {} })).toBe("commodity");
    expect(assetClassOf("BTC-USDT")).toBe("crypto");
    expect(assetClassOf("ZZZ-USDT")).toBe("other");
  });
  it("labels and colours a class it has never seen", () => {
    expect(assetClassLabel("fx")).toBe("Fx");
    expect(assetClassColor("fx")).toMatch(/^#/);
    expect(sortClasses(["other", "fx", "rwa", "crypto", "rwa"])).toEqual(["crypto", "rwa", "fx", "other"]);
  });
});

describe("new listings", () => {
  it("is new for 30 days, exclusive", () => {
    expect(isNewListing(1, 1 + 30 * DAY_MS - 1)).toBe(true);
    expect(isNewListing(1, 1 + 30 * DAY_MS)).toBe(false);
    expect(isNewListing(null, 5)).toBe(false);
    expect(isNewListing(0, 5)).toBe(false);
  });
  it("counts whole days live and accumulates launch curves", () => {
    expect(daysLive(0, 1.9 * DAY_MS)).toBe(1);
    expect(daysLive(10, 0)).toBe(0);
    expect(cumulative([1, 2, 3])).toEqual([1, 3, 6]);
  });
});

describe("funding", () => {
  it("annualizes from the market's own interval", () => {
    expect(settlementMs({ funding: { settlement_frequency_ms: "3600000" } })).toBe(HOUR_MS);
    expect(annualizedRate(0.0000125, HOUR_MS)).toBeCloseTo(0.1095, 6);
    expect(annualizedRate(0.0000125, 8 * HOUR_MS)).toBeCloseTo(0.0136875, 6);
  });
  it("does not annualize when the interval is unknown", () => {
    expect(settlementMs({ funding: null })).toBeNull();
    expect(annualizedRate(0.0001, null)).toBeNull();
  });
  it("charges longs and pays shorts when the rate is positive", () => {
    expect(positionCost(10_000, "long", 0.0001, HOUR_MS, DAY_MS)).toBeCloseTo(24);
    expect(positionCost(10_000, "short", 0.0001, HOUR_MS, DAY_MS)).toBeCloseTo(-24);
    expect(positionCost(10_000, "long", 0.0001, 8 * HOUR_MS, 7 * HOUR_MS)).toBe(0);
    expect(payer(-1)).toBe("Shorts pay longs");
  });
  it("averages settlements per bucket and leaves gaps empty", () => {
    expect(bucketRates([[0, 1], [HOUR_MS, 3], [2 * DAY_MS, 5]], [0, DAY_MS, 2 * DAY_MS], DAY_MS)).toEqual([2, null, 5]);
    expect(averageRate([])).toBeNull();
  });
});

describe("liquidity", () => {
  const level = (price_level: string, volume: string) => ({ price_level, volume });
  const book = { market_id: "x", buys: [level("99", "1"), level("98", "2")], sells: [level("100", "1"), level("101", "2")], updated_at_ms: 0 };
  it("walks the book and measures slippage from the best price", () => {
    const fill = estimateFill(book.sells, 201, "buy");
    expect(fill.averagePrice).toBeCloseTo(100.4988, 3);
    expect(fill.slippageBps).toBeCloseTo(49.88, 1);
    expect(fill.complete).toBe(true);
    expect(estimateFill(book.buys, 197, "sell").slippageBps).toBeGreaterThan(0);
  });
  it("reports partial fills and empty books without inventing numbers", () => {
    expect(estimateFill(book.sells, 1_000, "buy")).toMatchObject({ filled: 302, complete: false });
    expect(estimateFill([], 100, "buy")).toMatchObject({ averagePrice: null, slippageBps: null, complete: false });
    expect(spread({ ...book, buys: [] })).toBeNull();
  });
  it("computes spread and resting depth", () => {
    expect(spread(book)!.bps).toBeCloseTo(100.5, 1);
    expect(depthWithin(book, 60)).toEqual({ bids: 99, asks: 100 });
    expect(cumulativeDepth(book.sells)).toEqual([{ price: 100, total: 100 }, { price: 101, total: 302 }]);
  });
});

describe("liquidations", () => {
  const raw = { liquidation_id: 1, market_id: "eth", account_id: "0xABC", trigger: "Requested", outcome: "InsuranceTakeover", position_before: { direction: "Long", size: "3" }, position_after: { direction: null, size: "0" }, average_price: null, filled_value: null, created_at_ms: 9 };
  it("parses the flat shape and keeps an unknown value as null", () => {
    expect(toEvent(raw)).toMatchObject({ size: 3, price: null, value: null, direction: "Long", account: "0xABC" });
  });
  it("searches by symbol, account and outcome", () => {
    const events = [toEvent(raw)];
    const symbols = new Map([["eth", "ETH"]]);
    expect(filterEvents(events, { query: "0xab" }, symbols)).toHaveLength(1);
    expect(filterEvents(events, { query: "eth" }, symbols)).toHaveLength(1);
    expect(filterEvents(events, { minValue: 1 }, symbols)).toHaveLength(0);
    expect(outcomeLabel("InsuranceTakeover")).toBe("Insurance takeover");
  });
});
