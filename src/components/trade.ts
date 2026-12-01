import { css, html, nothing, type PropertyValues } from 'lit';
import { isSettled, isVoided, liveStatus, msUntilEnd, settledAt, winnerOf, winPayoutSats } from '../core/market-state.js';
import { KitError, newIdempotencyKey } from '../core/api.js';
import { isAccountEvent, marketOf, type SiteEvent } from '../core/site-events.js';
import type { StringKey } from '../core/i18n.js';
import type { Market, Me, OrderInput, Position, Prices, Quote, SellQuote, TimeInForce, TradeAccepted, TradeInput } from '../core/types.js';
import { wholeShares } from '../core/format.js';
import { primitives, tokens } from '../styles/shared.js';
import { define, KitElement, type Load } from './base.js';

export type OrderKind = 'market' | 'limit' | 'stopLimit' | 'stopMarket';
type Field = 'amount' | 'shares' | 'limit' | 'stop' | 'expires';

/** Predyx's fixed fee on every trade (sats), on top of the market's percentage fee. */
const FIXED_FEE_SATS = 1n;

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
 * sell, with live estimates in the display unit and inline validation. A paused market keeps its
 * last prices and says trading is paused. A resolved or voided market shows its result instead of
 * the ticket: the winner (or that every stake was refunded), the date, and for a signed-in user
 * what they held, what was paid or refunded to them and whether they won.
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
    positions: { state: true },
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
    quote: { state: true },
    sellAllQuote: { state: true },
    sellShares: { state: true },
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
  /** The user's positions (every status once the market is settled: the result needs them). */
  declare positions: Position[];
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
  /** Server quote of the market order as entered (null: none needed or not asked yet). */
  declare quote: { key: string; state: 'loading' | 'ready' | 'error'; data?: Quote; at?: number } | null;
  /** What selling the whole holding pays now (the sell limit and the "All" button). */
  declare sellAllQuote: { key: string; data: SellQuote } | null;
  /** Set by 25 % / 50 % / All: sell exactly these shares (shown as money); typing clears it. */
  declare sellShares: number | null;
  private quoteTimer: ReturnType<typeof setTimeout> | null = null;
  private pending: { key: string; fingerprint: string } | null = null;
  private unsubscribe: (() => void) | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super();
    this.side = 'buy';
    this.kind = 'market';
    this.loaded = { state: 'idle' };
    this.me = { state: 'idle' };
    this.held = new Map();
    this.positions = [];
    this.amount = '';
    this.sharesIn = '';
    this.limitIn = '';
    this.stopIn = '';
    this.tif = 'gtc';
    this.expiresIn = '';
    this.postOnly = false;
    // Predyx's own default (100 bps)
    this.slippageIn = '1';
    this.quote = null;
    this.sellAllQuote = null;
    this.sellShares = null;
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
      .settled {
        display: grid;
        gap: var(--p-space);
      }
      .settled .held {
        border-top: 1px solid var(--p-border);
        padding-top: var(--p-space);
      }
      .settled .won {
        color: var(--p-positive);
        font-weight: 700;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    if (!this.market && this.marketId) void this.loadMarket();
    void this.loadAccount();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.endTimer) clearTimeout(this.endTimer);
    if (this.quoteTimer) clearTimeout(this.quoteTimer);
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
      // A fresh copy of the same market (volume after a trade) keeps the receipt on screen.
      const before = (changed.get('market') as Market | undefined)?.marketId ?? (changed.get('marketId') as string | undefined);
      if (before !== undefined && before !== (this.market?.marketId ?? this.marketId)) this.result = null;
      this.ensureOutcome();
    }
    // Prices moved: the estimate is asked for again (depth and fees change with the price).
    if ((changed.has('livePrices') || changed.has('ownPrices')) && this.quote?.state === 'ready' && Date.now() - (this.quote.at ?? 0) > 2_000) {
      this.requote();
    }
    if (changed.has('livePrices') && this.livePrices) {
      this.unsubscribe?.();
      this.unsubscribe = null;
    }
    if (!this.kinds.includes(this.kind)) this.kind = 'market';
    this.scheduleQuote();
    if (changed.has('market') || changed.has('loaded')) {
      this.armEndTimer();
      // resolved or voided meanwhile: the settled positions are read for the result
      const settled = !!this.m && isSettled(this.m);
      if (settled !== this.settledRead && this.me.state !== 'idle') void this.loadAccount();
    }
  }

  private endTimer: ReturnType<typeof setTimeout> | null = null;

  /** Re-renders the moment the market reaches its end time, so the panel locks without a reload. */
  private armEndTimer(): void {
    if (this.endTimer) clearTimeout(this.endTimer);
    this.endTimer = null;
    const m = this.m;
    const ms = m ? msUntilEnd(m) : null;
    // setTimeout holds at most ~24.8 days; a later end is armed again on the next update
    if (ms !== null && ms < 2 ** 31 - 1) this.endTimer = setTimeout(() => this.requestUpdate(), ms + 50);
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

  protected override get wantsOwnOrders(): boolean {
    return true;
  }

  /** Any order or cancel on the page: balance, holdings and the estimate again. */
  protected override onOwnOrder(): void {
    void this.loadAccount();
    this.sellAllQuote = null;
    this.requote();
  }

  /** Another user signed in: the previous user's balance, holdings, estimate and receipt go. */
  protected override onSessionReset(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.accountSeq++;
    this.me = { state: 'idle' };
    this.held = new Map();
    this.positions = [];
    this.result = null;
    this.quote = null;
    this.sellAllQuote = null;
    this.sellShares = null;
    this.pending = null;
  }

  private accountSeq = 0;
  /** Whether the positions last read include settled ones (the market was resolved or voided). */
  private settledRead = false;

  async loadAccount(): Promise<void> {
    const seq = ++this.accountSeq;
    if (this.me.state !== 'ready') this.me = { state: 'loading' };
    const settled = !!this.m && isSettled(this.m);
    this.settledRead = settled;
    try {
      const [me, pos] = await Promise.all([this.api.me(), this.api.positions({ status: settled ? 'all' : 'open', limit: 100 }).catch(() => ({ positions: [] as Position[] }))]);
      if (seq !== this.accountSeq) return;
      this.positions = pos.positions ?? [];
      const held = new Map<string, number>();
      for (const p of pos.positions ?? []) if (p.outcomeId) held.set(`${p.marketId}|${p.outcomeId}`, (held.get(`${p.marketId}|${p.outcomeId}`) ?? 0) + Number(p.shares || 0));
      this.held = held;
      this.me = { state: 'ready', data: me };
    } catch (error) {
      if (seq !== this.accountSeq) return;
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
    // (an outcome without a "no" side has noOutcomeId undefined: no outcome yet is not a match)
    const ok = !!this.outcomeId && m.outcomes.some((o) => o.outcomeId === this.outcomeId || o.noOutcomeId === this.outcomeId);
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
    if (!this.kinds.includes('limit')) return;
    const cents = Math.min(99, Math.max(1, Math.round(o.price * 100)));
    // the book row's size, as money at that price (the panel takes amounts, not shares)
    const amount = o.shares ? this.kit.unit.fromSats(BigInt(Math.max(1, Math.round(o.shares * (cents / 100))))) : undefined;
    this.set({ kind: 'limit', side: o.side ?? this.side, limitIn: String(cents), ...(amount ? { amount } : {}) });
    void this.updateComplete.then(() => (this.renderRoot as ShadowRoot).querySelector<HTMLInputElement>('#amount')?.focus());
  }

  /**
   * Limit and stop orders need an order book: only on CLOB markets. LMSR (and legacy hybrid)
   * markets take market orders only, and the order-type selector is not shown at all.
   */
  private get kinds(): OrderKind[] {
    // until the market is known nothing is taken away (a `kind` attribute survives the load)
    return !this.m || this.m.pricing === 'clob' ? ['market', 'limit', 'stopLimit', 'stopMarket'] : ['market'];
  }

  private amountSats(): bigint | null {
    const s = this.kit.unit.toSatsSync(this.amount.replace(',', '.'));
    return s !== null && s > 0n ? s : null;
  }

  /** A limit or stop price in whole cents (1-99), as a probability; null when not a valid tick. */
  private tickPrice(raw: string): number | null {
    const s = raw.trim().replace(',', '.');
    if (!/^\d{1,2}$/.test(s)) return null;
    const c = Number(s);
    return c >= 1 && c <= 99 ? c / 100 : null;
  }

  /** The price a limit / stop order is sized at: the limit price, or the trigger for stop-market. */
  private orderPrice(): number | null {
    return this.kind === 'stopMarket' ? this.tickPrice(this.stopIn) : this.tickPrice(this.limitIn);
  }

  /** Whole shares of a limit / stop order given as an amount (the server sizes it the same way). */
  private orderShares(): number | null {
    const sats = this.amountSats();
    const p = this.orderPrice();
    if (sats === null || p === null) return null;
    const raw = Number(sats) / p;
    const n = this.side === 'buy' ? Math.floor(raw + 1e-9) : Math.ceil(raw - 1e-9);
    return n >= 1 ? n : null;
  }

  /** Predyx's fee rule: ceil(value x rate) plus the fixed 1 sat. */
  private feeSats(value: bigint, bps: number | undefined): bigint {
    const rate = BigInt(Math.max(0, Math.floor(bps ?? 0)));
    return (value * rate + 9_999n) / 10_000n + FIXED_FEE_SATS;
  }

  /** What winning shares pay after the win fee: floor(shares - floor(shares x win rate) - 1). */
  private winPayout(sharesIn: number): bigint {
    const shares = wholeShares(sharesIn);
    const win = (this.m?.fees?.winBps ?? 0) / 10_000;
    return BigInt(Math.max(0, Math.floor(shares - Math.floor(shares * win) - 1)));
  }

  // ------------------------------------------------------------------ quotes

  /** Inputs the market-order quote depends on; the quote shown must match them. */
  private quoteKey(): string | null {
    const m = this.m;
    if (!m || !this.outcomeId || this.kind !== 'market' || m.status !== 'open') return null;
    if (this.side === 'sell' && this.sellShares) return `${m.marketId}|${this.outcomeId}|sell|shares|${this.sellShares}`;
    const sats = this.amountSats();
    return sats === null ? null : `${m.marketId}|${this.outcomeId}|${this.side}|amount|${sats}`;
  }

  private scheduleQuote(): void {
    const key = this.quoteKey();
    if (this.quote?.key === key) return;
    if (this.quoteTimer) clearTimeout(this.quoteTimer);
    if (!key) {
      this.quote = null;
      return;
    }
    this.quote = { key, state: 'loading' };
    this.quoteTimer = setTimeout(() => void this.fetchQuote(key), 250);
  }

  private async fetchQuote(key: string, quiet = false): Promise<void> {
    const [marketId, outcomeId, side, by, value] = key.split('|') as [string, string, 'buy' | 'sell', 'amount' | 'shares', string];
    try {
      const data = await this.api.quote(marketId, { outcomeId, side, ...(by === 'shares' ? { shares: Number(value) } : { amountSats: value }) });
      if (this.quote?.key === key) this.quote = { key, state: 'ready', data, at: Date.now() };
    } catch {
      // a refresh that fails keeps the estimate it had
      if (this.quote?.key === key && !quiet) this.quote = { key, state: 'error' };
    }
  }

  /** The same estimate again at today's prices, keeping the old one on screen meanwhile. */
  private requote(): void {
    const q = this.quote;
    if (!q || q.state !== 'ready') return;
    this.quote = { ...q, at: Date.now() };
    void this.fetchQuote(q.key, true);
  }

  /** What the whole holding of the selected outcome pays now (sell limit, hint, All). */
  private async loadSellAll(): Promise<void> {
    const m = this.m;
    const held = Math.floor(this.heldShares());
    if (!m || !this.outcomeId || this.side !== 'sell' || held < 1 || m.status !== 'open') return;
    const key = `${m.marketId}|${this.outcomeId}|${held}`;
    if (this.sellAllQuote?.key === key) return;
    try {
      const data = (await this.api.quote(m.marketId, { outcomeId: this.outcomeId, side: 'sell', shares: held })) as SellQuote;
      if (`${this.m?.marketId}|${this.outcomeId}|${Math.floor(this.heldShares())}` === key) this.sellAllQuote = { key, data };
    } catch {
      // the sell is still checked by the server
    }
  }

  protected override updated(changed: PropertyValues): void {
    super.updated(changed);
    if (changed.has('side') || changed.has('outcomeId') || changed.has('held') || changed.has('loaded') || changed.has('market') || (changed.has('sellAllQuote') && !this.sellAllQuote)) void this.loadSellAll();
  }

  private readyQuote(): Quote | null {
    return this.quote?.state === 'ready' && this.quote.key === this.quoteKey() ? (this.quote.data ?? null) : null;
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

  /** Field errors, computed from the current input. */
  private errors(): Partial<Record<Field, string>> {
    const e: Partial<Record<Field, string>> = {};
    const avail = this.available();
    const held = this.heldShares();
    const signedIn = this.me.state === 'ready' && !!this.me.data;
    const sats = this.amountSats();
    const sellingShares = this.kind === 'market' && this.side === 'sell' && !!this.sellShares;
    if (!sellingShares && sats === null) e.amount = this.t('trade.v.amount');
    else if (this.kind === 'market' && this.side === 'buy') {
      if (sats! < this.kit.minTradeSats) e.amount = this.t('trade.v.amountMin', { min: this.money(this.kit.minTradeSats, { round: 'up' }) });
      else if (avail !== null && sats! > avail) e.amount = this.t('trade.v.balance');
    } else if (this.kind === 'market' && this.side === 'sell' && signedIn) {
      if (held <= 0) e.amount = this.t('trade.v.sharesHeld', { n: this.shares(0) });
      else if (!sellingShares && this.sellAllQuote && sats! > BigInt(this.sellAllQuote.data.amountSats)) {
        e.amount = this.t('trade.v.sellMax', { amount: this.money(this.sellAllQuote.data.amountSats) });
      }
    }
    const limit = this.tickPrice(this.limitIn);
    const stop = this.tickPrice(this.stopIn);
    if ((this.kind === 'limit' || this.kind === 'stopLimit') && limit === null) e.limit = this.limitIn.trim() ? this.t('trade.v.tick') : this.t('trade.v.price');
    if ((this.kind === 'stopLimit' || this.kind === 'stopMarket') && stop === null) e.stop = this.stopIn.trim() ? this.t('trade.v.tick') : this.t('trade.v.price');
    if (this.kind === 'stopLimit' && limit !== null && stop !== null) {
      if (this.side === 'buy' && limit < stop) e.limit = this.t('trade.v.stopLimit');
      if (this.side === 'sell' && limit > stop) e.limit = this.t('trade.v.stopLimitSell');
    }
    if (this.kind !== 'market' && !e.amount && this.orderPrice() !== null) {
      const n = this.orderShares();
      if (n === null) e.amount = this.t('trade.v.orderMin');
      else if (this.side === 'buy' && n < this.kit.minOrderShares) e.amount = this.t('trade.v.orderMinShares', { n: this.shares(this.kit.minOrderShares) });
      else if (this.side === 'sell' && signedIn && n > held) e.amount = this.t('trade.v.sharesHeld', { n: this.shares(held) });
      else if (this.side === 'buy' && avail !== null) {
        // what the bridge locks for a limit buy: price x shares + 1 % margin, plus the fee
        const value = BigInt(Math.ceil(n * this.orderPrice()! * 1.01));
        const locked = value + this.feeSats(value, this.m?.fees?.limitBuyBps);
        if (locked > avail) e.amount = this.t('trade.v.locked', { amount: this.money(locked, { round: 'up' }) });
      }
    }
    if (this.kind !== 'market' && this.tif === 'gtd') {
      const t = new Date(this.expiresIn).getTime();
      if (!this.expiresIn || Number.isNaN(t) || t <= Date.now()) e.expires = this.t('trade.v.expires');
    }
    return e;
  }

  /**
   * The order summary. Market orders show the server quote (Predyx's own preview: book first, then
   * the curve, real fees), "—" until it arrives; limit and stop orders are sized at their price.
   */
  private estimates(): Array<[string, string]> {
    const p = this.currentPrice();
    const rows: Array<[string, string]> = [[this.t('trade.price'), this.price(p)]];
    const dash = this.quote?.state === 'error' ? this.t('trade.quoteFailed') : '—';
    if (this.kind === 'market') {
      const q = this.readyQuote();
      const sharesText = (n: number) => this.t('trade.sharesN', { n: this.shares(n) });
      if (this.side === 'buy') {
        const b = q?.side === 'buy' ? q : null;
        // whole shares, rounded down as the bridge fills them
        const got = b ? wholeShares(b.shares) : 0;
        rows.push([this.t('trade.youPay'), b ? this.money(b.totalSats, { round: 'up' }) : dash]);
        rows.push([this.t('trade.youGet'), b ? sharesText(got) : dash]);
        rows.push([this.t('trade.avgPrice'), b?.averagePrice != null ? this.price(b.averagePrice) : '—']);
        if (b?.priceImpact != null && Math.abs(b.priceImpact) >= 0.001) rows.push([this.t('trade.priceImpact'), this.percent(b.priceImpact)]);
        if (b && BigInt(b.feeSats || '0') > 0n) rows.push([this.t('trade.feeQuoted'), this.money(b.feeSats, { round: 'up' })]);
        rows.push(...this.winRows(got, b ? BigInt(b.totalSats) : 0n));
        return rows;
      }
      const s = q?.side === 'sell' ? q : null;
      rows.push([this.t('trade.youSell'), s ? sharesText(wholeShares(s.shares)) : dash]);
      rows.push([this.t('trade.avgPrice'), s?.averagePrice != null ? this.price(s.averagePrice) : '—']);
      if (s?.priceImpact != null && Math.abs(s.priceImpact) >= 0.001) rows.push([this.t('trade.priceImpact'), this.percent(s.priceImpact)]);
      if (s && BigInt(s.feeSats || '0') > 0n) rows.push([this.t('trade.feeQuoted'), this.money(s.feeSats, { round: 'up' })]);
      // proceeds rounded down
      rows.push([this.t('trade.youReceive'), s ? this.money(s.amountSats) : dash]);
      return rows;
    }
    const n = this.orderShares();
    const at = this.orderPrice();
    if (n === null || at === null) {
      rows.push([this.t('trade.estShares'), '—']);
      return rows;
    }
    const value = BigInt(Math.round(n * at));
    const fee = this.feeSats(value, this.side === 'buy' ? this.m?.fees?.limitBuyBps : this.m?.fees?.limitSellBps);
    rows.push([this.t('trade.estShares'), this.shares(n)]);
    rows.push([this.t('trade.fee'), this.money(fee, { round: 'up' })]);
    if (this.side === 'buy') {
      rows.push([this.t('trade.total'), this.money(value + fee, { round: 'up' })]);
      rows.push(...this.winRows(n, value + fee));
    } else rows.push([this.t('trade.youReceive'), this.money(value > fee ? value - fee : 0n)]);
    return rows;
  }

  /** What the shares pay if the outcome wins (after the win fee) and the return on what it cost. */
  private winRows(shares: number, cost: bigint): Array<[string, string]> {
    if (cost <= 0n || shares <= 0) return [[this.t('trade.toWin'), '—']];
    const payout = this.winPayout(shares);
    return [
      [this.t('trade.toWin'), this.money(payout)],
      [this.t('trade.roi'), `${payout >= cost ? '+' : '−'}${Math.abs((Number(payout - cost) / Number(cost)) * 100).toLocaleString(this.loc, { maximumFractionDigits: 1 })}%`],
    ];
  }

  private percent(x: number): string {
    return `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toLocaleString(this.loc, { maximumFractionDigits: 2 })}%`;
  }

  // ------------------------------------------------------------------ submit

  private async submit(e: Event): Promise<void> {
    e.preventDefault();
    const m = this.m;
    const sel = this.selection();
    if (!m || !sel || !this.outcomeId || this.submitting) return;
    this.touched = new Set<Field>(['amount', 'limit', 'stop', 'expires']);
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
        // amounts everywhere; the 25 % / 50 % / all buttons sell exact shares
        request =
          this.side === 'buy'
            ? { ...base, side: 'buy', amountSats: await this.kit.unit.toSats(this.amount.replace(',', '.')), maxSlippageBps: slippage }
            : this.sellShares
              ? { ...base, side: 'sell', shares: this.sellShares, maxSlippageBps: slippage }
              : { ...base, side: 'sell', amountSats: await this.kit.unit.toSats(this.amount.replace(',', '.')), maxSlippageBps: slippage };
      } else {
        const o: OrderInput = { ...base, type: this.kind === 'limit' ? 'limit' : 'stop', amountSats: await this.kit.unit.toSats(this.amount.replace(',', '.')) };
        if (this.kind === 'limit' || this.kind === 'stopLimit') o.price = this.tickPrice(this.limitIn)!;
        if (this.kind !== 'limit') {
          o.stopPrice = this.tickPrice(this.stopIn)!;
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
        this.sellShares = null;
        this.touched = new Set();
        this.emit<OrderPlacedDetail>('order-placed', { marketId: m.marketId, outcomeId: this.outcomeId, kind: this.kind, side: this.side, request, result });
      }
      // an accepted order refreshes through onOwnOrder (the order-placed event)
      if (!this.result?.ok) this.scheduleAccountRefresh(800);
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
    const o = (result.order ?? {}) as { filledShares?: number | null; averagePrice?: number | null; proceedsSats?: string | null; amountSats?: string | null; stakeSats?: string | null; refundSats?: string | null };
    const outcome = this.selection()?.title ?? '';
    if (status === 'filled' && o.filledShares) {
      const lines = [`${this.t('trade.receipt.shares')}: ${this.shares(o.filledShares)} @ ${this.price(o.averagePrice ?? null)}`];
      if (this.side === 'buy') {
        // what was debited (stake: cost plus fee) when the bridge says, else what was asked for
        const spent = o.stakeSats ?? ('amountSats' in request && request.amountSats ? request.amountSats : o.amountSats);
        if (spent) lines.push(`${this.t('trade.receipt.spent')}: ${this.money(spent, { round: 'up' })}`);
        if (o.refundSats && /^\d+$/.test(o.refundSats) && o.refundSats !== '0') lines.push(`${this.t('trade.receipt.refunded')}: ${this.money(o.refundSats)}`);
        lines.push(this.t('trade.receipt.payout', { amount: this.money(this.winPayout(o.filledShares)), outcome }));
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
    if (isSettled(m)) return this.renderSettled(m);
    const sel = this.selection();
    const signedOut = this.me.state === 'ready' && this.me.data === null;
    const frozenUser = this.me.state === 'ready' && this.me.data?.status === 'FROZEN';
    // closed also once the end time has passed (no event comes for that)
    const status = liveStatus(m);
    const closed = status !== 'open';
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

        ${this.kinds.length > 1
          ? html`<div class="field">
              <label for="kind">${this.t('trade.orderType')}</label>
              <select id="kind" class="input" .value=${this.kind} @change=${(e: Event) => this.set({ kind: (e.target as HTMLSelectElement).value as OrderKind })}>
                ${this.kinds.map((k) => html`<option value=${k} ?selected=${this.kind === k}>${this.t(`trade.type.${k}` as StringKey)}</option>`)}
              </select>
            </div>`
          : nothing}

        ${this.renderAmount(show('amount'), avail, held)}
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
        ${closed ? html`<p class="notice" part="status-note">${this.t(status === 'paused' ? 'trade.paused' : 'trade.closed')}</p>` : nothing}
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

  /** An outcome id (a candidate, or its "no" side) as a title. */
  private outcomeName(m: Market, outcomeId: string | null): string {
    const o = m.outcomes.find((x) => x.outcomeId === outcomeId);
    if (o) return m.type === 'multiple' && o.noOutcomeId ? `${o.title} · ${this.t('common.yes')}` : o.title;
    const n = m.outcomes.find((x) => x.noOutcomeId === outcomeId);
    return n ? `${n.title} · ${this.t('common.no')}` : '—';
  }

  /** Whether a position in a resolved market won: the bridge's `winner`, else from the winning outcome. */
  private positionWon(m: Market, p: Position): boolean {
    if (typeof p.winner === 'boolean') return p.winner;
    const no = m.outcomes.find((o) => o.noOutcomeId === p.outcomeId);
    return no ? no.outcomeId !== m.winningOutcomeId : p.outcomeId === m.winningOutcomeId;
  }

  /**
   * In place of the ticket once the market is resolved or voided: the result, its date, and for a
   * signed-in user each holding with what it paid (a winning share pays 1 sat minus the market's
   * win fee) or, voided, what was refunded.
   */
  private renderSettled(m: Market) {
    const voided = isVoided(m);
    const winner = winnerOf(m);
    const when = settledAt(m);
    const mine = this.positions.filter((p) => p.marketId === m.marketId && (Number(p.shares) > 0 || BigInt(p.costBasisSats || '0') > 0n));
    const refund = (p: Position): bigint => (p.costBasisSats != null ? BigInt(p.costBasisSats) : BigInt(p.boughtSats || '0') - BigInt(p.soldSats || '0'));
    let account;
    if (this.me.state === 'idle' || this.me.state === 'loading') account = html`<div class="skeleton" style="height:48px" aria-hidden="true"></div>`;
    else if (this.me.state === 'ready' && this.me.data === null) account = html`<p class="muted small">${this.t('trade.settled.signIn')}</p>`;
    else if (this.me.state === 'error') account = nothing;
    else if (!mine.length) account = html`<p class="muted small" part="settled-none">${this.t('trade.settled.none')}</p>`;
    else
      account = mine.map((p) => {
        const shares = Number(p.shares);
        if (voided) {
          const back = refund(p);
          return html`<dl class="held" part="settled-position">
            <dt>${this.t('trade.settled.held')}</dt><dd>${this.t('trade.sharesN', { n: this.shares(shares) })} · ${this.outcomeName(m, p.outcomeId)}</dd>
            <dt>${this.t('trade.settled.refunded')}</dt><dd>${back > 0n ? this.money(back) : '—'}</dd>
          </dl>`;
        }
        const won = this.positionWon(m, p);
        return html`<dl class="held" part="settled-position">
          <dt>${this.t('trade.settled.held')}</dt><dd>${this.t('trade.sharesN', { n: this.shares(shares) })} · ${this.outcomeName(m, p.outcomeId)}</dd>
          <dt>${this.t('trade.settled.paid')}</dt><dd>${this.money(won ? winPayoutSats(m, shares) : 0n)}</dd>
          <dt class="sr-only">${this.t('trade.title')}</dt><dd class=${won ? 'won' : 'muted'}>${this.t(won ? 'trade.settled.won' : 'trade.settled.lost')}</dd>
        </dl>`;
      });
    return html`<section class="card settled" part="root settled" aria-labelledby="tt">
      ${voided
        ? html`<h3 id="tt">${this.renderStatus('voided')}</h3>
            <p part="settled-summary">${this.t('trade.settled.voided')}</p>`
        : html`<div class="row between"><h3 id="tt" part="settled-summary">${this.t('trade.settled.resolved', { outcome: winner?.title ?? '—' })}</h3>${this.renderStatus('resolved')}</div>`}
      ${when ? html`<p class="muted small">${this.t('trade.settled.on', { date: this.date(when) })}</p>` : nothing}
      ${account}
    </section>`;
  }

  /**
   * The one input of the panel: an amount in the site's unit. Buy: what to spend; sell: what to
   * receive; limit / stop: the order's value at its price. Never a number of shares.
   */
  private renderAmount(error: string | undefined, avail: bigint | null, held: number) {
    const unit = this.kit.unit.isSats ? this.t('common.sats') : (this.kit.unit.symbol ?? this.kit.unit.code);
    const label =
      this.kind !== 'market' ? this.t('trade.amountOrder', { unit }) : this.side === 'sell' ? this.t('trade.amountSell', { unit }) : this.t('trade.amount', { unit });
    const all = this.sellAllQuote?.data;
    const onMax =
      this.side === 'buy'
        ? avail !== null && avail > 0n
          ? () => this.set({ amount: this.kit.unit.fromSats(avail) }, 'amount')
          : null
        : this.kind === 'market' && held >= 1
          ? () => this.sellPart(1)
          : null;
    const hint = this.side === 'sell' && this.kind === 'market' && all ? this.t('trade.canReceive', { amount: this.money(all.amountSats) }) : undefined;
    return this.numberField(
      'amount',
      label,
      this.amount,
      (v) => {
        this.sellShares = null; // typing means "this much money"
        this.set({ amount: v });
      },
      error,
      onMax,
      this.kit.unit.decimals > 0 ? 'decimal' : 'numeric',
      hint,
    );
  }

  /** Sells a part of the holding: exact whole shares, shown as what they pay (server quote). */
  private sellPart(f: number): void {
    const held = Math.floor(this.heldShares());
    const n = f >= 1 ? held : Math.floor(held * f);
    if (n < 1) return;
    this.set({ amount: '' }, 'amount');
    this.sellShares = n;
    const key = this.quoteKey();
    void this.updateComplete.then(async () => {
      // show the money those shares bring in the field itself
      for (let i = 0; i < 40 && this.quote?.key === key && this.quote.state === 'loading'; i++) await new Promise((r) => setTimeout(r, 50));
      const q = this.readyQuote();
      if (q?.side === 'sell' && this.sellShares === n) this.amount = this.kit.unit.fromSats(BigInt(q.amountSats));
    });
  }

  /** Quick amounts: +100 / +1,000 / +10,000 for a buy; 25 % / 50 % / all of the holding for a market sell. */
  private renderQuick(held: number) {
    if (this.side === 'buy') {
      return html`<div class="quick" part="quick">${[100n, 1_000n, 10_000n].map((s) => html`<button type="button" class="btn sm" @click=${() => this.quickAdd(s)}>+${this.money(s, { compact: true })}</button>`)}</div>`;
    }
    if (this.kind === 'market' && held >= 1) {
      const on = (n: number) => this.sellShares === n;
      const h = Math.floor(held);
      return html`<div class="quick" part="quick">
        <button type="button" class="btn sm" aria-pressed=${on(Math.floor(h * 0.25)) ? 'true' : 'false'} @click=${() => this.sellPart(0.25)}>25%</button>
        <button type="button" class="btn sm" aria-pressed=${on(Math.floor(h * 0.5)) ? 'true' : 'false'} @click=${() => this.sellPart(0.5)}>50%</button>
        <button type="button" class="btn sm" aria-pressed=${on(h) ? 'true' : 'false'} @click=${() => this.sellPart(1)}>${this.t('trade.all')}</button>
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
