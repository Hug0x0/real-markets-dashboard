/** Measures the cost of a trade backfill on a few sample days: `node scripts/measure.ts 2026-10-05 2026-11-11`. */
import { CollectorClient, pool } from "../collector/client.ts";
import { DAY_MS, HOUR_MS, fetchTrades } from "../collector/trades.ts";

for (const day of process.argv.slice(2)) {
  const client = new CollectorClient();
  const from = Date.parse(`${day}T00:00:00Z`);
  const started = Date.now();
  const hours = Array.from({ length: DAY_MS / HOUR_MS }, (_, hour) => ({ from: from + hour * HOUR_MS, to: from + (hour + 1) * HOUR_MS }));
  const types = new Map<string, number>();
  const ids = new Map<string, { min: number; max: number; count: number }>();
  let trades = 0;
  await pool(hours, 6, async (slice) => {
    const result = await fetchTrades(client, slice);
    trades += result.trades.length;
    for (const trade of result.trades) {
      types.set(trade.trade_type ?? "?", (types.get(trade.trade_type ?? "?") ?? 0) + 1);
      const id = Number(trade.id);
      const range = ids.get(trade.market_id) ?? { min: id, max: id, count: 0 };
      ids.set(trade.market_id, { min: Math.min(range.min, id), max: Math.max(range.max, id), count: range.count + 1 });
    }
  });
  const { requests, retries, bytes, waitMs, readMs } = client.stats;
  console.log(`${day}: ${trades} trades, ${requests} requests (${retries} retries), ${(bytes / 1e6).toFixed(1)} MB, ${((Date.now() - started) / 1000).toFixed(1)} s, per request ${(waitMs / requests).toFixed(0)} ms wait + ${(readMs / requests).toFixed(0)} ms read, encoding ${client.stats.encoding}`);
  console.log("  types", Object.fromEntries(types));
  for (const [market, range] of ids) console.log(`  ${market.slice(0, 10)} ids ${range.min}..${range.max}: ${range.count} trades, ${range.max - range.min + 1 - range.count} ids missing`);
}
