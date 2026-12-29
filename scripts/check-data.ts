/**
 * npm run check:data - checks the published history against itself and against the live API.
 * Set REAL_CHECK_SEED to re-fetch the same sample of market-days again.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { LAYERZERO_URL, fetchTransfers } from "../collector/bridge.ts";
import { CollectorClient, pool } from "../collector/client.ts";
import { liquidationKey, type RawAsset, type RawLiquidation, type RawMarket } from "../collector/fetch.ts";
import { DAY_MS, HOUR_MS, fetchTrades, tradeKey } from "../collector/trades.ts";
import type { BridgeFile, DailyFile, FlowsFile, HourlyFile, LiquidationRecord, Manifest, OiFile } from "../src/history-types.ts";

const DIR = process.env.REAL_DATA_DIR || "public/data";
const LAUNCH = Date.parse("2026-09-28T00:00:00Z");
const SAMPLE = 4;
const TOLERANCE = 0.001;
/** Rebuilt open interest uses the last traded price, the API its mark price. */
const OI_TOLERANCE = 0.02;
/** A collection older than this no longer joins the app's 24h live window. */
const MAX_AGE_MS = DAY_MS;

let failures = 0;
function check(name: string, ok: boolean, detail: string) {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`);
}
const read = <T>(name: string) => JSON.parse(readFileSync(join(DIR, name), "utf8")) as T;
const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);
const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * tolerance);

const manifest = read<Manifest>("manifest.json");
const daily = read<DailyFile>("daily.json");
const { coverage } = manifest;

// Coverage
check("starts at launch", coverage.fromMs <= LAUNCH && daily.days[0] === LAUNCH, new Date(coverage.fromMs).toISOString());
const holes = daily.days.filter((day, index) => index > 0 && day - daily.days[index - 1] !== DAY_MS).length;
const expectedDays = Math.ceil((coverage.toMs - LAUNCH) / DAY_MS);
check("no missing day", holes === 0 && daily.days.length === expectedDays, `${daily.days.length} of ${expectedDays} days`);
check("no missing hour", coverage.missingHours.length === 0, `${coverage.missingHours.length} missing`);
const age = Date.now() - coverage.toMs;
check("recent enough to join the live window", age < MAX_AGE_MS, `ends ${new Date(coverage.toMs).toISOString()}, ${(age / HOUR_MS).toFixed(1)} h ago`);
const quietDays = daily.days.filter((_, index) => !Object.values(daily.markets).some((market) => market.trades[index - market.offset] > 0));
check("every day has trades", quietDays.length === 0, quietDays.length ? quietDays.map((day) => new Date(day).toISOString().slice(0, 10)).join(", ") : "yes");
const lost = Object.entries(manifest.idCheck).filter(([, item]) => item.lastId !== item.trades);
check("every trade ID is stored", lost.length === 0, lost.length ? lost.map(([id, item]) => `${id.slice(0, 8)} misses ${item.lastId - item.trades}`).join(", ") : `${manifest.trades} trades, IDs 1 to last on ${Object.keys(manifest.idCheck).length} markets`);

// Internal consistency
const storedTrades = total(Object.values(daily.markets).map((market) => total(market.trades)));
check("daily trades add up", storedTrades === manifest.trades, `${storedTrades} = ${manifest.trades}`);
const mismatched = Object.entries(daily.markets).filter(([id, market]) => !near(total(read<HourlyFile>(`hourly/${id}.json`).volume), total(market.volume), 1e-6));
check("hourly and daily volumes agree", mismatched.length === 0, `${Object.keys(daily.markets).length} markets`);
const flows = read<FlowsFile>("flows.json");
const { currentTvl } = manifest.flows;
check("deposits minus withdrawals match the vault", currentTvl !== null && near(flows.tvl.at(-1) ?? NaN, currentTvl, TOLERANCE), `${flows.tvl.at(-1)} and ${currentTvl}`);
check("liquidations are present", read<LiquidationRecord[]>("liquidations.json").length === manifest.liquidations, `${manifest.liquidations} liquidations`);

const oi = read<OiFile>("oi.json");
check("open interest covers the whole history", oi.fromMs === coverage.fromMs && oi.toMs === coverage.toMs && Object.values(oi.markets).every((market) => market.offset + market.values.length === (oi.toMs - oi.fromMs) / HOUR_MS), `to ${new Date(oi.toMs).toISOString()}`);
const oiError = Math.max(...oi.checks.map((item) => Math.abs(item.rebuilt / item.api - 1)));
check("rebuilt open interest matches the API", oi.checks.length > 0 && oiError <= OI_TOLERANCE, `${oi.checks.length} past values compared, at most ${(oiError * 100).toFixed(2)}% apart`);

const bridge = read<BridgeFile>("bridge.json");
const gaps = (["in", "out"] as const).map((direction) => {
  const nonces = new Set(bridge.transfers.filter((item) => item.direction === direction).map((item) => item.nonce));
  return Math.max(0, ...nonces) - nonces.size;
});
check("no bridge transfer is missing", bridge.transfers.length > 0 && gaps.every((gap) => gap === 0), `${bridge.transfers.length} transfers, ${gaps[0]} missing to IOTA, ${gaps[1]} to Ethereum`);
const onIota = total(bridge.transfers.map((item) => (item.direction === "out" ? -item.amount : item.receivedAt === null ? 0 : item.amount)));
// USDT0 only reaches IOTA over the bridge, so REAL cannot hold more than what is there.
check("USDT0 on IOTA covers the vault", currentTvl !== null && onIota >= currentTvl * (1 - TOLERANCE), `${onIota.toFixed(2)} on IOTA, ${currentTvl} in the vault`);

// Privacy: the only 32-byte hex values allowed in the files are market IDs and Ethereum transactions.
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));
const publishedFiles = files(DIR);
const marketIds = new Set(Object.keys(daily.markets));
const foreign = new Set<string>();
let accountFields = 0;
for (const file of publishedFiles) {
  const text = readFileSync(file, "utf8");
  for (const [id] of text.matchAll(/0x[0-9a-f]{16,}/gi)) if (!marketIds.has(id)) foreign.add(id);
  if (/account_?id|liquidator|buyer|seller|requested_by/i.test(text)) accountFields += 1;
}

const client = new CollectorClient();
const [markets, assets] = await Promise.all([client.all<RawMarket>("/api/v1/markets"), client.all<RawAsset>("/api/v1/assets")]);
for (const asset of assets.items) foreign.delete(asset.id);
for (const { ethereumTx } of bridge.transfers) if (ethereumTx?.length === 66) foreign.delete(ethereumTx);
check("no account ID is published", foreign.size === 0 && accountFields === 0, `${publishedFiles.length} files, ${foreign.size} unknown IDs, ${accountFields} account fields`);

// Against the API
const published = read<LiquidationRecord[]>("liquidations.json");
const liquidations = (await client.all<RawLiquidation>("/api/v1/liquidations")).items.filter((item) => item.created_at_ms <= manifest.generatedAtMs - 60_000);
const stored = new Map(published.map((item) => [`${item.id}:${item.marketId}`, item]));
const absent = liquidations.filter((item) => !stored.has(liquidationKey(item)));
const [storedValue, apiValue] = [total(liquidations.map((item) => stored.get(liquidationKey(item))?.value ?? 0)), total(liquidations.map((item) => Number(item.filled_value ?? 0)))];
check("every liquidation is present with its value", absent.length === 0 && near(storedValue, apiValue, TOLERANCE), `${liquidations.length} rows, stored $${storedValue.toFixed(2)}, API $${apiValue.toFixed(2)}, ${absent.length} missing`);
const delivered = Object.values(await fetchTransfers(new CollectorClient(LAYERZERO_URL), {})).filter((item) => item.amount > 0 && item.receivedAt !== null && item.receivedAt <= bridge.collectedAtMs - 600_000);
const bridged = new Map(bridge.transfers.map((item) => [`${item.direction}${item.nonce}`, item]));
const wrong = delivered.filter((item) => bridged.get(`${item.direction}${item.nonce}`)?.amount !== item.amount);
check("bridge transfers match LayerZero", delivered.length > 0 && wrong.length === 0, `${delivered.length} delivered transfers read again, ${wrong.length} different`);
const missing = markets.items.filter((market) => !daily.markets[market.id]);
check("every live market is present", missing.length === 0, missing.length ? `missing ${missing.map((market) => market.symbol).join(", ")}` : `${markets.items.length} markets`);
const nvda = markets.items.find((market) => market.symbol.startsWith("NVDA"));
check("NVDA is present", Boolean(nvda && total(daily.markets[nvda.id]?.volume ?? []) > 0), nvda ? `$${total(daily.markets[nvda.id]?.volume ?? []).toFixed(0)} since listing` : "not returned by the API");

let seed = Number(process.env.REAL_CHECK_SEED) || Date.now() % 1_000_000;
console.log(`     sample seed ${seed}`);
const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
// Complete days with trades. One is always NVDA, the newest market.
const candidates = Object.entries(daily.markets).flatMap(([id, market]) => market.volume.map((volume, index) => ({ id, day: daily.days[index + market.offset], volume, trades: market.trades[index] })).filter((item) => item.trades > 0 && item.day + DAY_MS <= coverage.toMs));
const pick = (from: typeof candidates) => from[Math.floor(random() * from.length)];
const sample = [...(nvda ? [pick(candidates.filter((item) => item.id === nvda.id))] : [])].filter(Boolean);
while (sample.length < SAMPLE) {
  const item = pick(candidates);
  if (!sample.some((other) => other.id === item.id)) sample.push(item);
}
await pool(sample, 4, async (item) => {
  const { trades } = await fetchTrades(client, { from: item.day, to: item.day + DAY_MS }, item.id);
  const unique = [...new Map(trades.map((trade) => [tradeKey(trade), trade])).values()].filter((trade) => trade.created_at_ms >= item.day && trade.created_at_ms < item.day + DAY_MS);
  const volume = total(unique.map((trade) => Number(trade.price) * Number(trade.volume)));
  const symbol = markets.items.find((market) => market.id === item.id)?.symbol ?? item.id.slice(0, 8);
  check(`re-fetched ${symbol} ${new Date(item.day).toISOString().slice(0, 10)}`, unique.length === item.trades && near(item.volume, volume, TOLERANCE), `stored $${item.volume.toFixed(2)} (${item.trades} trades), API $${volume.toFixed(2)} (${unique.length})`);
});

console.log(failures ? `${failures} data check(s) failed` : "All data checks passed");
process.exitCode = failures ? 1 : 0;
