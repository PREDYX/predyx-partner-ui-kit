import { describe, expect, it, vi } from 'vitest';
// The real SDK handler (not the package entry: vite.config aliases that to display-unit.ts).
import { createHandler } from '../../partner-sdk/src/handler.ts';
import { PredyxApiError } from '../../partner-sdk/src/errors.ts';
import { buildUrl, KitError, newIdempotencyKey, PredyxApi } from '../src/core/api.ts';

const M1 = '11111111-1111-4111-8111-111111111111';

interface Call {
  op: string;
  args: unknown[];
}

/** A PredyxClient stand-in: records what the handler asks the bridge for. */
function fakeClient(calls: Call[], fail?: (op: string) => unknown) {
  const op =
    (name: string, result: (...a: any[]) => unknown) =>
    async (...args: unknown[]) => {
      calls.push({ op: name, args });
      const err = fail?.(name);
      if (err) throw err;
      return result(...args);
    };
  return {
    markets: {
      list: op('markets.list', () => ({ markets: [], nextCursor: null })),
      get: op('markets.get', (id: string) => ({ marketId: id, title: 'M' })),
      prices: op('markets.prices', (id: string) => ({ marketId: id, outcomes: [], updatedAt: null })),
      chart: op('markets.chart', (id: string, period: string) => ({ marketId: id, period, points: [] })),
      orderbook: op('markets.orderbook', (id: string, outcomeId: string) => ({ marketId: id, outcomeId, bids: [], asks: [], sequence: 1 })),
    },
    users: {
      get: op('users.get', (id: string) => ({ externalUserId: id, availableSats: '1000', lockedSats: '0' })),
      positions: op('users.positions', () => ({ positions: [] })),
      orders: op('users.orders', () => ({ orders: [] })),
    },
    trades: { create: op('trades.create', (body: unknown) => ({ accepted: true, order: { orderId: 'o1', status: 'filled', body } })) },
    orders: {
      create: op('orders.create', () => ({ accepted: true, order: { orderId: 'o2', status: 'open' } })),
      cancel: op('orders.cancel', (orderId: string) => ({ orderId, cancelled: true, refundSats: '5' })),
    },
  };
}

/**
 * A partner backend in a fetch function: the SDK's createHandler mounted at /predyx, the user
 * taken from a cookie the way a partner's session would be.
 */
function fakeBackend(o: { userId?: string | null; allowTrading?: boolean; fail?: (op: string) => unknown } = {}) {
  const calls: Call[] = [];
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const handle = createHandler({
    client: fakeClient(calls, o.fail) as never,
    getUserId: () => (o.userId === undefined ? 'user-1' : o.userId),
    allowTrading: o.allowTrading,
  });
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'https://partner.example');
    requests.push({ url: String(input), init });
    expect(url.pathname.startsWith('/predyx/')).toBe(true);
    const query: Record<string, string> = {};
    for (const [k, v] of url.searchParams) if (!(k in query)) query[k] = v;
    const r = await handle({
      method: init.method ?? 'GET',
      path: url.pathname.slice('/predyx'.length),
      query,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      headers: init.headers as Record<string, string>,
    });
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  });
  const api = new PredyxApi({ fetch: fetchFn as typeof fetch, sleep: async () => {} });
  return { api, calls, requests, fetchFn };
}

describe('PredyxApi against the SDK handler', () => {
  it('reads markets, prices, chart and order book through /predyx', async () => {
    const { api, calls, requests } = fakeBackend();
    await api.markets({ status: 'open', limit: 20, cursor: 'abc' });
    await api.market(M1);
    await api.prices(M1);
    await api.chart(M1, '1w');
    await api.orderbook(M1, 'out-1');
    expect(requests.map((r) => r.url)).toEqual([
      '/predyx/markets?status=open&limit=20&cursor=abc',
      `/predyx/markets/${M1}`,
      `/predyx/markets/${M1}/prices`,
      `/predyx/markets/${M1}/chart?period=1w`,
      `/predyx/markets/${M1}/orderbook?outcomeId=out-1`,
    ]);
    expect(calls.map((c) => c.op)).toEqual(['markets.list', 'markets.get', 'markets.prices', 'markets.chart', 'markets.orderbook']);
    expect(calls[0]!.args[0]).toEqual({ status: 'open', limit: 20, cursor: 'abc' });
    expect(calls[3]!.args).toEqual([M1, '1w']);
    // Same-origin cookies carry the partner's session; no key or user id leaves the browser.
    for (const r of requests) {
      expect(r.init.credentials).toBe('same-origin');
      expect(JSON.stringify(r.init.headers)).not.toMatch(/key_|pk_|authorization/i);
    }
  });

  it('reads the signed-in user; the handler, not the browser, picks the user', async () => {
    const { api, calls } = fakeBackend({ userId: 'u-42' });
    const me = await api.me();
    expect(me.externalUserId).toBe('u-42');
    await api.positions({ status: 'open', limit: 100 });
    await api.orders(M1);
    expect(calls.map((c) => [c.op, c.args[0]])).toEqual([
      ['users.get', 'u-42'],
      ['users.positions', 'u-42'],
      ['users.orders', 'u-42'],
    ]);
  });

  it('turns 401 not_signed_in into KitError.isAuth', async () => {
    const { api } = fakeBackend({ userId: null });
    const err = await api.me().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KitError);
    expect((err as KitError).isAuth).toBe(true);
    expect((err as KitError).code).toBe('not_signed_in');
  });

  it('sends market orders with an Idempotency-Key; the handler adds externalUserId', async () => {
    const { api, calls, requests } = fakeBackend();
    const r = await api.trade({ marketId: M1, outcomeId: 'o', side: 'buy', amountSats: '1500', maxSlippageBps: 100 }, 'kit-abcdefgh');
    expect(r.accepted).toBe(true);
    const req = requests[0]!;
    expect(req.url).toBe('/predyx/trades');
    expect(req.init.method).toBe('POST');
    expect((req.init.headers as Record<string, string>)['idempotency-key']).toBe('kit-abcdefgh');
    expect(calls[0]!.args[0]).toEqual({ marketId: M1, outcomeId: 'o', side: 'buy', amountSats: '1500', maxSlippageBps: 100, externalUserId: 'user-1' });
    expect(calls[0]!.args[1]).toEqual({ idempotencyKey: 'kit-abcdefgh' });
  });

  it('places limit orders and cancels them', async () => {
    const { api, calls, requests } = fakeBackend();
    await api.order({ marketId: M1, outcomeId: 'o', side: 'sell', type: 'limit', shares: 3, price: 0.4 });
    const c = await api.cancel('ord-1');
    expect(c).toEqual({ orderId: 'ord-1', cancelled: true, refundSats: '5' });
    expect(requests.map((r) => `${r.init.method} ${r.url}`)).toEqual(['POST /predyx/orders', 'DELETE /predyx/orders/ord-1']);
    expect(calls[1]).toEqual({ op: 'orders.cancel', args: ['ord-1', 'user-1'] });
    expect(newIdempotencyKey()).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
  });

  it('trading switched off on the server reads as 404 not_found', async () => {
    const { api } = fakeBackend({ allowTrading: false });
    const err = (await api.trade({ marketId: M1, outcomeId: 'o', side: 'sell', shares: 1 }).catch((e: unknown) => e)) as KitError;
    expect(err.status).toBe(404);
    expect(err.code).toBe('not_found');
  });

  it('passes the bridge error code and message through', async () => {
    const { api } = fakeBackend({ fail: (op) => (op === 'trades.create' ? new PredyxApiError(422, { code: 'INSUFFICIENT_BALANCE', message: 'not enough' }, 'r1') : null) });
    const err = (await api.trade({ marketId: M1, outcomeId: 'o', side: 'buy', amountSats: '1' }).catch((e: unknown) => e)) as KitError;
    expect([err.status, err.code, err.serverMessage]).toEqual([422, 'INSUFFICIENT_BALANCE', 'not enough']);
    expect(err.isRetryable).toBe(false);
  });

  it('retries reads after a 502, and writes only with the same key', async () => {
    let n = 0;
    const { api, fetchFn, requests } = fakeBackend({ fail: (op) => (op.startsWith('markets.prices') || op === 'trades.create') && n++ < 1 ? new Error('boom') : null });
    await expect(api.prices(M1)).resolves.toMatchObject({ marketId: M1 });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    n = 0;
    await api.trade({ marketId: M1, outcomeId: 'o', side: 'buy', amountSats: '1' }, 'kit-same-key');
    const keys = requests.slice(2).map((r) => (r.init.headers as Record<string, string>)['idempotency-key']);
    expect(keys).toEqual(['kit-same-key', 'kit-same-key']);
  });

  it('shares one request between identical concurrent reads', async () => {
    const { api, fetchFn } = fakeBackend();
    await Promise.all([api.prices(M1), api.prices(M1), api.market(M1)]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('maps network failures and non-JSON answers', async () => {
    const down = new PredyxApi({ fetch: (async () => Promise.reject(new TypeError('offline'))) as typeof fetch, retries: 0 });
    const e1 = (await down.me().catch((e: unknown) => e)) as KitError;
    expect([e1.status, e1.code, e1.isNetwork]).toEqual([0, 'network', true]);
    const html = new PredyxApi({ fetch: (async () => new Response('<html>', { status: 200 })) as typeof fetch });
    const e2 = (await html.me().catch((e: unknown) => e)) as KitError;
    expect(e2.code).toBe('bad_response');
  });

  it('times out a hanging request', async () => {
    const hang = new PredyxApi({
      retries: 0,
      timeoutMs: 20,
      fetch: ((_u: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))) as typeof fetch,
    });
    const e = (await hang.me().catch((x: unknown) => x)) as KitError;
    expect(e.code).toBe('timeout');
  });

  it('builds URLs under the mount point', () => {
    expect(buildUrl('/predyx/', '/markets', { status: 'open', limit: undefined, cursor: '' })).toBe('/predyx/markets?status=open');
    expect(buildUrl('https://api.partner.example/predyx', 'me', { q: 'a b&c' })).toBe('https://api.partner.example/predyx/me?q=a%20b%26c');
    expect(new PredyxApi().baseUrl).toBe('/predyx');
  });
});
