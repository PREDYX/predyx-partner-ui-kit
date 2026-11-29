import { css, html, nothing } from 'lit';
import { liveStatus } from '../core/market-state.js';
import type { StringKey } from '../core/i18n.js';
import { marketOf, type SiteEvent } from '../core/site-events.js';
import type { Market, Prices } from '../core/types.js';
import { watchlist } from '../core/watchlist.js';
import { primitives, tokens } from '../styles/shared.js';
import { capitalize, define, KitElement, pool, type Load } from './base.js';
import './market-card.js';
import type { CardVariant } from './market-card.js';

/** `volume` is "High stakes"; `trending` is most traders. */
type Sort = 'trending' | 'volume' | 'ending' | 'newest';
type StatusFilter = 'open' | 'resolved' | 'all';
type Layout = 'grid' | 'strip' | 'table' | 'carousel';

const SORTS: Sort[] = ['trending', 'newest', 'ending', 'volume'];
const SORT_LABEL: Record<Sort, StringKey> = { trending: 'markets.sort.trending', newest: 'markets.sort.newest', ending: 'markets.sort.ending', volume: 'markets.sort.highStakes' };
const ENDS = [7, 30, 90];
const MIN_VOLUME = [10_000, 50_000, 100_000, 1_000_000];
const DAY = 86_400_000;

export interface MarketSelectDetail {
  marketId: string;
  market: Market;
}

/**
 * `<predyx-markets>`: the market list with search, sort, status, category, end date, type, volume
 * and watchlist filters, and the live chance of each outcome.
 *
 * Attributes: `status` (open | resolved | all, default open), `sort` (trending | newest | ending |
 * volume, default trending), `limit` (page size, default 50), `href` (link template such as
 * `/markets/{id}`; without it cards are buttons), `heading`, `no-search`, `no-filters` (no filter
 * controls), `no-header`, `layout` (grid | strip: one scrolling row | table | carousel: one card at
 * a time), `card` (the `<predyx-market-card>` variant: default | quick | spark | featured), `type`
 * (binary | multiple), `category`, `q` (search), `ends-within` (days), `min-volume` (sats),
 * `watchlist` (only watched markets), `exclude` (a market id to leave out, e.g. the one on the
 * page), `max` (show at most this many), `infinite` (load the next page when the end of the list
 * scrolls into view), `autoplay` (carousel: ms per slide, 0 = off), `quick-trade` (cards open the
 * trade panel in a dialog), `more-href` (a "See all" link in the header), `hide-empty` (render nothing
 * when no market is left to show, e.g. for a "more like this" section).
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
    noHeader: { type: Boolean, attribute: 'no-header' },
    layout: { type: String, reflect: true },
    card: { type: String },
    type: { type: String },
    max: { type: Number },
    moreHref: { type: String, attribute: 'more-href' },
    query: { type: String, attribute: 'q' },
    category: { type: String },
    endsWithin: { type: Number, attribute: 'ends-within' },
    minVolume: { type: Number, attribute: 'min-volume' },
    watchlist: { type: Boolean },
    exclude: { type: String },
    infinite: { type: Boolean },
    autoplay: { type: Number },
    quickTrade: { type: Boolean, attribute: 'quick-trade' },
    hideEmpty: { type: Boolean, attribute: 'hide-empty' },
    list: { state: true },
    prices: { state: true },
    moreLoading: { state: true },
    slide: { state: true },
    watchedIds: { state: true },
  };

  declare status: StatusFilter;
  declare sort: Sort;
  declare limit: number;
  declare href: string | undefined;
  declare heading: string | undefined;
  declare noSearch: boolean;
  declare noFilters: boolean;
  declare noHeader: boolean;
  declare layout: Layout;
  declare card: CardVariant;
  declare type: 'binary' | 'multiple' | undefined;
  declare max: number | undefined;
  declare moreHref: string | undefined;
  declare query: string;
  declare category: string | null;
  declare endsWithin: number | undefined;
  declare minVolume: number | undefined;
  declare watchlist: boolean;
  declare exclude: string | undefined;
  declare infinite: boolean;
  declare autoplay: number;
  declare quickTrade: boolean;
  declare hideEmpty: boolean;
  declare list: Load<{ markets: Market[]; nextCursor: string | null }>;
  declare prices: Map<string, Prices>;
  declare moreLoading: boolean;
  declare slide: number;
  declare watchedIds: string[];
  private seq = 0;
  private soon: ReturnType<typeof setTimeout> | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private observer: IntersectionObserver | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private paused = false;
  private offWatch: (() => void) | null = null;

  constructor() {
    super();
    this.status = 'open';
    this.sort = 'trending';
    this.limit = 50;
    this.noSearch = false;
    this.noFilters = false;
    this.noHeader = false;
    this.layout = 'grid';
    this.card = 'default';
    this.query = '';
    this.category = null;
    this.watchlist = false;
    this.infinite = false;
    this.autoplay = 7000;
    this.quickTrade = false;
    this.hideEmpty = false;
    this.list = { state: 'idle' };
    this.prices = new Map();
    this.moreLoading = false;
    this.slide = 0;
    this.watchedIds = [];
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
      .filters,
      .more-filters {
        display: flex;
        flex-wrap: wrap;
        gap: var(--p-space);
        align-items: center;
        justify-content: space-between;
      }
      .more-filters {
        justify-content: flex-start;
      }
      .more-filters select {
        min-height: 34px;
        width: auto;
        font-size: 0.9em;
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
      .tabs.sm {
        min-width: 0;
      }
      .see-all {
        font-size: 0.88em;
        color: var(--p-muted);
        text-decoration: none;
        white-space: nowrap;
      }
      .see-all:hover {
        color: var(--p-text);
      }
      .reset {
        all: unset;
        cursor: pointer;
        font-size: 0.88em;
        color: var(--p-muted);
        text-decoration: underline;
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: calc(var(--p-space) * 1.5);
        grid-template-columns: 1fr;
      }
      li {
        min-width: 0;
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
      :host([layout='strip']) ul {
        display: flex;
        overflow-x: auto;
        padding-bottom: 6px;
        scroll-snap-type: x proximity;
        scrollbar-width: thin;
        scrollbar-color: var(--p-border) transparent;
      }
      :host([layout='strip']) li {
        flex: 0 0 240px;
        scroll-snap-align: start;
      }
      ul.single,
      :host([layout='carousel']) ul {
        grid-template-columns: 1fr !important;
      }
      .carousel {
        position: relative;
      }
      .dots {
        display: flex;
        justify-content: center;
        align-items: center;
        gap: 6px;
        margin-top: var(--p-space);
      }
      .dots button.dot {
        all: unset;
        cursor: pointer;
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--p-border);
      }
      .dots button.dot[aria-current='true'] {
        background: var(--p-primary);
        width: 18px;
        border-radius: 4px;
      }
      .dots .btn {
        min-height: 28px;
      }
      .table-wrap {
        overflow-x: auto;
      }
      td.t a,
      td.t button {
        all: unset;
        cursor: pointer;
        font-weight: 600;
        color: var(--p-text);
      }
      td.t a:hover,
      td.t button:hover {
        text-decoration: underline;
      }
      td.t .tag {
        display: block;
        font-size: 0.78em;
        color: var(--p-muted);
        text-transform: uppercase;
        letter-spacing: 0.05em;
      }
      .sk {
        height: 150px;
      }
      .more {
        display: flex;
        justify-content: center;
        margin-top: calc(var(--p-space) * 2);
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    this.watchedIds = watchlist.ids();
    this.offWatch = watchlist.on(() => (this.watchedIds = watchlist.ids()));
    void this.load();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.observer?.disconnect();
    this.offWatch?.();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  protected override onKitChanged(): void {
    super.onKitChanged();
    void this.load();
  }

  // willUpdate, not updated: state set here is part of this render, not a second update.
  protected override willUpdate(changed: Map<string, unknown>): void {
    super.willUpdate(changed);
    if (changed.has('status') && changed.get('status') !== undefined) void this.load();
    // server-side filters: reload (search debounced)
    for (const k of ['sort', 'category', 'type'] as const) if (changed.has(k) && changed.get(k) !== undefined) void this.load(true);
    if (changed.has('query') && changed.get('query') !== undefined) {
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => void this.load(true), 300);
    }
  }

  protected override updated(changed: Map<string, unknown>): void {
    super.updated(changed);
    this.watchEnd();
    this.runCarousel();
  }

  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    if (!marketOf(e)) return;
    if (this.soon) clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.load(true), 500);
  }

  /** Reloads the list from the first page; `quiet` keeps the current cards meanwhile. */
  private allCategories: string[] | null = null;

  private async loadCategories(): Promise<void> {
    if (this.noFilters || this.allCategories) return;
    try {
      const { categories } = await this.api.categories();
      this.allCategories = (categories ?? []).filter((c) => c.openMarketCount > 0 || this.status !== 'open').map((c) => c.slug).sort();
      this.requestUpdate();
    } catch {
      // chips fall back to the categories of the loaded markets
    }
  }

  async load(quiet = false): Promise<void> {
    void this.loadCategories();
    const seq = ++this.seq;
    if (!quiet || this.list.state !== 'ready') this.list = { state: 'loading' };
    try {
      const page = await this.api.markets(this.serverQuery());
      if (seq !== this.seq) return;
      this.list = { state: 'ready', data: { markets: page.markets ?? [], nextCursor: page.nextCursor ?? null } };
      void this.loadPrices(page.markets ?? [], seq);
    } catch (error) {
      if (seq === this.seq && (!quiet || this.list.state !== 'ready')) this.list = { state: 'error', error };
    }
  }

  private async loadMore(): Promise<void> {
    if (this.list.state !== 'ready' || !this.list.data.nextCursor || this.moreLoading) return;
    const seq = this.seq;
    this.moreLoading = true;
    try {
      const page = await this.api.markets({ ...this.serverQuery(), cursor: this.list.data.nextCursor });
      if (seq !== this.seq || this.list.state !== 'ready') return;
      this.list = { state: 'ready', data: { markets: [...this.list.data.markets, ...(page.markets ?? [])], nextCursor: page.nextCursor ?? null } };
      void this.loadPrices(page.markets ?? [], seq);
    } catch (error) {
      this.emit('error', { source: 'markets', error });
    } finally {
      this.moreLoading = false;
    }
  }

  /**
   * Filtering, search and sort run on the server, so a filtered or sorted view covers the whole
   * catalogue and pages on. With `max` only that many (plus the one left out) are asked for.
   */
  private serverQuery() {
    // a few extra: markets past their end time are left out of an open list here
    const want = this.max ? Math.min(100, this.max + (this.exclude ? 1 : 0) + (this.status === 'open' ? 4 : 0)) : this.limit;
    return {
      status: this.status,
      sort: this.sort,
      category: this.category ?? undefined,
      type: this.type,
      q: this.query.trim() || undefined,
      limit: want,
    };
  }

  /**
   * Prices of the markets this list shows, from the shared feed: every list and card on the page
   * that needs prices gets them in one bulk request (50 markets per call), then live.
   */
  private async loadPrices(markets: Market[], seq: number): Promise<void> {
    const shown = this.max ? markets.slice(0, this.max + 1) : markets;
    const open = shown.filter((m) => m.status !== 'resolved');
    const got = await Promise.allSettled(open.map((m) => this.kit.feed.get(m.marketId)));
    if (seq !== this.seq) return;
    const next = new Map(this.prices);
    for (const r of got) if (r.status === 'fulfilled') next.set(r.value.marketId, r.value);
    this.prices = next;
  }

  /** `infinite`: the next page loads when the end of the list scrolls into view. */
  private watchEnd(): void {
    const end = (this.renderRoot as ShadowRoot).querySelector('.end');
    if (!this.infinite || !end || typeof IntersectionObserver === 'undefined') return;
    this.observer?.disconnect();
    this.observer = new IntersectionObserver((entries) => entries.some((x) => x.isIntersecting) && void this.loadMore(), { rootMargin: '300px' });
    this.observer.observe(end);
  }

  private runCarousel(): void {
    const on = this.layout === 'carousel' && this.autoplay > 0;
    if (on && !this.timer) this.timer = setInterval(() => !this.paused && !document.hidden && this.go(1), this.autoplay);
    if (!on && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private go(step: number): void {
    const n = this.shownCount;
    if (n > 0) this.slide = (this.slide + step + n) % n;
  }

  private shownCount = 0;

  private visible(markets: Market[]): Market[] {
    const now = Date.now();
    const end = (m: Market) => (m.endTime ? new Date(m.endTime).getTime() : Infinity);
    const vol = (m: Market) => BigInt(m.volumeSats || '0');
    const out = markets.filter(
      (m) =>
        // The status filter is also applied here, in case a backend ignores it.
        (this.status === 'all' || (this.status === 'resolved') === (m.status === 'resolved')) &&
        // an 'open' list shows only markets that can be traded now (not past their end time, not paused)
        (this.status !== 'open' || liveStatus(m) === 'open') &&
        (!this.category || m.categories.includes(this.category)) &&
        (!this.type || m.type === this.type) &&
        (!this.exclude || m.marketId !== this.exclude) &&
        (!this.watchlist || this.watchedIds.includes(m.marketId)) &&
        (!this.endsWithin || (end(m) >= now && end(m) <= now + this.endsWithin * DAY)) &&
        // search runs on the server (q=…)
        (!this.minVolume || vol(m) >= BigInt(Math.floor(this.minVolume))),
    );
    // the server already sorted (sort=…); keep its order
    return this.max ? out.slice(0, this.max) : out;
  }

  private get filtered(): boolean {
    return !!(this.query || this.category || this.type || this.endsWithin || this.minVolume || this.watchlist);
  }

  /** Filters only the browser applies (the API has no such parameter): paging stops under them. */
  private get filteredHere(): boolean {
    return !!(this.endsWithin || this.minVolume || this.watchlist);
  }

  private resetFilters(): void {
    this.query = '';
    this.category = null;
    this.type = undefined;
    this.endsWithin = undefined;
    this.minVolume = undefined;
    this.watchlist = false;
  }

  override render() {
    const data = this.list.state === 'ready' ? this.list.data : null;
    // every category of the catalogue (server), not only those of the loaded page
    const categories = this.allCategories ?? (data ? [...new Set(data.markets.flatMap((m) => m.categories))].sort() : []);
    const shown = data ? this.visible(data.markets) : [];
    this.shownCount = shown.length;
    if (this.slide >= shown.length) this.slide = 0;
    if (this.hideEmpty && this.list.state !== 'loading' && this.list.state !== 'idle' && shown.length === 0) return nothing;
    return html`
      <section part="root" aria-labelledby="h" aria-busy=${this.list.state === 'loading' ? 'true' : 'false'}>
        ${this.noHeader ? nothing : this.renderHeader(data, categories, shown)}
        ${this.renderBody(data, shown)}
      </section>
    `;
  }

  private renderHeader(data: { markets: Market[] } | null, categories: string[], shown: Market[]) {
    const select = (label: string, value: string, options: Array<[string, string]>, set: (v: string) => void) =>
      html`<label class="sr-only">${label}</label><select class="input" aria-label=${label} .value=${value} @change=${(e: Event) => set((e.target as HTMLSelectElement).value)}>
        ${options.map(([v, t]) => html`<option value=${v} ?selected=${v === value}>${t}</option>`)}
      </select>`;
    return html`<header>
      <div class="title">
        <slot name="logo"></slot>
        <h2 id="h">${this.heading ?? this.t('markets.title')}</h2>
        ${data && !this.moreHref ? html`<span class="muted small" aria-live="polite">${this.t('markets.count', { n: shown.length })}</span>` : nothing}
        <slot name="actions"></slot>
        ${this.moreHref ? html`<a class="see-all" part="see-all" href=${this.moreHref}>${this.t('markets.seeAll')} →</a>` : nothing}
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
            ${this.noFilters ? nothing : html`<div class="field">${select(this.t('markets.sort'), this.sort, SORTS.map((s) => [s, this.t(SORT_LABEL[s])]), (v) => (this.sort = v as Sort))}</div>`}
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
                    <button type="button" class="chip" aria-pressed=${!this.category ? 'true' : 'false'} @click=${() => (this.category = null)}>${this.t('markets.allCategories')}</button>
                    ${categories.map((c) => html`<button type="button" class="chip" aria-pressed=${this.category === c ? 'true' : 'false'} @click=${() => (this.category = this.category === c ? null : c)}>${capitalize(c)}</button>`)}
                  </div>`
                : nothing}
            </div>
            <div class="more-filters" part="filters">
              ${select(this.t('markets.filter.endsWithin'), String(this.endsWithin ?? ''), [['', this.t('markets.filter.anyTime')], ...ENDS.map((d): [string, string] => [String(d), this.t('markets.filter.days', { n: d })])], (v) => (this.endsWithin = v ? Number(v) : undefined))}
              ${select(this.t('markets.filter.type'), this.type ?? '', [['', this.t('markets.filter.anyType')], ['binary', this.t('markets.filter.binary')], ['multiple', this.t('markets.filter.multiple')]], (v) => (this.type = (v || undefined) as typeof this.type))}
              ${select(this.t('markets.filter.minVolume'), String(this.minVolume ?? ''), [['', this.t('markets.filter.anyVolume')], ...MIN_VOLUME.map((v): [string, string] => [String(v), `≥ ${this.money(v, { compact: true })}`])], (v) => (this.minVolume = v ? Number(v) : undefined))}
              <button type="button" class="chip" aria-pressed=${this.watchlist ? 'true' : 'false'} @click=${() => (this.watchlist = !this.watchlist)}>★ ${this.t('markets.filter.watchlist')}</button>
              <div class="tabs sm" role="group" aria-label=${this.t('markets.layout')}>
                ${(['grid', 'table'] as const).map((l) => html`<button type="button" aria-pressed=${this.layout === l ? 'true' : 'false'} @click=${() => (this.layout = l)}>${this.t(`markets.layout.${l}` as StringKey)}</button>`)}
              </div>
              ${this.filtered ? html`<button type="button" class="reset" @click=${() => this.resetFilters()}>${this.t('markets.filter.reset')}</button>` : nothing}
            </div>`}
    </header>`;
  }

  private renderBody(data: { markets: Market[]; nextCursor: string | null } | null, shown: Market[]) {
    const single = this.card === 'featured' || this.max === 1 || this.layout === 'carousel';
    if (this.list.state === 'loading' || this.list.state === 'idle') {
      const n = single ? 1 : Math.min(this.max ?? 6, 6);
      return html`<ul aria-hidden="true" class=${single ? 'single' : ''}>${Array.from({ length: n }, () => html`<li><div class="skeleton sk" style=${this.card === 'featured' ? 'height:280px' : ''}></div></li>`)}</ul><span class="sr-only" role="status">${this.t('common.loading')}</span>`;
    }
    if (this.list.state === 'error') return this.renderError(this.list.error, () => void this.load());
    if (this.watchlist && !this.watchedIds.length) return html`<div class="state" part="empty"><p>${this.t('markets.watchEmpty')}</p></div>`;
    if (!data || data.markets.length === 0) return html`<div class="state" part="empty"><p>${this.t('markets.empty')}</p></div>`;
    if (shown.length === 0) {
      return html`<div class="state" part="empty"><p>${this.t('markets.noMatch')}</p>${this.filtered && !this.noFilters ? html`<button type="button" class="btn sm" @click=${() => this.resetFilters()}>${this.t('markets.filter.reset')}</button>` : nothing}</div>`;
    }
    const more = data.nextCursor && !this.max && !this.filteredHere;
    return html`
      ${this.layout === 'table' ? this.renderTable(shown) : this.layout === 'carousel' ? this.renderCarousel(shown) : html`<ul part="list" class=${single ? 'single' : ''}>${shown.map((m) => html`<li>${this.card_(m)}</li>`)}</ul>`}
      ${more
        ? this.infinite
          ? html`<div class="end more" aria-hidden=${this.moreLoading ? 'false' : 'true'}>${this.moreLoading ? html`<span class="muted small">${this.t('common.loading')}</span>` : nothing}</div>`
          : html`<div class="more"><button class="btn" ?disabled=${this.moreLoading} @click=${() => void this.loadMore()}>${this.moreLoading ? this.t('common.loading') : this.t('common.loadMore')}</button></div>`
        : nothing}
    `;
  }

  private card_(m: Market, variant: CardVariant = this.card) {
    return html`<predyx-market-card
      part="market"
      exportparts="card: market-card, title: market-title"
      .market=${m}
      .prices=${this.prices.get(m.marketId)}
      .variant=${variant}
      .href=${this.href}
      .quickTrade=${this.quickTrade}
      .baseUrl=${this.baseUrl}
      .locale=${this.locale}
      .theme=${this.theme}
    ></predyx-market-card>`;
  }

  private renderCarousel(shown: Market[]) {
    const i = Math.min(this.slide, shown.length - 1);
    return html`<div
      class="carousel"
      part="carousel"
      aria-roledescription="carousel"
      @mouseenter=${() => (this.paused = true)}
      @mouseleave=${() => (this.paused = false)}
      @focusin=${() => (this.paused = true)}
      @focusout=${() => (this.paused = false)}
    >
      <div role="group" aria-roledescription="slide" aria-label=${this.t('markets.slide', { n: i + 1, total: shown.length })}>${this.card_(shown[i]!, this.card === 'default' ? 'featured' : this.card)}</div>
      ${shown.length > 1
        ? html`<div class="dots">
            <button type="button" class="btn sm" aria-label=${this.t('markets.prev')} @click=${() => this.go(-1)}>‹</button>
            ${shown.map((_, k) => html`<button type="button" class="dot" aria-label=${this.t('markets.slide', { n: k + 1, total: shown.length })} aria-current=${k === i ? 'true' : 'false'} @click=${() => (this.slide = k)}></button>`)}
            <button type="button" class="btn sm" aria-label=${this.t('markets.next')} @click=${() => this.go(1)}>›</button>
          </div>`
        : nothing}
    </div>`;
  }

  private renderTable(shown: Market[]) {
    const lead = (m: Market) => {
      const p = this.prices.get(m.marketId);
      if (m.status === 'resolved') return m.outcomes.find((o) => o.outcomeId === m.winningOutcomeId)?.title ?? '—';
      const rows = m.outcomes.map((o) => ({ o, p: p?.outcomes?.find((x) => x.outcomeId === o.outcomeId)?.price ?? null }));
      const top = m.type === 'binary' ? rows[0] : [...rows].sort((a, b) => (b.p ?? -1) - (a.p ?? -1))[0];
      return top ? `${top.o.title} ${this.price(top.p)}` : '—';
    };
    const link = (m: Market) => {
      const select = (e: Event) => {
        if (!this.emit<MarketSelectDetail>('market-select', { marketId: m.marketId, market: m }, true)) e.preventDefault();
      };
      return this.href ? html`<a href=${this.href.replace('{id}', encodeURIComponent(m.marketId))} @click=${select}>${m.title}</a>` : html`<button type="button" @click=${select}>${m.title}</button>`;
    };
    return html`<div class="table-wrap card" style="padding:0"><table part="table">
      <thead><tr><th>${this.t('markets.col.market')}</th><th>${this.t('markets.col.chance')}</th><th class="r">${this.t('markets.col.volume')}</th><th class="r">${this.t('markets.col.traders')}</th><th>${this.t('markets.col.ends')}</th></tr></thead>
      <tbody>
        ${shown.map(
          (m) => html`<tr>
            <td class="t">${m.categories[0] ? html`<span class="tag">${capitalize(m.categories[0])}</span>` : nothing}${link(m)} ${m.status !== 'open' ? this.renderStatus(m.status) : nothing}</td>
            <td class="num">${lead(m)}</td>
            <td class="r num">${this.money(m.volumeSats, { compact: true })}</td>
            <td class="r num">${m.traderCount}</td>
            <td class="muted">${m.endTime ? this.relative(m.endTime) : '—'}</td>
          </tr>`,
        )}
      </tbody>
    </table></div>`;
  }
}

define('predyx-markets', PredyxMarkets);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-markets': PredyxMarkets;
  }
}
