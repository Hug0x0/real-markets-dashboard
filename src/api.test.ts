import { describe, expect, it } from "vitest";
import { HOUR_MS } from "./analytics";
import { RealIndexer, contiguousFrom, coversWindow, loadDataset, sliceRange } from "./api";
import type { Trade } from "./types";

const NOW = 1_800_000_000_000;

/** Fake indexer: one trade per minute over 30h, served newest-first with cursors, honouring from/to filters. */
function fakeIndexer(pageSize = 50) {
  const all: Trade[] = Array.from({ length: 30 * 60 }, (_, index) => ({
    id: String(index),
    market_id: "btc",
    side: index % 2 ? "buy" : "sell",
    buyer_account_id: "a",
    seller_account_id: "b",
    price: "100",
    volume: "1",
    created_at_ms: NOW - index * 60_000,
  }));
  const calls: URL[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.pathname.endsWith("/tickers")) return Response.json({ data: [{ market_id: "btc", symbol: "BTC-USDT", mark_price: "100", index_price: "100", volume_24h: "1", turnover_24h: "100" }] });
    if (url.pathname.endsWith("/markets")) return Response.json({ data: [] });
    const from = Number(url.searchParams.get("f[created_at_from_ms]"));
    const to = Number(url.searchParams.get("f[created_at_to_ms]") || Infinity);
    const offset = Number(url.searchParams.get("p[c]") || 0);
    const matching = all.filter((trade) => trade.created_at_ms >= from && trade.created_at_ms <= to);
    const page = matching.slice(offset, offset + pageSize);
    return Response.json({ data: page, pagination: { next_cursor: offset + pageSize < matching.length ? String(offset + pageSize) : null } });
  }) as typeof fetch;
  return { api: new RealIndexer("https://example.test", fetchFn), calls };
}

describe("sliceRange / contiguousFrom", () => {
  it("slices newest first and clips the oldest slice", () => {
    expect(sliceRange(0, 2.5 * HOUR_MS).map((segment) => [segment.from, segment.to])).toEqual([
      [1.5 * HOUR_MS, 2.5 * HOUR_MS],
      [0.5 * HOUR_MS, 1.5 * HOUR_MS],
      [0, 0.5 * HOUR_MS],
    ]);
  });
  it("stops at the first unfinished slice", () => {
    const segments = sliceRange(0, 3 * HOUR_MS);
    segments[0].done = true;
    segments[2].done = true;
    expect(contiguousFrom(segments, 99)).toBe(2 * HOUR_MS);
  });
});

describe("loadDataset", () => {
  it("fetches exactly the 24h window across parallel slices, sorted and deduplicated", async () => {
    const { api } = fakeIndexer();
    const partials: number[] = [];
    const data = await loadDataset(api, NOW, null, { onPartial: (partial) => partials.push(partial.trades.length) });
    expect(data.trades).toHaveLength(24 * 60 + 1);
    expect(new Set(data.trades.map((trade) => trade.id)).size).toBe(data.trades.length);
    expect(data.trades[0].created_at_ms).toBe(NOW - 24 * HOUR_MS);
    expect(data.coverage).toEqual({ fromMs: NOW - 24 * HOUR_MS, toMs: NOW, truncated: false });
    expect(partials.length).toBeGreaterThan(0);
  });

  it("needs a single trade request when the whole window fits in one page", async () => {
    const { api, calls } = fakeIndexer(1000 * 2);
    const data = await loadDataset(api, NOW, null);
    expect(calls.filter((url) => url.pathname.endsWith("/trades"))).toHaveLength(1);
    expect(data.trades).toHaveLength(24 * 60 + 1);
    expect(data.coverage).toEqual({ fromMs: NOW - 24 * HOUR_MS, toMs: NOW, truncated: false });
  });

  it("only fetches the gap since the previous load on refresh", async () => {
    const { api, calls } = fakeIndexer();
    const first = await loadDataset(api, NOW - 10 * 60_000, null);
    calls.length = 0;
    const second = await loadDataset(api, NOW, first);
    const tradeCalls = calls.filter((url) => url.pathname.endsWith("/trades"));
    expect(tradeCalls).toHaveLength(1);
    expect(Number(tradeCalls[0].searchParams.get("f[created_at_from_ms]"))).toBe(NOW - 11 * 60_000);
    expect(second.trades).toHaveLength(24 * 60 + 1);
    expect(second.trades.at(-1)!.created_at_ms).toBe(NOW);
  });

  it("strips fields the dashboard never reads", async () => {
    const { api } = fakeIndexer();
    const data = await loadDataset(api, NOW, null);
    expect(Object.keys(data.trades[0]).sort()).toEqual(["buyer_account_id", "created_at_ms", "id", "market_id", "price", "seller_account_id", "side", "volume"]);
  });
});

describe("market-scoped trade IDs", () => {
  it("keeps two fills that share an ID on different markets, with their fees", async () => {
    const trade = (market_id: string) => ({ id: "7", market_id, side: "Buy", buyer_account_id: "a", seller_account_id: "b", price: "1", volume: "1", buyer_fee_paid: "-0.1", seller_fee_paid: "0.02", created_at_ms: NOW - 1000 });
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (!url.pathname.endsWith("/trades")) return Response.json({ data: [] });
      const inWindow = NOW - 1000 >= Number(url.searchParams.get("f[created_at_from_ms]"));
      return Response.json({ data: inWindow ? [trade("btc"), trade("eth")] : [] });
    }) as typeof fetch;
    const data = await loadDataset(new RealIndexer("https://example.test", fetchFn), NOW, null);
    expect(data.trades).toHaveLength(2);
    expect(data.trades[0]).toMatchObject({ buyer_fee_paid: "-0.1", seller_fee_paid: "0.02" });
  });

  it("reads the market list again on refresh, so a new listing appears", async () => {
    let listed = [{ id: "btc" }];
    const fetchFn = (async (input: RequestInfo | URL) => Response.json({ data: new URL(String(input)).pathname.endsWith("/markets") ? listed : [] })) as typeof fetch;
    const api = new RealIndexer("https://example.test", fetchFn);
    const first = await loadDataset(api, NOW - 60_000, null);
    listed = [{ id: "btc" }, { id: "nvda" }];
    expect((await loadDataset(api, NOW, first)).markets).toHaveLength(2);
  });
});

describe("when the API fails", () => {
  const tickers = () => Response.json({ data: [] });
  it("asks again after a 503 or a lost connection", async () => {
    const answers = [() => new Response("", { status: 503 }), () => Promise.reject(new TypeError("Failed to fetch")), tickers];
    const api = new RealIndexer("https://example.test", (async () => answers.shift()!()) as typeof fetch);
    await expect(api.tickers()).resolves.toEqual([]);
    expect(answers).toHaveLength(0);
  });
  it("does not repeat a bad request or a query timeout", async () => {
    for (const status of [400, 404, 504]) {
      let calls = 0;
      const api = new RealIndexer("https://example.test", (async () => ((calls += 1), new Response("", { status }))) as typeof fetch);
      await expect(api.tickers()).rejects.toThrow(String(status));
      expect(calls).toBe(1);
    }
  });
  it("reads every page of a market's open positions", async () => {
    const pages = [{ data: [{ account_id: "a", direction: "Long", size: "1" }], pagination: { next_cursor: "2" } }, { data: [{ account_id: "b", direction: "Short", size: "2" }], pagination: { next_cursor: null } }];
    const api = new RealIndexer("https://example.test", (async () => Response.json(pages.shift())) as typeof fetch);
    expect((await api.livePositions("btc")).map((item) => item.direction)).toEqual(["Long", "Short"]);
  });
  it("knows when the live window is incomplete", async () => {
    const { api } = fakeIndexer();
    const data = await loadDataset(api, NOW, null);
    expect(coversWindow(data)).toBe(true);
    expect(coversWindow({ ...data, coverage: { ...data.coverage, fromMs: NOW - 8 * HOUR_MS } })).toBe(false);
  });
});
