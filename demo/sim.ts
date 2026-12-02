import { randomUUID } from 'node:crypto';
import { createTestBridge } from '@predyxcom/partner-sdk';

/**
 * Demo market simulator. The SDK's test bridge keeps balances, users and markets but does not
 * simulate prices, charts, the order book or limit/stop orders. For the demo page this wraps its
 * `fetch` and adds those on top: prices move on a random walk, a price history is generated,
 * limit and stop orders rest and fill, and the public stream gets price and trade events. User
 * balances still live in the test bridge: buying takes sats back from the user, selling and
 * refunds allocate them (both through the test bridge's own routes).
 *
 * Demo only; nothing here is how Predyx prices markets.
 */

type Side = 'buy' | 'sell';
interface SimOrder {
  orderId: string;
  userId: string;
  marketId: string;
  outcomeId: string;
  side: Side;
  type: 'limit' | 'stop';
  stopType: 'limit' | 'market' | null;
  shares: number;
  price: number | null;
  stopPrice: number | null;
  timeInForce: string;
  expiresAt: string | null;
  status: 'open' | 'pending' | 'filled' | 'cancelled' | 'rejected' | 'expired';
  filledShares: number;
  averagePrice: number | null;
  lockedSats: bigint;
  lockedShares: number;
  createdAt: string;
  rejection: { code: string; message: string } | null;
}
interface Holding {
  shares: number;
  costSats: bigint;
  boughtSats: bigint;
  soldSats: bigint;
  lastTradeAt: string;
}
type Json = Record<string, any>;
export type StreamEmit = (event: 'price' | 'trade' | 'book', payload: Json) => void;

const SATS_PER_SHARE = 1; // a winning share pays 1 sat (design §20)
const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const ceilSats = (n: number) => BigInt(Math.ceil(n - 1e-9));
const floorSats = (n: number) => BigInt(Math.floor(n + 1e-9));
const gauss = () => Math.sqrt(-2 * Math.log(Math.random() || 1e-9)) * Math.cos(2 * Math.PI * Math.random());

export function createDemoBridge(o: { emit?: StreamEmit } = {}) {
  const bridge = createTestBridge({ treasurySats: 100_000_000n });
  const inner = bridge.fetch;
  const emit: StreamEmit = (e, p) => o.emit?.(e, p);

  /** Price of every outcome id (yes and no sides), per market. */
  const prices = new Map<string, Map<string, number>>();
  const history = new Map<string, Array<{ outcomeId: string; time: number; price: number }>>();
  const noIds = new Map<string, Map<string, string>>(); // marketId -> candidate -> no id
  const meta = new Map<string, { volume: bigint; traders: Set<string>; resolved: string | null; liquidity: number; updatedAt: string }>();
  const holdings = new Map<string, Map<string, Holding>>(); // user -> market|outcome
  const orders = new Map<string, SimOrder>();
  let bookSeq = 1;

  // ------------------------------------------------------------------ inner bridge helpers

  const call = async (method: string, path: string, body?: unknown) => {
    const r = await inner(`http://test-bridge${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json()) as Json };
  };
  /** Moves sats between treasury and user in chunks the test bridge accepts. */
  const move = async (userId: string, sats: bigint, dir: 'credit' | 'debit') => {
    let left = sats;
    while (left > 0n) {
      const chunk = left > 500_000n ? 500_000n : left;
      const r = await call('POST', `/v1/users/${encodeURIComponent(userId)}/${dir === 'credit' ? 'allocate' : 'take-back'}`, { amountSats: chunk.toString() });
      if (r.status >= 300) return r;
      left -= chunk;
    }
    return null;
  };
  const err = (status: number, code: string, message: string) => ({ status, body: { statusCode: status, code, message } });

  // ------------------------------------------------------------------ market state

  const outcomeIdsOf = (m: Json): string[] => {
    const ids: string[] = [];
    for (const oc of m.outcomes as Json[]) {
      ids.push(oc.outcomeId);
      const no = noIds.get(m.marketId)?.get(oc.outcomeId);
      if (no) ids.push(no);
    }
    return ids;
  };
  const priceOf = (marketId: string, outcomeId: string) => prices.get(marketId)?.get(outcomeId) ?? 0.5;

  /** Registers a market created through the test bridge: starting prices and a month of history. */
  const track = (m: Json, start?: number[]) => {
    const map = new Map<string, number>();
    const candidates = m.outcomes as Json[];
    if (m.type === 'multiple') {
      const nm = new Map<string, string>();
      for (const c of candidates) nm.set(c.outcomeId, randomUUID());
      noIds.set(m.marketId, nm);
    }
    meta.set(m.marketId, { volume: 0n, traders: new Set(), resolved: null, liquidity: 2_000_000, updatedAt: new Date().toISOString() });
    // Walk backwards from the starting prices so the chart ends where the market is now.
    const now = Math.floor(Date.now() / 1000);
    const steps = 24 * 30;
    const points: Array<{ outcomeId: string; time: number; price: number }> = [];
    let cur = candidates.map((_, i) => start?.[i] ?? 1 / candidates.length);
    const series: number[][] = [cur];
    for (let s = 1; s < steps; s++) {
      cur = cur.map((p) => clamp(p + gauss() * 0.012, 0.02, 0.98));
      if (m.type === 'binary') cur = [cur[0]!, 1 - cur[0]!];
      else {
        const sum = cur.reduce((a, b) => a + b, 0);
        cur = cur.map((p) => p / sum);
      }
      series.push(cur);
    }
    series.reverse();
    series.forEach((ps, s) => {
      const time = now - (steps - 1 - s) * 3600;
      candidates.forEach((c, i) => points.push({ outcomeId: c.outcomeId, time, price: round(ps[i]!, 3) }));
    });
    history.set(m.marketId, points);
    candidates.forEach((c, i) => {
      const p = round(series.at(-1)![i]!, 3);
      map.set(c.outcomeId, p);
      const no = noIds.get(m.marketId)?.get(c.outcomeId);
      if (no) map.set(no, round(1 - p, 3));
    });
    prices.set(m.marketId, map);
  };

  const patchMarket = (m: Json): Json => {
    const x = meta.get(m.marketId);
    if (!x) return m;
    const nm = noIds.get(m.marketId);
    const ended = m.endTime && new Date(m.endTime).getTime() < Date.now();
    return {
      ...m,
      outcomes: (m.outcomes as Json[]).map((oc) => (nm?.get(oc.outcomeId) ? { ...oc, noOutcomeId: nm.get(oc.outcomeId) } : oc)),
      status: x.resolved ? 'resolved' : ended ? 'closed' : m.status,
      winningOutcomeId: x.resolved,
      volumeSats: x.volume.toString(),
      traderCount: x.traders.size,
    };
  };

  const pricesView = (marketId: string, m: Json) => ({
    marketId,
    outcomes: (m.outcomes as Json[]).map((oc) => {
      const no = noIds.get(marketId)?.get(oc.outcomeId);
      return no
        ? { outcomeId: oc.outcomeId, price: priceOf(marketId, oc.outcomeId), noOutcomeId: no, noPrice: priceOf(marketId, no) }
        : { outcomeId: oc.outcomeId, price: priceOf(marketId, oc.outcomeId) };
    }),
    updatedAt: meta.get(marketId)?.updatedAt ?? null,
  });

  const markets = new Map<string, Json>(); // raw test-bridge markets, cached by id

  // ------------------------------------------------------------------ positions and orders

  const holding = (userId: string, marketId: string, outcomeId: string): Holding => {
    let u = holdings.get(userId);
    if (!u) holdings.set(userId, (u = new Map()));
    const key = `${marketId}|${outcomeId}`;
    let h = u.get(key);
    if (!h) u.set(key, (h = { shares: 0, costSats: 0n, boughtSats: 0n, soldSats: 0n, lastTradeAt: new Date().toISOString() }));
    return h;
  };

  const recordTrade = (marketId: string, outcomeId: string, side: Side, shares: number, price: number, sats: bigint, trader: string) => {
    const x = meta.get(marketId)!;
    x.volume += sats;
    x.traders.add(trader);
    // Price impact: buying pushes the outcome up, selling down.
    nudge(marketId, outcomeId, (side === 'buy' ? 1 : -1) * Math.min(0.03, Number(sats) / x.liquidity));
    emit('trade', { marketId, tradeId: randomUUID(), side, outcomeId, shares: round(shares), price: round(price, 3), amountSats: sats.toString(), trader: trader.startsWith('pu_') ? trader : `pu_${Buffer.from(trader).toString('hex').slice(0, 8)}`, at: new Date().toISOString() });
  };

  /** Moves one outcome's price and keeps the market consistent (binary sums to 1, no = 1 - yes). */
  const nudge = (marketId: string, outcomeId: string, delta: number) => {
    const m = markets.get(marketId);
    const map = prices.get(marketId);
    if (!m || !map) return;
    const candidates = (m.outcomes as Json[]).map((c) => c.outcomeId as string);
    let target = outcomeId;
    let d = delta;
    const nm = noIds.get(marketId);
    if (nm) for (const [c, n] of nm) if (n === outcomeId) {
      target = c;
      d = -delta;
    }
    if (m.type === 'binary') {
      const yes = candidates[0]!;
      const dy = target === yes ? d : -d;
      const p = clamp(round(priceOf(marketId, yes) + dy, 3), 0.01, 0.99);
      map.set(yes, p);
      if (candidates[1]) map.set(candidates[1], round(1 - p, 3));
    } else {
      map.set(target, clamp(round(priceOf(marketId, target) + d, 3), 0.01, 0.99));
      const sum = candidates.reduce((a, c) => a + priceOf(marketId, c), 0);
      for (const c of candidates) {
        const p = clamp(round(priceOf(marketId, c) / sum, 3), 0.01, 0.99);
        map.set(c, p);
        const no = nm?.get(c);
        if (no) map.set(no, round(1 - p, 3));
      }
    }
    meta.get(marketId)!.updatedAt = new Date().toISOString();
  };

  const marketBuy = async (userId: string, marketId: string, outcomeId: string, sats: bigint) => {
    const p = priceOf(marketId, outcomeId);
    const fail = await move(userId, sats, 'debit');
    if (fail) return fail;
    const shares = Number(sats) / (p * SATS_PER_SHARE);
    const h = holding(userId, marketId, outcomeId);
    h.shares = round(h.shares + shares);
    h.costSats += sats;
    h.boughtSats += sats;
    h.lastTradeAt = new Date().toISOString();
    recordTrade(marketId, outcomeId, 'buy', shares, p, sats, userId);
    return { shares, price: p };
  };

  const marketSell = async (userId: string, marketId: string, outcomeId: string, shares: number, fromLocked = false) => {
    const h = holding(userId, marketId, outcomeId);
    if (!fromLocked && h.shares + 1e-9 < shares) return err(400, 'BAD_REQUEST', 'Not enough shares');
    const p = priceOf(marketId, outcomeId);
    const proceeds = floorSats(shares * p * SATS_PER_SHARE);
    if (!fromLocked) h.shares = round(h.shares - shares);
    // Cost basis goes down in proportion to the shares sold.
    const before = h.shares + shares;
    h.costSats = before > 0 ? (h.costSats * BigInt(Math.round((h.shares / before) * 1e6))) / 1_000_000n : 0n;
    h.soldSats += proceeds;
    h.lastTradeAt = new Date().toISOString();
    if (proceeds > 0n) await move(userId, proceeds, 'credit');
    recordTrade(marketId, outcomeId, 'sell', shares, p, proceeds, userId);
    return { shares, price: p, proceeds };
  };

  const orderView = (x: SimOrder) => ({
    orderId: x.orderId,
    status: x.status,
    type: x.type,
    side: x.side,
    marketId: x.marketId,
    outcomeId: x.outcomeId,
    shares: x.shares,
    amountSats: null,
    price: x.price,
    stopPrice: x.stopPrice,
    stopType: x.stopType,
    timeInForce: x.timeInForce,
    filledShares: x.filledShares,
    averagePrice: x.averagePrice,
    proceedsSats: null,
    rejection: x.rejection,
    createdAt: x.createdAt,
  });

  const refund = async (x: SimOrder) => {
    if (x.lockedSats > 0n) await move(x.userId, x.lockedSats, 'credit');
    if (x.lockedShares > 0) {
      const h = holding(x.userId, x.marketId, x.outcomeId);
      h.shares = round(h.shares + x.lockedShares);
    }
    const r = x.lockedSats;
    x.lockedSats = 0n;
    x.lockedShares = 0;
    return r;
  };

  /** Fills a resting limit order (or a triggered stop) at the current price. */
  const fill = async (x: SimOrder, at: number) => {
    const h = holding(x.userId, x.marketId, x.outcomeId);
    if (x.side === 'buy') {
      const cost = ceilSats(x.shares * at * SATS_PER_SHARE);
      const spend = cost > x.lockedSats ? x.lockedSats : cost;
      const shares = cost > x.lockedSats ? Number(spend) / (at * SATS_PER_SHARE) : x.shares;
      x.lockedSats -= spend;
      h.shares = round(h.shares + shares);
      h.costSats += spend;
      h.boughtSats += spend;
      x.filledShares = round(shares);
      recordTrade(x.marketId, x.outcomeId, 'buy', shares, at, spend, x.userId);
      await refund(x);
    } else {
      const proceeds = floorSats(x.lockedShares * at * SATS_PER_SHARE);
      x.filledShares = x.lockedShares;
      const before = h.shares + x.lockedShares;
      h.costSats = before > 0 ? (h.costSats * BigInt(Math.round((h.shares / before) * 1e6))) / 1_000_000n : 0n;
      h.soldSats += proceeds;
      x.lockedShares = 0;
      if (proceeds > 0n) await move(x.userId, proceeds, 'credit');
      recordTrade(x.marketId, x.outcomeId, 'sell', x.filledShares, at, proceeds, x.userId);
    }
    h.lastTradeAt = new Date().toISOString();
    x.averagePrice = at;
    x.status = 'filled';
    emit('book', { marketId: x.marketId, outcomeId: x.outcomeId, sequence: bookSeq++ });
  };

  const marketable = (x: SimOrder, p: number) => x.price !== null && (x.side === 'buy' ? p <= x.price + 1e-9 : p >= x.price - 1e-9);
  const triggered = (x: SimOrder, p: number) => x.stopPrice !== null && (x.side === 'buy' ? p >= x.stopPrice - 1e-9 : p <= x.stopPrice + 1e-9);

  const placeOrder = async (userId: string, b: Json) => {
    const m = markets.get(b.marketId);
    if (!m) return err(404, 'NOT_FOUND', 'Market not found');
    if (!outcomeIdsOf(m).includes(b.outcomeId)) return err(400, 'BAD_REQUEST', 'Unknown outcome for this market');
    const shares = Number(b.shares);
    if (!(shares > 0)) return err(400, 'BAD_REQUEST', 'shares must be a positive number');
    const inRange = (v: unknown) => typeof v === 'number' && v > 0 && v < 1;
    if (b.type === 'limit' && !inRange(b.price)) return err(400, 'BAD_REQUEST', 'price must be between 0 and 1');
    if (b.type === 'stop' && !inRange(b.stopPrice)) return err(400, 'BAD_REQUEST', 'stopPrice must be between 0 and 1');
    if (b.type === 'stop' && (b.stopType ?? 'limit') === 'limit' && !inRange(b.price)) return err(400, 'BAD_REQUEST', 'price is required for a stop limit order');
    if (b.type === 'stop' && b.stopType === 'market' && b.price !== undefined) return err(400, 'BAD_REQUEST', 'price must not be given for a stop market order');
    if (b.timeInForce === 'gtd' && !(b.expiresAt && new Date(b.expiresAt).getTime() > Date.now())) return err(400, 'BAD_REQUEST', 'expiresAt must be in the future');
    const x: SimOrder = {
      orderId: randomUUID(),
      userId,
      marketId: b.marketId,
      outcomeId: b.outcomeId,
      side: b.side,
      type: b.type,
      stopType: b.type === 'stop' ? (b.stopType ?? 'limit') : null,
      shares: round(shares),
      price: typeof b.price === 'number' ? b.price : null,
      stopPrice: typeof b.stopPrice === 'number' ? b.stopPrice : null,
      timeInForce: b.timeInForce ?? 'gtc',
      expiresAt: b.expiresAt ?? null,
      status: b.type === 'stop' ? 'pending' : 'open',
      filledShares: 0,
      averagePrice: null,
      lockedSats: 0n,
      lockedShares: 0,
      createdAt: new Date().toISOString(),
      rejection: null,
    };
    const p = priceOf(x.marketId, x.outcomeId);
    if (x.type === 'limit' && b.postOnly && marketable(x, p)) {
      x.status = 'rejected';
      x.rejection = { code: 'POST_ONLY_WOULD_TAKE', message: 'A post-only order would fill at once' };
      orders.set(x.orderId, x);
      return { status: 202, body: { accepted: false, order: orderView(x) } };
    }
    // Lock what the order may use: sats for buys (at the limit, or the stop for stop-market), shares for sells.
    if (x.side === 'buy') {
      const at = x.price ?? Math.min(0.99, (x.stopPrice ?? 0.5) * 1.1);
      const lock = ceilSats(x.shares * at * SATS_PER_SHARE);
      const fail = await move(userId, lock, 'debit');
      if (fail) return fail;
      x.lockedSats = lock;
    } else {
      const h = holding(userId, x.marketId, x.outcomeId);
      if (h.shares + 1e-9 < x.shares) return err(400, 'BAD_REQUEST', 'Not enough shares');
      h.shares = round(h.shares - x.shares);
      x.lockedShares = x.shares;
    }
    orders.set(x.orderId, x);
    if (x.type === 'limit') {
      if (marketable(x, p)) await fill(x, p);
      else if (x.timeInForce === 'ioc' || x.timeInForce === 'fok') {
        await refund(x);
        x.status = 'cancelled';
      }
    }
    emit('book', { marketId: x.marketId, outcomeId: x.outcomeId, sequence: bookSeq++ });
    return { status: 202, body: { accepted: true, order: orderView(x) } };
  };

  const cancelOrder = async (orderId: string, userId: string | null) => {
    const x = orders.get(orderId);
    if (!x || x.userId !== userId) return err(404, 'NOT_FOUND', 'Order not found');
    if (x.status !== 'open' && x.status !== 'pending') return err(409, 'ORDER_NOT_OPEN', 'This order is no longer open');
    const refunded = await refund(x);
    x.status = 'cancelled';
    emit('book', { marketId: x.marketId, outcomeId: x.outcomeId, sequence: bookSeq++ });
    return { status: 200, body: { orderId, cancelled: true, refundSats: refunded > 0n ? refunded.toString() : null } };
  };

  // ------------------------------------------------------------------ the ticking market

  const tick = async () => {
    for (const [id, m] of markets) {
      const x = meta.get(id);
      if (!x || x.resolved) continue;
      const candidates = (m.outcomes as Json[]).map((c) => c.outcomeId as string);
      // Random walk, gently pulled back from the edges.
      const pick = candidates[Math.floor(Math.random() * candidates.length)]!;
      const p = priceOf(id, pick);
      nudge(id, pick, gauss() * 0.006 + (0.5 - p) * 0.004);
      // Other traders now and then, so the public trade feed has something to show.
      if (Math.random() < 0.25) {
        const oc = candidates[Math.floor(Math.random() * candidates.length)]!;
        const sats = BigInt(500 + Math.floor(Math.random() * 20_000));
        const side: Side = Math.random() < 0.6 ? 'buy' : 'sell';
        recordTrade(id, oc, side, Number(sats) / priceOf(id, oc), priceOf(id, oc), sats, `pu_${Math.random().toString(16).slice(2, 10)}`);
      }
      const t = Math.floor(Date.now() / 1000);
      const h = history.get(id)!;
      for (const c of candidates) h.push({ outcomeId: c, time: t, price: priceOf(id, c) });
      if (h.length > 20_000) h.splice(0, h.length - 20_000);
      // Orders: expiry, stop triggers, limit fills.
      for (const o of orders.values()) {
        if (o.marketId !== id || (o.status !== 'open' && o.status !== 'pending')) continue;
        const cur = priceOf(id, o.outcomeId);
        if (o.expiresAt && new Date(o.expiresAt).getTime() <= Date.now()) {
          await refund(o);
          o.status = 'expired';
          continue;
        }
        if (o.status === 'pending' && triggered(o, cur)) {
          if (o.stopType === 'market') await fill(o, cur);
          else o.status = 'open';
          continue;
        }
        if (o.status === 'open' && marketable(o, cur)) await fill(o, cur);
      }
      emit('price', pricesView(id, m));
    }
  };

  // ------------------------------------------------------------------ chart and book views

  const PERIOD_S: Record<string, number> = { '15m': 900, '1d': 86_400, '1w': 7 * 86_400, '1m': 30 * 86_400, '1y': 365 * 86_400, all: Infinity };
  const chartView = (marketId: string, period: string) => {
    const span = PERIOD_S[period] ?? Infinity;
    const from = span === Infinity ? 0 : Math.floor(Date.now() / 1000) - span;
    const pts = (history.get(marketId) ?? []).filter((p) => p.time >= from);
    // At most ~200 points per outcome.
    const byOutcome = new Map<string, typeof pts>();
    for (const p of pts) {
      let a = byOutcome.get(p.outcomeId);
      if (!a) byOutcome.set(p.outcomeId, (a = []));
      a.push(p);
    }
    const out: Json[] = [];
    for (const a of byOutcome.values()) {
      const step = Math.max(1, Math.ceil(a.length / 200));
      for (let i = 0; i < a.length; i += step) {
        const slice = a.slice(i, i + step);
        const ps = slice.map((s) => s.price);
        out.push({ outcomeId: slice[0]!.outcomeId, time: slice.at(-1)!.time, price: ps.at(-1), open: ps[0], high: Math.max(...ps), low: Math.min(...ps), close: ps.at(-1) });
      }
    }
    return { marketId, period, points: out };
  };

  const bookView = (marketId: string, outcomeId: string) => {
    const p = priceOf(marketId, outcomeId);
    const bids = new Map<number, number>();
    const asks = new Map<number, number>();
    for (let i = 1; i <= 6; i++) {
      const bp = round(p - i * 0.01, 2);
      const ap = round(p + i * 0.01, 2);
      if (bp > 0) bids.set(bp, round(200 + ((i * 7919) % 900)));
      if (ap < 1) asks.set(ap, round(150 + ((i * 104729) % 800)));
    }
    for (const o of orders.values()) {
      if (o.marketId !== marketId || o.outcomeId !== outcomeId || o.status !== 'open' || o.price === null) continue;
      const side = o.side === 'buy' ? bids : asks;
      const k = round(o.price, 2);
      side.set(k, round((side.get(k) ?? 0) + o.shares - o.filledShares));
    }
    return {
      marketId,
      outcomeId,
      bids: [...bids].sort((a, b) => b[0] - a[0]).map(([price, shares]) => ({ price, shares })),
      asks: [...asks].sort((a, b) => a[0] - b[0]).map(([price, shares]) => ({ price, shares })),
      sequence: bookSeq,
    };
  };

  // ------------------------------------------------------------------ the wrapped fetch

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const method = (init.method ?? 'GET').toUpperCase();
    const p = u.pathname.split('/').filter(Boolean); // ['v1', ...]
    const [, a, b, c] = p;
    const body = init.body ? (JSON.parse(String(init.body)) as Json) : {};
    if (a === 'markets') {
      if (method === 'GET' && !b) {
        const r = await call('GET', `/v1/markets${u.search}`);
        return json(r.status, { ...r.body, markets: (r.body.markets as Json[]).map(patchMarket) });
      }
      const m = b ? markets.get(b) : undefined;
      if (m && method === 'GET') {
        if (!c) return json(200, patchMarket(m));
        if (c === 'prices') return json(200, pricesView(b!, m));
        if (c === 'chart') return json(200, chartView(b!, u.searchParams.get('period') ?? 'all'));
        if (c === 'orderbook') {
          const oc = u.searchParams.get('outcomeId') ?? '';
          if (!outcomeIdsOf(m).includes(oc)) return json(404, { statusCode: 404, code: 'NOT_FOUND', message: 'Outcome not found' });
          return json(200, bookView(b!, oc));
        }
      }
    }
    if (a === 'users' && b) {
      const userId = decodeURIComponent(b);
      if (method === 'GET' && !c) {
        const r = await call('GET', u.pathname);
        if (r.status !== 200) return json(r.status, r.body);
        let locked = 0n;
        for (const o of orders.values()) if (o.userId === userId && (o.status === 'open' || o.status === 'pending')) locked += o.lockedSats;
        return json(200, { ...r.body, lockedSats: locked.toString() });
      }
      if (method === 'GET' && c === 'positions') {
        const status = u.searchParams.get('status') ?? 'open';
        // Shares locked in open sell orders still belong to the position.
        const lockedShares = (key: string) => [...orders.values()].filter((o) => o.userId === userId && `${o.marketId}|${o.outcomeId}` === key && (o.status === 'open' || o.status === 'pending')).reduce((n, o) => n + o.lockedShares, 0);
        const list = [...(holdings.get(userId) ?? new Map<string, Holding>())].map(([k, h0]) => {
          const [marketId, outcomeId] = k.split('|');
          const x = meta.get(marketId!);
          const h = { ...h0, shares: round(h0.shares + lockedShares(k)) };
          return { marketId, outcomeId, shares: h.shares, costBasisSats: h.costSats.toString(), averagePrice: h.shares > 0 ? round(Number(h.costSats) / h.shares, 4) : 0, boughtSats: h.boughtSats.toString(), soldSats: h.soldSats.toString(), marketResolved: !!x?.resolved, lastTradeAt: h.lastTradeAt };
        });
        const filtered = list.filter((x) => (status === 'all' ? true : status === 'open' ? x.shares > 0 && !x.marketResolved : status === 'resoluted' ? x.marketResolved : x.shares <= 0));
        return json(200, { positions: filtered, page: 1, limit: 100, total: filtered.length, hasMore: false });
      }
      if (method === 'GET' && c === 'orders') {
        const marketId = u.searchParams.get('marketId');
        if (!marketId) return json(400, { statusCode: 400, message: 'marketId is required' });
        if (!markets.has(marketId)) return json(404, { statusCode: 404, code: 'NOT_FOUND', message: 'Market not found' });
        return json(200, { orders: [...orders.values()].filter((o) => o.userId === userId && o.marketId === marketId).map(orderView) });
      }
    }
    if (a === 'trades' && method === 'POST') {
      const m = markets.get(body.marketId);
      if (!m) return json(404, { statusCode: 404, code: 'NOT_FOUND', message: 'Market not found' });
      if (!outcomeIdsOf(m).includes(body.outcomeId)) return json(400, { statusCode: 400, message: 'Unknown outcome for this market' });
      if (patchMarket(m).status !== 'open') return json(400, { statusCode: 400, code: 'MARKET_NOT_OPEN', message: 'Market is not open' });
      const userId = String(body.externalUserId);
      const r = body.side === 'buy' ? await marketBuy(userId, m.marketId, body.outcomeId, BigInt(body.amountSats)) : await marketSell(userId, m.marketId, body.outcomeId, Number(body.shares));
      if ('status' in r) return json(r.status, r.body);
      return json(202, { accepted: true, order: { orderId: randomUUID(), status: 'filled', type: 'market', side: body.side, marketId: m.marketId, outcomeId: body.outcomeId, shares: round(r.shares), amountSats: body.amountSats ?? null, price: null, stopPrice: null, filledShares: round(r.shares), averagePrice: r.price, proceedsSats: 'proceeds' in r ? String(r.proceeds) : null, rejection: null, createdAt: new Date().toISOString() } });
    }
    if (a === 'orders' && method === 'POST' && !b) {
      const m = markets.get(body.marketId);
      if (m && patchMarket(m).status !== 'open') return json(400, { statusCode: 400, code: 'MARKET_NOT_OPEN', message: 'Market is not open' });
      const r = await placeOrder(String(body.externalUserId), body);
      return json(r.status, r.body);
    }
    if (a === 'orders' && method === 'DELETE' && b) {
      const r = await cancelOrder(b, u.searchParams.get('externalUserId'));
      return json(r.status, r.body);
    }
    return inner(url, init);
  }) as typeof fetch;

  // ------------------------------------------------------------------ seeding

  const createMarket = async (body: Json, start?: number[]) => {
    const r = await call('POST', '/v1/markets', body);
    const m = r.body;
    delete m.funded;
    markets.set(m.marketId, m);
    track(m, start);
    meta.get(m.marketId)!.volume = BigInt(Math.floor(200_000 + Math.random() * 3_000_000));
    for (let i = 0; i < 5 + Math.floor(Math.random() * 60); i++) meta.get(m.marketId)!.traders.add(`seed${i}`);
    return m;
  };

  const seed = async (userId: string) => {
    const day = 86_400_000;
    const inDays = (d: number) => new Date(Date.now() + d * day).toISOString();
    const btc = await createMarket({ title: 'Will Bitcoin close above $150k on 31 December?', description: 'Resolves Yes if the daily close on the reference index is above $150,000 on 31 December (UTC).', categories: ['crypto'], outcomes: [{ title: 'Yes' }, { title: 'No' }], endTime: inDays(36) }, [0.38, 0.62]);
    const derby = await createMarket({ title: 'Istanbul derby: who wins on Sunday?', description: 'Full-time result, extra time not counted.', categories: ['sports'], type: 'multiple', outcomes: [{ title: 'Home' }, { title: 'Draw' }, { title: 'Away' }], endTime: inDays(4) }, [0.46, 0.27, 0.27]);
    await createMarket({ title: 'Will it snow in Ankara before New Year?', categories: ['weather'], outcomes: [{ title: 'Yes' }, { title: 'No' }], endTime: inDays(37) }, [0.71, 0.29]);
    await createMarket({ title: 'Best Picture winner at next year\'s film awards', categories: ['culture'], type: 'multiple', outcomes: [{ title: 'The Long Field' }, { title: 'Glass Harbour' }, { title: 'Northern Lights' }, { title: 'Sundown' }, { title: 'Other' }], endTime: inDays(120) }, [0.31, 0.24, 0.2, 0.15, 0.1]);
    await createMarket({ title: 'Will the central bank cut rates at the next meeting?', categories: ['economy'], outcomes: [{ title: 'Yes' }, { title: 'No' }], endTime: inDays(18) }, [0.56, 0.44]);
    const done = await createMarket({ title: 'Did the launch happen before 1 November?', categories: ['science'], outcomes: [{ title: 'Yes' }, { title: 'No' }], endTime: inDays(-20) }, [0.97, 0.03]);
    meta.get(done.marketId)!.resolved = (done.outcomes as Json[])[0]!.outcomeId;

    await call('POST', '/v1/users', { externalUserId: userId, displayName: 'Demo user' });
    await move(userId, 250_000n, 'credit');
    // A few positions and resting orders so the portfolio is not empty on first load.
    await marketBuy(userId, btc.marketId, (btc.outcomes as Json[])[0]!.outcomeId, 12_000n);
    await marketBuy(userId, derby.marketId, (derby.outcomes as Json[])[0]!.outcomeId, 8_000n);
    const yes = (btc.outcomes as Json[])[0]!.outcomeId;
    await placeOrder(userId, { marketId: btc.marketId, outcomeId: yes, side: 'buy', type: 'limit', shares: 5_000, price: round(Math.max(0.05, priceOf(btc.marketId, yes) - 0.08), 2), timeInForce: 'gtc' });
    await placeOrder(userId, { marketId: btc.marketId, outcomeId: yes, side: 'sell', type: 'stop', stopType: 'market', shares: 4_000, stopPrice: round(Math.max(0.03, priceOf(btc.marketId, yes) - 0.12), 2), timeInForce: 'gtc' });
  };

  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    fetch: fetchImpl,
    seed,
    pricesFor: (marketId: string) => {
      const m = markets.get(marketId);
      return m ? pricesView(marketId, m) : null;
    },
    hasMarket: (marketId: string) => markets.has(marketId),
    start(ms = 1_500) {
      timer = setInterval(() => void tick().catch((e) => console.error('[demo] tick failed', e)), ms);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
    },
  };
}
