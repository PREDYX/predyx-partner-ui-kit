import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/index.ts';
import { configure, resetKit } from '../src/core/config.ts';
import type { Market } from '../src/core/types.ts';
import { themeVars } from '../src/core/theme.ts';

const market = (id: string, title: string): Market => ({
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
});

const M1 = '11111111-1111-4111-8111-111111111111';

afterEach(() => {
  document.body.innerHTML = '';
  resetKit();
});

async function settle(el: Element): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 0));
    await (el as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
  }
}

describe('<predyx-markets>', () => {
  it('lists markets from the partner handler, with prices', async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (u: RequestInfo | URL) => {
      const url = String(u);
      urls.push(url);
      if (url.startsWith('/predyx/markets?')) return Response.json({ markets: [market(M1, 'Will it snow?')], nextCursor: null });
      if (url === `/predyx/markets/${M1}/prices`) return Response.json({ marketId: M1, outcomes: [{ outcomeId: 'y', price: 0.62 }, { outcomeId: 'n', price: 0.38 }], updatedAt: null });
      return Response.json({ error: 'not_found' }, { status: 404 });
    });
    configure({ api: { fetch: fetchFn as typeof fetch }, locale: 'en', stream: { pollMs: 0 } });
    const el = document.createElement('predyx-markets');
    document.body.append(el);
    await settle(el);
    const text = el.shadowRoot!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Will it snow?');
    expect(text).toContain('62%');
    expect(urls.every((u) => u.startsWith('/predyx/'))).toBe(true);
  });
});

describe('theming hooks', () => {
  const pricesFetch = () =>
    vi.fn(async (u: RequestInfo | URL) => {
      const url = String(u);
      if (url.startsWith('/predyx/markets?')) return Response.json({ markets: [market(M1, 'Will it snow?')], nextCursor: null });
      if (url === `/predyx/markets/${M1}/prices`) return Response.json({ marketId: M1, outcomes: [{ outcomeId: 'y', price: 0.62 }, { outcomeId: 'n', price: 0.38 }], updatedAt: null });
      return Response.json({ error: 'not_found' }, { status: 404 });
    });

  it('priceFormat "cents" shows share prices in cents', async () => {
    configure({ api: { fetch: pricesFetch() as typeof fetch }, locale: 'en', stream: { pollMs: 0 }, priceFormat: 'cents' });
    const el = document.createElement('predyx-markets');
    document.body.append(el);
    await settle(el);
    const text = el.shadowRoot!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('62¢');
    expect(text).not.toContain('62%');
  });

  it('<predyx-config price-format="cents"> sets the same option', async () => {
    const cfg = document.createElement('predyx-config');
    cfg.setAttribute('price-format', 'cents');
    document.body.append(cfg);
    const { getKit } = await import('../src/core/config.ts');
    expect(getKit().priceFormat).toBe('cents');
  });

  it('default stays percent', async () => {
    const { getKit } = await import('../src/core/config.ts');
    expect(getKit().priceFormat).toBe('percent');
  });

  it('fontMono maps to --predyx-font-mono, used by numbers', () => {
    expect(themeVars({ fontMono: "'IBM Plex Mono', monospace" })['--predyx-font-mono']).toBe("'IBM Plex Mono', monospace");
  });
});
