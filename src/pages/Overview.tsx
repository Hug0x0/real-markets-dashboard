import { useMemo, useState } from "react";
import { DAY_MS, HOUR_MS, FLOW_BUCKETS, flowBucket, marketFlow, squarify } from "../analytics";
import { assetClassLabel, sortClasses } from "../assetClass";
import { Empty, Legend, OTHER_COLOR, SERIES_COLORS, Tooltip, useWidth, type TipState } from "../charts";
import { Card, Delta, Kpi } from "../components/Card";
import { AssetBadge } from "../components/Market";
import { TimeChart, seriesTable, type ChartSeries } from "../components/TimeChart";
import type { MarketInfo, Monitor } from "../context";
import { count, dateTime, pct, price, shortDate, usd, usdCompact } from "../format";
import { RANGE_DAYS, liveBuckets, metricBy, metricTotal, periodChange, rangeBuckets, rangeNote, rangeStart, sum, tradeNetFee, type Bars } from "../history";
import { daysLive, isNewListing } from "../listings";
import { timeGaps } from "../timeTicks";
import { NoHistory, classSeries, countAxis, isPartial, rangeText, runningTotal, usdAxis, useBuckets } from "./shared";

export function Overview({ monitor }: { monitor: Monitor }) {
  const { data, totals, history, timeline } = monitor;
  const all = useMemo(() => timeline && rangeBuckets(timeline, "All", "daily"), [timeline]);
  const hourly = useMemo(() => liveBuckets(data), [data]);
  const volume = all && metricTotal(all, "volume");
  const fees = all && metricTotal(all, "fees");
  const fees24h = useMemo(() => data.trades.reduce((total, trade) => total + (trade.created_at_ms > data.fetchedAt - DAY_MS ? tradeNetFee(trade) : 0), 0), [data]);
  const snapshots = oiSeries(monitor);

  return (
    <>
      <div className="kpi-strip">
        <Kpi label="Volume" info="Traded notional (price × size) of every fill since launch, counted once per trade." value={volume ? usdCompact(sum(volume)) : "—"} note={history ? `Since ${shortDate(history.manifest.coverage.fromMs)}` : "History unavailable"} spark={volume ? runningTotal(volume) : undefined} />
        <Kpi label="24h volume" info="Sum of the 24h turnover reported by the indexer for every market." value={usdCompact(totals.volume24h)} note={`${count(totals.trades24h)} trades`} spark={metricTotal(hourly, "volume")} />
        <Kpi label="Open interest" info="Value of open positions reported by the indexer. The API has no history: the line starts at the first snapshot." value={usdCompact(totals.openInterest)} note={`${count(totals.markets)} markets, now`} spark={snapshots.values} />
        <Kpi label="Net fees" info="Fees paid by traders minus rebates credited to makers, since launch." value={fees ? usdCompact(sum(fees)) : "—"} note={`${usd(fees24h)} in 24h`} spark={fees ? runningTotal(fees) : undefined} />
        <Kpi label="Active accounts" info="Distinct accounts that bought or sold in the last 24 hours. One person can hold several accounts." value={count(totals.activeAccounts24h)} note={history ? `24h · ${count(history.manifest.accounts)} ever traded` : "Last 24h"} spark={history?.daily.accounts.active} />
      </div>
      <div className="grid">
        <VolumeCard monitor={monitor} />
        <div className="span-4 stack">
          <OpenInterestCard monitor={monitor} />
          <TvlCard monitor={monitor} />
        </div>
        <FeesCard monitor={monitor} />
        <AccountsCard monitor={monitor} />
        <ShareCard monitor={monitor} />
        <ListingsCard monitor={monitor} />
        <FlowCard monitor={monitor} />
        <NetDepositsCard monitor={monitor} />
        <MarketMap monitor={monitor} />
      </div>
    </>
  );
}

function VolumeCard({ monitor }: { monitor: Monitor }) {
  const { range, timeline } = monitor;
  const [interval, setInterval] = useState<"daily" | "weekly">("daily");
  const [cumulative, setCumulative] = useState(false);
  const buckets = useBuckets(monitor, interval);
  const series = useMemo(() => (buckets ? classSeries(monitor, buckets, "volume") : []), [monitor, buckets]);
  const shown = cumulative ? series.map((item) => ({ ...item, values: runningTotal(item.values as number[]) })) : series;
  const total = series.reduce((value, item) => value + sum(item.values), 0);
  const daily = timeline ? metricTotal(rangeBuckets(timeline, "All", "daily"), "volume") : [];
  const change = range === "24H" ? null : periodChange(daily, range);
  const markers = monitor.markets.filter((market) => market.createdAtMs).map((market) => ({ at: market.createdAtMs!, label: market.base }));

  return (
    <Card
      className="span-8"
      title="Trading volume"
      info="Traded notional by asset class. The class comes from the API first, then from a small map (see Data). Vertical lines mark listings."
      onOpen={() => monitor.go("markets")}
      value={buckets ? usdCompact(total) : undefined}
      delta={<Delta value={change} note="Complete days, against the same number of days before" />}
      note={[rangeText(range), timeline && rangeNote(range, timeline.days.length)].filter(Boolean).join(" · ")}
      controls={
        <>
          <select aria-label="Volume interval" value={range === "24H" ? "hourly" : interval} disabled={range === "24H"} onChange={(event) => setInterval(event.target.value as "daily" | "weekly")}>
            {range === "24H" ? (
              <option value="hourly">Interval: hourly</option>
            ) : (
              <>
                <option value="daily">Interval: daily</option>
                <option value="weekly">Interval: weekly</option>
              </>
            )}
          </select>
          <button className="chip" aria-pressed={cumulative} onClick={() => setCumulative(!cumulative)}>
            Cumulative
          </button>
        </>
      }
      table={buckets ? seriesTable(buckets.starts, buckets.bucketMs, shown) : undefined}
    >
      {buckets ? <TimeChart kind="bars" height={352} starts={buckets.starts} bucketMs={buckets.bucketMs} series={shown} format={usd} axisFormat={usdAxis} label={`Trading volume by asset class, ${rangeText(range)}`} markers={range === "24H" ? [] : markers} partialFirst={buckets.cutFirst} partialLast={isPartial(buckets, timeline?.toMs ?? Infinity) && !cumulative} legend /> : <NoHistory />}
    </Card>
  );
}

/** Snapshots taken by the collector, then the live value. */
export function oiSeries({ history, data, totals }: Monitor, marketId?: string) {
  const points = (history?.oi.snapshots ?? []).map((snapshot) => ({ at: snapshot.at, value: marketId ? (snapshot.markets[marketId] ?? null) : sum(Object.values(snapshot.markets)) }));
  const ticker = data.tickers.find((item) => item.market_id === marketId);
  points.push({ at: data.fetchedAt, value: marketId ? Number(ticker?.open_interest_value ?? 0) : totals.openInterest });
  return { starts: points.map((point) => point.at), values: points.map((point) => point.value) };
}

/** Snapshots come every hour when the collector runs on schedule. Further apart than this, some are missing. */
const OI_GAP_MS = 3 * HOUR_MS;

export function OpenInterestCard({ monitor, marketId, className = "" }: { monitor: Monitor; marketId?: string; className?: string }) {
  const { starts, values } = oiSeries(monitor, marketId);
  const from = monitor.data.fetchedAt - RANGE_DAYS[monitor.range] * DAY_MS;
  const keep = starts.map((_, index) => index).filter((index) => starts[index] >= from);
  const shown = { starts: keep.map((index) => starts[index]), values: keep.map((index) => values[index]) };
  // The last point is the live value, not a snapshot.
  const taken = starts.length - 1;
  const gaps = timeGaps(shown.starts, OI_GAP_MS);
  const series: ChartSeries[] = [{ key: "oi", label: "Open interest", color: "var(--series)", values: shown.values }];
  return (
    <Card className={className} title="Open interest" info="The API reports the current value only. This history is built from regular snapshots, so it starts at the first one." value={usdCompact(values.at(-1) ?? 0)} note="now" table={seriesTable(shown.starts, 1, series)}>
      <TimeChart kind="line" height={124} starts={shown.starts} bucketMs={1} series={series} format={usd} axisFormat={usdAxis} zero={false} maxGapMs={OI_GAP_MS} label="Open interest snapshots" />
      <p className="subtle foot-note">{taken ? `Starts ${dateTime(starts[0])}, the first snapshot. ${taken} so far.` : "No snapshot yet."}
        {gaps.length === 1 && ` None between ${dateTime(gaps[0].from)} and ${dateTime(gaps[0].to)}.`}
        {gaps.length > 1 && ` ${gaps.length} periods have none.`}</p>
    </Card>
  );
}

function flowDays({ history, range }: Monitor) {
  if (!history) return null;
  const { days } = history.flows;
  const from = Math.max(rangeStart(days.length, range === "24H" ? "7D" : range), 0);
  return { from, days: days.slice(from), flows: history.flows };
}

function TvlCard({ monitor }: { monitor: Monitor }) {
  const view = flowDays(monitor);
  const tvl = view?.flows.tvl.slice(view.from) ?? [];
  const series: ChartSeries[] = [{ key: "tvl", label: "TVL", color: "var(--series)", values: tvl }];
  const current = monitor.history?.manifest.flows.currentTvl ?? null;
  const ratio = tvl.length > 1 && tvl[0] > 0 ? tvl.at(-1)! / tvl[0] : null;
  // From a near-empty vault at launch, a percentage says nothing.
  const growth = ratio === null || ratio > 10 ? null : ratio - 1;
  return (
    <Card title="TVL, USDT0" info="Deposits minus paid-out withdrawals, added up from the first deposit. The end value matches the vault balance the API reports." value={current === null ? undefined : usdCompact(current)} delta={<Delta value={growth} note="Over the days shown" />} note={monitor.range === "24H" ? "7 days shown" : undefined} table={view ? seriesTable(view.days, DAY_MS, series) : undefined}>
      {view ? <TimeChart kind="line" height={124} starts={view.days} bucketMs={DAY_MS} series={series} format={usd} axisFormat={usdAxis} zero={false} label="Total value locked by day" /> : <NoHistory />}
    </Card>
  );
}

function NetDepositsCard({ monitor }: { monitor: Monitor }) {
  const view = flowDays(monitor);
  const values = view ? view.days.map((_, index) => view.flows.deposits[view.from + index] - view.flows.withdrawals[view.from + index]) : [];
  const series: ChartSeries[] = [{ key: "net", label: "Net deposits", color: "var(--series)", values }];
  return (
    <Card className="span-4" title="Net deposits" info="Deposits minus paid-out withdrawals per UTC day." value={view ? usdCompact(sum(values)) : undefined} note={monitor.range === "24H" ? "7 days shown" : rangeText(monitor.range)} table={view ? seriesTable(view.days, DAY_MS, series) : undefined}>
      {view ? <TimeChart kind="bars" height={210} starts={view.days} bucketMs={DAY_MS} series={series} format={usd} axisFormat={usdAxis} partialLast label="Net deposits by day" /> : <NoHistory />}
    </Card>
  );
}

function FeesCard({ monitor }: { monitor: Monitor }) {
  const { range, timeline } = monitor;
  const [interval, setInterval] = useState<"daily" | "weekly">("daily");
  const buckets = useBuckets(monitor, interval);
  const values = buckets ? metricTotal(buckets, "fees") : [];
  const daily = timeline ? metricTotal(rangeBuckets(timeline, "All", "daily"), "fees") : [];
  const series: ChartSeries[] = [{ key: "fees", label: "Net fees", color: "var(--series)", values }];
  return (
    <Card
      className="span-6"
      title="Net fees"
      info="Fees paid by traders minus rebates credited to makers. It can be negative when rebates are larger."
      value={buckets ? usd(sum(values)) : undefined}
      delta={<Delta value={range === "24H" ? null : periodChange(daily, range)} note="Complete days, against the same number of days before" />}
      note={rangeText(range)}
      controls={
        range !== "24H" && (
          <select aria-label="Fees interval" value={interval} onChange={(event) => setInterval(event.target.value as "daily" | "weekly")}>
            <option value="daily">Interval: daily</option>
            <option value="weekly">Interval: weekly</option>
          </select>
        )
      }
      table={buckets ? seriesTable(buckets.starts, buckets.bucketMs, series) : undefined}
    >
      {buckets ? <TimeChart kind="bars" starts={buckets.starts} bucketMs={buckets.bucketMs} series={series} format={usd} axisFormat={usdAxis} partialFirst={buckets.cutFirst} partialLast={isPartial(buckets, timeline?.toMs ?? Infinity)} label="Net fees over time" /> : <NoHistory />}
    </Card>
  );
}

function AccountsCard({ monitor }: { monitor: Monitor }) {
  const { history, range, totals } = monitor;
  const [within, setWithin] = useState<"active" | "rolling7">("active");
  const from = history ? rangeStart(history.daily.days.length, range === "24H" ? "7D" : range) : 0;
  const starts = history?.daily.days.slice(from) ?? [];
  const values = history?.daily.accounts[within].slice(from) ?? [];
  const series: ChartSeries[] = [{ key: "accounts", label: within === "active" ? "Active that day" : "Active in 7 days", color: "var(--series)", values }];
  return (
    <Card
      className="span-6"
      title="Accounts that traded"
      onOpen={() => monitor.go("accounts")}
      info="Distinct accounts with at least one fill. Market makers and liquidators are included."
      value={count(within === "active" ? totals.activeAccounts24h : (values.at(-1) ?? 0))}
      note={`${within === "active" ? "last 24h" : "last 7 days"}${range === "24H" ? " · 7 days shown" : ""}`}
      controls={
        <select aria-label="Traded within" value={within} onChange={(event) => setWithin(event.target.value as typeof within)}>
          <option value="active">Traded within: 1 day</option>
          <option value="rolling7">Traded within: 7 days</option>
        </select>
      }
      table={history ? seriesTable(starts, DAY_MS, series) : undefined}
    >
      {history ? <TimeChart kind="line" starts={starts} bucketMs={DAY_MS} series={series} format={count} axisFormat={countAxis} partialLast label="Accounts that traded, by day" /> : <NoHistory />}
    </Card>
  );
}

const metricSum = (bars: Bars[]) => bars.reduce((total, bar) => total + bar.volume, 0);

function ShareCard({ monitor }: { monitor: Monitor }) {
  const { range, info, timeline } = monitor;
  const buckets = useBuckets(monitor);
  // The four coloured markets come from the whole history, so changing the range never repaints them.
  const top = useMemo(() => {
    const source = timeline?.markets ?? buckets?.markets ?? new Map<string, Bars[]>();
    return [...source].map(([id, bars]) => ({ id, total: metricSum(bars) })).filter((item) => item.total > 0).sort((a, b) => b.total - a.total).slice(0, SERIES_COLORS.length).map((item) => item.id);
  }, [timeline, buckets]);
  const view = useMemo(() => {
    if (!buckets) return null;
    const ranked = [...buckets.markets].map(([id, bars]) => ({ id, total: metricSum(bars) })).filter((item) => item.total > 0).sort((a, b) => b.total - a.total);
    const groups = metricBy(buckets, "volume", (id) => (top.includes(id) ? id : "other"), [...top, "other"]);
    const series: ChartSeries[] = groups.map(({ key, values }, index) => ({ key, label: key === "other" ? "Other" : info(key).base, color: key === "other" ? OTHER_COLOR : SERIES_COLORS[index], values }));
    return { series, total: ranked.reduce((value, item) => value + item.total, 0), leader: ranked[0] };
  }, [buckets, info, top]);
  const leaderShare = view?.leader && view.total ? view.leader.total / view.total : null;
  return (
    <Card className="span-12" title="Volume share by market" info="Each market's part of traded notional. The four largest markets since launch are named; the rest are grouped as Other." value={leaderShare === null ? undefined : `${(leaderShare * 100).toFixed(1)}%`} note={view?.leader ? `${info(view.leader.id).base}, the largest market, ${rangeText(range)}` : undefined} table={buckets && view ? seriesTable(buckets.starts, buckets.bucketMs, view.series) : undefined}>
      {buckets && view ? <TimeChart kind="share" height={270} starts={buckets.starts} bucketMs={buckets.bucketMs} series={view.series} format={usd} axisFormat={(value) => `${value * 100}%`} label="Share of traded notional by market" /> : <NoHistory />}
    </Card>
  );
}

function ListingsCard({ monitor }: { monitor: Monitor }) {
  const now = monitor.data.fetchedAt;
  const latest = monitor.markets.filter((market) => market.createdAtMs).sort((a, b) => b.createdAtMs! - a.createdAtMs!).slice(0, 5);
  return (
    <Card className="span-4" title="New listings" onOpen={() => monitor.go("listings")} info="Latest markets by creation time. New means less than 30 days old.">
      {latest.length ? (
        <div className="listing-list">
          {latest.map((market) => (
            <button key={market.id} className="listing-item" onClick={() => monitor.openMarket(market.id)}>
              <span className="asset-cell">
                <AssetBadge base={market.base} />
                <span>
                  <b>
                    {market.base} {isNewListing(market.createdAtMs, now) && <span className="badge new">New</span>}
                  </b>
                  <small>
                    {assetClassLabel(market.assetClass)} · {shortDate(market.createdAtMs!)}
                  </small>
                </span>
              </span>
              <span>
                {usdCompact(market.row?.turnover24h ?? 0)}
                <small>24h vol · day {daysLive(market.createdAtMs!, now)}</small>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <Empty>No listing dates reported.</Empty>
      )}
    </Card>
  );
}

function FlowCard({ monitor: { rows } }: { monitor: Monitor }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TipState>(null);
  const flow = useMemo(() => marketFlow(rows), [rows]);
  const max = Math.max(1, ...flow.counts);
  const height = 220;
  const pad = { top: 20, bottom: 24 };
  const slot = width / FLOW_BUCKETS.length;
  const barW = Math.min(24, slot - 4);
  const plotH = height - pad.top - pad.bottom;
  return (
    <Card className="span-4" title="Market flow" info="How many markets rose or fell over 24h, by size of the move." table={{ columns: ["24h change", "Markets"], rows: FLOW_BUCKETS.map((label, index) => [label, flow.counts[index]]) }}>
      <div className="chart" ref={ref}>
        <svg width={width} height={height} role="img" aria-label="Number of markets in each 24h price-change range">
          <line className="baseline" x1={0} x2={width} y1={pad.top + plotH} y2={pad.top + plotH} />
          {flow.counts.map((value, index) => {
            const h = (value / max) * plotH;
            const cx = slot * index + slot / 2;
            const names = rows.filter((row) => row.change24h !== null && flowBucket(row.change24h) === index).map((row) => row.base);
            return (
              <g key={FLOW_BUCKETS[index]}>
                {value > 0 && <rect x={cx - barW / 2} y={pad.top + plotH - h} width={barW} height={h} rx={3} fill={index < 5 ? "var(--down)" : index > 5 ? "var(--up)" : "var(--flat)"} />}
                {value > 0 && (
                  <text className="value" x={cx} y={pad.top + plotH - h - 6} textAnchor="middle">
                    {value}
                  </text>
                )}
                {index % 2 === 0 && (
                  <text className="axis" x={cx} y={height - 6} textAnchor="middle" style={{ fontSize: 9.5 }}>
                    {FLOW_BUCKETS[index].replace("-0–3%", "0–3%")}
                  </text>
                )}
                <rect x={slot * index} y={0} width={slot} height={height} fill="transparent" onPointerEnter={() => setTip({ x: cx, y: 8, content: <><b>{FLOW_BUCKETS[index]}</b> · {value} market{value === 1 ? "" : "s"}{names.length > 0 && <div className="tip-list">{names.join(", ")}</div>}</> })} onPointerLeave={() => setTip(null)} />
              </g>
            );
          })}
        </svg>
        <Tooltip tip={tip} width={width} />
      </div>
      <div className="breadth" aria-label={`${flow.fall} markets fell, ${flow.rise} rose`}>
        <div className="breadth-bar">
          <span className="down-fill" style={{ flexGrow: flow.fall }} />
          <span className="flat-fill" style={{ flexGrow: flow.counts[5] }} />
          <span className="up-fill" style={{ flexGrow: flow.rise }} />
        </div>
        <div className="breadth-labels">
          <span className="down">Fall: {flow.fall}</span>
          <span className="up">Rise: {flow.rise}</span>
        </div>
      </div>
    </Card>
  );
}

type SizeBy = "volume" | "openInterest";
/** Diverging scale around a neutral grey, dark enough for white text. */
function changeColor(change: number | null) {
  if (change === null || Math.abs(change) < 5e-5) return "#2b2e3d";
  const strength = 0.3 + 0.7 * Math.min(1, Math.abs(change) / 0.06);
  const target = change > 0 ? [17, 122, 76] : [176, 32, 62];
  return `rgb(${[43, 46, 61].map((base, index) => Math.round(base + (target[index] - base) * strength)).join(",")})`;
}
/** Darker steps of the class colours, so white tile text keeps a 4.5:1 contrast. */
const TILE_CLASS: Record<string, string> = { crypto: "#4a45f0", rwa: "#8f5f00", commodity: "#a8386a" };
const tileColor = (assetClass: string) => TILE_CLASS[assetClass] ?? "#146d80";

function MarketMap({ monitor }: { monitor: Monitor }) {
  const [ref, width, frame] = useWidth<HTMLDivElement>(900);
  const [sizeBy, setSizeBy] = useState<SizeBy>("volume");
  const [colorBy, setColorBy] = useState<"class" | "change">("class");
  const [tip, setTip] = useState<TipState>(null);
  const valueOf = (market: MarketInfo) => (sizeBy === "volume" ? market.row?.turnover24h : market.row?.openInterest) ?? 0;
  const shown = monitor.markets.filter((market) => valueOf(market) > 0).sort((a, b) => valueOf(b) - valueOf(a));
  const hidden = monitor.markets.filter((market) => market.row && valueOf(market) <= 0);
  const height = width < 640 ? 420 : 440;
  const rects = squarify(shown.map(valueOf), width, height);
  const classes = sortClasses(shown.map((market) => market.assetClass));
  const fill = (market: MarketInfo) => (colorBy === "change" ? changeColor(market.row?.change24h ?? null) : tileColor(market.assetClass));
  return (
    <Card
      className="span-12"
      title="Market map"
      onOpen={() => monitor.go("markets")}
      info="One tile per market. Size is 24h volume or open interest; colour is the asset class or the 24h change. Choose a tile to open the market."
      controls={
        <>
          <select aria-label="Tile size" value={sizeBy} onChange={(event) => setSizeBy(event.target.value as SizeBy)}>
            <option value="volume">Size: 24h volume</option>
            <option value="openInterest">Size: open interest</option>
          </select>
          <select aria-label="Tile colour" value={colorBy} onChange={(event) => setColorBy(event.target.value as typeof colorBy)}>
            <option value="class">Colour: asset class</option>
            <option value="change">Colour: 24h change</option>
          </select>
        </>
      }
    >
      <div className="chart" ref={ref} style={{ marginTop: 10 }}>
        {shown.length === 0 ? (
          <Empty>No market has {sizeBy === "volume" ? "24h volume" : "open interest"} to size by.</Empty>
        ) : (
          <div className="treemap" style={{ height }}>
            {shown.map((market, index) => {
              const rect = rects[index];
              const tiny = rect.w < market.base.length * 9 + 14 || rect.h < 24;
              const row = market.row!;
              return (
                <button
                  key={market.id}
                  className="tile"
                  style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, background: fill(market), padding: tiny ? 0 : undefined }}
                  onClick={() => monitor.openMarket(market.id)}
                  onPointerMove={(event) => {
                    const box = frame!.getBoundingClientRect();
                    setTip({ x: event.clientX - box.left, y: Math.min(event.clientY - box.top + 12, height - 130), content: <><b>{market.base}</b> · {assetClassLabel(market.assetClass)}<div className="tip-row">Price<span>{price(row.price)}</span></div><div className="tip-row">24h<span>{pct(row.change24h)}</span></div><div className="tip-row">24h volume<span>{usdCompact(row.turnover24h)}</span></div><div className="tip-row">Open interest<span>{usdCompact(row.openInterest)}</span></div></> });
                  }}
                  onPointerLeave={() => setTip(null)}
                  aria-label={`${market.base}, ${assetClassLabel(market.assetClass)}: ${pct(row.change24h)}, 24h volume ${usdCompact(row.turnover24h)}, open interest ${usdCompact(row.openInterest)}. Open market.`}
                >
                  {!tiny && (
                    <>
                      <span className="tile-name">{market.base}</span>
                      {rect.h > 42 && rect.w > 56 && <span>{usdCompact(valueOf(market))}</span>}
                      {rect.h > 62 && rect.w > 56 && <span>{pct(row.change24h)}</span>}
                    </>
                  )}
                </button>
              );
            })}
          </div>
        )}
        <Tooltip tip={tip} width={width} />
      </div>
      {colorBy === "class" ? <Legend items={classes.map((key) => ({ key, label: assetClassLabel(key), color: tileColor(key) }))} /> : <Legend items={[{ key: "down", label: "Fell 6% or more", color: changeColor(-1) }, { key: "flat", label: "No change", color: changeColor(0) }, { key: "up", label: "Rose 6% or more", color: changeColor(1) }]} />}
      {hidden.length > 0 && <p className="subtle foot-note">Not drawn, no {sizeBy === "volume" ? "volume in 24h" : "open interest"}: {hidden.map((market) => market.base).join(", ")}.</p>}
    </Card>
  );
}
