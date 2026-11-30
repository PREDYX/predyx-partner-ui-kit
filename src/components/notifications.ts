import { css, html, nothing } from 'lit';
import { isAccountEvent, marketOf, type SiteEvent } from '../core/site-events.js';
import type { Market } from '../core/types.js';
import { primitives, tokens } from '../styles/shared.js';
import { define, KitElement } from './base.js';

interface Toast {
  id: number;
  tone: 'ok' | 'info' | 'warn';
  title: string;
  text: string;
  href: string | null;
}

/**
 * `<predyx-notifications>`: toasts for what happens to the signed-in user, live: fills, payouts,
 * balance moves (from `configure({ events })`), resolution, voiding and pausing of markets the user
 * holds, and the user's own orders placed or cancelled in kit components on the page.
 * Put it once on the page; it renders a fixed corner stack.
 *
 * Attributes: `max` (toasts at once, default 3), `duration` (ms, default 6000; 0 = until
 * dismissed), `market-href` (link template such as `/markets/{id}`), `position` (bottom-right |
 * bottom-left | top-right | top-left).
 */
export class PredyxNotifications extends KitElement {
  static override properties = {
    max: { type: Number },
    duration: { type: Number },
    marketHref: { type: String, attribute: 'market-href' },
    position: { type: String, reflect: true },
    toasts: { state: true },
  };

  declare max: number;
  declare duration: number;
  declare marketHref: string | undefined;
  declare position: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
  declare toasts: Toast[];
  private next = 1;
  private readonly titles = new Map<string, Promise<Market | null>>();
  private held: Set<string> | null = null;
  private readonly onPlaced = (e: Event) => {
    const d = (e as CustomEvent<{ marketId: string; kind?: string }>).detail;
    // A market order's fill arrives as its own live event ("Bought …"); only resting orders get this one.
    if (d?.kind !== 'market' || !this.kit.events.enabled) void this.add('ok', this.t('notify.orderPlaced'), d?.marketId ?? null);
    this.held = null;
  };
  private readonly onCancelled = () => void this.add('info', this.t('notify.orderCancelled'), null);

  constructor() {
    super();
    this.max = 3;
    this.duration = 6000;
    this.position = 'bottom-right';
    this.toasts = [];
  }

  static override styles = [
    tokens,
    primitives,
    css`
      :host {
        position: fixed;
        z-index: 1000;
        bottom: 16px;
        right: 16px;
        width: min(360px, calc(100vw - 32px));
        container-type: normal;
        pointer-events: none;
      }
      :host([position='bottom-left']) {
        right: auto;
        left: 16px;
      }
      :host([position='top-right']) {
        bottom: auto;
        top: 16px;
      }
      :host([position='top-left']) {
        bottom: auto;
        top: 16px;
        right: auto;
        left: 16px;
      }
      /* Phones: the bottom belongs to the market page's trade bar; toasts go on top, full width. */
      @media (max-width: 640px) {
        :host,
        :host([position]) {
          bottom: auto;
          top: 12px;
          left: 12px;
          right: 12px;
          width: auto;
        }
      }
      ol {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: var(--p-space);
      }
      li {
        pointer-events: auto;
        display: flex;
        gap: var(--p-space);
        align-items: start;
        padding: calc(var(--p-space) * 1.5);
        border-radius: var(--p-radius);
        border: 1px solid var(--p-border);
        border-left: 3px solid var(--p-muted);
        background: var(--p-surface);
        box-shadow: 0 8px 24px rgb(0 0 0 / 0.25);
        animation: in 0.2s ease-out;
      }
      li.ok {
        border-left-color: var(--p-positive);
      }
      li.warn {
        border-left-color: var(--p-warning);
      }
      li div {
        flex: 1;
        min-width: 0;
      }
      li b {
        display: block;
      }
      li a {
        color: inherit;
      }
      .x {
        all: unset;
        cursor: pointer;
        color: var(--p-muted);
        padding: 0 4px;
      }
      .x:focus-visible {
        outline: 2px solid var(--p-focus);
      }
      @keyframes in {
        from {
          transform: translateY(8px);
          opacity: 0;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        li {
          animation: none;
        }
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener('predyx-order-placed', this.onPlaced);
    document.addEventListener('predyx-order-cancelled', this.onCancelled);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener('predyx-order-placed', this.onPlaced);
    document.removeEventListener('predyx-order-cancelled', this.onCancelled);
  }

  /** Another user signed in: the previous user's toasts and holdings go. */
  protected override onSessionReset(): void {
    this.toasts = [];
    this.held = null;
  }

  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    void this.handle(e);
  }

  private async handle(e: SiteEvent): Promise<void> {
    const d = e.data as Record<string, unknown>;
    const marketId = typeof d.marketId === 'string' ? d.marketId : null;
    const amount = (v: unknown) => this.money(String(v ?? '0'));
    if (isAccountEvent(e)) {
      this.held = null;
      if (e.type === 'trade.filled') {
        const sell = d.side === 'sell';
        // a buy: the stake the user paid (cost plus fee) when the bridge sends it; a sell: proceeds
        const paid = sell ? d.proceedsSats : (d.stakeSats ?? d.amountSats);
        const money = paid !== undefined && paid !== null && /^\d+$/.test(String(paid)) ? this.money(String(paid), { round: sell ? 'down' : 'up' }) : null;
        const n = Number(d.shares ?? d.filledShares);
        if (Number.isFinite(n) && n > 0) {
          const shares = this.shares(n);
          return this.add('ok', money ? this.t(sell ? 'notify.soldFor' : 'notify.boughtFor', { shares, amount: money }) : this.t(sell ? 'notify.sold' : 'notify.bought', { shares }), marketId);
        }
        return this.add('ok', this.t(sell ? 'notify.soldAmount' : 'notify.boughtAmount', { amount: money ?? '—' }), marketId);
      }
      if (e.type === 'trade.refunded') {
        const r = d.refundSats ?? d.amountSats;
        return this.add('info', this.t('notify.refunded', { amount: r !== undefined && r !== null && /^\d+$/.test(String(r)) ? this.money(String(r)) : '—' }), marketId);
      }
      if (e.type === 'payout.credited') return this.add('ok', this.t('notify.payout', { amount: amount(d.amountSats) }), marketId);
      if (e.type === 'balance.allocated') return this.add('info', this.t('notify.allocated', { amount: amount(d.amountSats) }), null);
      if (e.type === 'balance.deallocated') return this.add('info', this.t('notify.deallocated', { amount: amount(d.amountSats) }), null);
      return;
    }
    const id = marketOf(e);
    if (!id || !(await this.holds(id))) return;
    if (e.type === 'market.resolved') {
      const m = await this.marketOf(id);
      const won = m?.outcomes.find((o) => o.outcomeId === d.winningOutcomeId)?.title ?? '';
      return this.add('warn', this.t('notify.resolved', { outcome: won }), id);
    }
    if (e.type === 'market.voided') return this.add('warn', this.t('notify.voided'), id);
    if (e.type === 'market.updated' && (d.change === 'paused' || d.change === 'resumed')) return this.add('warn', this.t(d.change === 'paused' ? 'notify.paused' : 'notify.resumed'), id);
  }

  /** Market events only concern the user when they hold a position there. */
  private async holds(marketId: string): Promise<boolean> {
    if (!this.held) {
      try {
        const r = await this.api.positions({ status: 'open', limit: 100 });
        this.held = new Set((r.positions ?? []).filter((p) => Number(p.shares) > 0).map((p) => p.marketId));
      } catch {
        this.held = new Set();
      }
    }
    return this.held.has(marketId);
  }

  private marketOf(id: string): Promise<Market | null> {
    let p = this.titles.get(id);
    if (!p) {
      p = this.api.market(id).catch(() => null);
      this.titles.set(id, p);
    }
    return p;
  }

  /** Shows a toast; the market's title is the second line when there is one. */
  async add(tone: Toast['tone'], title: string, marketId: string | null): Promise<void> {
    const m = marketId ? await this.marketOf(marketId) : null;
    const toast: Toast = { id: this.next++, tone, title, text: m?.title ?? '', href: m && this.marketHref ? this.marketHref.replace('{id}', encodeURIComponent(m.marketId)) : null };
    this.toasts = [toast, ...this.toasts].slice(0, Math.max(1, this.max));
    if (this.duration > 0) setTimeout(() => this.dismiss(toast.id), this.duration);
  }

  dismiss(id: number): void {
    this.toasts = this.toasts.filter((t) => t.id !== id);
  }

  override render() {
    return html`<ol role="status" aria-live="polite" aria-label=${this.t('notify.title')} part="list">
      ${this.toasts.map(
        (t) => html`<li class=${t.tone} part="toast">
          <div><b>${t.title}</b>${t.text ? (t.href ? html`<a href=${t.href}>${t.text}</a>` : html`<span class="muted small">${t.text}</span>`) : nothing}</div>
          <button type="button" class="x" aria-label=${this.t('notify.dismiss')} @click=${() => this.dismiss(t.id)}>×</button>
        </li>`,
      )}
    </ol>`;
  }
}

define('predyx-notifications', PredyxNotifications);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-notifications': PredyxNotifications;
  }
}
