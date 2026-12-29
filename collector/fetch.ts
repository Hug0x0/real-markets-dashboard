import { CollectorClient, pool } from "./client.ts";
import { cachePath, hasSlice, readJson, writeJson, writeSlice } from "./store.ts";
import { fetchTrades, packSlice, planSlices, type RawTrade } from "./trades.ts";

export type RawMarket = {
  id: string;
  symbol: string;
  underlying: string;
  created_at_ms: number;
  extra?: Record<string, unknown> | null;
  risk_engine?: { max_leverage?: string };
  protections?: { open_interest_limit?: string; max_position_notional?: string };
  funding?: { settlement_frequency_ms?: string };
  trading_sessions?: unknown[];
};
export type RawTicker = { market_id: string; symbol: string; mark_price: string; open_interest?: string | null; open_interest_value?: string | null; turnover_24h: string; updated_at_ms: number };
export type RawAsset = { id: string; symbol: string; current_tvl?: string; max_tvl?: string; updated_at_ms: number };
export type RawFunding = { market_id: string; funding_rate: string; settled_at_ms: number };
export type RawLiquidation = {
  liquidation_id: number;
  market_id: string;
  account_id: string;
  trigger: string;
  outcome: string;
  mark_price: string;
  position_before?: { direction?: string | null; size?: string } | null;
  position_after?: { direction?: string | null; size?: string } | null;
  trades?: { trade_id: number | string }[] | null;
  average_price?: string | null;
  filled_value?: string | null;
  created_at_ms: number;
};
export type RawDeposit = { id: string; amount: string; deposited_at_ms: number };
export type RawWithdrawal = { account_id: string; nonce: number; amount_withdrawn?: string | null; status: string; completion_status?: string | null; initiated_at_ms: number; completed_at_ms?: number | null };
export type OiSnapshot = { at: number; markets: Record<string, number>; tvl: number | null };
export type Meta = { fetchedAt: number; markets: RawMarket[]; tickers: RawTicker[]; assets: RawAsset[] };

/** Current markets, tickers and assets, plus one open-interest snapshot appended to the local history. */
export async function fetchMeta(client: CollectorClient, now: number): Promise<Meta> {
  const [markets, tickers, assets] = await Promise.all([client.all<RawMarket>("/api/v1/markets"), client.all<RawTicker>("/api/v1/markets/tickers"), client.all<RawAsset>("/api/v1/assets")]);
  const meta: Meta = { fetchedAt: now, markets: markets.items, tickers: tickers.items, assets: assets.items };
  if (!meta.markets.length || !meta.tickers.length) throw new Error("The indexer returned no markets or no tickers");
  writeJson(cachePath("meta.json"), meta);
  const tvl = meta.assets.reduce((sum, asset) => sum + Number(asset.current_tvl ?? NaN), 0);
  const snapshots = readJson<OiSnapshot[]>(cachePath("oi.json"), []);
  snapshots.push({ at: now, markets: Object.fromEntries(meta.tickers.map((ticker) => [ticker.market_id, Number(ticker.open_interest_value ?? 0)])), tvl: Number.isFinite(tvl) ? tvl : null });
  writeJson(cachePath("oi.json"), snapshots);
  return meta;
}

export async function fetchTradeHistory(client: CollectorClient, from: number, now: number, concurrency: number, log: (line: string) => void) {
  // Newest first: if a long backfill is interrupted, the recent days are already there.
  const missing = planSlices(from, now).filter((slice) => !hasSlice(slice)).reverse();
  log(`trades: ${missing.length} hourly slices to fetch`);
  let done = 0;
  await pool(missing, concurrency, async (slice) => {
    const { trades } = await fetchTrades(client, slice);
    writeSlice(packSlice(trades, slice, Date.now()));
    done += 1;
    if (done % 20 === 0 || done === missing.length) log(`trades: ${done}/${missing.length} slices · ${client.stats.requests} requests · ${client.stats.retries} retries · ${Math.round(client.stats.waitMs / client.stats.requests)} ms wait + ${Math.round(client.stats.readMs / client.stats.requests)} ms read`);
  });
}

/** Newest-first list endpoints without a time filter: read pages until one holds only known rows, then merge by key. */
async function fetchIncremental<T>(client: CollectorClient, file: string, path: string, key: (item: T) => string, params = {}): Promise<T[]> {
  const known = new Map(readJson<T[]>(cachePath(file), []).map((item) => [key(item), item]));
  const { items } = await client.all<T>(path, params, (page) => page.every((item) => known.has(key(item))));
  for (const item of items) known.set(key(item), item);
  const merged = [...known.values()];
  writeJson(cachePath(file), merged);
  return merged;
}

export async function fetchFunding(client: CollectorClient, marketIds: string[], concurrency: number) {
  await pool(marketIds, concurrency, async (id) => {
    const path = cachePath(`funding/${id}.json`);
    const known = new Map(readJson<[number, number][]>(path, []));
    const { items } = await client.all<RawFunding>("/api/v1/funding-rates/historic", { "f[market_ids]": id }, (page) => page.every((item) => known.has(item.settled_at_ms)));
    for (const item of items) known.set(item.settled_at_ms, Number(item.funding_rate));
    writeJson(path, [...known].sort((a, b) => a[0] - b[0]));
  });
}

/** One liquidation can close positions on several markets: the API then returns one row per market, all with the same ID. */
export const liquidationKey = (item: Pick<RawLiquidation, "liquidation_id" | "market_id">) => `${item.liquidation_id}:${item.market_id}`;
/** Read in full each time (one page today), so a row missed once can never stay missing. */
export async function fetchLiquidations(client: CollectorClient): Promise<RawLiquidation[]> {
  const { items } = await client.all<RawLiquidation>("/api/v1/liquidations");
  const unique = [...new Map(items.map((item) => [liquidationKey(item), item])).values()];
  writeJson(cachePath("liquidations.json"), unique);
  return unique;
}
/** Settlement transaction of each liquidation, by `liquidationKey`. */
export type LiquidationTransactions = Record<string, string | null>;
const SETTLEMENT_WAIT_MS = 3_600_000;
/** A liquidation does not name its transaction, but its trades do, and they carry the same timestamp. Known answers are kept. */
export async function fetchLiquidationTransactions(client: CollectorClient, liquidations: RawLiquidation[], now: number, concurrency: number): Promise<LiquidationTransactions> {
  const known = readJson<LiquidationTransactions>(cachePath("liquidation-tx.json"), {});
  const pending = liquidations.filter((item) => item.trades?.length && known[liquidationKey(item)] === undefined);
  await pool(pending, concurrency, async (item) => {
    const { items } = await client.all<RawTrade>("/api/v1/trades", { "f[market_ids]": item.market_id, "f[created_at_from_ms]": item.created_at_ms, "f[created_at_to_ms]": item.created_at_ms + 1 }); // The end is exclusive.
    const ids = new Set(item.trades!.map((trade) => String(trade.trade_id)));
    const closing = items.filter((trade) => ids.has(trade.id));
    if (!closing.length) return; // Not an answer: asked again next time.
    const tx = closing.find((trade) => trade.settlement_tx_hash)?.settlement_tx_hash ?? null;
    // Old trades never had one. A recent trade may still be waiting, so it is asked again next time.
    if (tx || now - item.created_at_ms > SETTLEMENT_WAIT_MS) known[liquidationKey(item)] = tx;
  });
  writeJson(cachePath("liquidation-tx.json"), known);
  return known;
}
export const fetchDeposits = (client: CollectorClient) => fetchIncremental<RawDeposit>(client, "deposits.json", "/api/v1/deposits", (item) => item.id);
/** Withdrawals change state after they are created, so the whole list is read again each time. */
export async function fetchWithdrawals(client: CollectorClient): Promise<RawWithdrawal[]> {
  const { items } = await client.all<RawWithdrawal>("/api/v1/withdrawals");
  const unique = [...new Map(items.map((item) => [`${item.account_id}:${item.nonce}`, item])).values()];
  writeJson(cachePath("withdrawals.json"), unique);
  return unique;
}
