import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { createRef, type ReactNode } from 'react';
import { getKit, resetKit } from '@predyxcom/partner-ui-kit/core';
import type { Market, PredyxMarket as MarketEl, PredyxMarkets as MarketsEl, PredyxTrade as TradeEl } from '@predyxcom/partner-ui-kit';
import {
  PredyxMarket,
  PredyxMarkets,
  PredyxProvider,
  PredyxTrade,
  loadKit,
  resetSession,
  useBalance,
  useFeedMode,
  useFormat,
  useLivePrices,
  useMarket,
  useOutcomePrice,
  usePositions,
} from '../src/index.ts';
import { forgetAppliedOptions } from '../src/kit.ts';

const M1 = '11111111-1111-4111-8111-111111111111';
const market: Market = {
  marketId: M1,
  title: 'Will it snow?',
  description: null,
  imageUrl: null,
  categories: ['weather'],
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
  volumeSats: '1000',
  traderCount: 2,
  fees: { buyBps: 0, sellBps: 0, winBps: 0, limitBuyBps: 0, limitSellBps: 0 },
};

/** A fake partner server behind `fetch`. */
function server(o: { available?: () => string; calls?: string[] } = {}) {
  return (async (u: RequestInfo | URL) => {
    const url = String(u);
    o.calls?.push(url);
    const path = url.replace(/^\/api\/predyx/, '').split('?')[0]!;
    const json = (b: unknown, status = 200) => Response.json(b, { status });
    if (path === `/markets/${M1}`) return json(market);
    if (path === '/prices') return json({ prices: [{ marketId: M1, outcomes: [{ outcomeId: 'y', price: 0.62 }, { outcomeId: 'n', price: 0.38 }], updatedAt: null }] });
    if (path === '/me') return json({ externalUserId: 'u', displayName: null, status: 'ACTIVE', availableSats: o.available?.() ?? '2000', lockedSats: '0', createdAt: '' });
    if (path === '/me/positions') return json({ positions: [{ marketId: M1, outcomeId: 'y', shares: 2892.24 }] });
    return json({ error: 'not_found' }, 404);
  }) as typeof fetch;
}

function wrapper(fetchFn: typeof fetch, extra: Record<string, unknown> = {}) {
  return ({ children }: { children: ReactNode }) => (
    <PredyxProvider baseUrl="/api/predyx" api={{ fetch: fetchFn }} pollMs={0} locale="en" {...extra}>
      {children}
    </PredyxProvider>
  );
}

afterEach(() => {
  cleanup();
  resetKit();
  forgetAppliedOptions();
});

describe('components', () => {
  it('map props to attributes and properties, forward the ref and register the element', async () => {
    const ref = createRef<MarketEl>();
    const Wrapper = wrapper(server());
    render(
      <Wrapper>
        <PredyxMarket ref={ref} marketId={M1} noTrade className="hero" />
      </Wrapper>,
    );
    expect(ref.current?.tagName).toBe('PREDYX-MARKET');
    expect(ref.current?.getAttribute('market-id')).toBe(M1);
    expect(ref.current?.hasAttribute('no-trade')).toBe(true);
    expect(ref.current?.className).toBe('hero');
    await loadKit();
    await waitFor(() => expect(customElements.get('predyx-market')).toBeDefined());
    expect(ref.current?.marketId).toBe(M1);
    expect(ref.current?.noTrade).toBe(true);
    await waitFor(() => expect(ref.current!.shadowRoot!.textContent).toContain('Will it snow?'));
  });

  it('sets objects as properties (not attributes) and renames where the element differs', async () => {
    const trade = createRef<TradeEl>();
    const list = createRef<MarketsEl>();
    const Wrapper = wrapper(server());
    render(
      <Wrapper>
        <PredyxTrade ref={trade} market={market} />
        <PredyxMarkets ref={list} categories="sports,crypto" />
      </Wrapper>,
    );
    await loadKit();
    await waitFor(() => expect(trade.current!.market).toBe(market));
    expect(trade.current!.hasAttribute('market')).toBe(false);
    expect(list.current!.getAttribute('categories')).toBe('sports,crypto');
    await waitFor(() => expect(list.current!.topCategories).toBe('sports,crypto'));
  });

  it('exposes kit events as onX callbacks (latest callback, removed on unmount)', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const ref = createRef<TradeEl>();
    const Wrapper = wrapper(server());
    const { rerender, unmount } = render(
      <Wrapper>
        <PredyxTrade ref={ref} market={market} onOrderPlaced={first} />
      </Wrapper>,
    );
    const el = ref.current!;
    rerender(
      <Wrapper>
        <PredyxTrade ref={ref} market={market} onOrderPlaced={second} />
      </Wrapper>,
    );
    el.dispatchEvent(new CustomEvent('predyx-order-placed', { detail: { marketId: M1 }, bubbles: true }));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(second.mock.calls[0]![0].detail).toEqual({ marketId: M1 });
    unmount();
    el.dispatchEvent(new CustomEvent('predyx-order-placed', { detail: {} }));
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('PredyxProvider', () => {
  it('configures the kit before any element loads data (no request with the defaults)', async () => {
    const global = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}, { status: 500 }));
    const calls: string[] = [];
    const Wrapper = wrapper(server({ calls }));
    render(
      <Wrapper>
        <PredyxMarket marketId={M1} noTrade />
        <PredyxMarkets />
      </Wrapper>,
    );
    await waitFor(() => expect(calls.some((u) => u.startsWith(`/api/predyx/markets/${M1}`))).toBe(true));
    expect(global).not.toHaveBeenCalled();
    expect(calls.every((u) => u.startsWith('/api/predyx/'))).toBe(true);
    global.mockRestore();
  });

  it('calls configure with the key, base path, unit, stream URL and polling', async () => {
    const Wrapper = ({ children }: { children: ReactNode }) => (
      <PredyxProvider publishableKey="pub_0123456789abcdef01234567" streamUrl="http://localhost:8081" pollMs={5000} baseUrl="/api/predyx" unit={{ code: 'TIDE', satsPerUnit: 10 }} priceFormat="cents" locale="en" api={{ fetch: server() }}>
        {children}
      </PredyxProvider>
    );
    const { result } = renderHook(() => useFormat(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.money(1999)).toBe('199 TIDE'));
    const kit = getKit();
    expect(kit.api.baseUrl).toBe('/api/predyx');
    expect(kit.unit.code).toBe('TIDE');
    expect(kit.priceFormat).toBe('cents');
    expect(kit.feed.pollMs).toBe(5000);
    expect(result.current.price(0.62)).toBe('62¢');
    expect(result.current.shares(2892.24)).toBe('2,892');
    expect(result.current.money(481)).toBe('48 TIDE');
    expect(result.current.money(481, { round: 'up' })).toBe('49 TIDE');
    expect(result.current.money(-481, { signed: true })).toBe('−49 TIDE');
  });
});

describe('hooks', () => {
  it('useLivePrices / useOutcomePrice / useFeedMode follow the shared feed', async () => {
    const { result } = renderHook(() => ({ prices: useLivePrices(M1), yes: useOutcomePrice(M1), no: useOutcomePrice(M1, 'n'), mode: useFeedMode() }), { wrapper: wrapper(server()) });
    await waitFor(() => expect(result.current.yes).toBe(0.62));
    expect(result.current.no).toBe(0.38);
    expect(result.current.prices?.marketId).toBe(M1);
    expect(result.current.mode).toBe('off'); // pollMs 0 and no key
  });

  it('useMarket loads a market', async () => {
    const { result } = renderHook(() => useMarket(M1), { wrapper: wrapper(server()) });
    await waitFor(() => expect(result.current.data?.title).toBe('Will it snow?'));
  });

  it('useBalance and usePositions refresh after the user\'s own order', async () => {
    let available = '2000';
    const calls: string[] = [];
    const { result } = renderHook(() => ({ balance: useBalance(), positions: usePositions() }), { wrapper: wrapper(server({ available: () => available, calls })) });
    await waitFor(() => expect(result.current.balance.data).toBe('2000'));
    expect(result.current.balance.signedIn).toBe(true);
    await waitFor(() => expect(result.current.positions.data?.[0]?.shares).toBe(2892.24));
    available = '1800';
    act(() => {
      document.dispatchEvent(new CustomEvent('predyx-order-placed', { detail: { marketId: M1 } }));
    });
    await waitFor(() => expect(result.current.balance.data).toBe('1800'), { timeout: 2000 });
  });

  it('useBalance: nobody signed in is not an error', async () => {
    const fetchFn = (async () => Response.json({ error: 'not_signed_in' }, { status: 401 })) as typeof fetch;
    const { result } = renderHook(() => useBalance(), { wrapper: wrapper(fetchFn) });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBeNull();
    expect(result.current.signedIn).toBe(false);
    expect(result.current.error).toBeNull();
  });
});

describe('session reset', () => {
  it('a new userKey drops the previous user from hooks and elements and loads the new one, without a remount', async () => {
    let available = '2000';
    const user = { key: 'alice' as string | null };
    const Wrapper = ({ children }: { children: ReactNode }) => (
      <PredyxProvider baseUrl="/api/predyx" api={{ fetch: server({ available: () => available }) }} pollMs={0} locale="en" userKey={user.key}>
        {children}
      </PredyxProvider>
    );
    const seen: Array<string | null> = [];
    const { result, rerender } = renderHook(
      () => {
        const b = useBalance();
        seen.push(b.data);
        return b;
      },
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.data).toBe('2000'));
    const session = getKit().session;
    available = '700';
    user.key = 'bob';
    seen.length = 0;
    rerender();
    await waitFor(() => expect(result.current.data).toBe('700'));
    expect(getKit().session).toBe(session + 1);
    // the balance went blank, and never showed alice's again once bob's session started
    expect(seen).toContain(null);
    expect(seen.slice(seen.indexOf(null))).not.toContain('2000');
  });

  it('the same userKey on every render does not reset anything', async () => {
    const Wrapper = wrapper(server(), { userKey: 'alice' });
    const { result, rerender } = renderHook(() => useBalance(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toBe('2000'));
    const session = getKit().session;
    rerender();
    rerender();
    expect(getKit().session).toBe(session);
  });

  it('resetSession() resets the loaded kit for code outside the provider', async () => {
    const { result } = renderHook(() => useBalance(), { wrapper: wrapper(server()) });
    await waitFor(() => expect(result.current.data).toBe('2000'));
    const session = getKit().session;
    act(() => resetSession());
    expect(getKit().session).toBe(session + 1);
    await waitFor(() => expect(result.current.data).toBe('2000'));
  });
});
