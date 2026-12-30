/** Rebuilds open interest by replaying every fill. The API only reports the current value. */
import type { OiFile } from "../src/history-types.ts";
import { HOUR_MS, type TradeSlice } from "./trades.ts";

export type ApiSnapshot = { at: number; markets: Record<string, number> };

/**
 * Each fill moves two positions, so half the change of both sizes is the change in open interest, counted on one side.
 * This needs every fill since launch: after a missing hour all later values would be wrong, so none is given.
 */
export class OpenInterest {
  private readonly positions = new Map<string, number>();
  private readonly size = new Map<string, number>();
  private readonly price = new Map<string, number>();
  private readonly values = new Map<string, { offset: number; values: number[] }>();
  private readonly checks: OiFile["checks"] = [];
  private readonly snapshots: ApiSnapshot[];
  private readonly fromMs: number;
  private reached: number;
  private broken = false;

  /** `snapshots` are values the API reported in the past: the replay is compared with each when it gets there. */
  constructor(fromMs: number, snapshots: ApiSnapshot[] = []) {
    this.fromMs = fromMs;
    this.reached = fromMs;
    this.snapshots = [...snapshots].sort((a, b) => a.at - b.at);
  }

  private value = (market: string) => (this.size.get(market) ?? 0) * (this.price.get(market) ?? 0);

  private compareUpTo(at: number) {
    while (this.snapshots.length && this.snapshots[0].at < at) {
      const snapshot = this.snapshots.shift()!;
      if (snapshot.at < this.fromMs) continue;
      const api = Object.values(snapshot.markets).reduce((sum, value) => sum + value, 0);
      const rebuilt = [...this.size.keys()].reduce((sum, market) => sum + this.value(market), 0);
      this.checks.push({ at: snapshot.at, api: Math.round(api), rebuilt: Math.round(rebuilt) });
    }
  }

  add(slice: TradeSlice) {
    if (slice.from !== this.reached) this.broken = true;
    if (this.broken) return;
    for (const [, index, , , buyer, seller, price, size, , , at] of slice.rows) {
      this.compareUpTo(at);
      const market = slice.markets[index];
      this.price.set(market, price);
      if (buyer === seller) continue;
      this.move(market, slice.accounts[buyer], size);
      this.move(market, slice.accounts[seller], -size);
    }
    this.compareUpTo(slice.to);
    const hour = Math.round((slice.from - this.fromMs) / HOUR_MS);
    for (const market of this.price.keys()) {
      let series = this.values.get(market);
      if (!series) this.values.set(market, (series = { offset: hour, values: [] }));
      series.values.push(Math.round(this.value(market)));
    }
    this.reached = slice.to;
  }

  private move(market: string, account: string, change: number) {
    const key = `${market}:${account}`;
    const before = this.positions.get(key) ?? 0;
    // Rounded, so that a closed position is exactly zero after thousands of additions.
    const after = Number((before + change).toFixed(8));
    this.positions.set(key, after);
    this.size.set(market, (this.size.get(market) ?? 0) + (Math.abs(after) - Math.abs(before)) / 2);
  }

  finish(): OiFile {
    return { fromMs: this.fromMs, toMs: this.reached, markets: Object.fromEntries(this.values), checks: this.checks.slice(-200) };
  }
}
