import { css, html, nothing, svg } from 'lit';
import type { Market, Prices } from '../core/types.js';
import { primitives, seriesColor, tokens } from '../styles/shared.js';
import { capitalize, define, KitElement, type Load } from './base.js';
import type { MarketSelectDetail } from './markets.js';
import type { OutcomeSelectDetail } from './market.js';

export type CardVariant = 'default' | 'quick' | 'spark' | 'featured';

/**
 * `<predyx-market-card>`: one market as a card, with live prices.
 *
 * Variants (`variant`):
 *   - `default`: title, the leading outcomes with bars, volume, traders and end date;
 *   - `quick`: a binary market as a one-tap Yes / No pick, prices on the buttons;
 *   - `spark`: like `quick`, with the last day's price line of the first outcome;
 *   - `featured`: a large hero card with outcome bars and a Trade button.
 *
 * Attributes: `market-id` (the card loads the market), `variant`, `href` (link template such as
 * `/markets/{id}`), `outcome-href` (link template for an outcome button, `{id}` and `{outcome}`;
 * default: `href` plus `?outcome={outcome}`), `max-outcomes` (bars shown, default 3; 4 for
 * featured). Properties: `market` and `prices` (skip the fetches when the page has them).
 * Events: `predyx-market-select` { marketId, market }, `predyx-outcome-select` { marketId,
 * outcomeId } (both cancelable when a link is followed).
 */
export class PredyxMarketCard extends KitElement {
  static override properties = {
    marketId: { type: String, attribute: 'market-id' },
    variant: { type: String, reflect: true },
    href: { type: String },
    outcomeHref: { type: String, attribute: 'outcome-href' },
    maxOutcomes: { type: Number, attribute: 'max-outcomes' },
    market: { attribute: false },
    prices: { attribute: false },
    loaded: { state: true },
    livePrices: { state: true },
    spark: { state: true },
  };

  declare marketId: string | undefined;
  declare variant: CardVariant;
  declare href: string | undefined;
  declare outcomeHref: string | undefined;
  declare maxOutcomes: number | undefined;
  declare market: Market | undefined;
  declare prices: Prices | undefined;
  declare loaded: Load<Market>;
  declare livePrices: Prices | null;
  declare spark: number[] | null;
  private unsubscribe: (() => void) | null = null;
  private subscribedTo: string | null = null;
  private sparkFor: string | null = null;
  private seq = 0;

  constructor() {
    super();
    this.variant = 'default';
    this.loaded = { state: 'idle' };
    this.livePrices = null;
    this.spark = null;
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
        justify-content: space-between;
        gap: var(--p-space);
        font-family: var(--p-font-mono);
        font-size: 0.78em;
        color: var(--p-muted);
      }
      .tag {
        font-weight: 600;
        letter-spacing: 0.05em;
        text-transform: uppercase;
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
      .yn button {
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
        min-height: 280px;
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
      }
      @container (max-width: 420px) {
        :host([variant='featured']) .c {
          padding: calc(var(--p-space) * 2.5);
        }
        :host([variant='featured']) .title {
          font-size: 1.6em;
        }
      }
      .sk {
        height: 100%;
        min-height: 150px;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.stopLive();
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
    if (this.prices) this.livePrices = this.prices;
    else if (m.status !== 'resolved') {
      try {
        const p = await this.api.prices(m.marketId);
        if (seq === this.seq) this.livePrices = p;
      } catch {
        // prices show as "—" until the feed brings them
      }
    }
    this.goLive(m);
    if (this.variant === 'spark' && this.sparkFor !== m.marketId) void this.loadSpark(m, seq);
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
    if (m?.status === 'resolved') return m.winningOutcomeId === outcomeId ? 1 : 0;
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
    if (!this.emit<OutcomeSelectDetail>('outcome-select', { marketId: m.marketId, outcomeId }, true)) e.preventDefault();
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
    switch (this.variant) {
      case 'quick':
        return this.renderQuick(m, false);
      case 'spark':
        return this.renderQuick(m, true);
      case 'featured':
        return this.renderFeatured(m);
      default:
        return this.renderDefault(m);
    }
  }

  private renderTitle(m: Market) {
    const url = this.marketUrl(m);
    return url
      ? html`<a class="title" part="title" href=${url} @click=${(e: Event) => this.selectMarket(e, m)}>${m.title}</a>`
      : html`<button type="button" class="title" part="title" @click=${(e: Event) => this.selectMarket(e, m)}>${m.title}</button>`;
  }

  private renderMeta(m: Market) {
    return html`<div class="meta"><span class="tag">${m.categories[0] ? capitalize(m.categories[0]) : this.t(m.type === 'binary' ? 'common.yes' : 'market.outcomes')}</span>${m.status !== 'open' ? this.renderStatus(m.status) : html`<span>${this.t('card.volume', { amount: this.money(m.volumeSats, { compact: true }) })}</span>`}</div>`;
  }

  /** Outcomes ranked for display: binary in order, multiple by price. */
  private ranked(m: Market) {
    const rows = m.outcomes.map((o, i) => ({ o, i, price: this.priceOf(o.outcomeId) }));
    return m.type === 'multiple' ? [...rows].sort((a, b) => (b.price ?? -1) - (a.price ?? -1)) : rows;
  }

  private renderBars(m: Market, max: number) {
    const rows = this.ranked(m);
    const shown = rows.slice(0, max);
    return html`<div class="bars" part="outcomes">
      ${shown.map(({ o, i, price }) => {
        const other = /^other$/i.test(o.title);
        const color = other ? 'var(--p-muted)' : m.type === 'binary' ? seriesColor(i) : seriesColor(0);
        const won = m.status === 'resolved' && m.winningOutcomeId === o.outcomeId;
        return html`<div class="bar-row ${other ? 'other' : ''}">
          <span class="n ${won ? 'win' : ''}" title=${o.title}>${won ? '✓ ' : ''}${o.title}</span>
          <span class="track" aria-hidden="true"><span style="width:${Math.round((price ?? 0) * 100)}%;background:${color}"></span></span>
          <span class="p num">${this.price(price)}</span>
        </div>`;
      })}
      ${rows.length > shown.length ? html`<span class="muted small">${this.t('markets.more', { n: rows.length - shown.length })}</span>` : nothing}
    </div>`;
  }

  private renderDefault(m: Market) {
    const ended = m.endTime && new Date(m.endTime).getTime() < Date.now();
    return html`<article class="card c" part="card">
      ${this.renderMeta(m)} ${this.renderTitle(m)} ${this.renderBars(m, this.maxOutcomes ?? 3)}
      <div class="foot">
        <span>${this.t('markets.traders', { n: m.traderCount })}</span>
        ${m.endTime ? html`<span>${this.t(ended ? 'markets.ended' : 'markets.ends', { when: this.relative(m.endTime) })}</span>` : nothing}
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
      return url
        ? html`<a class=${cls} part="outcome" href=${url} @click=${(e: Event) => this.selectOutcome(e, m, o.outcomeId)}>${label}</a>`
        : html`<button type="button" class=${cls} part="outcome" @click=${(e: Event) => this.selectOutcome(e, m, o.outcomeId)}>${label}</button>`;
    };
    // Multi-outcome markets have no single Yes / No: show their bars instead.
    const picks = m.type === 'binary' && a && b ? html`<div class="yn">${button(a, 'y')}${button(b, 'n')}</div>` : this.renderBars(m, this.maxOutcomes ?? 3);
    return html`<article class="card c" part="card">
      ${this.renderMeta(m)} ${this.renderTitle(m)} ${withSpark && m.type === 'binary' ? this.renderSpark() : nothing} ${picks}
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
    const meta = [m.categories[0] ? capitalize(m.categories[0]) : null, this.t('card.volume', { amount: this.money(m.volumeSats, { compact: true }) }), m.endTime ? this.t('markets.ends', { when: this.date(m.endTime) }) : null].filter(Boolean).join(' · ');
    return html`<article class="card c" part="card">
      <div class="hero-meta"><span class="flag">${this.t('card.featured')}</span><span>${meta}</span>${m.status !== 'open' ? this.renderStatus(m.status) : nothing}</div>
      ${this.renderTitle(m)} ${this.renderBars(m, this.maxOutcomes ?? 4)}
      <div class="actions">
        ${url
          ? html`<a class="btn primary" part="trade" href=${url} @click=${(e: Event) => this.selectMarket(e, m)}>${this.t('card.trade')}</a>`
          : html`<button type="button" class="btn primary" part="trade" @click=${(e: Event) => this.selectMarket(e, m)}>${this.t('card.trade')}</button>`}
        <slot name="actions"></slot>
      </div>
    </article>`;
  }
}

define('predyx-market-card', PredyxMarketCard);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-market-card': PredyxMarketCard;
  }
}
