import { html, LitElement, nothing, type PropertyDeclarations, type PropertyValues, type TemplateResult } from 'lit';
import { KitError, type PredyxApi } from '../core/api.js';
import { getKit, onKitChange, type Kit } from '../core/config.js';
import { formatDate, formatMoney, formatPrice, formatRelative, formatShares, type MoneyOptions } from '../core/format.js';
import type { StringKey } from '../core/i18n.js';
import { FollowUp } from '../core/follow-up.js';
import type { SiteEvent } from '../core/site-events.js';
import { modeOf, parseTheme, themeVars, type ThemeInput } from '../core/theme.js';
import type { MarketStatus } from '../core/types.js';

/** Loading state of one piece of data. */
export type Load<T> = { state: 'idle' } | { state: 'loading'; data?: T } | { state: 'ready'; data: T } | { state: 'error'; error: unknown; data?: T };

/**
 * Base for every kit element: shared settings, strings, money formatting in the display unit,
 * theming, and `predyx-*` events (bubbling, composed, so they reach the partner's page).
 */
export class KitElement extends LitElement {
  static override properties: PropertyDeclarations = {
    locale: { type: String },
    baseUrl: { type: String, attribute: 'base-url' },
    theme: {
      // Attribute: "light" | "dark" | "auto" | JSON. Property: the same or a theme object.
      converter: { fromAttribute: (v: string | null) => parseTheme(v) },
    },
  };

  declare locale: string | undefined;
  /** This element's own backend route, instead of the kit-wide `baseUrl` (rarely needed). */
  declare baseUrl: string | undefined;
  declare theme: ThemeInput | null | undefined;

  protected kit: Kit = getKit();
  private ownApi: PredyxApi | null = null;
  private offKit: (() => void) | null = null;
  private offEvents: (() => void) | null = null;
  private offTick: (() => void) | null = null;
  private ownOrderFollowUp: FollowUp | null = null;
  private lastOwnOrder: Event | null = null;
  private readonly onOwnOrderEvent = (e: Event) => {
    this.lastOwnOrder = e;
    this.ownOrderFollowUp ??= new FollowUp(() => this.lastOwnOrder && this.onOwnOrder(this.lastOwnOrder));
    this.ownOrderFollowUp.run();
  };
  private appliedVars: string[] = [];
  /** Set when the unit's rate source failed; money shows a placeholder. */
  protected unitError = false;

  override connectedCallback(): void {
    super.connectedCallback();
    this.kit = getKit();
    // Moved or re-attached after another user signed in: what it showed is dropped first.
    if (this.sessionSeen !== null && this.sessionSeen !== this.kit.session) this.onSessionReset();
    this.sessionSeen = this.kit.session;
    this.offKit = onKitChange((k) => {
      this.kit = k;
      const userChanged = k.session !== this.sessionSeen;
      this.sessionSeen = k.session;
      if (userChanged) {
        this.ownOrderFollowUp?.cancel();
        this.lastOwnOrder = null;
        this.onSessionReset();
      }
      this.unitError = false;
      this.listenSiteEvents();
      this.listenTicks();
      this.onKitChanged();
    });
    this.listenSiteEvents();
    this.listenTicks();
    if (this.wantsOwnOrders) {
      document.addEventListener('predyx-order-placed', this.onOwnOrderEvent);
      document.addEventListener('predyx-order-cancelled', this.onOwnOrderEvent);
    }
    void this.refreshUnit();
  }

  private listenTicks(): void {
    this.offTick?.();
    this.offTick = this.wantsTicks ? this.kit.feed.onTick(() => this.onTick()) : null;
  }

  /**
   * Subclasses that show data the user's own orders change (balance, positions, orders, the book)
   * set this and override onOwnOrder. It runs twice after each order or cancel anywhere on the
   * page: soon, and again once the fill has settled (see core/follow-up.ts).
   */
  protected get wantsOwnOrders(): boolean {
    return false;
  }

  /** The user placed or cancelled an order (`predyx-order-placed` / `predyx-order-cancelled`). */
  protected onOwnOrder(_e: Event): void {}

  /** Subclasses that refresh on the polling cadence set this and override onTick. */
  protected get wantsTicks(): boolean {
    return false;
  }

  /** Every `stream.pollMs` while the tab is visible (check `kit.feed.mode` for live data). */
  protected onTick(): void {}

  private listenSiteEvents(): void {
    this.offEvents?.();
    this.offEvents = this.wantsSiteEvents ? this.kit.events.on((e) => this.onSiteEvent(e)) : null;
  }

  /** Subclasses that react to live account / market events set this and override onSiteEvent. */
  protected get wantsSiteEvents(): boolean {
    return false;
  }

  /** A live event from the partner's backend (configure({ events })). */
  protected onSiteEvent(_e: SiteEvent): void {}

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.offKit?.();
    this.offKit = null;
    this.offEvents?.();
    this.offEvents = null;
    this.offTick?.();
    this.offTick = null;
    this.ownOrderFollowUp?.cancel();
    document.removeEventListener('predyx-order-placed', this.onOwnOrderEvent);
    document.removeEventListener('predyx-order-cancelled', this.onOwnOrderEvent);
  }

  /** The kit session (signed-in user) this element last showed; null before it first connected. */
  private sessionSeen: number | null = null;

  /**
   * The signed-in user changed (resetSession()). Elements that show the user's own data drop it
   * here, synchronously, so nothing of the previous user stays on screen; onKitChanged() runs
   * right after and loads again.
   */
  protected onSessionReset(): void {}

  /** Settings changed (configure() called again). Default: re-read the rate and re-render. */
  protected onKitChanged(): void {
    void this.refreshUnit();
    this.requestUpdate();
  }

  /** Reads the display unit's rate through the SDK (instant for fixed rates). */
  protected async refreshUnit(): Promise<boolean> {
    try {
      await this.kit.unit.refresh();
      this.unitError = false;
      this.requestUpdate();
      return true;
    } catch {
      this.unitError = true;
      this.requestUpdate();
      return false;
    }
  }

  protected override willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    const theme = this.theme ?? this.kit.theme;
    const mode = modeOf(theme);
    if (this.getAttribute('data-mode') !== mode) this.setAttribute('data-mode', mode);
    for (const name of this.appliedVars) this.style.removeProperty(name);
    this.appliedVars = [];
    if (theme && typeof theme === 'object') {
      for (const [name, value] of Object.entries(themeVars(theme))) {
        this.style.setProperty(name, value);
        this.appliedVars.push(name);
      }
    }
  }

  // ------------------------------------------------------------------ helpers for subclasses

  /** The request layer: the kit's, or one for this element's `base-url`. */
  protected get api(): PredyxApi {
    if (!this.baseUrl) return this.kit.api;
    if (!this.ownApi || this.ownApi.baseUrl !== this.baseUrl || this.ownApiOf !== this.kit.api) {
      this.ownApi = this.kit.api.withBaseUrl(this.baseUrl);
      this.ownApiOf = this.kit.api;
    }
    return this.ownApi;
  }
  private ownApiOf: PredyxApi | null = null;

  protected get loc(): string {
    return this.locale || this.kit.locale;
  }

  protected t(key: StringKey, vars?: Record<string, string | number>): string {
    return this.kit.i18n.t(this.loc, key, vars);
  }

  /** Sats in the partner's display unit. "…" until the rate is known. */
  protected money(sats: bigint | string | number | null | undefined, o: MoneyOptions = {}): string {
    if (sats === null || sats === undefined || sats === '') return '—';
    if (!this.kit.unit.ready) return this.unitError ? '—' : '…';
    try {
      return formatMoney(sats, this.kit.unit, this.loc, { satsLabel: this.t('common.sats'), ...o });
    } catch {
      return '—';
    }
  }

  protected price(p: number | null | undefined): string {
    return formatPrice(p, this.loc, this.kit.priceFormat);
  }

  protected shares(n: number | null | undefined): string {
    return formatShares(n, this.loc);
  }

  protected date(iso: string | null | undefined, withTime = false): string {
    return formatDate(iso, this.loc, withTime);
  }

  protected relative(iso: string | null | undefined): string {
    return formatRelative(iso, this.loc);
  }

  protected statusLabel(s: MarketStatus): string {
    return this.t(`status.${s}` as StringKey);
  }

  /** Dispatches `predyx-<name>`; returns false if a listener called preventDefault(). */
  protected emit<T>(name: string, detail: T, cancelable = false): boolean {
    return this.dispatchEvent(new CustomEvent(`predyx-${name}`, { detail, bubbles: true, composed: true, cancelable }));
  }

  protected errorText(err: unknown): string {
    if (err instanceof KitError) {
      if (err.isAuth) return this.t('error.signIn');
      if (err.code === 'timeout') return this.t('error.timeout');
      if (err.isNetwork) return this.t('error.network');
      if (err.status === 429 || err.code === 'rate_limited') return this.t('error.rateLimited');
      if (err.status === 404) return this.t('error.notFound');
      if (err.code === 'SUB_USER_FROZEN') return this.t('trade.frozenUser');
      if (err.code === 'INSUFFICIENT_BALANCE') return this.t('trade.v.balance');
      if (err.serverMessage) return err.serverMessage;
    }
    return this.t('error.generic');
  }

  protected renderError(err: unknown, retry?: () => void): TemplateResult {
    return html`<div class="state" role="alert">
      <p>${this.errorText(err)}</p>
      ${retry ? html`<button class="btn sm" @click=${retry}>${this.t('common.retry')}</button>` : nothing}
    </div>`;
  }

  protected renderStatus(s: MarketStatus): TemplateResult {
    return html`<span class="badge ${s}" part="status"><span class="dot" aria-hidden="true"></span>${this.statusLabel(s)}</span>`;
  }
}

/** "crypto" -> "Crypto" (category labels). */
export const capitalize = (s: string): string => s.slice(0, 1).toLocaleUpperCase() + s.slice(1);

/** Runs `fn` over items with at most `n` at a time. */
export async function pool<T, R>(items: readonly T[], n: number, fn: (item: T) => Promise<R>): Promise<Array<PromiseSettledResult<R>>> {
  const out: Array<PromiseSettledResult<R>> = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: 'fulfilled', value: await fn(items[i]!) };
      } catch (reason) {
        out[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

export function define(name: string, ctor: CustomElementConstructor): void {
  if (typeof customElements !== 'undefined' && !customElements.get(name)) customElements.define(name, ctor);
}
