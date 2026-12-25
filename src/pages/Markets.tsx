import { useMemo, useState } from "react";
import { SCREENER_METRICS, num, type MarketRow, type ScreenerMetric } from "../analytics";
import { assetClassLabel, sortClasses } from "../assetClass";
import { Empty } from "../charts";
import { Info } from "../components/Card";
import { ClassTag, MarketCell, rowLink } from "../components/Market";
import type { MarketInfo, Monitor } from "../context";
import { count, pct, price, ratio, trendClass, usd } from "../format";

type Column = ScreenerMetric | "listed" | "leverage" | "oiLimit";
type Row = MarketInfo & { row: MarketRow };

/** Open interest as a part of the market's limit. Both are in base units. */
export function oiLimitUsage(info: MarketInfo, openInterest: string | null | undefined): number | null {
  const limit = num(info.market?.protections?.open_interest_limit);
  return limit > 0 && openInterest != null ? num(openInterest) / limit : null;
}
export const maxLeverage = (info: MarketInfo) => num(info.market?.risk_engine?.max_leverage) || null;

export function Markets({ monitor }: { monitor: Monitor }) {
  const [column, setColumn] = useState<Column>("surge");
  const [direction, setDirection] = useState<1 | -1>(-1);
  const [query, setQuery] = useState("");
  const [assetClass, setAssetClass] = useState("");
  const openInterest = useMemo(() => new Map(monitor.data.tickers.map((ticker) => [ticker.market_id, ticker.open_interest])), [monitor.data]);
  const listed = monitor.markets.filter((market): market is Row => market.row !== undefined);
  const classes = sortClasses(listed.map((market) => market.assetClass));

  const valueOf = (market: Row): number | null => {
    if (column === "listed") return market.createdAtMs;
    if (column === "leverage") return maxLeverage(market);
    if (column === "oiLimit") return oiLimitUsage(market, openInterest.get(market.id));
    return SCREENER_METRICS[column].value(market.row);
  };
  const needle = query.trim().toLowerCase();
  const shown = listed
    .filter((market) => (!assetClass || market.assetClass === assetClass) && (!needle || `${market.base} ${market.name} ${market.symbol}`.toLowerCase().includes(needle)))
    .sort((a, b) => {
      const [left, right] = [valueOf(a), valueOf(b)];
      if (left === null || right === null) return left === right ? b.row.turnover24h - a.row.turnover24h : left === null ? 1 : -1;
      return (left - right) * direction || b.row.turnover24h - a.row.turnover24h;
    });

  const header = (key: Column, label: string, className = "") => (
    <th className={className} aria-sort={column === key ? (direction === -1 ? "descending" : "ascending") : undefined}>
      <button className="sort" onClick={() => (column === key ? setDirection(direction === -1 ? 1 : -1) : (setColumn(key), setDirection(-1)))}>
        {label} {column === key ? (direction === -1 ? "↓" : "↑") : ""}
      </button>
    </th>
  );

  return (
    <section className="panel" aria-label="Markets">
      <header className="panel-head">
        <div className="panel-title">
          <h2>{count(shown.length)} perpetual markets</h2>
          <Info text="Choose a column to sort. Surge is the last hour's volume divided by the average hour of the last 24. OI limit is open interest as a part of the market's own limit." />
        </div>
        <div className="controls">
          <select aria-label="Rank by" value={column} onChange={(event) => setColumn(event.target.value as Column)}>
            {Object.entries(SCREENER_METRICS).map(([key, metric]) => (
              <option key={key} value={key}>
                Rank by: {metric.label}
              </option>
            ))}
            <option value="listed">Rank by: listing date</option>
            <option value="leverage">Rank by: max leverage</option>
            <option value="oiLimit">Rank by: OI limit used</option>
          </select>
          <select aria-label="Asset class" value={assetClass} onChange={(event) => setAssetClass(event.target.value)}>
            <option value="">All classes</option>
            {classes.map((key) => (
              <option key={key} value={key}>
                {assetClassLabel(key)}
              </option>
            ))}
          </select>
          <input type="search" placeholder="Filter markets" aria-label="Filter markets" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
      </header>
      {shown.length === 0 ? (
        <Empty>No market matches these filters.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="rank">#</th>
                <th className="asset">Market</th>
                <th className="left">Class</th>
                <th>Last price</th>
                {header("change", "24h")}
                {header("volume", "24h volume")}
                {header("volumeChange", "Volume Δ")}
                {header("surge", "Surge")}
                {header("trades", "Trades")}
                {header("openInterest", "Open interest")}
                {header("oiLimit", "OI limit used")}
                {header("funding", "Funding")}
                {header("leverage", "Max lev.")}
                {header("listed", "Listed")}
              </tr>
            </thead>
            <tbody>
              {shown.map((market, index) => {
                const { row } = market;
                const usage = oiLimitUsage(market, openInterest.get(market.id));
                const leverage = maxLeverage(market);
                return (
                  <tr key={market.id} {...rowLink(() => monitor.openMarket(market.id))}>
                    <td className="rank">{index + 1}</td>
                    <td className="asset">
                      <MarketCell info={market} />
                    </td>
                    <td className="left">
                      <ClassTag assetClass={market.assetClass} />
                    </td>
                    <td>{price(row.lastPrice)}</td>
                    <td className={trendClass(row.change24h)}>{pct(row.change24h)}</td>
                    <td>{usd(row.turnover24h)}</td>
                    <td className={trendClass(row.volumeChange24h)}>{pct(row.volumeChange24h, 0)}</td>
                    <td>{ratio(row.surge)}</td>
                    <td>{count(row.trades24h)}</td>
                    <td>{usd(row.openInterest)}</td>
                    <td>
                      {usage === null ? (
                        "—"
                      ) : (
                        <>
                          <span className="meter" aria-hidden>
                            <i className={usage >= 0.8 ? "high" : ""} style={{ width: `${Math.min(100, usage * 100)}%` }} />
                          </span>
                          {(usage * 100).toFixed(0)}%
                        </>
                      )}
                    </td>
                    <td className={trendClass(row.fundingRate)}>{pct(row.fundingRate, 4)}</td>
                    <td>{leverage === null ? "—" : `${leverage}×`}</td>
                    <td className="muted">{market.createdAtMs ? new Date(market.createdAtMs).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
