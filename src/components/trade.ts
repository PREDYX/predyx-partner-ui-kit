import { css, html, nothing, type PropertyValues } from 'lit';
import { KitError, newIdempotencyKey } from '../core/api.js';
import { percentToPrice } from '../core/format.js';
import { isAccountEvent, marketOf, type SiteEvent } from '../core/site-events.js';
import type { StringKey } from '../core/i18n.js';
import type { Market, Me, OrderInput, Prices, TimeInForce, TradeAccepted, TradeInput } from '../core/types.js';
import { SATS_PER_SHARE, Unit } from '../core/units.js';
import { primitives, tokens } from '../styles/shared.js';
import { define, KitElement, type Load } from './base.js';

export type OrderKind = 'market' | 'limit' | 'stopLimit' | 'stopMarket';
type Field = 'amount' | 'shares' | 'limit' | 'stop' | 'expires';

export interface OrderPlacedDetail {
  marketId: string;
  outcomeId: string;
  kind: OrderKind;
  side: 'buy' | 'sell';
  request: TradeInput | OrderInput;
  result: TradeAccepted;
}

/**
 * `<predyx-trade>`: the trade panel. Market, limit, stop-limit and stop-market orders, buy and
 * sell, with live estimates in the display unit and inline validation.
 *
 * Attributes: `market-id` (when used on its own), `outcome-id`, `side` (buy | sell), `kind`
 * (market | limit | stopLimit | stopMarket). Property: `market` (a market object, skips a fetch).
 * Events: `predyx-order-placed` OrderPlacedDetail, `predyx-order-error` { error, code },
 * `predyx-auth-required` (the visitor must sign in on the partner's site),
 * `predyx-outcome-change` { outcomeId }.
 */
export class PredyxTrade extends KitElement {
  static override properties = {
    marketId: { type: String, attribute: 'market-id' },
    outcomeId: { type: String, attribute: 'outcome-id' },
    side: { type: String, reflect: true },
    kind: { type: String },
    market: { attribute: false },
    livePrices: { attribute: false },
    loaded: { state: true },
    me: { state: true },
    held: { state: true },
    amount: { state: true },
    sharesIn: { state: true },
    limitIn: { state: true },
    stopIn: { state: true },
    tif: { state: true },
    expiresIn: { state: true },
    postOnly: { state: true },
    slippageIn: { state: true },
    touched: { state: true },
    submitting: { state: true },
    result: { state: true },
    ownPrices: { state: true },
  };

  declare marketId: string | undefined;
  declare outcomeId: string | undefined;
  declare side: 'buy' | 'sell';
  declare kind: OrderKind;
  declare market: Market | undefined;
  declare livePrices: Prices | null | undefined;
  declare loaded: Load<Market>;
  declare me: Load<Me | null>;
  declare held: Map<string, number>;
  declare amount: string;
  declare sharesIn: string;
  declare limitIn: string;
  declare stopIn: string;
  declare tif: TimeInForce;
  declare expiresIn: string;
  declare postOnly: boolean;
  declare slippageIn: string;
  declare touched: Set<Field>;
  declare submitting: boolean;
  declare result: { ok: boolean; text: string; title?: string; lines?: string[] } | null;
  declare ownPrices: Prices | null;
  private pending: { key: string; fingerprint: string } | null = null;
  private unsubscribe: (() => void) | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onExternalChange = () => this.scheduleAccountRefresh(300);

  constructor() {
    super();
    this.side = 'buy';
    this.kind = 'market';
    this.loaded = { state: 'idle' };
    this.me = { state: 'idle' };
    this.held = new Map();
    this.amount = '';
    this.sharesIn = '';
    this.limitIn = '';
    this.stopIn = '';
    this.tif = 'gtc';
    this.expiresIn = '';
    this.postOnly = false;
    this.slippageIn = '2';
    this.touched = new Set();
    this.submitting = false;
    this.result = null;
    this.ownPrices = null;
  }

  static override styles = [
    tokens,
    primitives,
    css`
      form {
        display: grid;
        gap: calc(var(--p-space) * 1.5);
      }
      .two {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: var(--p-space);
      }
      @container (max-width: 300px) {
        .two {
          grid-template-columns: 1fr;
        }
      }
      .side-tabs button[aria-pressed='true'].buy {
        color: var(--p-positive);
      }
      .side-tabs button[aria-pressed='true'].sell {
        color: var(--p-negative);
      }
      .input-wrap {
        position: relative;
      }
      .quick {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }
      .quick .btn {
        flex: 1;
        min-height: 30px;
        font-size: 0.85em;
        font-family: var(--p-font-mono);
      }
      .receipt b {
        display: block;
        margin-bottom: 4px;
      }
      .receipt ul {
        margin: 0;
        padding-left: 18px;
      }
      .input-wrap .btn {
        position: absolute;
        right: 4px;
        top: 4px;
        min-height: 32px;
      }
      .input-wrap .input {
        padding-right: 64px;
      }
      dl {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 4px var(--p-space);
        margin: 0;
        font-size: 0.9em;
      }
      dt {
        color: var(--p-muted);
      }
      dd {
        margin: 0;
        text-align: right;
        font-variant-numeric: tabular-nums;
        font-weight: 600;
      }
      details {
        border-top: 1px solid var(--p-border);
        padding-top: var(--p-space);
      }
      summary {
        cursor: pointer;
        font-weight: 600;
        font-size: 0.9em;
        color: var(--p-muted);
      }
      details[open] summary {
        margin-bottom: var(--p-space);
      }
      .adv {
        display: grid;
        gap: var(--p-space);
      }
      .check {
        display: flex;
        gap: var(--p-space);
        align-items: center;
        font-size: 0.9em;
      }
      .check input {
        width: 18px;
        height: 18px;
      }
      .oc-tabs {
        flex-wrap: wrap;
      }
      .sub {
        min-height: 46px;
        font-size: 1.02em;
      }
      .sub.sell {
        background: var(--p-negative);
        border-color: var(--p-negative);
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener('predyx-order-cancelled', this.onExternalChange);
    document.addEventListener('predyx-order-placed', this.onExternalChange);
    if (!this.market && this.marketId) void this.loadMarket();
    void this.loadAccount();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener('predyx-order-cancelled', this.onExternalChange);
    document.removeEventListener('predyx-order-placed', this.onExternalChange);
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
  }

  protected override onKitChanged(): void {
    super.onKitChanged();
    if (!this.market && this.marketId) void this.loadMarket();
    void this.loadAccount();
  }

  // willUpdate, not updated: state set here is part of this render, not a second update.
  protected override willUpdate(changed: PropertyValues<this>): void {
    super.willUpdate(changed);
    if (changed.has('marketId') && changed.get('marketId') !== undefined && !this.market) void this.loadMarket();
    if (changed.has('market') || changed.has('marketId')) {
      this.result = null;
      this.ensureOutcome();
    }
    if (changed.has('livePrices') && this.livePrices) {
      this.unsubscribe?.();
      this.unsubscribe = null;
    }
  }

  /** The market in use: given by the parent or loaded here. */
  private get m(): Market | null {
    return this.market ?? (this.loaded.state === 'ready' ? this.loaded.data : null);
  }

  private get prices(): Prices | null {
    return this.livePrices ?? this.ownPrices;
  }

  private async loadMarket(): Promise<void> {
    const id = this.marketId;
    if (!id) return;
    this.loaded = { state: 'loading' };
    try {
      const m = await this.api.market(id);
      if (id !== this.marketId) return;
      this.loaded = { state: 'ready', data: m };
      this.ensureOutcome();
      this.ownPrices = await this.kit.feed.get(id).catch(() => null);
      this.unsubscribe?.();
      if (!this.livePrices) this.unsubscribe = this.kit.feed.subscribe(id, (p) => (this.ownPrices = p));
    } catch (error) {
      if (id === this.marketId) this.loaded = { state: 'error', error };
    }
  }

  /** Balance and held shares. A 401 means "not signed in", not an error. */
  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    if (isAccountEvent(e)) void this.loadAccount();
    // Standing alone (not inside <predyx-market>), the panel reloads its own market.
    else if (!this.market && marketOf(e) === this.marketId) void this.loadMarket();
  }

  async loadAccount(): Promise<void> {
    if (this.me.state !== 'ready') this.me = { state: 'loading' };
    try {
      const [me, pos] = await Promise.all([this.api.me(), this.api.positions({ status: 'open', limit: 100 }).catch(() => ({ positions: [] }))]);
      const held = new Map<string, number>();
      for (const p of pos.positions ?? []) if (p.outcomeId) held.set(`${p.marketId}|${p.outcomeId}`, (held.get(`${p.marketId}|${p.outcomeId}`) ?? 0) + Number(p.shares || 0));
      this.held = held;
      this.me = { state: 'ready', data: me };
    } catch (error) {
      if (error instanceof KitError && error.isAuth) this.me = { state: 'ready', data: null };
      else this.me = { state: 'error', error };
    }
  }

  private scheduleAccountRefresh(ms: number): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.loadAccount(), ms);
  }

  private ensureOutcome(): void {
    const m = this.m;
    if (!m) return;
    const ok = m.outcomes.some((o) => o.outcomeId === this.outcomeId || o.noOutcomeId === this.outcomeId);
    if (!ok) this.outcomeId = m.outcomes[0]?.outcomeId;
  }

  // ------------------------------------------------------------------ derived values

  /** The candidate row of the selected outcome, and whether its "no" side is chosen. */
  private selection(): { title: string; frozen: boolean; candidateId: string; isNo: boolean; hasNo: boolean } | null {
    const m = this.m;
    if (!m || !this.outcomeId) return null;
    const o = m.outcomes.find((x) => x.outcomeId === this.outcomeId || x.noOutcomeId === this.outcomeId);
    if (!o) return null;
    const isNo = o.noOutcomeId === this.outcomeId;
    const hasNo = m.type === 'multiple' && !!o.noOutcomeId;
    const title = hasNo ? `${o.title} · ${isNo ? this.t('common.no') : this.t('common.yes')}` : o.title;
    return { title, frozen: o.frozen, candidateId: o.outcomeId, isNo, hasNo };
  }

  /**
   * Prefills a limit order (e.g. from a price picked in the order book): side and limit price; the
   * visitor enters the shares and submits.
   */
  prefill(o: { side?: 'buy' | 'sell'; price: number; shares?: number }): void {
    const cents = Math.round(o.price * 10_000) / 100;
    this.set({ kind: 'limit', side: o.side ?? this.side, limitIn: String(cents), ...(o.shares ? { sharesIn: String(o.shares) } : {}) });
    void this.updateComplete.then(() => (this.renderRoot as ShadowRoot).querySelector<HTMLInputElement>('#shares')?.focus());
  }

  /** Adds sats to the amount (quick buttons). */
  private quickAdd(sats: bigint): void {
    const unit = this.kit.unit;
    const now = unit.toSatsSync(this.amount.replace(',', '.')) ?? 0n;
    this.set({ amount: unit.fromSats((now > 0n ? now : 0n) + sats) }, 'amount');
  }

  private currentPrice(): number | null {
    const sel = this.selection();
    if (!sel) return null;
    const row = this.prices?.outcomes.find((o) => o.outcomeId === sel.candidateId);
    if (!row) return null;
    if (sel.isNo) return row.noPrice ?? (row.price !== null ? 1 - row.price : null);
    return row.price;
  }

  private heldShares(): number {
    const m = this.m;
    return m && this.outcomeId ? (this.held.get(`${m.marketId}|${this.outcomeId}`) ?? 0) : 0;
  }

  private available(): bigint | null {
    return this.me.state === 'ready' && this.me.data ? BigInt(this.me.data.availableSats || '0') : null;
  }

  private parseShares(): number | null {
    const s = this.sharesIn.trim().replace(',', '.');
    if (!/^\d+(\.\d{1,4})?$/.test(s)) return null;
    const n = Number(s);
    return n > 0 ? n : null;
  }

  /** Field errors, computed from the current input. */
  private errors(): Partial<Record<Field, string>> {
    const e: Partial<Record<Field, string>> = {};
    const unit = this.kit.unit;
    const avail = this.available();
    const held = this.heldShares();
    if (this.kind === 'market' && this.side === 'buy') {
      const sats = unit.toSatsSync(this.amount.replace(',', '.'));
      if (sats === null || sats <= 0n) e.amount = this.t('trade.v.amount');
      else if (sats < this.kit.minTradeSats) e.amount = this.t('trade.v.amountMin', { min: this.money(this.kit.minTradeSats) });
      else if (avail !== null && sats > avail) e.amount = this.t('trade.v.balance');
    } else {
      const n = this.parseShares();
      if (n === null) e.shares = this.t('trade.v.shares');
      else if (this.side === 'sell' && this.me.state === 'ready' && this.me.data && n > held) e.shares = this.t('trade.v.sharesHeld', { n: this.shares(held) });
    }
    const limit = percentToPrice(this.limitIn);
    const stop = percentToPrice(this.stopIn);
    if ((this.kind === 'limit' || this.kind === 'stopLimit') && limit === null) e.limit = this.t('trade.v.price');
    if ((this.kind === 'stopLimit' || this.kind === 'stopMarket') && stop === null) e.stop = this.t('trade.v.price');
    if (this.kind === 'stopLimit' && limit !== null && stop !== null) {
      if (this.side === 'buy' && limit < stop) e.limit = this.t('trade.v.stopLimit');
      if (this.side === 'sell' && limit > stop) e.limit = this.t('trade.v.stopLimitSell');
    }
    if (this.kind !== 'market' && this.kind !== 'stopMarket' && this.side === 'buy' && !e.shares && !e.limit && avail !== null) {
      const cost = Unit.sharesValueSats(this.parseShares() ?? 0, limit ?? 0);
      if (cost > avail) e.shares = this.t('trade.v.balance');
    }
    if (this.kind !== 'market' && this.tif === 'gtd') {
      const t = new Date(this.expiresIn).getTime();
      if (!this.expiresIn || Number.isNaN(t) || t <= Date.now()) e.expires = this.t('trade.v.expires');
    }
    return e;
  }

  private estimates(): Array<[string, string]> {
    const p = this.currentPrice();
    const unit = this.kit.unit;
    const rows: Array<[string, string]> = [[this.t('trade.price'), this.price(p)]];
    if (this.kind === 'market' && this.side === 'buy') {
      const sats = unit.toSatsSync(this.amount.replace(',', '.')) ?? 0n;
      const shares = p && p > 0 ? Number(sats) / (p * Number(SATS_PER_SHARE)) : 0;
      rows.push([this.t('trade.estShares'), this.shares(shares)]);
      rows.push(...this.costRows(sats, shares, this.m?.fees?.buyBps));
      return rows;
    }
    const n = this.parseShares() ?? 0;
    const limit = percentToPrice(this.limitIn);
    const stop = percentToPrice(this.stopIn);
    const at = this.kind === 'market' ? p : this.kind === 'stopMarket' ? stop : limit;
    const value = Unit.sharesValueSats(n, at ?? 0);
    rows.push([this.side === 'buy' ? this.t('trade.estCost') : this.t('trade.estProceeds'), at ? this.money(value) : '—']);
    if (this.side === 'buy') rows.push(...this.costRows(value, n, this.kind === 'market' ? this.m?.fees?.buyBps : this.m?.fees?.limitBuyBps));
    else if (at && n > 0) {
      const bps = this.kind === 'market' ? this.m?.fees?.sellBps : this.m?.fees?.limitSellBps;
      if (bps) rows.push([this.t('trade.fee'), this.money((value * BigInt(bps)) / 10_000n)]);
    }
    return rows;
  }

  /** Fee, payout if it wins and the return on the stake, for a buy of `shares` costing `cost` sats. */
  private costRows(cost: bigint, shares: number, feeBps: number | undefined): Array<[string, string]> {
    const rows: Array<[string, string]> = [];
    if (cost <= 0n || shares <= 0) {
      rows.push([this.t('trade.toWin'), '—']);
      return rows;
    }
    rows.push([this.t('trade.avgPrice'), this.price(Number(cost) / shares / Number(SATS_PER_SHARE))]);
    if (feeBps) rows.push([this.t('trade.fee'), this.money((cost * BigInt(feeBps)) / 10_000n)]);
    const payout = Unit.sharesValueSats(shares, 1);
    rows.push([this.t('trade.toWin'), this.money(payout)]);
    rows.push([this.t('trade.roi'), `${payout >= cost ? '+' : '−'}${Math.abs((Number(payout - cost) / Number(cost)) * 100).toLocaleString(this.loc, { maximumFractionDigits: 1 })}%`]);
    return rows;
  }

  // ------------------------------------------------------------------ submit

  private async submit(e: Event): Promise<void> {
    e.preventDefault();
    const m = this.m;
    const sel = this.selection();
    if (!m || !sel || !this.outcomeId || this.submitting) return;
    this.touched = new Set<Field>(['amount', 'shares', 'limit', 'stop', 'expires']);
    const errs = this.errors();
    if (Object.keys(errs).length) {
      this.result = null;
      // Move focus to the first invalid field.
      await this.updateComplete;
      (this.renderRoot as ShadowRoot).querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    this.submitting = true;
    this.result = null;
    const base = { marketId: m.marketId, outcomeId: this.outcomeId, side: this.side } as const;
    let request: TradeInput | OrderInput;
    try {
      if (this.kind === 'market') {
        const slippage = Math.round(Math.min(5, Math.max(0, Number(this.slippageIn.replace(',', '.')) || 0)) * 100);
        request =
          this.side === 'buy'
            ? { ...base, side: 'buy', amountSats: await this.kit.unit.toSats(this.amount.replace(',', '.')), maxSlippageBps: slippage }
            : { ...base, side: 'sell', shares: this.parseShares()!, maxSlippageBps: slippage };
      } else {
        const o: OrderInput = { ...base, type: this.kind === 'limit' ? 'limit' : 'stop', shares: this.parseShares()! };
        if (this.kind === 'limit' || this.kind === 'stopLimit') o.price = percentToPrice(this.limitIn)!;
        if (this.kind !== 'limit') {
          o.stopPrice = percentToPrice(this.stopIn)!;
          o.stopType = this.kind === 'stopMarket' ? 'market' : 'limit';
        }
        o.timeInForce = this.tif;
        if (this.tif === 'gtd') o.expiresAt = new Date(this.expiresIn).toISOString();
        if (this.kind === 'limit' && this.postOnly) o.postOnly = true;
        request = o;
      }
      // Same order sent again after a failed attempt keeps its Idempotency-Key, so it runs once.
      const fingerprint = JSON.stringify(request);
      if (!this.pending || this.pending.fingerprint !== fingerprint) this.pending = { key: newIdempotencyKey(), fingerprint };
      const key = this.pending.key;
      const result = this.kind === 'market' ? await this.api.trade(request as TradeInput, key) : await this.api.order(request as OrderInput, key);
      this.pending = null;
      const status = String(result.order?.status ?? '').toLowerCase();
      if (status === 'rejected' || result.accepted === false) {
        const reason = result.order?.rejection?.message ?? result.order?.rejection?.code ?? status;
        this.result = { ok: false, text: this.t('trade.rejected', { reason }) };
        this.emit('order-error', { error: result, code: result.order?.rejection?.code ?? 'rejected' });
      } else {
        this.result = this.receipt(result, status, request);
        this.amount = '';
        this.sharesIn = '';
        this.touched = new Set();
        this.emit<OrderPlacedDetail>('order-placed', { marketId: m.marketId, outcomeId: this.outcomeId, kind: this.kind, side: this.side, request, result });
      }
      this.scheduleAccountRefresh(800);
    } catch (error) {
      if (error instanceof KitError && !error.isRetryable) this.pending = null;
      if (error instanceof KitError && error.isAuth) {
        this.me = { state: 'ready', data: null };
        this.emit('auth-required', {});
      }
      const text = error instanceof KitError && error.status === 404 && error.code === 'not_found' ? this.t('error.tradingOff') : this.errorText(error);
      this.result = { ok: false, text };
      this.emit('order-error', { error, code: error instanceof KitError ? error.code : 'error' });
    } finally {
      this.submitting = false;
    }
  }

  /** What the visitor sees after an accepted order: a receipt when it filled. */
  private receipt(result: { order?: Record<string, unknown> }, status: string, request: TradeInput | OrderInput): NonNullable<PredyxTrade['result']> {
    const o = (result.order ?? {}) as { filledShares?: number | null; averagePrice?: number | null; proceedsSats?: string | null; amountSats?: string | null };
    const outcome = this.selection()?.title ?? '';
    if (status === 'filled' && o.filledShares) {
      const lines = [`${this.t('trade.receipt.shares')}: ${this.shares(o.filledShares)} @ ${this.price(o.averagePrice ?? null)}`];
      if (this.side === 'buy') {
        const spent = 'amountSats' in request && request.amountSats ? request.amountSats : o.amountSats;
        if (spent) lines.push(`${this.t('trade.receipt.spent')}: ${this.money(spent)}`);
        lines.push(this.t('trade.receipt.payout', { amount: this.money(Unit.sharesValueSats(o.filledShares, 1)), outcome }));
      } else if (o.proceedsSats) lines.push(`${this.t('trade.receipt.received')}: ${this.money(o.proceedsSats)}`);
      return { ok: true, title: this.t('trade.receipt.title'), text: this.t('trade.accepted'), lines };
    }
    if (status === 'open' || status === 'pending') return { ok: true, title: this.t('trade.receipt.placed'), text: this.t('trade.accepted') };
    return { ok: true, text: this.t('trade.acceptedPending') };
  }

  // ------------------------------------------------------------------ render

  override render() {
    const m = this.m;
    if (!m) {
      if (this.loaded.state === 'error') return html`<div class="card">${this.renderError(this.loaded.error, () => void this.loadMarket())}</div>`;
      if (!this.marketId) return html`<div class="card state">${this.t('market.select')}</div>`;
      return html`<div class="card" aria-busy="true"><div class="skeleton" style="height:320px"></div><span class="sr-only" role="status">${this.t('common.loading')}</span></div>`;
    }
    const sel = this.selection();
    const signedOut = this.me.state === 'ready' && this.me.data === null;
    const frozenUser = this.me.state === 'ready' && this.me.data?.status === 'FROZEN';
    const closed = m.status !== 'open';
    const blocked = closed || !!sel?.frozen || signedOut || frozenUser;
    const errs = this.errors();
    const show = (f: Field) => (this.touched.has(f) ? errs[f] : undefined);
    const avail = this.available();
    const held = this.heldShares();
    const sideLabel = this.side === 'buy' ? 'trade.submit.buy' : 'trade.submit.sell';

    return html`<section class="card" part="root" aria-labelledby="tt">
      <form @submit=${(e: Event) => void this.submit(e)} novalidate>
        <div class="row between">
          <h3 id="tt">${this.t('trade.title')}</h3>
          ${avail !== null ? html`<span class="small muted">${this.t('trade.available')}: <span class="num">${this.money(avail)}</span></span>` : nothing}
        </div>

        ${this.renderOutcomePicker(m, sel)}

        <div class="tabs side-tabs" role="group" aria-label="${this.t('trade.buy')} / ${this.t('trade.sell')}">
          ${(['buy', 'sell'] as const).map(
            (s) => html`<button type="button" class=${s} aria-pressed=${this.side === s ? 'true' : 'false'} @click=${() => this.set({ side: s })}>${this.t(s === 'buy' ? 'trade.buy' : 'trade.sell')}</button>`,
          )}
        </div>

        <div class="field">
          <label for="kind">${this.t('trade.orderType')}</label>
          <select id="kind" class="input" .value=${this.kind} @change=${(e: Event) => this.set({ kind: (e.target as HTMLSelectElement).value as OrderKind })}>
            ${(['market', 'limit', 'stopLimit', 'stopMarket'] as const).map((k) => html`<option value=${k} ?selected=${this.kind === k}>${this.t(`trade.type.${k}` as StringKey)}</option>`)}
          </select>
        </div>

        ${this.kind === 'market' && this.side === 'buy'
          ? this.numberField('amount', this.t('trade.amount', { unit: this.kit.unit.isSats ? this.t('common.sats') : (this.kit.unit.symbol ?? this.kit.unit.code) }), this.amount, (v) => this.set({ amount: v }), show('amount'), avail !== null && avail > 0n ? () => this.set({ amount: this.kit.unit.fromSats(avail) }) : null, this.kit.unit.decimals > 0 ? 'decimal' : 'numeric')
          : this.numberField('shares', this.t('trade.shares'), this.sharesIn, (v) => this.set({ sharesIn: v }), show('shares'), this.side === 'sell' && held > 0 ? () => this.set({ sharesIn: String(held) }) : null, 'decimal', held > 0 ? this.t('trade.youHold', { n: this.shares(held) }) : undefined)}
        ${this.renderQuick(held)}

        ${this.kind === 'stopLimit' || this.kind === 'stopMarket' || this.kind === 'limit'
          ? html`<div class=${this.kind === 'stopLimit' ? 'two' : ''}>
              ${this.kind !== 'limit' ? this.numberField('stop', this.t('trade.stopPrice'), this.stopIn, (v) => this.set({ stopIn: v }), show('stop'), null, 'decimal', this.t(this.side === 'buy' ? 'trade.stopHint.buy' : 'trade.stopHint.sell')) : nothing}
              ${this.kind !== 'stopMarket' ? this.numberField('limit', this.t('trade.limitPrice'), this.limitIn, (v) => this.set({ limitIn: v }), show('limit'), null, 'decimal') : nothing}
            </div>`
          : nothing}

        ${this.renderAdvanced(show('expires'))}

        <dl aria-live="polite">${this.estimates().map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>

        ${signedOut ? html`<p class="notice" role="note">${this.t('trade.signIn')}</p>` : nothing}
        ${closed ? html`<p class="notice">${this.t('trade.closed')}</p>` : nothing}
        ${!closed && sel?.frozen ? html`<p class="notice">${this.t('trade.frozenOutcome')}</p>` : nothing}
        ${frozenUser ? html`<p class="notice error">${this.t('trade.frozenUser')}</p>` : nothing}

        <button class="btn primary block sub ${this.side}" part="submit" type="submit" ?disabled=${blocked || this.submitting} aria-describedby="res">
          ${this.submitting ? this.t('trade.submitting') : this.t(sideLabel, { outcome: sel?.title ?? '' })}
        </button>
        <div id="res" role="status" aria-live="polite">${this.result
          ? this.result.title
            ? html`<div class="notice receipt ${this.result.ok ? 'ok' : 'error'}" part="receipt"><b>${this.result.title}</b>${this.result.lines?.length ? html`<ul>${this.result.lines.map((l) => html`<li>${l}</li>`)}</ul>` : this.result.text}</div>`
            : html`<p class="notice ${this.result.ok ? 'ok' : 'error'}">${this.result.text}</p>`
          : nothing}</div>
      </form>
    </section>`;
  }

  /** Quick amounts: +100 / +1,000 / +10,000 sats for a market buy; 25 % / 50 % / all of the holding for a sell. */
  private renderQuick(held: number) {
    if (this.kind === 'market' && this.side === 'buy') {
      return html`<div class="quick" part="quick">${[100n, 1_000n, 10_000n].map((s) => html`<button type="button" class="btn sm" @click=${() => this.quickAdd(s)}>+${this.money(s, { compact: true })}</button>`)}</div>`;
    }
    if (this.side === 'sell' && held > 0) {
      const part = (f: number) => Math.floor(held * f * 100) / 100;
      return html`<div class="quick" part="quick">
        <button type="button" class="btn sm" @click=${() => this.set({ sharesIn: String(part(0.25)) }, 'shares')}>25%</button>
        <button type="button" class="btn sm" @click=${() => this.set({ sharesIn: String(part(0.5)) }, 'shares')}>50%</button>
        <button type="button" class="btn sm" @click=${() => this.set({ sharesIn: String(held) }, 'shares')}>${this.t('trade.all')}</button>
      </div>`;
    }
    return nothing;
  }

  private renderOutcomePicker(m: Market, sel: ReturnType<PredyxTrade['selection']>) {
    const pick = (id: string) => {
      this.set({ outcomeId: id });
      this.emit('outcome-change', { outcomeId: id });
    };
    const candidateId = sel?.candidateId;
    const picker =
      m.outcomes.length <= 3
        ? html`<div class="tabs oc-tabs" role="group" aria-label=${this.t('trade.outcome')}>
            ${m.outcomes.map((o) => html`<button type="button" aria-pressed=${candidateId === o.outcomeId ? 'true' : 'false'} @click=${() => pick(o.outcomeId)}>${o.title}</button>`)}
          </div>`
        : html`<div class="field">
            <label for="oc">${this.t('trade.outcome')}</label>
            <select id="oc" class="input" @change=${(e: Event) => pick((e.target as HTMLSelectElement).value)}>
              ${m.outcomes.map((o) => html`<option value=${o.outcomeId} ?selected=${candidateId === o.outcomeId}>${o.title}</option>`)}
            </select>
          </div>`;
    const cand = m.outcomes.find((o) => o.outcomeId === candidateId);
    return html`${picker}
      ${sel?.hasNo && cand?.noOutcomeId
        ? html`<div class="tabs" role="group" aria-label=${cand.title}>
            <button type="button" aria-pressed=${!sel.isNo ? 'true' : 'false'} @click=${() => pick(cand.outcomeId)}>${this.t('common.yes')}</button>
            <button type="button" aria-pressed=${sel.isNo ? 'true' : 'false'} @click=${() => pick(cand.noOutcomeId!)}>${this.t('common.no')}</button>
          </div>`
        : nothing}`;
  }

  private renderAdvanced(expiresErr: string | undefined) {
    const isMarket = this.kind === 'market';
    return html`<details ?open=${!!expiresErr}>
      <summary>${this.t('trade.advanced')}</summary>
      <div class="adv">
        ${isMarket
          ? this.numberField('slippage' as Field, this.t('trade.slippage'), this.slippageIn, (v) => (this.slippageIn = v), undefined, null, 'decimal')
          : html`<div class="field">
                <label for="tif">${this.t('trade.tif')}</label>
                <select id="tif" class="input" @change=${(e: Event) => this.set({ tif: (e.target as HTMLSelectElement).value as TimeInForce })}>
                  ${(['gtc', 'ioc', 'fok', 'gtd'] as const).map((v) => html`<option value=${v} ?selected=${this.tif === v}>${this.t(`trade.tif.${v}` as StringKey)}</option>`)}
                </select>
              </div>
              ${this.tif === 'gtd'
                ? html`<div class="field">
                    <label for="exp">${this.t('trade.expiresAt')}</label>
                    <input id="exp" class="input" type="datetime-local" .value=${this.expiresIn} aria-invalid=${expiresErr ? 'true' : 'false'} aria-describedby="exp-e"
                      @change=${(e: Event) => this.set({ expiresIn: (e.target as HTMLInputElement).value }, 'expires')} />
                    ${expiresErr ? html`<span id="exp-e" class="err">${expiresErr}</span>` : nothing}
                  </div>`
                : nothing}
              ${this.kind === 'limit'
                ? html`<label class="check"><input type="checkbox" .checked=${this.postOnly} @change=${(e: Event) => (this.postOnly = (e.target as HTMLInputElement).checked)} />${this.t('trade.postOnly')}</label>`
                : nothing}`}
      </div>
    </details>`;
  }

  private numberField(id: Field, label: string, value: string, onInput: (v: string) => void, error: string | undefined, onMax: (() => void) | null, mode: 'decimal' | 'numeric', hint?: string) {
    const described = [error ? `${id}-e` : '', hint ? `${id}-h` : ''].filter(Boolean).join(' ');
    return html`<div class="field">
      <label for=${id}>${label}</label>
      <div class=${onMax ? 'input-wrap' : ''}>
        <input
          id=${id}
          class="input num"
          type="text"
          inputmode=${mode}
          autocomplete="off"
          .value=${value}
          aria-invalid=${error ? 'true' : 'false'}
          aria-describedby=${described || nothing}
          @input=${(e: Event) => onInput((e.target as HTMLInputElement).value)}
          @blur=${() => {
            if (value) this.touched = new Set(this.touched).add(id);
          }}
        />
        ${onMax ? html`<button type="button" class="btn sm" @click=${onMax}>${this.t('trade.max')}</button>` : nothing}
      </div>
      ${hint ? html`<span id="${id}-h" class="hint">${hint}</span>` : nothing}
      ${error ? html`<span id="${id}-e" class="err">${error}</span>` : nothing}
    </div>`;
  }

  /** Sets form state; clears the last result so it never describes a different order. */
  private set(patch: Partial<Pick<PredyxTrade, 'side' | 'kind' | 'amount' | 'sharesIn' | 'limitIn' | 'stopIn' | 'tif' | 'expiresIn' | 'outcomeId'>>, touch?: Field): void {
    Object.assign(this, patch);
    if (touch) this.touched = new Set(this.touched).add(touch);
    if ('side' in patch || 'kind' in patch || 'outcomeId' in patch) this.touched = new Set();
    this.result = null;
  }
}

define('predyx-trade', PredyxTrade);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-trade': PredyxTrade;
  }
}
