import { describe, expect, it, vi } from "vitest";
import { bridgeFile, fetchTransfers, messageAmount, toTransfer, type RawMessage, type StoredTransfer } from "./bridge.ts";
import { HttpError, type CollectorClient } from "./client.ts";

const RECIPIENT = "a2".repeat(32);
const payload = (millionths: number) => `0x${RECIPIENT}${millionths.toString(16).padStart(16, "0")}`;
const message = (nonce: number, change: Partial<RawMessage> = {}): RawMessage => ({
  guid: `g${nonce}`,
  pathway: { srcEid: 30101, dstEid: 30423, nonce },
  source: { tx: { txHash: "0xeth", blockTimestamp: 1000, payload: payload(500_585_883) } },
  destination: { tx: { txHash: "iota", blockTimestamp: 1216 } },
  status: { name: "DELIVERED" },
  ...change,
});
const waiting = (nonce: number) => message(nonce, { destination: {}, status: { name: "INFLIGHT" } });

describe("toTransfer", () => {
  it("reads the amount and puts each hash on its own chain, without the recipient", () => {
    const incoming = toTransfer(message(1));
    expect(incoming).toEqual({ direction: "in", nonce: 1, amount: 500.585883, sentAt: 1_000_000, receivedAt: 1_216_000, status: "DELIVERED", ethereumTx: "0xeth", iotaTx: "iota" });
    expect(JSON.stringify(incoming)).not.toContain(RECIPIENT);
    const outgoing = toTransfer(message(2, { pathway: { srcEid: 30423, dstEid: 30101, nonce: 2 }, source: { tx: { txHash: "iota", blockTimestamp: 1, payload: payload(1) } }, destination: { tx: { txHash: "0xeth", blockTimestamp: 2 } } }));
    expect(outgoing).toMatchObject({ direction: "out", ethereumTx: "0xeth", iotaTx: "iota" });
  });
  it("has no arrival while in flight, skips other chains and refuses an unknown payload", () => {
    expect(toTransfer(waiting(1))).toMatchObject({ receivedAt: null, iotaTx: null, status: "INFLIGHT" });
    expect(toTransfer(message(1, { pathway: { srcEid: 30110, dstEid: 30423, nonce: 1 } }))).toBeNull();
    expect(() => messageAmount("0x1234")).toThrow("payload");
  });
});

describe("fetchTransfers", () => {
  const paged = (pages: RawMessage[][]) => {
    const json = vi.fn(async (_path: string, params: Record<string, unknown>) => {
      const index = Number(params.nextToken ?? 0);
      if (!pages[index]) throw new HttpError(404, "messages");
      return { data: pages[index], nextToken: String(index + 1) };
    });
    return { json, client: { json } as unknown as CollectorClient };
  };
  it("reads to the end the first time, where the last token answers 404", async () => {
    const { client, json } = paged([[message(3)], [message(2)], [message(1)]]);
    expect(Object.keys(await fetchTransfers(client, {}))).toEqual(["g3", "g2", "g1"]);
    expect(json).toHaveBeenCalledTimes(4);
  });
  it("then stops at known transfers, but not before the ones on their way are read again", async () => {
    const pages = [[message(4)], [message(3)], [message(2)], [message(1)]];
    const known = Object.fromEntries([message(3), message(2), message(1)].map((item) => [item.guid, toTransfer(item)!]));
    const quick = paged(pages);
    await fetchTransfers(quick.client, known);
    expect(quick.json).toHaveBeenCalledTimes(2);
    const slow = paged(pages);
    const result = await fetchTransfers(slow.client, { ...known, g2: toTransfer(waiting(2))! });
    expect(slow.json).toHaveBeenCalledTimes(4);
    expect(result.g2.receivedAt).toBe(1_216_000);
  });
  it("does not take a 404 on the first page for an empty history", async () => {
    await expect(fetchTransfers(paged([]).client, {})).rejects.toThrow("404");
  });
});

describe("bridgeFile", () => {
  const transfer = (nonce: number, amount: number, receivedAt: number | null, direction: "in" | "out" = "in"): StoredTransfer => ({ direction, nonce, amount, sentAt: nonce, receivedAt, status: "DELIVERED", ethereumTx: null, iotaTx: null });
  it("matches an arrival with one deposit of the same amount in the next 24 hours", () => {
    const hour = 3_600_000;
    const list = [transfer(1, 100, hour), transfer(2, 100, 2 * hour), transfer(3, 7, hour), transfer(4, 50, 3 * hour, "out"), transfer(5, 0, null), transfer(6, 9, null)];
    const deposits = [[100, 3 * hour], [7, 30 * hour], [50, 3 * hour], [9, hour]].map(([amount, at], index) => ({ id: String(index), amount: String(amount), deposited_at_ms: at }));
    const { transfers } = bridgeFile({ collectedAtMs: 1, transfers: Object.fromEntries(list.map((item) => [item.nonce, item])) }, deposits);
    expect(transfers.map((item) => [item.nonce, item.deposited])).toEqual([[1, true], [2, false], [3, false], [4, false], [6, false]]);
  });
});
