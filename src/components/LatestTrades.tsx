import { useState } from "react";
import { notional, num } from "../analytics";
import { Empty } from "../charts";
import type { MarketInfo, Monitor } from "../context";
import { count, dateTime, price, usd } from "../format";
import { TxLink } from "./TxLink";

const PAGE = 15;

/** Fills of the last 24 hours, newest first, each with its on-chain settlement. */
export function LatestTrades({ monitor, market }: { monitor: Monitor; market: MarketInfo }) {
  const [limit, setLimit] = useState(PAGE);
  const trades = monitor.data.trades.filter((trade) => trade.market_id === market.id).reverse();
  return (
    <section className="panel" aria-label="Latest trades">
      <header className="panel-head">
        <h2>
          Latest trades <span className="subtle">{count(trades.length)} in 24h</span>
        </h2>
        <span className="subtle">Each links to its settlement on RealScan</span>
      </header>
      {trades.length === 0 ? (
        <Empty>No trade in the last 24 hours.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="left">Time</th>
                <th className="left">Taker</th>
                <th>Price</th>
                <th>Size</th>
                <th>Value</th>
                <th>Transaction</th>
              </tr>
            </thead>
            <tbody>
              {trades.slice(0, limit).map((trade) => (
                <tr key={trade.id}>
                  <td className="left muted">{dateTime(trade.created_at_ms)}</td>
                  <td className="left">{/buy/i.test(trade.side) ? "Buy" : "Sell"}</td>
                  <td>{price(num(trade.price))}</td>
                  <td>{num(trade.volume).toLocaleString("en-US", { maximumFractionDigits: 6 })}</td>
                  <td>{usd(notional(trade))}</td>
                  <td>
                    <TxLink digest={trade.settlement_tx_hash} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {trades.length > limit && (
        <p className="foot-note">
          <button className="chip" onClick={() => setLimit(limit + PAGE)}>
            Show {Math.min(PAGE, trades.length - limit)} more
          </button>
        </p>
      )}
    </section>
  );
}
