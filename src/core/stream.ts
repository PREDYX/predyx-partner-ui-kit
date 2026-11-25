import type { PredyxApi } from './api.js';
import type { Prices } from './types.js';

/**
 * Live public prices (partner API §6). With a publishable key (`pub_…`) and socket.io-client's
 * `io`, the browser connects straight to Predyx's read-only public stream at
 * `https://stream.predyx.com` (DEFAULT_STREAM_URL, override with `url`): namespace `/partner`,
 * path `/v1/stream/`, websocket only. Only public market data travels this way; nothing about the
 * user. Without a key, or while the socket is down, prices are polled from the partner's handler
 * (`GET /markets/:id/prices`), paused while the tab is hidden.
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
}

export interface PublicTrade {
  marketId: string;
  tradeId: string;
  side: 'buy' | 'sell';
  outcomeId: string;
  shares: number;
  price: number;
  amountSats: string;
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
  live: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/** Predyx's public price stream (behind Cloudflare, separate from the bridge API). */
export const DEFAULT_STREAM_URL = 'https://stream.predyx.com';

const KEY = /^pub_[0-9a-f]{24}$/;
const UUID = /^[0-9a-f-]{36}$/i;

export class PriceFeed {
  private readonly subs = new Map<string, Sub>();
  private socket: SocketLike | null = null;
  private readonly modeListeners = new Set<(m: FeedMode) => void>();
  private currentMode: FeedMode;
  private readonly onVisibility = () => {
    if (typeof document !== 'undefined' && !document.hidden) for (const id of this.subs.keys()) this.schedulePoll(id, 0);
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
    return !!this.o.io && !!this.o.publishableKey && KEY.test(this.o.publishableKey);
  }

  get mode(): FeedMode {
    return this.currentMode;
  }

  onMode(fn: (m: FeedMode) => void): () => void {
    this.modeListeners.add(fn);
    return () => this.modeListeners.delete(fn);
  }

  /** Price snapshots for one market; returns an unsubscribe function. */
  subscribe(marketId: string, onPrices: (p: Prices) => void, extra: { onTrade?: TradeFn; onBook?: BookFn } = {}): () => void {
    if (!UUID.test(marketId)) return () => {};
    let sub = this.subs.get(marketId);
    const isNew = !sub;
    if (!sub) {
      sub = { prices: new Set(), trades: new Set(), book: new Set(), live: false, timer: null };
      this.subs.set(marketId, sub);
    }
    sub.prices.add(onPrices);
    if (extra.onTrade) sub.trades.add(extra.onTrade);
    if (extra.onBook) sub.book.add(extra.onBook);
    if (isNew) {
      if (this.canStream) {
        this.ensureSocket();
        if (this.socket?.connected) this.join(marketId);
      }
      this.schedulePoll(marketId, this.o.pollMs ?? 10_000);
    }
    return () => {
      const s = this.subs.get(marketId);
      if (!s) return;
      s.prices.delete(onPrices);
      if (extra.onTrade) s.trades.delete(extra.onTrade);
      if (extra.onBook) s.book.delete(extra.onBook);
      if (s.prices.size === 0 && s.trades.size === 0 && s.book.size === 0) {
        if (s.timer) clearTimeout(s.timer);
        this.subs.delete(marketId);
        if (s.live) this.socket?.emit('unsubscribe', { marketId });
        if (this.subs.size === 0) this.closeSocket();
      }
    };
  }

  /** Stops everything (tests, page teardown). */
  close(): void {
    for (const s of this.subs.values()) if (s.timer) clearTimeout(s.timer);
    this.subs.clear();
    this.closeSocket();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
  }

  // ------------------------------------------------------------------ socket

  private ensureSocket(): void {
    if (this.socket || !this.o.io || !this.o.publishableKey) return;
    const base = (this.o.url || DEFAULT_STREAM_URL).replace(/\/+$/, '');
    const socket = this.o.io(`${base}/partner`, {
      path: '/v1/stream/',
      transports: ['websocket'],
      query: { key: this.o.publishableKey },
      // The stream limits handshakes per IP; keep socket.io's backoff gentle.
      reconnectionDelay: 2_000,
      reconnectionDelayMax: 30_000,
    });
    this.socket = socket;
    socket.on('connect', () => {
      for (const id of this.subs.keys()) this.join(id);
    });
    socket.on('price', (p: Prices) => this.subs.get(p?.marketId)?.prices.forEach((fn) => fn(p)));
    socket.on('trade', (t: PublicTrade) => this.subs.get(t?.marketId)?.trades.forEach((fn) => fn(t)));
    socket.on('book', (b: BookSignal) => this.subs.get(b?.marketId)?.book.forEach((fn) => fn(b)));
    const down = () => {
      for (const [id, s] of this.subs) {
        if (s.live) {
          s.live = false;
          this.schedulePoll(id, 0);
        }
      }
      this.setMode('polling');
    };
    socket.on('disconnect', (reason: string) => {
      down();
      // The server closes sockets at the end of their lifetime; socket.io does not reconnect
      // after a server-side close by itself.
      if (reason === 'io server disconnect') setTimeout(() => this.socket === socket && socket.connect?.(), 2_000);
    });
    socket.on('connect_error', down);
    socket.on('stream.error', down);
  }

  private join(marketId: string): void {
    const socket = this.socket;
    if (!socket) return;
    socket.emit('subscribe', { marketId }, (ack: { ok: boolean; prices?: Prices; error?: string } | undefined) => {
      const s = this.subs.get(marketId);
      if (!s) return;
      if (ack?.ok) {
        s.live = true;
        if (s.timer) clearTimeout(s.timer);
        s.timer = null;
        if (ack.prices) s.prices.forEach((fn) => fn(ack.prices!));
        this.setMode('live');
      }
      // not_found / too_many_subscriptions: keep polling this market.
    });
  }

  private closeSocket(): void {
    // Drop the reference first: disconnect() fires 'disconnect' synchronously.
    const socket = this.socket;
    this.socket = null;
    socket?.disconnect();
    this.setMode(this.idleMode);
  }

  /** Mode while no market is live on the socket. */
  private get idleMode(): FeedMode {
    return this.canStream || (this.o.pollMs ?? 10_000) > 0 ? 'polling' : 'off';
  }

  private setMode(m: FeedMode): void {
    if (m === this.currentMode) return;
    this.currentMode = m;
    this.modeListeners.forEach((fn) => fn(m));
  }

  // ------------------------------------------------------------------ polling

  private schedulePoll(marketId: string, delay: number): void {
    const every = this.o.pollMs ?? 10_000;
    const s = this.subs.get(marketId);
    if (!s || s.live || every <= 0) return;
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(async () => {
      const cur = this.subs.get(marketId);
      if (!cur || cur.live) return;
      if (typeof document === 'undefined' || !document.hidden) {
        try {
          const p = await this.api.prices(marketId);
          const now = this.subs.get(marketId);
          if (now && !now.live) now.prices.forEach((fn) => fn(p));
        } catch {
          // Keep the last prices on screen; the next poll may succeed.
        }
      }
      this.schedulePoll(marketId, every);
    }, delay);
  }
}
