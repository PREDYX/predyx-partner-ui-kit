import { afterEach, describe, expect, it } from 'vitest';
import '../src/index.ts';
import { configure, getKit, resetKit } from '../src/core/config.ts';
import { formatMoney } from '../src/core/format.ts';
import type { Market } from '../src/core/types.ts';
import { Unit } from '../src/core/units.ts';

const M1 = '11111111-1111-4111-8111-111111111111';
const fees = { buyBps: 100, sellBps: 100, winBps: 0, limitBuyBps: 0, limitSellBps: 0 };
const TIDE = { code: 'TIDE', satsPerUnit: 10 };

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
const me = { externalUserId: 'u', displayName: null, status: 'ACTIVE', availableSats: '50000', lockedSats: '0', createdAt: '' };

afterEach(() => {
  document.body.innerHTML = '';
  resetKit();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function settle(el: Element): Promise<void> {
  await sleep(40);
  for (let i = 0; i < 10; i++) {
    await sleep(0);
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

/** A fake partner backend: routes are functions of the request so a test can change answers. */
function backend(route: (path: string, url: string) => unknown, calls: string[] = []) {
  return (async (u: RequestInfo | URL, init?: RequestInit) => {
    const url = String(u);
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    if ((init?.method ?? 'GET') !== 'GET') return Response.json({ accepted: true, order: { status: 'filled', filledShares: 10, averagePrice: 0.5 } }, { status: 202 });
    const path = url.slice('/predyx'.length).split('?')[0]!;
    const r = route(path, url);
    if (r === undefined || typeof r === 'number') return Response.json({ error: 'x' }, { status: typeof r === 'number' ? r : 404 });
    return Response.json(r);
  }) as typeof fetch;
}

async function mount<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}): Promise<HTMLElementTagNameMap[K]> {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  document.body.append(el);
  await settle(el);
  return el;
}

describe('whole shares and whole units', () => {
  it('money in the display unit is always whole by default, rounded in the platform favour', async () => {
    const unit = new Unit(TIDE);
    expect(unit.decimals).toBe(0);
    expect(formatMoney(1993, unit, 'en')).toBe('199 TIDE');
    expect(formatMoney(1999, unit, 'en')).toBe('199 TIDE'); // never up
    // what the user pays or is charged: up; what the user receives or holds: down
    expect(formatMoney(481, unit, 'en', { round: 'up' })).toBe('49 TIDE');
    expect(formatMoney(481, unit, 'en')).toBe('48 TIDE');
    expect(formatMoney(2000, unit, 'en', { round: 'up' })).toBe('200 TIDE');
    // a debit or a loss grows, never shrinks
    expect(formatMoney(-481, unit, 'en', { signed: true })).toBe('−49 TIDE');
    expect(formatMoney(-480, unit, 'en', { signed: true })).toBe('−48 TIDE');
    expect(formatMoney(481, unit, 'en', { signed: true })).toBe('+48 TIDE');
    for (const s of [1, 9, 481, 1995, 123_456_789]) for (const round of ['up', 'down'] as const) expect(formatMoney(s, unit, 'en', { round })).not.toContain('.'); // no decimal point at all
    expect(unit.fromSats(481, 'up')).toBe('49');
    expect(unit.fromSats(-481)).toBe('-49');
    expect(formatMoney(29_000_000, unit, 'en')).toBe('2,900,000 TIDE');
    // a unit with decimals keeps them
    expect(formatMoney(1993, new Unit({ ...TIDE, decimals: 1 }), 'en')).toBe('199.3 TIDE');
  });

  it('a buy preview shows what the user pays, whole shares (floored) and the fee apart', async () => {
    const quote = { side: 'buy', marketId: M1, outcomeId: 'y', amountSats: '2000', shares: 2892.24, costSats: '1990', feeSats: '10', totalSats: '2000', averagePrice: 0.688, price: 0.68, priceImpact: 0.01, maxPayoutSats: '2892' };
    const route = (p: string) => (p === `/markets/${M1}` ? market(M1, 'Q') : p === '/prices' ? { prices: [{ marketId: M1, outcomes: [{ outcomeId: 'y', price: 0.68 }], updatedAt: null }] } : p === '/me' ? me : p === '/me/positions' ? { positions: [] } : p.endsWith('/quote') ? quote : undefined);
    configure({ api: { fetch: backend(route) }, unit: TIDE, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-trade', { 'market-id': M1, 'outcome-id': 'y' });
    el.amount = '200';
    await settle(el);
    await sleep(320);
    await settle(el);
    const text = deepText(el);
    expect(text).toContain('You pay200 TIDE');
    expect(text).toContain('You get2,892 shares');
    expect(text).not.toContain('2,892.24');
    expect(text).toContain('Fee1 TIDE');
    expect(text).toContain('To win289 TIDE'); // 2,892 shares - 1 sat = 2,891 sats, rounded down
  });

  it('a sell preview: whole shares sold and proceeds rounded down', async () => {
    const sell = { side: 'sell', marketId: M1, outcomeId: 'y', amountSats: '1009', shares: 2100.7, grossSats: '1020', feeSats: '0', averagePrice: 0.48, price: 0.5, priceImpact: 0 };
    const route = (p: string) => (p === `/markets/${M1}` ? market(M1, 'Q') : p === '/prices' ? { prices: [] } : p === '/me' ? me : p === '/me/positions' ? { positions: [{ marketId: M1, outcomeId: 'y', shares: 5000.6 }] } : p.endsWith('/quote') ? sell : undefined);
    configure({ api: { fetch: backend(route) }, unit: TIDE, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-trade', { 'market-id': M1, 'outcome-id': 'y', side: 'sell' });
    el.amount = '100';
    await settle(el);
    await sleep(320);
    await settle(el);
    const text = deepText(el);
    expect(text).toContain('You sell2,100 shares');
    expect(text).toContain('You receive100 TIDE');
    expect(text).not.toMatch(/Fee\d/); // no fee row when the fee is zero
  });

  it('activity shows the stake the user paid; a fill toast too', async () => {
    const tx = { transactions: [{ type: 'BUY_SHARE', amountSats: '-1993', stakeSats: '2000', createdAt: '2026-01-01T00:00:00Z' }, { type: 'SELL_SHARE', amountSats: '1999', createdAt: '2026-01-02T00:00:00Z' }, { type: 'BUY_SHARE', amountSats: '-481', createdAt: '2026-01-03T00:00:00Z' }] };
    configure({ api: { fetch: backend((p) => (p === '/me/transactions' ? tx : p === `/markets/${M1}` ? market(M1, 'Snow?') : p === '/me/positions' ? { positions: [] } : undefined)) }, unit: TIDE, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-transactions');
    const text = deepText(el);
    expect(text).toContain('−200 TIDE');
    expect(text).not.toContain('199.3');
    expect(text).toContain('+199 TIDE');
    expect(text).toContain('−49 TIDE'); // 48.1 paid shows as 49, never 48.1
    expect(text).not.toContain('48.1');
    const n = await mount('predyx-notifications', { duration: '0' });
    getKit().events.dispatch({ type: 'trade.filled', data: { externalUserId: 'u', marketId: M1, side: 'buy', shares: 2892.24, amountSats: '1993', stakeSats: '1991' } });
    await settle(n);
    await sleep(20);
    await settle(n);
    expect(deepText(n)).toContain('Bought 2,892 shares for 200 TIDE'); // 199.1 paid: up
  });
});

describe('fresh reads and what was paid', () => {
  it('a cancel names its market so the handler clears only that market', async () => {
    const calls: string[] = [];
    configure({ api: { fetch: backend(() => undefined, calls) }, locale: 'en', stream: { pollMs: 0 } });
    await getKit().api.cancel('o-1', M1).catch(() => undefined);
    expect(calls).toContain(`DELETE /predyx/orders/o-1?marketId=${M1}`);
  });

  it('changes are probability points, used as they are', async () => {
    const { outcomeChange } = await import('../src/core/market-state.ts');
    expect(outcomeChange({ change1d: 0.029 })).toEqual({ value: 0.029, period: '1d' });
    expect(outcomeChange({ change1d: null, change1h: -0.5 })).toEqual({ value: -0.5, period: '1h' });
  });

  it('a filled buy\'s receipt shows what was paid and the refunded surplus', async () => {
    const route = (p: string) => (p === `/markets/${M1}` ? market(M1, 'Q') : p === '/me' ? me : p === '/me/positions' ? { positions: [] } : p === '/prices' ? { prices: [] } : undefined);
    const fetchFn = backend(route);
    const wrapped = (async (u: RequestInfo | URL, i?: RequestInit) =>
      i?.method === 'POST' ? Response.json({ accepted: true, order: { status: 'filled', filledShares: 2892.6, averagePrice: 0.68, amountSats: '1990', stakeSats: '1990', refundSats: '10' } }, { status: 202 }) : fetchFn(u, i)) as typeof fetch;
    configure({ api: { fetch: wrapped }, unit: TIDE, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-trade', { 'market-id': M1, 'outcome-id': 'y' });
    el.amount = '200';
    await settle(el);
    (el.shadowRoot!.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(el);
    const receipt = el.shadowRoot!.querySelector('[part="receipt"]')!.textContent!.replace(/\s+/g, ' ');
    expect(receipt).toContain('Shares: 2,892 @');
    expect(receipt).toContain('Spent: 199 TIDE');
    expect(receipt).toContain('Refunded (not filled): 1 TIDE');
  });

  it('recent trades show what each trade paid; a refund event shows a toast', async () => {
    const trades = [{ tradeId: 't1', side: 'buy', outcomeId: 'y', shares: 30, price: 0.5, amountSats: '15', stakeSats: '16', trader: 'you', at: new Date().toISOString() }];
    const route = (p: string) =>
      p === `/markets/${M1}` ? market(M1, 'Q', { pricing: 'clob' }) : p === '/prices' ? { prices: [] } : p.endsWith('/trades') ? { trades } : p.endsWith('/chart') ? { marketId: M1, period: '1d', points: [] } : p.endsWith('/orderbook') ? { marketId: M1, outcomeId: 'y', bids: [], asks: [], sequence: 1 } : p === '/me/positions' ? { positions: [] } : undefined;
    configure({ api: { fetch: backend(route) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-market', { 'market-id': M1, 'no-trade': '' });
    await settle(el);
    expect(deepText(el)).toContain('30 @ 50% · 16 sats');
    const n = await mount('predyx-notifications', { duration: '0' });
    getKit().events.dispatch({ type: 'trade.refunded', data: { externalUserId: 'u', marketId: M1, refundSats: '7' } });
    await settle(n);
    await sleep(20);
    await settle(n);
    expect(deepText(n)).toContain('Refunded 7 sats');
  });
});

describe('order types by market', () => {
  for (const pricing of ['lmsr', 'hybrid'] as const) {
    it(`${pricing}: no order-type selector, market orders only`, async () => {
      configure({ api: { fetch: backend((p) => (p === `/markets/${M1}` ? market(M1, 'Q', { pricing }) : p === '/me' ? me : p === '/me/positions' ? { positions: [] } : p === '/prices' ? { prices: [] } : undefined)) }, locale: 'en', stream: { pollMs: 0 } });
      const el = await mount('predyx-trade', { 'market-id': M1, kind: 'limit' });
      expect(el.shadowRoot!.querySelector('#kind')).toBeNull();
      expect(el.kind).toBe('market');
      el.prefill({ side: 'buy', price: 0.4 });
      await settle(el);
      expect(el.kind).toBe('market');
      expect(deepText(el)).not.toContain('Limit');
    });
  }

  it('clob: market, limit and stop orders', async () => {
    configure({ api: { fetch: backend((p) => (p === `/markets/${M1}` ? market(M1, 'Q', { pricing: 'clob' }) : p === '/me' ? me : p === '/me/positions' ? { positions: [] } : p === '/prices' ? { prices: [] } : undefined)) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-trade', { 'market-id': M1 });
    const opts = [...el.shadowRoot!.querySelectorAll('#kind option')].map((o) => (o as HTMLOptionElement).value);
    expect(opts).toEqual(['market', 'limit', 'stopLimit', 'stopMarket']);
  });
});

describe('<predyx-markets> for a real site', () => {
  const ids = Array.from({ length: 4 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
  const cats = ['sports', 'football', 'premier-league', 'crypto', 'bitcoin', 'politics', 'elections', 'weather', 'rain'];
  const list = ids.map((id, i) => market(id, `Market ${i}`, { categories: [cats[i]!] }));
  const multi = market(ids[3]!, 'Who wins?', { type: 'multiple', outcomes: [{ outcomeId: 'a', title: 'Alpha', imageUrl: null, frozen: false }, { outcomeId: 'b', title: 'Beta', imageUrl: null, frozen: false }] });
  const route = (p: string, url: string) => {
    if (p === '/markets') return { markets: [...list.slice(0, 3), multi], nextCursor: null };
    if (p === '/categories') return { categories: cats.map((slug, i) => ({ slug, marketCount: 20 - i, openMarketCount: 20 - i })) };
    if (p === '/prices') {
      const want = (new URL(url, 'http://x').searchParams.get('marketIds') ?? '').split(',');
      return {
        prices: want.map((id) =>
          id === ids[3]
            ? { marketId: id, outcomes: [{ outcomeId: 'a', price: 0.7, change1d: -0.05 }, { outcomeId: 'b', price: 0.3, change1d: 0.05 }], updatedAt: null }
            : { marketId: id, outcomes: [{ outcomeId: 'y', price: 0.62, change1d: null, change1h: 0.031 }, { outcomeId: 'n', price: 0.38 }], updatedAt: null },
        ),
      };
    }
    return undefined;
  };

  it('category chips: the top ones, the rest in a More menu; a partner can pick its own', async () => {
    configure({ api: { fetch: backend(route) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-markets', { 'category-limit': '4' });
    const chips = () => [...el.shadowRoot!.querySelectorAll('[part="categories"] button.chip')].map((b) => b.textContent!.trim());
    expect(chips()).toEqual(['All', 'Sports', 'Football', 'Premier-league', 'Crypto']);
    const more = el.shadowRoot!.querySelector<HTMLSelectElement>('[part="more-categories"]')!;
    expect([...more.options].map((o) => o.value)).toEqual(['', 'bitcoin', 'politics', 'elections', 'weather', 'rain']);
    more.value = 'weather';
    more.dispatchEvent(new Event('change'));
    await settle(el);
    expect(el.category).toBe('weather');
    el.setAttribute('categories', 'sports, crypto, politics');
    await settle(el);
    expect(chips()).toEqual(['All', 'Sports', 'Crypto', 'Politics']);
  });

  it('shows the price change on cards, rows and the table', async () => {
    configure({ api: { fetch: backend(route) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-markets', { 'no-filters': '' });
    await settle(el);
    const text = deepText(el);
    expect(text).toContain('▲ 3%'); // change1h 0.031 = 3.1 points
    expect(text).toContain('▼ 5%'); // multi-outcome rows
    el.layout = 'list';
    await settle(el);
    const cards = [...el.shadowRoot!.querySelectorAll('predyx-market-card')];
    expect(cards.every((c) => c.getAttribute('variant') === 'row')).toBe(true);
    await settle(cards[0]!);
    expect(deepText(el)).toContain('▲ 3%');
    el.layout = 'table';
    await settle(el);
    expect([...el.shadowRoot!.querySelectorAll('th')].map((t) => t.textContent!.trim())).toContain('Change');
    expect(deepText(el.shadowRoot!.querySelector('table')!)).toContain('▲ 3%');
  });

  it('grid columns and a hidden layout switch', async () => {
    configure({ api: { fetch: backend(route) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-markets', { columns: '4', 'no-layout-switch': '' });
    expect(el.shadowRoot!.querySelector('ul[part="list"]')!.getAttribute('style')).toContain('--predyx-columns:4');
    expect(el.shadowRoot!.querySelector(`[aria-label="Layout"]`)).toBeNull();
  });
});

describe('<predyx-market> without a live stream', () => {
  const clob = market(M1, 'Q', { pricing: 'clob' });
  const book = { marketId: M1, outcomeId: 'y', bids: [{ price: 0.4, shares: 10 }], asks: [{ price: 0.6, shares: 5 }], sequence: 1 };

  it('refreshes the order book and recent trades on the polling cadence', async () => {
    const calls: string[] = [];
    let trades: unknown[] = [];
    const route = (p: string) =>
      p === `/markets/${M1}` ? clob : p === '/prices' ? { prices: [{ marketId: M1, outcomes: [{ outcomeId: 'y', price: 0.5 }], updatedAt: null }] } : p.endsWith('/orderbook') ? book : p.endsWith('/trades') ? { trades } : p.endsWith('/chart') ? { marketId: M1, period: '1d', points: [] } : p === '/me' ? me : p === '/me/positions' ? { positions: [] } : undefined;
    configure({ api: { fetch: backend(route, calls) }, locale: 'en', stream: { pollMs: 150 } });
    const el = await mount('predyx-market', { 'market-id': M1, 'no-trade': '' });
    const books = () => calls.filter((c) => c.includes('/orderbook')).length;
    const before = books();
    trades = [{ tradeId: 't1', side: 'buy', outcomeId: 'y', shares: 12.6, price: 0.5, amountSats: '6', trader: 'trader-abc', at: new Date().toISOString() }];
    await sleep(400);
    await settle(el);
    expect(books()).toBeGreaterThanOrEqual(before + 2);
    expect(deepText(el)).toContain('trader-abc');
    expect(deepText(el)).toContain('12 @'); // whole shares in the tape
  });

  it('after the user\'s own order: book, trades, price and the header volume refresh at once', async () => {
    const calls: string[] = [];
    let volume = '1000';
    const route = (p: string) =>
      p === `/markets/${M1}` ? { ...clob, volumeSats: volume } : p === '/prices' ? { prices: [{ marketId: M1, outcomes: [{ outcomeId: 'y', price: 0.5 }], updatedAt: null, volumeSats: volume, traderCount: 2 }] } : p.endsWith('/orderbook') ? book : p.endsWith('/trades') ? { trades: [] } : p.endsWith('/chart') ? { marketId: M1, period: '1d', points: [] } : p === '/me' ? me : p === '/me/positions' ? { positions: [] } : undefined;
    configure({ api: { fetch: backend(route, calls) }, locale: 'en', stream: { pollMs: 0 } });
    const el = await mount('predyx-market', { 'market-id': M1, 'no-trade': '' });
    expect(deepText(el)).toContain('Volume: 1,000 sats');
    const n = (s: string) => calls.filter((c) => c.includes(s)).length;
    const counts = { book: n('/orderbook'), trades: n('/trades'), prices: n('/prices?') };
    volume = '3000';
    document.dispatchEvent(new CustomEvent('predyx-order-placed', { detail: { marketId: M1, kind: 'market' } }));
    await sleep(800);
    await settle(el);
    expect(n('/orderbook')).toBeGreaterThan(counts.book);
    expect(n('/trades')).toBeGreaterThan(counts.trades);
    expect(n('/prices?')).toBeGreaterThan(counts.prices);
    expect(deepText(el)).toContain('Volume: 3,000 sats');
  });
});
