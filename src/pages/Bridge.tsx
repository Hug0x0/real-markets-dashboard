import { useState } from "react";
import { DAY_MS } from "../analytics";
import { STATE_LABEL, amountOf, bridgedBalance, dailyAmounts, dailyDelay, delays, duration, quantile, stateOf, transferDays, tvlOn, type Direction } from "../bridge";
import { Empty } from "../charts";
import { Card, Kpi } from "../components/Card";
import { TimeChart, seriesTable, type ChartSeries } from "../components/TimeChart";
import { TxLink } from "../components/TxLink";
import type { Monitor } from "../context";
import { count, dateTime, usd, usdCompact } from "../format";
import { RANGE_DAYS, groupDays, sum } from "../history";
import { rangeText, usdAxis } from "./shared";

const PAGE = 50;
const ROUTE: Record<Direction, string> = { in: "Ethereum → IOTA", out: "IOTA → Ethereum" };

export function Bridge({ monitor }: { monitor: Monitor }) {
  const { history, range } = monitor;
  const [direction, setDirection] = useState<Direction | "">("");
  const [minAmount, setMinAmount] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  if (!history?.bridge) return <Empty>Bridge transfers cannot be shown right now.</Empty>;
  const { transfers, collectedAtMs } = history.bridge;

  const inRange = transfers.filter((item) => item.sentAt >= collectedAtMs - RANGE_DAYS[range] * DAY_MS);
  const incoming = amountOf(inRange, "in");
  const outgoing = amountOf(inRange, "out");
  const arrived = inRange.filter((item) => item.direction === "in" && item.receivedAt !== null);
  const deposited = amountOf(arrived.filter((item) => item.deposited));
  const open = transfers.filter((item) => item.receivedAt === null);
  const stuck = open.filter((item) => stateOf(item) === "stuck").length;

  // One day would be a single bar: 24H keeps the seven-day charts and counts the last 24 hours.
  const days = transferDays(transfers, collectedAtMs, range === "24H" ? 7 : RANGE_DAYS[range]);
  const shortNote = range === "24H" ? "7 days shown" : null;
  const interval = days.length > 100 ? "weekly" : "daily";
  const grouped = (values: number[]) => groupDays(days, interval, (from, to) => sum(values.slice(from, to)));
  const into = grouped(dailyAmounts(transfers, days, "in"));
  const out = grouped(dailyAmounts(transfers, days, "out").map((value) => -value || 0));
  const flows: ChartSeries[] = [
    { key: "in", label: "To IOTA", color: "#5b57ff", values: into.values },
    { key: "out", label: "To Ethereum", color: "#c98500", values: out.values },
  ];
  const balance = bridgedBalance(transfers, days);
  const levels: ChartSeries[] = [
    { key: "bridged", label: "USDT0 on IOTA", color: "#1f9fb8", values: balance },
    { key: "tvl", label: "REAL TVL", color: "#5b57ff", values: tvlOn(history.flows, days) },
  ];
  const waits = (["in", "out"] as const).map((key) => {
    const sorted = delays(inRange, key);
    return { key, cells: [quantile(sorted, 0.5), quantile(sorted, 0.9), quantile(sorted, 1)].map(duration) };
  });
  const speed: ChartSeries[] = [
    { key: "in", label: "To IOTA", color: "#5b57ff", values: dailyDelay(transfers, days, "in") },
    { key: "out", label: "To Ethereum", color: "#c98500", values: dailyDelay(transfers, days, "out") },
  ];
  const minutes = (value: number) => `${Math.round(value)} min`;
  const shown = inRange.filter((item) => (!direction || item.direction === direction) && item.amount >= minAmount).reverse();

  return (
    <>
      <p className="subtle">REAL settles on the IOTA network and holds USDT0. This page follows the USDT0 that LayerZero moves between Ethereum and IOTA, up to {dateTime(collectedAtMs)}.</p>
      <div className="kpi-strip">
        <Kpi label="To IOTA" value={usd(incoming)} note={`${count(inRange.filter((item) => item.direction === "in").length)} transfers, ${rangeText(range)}`} />
        <Kpi label="To Ethereum" value={usd(outgoing)} note={`${count(inRange.filter((item) => item.direction === "out").length)} transfers, ${rangeText(range)}`} />
        <Kpi label="Net to IOTA" value={usd(incoming - outgoing)} note={rangeText(range)} />
        <Kpi label="Then deposited on REAL" info="Part of the USDT0 arriving on IOTA for which the same amount was deposited on REAL within 24 hours. Someone who deposits another amount, or in several parts, is not counted, so the real share can be higher." value={arrived.length ? `${Math.round((deposited / amountOf(arrived)) * 100)}%` : "—"} note={`${usd(deposited)}, ${rangeText(range)}`} />
        <Kpi label="Not delivered yet" info="Transfers of any date that had left one network and not reached the other at the last collection." value={count(open.length)} note={open.length ? `${usd(amountOf(open))} · ${count(stuck)} stuck` : "Every transfer has arrived"} />
      </div>
      <div className="grid">
        <Card className="span-8" title="Bridge transfers over time" info="USDT0 sent per UTC day. Transfers to IOTA are above zero, transfers to Ethereum below." value={usd(incoming + outgoing)} note={["Both ways", rangeText(range), shortNote].filter(Boolean).join(" · ")} table={seriesTable(into.starts, into.bucketMs, flows)}>
          <TimeChart kind="bars" height={270} starts={into.starts} bucketMs={into.bucketMs} series={flows} format={usd} axisFormat={usdAxis} partialLast label="USDT0 sent to IOTA and to Ethereum by day" empty="No transfer in this range." />
        </Card>
        <Card className="span-4" title="Delivery time" info="From the transaction on the first network to the one on the other. Half of the transfers are faster than the median, and nine in ten are faster than the second figure." table={seriesTable(days, DAY_MS, speed.map((item) => ({ ...item, label: `${item.label}, median minutes` })))}>
          <div className="listing-list">
            {waits.map((item) => (
              <div key={item.key} className="listing-item">
                <span style={{ flex: 1, textAlign: "left" }}>
                  {ROUTE[item.key]}
                  <small style={{ display: "block" }}>
                    90% within {item.cells[1]} · slowest {item.cells[2]}
                  </small>
                </span>
                <b>{item.cells[0]}</b>
              </div>
            ))}
          </div>
          <p className="subtle foot-note">Median, {rangeText(range)}. By day:</p>
          <TimeChart kind="line" height={130} starts={days} bucketMs={DAY_MS} series={speed} format={minutes} label="Median delivery time by day" />
        </Card>
        <Card className="span-12" title="USDT0 on IOTA and REAL TVL" info="USDT0 on IOTA: everything that arrived from Ethereum minus everything that left, added up since the first transfer. REAL TVL: deposits minus withdrawals. The difference is USDT0 on IOTA outside REAL's vault." value={usdCompact(balance.at(-1) ?? 0)} note={["on IOTA", shortNote].filter(Boolean).join(" · ")} table={seriesTable(days, DAY_MS, levels)}>
          <TimeChart kind="line" height={240} starts={days} bucketMs={DAY_MS} series={levels} format={usd} axisFormat={usdAxis} zero={false} label="USDT0 on IOTA and REAL TVL by day" />
        </Card>
      </div>
      <section className="panel" aria-label="Bridge transfers">
        <header className="panel-head">
          <h2>
            Transfers <span className="subtle">{count(shown.length)} of {count(inRange.length)}</span>
          </h2>
          <div className="controls">
            <select aria-label="Route filter" value={direction} onChange={(event) => (setDirection(event.target.value as Direction | ""), setLimit(PAGE))}>
              <option value="">Both ways</option>
              <option value="in">{ROUTE.in}</option>
              <option value="out">{ROUTE.out}</option>
            </select>
            <select aria-label="Minimum amount" value={minAmount} onChange={(event) => (setMinAmount(Number(event.target.value)), setLimit(PAGE))}>
              <option value={0}>Any amount</option>
              {[100, 1_000, 10_000, 100_000].map((value) => (
                <option key={value} value={value}>
                  {usd(value)} or more
                </option>
              ))}
            </select>
          </div>
        </header>
        {shown.length === 0 ? (
          <Empty>No transfer matches. Try a longer range or fewer filters.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="left">Sent</th>
                  <th className="left">Route</th>
                  <th>USDT0</th>
                  <th className="left">Status</th>
                  <th>Delivery time</th>
                  <th>Ethereum</th>
                  <th>IOTA</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, limit).map((item) => (
                  <tr key={`${item.direction}${item.nonce}`}>
                    <td className="left muted">{dateTime(item.sentAt)}</td>
                    <td className="left">{ROUTE[item.direction]}</td>
                    <td>{item.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td className="left">{STATE_LABEL[stateOf(item)]}</td>
                    <td>{duration(item.receivedAt === null ? null : item.receivedAt - item.sentAt)}</td>
                    <td>
                      <TxLink digest={item.ethereumTx} chain="ethereum" />
                    </td>
                    <td>
                      <TxLink digest={item.iotaTx} />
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
