import { css, html, nothing } from 'lit';
import { KitError, type PredyxApi } from '../core/api.js';
import type { StringKey } from '../core/i18n.js';
import { isResolved, isSettled, isVoided, winPayoutSats } from '../core/market-state.js';
import { isAccountEvent, marketOf, type SiteEvent } from '../core/site-events.js';
import { isOpenOrder, type Market, type Me, type Order, type Position, type Prices } from '../core/types.js';
import { Unit } from '../core/units.js';
import { primitives, tokens } from '../styles/shared.js';
import { define, KitElement, pool, type Load } from './base.js';

type Tab = 'positions' | 'orders';

interface Data {
  me: Me;
  positions: Position[];
  orders: Order[];
  markets: Map<string, Market>;
  prices: Map<string, Prices>;
  /** Not every market's orders could be read (see `maxOrderMarkets`). */
  ordersPartial: boolean;
}

/**
 * `<predyx-portfolio>`: balance, open positions with current value, and open limit / stop orders
 * with cancel.
 *
 * Attributes: `tab` (positions | orders), `market-href` (link template such as `/markets/{id}`),
 * `max-order-markets` (only for an older handler without the paged open-orders read: how many
 * markets are checked one by one, default 30). Open orders in every market come from one paged
 * read (`GET /me/orders?page=&limit=`), made at the same time as the balance and positions.
 * Settled positions show their result: won and paid, lost, or refunded (voided market).
 * Events: `predyx-market-select` { marketId, market }, `predyx-order-cancelled` { orderId,
 * refundSats }, `predyx-auth-required`.
 * Slots: `logo`, `actions`.
 */
export class PredyxPortfolio extends KitElement {
  static override properties = {
    tab: { type: String, reflect: true },
    filter: { type: String },
    search: { state: true },
    marketHref: { type: String, attribute: 'market-href' },
    maxOrderMarkets: { type: Number, attribute: 'max-order-markets' },
    data: { state: true },
    confirming: { state: true },
    cancelling: { state: true },
    announcement: { state: true },
  };

  declare tab: Tab;
  /** Positions shown: open (default), resolved (settled) or all. */
  declare filter: 'open' | 'resolved' | 'all';
  declare search: string;
  declare marketHref: string | undefined;
  declare maxOrderMarkets: number;
  declare data: Load<Data | null>;
  declare confirming: string | null;
  declare cancelling: string | null;
  declare announcement: { ok: boolean; text: string } | null;
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticks = 0;

  constructor() {
    super();
    this.tab = 'positions';
    this.filter = 'open';
    this.search = '';
    this.maxOrderMarkets = 30;
    this.data = { state: 'idle' };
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
        align-items: center;
        gap: var(--p-space);
        margin-bottom: calc(var(--p-space) * 2);
      }
      header h2 {
        flex: 1;
      }
      ::slotted([slot='logo']) {
        max-height: 32px;
        width: auto;
      }
      .stats {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: var(--p-space);
        margin-bottom: calc(var(--p-space) * 2);
      }
      @container (max-width: 520px) {
        .stats {
          grid-template-columns: 1fr;
        }
      }
      .stat {
        display: grid;
        gap: 2px;
      }
      .stat b {
        font-size: 1.2em;
        font-variant-numeric: tabular-nums;
      }
      [role='tablist'] {
        max-width: 360px;
        margin-bottom: calc(var(--p-space) * 1.5);
      }
      .count {
        margin-left: 6px;
        font-size: 0.85em;
        opacity: 0.8;
      }
      .link {
        all: unset;
        cursor: pointer;
        font-weight: 600;
        overflow-wrap: anywhere;
        color: inherit;
        text-decoration: none;
      }
      .link:hover {
        text-decoration: underline;
      }
      .link:focus-visible {
        outline: 2px solid var(--p-focus);
        outline-offset: 2px;
        border-radius: 2px;
      }
      .confirm {
        display: inline-flex;
        gap: 6px;
        align-items: center;
        flex-wrap: wrap;
        justify-content: flex-end;
      }
      .pos-bar {
        display: flex;
        flex-wrap: wrap;
        gap: var(--p-space);
        align-items: center;
        justify-content: space-between;
        margin-bottom: var(--p-space);
      }
      .pos-bar .tabs {
        min-width: 0;
      }
      .pos-bar .input {
        max-width: 240px;
        min-height: 34px;
      }
      .table-wrap {
        overflow-x: auto;
      }
      @container (max-width: 640px) {
        table,
        thead,
        tbody,
        tr,
        td {
          display: block;
        }
        thead {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
        }
        tr {
          border: 1px solid var(--p-border);
          border-radius: var(--p-radius-sm);
          padding: var(--p-space);
          margin-bottom: var(--p-space);
        }
        td {
          border: 0;
          display: flex;
          justify-content: space-between;
          gap: var(--p-space);
          padding: 3px 0;
          text-align: right;
        }
        td.r {
          text-align: right;
        }
        td::before {
          content: attr(data-label);
          color: var(--p-muted);
          font-size: 0.85em;
          text-align: left;
        }
        td.first {
          text-align: left;
        }
        td.first::before {
          display: none;
        }
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.timer) clearTimeout(this.timer);
  }

  protected override onSessionReset(): void {
    if (this.timer) clearTimeout(this.timer);
    this.seq++;
    this.ticks = 0;
    this.confirming = null;
    this.cancelling = null;
    this.announcement = null;
    this.data = { state: 'idle' };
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
    void this.load(true);
  }

  protected override get wantsTicks(): boolean {
    return true;
  }

  /**
   * Without live account events, resting orders can fill at any time: while some are open the
   * portfolio is read again every third polling tick.
   */
  protected override onTick(): void {
    if (this.kit.events.enabled || this.data.state !== 'ready' || !this.data.data?.orders.length) return;
    if (++this.ticks % 3 === 0) void this.load(true);
  }

  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    if (!isAccountEvent(e) && !marketOf(e)) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.load(true), 500);
  }

  /** Reloads balance, positions and orders. `quiet` keeps the current view while loading. */
  async load(quiet = false): Promise<void> {
    const seq = ++this.seq;
    if (!quiet || this.data.state !== 'ready') this.data = { state: 'loading' };
    const api = this.api;
    try {
      // Open orders in every market, paged, read at the same time as the rest (as Predyx's own
      // site does: one list across markets, not a call per market).
      const paged = readOpenOrders(api);
      paged.catch(() => undefined);
      const [me, pos, list] = await Promise.all([
        api.me(),
        api.positions({ status: 'all', limit: 100 }),
        api.markets({ status: 'all', limit: 200 }).catch(() => ({ markets: [] as Market[], nextCursor: null })),
      ]);
      const markets = new Map((list.markets ?? []).map((m) => [m.marketId, m]));
      const positions = (pos.positions ?? []).filter((p) => Number(p.shares) > 0);
      // Markets the list did not include (older pages) are read one by one.
      const missing = [...new Set(positions.map((p) => p.marketId))].filter((id) => !markets.has(id));
      for (const r of await pool(missing, 4, (id) => api.market(id))) if (r.status === 'fulfilled') markets.set(r.value.marketId, r.value);
      const priceIds = [...new Set(positions.map((p) => p.marketId))].filter((id) => { const m = markets.get(id); return !m || !isSettled(m); });
      const prices = new Map<string, Prices>();
      // one bulk request for every position's market (shared feed)
      for (const r of await Promise.allSettled(priceIds.map((id) => this.kit.feed.get(id)))) if (r.status === 'fulfilled') prices.set(r.value.marketId, r.value);
      let { orders, partial: ordersPartial } = await paged;
      if (!orders) {
        // Only a backend without the paged read (an older handler answers per market): the
        // markets are checked one by one, at most `max-order-markets` of them.
        orders = [];
        const orderIds = [...new Set([...positions.map((p) => p.marketId), ...[...markets.values()].filter((m) => m.status === 'open').map((m) => m.marketId)])];
        const checked = orderIds.slice(0, Math.max(1, this.maxOrderMarkets));
        for (const r of await pool(checked, 4, (id) => api.orders(id))) if (r.status === 'fulfilled') orders.push(...(r.value.orders ?? []).filter(isOpenOrder));
        ordersPartial = orderIds.length > checked.length;
      }
      orders.sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
      // markets of orders the market list did not include (names in the table)
      const unseen = [...new Set(orders.map((o) => o.marketId))].filter((id) => !markets.has(id));
      for (const r of await pool(unseen, 4, (id) => api.market(id))) if (r.status === 'fulfilled') markets.set(r.value.marketId, r.value);
      if (seq !== this.seq) return;
      this.data = { state: 'ready', data: { me, positions, orders, markets, prices, ordersPartial } };
    } catch (error) {
      if (seq !== this.seq) return;
      if (error instanceof KitError && error.isAuth) {
        this.data = { state: 'ready', data: null };
        this.emit('auth-required', {});
      } else this.data = { state: 'error', error };
    }
  }

  private async cancel(o: Order): Promise<void> {
    this.cancelling = o.orderId;
    this.announcement = null;
    try {
      const r = await this.api.cancel(o.orderId, o.marketId);
      this.announcement = {
        ok: true,
        text: r.refundSats && r.refundSats !== '0' ? this.t('portfolio.cancelledRefund', { amount: this.money(r.refundSats) }) : this.t('portfolio.cancelled'),
      };
      this.emit('order-cancelled', { orderId: o.orderId, marketId: o.marketId, refundSats: r.refundSats ?? null });
      await this.load(true);
    } catch (error) {
      this.announcement = { ok: false, text: this.errorText(error) };
    } finally {
      this.cancelling = null;
      this.confirming = null;
    }
  }

  private outcomeTitle(m: Market | undefined, outcomeId: string | null): string {
    if (!m || !outcomeId) return '—';
    const o = m.outcomes.find((x) => x.outcomeId === outcomeId);
    if (o) return m.type === 'multiple' && o.noOutcomeId ? `${o.title} · ${this.t('common.yes')}` : o.title;
    const n = m.outcomes.find((x) => x.noOutcomeId === outcomeId);
    return n ? `${n.title} · ${this.t('common.no')}` : '—';
  }

  private priceFor(d: Data, marketId: string, outcomeId: string | null): number | null {
    const m = d.markets.get(marketId);
    if (m && isResolved(m)) return m.winningOutcomeId === outcomeId ? 1 : 0;
    if (m && isVoided(m)) return null;
    const prices = d.prices.get(marketId);
    if (!prices || !outcomeId) return null;
    const row = prices.outcomes.find((o) => o.outcomeId === outcomeId);
    if (row) return row.price;
    const no = prices.outcomes.find((o) => o.noOutcomeId === outcomeId);
    return no ? (no.noPrice ?? (no.price !== null ? 1 - no.price : null)) : null;
  }

  private marketLink(m: Market | undefined, marketId: string) {
    const title = m?.title ?? marketId;
    const select = (e: Event) => {
      if (m && !this.emit('market-select', { marketId, market: m }, true)) e.preventDefault();
    };
    if (this.marketHref) return html`<a class="link" href=${this.marketHref.replace('{id}', encodeURIComponent(marketId))} @click=${select}>${title}</a>`;
    return html`<button type="button" class="link" @click=${select}>${title}</button>`;
  }

  /**
   * What a position is worth now: Predyx's own figure when the API gives it (on an LMSR market
   * that is what selling the shares pays, not shares x price), else shares x the current price.
   */
  private valueOf(d: Data, p: Position): bigint {
    if (p.valueSats != null) return BigInt(p.valueSats);
    return Unit.sharesValueSats(Number(p.shares), this.priceFor(d, p.marketId, p.outcomeId) ?? 0);
  }

  /** What the shares pay if they win, after the win fee and the 1 sat (Predyx's payout rule). */
  private winPayout(m: Market | undefined, shares: number): bigint {
    return winPayoutSats(m, shares);
  }

  /** Whether a settled position won: the bridge's `winner`, else from the market's winner. */
  private won(m: Market | undefined, p: Position): boolean {
    if (typeof p.winner === 'boolean') return p.winner;
    if (!m) return false;
    const no = m.outcomes.find((o) => o.noOutcomeId === p.outcomeId);
    return no ? no.outcomeId !== m.winningOutcomeId : p.outcomeId === m.winningOutcomeId;
  }

  /** A settled position's result: won (and paid), lost, or refunded (voided market). */
  private result(m: Market | undefined, p: Position) {
    if (m && isVoided(m)) {
      const back = p.costBasisSats != null ? BigInt(p.costBasisSats) : BigInt(p.boughtSats || '0') - BigInt(p.soldSats || '0');
      return html`<span class="muted" part="result">${this.t('portfolio.status.refunded')}${back > 0n ? html` · ${this.money(back)}` : nothing}</span>`;
    }
    const won = this.won(m, p);
    return won
      ? html`<span class="pos" part="result">${this.t('portfolio.status.won')} · ${this.t('portfolio.paid', { amount: this.money(this.winPayout(m, Number(p.shares))) })}</span>`
      : html`<span class="muted" part="result">${this.t('portfolio.status.lost')}</span>`;
  }

  override render() {
    return html`<section part="root" aria-labelledby="h" aria-busy=${this.data.state === 'loading' ? 'true' : 'false'}>
      <header>
        <slot name="logo"></slot>
        <h2 id="h">${this.t('portfolio.title')}</h2>
        <slot name="actions"></slot>
        <button class="btn sm" type="button" @click=${() => void this.load(true)} ?disabled=${this.data.state === 'loading'}>${this.t('portfolio.refresh')}</button>
      </header>
      ${this.renderBody()}
    </section>`;
  }

  private renderBody() {
    if (this.data.state === 'idle' || this.data.state === 'loading') {
      return html`<div class="stats" aria-hidden="true">${[0, 1, 2].map(() => html`<div class="skeleton" style="height:64px"></div>`)}</div>
        <div class="skeleton" style="height:180px" aria-hidden="true"></div>
        <span class="sr-only" role="status">${this.t('common.loading')}</span>`;
    }
    if (this.data.state === 'error') return this.renderError(this.data.error, () => void this.load());
    const d = this.data.data;
    if (!d) return html`<div class="state" part="signed-out"><p>${this.t('portfolio.signIn')}</p></div>`;
    let value = 0n;
    let cost = 0n;
    const settled = (p: Position) => !!p.marketResolved || isSettledIn(d.markets.get(p.marketId));
    const open = d.positions.filter((p) => !settled(p));
    for (const p of open) {
      value += this.valueOf(d, p);
      if (p.costBasisSats) cost += BigInt(p.costBasisSats);
    }
    const pnl = value - cost;
    const tabs: Tab[] = ['positions', 'orders'];
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      const i = tabs.indexOf(this.tab);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      this.tab = tabs[next]!;
      void this.updateComplete.then(() => (this.renderRoot as ShadowRoot).querySelector<HTMLElement>(`#tab-${this.tab}`)?.focus());
    };
    return html`
      ${d.me.status === 'FROZEN' ? html`<p class="notice error" style="margin-bottom:12px">${this.t('portfolio.frozen')}</p>` : nothing}
      <div class="stats" part="balance">
        <div class="card stat"><span class="label">${this.t('portfolio.available')}</span><b>${this.money(d.me.availableSats)}</b></div>
        <div class="card stat"><span class="label">${this.t('portfolio.locked')}</span><b>${this.money(d.me.lockedSats)}</b></div>
        <div class="card stat"><span class="label">${this.t('portfolio.positionsValue')}</span><b>${this.money(value)}</b></div>
        <div class="card stat"><span class="label">${this.t('portfolio.openPnl')}</span><b class=${pnl > 0n ? 'pos' : pnl < 0n ? 'neg' : ''}>${this.money(pnl, { signed: true })}</b></div>
      </div>
      <div class="tabs" role="tablist" aria-label=${this.t('portfolio.title')} @keydown=${onKey}>
        ${tabs.map(
          (tb) => html`<button
            type="button"
            role="tab"
            id="tab-${tb}"
            aria-selected=${this.tab === tb ? 'true' : 'false'}
            aria-controls="panel-${tb}"
            tabindex=${this.tab === tb ? '0' : '-1'}
            @click=${() => (this.tab = tb)}
          >
            ${this.t(`portfolio.${tb}` as StringKey)}<span class="count">${tb === 'positions' ? open.length : d.orders.length}</span>
          </button>`,
        )}
      </div>
      <div role="status" aria-live="polite">${this.announcement ? html`<p class="notice ${this.announcement.ok ? 'ok' : 'error'}" style="margin-bottom:12px">${this.announcement.text}</p>` : nothing}</div>
      <div role="tabpanel" id="panel-${this.tab}" aria-labelledby="tab-${this.tab}" tabindex="0">${this.tab === 'positions' ? this.renderPositions(d) : this.renderOrders(d)}</div>
    `;
  }

  private renderPositions(d: Data) {
    const settled = (p: Position) => !!p.marketResolved || isSettledIn(d.markets.get(p.marketId));
    const q = this.search.trim().toLocaleLowerCase(this.loc);
    const list = d.positions.filter(
      (p) => (this.filter === 'all' || (this.filter === 'resolved') === settled(p)) && (!q || (d.markets.get(p.marketId)?.title ?? '').toLocaleLowerCase(this.loc).includes(q)),
    );
    const bar = html`<div class="pos-bar" part="filters">
      <div class="tabs sm" role="group" aria-label=${this.t('portfolio.positions')}>
        ${(['open', 'resolved', 'all'] as const).map((x) => html`<button type="button" aria-pressed=${this.filter === x ? 'true' : 'false'} @click=${() => (this.filter = x)}>${this.t(`portfolio.filter.${x}` as StringKey)}</button>`)}
      </div>
      <input class="input" type="search" aria-label=${this.t('portfolio.search')} placeholder=${this.t('portfolio.search')} .value=${this.search} @input=${(e: Event) => (this.search = (e.target as HTMLInputElement).value)} />
    </div>`;
    if (!list.length) return html`${bar}<div class="state" part="empty"><p>${this.t('portfolio.noPositions')}</p></div>`;
    return html`${bar}<div class="table-wrap"><table part="positions">
      <thead>
        <tr>
          <th>${this.t('portfolio.market')}</th><th>${this.t('portfolio.outcome')}</th><th class="r">${this.t('portfolio.shares')}</th>
          <th class="r">${this.t('portfolio.avgPrice')}</th><th class="r">${this.t('portfolio.price')}</th><th class="r">${this.t('portfolio.value')}</th><th class="r">${this.t('portfolio.toWin')}</th><th class="r">${this.t('portfolio.pnl')}</th>
        </tr>
      </thead>
      <tbody>
        ${list.map((p) => {
          const m = d.markets.get(p.marketId);
          const shares = Number(p.shares);
          const price = this.priceFor(d, p.marketId, p.outcomeId);
          const over = settled(p);
          // resolved: what the shares were paid (1 sat each minus the win fee and the 1 sat payout fee)
          const paidOut = over && m && isResolved(m) ? (this.won(m, p) ? this.winPayout(m, shares) : 0n) : null;
          const value = paidOut ?? this.valueOf(d, p);
          const cost = p.costBasisSats ? BigInt(p.costBasisSats) : null;
          // Average price: from the cost basis when given (1 share pays 1 sat), else the field.
          const avg = cost !== null && shares > 0 ? Number(cost) / shares : typeof p.averagePrice === 'number' && p.averagePrice <= 1 ? p.averagePrice : null;
          const pnl = m && isVoided(m) ? null : paidOut !== null && cost !== null ? paidOut - cost : p.pnlSats != null ? BigInt(p.pnlSats) : cost !== null && price !== null ? value - cost : null;
          return html`<tr>
            <td class="first">${this.marketLink(m, p.marketId)} ${m && isVoided(m) ? html`<span class="badge voided">${this.t('portfolio.voided')}</span>` : over ? html`<span class="badge resolved">${this.t('portfolio.resolved')}</span>` : nothing}</td>
            <td data-label=${this.t('portfolio.outcome')}>${this.outcomeTitle(m, p.outcomeId)}</td>
            <td class="r num" data-label=${this.t('portfolio.shares')}>${this.shares(shares)}</td>
            <td class="r num" data-label=${this.t('portfolio.avgPrice')}>${this.price(avg)}</td>
            <td class="r num" data-label=${this.t('portfolio.price')}>${this.price(price)}</td>
            <td class="r num" data-label=${this.t('portfolio.value')}>${price === null ? '—' : this.money(value)}</td>
            <td class="r num" data-label=${this.t('portfolio.toWin')}>${over ? this.result(m, p) : this.money(this.winPayout(m, shares))}</td>
            <td class="r num ${pnl === null ? '' : pnl >= 0n ? 'pos' : 'neg'}" data-label=${this.t('portfolio.pnl')}>${pnl === null ? '—' : html`${this.money(pnl, { signed: true })}${cost && cost > 0n ? html`<span class="small"> (${pnl >= 0n ? '+' : '−'}${Math.abs((Number(pnl) / Number(cost)) * 100).toLocaleString(this.loc, { maximumFractionDigits: 1 })}%)</span>` : nothing}`}</td>
          </tr>`;
        })}
      </tbody>
    </table></div>`;
  }

  private renderOrders(d: Data) {
    const partial = d.ordersPartial ? html`<p class="hint" style="margin-top:8px">${this.t('portfolio.ordersPartial')}</p>` : nothing;
    if (!d.orders.length) return html`<div class="state" part="empty"><p>${this.t('portfolio.noOrders')}</p></div>${partial}`;
    const typeLabel = (o: Order) =>
      o.type === 'limit' ? this.t('trade.type.limit') : o.type === 'stop' ? (o.stopType === 'market' || (o.price === null && o.stopPrice !== null) ? this.t('trade.type.stopMarket') : this.t('trade.type.stopLimit')) : this.t('trade.type.market');
    return html`<div class="table-wrap"><table part="orders">
        <thead>
          <tr>
            <th>${this.t('portfolio.market')}</th><th>${this.t('portfolio.outcome')}</th><th>${this.t('portfolio.side')}</th><th>${this.t('portfolio.type')}</th>
            <th class="r">${this.t('portfolio.shares')}</th><th class="r">${this.t('portfolio.price')}</th><th>${this.t('portfolio.created')}</th><th class="r"><span class="sr-only">${this.t('portfolio.cancel')}</span></th>
          </tr>
        </thead>
        <tbody>
          ${d.orders.map((o) => {
            const m = d.markets.get(o.marketId);
            const busy = this.cancelling === o.orderId;
            const priceText = [o.stopPrice !== null && o.stopPrice !== undefined ? `${this.t('trade.stopPrice').replace(/\s*\(%\)/, '')} ${this.price(o.stopPrice)}` : '', o.price !== null ? this.price(o.price) : ''].filter(Boolean).join(' → ');
            return html`<tr>
              <td class="first">${this.marketLink(m, o.marketId)}</td>
              <td data-label=${this.t('portfolio.outcome')}>${this.outcomeTitle(m, o.outcomeId)}</td>
              <td data-label=${this.t('portfolio.side')} class=${o.side === 'buy' ? 'pos' : 'neg'}>${this.t(o.side === 'buy' ? 'trade.buy' : 'trade.sell')}</td>
              <td data-label=${this.t('portfolio.type')}>${typeLabel(o)}</td>
              <td class="r num" data-label=${this.t('portfolio.shares')}>${o.filledShares ? `${this.shares(o.filledShares)} / ` : ''}${this.shares(o.shares)}</td>
              <td class="r num" data-label=${this.t('portfolio.price')}>${priceText || '—'}</td>
              <td data-label=${this.t('portfolio.created')}>${this.date(o.createdAt, true)}</td>
              <td class="r">
                ${this.confirming === o.orderId
                  ? html`<span class="confirm" role="group" aria-label=${this.t('portfolio.cancelConfirm')}>
                      <span class="small">${this.t('portfolio.cancelConfirm')}</span>
                      <button class="btn sm danger" type="button" ?disabled=${busy} @click=${() => void this.cancel(o)}>${this.t('common.yes')}</button>
                      <button class="btn sm" type="button" ?disabled=${busy} @click=${() => (this.confirming = null)}>${this.t('common.no')}</button>
                    </span>`
                  : html`<button class="btn sm" type="button" aria-label="${this.t('portfolio.cancel')}: ${m?.title ?? ''} ${this.outcomeTitle(m, o.outcomeId)}" @click=${() => {
                      this.confirming = o.orderId;
                      void this.updateComplete.then(() => (this.renderRoot as ShadowRoot).querySelector<HTMLElement>('.confirm .danger')?.focus());
                    }}>${this.t('portfolio.cancel')}</button>`}
              </td>
            </tr>`;
          })}
        </tbody>
      </table></div>
      ${partial}`;
  }
}

const isSettledIn = (m: Market | undefined): boolean => !!m && isSettled(m);

/** Whether a backend answers the paged open-orders read (remembered per request layer). */
const pagedSupport = new WeakMap<PredyxApi, boolean>();

/**
 * The user's open orders in every market, a page of 50 at a time (up to 20 pages). `orders` is
 * null only when the backend has no paged read (answers without `page`, or 400 / 404): then the
 * caller checks markets one by one. Any other failure (busy, network) is not retried market by
 * market: the list comes back partial.
 */
async function readOpenOrders(api: PredyxApi): Promise<{ orders: Order[] | null; partial: boolean }> {
  if (pagedSupport.get(api) === false) return { orders: null, partial: false };
  const orders: Order[] = [];
  try {
    for (let page = 1; page <= 20; page++) {
      const r = await api.openOrders({ page, limit: 50 });
      if (r.page === undefined && page === 1) {
        pagedSupport.set(api, false);
        return { orders: null, partial: false };
      }
      pagedSupport.set(api, true);
      orders.push(...(r.orders ?? []).filter(isOpenOrder));
      if (!r.hasMore) return { orders, partial: false };
    }
    return { orders, partial: true };
  } catch (error) {
    if (error instanceof KitError && error.isAuth) throw error;
    if (error instanceof KitError && (error.status === 400 || error.status === 404) && !pagedSupport.get(api)) {
      pagedSupport.set(api, false);
      return { orders: null, partial: false };
    }
    return { orders, partial: true };
  }
}

define('predyx-portfolio', PredyxPortfolio);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-portfolio': PredyxPortfolio;
  }
}
