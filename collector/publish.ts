/** Rebuilds `public/data/` from the raw cache. */
import { HISTORY_VERSION, type LiquidationRecord, type Manifest, type MarketRecord } from "../src/history-types.ts";
import { bridgeFile, type BridgeCache } from "./bridge.ts";
import { Aggregator, dailyFlows, publicLiquidation } from "./aggregate.ts";
import { liquidationKey, type LiquidationTransactions, type Meta, type OiSnapshot, type RawDeposit, type RawLiquidation, type RawWithdrawal } from "./fetch.ts";
import { OpenInterest } from "./open-interest.ts";
import { cachePath, hasSlice, outputPath, readJson, readSlice, writeJson } from "./store.ts";
import { DAY_MS, planSlices } from "./trades.ts";

export function publish(meta: Meta, log: (line: string) => void) {
  const launch = Math.min(...meta.markets.map((market) => market.created_at_ms));
  const fromMs = Math.floor(launch / DAY_MS) * DAY_MS;
  const planned = planSlices(fromMs, meta.fetchedAt);
  const available = planned.filter(hasSlice);
  if (!available.length) throw new Error("No trade slices in the cache");
  // Coverage ends at the last stored hour; holes before it are listed, never hidden.
  const toMs = available[available.length - 1].to;
  const missingHours = planned.filter((slice) => slice.to <= toMs && !hasSlice(slice)).map((slice) => slice.from);

  const aggregator = new Aggregator(fromMs, new Map(meta.markets.map((market) => [market.id, market.created_at_ms])));
  const openInterest = new OpenInterest(fromMs, readJson<OiSnapshot[]>(cachePath("oi.json"), []));
  for (const item of available) {
    const slice = readSlice(item);
    aggregator.add(slice);
    openInterest.add(slice);
  }
  const ids = meta.markets.map((market) => market.id);
  const funding = new Map(ids.map((id) => [id, readJson<[number, number][]>(cachePath(`funding/${id}.json`), [])]));
  const { daily, hourly, trades, accounts, idCheck } = aggregator.finish(toMs, ids, funding);

  const transactions = readJson<LiquidationTransactions>(cachePath("liquidation-tx.json"), {});
  const liquidations: LiquidationRecord[] = readJson<RawLiquidation[]>(cachePath("liquidations.json"), []).map((item) => publicLiquidation(item, transactions[liquidationKey(item)])).sort((a, b) => a.at - b.at);
  const oi = openInterest.finish();
  const deposits = readJson<RawDeposit[]>(cachePath("deposits.json"), []);
  const flows = dailyFlows(deposits, readJson<RawWithdrawal[]>(cachePath("withdrawals.json"), []), meta.fetchedAt);
  const total = (list: number[]) => Number(list.reduce((sum, value) => sum + value, 0).toFixed(2));
  const tvl = (field: "current_tvl" | "max_tvl") => (meta.assets.length ? meta.assets.reduce((sum, asset) => sum + Number(asset[field] ?? 0), 0) : null);
  const fundingStarts = [...funding.values()].filter((list) => list.length).map((list) => list[0][0]);
  const markets: MarketRecord[] = meta.markets.map((market) => ({ id: market.id, symbol: market.symbol, createdAtMs: market.created_at_ms }));

  const manifest: Manifest = {
    version: HISTORY_VERSION,
    generatedAtMs: meta.fetchedAt,
    coverage: { fromMs, toMs, missingHours },
    trades,
    accounts,
    idCheck,
    fundingFromMs: fundingStarts.length ? Math.min(...fundingStarts) : null,
    liquidations: liquidations.length,
    flows: { deposits: total(flows.deposits), withdrawals: total(flows.withdrawals), currentTvl: tvl("current_tvl"), maxTvl: tvl("max_tvl") },
  };
  for (const file of hourly) writeJson(outputPath(`hourly/${file.marketId}.json`), file);
  writeJson(outputPath("daily.json"), daily);
  writeJson(outputPath("liquidations.json"), liquidations);
  writeJson(outputPath("oi.json"), oi);
  writeJson(outputPath("flows.json"), flows);
  writeJson(outputPath("markets.json"), markets);
  const bridge = readJson<BridgeCache | null>(cachePath("bridge.json"), null);
  if (bridge) writeJson(outputPath("bridge.json"), bridgeFile(bridge, deposits));
  writeJson(outputPath("manifest.json"), manifest);
  log(`published ${trades} trades from ${new Date(fromMs).toISOString()} to ${new Date(toMs).toISOString()}, ${missingHours.length} missing hours`);
}
