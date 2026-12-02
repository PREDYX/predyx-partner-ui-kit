# @predyxcom/partner-ui-kit-react

React components, a provider and hooks for the [Predyx partner UI kit](../README.md). React 18 and 19, TypeScript types included, safe for server rendering (Next.js App and Pages Router, Remix, Vite SSR).

```sh
npm install @predyxcom/partner-ui-kit @predyxcom/partner-ui-kit-react socket.io-client
```

`socket.io-client` is only needed for live prices. Your server must mount the SDK handler (see [What your server mounts](../README.md#what-your-server-mounts)); the components call it at `/predyx` unless you say otherwise.

## How it works

- `<PredyxProvider>` calls the kit's `configure()` in the browser with your publishable key, handler path, display unit, stream URL and polling settings, before any element loads data.
- Each component renders the kit's custom element (`<PredyxMarket>` renders `<predyx-market>`). Plain props are also written as attributes, so server HTML already carries them; objects (such as `market`) are set as properties. Kit events are `onX` callbacks receiving the `CustomEvent` (data in `event.detail`). `ref` gives you the element itself.
- Nothing touches `window` at import time. The web components load in the browser on first use (a dynamic import your bundler splits out), so server rendering outputs the plain tags and the browser upgrades them.

## Provider

```tsx
<PredyxProvider
  publishableKey="pub_0123456789abcdef01234567" // from the partner panel; not a secret
  io={io}                                        // socket.io-client, for live prices
  baseUrl="/predyx"                              // where the SDK handler is mounted
  unit={UNIT}                                    // how money is shown
  priceFormat="percent"                          // or "cents"
  pollMs={10000}                                 // polling when the stream is unavailable
>
  {children}
</PredyxProvider>
```

| Prop | Default | |
|---|---|---|
| `publishableKey` | none | Without it (or without `io`) prices are polled from your server. |
| `io` | none | `import { io } from 'socket.io-client'`. |
| `streamUrl` | `https://stream.predyx.com` | Change only for a local stand-in. |
| `pollMs` | `10000` | Polling interval; `0` turns polling off. |
| `baseUrl` | `/predyx` | Your handler route. |
| `api` | | `{ credentials, headers, fetch, timeoutMs, retries }` (e.g. a CSRF header). |
| `unit` | sats | `{ code: 'TIDE', satsPerUnit: 10, decimals?: 0, symbol?, position? }` (whole units unless you set `decimals`); `satsPerUnit` may be a function returning your current rate. |
| `locale`, `priceFormat`, `theme`, `strings`, `events`, `minTradeSats` | | As in the kit's [configure options](../README.md#configure). |
| `userKey` | | The signed-in user on your site: their id, or any value that changes with the user (`null` when signed out). When it changes, the kit drops the previous user's balance, positions, orders, transactions and notifications from every element and hook, reopens the per-user event connection and loads again, without a remount. Leave it out if your site reloads the page on sign-in and sign-out. |
| `options` | | Anything else `configure()` takes. |

```tsx
const { user } = useYourAuth();
<PredyxProvider baseUrl="/predyx" userKey={user?.id ?? null}>{children}</PredyxProvider>
```

Outside the provider (right after your own sign-out call, say), `resetSession()` from this package does the same at once.

Keep object and function props stable (module constants, `useMemo`, `useCallback`): a new `unit` object with a new rate function on every render reconfigures the kit every time.

## Components

`PredyxMarkets`, `PredyxMarketCard`, `PredyxMarket`, `PredyxTrade`, `PredyxOrders`, `PredyxPortfolio`, `PredyxPortfolioSummary`, `PredyxBalance`, `PredyxCategories`, `PredyxTransactions`, `PredyxNotifications`, `PredyxChart`.

Props are the elements' attributes in camelCase (see [Elements](../README.md#elements)); every component also takes `locale`, `baseUrl`, `theme`, `className`, `style`, `id` and other DOM props.

| Component | Callbacks |
|---|---|
| `PredyxMarkets` | `onMarketSelect`, `onLoadError`, and the trade events below (quick-trade dialogs) |
| `PredyxMarketCard` | `onMarketSelect`, `onOutcomeSelect`, trade events |
| `PredyxMarket` | `onOutcomeSelect`, `onMarketLoaded`, `onBookSelect`, trade events |
| `PredyxTrade` | `onOutcomeChange`, trade events |
| `PredyxOrders` | `onOrderCancelled` |
| `PredyxPortfolio` | `onMarketSelect`, `onOrderCancelled`, `onAuthRequired` |
| `PredyxCategories` | `onCategorySelect` |

Trade events: `onOrderPlaced` (`detail`: `{ marketId, outcomeId, kind, side, request, result }`), `onOrderError` (`{ error, code }`), `onAuthRequired` (the visitor must sign in on your site).

`onMarketSelect`, `onOutcomeSelect`, `onBookSelect` and `onCategorySelect` are cancelable: call `event.preventDefault()` to handle navigation yourself (for example with your router) instead of following the `href` link.

## Hooks

All hooks return placeholders on the server and until the kit has loaded.

| Hook | Returns |
|---|---|
| `useLivePrices(marketId)` | `Prices \| null`: every outcome's price, live from the stream or polled; volume and traders when known |
| `useOutcomePrice(marketId, outcomeId?)` | the outcome's price (0..1), first outcome by default |
| `useFeedMode()` | `'live' \| 'polling' \| 'off'` |
| `useMarket(marketId)` | `{ data: Market \| null, loading, error, refresh }` |
| `useMe()` | the signed-in user (`data` null when nobody is signed in) and `signedIn` |
| `useBalance()` | the available balance in sats (string) and `signedIn` |
| `usePositions(status = 'open')` | the user's positions |
| `useFormat()` | `{ money(sats, { round?, signed?, compact? }), price(p), shares(n) }` with your unit, locale and price format. Money is whole units by default and rounded in the platform's favour: `down` (default) for what the user receives or holds, `round: 'up'` for what the user pays or is charged. |
| `usePredyx()` | `{ kit, revision }`: the configured kit (its `api`, `feed`, `unit`), null until loaded |

`useMe`, `useBalance` and `usePositions` return no data from the render in which the user changes (`userKey` or `resetSession()`) until the new user's read answers; they never show the previous user's. They read again after the user's own orders (at once and when the fill has settled) and on live account events.

## Next.js (App Router)

```tsx
// app/predyx.tsx
'use client';
import { io } from 'socket.io-client';
import { PredyxProvider } from '@predyxcom/partner-ui-kit-react';
import type { ReactNode } from 'react';

const UNIT = { code: 'TIDE', satsPerUnit: 10 } as const;

export function Predyx({ children }: { children: ReactNode }) {
  return (
    <PredyxProvider publishableKey={process.env.NEXT_PUBLIC_PREDYX_PUBLISHABLE_KEY} io={io} baseUrl="/api/predyx" unit={UNIT}>
      {children}
    </PredyxProvider>
  );
}
```

```tsx
// app/layout.tsx
import { Predyx } from './predyx';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Predyx>{children}</Predyx>
      </body>
    </html>
  );
}
```

```tsx
// app/markets/[id]/page.tsx
'use client';
import { useParams, useRouter } from 'next/navigation';
import { PredyxMarket, PredyxMarkets, useFormat, useOutcomePrice } from '@predyxcom/partner-ui-kit-react';

export default function MarketPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const chance = useOutcomePrice(id);
  const f = useFormat();
  return (
    <main>
      <p>Chance now: {chance === null ? '…' : f.price(chance)}</p>
      <PredyxMarket
        marketId={id}
        onOrderPlaced={(e) => console.log('order', e.detail.result.order?.status)}
        onAuthRequired={() => router.push(`/login?next=/markets/${id}`)}
      />
      <PredyxMarkets
        heading="More markets"
        layout="list"
        exclude={id}
        max={5}
        noFilters
        href="/markets/{id}"
        onMarketSelect={(e) => {
          e.preventDefault(); // client-side navigation instead of a full page load
          router.push(`/markets/${e.detail.marketId}`);
        }}
      />
    </main>
  );
}
```

```ts
// app/api/predyx/[...path]/route.ts: the SDK handler (server only)
import { PredyxClient, createHandler } from '@predyxcom/partner-sdk';
import { getSessionUserId } from '@/lib/session'; // your own session

const handle = createHandler({
  client: new PredyxClient({ keyId: process.env.PREDYX_KEY_ID!, privateKey: process.env.PREDYX_PRIVATE_KEY! }),
  getUserId: (req) => getSessionUserId(req.raw as Request),
});

async function route(req: Request) {
  const url = new URL(req.url);
  const body = req.method === 'POST' ? await req.json().catch(() => undefined) : undefined;
  const r = await handle({
    method: req.method,
    path: url.pathname.replace(/^\/api\/predyx/, ''),
    query: Object.fromEntries(url.searchParams),
    body,
    headers: Object.fromEntries(req.headers),
    raw: req,
  });
  return Response.json(r.body, { status: r.status, headers: { 'cache-control': 'no-store' } });
}
export { route as GET, route as POST, route as DELETE };
```

In the Pages Router, put `<Predyx>` in `pages/_app.tsx`; the components need no `dynamic(..., { ssr: false })`.

## Vite (client only)

```tsx
// src/main.tsx
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import { PredyxBalance, PredyxMarkets, PredyxProvider } from '@predyxcom/partner-ui-kit-react';

const UNIT = { code: 'USD', symbol: '$', decimals: 2, satsPerUnit: async () => (await fetch('/rate')).text() };

createRoot(document.getElementById('root')!).render(
  <PredyxProvider publishableKey={import.meta.env.VITE_PREDYX_PUBLISHABLE_KEY} io={io} unit={UNIT} theme="dark">
    <header>
      <PredyxBalance signInHref="/login" />
    </header>
    <PredyxMarkets layout="grid" columns={4} categories="sports,crypto,politics" href="/markets/{id}" />
  </PredyxProvider>,
);
```

During local development the Vite dev server proxies `/predyx` to your backend (`server.proxy` in `vite.config.ts`), so cookies stay same-origin. To use a local price-stream stand-in instead of `https://stream.predyx.com`, pass `streamUrl` (local development only).

## Theming

Theme with CSS variables on any ancestor and `::part()`, exactly as for the elements ([Theming](../README.md#theming)):

```css
.markets { --predyx-color-primary: #2563eb; --predyx-columns: 4; }
.markets::part(market-card) { border-width: 2px; }
```

## Development

```sh
npm install
npm test        # vitest + Testing Library, against the kit's source
npm run build   # dist/index.js (ESM) and dist/*.d.ts; build the kit first (npm run build in ..)
```
