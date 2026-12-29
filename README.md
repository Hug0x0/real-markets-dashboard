<div align="center">

# REAL Monitor

**Every REAL perpetual market in one place: volume, open interest, fees, funding, liquidations, liquidity, accounts, bridge transfers and new listings, with full history since launch.**

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Built_with-Vite-646CFF?logo=vite&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-0900ff.svg)](LICENSE)

<img src="docs/screenshots/overview.png" alt="Overview page: totals, trading volume by asset class, open interest, TVL, fees, accounts and market map" width="100%">

</div>

Community project, **not affiliated with Real Markets**. It is read-only: no wallet, no orders, no keys.

## Quick start

You need **Node.js 24** and npm.

```bash
npm ci
npm run collect    # refresh the history (see below)
npm run dev        # http://localhost:5173
```

The browser reads the last 24 hours live from REAL's public indexer. Longer ranges come from files that `npm run collect` writes on your computer. Without them, the app still shows live data and says what is missing.

## Pages

| Page | What it shows |
| --- | --- |
| **Overview** | Totals since launch, volume by asset class, open interest, TVL, net fees, accounts, volume share, new listings, market flow, net deposits and a market map. |
| **Markets** | Every market, sortable by volume surge, change, volume, open interest, OI limit used, funding, leverage or listing date. |
| **Market detail** | Price and volume history, trading sessions, trade flow, CVD, funding, order book depth, liquidations, open interest, and the latest trades with their on-chain settlement. |
| **New listings** | Markets by creation date, a New badge for 30 days, and launch curves that all start on day 0. |
| **Liquidity** | Order book depth, spread, and slippage by order size and side, for one market or all of them. |
| **Funding** | Ranking, settled history, annualized rates and a position cost calculator. |
| **Liquidations** | Totals over time and by market, and a searchable list of events linked to RealScan. |
| **Accounts** | Daily and weekly active accounts, new and returning, weekly retention. |
| **Bridge** | USDT0 moved between Ethereum and IOTA: amounts, delivery times, the share then deposited on REAL, and every transfer with a link to both networks. |
| **Data** | Definition and source of every number, coverage checks and known gaps. |

<img src="docs/screenshots/analytics.png" alt="Market detail page for NVDA, with its trading sessions" width="100%">
<img src="docs/screenshots/listings.png" alt="New listings page with launch curves aligned on day 0" width="100%">

- Ranges are 24H, 7D, 30D, 90D and All. When a range is longer than the history, the page says so.
- The page, market and range are in the URL, for example `?view=analytics&market=ETH&range=7D`. Links from the first version still work.
- `⌘K` or `Ctrl+K` searches markets and pages.
- Each chart can be read as a table, or saved as CSV or PNG, from its `⋯` menu.

Markets are never hardcoded. A market appears on every page as soon as the API returns it, with a lettered badge if it has no logo.

## The collector

REAL's indexer has fills but no candles, no daily statistics and no open interest history. `npm run collect` builds them:

1. It downloads trades in one-hour slices and stores each slice in `.cache/collector/` (not in git). A stored slice is never downloaded again, so you can stop and restart at any time.
2. It downloads settled funding rates, liquidations, deposits and withdrawals, reads the USDT0 transfers between Ethereum and IOTA from LayerZero, finds the on-chain transaction of each liquidation, and saves the open interest the API reports at that moment.
3. It rebuilds open interest since launch by replaying every trade, and compares the result with the values saved in step 2.
4. It writes compact totals to `public/data/`. These files hold totals, liquidations and bridge transfers, never an account ID or a wallet address.

The first run covers every trade since 28 September 2026: about 6,000 requests and 3.5 GB. That took 10 to 15 minutes at the speed we first measured, and hours on a poor connection. Later runs only fetch what is new.

```bash
npm run collect                       # fetch what is missing, then rebuild public/data
npm run collect -- --concurrency 24   # more connections, for a poor network
npm run collect -- --aggregate-only   # rebuild public/data from the local cache
```

It never starts more than 10 requests per second, whatever the number of connections.

Run it at least once a day: the app joins the history to its live 24-hour window, and shows a notice when there is a gap between the two.

To download trades again from scratch, move `.cache/collector/trades` to the trash first.

## Checks

```bash
npm run verify
```

It runs four checks and prints PASS or FAIL for each:

| Check | What it proves |
| --- | --- |
| `npm test` | Aggregation, fee signs, funding intervals, trading sessions, new listings and unknown markets behave as defined. |
| `npm run build` | The app and the collector type-check, and the production build works. |
| `npm run check:data` | No day, hour or trade ID is missing since launch, every live market is present, no account ID is published, every bridge transfer matches LayerZero, the rebuilt open interest stays within 2% of the API, and random market-days fetched again from the API match. |
| `npm run check:ui` | All ten pages work in Google Chrome at 1440 and 390 px with real data, including ranges, search, old links and a market the code has never seen. |

`check:data` and `check:ui` need the network, and `check:ui` needs Google Chrome.

## Good to know about the numbers

- **Fees.** The API's `buyer_fee_paid` and `seller_fee_paid` are balance changes: negative when the account paid, positive when a maker got a rebate. Net fees are therefore minus their signed sum.
- **Trade IDs** count up separately on each market. A trade is identified by its market and its ID together.
- **Open interest** counts one side. The API only gives the current value; the history is rebuilt from trades, at the last traded price.
- **RealScan links** open the on-chain settlement of a trade or liquidation. The API gives no transaction for the oldest ones.
- **Bridge transfers** cover USDT0 between Ethereum and IOTA. "Then deposited on REAL" matches amounts, so it is a low estimate.
- **Funding** history in the API starts on 9 November 2026, also for older markets.
- **Accounts** are not people, and market makers are included.

The Data page lists every definition with its endpoint. Every number comes from REAL's API, except the bridge transfers, which come from [LayerZero Scan](https://layerzeroscan.com). If REAL's API cannot be reached, the app shows loaders and keeps trying, never invented data.

## Configuration

| Variable | Used by | Purpose |
| --- | --- | --- |
| `VITE_REAL_API_URL` | App | Another indexer, for example `https://indexer.api.testnet.real.xyz` |
| `REAL_API_URL` | Collector and data check | The same, for the collector |
| `LAYERZERO_API_URL` | Collector and data check | Another LayerZero Scan API |
| `REAL_CACHE_DIR`, `REAL_DATA_DIR` | Collector and data check | Other folders for the cache and the published files |

`npm run build` writes a static site to `dist/`, including the collected files.

## License

[MIT](LICENSE). Token logos are loaded from CoinGecko and belong to their owners. The REAL Monitor icon is our own; the REAL logo is not used.
