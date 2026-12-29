import { useEffect, useMemo, useState } from "react";
import { DAY_MS } from "../analytics";
import { Empty } from "../charts";
import { Card, Kpi } from "../components/Card";
import { TimeChart, seriesTable, type ChartSeries } from "../components/TimeChart";
import { TxLink } from "../components/TxLink";
import type { Monitor } from "../context";
import { count, dateTime, price, usd } from "../format";
import { RANGE_DAYS, dayStart, groupDays, sum } from "../history";
import { filterEvents, outcomeLabel, toEvent, transactionFinder, type LiquidationEvent } from "../liquidations";
import { countAxis, rangeText, usdAxis } from "./shared";

export type LiquidationFeed = { events: LiquidationEvent[]; source: "live" | "collected" | "loading" | "none" };

/** Live events, with accounts. If the API fails, the collected ones, without. */
export function useLiquidations({ api, data, history }: Pick<Monitor, "api" | "data" | "history">): LiquidationFeed {
  const [events, setEvents] = useState<LiquidationEvent[] | "failed" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api.liquidations(controller.signal).then(
      (items) => setEvents(items.map(toEvent)),
      () => !controller.signal.aborted && setEvents("failed"),
    );
    return () => controller.abort();
  }, [api, data.fetchedAt]);
  if (Array.isArray(events)) return { events, source: "live" };
  if (history) return { events: [...history.liquidations].reverse(), source: events === null ? "loading" : "collected" };
  return { events: [], source: events === null ? "loading" : "none" };
}

/** UTC days from the first event or launch up to now, limited to the range. */
function eventDays(events: LiquidationEvent[], now: number, days: number, launch: number | undefined) {
  const first = Math.min(launch ?? Infinity, ...events.map((event) => event.at));
  if (!Number.isFinite(first)) return [];
  const from = Math.max(dayStart(first), dayStart(now) - (days - 1) * DAY_MS);
  return Array.from({ length: Math.floor((dayStart(now) - from) / DAY_MS) + 1 }, (_, index) => from + index * DAY_MS);
}

const PAGE = 50;

export function Liquidations({ monitor, marketId }: { monitor: Monitor; marketId?: string }) {
  const { data, history, range, info } = monitor;
  const feed = useLiquidations(monitor);
  const [query, setQuery] = useState("");
  const [market, setMarket] = useState("");
  const [outcome, setOutcome] = useState("");
  const [minValue, setMinValue] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const symbols = useMemo(() => new Map(monitor.markets.map((item) => [item.id, item.base])), [monitor.markets]);
  const transactionOf = useMemo(() => transactionFinder(history?.liquidations ?? [], data.trades), [history, data.trades]);
  const now = data.fetchedAt;
  const scoped = marketId ? feed.events.filter((event) => event.marketId === marketId) : feed.events;
  // One day would be a single bar: 24H keeps the seven-day chart and counts the last 24 hours.
  const since = now - RANGE_DAYS[range] * DAY_MS;
  const inRange = scoped.filter((event) => event.at >= since);
  const shown = filterEvents(inRange, { query, marketId: market, outcome, minValue }, symbols);

  const days = eventDays(scoped, now, range === "24H" ? 7 : RANGE_DAYS[range], history?.manifest.coverage.fromMs);
  const interval = days.length > 100 ? "weekly" : "daily";
  const byDay = (value: (event: LiquidationEvent) => number, direction: string) => {
    const totals = days.map(() => 0);
    for (const event of scoped) {
      const index = Math.floor((event.at - days[0]) / DAY_MS);
      if (index >= 0 && index < totals.length && (event.direction ?? "").toLowerCase() === direction) totals[index] += value(event);
    }
    return groupDays(days, interval, (from, to) => sum(totals.slice(from, to)));
  };
  const longs = byDay((event) => event.value ?? 0, "long");
  const shorts = byDay((event) => event.value ?? 0, "short");
  const series: ChartSeries[] = [
    { key: "long", label: "Longs liquidated", color: "#5b57ff", values: longs.values },
    { key: "short", label: "Shorts liquidated", color: "#c98500", values: shorts.values },
  ];
  const total = sum(inRange.map((event) => event.value));
  const largest = inRange.reduce<LiquidationEvent | null>((best, event) => ((event.value ?? 0) > (best?.value ?? 0) ? event : best), null);
  const longValue = sum(inRange.filter((event) => event.direction?.toLowerCase() === "long").map((event) => event.value));

  const perMarket = [...new Set(inRange.map((event) => event.marketId))].map((id) => ({ id, value: sum(inRange.filter((event) => event.marketId === id).map((event) => event.value)), events: inRange.filter((event) => event.marketId === id).length })).sort((a, b) => b.value - a.value || b.events - a.events);
  const maxMarket = Math.max(1, ...perMarket.map((item) => item.value));

  const chart = (
    <Card
      className={marketId ? "span-6" : "span-8"}
      title="Liquidations over time"
      info="Value closed by liquidations per UTC day: size times price over the closing trades. Events that only cancelled orders have no value."
      value={usd(total)}
      note={[`${count(inRange.length)} event${inRange.length === 1 ? "" : "s"}, ${rangeText(range)}`, range === "24H" ? "7 days shown" : null].filter(Boolean).join(" · ")}
      table={seriesTable(longs.starts, longs.bucketMs, series)}
    >
      {feed.source === "loading" && !feed.events.length ? <Empty>Loading liquidations…</Empty> : <TimeChart kind="bars" height={marketId ? 220 : 270} starts={longs.starts} bucketMs={longs.bucketMs} series={series} format={usd} axisFormat={usdAxis} partialLast label="Liquidated value by day, longs and shorts" empty="No liquidation in this range." />}
    </Card>
  );
  if (marketId) return chart;

  return (
    <>
      {feed.source === "collected" && <p className="notice">The live list could not be loaded. Showing the last collected events, without account search.</p>}
      <div className="kpi-strip four">
        <Kpi label="Liquidated value" value={usd(total)} note={rangeText(range)} />
        <Kpi label="Events" value={count(inRange.length)} note={`${count(inRange.filter((event) => event.value === null).length)} only cancelled orders`} />
        <Kpi label="Largest" value={largest?.value ? usd(largest.value) : "—"} note={largest?.value ? `${info(largest.marketId).base} · ${dateTime(largest.at)}` : undefined} />
        <Kpi label="Longs / shorts" info="Part of the liquidated value that was long, then short." value={total ? `${Math.round((longValue / total) * 100)}% / ${100 - Math.round((longValue / total) * 100)}%` : "—"} note="By value" />
      </div>
      <div className="grid">
        {chart}
        <Card className="span-4" title="By market" info="Liquidated value per market in the selected range." table={{ columns: ["Market", "Value", "Events"], rows: perMarket.map((item) => [info(item.id).base, item.value, item.events]) }}>
          {perMarket.length ? (
            <div className="listing-list">
              {perMarket.map((item) => (
                <button key={item.id} className="listing-item" onClick={() => monitor.openMarket(item.id)}>
                  <b style={{ width: 52, fontWeight: 500 }}>{info(item.id).base}</b>
                  <span className="meter" style={{ flex: 1, margin: 0 }} aria-hidden>
                    <i style={{ width: `${(item.value / maxMarket) * 100}%` }} />
                  </span>
                  <span style={{ minWidth: 74 }}>
                    {usd(item.value)}
                    <small>{countAxis(item.events)} event{item.events === 1 ? "" : "s"}</small>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <Empty>No liquidation in this range.</Empty>
          )}
        </Card>
      </div>
      <section className="panel" aria-label="Liquidation events">
        <header className="panel-head">
          <h2>
            Events <span className="subtle">{count(shown.length)} of {count(inRange.length)}</span>
          </h2>
          <div className="controls">
            <input type="search" placeholder={feed.source === "live" ? "Market, account, ID" : "Market, ID"} aria-label="Search liquidations" value={query} onChange={(event) => (setQuery(event.target.value), setLimit(PAGE))} />
            <select aria-label="Market filter" value={market} onChange={(event) => setMarket(event.target.value)}>
              <option value="">All markets</option>
              {perMarket.map((item) => (
                <option key={item.id} value={item.id}>
                  {info(item.id).base}
                </option>
              ))}
            </select>
            <select aria-label="Outcome filter" value={outcome} onChange={(event) => setOutcome(event.target.value)}>
              <option value="">All outcomes</option>
              {[...new Set(inRange.map((event) => event.outcome))].map((item) => (
                <option key={item} value={item}>
                  {outcomeLabel(item)}
                </option>
              ))}
            </select>
            <select aria-label="Minimum value" value={minValue} onChange={(event) => setMinValue(Number(event.target.value))}>
              <option value={0}>Any value</option>
              {[100, 1_000, 10_000].map((value) => (
                <option key={value} value={value}>
                  {usd(value)} or more
                </option>
              ))}
            </select>
          </div>
        </header>
        {shown.length === 0 ? (
          <Empty>{feed.source === "loading" ? "Loading liquidations…" : "No event matches. Try a longer range or fewer filters."}</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="left">Time</th>
                  <th className="left">Market</th>
                  <th className="left">Side</th>
                  <th>Size closed</th>
                  <th>Average price</th>
                  <th>Value</th>
                  <th className="left">Outcome</th>
                  <th className="left">Account</th>
                  <th>Transaction</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, limit).map((event) => (
                  <tr key={`${event.id}:${event.marketId}`}>
                    <td className="left muted">{dateTime(event.at)}</td>
                    <td className="left">{info(event.marketId).base}</td>
                    <td className="left">{event.direction ?? "—"}</td>
                    <td>{event.size ? event.size.toLocaleString("en-US", { maximumFractionDigits: 6 }) : "—"}</td>
                    <td>{price(event.price)}</td>
                    <td>{event.value === null ? "—" : usd(event.value)}</td>
                    <td className="left">{outcomeLabel(event.outcome)}</td>
                    <td className="left">
                      {event.account ? (
                        <button className="link-button" title={`Show events of ${event.account}`} onClick={() => setQuery(event.account!)}>
                          {event.account.slice(0, 8)}…{event.account.slice(-4)}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      <TxLink digest={transactionOf(event)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {shown.length > limit && (
          <p className="foot-note">
            <button className="chip" onClick={() => setLimit(limit + PAGE)}>
              Show {Math.min(PAGE, shown.length - limit)} more
            </button>
          </p>
        )}
      </section>
    </>
  );
}
