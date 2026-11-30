import type { PredyxApi } from './api.js';
import type { Prices } from './types.js';

/**
 * Live public prices (partner API §6), the way Predyx's own site does it: prices are loaded in
 * bulk once (`GET /prices?marketIds=`, 50 per call) and then followed on ONE stream subscription
 * for all of the partner's markets (`subscribe { all: true }`). Per-market subscriptions are only
 * made where trades or the order book are needed (the market page).
 *
 * With a publishable key (`pub_…`) and socket.io-client's `io`, the browser connects straight to
 * Predyx's read-only public stream at `https://stream.predyx.com` (DEFAULT_STREAM_URL, override
 * with `url`): namespace `/partner`, path `/v1/stream/`, websocket only. Only public market data
 * travels this way; nothing about the user. Without a key, or while the socket is down, the prices
 * of every followed market are polled together in bulk, paused while the tab is hidden.
 */

/** The parts of a socket.io-client Socket the feed uses. */
export interface SocketLike {
  connected?: boolean;
  on(event: string, fn: (...args: any[]) => void): unknown;
  emit(event: string, ...args: any[]): unknown;
  connect?(): unknown;
  disconnect(): unknown;
}
/** socket.io-client's `io` (optional peer dependency; pass it in). */
export type IoLike = (url: string, opts: Record<string, unknown>) => SocketLike;

export interface StreamOptions {
  /** Publishable key from the partner panel, `pub_` + 24 hex. Safe to ship to browsers. */
  publishableKey?: string;
  /**
   * Origin of the public price stream. Default `https://stream.predyx.com` (DEFAULT_STREAM_URL).
   * Change it only for a local stand-in (tests, the demo) or an origin Predyx gives you.
   */
  url?: string;
  io?: IoLike;
  /** Poll interval when there is no live stream. Default 10 s; 0 turns polling off. */
  pollMs?: number;
  /** How long a price read in bulk is reused for a market nobody follows live. Default 5 s. */
  cacheMs?: number;
  /**
   * Failed connection attempts in a row before the kit stops trying the stream and keeps polling
   * (one warning in the console). Default 4. A rejected key stops at once.
   */
  maxFailures?: number;
}

export interface PublicTrade {
  marketId: string;
  tradeId: string;
  side: 'buy' | 'sell';
  outcomeId: string;
  shares: number;
  price: number;
  /** What the trader paid on a buy (stake), what the sale paid on a sell. */
  amountSats: string;
  /** Recent-trades route only: total debited (cost plus fee) and the parts of it. */
  stakeSats?: string | null;
  costSats?: string | null;
  feeSats?: string | null;
  /** A market buy's unspent surplus, returned to the trader. */
  refundSats?: string | null;
  remainderSats?: string | null;
  proceedsSats?: string | null;
  grossSats?: string | null;
  trader: string;
  at: string;
}

export interface BookSignal {
  marketId: string;
  outcomeId: string;
  sequence: number | string;
}

export type FeedMode = 'live' | 'polling' | 'off';
type TradeFn = (t: PublicTrade) => void;
type BookFn = (b: BookSignal) => void;

interface Sub {
  prices: Set<(p: Prices) => void>;
  trades: Set<TradeFn>;
  book: Set<BookFn>;
  /** Joined the market's own room (trades / book). */
  joined: boolean;
}

/** Predyx's public price stream (behind Cloudflare, separate from the bridge API). */
export const DEFAULT_STREAM_URL = 'https://stream.predyx.com';

const KEY = /^pub_[0-9a-f]{24}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const BULK = 50;
/** Cards that mount together share one bulk request. */
const BATCH_MS = 25;

export class PriceFeed {
  private readonly subs = new Map<string, Sub>();
  private readonly last = new Map<string, { prices: Prices; at: number }>();
  private readonly waiting = new Map<string, Array<{ resolve: (p: Prices) => void; reject: (e: unknown) => void }>>();
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private socket: SocketLike | null = null;
  /** The partner-wide price subscription is live: every followed market's price arrives. */
  private allLive = false;
  private readonly modeListeners = new Set<(m: FeedMode) => void>();
  private readonly tickListeners = new Set<() => void>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private currentMode: FeedMode;
  /** Failed connection attempts in a row (reset on connect). */
  private failures = 0;
  /** The stream could not be reached: no more attempts for this configuration. */
  private gaveUp = false;
  private warned = false;
  private readonly onVisibility = () => {
    if (typeof document !== 'undefined' && !document.hidden) this.schedulePoll(0);
  };

  constructor(
    private readonly api: PredyxApi,
    private readonly o: StreamOptions = {},
  ) {
    this.currentMode = this.idleMode;
    if (o.publishableKey && !KEY.test(o.publishableKey)) console.warn('[predyx] publishableKey should look like pub_ followed by 24 hex characters');
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
  }

  private get canStream(): boolean {
    return !this.gaveUp && !!this.o.io && !!this.o.publishableKey && KEY.test(this.o.publishableKey);
  }

  get mode(): FeedMode {
    return this.currentMode;
  }

  /** Poll interval in ms (0: polling off). */
  get pollMs(): number {
    return Math.max(0, this.o.pollMs ?? 10_000);
  }

  onMode(fn: (m: FeedMode) => void): () => void {
    this.modeListeners.add(fn);
    return () => this.modeListeners.delete(fn);
  }

  /**
   * Called on the polling cadence (every `pollMs`, paused while the tab is hidden) for data the
   * price stream signals when it is live: order books, recent trades, open orders. Listeners check
   * `mode` themselves. No ticks with `pollMs: 0`.
   */
  onTick(fn: () => void): () => void {
    this.tickListeners.add(fn);
    if (!this.tickTimer && this.pollMs > 0) {
      this.tickTimer = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        for (const f of [...this.tickListeners]) {
          try {
            f();
          } catch (err) {
            console.error('[predyx] refresh failed', err);
          }
        }
      }, this.pollMs);
    }
    return () => {
      this.tickListeners.delete(fn);
      if (this.tickListeners.size === 0 && this.tickTimer) {
        clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
    };
  }

  /**
   * Reads a market's prices now, bypassing the cache (after the user's own trade: volume, traders
   * and the new price show without waiting for the next poll). Delivered to every subscriber.
   */
  async refresh(marketId: string): Promise<Prices | null> {
    if (!UUID.test(marketId)) return null;
    try {
      const { prices } = await this.api.pricesMany([marketId]);
      const p = prices.find((x) => x.marketId === marketId) ?? null;
      if (p) this.deliver(p, false);
      return p;
    } catch {
      return null;
    }
  }

  /** The last price seen for a market (bulk read or stream), if any. */
  peek(marketId: string): Prices | null {
    return this.last.get(marketId)?.prices ?? null;
  }

  /**
   * A market's current prices: from the feed when it is followed live or was read a moment ago,
   * otherwise in the next bulk request together with every other market asked for meanwhile.
   */
  get(marketId: string): Promise<Prices> {
    if (!UUID.test(marketId)) return Promise.reject(new Error('invalid market id'));
    const hit = this.last.get(marketId);
    const fresh = hit && (this.isLive(marketId) || Date.now() - hit.at < (this.o.cacheMs ?? 5_000));
    if (hit && fresh) return Promise.resolve(hit.prices);
    return new Promise((resolve, reject) => {
      const list = this.waiting.get(marketId) ?? [];
      list.push({ resolve, reject });
      this.waiting.set(marketId, list);
      if (!this.batchTimer) this.batchTimer = setTimeout(() => void this.flushWaiting(), BATCH_MS);
    });
  }

  /** Prices read elsewhere (e.g. a page of markets): shared with every element. */
  seed(prices: Prices[]): void {
    for (const p of prices) this.deliver(p, false);
  }

  /**
   * Follow a market's prices; returns an unsubscribe function. `onTrade` / `onBook` also join the
   * market's own room (only the market page needs those).
   */
  subscribe(marketId: string, onPrices: (p: Prices) => void, extra: { onTrade?: TradeFn; onBook?: BookFn } = {}): () => void {
    if (!UUID.test(marketId)) return () => {};
    let sub = this.subs.get(marketId);
    if (!sub) {
      sub = { prices: new Set(), trades: new Set(), book: new Set(), joined: false };
      this.subs.set(marketId, sub);
    }
    sub.prices.add(onPrices);
    if (extra.onTrade) sub.trades.add(extra.onTrade);
    if (extra.onBook) sub.book.add(extra.onBook);
    const known = this.last.get(marketId);
    if (known) onPrices(known.prices);
    else void this.get(marketId).catch(() => undefined); // delivered to every subscriber
    if (this.canStream) {
      this.ensureSocket();
      if (this.socket?.connected && this.needsRoom(sub) && !sub.joined) this.join(marketId);
    }
    this.schedulePoll(this.o.pollMs ?? 10_000);
    return () => {
      const s = this.subs.get(marketId);
      if (!s) return;
      s.prices.delete(onPrices);
      if (extra.onTrade) s.trades.delete(extra.onTrade);
      if (extra.onBook) s.book.delete(extra.onBook);
      if (s.joined && !this.needsRoom(s)) {
        s.joined = false;
        this.socket?.emit('unsubscribe', { marketId });
      }
      if (s.prices.size === 0 && s.trades.size === 0 && s.book.size === 0) {
        this.subs.delete(marketId);
        if (this.subs.size === 0) this.closeSocket();
      }
    };
  }

  /** Stops everything (tests, page teardown). */
  close(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.batchTimer) clearTimeout(this.batchTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.pollTimer = this.batchTimer = this.tickTimer = null;
    this.tickListeners.clear();
    this.subs.clear();
    this.closeSocket();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
  }

  private isLive(marketId: string): boolean {
    return this.allLive || !!this.subs.get(marketId)?.joined;
  }

  private needsRoom(s: Sub): boolean {
    return s.trades.size > 0 || s.book.size > 0;
  }

  private deliver(p: Prices, live: boolean): void {
    if (!p?.marketId) return;
    const prev = this.last.get(p.marketId)?.prices;
    // The stream carries no 1h / 1d change: keep the ones the bulk read had.
    const merged: Prices = live && prev ? mergeChanges(p, prev) : p;
    this.last.set(p.marketId, { prices: merged, at: Date.now() });
    if (this.last.size > 2_000) {
      const cut = Date.now() - 60_000;
      for (const [id, v] of this.last) if (v.at < cut && !this.subs.has(id)) this.last.delete(id);
    }
    this.subs.get(p.marketId)?.prices.forEach((fn) => fn(merged));
    const w = this.waiting.get(p.marketId);
    if (w) {
      this.waiting.delete(p.marketId);
      w.forEach((x) => x.resolve(merged));
    }
  }

  private async flushWaiting(): Promise<void> {
    this.batchTimer = null;
    const ids = [...this.waiting.keys()];
    for (let i = 0; i < ids.length; i += BULK) {
      const chunk = ids.slice(i, i + BULK);
      try {
        const { prices } = await this.api.pricesMany(chunk);
        for (const p of prices) this.deliver(p, false);
        // ids the partner does not own (or that do not exist) come back without a row
        for (const id of chunk) {
          const w = this.waiting.get(id);
          if (w) {
            this.waiting.delete(id);
            w.forEach((x) => x.reject(new Error('not found')));
          }
        }
      } catch (err) {
        for (const id of chunk) {
          const w = this.waiting.get(id);
          this.waiting.delete(id);
          w?.forEach((x) => x.reject(err));
        }
      }
    }
  }

  // ------------------------------------------------------------------ socket

  private ensureSocket(): void {
    if (this.socket || this.gaveUp || !this.o.io || !this.o.publishableKey) return;
    const base = (this.o.url || DEFAULT_STREAM_URL).replace(/\/+$/, '');
    const max = this.maxFailures;
    const socket = this.o.io(`${base}/partner`, {
      path: '/v1/stream/',
      transports: ['websocket'],
      query: { key: this.o.publishableKey },
      // The stream limits handshakes per IP: back off (2 s, 4 s, 8 s … up to 30 s, with jitter)
      // and stop after a few attempts; prices keep coming by polling meanwhile.
      reconnection: true,
      reconnectionAttempts: Math.max(0, max - 1),
      reconnectionDelay: 2_000,
      reconnectionDelayMax: 30_000,
      randomizationFactor: 0.5,
    });
    this.socket = socket;
    socket.on('connect', () => {
      this.failures = 0;
      socket.emit('subscribe', { all: true }, (ack: { ok: boolean } | undefined) => {
        if (this.socket !== socket || !ack?.ok) return;
        this.allLive = true;
        this.setMode('live');
        // what changed while the socket was down
        const stale = [...this.subs.keys()];
        if (stale.length) for (const id of stale) void this.get(id).catch(() => undefined);
      });
      for (const [id, s] of this.subs) if (this.needsRoom(s)) this.join(id);
    });
    socket.on('price', (p: Prices) => this.deliver(p, true));
    socket.on('trade', (t: PublicTrade) => this.subs.get(t?.marketId)?.trades.forEach((fn) => fn(t)));
    socket.on('book', (b: BookSignal) => this.subs.get(b?.marketId)?.book.forEach((fn) => fn(b)));
    const down = () => {
      const wasLive = this.allLive || [...this.subs.values()].some((s) => s.joined);
      this.allLive = false;
      for (const s of this.subs.values()) s.joined = false;
      this.setMode(this.idleMode);
      // Catch up once when live prices stop; repeated failures do not each trigger a read.
      if (wasLive) this.schedulePoll(0);
      else this.schedulePoll(this.pollMs);
    };
    socket.on('disconnect', (reason: string) => {
      if (this.socket !== socket) return;
      down();
      // The server closes sockets at the end of their lifetime; socket.io does not reconnect
      // after a server-side close by itself.
      if (reason === 'io server disconnect') setTimeout(() => this.socket === socket && socket.connect?.(), 2_000);
    });
    socket.on('connect_error', (err: unknown) => {
      if (this.socket !== socket) return;
      down();
      this.failures++;
      const msg = String((err as { message?: unknown } | null)?.message ?? err ?? '');
      // A key the stream refuses (wrong key, origin not allowed) will not work on a retry.
      const refused = /key|unauthori[sz]ed|forbidden|origin|not allowed/i.test(msg);
      if (refused || this.failures >= max) this.giveUp(refused ? `the stream refused the connection (${msg})` : `could not connect to ${base} after ${this.failures} attempts`);
    });
    socket.on('stream.error', () => this.socket === socket && down());
  }

  private get maxFailures(): number {
    return Math.max(1, Math.floor(this.o.maxFailures ?? 4));
  }

  /** Stops trying the stream for this configuration; prices keep coming by polling. */
  private giveUp(why: string): void {
    this.gaveUp = true;
    this.closeSocket();
    this.schedulePoll(this.pollMs);
    if (!this.warned) {
      this.warned = true;
      const poll = this.pollMs > 0 ? `polling every ${Math.round(this.pollMs / 1000)} s instead` : 'polling is off, prices load once';
      console.warn(`[predyx] live prices unavailable: ${why}; ${poll}.`);
    }
  }

  /** Tries the live stream again after it was given up (e.g. after the network came back). */
  reconnect(): void {
    if (!this.gaveUp) return;
    this.gaveUp = false;
    this.failures = 0;
    if (this.subs.size && this.canStream) {
      this.ensureSocket();
      this.setMode(this.idleMode);
    }
  }

  private join(marketId: string): void {
    const socket = this.socket;
    if (!socket) return;
    socket.emit('subscribe', { marketId }, (ack: { ok: boolean; prices?: Prices; error?: string } | undefined) => {
      const s = this.subs.get(marketId);
      if (!s) return;
      if (ack?.ok) {
        s.joined = true;
        if (ack.prices) this.deliver(ack.prices, false);
        this.setMode('live');
      }
      // not_found / too_many_subscriptions: prices still come from the partner-wide feed or polling.
    });
  }

  private closeSocket(): void {
    // Drop the reference first: disconnect() fires 'disconnect' synchronously.
    const socket = this.socket;
    this.socket = null;
    this.allLive = false;
    socket?.disconnect();
    this.setMode(this.idleMode);
  }

  /** Mode while nothing is live on the socket. */
  private get idleMode(): FeedMode {
    return this.canStream || (this.o.pollMs ?? 10_000) > 0 ? 'polling' : 'off';
  }

  private setMode(m: FeedMode): void {
    if (m === this.currentMode) return;
    this.currentMode = m;
    this.modeListeners.forEach((fn) => fn(m));
  }

  // ------------------------------------------------------------------ polling

  /** One timer for every followed market that is not live: polled together in bulk. */
  private schedulePoll(delay: number): void {
    const every = this.o.pollMs ?? 10_000;
    if (every <= 0) return;
    if (this.pollTimer) {
      if (delay > 0) return; // already scheduled
      clearTimeout(this.pollTimer);
    }
    this.pollTimer = setTimeout(async () => {
      this.pollTimer = null;
      const ids = [...this.subs.keys()].filter((id) => !this.isLive(id));
      if (!ids.length) return;
      if (typeof document === 'undefined' || !document.hidden) {
        for (let i = 0; i < ids.length; i += BULK) {
          try {
            const { prices } = await this.api.pricesMany(ids.slice(i, i + BULK));
            for (const p of prices) if (!this.isLive(p.marketId)) this.deliver(p, false);
          } catch {
            // Keep the last prices on screen; the next poll may succeed.
          }
        }
      }
      this.schedulePoll(every);
    }, delay);
  }
}

function mergeChanges(live: Prices, prev: Prices): Prices {
  const before = new Map(prev.outcomes.map((o) => [o.outcomeId, o]));
  return {
    ...prev,
    ...live,
    volumeSats: live.volumeSats ?? prev.volumeSats,
    traderCount: live.traderCount ?? prev.traderCount,
    outcomes: live.outcomes.map((o) => {
      const b = before.get(o.outcomeId);
      return b ? { change1h: b.change1h, change1d: b.change1d, high1d: b.high1d, low1d: b.low1d, ...o } : o;
    }),
  };
}
