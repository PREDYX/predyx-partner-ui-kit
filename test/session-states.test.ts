import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/index.ts';
import { configure, getKit, resetKit, resetSession, setSessionUser } from '../src/core/config.ts';
import { isResolved, isSettled, isVoided, liveStatus, settledAt, winPayoutSats } from '../src/core/market-state.ts';
import type { Market } from '../src/core/types.ts';

const M1 = '11111111-1111-4111-8111-111111111111';
const M2 = '22222222-2222-4222-8222-222222222222';

const market = (id: string, title: string, o: Partial<Market> = {}): Market => ({
  marketId: id,
  title,
  description: null,
  imageUrl: null,
  categories: ['sports'],
  type: 'binary',
  pricing: 'lmsr',
  status: 'open',
  endTime: '2026-11-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  outcomes: [
    { outcomeId: 'y', title: 'Yes', imageUrl: null, frozen: false },
    { outcomeId: 'n', title: 'No', imageUrl: null, frozen: false },
  ],
  winningOutcomeId: null,
  volumeSats: '1000',
  traderCount: 3,
  fees: { buyBps: 0, sellBps: 0, winBps: 0, limitBuyBps: 0, limitSellBps: 0 },
  ...o,
});
const PRICES = { marketId: M1, outcomes: [{ outcomeId: 'y', price: 0.62 }, { outcomeId: 'n', price: 0.38 }], updatedAt: null };
const meOf = (id: string, sats: string) => ({ externalUserId: id, displayName: id, status: 'ACTIVE', availableSats: sats, lockedSats: '0', createdAt: '2026-01-01T00:00:00Z' });

/** A fake partner backend: `routes(path)` answers each GET (after /predyx); numbers are statuses. */
function backend(routes: (path: string, url: URL) => unknown) {
  const urls: string[] = [];
  const fn = vi.fn(async (u: RequestInfo | URL) => {
    const url = new URL(String(u), 'http://site');
    urls.push(url.pathname.replace(/^\/predyx/, '') + url.search);
    const path = url.pathname.replace(/^\/predyx/, '');
    let r = routes(path, url);
    if (r === undefined && path === '/prices') {
      const ids = (url.searchParams.get('marketIds') ?? '').split(',').filter(Boolean);
      r = { prices: ids.map((id) => routes(`/markets/${id}/prices`, url)).filter((x) => x && typeof x === 'object') };
    }
    if (r === undefined) r = 404;
    if (typeof r === 'number') return Response.json({ error: r === 401 ? 'not_signed_in' : 'x' }, { status: r });
    return Response.json(r);
  });
  return { fn: fn as unknown as typeof fetch, urls };
}

async function settle(el: Element): Promise<void> {
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 0));
    await (el as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
  }
}

function deepText(node: Node): string {
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === 3) out += n.textContent;
    const root = (n as Element).shadowRoot;
    if (root) root.childNodes.forEach(walk);
    n.childNodes.forEach(walk);
  };
  walk(node);
  return out.replace(/\s+/g, ' ');
}

async function mount<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, props: Record<string, unknown> = {}): Promise<HTMLElementTagNameMap[K]> {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  Object.assign(el, props);
  document.body.append(el);
  await settle(el);
  return el;
}

afterEach(() => {
  document.body.innerHTML = '';
  resetKit();
});

describe('session reset (another user signs in)', () => {
  /** A site whose signed-in user is `who.id` (null: signed out); each user has their own data. */
  function site() {
    const who = { id: 'alice' as string | null };
    const data: Record<string, { sats: string; tx: string }> = { alice: { sats: '7000', tx: 'ALICE_ONLY' }, bob: { sats: '3000', tx: 'BOB_ONLY' } };
    const b = backend((path) => {
      const u = who.id ? data[who.id] : null;
      if (path === '/me') return u ? meOf(who.id!, u.sats) : 401;
      if (path === '/me/transactions') return u ? { transactions: [{ type: u.tx, amountSats: '5', marketId: null, createdAt: '2026-01-01T00:00:00Z' }], nextCursor: null } : 401;
      if (path === '/me/positions') return u ? { positions: [] } : 401;
      if (path === '/me/orders') return u ? { orders: [], page: 1, limit: 50, total: 0, hasMore: false } : 401;
      return undefined;
    });
    return { who, b };
  }

  it('resetSession() drops the previous user at once, then every element loads the new one', async () => {
    const { who, b } = site();
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const bal = await mount('predyx-balance', { 'refresh-ms': '0' });
    const tx = await mount('predyx-transactions');
    expect(deepText(bal)).toContain('7,000 sats');
    expect(deepText(tx)).toContain('Alice only');

    who.id = 'bob';
    const before = getKit().session;
    resetSession();
    expect(getKit().session).toBe(before + 1);
    await bal.updateComplete;
    await tx.updateComplete;
    // nothing of alice's stays on screen while bob's data loads
    expect(deepText(bal)).not.toContain('7,000');
    expect(deepText(tx)).not.toContain('Alice only');

    await settle(bal);
    await settle(tx);
    expect(deepText(bal)).toContain('3,000 sats');
    expect(deepText(tx)).toContain('Bob only');
    expect(deepText(tx)).not.toContain('Alice only');
  });

  it('setSessionUser: the first only records who is signed in, the same key again does nothing', async () => {
    const { who, b } = site();
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const s0 = getKit().session;
    setSessionUser('alice');
    setSessionUser('alice');
    expect(getKit().session).toBe(s0);
    who.id = null;
    setSessionUser(null);
    expect(getKit().session).toBe(s0 + 1);
    setSessionUser(null);
    resetSession(null);
    expect(getKit().session).toBe(s0 + 1);
  });

  it('resetSession(key) resets the first time too (a site calling it only after a sign-in)', () => {
    const { b } = site();
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const s0 = getKit().session;
    resetSession('bob');
    expect(getKit().session).toBe(s0 + 1);
    resetSession('bob');
    expect(getKit().session).toBe(s0 + 1);
    resetSession();
    expect(getKit().session).toBe(s0 + 2);
  });

  it('configure() for the stream or strings keeps the request layer; a new user or base URL does not', () => {
    const { b } = site();
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const first = getKit().api;
    configure({ strings: { en: { 'card.trade': 'Go' } }, stream: { pollMs: 0 } });
    expect(getKit().api).toBe(first);
    resetSession();
    const second = getKit().api;
    expect(second).not.toBe(first);
    configure({ priceFormat: 'cents' });
    expect(getKit().api).toBe(second);
    configure({ baseUrl: '/other' });
    expect(getKit().api).not.toBe(second);
  });

  it('signing out: the balance shows the sign-in state, not the last balance', async () => {
    const { who, b } = site();
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const bal = await mount('predyx-balance', { 'refresh-ms': '0', 'sign-in-href': '/login' });
    expect(deepText(bal)).toContain('7,000 sats');
    who.id = null;
    resetSession();
    await settle(bal);
    expect(deepText(bal)).not.toContain('7,000');
    expect(bal.shadowRoot!.querySelector('a[part="sign-in"]')).not.toBeNull();
  });

  it('the per-user event connection is closed and opened again for the new user', async () => {
    const { b } = site();
    const opened: string[] = [];
    let closed = 0;
    class FakeES {
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        opened.push(url);
      }
      addEventListener() {}
      close() {
        closed++;
      }
    }
    vi.stubGlobal('EventSource', FakeES);
    try {
      configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 }, events: true });
      await mount('predyx-balance', { 'refresh-ms': '0' });
      expect(opened.length).toBe(1);
      resetSession();
      await settle(document.querySelector('predyx-balance')!);
      expect(closed).toBe(1);
      expect(opened.length).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('<predyx-config user-key> resets the session when the attribute changes', async () => {
    const { who, b } = site();
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const cfg = document.createElement('predyx-config');
    cfg.setAttribute('user-key', 'alice');
    document.body.append(cfg);
    const bal = await mount('predyx-balance', { 'refresh-ms': '0' });
    const s0 = getKit().session;
    expect(deepText(bal)).toContain('7,000 sats');
    who.id = 'bob';
    cfg.setAttribute('user-key', 'bob');
    expect(getKit().session).toBe(s0 + 1);
    await settle(bal);
    expect(deepText(bal)).toContain('3,000 sats');
  });
});

describe('market states', () => {
  it('a resolved market without a winner is voided; status voided too', () => {
    expect(isVoided({ status: 'resolved', winningOutcomeId: null })).toBe(true);
    expect(isVoided({ status: 'voided', winningOutcomeId: null })).toBe(true);
    expect(isVoided({ status: 'resolved', winningOutcomeId: 'y' })).toBe(false);
    expect(isResolved({ status: 'resolved', winningOutcomeId: 'y' })).toBe(true);
    expect(isSettled({ status: 'voided' })).toBe(true);
    expect(liveStatus({ status: 'resolved', endTime: null, winningOutcomeId: null })).toBe('voided');
    expect(liveStatus({ status: 'resolved', endTime: null, winningOutcomeId: 'y' })).toBe('resolved');
    const flagged = { status: 'closed', winningOutcomeId: null, voided: true } as Pick<Market, 'status' | 'winningOutcomeId'>;
    expect(isVoided(flagged)).toBe(true);
    expect(isSettled(flagged)).toBe(true);
  });

  it('the date of the result: resolvedAt, else a past end time, never a future one', () => {
    const now = Date.parse('2026-11-30T12:00:00Z');
    expect(settledAt({ resolvedAt: '2026-11-29T10:00:00Z', endTime: '2027-01-01T00:00:00Z' }, now)).toBe('2026-11-29T10:00:00Z');
    expect(settledAt({ resolvedAt: null, endTime: '2026-11-01T00:00:00Z' }, now)).toBe('2026-11-01T00:00:00Z');
    expect(settledAt({ resolvedAt: null, endTime: '2027-01-01T00:00:00Z' }, now)).toBeNull();
  });

  it('a winning share pays 1 sat minus the win fee (and the 1 sat payout fee)', () => {
    expect(winPayoutSats({ fees: { buyBps: 0, sellBps: 0, winBps: 200, limitBuyBps: 0, limitSellBps: 0 } }, 1000)).toBe(979n);
    expect(winPayoutSats(null, 0)).toBe(0n);
  });

  const resolved = market(M1, 'Snow?', {
    status: 'resolved',
    winningOutcomeId: 'y',
    resolvedAt: '2026-11-02T10:00:00Z',
    outcomes: [
      { outcomeId: 'y', title: 'Yes', imageUrl: null, frozen: true },
      { outcomeId: 'n', title: 'No', imageUrl: null, frozen: true },
    ],
    fees: { buyBps: 0, sellBps: 0, winBps: 200, limitBuyBps: 0, limitSellBps: 0 },
  });
  const voided = market(M1, 'Snow?', { status: 'resolved', winningOutcomeId: null });

  it('<predyx-market> resolved: the winner without "Frozen", the result in place of the ticket', async () => {
    const pos = { positions: [{ marketId: M1, outcomeId: 'y', shares: 1000, costBasisSats: '600', winner: true, marketResolved: true }] };
    const b = backend((p) => (p === `/markets/${M1}` ? resolved : p === `/markets/${M1}/prices` ? PRICES : p === '/me' ? meOf('a', '1') : p === '/me/positions' ? pos : p.endsWith('/chart') ? { marketId: M1, period: 'all', points: [{ outcomeId: 'y', time: 1_700_000_000, price: 0.6 }] } : undefined));
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-market', { 'market-id': M1 });
    await settle(el.shadowRoot!.querySelector('predyx-trade')!);
    const text = deepText(el);
    expect(text).toContain('Winner');
    expect(text).not.toContain('Frozen');
    expect(text).toContain('Resolved: Yes won');
    expect(text).toContain('You won');
    expect(text).toContain('979 sats'); // 1000 shares, 2% win fee, 1 sat payout fee
    expect(text).not.toContain('not open for trading');
    expect(el.shadowRoot!.querySelector('predyx-trade')!.shadowRoot!.querySelector('button[type="submit"]')).toBeNull();
    // the chart opens on the whole history and asks for the settled positions
    expect(b.urls.some((u) => u.includes('/chart') && u.includes('period=all'))).toBe(true);
    expect(b.urls.some((u) => u.startsWith('/me/positions') && u.includes('status=all'))).toBe(true);
  });

  it('<predyx-market> voided: a Voided badge, the last prices, the refund', async () => {
    const pos = { positions: [{ marketId: M1, outcomeId: 'n', shares: 500, costBasisSats: '240', winner: null, marketResolved: true }] };
    const b = backend((p) => (p === `/markets/${M1}` ? voided : p === `/markets/${M1}/prices` ? PRICES : p === '/me' ? meOf('a', '1') : p === '/me/positions' ? pos : undefined));
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-market', { 'market-id': M1 });
    await settle(el.shadowRoot!.querySelector('predyx-trade')!);
    const text = deepText(el);
    expect(text).toContain('Voided');
    expect(text).not.toMatch(/Resolved:/);
    expect(text).toContain('62%'); // the last price, not 0 %
    expect(el.shadowRoot!.querySelector('.oc-price.void')).not.toBeNull();
    expect(text).toContain('This market was voided. Every stake was refunded.');
    expect(text).toContain('Refunded to you');
    expect(text).toContain('240 sats');
  });

  it('<predyx-trade> paused: says trading is paused and keeps the last price', async () => {
    const b = backend((p) => (p === `/markets/${M1}` ? market(M1, 'Snow?', { status: 'paused', endTime: null }) : p === `/markets/${M1}/prices` ? PRICES : p === '/me' ? meOf('a', '1') : p === '/me/positions' ? { positions: [] } : undefined));
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-trade', { 'market-id': M1 });
    await settle(el);
    const text = deepText(el);
    expect(text).toContain("Trading is paused");
    expect(text).toContain('62%');
  });

  it('cards: resolved and voided markets have no Buy buttons and say how they ended', async () => {
    configure({ api: { fetch: backend((p) => (p === `/markets/${M1}/prices` ? PRICES : undefined)).fn }, locale: 'en', stream: { pollMs: 0 } });
    const r = await mount('predyx-market-card', { variant: 'quick' }, { market: resolved });
    expect(deepText(r)).toContain('Resolved to Yes');
    expect(r.shadowRoot!.querySelector('.yn')).toBeNull();
    const v = await mount('predyx-market-card', { variant: 'quick' }, { market: voided });
    expect(deepText(v)).toContain('Voided');
    expect(v.shadowRoot!.querySelector('.yn')).toBeNull();
    const f = await mount('predyx-market-card', { variant: 'featured' }, { market: resolved });
    expect(deepText(f)).toContain('See the result');
    expect(deepText(f)).not.toContain('Trade');
  });

  it('<predyx-portfolio>: settled positions show their result; open orders come from one paged read', async () => {
    const positions = [
      { marketId: M1, outcomeId: 'y', shares: 1000, costBasisSats: '600', winner: true, marketResolved: true },
      { marketId: M2, outcomeId: 'y', shares: 100, costBasisSats: '40', winner: null, marketResolved: true },
    ];
    const b = backend((p) => {
      if (p === '/me') return meOf('a', '1');
      if (p === '/me/positions') return { positions };
      if (p === '/me/orders') return { orders: [], page: 1, limit: 50, total: 0, hasMore: false };
      if (p === '/markets') return { markets: [resolved, market(M2, 'Rain?', { status: 'resolved', winningOutcomeId: null })], nextCursor: null };
      return undefined;
    });
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-portfolio');
    (el as unknown as { filter: string }).filter = 'resolved';
    await settle(el);
    const text = deepText(el);
    expect(text).toContain('Won · Paid 979 sats');
    expect(text).toContain('Voided');
    expect(text).toContain('Refunded · 40 sats');
    const orderReads = b.urls.filter((u) => u.startsWith('/me/orders'));
    expect(orderReads).toEqual(['/me/orders?page=1&limit=50']);
  });

  it('<predyx-transactions>: an order lock shows the market and the amount locked, not 0', async () => {
    const tx = { transactions: [{ type: 'LIMIT_LOCK', amountSats: '0', lockedSats: '102', orderId: 'o1', marketId: M1, createdAt: '2026-11-30T01:25:46Z' }], nextCursor: null };
    configure({ api: { fetch: backend((p) => (p === '/me/transactions' ? tx : p === `/markets/${M1}` ? market(M1, 'Snow?') : undefined)).fn }, locale: 'en', stream: { pollMs: 0 } });
    const text = deepText(await mount('predyx-transactions'));
    expect(text).toContain('Order placed (locked)');
    expect(text).toContain('Snow?');
    expect(text).toContain('102 sats');
    expect(text).not.toMatch(/\b0 sats/);
  });
});
