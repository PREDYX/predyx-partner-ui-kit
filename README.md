# @predyxcom/partner-ui-kit

Ready-made Web Components (custom elements) for Predyx partner sites: market lists and cards, a market page with a live chart, order book and trades, a trade panel, open orders, portfolio, balance, categories, transactions and notifications. They work in any page or framework; React has its own package, [`@predyxcom/partner-ui-kit-react`](react/README.md).

- **Data and trades** go only to **your own server**, where you mount the SDK handler. The browser never holds an API key and never says which user it acts for: your session does.
- **Live public prices** come from Predyx's price stream with a **publishable key**. Without it, or when the stream cannot be reached, the kit polls prices from your server.

Contents: [Install](#install) · [Your server](#what-your-server-mounts) · [Configure](#configure) · [Publishable key and stream](#publishable-key-and-price-stream) · [Elements](#elements) · [Theming](#theming) · [Example: live price on a page](#example-a-live-price-on-a-page) · [Amounts and rounding](#amounts-shares-and-rounding) · [Vue, Svelte, Angular](#vue-svelte-angular-and-plain-html) · [Browser support](#browser-support) · [Versions](#versions-and-compatibility) · [Development](#development)

## What it looks like

Tidepool, a demo partner site built with the kit's React package and its own theme (every market,
price and balance comes from the kit and the SDK):

| | |
|---|---|
| ![Markets home](docs/screenshots/home.png) | ![Market page with order book and trade panel](docs/screenshots/market-order-book.png) |
| ![Market page, multiple outcomes](docs/screenshots/market.png) | ![Portfolio](docs/screenshots/portfolio.png) |

Light theme: [home-light.png](docs/screenshots/home-light.png) · phone: [mobile-market.png](docs/screenshots/mobile-market.png)

A complete site built on the kit's web components and the SDK, to read and run locally in test mode: **[predyx-partner-demo](https://github.com/PREDYX/predyx-partner-demo)**.

## Install

```sh
npm install @predyxcom/partner-ui-kit socket.io-client
```

`socket.io-client` (`^4.7`) is optional: it is only needed for live prices. Lit is bundled as a dependency.

```js
import '@predyxcom/partner-ui-kit'; // registers every <predyx-*> element
```

Without a bundler, use the all-in-one build in a module script: `@predyxcom/partner-ui-kit/bundle` (file `dist/predyx-ui-kit.bundle.js`).

`@predyxcom/partner-ui-kit/core` exports `configure()`, the request layer, the price feed, formatting and the types **without** registering any element (for code that configures the kit before the elements load, or uses only the data layer).

## What your server mounts

The kit calls one route prefix on your own origin, by default `/predyx`. Mount the SDK handler there (server side, with your API key):

```js
import express from 'express';
import { PredyxClient, expressHandler } from '@predyxcom/partner-sdk';

const predyx = new PredyxClient({ keyId: process.env.PREDYX_KEY_ID, privateKey: process.env.PREDYX_PRIVATE_KEY });
const app = express();

app.use('/predyx', expressHandler({ client: predyx, getUserId: (req) => req.session?.userId ?? null }));
// or: app.use('/predyx', predyx.handler({ getUserId: (req) => req.session?.userId ?? null }));
```

`getUserId` returns the signed-in user's id on your site (the `externalUserId`), or null. The kit sends your session cookie (`credentials: 'same-origin'`); a 401 answer means "not signed in" and the elements show a sign-in state and fire `predyx-auth-required`. For other frameworks, `createHandler` takes a framework-neutral `{ method, path, query, body, headers, raw }` request.

Routes the handler serves (all under the mount path):

| Route | Used by |
|---|---|
| `GET /markets?status=&sort=&category=&type=&pricing=&q=&limit=&cursor=` | lists |
| `GET /markets/:id` | market page, cards, trade panel |
| `GET /markets/:id/prices`, `GET /prices?marketIds=a,b,c` (up to 50) | prices when not live |
| `GET /markets/:id/chart?period=15m\|1d\|1w\|1m\|1y\|all` | charts, spark cards |
| `GET /markets/:id/orderbook?outcomeId=` | order book (CLOB markets) |
| `GET /markets/:id/trades?limit=` | recent trades on the market page |
| `GET /markets/:id/quote?outcomeId=&side=buy\|sell&amountSats=` (or `shares=` for a sell) | every trade estimate |
| `GET /categories` | category chips and tiles |
| `GET /me`, `GET /me/positions`, `GET /me/transactions` | account elements. An order lock or release in the transactions carries `lockedSats` (the amount moved between available and locked) and its market when known. |
| `GET /me/orders?marketId=`, `GET /me/orders?page=&limit=` | one market's orders; open orders in every market, a page at a time (the portfolio reads this in one paged call, not market by market) |
| `POST /trades`, `POST /orders`, `DELETE /orders/:id?marketId=` | trade panel, cancel buttons (`allowTrading: false` turns them off). After each, the handler drops that market's cached reads, so the next read is fresh. |

Optional: **`GET /events`** (server-sent events, event name `predyx`, data `{ type, occurredAt, data }`) for live account events: balance changes, fills, payouts, market resolved or paused. The SDK handler does not serve it: relay the SDK's partner event stream (`openEventStream`, or the feed or webhooks) and send each browser only its own user's events plus `market.*` events. Turn it on with `configure({ events: true })`. Without it the elements refresh after the user's own orders and on the polling cadence.

## Configure

Call `configure()` once at start-up (calling it again updates every element on the page):

```js
import { io } from 'socket.io-client';
import { configure } from '@predyxcom/partner-ui-kit';

configure({
  baseUrl: '/predyx',
  locale: 'en-GB',
  unit: { code: 'TIDE', satsPerUnit: 10 },
  priceFormat: 'percent',
  stream: { publishableKey: 'pub_0123456789abcdef01234567', io },
  events: true,
});
```

| Option | Default | Meaning |
|---|---|---|
| `baseUrl` | `/predyx` | Where you mounted the handler (absolute or relative URL). |
| `api` | | `{ fetch, credentials, headers, timeoutMs, retries }`. `credentials: 'include'` when the handler is on another origin with CORS; `headers` (object or function) for a CSRF token. |
| `stream.publishableKey` | none | `pub_` + 24 hex, from the partner panel. Without it prices are polled. |
| `stream.io` | none | socket.io-client's `io`. Without it prices are polled. |
| `stream.url` | `https://stream.predyx.com` | The price stream origin. Change it only for a local stand-in. |
| `stream.pollMs` | `10000` | Price polling interval when not live; also the refresh cadence of order books, recent trades and open orders. `0` turns polling off. |
| `stream.maxFailures` | `4` | Failed connection attempts in a row before the kit stops trying the stream and keeps polling. |
| `stream.cacheMs` | `5000` | How long a bulk-read price is reused. |
| `unit` | sats | How money is shown. `{ code, satsPerUnit, decimals, symbol, position }`. `satsPerUnit` is a fixed decimal or a function returning your current rate. `decimals` defaults to 0: whole units, no decimal point, rounded in the platform's favour (see [Amounts](#amounts-shares-and-rounding)). |
| `locale` | `<html lang>` or `en` | Number and date formats. |
| `priceFormat` | `percent` | `percent` ("62%") or `cents` ("62¢"). |
| `theme` | light | `'light' \| 'dark' \| 'auto'` or a theme object (see Theming). |
| `strings` | English | Your wording or another language: `{ en: { 'trade.buy': 'Back' } }`. |
| `minTradeSats` | `100` | Smallest market buy. |
| `minOrderShares` | `100` | Smallest limit or stop buy, in shares (sells start at 1). |
| `events` | off | `true` for `GET <baseUrl>/events`, or `{ url }`. |

Without JavaScript, `<predyx-config>` takes the same settings as attributes: `base-url`, `locale`, `unit-code`, `unit-rate`, `unit-decimals`, `unit-symbol`, `publishable-key`, `stream-url`, `poll-ms`, `price-format`, `events`, `theme`, `strings` (JSON), `user-key` (see [Sign-in](#sign-in-sign-out-and-switching-users)). For live prices it then needs socket.io-client's global build on `window.io`.

## Sign-in, sign-out and switching users

The kit keeps the signed-in user's reads (balance, positions, orders, transactions, notifications) and one per-user event connection (`GET <baseUrl>/events`). When the user on your site changes without a page load (sign-out, another sign-in, an account switcher in a single-page app), tell the kit:

```js
import { resetSession, setSessionUser } from '@predyxcom/partner-ui-kit';

await signOut(); // your own call; your session cookie changes
resetSession(); // or resetSession(newUserId), or resetSession(null) when signed out

// or, on every route change: resets only when the user differs from the last one
setSessionUser(currentUser?.id ?? null);
```

`resetSession()` forgets every per-user read (requests still in flight for the previous user are not handed to the new one), closes the per-user event connection and opens it again with the new cookie, and makes every element on the page drop the previous user's data at once and load again. Nothing is remounted; public data (prices, the price stream, your unit and strings) is kept.

With a key, `resetSession(userKey)` records the user and does nothing when called again with the same key; without a key it always resets. To tell the kit who is signed in on every route change instead, call `setSessionUser(userKey)`: the first call only records the user, the same user again does nothing, another user resets. Without JavaScript, set `user-key` on `<predyx-config>` (the user's id or any value that changes with the user, empty when signed out); it works like `setSessionUser`. In React, pass `userKey` to `<PredyxProvider>` (see the React package). A site that reloads the page on sign-in and sign-out needs none of this.

## Publishable key and price stream

The publishable key (`pub_…`) identifies your partner account to Predyx's **public, read-only** price stream. It is not a secret: it carries public market data only (prices, public trades, order-book change signals), never anything about your users, and works only on the site origins you registered for it in the partner panel.

With a key and `io`, the browser connects to **`https://stream.predyx.com`** (socket.io, namespace `/partner`, path `/v1/stream/`, websocket only) and follows all of your markets on one subscription; the market page also joins the market's own room for trades and order-book signals. Everything else (lists, account data, trades) still goes to your server.

When the stream cannot be reached (no key, no `io`, a blocked network, a key that is refused), the kit polls prices from your server in bulk every `pollMs`, refreshes order books and recent trades on the same cadence, and after `maxFailures` failed attempts (2 s, 4 s, 8 s … apart) stops trying and writes **one** warning to the console. A refused key stops at once. `getKit().feed.reconnect()` tries again.

Set `stream.url` only for a local stand-in during development, for example `url: 'http://localhost:8081'` (local development only).

## Elements

Every element takes `locale`, `base-url` (its own handler route) and `theme` (`light`, `dark`, `auto` or JSON; property: a theme object). Attributes are kebab-case; the matching JavaScript properties are camelCase. Events are `CustomEvent`s named `predyx-*` that bubble and cross shadow roots, so you can listen on `document`.

### `<predyx-markets>`: market list

| Attribute | Property | Values, default |
|---|---|---|
| `status` | `status` | `open` (default), `resolved`, `all` |
| `sort` | `sort` | `trending` (default), `newest`, `ending`, `volume` |
| `layout` | `layout` | `grid` (cards in columns, default), `list` (one market per line), `table`, `strip` (one scrolling row), `carousel` |
| `columns` | `columns` | grid: cards per row on a wide screen, 1-6 (default 3; or CSS `--predyx-columns`) |
| `card` | `card` | card variant: `default`, `quick`, `spark`, `featured`, `row` (list uses `row`) |
| `categories` | `topCategories` | comma-separated slugs for the category chips, in that order; default: the categories with the most open markets |
| `category-limit` | `categoryLimit` | chips shown before the rest go into a "More" menu (default 6) |
| `category`, `type`, `q` | `category`, `type`, `query` | filters (category slug; `binary` / `multiple`; search text) |
| `ends-within`, `min-volume`, `watchlist`, `exclude` | same in camelCase | more filters (days; sats; watched only; a market id to leave out) |
| `limit`, `max`, `infinite` | same | page size (50), show at most N, load more on scroll |
| `href`, `more-href`, `heading` | `href`, `moreHref`, `heading` | link template such as `/markets/{id}` (without it cards are buttons), a "See all" link, the title |
| `no-search`, `no-filters`, `no-header`, `no-layout-switch`, `hide-empty`, `quick-trade`, `autoplay` | camelCase | hide parts; render nothing when empty; trade in a dialog from the card; carousel ms per slide |

Events: `predyx-market-select` `{ marketId, market }` (cancelable: `preventDefault()` stops the link), `predyx-error` `{ source, error }`. Every card shows the price change (last day, else last hour). Slots: `logo`, `actions`.

### `<predyx-market-card>`: one market

Attributes: `market-id`, `variant` (`default`, `quick`, `spark`, `featured`, `row`), `href`, `outcome-href` (`{id}`, `{outcome}`), `quick-trade`, `max-outcomes`, `no-watch`, `no-change`. Properties: `market`, `prices` (skip the fetches when you have them). Events: `predyx-market-select`, `predyx-outcome-select` `{ marketId, outcomeId }` (both cancelable), plus the trade panel's events from the quick-trade dialog.

### `<predyx-market>`: market page

Attributes: `market-id` (required), `outcome-id`, `period` (`15m`, `1d` default, `1w`, `1m`, `1y`, `all`), `no-trade`, `no-book`. Shows outcomes with live prices, the chart, the order book (CLOB markets), recent trades, the description and fees, and the trade panel (a bottom bar and sheet on phones). Once resolved, the winner is marked and the chart ends on the result (it opens on `all`); a voided market (status `voided`, or `resolved` without a winner from older bridges) shows a Voided badge and its last prices greyed out. Events: `predyx-outcome-select`, `predyx-market-loaded` `{ market }`, `predyx-book-select` `{ marketId, outcomeId, price, side }` (cancelable), plus the trade panel's events. Slots: `logo`, `aside`.

### `<predyx-trade>`: trade panel

Attributes: `market-id`, `outcome-id`, `side` (`buy`, `sell`), `kind` (`market`, `limit`, `stopLimit`, `stopMarket`). Properties: `market`, `livePrices`; method `prefill({ side, price })`. Users always enter **amounts in your unit**, never shares. Every market-order estimate comes from your server's quote route (order-book depth, the curve and fees): "You pay", "You get N shares", average price, price impact, fee, payout if it wins. Limit and stop orders are offered on CLOB markets only; LMSR markets show no order-type selector. A paused market keeps its last prices and says trading is paused. A resolved or voided market shows its result in place of the ticket: "Resolved: <outcome> won" (or that every stake was refunded), the date, and for a signed-in user what they held, what was paid or refunded and whether they won (a winning share pays 1 sat minus the market's `fees.winBps` win fee and Predyx's 1 sat payout fee). Events: `predyx-order-placed` `{ marketId, outcomeId, kind, side, request, result }`, `predyx-order-error` `{ error, code }`, `predyx-auth-required`, `predyx-outcome-change` `{ outcomeId }`.

### Account and other elements

| Element | Attributes | Events |
|---|---|---|
| `<predyx-orders>` | `market-id`, `heading`, `no-header`, `max` | `predyx-order-cancelled` `{ orderId, marketId, refundSats }` |
| `<predyx-portfolio>` | `tab` (`positions`, `orders`), `filter` (`open`, `resolved`, `all`), `market-href`, `max-order-markets` (only for an older handler without the paged `GET /me/orders`) | `predyx-market-select`, `predyx-order-cancelled`, `predyx-auth-required` |
| `<predyx-portfolio-summary>` | `href`, `market-href`, `sign-in-href`, `max` | |
| `<predyx-balance>` | `href`, `sign-in-href`, `refresh-ms`, `label` | |
| `<predyx-categories>` | `layout` (`tiles`, `chips`), `href` (`{category}`), `all-href`, `current`, `max`, `heading`, `no-header` | `predyx-category-select` `{ category }` (cancelable) |
| `<predyx-transactions>` | `limit`, `market-href`, `heading`, `no-header` | |
| `<predyx-notifications>` | `max`, `duration` (ms, 0 = until closed), `market-href`, `position` (`bottom-right`, `bottom-left`, `top-right`, `top-left`) | |
| `<predyx-chart>` | `label`, `empty-text`, `price-format`; property `series` | |
| `<predyx-config>` | see Configure | |

Lists, cards and the portfolio never offer Buy on a resolved or voided market: they show Resolved with the winner, or Voided. Settled positions show their result: won and what was paid, lost, or refunded (voided).

After the user's own order or cancel, every element that shows affected data (balance, positions, open orders, the order book, recent trades, volume and traders) reads it again at once and once more shortly after (in case the fill was still settling), with or without the live stream.

## Theming

Elements read CSS custom properties, which inherit into their shadow roots, so plain CSS on any ancestor themes them:

```css
:root {
  --predyx-color-primary: #0ec06e;  --predyx-color-on-primary: #06130c;
  --predyx-color-bg: #0d0e12;       --predyx-color-surface: #14161c;  --predyx-color-surface-alt: #1b1d24;
  --predyx-color-text: #e8eaed;     --predyx-color-muted: #8a8f98;    --predyx-color-border: #24262e;
  --predyx-color-positive: #0ec06e; --predyx-color-negative: #f04452; --predyx-color-warning: #f5a524;
  --predyx-color-focus: #4c8dff;
  --predyx-chart-1: #4c8dff;        /* … up to --predyx-chart-8, one per outcome */
  --predyx-radius: 8px;  --predyx-space: 8px;  --predyx-font-size: 15px;
  --predyx-font-family: Inter, system-ui, sans-serif;
  --predyx-font-mono: 'IBM Plex Mono', monospace; /* numbers */
}
predyx-markets { --predyx-columns: 4; }
```

`theme="dark"` (or `configure({ theme: 'dark' })`) picks the built-in dark palette; a theme object sets the same properties: `{ mode, primary, onPrimary, background, surface, surfaceAlt, text, muted, border, positive, negative, warning, focus, chart: [...], radius, fontFamily, fontMono, fontSize, space }`.

For changes the variables do not cover, style the exposed parts with `::part()`:

```css
predyx-trade::part(submit) { text-transform: uppercase; }
predyx-markets::part(market-card) { box-shadow: 0 1px 2px rgb(0 0 0 / 0.2); }
predyx-market::part(title) { font-size: 2rem; }
```

| Element | Parts |
|---|---|
| `predyx-markets` | `root`, `search`, `filters`, `categories`, `more-categories`, `list`, `market`, `market-card`, `market-title`, `table`, `carousel`, `see-all`, `empty` |
| `predyx-market-card` | `card`, `title`, `chance`, `change`, `outcomes`, `outcome`, `badge`, `watch`, `spark`, `ended`, `trade`, `dialog` |
| `predyx-market` | `root`, `title`, `outcomes`, `chart`, `headline`, `orderbook`, `trades`, `about`, `trade`, `trade-dock`, `trade-sheet` |
| `predyx-trade` | `root`, `quick`, `submit`, `receipt` |
| `predyx-portfolio` | `root`, `balance`, `positions`, `orders`, `filters`, `empty`, `signed-out` |
| `predyx-portfolio-summary` | `card`, `total`, `positions`, `view-all`, `sign-in` |
| `predyx-balance` | `pill`, `amount`, `delta`, `sign-in` |
| `predyx-orders`, `predyx-transactions` | `root`, `orders` / `transactions`, `filters`, `empty`, `signed-out`, `unavailable` |
| `predyx-categories` | `list`, `tile`, `empty` |
| `predyx-notifications` | `list`, `toast` |

## Example: a live price on a page

A complete page that shows one market's live chance, updating from the stream (or by polling). The server part is the Express route above; this is the page:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Will it rain tomorrow?</title>
    <style>
      body { font-family: system-ui; max-width: 720px; margin: 40px auto; padding: 0 16px; }
      :root { --predyx-color-primary: #2563eb; --predyx-radius: 10px; }
      #chance { font-size: 3rem; font-weight: 700; }
    </style>
  </head>
  <body>
    <h1>Will it rain tomorrow?</h1>
    <p>Chance of rain: <span id="chance">…</span> <small id="mode"></small></p>

    <!-- the ready-made card, live as well -->
    <predyx-market-card market-id="11111111-1111-4111-8111-111111111111" variant="spark" href="/markets/{id}"></predyx-market-card>

    <script type="module">
      import { io } from 'socket.io-client';
      import { configure, getKit, formatPrice } from '@predyxcom/partner-ui-kit';

      const MARKET = '11111111-1111-4111-8111-111111111111';
      configure({
        baseUrl: '/predyx', // where the SDK handler is mounted on this site
        stream: { publishableKey: 'pub_0123456789abcdef01234567', io }, // https://stream.predyx.com
      });

      const kit = getKit();
      // live (stream) or polled prices, whichever is available
      kit.feed.subscribe(MARKET, (prices) => {
        const yes = prices.outcomes[0]?.price ?? null;
        document.getElementById('chance').textContent = formatPrice(yes, 'en');
      });
      kit.feed.onMode((mode) => (document.getElementById('mode').textContent = mode === 'live' ? 'live' : 'updates every few seconds'));
    </script>
  </body>
</html>
```

## Amounts, shares and rounding

- Amounts on the wire are whole sats as strings. `unit` controls what users see; conversion uses the SDK's `DisplayUnit` rules.
- Money in your display unit is shown as a **whole number** by default (`decimals: 0`): no decimal point anywhere. Rounding is always in the platform's favour:
  - what the user **pays or is charged** (stake, spent, cost, fees, "You pay", order totals) is rounded **up**: 481 sats at 10 sats per unit shows "49";
  - what the user **receives or holds** (balances, proceeds, refunds, payouts, position values, "To win", P&L) is rounded **down**: 481 sats shows "48"; a debit or a loss grows (−481 sats shows "−49").

  A unit with `decimals` set (for example 2 for USD) shows that many decimals, rounded the same way. The exported helpers follow the same rule: `formatMoney(sats, unit, locale, { round: 'up' | 'down' })` (default `down`) and `unit.fromSats(sats, round)`.
- For trades and fills the kit shows the stake the user paid (`stakeSats`: cost plus fee) when the server sends it, else `amountSats`; when part of a market buy did not fill, the receipt and a `trade.refunded` toast show the refunded amount (`refundSats`).
- Shares are always whole and rounded down, as Predyx fills them: a quote of 2,892.24 shares shows "2,892". Proceeds of a sale are rounded down too.
- Prices are probabilities (0..1), shown as a chance or in cents.

The watchlist (bookmark on cards) is kept in the browser (`localStorage`): the partner API has no server-side watchlist.

## Vue, Svelte, Angular and plain HTML

The elements are standard custom elements, so any framework can render them. Tell the framework
that `predyx-*` tags are not its own components:

```js
// Vue 3 + Vite (vite.config.js)
vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('predyx-') } } });
```

```vue
<script setup>
import '@predyxcom/partner-ui-kit';
import { configure } from '@predyxcom/partner-ui-kit/core';
configure({ baseUrl: '/predyx' });
const props = defineProps({ marketId: String });
</script>

<template>
  <predyx-market :market-id="props.marketId" />
  <predyx-trade :market-id="props.marketId" />
</template>
```

Attributes (`market-id`, `outcome-id`, …) bind like any attribute. Object values that have no
attribute are set as properties (Vue: `:market.prop="m"`). Angular needs
`CUSTOM_ELEMENTS_SCHEMA` in the component or module; Svelte needs nothing.

## Browser support

The build targets ES2022 and uses custom elements and Shadow DOM: current Chrome, Edge, Firefox
and Safari (Safari 16.4+, iOS 16.4+). Internet Explorer and old Edge are not supported.

## Versions and compatibility

| Package | Works with |
|---|---|
| `@predyxcom/partner-ui-kit` 1.x | `@predyxcom/partner-sdk` 1.x on your server (the handler the kit calls), `socket.io-client` ^4.7 (optional, live prices) |
| `@predyxcom/partner-ui-kit-react` 1.x | `@predyxcom/partner-ui-kit` 1.x, React 18 or 19 |

The kit follows semantic versioning: a minor release adds elements or options, a patch release
fixes behaviour; anything that would break a page waits for the next major version. Changes are
listed in [CHANGELOG.md](CHANGELOG.md).

## Development

```sh
npm test            # vitest
npm run typecheck
npm run build       # dist/predyx-ui-kit.js + dist/core.js (Lit external), dist/predyx-ui-kit.bundle.js (all-in-one), dist/types
npm run book        # component book: docs/book/index.html (opens from disk)
npm run dev         # demo page with a fake backend and a local stream; no Predyx servers, no real money
cd react && npm install && npm test && npm run build   # the React package (build the kit first)
```
