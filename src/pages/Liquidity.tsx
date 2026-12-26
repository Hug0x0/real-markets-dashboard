import { useCallback, useEffect, useState } from "react";
import { num } from "../analytics";
import { Empty, Tooltip, niceTicks, useWidth } from "../charts";
import { Card, Kpi } from "../components/Card";
import { MarketCell, rowLink } from "../components/Market";
import type { MarketInfo, Monitor } from "../context";
import { clock, price, usd, usdCompact } from "../format";
import { cumulativeDepth, depthWithin, estimateFill, sideLevels, spread, type Side } from "../slippage";
import type { MarketDepth } from "../types";
import { usdAxis } from "./shared";

const REFRESH_MS = 15_000;
const SIZES = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000];
const bps = (value: number | null | undefined) => (value == null ? "—" : `${(Math.abs(value) < 0.005 ? 0 : value).toFixed(value < 10 ? 2 : 1)} bps`);
const BID = "#1f9fb8";
const ASK = "#c98500";

export function useDepth({ api, data }: Pick<Monitor, "api" | "data">, marketId: string | undefined) {
  const [state, setState] = useState<{ id: string; depth: MarketDepth | null; error: string | null } | null>(null);
  const live = data.source === "live";
  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!marketId || !live) return;
      try {
        const depth = await api.depth(marketId, signal);
        if (!signal?.aborted) setState({ id: marketId, depth, error: null });
      } catch (error) {
        // Keep the last book on screen and say that it is old.
        if (!signal?.aborted) setState((previous) => ({ id: marketId, depth: previous?.id === marketId ? previous.depth : null, error: String(error instanceof Error ? error.message : error) }));
      }
    },
    [api, marketId, live],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const timer = window.setInterval(() => !document.hidden && void load(controller.signal), REFRESH_MS);
    return () => (controller.abort(), window.clearInterval(timer));
  }, [load]);
  const current = state?.id === marketId ? state : null;
  return { depth: current?.depth ?? null, error: live ? (current?.error ?? null) : "The order book needs the live API", loading: live && !current, reload: load };
}

export function DepthCard({ monitor, market, className }: { monitor: Monitor; market: MarketInfo; className?: string }) {
  const { depth, error, loading } = useDepth(monitor, market.id);
  return <DepthChartCard market={market} depth={depth} error={error} loading={loading} className={className} />;
}

function DepthChartCard({ market, depth, error, loading, className }: { market: MarketInfo; depth: MarketDepth | null; error: string | null; loading: boolean; className?: string }) {
  const quote = depth && spread(depth);
  const rows = depth ? [...cumulativeDepth(depth.buys).reverse().map((level) => ["Bid", level.price, level.total]), ...cumulativeDepth(depth.sells).map((level) => ["Ask", level.price, level.total])] : [];
  return (
    <Card className={className} title={`${market.base} order book depth`} info="Resting orders the API returns, added up from the best price outwards, in USD." value={quote ? bps(quote.bps) : undefined} note={quote ? `spread · mid ${price(quote.mid)} · ${clock(depth!.updated_at_ms)}` : undefined} table={depth ? { columns: ["Side", "Price", "Cumulative USD"], rows: rows as (string | number)[][] } : undefined}>
      {depth && (depth.buys.length > 0 || depth.sells.length > 0) ? <DepthChart depth={depth} /> : <Empty>{loading ? "Loading order book…" : (error ?? "The order book is empty.")}</Empty>}
      {depth && error && <p className="subtle foot-note">The last refresh failed: this book is from {clock(depth.updated_at_ms)}.</p>}
    </Card>
  );
}

function DepthChart({ depth }: { depth: MarketDepth }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ x: number; price: number } | null>(null);
  const bids = cumulativeDepth(depth.buys);
  const asks = cumulativeDepth(depth.sells);
  const mid = spread(depth)?.mid ?? bids[0]?.price ?? asks[0]?.price ?? 0;
  // Same distance on both sides, capped at 2% so one far order does not flatten the picture.
  const reach = Math.min(mid * 0.02, Math.max(mid - (bids.at(-1)?.price ?? mid), (asks.at(-1)?.price ?? mid) - mid)) || mid * 0.01;
  const near = (levels: { price: number; total: number }[]) => levels.filter((level) => Math.abs(level.price - mid) <= reach);
  const [shownBids, shownAsks] = [near(bids), near(asks)];
  const ticks = niceTicks(0, Math.max(1, shownBids.at(-1)?.total ?? 0, shownAsks.at(-1)?.total ?? 0), 4);
  const high = ticks.at(-1)!;
  const height = 260;
  const pad = { top: 8, right: 14, bottom: 24, left: 58 };
  const plotW = Math.max(40, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const x = (value: number) => pad.left + ((value - (mid - reach)) / (2 * reach)) * plotW;
  const y = (value: number) => pad.top + (1 - value / high) * plotH;
  const steps = (levels: { price: number; total: number }[], edge: number) => {
    let line = levels.length ? `M${x(levels[0].price)},${y(0)}` : "";
    for (const level of levels) line += `H${x(level.price)}V${y(level.total)}`;
    return line && `${line}H${edge}`;
  };
  const at = (value: number) => (value < mid ? shownBids.filter((level) => level.price >= value).at(-1) : shownAsks.filter((level) => level.price <= value).at(-1))?.total ?? 0;
  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label="Cumulative order book depth around the mid price">
        {ticks.map((tick) => (
          <g key={tick}>
            <line className={tick === 0 ? "baseline" : "grid"} x1={pad.left} x2={pad.left + plotW} y1={y(tick)} y2={y(tick)} />
            <text className="axis" x={pad.left - 8} y={y(tick) + 4} textAnchor="end">
              {usdAxis(tick)}
            </text>
          </g>
        ))}
        {([[shownBids, pad.left, BID], [shownAsks, pad.left + plotW, ASK]] as const).map(([levels, edge, color]) => levels.length > 0 && (
          <g key={color}>
            <path d={`${steps(levels, edge)}V${y(0)}Z`} fill={color} opacity={0.16} />
            <path d={steps(levels, edge)} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
          </g>
        ))}
        <line className="marker" x1={x(mid)} x2={x(mid)} y1={pad.top} y2={pad.top + plotH} />
        {[-1, -0.5, 0, 0.5, 1].filter((step) => width > 480 || Math.abs(step) !== 0.5).map((step) => (
          <text key={step} className="axis" x={x(mid + step * reach)} y={height - 6} textAnchor={step === -1 ? "start" : step === 1 ? "end" : "middle"}>
            {price(Number((mid + step * reach).toPrecision(6)))}
          </text>
        ))}
        {hover && <line className="crosshair" x1={hover.x} x2={hover.x} y1={pad.top} y2={pad.top + plotH} />}
        <rect
          x={pad.left}
          y={pad.top}
          width={plotW}
          height={plotH}
          fill="transparent"
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const part = (event.clientX - box.left) / box.width;
            setHover({ x: pad.left + part * plotW, price: mid - reach + part * 2 * reach });
          }}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      <ul className="legend">
        <li>
          <i style={{ background: BID }} aria-hidden /> Bids
        </li>
        <li>
          <i style={{ background: ASK }} aria-hidden /> Asks
        </li>
      </ul>
      <Tooltip width={width} tip={hover && { x: hover.x, y: 8, content: <><b>{price(hover.price)}</b><div className="tip-row"><i style={{ background: hover.price < mid ? BID : ASK }} />{hover.price < mid ? "Bids" : "Asks"} to here<span>{usdCompact(at(hover.price))}</span></div><div className="tip-row">From mid<span>{(((hover.price - mid) / mid) * 100).toFixed(2)}%</span></div></> }} />
    </div>
  );
}

/** Reads every book once, a few at a time, to compare markets. */
function useAllBooks({ api, data, rows }: Monitor) {
  const [books, setBooks] = useState<Map<string, MarketDepth | null>>(new Map());
  const ids = rows.map((row) => row.id).join();
  useEffect(() => {
    if (data.source !== "live" || !ids) return;
    const controller = new AbortController();
    const queue = ids.split(",");
    const worker = async () => {
      for (let id = queue.shift(); id && !controller.signal.aborted; id = queue.shift()) {
        const depth = await api.depth(id, controller.signal).catch(() => null);
        if (!controller.signal.aborted) setBooks((previous) => new Map(previous).set(id!, depth));
      }
    };
    void Promise.all([worker(), worker(), worker()]);
    return () => controller.abort();
  }, [api, ids, data.source, data.fetchedAt]);
  return books;
}

export function Liquidity({ monitor }: { monitor: Monitor }) {
  const [selected, setSelected] = useState("");
  const [size, setSize] = useState(10_000);
  const [side, setSide] = useState<Side>("buy");
  const ranked = monitor.markets.filter((market) => market.row).sort((a, b) => b.row!.turnover24h - a.row!.turnover24h);
  const market = ranked.find((item) => item.id === selected) ?? ranked[0];
  const { depth, error, loading } = useDepth(monitor, market?.id);
  const books = useAllBooks(monitor);
  if (!market) return <Empty>No market returned by the API.</Empty>;
  const quote = depth && spread(depth);
  const near = depth && depthWithin(depth, 50);
  const fill = depth && estimateFill(sideLevels(depth, side), size, side);
  const largest = depth ? Math.max(1e-9, ...[...depth.buys.slice(0, 20), ...depth.sells.slice(0, 20)].map((level) => num(level.volume))) : 1;

  return (
    <>
      <div className="controls">
        <select aria-label="Market" value={market.id} onChange={(event) => setSelected(event.target.value)}>
          {ranked.map((item) => (
            <option key={item.id} value={item.id}>
              {item.base} · {item.symbol}
            </option>
          ))}
        </select>
        <span className="subtle">Refreshes every 15 seconds</span>
      </div>
      <div className="kpi-strip four">
        <Kpi label="Spread" info="Best ask minus best bid, divided by the mid price." value={bps(quote?.bps)} note={quote ? `${price(quote.bid)} / ${price(quote.ask)}` : undefined} />
        <Kpi label="Bids within 0.5%" value={near ? usdCompact(near.bids) : "—"} note="Resting buy orders" />
        <Kpi label="Asks within 0.5%" value={near ? usdCompact(near.asks) : "—"} note="Resting sell orders" />
        <Kpi label={`Slippage, ${usdCompact(size)} ${side}`} info="Average fill price against the best price on that side." value={fill?.complete ? bps(fill.slippageBps) : "—"} note={fill && !fill.complete && size > 0 ? `Book only holds ${usdCompact(fill.filled)}` : fill?.averagePrice ? `Average ${price(fill.averagePrice)}` : undefined} />
      </div>
      <div className="grid">
        <DepthChartCard market={market} depth={depth} error={error} loading={loading} className="span-7" />
        <section className="panel span-5" aria-label="Slippage by order size">
          <header className="panel-head">
            <h2>Slippage by order size</h2>
          </header>
          <div className="form-row">
            <label className="field">
              Order value, USD
              <input type="number" min={0} step={500} value={size} onChange={(event) => setSize(Math.max(0, Number(event.target.value) || 0))} />
            </label>
            <label className="field">
              Side
              <select value={side} onChange={(event) => setSide(event.target.value as Side)}>
                <option value="buy">Buy</option>
                <option value="sell">Sell</option>
              </select>
            </label>
          </div>
          {depth ? (
            <div className="table-wrap" style={{ marginTop: 10 }}>
              <table>
                <thead>
                  <tr>
                    <th className="left">Order</th>
                    <th>Buy</th>
                    <th>Sell</th>
                  </tr>
                </thead>
                <tbody>
                  {[...new Set([...SIZES, size])].filter((value) => value > 0).sort((a, b) => a - b).map((value) => (
                    <tr key={value}>
                      <td className="left">{value === size ? <b>{usd(value)}</b> : usd(value)}</td>
                      {(["buy", "sell"] as const).map((key) => {
                        const estimate = estimateFill(sideLevels(depth, key), value, key);
                        return <td key={key}>{estimate.complete ? bps(estimate.slippageBps) : <span className="muted">fills {usdCompact(estimate.filled)}</span>}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>{loading ? "Loading order book…" : (error ?? "No order book.")}</Empty>
          )}
          <p className="subtle foot-note">Uses the visible book only. Fees, delay and hidden orders are not included.</p>
        </section>
        <section className="panel span-5" aria-label="Order book">
          <header className="panel-head">
            <h2>Order book, best 20</h2>
          </header>
          {depth ? (
            <div className="book">
              {([["Bids", depth.buys, BID], ["Asks", depth.sells, ASK]] as const).map(([label, levels, color]) => (
                <div key={label}>
                  <h3>{label}</h3>
                  {levels.slice(0, 20).map((level) => (
                    <div key={level.price_level} className="level">
                      <i style={{ width: `${(num(level.volume) / largest) * 100}%`, background: color, opacity: 0.22 }} />
                      <span>{price(num(level.price_level))}</span>
                      <span className="muted">{num(level.volume).toLocaleString("en-US", { maximumFractionDigits: 4 })}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <Empty>{loading ? "Loading order book…" : (error ?? "No order book.")}</Empty>
          )}
        </section>
        <section className="panel span-7" aria-label="All markets">
          <header className="panel-head">
            <h2>All markets</h2>
            <span className="subtle">Choose a row to see its book</span>
          </header>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="asset">Market</th>
                  <th>Spread</th>
                  <th>Bids 0.5%</th>
                  <th>Asks 0.5%</th>
                  <th>$10K buy</th>
                  <th>$10K sell</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((item) => {
                  const book = books.get(item.id);
                  const within = book && depthWithin(book, 50);
                  const cost = (key: Side) => {
                    const estimate = book && estimateFill(sideLevels(book, key), 10_000, key);
                    return !estimate ? "—" : estimate.complete ? bps(estimate.slippageBps) : "too thin";
                  };
                  return (
                    <tr key={item.id} {...rowLink(() => (setSelected(item.id), window.scrollTo({ top: 0, behavior: "smooth" })))}>
                      <td className="asset">
                        <MarketCell info={item} />
                      </td>
                      <td>{book === undefined && monitor.data.source === "live" ? <span className="subtle">Loading…</span> : book === null ? <span className="subtle">Unavailable</span> : bps(book && spread(book)?.bps)}</td>
                      <td>{within ? usdCompact(within.bids) : "—"}</td>
                      <td>{within ? usdCompact(within.asks) : "—"}</td>
                      <td>{cost("buy")}</td>
                      <td>{cost("sell")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
