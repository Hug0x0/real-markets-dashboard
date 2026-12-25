/** Files written by the collector to `public/data/` and read by the app. They hold counts and sums only: never an account ID. */
export const HISTORY_VERSION = 1;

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
};

export type OiFile = { snapshots: { at: number; markets: Record<string, number>; tvl: number | null }[] };
export type FlowsFile = { days: number[]; deposits: number[]; withdrawals: number[]; tvl: number[] };
export type MarketRecord = { id: string; symbol: string; createdAtMs: number };
