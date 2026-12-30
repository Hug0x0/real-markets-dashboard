import { describe, expect, it } from "vitest";
import { toEvent, transactionFinder, type RawLiquidation } from "./liquidations";
import type { Trade } from "./types";

const raw = (id: number, tradeId?: number): RawLiquidation => ({ liquidation_id: id, market_id: "btc", account_id: "a", trigger: "Requested", outcome: "OnBook", created_at_ms: 1, trades: tradeId ? [{ trade_id: tradeId }] : null });
const trade = (id: string, market_id: string, settlement_tx_hash: string | null) => ({ id, market_id, settlement_tx_hash }) as Trade;

describe("transactionFinder", () => {
  it("uses the collected transaction, then the live trade of the same market", () => {
    const { tradeIds: _, account: __, ...record } = toEvent(raw(1, 7));
    const find = transactionFinder([{ ...record, tx: "collected" }], [trade("8", "eth", "wrong"), trade("8", "btc", "live"), trade("9", "btc", null)]);
    expect(find(toEvent(raw(1, 7)))).toBe("collected");
    expect(find(toEvent(raw(2, 8)))).toBe("live");
    expect(find(toEvent(raw(3, 9)))).toBeNull();
    expect(find(toEvent(raw(4)))).toBeNull();
  });
});
