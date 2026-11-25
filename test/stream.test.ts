import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PredyxApi } from '../src/core/api.ts';
import { DEFAULT_STREAM_URL, PriceFeed, type IoLike, type SocketLike } from '../src/core/stream.ts';
import type { Prices } from '../src/core/types.ts';

const KEY = 'pub_0123456789abcdef01234567';
const M1 = '11111111-1111-4111-8111-111111111111';
const M2 = '22222222-2222-4222-8222-222222222222';

const prices = (marketId: string, price: number): Prices => ({ marketId, outcomes: [{ outcomeId: 'o1', price }], updatedAt: null });

type Ack = (r: unknown) => void;

/** In-memory stand-in for a socket.io-client Socket. */
class FakeSocket implements SocketLike {
  connected = false;
  readonly handlers = new Map<string, Array<(...a: any[]) => void>>();
  readonly emitted: Array<{ event: string; payload: any; ack?: Ack }> = [];
  connectCalls = 0;
  disconnectCalls = 0;
  /** How the fake server answers `subscribe`; null leaves the ack pending. */
  answer: ((marketId: string) => unknown) | null = (marketId) => ({ ok: true, prices: prices(marketId, 0.5) });

  on(event: string, fn: (...a: any[]) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  }
  emit(event: string, payload?: any, ack?: Ack) {
    this.emitted.push({ event, payload, ack });
    if (event === 'subscribe' && ack && this.answer) ack(this.answer(payload.marketId));
    return this;
  }
  connect() {
    this.connectCalls++;
    return this;
  }
  disconnect() {
    this.disconnectCalls++;
    this.connected = false;
    return this;
  }
  /** Server side: fire an event at the client. */
  fire(event: string, ...args: any[]) {
    for (const fn of this.handlers.get(event) ?? []) fn(...args);
  }
  serverConnect() {
    this.connected = true;
    this.fire('connect');
  }
  serverDisconnect(reason: string) {
    this.connected = false;
    this.fire('disconnect', reason);
  }
  subscribes(marketId?: string) {
    return this.emitted.filter((e) => e.event === 'subscribe' && (!marketId || e.payload.marketId === marketId));
  }
}

function setup(o: { pollMs?: number; url?: string; key?: string } = {}) {
  const sockets: FakeSocket[] = [];
  const calls: Array<{ url: string; opts: Record<string, unknown> }> = [];
  const io: IoLike = (url, opts) => {
    calls.push({ url, opts });
    const s = new FakeSocket();
    sockets.push(s);
    return s;
  };
  let n = 0;
  const api = { prices: vi.fn(async (id: string) => prices(id, 0.1 + 0.01 * ++n)) } as unknown as PredyxApi & { prices: ReturnType<typeof vi.fn> };
  const feed = new PriceFeed(api, { publishableKey: o.key ?? KEY, io, pollMs: o.pollMs ?? 1_000, url: o.url });
  return { feed, api, sockets, calls };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('PriceFeed: socket', () => {
  it('connects to stream.predyx.com by default with the §6 options', () => {
    const { feed, calls } = setup();
    feed.subscribe(M1, () => {});
    expect(DEFAULT_STREAM_URL).toBe('https://stream.predyx.com');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://stream.predyx.com/partner');
    expect(calls[0]!.opts).toMatchObject({ path: '/v1/stream/', transports: ['websocket'], query: { key: KEY } });
    feed.close();
  });

  it('uses a configured origin (trailing slash trimmed)', () => {
    const { feed, calls } = setup({ url: 'http://localhost:5173/' });
    feed.subscribe(M1, () => {});
    expect(calls[0]!.url).toBe('http://localhost:5173/partner');
    feed.close();
  });

  it('does not open a socket for a malformed key and falls back to polling', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { feed, calls, api } = setup({ key: 'pub_nothex' });
    const seen: number[] = [];
    feed.subscribe(M1, (p) => seen.push(p.outcomes[0]!.price!));
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.prices).toHaveBeenCalledWith(M1);
    expect(seen).toHaveLength(1);
    expect(warn).toHaveBeenCalled();
    feed.close();
    warn.mockRestore();
  });

  it('subscribes on connect, goes live, delivers the ack snapshot and server events', () => {
    const { feed, sockets, api } = setup();
    const modes: string[] = [];
    feed.onMode((m) => modes.push(m));
    const seen: Prices[] = [];
    const trades: unknown[] = [];
    const books: unknown[] = [];
    feed.subscribe(M1, (p) => seen.push(p), { onTrade: (t) => trades.push(t), onBook: (b) => books.push(b) });
    const s = sockets[0]!;
    expect(s.subscribes()).toHaveLength(0); // not connected yet
    s.serverConnect();
    expect(s.subscribes(M1)).toHaveLength(1);
    expect(feed.mode).toBe('live');
    expect(modes).toEqual(['live']);
    expect(seen.map((p) => p.outcomes[0]!.price)).toEqual([0.5]);

    s.fire('price', prices(M1, 0.6));
    s.fire('price', prices(M2, 0.9)); // not subscribed: ignored
    s.fire('trade', { marketId: M1, tradeId: 't1' });
    s.fire('book', { marketId: M1, outcomeId: 'o1', sequence: 3 });
    expect(seen.map((p) => p.outcomes[0]!.price)).toEqual([0.5, 0.6]);
    expect(trades).toHaveLength(1);
    expect(books).toHaveLength(1);

    // Live markets are not polled.
    vi.advanceTimersByTime(5_000);
    expect(api.prices).not.toHaveBeenCalled();
    feed.close();
  });

  it('joins at once when the socket is already connected, one socket for many markets', () => {
    const { feed, sockets, calls } = setup();
    feed.subscribe(M1, () => {});
    sockets[0]!.serverConnect();
    feed.subscribe(M2, () => {});
    expect(calls).toHaveLength(1);
    expect(sockets[0]!.subscribes(M2)).toHaveLength(1);
    feed.close();
  });

  it('shares one server subscription between listeners of the same market', () => {
    const { feed, sockets } = setup();
    const a: Prices[] = [];
    const b: Prices[] = [];
    const offA = feed.subscribe(M1, (p) => a.push(p));
    const offB = feed.subscribe(M1, (p) => b.push(p));
    const s = sockets[0]!;
    s.serverConnect();
    expect(s.subscribes(M1)).toHaveLength(1);
    offA();
    expect(s.emitted.some((e) => e.event === 'unsubscribe')).toBe(false);
    s.fire('price', prices(M1, 0.7));
    expect(b.at(-1)!.outcomes[0]!.price).toBe(0.7);
    expect(a).toHaveLength(1); // only the ack snapshot, before offA
    offB();
    expect(s.emitted.filter((e) => e.event === 'unsubscribe').map((e) => e.payload)).toEqual([{ marketId: M1 }]);
    // Last market gone: socket closed, mode back to idle.
    expect(s.disconnectCalls).toBe(1);
    expect(feed.mode).toBe('polling');
  });

  it('keeps polling a market the stream refuses (not_found)', async () => {
    const { feed, sockets, api } = setup();
    const s = (() => {
      feed.subscribe(M1, () => {});
      return sockets[0]!;
    })();
    s.answer = () => ({ ok: false, error: 'not_found' });
    s.serverConnect();
    expect(feed.mode).toBe('polling');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.prices).toHaveBeenCalledTimes(1);
    feed.close();
  });

  it('falls back to polling on disconnect and re-subscribes on reconnect', async () => {
    const { feed, sockets, api } = setup();
    const seen: Prices[] = [];
    feed.subscribe(M1, (p) => seen.push(p));
    const s = sockets[0]!;
    s.serverConnect();
    expect(feed.mode).toBe('live');

    s.serverDisconnect('transport close');
    expect(feed.mode).toBe('polling');
    await vi.advanceTimersByTimeAsync(0); // immediate poll after the drop
    expect(api.prices).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.prices).toHaveBeenCalledTimes(2);
    // socket.io reconnects by itself after a transport close.
    expect(s.connectCalls).toBe(0);

    s.serverConnect();
    expect(s.subscribes(M1)).toHaveLength(2);
    expect(feed.mode).toBe('live');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.prices).toHaveBeenCalledTimes(2); // polling stopped again
    feed.close();
  });

  it('reconnects itself after a server-side close (socket lifetime)', async () => {
    const { feed, sockets } = setup();
    feed.subscribe(M1, () => {});
    const s = sockets[0]!;
    s.serverConnect();
    s.serverDisconnect('io server disconnect');
    expect(s.connectCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(s.connectCalls).toBe(1);
    s.serverConnect();
    expect(s.subscribes(M1)).toHaveLength(2);
    feed.close();
  });

  it('does not reconnect a socket that was closed meanwhile', async () => {
    const { feed, sockets } = setup();
    const off = feed.subscribe(M1, () => {});
    const s = sockets[0]!;
    s.serverConnect();
    s.serverDisconnect('io server disconnect');
    off();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.connectCalls).toBe(0);
  });

  it('connect_error and stream.error switch to polling', () => {
    const { feed, sockets } = setup();
    feed.subscribe(M1, () => {});
    const s = sockets[0]!;
    s.serverConnect();
    s.fire('stream.error', { error: 'rate_limited' });
    expect(feed.mode).toBe('polling');
    s.serverConnect();
    expect(feed.mode).toBe('live');
    s.fire('connect_error', new Error('invalid_key'));
    expect(feed.mode).toBe('polling');
    feed.close();
  });

  it('ignores the ack of a market unsubscribed before the answer came', () => {
    const { feed, sockets } = setup();
    const seen: Prices[] = [];
    const off = feed.subscribe(M1, (p) => seen.push(p));
    const s = sockets[0]!;
    s.answer = null;
    s.serverConnect();
    off();
    s.subscribes(M1)[0]!.ack!({ ok: true, prices: prices(M1, 0.5) });
    expect(seen).toHaveLength(0);
  });
});

describe('PriceFeed: polling', () => {
  it('polls without a stream and stops after the last unsubscribe', async () => {
    const api = { prices: vi.fn(async (id: string) => prices(id, 0.3)) } as unknown as PredyxApi & { prices: ReturnType<typeof vi.fn> };
    const feed = new PriceFeed(api, { pollMs: 1_000 });
    expect(feed.mode).toBe('polling');
    const off = feed.subscribe(M1, () => {});
    await vi.advanceTimersByTimeAsync(3_000);
    expect(api.prices).toHaveBeenCalledTimes(3);
    off();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(api.prices).toHaveBeenCalledTimes(3);
    feed.close();
  });

  it('keeps polling after a failed request', async () => {
    let fail = true;
    const api = {
      prices: vi.fn(async (id: string) => {
        if (fail) throw new Error('down');
        return prices(id, 0.3);
      }),
    } as unknown as PredyxApi & { prices: ReturnType<typeof vi.fn> };
    const feed = new PriceFeed(api, { pollMs: 1_000 });
    const seen: Prices[] = [];
    feed.subscribe(M1, (p) => seen.push(p));
    await vi.advanceTimersByTimeAsync(1_000);
    fail = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen).toHaveLength(1);
    feed.close();
  });

  it('pollMs 0 without a stream is off; invalid market ids are ignored', async () => {
    const api = { prices: vi.fn() } as unknown as PredyxApi & { prices: ReturnType<typeof vi.fn> };
    const feed = new PriceFeed(api, { pollMs: 0 });
    expect(feed.mode).toBe('off');
    feed.subscribe('../me', () => {})();
    feed.subscribe(M1, () => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.prices).not.toHaveBeenCalled();
    feed.close();
  });
});
