import { configure, setSessionUser } from '../core/config.js';
import type { StringOverrides } from '../core/i18n.js';
import type { IoLike } from '../core/stream.js';
import { parseTheme } from '../core/theme.js';
import { define } from './base.js';

/**
 * `<predyx-config>`: configuration without JavaScript, for sites that only paste HTML.
 *
 *   <predyx-config base-url="/predyx" locale="en-GB" unit-code="MANA" unit-rate="10"
 *                  publishable-key="pub_…" theme='{"primary":"#ff6a00"}'></predyx-config>
 *
 * Attributes: base-url, locale, unit-code, unit-rate (sats per unit), unit-decimals,
 * unit-symbol, publishable-key, stream-url, poll-ms, price-format (percent | cents), events (present
 * or "true": live account and market events from <base-url>/events; or a URL), theme, strings (JSON, same shape as
 * `configure({ strings })`), user-key (the signed-in user's id or any value that changes with
 * the user, empty when signed out: when it changes, every element drops the previous user's data
 * and loads again, see resetSession()). The live stream also needs `window.io` (socket.io-client's global
 * build) or a `configure({ stream: { io } })` call. Renders nothing.
 */
export class PredyxConfig extends HTMLElement {
  static observedAttributes = ['base-url', 'locale', 'unit-code', 'unit-rate', 'unit-decimals', 'unit-symbol', 'publishable-key', 'stream-url', 'poll-ms', 'price-format', 'events', 'theme', 'strings', 'user-key'];

  /** Set once connected: until then the attributes are read together, in one configure(). */
  private connected = false;

  connectedCallback(): void {
    this.style.display = 'none';
    this.connected = true;
    this.apply();
    this.session();
  }

  disconnectedCallback(): void {
    this.connected = false;
  }

  attributeChangedCallback(name: string): void {
    // An element upgraded after the page was parsed gets one callback per attribute before
    // connectedCallback: they are applied there at once (one configure, not one per attribute,
    // each of which reloaded every element on the page).
    if (!this.isConnected || !this.connected) return;
    // user-key: the signed-in user (any value that changes with the user, empty when signed out)
    if (name === 'user-key') this.session();
    else this.apply();
  }

  private session(): void {
    if (this.hasAttribute('user-key')) setSessionUser(this.getAttribute('user-key') ?? '');
  }

  private apply(): void {
    const a = (n: string) => this.getAttribute(n) ?? undefined;
    const num = (n: string) => (a(n) !== undefined && Number.isFinite(Number(a(n))) ? Number(a(n)) : undefined);
    let strings: StringOverrides | undefined;
    if (a('strings')) {
      try {
        strings = JSON.parse(a('strings')!) as StringOverrides;
      } catch {
        console.warn('[predyx] <predyx-config strings> is not valid JSON');
      }
    }
    const io = (globalThis as { io?: IoLike }).io;
    configure({
      baseUrl: a('base-url'),
      locale: a('locale'),
      unit: a('unit-code') ? { code: a('unit-code'), satsPerUnit: a('unit-rate') ?? '1', decimals: num('unit-decimals'), symbol: a('unit-symbol') } : undefined,
      stream: a('publishable-key') || a('poll-ms') ? { publishableKey: a('publishable-key'), url: a('stream-url'), pollMs: num('poll-ms'), io: typeof io === 'function' ? io : undefined } : undefined,
      theme: parseTheme(a('theme')) ?? undefined,
      events: a('events') === undefined || a('events') === 'false' ? undefined : a('events') === '' || a('events') === 'true' ? true : { url: a('events')! },
      priceFormat: a('price-format') === 'cents' ? 'cents' : a('price-format') === 'percent' ? 'percent' : undefined,
      strings,
    });
  }
}

define('predyx-config', PredyxConfig);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-config': PredyxConfig;
  }
}
