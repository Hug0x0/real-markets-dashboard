import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CollectorClient } from "./client.ts";
import type { RawLiquidation } from "./fetch.ts";

vi.stubEnv("REAL_CACHE_DIR", mkdtempSync(join(tmpdir(), "collector-")));
const { fetchLiquidationTransactions } = await import("./fetch.ts");

const NOW = 10_000_000_000;
const liquidation = (id: number, at: number, trades: number[]) => ({ liquidation_id: id, market_id: "btc", created_at_ms: at, trades: trades.map((trade_id) => ({ trade_id })) }) as RawLiquidation;

describe("fetchLiquidationTransactions", () => {
  it("matches by trade ID, keeps final answers and asks again for the others", async () => {
    // Like the API: the start is inclusive and the end exclusive.
    const trades = [
      { id: "1", created_at_ms: 100, settlement_tx_hash: "digest" },
      { id: "2", created_at_ms: 100, settlement_tx_hash: "other trade" },
      { id: "3", created_at_ms: 200, settlement_tx_hash: null },
      { id: "4", created_at_ms: NOW - 5, settlement_tx_hash: null },
    ];
    const all = vi.fn(async (_path: string, params: Record<string, unknown>) => ({ items: trades.filter((trade) => trade.created_at_ms >= Number(params["f[created_at_from_ms]"]) && trade.created_at_ms < Number(params["f[created_at_to_ms]"])), pages: 1 }));
    const client = { all } as unknown as CollectorClient;
    const list = [liquidation(1, 100, [1]), liquidation(2, 200, [3]), liquidation(3, NOW - 5, [4]), liquidation(4, 300, [9]), liquidation(5, 400, [])];
    expect(await fetchLiquidationTransactions(client, list, NOW, 2)).toEqual({ "1:btc": "digest", "2:btc": null });
    expect(all).toHaveBeenCalledTimes(4);
    await fetchLiquidationTransactions(client, list, NOW, 2);
    expect(all).toHaveBeenCalledTimes(6); // Only the unsettled one and the one that was not found.
  });
});
