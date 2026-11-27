# @predyx/partner-ui-kit

Ready-made Web Components for Predyx partner sites: market lists and cards, market page with live chart and order book, trade panel, orders, portfolio, balance, categories, transactions.

```html
<predyx-markets></predyx-markets>                 <!-- list, strip or featured; card variants -->
<predyx-market-card market-id="…" variant="quick"></predyx-market-card>
<predyx-market market-id="…"></predyx-market>     <!-- chart, order book, trade panel -->
<predyx-trade market-id="…"></predyx-trade>
<predyx-orders market-id="…"></predyx-orders>
<predyx-portfolio></predyx-portfolio>
<predyx-portfolio-summary></predyx-portfolio-summary>
<predyx-balance></predyx-balance>
<predyx-categories></predyx-categories>
<predyx-transactions></predyx-transactions>
```

**Component book:** `docs/book/index.html` shows every component in each variant and state (loading, empty, error, signed out, disabled), in the light and dark theme, with its markup and the theming tokens. Open it straight from disk; it runs the real components on sample data. Rebuild it with `npm run book` (also writes `dist/book/index.html`).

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
  locale: 'en-GB', // number and date formats; strings are English unless you add your own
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

Every component also takes `base-url` (its own backend route instead of the kit-wide one), `locale` and `theme`.

`<predyx-transactions>` reads `GET <baseUrl>/me/transactions`, which the SDK handler does not have yet: serve it from your backend with `client.users.transactions(userId, { limit })`.

Strings are English. To show another language, pass your own strings: `configure({ locale: 'de', strings: { de: { 'trade.buy': '…' } } })` (keys as in `en`).

Amounts on the wire are whole sats as strings. `unit` controls what users see (sats, your coin, a currency); conversion uses the SDK's `DisplayUnit` rules (always rounded down).

## Development

```sh
npm test          # vitest (core + one component smoke test)
npm run typecheck
npm run build     # dist/predyx-ui-kit.js (Lit external) + dist/predyx-ui-kit.bundle.js (all-in-one)
npm run book      # component book: dist/book/index.html and docs/book/index.html
npm run dev       # demo page with a fake backend and a local stream; no Predyx servers, no real money
```
