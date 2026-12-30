import { DAY_MS, HOUR_MS } from "./analytics";
import type { RawLiquidation } from "./liquidations";
import type { Dataset, LivePosition, Market, MarketDepth, MarketTicker, Page, Trade } from "./types";

export const DEFAULT_API_URL = "https://indexer.api.real.xyz";
/** The indexer rejects page sizes above 1000. */
const TRADE_PAGE_SIZE = 1000;
/** The window is fetched as independent time slices so several cursors can run in parallel. */
const SLICE_MS = HOUR_MS;
const CONCURRENCY = 8;
/** Per-slice safety cap (60k fills in one hour); REAL prints ~3–4k an hour. */
const MAX_PAGES_PER_SLICE = 60;
/** The dashboard keeps a rolling window of raw trades. */
export const WINDOW_MS = DAY_MS;
/** Waits before asking again after a 5xx or a lost connection, as REAL's documentation advises. */
const RETRY_DELAYS_MS = [100, 200, 400, 800];
/** False while the live trades do not reach back 24 hours yet: figures labelled 24h are then too low. */
export const coversWindow = ({ coverage, fetchedAt }: Dataset) => coverage.fromMs <= fetchedAt - WINDOW_MS + 60_000;

/** Keeps only the fields the dashboard reads; raw indexer trades are ~740 bytes each. */
export function compactTrade(trade: Trade): Trade {
  return { id: trade.id, market_id: trade.market_id, side: trade.side, buyer_account_id: trade.buyer_account_id, seller_account_id: trade.seller_account_id, price: trade.price, volume: trade.volume, created_at_ms: trade.created_at_ms, ...(trade.buyer_fee_paid !== undefined && { buyer_fee_paid: trade.buyer_fee_paid }), ...(trade.seller_fee_paid !== undefined && { seller_fee_paid: trade.seller_fee_paid }), ...(trade.settlement_tx_hash && { settlement_tx_hash: trade.settlement_tx_hash }) };
}

/** Trade IDs count up per market, so two markets can share an ID: the key needs both parts. */
export const tradeKey = (trade: Trade) => `${trade.market_id}:${trade.id}`;

type Envelope<T> = T[] | { data?: T[] | null; next_cursor?: string | null; pagination?: { next_cursor?: string | null } };

/** Accepts a bare array, `{ data }`, `{ data, next_cursor }` or `{ data, pagination: { next_cursor } }`. */
export function toPage<T>(body: Envelope<T>): Page<T> {
  if (Array.isArray(body)) return { data: body, next_cursor: null };
  const data = Array.isArray(body.data) ? body.data : [];
  const cursor = body.pagination?.next_cursor ?? body.next_cursor ?? null;
  return { data, next_cursor: cursor || null };
}

export class RealIndexer {
  constructor(
    readonly baseUrl: string = import.meta.env.VITE_REAL_API_URL || DEFAULT_API_URL,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {}

  private async page<T>(path: string, params: Record<string, string | number | undefined>, signal?: AbortSignal): Promise<Page<T>> {
    const query = Object.entries(params)
      .filter(([, value]) => value !== undefined && value !== "")
      .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
      .join("&");
    const url = `${this.baseUrl.replace(/\/$/, "")}${path}${query ? `?${query}` : ""}`;
    for (let attempt = 0; ; attempt += 1) {
      let failure: unknown;
      try {
        const response = await this.fetchFn(url, { signal });
        if (response.ok) return toPage<T>(await response.json());
        failure = new Error(`REAL API ${path} returned ${response.status}`);
        // A bad request stays bad, and a query timeout needs a shorter period, not another try.
        if (response.status < 500 || response.status === 504) attempt = RETRY_DELAYS_MS.length;
      } catch (error) {
        failure = error;
      }
      if (signal?.aborted || attempt >= RETRY_DELAYS_MS.length) throw failure;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
      if (signal?.aborted) throw signal.reason;
    }
  }

  async markets(signal?: AbortSignal): Promise<Market[]> {
    return (await this.page<Market>("/api/v1/markets", { "p[s]": 200 }, signal)).data;
  }

  async tickers(signal?: AbortSignal): Promise<MarketTicker[]> {
    return (await this.page<MarketTicker>("/api/v1/markets/tickers", { "p[s]": 200 }, signal)).data;
  }

  /** All trades in [fromMs, toMs], following cursors (newest-first pages) up to `maxPages`. */
  async tradesBetween(fromMs: number, toMs: number, signal?: AbortSignal, maxPages = MAX_PAGES_PER_SLICE) {
    const trades: Trade[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: Page<Trade> = await this.page<Trade>("/api/v1/trades", { "p[s]": TRADE_PAGE_SIZE, "f[created_at_from_ms]": fromMs, "f[created_at_to_ms]": toMs, "p[c]": cursor ?? undefined }, signal);
      for (const trade of page.data) if (trade.created_at_ms >= fromMs && trade.created_at_ms <= toMs) trades.push(compactTrade(trade));
      cursor = page.data.length ? page.next_cursor : null;
      pages += 1;
    } while (cursor && pages < maxPages);
    return { trades, truncated: Boolean(cursor) };
  }

  /** Open positions of one market. The API lists positions only once per account and market. */
  async livePositions(marketId: string, signal?: AbortSignal, maxPages = 20): Promise<LivePosition[]> {
    const items: LivePosition[] = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < maxPages; pages += 1) {
      const page: Page<LivePosition> = await this.page<LivePosition>("/api/v1/positions/live", { "f[market_ids]": marketId, "p[s]": 1000, "p[c]": cursor ?? undefined }, signal);
      items.push(...page.data);
      cursor = page.data.length ? page.next_cursor : null;
      if (!cursor) break;
    }
    return items;
  }

  /** Every liquidation since launch (a few hundred), newest first. */
  async liquidations(signal?: AbortSignal, maxPages = 20): Promise<RawLiquidation[]> {
    const items: RawLiquidation[] = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < maxPages; pages += 1) {
      const page: Page<RawLiquidation> = await this.page<RawLiquidation>("/api/v1/liquidations", { "p[s]": 1000, "p[c]": cursor ?? undefined }, signal);
      items.push(...page.data);
      cursor = page.data.length ? page.next_cursor : null;
      if (!cursor) break;
    }
    return items;
  }

  async depth(marketId: string, signal?: AbortSignal): Promise<MarketDepth> {
    const response = await this.fetchFn(`${this.baseUrl.replace(/\/$/, "")}/api/v1/markets/${encodeURIComponent(marketId)}/depth`, { signal });
    if (!response.ok) throw new Error(`REAL API depth returned ${response.status}`);
    const body = (await response.json()) as { data?: MarketDepth } & MarketDepth;
    return body.data ?? body;
  }
}

type Segment = { from: number; to: number; done: boolean; trades: Trade[] };

/** Splits [from, to] into slices, newest first. */
export function sliceRange(from: number, to: number, sliceMs = SLICE_MS): Segment[] {
  const segments: Segment[] = [];
  for (let end = to; end > from; end -= sliceMs) segments.push({ from: Math.max(from, end - sliceMs), to: end, done: false, trades: [] });
  return segments;
}

/** Oldest timestamp reached by the run of completed segments starting from the newest one. */
export function contiguousFrom(segments: Segment[], fallback: number): number {
  let reached = fallback;
  for (const segment of segments) {
    if (!segment.done) break;
    reached = segment.from;
  }
  return reached;
}

export type LoadOptions = {
  signal?: AbortSignal;
  /** Called with a usable dataset as soon as tickers arrive, then as history fills in (newest hours first). */
  onPartial?: (dataset: Dataset, progress: { done: number; total: number }) => void;
};

/**
 * Loads tickers plus a rolling 24h of trades. Trades are fetched as hourly slices, several at a time,
 * newest first. Anything `previous` already covers (from memory or the browser cache) is reused, so a
 * refresh only fetches the gap since its last fill.
 */
export async function loadDataset(api: RealIndexer, now: number, previous?: Dataset | null, { signal, onPartial }: LoadOptions = {}): Promise<Dataset> {
  const windowStart = now - WINDOW_MS;
  const reusable = previous != null && previous.coverage.toMs > windowStart + SLICE_MS;
  const known = reusable ? { from: Math.max(previous.coverage.fromMs, windowStart), to: previous.coverage.toMs } : null;

  // Timeline from newest to oldest: the gap since the last load, what we already hold, then any older gap.
  let segments: Segment[] = known
    ? [
        ...sliceRange(known.to - 60_000, now),
        { from: known.from, to: known.to, done: true, trades: previous!.trades.filter((trade) => trade.created_at_ms >= known.from) },
        ...sliceRange(windowStart, known.from),
      ]
    : sliceRange(windowStart, now);
  let pending = segments.filter((segment) => !segment.done);
  let total = pending.length;
  let completed = 0;
  let truncated = false;

  const metaPromise = Promise.all([
    // Always read again: a market listed since the last visit must show up on refresh.
    api.markets(signal).catch(() => previous?.markets ?? ([] as Market[])),
    api.tickers(signal),
  ]);
  let meta: [Market[], MarketTicker[]] | null = null;

  const build = (): Dataset => {
    const fromMs = contiguousFrom(segments, now);
    const seen = new Set<string>();
    const trades: Trade[] = [];
    for (const segment of segments) {
      if (segment.from < fromMs) break;
      for (const trade of segment.trades) {
        const key = tradeKey(trade);
        if (seen.has(key)) continue;
        seen.add(key);
        trades.push(trade);
      }
    }
    trades.sort((a, b) => a.created_at_ms - b.created_at_ms);
    return { fetchedAt: now, markets: meta![0], tickers: meta![1], trades, coverage: { fromMs, toMs: now, truncated } };
  };

  let lastEmit = 0;
  const emit = (force = false) => {
    // Refreshes keep showing the previous dataset until done; only cold loads stream partial history.
    if (!onPartial || known || !meta || signal?.aborted) return;
    const time = performance.now();
    if (!force && time - lastEmit < 400) return;
    lastEmit = time;
    onPartial(build(), { done: completed, total });
  };

  metaPromise.then((value) => {
    meta = value;
    emit(true);
  }, () => undefined);

  if (!known) {
    // Pages come newest first, so one page settles the whole window on a quiet day, and the latest hours on a busy one.
    const first = await api.tradesBetween(windowStart, now, signal, 1).catch(() => {
      if (signal?.aborted) throw signal.reason;
      return null; // The slices below ask again, over shorter periods.
    });
    if (first && (first.trades.length || !first.truncated)) {
      const reached = first.truncated ? first.trades.reduce((oldest, trade) => Math.min(oldest, trade.created_at_ms), now) : windowStart;
      segments = [{ from: reached, to: now, done: true, trades: first.trades }, ...sliceRange(windowStart, reached)];
      pending = segments.slice(1);
      total = pending.length;
      emit(true);
    }
  }

  let next = 0;
  const worker = async () => {
    while (next < pending.length) {
      const segment = pending[next++];
      const result = await api.tradesBetween(segment.from, segment.to, signal);
      segment.trades = result.trades;
      segment.done = true;
      truncated ||= result.truncated;
      completed += 1;
      emit();
    }
  };
  await Promise.all([metaPromise, ...Array.from({ length: Math.min(CONCURRENCY, pending.length) }, worker)]);
  meta = await metaPromise;
  return build();
}
