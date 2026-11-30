import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PredyxApi } from '../src/core/api.ts';
import { DEFAULT_STREAM_URL, PriceFeed, type IoLike, type SocketLike } from '../src/core/stream.ts';
import type { Prices } from '../src/core/types.ts';

const KEY = 'pub_0123456789abcdef01234567';
const M1 = '11111111-1111-4111-8111-111111111111';
const M2 = '22222222-2222-4222-8222-222222222222';
const ids = (n: number) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);

const prices = (marketId: string, price: number, extra: Partial<Prices['outcomes'][number]> = {}): Prices => ({
  marketId,
  outcomes: [{ outcomeId: 'o1', price, ...extra }],
  updatedAt: null,
});

type Ack = (r: unknown) => void;

/** In-memory stand-in for a socket.io-client Socket. */
class FakeSocket implements SocketLike {
  connected = false;
  readonly handlers = new Map<string, Array<(...a: any[]) => void>>();
  readonly emitted: Array<{ event: string; payload: any; ack?: Ack }> = [];
  connectCalls = 0;
  disconnectCalls = 0;
  /** How the fake server answers `subscribe`; null leaves the ack pending. */
  answer: ((payload: any) => unknown) | null = (p) => (p.all ? { ok: true, all: true } : { ok: true, prices: prices(p.marketId, 0.5) });

  on(event: string, fn: (...a: any[]) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  }
  emit(event: string, payload?: any, ack?: Ack) {
    this.emitted.push({ event, payload, ack });
    if (event === 'subscribe' && ack && this.answer) ack(this.answer(payload));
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
  subscribes(filter: (p: any) => boolean = () => true) {
    return this.emitted.filter((e) => e.event === 'subscribe' && filter(e.payload));
  }
}

function setup(o: { pollMs?: number; url?: string; key?: string | null } = {}) {
  const sockets: FakeSocket[] = [];
  const calls: Array<{ url: string; opts: Record<string, unknown> }> = [];
  const io: IoLike = (url, opts) => {
    calls.push({ url, opts });
    const s = new FakeSocket();
    sockets.push(s);
    return s;
  };
  let n = 0;
  const api = {
    pricesMany: vi.fn(async (list: string[]) => ({ prices: list.map((id) => prices(id, 0.1 + 0.01 * ++n, { change1d: 0.02 })) })),
  } as unknown as PredyxApi & { pricesMany: ReturnType<typeof vi.fn> };
  const feed = new PriceFeed(api, { publishableKey: o.key === null ? undefined : o.key ?? KEY, io, pollMs: o.pollMs ?? 1_000, url: o.url });
  return { feed, api, sockets, calls };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('PriceFeed: bulk start (one request for many cards)', () => {
  it('cards that mount together share one GET /prices?marketIds=', async () => {
    const { feed, api } = setup({ key: null, pollMs: 0 });
    const seen: Record<string, number | null> = {};
    for (const id of [M1, M2]) feed.subscribe(id, (p) => (seen[id] = p.outcomes[0]!.price));
    await vi.advanceTimersByTimeAsync(30);
    expect(api.pricesMany).toHaveBeenCalledTimes(1);
    expect(api.pricesMany.mock.calls[0]![0]).toEqual([M1, M2]);
    expect(seen[M1]).not.toBeNull();
    expect(seen[M2]).not.toBeNull();
    feed.close();
  });

  it('more than 50 markets: one request per 50', async () => {
    const { feed, api } = setup({ key: null, pollMs: 0 });
    for (const id of ids(120)) feed.subscribe(id, () => {});
    await vi.advanceTimersByTimeAsync(30);
    expect(api.pricesMany.mock.calls.map((c) => (c[0] as string[]).length)).toEqual([50, 50, 20]);
    feed.close();
  });

  it('get() answers from the feed while fresh, and a market the partner does not own rejects', async () => {
    const { feed, api } = setup({ key: null, pollMs: 0 });
    api.pricesMany.mockImplementationOnce(async (list: string[]) => ({ prices: list.filter((x) => x === M1).map((id) => prices(id, 0.4)) }));
    const a = feed.get(M1);
    const b = feed.get(M2).then(() => null, (e: Error) => e);
    await vi.advanceTimersByTimeAsync(30);
    expect((await a).outcomes[0]!.price).toBe(0.4);
    expect(String(await b)).toMatch(/not found/);
    expect((await feed.get(M1)).outcomes[0]!.price).toBe(0.4); // cached, no request
    expect(api.pricesMany).toHaveBeenCalledTimes(1);
    feed.close();
  });
});

describe('PriceFeed: socket (one subscription for the whole partner)', () => {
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

  it('many cards: one socket, one `all` subscription, no per-market subscriptions; live prices reach the cards', async () => {
    const { feed, sockets } = setup();
    const got: number[] = [];
    for (const id of ids(80)) feed.subscribe(id, (p) => got.push(p.outcomes[0]!.price ?? -1));
    expect(sockets).toHaveLength(1);
    sockets[0]!.serverConnect();
    expect(sockets[0]!.subscribes()).toHaveLength(1);
    expect(sockets[0]!.subscribes()[0]!.payload).toEqual({ all: true });
    expect(feed.mode).toBe('live');
    got.length = 0;
    sockets[0]!.fire('price', prices(ids(80)[3]!, 0.77));
    expect(got).toEqual([0.77]);
    feed.close();
  });

  it('the market page (trades / book) also joins its own room; leaving it leaves the room', () => {
    const { feed, sockets } = setup();
    const trades: unknown[] = [];
    const off = feed.subscribe(M1, () => {}, { onTrade: (t) => trades.push(t) });
    feed.subscribe(M2, () => {});
    sockets[0]!.serverConnect();
    expect(sockets[0]!.subscribes((p) => p.marketId === M1)).toHaveLength(1);
    expect(sockets[0]!.subscribes((p) => p.marketId === M2)).toHaveLength(0);
    sockets[0]!.fire('trade', { marketId: M1, tradeId: 't' });
    expect(trades).toHaveLength(1);
    off();
    expect(sockets[0]!.emitted.some((e) => e.event === 'unsubscribe' && e.payload.marketId === M1)).toBe(true);
    feed.close();
  });

  it('a live price keeps the 1 h / 1 d change the bulk read had, and carries volume and traders', async () => {
    const { feed, sockets } = setup();
    let last: Prices | null = null;
    feed.subscribe(M1, (p) => (last = p));
    await vi.advanceTimersByTimeAsync(30);
    expect(last!.outcomes[0]!.change1d).toBe(0.02);
    sockets[0]!.serverConnect();
    sockets[0]!.fire('price', { ...prices(M1, 0.6), volumeSats: '1200', traderCount: 4 });
    expect(last!.outcomes[0]).toMatchObject({ price: 0.6, change1d: 0.02 });
    expect(last).toMatchObject({ volumeSats: '1200', traderCount: 4 });
    feed.close();
  });

  it('falls back to bulk polling on disconnect, and is live again on reconnect', async () => {
    const { feed, api, sockets } = setup({ pollMs: 1_000 });
    feed.subscribe(M1, () => {});
    feed.subscribe(M2, () => {});
    await vi.advanceTimersByTimeAsync(30);
    sockets[0]!.serverConnect();
    api.pricesMany.mockClear();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(api.pricesMany).not.toHaveBeenCalled(); // live: no polling
    sockets[0]!.serverDisconnect('transport close');
    expect(feed.mode).toBe('polling');
    await vi.advanceTimersByTimeAsync(10);
    expect(api.pricesMany).toHaveBeenCalledTimes(1);
    expect(api.pricesMany.mock.calls[0]![0]).toEqual([M1, M2]); // both markets in one request
    sockets[0]!.serverConnect();
    expect(feed.mode).toBe('live');
    feed.close();
  });

  it('reconnects itself after a server-side close (socket lifetime)', async () => {
    const { feed, sockets } = setup();
    feed.subscribe(M1, () => {});
    sockets[0]!.serverConnect();
    sockets[0]!.serverDisconnect('io server disconnect');
    await vi.advanceTimersByTimeAsync(2_100);
    expect(sockets[0]!.connectCalls).toBe(1);
    feed.close();
  });

  it('connect_error and stream.error switch to polling', () => {
    const { feed, sockets } = setup();
    feed.subscribe(M1, () => {});
    sockets[0]!.serverConnect();
    sockets[0]!.fire('connect_error', new Error('x'));
    expect(feed.mode).toBe('polling');
    sockets[0]!.serverConnect();
    sockets[0]!.fire('stream.error', { error: 'rate_limited' });
    expect(feed.mode).toBe('polling');
    feed.close();
  });

  it('backs off, stops after a few failed attempts, keeps polling and warns once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { feed, sockets, api, calls } = setup({ pollMs: 1_000 });
    feed.subscribe(M1, () => {});
    feed.subscribe(M2, () => {});
    expect(calls[0]!.opts).toMatchObject({ reconnection: true, reconnectionAttempts: 3, reconnectionDelay: 2_000, reconnectionDelayMax: 30_000 });
    await vi.advanceTimersByTimeAsync(30);
    api.pricesMany.mockClear();
    for (let i = 0; i < 4; i++) sockets[0]!.fire('connect_error', new Error('websocket error'));
    // failures do not each cause a burst of price reads
    expect(api.pricesMany).not.toHaveBeenCalled();
    expect(sockets[0]!.disconnectCalls).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/polling every 1 s/);
    expect(feed.mode).toBe('polling');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(api.pricesMany.mock.calls.length).toBeGreaterThanOrEqual(2);
    // a new subscriber does not open the stream again
    feed.subscribe(ids(1)[0]!, () => {});
    expect(sockets).toHaveLength(1);
    // more errors from the dead socket stay silent
    sockets[0]!.fire('connect_error', new Error('websocket error'));
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    feed.close();
  });

  it('a refused key stops at once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { feed, sockets } = setup();
    feed.subscribe(M1, () => {});
    sockets[0]!.fire('connect_error', new Error('invalid_key'));
    expect(sockets[0]!.disconnectCalls).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    feed.close();
  });

  it('reconnect() tries the stream again after giving up', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { feed, sockets } = setup();
    feed.subscribe(M1, () => {});
    sockets[0]!.fire('connect_error', new Error('invalid_key'));
    feed.reconnect();
    expect(sockets).toHaveLength(2);
    sockets[1]!.serverConnect();
    expect(feed.mode).toBe('live');
    warn.mockRestore();
    feed.close();
  });

  it('refresh() reads a market now, past the cache, and delivers it', async () => {
    const { feed, api } = setup({ key: null, pollMs: 0 });
    const got: number[] = [];
    feed.subscribe(M1, (p) => got.push(p.outcomes[0]!.price!));
    await vi.advanceTimersByTimeAsync(30);
    await feed.refresh(M1);
    expect(api.pricesMany).toHaveBeenCalledTimes(2);
    expect(got).toHaveLength(2);
    feed.close();
  });

  it('onTick runs on the polling cadence and stops with its last listener', async () => {
    const { feed } = setup({ key: null, pollMs: 1_000 });
    let n = 0;
    const off = feed.onTick(() => n++);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(n).toBe(3);
    off();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(n).toBe(3);
    feed.close();
  });

  it('a malformed key opens no socket and polls', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { feed, sockets, api } = setup({ key: 'pub_nope' });
    feed.subscribe(M1, () => {});
    expect(sockets).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(api.pricesMany).toHaveBeenCalled();
    warn.mockRestore();
    feed.close();
  });

  it('the last unsubscribe closes the socket', () => {
    const { feed, sockets } = setup();
    const off = feed.subscribe(M1, () => {});
    sockets[0]!.serverConnect();
    off();
    expect(sockets[0]!.disconnectCalls).toBe(1);
    feed.close();
  });
});

describe('PriceFeed: polling', () => {
  it('polls every followed market together and stops after the last unsubscribe', async () => {
    const { feed, api } = setup({ key: null, pollMs: 1_000 });
    const off1 = feed.subscribe(M1, () => {});
    const off2 = feed.subscribe(M2, () => {});
    await vi.advanceTimersByTimeAsync(30);
    api.pricesMany.mockClear();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.pricesMany).toHaveBeenCalledTimes(1);
    off1();
    off2();
    api.pricesMany.mockClear();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.pricesMany).not.toHaveBeenCalled();
    feed.close();
  });

  it('keeps polling after a failed request', async () => {
    const { feed, api } = setup({ key: null, pollMs: 1_000 });
    feed.subscribe(M1, () => {});
    await vi.advanceTimersByTimeAsync(30);
    api.pricesMany.mockRejectedValueOnce(new Error('down'));
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.pricesMany.mock.calls.length).toBeGreaterThanOrEqual(3);
    feed.close();
  });

  it('pollMs 0 without a stream is off; invalid market ids are ignored', async () => {
    const { feed, api } = setup({ key: null, pollMs: 0 });
    expect(feed.mode).toBe('off');
    feed.subscribe('not-a-uuid', () => {});
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.pricesMany).not.toHaveBeenCalled();
    feed.close();
  });
});
