import { css, html, nothing, type PropertyValues } from 'lit';
import { KitError } from '../core/api.js';
import type { StringKey } from '../core/i18n.js';
import type { FeedMode, PublicTrade } from '../core/stream.js';
import type { Chart, ChartPeriod, Market, OrderBook, Prices } from '../core/types.js';
import { primitives, seriesColor, tokens } from '../styles/shared.js';
import { define, KitElement, type Load } from './base.js';
import type { ChartSeries } from './chart.js';
import './chart.js';
import './trade.js';

const PERIODS: ChartPeriod[] = ['15m', '1d', '1w', '1m', 'all'];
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
 * 1m | all, default 1d), `no-trade`, `no-book`.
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
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.offMode?.();
    if (this.bookTimer) clearTimeout(this.bookTimer);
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
    } else if (changed.has('period') && changed.get('period') !== undefined) {
      void this.loadChart();
    }
    if (changed.has('outcomeId') && changed.get('outcomeId') !== undefined) void this.loadBook();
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
      const [market, prices] = await Promise.all([this.api.market(id), this.api.prices(id).catch(() => null)]);
      if (seq !== this.seq) return;
      this.market = { state: 'ready', data: market };
      this.prices = prices;
      if (!this.outcomeId || !market.outcomes.some((o) => o.outcomeId === this.outcomeId || o.noOutcomeId === this.outcomeId)) {
        this.outcomeId = market.outcomes[0]?.outcomeId;
      }
      this.emit('market-loaded', { market });
      this.feedMode = this.kit.feed.mode;
      this.unsubscribe = this.kit.feed.subscribe(id, (p) => this.onPrices(p), {
        onTrade: (t) => (this.trades = [t, ...this.trades].slice(0, 20)),
        onBook: (b) => {
          if (b.outcomeId === this.outcomeId) this.scheduleBook();
        },
      });
      void this.loadChart();
      void this.loadBook();
    } catch (error) {
      if (seq === this.seq) this.market = { state: 'error', error };
    }
  }

  private async loadChart(): Promise<void> {
    const id = this.marketId;
    if (!id) return;
    const seq = this.seq;
    this.chart = { state: 'loading' };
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

  private async loadBook(quiet = false): Promise<void> {
    const id = this.marketId;
    const oc = this.outcomeId;
    if (!id || !oc || this.noBook) return;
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
    return html`
      <div class="layout ${withTrade ? 'with-trade' : ''}" part="root">
        <div class="main">
          ${this.renderHead(m)} ${this.renderOutcomes(m)} ${this.renderChart(m)} ${this.renderBook(m)} ${this.renderTrades(m)}
          ${m.description
            ? html`<section class="card" aria-labelledby="about"><h3 id="about">${this.t('market.about')}</h3><p class="desc" style="margin-top:8px">${m.description}</p></section>`
            : nothing}
        </div>
        ${withTrade
          ? html`<div class="side">
              <predyx-trade
                part="trade"
                .market=${m}
                .livePrices=${this.prices}
                .outcomeId=${this.outcomeId}
                .locale=${this.locale}
                .baseUrl=${this.baseUrl}
                .theme=${this.theme}
                @predyx-outcome-change=${(e: CustomEvent<{ outcomeId: string }>) => this.selectOutcome(e.detail.outcomeId)}
              ></predyx-trade>
              <slot name="aside"></slot>
            </div>`
          : nothing}
      </div>
    `;
  }

  private renderHead(m: Market) {
    return html`<header class="head">
      ${m.imageUrl ? html`<img src=${m.imageUrl} alt="" />` : html`<slot name="logo"></slot>`}
      <div>
        <h2 part="title">${m.title}</h2>
        <div class="facts">
          ${this.renderStatus(m.status)}
          <span>${this.t('market.volume')}: <span class="num">${this.money(m.volumeSats)}</span></span>
          <span>${this.t('market.traders')}: <span class="num">${m.traderCount}</span></span>
          ${m.endTime ? html`<span>${this.t('market.endTime')}: <time datetime=${m.endTime}>${this.date(m.endTime, true)}</time></span>` : nothing}
          ${m.categories.length ? html`<span>${m.categories.join(' · ')}</span>` : nothing}
        </div>
      </div>
    </header>`;
  }

  private renderOutcomes(m: Market) {
    const selected = m.outcomes.find((o) => o.outcomeId === this.outcomeId || o.noOutcomeId === this.outcomeId)?.outcomeId;
    return html`<fieldset class="outcomes" part="outcomes">
      <legend class="label">${this.t('market.outcomes')}</legend>
      ${m.outcomes.map((o, i) => {
        const won = m.winningOutcomeId === o.outcomeId;
        return html`<label class="oc">
          <input type="radio" name="outcome" .checked=${selected === o.outcomeId} @change=${() => this.selectOutcome(o.outcomeId)} />
          <span class="sw" style="background:${seriesColor(i)}" aria-hidden="true"></span>
          <span class="oc-title">${o.title} ${o.frozen ? html`<span class="badge paused">${this.t('market.frozen')}</span>` : nothing}
            ${won ? html`<span class="badge open">${this.t('market.winner')}</span>` : nothing}</span>
          <span class="oc-price" aria-label="${this.price(this.priceOf(o.outcomeId))} ${this.t('market.chance')}">${m.status === 'resolved' ? this.price(won ? 1 : 0) : this.price(this.priceOf(o.outcomeId))}</span>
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
    const summary = series
      .filter((s) => s.points.length > 1)
      .map((s) => this.t('market.chartSummary', { outcome: s.label, from: this.price(s.points[0]!.p), to: this.price(s.points.at(-1)!.p) }))
      .join('. ');
    const live = this.feedMode;
    return html`<section class="card" aria-labelledby="ch" part="chart">
      <div class="chart-head">
        <div class="row">
          <h3 id="ch">${this.t('market.chart')}</h3>
          ${m.status !== 'resolved' && live !== 'off'
            ? html`<span class="live ${live}" title=${live === 'live' ? '' : this.t('common.delayed')}><span class="dot" aria-hidden="true"></span>${live === 'live' ? this.t('common.live') : this.t('common.delayed')}</span>`
            : nothing}
        </div>
        <div class="tabs" role="group" aria-label=${this.t('market.period')}>
          ${PERIODS.map((p) => html`<button type="button" aria-pressed=${this.period === p ? 'true' : 'false'} @click=${() => (this.period = p)}>${this.t(`market.period.${p}` as StringKey)}</button>`)}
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
    if (this.noBook || m.status === 'resolved') return nothing;
    if (this.book.state === 'ready' && this.book.data === null) return nothing;
    const title = m.outcomes.find((o) => o.outcomeId === this.outcomeId)?.title ?? '';
    const levels = (rows: Array<{ price: number; shares: number }>, cls: string, label: string) =>
      html`<table>
        <caption class="sr-only">${label}</caption>
        <thead><tr><th>${label}</th><th class="r">${this.t('market.shares')}</th></tr></thead>
        <tbody>
          ${rows.length
            ? rows.slice(0, 8).map((r) => html`<tr><td class="num ${cls}">${this.price(r.price)}</td><td class="num r">${this.shares(r.shares)}</td></tr>`)
            : html`<tr><td colspan="2" class="muted small">${this.t('market.bookEmpty')}</td></tr>`}
        </tbody>
      </table>`;
    return html`<section class="card" aria-labelledby="ob" part="orderbook">
      <h3 id="ob" style="margin-bottom:8px">${this.t('market.orderbook')} <span class="muted small">${title}</span></h3>
      ${this.book.state === 'error'
        ? this.renderError(this.book.error, () => void this.loadBook())
        : this.book.state === 'ready' && this.book.data
          ? html`<div class="book">${levels(this.book.data.bids, 'bid', this.t('market.bids'))} ${levels(this.book.data.asks, 'ask', this.t('market.asks'))}</div>`
          : html`<div class="skeleton" style="height:120px" aria-hidden="true"></div>`}
    </section>`;
  }

  private renderTrades(m: Market) {
    if (!this.trades.length) return nothing;
    const name = (id: string) => m.outcomes.find((o) => o.outcomeId === id || o.noOutcomeId === id)?.title ?? '';
    return html`<section class="card" aria-labelledby="rt" part="trades">
      <h3 id="rt" style="margin-bottom:8px">${this.t('market.recentTrades')}</h3>
      <ul class="tr-list" aria-live="polite">
        ${this.trades.slice(0, 8).map(
          (t) => html`<li class="row between">
            <span><span class="${t.side === 'buy' ? 'pos' : 'neg'}">${this.t(t.side === 'buy' ? 'trade.buy' : 'trade.sell')}</span> ${name(t.outcomeId)} · <span class="muted">${t.trader}</span></span>
            <span class="num">${this.shares(t.shares)} @ ${this.price(t.price)}</span>
          </li>`,
        )}
      </ul>
    </section>`;
  }
}

define('predyx-market', PredyxMarket);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-market': PredyxMarket;
  }
}
