import { useMemo, useState, type ReactNode } from "react";
import { DAY_MS, HOUR_MS, num } from "../analytics";
import { assetClassLabel } from "../assetClass";
import { Empty } from "../charts";
import { Card } from "../components/Card";
import { LatestTrades } from "../components/LatestTrades";
import { AssetBadge, NewBadge } from "../components/Market";
import { TimeChart, seriesTable, type ChartSeries } from "../components/TimeChart";
import type { MarketInfo, Monitor } from "../context";
import { countdown, pct, price, shortDate, trendClass, usd, usdCompact } from "../format";
import { RANGE_DAYS, rangeStart, sum } from "../history";
import type { HourlyFile } from "../history-types";
import { sessionAt, sessionLabel, sessionTimeline } from "../sessions";
import type { TradingSession } from "../types";
import { FundingCard, useHourly } from "./Funding";
import { Liquidations } from "./Liquidations";
import { DepthCard } from "./Liquidity";
import { maxLeverage, oiLimitUsage } from "./Markets";
import { OpenInterestCard } from "./Overview";
import { NoHistory, isPartial, rangeText, usdAxis, useBuckets } from "./shared";
import { TradeFlow } from "./TradeFlow";

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

type Props = { monitor: Monitor; marketId: string; onMarket: (id: string) => void; now: number };

export function MarketDetail({ monitor, marketId, onMarket, now }: Props) {
  const wanted = marketId.toLowerCase();
  const ranked = monitor.markets.filter((item) => item.row).sort((a, b) => b.row!.turnover24h - a.row!.turnover24h);
  const market = ranked.find((item) => item.id.toLowerCase() === wanted || item.base.toLowerCase() === wanted) ?? ranked[0];
  const { file, loading } = useHourly(market?.id);
  if (!market?.row) return <Empty>No market returned by the API.</Empty>;
  const { row } = market;
  const usage = oiLimitUsage(market, monitor.data.tickers.find((ticker) => ticker.market_id === market.id)?.open_interest);
  const leverage = maxLeverage(market);
  const positionCap = num(market.market?.protections?.max_position_notional);
  const missing = wanted && market.id.toLowerCase() !== wanted && market.base.toLowerCase() !== wanted;

  return (
    <>
      {missing && <p className="notice">No market called “{marketId}”. Showing {market.base}, the busiest one.</p>}
      <section className="ticker-strip" aria-label={`${market.base} summary`}>
        <div className="ticker-id">
          <AssetBadge base={market.base} />
          <div>
            <label>
              <span className="sr-only">Market</span>
              <select value={market.id} onChange={(event) => onMarket(event.target.value)}>
                {ranked.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.base} · Perp
                  </option>
                ))}
              </select>
            </label>
            <strong>
              {price(row.lastPrice)} <small className={trendClass(row.change24h)}>{pct(row.change24h)}</small>
            </strong>
          </div>
          <NewBadge createdAtMs={market.createdAtMs} />
        </div>
        <Stat label="Mark" value={price(row.price)} />
        <Stat label="Index" value={price(row.indexPrice)} />
        <Stat label="24h high / low" value={`${price(row.high24h)} / ${price(row.low24h)}`} />
        <Stat label="24h volume" value={usd(row.turnover24h)} />
        <Stat label="Open interest" value={`${usd(row.openInterest)}${usage === null ? "" : ` · ${(usage * 100).toFixed(0)}% of limit`}`} />
        <Stat label="Funding / countdown" value={<><span className={trendClass(row.fundingRate === null ? null : row.fundingRate * 1000)}>{pct(row.fundingRate, 4)}</span> / {countdown(row.fundingTimeMs, now)}</>} />
        <Stat label="Max leverage" value={leverage === null ? "—" : `${leverage}×`} />
        <Stat label="Max position" value={positionCap > 0 ? usd(positionCap) : "—"} />
        <Stat label="Class" value={assetClassLabel(market.assetClass)} />
        <Stat label="Listed" value={market.createdAtMs ? shortDate(market.createdAtMs) : "—"} />
      </section>
      <div className="grid">
        <PriceCard monitor={monitor} market={market} file={file} loading={loading} />
        <VolumeCard monitor={monitor} market={market} />
      </div>
      {(market.market?.trading_sessions?.length ?? 0) > 0 && <SessionCard sessions={market.market!.trading_sessions!} now={now} />}
      <TradeFlow data={monitor.data} row={row} api={monitor.api} />
      <div className="grid">
        <FundingCard monitor={monitor} market={market} className="span-6" />
        <DepthCard monitor={monitor} market={market} className="span-6" />
        <Liquidations monitor={monitor} marketId={market.id} />
        <OpenInterestCard monitor={monitor} marketId={market.id} className="span-6" />
      </div>
      <LatestTrades key={market.id} monitor={monitor} market={market} />
    </>
  );
}

function PriceCard({ monitor, market, file, loading }: { monitor: Monitor; market: MarketInfo; file: HourlyFile | null; loading: boolean }) {
  const { range, data, history } = monitor;
  const view = useMemo(() => {
    // 24H and 7D use hourly closes, joined with live fills; longer ranges use daily closes.
    if (RANGE_DAYS[range] <= 7) {
      const from = Math.floor((data.fetchedAt - RANGE_DAYS[range] * DAY_MS) / HOUR_MS) * HOUR_MS;
      const closes = new Map<number, number>();
      file?.close.forEach((value, index) => value !== null && closes.set(file.fromMs + index * HOUR_MS, value));
      for (const trade of data.trades) if (trade.market_id === market.id) closes.set(Math.floor(trade.created_at_ms / HOUR_MS) * HOUR_MS, num(trade.price));
      const starts = [...closes.keys()].filter((at) => at >= from).sort((a, b) => a - b);
      return { starts, bucketMs: HOUR_MS, values: starts.map((at) => closes.get(at)!) };
    }
    const daily = history?.daily.markets[market.id];
    if (!history || !daily) return null;
    const from = Math.max(rangeStart(history.daily.days.length, range), daily.offset);
    // A day without a trade keeps no price: it is skipped rather than filled in.
    const kept = history.daily.days.map((day, index) => ({ day, close: daily.close[index - daily.offset] ?? null, index })).filter((item) => item.index >= from && item.close !== null);
    return { starts: kept.map((item) => item.day), bucketMs: DAY_MS, values: kept.map((item) => item.close!) };
  }, [range, data, file, history, market.id]);
  const series: ChartSeries[] = [{ key: "price", label: "Last trade", color: "var(--series)", values: view?.values ?? [] }];
  const change = view && view.values.length > 1 ? view.values.at(-1)! / view.values[0] - 1 : null;
  return (
    <Card className="span-6" title="Price" info="Price of the last trade in each hour (up to 7 days) or each UTC day." value={price(market.row!.lastPrice)} delta={change === null ? undefined : <span className={`delta ${trendClass(change)}`}>{pct(change)}</span>} note={rangeText(range)} table={view ? seriesTable(view.starts, view.bucketMs, series) : undefined}>
      {view ? <TimeChart kind="line" starts={view.starts} bucketMs={view.bucketMs} series={series} format={price} axisFormat={(value) => value.toLocaleString("en-US", { maximumSignificantDigits: 5 })} zero={false} label={`${market.base} price over time`} empty={loading ? "Loading price history…" : "No trade in this range."} /> : <NoHistory />}
    </Card>
  );
}

function VolumeCard({ monitor, market }: { monitor: Monitor; market: MarketInfo }) {
  const { range, timeline } = monitor;
  const [split, setSplit] = useState(false);
  const buckets = useBuckets(monitor);
  const bars = buckets?.markets.get(market.id) ?? [];
  const volume = bars.map((bar) => bar.volume);
  const series: ChartSeries[] = split
    ? [
        { key: "buys", label: "Taker buys", color: "#1f9fb8", values: bars.map((bar) => bar.buys) },
        { key: "sells", label: "Taker sells", color: "#c98500", values: bars.map((bar) => bar.volume - bar.buys) },
      ]
    : [{ key: "volume", label: "Volume", color: "var(--series)", values: volume }];
  return (
    <Card
      className="span-6"
      title="Volume"
      info="Traded notional of this market, by UTC day or by hour for 24H."
      value={buckets ? usdCompact(sum(volume)) : undefined}
      note={rangeText(range)}
      controls={
        <button className="chip" aria-pressed={split} onClick={() => setSplit(!split)}>
          Buys and sells
        </button>
      }
      table={buckets ? seriesTable(buckets.starts, buckets.bucketMs, series) : undefined}
    >
      {buckets ? <TimeChart kind="bars" starts={buckets.starts} bucketMs={buckets.bucketMs} series={series} format={usd} axisFormat={usdAxis} partialLast={isPartial(buckets, timeline?.toMs ?? Infinity)} label={`${market.base} volume over time`} empty="No trade in this range." /> : <NoHistory />}
    </Card>
  );
}

const SESSION_COLORS: Record<string, string> = { open: "#5b57ff", extended: "#2f3aa8", off: "#262937" };
const nyDay = (ms: number, timeZone: string) => new Date(ms).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone });

function SessionCard({ sessions, now }: { sessions: TradingSession[]; now: number }) {
  const minute = Math.floor(now / 60_000) * 60_000;
  const status = sessionAt(sessions, minute);
  const segments = useMemo(() => sessionTimeline(sessions, minute, minute + 7 * DAY_MS), [sessions, minute]);
  const timeZone = sessions.flatMap((session) => session.schedule).find((rule) => rule.timezone)?.timezone ?? "UTC";
  if (!status) return <section className="panel" aria-label="Trading sessions"><h2>Trading sessions</h2><Empty>This market has a session calendar that this app cannot read.</Empty></section>;

  const change = segments.find((segment) => segment.name !== status.name);
  // Cut segments at local midnight, one row per day.
  const days: { label: string; parts: { name: string; also: string[]; from: number; to: number }[] }[] = [];
  for (const segment of segments) {
    for (let at = segment.from; at < segment.to; ) {
      const label = nyDay(at, timeZone);
      let end = at;
      while (end < segment.to && nyDay(end, timeZone) === label) end = Math.min(segment.to, (Math.floor(end / 900_000) + 1) * 900_000);
      if (days.at(-1)?.label !== label) days.push({ label, parts: [] });
      days.at(-1)!.parts.push({ name: segment.name, also: segment.alsoActive, from: at, to: end });
      at = end;
    }
  }
  const time = (ms: number) => new Date(ms).toLocaleString("en-US", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone });
  const zone = timeZone.split("/").at(-1)!.replaceAll("_", " ");
  const names = [...new Set(segments.map((segment) => segment.name))];
  const color = (name: string) => SESSION_COLORS[name.toLowerCase()] ?? "#4a4d5e";

  return (
    <section className="panel" aria-label="Trading sessions">
      <header className="panel-head">
        <h2>Trading sessions</h2>
        <span className="subtle">{zone} time</span>
      </header>
      <div className="session-now">
        <strong>{sessionLabel(status.name)}</strong>
        <span className="muted">{change ? `then ${sessionLabel(change.name).toLowerCase()} from ${time(change.from)}` : "no change in the next 7 days"}</span>
      </div>
      {status.alsoActive.length > 0 && (
        <p className="notice" style={{ marginBottom: 12 }}>
          The calendar also marks this moment as {status.alsoActive.map((name) => `“${sessionLabel(name).toLowerCase()}”`).join(" and ")}, which can mean a holiday. We show “{sessionLabel(status.name).toLowerCase()}” because REAL's documentation gives it priority.
        </p>
      )}
      <div className="session-days">
        {days.map((day) => {
          const total = day.parts.at(-1)!.to - day.parts[0].from;
          return (
            <div className="session-day" key={day.label}>
              <span>{day.label}</span>
              <div className="session-track" style={{ width: `${Math.min(100, (total / DAY_MS) * 100)}%`, marginLeft: day === days[0] ? "auto" : undefined }}>
                {day.parts.map((part) => (
                  <i key={part.from} className={part.also.length ? "hatched" : undefined} style={{ flex: part.to - part.from, backgroundColor: color(part.name) }} title={`${sessionLabel(part.name)}${part.also.length ? ` (also marked ${part.also.map((name) => sessionLabel(name).toLowerCase()).join(", ")})` : ""}: ${time(part.from)} to ${time(part.to)}`} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <ul className="legend">
        {names.map((name) => (
          <li key={name}>
            <i style={{ background: color(name) }} aria-hidden /> {sessionLabel(name)}
          </li>
        ))}
        {segments.some((segment) => segment.alsoActive.length > 0) && (
          <li>
            <i className="hatched" style={{ backgroundColor: "#4a4d5e" }} aria-hidden /> Also marked as another session, often a holiday
          </li>
        )}
      </ul>
      <p className="subtle foot-note">Sessions change the order price limits and liquidity targets. The API reports the market as open for continuous trading in all of them.</p>
    </section>
  );
}
