// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';

describe('server rendering', () => {
  it('imports and renders without a window; plain props become attributes', async () => {
    expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
    const { PredyxProvider, PredyxMarket, PredyxMarkets, useOutcomePrice, useFormat } = await import('../src/index.ts');
    function Price() {
      const p = useOutcomePrice('11111111-1111-4111-8111-111111111111');
      const f = useFormat();
      return <span id="p">{p === null ? 'none' : f.price(p)}</span>;
    }
    const html = renderToString(
      <PredyxProvider baseUrl="/api/predyx" publishableKey="pub_0123456789abcdef01234567">
        <PredyxMarket marketId="m1" noTrade className="x" />
        <PredyxMarkets layout="list" columns={2} noSearch={false} categories="sports,crypto" />
        <Price />
      </PredyxProvider>,
    );
    expect(html).toContain('<predyx-market market-id="m1" no-trade="" class="x"></predyx-market>');
    expect(html).toContain('layout="list"');
    expect(html).toContain('columns="2"');
    expect(html).toContain('categories="sports,crypto"');
    expect(html).not.toContain('no-search');
    expect(html).toContain('<span id="p">none</span>');
  });
});
