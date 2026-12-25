/**
 * Indexer client for the collector: paging, limited retries, and the back-off the REAL spec asks for.
 * 5xx, 429 and connection errors back off from 100 ms, doubling up to 5 s. 400 and 404 are never retried.
 * A 504 (QueryTimeout) is surfaced as `QueryTimeoutError` so the caller can narrow the time range.
 */
export const API_URL = process.env.REAL_API_URL || "https://indexer.api.real.xyz";
export const PAGE_SIZE = 1000;
const FIRST_DELAY_MS = 100;
const MAX_DELAY_MS = 5_000;
const MAX_ATTEMPTS = 12;
/** Gives up when nothing arrives for this long. A slow page that keeps coming is never cut off and asked for again. */
const IDLE_TIMEOUT_MS = 60_000;
/** At most 10 requests start per second, however many connections are open. */
export const MIN_INTERVAL_MS = 100;

export class QueryTimeoutError extends Error {}
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, path: string) {
    super(`REAL API ${path} returned ${status}`);
    this.status = status;
  }
}

export type Params = Record<string, string | number | undefined>;
export type RawPage<T> = { data: T[]; next: string | null };
export type ClientStats = { requests: number; retries: number; bytes: number; /** Milliseconds until the headers arrive, and until the body is read. */ waitMs: number; readMs: number; encoding: string };

export function backoffDelay(attempt: number): number {
  return Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** attempt);
}

export class CollectorClient {
  readonly stats: ClientStats = { requests: 0, retries: 0, bytes: 0, waitMs: 0, readMs: 0, encoding: "" };
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private nextStart = 0;

  constructor(baseUrl = API_URL, fetchFn: typeof fetch = fetch, sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.fetchFn = fetchFn;
    this.sleep = sleep;
  }

  /** Kept apart from the retry wait, so tests can tell the two apart. */
  protected pace(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async json(path: string, params: Params = {}): Promise<unknown> {
    const query = Object.entries(params)
      .filter(([, value]) => value !== undefined && value !== "")
      .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
      .join("&");
    const url = `${this.baseUrl}${path}${query ? `?${query}` : ""}`;
    for (let attempt = 0; ; attempt += 1) {
      const start = Math.max(Date.now(), this.nextStart);
      this.nextStart = start + MIN_INTERVAL_MS;
      const early = start - Date.now();
      if (early > 0) await this.pace(early);
      this.stats.requests += 1;
      let failure: Error;
      let wait = backoffDelay(attempt);
      const sent = performance.now();
      const controller = new AbortController();
      const giveUp = () => controller.abort(new Error(`REAL API ${path} sent nothing for ${IDLE_TIMEOUT_MS / 1000} s`));
      let idle = setTimeout(giveUp, IDLE_TIMEOUT_MS);
      try {
        const response = await this.fetchFn(url, { signal: controller.signal });
        const answered = performance.now();
        this.stats.waitMs += answered - sent;
        if (response.ok) {
          const decoder = new TextDecoder();
          let text = "";
          for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
            clearTimeout(idle);
            idle = setTimeout(giveUp, IDLE_TIMEOUT_MS);
            text += decoder.decode(chunk, { stream: true });
          }
          text += decoder.decode();
          this.stats.encoding = response.headers.get("content-encoding") ?? "none";
          this.stats.readMs += performance.now() - answered;
          this.stats.bytes += text.length;
          return JSON.parse(text);
        }
        await response.body?.cancel();
        if (response.status === 504) throw new QueryTimeoutError(`REAL API ${path} timed out`);
        failure = new HttpError(response.status, path);
        if (response.status < 500 && response.status !== 429) throw failure;
        const retryAfter = Number(response.headers.get("retry-after"));
        if (retryAfter > 0) wait = Math.max(wait, retryAfter * 1000);
      } catch (error) {
        if (error instanceof QueryTimeoutError) throw error;
        if (error instanceof HttpError && error.status < 500 && error.status !== 429) throw error;
        failure = error as Error;
      } finally {
        clearTimeout(idle);
      }
      if (attempt + 1 >= MAX_ATTEMPTS) throw failure;
      this.stats.retries += 1;
      await this.sleep(wait);
    }
  }

  async page<T>(path: string, params: Params): Promise<RawPage<T>> {
    const body = (await this.json(path, params)) as { data?: T[]; pagination?: { next_cursor?: string | null } };
    if (!Array.isArray(body.data)) throw new Error(`REAL API ${path} returned no data array`);
    return { data: body.data, next: body.pagination?.next_cursor || null };
  }

  /** Follows cursors until the last page, or until `stop` says a page has reached known data. */
  async all<T>(path: string, params: Params = {}, stop?: (page: T[]) => boolean): Promise<{ items: T[]; pages: number }> {
    const items: T[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: RawPage<T> = await this.page<T>(path, { "p[s]": PAGE_SIZE, ...params, "p[c]": cursor ?? undefined });
      items.push(...page.data);
      pages += 1;
      cursor = page.data.length && !stop?.(page.data) ? page.next : null;
    } while (cursor);
    return { items, pages };
  }
}

/** Runs `task` over `items` with at most `limit` in flight; the first failure stops new work and rejects. */
export async function pool<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++];
      try {
        await task(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
