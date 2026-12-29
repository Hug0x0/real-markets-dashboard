import { QueryTimeoutError, type CollectorClient } from "./client.ts";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
/** A slice is stored only once it is this old, so late-indexed fills are not missed. */
export const SETTLE_MS = 10 * 60_000;
const MIN_SPLIT_MS = 60_000;

export type RawTrade = {
  id: string;
  market_id: string;
  side: string;
  trade_type?: string;
  buyer_account_id: string;
  seller_account_id: string;
  price: string;
  volume: string;
  buyer_fee_paid?: string | null;
  seller_fee_paid?: string | null;
  created_at_ms: number;
  settlement_tx_hash?: string | null;
};

/** [id, market, takerBuy, type, buyer, seller, price, volume, buyerFee, sellerFee, createdAtMs]; indexes point into the slice's tables. */
export type TradeRow = [number, number, 0 | 1, number, number, number, number, number, number, number, number];
export type TradeSlice = { from: number; to: number; fetchedAt: number; markets: string[]; accounts: string[]; types: string[]; rows: TradeRow[] };

export type Slice = { from: number; to: number };

/** Hourly slices from `from` up to the last hour that is old enough to be final. */
export function planSlices(from: number, now: number): Slice[] {
  const slices: Slice[] = [];
  for (let start = Math.floor(from / HOUR_MS) * HOUR_MS; start + HOUR_MS + SETTLE_MS <= now; start += HOUR_MS) slices.push({ from: start, to: start + HOUR_MS });
  return slices;
}

/** Trade IDs count up per market, so two markets can share an ID: the key needs both parts. */
export const tradeKey = (trade: Pick<RawTrade, "market_id" | "id">) => `${trade.market_id}:${trade.id}`;

/** Packs raw trades into index tables, dropping duplicates and anything outside [from, to). Sorted by time, then ID. */
export function packSlice(trades: RawTrade[], slice: Slice, fetchedAt: number): TradeSlice {
  const tables = { markets: new Map<string, number>(), accounts: new Map<string, number>(), types: new Map<string, number>() };
  const index = (table: Map<string, number>, value: string) => {
    let position = table.get(value);
    if (position === undefined) table.set(value, (position = table.size));
    return position;
  };
  const number = (value: string | null | undefined, field: string) => {
    const parsed = Number(value ?? 0);
    if (!Number.isFinite(parsed)) throw new Error(`Trade field ${field} is not numeric: ${value}`);
    return parsed;
  };
  const seen = new Set<string>();
  const rows: TradeRow[] = [];
  for (const trade of trades) {
    if (trade.created_at_ms < slice.from || trade.created_at_ms >= slice.to) continue;
    const key = tradeKey(trade);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push([
      number(trade.id, "id"),
      index(tables.markets, trade.market_id),
      /buy/i.test(trade.side) ? 1 : 0,
      index(tables.types, trade.trade_type ?? "Unknown"),
      index(tables.accounts, trade.buyer_account_id),
      index(tables.accounts, trade.seller_account_id),
      number(trade.price, "price"),
      number(trade.volume, "volume"),
      number(trade.buyer_fee_paid, "buyer_fee_paid"),
      number(trade.seller_fee_paid, "seller_fee_paid"),
      trade.created_at_ms,
    ]);
  }
  rows.sort((a, b) => a[10] - b[10] || a[1] - b[1] || a[0] - b[0]);
  return { ...slice, fetchedAt, markets: [...tables.markets.keys()], accounts: [...tables.accounts.keys()], types: [...tables.types.keys()], rows };
}

/** All trades in [from, to). A 504 halves the range, as the spec advises. */
export async function fetchTrades(client: CollectorClient, slice: Slice, marketId?: string): Promise<{ trades: RawTrade[]; pages: number }> {
  try {
    const { items, pages } = await client.all<RawTrade>("/api/v1/trades", { "f[created_at_from_ms]": slice.from, "f[created_at_to_ms]": slice.to, "f[market_ids]": marketId });
    return { trades: items, pages };
  } catch (error) {
    if (!(error instanceof QueryTimeoutError) || slice.to - slice.from <= MIN_SPLIT_MS) throw error;
    const middle = Math.floor((slice.from + slice.to) / 2);
    const older = await fetchTrades(client, { from: slice.from, to: middle }, marketId);
    const newer = await fetchTrades(client, { from: middle, to: slice.to }, marketId);
    return { trades: [...newer.trades, ...older.trades], pages: older.pages + newer.pages };
  }
}
