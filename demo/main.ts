import { io } from 'socket.io-client';
import { configure, type KitOptions, type ThemeInput, type UnitConfig } from '../src/index.ts';

/** The demo page: what a partner writes around the kit (routing, settings, event handling). */

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

// A pretend USD rate source, as a partner would pass its own (Predyx publishes no rates).
let satsPerUsd = 1_050;
setInterval(() => (satsPerUsd = Math.max(900, Math.min(1_200, satsPerUsd + Math.round((Math.random() - 0.5) * 20)))), 15_000);

const units: Record<string, UnitConfig> = {
  sat: { code: 'SAT' },
  mana: { code: 'MANA', satsPerUnit: 10 },
  usd: { code: 'USD', decimals: 2, symbol: '$', satsPerUnit: async () => satsPerUsd, cacheMs: 10_000 },
};
const themes: Record<string, ThemeInput> = {
  light: 'light',
  dark: 'dark',
  brand: 'light',
  object: { mode: 'light', primary: '#0b7285', focus: '#0b7285', radius: '16px', fontFamily: "'Trebuchet MS', system-ui, sans-serif", chart: ['#0b7285', '#e8590c', '#5f3dc4'] },
};

const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem('predyx-demo') ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
})();
// Strings are English; the locale only changes number and date formats.
const state = { lang: ['en', 'en-GB', 'de'].includes(saved.lang ?? '') ? saved.lang! : 'en', unit: saved.unit ?? 'sat', theme: saved.theme ?? 'light' };

function apply(): void {
  try {
    localStorage.setItem('predyx-demo', JSON.stringify(state));
  } catch {
    // Private mode: settings are just not remembered.
  }
  document.documentElement.lang = state.lang;
  document.documentElement.dataset.theme = state.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.brand = state.theme === 'brand' ? '1' : '0';
  const o: KitOptions = {
    baseUrl: '/predyx',
    locale: state.lang,
    unit: units[state.unit],
    theme: themes[state.theme],
    // Partner override example: different wording for one string.
    strings: { en: { 'markets.title': 'Prediction markets' } },
    stream: { publishableKey: 'pub_0123456789abcdef01234567', url: location.origin, io, pollMs: 8_000 },
  };
  configure(o);
}

for (const [id, key] of [['lang', 'lang'], ['unit', 'unit'], ['theme', 'theme']] as const) {
  const el = $<HTMLSelectElement>(`#${id}`);
  el.value = state[key];
  el.addEventListener('change', () => {
    state[key] = el.value;
    apply();
  });
}

$<HTMLInputElement>('#signed').addEventListener('change', async (e) => {
  const signedIn = (e.target as HTMLInputElement).checked;
  await fetch(`/demo/session?signedIn=${signedIn ? 1 : 0}`, { method: 'POST' });
  apply(); // reloads every component
});

// ------------------------------------------------------------------ routing

function route(): void {
  const hash = location.hash.replace(/^#/, '') || '/';
  const m = /^\/market\/([0-9a-f-]{36})$/i.exec(hash);
  const view = m ? 'market' : hash === '/portfolio' ? 'portfolio' : 'markets';
  for (const v of ['markets', 'market', 'portfolio']) $(`#view-${v}`).hidden = v !== view;
  document.querySelectorAll<HTMLAnchorElement>('nav a').forEach((a) => (a.dataset.nav === (view === 'market' ? 'markets' : view) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (m) $('predyx-market').setAttribute('market-id', m[1]!);
  if (view === 'portfolio') void $<HTMLElement & { load(q?: boolean): Promise<void> }>('predyx-portfolio').load(true);
  window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', route);

// ------------------------------------------------------------------ events

const list = $('#log-list');
let count = 0;
for (const name of ['market-select', 'market-loaded', 'outcome-select', 'order-placed', 'order-error', 'order-cancelled', 'auth-required', 'error']) {
  document.addEventListener(`predyx-${name}`, (e) => {
    const d = (e as CustomEvent).detail as Record<string, unknown>;
    const summary = name === 'market-loaded' ? (d.market as { title: string }).title : JSON.stringify(d, (k, v) => (k === 'market' ? '[market]' : v)).slice(0, 160);
    const li = document.createElement('li');
    li.textContent = `${new Date().toLocaleTimeString()} predyx-${name} ${summary}`;
    list.prepend(li);
    $('#log-count').textContent = String(++count);
    if (name === 'auth-required') console.info('[demo] here the partner would open its own sign-in dialog');
  });
}

apply();
route();
