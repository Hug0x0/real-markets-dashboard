/** Files written by the collector to `public/data/` and read by the app. They hold counts and sums only: never an account ID. */
export const HISTORY_VERSION = 2;

export type Manifest = {
  version: number;
  generatedAtMs: number;
  /** Trades are complete in [fromMs, toMs), except for the listed hours. */
  coverage: { fromMs: number; toMs: number; missingHours: number[] };
  trades: number;
  accounts: number;
  /** Trade IDs count up from 1 per market, so `lastId - trades` is the number of fills that are missing. */
  idCheck: Record<string, { lastId: number; trades: number }>;
  fundingFromMs: number | null;
  liquidations: number;
  flows: { deposits: number; withdrawals: number; currentTvl: number | null; maxTvl: number | null };
};

export type MarketDaily = {
  /** Index into `days` of the first element of every array below. */
  offset: number;
  volume: number[];
  buys: number[];
  trades: number[];
  /** Protocol revenue: fees paid minus rebates credited. */
  fees: number[];
  rebates: number[];
  accounts: number[];
  open: (number | null)[];
  high: (number | null)[];
  low: (number | null)[];
  close: (number | null)[];
};

export type DailyFile = {
  days: number[];
  accounts: { active: number[]; fresh: number[]; rolling7: number[] };
  weekly: { weeks: number[]; active: number[]; fresh: number[]; retained: number[] };
  markets: Record<string, MarketDaily>;
  /** Volume per 24h period since the market was created (day 0 first); the last period may be partial. */
  launch: Record<string, { createdAtMs: number; volume: number[] }>;
  /** Distinct accounts that ever traded each market. */
  marketAccounts: Record<string, number>;
};

export type HourlyFile = {
  marketId: string;
  fromMs: number;
  volume: number[];
  buys: number[];
  trades: number[];
  fees: number[];
  open: (number | null)[];
  high: (number | null)[];
  low: (number | null)[];
  close: (number | null)[];
  /** Settled funding: [settledAtMs, rate per settlement]. */
  funding: [number, number][];
};

export type LiquidationRecord = {
  id: number;
  marketId: string;
  at: number;
  direction: string | null;
  size: number;
  outcome: string;
  trigger: string;
  price: number | null;
  value: number | null;
  /** On-chain settlement of its closing trade; null for older events and for those without a trade. */
  tx: string | null;
};

/** Open interest in USD at the end of each hour, rebuilt from fills. */
export type OiFile = {
  fromMs: number;
  /** End of the rebuilt series. Earlier than the end of coverage only if an hour of trades is missing. */
  toMs: number;
  /** `offset` counts hours from `fromMs`; element i is the value at the end of hour `offset + i`. */
  markets: Record<string, { offset: number; values: number[] }>;
  /** Past values from the API next to the rebuilt ones, over all markets. */
  checks: { at: number; api: number; rebuilt: number }[];
};
export type FlowsFile = { days: number[]; deposits: number[]; withdrawals: number[]; tvl: number[] };
export type MarketRecord = { id: string; symbol: string; createdAtMs: number };

/** One USDT0 transfer between Ethereum and IOTA. Wallet addresses are left out. */
export type BridgeTransfer = {
  /** in: Ethereum to IOTA. out: IOTA to Ethereum. */
  direction: "in" | "out";
  /** Counts up from 1 in each direction, so a missing transfer shows. */
  nonce: number;
  amount: number;
  sentAt: number;
  /** Null until it has arrived. */
  receivedAt: number | null;
  /** LayerZero's own status name. */
  status: string;
  ethereumTx: string | null;
  iotaTx: string | null;
  /** The same amount was deposited on REAL within 24 hours of its arrival. */
  deposited: boolean;
};
export type BridgeFile = { collectedAtMs: number; transfers: BridgeTransfer[] };
