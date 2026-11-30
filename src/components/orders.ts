import { css, html, nothing } from 'lit';
import { KitError } from '../core/api.js';
import type { StringKey } from '../core/i18n.js';
import { isOpenOrder, type Market, type Order } from '../core/types.js';
import { isAccountEvent, marketOf, type SiteEvent } from '../core/site-events.js';
import { primitives, tokens } from '../styles/shared.js';
import { define, KitElement, type Load } from './base.js';

/**
 * `<predyx-orders market-id="…">`: the signed-in user's orders in one market, newest first, with
 * a cancel button (and a confirm step) on the open ones. Reloads after `predyx-order-placed` on
 * the page, e.g. from the trade panel next to it.
 *
 * Attributes: `market-id` (required), `heading`, `no-header`, `max` (rows, default 20).
 * Events: `predyx-order-cancelled` { orderId, marketId, refundSats }.
 */
export class PredyxOrders extends KitElement {
  static override properties = {
    marketId: { type: String, attribute: 'market-id' },
    heading: { type: String },
    noHeader: { type: Boolean, attribute: 'no-header' },
    max: { type: Number },
    data: { state: true },
    market: { state: true },
    confirming: { state: true },
    cancelling: { state: true },
    announcement: { state: true },
  };

  declare marketId: string | undefined;
  declare heading: string | undefined;
  declare noHeader: boolean;
  declare max: number;
  declare data: Load<Order[] | null>;
  declare market: Market | null;
  declare confirming: string | null;
  declare cancelling: string | null;
  declare announcement: { ok: boolean; text: string } | null;
  private seq = 0;
  private soon: ReturnType<typeof setTimeout> | null = null;
  private readonly onPlaced = () => {
    if (this.soon) clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.load(true), 700);
  };

  constructor() {
    super();
    this.noHeader = false;
    this.max = 20;
    this.data = { state: 'idle' };
    this.market = null;
    this.confirming = null;
    this.cancelling = null;
    this.announcement = null;
  }

  static override styles = [
    tokens,
    primitives,
    css`
      header {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        margin-bottom: var(--p-space);
      }
      .table-wrap {
        overflow-x: auto;
      }
      .when {
        font-size: 0.78em;
        color: var(--p-muted);
      }
      td {
        white-space: nowrap;
      }
      th,
      td {
        padding-left: calc(var(--p-space) * 0.5);
        padding-right: calc(var(--p-space) * 0.5);
      }
      .confirm {
        display: inline-flex;
        gap: 6px;
        align-items: center;
        flex-wrap: wrap;
        justify-content: flex-end;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.soon) clearTimeout(this.soon);
  }

  protected override onSessionReset(): void {
    if (this.soon) clearTimeout(this.soon);
    this.seq++;
    this.confirming = null;
    this.cancelling = null;
    this.announcement = null;
    this.data = { state: 'idle' };
  }

  protected override onKitChanged(): void {
    super.onKitChanged();
    void this.load();
  }

  protected override willUpdate(changed: Map<string, unknown>): void {
    super.willUpdate(changed);
    if (changed.has('marketId') && changed.get('marketId') !== undefined) void this.load();
  }

  protected override get wantsOwnOrders(): boolean {
    return true;
  }

  /** The user's own order or cancel anywhere on the page (refreshed soon and once it settled). */
  protected override onOwnOrder(): void {
    void this.load(true);
  }

  protected override get wantsTicks(): boolean {
    return true;
  }

  /** Without live account events, open orders are read again on the polling cadence (they can fill any time). */
  protected override onTick(): void {
    if (this.kit.events.enabled || this.data.state !== 'ready' || !this.data.data?.some((o) => isOpenOrder(o))) return;
    void this.load(true);
  }

  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    const id = this.marketId;
    if ((isAccountEvent(e) && (!e.data.marketId || e.data.marketId === id)) || (id && marketOf(e) === id)) this.onPlaced();
  }

  async load(quiet = false): Promise<void> {
    const id = this.marketId;
    if (!id) return;
    const seq = ++this.seq;
    if (!quiet || this.data.state !== 'ready') this.data = { state: 'loading' };
    try {
      const [r, m] = await Promise.all([this.api.orders(id), this.market?.marketId === id ? Promise.resolve(this.market) : this.api.market(id).catch(() => null)]);
      if (seq !== this.seq) return;
      this.market = m;
      const list = [...(r.orders ?? [])].sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
      this.data = { state: 'ready', data: list };
    } catch (error) {
      if (seq !== this.seq) return;
      this.data = error instanceof KitError && error.isAuth ? { state: 'ready', data: null } : { state: 'error', error };
    }
  }

  private async cancel(o: Order): Promise<void> {
    this.cancelling = o.orderId;
    this.announcement = null;
    try {
      const r = await this.api.cancel(o.orderId, o.marketId);
      this.announcement = { ok: true, text: r.refundSats && r.refundSats !== '0' ? this.t('portfolio.cancelledRefund', { amount: this.money(r.refundSats) }) : this.t('portfolio.cancelled') };
      this.emit('order-cancelled', { orderId: o.orderId, marketId: o.marketId, refundSats: r.refundSats ?? null });
      await this.load(true);
    } catch (error) {
      this.announcement = { ok: false, text: this.errorText(error) };
    } finally {
      this.cancelling = null;
      this.confirming = null;
    }
  }

  private outcomeTitle(outcomeId: string | null): string {
    const m = this.market;
    if (!m || !outcomeId) return '';
    const o = m.outcomes.find((x) => x.outcomeId === outcomeId);
    if (o) return o.title;
    const n = m.outcomes.find((x) => x.noOutcomeId === outcomeId);
    return n ? `${n.title} · ${this.t('common.no')}` : '';
  }

  private statusText(s: string): string {
    const key = `orders.status.${s.toLowerCase()}` as StringKey;
    const t = this.t(key);
    return t === key ? s : t;
  }

  override render() {
    const head = this.noHeader ? nothing : html`<header><h3>${this.heading ?? this.t('orders.title')}</h3><slot name="actions"></slot></header>`;
    return html`<section part="root">${head}${this.renderBody()}</section>`;
  }

  private renderBody() {
    if (this.data.state === 'idle' || this.data.state === 'loading') {
      return html`<div class="skeleton" style="height:84px" aria-hidden="true"></div><span class="sr-only" role="status">${this.t('common.loading')}</span>`;
    }
    if (this.data.state === 'error') return this.renderError(this.data.error, () => void this.load());
    const list = this.data.data;
    if (!list) return html`<div class="state" part="signed-out"><p>${this.t('orders.signIn')}</p></div>`;
    if (!list.length) return html`<div class="state" part="empty"><p>${this.t('orders.empty')}</p></div>`;
    const typeLabel = (o: Order) =>
      o.type === 'limit' ? this.t('trade.type.limit') : o.type === 'stop' ? (o.stopType === 'market' || o.price === null ? this.t('trade.type.stopMarket') : this.t('trade.type.stopLimit')) : this.t('trade.type.market');
    return html`
      <div role="status" aria-live="polite">${this.announcement ? html`<p class="notice ${this.announcement.ok ? 'ok' : 'error'}" style="margin-bottom:8px">${this.announcement.text}</p>` : nothing}</div>
      <div class="table-wrap"><table part="orders">
        <thead><tr><th>${this.t('portfolio.type')}</th><th class="r">${this.t('portfolio.shares')}</th><th class="r">${this.t('portfolio.price')}</th><th>${this.t('orders.status')}</th><th class="r"><span class="sr-only">${this.t('portfolio.cancel')}</span></th></tr></thead>
        <tbody>
          ${list.slice(0, Math.max(1, this.max)).map((o) => {
            const open = isOpenOrder(o);
            const busy = this.cancelling === o.orderId;
            const price = [o.stopPrice !== null && o.stopPrice !== undefined ? `stop ${this.price(o.stopPrice)}` : '', o.price !== null ? this.price(o.price) : ''].filter(Boolean).join(' → ') || this.price(o.averagePrice);
            const outcome = this.outcomeTitle(o.outcomeId);
            return html`<tr>
              <td><span class=${o.side === 'buy' ? 'pos' : 'neg'}>${this.t(o.side === 'buy' ? 'trade.buy' : 'trade.sell')}</span> ${outcome}<div class="when">${typeLabel(o)} · ${this.date(o.createdAt, true)}</div></td>
              <td class="r num">${o.filledShares ? `${this.shares(o.filledShares)} / ` : ''}${this.shares(o.shares)}</td>
              <td class="r num">${price}</td>
              <td><span class="badge ${open ? 'open' : ''}">${this.statusText(o.status)}</span></td>
              <td class="r">
                ${!open
                  ? nothing
                  : this.confirming === o.orderId
                    ? html`<span class="confirm" role="group" aria-label=${this.t('portfolio.cancelConfirm')}>
                        <span class="small">${this.t('portfolio.cancelConfirm')}</span>
                        <button class="btn sm danger" type="button" ?disabled=${busy} @click=${() => void this.cancel(o)}>${this.t('common.yes')}</button>
                        <button class="btn sm" type="button" ?disabled=${busy} @click=${() => (this.confirming = null)}>${this.t('common.no')}</button>
                      </span>`
                    : html`<button class="btn sm danger" type="button" @click=${() => (this.confirming = o.orderId)}>${this.t('common.cancel')}</button>`}
              </td>
            </tr>`;
          })}
        </tbody>
      </table></div>`;
  }
}

define('predyx-orders', PredyxOrders);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-orders': PredyxOrders;
  }
}
