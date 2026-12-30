import { useState } from "react";
import { Empty } from "../charts";
import { Card, Kpi } from "../components/Card";
import { ClassTag, MarketCell, rowLink } from "../components/Market";
import type { ChartSeries } from "../components/TimeChart";
import type { Monitor } from "../context";
import { count, usd, usdCompact } from "../format";
import { sum } from "../history";
import { cumulative, daysLive, isNewListing } from "../listings";
import { LaunchChart, MUTED } from "./LaunchChart";
import { NoHistory } from "./shared";

/** Highlighted curves, newest first. The others stay grey, so identity never rests on 13 colours. */
const HIGHLIGHT = ["#5b57ff", "#c98500", "#d55181", "#1f9fb8"];

export function Listings({ monitor }: { monitor: Monitor }) {
  const { history, timeline, data } = monitor;
  const now = data.fetchedAt;
  const [windowDays, setWindowDays] = useState(30);
  const [mode, setMode] = useState<"cumulative" | "daily">("cumulative");
  const listed = monitor.markets.filter((market) => market.createdAtMs).sort((a, b) => b.createdAtMs! - a.createdAtMs!);
  const undated = monitor.markets.filter((market) => !market.createdAtMs);
  const fresh = listed.filter((market) => isNewListing(market.createdAtMs, now));
  const launchOf = (id: string) => history?.daily.launch[id]?.volume ?? null;
  const curves: (ChartSeries & { id: string })[] = listed
    .map((market, index) => {
      const values = (launchOf(market.id) ?? []).slice(0, windowDays);
      return { id: market.id, key: market.id, label: market.base, color: HIGHLIGHT[index] ?? MUTED, values: mode === "cumulative" ? cumulative(values) : values };
    })
    .filter((item) => item.values.length > 0);
  const latest = listed[0];
  const week = (id: string) => {
    const values = launchOf(id);
    return values && values.length ? sum(values.slice(0, 7)) : null;
  };

  return (
    <>
      <div className="kpi-strip three">
        <Kpi label="New markets" info="Created less than 30 days ago." value={count(fresh.length)} note={fresh.length ? fresh.map((market) => market.base).join(", ") : "None in the last 30 days"} />
        <Kpi label="Latest listing" value={latest?.base ?? "—"} note={latest ? `${new Date(latest.createdAtMs!).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })} · day ${daysLive(latest.createdAtMs!, now)}` : undefined} />
        <Kpi label="Markets listed" value={count(monitor.rows.length)} note="Returned by the API now" />
      </div>
      <Card
        title="Launch curves"
        info="Volume per 24 hours since each market was created, all starting on day 0. The four newest markets are coloured. The last point of a young market is a partial day."
        controls={
          <>
            <select aria-label="Curve type" value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
              <option value="cumulative">Cumulative volume</option>
              <option value="daily">Volume per day</option>
            </select>
            <select aria-label="Days shown" value={windowDays} onChange={(event) => setWindowDays(Number(event.target.value))}>
              <option value={7}>First 7 days</option>
              <option value={30}>First 30 days</option>
              <option value={90}>First 90 days</option>
            </select>
          </>
        }
        table={curves.length ? { columns: ["Day", ...curves.map((item) => item.label)], rows: Array.from({ length: Math.max(...curves.map((item) => item.values.length)) }, (_, day) => [day, ...curves.map((item) => item.values[day] ?? null)]) } : undefined}
      >
        {curves.length ? <LaunchChart curves={curves} /> : <NoHistory what="Launch curves" />}
      </Card>
      <section className="panel" aria-label="Listing history">
        <header className="panel-head">
          <h2>Listing history</h2>
        </header>
        {listed.length === 0 ? (
          <Empty>The API reports no creation dates.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="asset">Market</th>
                  <th className="left">Class</th>
                  <th>Listed</th>
                  <th>Days live</th>
                  <th>First 24h volume</th>
                  <th>First 7 days</th>
                  <th>Volume since listing</th>
                  <th>24h volume</th>
                  <th>Accounts ever</th>
                </tr>
              </thead>
              <tbody>
                {[...listed, ...undated].map((market) => {
                  const total = timeline?.markets.get(market.id)?.reduce((value, bar) => value + bar.volume, 0);
                  const first = launchOf(market.id)?.[0];
                  const firstWeek = week(market.id);
                  return (
                    <tr key={market.id} {...rowLink(() => monitor.openMarket(market.id))}>
                      <td className="asset">
                        <MarketCell info={market} />
                      </td>
                      <td className="left">
                        <ClassTag assetClass={market.assetClass} />
                      </td>
                      <td>{market.createdAtMs ? new Date(market.createdAtMs).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—"}</td>
                      <td>{market.createdAtMs ? daysLive(market.createdAtMs, now) : "—"}</td>
                      <td>{first === undefined ? "—" : usd(first)}</td>
                      <td>
                        {firstWeek === null ? "—" : usdCompact(firstWeek)}
                        {firstWeek !== null && market.createdAtMs && daysLive(market.createdAtMs, now) < 7 && <small className="muted"> so far</small>}
                      </td>
                      <td>{total === undefined ? "—" : usdCompact(total)}</td>
                      <td>{usd(market.row?.turnover24h ?? 0)}</td>
                      <td>{history?.daily.marketAccounts[market.id] === undefined ? "—" : count(history.daily.marketAccounts[market.id])}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="subtle foot-note">REAL publishes no list of upcoming markets that we know of, so none is shown. A market appears here as soon as the API returns it.</p>
      </section>
    </>
  );
}
