import { css, html, nothing } from 'lit';
import { KitError } from '../core/api.js';
import type { Market, Me, Position, Prices } from '../core/types.js';
import { isAccountEvent, marketOf, type SiteEvent } from '../core/site-events.js';
import { Unit } from '../core/units.js';
import { primitives, tokens } from '../styles/shared.js';
import { define, KitElement, pool, type Load } from './base.js';

interface Row {
  p: Position;
  m: Market | undefined;
  value: bigint;
  cost: bigint;
}
type Data = { me: Me; rows: Row[]; value: bigint; cost: bigint } | null;

/**
 * `<predyx-portfolio-summary>`: a compact portfolio card: total value (cash, open orders and open
 * positions at current prices), profit and loss on open positions, and the largest positions.
 *
 * Attributes: `href` (the full portfolio, for "View all"), `market-href` (link template such as
 * `/markets/{id}`), `sign-in-href` (shown to signed-out visitors), `max` (positions listed,
 * default 3). Refreshes after `predyx-order-placed` and `predyx-order-cancelled` on the page.
 */
export class PredyxPortfolioSummary extends KitElement {
  static override properties = {
    href: { type: String },
    marketHref: { type: String, attribute: 'market-href' },
    signInHref: { type: String, attribute: 'sign-in-href' },
    max: { type: Number },
    data: { state: true },
  };

  declare href: string | undefined;
  declare marketHref: string | undefined;
  declare signInHref: string | undefined;
  declare max: number;
  declare data: Load<Data>;
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly onOrder = () => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.load(true), 700);
  };

  constructor() {
    super();
    this.max = 3;
    this.data = { state: 'idle' };
  }

  static override styles = [
    tokens,
    primitives,
    css`
      .c {
        display: flex;
        flex-direction: column;
        gap: calc(var(--p-space) * 1.75);
        height: 100%;
        padding: calc(var(--p-space) * 2.5);
      }
      .head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
      }
      .label {
        font-size: 0.8em;
        letter-spacing: 0.06em;
        text-transform: uppercase;
      }
      .head a {
        font-size: 0.85em;
        color: var(--p-muted);
        text-decoration: none;
      }
      .head a:hover {
        color: var(--p-text);
      }
      .total {
        font-family: var(--p-font-mono);
        font-size: 1.85em;
        font-weight: 600;
        line-height: 1.2;
      }
      .sub {
        font-family: var(--p-font-mono);
        font-size: 0.88em;
        margin-top: 2px;
      }
      .rows {
        display: flex;
        flex-direction: column;
      }
      .r {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 0;
        border-top: 1px solid var(--p-border);
        color: inherit;
        text-decoration: none;
      }
      a.r:hover .q {
        text-decoration: underline;
      }
      .r .t {
        flex: 1;
        min-width: 0;
      }
      .q {
        font-size: 0.92em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .q b {
        font-weight: 600;
      }
      .s {
        font-family: var(--p-font-mono);
        font-size: 0.78em;
        color: var(--p-muted);
        margin-top: 2px;
      }
      .pl {
        font-family: var(--p-font-mono);
        font-size: 0.88em;
        white-space: nowrap;
      }
      .actions {
        margin-top: auto;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.timer) clearTimeout(this.timer);
  }

  protected override onSessionReset(): void {
    if (this.timer) clearTimeout(this.timer);
    this.seq++;
    this.data = { state: 'idle' };
  }

  protected override onKitChanged(): void {
    super.onKitChanged();
    void this.load();
  }

  protected override get wantsOwnOrders(): boolean {
    return true;
  }

  /** The user's own order or cancel anywhere on the page (refreshed soon and once it settled). */
  protected override onOwnOrder(): void {
    void this.load(true);
  }

  protected override get wantsSiteEvents(): boolean {
    return true;
  }

  protected override onSiteEvent(e: SiteEvent): void {
    if (isAccountEvent(e) || marketOf(e)) this.onOrder();
  }

  /** Reloads; `quiet` keeps the current view while loading. */
  async load(quiet = false): Promise<void> {
    const seq = ++this.seq;
    if (!quiet || this.data.state !== 'ready') this.data = { state: 'loading' };
    const api = this.api;
    try {
      const [me, pos] = await Promise.all([api.me(), api.positions({ status: 'open', limit: 100 })]);
      const positions = (pos.positions ?? []).filter((p) => Number(p.shares) > 0 && !p.marketResolved);
      const ids = [...new Set(positions.map((p) => p.marketId))];
      const markets = new Map<string, Market>();
      const prices = new Map<string, Prices>();
      await pool(ids, 4, async (id) => {
        const [m, p] = await Promise.all([api.market(id), this.kit.feed.get(id).catch(() => null)]);
        markets.set(id, m);
        if (p) prices.set(id, p);
      });
      let value = 0n;
      let cost = 0n;
      const rows = positions.map((p) => {
        const row = prices.get(p.marketId)?.outcomes ?? null;
        const price = row?.find((o) => o.outcomeId === p.outcomeId)?.price ?? row?.find((o) => o.noOutcomeId === p.outcomeId)?.noPrice ?? null;
        // Predyx's own valuation when given (LMSR: what selling pays), else shares x price
        const v = p.valueSats != null ? BigInt(p.valueSats) : price === null ? 0n : Unit.sharesValueSats(Number(p.shares), price);
        const c = p.costBasisSats ? BigInt(p.costBasisSats) : 0n;
        value += v;
        cost += c;
        return { p, m: markets.get(p.marketId), value: v, cost: c };
      });
      rows.sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
      if (seq === this.seq) this.data = { state: 'ready', data: { me, rows, value, cost } };
    } catch (error) {
      if (seq !== this.seq) return;
      this.data = error instanceof KitError && error.isAuth ? { state: 'ready', data: null } : { state: 'error', error };
    }
  }

  private outcomeTitle(m: Market | undefined, outcomeId: string | null): string {
    if (!m || !outcomeId) return '—';
    const o = m.outcomes.find((x) => x.outcomeId === outcomeId);
    if (o) return o.title;
    const n = m.outcomes.find((x) => x.noOutcomeId === outcomeId);
    return n ? `${n.title} · ${this.t('common.no')}` : '—';
  }

  override render() {
    const head = html`<div class="head"><span class="label muted">${this.t('summary.title')}</span>${this.href ? html`<a href=${this.href} part="view-all">${this.t('summary.viewAll')} →</a>` : nothing}</div>`;
    if (this.data.state === 'idle' || this.data.state === 'loading') {
      return html`<div class="card c" part="card" aria-busy="true">${head}<div class="skeleton" style="height:34px;width:60%"></div><div class="skeleton" style="height:90px"></div><span class="sr-only" role="status">${this.t('common.loading')}</span></div>`;
    }
    if (this.data.state === 'error') return html`<div class="card c" part="card">${head}${this.renderError(this.data.error, () => void this.load())}</div>`;
    const d = this.data.data;
    if (!d) {
      return html`<div class="card c" part="card">${head}
        <div class="total" style="font-size:1.35em">${this.t('summary.signIn')}</div>
        <p class="muted small">${this.t('summary.signInHint')}</p>
        ${this.signInHref ? html`<div class="actions"><a class="btn primary" part="sign-in" href=${this.signInHref}>${this.t('summary.signInAction')}</a></div>` : nothing}
      </div>`;
    }
    const cash = BigInt(d.me.availableSats || '0') + BigInt(d.me.lockedSats || '0');
    const pnl = d.value - d.cost;
    const pct = d.cost > 0n ? ` (${pnl >= 0n ? '+' : '−'}${((Math.abs(Number(pnl)) / Number(d.cost)) * 100).toFixed(1)}%)` : '';
    const link = (id: string) => (this.marketHref ? this.marketHref.replace('{id}', encodeURIComponent(id)) : null);
    return html`<div class="card c" part="card">
      ${head}
      <div>
        <div class="total" part="total" title=${this.t('summary.totalHint')}>${this.money(cash + d.value)}</div>
        <div class="sub">
          ${d.rows.length
            ? html`<span class=${pnl > 0n ? 'pos' : pnl < 0n ? 'neg' : 'muted'}>${this.money(pnl, { signed: true })}</span><span class="muted">${pct} ${this.t('summary.pnl')}</span>`
            : html`<span class="muted">${this.t('summary.cash', { amount: this.money(d.me.availableSats) })}</span>`}
        </div>
      </div>
      <div class="rows" part="positions">
        ${d.rows.length
          ? d.rows.slice(0, Math.max(1, this.max)).map(({ p, m, value, cost }) => {
              const title = this.outcomeTitle(m, p.outcomeId);
              const no = /(^no$| · no$)/i.test(title);
              const shares = Number(p.shares);
              const avg = cost > 0n && shares > 0 ? Number(cost) / shares : null;
              const body = html`<div class="t"><div class="q" title=${m?.title ?? ''}>${m?.title ?? p.marketId}</div><div class="s"><b class=${no ? 'neg' : 'pos'}>${title.toLocaleUpperCase(this.loc)}</b> · ${this.shares(shares)} @ ${this.price(avg)}</div></div>
                <div class="pl ${value - cost > 0n ? 'pos' : value - cost < 0n ? 'neg' : 'muted'}">${this.money(value - cost, { signed: true })}</div>`;
              const url = link(p.marketId);
              return url ? html`<a class="r" href=${url}>${body}</a>` : html`<div class="r">${body}</div>`;
            })
          : html`<div class="r"><div class="t"><div class="q muted">${this.t('summary.noPositions')}</div><div class="s">${this.t('summary.noPositionsHint')}</div></div></div>`}
      </div>
    </div>`;
  }
}

define('predyx-portfolio-summary', PredyxPortfolioSummary);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-portfolio-summary': PredyxPortfolioSummary;
  }
}
