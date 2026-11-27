// Component book runtime: a sample backend inside the page (the same routes as the SDK handler,
// under /book/<case>/...) and the kit's configuration. Inlined into dist/book/index.html by
// scripts/book.ts. Sample data only; nothing leaves the page.
(() => {
  const { configure, getKit } = window.PredyxKit;

  // ------------------------------------------------------------------ sample data

  const BIN = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e01';
  const MULTI = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e02';
  const ECON = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e03';
  const SNOW = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e04';
  const PAUSED = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e05';
  const RESOLVED = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e06';
  const SOON = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e07';
  const day = 86_400_000;
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const fees = { buyBps: 35, sellBps: 45, winBps: 20, limitBuyBps: 0, limitSellBps: 0 };
  const yn = (id) => [
    { outcomeId: `${id}-y`, title: 'Yes', imageUrl: null, frozen: false },
    { outcomeId: `${id}-n`, title: 'No', imageUrl: null, frozen: false },
  ];
  const market = (o) => ({ description: null, imageUrl: null, pricing: 'lmsr', status: 'open', createdAt: iso(now - 20 * day), winningOutcomeId: null, fees, ...o });

  const markets = [
    market({ marketId: BIN, title: 'Will Bitcoin close above $150k on 31 December?', description: 'Resolves Yes if the daily close on the reference index is above $150,000 on 31 December (UTC).', categories: ['crypto'], type: 'binary', endTime: iso(now + 34 * day), outcomes: yn(BIN), volumeSats: '4820000', traderCount: 212 }),
    market({ marketId: MULTI, title: 'Who wins the derby on Sunday?', description: 'Full-time result; extra time does not count.', categories: ['sports'], type: 'multiple', endTime: iso(now + 3 * day), volumeSats: '7310000', traderCount: 390, outcomes: [
      { outcomeId: 'o-derby-home', noOutcomeId: 'o-derby-home-no', title: 'Home', imageUrl: null, frozen: false },
      { outcomeId: 'o-derby-draw', noOutcomeId: 'o-derby-draw-no', title: 'Draw', imageUrl: null, frozen: false },
      { outcomeId: 'o-derby-away', noOutcomeId: 'o-derby-away-no', title: 'Away', imageUrl: null, frozen: false },
    ] }),
    market({ marketId: ECON, title: 'How many rate cuts next year?', categories: ['economy'], type: 'multiple', endTime: iso(now + 400 * day), volumeSats: '1930000', traderCount: 88, outcomes: [
      { outcomeId: 'o-cuts-0', noOutcomeId: 'o-cuts-0-no', title: '0 cuts', imageUrl: null, frozen: false },
      { outcomeId: 'o-cuts-12', noOutcomeId: 'o-cuts-12-no', title: '1–2 cuts', imageUrl: null, frozen: false },
      { outcomeId: 'o-cuts-3', noOutcomeId: 'o-cuts-3-no', title: '3 or more', imageUrl: null, frozen: false },
      { outcomeId: 'o-cuts-x', noOutcomeId: 'o-cuts-x-no', title: 'Other', imageUrl: null, frozen: false },
    ] }),
    market({ marketId: SNOW, title: 'Will it snow in the capital before New Year?', categories: ['weather'], type: 'binary', endTime: iso(now + 12 * day), outcomes: yn(SNOW), volumeSats: '640000', traderCount: 51 }),
    market({ marketId: PAUSED, title: 'Will the new bridge open in May?', categories: ['city'], type: 'binary', status: 'paused', endTime: iso(now + 160 * day), outcomes: yn(PAUSED), volumeSats: '210000', traderCount: 17 }),
    market({ marketId: SOON, title: 'Will the match start on time tonight?', categories: ['sports'], type: 'binary', endTime: iso(now + 5 * 3_600_000 + 20 * 60_000), outcomes: yn(SOON), volumeSats: '95000', traderCount: 23, createdAt: iso(now - 2 * day) }),
    market({ marketId: RESOLVED, title: 'Did the launch happen before 1 November?', categories: ['science'], type: 'binary', status: 'resolved', endTime: iso(now - 26 * day), outcomes: yn(RESOLVED), winningOutcomeId: `${RESOLVED}-y`, volumeSats: '2050000', traderCount: 140 }),
  ];
  const byId = new Map(markets.map((m) => [m.marketId, m]));

  const basePrices = {
    [BIN]: { [`${BIN}-y`]: 0.62, [`${BIN}-n`]: 0.38 },
    [MULTI]: { 'o-derby-home': 0.46, 'o-derby-draw': 0.27, 'o-derby-away': 0.27 },
    [ECON]: { 'o-cuts-0': 0.18, 'o-cuts-12': 0.47, 'o-cuts-3': 0.29, 'o-cuts-x': 0.06 },
    [SNOW]: { [`${SNOW}-y`]: 0.71, [`${SNOW}-n`]: 0.29 },
    [PAUSED]: { [`${PAUSED}-y`]: 0.33, [`${PAUSED}-n`]: 0.67 },
    [SOON]: { [`${SOON}-y`]: 0.81, [`${SOON}-n`]: 0.19 },
  };
  const prices = (id) => {
    const m = byId.get(id);
    const p = basePrices[id] ?? {};
    return {
      marketId: id,
      outcomes: m.outcomes.map((o) => (o.noOutcomeId ? { outcomeId: o.outcomeId, price: p[o.outcomeId] ?? null, noOutcomeId: o.noOutcomeId, noPrice: p[o.outcomeId] === undefined ? null : Math.round((1 - p[o.outcomeId]) * 1000) / 1000 } : { outcomeId: o.outcomeId, price: p[o.outcomeId] ?? null })),
      updatedAt: iso(now),
    };
  };

  /** A smooth, repeatable price line ending at the current price. */
  const chart = (id, period) => {
    const m = byId.get(id);
    const p = basePrices[id] ?? {};
    const n = 96;
    const span = { '15m': 900, '1d': 86_400, '1w': 604_800, '1m': 2_592_000, '1y': 31_536_000, all: 31_536_000 }[period] ?? 86_400;
    const end = Math.floor(now / 1000);
    const points = [];
    m.outcomes.forEach((o, k) => {
      const last = p[o.outcomeId] ?? 0.5;
      for (let i = 0; i < n; i++) {
        const back = (n - 1 - i) / (n - 1);
        const wave = Math.sin(i / 7 + k * 2) * 0.04 + Math.sin(i / 19 + k) * 0.05;
        const price = Math.min(0.97, Math.max(0.03, last - back * 0.08 * (k % 2 ? -1 : 1) + wave * back));
        points.push({ outcomeId: o.outcomeId, time: end - Math.round(back * span), price: Math.round(price * 1000) / 1000 });
      }
    });
    return { marketId: id, period, points };
  };

  const book = (id, outcomeId) => {
    const p = (basePrices[id] ?? {})[outcomeId] ?? 0.5;
    const lvl = (side) => [1, 2, 3, 4, 5].map((i) => ({ price: Math.round((side * i * 0.01 + p) * 100) / 100, shares: 400 + ((i * 7919) % 1600) })).filter((l) => l.price > 0 && l.price < 1);
    return { marketId: id, outcomeId, bids: lvl(-1), asks: lvl(1), sequence: 1 };
  };

  const me = { externalUserId: 'sample-user', displayName: 'Sample user', status: 'ACTIVE', availableSats: '228350', lockedSats: '12000', createdAt: iso(now - 30 * day) };
  const positions = [
    { marketId: BIN, outcomeId: `${BIN}-y`, shares: 32258, costBasisSats: '18000', averagePrice: 0.558, marketResolved: false },
    { marketId: MULTI, outcomeId: 'o-derby-home', shares: 17391, costBasisSats: '9000', averagePrice: 0.517, marketResolved: false },
    { marketId: SNOW, outcomeId: `${SNOW}-n`, shares: 12000, costBasisSats: '3960', averagePrice: 0.33, marketResolved: false },
  ];
  const order = (o) => ({ marketId: BIN, outcomeId: `${BIN}-y`, amountSats: null, stopType: null, timeInForce: 'gtc', filledShares: 0, averagePrice: null, proceedsSats: null, rejection: null, ...o });
  const orders = [
    order({ orderId: 'ord-1', status: 'open', type: 'limit', side: 'buy', shares: 20000, price: 0.55, stopPrice: null, createdAt: iso(now - 3_600_000) }),
    order({ orderId: 'ord-2', status: 'pending', type: 'stop', stopType: 'market', side: 'sell', shares: 10000, price: null, stopPrice: 0.48, createdAt: iso(now - 7_200_000) }),
    order({ orderId: 'ord-3', status: 'filled', type: 'limit', side: 'buy', shares: 5000, filledShares: 5000, price: 0.6, stopPrice: null, averagePrice: 0.6, createdAt: iso(now - day) }),
    order({ orderId: 'ord-4', status: 'cancelled', type: 'limit', side: 'sell', shares: 3000, price: 0.75, stopPrice: null, createdAt: iso(now - 2 * day) }),
  ];
  const transactions = [
    { type: 'order.lock', amountSats: '-12000', marketId: BIN, createdAt: iso(now - 3_600_000) },
    { type: 'trade.buy', amountSats: '-18000', marketId: BIN, createdAt: iso(now - 5_400_000) },
    { type: 'trade.sell', amountSats: '2450', marketId: SNOW, createdAt: iso(now - day) },
    { type: 'payout', amountSats: '9800', marketId: RESOLVED, createdAt: iso(now - 26 * day) },
    { type: 'allocation', amountSats: '250000', marketId: null, createdAt: iso(now - 30 * day) },
  ];

  // ------------------------------------------------------------------ the sample backend

  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const never = () => new Promise(() => {});

  async function sampleFetch(input, init = {}) {
    const url = new URL(String(input), location.href.startsWith('http') ? location.href : 'https://book.local/');
    const m = /^\/book\/(\w+)(\/.*)?$/.exec(url.pathname);
    if (!m) return json(404, { error: 'not_found' });
    const mode = m[1];
    const parts = (m[2] ?? '/').split('/').filter(Boolean);
    const method = (init.method ?? 'GET').toUpperCase();
    const q = url.searchParams;
    if (mode === 'loading') return never();
    await wait(120 + Math.random() * 250);
    if (mode === 'error') return json(500, { error: 'internal_error', message: 'The sample backend fails on purpose.' });
    const empty = mode === 'empty';

    if (parts[0] === 'markets' && method === 'GET') {
      if (parts.length === 1) {
        const status = q.get('status') ?? 'open';
        const list = empty ? [] : markets.filter((x) => (status === 'all' ? true : status === 'resolved' ? x.status === 'resolved' : x.status !== 'resolved'));
        return json(200, { markets: list, nextCursor: null });
      }
      const mk = byId.get(parts[1]);
      if (!mk) return json(404, { error: 'NOT_FOUND' });
      if (parts.length === 2) return json(200, mk);
      if (parts[2] === 'prices') return json(200, prices(mk.marketId));
      if (parts[2] === 'chart') return json(200, chart(mk.marketId, q.get('period') ?? '1d'));
      if (parts[2] === 'orderbook') return json(200, book(mk.marketId, q.get('outcomeId')));
      if (parts[2] === 'trades') {
        const ids = mk.outcomes.map((o) => o.outcomeId);
        const trades = Array.from({ length: 8 }, (_, i) => ({ marketId: mk.marketId, tradeId: `t-${i}`, side: i % 3 ? 'buy' : 'sell', outcomeId: ids[i % ids.length], shares: 500 + i * 137, price: (basePrices[mk.marketId] ?? {})[ids[i % ids.length]] ?? 0.5, amountSats: String(300 + i * 90), trader: `pu_${(0x3a7f10 + i * 4099).toString(16)}`, at: iso(now - i * 7 * 60_000) }));
        return json(200, { trades });
      }
    }
    if (parts[0] === 'me') {
      if (mode === 'guest') return json(401, { error: 'not_signed_in' });
      if (parts.length === 1) return json(200, empty ? { ...me, availableSats: '0', lockedSats: '0' } : me);
      if (parts[1] === 'positions') return json(200, { positions: empty ? [] : positions, page: 1, limit: 100, total: empty ? 0 : positions.length, hasMore: false });
      if (parts[1] === 'orders') return json(200, { orders: empty || q.get('marketId') !== BIN ? [] : orders });
      if (parts[1] === 'transactions') return mode === 'notx' ? json(404, { error: 'not_found' }) : json(200, { transactions: empty ? [] : transactions, nextCursor: null });
    }
    if (method === 'POST' && (parts[0] === 'trades' || parts[0] === 'orders')) {
      if (mode === 'guest') return json(401, { error: 'not_signed_in' });
      const body = JSON.parse(init.body ?? '{}');
      return json(202, { accepted: true, order: { orderId: `sample-${Math.random().toString(16).slice(2, 10)}`, status: parts[0] === 'trades' ? 'filled' : 'open', type: body.type ?? 'market', side: body.side } });
    }
    if (method === 'DELETE' && parts[0] === 'orders') return json(200, { orderId: parts[1], cancelled: true, refundSats: '11000' });
    return json(404, { error: 'not_found' });
  }

  // ------------------------------------------------------------------ kit setup and page controls

  const options = () => ({
    baseUrl: '/book/ok',
    api: { fetch: sampleFetch, retries: 0, timeoutMs: 24 * 3_600_000 },
    stream: { pollMs: 0 },
    locale: document.getElementById('locale').value,
    priceFormat: document.getElementById('price-format').value,
  });
  configure(options());
  for (const id of ['locale', 'price-format']) document.getElementById(id).addEventListener('change', () => configure(options()));

  // Properties that markup cannot carry.
  const series = {
    two: () => {
      const c = chart(BIN, '1d');
      return [
        { id: 'y', label: 'Yes', color: 'var(--predyx-chart-1, #4c8dff)', points: c.points.filter((p) => p.outcomeId === `${BIN}-y`).map((p) => ({ t: p.time, p: p.price })) },
        { id: 'n', label: 'No', color: 'var(--predyx-chart-2, #f04452)', points: c.points.filter((p) => p.outcomeId === `${BIN}-n`).map((p) => ({ t: p.time, p: p.price })) },
      ];
    },
    one: () => series.two().slice(0, 1),
    none: () => [],
  };
  for (const el of document.querySelectorAll('predyx-chart[data-series]')) el.series = series[el.dataset.series]();
  for (const el of document.querySelectorAll('predyx-market-card[data-market]')) {
    el.market = byId.get(el.dataset.market);
    el.prices = prices(el.dataset.market);
  }

  // Sample live events for <predyx-notifications> (a real site gets them from its /events).
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('[data-demo="notify"]')) return;
    const ev = getKit().events;
    ev.dispatch({ type: 'trade.filled', data: { externalUserId: 'sample-user', marketId: BIN, side: 'buy', shares: 3226, amountSats: '2000' } });
    setTimeout(() => ev.dispatch({ type: 'payout.credited', data: { externalUserId: 'sample-user', marketId: RESOLVED, amountSats: '9800' } }), 600);
    setTimeout(() => ev.dispatch({ type: 'balance.allocated', data: { externalUserId: 'sample-user', amountSats: '50000' } }), 1200);
    setTimeout(() => ev.dispatch({ type: 'market.resolved', data: { marketId: SNOW, winningOutcomeId: `${SNOW}-n` } }), 1800);
  });

  // Links in the examples go nowhere; say what would happen instead.
  document.addEventListener('click', (e) => {
    const a = e.composedPath().find((n) => n instanceof HTMLAnchorElement);
    if (a && a.getAttribute('href')?.startsWith('#') && !a.closest('nav.side')) {
      e.preventDefault();
      toast(`Link: ${a.getAttribute('href')}`);
    }
  });
  for (const ev of ['predyx-order-placed', 'predyx-order-cancelled', 'predyx-auth-required', 'predyx-market-select', 'predyx-outcome-select', 'predyx-category-select']) {
    document.addEventListener(ev, (e) => toast(`${ev} ${JSON.stringify(e.detail ?? {}).slice(0, 120)}`));
  }
  let timer = null;
  function toast(text) {
    let t = document.getElementById('toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'toast';
      t.setAttribute('role', 'status');
      document.body.append(t);
    }
    t.textContent = text;
    t.classList.add('on');
    clearTimeout(timer);
    timer = setTimeout(() => t.classList.remove('on'), 2600);
  }
})();
