import { describe, expect, it } from "vitest";
import { MIN_INTERVAL_MS, CollectorClient, HttpError, backoffDelay, pool } from "./client.ts";
import { liquidationKey } from "./fetch.ts";
import { HOUR_MS, SETTLE_MS, fetchTrades, packSlice, planSlices, type RawTrade } from "./trades.ts";

function fake(responses: (() => Response)[]) {
  const urls: string[] = [];
  const waits: number[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    return (responses.length > 1 ? responses.shift()! : responses[0])();
  }) as unknown as typeof fetch;
  return { client: new CollectorClient("https://example.test", fetchFn, async (ms) => void waits.push(ms)), urls, waits };
}
const ok = (data: unknown[], next: string | null = null) => () => Response.json({ data, pagination: { next_cursor: next } });
const status = (code: number) => () => new Response("", { status: code });
const trade = (id: string, market: string, at: number) => ({ id, market_id: market, side: "Buy", buyer_account_id: "a", seller_account_id: "b", price: "1", volume: "1", created_at_ms: at }) as RawTrade;

describe("CollectorClient", () => {
  it("doubles the delay from 100 ms up to 5 s", () => {
    expect([0, 1, 2, 5, 6, 10].map(backoffDelay)).toEqual([100, 200, 400, 3200, 5000, 5000]);
  });
  it("retries 5xx, then follows cursors", async () => {
    const { client, urls, waits } = fake([status(503), status(500), ok([1], "next"), ok([2])]);
    expect(await client.all("/x")).toEqual({ items: [1, 2], pages: 2 });
    expect(waits).toEqual([100, 200]);
    expect(urls.at(-1)).toContain("p[c]=next");
  });
  it("never retries 400 or 404", async () => {
    const { client, urls } = fake([status(404)]);
    await expect(client.all("/x")).rejects.toBeInstanceOf(HttpError);
    expect(urls).toHaveLength(1);
  });
  it("halves the time range on a 504", async () => {
    const { client, urls } = fake([status(504), ok([trade("1", "btc", 10)]), ok([trade("2", "btc", HOUR_MS - 1)])]);
    const { trades } = await fetchTrades(client, { from: 0, to: HOUR_MS });
    expect(trades.map((item) => item.id).sort()).toEqual(["1", "2"]);
    expect(urls[1]).toContain(`f[created_at_to_ms]=${HOUR_MS / 2}`);
    expect(urls[2]).toContain(`f[created_at_from_ms]=${HOUR_MS / 2}`);
  });
});

describe("slices", () => {
  it("only plans hours that are final", () => {
    expect(planSlices(0, 2 * HOUR_MS + SETTLE_MS - 1)).toHaveLength(1);
    expect(planSlices(0, 2 * HOUR_MS + SETTLE_MS)).toHaveLength(2);
  });
  it("deduplicates by market and ID, since IDs repeat across markets", () => {
    const slice = packSlice([trade("7", "btc", 1), trade("7", "eth", 1), trade("7", "btc", 1), trade("8", "btc", HOUR_MS)], { from: 0, to: HOUR_MS }, 0);
    expect(slice.rows).toHaveLength(2);
  });
  it("refuses values that are not numbers", () => {
    expect(() => packSlice([{ ...trade("1", "btc", 1), price: "abc" }], { from: 0, to: HOUR_MS }, 0)).toThrow(/price/);
  });
});

describe("pool", () => {
  it("limits concurrency and stops after a failure", async () => {
    let active = 0;
    let peak = 0;
    await pool([1, 2, 3, 4, 5], 2, async () => {
      peak = Math.max(peak, (active += 1));
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
    });
    expect(peak).toBe(2);
    await expect(pool([1, 2], 1, async () => Promise.reject(new Error("no")))).rejects.toThrow("no");
  });
});

describe("request pacing", () => {
  it("starts at most one request every 100 ms, even when many are asked for at once", async () => {
    const starts: number[] = [];
    const client = new CollectorClient("https://example.test", async () => (starts.push(performance.now()), Response.json({ data: [] })));
    await Promise.all(Array.from({ length: 4 }, () => client.json("/x")));
    expect(starts).toHaveLength(4);
    expect(starts[3] - starts[0]).toBeGreaterThan(MIN_INTERVAL_MS * 3 - 25);
  });
});

describe("liquidations", () => {
  it("keeps the rows of one liquidation that touched two markets", () => {
    expect(new Set([{ liquidation_id: 261, market_id: "btc" }, { liquidation_id: 261, market_id: "eth" }].map(liquidationKey)).size).toBe(2);
  });
});
