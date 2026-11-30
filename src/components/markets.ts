import { css, html, nothing } from 'lit';
import { isSettled, isVoided, liveStatus, outcomeChange, winnerOf } from '../core/market-state.js';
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
type Layout = 'grid' | 'list' | 'strip' | 'table' | 'carousel';
const SWITCH_LAYOUTS: Layout[] = ['grid', 'list', 'table'];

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
 * controls), `no-header`, `layout` (grid: cards in columns | list: one market per line | strip: one
 * scrolling row | table | carousel: one card at a time), `columns` (grid: cards per row on a wide
 * screen, 1-6, default 3), `no-layout-switch` (hide the grid / list / table switch), `card` (the
 * `<predyx-market-card>` variant: default | quick | spark | featured | row; list uses row), `type`
 * (binary | multiple), `category`, `q` (search), `ends-within` (days), `min-volume` (sats),
 * `watchlist` (only watched markets), `exclude` (a market id to leave out, e.g. the one on the
 * page), `max` (show at most this many), `infinite` (load the next page when the end of the list
 * scrolls into view), `autoplay` (carousel: ms per slide, 0 = off), `quick-trade` (cards open the
 * trade panel in a dialog), `more-href` (a "See all" link in the header), `hide-empty` (render nothing
 * when no market is left to show, e.g. for a "more like this" section), `categories` (comma-separated
 * slugs shown as the category chips, in that order; default: the categories with the most open
 * markets), `category-limit` (chips before the rest go into a "More" menu, default 6).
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
    columns: { type: Number },
    noLayoutSwitch: { type: Boolean, attribute: 'no-layout-switch' },
    topCategories: { type: String, attribute: 'categories' },
    categoryLimit: { type: Number, attribute: 'category-limit' },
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
  declare columns: number | undefined;
  declare noLayoutSwitch: boolean;
  /** Comma-separated category slugs for the chips (the partner's top-level categories). */
  declare topCategories: string | undefined;
  declare categoryLimit: number;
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
    this.noLayoutSwitch = false;
    this.categoryLimit = 6;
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
          grid-template-columns: repeat(var(--predyx-columns, 3), minmax(0, 1fr));
        }
      }
      :host([layout='list']) ul {
        grid-template-columns: 1fr !important;
        gap: var(--p-space);
      }
      .chips select.chip {
        appearance: none;
        padding-right: 26px;
        background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%);
        background-position: calc(100% - 14px) 55%, calc(100% - 9px) 55%;
        background-size: 5px 5px;
        background-repeat: no-repeat;
      }
      .chips select.chip.on {
        background-color: var(--p-primary);
        border-color: var(--p-primary);
        color: var(--p-on-primary);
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
    this.stopLive();
  }

  protected override onKitChanged(): void {
    super.onKitChanged();
    this.stopLive();
    void this.load();
  }

  /** Live prices of the markets in the list (the table and the change figures read them). */
  private live = new Map<string, () => void>();
  private liveTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Map<string, Prices>();

  private follow(ids: string[]): void {
    for (const id of ids) {
      if (this.live.has(id)) continue;
      this.live.set(
        id,
        this.kit.feed.subscribe(id, (p) => {
          // many markets tick together: one render for the batch
          this.pending.set(p.marketId, p);
          this.liveTimer ??= setTimeout(() => {
            this.liveTimer = null;
            const next = new Map(this.prices);
            for (const [k, v] of this.pending) next.set(k, v);
            this.pending.clear();
            this.prices = next;
          }, 100);
        }),
      );
    }
  }

  private stopLive(): void {
    for (const off of this.live.values()) off();
    this.live.clear();
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = null;
    this.pending.clear();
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
      // the server's order: most open markets first
      this.allCategories = [...(categories ?? [])].filter((c) => c.openMarketCount > 0 || this.status !== 'open').sort((a, b) => b.openMarketCount - a.openMarketCount || b.marketCount - a.marketCount).map((c) => c.slug);
      this.requestUpdate();
    } catch {
      // chips fall back to the categories of the loaded markets
    }
  }

  async load(quiet = false): Promise<void> {
    void this.loadCategories();
    if (!quiet) this.stopLive();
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
    // resolved markets show their final prices; voided ones keep their last prices
    const open = shown.filter((m) => m.status !== 'resolved' || isVoided(m));
    const got = await Promise.allSettled(open.map((m) => this.kit.feed.get(m.marketId)));
    if (seq !== this.seq) return;
    const next = new Map(this.prices);
    for (const r of got) if (r.status === 'fulfilled') next.set(r.value.marketId, r.value);
    this.prices = next;
    // the table has no cards of its own to follow prices: the list does
    if (this.layout === 'table') this.follow(open.filter((m) => m.status === 'open').map((m) => m.marketId));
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
        (this.status === 'all' || (this.status === 'resolved') === isSettled(m)) &&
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
              ${categories.length > 1 ? this.renderCategoryChips(categories) : nothing}
            </div>
            <div class="more-filters" part="filters">
              ${select(this.t('markets.filter.endsWithin'), String(this.endsWithin ?? ''), [['', this.t('markets.filter.anyTime')], ...ENDS.map((d): [string, string] => [String(d), this.t('markets.filter.days', { n: d })])], (v) => (this.endsWithin = v ? Number(v) : undefined))}
              ${select(this.t('markets.filter.type'), this.type ?? '', [['', this.t('markets.filter.anyType')], ['binary', this.t('markets.filter.binary')], ['multiple', this.t('markets.filter.multiple')]], (v) => (this.type = (v || undefined) as typeof this.type))}
              ${select(this.t('markets.filter.minVolume'), String(this.minVolume ?? ''), [['', this.t('markets.filter.anyVolume')], ...MIN_VOLUME.map((v): [string, string] => [String(v), `≥ ${this.money(v, { compact: true })}`])], (v) => (this.minVolume = v ? Number(v) : undefined))}
              <button type="button" class="chip" aria-pressed=${this.watchlist ? 'true' : 'false'} @click=${() => (this.watchlist = !this.watchlist)}>★ ${this.t('markets.filter.watchlist')}</button>
              ${this.noLayoutSwitch ? nothing : html`<div class="tabs sm" role="group" aria-label=${this.t('markets.layout')}>
                ${SWITCH_LAYOUTS.map((l) => html`<button type="button" aria-pressed=${this.layout === l ? 'true' : 'false'} @click=${() => this.setLayout(l)}>${this.t(`markets.layout.${l}` as StringKey)}</button>`)}
              </div>`}
              ${this.filtered ? html`<button type="button" class="reset" @click=${() => this.resetFilters()}>${this.t('markets.filter.reset')}</button>` : nothing}
            </div>`}
    </header>`;
  }

  /**
   * Category chips: the partner's own list (`categories`), else the categories with the most open
   * markets; after `category-limit` of them the rest go into a "More" menu. A selected category
   * from the menu stays visible as the menu's value.
   */
  private renderCategoryChips(all: string[]) {
    const chosen = this.topCategories
      ? this.topCategories.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
      : null;
    const top = (chosen ?? all).slice(0, Math.max(1, Math.floor(this.categoryLimit || 6)));
    const rest = all.filter((c) => !top.includes(c));
    const inRest = !!this.category && !top.includes(this.category);
    return html`<div class="chips" role="group" aria-label=${this.t('markets.categories')} part="categories">
      <button type="button" class="chip" aria-pressed=${!this.category ? 'true' : 'false'} @click=${() => (this.category = null)}>${this.t('markets.allCategories')}</button>
      ${top.map((c) => html`<button type="button" class="chip" aria-pressed=${this.category === c ? 'true' : 'false'} @click=${() => (this.category = this.category === c ? null : c)}>${capitalize(c)}</button>`)}
      ${rest.length
        ? html`<select class="chip ${inRest ? 'on' : ''}" part="more-categories" aria-label=${this.t('markets.moreCategories')} @change=${(e: Event) => {
            const v = (e.target as HTMLSelectElement).value;
            this.category = v || null;
          }}>
            <option value="" ?selected=${!inRest}>${this.t('markets.moreCategories')}</option>
            ${rest.map((c) => html`<option value=${c} ?selected=${this.category === c}>${capitalize(c)}</option>`)}
          </select>`
        : nothing}
    </div>`;
  }

  private setLayout(l: Layout): void {
    this.layout = l;
    if (l === 'table' && this.list.state === 'ready') this.follow(this.list.data.markets.filter((m) => m.status === 'open').map((m) => m.marketId));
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
      ${this.layout === 'table' ? this.renderTable(shown) : this.layout === 'carousel' ? this.renderCarousel(shown) : html`<ul part="list" class=${single ? 'single' : ''} style=${this.columns ? `--predyx-columns:${Math.min(6, Math.max(1, Math.floor(this.columns)))}` : ''}>${shown.map((m) => html`<li>${this.card_(m, this.layout === 'list' && this.card === 'default' ? 'row' : this.card)}</li>`)}</ul>`}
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
      if (isVoided(m)) return html`<span class="muted">${this.t('status.voided')}</span>`;
      if (isSettled(m)) return html`<b class="pos">✓ ${winnerOf(m)?.title ?? '—'}</b>`;
      const rows = m.outcomes.map((o) => ({ o, p: p?.outcomes?.find((x) => x.outcomeId === o.outcomeId)?.price ?? null }));
      const top = m.type === 'binary' ? rows[0] : [...rows].sort((a, b) => (b.p ?? -1) - (a.p ?? -1))[0];
      return top ? `${top.o.title} ${this.price(top.p)}` : '—';
    };
    const change = (m: Market) => {
      if (isSettled(m)) return '';
      const p = this.prices.get(m.marketId);
      const first = m.type === 'binary' ? m.outcomes[0]?.outcomeId : [...m.outcomes].sort((a, b) => (p?.outcomes.find((x) => x.outcomeId === b.outcomeId)?.price ?? -1) - (p?.outcomes.find((x) => x.outcomeId === a.outcomeId)?.price ?? -1))[0]?.outcomeId;
      const c = outcomeChange(p?.outcomes.find((x) => x.outcomeId === first));
      if (!c || Math.abs(c.value) < 0.0005) return html`<span class="muted">—</span>`;
      return html`<span class=${c.value > 0 ? 'pos' : 'neg'} title=${this.t(c.period === '1d' ? 'card.changeDay' : 'card.changeHour')}>${c.value > 0 ? '▲' : '▼'} ${this.price(Math.abs(c.value))}</span>`;
    };
    const link = (m: Market) => {
      const select = (e: Event) => {
        if (!this.emit<MarketSelectDetail>('market-select', { marketId: m.marketId, market: m }, true)) e.preventDefault();
      };
      return this.href ? html`<a href=${this.href.replace('{id}', encodeURIComponent(m.marketId))} @click=${select}>${m.title}</a>` : html`<button type="button" @click=${select}>${m.title}</button>`;
    };
    return html`<div class="table-wrap card" style="padding:0"><table part="table">
      <thead><tr><th>${this.t('markets.col.market')}</th><th>${this.t('markets.col.chance')}</th><th class="r">${this.t('markets.col.change')}</th><th class="r">${this.t('markets.col.volume')}</th><th class="r">${this.t('markets.col.traders')}</th><th>${this.t('markets.col.ends')}</th></tr></thead>
      <tbody>
        ${shown.map(
          (m) => html`<tr>
            <td class="t">${m.categories[0] ? html`<span class="tag">${capitalize(m.categories[0])}</span>` : nothing}${link(m)} ${liveStatus(m) !== 'open' ? this.renderStatus(liveStatus(m)) : nothing}</td>
            <td class="num">${lead(m)}</td>
            <td class="r num">${change(m)}</td>
            <td class="r num">${this.money(this.prices.get(m.marketId)?.volumeSats ?? m.volumeSats, { compact: true })}</td>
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
