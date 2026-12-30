import { num, optionalNum } from "./analytics";
import type { LiquidationRecord } from "./history-types";
import type { Trade } from "./types";

/** Current flat shape of `/api/v1/liquidations`. The SDK type still describes an older one with a `positions` array. */
export type RawLiquidation = {
  liquidation_id: number;
  market_id: string;
  account_id: string;
  trigger: string;
  outcome: string;
  position_before?: { direction?: string | null; size?: string } | null;
  position_after?: { direction?: string | null; size?: string } | null;
  average_price?: string | null;
  filled_value?: string | null;
  trades?: { trade_id: number | string }[] | null;
  created_at_ms: number;
};
/** Events read live carry the account; collected ones never do. */
export type LiquidationEvent = LiquidationRecord & { account?: string; tradeIds?: string[] };

const eventKey = (event: Pick<LiquidationEvent, "id" | "marketId">) => `${event.id}:${event.marketId}`;
/** Finds each event's transaction: in the collected history, or among the live trades for the latest ones. */
export function transactionFinder(collected: LiquidationRecord[], trades: Trade[]) {
  const known = new Map(collected.map((event) => [eventKey(event), event.tx]));
  const live = new Map(trades.map((trade) => [`${trade.market_id}:${trade.id}`, trade.settlement_tx_hash]));
  return (event: LiquidationEvent) => event.tx ?? known.get(eventKey(event)) ?? event.tradeIds?.map((id) => live.get(`${event.marketId}:${id}`)).find(Boolean) ?? null;
}

export function toEvent(raw: RawLiquidation): LiquidationEvent {
  return {
    id: raw.liquidation_id,
    marketId: raw.market_id,
    account: raw.account_id,
    at: raw.created_at_ms,
    direction: raw.position_before?.direction ?? null,
    size: Math.max(0, Number((num(raw.position_before?.size) - num(raw.position_after?.size)).toFixed(10))),
    outcome: raw.outcome,
    trigger: raw.trigger,
    price: optionalNum(raw.average_price),
    value: optionalNum(raw.filled_value),
    tx: null,
    tradeIds: raw.trades?.map((trade) => String(trade.trade_id)),
  };
}

export type LiquidationFilter = { query?: string; marketId?: string; outcome?: string; minValue?: number };
export function filterEvents(events: LiquidationEvent[], filter: LiquidationFilter, symbols: Map<string, string>): LiquidationEvent[] {
  const needle = filter.query?.trim().toLowerCase() ?? "";
  return events.filter(
    (event) =>
      (!filter.marketId || event.marketId === filter.marketId) &&
      (!filter.outcome || event.outcome === filter.outcome) &&
      (event.value ?? 0) >= (filter.minValue ?? 0) &&
      (!needle || `${symbols.get(event.marketId) ?? ""} ${event.marketId} ${event.account ?? ""} ${event.direction ?? ""} ${event.outcome} ${event.id}`.toLowerCase().includes(needle)),
  );
}

export const outcomeLabel = (outcome: string) => outcome.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^(.)(.*)$/, (_, first: string, rest: string) => first + rest.toLowerCase());
