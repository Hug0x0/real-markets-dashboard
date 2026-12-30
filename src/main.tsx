import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { buildMarketRows, totals as computeTotals } from "./analytics";
import { RealIndexer, WINDOW_MS, coversWindow, loadDataset } from "./api";
import { readCache, writeCache } from "./cache";
import { PageLoader } from "./components/PageLoader";
import { RangeSelector, SearchDialog, Sidebar } from "./components/Shell";
import { PAGES, completeTickers, marketInfos, toPage, unknownMarket, type Monitor, type PageKey } from "./context";
import { count, dateTime } from "./format";
import { RANGES, buildTimeline, loadHistory, type History, type Range } from "./history";
import { isNewListing } from "./listings";
import { Accounts } from "./pages/Accounts";
import { Bridge } from "./pages/Bridge";
import { DataPage } from "./pages/DataPage";
import { Funding } from "./pages/Funding";
import { Liquidations } from "./pages/Liquidations";
import { Liquidity } from "./pages/Liquidity";
import { Listings } from "./pages/Listings";
import { MarketDetail } from "./pages/MarketDetail";
import { Markets } from "./pages/Markets";
import { Overview } from "./pages/Overview";
import { CoverageNote } from "./pages/shared";
import type { Dataset } from "./types";
import "./styles.css";

const REFRESH_MS = 5 * 60_000;
const PARTIAL_RETRY_MS = 20_000;
const EMPTY_RETRY_MS = 5_000;
const DEFAULT_RANGE: Range = "30D";
type Route = { page: PageKey; market: string; range: Range };

function readUrl(): Route {
  const params = new URLSearchParams(location.search);
  const range = RANGES.find((item) => item.toLowerCase() === params.get("range")?.toLowerCase());
  return { page: toPage(params.get("view")), market: params.get("market") ?? "", range: range ?? DEFAULT_RANGE };
}
function toUrl({ page, market, range }: Route) {
  const params = new URLSearchParams({ view: page });
  if (page === "analytics" && market) params.set("market", market);
  if (range !== DEFAULT_RANGE) params.set("range", range);
  return `?${params}`;
}

function App() {
  const api = useMemo(() => new RealIndexer(), []);
  const [route, setRoute] = useState(readUrl);
  const [data, setData] = useState<Dataset | null>(null);
  /** `undefined` while the collected files are being read. */
  const [collected, setCollected] = useState<History | null | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [searching, setSearching] = useState(false);
  const current = useRef<Dataset | null>(null);
  current.current = data;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setProgress(null);
      let previous = current.current;
      if (!previous) {
        // Show the last visit's data instantly, then fetch only what is new since then.
        const cached = await readCache(api.baseUrl);
        if (signal?.aborted) return;
        if (cached && cached.coverage.toMs > Date.now() - WINDOW_MS) {
          previous = cached;
          setData(cached);
        }
      }
      void loadHistory(signal).then((history) => !signal?.aborted && setCollected(history));
      try {
        const dataset = await loadDataset(api, Date.now(), previous, {
          signal,
          onPartial: (partial, step) => {
            setData(partial);
            setProgress(step);
          },
        });
        if (signal?.aborted) return;
        setData(dataset);
        setError(null);
        void writeCache(api.baseUrl, dataset);
      } catch (reason) {
        if (signal?.aborted) return;
        console.warn("The live API could not be read", reason);
        setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setProgress(null);
        }
      }
    },
    [api],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const timer = window.setInterval(() => void load(controller.signal), REFRESH_MS);
    return () => (controller.abort(), window.clearInterval(timer));
  }, [load]);
  useEffect(() => {
    // Nothing on screen yet, or not all of it: ask again soon instead of waiting for the next refresh.
    if (loading || (data && (coversWindow(data) || data.coverage.truncated))) return;
    const timer = window.setTimeout(() => void load(), data ? PARTIAL_RETRY_MS : EMPTY_RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [data, loading, load]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const back = () => setRoute(readUrl());
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearching((open) => !open);
      }
    };
    window.addEventListener("popstate", back);
    window.addEventListener("keydown", shortcut);
    return () => (window.removeEventListener("popstate", back), window.removeEventListener("keydown", shortcut));
  }, []);

  const navigate = useCallback((change: Partial<Route>) => {
    const next = { ...readUrl(), ...change };
    history.pushState(null, "", toUrl(next));
    setRoute(next);
    if (change.page) window.scrollTo({ top: 0 });
  }, []);
  const page = PAGES.find((item) => item.key === route.page)!;
  useEffect(() => void (document.title = `${page.label} · REAL Monitor`), [page.label]);

  const historyData = collected ?? null;
  const monitor = useMemo<Monitor | null>(() => {
    // Prices arrive before trades. Until the first trades are in, counts would read as a false zero.
    if (!data || collected === undefined || data.coverage.fromMs >= data.coverage.toMs) return null;
    const complete = { ...data, tickers: completeTickers(data.markets, data.tickers) };
    const rows = buildMarketRows(complete.tickers, data.markets, data.trades, data.fetchedAt, data.coverage.fromMs);
    const infos = marketInfos(complete, rows, historyData);
    const info = (id: string) => infos.get(id) ?? unknownMarket(id);
    return {
      api,
      data: complete,
      rows,
      totals: computeTotals(rows, data.trades, data.fetchedAt),
      history: historyData,
      timeline: buildTimeline(historyData, complete),
      range: route.range,
      markets: [...infos.values()],
      info,
      openMarket: (id) => navigate({ page: "analytics", market: info(id).base }),
      go: (target) => navigate({ page: target }),
    };
  }, [api, data, collected, historyData, route.range, navigate]);

  /** Figures labelled 24h only cover the hours that arrived. Stays on while retrying; only a first load, which shows its own progress, is exempt. */
  const partial = data !== null && progress === null && !coversWindow(data) && !data.coverage.truncated;
  const stale = data !== null && now - data.fetchedAt > 2 * REFRESH_MS;
  const newCount = monitor?.markets.filter((market) => isNewListing(market.createdAtMs, now)).length ?? 0;

  return (
    <div className="shell">
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <Sidebar page={route.page} onPage={(target) => navigate({ page: target })} onSearch={() => setSearching(true)} newCount={newCount} />
      <div className="main">
        <header className="page-head">
          <div>
            <h1>{page.label}</h1>
            <div className="as-of">
              <i className={stale || error || !monitor ? "stale" : ""} aria-hidden />
              {monitor && data ? `As of ${dateTime(data.fetchedAt)}` : "Loading"}
              {monitor && (
                <span className={`badge ${partial ? "warn" : "live"}`} title={error ?? undefined}>
                  {partial ? "PARTIAL" : "LIVE"}
                </span>
              )}
              <button className={`icon-button refresh ${loading ? "loading" : ""}`} onClick={() => void load()} disabled={loading} aria-busy={loading} aria-label={loading ? "Updating data" : "Refresh data"} title={loading ? "Updating…" : "Refresh"}>
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  {loading ? <path d="M21 12a9 9 0 1 1-6.2-8.56" /> : <path d="M20 11a8 8 0 1 0-.9 5M20 4v7h-7" />}
                </svg>
              </button>
            </div>
          </div>
          {page.ranged && <RangeSelector range={route.range} onRange={(range) => navigate({ range })} />}
        </header>
        <main id="content" className="content" tabIndex={-1}>
          {partial && monitor && (
            <p className="notice" role="alert">
              <b>Incomplete.</b> Live trades only go back to {dateTime(data.coverage.fromMs)}. Until the rest loads, trade counts, fees, accounts and other figures labelled 24h are too low. Trying again every 20 seconds.
            </p>
          )}
          {!partial && error && monitor && data && <p className="notice">The last refresh failed ({error}). Showing data from {dateTime(data.fetchedAt)}.</p>}
          {progress && data && monitor && (
            <div className="loading-strip" role="status">
              <span>Loading live trades · last {Math.round((data.coverage.toMs - data.coverage.fromMs) / 3_600_000)}h of 24h ready</span>
              <div className="progress">
                <i style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
              </div>
            </div>
          )}
          {data?.coverage.truncated && (
            <p className="notice">
              Live trades hit the {count(data.trades.length)}-trade cap and only cover {dateTime(data.coverage.fromMs)} to {dateTime(data.coverage.toMs)}. 24h trade metrics use this shorter window.
            </p>
          )}
          {!monitor ? (
            <PageLoader failed={error !== null} />
          ) : (
            <>
              {route.page !== "data" && <CoverageNote history={monitor.history} timeline={monitor.timeline} />}
              <Page key={route.page} monitor={monitor} route={route} now={now} onMarket={(market) => navigate({ market })} />
            </>
          )}
        </main>
        <footer className="footer">
          <span>Community project, not affiliated with Real Markets. Not financial advice.</span>
          {monitor?.history && <span>History collected {dateTime(monitor.history.manifest.generatedAtMs)} · live data refreshes every 5 min</span>}
        </footer>
      </div>
      {searching && monitor && <SearchDialog markets={monitor.markets} onClose={() => setSearching(false)} onPage={(target) => navigate({ page: target })} onMarket={monitor.openMarket} />}
    </div>
  );
}

function Page({ monitor, route, now, onMarket }: { monitor: Monitor; route: Route; now: number; onMarket: (market: string) => void }) {
  switch (route.page) {
    case "overview":
      return <Overview monitor={monitor} />;
    case "markets":
      return <Markets monitor={monitor} />;
    case "analytics":
      return <MarketDetail monitor={monitor} marketId={route.market} onMarket={(id) => onMarket(monitor.info(id).base)} now={now} />;
    case "listings":
      return <Listings monitor={monitor} />;
    case "funding":
      return <Funding monitor={monitor} now={now} />;
    case "liquidations":
      return <Liquidations monitor={monitor} />;
    case "liquidity":
      return <Liquidity monitor={monitor} />;
    case "accounts":
      return <Accounts monitor={monitor} />;
    case "bridge":
      return <Bridge monitor={monitor} />;
    case "data":
      return <DataPage monitor={monitor} />;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
