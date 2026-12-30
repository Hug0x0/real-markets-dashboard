/**
 * npm run collect                     fetch what is missing, then rebuild public/data
 * npm run collect -- --concurrency 24 more connections, for a lossy network (still 10 requests/s at most)
 * npm run collect -- --fetch-only     fill the raw cache only
 * npm run collect -- --aggregate-only rebuild public/data from the raw cache
 */
import { parseArgs } from "node:util";
import { LAYERZERO_URL, fetchTransfers, type BridgeCache } from "./bridge.ts";
import { CollectorClient } from "./client.ts";
import { fetchDeposits, fetchFunding, fetchLiquidationTransactions, fetchLiquidations, fetchMeta, fetchTradeHistory, fetchWithdrawals, type Meta } from "./fetch.ts";
import { cachePath, readJson, writeJson } from "./store.ts";

const { values } = parseArgs({ options: { concurrency: { type: "string", default: "6" }, "fetch-only": { type: "boolean", default: false }, "aggregate-only": { type: "boolean", default: false } } });
const concurrency = Math.min(32, Math.max(1, Number(values.concurrency) || 6));
const started = Date.now();
const log = (line: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${line}`);

/** LayerZero is a separate service: when it does not answer, the last transfers stay and everything else is still collected. */
async function collectTransfers() {
  const cache = readJson<BridgeCache>(cachePath("bridge.json"), { collectedAtMs: 0, transfers: {} });
  try {
    const transfers = await fetchTransfers(new CollectorClient(LAYERZERO_URL), cache.transfers);
    writeJson(cachePath("bridge.json"), { collectedAtMs: started, transfers } satisfies BridgeCache);
    log(`${Object.keys(transfers).length} bridge transfers`);
  } catch (error) {
    log(`WARNING: bridge transfers were not updated (LayerZero: ${error instanceof Error ? error.message : error})`);
  }
}

let meta = readJson<Meta | null>(cachePath("meta.json"), null);
if (!values["aggregate-only"]) {
  const client = new CollectorClient();
  meta = await fetchMeta(client, started);
  log(`markets: ${meta.markets.length} (${meta.markets.map((market) => market.symbol).join(", ")})`);
  const launch = Math.min(...meta.markets.map((market) => market.created_at_ms));
  await fetchFunding(client, meta.markets.map((market) => market.id), 3);
  const [liquidations, deposits, withdrawals] = await Promise.all([fetchLiquidations(client), fetchDeposits(client), fetchWithdrawals(client), collectTransfers()]);
  const transactions = await fetchLiquidationTransactions(client, liquidations, started, concurrency);
  log(`${Object.values(transactions).filter(Boolean).length} liquidations with a settlement transaction`);
  log(`funding, ${liquidations.length} liquidations, ${deposits.length} deposits, ${withdrawals.length} withdrawals`);
  // Start at midnight UTC on launch day so the first daily bar is complete.
  await fetchTradeHistory(client, Math.floor(launch / 86_400_000) * 86_400_000, started, concurrency, log);
  log(`done: ${client.stats.requests} requests, ${client.stats.retries} retries, ${(client.stats.bytes / 1e6).toFixed(0)} MB`);
}
if (!values["fetch-only"]) {
  if (!meta) throw new Error("No cached metadata: run `npm run collect` first");
  const { publish } = await import("./publish.ts");
  publish(meta, log);
}
