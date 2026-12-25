import { useEffect, useMemo, useState } from "react";
import { DAY_MS, HOUR_MS } from "../analytics";
import { Empty } from "../charts";
import { Card, Kpi } from "../components/Card";
import { MarketCell, rowLink } from "../components/Market";
import { TimeChart, seriesTable, type ChartSeries } from "../components/TimeChart";
import type { MarketInfo, Monitor } from "../context";
import { annualizedRate, averageRate, bucketRates, payer, positionCost, settlementMs } from "../funding";
import { countdown, dateTime, pct, shortDate, trendClass } from "../format";
import { RANGE_DAYS, dayStart, loadHourly } from "../history";
import type { HourlyFile } from "../history-types";
import { rangeText } from "./shared";

export function useHourly(marketId: string | undefined, demo: boolean): { file: HourlyFile | null; loading: boolean } {
  const [state, setState] = useState<{ id: string; file: HourlyFile | null } | null>(null);
  useEffect(() => {
    if (!marketId || demo) return;
    const controller = new AbortController();
    void loadHourly(marketId, controller.signal).then((file) => !controller.signal.aborted && setState({ id: marketId, file }));
    return () => controller.abort();
  }, [marketId, demo]);
  const ready = state?.id === marketId;
  return { file: ready ? state!.file : null, loading: Boolean(marketId) && !demo && !ready };
}

const rateAxis = (value: number) => `${+(value * 100).toFixed(5)}%`;

export function FundingCard({ monitor, market, className }: { monitor: Monitor; market: MarketInfo; className?: string }) {
  const { range, data } = monitor;
  const [annual, setAnnual] = useState(false);
  const { file, loading } = useHourly(market.id, data.source === "demo");
  const interval = settlementMs(market.market);
  const from = data.fetchedAt - RANGE_DAYS[range] * DAY_MS;
  const points = useMemo(() => (file?.funding ?? []).filter(([at]) => at >= from), [file, from]);
  const hourly = RANGE_DAYS[range] <= 7;
  const bucketMs = hourly ? HOUR_MS : DAY_MS;
  // Settlements land a second or so after the hour, so flooring puts each one in its own bucket.
  const first = points.length ? Math.floor(points[0][0] / bucketMs) * bucketMs : 0;
  const starts = points.length ? Array.from({ length: Math.floor((points.at(-1)![0] - first) / bucketMs) + 1 }, (_, index) => first + index * bucketMs) : [];
  const scale = annual && interval ? annualizedRate(1, interval)! : 1;
  const values = bucketRates(points, starts, bucketMs).map((value) => (value === null ? null : value * scale));
  const average = averageRate(points);
  const series: ChartSeries[] = [{ key: "rate", label: annual ? "Annualized rate" : "Funding rate", color: "var(--series)", values }];
  const fundingFrom = file?.funding[0]?.[0];
  return (
    <Card
      className={className}
      title={`${market.base} funding history`}
      info="Settled rates. Positive: longs pay shorts. Ranges over 7 days show the daily average. Gaps are hours without a settlement in the API."
      value={average === null ? undefined : pct(average * scale, annual ? 2 : 4)}
      note={average === null ? undefined : `average of ${points.length} settlements, ${rangeText(range)}`}
      controls={
        <button className="chip" aria-pressed={annual} disabled={!interval} title={interval ? undefined : "The API reports no settlement interval for this market"} onClick={() => setAnnual(!annual)}>
          Annualized
        </button>
      }
      table={seriesTable(starts, bucketMs, series)}
    >
      {loading ? <Empty>Loading funding history…</Empty> : <TimeChart kind="line" height={230} starts={starts} bucketMs={bucketMs} series={series} format={(value) => pct(value, annual ? 2 : 5)} axisFormat={annual ? (value) => `${+(value * 100).toFixed(1)}%` : rateAxis} label={`${market.base} funding rate over time`} empty={file ? "No settlement in this range." : "Needs collected history: run npm run collect."} />}
      {fundingFrom && (range === "All" || from < fundingFrom) && <p className="subtle foot-note">The API's funding history for this market starts {shortDate(fundingFrom)}.</p>}
    </Card>
  );
}

const HOLD = [
  { label: "1 hour", ms: HOUR_MS },
  { label: "8 hours", ms: 8 * HOUR_MS },
  { label: "1 day", ms: DAY_MS },
  { label: "7 days", ms: 7 * DAY_MS },
  { label: "30 days", ms: 30 * DAY_MS },
];
const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

export function Funding({ monitor, now }: { monitor: Monitor; now: number }) {
  const [selected, setSelected] = useState("");
  const [notional, setNotional] = useState(10_000);
  const [side, setSide] = useState<"long" | "short">("long");
  const [holdMs, setHoldMs] = useState(DAY_MS);
  const ranked = monitor.markets.filter((market) => market.row && market.row.fundingRate !== null).sort((a, b) => Math.abs(b.row!.fundingRate!) - Math.abs(a.row!.fundingRate!));
  const silent = monitor.markets.filter((market) => market.row && market.row.fundingRate === null);
  const market = monitor.markets.find((item) => item.id === selected) ?? ranked[0];
  if (!market) return <Empty>The API reports no funding rate right now.</Empty>;
  const rate = market.row?.fundingRate ?? 0;
  const interval = settlementMs(market.market);
  const cost = interval ? positionCost(notional, side, rate, interval, holdMs) : null;
  const positive = ranked.filter((item) => item.row!.fundingRate! > 0).length;
  const negative = ranked.filter((item) => item.row!.fundingRate! < 0).length;
  const next = ranked.map((item) => item.row!.fundingTimeMs).filter((at): at is number => at !== null && at > now);
  const top = ranked[0];

  return (
    <>
      <div className="kpi-strip four">
        <Kpi label="Next settlement" value={next.length ? countdown(Math.min(...next), now) : "—"} note={next.length ? dateTime(Math.min(...next)) : undefined} />
        <Kpi label="Strongest rate" info="Largest next rate, positive or negative." value={top ? pct(top.row!.fundingRate, 4) : "—"} note={top?.base} />
        <Kpi label="Longs pay" value={positive} note="markets with a positive rate" />
        <Kpi label="Shorts pay" value={negative} note="markets with a negative rate" />
      </div>
      <div className="grid">
        <FundingCard monitor={monitor} market={market} className="span-8" />
        <section className="panel span-4" aria-label="Position cost">
          <header className="panel-head">
            <h2>Position cost</h2>
          </header>
          <div className="form-row">
            <label className="field">
              Market
              <select value={market.id} onChange={(event) => setSelected(event.target.value)}>
                {[...ranked, ...silent].map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.base}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Position value, USD
              <input type="number" min={0} step={100} value={notional} onChange={(event) => setNotional(Math.max(0, Number(event.target.value) || 0))} />
            </label>
            <label className="field">
              Side
              <select value={side} onChange={(event) => setSide(event.target.value as typeof side)}>
                <option value="long">Long</option>
                <option value="short">Short</option>
              </select>
            </label>
            <label className="field">
              Held for
              <select value={holdMs} onChange={(event) => setHoldMs(Number(event.target.value))}>
                {HOLD.map((item) => (
                  <option key={item.ms} value={item.ms}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="result-grid">
            <div>
              <span>{cost === null ? "Cost" : cost > 0 ? "You pay" : cost < 0 ? "You receive" : "No payment"}</span>
              <b>{cost === null ? "—" : money(Math.abs(cost))}</b>
            </div>
            <div>
              <span>Settlements</span>
              <b>{interval ? Math.floor(holdMs / interval) : "—"}</b>
            </div>
          </div>
          <p className="subtle foot-note">{interval ? `Assumes today's next rate (${pct(rate, 4)}) holds and the position keeps its value. Settles every ${interval / HOUR_MS} h. Trading fees are not included.` : "The API reports no settlement interval for this market, so the cost cannot be estimated."}</p>
        </section>
      </div>
      <section className="panel" aria-label="Funding ranking">
        <header className="panel-head">
          <h2>Funding ranking</h2>
          <span className="subtle">By size of the next rate. Choose a row to chart it.</span>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="rank">#</th>
                <th className="asset">Market</th>
                <th>Next rate</th>
                <th>Annualized</th>
                <th>Interval</th>
                <th className="left">Who pays</th>
                <th>Next settlement</th>
              </tr>
            </thead>
            <tbody>
              {[...ranked, ...silent].map((item, index) => {
                const every = settlementMs(item.market);
                const value = item.row!.fundingRate;
                return (
                  <tr key={item.id} aria-selected={item.id === market.id} {...rowLink(() => (setSelected(item.id), window.scrollTo({ top: 0, behavior: "smooth" })))}>
                    <td className="rank">{index + 1}</td>
                    <td className="asset">
                      <MarketCell info={item} />
                    </td>
                    <td className={trendClass(value === null ? null : value * 1000)}>{pct(value, 4)}</td>
                    <td>{pct(annualizedRate(value, every), 2)}</td>
                    <td className="muted">{every ? `${every / HOUR_MS} h` : "—"}</td>
                    <td className="left">{value === null ? "—" : payer(value)}</td>
                    <td className="muted">{countdown(item.row!.fundingTimeMs, now)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
