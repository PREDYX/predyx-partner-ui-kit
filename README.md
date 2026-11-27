# @predyx/partner-ui-kit

Ready-made Web Components for Predyx partner sites: market list, market page with live chart and order book, trade panel, portfolio.

```html
<predyx-markets></predyx-markets>
<predyx-market market-id="…"></predyx-market>
<predyx-trade market-id="…"></predyx-trade>
<predyx-portfolio></predyx-portfolio>
```

## How it connects

- **Data and trades** go only to **your own backend**. Mount the SDK handler there (default path `/predyx`):

  ```js
  app.use('/predyx', expressHandler({ client: predyx, getUserId: (req) => req.session.userId }));
  ```

  The kit sends your site's session cookie (`credentials: 'same-origin'` by default) and never holds an API key or a user id. Your `getUserId` decides who the user is.

- **Live prices** come from Predyx's public stream at **`https://stream.predyx.com`** (socket.io, websocket only). You only need a publishable key (`pub_…` from the partner panel). It is not secret and carries public market data only. If you leave out the key or the socket is down, the kit polls prices from your backend.

## Setup

```js
import { io } from 'socket.io-client';
import { configure } from '@predyx/partner-ui-kit';

configure({
  baseUrl: '/predyx', // where you mounted the handler
  locale: 'tr',
  unit: { code: 'USD', decimals: 2, symbol: '$', satsPerUnit: async () => myRate() },
  stream: { publishableKey: 'pub_…', io }, // url defaults to https://stream.predyx.com
});
```

Or, without JavaScript: `<predyx-config base-url="/predyx" publishable-key="pub_…">` plus socket.io-client's global build for `window.io`.

| Stream option | Default | Notes |
|---|---|---|
| `publishableKey` | none | `pub_` + 24 hex. Without it the kit polls. |
| `io` | none | socket.io-client's `io` (optional peer dependency, `^4.7`). |
| `url` | `https://stream.predyx.com` | Change it only for a local stand-in (tests, the demo). |
| `pollMs` | `10000` | Polling interval when not live; `0` turns polling off. |

## Prices and theme

`priceFormat: 'cents'` shows prices as the price of a share (`62¢`) instead of a chance (`62%`, the default); `<predyx-config price-format="cents">` does the same.

Every component reads CSS custom properties, so a site can theme the kit with plain CSS on any ancestor (or a `theme` object, which sets the same properties):

```css
:root {
  --predyx-color-primary: #0ec06e; --predyx-color-on-primary: #06130c;
  --predyx-color-bg: #0d0e12; --predyx-color-surface: #14161c; --predyx-color-surface-alt: #1b1d24;
  --predyx-color-text: #e8eaed; --predyx-color-muted: #8a8f98; --predyx-color-border: #24262e;
  --predyx-color-positive: #0ec06e; --predyx-color-negative: #f04452;
  --predyx-chart-1: #4c8dff; /* … up to --predyx-chart-8 */
  --predyx-radius: 8px; --predyx-font-family: Helvetica, Arial, sans-serif;
  --predyx-font-mono: 'IBM Plex Mono', monospace; /* numbers: prices, amounts, shares */
}
```

Amounts on the wire are whole sats as strings. `unit` controls what users see (sats, your coin, a currency); conversion uses the SDK's `DisplayUnit` rules (always rounded down).

## Development

```sh
npm test          # vitest (core + one component smoke test)
npm run typecheck
npm run build     # dist/predyx-ui-kit.js (Lit external) + dist/predyx-ui-kit.bundle.js (all-in-one)
npm run dev       # demo page with a fake backend and a local stream; no Predyx servers, no real money
```
