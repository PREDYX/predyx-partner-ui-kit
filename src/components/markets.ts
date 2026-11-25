import { css, html, nothing } from 'lit';
import type { StringKey } from '../core/i18n.js';
import type { Market, Prices } from '../core/types.js';
import { primitives, seriesColor, tokens } from '../styles/shared.js';
import { define, KitElement, pool, type Load } from './base.js';

type Sort = 'volume' | 'ending' | 'newest';
type StatusFilter = 'open' | 'resolved' | 'all';

export interface MarketSelectDetail {
  marketId: string;
  market: Market;
}

/**
 * `<predyx-markets>`: the market list with search, category and status filters, sorting and
 * the current chance of each outcome.
 *
 * Attributes: `status` (open | resolved | all, default open), `sort` (volume | ending | newest),
 * `limit` (page size, default 50), `href` (link template such as `/markets/{id}`; without it
 * cards are buttons), `heading`, `no-search`, `no-filters`.
 * Events: `predyx-market-select` { marketId, market } (cancelable: preventDefault stops a link).
 * Slots: `logo` (before the heading), `actions` (after it).
 */
export class PredyxMarkets extends KitElement {
  static override properties = {
    status: { type: String, reflect: true },
    sort: { type: String },
    limit: { type: Number },
    href: { type: String },
    heading: { type: String },
    noSearch: { type: Boolean, attribute: 'no-search' },
    noFilters: { type: Boolean, attribute: 'no-filters' },
    query: { state: true },
    category: { state: true },
    list: { state: true },
    prices: { state: true },
    moreLoading: { state: true },
  };

  declare status: StatusFilter;
  declare sort: Sort;
  declare limit: number;
  declare href: string | undefined;
  declare heading: string | undefined;
  declare noSearch: boolean;
  declare noFilters: boolean;
  declare query: string;
  declare category: string | null;
  declare list: Load<{ markets: Market[]; nextCursor: string | null }>;
  declare prices: Map<string, Prices>;
  declare moreLoading: boolean;
  private seq = 0;

  constructor() {
    super();
    this.status = 'open';
    this.sort = 'volume';
    this.limit = 50;
    this.noSearch = false;
    this.noFilters = false;
    this.query = '';
    this.category = null;
    this.list = { state: 'idle' };
    this.prices = new Map();
    this.moreLoading = false;
  }

  static override styles = [
    tokens,
    primitives,
    css`
      header {
        display: grid;
        gap: calc(var(--p-space) * 1.5);
        margin-bottom: calc(var(--p-space) * 2);
      }
      .title {
        display: flex;
        align-items: center;
        gap: var(--p-space);
      }
      .title h2 {
        flex: 1;
      }
      ::slotted([slot='logo']) {
        max-height: 32px;
        width: auto;
      }
      .controls {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: var(--p-space);
      }
      .search {
        position: relative;
      }
      .search svg {
        position: absolute;
        left: 10px;
        top: 50%;
        transform: translateY(-50%);
        color: var(--p-muted);
        pointer-events: none;
      }
      .search .input {
        padding-left: 34px;
      }
      .filters {
        display: flex;
        flex-wrap: wrap;
        gap: var(--p-space);
        align-items: center;
        justify-content: space-between;
      }
      .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .chip {
        min-height: 32px;
        padding: 0 12px;
        border-radius: 999px;
        border: 1px solid var(--p-border);
        background: var(--p-surface);
        cursor: pointer;
        font-size: 0.88em;
        font-weight: 600;
        color: var(--p-muted);
      }
      .chip[aria-pressed='true'] {
        background: var(--p-primary);
        border-color: var(--p-primary);
        color: var(--p-on-primary);
      }
      .tabs {
        min-width: 220px;
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: calc(var(--p-space) * 1.5);
        grid-template-columns: 1fr;
      }
      @container (min-width: 560px) {
        ul {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      @container (min-width: 900px) {
        ul {
          grid-template-columns: repeat(3, minmax(0, 1fr));
        }
      }
      @container (max-width: 420px) {
        .controls {
          grid-template-columns: 1fr;
        }
      }
      .m {
        display: grid;
        gap: var(--p-space);
        height: 100%;
        width: 100%;
        text-align: left;
        cursor: pointer;
        color: inherit;
        text-decoration: none;
        font: inherit;
        transition: border-color 0.15s, box-shadow 0.15s;
      }
      .m {
        position: relative;
      }
      .m-link {
        all: unset;
        cursor: pointer;
        font-weight: 650;
        line-height: 1.3;
        overflow-wrap: anywhere;
      }
      .m-link::after {
        content: '';
        position: absolute;
        inset: 0;
        border-radius: var(--p-radius);
      }
      .m-link:focus-visible::after {
        outline: 2px solid var(--p-focus);
        outline-offset: 2px;
      }
      .m:hover {
        border-color: var(--p-primary);
        box-shadow: 0 2px 10px rgb(0 0 0 / 0.06);
      }
      .m-head {
        display: flex;
        gap: var(--p-space);
        align-items: start;
      }
      .m-head > div {
        flex: 1;
        min-width: 0;
      }
      .m-img {
        width: 44px;
        height: 44px;
        border-radius: var(--p-radius-sm);
        object-fit: cover;
        background: var(--p-surface-alt);
      }
      .m-title {
        font-weight: 650;
        line-height: 1.3;
        overflow-wrap: anywhere;
      }
      .oc {
        display: grid;
        gap: 6px;
      }
      .oc-row {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: var(--p-space);
        align-items: center;
        font-size: 0.92em;
      }
      .oc-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .bar {
        grid-column: 1 / -1;
        height: 4px;
        border-radius: 2px;
        background: var(--p-surface-alt);
        overflow: hidden;
      }
      .bar span {
        display: block;
        height: 100%;
        border-radius: 2px;
      }
      .meta {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 12px;
        font-size: 0.82em;
        color: var(--p-muted);
        margin-top: auto;
      }
      .sk {
        height: 150px;
      }
      .more {
        display: flex;
        justify-content: center;
        margin-top: calc(var(--p-space) * 2);
      }
      .win {
        font-weight: 700;
        color: var(--p-positive);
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

  // willUpdate, not updated: state set here is part of this render, not a second update.
  protected override willUpdate(changed: Map<string, unknown>): void {
    super.willUpdate(changed);
    if (changed.has('status') && changed.get('status') !== undefined) void this.load();
  }

  /** Reloads the list from the first page. */
  async load(): Promise<void> {
    const seq = ++this.seq;
    this.list = { state: 'loading' };
    try {
      const page = await this.kit.api.markets({ status: this.status, limit: this.limit });
      if (seq !== this.seq) return;
      this.list = { state: 'ready', data: { markets: page.markets ?? [], nextCursor: page.nextCursor ?? null } };
      void this.loadPrices(page.markets ?? [], seq);
    } catch (error) {
      if (seq === this.seq) this.list = { state: 'error', error };
    }
  }

  private async loadMore(): Promise<void> {
    if (this.list.state !== 'ready' || !this.list.data.nextCursor) return;
    const seq = this.seq;
    this.moreLoading = true;
    try {
      const page = await this.kit.api.markets({ status: this.status, limit: this.limit, cursor: this.list.data.nextCursor });
      if (seq !== this.seq || this.list.state !== 'ready') return;
      this.list = { state: 'ready', data: { markets: [...this.list.data.markets, ...(page.markets ?? [])], nextCursor: page.nextCursor ?? null } };
      void this.loadPrices(page.markets ?? [], seq);
    } catch (error) {
      this.emit('error', { source: 'markets', error });
    } finally {
      this.moreLoading = false;
    }
  }

  /** The list answer has no prices; read them per market, a few at a time. */
  private async loadPrices(markets: Market[], seq: number): Promise<void> {
    await pool(markets.filter((m) => m.status !== 'resolved'), 4, async (m) => {
      const p = await this.kit.api.prices(m.marketId);
      if (seq !== this.seq) return;
      this.prices = new Map(this.prices).set(m.marketId, p);
    });
  }

  private visible(markets: Market[]): Market[] {
    const q = this.query.trim().toLocaleLowerCase(this.loc);
    const out = markets.filter(
      (m) =>
        // The status filter is also applied here, in case a backend ignores it.
        (this.status === 'all' || (this.status === 'resolved') === (m.status === 'resolved')) &&
        (!this.category || m.categories.includes(this.category)) &&
        (!q || m.title.toLocaleLowerCase(this.loc).includes(q) || m.outcomes.some((o) => o.title.toLocaleLowerCase(this.loc).includes(q))),
    );
    const end = (m: Market) => (m.endTime ? new Date(m.endTime).getTime() : Infinity);
    if (this.sort === 'volume') out.sort((a, b) => (BigInt(b.volumeSats || '0') > BigInt(a.volumeSats || '0') ? 1 : BigInt(b.volumeSats || '0') < BigInt(a.volumeSats || '0') ? -1 : 0));
    else if (this.sort === 'ending') out.sort((a, b) => end(a) - end(b));
    else out.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return out;
  }

  private select(e: Event, m: Market): void {
    const ok = this.emit<MarketSelectDetail>('market-select', { marketId: m.marketId, market: m }, true);
    if (!ok) e.preventDefault();
  }

  override render() {
    const data = this.list.state === 'ready' ? this.list.data : null;
    const categories = data ? [...new Set(data.markets.flatMap((m) => m.categories))].sort() : [];
    const shown = data ? this.visible(data.markets) : [];
    return html`
      <section part="root" aria-labelledby="h" aria-busy=${this.list.state === 'loading' ? 'true' : 'false'}>
        <header>
          <div class="title">
            <slot name="logo"></slot>
            <h2 id="h">${this.heading ?? this.t('markets.title')}</h2>
            ${data ? html`<span class="muted small" aria-live="polite">${this.t('markets.count', { n: shown.length })}</span>` : nothing}
            <slot name="actions"></slot>
          </div>
          ${this.noSearch && this.noFilters
            ? nothing
            : html`<div class="controls">
                ${this.noSearch
                  ? html`<span></span>`
                  : html`<div class="search">
                      <label class="sr-only" for="q">${this.t('markets.search')}</label>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
                      <input id="q" class="input" type="search" part="search" placeholder=${this.t('markets.searchPlaceholder')} .value=${this.query} @input=${(e: Event) => (this.query = (e.target as HTMLInputElement).value)} />
                    </div>`}
                ${this.noFilters
                  ? nothing
                  : html`<div class="field">
                      <label class="sr-only" for="sort">${this.t('markets.sort')}</label>
                      <select id="sort" class="input" .value=${this.sort} @change=${(e: Event) => (this.sort = (e.target as HTMLSelectElement).value as Sort)}>
                        ${(['volume', 'ending', 'newest'] as const).map((s) => html`<option value=${s} ?selected=${this.sort === s}>${this.t(`markets.sort.${s}` as StringKey)}</option>`)}
                      </select>
                    </div>`}
              </div>`}
          ${this.noFilters
            ? nothing
            : html`<div class="filters">
                <div class="tabs" role="group" aria-label=${this.t('markets.status')}>
                  ${(['open', 'resolved', 'all'] as const).map(
                    (s) => html`<button type="button" aria-pressed=${this.status === s ? 'true' : 'false'} @click=${() => (this.status = s)}>${this.t(`markets.filter.${s}` as StringKey)}</button>`,
                  )}
                </div>
                ${categories.length > 1
                  ? html`<div class="chips" role="group" aria-label=${this.t('markets.categories')}>
                      <button type="button" class="chip" aria-pressed=${this.category === null ? 'true' : 'false'} @click=${() => (this.category = null)}>${this.t('markets.allCategories')}</button>
                      ${categories.map((c) => html`<button type="button" class="chip" aria-pressed=${this.category === c ? 'true' : 'false'} @click=${() => (this.category = this.category === c ? null : c)}>${c}</button>`)}
                    </div>`
                  : nothing}
              </div>`}
        </header>
        ${this.renderBody(data, shown)}
      </section>
    `;
  }

  private renderBody(data: { markets: Market[]; nextCursor: string | null } | null, shown: Market[]) {
    if (this.list.state === 'loading' || this.list.state === 'idle') {
      return html`<ul aria-hidden="true">${Array.from({ length: 6 }, () => html`<li><div class="skeleton sk"></div></li>`)}</ul><span class="sr-only" role="status">${this.t('common.loading')}</span>`;
    }
    if (this.list.state === 'error') return this.renderError(this.list.error, () => void this.load());
    if (!data || data.markets.length === 0) return html`<div class="state" part="empty"><p>${this.t('markets.empty')}</p></div>`;
    if (shown.length === 0) return html`<div class="state" part="empty"><p>${this.t('markets.noMatch')}</p></div>`;
    return html`
      <ul part="list">
        ${shown.map((m) => html`<li>${this.renderCard(m)}</li>`)}
      </ul>
      ${data.nextCursor && !this.query && !this.category
        ? html`<div class="more"><button class="btn" ?disabled=${this.moreLoading} @click=${() => void this.loadMore()}>${this.moreLoading ? this.t('common.loading') : this.t('common.loadMore')}</button></div>`
        : nothing}
    `;
  }

  private renderCard(m: Market) {
    const p = this.prices.get(m.marketId);
    const priceOf = (id: string) => p?.outcomes.find((o) => o.outcomeId === id)?.price ?? null;
    let outcomes = m.outcomes.map((o, i) => ({ o, i, price: priceOf(o.outcomeId) }));
    if (m.type === 'multiple') outcomes = [...outcomes].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
    const top = outcomes.slice(0, m.type === 'multiple' ? 3 : 2);
    const rest = outcomes.length - top.length;
    const ended = m.endTime && new Date(m.endTime).getTime() < Date.now();
    const body = html`
      <div class="m-head">
        ${m.imageUrl ? html`<img class="m-img" src=${m.imageUrl} alt="" loading="lazy" />` : nothing}
        <div class="row between wrap" style="align-items:start">
          ${this.renderTitleLink(m)}
          ${m.status !== 'open' ? this.renderStatus(m.status) : nothing}
        </div>
      </div>
      <div class="oc">
        ${top.map(
          ({ o, i, price }) => html`<div class="oc-row">
            <span class="oc-name ${m.winningOutcomeId === o.outcomeId ? 'win' : ''}">${o.title}</span>
            <span class="num" style="font-weight:650">${m.status === 'resolved' ? (m.winningOutcomeId === o.outcomeId ? '✓' : '') : this.price(price)}</span>
            ${m.status !== 'resolved' ? html`<span class="bar" aria-hidden="true"><span style="width:${Math.round((price ?? 0) * 100)}%;background:${seriesColor(i)}"></span></span>` : nothing}
          </div>`,
        )}
        ${rest > 0 ? html`<span class="muted small">${this.t('markets.more', { n: rest })}</span>` : nothing}
      </div>
      <div class="meta">
        <span>${this.t('markets.volume')}: <span class="num">${this.money(m.volumeSats, { compact: true })}</span></span>
        <span>${this.t('markets.traders', { n: m.traderCount })}</span>
        ${m.endTime ? html`<span>${this.t(ended ? 'markets.ended' : 'markets.ends', { when: this.relative(m.endTime) })}</span>` : nothing}
      </div>
    `;
    return html`<article class="card m" part="market">${body}</article>`;
  }

  /** The title is the one interactive element; its ::after covers the card (one tab stop, short name). */
  private renderTitleLink(m: Market) {
    if (this.href) {
      const url = this.href.replace('{id}', encodeURIComponent(m.marketId));
      return html`<a class="m-title m-link" part="market-title" href=${url} @click=${(e: Event) => this.select(e, m)}>${m.title}</a>`;
    }
    return html`<button type="button" class="m-title m-link" part="market-title" @click=${(e: Event) => this.select(e, m)}>${m.title}</button>`;
  }
}

define('predyx-markets', PredyxMarkets);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-markets': PredyxMarkets;
  }
}
