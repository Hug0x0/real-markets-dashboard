import { DAY_MS } from "../analytics";
import { assetClassLabel } from "../assetClass";
import { Kpi } from "../components/Card";
import type { Monitor } from "../context";
import { count, dateTime, usd } from "../format";
import { oiError } from "../history";
import { rangeText } from "./shared";

const METRICS: [name: string, definition: string, source: string][] = [
  ["Volume", "Sum of price × size over every fill, counted once per trade. Liquidation fills are included.", "/trades, collected; live fills after the last collection"],
  ["24h volume", "Sum of each market's 24h turnover.", "/markets/tickers turnover_24h"],
  ["Open interest", "Value of open positions, counted on one side. Now: the value the API reports. History: positions rebuilt fill by fill, at the last traded price.", "/markets/tickers open_interest_value; /trades, collected"],
  ["OI limit used", "Open interest divided by the market's limit, both in base units.", "/markets/tickers open_interest and /markets protections.open_interest_limit"],
  ["Net fees", "Minus the signed sum of buyer_fee_paid and seller_fee_paid. Despite the names, the API reports balance changes: takers appear as negative numbers and maker rebates as positive ones, which matches REAL's fee schedule (maker rates from 0 to −0.5 bps).", "/trades"],
  ["Active accounts", "Distinct buyer and seller account IDs in the period. An account is not a person.", "/trades"],
  ["New and returning", "New: the account's first fill since launch falls in the period. Returning: all other active accounts.", "/trades, collected"],
  ["Weekly retention", "Accounts active in a week and in the week before, divided by accounts active the week before. Weeks start on Monday, UTC. The running week is left out.", "/trades, collected"],
  ["TVL", "Running sum of deposits minus paid-out withdrawals.", "/deposits, /withdrawals; compared with /assets current_tvl"],
  ["Net deposits", "Deposits minus completed withdrawals per UTC day.", "/deposits, /withdrawals"],
  ["Bridge transfers", "USDT0 sent between Ethereum and IOTA, dated by departure. Empty test messages are left out.", "LayerZero Scan, collected"],
  ["USDT0 on IOTA", "Running sum of what arrived from Ethereum minus what left for it.", "LayerZero Scan, collected"],
  ["Then deposited on REAL", "Arrivals on IOTA followed within 24 hours by a deposit of exactly the same amount, each deposit counted once.", "LayerZero Scan and /deposits, collected"],
  ["Funding rate", "Rate per settlement. The ranking uses the next rate; the history uses settled rates.", "/markets/tickers perp_next_funding_rate; /funding-rates/historic"],
  ["Annualized funding", "Rate × settlements per year, without compounding, from the market's own settlement interval.", "/markets funding.settlement_frequency_ms"],
  ["Liquidated value", "Size × price summed over the closing trades of each liquidation. Empty when only orders were cancelled.", "/liquidations filled_value"],
  ["Spread", "(best ask − best bid) ÷ mid price.", "/markets/{id}/depth"],
  ["Slippage", "Average fill price from walking the visible book, against the best price on that side.", "/markets/{id}/depth"],
  ["Volume surge", "Volume of the last hour ÷ average hourly volume over the last 24 hours.", "/trades, live"],
  ["Trade flow and CVD", "Fills split by taker side; CVD is the running sum of buys minus sells.", "/trades side"],
  ["Long / short ratio", "Accounts with an open long ÷ accounts with an open short on the market.", "/positions/live direction, size"],
  ["Asset class", "extra.assetClass when the API gives one. Otherwise a small map: XAUT is a commodity, and the known coins are crypto. Anything else is Other.", "/markets extra.assetClass"],
  ["New listing", "Created less than 30 days ago.", "/markets created_at_ms"],
  ["Trading session", "The market's calendar, read in its own time zone. Of the active rules, the lowest priority number wins, as REAL documents.", "/markets trading_sessions"],
];

export function DataPage({ monitor }: { monitor: Monitor }) {
  const { history, data, timeline } = monitor;
  const manifest = history?.manifest;
  const checks = manifest ? Object.entries(manifest.idCheck) : [];
  const missingFills = checks.reduce((total, [, item]) => total + (item.lastId - item.trades), 0);
  const flowGap = manifest && manifest.flows.currentTvl !== null ? manifest.flows.deposits - manifest.flows.withdrawals - manifest.flows.currentTvl : null;
  const oi = history?.oi;
  const oiDifference = oi ? oiError(oi) : null;

  return (
    <>
      <div className="kpi-strip four">
        <Kpi label="Trades collected" value={manifest ? count(manifest.trades) : "—"} note={manifest ? `${Math.round((manifest.coverage.toMs - manifest.coverage.fromMs) / DAY_MS)} days` : "History unavailable"} />
        <Kpi label="Coverage" value={manifest ? dateTime(manifest.coverage.toMs) : "—"} note={manifest ? `from ${dateTime(manifest.coverage.fromMs)}` : undefined} />
        <Kpi label="Last collection" value={manifest ? dateTime(manifest.generatedAtMs) : "—"} note={!manifest ? "History unavailable" : timeline?.gapFromMs ? "Live window starts later" : "Live data takes over from here"} />
        <Kpi label="Live window" value={dateTime(data.fetchedAt)} note={`from ${dateTime(data.coverage.fromMs)}`} />
      </div>
      <section className="panel defs" aria-label="Coverage checks">
        <header className="panel-head">
          <h2>Coverage checks</h2>
        </header>
        {manifest ? (
          <ul className="gap-list">
            <li>
              {manifest.coverage.missingHours.length === 0 ? "No hour is missing" : `${manifest.coverage.missingHours.length} hours are missing`} between {dateTime(manifest.coverage.fromMs)} and {dateTime(manifest.coverage.toMs)}.
            </li>
            <li>
              Trade IDs count up from 1 on each market. {missingFills === 0 ? `Every ID up to the last one is stored, on all ${checks.length} markets.` : `${count(missingFills)} IDs are missing out of ${count(manifest.trades + missingFills)}.`}
            </li>
            <li>{flowGap === null ? "The API reported no vault balance to compare with deposits." : `Deposits minus withdrawals differ from the vault balance reported by the API by ${usd(Math.abs(flowGap))}.`}</li>
            {oiDifference !== null && <li>Open interest rebuilt from trades stays within {(oiDifference * 100).toFixed(2)}% of the value the API reported, at {oi!.checks.length} moments compared.</li>}
            <li>{timeline?.gapFromMs ? `The live window does not reach back to the last collection (${dateTime(timeline.gapFromMs)}). The next collection closes the gap.` : "The live window joins the collected history without a gap."}</li>
          </ul>
        ) : (
          <p className="subtle">Trade history is unavailable right now. Only the last 24 hours are shown.</p>
        )}
      </section>
      <section className="panel defs" aria-label="Known gaps">
        <header className="panel-head">
          <h2>Known gaps</h2>
        </header>
        <ul className="gap-list">
          <li>Open interest has no history in the API. Ours is rebuilt from trades, so it stops at the last collection; only the current value comes from the API.</li>
          <li>Bridge transfers stop at the last collection. They cover USDT0 between Ethereum and IOTA only, and wallet addresses are not kept.</li>
          <li>The API gives no settlement transaction for the oldest trades, so older liquidations have no RealScan link.</li>
          <li>Settled funding rates start {manifest?.fundingFromMs ? dateTime(manifest.fundingFromMs) : "later than launch"} in the API, also for markets that are older.</li>
          <li>REAL publishes no list of upcoming markets that we know of, so none is shown.</li>
          <li>The API has no candles. Prices come from fills, so an hour or a day without a trade has no price.</li>
          <li>Account counts for the current day stop at the last collection, except the 24h figure, which is live.</li>
          <li>On a holiday, a session calendar can mark a time as both open and off. The API does not say which one applies in practice, so the calendar hatches those hours.</li>
        </ul>
      </section>
      <section className="panel defs" aria-label="Metric definitions">
        <header className="panel-head">
          <h2>Metric definitions</h2>
          <span className="subtle">Endpoints are under {monitor.api.baseUrl}/api/v1</span>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Metric</th>
                <th>Definition</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {METRICS.map(([name, definition, source]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>{definition}</td>
                  <td>
                    <code>{source}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel" aria-label="Markets covered">
        <header className="panel-head">
          <h2>Markets covered</h2>
          <span className="subtle">Read from the API at each load, never from a fixed list</span>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="left">Market</th>
                <th className="left">Class</th>
                <th className="left">Class source</th>
                <th>Created</th>
                <th>Trades stored</th>
                <th>IDs missing</th>
              </tr>
            </thead>
            <tbody>
              {monitor.markets.map((market) => {
                const check = manifest?.idCheck[market.id];
                return (
                  <tr key={market.id}>
                    <td className="left">{market.symbol}</td>
                    <td className="left">{assetClassLabel(market.assetClass)}</td>
                    <td className="left muted">{market.market?.extra?.assetClass ? "API" : market.assetClass === "other" ? "None" : "Map"}</td>
                    <td className="muted">{market.createdAtMs ? dateTime(market.createdAtMs) : "—"}</td>
                    <td>{check ? count(check.trades) : "Not collected yet"}</td>
                    <td>{check ? count(check.lastId - check.trades) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <p className="subtle">Dates are in your time zone; daily and weekly charts use UTC days. The selected range ({rangeText(monitor.range)}) does not change this page.</p>
    </>
  );
}
