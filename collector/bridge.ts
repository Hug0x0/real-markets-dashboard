/** USDT0 moved between Ethereum and IOTA, the network REAL settles on. LayerZero carries it, so its public explorer API lists every transfer. */
import type { BridgeFile, BridgeTransfer } from "../src/history-types.ts";
import { HttpError, type CollectorClient } from "./client.ts";
import type { RawDeposit } from "./fetch.ts";

export const LAYERZERO_URL = process.env.LAYERZERO_API_URL || "https://scan.layerzero-api.com";
const ETHEREUM = 30101;
const IOTA = 30423;
/** The USDT0 bridge contract on IOTA. RealScan reads the same one. */
const USDT0_ON_IOTA = "0xe6a11eb6a514b5510d731e5ed9d8e9294bcaad3b4696fa5d45406d11560b5902";
const PAGE_SIZE = 100;
/** A transfer counts as deposited on REAL when the same amount arrives there within this time. */
const DEPOSIT_WINDOW_MS = 86_400_000;
/** Clocks of the two sources may differ a little. */
const CLOCK_MARGIN_MS = 60_000;

export type RawMessage = {
  guid: string;
  pathway: { srcEid: number; dstEid: number; nonce: number };
  source: { tx?: { txHash?: string; blockTimestamp?: number; payload?: string } };
  destination?: { tx?: { txHash?: string; blockTimestamp?: number } };
  status: { name: string };
};
/** Kept on disk by message ID. Wallet addresses are dropped here and never stored. */
export type StoredTransfer = Omit<BridgeTransfer, "deposited">;
export type BridgeCache = { collectedAtMs: number; transfers: Record<string, StoredTransfer> };

/** The message holds the recipient (32 bytes), then the amount in millionths (8 bytes). */
export function messageAmount(payload: string): number {
  const amount = /^0x[0-9a-f]{64}([0-9a-f]{16})/i.exec(payload)?.[1];
  if (!amount) throw new Error("Unexpected LayerZero transfer payload");
  return Number(BigInt(`0x${amount}`)) / 1e6;
}

/** Null for a route that is not Ethereum to IOTA or back, and for a message whose source is not readable yet. */
export function toTransfer(message: RawMessage): StoredTransfer | null {
  const { srcEid, dstEid, nonce } = message.pathway;
  const incoming = srcEid === ETHEREUM && dstEid === IOTA;
  if (!incoming && !(srcEid === IOTA && dstEid === ETHEREUM)) return null;
  const source = message.source.tx;
  if (!source?.payload || !source.blockTimestamp || !source.txHash) return null;
  const arrival = message.destination?.tx;
  const [sentTx, receivedTx] = [source.txHash, arrival?.txHash ?? null];
  return {
    direction: incoming ? "in" : "out",
    nonce,
    amount: messageAmount(source.payload),
    sentAt: source.blockTimestamp * 1000,
    receivedAt: message.status.name === "DELIVERED" && arrival?.blockTimestamp ? arrival.blockTimestamp * 1000 : null,
    status: message.status.name,
    ethereumTx: incoming ? sentTx : receivedTx,
    iotaTx: incoming ? receivedTx : sentTx,
  };
}

/** Pages come newest first. Stops at a page of known, delivered transfers, once every transfer that was still on its way has been read again. */
export async function fetchTransfers(client: CollectorClient, known: Record<string, StoredTransfer>): Promise<Record<string, StoredTransfer>> {
  const transfers = { ...known };
  const waiting = new Set(Object.keys(known).filter((id) => known[id].amount > 0 && known[id].receivedAt === null));
  for (let token: string | undefined; ; ) {
    let body: { data?: RawMessage[]; nextToken?: string };
    try {
      body = (await client.json(`/v1/messages/oapp/${IOTA}/${USDT0_ON_IOTA}`, { limit: PAGE_SIZE, nextToken: token })) as typeof body;
    } catch (error) {
      // The last page still names a next one, which answers 404.
      if (token && error instanceof HttpError && error.status === 404) return transfers;
      throw error;
    }
    if (!Array.isArray(body.data)) throw new Error("LayerZero returned no data array");
    const settled = body.data.every((message) => known[message.guid]?.receivedAt);
    for (const message of body.data) {
      waiting.delete(message.guid);
      const transfer = toTransfer(message);
      if (transfer) transfers[message.guid] = transfer;
    }
    token = body.nextToken;
    if (!token || !body.data.length || (settled && !waiting.size)) return transfers;
  }
}

/** Adds whether each arrival was then deposited on REAL. Each deposit is used once, and empty test messages are left out. */
export function bridgeFile(cache: BridgeCache, deposits: RawDeposit[]): BridgeFile {
  const byAmount = new Map<string, number[]>();
  for (const deposit of [...deposits].sort((a, b) => a.deposited_at_ms - b.deposited_at_ms)) {
    const key = Number(deposit.amount).toFixed(6);
    byAmount.set(key, [...(byAmount.get(key) ?? []), deposit.deposited_at_ms]);
  }
  const depositedAfter = ({ direction, receivedAt, amount }: StoredTransfer) => {
    if (direction === "out" || receivedAt === null) return false;
    const times = byAmount.get(amount.toFixed(6)) ?? [];
    const index = times.findIndex((at) => at >= receivedAt - CLOCK_MARGIN_MS && at <= receivedAt + DEPOSIT_WINDOW_MS);
    if (index >= 0) times.splice(index, 1);
    return index >= 0;
  };
  const transfers = Object.values(cache.transfers).filter((item) => item.amount > 0);
  const matched = new Set([...transfers].sort((a, b) => (a.receivedAt ?? 0) - (b.receivedAt ?? 0)).filter(depositedAfter));
  return { collectedAtMs: cache.collectedAtMs, transfers: transfers.sort((a, b) => a.sentAt - b.sentAt).map((item) => ({ ...item, deposited: matched.has(item) })) };
}
