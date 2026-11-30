import { css, html, nothing, svg } from 'lit';
import { isResolved, isSettled, isVoided, liveStats, liveStatus, outcomeChange, settledAt, winnerOf } from '../core/market-state.js';
import { marketOf, type SiteEvent } from '../core/site-events.js';
import type { Market, Prices } from '../core/types.js';
import { watchlist } from '../core/watchlist.js';
import { primitives, seriesColor, tokens } from '../styles/shared.js';
import { capitalize, define, KitElement, type Load } from './base.js';
import type { OutcomeSelectDetail } from './market.js';
import type { MarketSelectDetail } from './markets.js';
import './trade.js';

export type CardVariant = 'default' | 'quick' | 'spark' | 'featured' | 'row';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * `<predyx-market-card>`: one market as a card, with live prices.
 *
 * Variants (`variant`):
 *   - `default`: for a yes/no market the chance of the first outcome (with its change over the
 *     last day), the outcomes with bars, traders and end date;
 *   - `quick`: a yes/no market as a one-tap pick, prices on the buttons;
 *   - `spark`: like `quick`, with the chance, its change and the last day's price line;
 *   - `featured`: a large hero card with outcome bars and a Trade button;
 *   - `row`: one line for a list (`<predyx-markets layout="list">`): title, chance and its
 *     change, Yes / No buttons (the leading outcome for a multi-outcome market), volume.
 *
 * Every variant shows the price change (last day, else last hour) unless `no-change` is set.
 *
 * Every card shows one badge when it applies: resolved, closed / paused, a countdown in the last
 * 24 hours, "N days left" in the last week, or "New" in its first week. Ended markets show the
 * winner (or "voided") instead of the picks. A bookmark adds the market to the visitor's
 * watchlist (this browser; `no-watch` hides it).
 *
 * Attributes: `market-id` (the card loads the market), `variant`, `href` (link template such as
 * `/markets/{id}`), `outcome-href` (link template for an outcome button, `{id}` and `{outcome}`;
 * default: `href` plus `?outcome={outcome}`), `quick-trade` (an outcome button opens the trade
 * panel in a dialog instead of following the link), `max-outcomes` (bars shown, default 3; 4 for
 * featured), `no-watch`, `no-change`. Properties: `market` and `prices` (skip the fetches when the
 * page has them).
 * Events: `predyx-market-select` { marketId, market }, `predyx-outcome-select` { marketId,
 * outcomeId } (both cancelable), plus everything `<predyx-trade>` sends from the dialog.
 */
export class PredyxMarketCard extends KitElement {
  static override properties = {
    marketId: { type: String, attribute: 'market-id' },
    variant: { type: String, reflect: true },
    href: { type: String },
    outcomeHref: { type: String, attribute: 'outcome-href' },
    quickTrade: { type: Boolean, attribute: 'quick-trade' },
    maxOutcomes: { type: Number, attribute: 'max-outcomes' },
    noWatch: { type: Boolean, attribute: 'no-watch' },
    noChange: { type: Boolean, attribute: 'no-change' },
    market: { attribute: false },
    prices: { attribute: false },
    loaded: { state: true },
    livePrices: { state: true },
    spark: { state: true },
    watched: { state: true },
    tradeOutcome: { state: true },
  };

  declare marketId: string | undefined;
  declare variant: CardVariant;
  declare href: string | undefined;
  declare outcomeHref: string | undefined;
  declare quickTrade: boolean;
  declare maxOutcomes: number | undefined;
  declare noWatch: boolean;
  declare noChange: boolean;
  declare market: Market | undefined;
  declare prices: Prices | undefined;
  declare loaded: Load<Market>;
  declare livePrices: Prices | null;
  declare spark: number[] | null;
  declare watched: boolean;
  declare tradeOutcome: string | null;
  private unsubscribe: (() => void) | null = null;
  private offWatch: (() => void) | null = null;
  private subscribedTo: string | null = null;
  private sparkFor: string | null = null;
  private seen: IntersectionObserver | null = null;

  /** Runs once the card is (nearly) on screen: a long list does not read a chart per card up front. */
  private whenVisible(fn: () => void): void {
    this.seen?.disconnect();
    if (typeof IntersectionObserver === 'undefined') return fn();
    this.seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      this.seen?.disconnect();
      this.seen = null;
      fn();
    }, { rootMargin: '200px' });
    this.seen.observe(this);
  }
  private clock: ReturnType<typeof setInterval> | null = null;
  private seq = 0;

  constructor() {
    super();
    this.variant = 'default';
    this.quickTrade = false;
    this.noWatch = false;
    this.noChange = false;
    this.loaded = { state: 'idle' };
    this.livePrices = null;
    this.spark = null;
    this.watched = false;
    this.tradeOutcome = null;
  }

  static override styles = [
    tokens,
    primitives,
    css`
      :host {
        height: 100%;
      }
      .c {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: calc(var(--p-space) * 1.5);
        height: 100%;
        transition: border-color 0.15s;
      }
      .c:hover {
        border-color: color-mix(in srgb, var(--p-muted) 45%, var(--p-border));
      }
      .meta {
        display: flex;
        align-items: center;
        gap: 8px;
        font-family: var(--p-font-mono);
        font-size: 0.78em;
        color: var(--p-muted);
        min-height: 22px;
      }
      .meta .sp {
        flex: 1;
      }
      .meta > * {
        white-space: nowrap;
      }
      .tag {
        font-weight: 600;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        overflow: hidden;
        text-overflow: ellipsis;
        min-width: 0;
      }
      .chip {
        font-family: var(--p-font);
        font-size: 0.92em;
        font-weight: 600;
        padding: 1px 7px;
        border-radius: 999px;
        background: var(--p-surface-alt);
        color: var(--p-muted);
        white-space: nowrap;
      }
      .chip.new {
        color: var(--p-primary);
      }
      .chip.urgent {
        color: var(--p-negative);
        background: color-mix(in srgb, var(--p-negative) 14%, transparent);
      }
      .chip.soon {
        color: var(--p-warning);
      }
      .watch {
        all: unset;
        cursor: pointer;
        display: inline-flex;
        padding: 2px;
        border-radius: 4px;
        color: var(--p-muted);
      }
      .watch:hover,
      .watch[aria-pressed='true'] {
        color: var(--p-warning);
      }
      .watch:focus-visible {
        outline: 2px solid var(--p-focus);
      }
      .title {
        all: unset;
        cursor: pointer;
        font-weight: 650;
        line-height: 1.35;
        overflow-wrap: anywhere;
        color: var(--p-text);
      }
      .title:focus-visible {
        outline: 2px solid var(--p-focus);
        outline-offset: 2px;
        border-radius: 2px;
      }
      :host([variant='quick']) .title {
        min-height: 2.7em;
      }
      .chance {
        display: flex;
        align-items: baseline;
        gap: 8px;
        flex-wrap: wrap;
      }
      .chance .big {
        font-family: var(--p-font-mono);
        font-size: 1.6em;
        font-weight: 600;
        line-height: 1;
      }
      .chance .lbl {
        font-size: 0.85em;
        color: var(--p-muted);
      }
      .delta {
        font-family: var(--p-font-mono);
        font-size: 0.82em;
        font-weight: 600;
      }
      .bars {
        display: grid;
        gap: 9px;
      }
      .bar-row {
        display: grid;
        grid-template-columns: minmax(64px, 34%) 1fr auto;
        align-items: center;
        gap: 10px;
        font-size: 0.9em;
      }
      .bar-row .n {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .track {
        height: 5px;
        border-radius: 2px;
        background: var(--p-surface-alt);
        overflow: hidden;
      }
      .track span {
        display: block;
        height: 100%;
        transition: width 0.4s;
      }
      .bars.void .n,
      .bars.void .p {
        color: var(--p-muted);
      }
      .bars.void .track span {
        background: var(--p-muted) !important;
        opacity: 0.45;
      }
      .bar-row .p {
        font-family: var(--p-font-mono);
        font-weight: 600;
        min-width: 3.2em;
        text-align: right;
      }
      .bar-row.other .n,
      .bar-row.other .p {
        color: var(--p-muted);
      }
      .win {
        color: var(--p-positive);
        font-weight: 700;
      }
      .yn {
        display: flex;
        gap: 6px;
        margin-top: auto;
      }
      .yn a,
      .yn button,
      .yn span {
        all: unset;
        box-sizing: border-box;
        flex: 1;
        min-width: 0;
        text-align: center;
        cursor: pointer;
        padding: 8px 4px;
        border-radius: calc(var(--p-radius) * 0.6);
        font-family: var(--p-font-mono);
        font-weight: 600;
        font-size: 0.92em;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .yn .y {
        color: var(--p-positive);
        background: color-mix(in srgb, var(--p-positive) 12%, transparent);
      }
      .yn .y:hover {
        background: color-mix(in srgb, var(--p-positive) 22%, transparent);
      }
      .yn .n {
        color: var(--p-negative);
        background: color-mix(in srgb, var(--p-negative) 12%, transparent);
      }
      .yn .n:hover {
        background: color-mix(in srgb, var(--p-negative) 22%, transparent);
      }
      .yn [aria-disabled='true'] {
        opacity: 0.5;
        cursor: default;
      }
      .yn :focus-visible {
        outline: 2px solid var(--p-focus);
        outline-offset: 2px;
      }
      .ended {
        margin-top: auto;
        padding: 10px 12px;
        border-radius: calc(var(--p-radius) * 0.6);
        background: var(--p-surface-alt);
        font-size: 0.9em;
      }
      .ended b {
        color: var(--p-positive);
      }
      .spark {
        width: 100%;
        height: 40px;
        display: block;
      }
      .foot {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 12px;
        font-size: 0.82em;
        color: var(--p-muted);
        margin-top: auto;
      }
      /* featured */
      :host([variant='featured']) .c {
        padding: calc(var(--p-space) * 3.5);
        gap: calc(var(--p-space) * 2.25);
        min-height: 320px;
      }
      .flag {
        background: var(--p-negative);
        color: #fff;
        font-family: var(--p-font);
        font-size: 0.75em;
        font-weight: 700;
        letter-spacing: 0.08em;
        padding: 3px 8px;
        border-radius: 4px;
        text-transform: uppercase;
      }
      .hero-meta {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
        font-family: var(--p-font-mono);
        font-size: 0.85em;
        color: var(--p-muted);
        text-transform: uppercase;
      }
      :host([variant='featured']) .title {
        font-size: 2.1em;
        line-height: 1.15;
        letter-spacing: -0.02em;
        font-weight: 700;
        max-width: 620px;
      }
      :host([variant='featured']) .bars {
        gap: 10px;
        max-width: 560px;
      }
      :host([variant='featured']) .bar-row {
        grid-template-columns: minmax(80px, 26%) 1fr auto;
        font-size: 0.97em;
      }
      :host([variant='featured']) .track {
        height: 6px;
      }
      .actions {
        display: flex;
        gap: var(--p-space);
        margin-top: auto;
        align-items: center;
      }
      @container (max-width: 420px) {
        :host([variant='featured']) .c {
          padding: calc(var(--p-space) * 2.5);
        }
        :host([variant='featured']) .title {
          font-size: 1.6em;
        }
      }
      /* row (list layout) */
      :host([variant='row']) {
        height: auto;
      }
      .row-card {
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--p-space) calc(var(--p-space) * 2);
        padding-top: calc(var(--p-space) * 1.25);
        padding-bottom: calc(var(--p-space) * 1.25);
      }
      .row-main {
        flex: 1 1 280px;
        min-width: 0;
        display: grid;
        gap: 4px;
      }
      .row-chance {
        display: grid;
        grid-template-columns: auto auto;
        align-items: baseline;
        column-gap: 8px;
        min-width: 7.5em;
      }
      .row-chance .big {
        font-family: var(--p-font-mono);
        font-size: 1.35em;
        font-weight: 600;
      }
      .row-chance .lbl {
        grid-column: 1 / -1;
        grid-row: 2;
        font-size: 0.8em;
        color: var(--p-muted);
        max-width: 14em;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .row-yn {
        flex: 0 1 230px;
        margin-top: 0;
      }
      .row-card .ended {
        margin-top: 0;
        flex: 0 1 260px;
      }
      .bar-row .p .delta {
        margin-left: 6px;
        font-size: 0.78em;
      }
      .sk {
        height: 100%;
        min-height: 150px;
      }
      :host([variant='row']) .sk {
        min-height: 72px;
      }
      dialog {
        padding: 0;
        border: 1px solid var(--p-border);
        border-radius: var(--p-radius);
        background: var(--p-bg);
        color: var(--p-text);
        width: min(420px, 94vw);
        max-height: 92vh;
      }
      dialog::backdrop {
        background: rgb(0 0 0 / 0.55);
      }
      .dlg-head {
        display: flex;
        align-items: start;
        gap: var(--p-space);
        padding: calc(var(--p-space) * 1.5) calc(var(--p-space) * 2) 0;
      }
      .dlg-head h3 {
        flex: 1;
        font-size: 1em;
      }
      .dlg-body {
        padding: calc(var(--p-space) * 1.5);
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    this.watched = false;
    this.offWatch = watchlist.on(() => this.syncWatched());
    // Countdown badges tick once a minute.
    this.clock = setInterval(() => this.requestUpdate(), 60_000);
    void this.load();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.seen?.disconnect();
    this.seen = null;
    this.stopLive();
    this.offWatch?.();
    if (this.clock) clearInterval(this.clock);
  }

  protected override onKitChanged(): void {
    super.onKitChanged();
    this.stopLive();
    void this.load();
  }

  protected override willUpdate(changed: Map<string, unknown>): void {
    super.willUpdate(changed);
    if ((changed.has('marketId') && changed.get('marketId') !== undefined) || (changed.has('market') && changed.get('market') !== undefined)) void this.load();
    if (changed.has('prices') && this.prices) this.livePrices = this.prices;
  }

  /** The market shown: the `market` property, else the one loaded for `market-id`. */
  private get m(): Market | null {
    return this.market ?? (this.loaded.state === 'ready' ? this.loaded.data : null);
  }

  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    // A card from a property is refreshed by whoever set it (e.g. <predyx-markets>).
    if (!this.market && this.marketId && marketOf(e) === this.marketId) void this.load();
  }

  private syncWatched(): void {
    const m = this.m;
    this.watched = !!m && watchlist.has(m.marketId);
  }

  private async load(): Promise<void> {
    const seq = ++this.seq;
    if (!this.market && this.marketId) {
      this.loaded = { state: 'loading' };
      try {
        const m = await this.api.market(this.marketId);
        if (seq !== this.seq) return;
        this.loaded = { state: 'ready', data: m };
      } catch (error) {
        if (seq === this.seq) this.loaded = { state: 'error', error };
        return;
      }
    }
    const m = this.m;
    if (!m) return;
    this.syncWatched();
    if (this.prices) this.livePrices = this.prices;
    // a resolved market shows its final prices (1 and 0); a voided one keeps its last prices
    else if (!isResolved(m)) {
      try {
        // shared feed: every card on the page that needs a price gets it in one bulk request
        const p = await this.kit.feed.get(m.marketId);
        if (seq === this.seq) this.livePrices = p;
      } catch {
        // prices show as "—" until the feed brings them
      }
    }
    this.goLive(m);
    // The 1-day change comes with the prices; the day's chart only for the spark line.
    const wantsSpark = m.type === 'binary' && !isSettled(m) && this.variant === 'spark';
    if (wantsSpark && this.sparkFor !== m.marketId) this.whenVisible(() => void this.loadSpark(m, seq));
  }

  private goLive(m: Market): void {
    if (m.status !== 'open' || this.subscribedTo === m.marketId) return;
    this.stopLive();
    this.subscribedTo = m.marketId;
    this.unsubscribe = this.kit.feed.subscribe(m.marketId, (p) => (this.livePrices = p));
  }

  private stopLive(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.subscribedTo = null;
  }

  /** The last day of the first outcome's price: the spark line and the change figure. */
  private async loadSpark(m: Market, seq: number): Promise<void> {
    this.sparkFor = m.marketId;
    try {
      const chart = await this.api.chart(m.marketId, '1d');
      const first = m.outcomes[0]?.outcomeId;
      const pts = chart.points.filter((p) => p.outcomeId === first).sort((a, b) => a.time - b.time).map((p) => p.close ?? p.price);
      if (seq === this.seq) this.spark = pts;
    } catch {
      if (seq === this.seq) this.spark = [];
    }
  }

  private priceOf(outcomeId: string): number | null {
    const m = this.m;
    if (m && isResolved(m)) return m.winningOutcomeId === outcomeId ? 1 : 0;
    const p = this.livePrices?.outcomes?.find((o) => o.outcomeId === outcomeId);
    return p?.price ?? null;
  }

  private marketUrl(m: Market): string | null {
    return this.href ? this.href.replace('{id}', encodeURIComponent(m.marketId)) : null;
  }

  private outcomeUrl(m: Market, outcomeId: string): string | null {
    if (this.outcomeHref) return this.outcomeHref.replace('{id}', encodeURIComponent(m.marketId)).replace('{outcome}', encodeURIComponent(outcomeId));
    const base = this.marketUrl(m);
    return base ? `${base}${base.includes('?') ? '&' : '?'}outcome=${encodeURIComponent(outcomeId)}` : null;
  }

  private selectMarket(e: Event, m: Market): void {
    if (!this.emit<MarketSelectDetail>('market-select', { marketId: m.marketId, market: m }, true)) e.preventDefault();
  }

  private selectOutcome(e: Event, m: Market, outcomeId: string): void {
    if (!this.emit<OutcomeSelectDetail>('outcome-select', { marketId: m.marketId, outcomeId }, true)) {
      e.preventDefault();
      return;
    }
    if (this.quickTrade) {
      e.preventDefault();
      this.tradeOutcome = outcomeId;
      void this.updateComplete.then(() => (this.renderRoot as ShadowRoot).querySelector('dialog')?.showModal());
    }
  }

  private closeTrade(): void {
    (this.renderRoot as ShadowRoot).querySelector('dialog')?.close();
    this.tradeOutcome = null;
  }

  private toggleWatch(e: Event, m: Market): void {
    e.preventDefault();
    e.stopPropagation();
    this.watched = watchlist.toggle(m.marketId);
  }

  // ------------------------------------------------------------------ pieces

  /** At most one badge: resolved, closed/paused, last 24 hours, last week, first week. */
  private badge(m: Market) {
    if (liveStatus(m) !== 'open') return this.renderStatus(liveStatus(m));
    const now = Date.now();
    const end = m.endTime ? new Date(m.endTime).getTime() : null;
    if (end !== null && end > now && end - now <= DAY) {
      const mins = Math.max(1, Math.floor((end - now) / 60_000));
      const text = mins >= 60 ? this.t('card.badge.hoursLeft', { h: Math.floor(mins / 60), m: mins % 60 }) : this.t('card.badge.minutesLeft', { m: mins });
      return html`<span class="chip urgent" part="badge">${text}</span>`;
    }
    if (end !== null && end > now && end - now <= 7 * DAY) return html`<span class="chip soon" part="badge">${this.t('card.badge.daysLeft', { n: Math.ceil((end - now) / DAY) })}</span>`;
    if (now - new Date(m.createdAt).getTime() <= 7 * DAY) return html`<span class="chip new" part="badge">${this.t('card.badge.new')}</span>`;
    return nothing;
  }

  private watchButton(m: Market) {
    if (this.noWatch) return nothing;
    const label = this.t(this.watched ? 'card.unwatch' : 'card.watch');
    return html`<button type="button" class="watch" part="watch" aria-pressed=${this.watched ? 'true' : 'false'} aria-label=${label} title=${label} @click=${(e: Event) => this.toggleWatch(e, m)}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill=${this.watched ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"></path></svg>
    </button>`;
  }

  private renderMeta(m: Market) {
    const badge = this.badge(m);
    // Narrow quick cards: the badge wins over the volume.
    const volume = this.variant === 'quick' && badge !== nothing ? nothing : html`<span>${this.t('card.volume', { amount: this.money(liveStats(m, this.livePrices).volumeSats, { compact: true }) })}</span>`;
    return html`<div class="meta">
      <span class="tag">${m.categories[0] ? capitalize(m.categories[0]) : this.t(m.type === 'binary' ? 'markets.filter.binary' : 'markets.filter.multiple')}</span>
      ${badge}
      <span class="sp"></span>
      ${this.variant === 'quick' && m.type === 'binary' ? this.renderDelta(m) : nothing}
      ${volume}
      ${this.watchButton(m)}
    </div>`;
  }

  private renderTitle(m: Market) {
    const url = this.marketUrl(m);
    return url
      ? html`<a class="title" part="title" href=${url} @click=${(e: Event) => this.selectMarket(e, m)}>${m.title}</a>`
      : html`<button type="button" class="title" part="title" @click=${(e: Event) => this.selectMarket(e, m)}>${m.title}</button>`;
  }

  /**
   * An outcome's price change: from the prices (last day, else last hour); for the first outcome
   * of a spark card also from its day chart.
   */
  private changeOf(m: Market, outcomeId = m.outcomes[0]?.outcomeId ?? ''): { value: number; period: '1d' | '1h' } | null {
    const given = outcomeChange(this.livePrices?.outcomes?.find((o) => o.outcomeId === outcomeId));
    if (given) return given;
    if (outcomeId !== m.outcomes[0]?.outcomeId || !this.spark || this.spark.length < 1) return null;
    const now = this.priceOf(outcomeId) ?? this.spark.at(-1)!;
    return { value: now - this.spark[0]!, period: '1d' };
  }

  private renderDelta(m: Market, outcomeId?: string) {
    if (this.noChange || isSettled(m)) return nothing;
    const c = this.changeOf(m, outcomeId);
    if (c === null || Math.abs(c.value) < 0.0005) return nothing;
    const d = c.value;
    return html`<span class="delta ${d > 0 ? 'pos' : 'neg'}" part="change" title=${this.t(c.period === '1d' ? 'card.changeDay' : 'card.changeHour')}>${d > 0 ? '▲' : '▼'} ${this.price(Math.abs(d))}</span>`;
  }

  private renderChance(m: Market) {
    const first = m.outcomes[0];
    if (m.type !== 'binary' || !first || isSettled(m)) return nothing;
    return html`<div class="chance" part="chance"><span class="big num">${this.price(this.priceOf(first.outcomeId))}</span><span class="lbl">${this.t('card.chance', { outcome: first.title })}</span>${this.renderDelta(m)}</div>`;
  }

  /** Outcomes ranked for display: binary in order, multiple by price. */
  private ranked(m: Market) {
    const rows = m.outcomes.map((o, i) => ({ o, i, price: this.priceOf(o.outcomeId) }));
    return m.type === 'multiple' ? [...rows].sort((a, b) => (b.price ?? -1) - (a.price ?? -1)) : rows;
  }

  private renderBars(m: Market, max: number) {
    const rows = this.ranked(m);
    const shown = rows.slice(0, max);
    // voided: the last prices, greyed out
    return html`<div class="bars ${isVoided(m) ? 'void' : ''}" part="outcomes">
      ${shown.map(({ o, i, price }) => {
        const other = /^other$/i.test(o.title);
        const color = other ? 'var(--p-muted)' : m.type === 'binary' ? seriesColor(i) : seriesColor(0);
        const won = isResolved(m) && m.winningOutcomeId === o.outcomeId;
        return html`<div class="bar-row ${other ? 'other' : ''}">
          <span class="n ${won ? 'win' : ''}" title=${o.title}>${won ? '✓ ' : ''}${o.title}</span>
          <span class="track" aria-hidden="true"><span style="width:${Math.round((price ?? 0) * 100)}%;background:${color}"></span></span>
          <span class="p num">${this.price(price)}${m.type === 'multiple' && !isSettled(m) ? this.renderDelta(m, o.outcomeId) : nothing}</span>
        </div>`;
      })}
      ${rows.length > shown.length ? html`<span class="muted small">${this.t('markets.more', { n: rows.length - shown.length })}</span>` : nothing}
    </div>`;
  }

  /** Ended markets: the winner, voided, or waiting for resolution. */
  private renderEnded(m: Market) {
    if (isVoided(m)) return html`<div class="ended muted" part="ended">${this.t('card.voided')}</div>`;
    if (isResolved(m)) {
      const w = winnerOf(m);
      return html`<div class="ended" part="ended">${this.t('card.resolvedTo', { outcome: '' })}<b>${w?.title ?? '—'}</b></div>`;
    }
    if (m.status === 'closed') return html`<div class="ended muted" part="ended">${(m as Market & { voided?: boolean }).voided ? this.t('card.voided') : this.t('card.awaiting')}</div>`;
    return null;
  }

  /** The footer's time: when it ends or ended; for a settled market the date of the result, if known. */
  private renderWhen(m: Market, ended: boolean | '' | null) {
    if (isSettled(m)) {
      const at = settledAt(m);
      return at ? html`<span>${this.t('market.settledOn', { date: this.date(at) })}</span>` : nothing;
    }
    return m.endTime ? html`<span>${this.t(ended ? 'markets.ended' : 'markets.ends', { when: this.relative(m.endTime) })}</span>` : nothing;
  }

  private renderDefault(m: Market) {
    const ended = m.endTime && new Date(m.endTime).getTime() < Date.now();
    return html`<article class="card c" part="card">
      ${this.renderMeta(m)} ${this.renderTitle(m)} ${this.renderChance(m)} ${this.renderBars(m, this.maxOutcomes ?? 3)}
      ${this.renderEnded(m) ?? nothing}
      <div class="foot">
        <span>${this.t('markets.traders', { n: liveStats(m, this.livePrices).traderCount })}</span>
        ${this.renderWhen(m, ended)}
      </div>
    </article>`;
  }

  private renderQuick(m: Market, withSpark: boolean) {
    const [a, b] = m.outcomes;
    const open = m.status === 'open';
    const button = (o: Market['outcomes'][number], cls: string) => {
      const label = html`${o.title} <span class="num">${this.price(this.priceOf(o.outcomeId))}</span>`;
      const url = this.outcomeUrl(m, o.outcomeId);
      if (!open) return html`<span class=${cls} aria-disabled="true">${label}</span>`;
      return url && !this.quickTrade
        ? html`<a class=${cls} part="outcome" href=${url} @click=${(e: Event) => this.selectOutcome(e, m, o.outcomeId)}>${label}</a>`
        : html`<button type="button" class=${cls} part="outcome" @click=${(e: Event) => this.selectOutcome(e, m, o.outcomeId)}>${label}</button>`;
    };
    const ended = this.renderEnded(m);
    // Multi-outcome markets have no single Yes / No: show their bars instead.
    const picks = ended ?? (m.type === 'binary' && a && b ? html`<div class="yn">${button(a, 'y')}${button(b, 'n')}</div>` : this.renderBars(m, this.maxOutcomes ?? 3));
    return html`<article class="card c" part="card">
      ${this.renderMeta(m)} ${this.renderTitle(m)} ${withSpark ? this.renderChance(m) : nothing} ${withSpark && m.type === 'binary' && !ended ? this.renderSpark() : nothing} ${picks}
    </article>`;
  }

  /** One line of a list: title and meta, chance and change, picks, volume. */
  private renderRow(m: Market) {
    const ended = this.renderEnded(m);
    const lead = m.type === 'binary' ? m.outcomes[0] : this.ranked(m)[0]?.o;
    const price = lead ? this.priceOf(lead.outcomeId) : null;
    const [a, b] = m.outcomes;
    const open = m.status === 'open';
    const pick = (o: Market['outcomes'][number], cls: string) => {
      const label = html`${o.title} <span class="num">${this.price(this.priceOf(o.outcomeId))}</span>`;
      const url = this.outcomeUrl(m, o.outcomeId);
      if (!open) return html`<span class=${cls} aria-disabled="true">${label}</span>`;
      return url && !this.quickTrade
        ? html`<a class=${cls} part="outcome" href=${url} @click=${(e: Event) => this.selectOutcome(e, m, o.outcomeId)}>${label}</a>`
        : html`<button type="button" class=${cls} part="outcome" @click=${(e: Event) => this.selectOutcome(e, m, o.outcomeId)}>${label}</button>`;
    };
    return html`<article class="card c row-card" part="card">
      <div class="row-main">${this.renderMeta(m)} ${this.renderTitle(m)}</div>
      ${ended ??
      html`<div class="row-chance" part="chance">
          <span class="big num">${this.price(price)}</span>
          <span class="lbl">${lead ? (m.type === 'binary' ? this.t('card.chance', { outcome: lead.title }) : lead.title) : ''}</span>
          ${lead ? this.renderDelta(m, lead.outcomeId) : nothing}
        </div>
        ${m.type === 'binary' && a && b ? html`<div class="yn row-yn">${pick(a, 'y')}${pick(b, 'n')}</div>` : nothing}`}
    </article>`;
  }

  private renderSpark() {
    const pts = this.spark;
    if (!pts || pts.length < 2) return html`<svg class="spark" viewBox="0 0 100 30" aria-hidden="true"></svg>`;
    const lo = Math.min(...pts);
    const hi = Math.max(...pts);
    const span = hi - lo || 0.01;
    const line = pts.map((v, i) => `${((i / (pts.length - 1)) * 100).toFixed(1)},${(28 - ((v - lo) / span) * 26).toFixed(1)}`).join(' ');
    const up = pts.at(-1)! >= pts[0]!;
    return html`<svg class="spark" part="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
      ${svg`<polyline points=${line} fill="none" stroke=${up ? 'var(--p-positive)' : 'var(--p-negative)'} stroke-width="1.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"></polyline>`}
    </svg>`;
  }

  private renderFeatured(m: Market) {
    const url = this.marketUrl(m);
    const meta = [m.categories[0] ? capitalize(m.categories[0]) : null, this.t('card.volume', { amount: this.money(m.volumeSats, { compact: true }) }), isSettled(m) ? (settledAt(m) ? this.t('market.settledOn', { date: this.date(settledAt(m)!) }) : null) : m.endTime ? this.t('markets.ends', { when: this.date(m.endTime) }) : null].filter(Boolean).join(' · ');
    return html`<article class="card c" part="card">
      <div class="hero-meta"><span class="flag">${this.t('card.featured')}</span><span>${meta}</span>${this.badge(m)}<span style="flex:1"></span>${this.watchButton(m)}</div>
      ${this.renderTitle(m)} ${m.type === 'binary' ? this.renderChance(m) : nothing} ${this.renderBars(m, this.maxOutcomes ?? 4)} ${this.renderEnded(m) ?? nothing}
      <div class="actions">
        ${url
          ? html`<a class="btn ${isSettled(m) ? '' : 'primary'}" part="trade" href=${url} @click=${(e: Event) => this.selectMarket(e, m)}>${this.t(isSettled(m) ? 'card.view' : 'card.trade')}</a>`
          : html`<button type="button" class="btn ${isSettled(m) ? '' : 'primary'}" part="trade" @click=${(e: Event) => this.selectMarket(e, m)}>${this.t(isSettled(m) ? 'card.view' : 'card.trade')}</button>`}
        <slot name="actions"></slot>
      </div>
    </article>`;
  }

  /** The trade panel in a dialog (`quick-trade`). */
  private renderDialog(m: Market) {
    if (!this.quickTrade) return nothing;
    return html`<dialog part="dialog" aria-label=${this.t('card.quickTrade', { market: m.title })} @close=${() => (this.tradeOutcome = null)} @click=${(e: MouseEvent) => e.target === e.currentTarget && this.closeTrade()}>
      <div class="dlg-head"><h3>${m.title}</h3><button type="button" class="btn sm" @click=${() => this.closeTrade()}>${this.t('common.close')}</button></div>
      <div class="dlg-body">
        ${this.tradeOutcome
          ? html`<predyx-trade .market=${m} .marketId=${m.marketId} .outcomeId=${this.tradeOutcome} .livePrices=${this.livePrices} .baseUrl=${this.baseUrl} .locale=${this.locale} .theme=${this.theme}></predyx-trade>`
          : nothing}
      </div>
    </dialog>`;
  }

  override render() {
    if (!this.market) {
      if (this.loaded.state === 'idle' || this.loaded.state === 'loading') {
        return html`<div class="skeleton sk" aria-hidden="true"></div><span class="sr-only" role="status">${this.t('common.loading')}</span>`;
      }
      if (this.loaded.state === 'error') return html`<div class="card c" part="card">${this.renderError(this.loaded.error, () => void this.load())}</div>`;
    }
    const m = this.m;
    if (!m) return html`<div class="card c state" part="card"><p>${this.t('market.select')}</p></div>`;
    const body =
      this.variant === 'quick' ? this.renderQuick(m, false) : this.variant === 'spark' ? this.renderQuick(m, true) : this.variant === 'featured' ? this.renderFeatured(m) : this.variant === 'row' ? this.renderRow(m) : this.renderDefault(m);
    return html`${body}${this.renderDialog(m)}`;
  }
}

define('predyx-market-card', PredyxMarketCard);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-market-card': PredyxMarketCard;
  }
}
