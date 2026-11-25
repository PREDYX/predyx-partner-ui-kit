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

Amounts on the wire are whole sats as strings. `unit` controls what users see (sats, your coin, a currency); conversion uses the SDK's `DisplayUnit` rules (always rounded down).

## Development

```sh
npm test          # vitest (core + one component smoke test)
npm run typecheck
npm run build     # dist/predyx-ui-kit.js (Lit external) + dist/predyx-ui-kit.bundle.js (all-in-one)
npm run dev       # demo page with a fake backend and a local stream; no Predyx servers, no real money
```
