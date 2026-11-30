import { css, html, nothing } from 'lit';
import { KitError } from '../core/api.js';
import type { StringKey } from '../core/i18n.js';
import type { Market, Transaction } from '../core/types.js';
import { isAccountEvent, marketOf, type SiteEvent } from '../core/site-events.js';
import { primitives, tokens } from '../styles/shared.js';
import { define, KitElement, pool, type Load } from './base.js';

type Kind = 'all' | 'trades' | 'orders' | 'payouts' | 'balance';
const KINDS: Kind[] = ['all', 'trades', 'orders', 'payouts', 'balance'];
/** Groups transaction types for the filter. */
const TRADES = new Set(['BUY_SHARE', 'SELL_SHARE', 'PAIR_REDEEM', 'NEGRISK_SPLIT', 'NEGRISK_MERGE', 'LIMIT_FILL_SETTLE', 'LIMIT_FILL_FEE']);
const ORDERS = new Set(['LIMIT_LOCK', 'LIMIT_UNLOCK', 'STOP_ESCROW_LOCK', 'STOP_ESCROW_UNLOCK']);
const PAYOUTS = new Set(['RESOLUTION_PAYOUT', 'REFUND', 'REVERSAL', 'REWARD']);
/** Groups transaction types for the filter: the API's ledger types, and the older lower-case names. */
const kindOf = (type: string): Kind =>
  TRADES.has(type) || type.startsWith('trade')
    ? 'trades'
    : ORDERS.has(type) || type.startsWith('order')
      ? 'orders'
      : PAYOUTS.has(type) || /payout|refund|win/.test(type)
        ? 'payouts'
        : 'balance';

/**
 * `<predyx-transactions>`: the signed-in user's money movements (balance from the site, trades,
 * order locks and releases, payouts), newest first.
 *
 * Needs `GET <baseUrl>/me/transactions` on the partner's backend, answered with
 * `client.users.transactions(userId, { limit })`; the SDK handler does not have that route yet.
 * Without it the component says transactions are not available.
 *
 * Attributes: `limit` (default 25), `market-href` (link template such as `/markets/{id}`),
 * `heading`, `no-header`.
 */
export class PredyxTransactions extends KitElement {
  static override properties = {
    limit: { type: Number },
    marketHref: { type: String, attribute: 'market-href' },
    heading: { type: String },
    noHeader: { type: Boolean, attribute: 'no-header' },
    kind: { state: true },
    data: { state: true },
  };

  declare limit: number;
  declare marketHref: string | undefined;
  declare heading: string | undefined;
  declare noHeader: boolean;
  declare kind: Kind;
  declare data: Load<{ list: Transaction[]; markets: Map<string, Market> } | 'signed-out' | 'unavailable'>;

  constructor() {
    super();
    this.limit = 25;
    this.noHeader = false;
    this.kind = 'all';
    this.data = { state: 'idle' };
  }

  static override styles = [
    tokens,
    primitives,
    css`
      h2 {
        font-size: 1.2em;
        margin-bottom: calc(var(--p-space) * 1.5);
      }
      .table-wrap {
        overflow-x: auto;
      }
      a {
        color: inherit;
      }
      .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: var(--p-space);
      }
      .chip {
        min-height: 30px;
        padding: 0 12px;
        border-radius: 999px;
        border: 1px solid var(--p-border);
        background: var(--p-surface);
        cursor: pointer;
        font-size: 0.85em;
        font-weight: 600;
        color: var(--p-muted);
      }
      .chip[aria-pressed='true'] {
        background: var(--p-primary);
        border-color: var(--p-primary);
        color: var(--p-on-primary);
      }
      td.when {
        font-family: var(--p-font-mono);
        color: var(--p-muted);
        white-space: nowrap;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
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

  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    if (isAccountEvent(e)) {
      if (this.soon) clearTimeout(this.soon);
      this.soon = setTimeout(() => void this.load(true), 500);
    }
  }

  private soon: ReturnType<typeof setTimeout> | null = null;

  protected override onSessionReset(): void {
    if (this.soon) clearTimeout(this.soon);
    this.seq++;
    this.data = { state: 'idle' };
  }

  private seq = 0;

  async load(quiet = false): Promise<void> {
    const seq = ++this.seq;
    if (!quiet || this.data.state !== 'ready') this.data = { state: 'loading' };
    try {
      const page = await this.api.transactions({ limit: this.limit });
      const list = page.transactions ?? [];
      const markets = new Map<string, Market>();
      const ids = [...new Set(list.map((t) => t.marketId).filter((x): x is string => !!x))];
      for (const r of await pool(ids, 4, (id) => this.api.market(id))) if (r.status === 'fulfilled') markets.set(r.value.marketId, r.value);
      if (seq !== this.seq) return;
      this.data = { state: 'ready', data: { list, markets } };
    } catch (error) {
      if (seq !== this.seq) return;
      if (error instanceof KitError && error.isAuth) this.data = { state: 'ready', data: 'signed-out' };
      else if (error instanceof KitError && error.status === 404) this.data = { state: 'ready', data: 'unavailable' };
      else this.data = { state: 'error', error };
    }
  }

  private typeLabel(type: string): string {
    const key = `tx.type.${type}` as StringKey;
    const t = this.t(key);
    if (t !== key) return t;
    // a type without a label: readable rather than a code ("SOME_TYPE" -> "Some type")
    const words = type.replace(/[._]+/g, ' ').trim().toLowerCase();
    return words ? words[0]!.toUpperCase() + words.slice(1) : type;
  }

  override render() {
    const head = this.noHeader ? nothing : html`<h2>${this.heading ?? this.t('tx.title')}</h2>`;
    return html`<section part="root">${head}${this.renderBody()}</section>`;
  }

  private renderBody() {
    if (this.data.state === 'idle' || this.data.state === 'loading') {
      return html`<div class="skeleton" style="height:120px" aria-hidden="true"></div><span class="sr-only" role="status">${this.t('common.loading')}</span>`;
    }
    if (this.data.state === 'error') return this.renderError(this.data.error, () => void this.load());
    const d = this.data.data;
    if (d === 'signed-out') return html`<div class="state" part="signed-out"><p>${this.t('tx.signIn')}</p></div>`;
    if (d === 'unavailable') return html`<div class="state" part="unavailable"><p>${this.t('tx.unavailable')}</p></div>`;
    if (!d.list.length) return html`<div class="state" part="empty"><p>${this.t('tx.empty')}</p></div>`;
    const shown = d.list.filter((t) => this.kind === 'all' || kindOf(t.type) === this.kind);
    const bar = html`<div class="chips" role="group" aria-label=${this.t('tx.filter')} part="filters">
      ${KINDS.map((k) => html`<button type="button" class="chip" aria-pressed=${this.kind === k ? 'true' : 'false'} @click=${() => (this.kind = k)}>${this.t(`tx.filter.${k}` as StringKey)}</button>`)}
    </div>`;
    if (!shown.length) return html`${bar}<div class="state" part="empty"><p>${this.t('tx.empty')}</p></div>`;
    return html`${bar}<div class="card" style="padding:0"><div class="table-wrap"><table part="transactions">
      <thead><tr><th>${this.t('tx.when')}</th><th>${this.t('tx.type')}</th><th>${this.t('tx.market')}</th><th class="r">${this.t('tx.amount')}</th></tr></thead>
      <tbody>
        ${shown.map((t) => {
          const m = t.marketId ? d.markets.get(t.marketId) : undefined;
          // a trade shows the stake the user paid (cost plus fee) when the bridge sends it
          const raw = String(t.amountSats ?? '0');
          const stake = t.stakeSats && /^\d+$/.test(String(t.stakeSats)) && raw.startsWith('-') ? `-${t.stakeSats}` : null;
          const amount = stake ?? raw;
          const neg = amount.startsWith('-');
          // An order lock or release moves money between available and locked (balance change 0):
          // the amount moved is shown, unsigned and neutral (the type says which way).
          const locked = t.lockedSats && /^\d+$/.test(String(t.lockedSats)) && !/[1-9]/.test(raw) ? String(t.lockedSats) : null;
          const title = m?.title ?? t.marketId ?? '';
          const link = m && this.marketHref ? html`<a href=${this.marketHref.replace('{id}', encodeURIComponent(m.marketId))}>${title}</a>` : title || html`<span class="muted">—</span>`;
          const cell = locked
            ? html`<td class="r num" part="locked">${this.money(locked)}</td>`
            : html`<td class="r num ${neg ? 'neg' : /[1-9]/.test(amount) ? 'pos' : ''}">${/^-?\d+$/.test(amount) ? this.money(amount, { signed: true }) : amount}</td>`;
          return html`<tr>
            <td class="when">${this.date(t.createdAt, true)}</td>
            <td>${this.typeLabel(t.type)}</td>
            <td>${link}</td>
            ${cell}
          </tr>`;
        })}
      </tbody>
    </table></div></div>`;
  }
}

define('predyx-transactions', PredyxTransactions);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-transactions': PredyxTransactions;
  }
}
