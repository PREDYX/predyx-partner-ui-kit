import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/index.ts';
import { configure, getKit, resetKit } from '../src/core/config.ts';
import type { Market } from '../src/core/types.ts';

const M1 = '11111111-1111-4111-8111-111111111111';
const M2 = '22222222-2222-4222-8222-222222222222';
const M3 = '33333333-3333-4333-8333-333333333333';
const fees = { buyBps: 100, sellBps: 100, winBps: 0, limitBuyBps: 0, limitSellBps: 0 };

const market = (id: string, title: string, o: Partial<Market> = {}): Market => ({
  marketId: id,
  title,
  description: null,
  imageUrl: null,
  categories: ['sports'],
  type: 'binary',
  pricing: 'lmsr',
  status: 'open',
  endTime: null,
  createdAt: '2020-01-01T00:00:00Z',
  outcomes: [
    { outcomeId: 'y', title: 'Yes', imageUrl: null, frozen: false },
    { outcomeId: 'n', title: 'No', imageUrl: null, frozen: false },
  ],
  winningOutcomeId: null,
  volumeSats: '1000',
  traderCount: 1,
  fees,
  ...o,
});
const prices = (id: string, y = 0.6) => ({ marketId: id, outcomes: [{ outcomeId: 'y', price: y }, { outcomeId: 'n', price: 1 - y }], updatedAt: null });

afterEach(() => {
  document.body.innerHTML = '';
  resetKit();
});

async function settle(el: Element): Promise<void> {
  // the price feed batches requests for 25 ms: let it fire
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 10; i++) {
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

/** path (after /predyx) -> body | status; `*` suffix matches a prefix. POST/DELETE go to `writes`. */
function backend(routes: Record<string, unknown>, writes: Array<{ method: string; url: string; body: unknown }> = []) {
  return (async (u: RequestInfo | URL, init?: RequestInit) => {
    const url = String(u);
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      writes.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
      const r = routes[`${method} ${url.slice('/predyx'.length)}`];
      return Response.json(r ?? { accepted: true, order: { status: 'open' } }, { status: 202 });
    }
    const path = url.slice('/predyx'.length).split('?')[0]!;
    const key = Object.keys(routes).find((k) => k === path || (k.endsWith('*') && path.startsWith(k.slice(0, -1))));
    const r = key === undefined ? derived(routes, path, url) ?? 404 : routes[key];
    if (typeof r === 'number') return Response.json({ error: 'x' }, { status: r });
    return Response.json(r);
  }) as typeof fetch;
}

/** Answers GET /prices?marketIds= and /categories from the per-market routes a test gives. */
function derived(routes: Record<string, unknown>, path: string, url: string): unknown {
  const lookup = (p: string) => {
    const k = Object.keys(routes).find((x) => x === p || (x.endsWith('*') && p.startsWith(x.slice(0, -1))));
    return k === undefined ? undefined : routes[k];
  };
  if (path === '/prices') {
    const ids = (new URL(url, 'http://x').searchParams.get('marketIds') ?? '').split(',').filter(Boolean);
    const prices = ids
      .map((id) => {
        const r = lookup(`/markets/${id}/prices`) as { marketId?: string } | number | undefined;
        return r && typeof r === 'object' ? { ...r, marketId: id } : null;
      })
      .filter(Boolean);
    return { prices };
  }
  if (path === '/categories') {
    const list = (lookup('/markets') as { markets?: Array<{ categories: string[]; status: string }> } | undefined)?.markets ?? [];
    const counts = new Map<string, { marketCount: number; openMarketCount: number }>();
    for (const m of list) for (const c of m.categories) {
      const x = counts.get(c) ?? { marketCount: 0, openMarketCount: 0 };
      x.marketCount++;
      if (m.status === 'open') x.openMarketCount++;
      counts.set(c, x);
    }
    return { categories: [...counts].map(([slug, x]) => ({ slug, ...x })) };
  }
  return undefined;
}


async function mount<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}): Promise<HTMLElementTagNameMap[K]> {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  document.body.append(el);
  await settle(el);
  return el;
}

const titles = (el: Element) => [...el.shadowRoot!.querySelectorAll('predyx-market-card')].map((c) => (c as HTMLElementTagNameMap['predyx-market-card']).market?.title);

describe('<predyx-markets>: sorts, filters, layouts', () => {
  const list = [
    market(M1, 'Busy', { traderCount: 50, volumeSats: '100', endTime: new Date(Date.now() + 40 * 86_400_000).toISOString() }),
    market(M2, 'Rich', { traderCount: 5, volumeSats: '2000000', type: 'multiple', endTime: new Date(Date.now() + 3 * 86_400_000).toISOString() }),
    market(M3, 'Fresh', { traderCount: 1, volumeSats: '10', createdAt: new Date().toISOString() }),
  ];
  const setup = () => configure({ api: { fetch: backend({ '/markets': { markets: list, nextCursor: null }, '/markets/*': prices(M1) }) }, locale: 'en', stream: { pollMs: 0 } });

  it('sort, category, type and search go to the server (the whole catalogue), and its order is kept', async () => {
    const urls: string[] = [];
    const fetchFn = backend({ '/markets': { markets: list, nextCursor: null }, '/markets/*': prices(M1) });
    configure({ api: { fetch: (async (u: RequestInfo | URL, i?: RequestInit) => (urls.push(String(u)), fetchFn(u, i))) as typeof fetch }, locale: 'en', stream: { pollMs: 0 } });
    expect(titles(await mount('predyx-markets', { sort: 'volume', category: 'sports', type: 'binary', q: 'cup' }))).toEqual(list.filter((m) => m.categories.includes('sports') && m.type === 'binary').map((m) => m.title));
    const q = new URL(urls.find((u) => u.startsWith('/predyx/markets?'))!, 'http://x').searchParams;
    expect(Object.fromEntries(q)).toMatchObject({ sort: 'volume', category: 'sports', type: 'binary', q: 'cup', status: 'open' });
    // with max, only that many are asked for
    urls.length = 0;
    await mount('predyx-markets', { max: '2' });
    expect(new URL(urls.find((u) => u.startsWith('/predyx/markets?'))!, 'http://x').searchParams.get('limit')).toBe('6');
    // prices of every card in one bulk request
    expect(urls.filter((u) => u.startsWith('/predyx/prices?')).length).toBeLessThanOrEqual(1);
    expect(urls.some((u) => /\/markets\/[^/?]+\/prices/.test(u))).toBe(false);
  });

  it('filters: ends within, min volume, type, exclude; reset brings all back', async () => {
    setup();
    expect(titles(await mount('predyx-markets', { 'ends-within': '7' }))).toEqual(['Rich']);
    expect(titles(await mount('predyx-markets', { 'min-volume': '1000000' }))).toEqual(['Rich']);
    expect(titles(await mount('predyx-markets', { exclude: M1, type: 'binary' }))).toEqual(['Fresh']);
    const el = await mount('predyx-markets', { 'min-volume': '1000000' });
    (el.shadowRoot!.querySelector('.reset') as HTMLButtonElement).click();
    await settle(el);
    expect(titles(el)).toHaveLength(3);
  });

  it('hide-empty renders nothing when no market is left (a "more like this" section)', async () => {
    setup();
    const el = await mount('predyx-markets', { category: 'none-like-this', 'hide-empty': '', heading: 'More' });
    expect(el.shadowRoot!.textContent!.trim()).toBe('');
  });

  it('watchlist filter shows only watched markets', async () => {
    localStorage.setItem('predyx-watchlist', JSON.stringify([M3]));
    setup();
    expect(titles(await mount('predyx-markets', { watchlist: '' }))).toEqual(['Fresh']);
    localStorage.removeItem('predyx-watchlist');
  });

  it('table layout lists markets as rows; carousel shows one at a time with dots', async () => {
    setup();
    const table = await mount('predyx-markets', { layout: 'table', href: '/m/{id}' });
    expect(table.shadowRoot!.querySelectorAll('table[part="table"] tbody tr')).toHaveLength(3);
    const car = await mount('predyx-markets', { layout: 'carousel', autoplay: '0', 'no-header': '' });
    expect(car.shadowRoot!.querySelectorAll('predyx-market-card')).toHaveLength(1);
    expect(car.shadowRoot!.querySelectorAll('button.dot')).toHaveLength(3);
    (car.shadowRoot!.querySelectorAll('button.dot')[2] as HTMLButtonElement).click();
    await settle(car);
    expect(titles(car)).toEqual(['Fresh']);
  });
});

describe('<predyx-market>: order book ladder', () => {
  it('shows asks above bids with spread and totals; a level prefills a limit order in the trade panel', async () => {
    const book = { marketId: M1, outcomeId: 'y', bids: [{ price: 0.58, shares: 100 }], asks: [{ price: 0.62, shares: 200 }, { price: 0.64, shares: 50 }], sequence: 1 };
    configure({ api: { fetch: backend({ [`/markets/${M1}`]: market(M1, 'Q', { pricing: 'clob' }), [`/markets/${M1}/prices`]: prices(M1), [`/markets/${M1}/chart`]: { marketId: M1, period: '1d', points: [] }, [`/markets/${M1}/orderbook`]: book, [`/markets/${M1}/trades`]: { trades: [] }, '/me': 401 }) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-market', { 'market-id': M1 });
    const rows = [...el.shadowRoot!.querySelectorAll('.ladder tbody tr')].map((r) => r.className.trim());
    expect(rows).toEqual(['lv ask', 'lv ask', 'mid', 'lv bid']);
    expect(el.shadowRoot!.querySelector('.ladder tr.mid')!.textContent!.replace(/\s+/g, ' ')).toContain('Spread 4%');
    let picked: unknown = null;
    el.addEventListener('predyx-book-select', (e) => (picked = (e as CustomEvent).detail));
    (el.shadowRoot!.querySelector('.ladder tr.ask') as HTMLElement).click();
    await settle(el);
    expect(picked).toMatchObject({ price: 0.64, side: 'buy' });
    const trade = el.shadowRoot!.querySelector('predyx-trade')!;
    expect(trade.kind).toBe('limit');
    expect(trade.limitIn).toBe('64');
  });
});

describe('<predyx-market>: pricing-aware sections', () => {
  it('a pure LMSR market has no order book section and never asks for one', async () => {
    const urls: string[] = [];
    const fetchFn = backend({ [`/markets/${M1}`]: market(M1, 'Q'), [`/markets/${M1}/prices`]: prices(M1), [`/markets/${M1}/chart`]: { marketId: M1, period: '1d', points: [] }, [`/markets/${M1}/trades`]: { trades: [] }, '/me': 401 });
    configure({ api: { fetch: (async (u: RequestInfo | URL, i?: RequestInit) => (urls.push(String(u)), fetchFn(u, i))) as typeof fetch }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-market', { 'market-id': M1 });
    expect(el.shadowRoot!.querySelector('.ladder')).toBeNull();
    expect(urls.some((u) => u.includes('/orderbook'))).toBe(false);
  });
});

describe('<predyx-trade>', () => {
  const me = { externalUserId: 'u', displayName: null, status: 'ACTIVE', availableSats: '50000', lockedSats: '0', createdAt: '' };
  const routes = (extra: Record<string, unknown> = {}) => ({ [`/markets/${M1}`]: market(M1, 'Q'), [`/markets/${M1}/prices`]: prices(M1, 0.5), '/me': me, '/me/positions': { positions: [] }, ...extra });

  const buyQuote = { side: 'buy', marketId: M1, outcomeId: 'y', amountSats: '2000', shares: 3960, costSats: '1980', feeSats: '20', totalSats: '2000', averagePrice: 0.5, price: 0.5, priceImpact: 0, maxPayoutSats: '3960' };
  const waitQuote = async (el: HTMLElement) => {
    await new Promise((r) => setTimeout(r, 320));
    await settle(el);
  };

  it('quick amounts add sats; the preview is the server quote: shares, fee, to win after the win fee, return', async () => {
    const urls: string[] = [];
    const fetchFn = backend(routes({ [`/markets/${M1}/quote`]: buyQuote }));
    configure({ api: { fetch: (async (u: RequestInfo | URL, i?: RequestInit) => (urls.push(String(u)), fetchFn(u, i))) as typeof fetch }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-trade', { 'market-id': M1, 'outcome-id': 'y' });
    const quick = [...el.shadowRoot!.querySelectorAll('.quick button')] as HTMLButtonElement[];
    expect(quick.map((b) => b.textContent!.trim())).toEqual(['+100 sats', '+1,000 sats', '+10K sats']);
    quick[1]!.click();
    quick[1]!.click();
    await settle(el);
    expect(el.amount).toBe('2000');
    expect(deepText(el)).toContain('You get—'); // no spot-price guess while the quote runs
    await waitQuote(el);
    const text = deepText(el);
    expect(text).toContain('You pay2,000 sats');
    expect(text).toContain('You get3,960 shares');
    expect(text).toContain('Fee20 sats');
    expect(text).toContain('To win3,959 sats'); // floor(shares - win fee - 1)
    expect(text).toMatch(/Return if it wins\+9[78]/);
    const q = new URL(urls.find((u) => u.includes('/quote?'))!, 'http://x').searchParams;
    expect(Object.fromEntries(q)).toMatchObject({ outcomeId: 'y', side: 'buy', amountSats: '2000' });
    // no share field anywhere
    expect(el.shadowRoot!.querySelector('#shares')).toBeNull();
  });

  it('sell by amount: the quote says how many shares it takes; the order goes out as an amount', async () => {
    const writes: Array<{ method: string; url: string; body: any }> = [];
    const sellQuote = { side: 'sell', marketId: M1, outcomeId: 'y', amountSats: '1003', shares: 2100, grossSats: '1015', feeSats: '12', averagePrice: 0.483, price: 0.5, priceImpact: -0.034 };
    const allQuote = { ...sellQuote, amountSats: '2400', shares: 5000, grossSats: '2430' };
    const r = routes({ '/me/positions': { positions: [{ marketId: M1, outcomeId: 'y', shares: 5000, costBasisSats: '2500' }] } });
    const fetchFn = backend(r, writes);
    configure({
      api: { fetch: (async (u: RequestInfo | URL, i?: RequestInit) => (String(u).includes('/quote?') ? Response.json(String(u).includes('shares=') ? allQuote : sellQuote) : fetchFn(u, i))) as typeof fetch },
      locale: 'en',
      stream: { pollMs: 0 },
    });
    const el = await mount('predyx-trade', { 'market-id': M1, 'outcome-id': 'y', side: 'sell' });
    await waitQuote(el);
    expect(deepText(el)).toContain('Your position pays up to 2,400 sats now');
    el.amount = '1000';
    await settle(el);
    await waitQuote(el);
    expect(deepText(el)).toContain('You sell2,100 shares');
    expect(deepText(el)).toContain('You receive1,003 sats');
    (el.shadowRoot!.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(el);
    expect(writes.at(-1)!.body).toMatchObject({ side: 'sell', amountSats: '1000' });
    expect(writes.at(-1)!.body.shares).toBeUndefined();
    // more than the position pays: refused before sending
    el.amount = '5000';
    await settle(el);
    (el.shadowRoot!.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(el);
    expect(deepText(el)).toContain('Your position pays at most 2,400 sats now.');
    // "All" sells the exact holding
    (el.shadowRoot!.querySelectorAll('.quick button')[2] as HTMLButtonElement).click();
    await waitQuote(el);
    expect(el.amount).toBe('2400');
    (el.shadowRoot!.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(el);
    expect(writes.at(-1)!.body).toMatchObject({ side: 'sell', shares: 5000 });
  });

  it('limit orders by amount (whole shares at the price, whole cents); none on an LMSR market', async () => {
    const writes: Array<{ method: string; url: string; body: any }> = [];
    configure({ api: { fetch: backend(routes({ [`/markets/${M1}`]: market(M1, 'Q', { pricing: 'clob' }) }), writes) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-trade', { 'market-id': M1, 'outcome-id': 'y', kind: 'limit' });
    el.amount = '1000';
    el.limitIn = '62.5';
    await settle(el);
    (el.shadowRoot!.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(el);
    expect(deepText(el)).toContain('Use whole cents from 1 to 99.');
    el.limitIn = '62';
    await settle(el);
    expect(deepText(el)).toContain('Estimated shares1,612'); // floor(1000 / 0.62)
    (el.shadowRoot!.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(el);
    expect(writes.at(-1)!.body).toMatchObject({ type: 'limit', side: 'buy', amountSats: '1000', price: 0.62 });

    configure({ api: { fetch: backend(routes()) }, locale: 'en', stream: { pollMs: 0 } });
    const lmsr = await mount('predyx-trade', { 'market-id': M1, 'outcome-id': 'y', kind: 'limit' });
    expect(lmsr.shadowRoot!.querySelector('#kind')).toBeNull();
    expect(lmsr.kind).toBe('market');
  });

  it('a filled order shows a receipt', async () => {
    configure({ api: { fetch: backend(routes({ 'POST /trades': { accepted: true, order: { status: 'filled', filledShares: 4000, averagePrice: 0.5 } } })) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-trade', { 'market-id': M1, 'outcome-id': 'y' });
    el.amount = '2000';
    await settle(el);
    (el.shadowRoot!.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(el);
    const receipt = el.shadowRoot!.querySelector('[part="receipt"]')!.textContent!.replace(/\s+/g, ' ');
    expect(receipt).toContain('Order filled');
    expect(receipt).toContain('Shares: 4,000 @ 50%');
    expect(receipt).toContain('Pays 3,999 sats if Yes wins'); // after the win fee and the 1 sat
  });
});

describe('<predyx-portfolio> and <predyx-transactions> filters', () => {
  it('positions: open by default, settled and all on demand; search by market title', async () => {
    const positions = { positions: [{ marketId: M1, outcomeId: 'y', shares: 10, costBasisSats: '5' }, { marketId: M2, outcomeId: 'y', shares: 7, costBasisSats: '3', marketResolved: true }] };
    const routes = { '/me': { externalUserId: 'u', displayName: null, status: 'ACTIVE', availableSats: '0', lockedSats: '0', createdAt: '' }, '/me/positions': positions, '/markets': { markets: [market(M1, 'Alpha'), market(M2, 'Beta', { status: 'resolved', winningOutcomeId: 'y' })], nextCursor: null }, '/markets/*': prices(M1), '/me/orders': { orders: [] } };
    configure({ api: { fetch: backend(routes) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-portfolio');
    const rows = () => [...el.shadowRoot!.querySelectorAll('table[part="positions"] tbody tr')].map((r) => r.querySelector('td')!.textContent!.trim().split(/\s+/)[0]);
    expect(rows()).toEqual(['Alpha']);
    el.filter = 'resolved';
    await settle(el);
    expect(rows()).toEqual(['Beta']);
    expect(deepText(el)).toContain('Won');
    el.filter = 'all';
    el.search = 'alp';
    await settle(el);
    expect(rows()).toEqual(['Alpha']);
  });

  it('transactions: filter by kind', async () => {
    const tx = { transactions: [{ type: 'trade.buy', amountSats: '-10', createdAt: '2026-01-01T00:00:00Z' }, { type: 'payout', amountSats: '20', createdAt: '2026-01-02T00:00:00Z' }, { type: 'allocation', amountSats: '100', createdAt: '2026-01-03T00:00:00Z' }] };
    configure({ api: { fetch: backend({ '/me/transactions': tx }) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-transactions');
    const count = () => el.shadowRoot!.querySelectorAll('tbody tr').length;
    expect(count()).toBe(3);
    (el.shadowRoot!.querySelectorAll('.chip')[3] as HTMLButtonElement).click(); // payouts
    await settle(el);
    expect(count()).toBe(1);
  });
});

describe('live events', () => {
  it('<predyx-notifications> shows the user\'s fills and payouts; a resolution only for held markets', async () => {
    configure({ api: { fetch: backend({ [`/markets/${M1}`]: market(M1, 'Snow?'), [`/markets/${M2}`]: market(M2, 'Rain?'), '/me/positions': { positions: [{ marketId: M1, outcomeId: 'y', shares: 3 }] } }) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-notifications', { duration: '0', max: '5' });
    const ev = getKit().events;
    ev.dispatch({ type: 'trade.filled', data: { externalUserId: 'u', marketId: M1, side: 'buy', shares: 1234 } });
    ev.dispatch({ type: 'market.resolved', data: { marketId: M2, winningOutcomeId: 'y' } });
    ev.dispatch({ type: 'market.resolved', data: { marketId: M1, winningOutcomeId: 'y' } });
    await settle(el);
    await new Promise((r) => setTimeout(r, 20));
    await settle(el);
    const toasts = [...el.shadowRoot!.querySelectorAll('li')].map((li) => li.textContent!.replace(/\s+/g, ' ').trim());
    expect(toasts, JSON.stringify(toasts)).toContain('Bought 1,234 sharesSnow? ×');
    expect(toasts).toContain('Market resolved: Yes wonSnow? ×');
    expect(toasts.some((t) => t.includes('Rain?'))).toBe(false);
  });

  it('account components reload on the user\'s events; <predyx-balance> shows the change', async () => {
    let available = '1000';
    const fetchFn = backend({});
    const wrapped = (async (u: RequestInfo | URL, init?: RequestInit) =>
      String(u).endsWith('/me') ? Response.json({ externalUserId: 'u', displayName: null, status: 'ACTIVE', availableSats: available, lockedSats: '0', createdAt: '' }) : fetchFn(u, init)) as typeof fetch;
    configure({ api: { fetch: wrapped }, locale: 'en', stream: { pollMs: 0 } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    try {
      const el = document.createElement('predyx-balance');
      el.setAttribute('refresh-ms', '0');
      document.body.append(el);
      await vi.advanceTimersByTimeAsync(10);
      available = '1500';
      getKit().events.dispatch({ type: 'balance.allocated', data: { externalUserId: 'u', amountSats: '500' } });
      await vi.advanceTimersByTimeAsync(800);
      await el.updateComplete;
      expect(el.shadowRoot!.querySelector('[part="amount"]')!.textContent).toBe('1,500 sats');
      expect(el.shadowRoot!.querySelector('[part="delta"]')!.textContent).toBe('+500 sats');
    } finally {
      vi.useRealTimers();
    }
  });

  it('<predyx-config events> turns the event channel on at <base-url>/events', async () => {
    await mount('predyx-config', { 'base-url': '/api/predyx', events: '' });
    expect(getKit().events.url).toBe('/api/predyx/events');
  });
});

describe('<predyx-portfolio>: open orders in every market', () => {
  it('reads the paged list once (no per-market loop), also markets the list did not include', async () => {
    const urls: string[] = [];
    const order = { orderId: 'o1', status: 'open', type: 'limit', side: 'buy', marketId: M2, outcomeId: 'y', shares: 100, amountSats: null, price: 0.05, stopPrice: null, filledShares: 0, averagePrice: null, proceedsSats: null, rejection: null, createdAt: '2026-11-30T00:00:00Z' };
    const routes = {
      '/me': { externalUserId: 'u', displayName: null, status: 'ACTIVE', availableSats: '0', lockedSats: '0', createdAt: '' },
      '/me/positions': { positions: [] },
      '/markets': { markets: [market(M1, 'Alpha')], nextCursor: null },
      [`/markets/${M2}`]: market(M2, 'Beta', { pricing: 'clob' }),
      '/me/orders': { orders: [order], page: 1, limit: 50, total: 1, hasMore: false },
    };
    const fetchFn = backend(routes);
    configure({ api: { fetch: (async (u: RequestInfo | URL, i?: RequestInit) => (urls.push(String(u)), fetchFn(u, i))) as typeof fetch }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-portfolio');
    (el as unknown as { tab: string }).tab = 'orders';
    await settle(el);
    const orderCalls = urls.filter((u) => u.startsWith('/predyx/me/orders'));
    expect(orderCalls).toHaveLength(1);
    expect(orderCalls[0]).not.toContain('marketId=');
    expect(deepText(el)).toContain('Beta');
  });
});
