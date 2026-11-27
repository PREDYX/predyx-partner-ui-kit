import { css, html, nothing } from 'lit';
import { KitError } from '../core/api.js';
import type { StringKey } from '../core/i18n.js';
import type { Market, Transaction } from '../core/types.js';
import { primitives, tokens } from '../styles/shared.js';
import { define, KitElement, pool, type Load } from './base.js';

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
    data: { state: true },
  };

  declare limit: number;
  declare marketHref: string | undefined;
  declare heading: string | undefined;
  declare noHeader: boolean;
  declare data: Load<{ list: Transaction[]; markets: Map<string, Market> } | 'signed-out' | 'unavailable'>;

  constructor() {
    super();
    this.limit = 25;
    this.noHeader = false;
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

  async load(): Promise<void> {
    this.data = { state: 'loading' };
    try {
      const page = await this.api.transactions({ limit: this.limit });
      const list = page.transactions ?? [];
      const markets = new Map<string, Market>();
      const ids = [...new Set(list.map((t) => t.marketId).filter((x): x is string => !!x))];
      for (const r of await pool(ids, 4, (id) => this.api.market(id))) if (r.status === 'fulfilled') markets.set(r.value.marketId, r.value);
      this.data = { state: 'ready', data: { list, markets } };
    } catch (error) {
      if (error instanceof KitError && error.isAuth) this.data = { state: 'ready', data: 'signed-out' };
      else if (error instanceof KitError && error.status === 404) this.data = { state: 'ready', data: 'unavailable' };
      else this.data = { state: 'error', error };
    }
  }

  private typeLabel(type: string): string {
    const key = `tx.type.${type}` as StringKey;
    const t = this.t(key);
    return t === key ? type : t;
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
    return html`<div class="card" style="padding:0"><div class="table-wrap"><table part="transactions">
      <thead><tr><th>${this.t('tx.when')}</th><th>${this.t('tx.type')}</th><th>${this.t('tx.market')}</th><th class="r">${this.t('tx.amount')}</th></tr></thead>
      <tbody>
        ${d.list.map((t) => {
          const m = t.marketId ? d.markets.get(t.marketId) : undefined;
          const amount = String(t.amountSats ?? '0');
          const neg = amount.startsWith('-');
          const title = m?.title ?? t.marketId ?? '';
          const link = m && this.marketHref ? html`<a href=${this.marketHref.replace('{id}', encodeURIComponent(m.marketId))}>${title}</a>` : title || html`<span class="muted">—</span>`;
          return html`<tr>
            <td class="when">${this.date(t.createdAt, true)}</td>
            <td>${this.typeLabel(t.type)}</td>
            <td>${link}</td>
            <td class="r num ${neg ? 'neg' : /[1-9]/.test(amount) ? 'pos' : ''}">${/^-?\d+$/.test(amount) ? this.money(amount, { signed: true }) : amount}</td>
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
