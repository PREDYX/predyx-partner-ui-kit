import { css, html, nothing, type PropertyValues } from 'lit';
import { isResolved, isSettled, isVoided, liveStats, liveStatus, settledAt } from '../core/market-state.js';
import { KitError } from '../core/api.js';
import type { StringKey } from '../core/i18n.js';
import { orderEventMarket } from '../core/follow-up.js';
import { marketOf, type SiteEvent } from '../core/site-events.js';
import type { FeedMode, PublicTrade } from '../core/stream.js';
import type { Chart, ChartPeriod, Market, OrderBook, Prices } from '../core/types.js';
import { primitives, seriesColor, tokens } from '../styles/shared.js';
import { capitalize, define, KitElement, type Load } from './base.js';
import type { ChartSeries } from './chart.js';
import './chart.js';
import './trade.js';

const PERIODS: ChartPeriod[] = ['15m', '1d', '1w', '1m', '1y', 'all'];
const MAX_LIVE_POINTS = 500;

export interface OutcomeSelectDetail {
  marketId: string;
  outcomeId: string;
}

/**
 * `<predyx-market market-id="…">`: one market with live outcome prices, a price chart, the order
 * book and (unless `no-trade`) the trade panel next to it.
 *
 * Attributes: `market-id` (required), `outcome-id` (selected outcome), `period` (15m | 1d | 1w |
 * 1m | all, default 1d; a resolved or voided market opens on all), `no-trade`, `no-book`.
 * Events: `predyx-outcome-select` { marketId, outcomeId }, `predyx-market-loaded` { market },
 * plus everything `<predyx-trade>` sends.
 * Slots: `logo`, `aside` (below the trade panel).
 */
export class PredyxMarket extends KitElement {
  static override properties = {
    marketId: { type: String, attribute: 'market-id', reflect: true },
    outcomeId: { type: String, attribute: 'outcome-id' },
    period: { type: String },
    noTrade: { type: Boolean, attribute: 'no-trade' },
    noBook: { type: Boolean, attribute: 'no-book' },
    market: { state: true },
    prices: { state: true },
    chart: { state: true },
    book: { state: true },
    feedMode: { state: true },
    trades: { state: true },
    narrow: { state: true },
    sheetOpen: { state: true },
  };

  declare marketId: string | undefined;
  declare outcomeId: string | undefined;
  declare period: ChartPeriod;
  declare noTrade: boolean;
  declare noBook: boolean;
  declare market: Load<Market>;
  declare prices: Prices | null;
  declare chart: Load<Chart>;
  declare book: Load<OrderBook | null>;
  declare feedMode: FeedMode;
  declare trades: PublicTrade[];
  declare narrow: boolean;
  declare sheetOpen: boolean;
  private seq = 0;
  private unsubscribe: (() => void) | null = null;
  private offMode: (() => void) | null = null;
  private bookTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super();
    this.period = '1d';
    this.noTrade = false;
    this.noBook = false;
    this.market = { state: 'idle' };
    this.prices = null;
    this.chart = { state: 'idle' };
    this.book = { state: 'idle' };
    this.feedMode = 'off';
    this.trades = [];
    this.narrow = false;
    this.sheetOpen = false;
  }

  static override styles = [
    tokens,
    primitives,
    css`
      .layout {
        display: grid;
        gap: calc(var(--p-space) * 2);
        grid-template-columns: minmax(0, 1fr);
      }
      @container (min-width: 860px) {
        .layout.with-trade {
          grid-template-columns: minmax(0, 1fr) 340px;
          align-items: start;
        }
        .side {
          position: sticky;
          top: calc(var(--p-space) * 2);
        }
      }
      .dock {
        position: sticky;
        bottom: 0;
        z-index: 5;
        display: grid;
        grid-auto-flow: column;
        grid-auto-columns: 1fr;
        gap: var(--p-space);
        padding: var(--p-space) 0 calc(var(--p-space) + env(safe-area-inset-bottom, 0px));
        background: linear-gradient(to top, var(--p-bg, #fff) 75%, transparent);
      }
      .dock .btn {
        min-height: 48px;
        display: flex;
        justify-content: space-between;
        gap: var(--p-space);
        font-weight: 600;
      }
      .dock .btn.buy {
        background: var(--p-positive);
        border-color: var(--p-positive);
        color: var(--p-on-positive, #fff);
      }
      .dock .btn.sell {
        background: var(--p-negative);
        border-color: var(--p-negative);
        color: var(--p-on-negative, #fff);
      }
      dialog.sheet {
        margin: auto 0 0 0;
        width: 100%;
        max-width: 100%;
        max-height: 88vh;
        overflow: auto;
        border: 0;
        border-radius: 16px 16px 0 0;
        padding: calc(var(--p-space) * 1.5) var(--p-space) calc(var(--p-space) * 2 + env(safe-area-inset-bottom, 0px));
        background: var(--p-bg, #fff);
        color: inherit;
      }
      dialog.sheet::backdrop {
        background: rgb(0 0 0 / 0.45);
      }
      dialog.sheet {
        box-sizing: border-box;
      }
      dialog.sheet .sheet-head {
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: center;
        margin-bottom: var(--p-space);
      }
      dialog.sheet .grab {
        grid-column: 2;
        width: 40px;
        height: 4px;
        border-radius: 2px;
        background: var(--p-border, #ccc);
      }
      dialog.sheet .sheet-head .btn {
        grid-column: 3;
        justify-self: end;
      }
      dialog.sheet predyx-trade {
        display: block;
        width: 100%;
      }
      .main {
        display: grid;
        gap: calc(var(--p-space) * 2);
        min-width: 0;
      }
      .side {
        display: grid;
        gap: calc(var(--p-space) * 2);
      }
      .head {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: calc(var(--p-space) * 1.5);
        align-items: center;
      }
      .head img {
        width: 64px;
        height: 64px;
        border-radius: var(--p-radius-sm);
        object-fit: cover;
      }
      .head h2 {
        overflow-wrap: anywhere;
      }
      .facts {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 16px;
        font-size: 0.86em;
        color: var(--p-muted);
        margin-top: 4px;
      }
      ::slotted([slot='logo']) {
        max-height: 28px;
        width: auto;
      }
      .outcomes {
        display: grid;
        gap: 6px;
        border: 0;
        margin: 0;
        padding: 0;
      }
      .outcomes legend {
        padding: 0;
        margin-bottom: 6px;
      }
      .oc {
        display: grid;
        grid-template-columns: auto 1fr auto;
        gap: calc(var(--p-space) * 1.25);
        align-items: center;
        padding: calc(var(--p-space) * 1.25) calc(var(--p-space) * 1.5);
        border: 1px solid var(--p-border);
        border-radius: var(--p-radius-sm);
        cursor: pointer;
        background: var(--p-surface);
      }
      .oc:has(input:checked) {
        border-color: var(--p-primary);
        box-shadow: inset 0 0 0 1px var(--p-primary);
      }
      .oc:has(input:focus-visible) {
        outline: 2px solid var(--p-focus);
        outline-offset: 2px;
      }
      .oc input {
        position: absolute;
        opacity: 0;
        pointer-events: none;
      }
      .sw {
        width: 10px;
        height: 10px;
        border-radius: 50%;
      }
      .oc-title {
        font-weight: 600;
        overflow-wrap: anywhere;
      }
      .oc-price {
        font-size: 1.15em;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .oc-price.void {
        color: var(--p-muted);
        font-weight: 500;
      }
      .oc.lost .oc-title {
        color: var(--p-muted);
      }
      .chart-head {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: var(--p-space);
        margin-bottom: var(--p-space);
      }
      .chart-head .tabs {
        min-width: 240px;
      }
      .live {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 0.8em;
        color: var(--p-muted);
      }
      .live .dot {
        background: var(--p-positive);
      }
      .live.polling .dot {
        background: var(--p-warning);
      }
      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 12px;
        font-size: 0.85em;
        margin-top: var(--p-space);
      }
      .legend span {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .book {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: calc(var(--p-space) * 2);
      }
      .ladder td,
      .ladder th {
        padding: 4px 8px;
        font-size: 0.9em;
        border-bottom: 0;
      }
      .ladder tr.lv {
        cursor: pointer;
        background-repeat: no-repeat;
        background-position: right;
        background-size: var(--w) 100%;
      }
      .ladder tr.ask {
        background-image: linear-gradient(color-mix(in srgb, var(--p-negative) 14%, transparent), color-mix(in srgb, var(--p-negative) 14%, transparent));
      }
      .ladder tr.bid {
        background-image: linear-gradient(color-mix(in srgb, var(--p-positive) 14%, transparent), color-mix(in srgb, var(--p-positive) 14%, transparent));
      }
      .ladder tr.lv:hover,
      .ladder tr.lv:focus-visible {
        outline: 1px solid var(--p-border);
      }
      .ladder tr.mid td {
        border-top: 1px solid var(--p-border);
        border-bottom: 1px solid var(--p-border);
        padding: 6px 8px;
      }
      .ladder tr.mid td {
        font-size: 0.85em;
        color: var(--p-muted);
      }
      .ladder tr.mid span + span {
        margin-left: 16px;
      }
      .headline {
        display: inline-flex;
        align-items: baseline;
        gap: 6px;
        margin-left: var(--p-space);
      }
      .headline b {
        font-size: 1.15em;
      }
      .book table td,
      .book table th {
        padding: 4px 6px;
        font-size: 0.9em;
      }
      .bid {
        color: var(--p-positive);
      }
      .ask {
        color: var(--p-negative);
      }
      .desc {
        white-space: pre-line;
        overflow-wrap: anywhere;
      }
      .tr-list {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: 4px;
        font-size: 0.88em;
      }
      .skh {
        height: 64px;
      }
      .skc {
        height: 260px;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    this.offMode = this.kit.feed.onMode((m) => (this.feedMode = m));
    if (this.marketId && this.market.state === 'idle') void this.load();
    this.watchWidth();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.offMode?.();
    if (this.bookTimer) clearTimeout(this.bookTimer);
    this.resizer?.disconnect();
    this.resizer = null;
  }

  protected override onKitChanged(): void {
    super.onKitChanged();
    this.offMode?.();
    this.offMode = this.kit.feed.onMode((m) => (this.feedMode = m));
    void this.load();
  }

  // willUpdate, not updated: state set here is part of this render, not a second update.
  protected override willUpdate(changed: PropertyValues<this>): void {
    super.willUpdate(changed);
    // First id: connectedCallback may already be loading it.
    const fresh = changed.get('marketId') !== undefined || this.market.state === 'idle';
    if (changed.has('marketId') && this.isConnected && changed.get('marketId') !== this.marketId && fresh) {
      void this.load();
    } else if (changed.has('period') && changed.get('period') !== undefined && this.period !== this.chartPeriod) {
      void this.loadChart();
    }
    if (changed.has('outcomeId') && changed.get('outcomeId') !== undefined) void this.loadBook();
  }

  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    if (this.marketId && marketOf(e) === this.marketId) void this.refreshMarket();
  }

  protected override get wantsOwnOrders(): boolean {
    return true;
  }

  /** The user's own order in this market: book, trades, price, volume and traders right away. */
  protected override onOwnOrder(e: Event): void {
    const id = this.marketId;
    const about = orderEventMarket(e);
    if (!id || this.market.state !== 'ready' || (about && about !== id)) return;
    void this.loadBook(true);
    void this.loadTrades(id, this.seq);
    void this.refreshMarket();
    void this.kit.feed.refresh(id);
  }

  protected override get wantsTicks(): boolean {
    return true;
  }

  /** Polling (no live stream): the book and the trades follow the price cadence. */
  protected override onTick(): void {
    const id = this.marketId;
    if (!id || this.market.state !== 'ready' || this.feedMode === 'live' || isSettled(this.market.data)) return;
    void this.loadBook(true);
    void this.loadTrades(id, this.seq);
  }

  /** The market itself again (status, end date, winner), keeping chart and book. */
  private async refreshMarket(): Promise<void> {
    const id = this.marketId;
    if (!id) return;
    try {
      const m = await this.api.market(id);
      if (id === this.marketId) {
        this.market = { state: 'ready', data: m };
        if (isSettled(m)) this.prices = await this.api.prices(id).catch(() => this.prices);
      }
    } catch {
      // keep what is shown
    }
  }

  /** Reloads everything for the current market. */
  async load(): Promise<void> {
    const id = this.marketId;
    const seq = ++this.seq;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.trades = [];
    this.prices = null;
    if (!id) {
      this.market = { state: 'idle' };
      return;
    }
    this.market = { state: 'loading' };
    this.chart = { state: 'loading' };
    try {
      const [market, prices] = await Promise.all([this.api.market(id), this.kit.feed.get(id).catch(() => null)]);
      if (seq !== this.seq) return;
      this.market = { state: 'ready', data: market };
      this.prices = prices;
      if (!this.outcomeId || !market.outcomes.some((o) => o.outcomeId === this.outcomeId || o.noOutcomeId === this.outcomeId)) {
        this.outcomeId = market.outcomes[0]?.outcomeId;
      }
      this.emit('market-loaded', { market });
      // A settled market opens on its whole history (the last day is often empty by then), unless
      // the page or the visitor chose a period.
      if (isSettled(market) && !this.periodChosen && !this.hasAttribute('period')) this.period = 'all';
      this.feedMode = this.kit.feed.mode;
      this.unsubscribe = this.kit.feed.subscribe(id, (p) => this.onPrices(p), {
        onTrade: (t) => (this.trades = [t, ...this.trades].slice(0, 20)),
        onBook: (b) => {
          if (b.outcomeId === this.outcomeId) this.scheduleBook();
        },
      });
      void this.loadChart();
      void this.loadBook();
      void this.loadTrades(id, seq);
    } catch (error) {
      if (seq === this.seq) this.market = { state: 'error', error };
    }
  }

  /** Recent trades from the backend, merged with any that arrived live meanwhile. */
  private async loadTrades(id: string, seq: number): Promise<void> {
    try {
      const r = await this.api.trades(id, 20);
      if (seq !== this.seq) return;
      const seen = new Set(this.trades.map((t) => t.tradeId));
      const merged = [...this.trades, ...(r.trades ?? []).filter((t) => !seen.has(t.tradeId)).map((t) => ({ ...t, marketId: id }))];
      merged.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
      this.trades = merged.slice(0, 20);
    } catch {
      // No trades route on this backend: the list fills from the live stream.
    }
  }

  private async loadChart(): Promise<void> {
    const id = this.marketId;
    if (!id) return;
    const seq = this.seq;
    this.chart = { state: 'loading' };
    this.chartPeriod = this.period;
    try {
      const chart = await this.api.chart(id, this.period);
      if (seq === this.seq) this.chart = { state: 'ready', data: chart };
    } catch (error) {
      if (seq !== this.seq) return;
      // No history for this market (or not offered by the backend): show the empty state.
      if (error instanceof KitError && error.status === 404) this.chart = { state: 'ready', data: { marketId: id, period: this.period, points: [] } };
      else this.chart = { state: 'error', error };
    }
  }

  private scheduleBook(): void {
    if (this.bookTimer) return;
    this.bookTimer = setTimeout(() => {
      this.bookTimer = null;
      void this.loadBook(true);
    }, 500);
  }

  /** Order book only where there is one: clob and hybrid markets. */
  private get hasBook(): boolean {
    return this.market.state !== 'ready' || this.market.data.pricing !== 'lmsr';
  }

  private async loadBook(quiet = false): Promise<void> {
    const id = this.marketId;
    const oc = this.outcomeId;
    if (!id || !oc || this.noBook || !this.hasBook) return;
    const seq = this.seq;
    if (!quiet) this.book = { state: 'loading' };
    try {
      const b = await this.api.orderbook(id, oc);
      if (seq === this.seq && oc === this.outcomeId) this.book = { state: 'ready', data: b };
    } catch (error) {
      if (seq !== this.seq) return;
      // LMSR-only markets and test backends have no book: hide the section.
      if (error instanceof KitError && error.status === 404) this.book = { state: 'ready', data: null };
      else if (!quiet) this.book = { state: 'error', error };
    }
  }

  private onPrices(p: Prices): void {
    this.prices = p;
    // Extend the chart with live ticks so it moves between reloads.
    if (this.chart.state !== 'ready') return;
    const t = Math.floor((p.updatedAt ? new Date(p.updatedAt).getTime() : Date.now()) / 1000);
    const points = [...this.chart.data.points];
    for (const o of p.outcomes) {
      if (o.price === null) continue;
      const last = [...points].reverse().find((x) => x.outcomeId === o.outcomeId);
      if (last && (last.time >= t || last.price === o.price)) continue;
      points.push({ outcomeId: o.outcomeId, time: t, price: o.price });
    }
    if (points.length > this.chart.data.points.length) {
      this.chart = { state: 'ready', data: { ...this.chart.data, points: points.slice(-MAX_LIVE_POINTS * Math.max(1, p.outcomes.length)) } };
    }
  }

  /** The period the chart shows or is loading (a period change loads it once). */
  private chartPeriod: ChartPeriod | null = null;
  /** The visitor picked a period: a settled market does not switch it to all. */
  private periodChosen = false;

  /**
   * A resolved market's chart ends on the result: one last point per outcome at the resolution
   * (the winner at 1, the others at 0), after the last trade. A voided market keeps its history.
   */
  private endOnResult(m: Market, series: ChartSeries[]): void {
    if (!isResolved(m)) return;
    const last = Math.max(0, ...series.map((s) => s.points.at(-1)?.t ?? 0));
    if (!last) return;
    const now = Math.floor(Date.now() / 1000);
    const at = Math.floor(new Date(settledAt(m) ?? '').getTime() / 1000);
    const end = Math.max(last + 1, Number.isFinite(at) && at <= now ? at : now);
    for (const s of series) if (s.points.length) s.points.push({ t: end, p: s.id === m.winningOutcomeId ? 1 : 0 });
  }

  private priceOf(outcomeId: string): number | null {
    return this.prices?.outcomes.find((o) => o.outcomeId === outcomeId)?.price ?? null;
  }

  private selectOutcome(outcomeId: string): void {
    if (outcomeId === this.outcomeId) return;
    this.outcomeId = outcomeId;
    if (this.marketId) this.emit<OutcomeSelectDetail>('outcome-select', { marketId: this.marketId, outcomeId });
  }

  override render() {
    if (!this.marketId) return html`<div class="state">${this.t('market.select')}</div>`;
    if (this.market.state === 'error') return this.renderError(this.market.error, () => void this.load());
    if (this.market.state !== 'ready') {
      return html`<div class="layout" aria-busy="true">
        <div class="main">
          <div class="skeleton skh"></div>
          <div class="skeleton skc"></div>
        </div>
        <span class="sr-only" role="status">${this.t('common.loading')}</span>
      </div>`;
    }
    const m = this.market.data;
    const withTrade = !this.noTrade;
    const trade = html`<predyx-trade
      part="trade"
      .market=${m}
      .livePrices=${this.prices}
      .outcomeId=${this.outcomeId}
      .locale=${this.locale}
      .baseUrl=${this.baseUrl}
      .theme=${this.theme}
      @predyx-outcome-change=${(e: CustomEvent<{ outcomeId: string }>) => this.selectOutcome(e.detail.outcomeId)}
      @predyx-order-placed=${() => this.closeSheet()}
    ></predyx-trade>`;
    // Narrow (a phone): the trade panel is not buried below the page. A bar stays at the bottom
    // with the outcomes and their prices; a tap opens the panel as a sheet from the bottom.
    const narrow = withTrade && this.narrow;
    return html`
      <div class="layout ${withTrade && !narrow ? 'with-trade' : ''}" part="root">
        <div class="main">
          ${this.renderHead(m)} ${this.renderOutcomes(m)} ${this.renderChart(m)} ${this.renderBook(m)} ${this.renderTrades(m)}
          ${this.renderAbout(m)}
        </div>
        ${withTrade && !narrow ? html`<div class="side">${trade}<slot name="aside"></slot></div>` : nothing}
        ${narrow ? this.renderDock(m) : nothing}
      </div>
      ${narrow
        ? html`<dialog class="sheet" part="trade-sheet" aria-label=${this.t('trade.title')} @close=${() => (this.sheetOpen = false)} @click=${(e: Event) => e.target === e.currentTarget && this.closeSheet()}>
            <div class="sheet-head"><span class="grab" aria-hidden="true"></span><button type="button" class="btn sm" @click=${() => this.closeSheet()}>${this.t('common.close')}</button></div>
            ${trade}
          </dialog>`
        : nothing}
    `;
  }

  /** The bottom bar on a phone: one button per outcome (binary: Yes / No) with its price. */
  private renderDock(m: Market) {
    // Settled: one button that opens the result (what was held, paid or refunded) in the sheet.
    if (isSettled(m)) {
      return html`<div class="dock" part="trade-dock">
        <button type="button" class="btn" @click=${() => this.openSheet()}>${this.renderStatus(liveStatus(m))}</button>
      </div>`;
    }
    const open = liveStatus(m) === 'open';
    const sel = m.outcomes.find((o) => o.outcomeId === this.outcomeId) ?? m.outcomes[0];
    const choices =
      m.type === 'binary'
        ? m.outcomes.slice(0, 2).map((o, i) => ({ id: o.outcomeId, label: o.title, price: this.priceOf(o.outcomeId), cls: i === 0 ? 'buy' : 'sell' }))
        : sel
          ? [
              { id: sel.outcomeId, label: `${sel.title} · ${this.t('common.yes')}`, price: this.priceOf(sel.outcomeId), cls: 'buy' },
              ...(sel.noOutcomeId ? [{ id: sel.noOutcomeId, label: `${this.t('common.no')}`, price: this.noPriceOf(sel.outcomeId), cls: 'sell' }] : []),
            ]
          : [];
    return html`<div class="dock" part="trade-dock">
      ${choices.map(
        (c) => html`<button type="button" class="btn ${c.cls}" ?disabled=${!open} @click=${() => this.openSheet(c.id)}>
          <span>${c.label}</span><b class="num">${this.price(c.price)}</b>
        </button>`,
      )}
    </div>`;
  }

  private noPriceOf(outcomeId: string): number | null {
    const row = this.prices?.outcomes?.find((o) => o.outcomeId === outcomeId);
    return row?.noPrice ?? (row?.price != null ? 1 - row.price : null);
  }

  private openSheet(outcomeId?: string, side: 'buy' | 'sell' = 'buy'): void {
    if (outcomeId) this.selectOutcome(outcomeId);
    const dlg = (this.renderRoot as ShadowRoot).querySelector<HTMLDialogElement>('dialog.sheet');
    const trade = dlg?.querySelector('predyx-trade');
    if (trade && trade.side !== side) trade.side = side;
    if (dlg && !dlg.open) {
      dlg.showModal();
      this.sheetOpen = true;
    }
  }

  private closeSheet(): void {
    const dlg = (this.renderRoot as ShadowRoot).querySelector<HTMLDialogElement>('dialog.sheet');
    if (dlg?.open) dlg.close();
    this.sheetOpen = false;
  }

  private resizer: ResizeObserver | null = null;

  /** Narrow layout below 860 px of the element's own width (same breakpoint as the two columns). */
  private watchWidth(): void {
    if (this.resizer || typeof ResizeObserver === 'undefined') return;
    this.resizer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? this.clientWidth;
      const narrow = w > 0 && w < 860;
      if (narrow !== this.narrow) {
        if (!narrow) this.closeSheet();
        this.narrow = narrow;
      }
    });
    this.resizer.observe(this);
  }

  private renderHead(m: Market) {
    return html`<header class="head">
      ${m.imageUrl ? html`<img src=${m.imageUrl} alt="" />` : html`<slot name="logo"></slot>`}
      <div>
        <h2 part="title">${m.title}</h2>
        <div class="facts">
          ${this.renderStatus(liveStatus(m))}
          <span>${this.t('market.volume')}: <span class="num">${this.money(liveStats(m, this.prices).volumeSats)}</span></span>
          <span>${this.t('market.traders')}: <span class="num">${liveStats(m, this.prices).traderCount}</span></span>
          ${isSettled(m)
            ? settledAt(m)
              ? html`<span>${this.t('market.settledOn', { date: this.date(settledAt(m)!) })}</span>`
              : nothing
            : m.endTime
            ? html`<span title=${this.date(m.endTime, true)}>${new Date(m.endTime).getTime() > Date.now() ? this.t('market.endsIn', { when: this.relative(m.endTime) }) : html`${this.t('market.endTime')}: <time datetime=${m.endTime}>${this.date(m.endTime, true)}</time>`}</span>`
            : nothing}
          <span>${this.t('market.pricing')}: ${this.t(`market.pricing.${m.pricing}` as StringKey)}</span>
          ${m.categories.length ? html`<span>${m.categories.map(capitalize).join(' · ')}</span>` : nothing}
        </div>
      </div>
    </header>`;
  }

  private renderOutcomes(m: Market) {
    const selected = m.outcomes.find((o) => o.outcomeId === this.outcomeId || o.noOutcomeId === this.outcomeId)?.outcomeId;
    return html`<fieldset class="outcomes" part="outcomes">
      <legend class="label">${this.t('market.outcomes')}</legend>
      ${m.outcomes.map((o, i) => {
        const resolved = isResolved(m);
        const won = resolved && m.winningOutcomeId === o.outcomeId;
        // resolved: the final prices (1 and 0); voided: the last prices, greyed out
        const shown = resolved ? (won ? 1 : 0) : this.priceOf(o.outcomeId);
        return html`<label class="oc ${resolved && !won ? 'lost' : ''}">
          <input type="radio" name="outcome" .checked=${selected === o.outcomeId} @change=${() => this.selectOutcome(o.outcomeId)} />
          <span class="sw" style="background:${seriesColor(i)}" aria-hidden="true"></span>
          <span class="oc-title">${o.title} ${o.frozen && !isSettled(m) ? html`<span class="badge paused">${this.t('market.frozen')}</span>` : nothing}
            ${won ? html`<span class="badge open">${this.t('market.winner')}</span>` : nothing}</span>
          <span class="oc-price ${isVoided(m) ? 'void' : ''}" aria-label="${this.price(shown)} ${this.t('market.chance')}">${this.price(shown)}</span>
        </label>`;
      })}
    </fieldset>`;
  }

  private renderChart(m: Market) {
    const series: ChartSeries[] =
      this.chart.state === 'ready'
        ? m.outcomes.map((o, i) => ({
            id: o.outcomeId,
            label: o.title,
            color: seriesColor(i),
            points: (this.chart as { data: Chart }).data.points.filter((p) => p.outcomeId === o.outcomeId).map((p) => ({ t: p.time, p: p.close ?? p.price })).sort((a, b) => a.t - b.t),
          }))
        : [];
    this.endOnResult(m, series);
    const summary = series
      .filter((s) => s.points.length > 1)
      .map((s) => this.t('market.chartSummary', { outcome: s.label, from: this.price(s.points[0]!.p), to: this.price(s.points.at(-1)!.p) }))
      .join('. ');
    const live = this.feedMode;
    return html`<section class="card" aria-labelledby="ch" part="chart">
      <div class="chart-head">
        <div class="row">
          <h3 id="ch">${this.t('market.chart')}</h3>
          ${this.renderHeadline(m, series)}
          ${!isSettled(m) && live !== 'off'
            ? html`<span class="live ${live}" title=${live === 'live' ? '' : this.t('common.delayed')}><span class="dot" aria-hidden="true"></span>${live === 'live' ? this.t('common.live') : this.t('common.delayed')}</span>`
            : nothing}
        </div>
        <div class="tabs" role="group" aria-label=${this.t('market.period')}>
          ${PERIODS.map((p) => html`<button type="button" aria-pressed=${this.period === p ? 'true' : 'false'} @click=${() => ((this.periodChosen = true), (this.period = p))}>${this.t(`market.period.${p}` as StringKey)}</button>`)}
        </div>
      </div>
      ${this.chart.state === 'error'
        ? this.renderError(this.chart.error, () => void this.loadChart())
        : this.chart.state === 'ready'
          ? html`<predyx-chart .series=${series} .locale=${this.loc} .priceFormat=${this.kit.priceFormat} .label=${summary || this.t('market.chartEmpty')} .emptyText=${this.t('market.chartEmpty')}></predyx-chart>
              ${series.length > 1 && series.some((s) => s.points.length)
                ? html`<div class="legend" aria-hidden="true">${series.map((s) => html`<span><span class="sw" style="background:${s.color}"></span>${s.label}</span>`)}</div>`
                : nothing}`
          : html`<div class="skeleton skc" aria-hidden="true"></div>`}
    </section>`;
  }

  private renderBook(m: Market) {
    // A pure LMSR market has no order book (Predyx shows only its trade history there).
    if (this.noBook || !this.hasBook || isSettled(m)) return nothing;
    if (this.book.state === 'ready' && this.book.data === null) return nothing;
    const title = m.outcomes.find((o) => o.outcomeId === this.outcomeId)?.title ?? m.outcomes.find((o) => o.noOutcomeId === this.outcomeId)?.title ?? '';
    return html`<section class="card" aria-labelledby="ob" part="orderbook">
      <h3 id="ob" style="margin-bottom:8px">${this.t('market.orderbook')} <span class="muted small">${title}</span></h3>
      ${this.book.state === 'error'
        ? this.renderError(this.book.error, () => void this.loadBook())
        : this.book.state === 'ready' && this.book.data
          ? this.renderLadder(m, this.book.data)
          : html`<div class="skeleton" style="height:120px" aria-hidden="true"></div>`}
    </section>`;
  }

  /** The selected outcome's price and its change over the chart period. */
  private renderHeadline(m: Market, series: ChartSeries[]) {
    if (isSettled(m)) return nothing;
    const id = m.outcomes.find((o) => o.outcomeId === this.outcomeId || o.noOutcomeId === this.outcomeId)?.outcomeId ?? m.outcomes[0]?.outcomeId;
    const s = series.find((x) => x.id === id);
    const now = id ? this.priceOf(id) : null;
    if (now === null) return nothing;
    const first = s?.points[0]?.p;
    const d = first === undefined ? null : now - first;
    return html`<span class="headline" part="headline"><b class="num">${this.price(now)}</b> <span class="muted small">${s?.label ?? ''}</span>
      ${d !== null && Math.abs(d) >= 0.0005 ? html`<span class="num small ${d > 0 ? 'pos' : 'neg'}">${this.t('market.change', { change: `${d > 0 ? '▲' : '▼'} ${this.price(Math.abs(d))}` })}</span>` : nothing}</span>`;
  }

  /** Asks above, bids below, spread and last price between; totals and depth bars; a click prefills a limit order. */
  private renderLadder(m: Market, b: OrderBook) {
    const asks = [...b.asks].sort((x, y) => x.price - y.price).slice(0, 8);
    const bids = [...b.bids].sort((x, y) => y.price - x.price).slice(0, 8);
    const cum = (rows: Array<{ price: number; shares: number }>) => {
      let n = 0;
      return rows.map((r) => ({ ...r, total: (n += r.shares * r.price) }));
    };
    const a = cum(asks);
    const bb = cum(bids);
    const max = Math.max(1, a.at(-1)?.total ?? 0, bb.at(-1)?.total ?? 0);
    const spread = asks[0] && bids[0] ? asks[0].price - bids[0].price : null;
    const last = this.trades.find((t) => t.outcomeId === this.outcomeId)?.price ?? (this.outcomeId ? this.priceOf(this.outcomeId) : null);
    const open = liveStatus(m) === 'open' && !this.noTrade;
    const row = (r: { price: number; shares: number; total: number }, side: 'ask' | 'bid') => html`<tr
      class="lv ${side}"
      style="--w:${Math.round((r.total / max) * 100)}%"
      tabindex=${open ? '0' : '-1'}
      @click=${() => open && this.pickLevel(r.price, side)}
      @keydown=${(e: KeyboardEvent) => open && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), this.pickLevel(r.price, side))}
    >
      <td class="num ${side === 'ask' ? 'neg' : 'pos'}">${this.price(r.price)}</td><td class="num r">${this.shares(r.shares)}</td><td class="num r muted">${this.money(Math.round(r.total))}</td>
    </tr>`;
    return html`<div class="ladder">
      <table>
        <caption class="sr-only">${this.t('market.orderbook')}</caption>
        <thead><tr><th>${this.t('market.price')}</th><th class="r">${this.t('market.shares')}</th><th class="r">${this.t('market.total')}</th></tr></thead>
        <tbody>
          ${a.length ? [...a].reverse().map((r) => row(r, 'ask')) : html`<tr><td colspan="3" class="muted small">${this.t('market.asks')}: ${this.t('market.bookEmpty')}</td></tr>`}
          <tr class="mid"><td colspan="3"><span>${this.t('market.last')} <b class="num">${this.price(last)}</b></span><span>${this.t('market.spread')} <b class="num">${spread === null ? '—' : this.price(spread)}</b></span></td></tr>
          ${bb.length ? bb.map((r) => row(r, 'bid')) : html`<tr><td colspan="3" class="muted small">${this.t('market.bids')}: ${this.t('market.bookEmpty')}</td></tr>`}
        </tbody>
      </table>
      ${open && (a.length || bb.length) ? html`<p class="muted small" style="margin-top:6px">${this.t('market.bookHint')}</p>` : nothing}
    </div>`;
  }

  /** Book level picked: a limit order at that price in the trade panel (buy at an ask, sell at a bid). */
  private pickLevel(price: number, side: 'ask' | 'bid'): void {
    const detail = { marketId: this.marketId!, outcomeId: this.outcomeId!, price, side: side === 'ask' ? 'buy' : 'sell' } as const;
    if (!this.emit('book-select', detail, true)) return;
    if (this.narrow) this.openSheet(undefined, detail.side);
    (this.renderRoot as ShadowRoot).querySelector('predyx-trade')?.prefill({ side: detail.side, price });
  }

  private renderAbout(m: Market) {
    const f = m.fees;
    const pct = (bps: number | undefined) => (bps === undefined ? '—' : `${(bps / 100).toLocaleString(this.loc, { maximumFractionDigits: 2 })}%`);
    return html`<section class="card" aria-labelledby="about" part="about"><h3 id="about">${this.t('market.about')}</h3>
      ${m.description ? html`<p class="desc" style="margin-top:8px">${m.description}</p>` : nothing}
      <p class="muted small" style="margin-top:8px">${this.t('market.fees')}: ${this.t('market.fees.text', { buy: pct(f?.buyBps), sell: pct(f?.sellBps), win: pct(f?.winBps) })} · ${this.t('market.pricing')}: ${this.t(`market.pricing.${m.pricing}` as StringKey)}</p>
    </section>`;
  }

  /** What a trade moved: the stake paid on a buy (rounded up), the proceeds of a sale (rounded down). */
  private paid(t: PublicTrade) {
    const sats = t.side === 'buy' ? (t.stakeSats ?? t.amountSats) : (t.proceedsSats ?? t.amountSats);
    return sats && /^\d+$/.test(String(sats)) ? html` · ${this.money(String(sats), { round: t.side === 'buy' ? 'up' : 'down' })}` : nothing;
  }

  private renderTrades(m: Market) {
    if (m.status === 'pending') return nothing;
    const name = (id: string) => m.outcomes.find((o) => o.outcomeId === id || o.noOutcomeId === id)?.title ?? '';
    return html`<section class="card" aria-labelledby="rt" part="trades">
      <h3 id="rt" style="margin-bottom:8px">${this.t('market.recentTrades')}</h3>
      ${this.trades.length
        ? html`<ul class="tr-list" aria-live="polite">
            ${this.trades.slice(0, 12).map(
              (t) => html`<li class="row between">
                <span><span class="${t.side === 'buy' ? 'pos' : 'neg'}">${this.t(t.side === 'buy' ? 'trade.buy' : 'trade.sell')}</span> ${name(t.outcomeId)} · <span class="muted">${t.trader}</span></span>
                <span class="num">${this.shares(t.shares)} @ ${this.price(t.price)}${this.paid(t)} <span class="muted small">${this.relative(t.at)}</span></span>
              </li>`,
            )}
          </ul>`
        : html`<p class="muted small">${this.t('market.noTrades')}</p>`}
    </section>`;
  }
}

define('predyx-market', PredyxMarket);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-market': PredyxMarket;
  }
}
