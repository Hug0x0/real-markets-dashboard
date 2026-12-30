import { num } from "./analytics";
import type { MarketDepth, PriceLevel } from "./types";

export type Side = "buy" | "sell";
export type Estimate = { requested: number; filled: number; averagePrice: number | null; slippageBps: number | null; complete: boolean };
const DUST = 1e-6;

/** Walks the opposite side of the visible book. Slippage is measured from the best price on that side. */
export function estimateFill(levels: PriceLevel[], requested: number, side: Side): Estimate {
  let remaining = requested;
  let quantity = 0;
  let filled = 0;
  for (const level of levels) {
    const price = num(level.price_level);
    if (price <= 0) continue;
    const used = Math.min(remaining, price * num(level.volume));
    quantity += used / price;
    filled += used;
    remaining -= used;
    if (remaining <= DUST) break;
  }
  const best = levels.length ? num(levels[0].price_level) : 0;
  const averagePrice = quantity > 0 ? filled / quantity : null;
  const raw = best > 0 && averagePrice !== null ? (averagePrice / best - 1) * 10_000 : null;
  return { requested, filled, averagePrice, slippageBps: raw === null ? null : (side === "sell" ? -raw : raw) || 0, complete: requested > 0 && remaining <= DUST };
}
export const sideLevels = (depth: MarketDepth, side: Side) => (side === "buy" ? depth.sells : depth.buys);

/** Null for a one-sided or empty book. */
export function spread(depth: MarketDepth): { bid: number; ask: number; mid: number; bps: number } | null {
  const bid = num(depth.buys[0]?.price_level);
  const ask = num(depth.sells[0]?.price_level);
  if (bid <= 0 || ask <= 0) return null;
  const mid = (bid + ask) / 2;
  return { bid, ask, mid, bps: ((ask - bid) / mid) * 10_000 };
}
/** Notional resting within `bps` of the mid price. */
export function depthWithin(depth: MarketDepth, bps: number): { bids: number; asks: number } | null {
  const quote = spread(depth);
  if (!quote) return null;
  const sum = (levels: PriceLevel[]) => levels.filter((level) => Math.abs(num(level.price_level) / quote.mid - 1) * 10_000 <= bps).reduce((total, level) => total + num(level.price_level) * num(level.volume), 0);
  return { bids: sum(depth.buys), asks: sum(depth.sells) };
}
/** Running notional from the best price outwards. */
export function cumulativeDepth(levels: PriceLevel[]): { price: number; total: number }[] {
  let total = 0;
  return levels.map((level) => ({ price: num(level.price_level), total: (total += num(level.price_level) * num(level.volume)) }));
}
