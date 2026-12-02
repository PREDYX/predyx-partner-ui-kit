// npm run book: builds the component book, one self-contained HTML page that shows every
// component of the kit in each variant and state, in the light and the dark theme, with the
// markup next to it and the theming tokens. Output: dist/book/index.html, copied to
// docs/book/index.html. The page runs the real components against a sample backend in the page
// (book/runtime.js), so it works when opened straight from disk.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ------------------------------------------------------------------ what the book shows

/** Sample backends (see book/runtime.js): ok, guest (signed out), empty, error, loading, notx. */
type Base = 'ok' | 'guest' | 'empty' | 'error' | 'loading' | 'notx';

interface Example {
  name: string;
  attrs?: Record<string, string | true>;
  base?: Base;
  /** Width of the frame in px (container queries switch layouts on width). */
  width?: number;
  /** Light above dark instead of side by side (wide components). */
  stack?: boolean;
  /** Extra line under the snippet. */
  note?: string;
  /** Script lines shown with the snippet (for properties). */
  script?: string;
  /** One frame only (dark), e.g. for fixed-position components. */
  single?: boolean;
  /** Extra controls under the frames (HTML). */
  extra?: string;
}

interface Section {
  tag: string;
  file: string;
  /** Attributes every example gets (shown in the snippet). */
  common?: Record<string, string>;
  examples: Example[];
}

const BIN = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e01';
const MULTI = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e02';
const PAUSED = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e05';
const RESOLVED = '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e06';

const states = (extra: Record<string, string> = {}): Example[] => [
  { name: 'Loading', base: 'loading', attrs: extra },
  { name: 'Error (with retry)', base: 'error', attrs: extra },
];

const sections: Section[] = [
  {
    tag: 'predyx-markets',
    file: 'markets',
    examples: [
      { name: 'Grid with search, sort, status and category filters', attrs: { href: '#market-{id}' }, stack: true },
      { name: 'Strip of one-tap picks (binary markets ending soonest)', attrs: { heading: 'Quick predict', layout: 'strip', card: 'quick', type: 'binary', sort: 'ending', 'no-search': true, 'no-filters': true, 'more-href': '#markets', href: '#market-{id}' }, stack: true },
      { name: 'Trending: spark cards, top three by volume', attrs: { heading: 'Trending', card: 'spark', max: '3', 'no-search': true, 'no-filters': true, href: '#market-{id}' }, stack: true },
      { name: 'Featured: the top market as a hero card', attrs: { card: 'featured', max: '1', 'no-header': true, href: '#market-{id}' }, stack: true },
      { name: 'Preset category and search', attrs: { category: 'crypto', q: 'bitcoin', href: '#market-{id}' }, stack: true },
      { name: 'Table layout', attrs: { layout: 'table', 'no-filters': true, href: '#market-{id}' }, stack: true },
      { name: 'Carousel of featured markets (autoplay, dots, previous / next)', attrs: { layout: 'carousel', card: 'featured', sort: 'volume', max: '4', 'no-header': true, href: '#market-{id}' }, stack: true },
      { name: 'Ends within 30 days, yes/no only, quick trade in a dialog', attrs: { 'ends-within': '30', type: 'binary', card: 'quick', 'quick-trade': true, 'no-search': true, href: '#market-{id}' }, stack: true, note: 'Click Yes or No: the trade panel opens in place.' },
      { name: 'Watchlist (empty until you bookmark a card)', attrs: { watchlist: true, 'no-filters': true } },
      { name: 'Narrow (360 px)', attrs: { 'no-filters': true }, width: 360 },
      { name: 'Empty', base: 'empty' },
      ...states(),
    ],
  },
  {
    tag: 'predyx-market-card',
    file: 'market-card',
    common: { href: '#market-{id}' },
    examples: [
      { name: 'variant="default"', attrs: { 'market-id': MULTI }, width: 320 },
      { name: 'variant="quick" (binary)', attrs: { 'market-id': BIN, variant: 'quick' }, width: 260 },
      { name: 'variant="spark"', attrs: { 'market-id': BIN, variant: 'spark' }, width: 320 },
      { name: 'variant="featured"', attrs: { 'market-id': MULTI, variant: 'featured' }, stack: true },
      { name: 'Badges: ending in hours, days, new', attrs: { 'market-id': '6f1d2c4e-8a0b-4c3d-9e2f-0a1b2c3d4e07', variant: 'quick' }, width: 260, note: 'One badge at a time: resolved, closed / paused, the last 24 hours, the last week, the first week.' },
      { name: 'Quick trade (dialog) and watchlist bookmark', attrs: { 'market-id': BIN, variant: 'spark', 'quick-trade': true }, width: 320, note: 'Yes / No open `<predyx-trade>` in a dialog; the bookmark adds the market to the watchlist.' },
      { name: 'Paused market', attrs: { 'market-id': PAUSED, variant: 'quick' }, width: 260, note: 'Picks are disabled while a market is not open.' },
      { name: 'Resolved market', attrs: { 'market-id': RESOLVED }, width: 320 },
      { name: 'From properties (no fetch)', attrs: { variant: 'quick', 'data-market': BIN }, width: 260, script: 'card.market = market; // e.g. from your own list\ncard.prices = prices;', note: 'Pass `market` (and `prices`) when the page already has them; the card skips those fetches.' },
      ...states({ 'market-id': BIN }).map((e) => ({ ...e, width: 320 })),
    ],
  },
  {
    tag: 'predyx-market',
    file: 'market',
    examples: [
      { name: 'Binary market with chart, order book, recent trades and the trade panel', attrs: { 'market-id': BIN }, stack: true },
      { name: 'Multi-outcome market, one outcome preselected', attrs: { 'market-id': MULTI, 'outcome-id': 'o-derby-draw' }, stack: true },
      { name: 'Without trade panel and order book', attrs: { 'market-id': BIN, 'no-trade': true, 'no-book': true }, stack: true },
      { name: 'Paused market (trading disabled)', attrs: { 'market-id': PAUSED }, stack: true },
      { name: 'Resolved market', attrs: { 'market-id': RESOLVED }, stack: true },
      { name: 'Signed-out visitor', attrs: { 'market-id': BIN }, base: 'guest', stack: true, note: 'The trade panel sends `predyx-auth-required` when a signed-out visitor submits.' },
      { name: 'Narrow (380 px)', attrs: { 'market-id': BIN }, width: 380 },
      ...states({ 'market-id': BIN }),
    ],
  },
  {
    tag: 'predyx-trade',
    file: 'trade',
    common: { 'market-id': BIN },
    examples: [
      { name: 'Market buy (amount in the display unit)', width: 340 },
      { name: 'Sell side', attrs: { side: 'sell' }, width: 340 },
      { name: 'Limit order', attrs: { kind: 'limit' }, width: 340 },
      { name: 'Stop limit', attrs: { kind: 'stopLimit' }, width: 340 },
      { name: 'Stop market', attrs: { kind: 'stopMarket' }, width: 340 },
      { name: 'Signed out', base: 'guest', width: 340 },
      { name: 'Paused market (disabled)', attrs: { 'market-id': PAUSED }, width: 340 },
      ...states().map((e) => ({ ...e, width: 340 })),
    ],
  },
  {
    tag: 'predyx-orders',
    file: 'orders',
    common: { 'market-id': BIN },
    examples: [
      { name: 'Open, waiting, filled and cancelled orders (cancel asks first)', width: 560 },
      { name: 'Empty', base: 'empty', width: 560 },
      { name: 'Signed out', base: 'guest', width: 560 },
      ...states().map((e) => ({ ...e, width: 560 })),
    ],
  },
  {
    tag: 'predyx-portfolio',
    file: 'portfolio',
    common: { 'market-href': '#market-{id}' },
    examples: [
      { name: 'Balance, positions with P&L', stack: true },
      { name: 'Open orders tab', attrs: { tab: 'orders' }, stack: true },
      { name: 'Empty', base: 'empty', stack: true },
      { name: 'Signed out', base: 'guest' },
      { name: 'Narrow (380 px)', width: 380 },
      ...states(),
    ],
  },
  {
    tag: 'predyx-portfolio-summary',
    file: 'portfolio-summary',
    common: { href: '#portfolio', 'market-href': '#market-{id}' },
    examples: [
      { name: 'Total value, open P&L, largest positions', width: 340 },
      { name: 'No positions yet', base: 'empty', width: 340 },
      { name: 'Signed out', base: 'guest', attrs: { 'sign-in-href': '#login' }, width: 340 },
      ...states().map((e) => ({ ...e, width: 340 })),
    ],
  },
  {
    tag: 'predyx-balance',
    file: 'balance',
    common: { href: '#portfolio' },
    examples: [
      { name: 'Available balance' },
      { name: 'Custom label', attrs: { label: 'Wallet' } },
      { name: 'Signed out (sign-in button)', base: 'guest', attrs: { 'sign-in-href': '#login' } },
      ...states(),
    ],
  },
  {
    tag: 'predyx-categories',
    file: 'categories',
    common: { href: '#markets?category={category}' },
    examples: [{ name: 'Categories of the open markets', stack: true }, { name: 'layout="chips": one row of links', attrs: { layout: 'chips', 'no-header': true, 'all-href': '#markets' }, stack: true }, { name: 'Narrow (360 px)', width: 360 }, { name: 'Empty', base: 'empty' }, ...states()],
  },
  {
    tag: 'predyx-transactions',
    file: 'transactions',
    common: { 'market-href': '#market-{id}' },
    examples: [
      { name: 'Money movements', stack: true },
      { name: 'Empty', base: 'empty' },
      { name: 'Backend without /me/transactions', base: 'notx', note: 'Serve GET <baseUrl>/me/transactions with client.users.transactions.' },
      { name: 'Signed out', base: 'guest' },
      ...states(),
    ],
  },
  {
    tag: 'predyx-notifications',
    file: 'notifications',
    common: { 'market-href': '#market-{id}', duration: '8000' },
    examples: [
      {
        name: 'Toasts for the user\'s fills, payouts, balance moves and their markets\' resolution',
        single: true,
        note: 'Live events come from `configure({ events: true })` (your backend\'s `/events`); the button sends sample events to this page.',
        extra: '<p><button type="button" class="demo-btn" data-demo="notify">Send sample events</button></p>',
      },
    ],
  },
  {
    tag: 'predyx-chart',
    file: 'chart',
    examples: [
      { name: 'Two series (focus it and use the arrow keys)', attrs: { 'data-series': 'two', label: 'Yes and No over the last day' }, script: "chart.series = [{ id: 'yes', label: 'Yes', color: '#4c8dff', points: [{ t: 1767225600, p: 0.41 }, …] }, …];" },
      { name: 'Cents', attrs: { 'data-series': 'one', 'price-format': 'cents', label: 'Yes over the last day' }, script: 'chart.series = [...];' },
      { name: 'No data', attrs: { 'data-series': 'none', 'empty-text': 'No price history yet.' }, script: 'chart.series = [];' },
    ],
  },
];

// ------------------------------------------------------------------ docs from the sources

/** The doc comment above the component class, as HTML. */
function docOf(file: string): string {
  const src = read(`src/components/${file}.ts`);
  const m = /\/\*\*([\s\S]*?)\*\/\s*export class \w+/.exec(src);
  if (!m) return '';
  const text = m[1]!
    .split('\n')
    .map((l) => l.replace(/^\s*\* ?/, ''))
    .join('\n')
    .trim();
  return text
    .split(/\n\s*\n/)
    .map((p) => {
      const lines = p.split('\n');
      if (lines.every((l) => /^\s*- /.test(l) || /^\s{3,}/.test(l))) {
        return `<ul>${lines
          .join('\n')
          .split(/\n\s*- /)
          .map((li) => `<li>${inline(li.replace(/^\s*- /, ''))}</li>`)
          .join('')}</ul>`;
      }
      return `<p>${inline(p.replace(/\n\s*/g, ' '))}</p>`;
    })
    .join('');
}
const inline = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

/** Theming tokens: public custom property, default light and dark values (from styles/shared.ts). */
function tokens(): Array<{ name: string; light: string; dark: string; key: string }> {
  const src = read('src/styles/shared.ts');
  const lightBlock = src.slice(src.indexOf(':host {'), src.indexOf('--p-bg'));
  const darkBlock = src.slice(src.indexOf(":host([theme='dark'])"), src.indexOf('@media (prefers-color-scheme'));
  const val = (block: string, name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? '';
  const theme = read('src/core/theme.ts');
  const keys = new Map([...theme.matchAll(/^\s+(\w+): '(--predyx-[\w-]+)',$/gm)].map((x) => [x[2]!, x[1]!]));
  const out: Array<{ name: string; light: string; dark: string; key: string }> = [];
  for (const x of src.matchAll(/--p-[\w-]+: var\((--predyx-[\w-]+), ([^;]+)\);/g)) {
    const name = x[1]!;
    const fallback = x[2]!.trim();
    const priv = /^var\((--_[\w-]+)\)$/.exec(fallback)?.[1];
    out.push({ name, light: priv ? val(lightBlock, priv) : fallback, dark: priv ? val(darkBlock, priv) || val(lightBlock, priv) : fallback, key: keys.get(name) ?? '' });
  }
  for (let i = 1; i <= 8; i++) out.push({ name: `--predyx-chart-${i}`, light: val(lightBlock, `--_c${i}`), dark: val(darkBlock, `--_c${i}`), key: `chart[${i - 1}]` });
  return out;
}

// ------------------------------------------------------------------ page

const attrText = (attrs: Record<string, string | true>) =>
  Object.entries(attrs)
    .map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${v}"`))
    .join('');

function snippet(tag: string, attrs: Record<string, string | true>): string {
  const shown = Object.fromEntries(Object.entries(attrs).filter(([k]) => !k.startsWith('data-')));
  return `<${tag}${attrText(shown)}></${tag}>`;
}

function exampleHtml(s: Section, e: Example, i: number): string {
  const attrs = { ...(s.common ?? {}), ...(e.attrs ?? {}) };
  const live = (theme: 'light' | 'dark') => {
    const base = e.base ?? 'ok';
    const a = { ...attrs, theme, ...(s.tag === 'predyx-chart' ? {} : { 'base-url': `/book/${base}` }) };
    return `<div class="frame ${theme}"${e.width ? ` style="max-width:${e.width}px"` : ''}><span class="frame-label">${theme}</span><${s.tag}${attrText(a)}></${s.tag}></div>`;
  };
  return `<article class="ex" id="${s.tag}-${i}">
  <header><h3>${esc(e.name)}</h3>${e.base && e.base !== 'ok' ? `<span class="chip">${esc(e.base === 'guest' ? 'signed out' : e.base === 'notx' ? 'no transactions route' : e.base)}</span>` : ''}</header>
  <div class="frames ${e.stack || e.single ? 'stack' : ''}">${e.single ? live('dark') : live('light') + live('dark')}</div>
  ${e.extra ?? ''}
  <pre class="code"><code>${esc(snippet(s.tag, attrs))}${e.script ? `\n\n${esc(e.script)}` : ''}</code></pre>
  ${e.note ? `<p class="note">${inline(e.note)}</p>` : ''}
</article>`;
}

const kit = read('dist/book/kit.iife.js').replace(/<\/script/gi, '<\\/script');
const runtime = read('book/runtime.js');
const css = read('book/book.css');
const version = (JSON.parse(read('package.json')) as { version: string }).version;
const toks = tokens();

const nav = sections.map((s) => `<a href="#${s.tag}">&lt;${s.tag}&gt;</a>`).join('');
const body = sections
  .map(
    (s) => `<section class="component" id="${s.tag}">
  <h2>&lt;${s.tag}&gt;</h2>
  <div class="doc">${docOf(s.file)}</div>
  ${s.examples.map((e, i) => exampleHtml(s, e, i)).join('\n')}
</section>`,
  )
  .join('\n');

const configSection = `<section class="component" id="predyx-config">
  <h2>&lt;predyx-config&gt;</h2>
  <div class="doc">${docOf('config-element')}</div>
  <article class="ex"><header><h3>Configuration without JavaScript (renders nothing)</h3></header>
  <pre class="code"><code>${esc('<predyx-config base-url="/predyx" locale="en-GB" price-format="cents"\n               publishable-key="pub_…" theme=\'{"primary":"#0ec06e"}\'></predyx-config>')}</code></pre></article>
</section>`;

const setup = `<section class="component" id="setup">
  <h2>Setup</h2>
  <div class="doc"><p>Mount the SDK handler on your backend (the API key stays there; your session decides the user), load the kit, configure it once.</p></div>
  <pre class="code"><code>${esc(`// server (Node): app.use('/predyx', predyx.handler({ getUserId: (req) => req.session.userId }));

import { configure } from '@predyxcom/partner-ui-kit';   // or <script type="module" src="predyx-ui-kit.bundle.js">
configure({
  baseUrl: '/predyx',          // where you mounted the handler
  locale: 'en-GB',             // number and date formats
  priceFormat: 'cents',        // '62¢' instead of '62%'
  theme: 'dark',               // or 'light' | 'auto' | a theme object (tokens below)
  stream: { publishableKey: 'pub_…', io },   // live prices; without it the kit polls
});`)}</code></pre>
  <p class="note">Every component also takes <code>locale</code>, <code>theme</code> and <code>base-url</code> (its own backend route) as attributes. Events are <code>predyx-*</code> CustomEvents that bubble out of the shadow DOM.</p>
</section>`;

const tokenSection = `<section class="component" id="tokens">
  <h2>Theming tokens</h2>
  <div class="doc"><p>Set these CSS custom properties on any ancestor (or pass a theme object to <code>configure({ theme })</code>, the key in the last column). Unset ones use the built-in light or dark palette shown here.</p></div>
  <div class="tbl"><table><thead><tr><th>Custom property</th><th>Light</th><th>Dark</th><th>Theme object key</th></tr></thead><tbody>
  ${toks.map((t) => `<tr><td><code>${esc(t.name)}</code></td><td>${swatch(t.light)}</td><td>${swatch(t.dark)}</td><td><code>${esc(t.key)}</code></td></tr>`).join('')}
  </tbody></table></div>
  <p class="note">Parts for finer styling: each component exposes <code>part</code> names (for example <code>predyx-portfolio::part(balance)</code>, <code>predyx-market-card::part(card)</code>, <code>predyx-markets::part(market-card)</code>).</p>
</section>`;

function swatch(v: string): string {
  const color = /^#|^rgb|^hsl/.test(v);
  return `${color ? `<span class="sw" style="background:${esc(v)}"></span>` : ''}<code>${esc(v)}</code>`;
}

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Predyx partner UI kit · component book</title>
<style>${css}</style>
</head><body>
<header class="top"><div><b>Predyx partner UI kit</b> <span class="muted">component book · v${esc(version)}</span></div>
<div class="controls"><label>Price format <select id="price-format"><option value="percent">62%</option><option value="cents">62¢</option></select></label>
<label>Number format <select id="locale"><option value="en">English (US)</option><option value="en-GB">English (UK)</option><option value="de">German</option></select></label></div></header>
<div class="layout"><nav class="side"><a href="#setup">Setup</a>${nav}<a href="#predyx-config">&lt;predyx-config&gt;</a><a href="#tokens">Theming tokens</a></nav>
<main>
<p class="intro">Every component the kit exports, in its variants and states (loading, empty, error, signed out, disabled), each in the light and the dark theme, with the markup that makes it. The components here are the real ones, running against sample data inside this page; nothing is sent anywhere.</p>
${setup}
${body}
${configSection}
${tokenSection}
</main></div>
<script>${kit}</script>
<script>${runtime}</script>
</body></html>
`;

mkdirSync(join(root, 'dist/book'), { recursive: true });
writeFileSync(join(root, 'dist/book/index.html'), html);
mkdirSync(join(root, 'docs/book'), { recursive: true });
copyFileSync(join(root, 'dist/book/index.html'), join(root, 'docs/book/index.html'));
const count = sections.reduce((n, s) => n + s.examples.length, 0);
console.log(`component book: ${sections.length + 1} components, ${count} examples, ${toks.length} tokens -> dist/book/index.html, docs/book/index.html (${Math.round(html.length / 1024)} KB)`);
