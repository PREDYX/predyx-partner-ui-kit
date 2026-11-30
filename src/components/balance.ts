import { css, html, nothing } from 'lit';
import { KitError } from '../core/api.js';
import type { Me } from '../core/types.js';
import { isAccountEvent, marketOf, type SiteEvent } from '../core/site-events.js';
import { primitives, tokens } from '../styles/shared.js';
import { define, KitElement, type Load } from './base.js';

/**
 * `<predyx-balance>`: the signed-in user's available balance as a small pill, for a site header.
 * Refreshes after `predyx-order-placed` / `predyx-order-cancelled` on the page and every
 * `refresh-ms` (default 15000; 0 = never) while the tab is visible.
 *
 * Attributes: `href` (where the pill links, e.g. the portfolio), `sign-in-href` (signed-out
 * visitors get a sign-in button; without it nothing shows), `refresh-ms`, `label` (default
 * "Cash").
 */
export class PredyxBalance extends KitElement {
  static override properties = {
    href: { type: String },
    signInHref: { type: String, attribute: 'sign-in-href' },
    refreshMs: { type: Number, attribute: 'refresh-ms' },
    label: { type: String },
    data: { state: true },
    delta: { state: true },
  };

  declare href: string | undefined;
  declare signInHref: string | undefined;
  declare refreshMs: number;
  declare label: string | undefined;
  declare data: Load<Me | null>;
  /** The last change of the balance, shown for a few seconds. */
  declare delta: bigint | null;
  private deltaTimer: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private soon: ReturnType<typeof setTimeout> | null = null;
  private readonly onOrder = () => {
    if (this.soon) clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.load(), 700);
  };

  constructor() {
    super();
    this.delta = null;
    this.refreshMs = 15_000;
    this.data = { state: 'idle' };
  }

  static override styles = [
    tokens,
    primitives,
    css`
      :host {
        display: inline-block;
        container-type: normal;
      }
      .pill {
        display: inline-flex;
        align-items: baseline;
        gap: 7px;
        padding: 8px 12px;
        border: 1px solid var(--p-border);
        border-radius: calc(var(--p-radius) * 0.75);
        background: var(--p-surface);
        color: var(--p-text);
        text-decoration: none;
        white-space: nowrap;
      }
      a.pill:hover {
        border-color: var(--p-muted);
      }
      .k {
        font-size: 0.72em;
        letter-spacing: 0.06em;
        font-weight: 600;
        text-transform: uppercase;
        color: var(--p-muted);
      }
      .v {
        font-family: var(--p-font-mono);
        font-weight: 600;
      }
      .delta {
        font-family: var(--p-font-mono);
        font-size: 0.78em;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 999px;
        animation: pop 0.3s ease-out;
      }
      .delta.pos {
        background: color-mix(in srgb, var(--p-positive) 15%, transparent);
      }
      .delta.neg {
        background: color-mix(in srgb, var(--p-negative) 15%, transparent);
      }
      @keyframes pop {
        from {
          transform: scale(0.6);
          opacity: 0;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .delta {
          animation: none;
        }
      }
      .skeleton {
        display: inline-block;
        width: 120px;
        height: 36px;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.refreshMs > 0) this.timer = setInterval(() => typeof document !== 'undefined' && !document.hidden && void this.load(), this.refreshMs);
    void this.load();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.timer) clearInterval(this.timer);
    if (this.soon) clearTimeout(this.soon);
  }

  protected override onKitChanged(): void {
    super.onKitChanged();
    void this.load();
  }

  protected override get wantsOwnOrders(): boolean {
    return true;
  }

  /** The user's own order or cancel anywhere on the page (refreshed soon and once it settled). */
  protected override onOwnOrder(): void {
    void this.load();
  }

  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    if (isAccountEvent(e)) this.onOrder();
  }

  protected override onSessionReset(): void {
    if (this.soon) clearTimeout(this.soon);
    if (this.deltaTimer) clearTimeout(this.deltaTimer);
    this.delta = null;
    this.data = { state: 'idle' };
  }

  private seq = 0;

  async load(): Promise<void> {
    const seq = ++this.seq;
    if (this.data.state === 'idle') this.data = { state: 'loading' };
    try {
      const before = this.data.state === 'ready' && this.data.data ? BigInt(this.data.data.availableSats || '0') : null;
      const me = await this.api.me();
      if (seq !== this.seq) return;
      this.data = { state: 'ready', data: me };
      const now = BigInt(me.availableSats || '0');
      if (before !== null && now !== before) {
        this.delta = now - before;
        if (this.deltaTimer) clearTimeout(this.deltaTimer);
        this.deltaTimer = setTimeout(() => (this.delta = null), 4000);
      }
    } catch (error) {
      if (seq !== this.seq) return;
      this.data = error instanceof KitError && error.isAuth ? { state: 'ready', data: null } : { state: 'error', error, data: this.data.state === 'ready' ? (this.data.data ?? undefined) : undefined };
    }
  }

  override render() {
    if (this.data.state === 'idle' || this.data.state === 'loading') return html`<span class="skeleton" aria-hidden="true"></span><span class="sr-only" role="status">${this.t('common.loading')}</span>`;
    if (this.data.state === 'ready' && !this.data.data) {
      return this.signInHref ? html`<a class="btn primary sm" part="sign-in" href=${this.signInHref}>${this.t('balance.signIn')}</a>` : nothing;
    }
    const me = this.data.data ?? null;
    const value = me ? this.money(me.availableSats) : '—';
    const title = this.data.state === 'error' ? this.errorText(this.data.error) : '';
    const inner = html`<span class="k">${this.label ?? this.t('balance.label')}</span><span class="v" part="amount">${value}</span>${this.delta ? html`<span class="delta ${this.delta > 0n ? 'pos' : 'neg'}" part="delta" title=${this.t('balance.changed', { amount: this.money(this.delta, { signed: true }) })}>${this.money(this.delta, { signed: true })}</span>` : nothing}`;
    return this.href
      ? html`<a class="pill" part="pill" href=${this.href} title=${title}>${inner}</a>`
      : html`<span class="pill" part="pill" title=${title}>${inner}</span>`;
  }
}

define('predyx-balance', PredyxBalance);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-balance': PredyxBalance;
  }
}
