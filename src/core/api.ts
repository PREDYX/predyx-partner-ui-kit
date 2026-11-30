import type { CancelResult, TransactionPage, Chart, ChartPeriod, Market, MarketPage, Me, OrderBook, OrderInput, Order, PositionPage, Prices, TradeAccepted, TradeInput, MarketQuery, Category, Quote } from './types.js';
import type { PublicTrade } from './stream.js';

/**
 * Request layer. The kit only ever talks to the partner's own backend route where the SDK's
 * `createHandler` is mounted (default `/predyx`). It never holds an API key and never says which
 * user it acts for: the partner's session does (cookies go along with `credentials`).
 */
export interface ApiOptions {
  /** Where the partner mounted the handler. Absolute or relative URL. Default `/predyx`. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Default `same-origin`. Use `include` when the handler is on another origin with CORS. */
  credentials?: RequestCredentials;
  /** Extra headers on every call, e.g. a CSRF token. May be a function (called per request). */
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /** Per-attempt timeout. Default 15 s. */
  timeoutMs?: number;
  /**
   * Retries after a network error, 502, 503 or 504. Reads are always safe to repeat; writes are
   * repeated only with the same Idempotency-Key, so the bridge runs them once. Default 1.
   */
  retries?: number;
  /** For tests. */
  sleep?: (ms: number) => Promise<void>;
}

/** Every failed call becomes a KitError. `status` 0 means no answer (network, timeout). */
export class KitError extends Error {
  readonly status: number;
  readonly code: string;
  readonly serverMessage: string | null;
  constructor(status: number, code: string, serverMessage: string | null = null) {
    super(serverMessage ?? code);
    this.name = 'KitError';
    this.status = status;
    this.code = code;
    this.serverMessage = serverMessage;
  }
  /** The visitor is not signed in on the partner's site. */
  get isAuth(): boolean {
    return this.status === 401;
  }
  get isNetwork(): boolean {
    return this.status === 0;
  }
  get isRetryable(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504 || this.status === 429;
  }
}

/** An Idempotency-Key the handler accepts (`^[A-Za-z0-9._:-]{8,128}$`). */
export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return `kit-${c.randomUUID()}`;
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return `kit-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

type Query = Record<string, string | number | undefined | null>;

const enc = encodeURIComponent;

export function buildUrl(baseUrl: string, path: string, query?: Query): string {
  const base = baseUrl.replace(/\/+$/, '');
  const qs = query
    ? Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${enc(k)}=${enc(String(v))}`)
        .join('&')
    : '';
  return `${base}${path.startsWith('/') ? path : `/${path}`}${qs ? `?${qs}` : ''}`;
}

export class PredyxApi {
  readonly baseUrl: string;
  private readonly o: ApiOptions;
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(o: ApiOptions = {}) {
    this.o = o;
    this.baseUrl = o.baseUrl ?? '/predyx';
  }

  // ------------------------------------------------------------------ typed calls

  /** Markets, filtered and sorted on the server; page on with nextCursor (also when filtered). */
  markets = (q: MarketQuery = {}) =>
    this.get<MarketPage>('/markets', {
      status: q.status,
      sort: q.sort,
      category: q.category,
      type: q.type,
      pricing: q.pricing,
      q: q.q?.trim() || undefined,
      limit: q.limit,
      cursor: q.cursor ?? undefined,
    });
  /** Prices of up to 50 markets in one call (ids that are not the partner's are left out). */
  pricesMany = (marketIds: string[]) => this.get<{ prices: Prices[] }>('/prices', { marketIds: marketIds.slice(0, 50).join(',') });
  categories = () => this.get<{ categories: Category[] }>('/categories');
  /**
   * Server quote (Predyx's own preview). Buy: amountSats = the whole stake. Sell: amountSats =
   * what the user wants to receive after fees (answers the shares it takes), or shares to sell
   * a whole position.
   */
  quote = (marketId: string, q: { outcomeId: string; side: 'buy' | 'sell'; amountSats?: string; shares?: number }) =>
    this.get<Quote>(`/markets/${enc(marketId)}/quote`, { outcomeId: q.outcomeId, side: q.side, amountSats: q.amountSats, shares: q.shares });
  market = (marketId: string) => this.get<Market>(`/markets/${enc(marketId)}`);
  prices = (marketId: string) => this.get<Prices>(`/markets/${enc(marketId)}/prices`);
  chart = (marketId: string, period: ChartPeriod) => this.get<Chart>(`/markets/${enc(marketId)}/chart`, { period });
  orderbook = (marketId: string, outcomeId: string) => this.get<OrderBook>(`/markets/${enc(marketId)}/orderbook`, { outcomeId });
  /**
   * A market's recent public trades, newest first. Not in the SDK handler's route list yet: the
   * partner serves `GET <baseUrl>/markets/:id/trades` (with `client.markets.trades`); without it
   * the trades list fills from the live stream only.
   */
  trades = (marketId: string, limit = 30) => this.get<{ trades: PublicTrade[] }>(`/markets/${enc(marketId)}/trades`, { limit });
  me = () => this.get<Me>('/me');
  positions = (q: { status?: 'open' | 'closed' | 'resoluted' | 'exited' | 'all'; limit?: number; page?: number } = {}) =>
    this.get<PositionPage>('/me/positions', q);
  orders = (marketId: string) => this.get<{ orders: Order[] }>('/me/orders', { marketId });
  /** Open orders in every market, a page at a time (page 1-20, limit 1-50), most recently active first. */
  openOrders = (q: { page?: number; limit?: number } = {}) =>
    this.get<{ orders: Order[]; page?: number; limit?: number; total?: number; hasMore?: boolean }>('/me/orders', { page: q.page, limit: q.limit });
  /** Market order. Pass the same key again only to retry the very same order. */
  trade = (input: TradeInput, idempotencyKey = newIdempotencyKey()) => this.send<TradeAccepted>('POST', '/trades', input, idempotencyKey);
  /** Limit or stop order. */
  order = (input: OrderInput, idempotencyKey = newIdempotencyKey()) => this.send<TradeAccepted>('POST', '/orders', input, idempotencyKey);
  /**
   * The signed-in user's transactions. Not in the SDK handler's route list yet: the partner serves
   * `GET <baseUrl>/me/transactions` itself (with `client.users.transactions`).
   */
  transactions = (q: { limit?: number; cursor?: string | null } = {}) => this.get<TransactionPage>('/me/transactions', { limit: q.limit, cursor: q.cursor ?? undefined });
  /**
   * Cancels an order. `marketId` (the order's market) lets the handler drop only that market's
   * cached reads; without it the handler drops all of them.
   */
  cancel = (orderId: string, marketId?: string | null) =>
    this.send<CancelResult>('DELETE', `/orders/${enc(orderId)}`, undefined, newIdempotencyKey(), marketId ? { marketId } : undefined);

  /** The same settings against another route (an element's own `base-url`). */
  withBaseUrl(baseUrl: string): PredyxApi {
    return new PredyxApi({ ...this.o, baseUrl });
  }

  // ------------------------------------------------------------------ plumbing

  /** GET; identical calls running at the same time share one request. */
  get<T>(path: string, query?: Query): Promise<T> {
    const url = buildUrl(this.baseUrl, path, query);
    const running = this.inflight.get(url);
    if (running) return running as Promise<T>;
    const p = this.run<T>('GET', url).finally(() => this.inflight.delete(url));
    this.inflight.set(url, p);
    return p;
  }

  send<T>(method: 'POST' | 'DELETE', path: string, body: unknown, idempotencyKey: string, query?: Query): Promise<T> {
    return this.run<T>(method, buildUrl(this.baseUrl, path, query), body, idempotencyKey);
  }

  private async run<T>(method: string, url: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const retries = Math.max(0, this.o.retries ?? 1);
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>(method, url, body, idempotencyKey);
      } catch (err) {
        const e = err instanceof KitError ? err : new KitError(0, 'network');
        // 429 is not retried here: the user sees "slow down" and decides.
        const again = e.isRetryable && e.status !== 429 && attempt < retries && (method === 'GET' || !!idempotencyKey);
        if (!again) throw e;
        await sleep(400 * 2 ** attempt);
      }
    }
  }

  private async once<T>(method: string, url: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const f = this.o.fetch ?? globalThis.fetch.bind(globalThis);
    const extra = typeof this.o.headers === 'function' ? await this.o.headers() : (this.o.headers ?? {});
    const headers: Record<string, string> = { accept: 'application/json', ...extra };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await f(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: this.o.credentials ?? 'same-origin',
        signal: ctrl.signal,
      });
    } catch {
      throw new KitError(0, ctrl.signal.aborted ? 'timeout' : 'network');
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text().catch(() => '');
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new KitError(res.status, 'bad_response');
      }
    }
    if (res.ok) return parsed as T;
    const b = (parsed && typeof parsed === 'object' ? parsed : {}) as { error?: unknown; code?: unknown; message?: unknown };
    const code = typeof b.error === 'string' ? b.error : typeof b.code === 'string' ? b.code : `http_${res.status}`;
    const message = typeof b.message === 'string' ? b.message : Array.isArray(b.message) ? b.message.join('; ') : null;
    throw new KitError(res.status, code, message);
  }
}
