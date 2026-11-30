import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/index.ts';
import { configure, getKit, resetKit } from '../src/core/config.ts';
import { I18n } from '../src/core/i18n.ts';
import { themeVars } from '../src/core/theme.ts';
import type { Market } from '../src/core/types.ts';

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
  createdAt: '2026-01-01T00:00:00Z',
  outcomes: [
    { outcomeId: 'y', title: 'Yes', imageUrl: null, frozen: false },
    { outcomeId: 'n', title: 'No', imageUrl: null, frozen: false },
  ],
  winningOutcomeId: null,
  volumeSats: '123456',
  traderCount: 3,
  fees: { buyBps: 0, sellBps: 0, winBps: 0, limitBuyBps: 0, limitSellBps: 0 },
  ...o,
});

const M1 = '11111111-1111-4111-8111-111111111111';
const M2 = '22222222-2222-4222-8222-222222222222';
const PRICES = { marketId: M1, outcomes: [{ outcomeId: 'y', price: 0.62 }, { outcomeId: 'n', price: 0.38 }], updatedAt: null };

afterEach(() => {
  document.body.innerHTML = '';
  resetKit();
});

async function settle(el: Element): Promise<void> {
  // the price feed batches requests for 25 ms: let it fire
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 0));
    await (el as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
  }
}

/** Text of an element including every nested shadow root (components inside components). */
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

/** A fake partner backend: path (after the base url) -> JSON body, or a status number. */
function backend(routes: Record<string, unknown>, base = '/predyx') {
  const urls: string[] = [];
  const fn = vi.fn(async (u: RequestInfo | URL) => {
    const url = String(u);
    urls.push(url);
    const path = url.slice(base.length).split('?')[0]!;
    const key = Object.keys(routes).find((k) => k === path || (k.endsWith('*') && path.startsWith(k.slice(0, -1))));
    const r = key === undefined ? derived(routes, path, url) ?? 404 : routes[key];
    if (typeof r === 'number') return Response.json({ error: r === 401 ? 'not_signed_in' : 'x' }, { status: r });
    return Response.json(r);
  });
  return { fn: fn as unknown as typeof fetch, urls };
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

describe('<predyx-markets>', () => {
  it('lists markets from the partner handler, with prices', async () => {
    const b = backend({ '/markets': { markets: [market(M1, 'Will it snow?')], nextCursor: null }, [`/markets/${M1}/prices`]: PRICES });
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-markets');
    const text = deepText(el);
    expect(text).toContain('Will it snow?');
    expect(text).toContain('62%');
    expect(b.urls.every((u) => u.startsWith('/predyx/'))).toBe(true);
  });

  it('filters by type and category, caps with max, and shows a See all link', async () => {
    const list = [market(M1, 'Binary sports'), market(M2, 'Multi crypto', { type: 'multiple', categories: ['crypto'] })];
    configure({ api: { fetch: backend({ '/markets': { markets: list, nextCursor: null }, '/markets/*': PRICES }).fn }, locale: 'en', stream: { pollMs: 0 } });
    const binary = await mount('predyx-markets', { type: 'binary', 'more-href': '/all', card: 'quick' });
    expect(deepText(binary)).toContain('Binary sports');
    expect(deepText(binary)).not.toContain('Multi crypto');
    expect(binary.shadowRoot!.querySelector('a[part="see-all"]')?.getAttribute('href')).toBe('/all');
    const crypto = await mount('predyx-markets', { category: 'crypto', max: '1', 'no-header': '' });
    expect(deepText(crypto)).toContain('Multi crypto');
    expect(crypto.shadowRoot!.querySelectorAll('predyx-market-card')).toHaveLength(1);
    expect(crypto.shadowRoot!.querySelector('header')).toBeNull();
  });

  it('shows the empty and error states', async () => {
    configure({ api: { fetch: backend({ '/markets': { markets: [], nextCursor: null } }).fn, retries: 0 }, locale: 'en', stream: { pollMs: 0 } });
    expect(deepText(await mount('predyx-markets'))).toContain('No markets yet.');
    configure({ api: { fetch: backend({ '/markets': 500 }).fn, retries: 0 }, locale: 'en', stream: { pollMs: 0 } });
    expect(deepText(await mount('predyx-markets'))).toContain('Try again');
  });
});

describe('<predyx-market-card>', () => {
  it('quick variant: Yes / No links with prices in cents', async () => {
    configure({ api: { fetch: backend({ [`/markets/${M1}`]: market(M1, 'Snow?'), [`/markets/${M1}/prices`]: PRICES }).fn }, locale: 'en', stream: { pollMs: 0 }, priceFormat: 'cents' });
    const el = await mount('predyx-market-card', { 'market-id': M1, variant: 'quick', href: '/m/{id}' });
    const links = [...el.shadowRoot!.querySelectorAll('a[part="outcome"]')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([`/m/${M1}?outcome=y`, `/m/${M1}?outcome=n`]);
    expect(deepText(el)).toContain('Yes 62¢');
    expect(deepText(el)).toContain('No 38¢');
  });

  it('featured variant has a Trade link; a resolved market shows the winner instead of picks', async () => {
    configure({ api: { fetch: backend({}).fn }, locale: 'en', stream: { pollMs: 0 } });
    const card = document.createElement('predyx-market-card');
    card.market = market(M1, 'Big question', { status: 'resolved', winningOutcomeId: 'y' });
    card.variant = 'featured';
    card.href = '/m/{id}';
    document.body.append(card);
    await settle(card);
    expect(card.shadowRoot!.querySelector('a[part="trade"]')?.getAttribute('href')).toBe(`/m/${M1}`);
    expect(deepText(card)).toContain('✓ Yes');
    card.variant = 'quick';
    await settle(card);
    expect(card.shadowRoot!.querySelector('[part="ended"]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Resolved to Yes');
    expect(card.shadowRoot!.querySelectorAll('a[part="outcome"]')).toHaveLength(0);
  });

  it('badges: a countdown in the last day, "N days left" in the last week, "New" in the first', async () => {
    configure({ api: { fetch: backend({}).fn }, locale: 'en', stream: { pollMs: 0 } });
    const badge = async (o: Partial<Market>) => {
      const card = document.createElement('predyx-market-card');
      card.market = market(M1, 'Q', { createdAt: '2020-01-01T00:00:00Z', ...o });
      card.noChange = true;
      document.body.append(card);
      await settle(card);
      return card.shadowRoot!.querySelector('[part="badge"]')?.textContent?.trim() ?? null;
    };
    expect(await badge({ endTime: new Date(Date.now() + 90 * 60_000 + 30_000).toISOString() })).toBe('1h 30m left');
    expect(await badge({ endTime: new Date(Date.now() + 3 * 86_400_000 - 60_000).toISOString() })).toBe('3 days left');
    expect(await badge({ createdAt: new Date().toISOString() })).toBe('New');
    expect(await badge({})).toBeNull();
  });

  it('watchlist: the bookmark toggles the market in this browser', async () => {
    localStorage.removeItem('predyx-watchlist');
    configure({ api: { fetch: backend({}).fn }, locale: 'en', stream: { pollMs: 0 } });
    const card = document.createElement('predyx-market-card');
    card.market = market(M1, 'Q');
    document.body.append(card);
    await settle(card);
    const btn = card.shadowRoot!.querySelector('button[part="watch"]') as HTMLButtonElement;
    btn.click();
    await settle(card);
    expect(JSON.parse(localStorage.getItem('predyx-watchlist')!)).toEqual([M1]);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
  });

  it('quick-trade opens the trade panel in a dialog instead of following the link', async () => {
    configure({ api: { fetch: backend({ '/me': 401 }).fn }, locale: 'en', stream: { pollMs: 0 } });
    const card = document.createElement('predyx-market-card');
    card.market = market(M1, 'Q');
    card.prices = PRICES;
    card.variant = 'quick';
    card.href = '/m/{id}';
    card.quickTrade = true;
    document.body.append(card);
    await settle(card);
    const dialog = card.shadowRoot!.querySelector('dialog') as HTMLDialogElement & { showModal?: () => void };
    dialog.showModal ??= () => dialog.setAttribute('open', '');
    (card.shadowRoot!.querySelector('button[part="outcome"]') as HTMLButtonElement).click();
    await settle(card);
    expect(card.shadowRoot!.querySelector('predyx-trade')?.outcomeId).toBe('y');
  });
});

describe('account components', () => {
  const me = { externalUserId: 'u1', displayName: 'U', status: 'ACTIVE', availableSats: '10000', lockedSats: '500', createdAt: '2026-01-01T00:00:00Z' };

  it('<predyx-balance> shows available sats, or a sign-in button when signed out', async () => {
    configure({ api: { fetch: backend({ '/me': me }).fn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-balance', { href: '/portfolio', 'refresh-ms': '0' });
    expect(deepText(el)).toContain('10,000 sats');
    configure({ api: { fetch: backend({ '/me': 401 }).fn }, locale: 'en', stream: { pollMs: 0 } });
    const out = await mount('predyx-balance', { 'sign-in-href': '/login', 'refresh-ms': '0' });
    expect(out.shadowRoot!.querySelector('a[part="sign-in"]')?.getAttribute('href')).toBe('/login');
  });

  it('<predyx-portfolio-summary> totals cash and positions, with P&L', async () => {
    const pos = { positions: [{ marketId: M1, outcomeId: 'y', shares: 1000, costBasisSats: '500' }] };
    configure({ api: { fetch: backend({ '/me': me, '/me/positions': pos, [`/markets/${M1}`]: market(M1, 'Snow?'), [`/markets/${M1}/prices`]: PRICES }).fn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-portfolio-summary', { href: '/portfolio' });
    const text = deepText(el);
    expect(text).toContain('11,120 sats'); // 10,000 + 500 locked + 1,000 shares × 0.62
    expect(text).toContain('+120 sats');
    expect(text).toContain('Snow?YES · 1,000 @ 50%');
  });

  it('<predyx-orders> lists orders and cancels an open one after a confirm', async () => {
    const order = { orderId: 'o1', status: 'open', type: 'limit', side: 'buy', marketId: M1, outcomeId: 'y', shares: 10, amountSats: null, price: 0.4, stopPrice: null, filledShares: 0, averagePrice: null, proceedsSats: null, rejection: null, createdAt: '2026-01-01T00:00:00Z' };
    const calls: string[] = [];
    const base = backend({ '/me/orders': { orders: [order] }, [`/markets/${M1}`]: market(M1, 'Snow?') });
    const fetchFn = (async (u: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        calls.push(String(u));
        return Response.json({ orderId: 'o1', cancelled: true, refundSats: '4' });
      }
      return base.fn(u, init);
    }) as typeof fetch;
    configure({ api: { fetch: fetchFn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-orders', { 'market-id': M1 });
    expect(deepText(el)).toContain('Buy YesLimit ·');
    let cancelled = false;
    el.addEventListener('predyx-order-cancelled', () => (cancelled = true));
    (el.shadowRoot!.querySelector('button.danger') as HTMLButtonElement).click();
    await settle(el);
    (el.shadowRoot!.querySelector('.confirm button.danger') as HTMLButtonElement).click();
    await settle(el);
    expect(calls).toEqual([`/predyx/orders/o1?marketId=${M1}`]); // only that market's cached reads are dropped
    expect(cancelled).toBe(true);
  });

  it('<predyx-transactions> lists movements; a backend without the route says so', async () => {
    const tx = { transactions: [{ type: 'trade.buy', amountSats: '-2000', marketId: M1, createdAt: '2026-01-02T00:00:00Z' }] };
    configure({ api: { fetch: backend({ '/me/transactions': tx, [`/markets/${M1}`]: market(M1, 'Snow?') }).fn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-transactions', { 'market-href': '/m/{id}' });
    expect(deepText(el)).toContain('Bought shares');
    expect(deepText(el)).toContain('−2,000 sats');
    configure({ api: { fetch: backend({}).fn, retries: 0 }, locale: 'en', stream: { pollMs: 0 } });
    expect(deepText(await mount('predyx-transactions'))).toContain('not available');
  });

  it('<predyx-transactions> shows the API ledger types in words, never as codes', async () => {
    const tx = {
      transactions: [
        { type: 'PARTNER_ALLOCATE', amountSats: '20000', marketId: null, createdAt: '2026-01-01T00:00:00Z' },
        { type: 'BUY_SHARE', amountSats: '-2000', marketId: M1, createdAt: '2026-01-02T00:00:00Z' },
        { type: 'SELL_SHARE', amountSats: '1000', marketId: M1, createdAt: '2026-01-03T00:00:00Z' },
        { type: 'SOMETHING_NEW', amountSats: '5', marketId: null, createdAt: '2026-01-04T00:00:00Z' },
      ],
    };
    configure({ api: { fetch: backend({ '/me/transactions': tx, [`/markets/${M1}`]: market(M1, 'Snow?') }).fn }, locale: 'en', stream: { pollMs: 0 } });
    const text = deepText(await mount('predyx-transactions'));
    for (const words of ['Received from the site', 'Bought shares', 'Sold shares', 'Something new']) expect(text).toContain(words);
    expect(text).not.toMatch(/BUY_SHARE|SELL_SHARE|PARTNER_ALLOCATE|SOMETHING_NEW/);
  });

  it('<predyx-categories> groups open markets by category', async () => {
    const list = [market(M1, 'A'), market(M2, 'B', { categories: ['crypto'], volumeSats: '5' })];
    configure({ api: { fetch: backend({ '/markets': { markets: list, nextCursor: null } }).fn }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-categories', { href: '/markets?category={category}' });
    const hrefs = [...el.shadowRoot!.querySelectorAll('a[part="tile"]')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/markets?category=crypto', '/markets?category=sports']);
    expect(deepText(el)).toContain('Crypto');
  });
});

describe('per-element base-url', () => {
  it('an element with base-url talks to that route; the others keep the kit-wide one', async () => {
    const urls: string[] = [];
    const fetchFn = (async (u: RequestInfo | URL) => {
      urls.push(String(u));
      return String(u).startsWith('/other/') ? Response.json({ markets: [], nextCursor: null }) : Response.json({ markets: [market(M1, 'Main')], nextCursor: null });
    }) as typeof fetch;
    configure({ api: { fetch: fetchFn }, locale: 'en', stream: { pollMs: 0 } });
    const other = await mount('predyx-markets', { 'base-url': '/other' });
    const main = await mount('predyx-markets');
    expect(deepText(other)).toContain('No markets yet.');
    expect(deepText(main)).toContain('Main');
    expect(urls.some((u) => u.startsWith('/other/markets'))).toBe(true);
  });
});

describe('theming hooks', () => {
  it('priceFormat "cents" shows share prices in cents', async () => {
    const b = backend({ '/markets': { markets: [market(M1, 'Will it snow?')], nextCursor: null }, [`/markets/${M1}/prices`]: PRICES });
    configure({ api: { fetch: b.fn }, locale: 'en', stream: { pollMs: 0 }, priceFormat: 'cents' });
    const text = deepText(await mount('predyx-markets'));
    expect(text).toContain('62¢');
    expect(text).not.toContain('62%');
  });

  it('<predyx-config price-format="cents"> sets the same option', async () => {
    await mount('predyx-config', { 'price-format': 'cents' });
    expect(getKit().priceFormat).toBe('cents');
  });

  it('default stays percent', () => {
    expect(getKit().priceFormat).toBe('percent');
  });

  it('fontMono maps to --predyx-font-mono, used by numbers', () => {
    expect(themeVars({ fontMono: "'IBM Plex Mono', monospace" })['--predyx-font-mono']).toBe("'IBM Plex Mono', monospace");
  });
});

describe('strings', () => {
  it('English is built in; a partner adds a language with configure({ strings })', () => {
    const i18n = new I18n({ de: { 'trade.buy': 'Kaufen' } });
    expect(i18n.t('en', 'trade.buy')).toBe('Buy');
    expect(i18n.t('de-AT', 'trade.buy')).toBe('Kaufen');
    expect(i18n.t('de', 'trade.sell')).toBe('Sell');
    expect(i18n.t('xx', 'trade.buy')).toBe('Buy');
  });
});
