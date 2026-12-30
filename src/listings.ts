import { DAY_MS } from "./analytics";

export const NEW_LISTING_DAYS = 30;
/** Whole days since creation; 0 on the first day. */
export const daysLive = (createdAtMs: number, now: number) => Math.max(0, Math.floor((now - createdAtMs) / DAY_MS));
/** Under 30 days. A market without a creation time is not called new. */
export const isNewListing = (createdAtMs: number | null | undefined, now: number) => createdAtMs != null && createdAtMs > 0 && now - createdAtMs < NEW_LISTING_DAYS * DAY_MS;
/** Running total, for launch curves aligned on day 0. */
export function cumulative(values: number[]): number[] {
  let total = 0;
  return values.map((value) => (total += value));
}
