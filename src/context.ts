import type { MarketRow, Totals } from "./analytics";
import type { RealIndexer } from "./api";
import { assetClassOf } from "./assetClass";
import type { History, Range, Timeline } from "./history";
import type { Dataset, Market, MarketTicker } from "./types";

export const PAGES = [
  { key: "overview", label: "Overview", group: null, ranged: true },
  { key: "markets", label: "Markets", group: "Trading", ranged: false },
  { key: "analytics", label: "Market detail", group: "Trading", ranged: true },
  { key: "listings", label: "New listings", group: "Trading", ranged: false },
  { key: "liquidity", label: "Liquidity", group: "Trading", ranged: false },
  { key: "funding", label: "Funding", group: "Risk", ranged: true },
  { key: "liquidations", label: "Liquidations", group: "Risk", ranged: true },
  { key: "accounts", label: "Accounts", group: "Users", ranged: true },
  { key: "bridge", label: "Bridge", group: "Users", ranged: true },
  { key: "data", label: "Data", group: "foot", ranged: false },
] as const;
export type PageKey = (typeof PAGES)[number]["key"];
/** Views from the first version of the dashboard. Shared links to them keep working. */
const OLD_VIEWS: Record<string, PageKey> = { screener: "markets" };
export const toPage = (view: string | null): PageKey => PAGES.find((page) => page.key === view)?.key ?? OLD_VIEWS[view ?? ""] ?? "overview";

export type MarketInfo = { id: string; base: string; name: string; symbol: string; assetClass: string; createdAtMs: number | null; market?: Market; row?: MarketRow };

export type Monitor = {
  api: RealIndexer;
  data: Dataset;
  rows: MarketRow[];
  totals: Totals;
  /** Null until the collector has run. */
  history: History | null;
  timeline: Timeline | null;
  range: Range;
  /** Every market from the API, then any the API no longer lists but the history knows. */
  markets: MarketInfo[];
  info: (marketId: string) => MarketInfo;
  openMarket: (marketId: string) => void;
  go: (page: PageKey) => void;
};

/** The API can list a market before it has a ticker. It gets an empty one, so it still shows up on every page. */
export function completeTickers(markets: Market[], tickers: MarketTicker[]): MarketTicker[] {
  const known = new Set(tickers.map((ticker) => ticker.market_id));
  return [...tickers, ...markets.filter((market) => !known.has(market.id)).map((market) => ({ market_id: market.id, symbol: market.symbol, mark_price: market.price, index_price: "0", volume_24h: "0", turnover_24h: "0" }))];
}

export function marketInfos(data: Dataset, rows: MarketRow[], history: History | null): Map<string, MarketInfo> {
  const markets = new Map(data.markets.map((market) => [market.id, market]));
  const infos = new Map<string, MarketInfo>();
  for (const row of rows) {
    const market = markets.get(row.id);
    infos.set(row.id, { id: row.id, base: row.base, name: row.name, symbol: row.symbol, assetClass: assetClassOf(row.symbol, market), createdAtMs: market?.created_at_ms ?? null, market, row });
  }
  for (const record of history?.markets ?? []) {
    if (infos.has(record.id)) continue;
    const base = record.symbol.split(/[-/_]/)[0].toUpperCase();
    infos.set(record.id, { id: record.id, base, name: base, symbol: record.symbol, assetClass: assetClassOf(record.symbol), createdAtMs: record.createdAtMs });
  }
  return infos;
}
export const unknownMarket = (id: string): MarketInfo => ({ id, base: id.slice(0, 6), name: id, symbol: id, assetClass: "other", createdAtMs: null });
