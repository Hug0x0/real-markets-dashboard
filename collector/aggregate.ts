/** Pure aggregation of trade slices. Nothing here touches the disk or the network. */
import type { DailyFile, FlowsFile, HourlyFile, LiquidationRecord, MarketDaily } from "../src/history-types.ts";
import type { RawDeposit, RawLiquidation, RawWithdrawal } from "./fetch.ts";
import { DAY_MS, HOUR_MS, type TradeSlice } from "./trades.ts";

const WEEK_MS = 7 * DAY_MS;
/** Weeks start on Monday 00:00 UTC; 1970-01-05 was a Monday. */
const MONDAY_MS = 4 * DAY_MS;
export const dayStart = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;
export const weekStart = (ms: number) => Math.floor((ms - MONDAY_MS) / WEEK_MS) * WEEK_MS + MONDAY_MS;

/**
 * The indexer reports `*_fee_paid` as the change in the account's balance: takers show a negative number (they paid),
 * and makers with a rebate show a positive one (REAL's fee schedule lists maker rates from 0 to -0.5 bps).
 * Protocol revenue is therefore minus the signed sum of both sides.
 */
export const netFee = (buyerFee: number, sellerFee: number) => -(buyerFee + sellerFee) || 0;
export const rebate = (buyerFee: number, sellerFee: number) => Math.max(0, buyerFee) + Math.max(0, sellerFee);

type Bar = { volume: number; buys: number; trades: number; fees: number; rebates: number; open: number | null; high: number | null; low: number | null; close: number | null };
const emptyBar = (): Bar => ({ volume: 0, buys: 0, trades: 0, fees: 0, rebates: 0, open: null, high: null, low: null, close: null });
function addTrade(bar: Bar, price: number, value: number, buy: boolean, fee: number, credited: number) {
  bar.volume += value;
  if (buy) bar.buys += value;
  bar.trades += 1;
  bar.fees += fee;
  bar.rebates += credited;
  bar.open ??= price;
  bar.high = bar.high === null ? price : Math.max(bar.high, price);
  bar.low = bar.low === null ? price : Math.min(bar.low, price);
  bar.close = price;
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));
const roundPrice = (value: number | null) => (value === null ? null : Number(value.toPrecision(8)));

export type Aggregates = { daily: DailyFile; hourly: HourlyFile[]; trades: number; accounts: number; idCheck: Record<string, { lastId: number; trades: number }> };

export class Aggregator {
  private readonly fromMs: number;
  private readonly created: Map<string, number>;
  private readonly accountIds = new Map<string, number>();
  private readonly hours = new Map<string, Map<number, Bar>>();
  private readonly days = new Map<string, Map<number, Bar & { accounts: Set<number> }>>();
  private readonly dayAccounts = new Map<number, Set<number>>();
  private readonly weekAccounts = new Map<number, Set<number>>();
  private readonly firstSeen = new Map<number, number>();
  private readonly marketAccounts = new Map<string, Set<number>>();
  private readonly launch = new Map<string, number[]>();
  private readonly ids: Record<string, { lastId: number; trades: number }> = {};
  private trades = 0;
  private lastAt = 0;

  /** `created` maps market IDs to their creation time; a market missing from it starts at its first trade. */
  constructor(fromMs: number, created: Map<string, number>) {
    this.fromMs = dayStart(fromMs);
    this.created = new Map(created);
  }

  /** Slices must be added oldest first. */
  add(slice: TradeSlice) {
    if (slice.from < this.lastAt) throw new Error("Slices must be added in time order without overlap");
    this.lastAt = slice.to;
    const accounts = slice.accounts.map((account) => {
      let index = this.accountIds.get(account);
      if (index === undefined) this.accountIds.set(account, (index = this.accountIds.size));
      return index;
    });
    for (const [id, market, buy, , buyer, seller, price, size, buyerFee, sellerFee, at] of slice.rows) {
      const marketId = slice.markets[market];
      const value = price * size;
      const fee = netFee(buyerFee, sellerFee);
      const credited = rebate(buyerFee, sellerFee);
      const day = dayStart(at);
      const pair = [accounts[buyer], accounts[seller]];

      addTrade(nested(this.hours, marketId, Math.floor(at / HOUR_MS) * HOUR_MS, emptyBar), price, value, buy === 1, fee, credited);
      const dayBar = nested(this.days, marketId, day, () => ({ ...emptyBar(), accounts: new Set<number>() }));
      addTrade(dayBar, price, value, buy === 1, fee, credited);

      for (const account of pair) {
        dayBar.accounts.add(account);
        ensure(this.dayAccounts, day, () => new Set<number>()).add(account);
        ensure(this.weekAccounts, weekStart(at), () => new Set<number>()).add(account);
        ensure(this.marketAccounts, marketId, () => new Set<number>()).add(account);
        if (!this.firstSeen.has(account)) this.firstSeen.set(account, at);
      }

      const start = ensure(this.created, marketId, () => at);
      const launch = ensure(this.launch, marketId, () => []);
      const period = Math.max(0, Math.floor((at - start) / DAY_MS));
      while (launch.length <= period) launch.push(0);
      launch[period] += value;

      const check = (this.ids[marketId] ??= { lastId: 0, trades: 0 });
      check.lastId = Math.max(check.lastId, id);
      check.trades += 1;
      this.trades += 1;
    }
  }

  /** `toMs` is the end of coverage; days and hours without trades up to that point are written as zeros. */
  finish(toMs: number, marketIds: string[], funding: Map<string, [number, number][]> = new Map()): Aggregates {
    const days = range(this.fromMs, toMs, DAY_MS);
    const known = [...new Set([...marketIds, ...this.days.keys()])];

    const markets: Record<string, MarketDaily> = {};
    const launch: DailyFile["launch"] = {};
    const hourly: HourlyFile[] = [];
    for (const id of known) {
      const created = Math.max(this.fromMs, this.created.get(id) ?? this.fromMs);
      const firstDay = Math.min(dayStart(created), ...(this.days.get(id)?.keys() ?? []));
      const offset = Math.max(0, Math.round((firstDay - this.fromMs) / DAY_MS));
      const bars = days.slice(offset).map((day) => this.days.get(id)?.get(day));
      markets[id] = { offset, ...columns(bars), rebates: bars.map((bar) => round(bar?.rebates ?? 0, 4)), accounts: bars.map((bar) => bar?.accounts.size ?? 0) };

      const firstHour = Math.min(Math.floor(created / HOUR_MS) * HOUR_MS, ...(this.hours.get(id)?.keys() ?? []));
      const hourBars = range(firstHour, toMs, HOUR_MS).map((hour) => this.hours.get(id)?.get(hour));
      hourly.push({ marketId: id, fromMs: firstHour, ...columns(hourBars), funding: funding.get(id) ?? [] });

      const periods = [...(this.launch.get(id) ?? [])];
      while (periods.length < Math.ceil((toMs - created) / DAY_MS)) periods.push(0);
      launch[id] = { createdAtMs: created, volume: periods.map((value) => round(value, 2)) };
    }

    const freshByDay = new Map<number, number>();
    const freshByWeek = new Map<number, number>();
    for (const at of this.firstSeen.values()) {
      freshByDay.set(dayStart(at), (freshByDay.get(dayStart(at)) ?? 0) + 1);
      freshByWeek.set(weekStart(at), (freshByWeek.get(weekStart(at)) ?? 0) + 1);
    }
    const weeks = range(weekStart(this.fromMs), toMs, WEEK_MS);
    const accountsIn = (day: number) => this.dayAccounts.get(day) ?? new Set<number>();

    return {
      daily: {
        days,
        accounts: {
          active: days.map((day) => accountsIn(day).size),
          fresh: days.map((day) => freshByDay.get(day) ?? 0),
          rolling7: days.map((_, index) => new Set(days.slice(Math.max(0, index - 6), index + 1).flatMap((day) => [...accountsIn(day)])).size),
        },
        weekly: {
          weeks,
          active: weeks.map((week) => this.weekAccounts.get(week)?.size ?? 0),
          fresh: weeks.map((week) => freshByWeek.get(week) ?? 0),
          retained: weeks.map((week) => {
            const previous = this.weekAccounts.get(week - WEEK_MS);
            const current = this.weekAccounts.get(week);
            return previous && current ? [...previous].filter((account) => current.has(account)).length : 0;
          }),
        },
        markets,
        launch,
        marketAccounts: Object.fromEntries(known.map((id) => [id, this.marketAccounts.get(id)?.size ?? 0])),
      },
      hourly,
      trades: this.trades,
      accounts: this.accountIds.size,
      idCheck: this.ids,
    };
  }
}

function columns(bars: (Bar | undefined)[]) {
  return {
    volume: bars.map((bar) => round(bar?.volume ?? 0, 2)),
    buys: bars.map((bar) => round(bar?.buys ?? 0, 2)),
    trades: bars.map((bar) => bar?.trades ?? 0),
    fees: bars.map((bar) => round(bar?.fees ?? 0, 4)),
    open: bars.map((bar) => roundPrice(bar?.open ?? null)),
    high: bars.map((bar) => roundPrice(bar?.high ?? null)),
    low: bars.map((bar) => roundPrice(bar?.low ?? null)),
    close: bars.map((bar) => roundPrice(bar?.close ?? null)),
  };
}

function range(from: number, to: number, step: number): number[] {
  const result: number[] = [];
  for (let at = from; at < to; at += step) result.push(at);
  return result;
}
function ensure<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) map.set(key, (value = create()));
  return value;
}
const nested = <K, L, V>(map: Map<K, Map<L, V>>, key: K, inner: L, create: () => V) => ensure(ensure(map, key, () => new Map<L, V>()), inner, create);

/** Drops the account and keeps what the Liquidations page shows. */
export function publicLiquidation(item: RawLiquidation, tx: string | null = null): LiquidationRecord {
  const before = Number(item.position_before?.size ?? 0);
  const after = Number(item.position_after?.size ?? 0);
  return {
    id: item.liquidation_id,
    marketId: item.market_id,
    at: item.created_at_ms,
    direction: item.position_before?.direction ?? null,
    size: round(Math.max(0, before - after), 10),
    outcome: item.outcome,
    trigger: item.trigger,
    price: item.average_price == null ? null : Number(item.average_price),
    value: item.filled_value == null ? null : Number(item.filled_value),
    tx,
  };
}

/** Daily deposits and paid-out withdrawals; TVL is their running difference. */
export function dailyFlows(deposits: RawDeposit[], withdrawals: RawWithdrawal[], toMs: number): FlowsFile {
  const paid = withdrawals.filter((item) => item.status === "Completed" && Number(item.amount_withdrawn ?? 0) > 0);
  const starts = [...deposits.map((item) => item.deposited_at_ms), ...paid.map((item) => item.completed_at_ms ?? item.initiated_at_ms)];
  if (!starts.length) return { days: [], deposits: [], withdrawals: [], tvl: [] };
  const from = dayStart(starts.reduce((low, at) => Math.min(low, at), Infinity));
  const days = range(from, toMs, DAY_MS);
  const incoming = days.map(() => 0);
  const outgoing = days.map(() => 0);
  const add = (list: number[], at: number, amount: number) => {
    const index = Math.floor((at - from) / DAY_MS);
    if (index < list.length) list[index] += amount;
  };
  for (const item of deposits) add(incoming, item.deposited_at_ms, Number(item.amount));
  for (const item of paid) add(outgoing, item.completed_at_ms ?? item.initiated_at_ms, Number(item.amount_withdrawn));
  let running = 0;
  const tvl = days.map((_, index) => round((running += incoming[index] - outgoing[index]), 2));
  return { days, deposits: incoming.map((value) => round(value, 2)), withdrawals: outgoing.map((value) => round(value, 2)), tvl };
}
