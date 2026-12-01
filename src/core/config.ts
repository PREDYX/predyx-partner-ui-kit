import { PredyxApi, type ApiOptions } from './api.js';
import type { PriceFormat } from './format.js';
import { I18n, type StringOverrides } from './i18n.js';
import { SiteEvents, type SiteEventsOption } from './site-events.js';
import { PriceFeed, type StreamOptions } from './stream.js';
import type { ThemeInput } from './theme.js';
import { Unit, type UnitConfig } from './units.js';

/**
 * Kit-wide settings, shared by every component on the page. Call `configure()` once at start-up
 * (or use the `<predyx-config>` element); calling it again updates components already on screen.
 */
export interface KitOptions {
  /** Request layer settings, or a ready PredyxApi instance. */
  api?: ApiOptions | PredyxApi;
  /** Shorthand for `api.baseUrl`: where the partner mounted the SDK handler. Default `/predyx`. */
  baseUrl?: string;
  unit?: UnitConfig;
  /** BCP 47 locale for numbers, dates and strings. Default: the page's `<html lang>`, else en. */
  locale?: string;
  /** Per-language string overrides, e.g. `{ en: { 'trade.buy': 'Back' } }`. */
  strings?: StringOverrides;
  /** Live public prices (publishable key + socket.io-client `io`). */
  stream?: StreamOptions;
  /** Default theme for every component; an element's own `theme` wins. */
  theme?: ThemeInput;
  /** Smallest market buy, in sats (bridge minimum). Default 100. */
  minTradeSats?: number;
  /** Smallest limit or stop buy, in shares (bridge minimum; sells start at 1 share). Default 100. */
  minOrderShares?: number;
  /** Prices as a chance (`percent`, "62%", the default) or as the share price in cents (`cents`, "62¢"). */
  priceFormat?: PriceFormat;
  /**
   * Live account and market events from your backend (`GET <baseUrl>/events`, server-sent events):
   * `true`, or `{ url }`. See core/site-events.ts for what to send.
   */
  events?: SiteEventsOption;
}

export interface Kit {
  readonly api: PredyxApi;
  readonly unit: Unit;
  readonly i18n: I18n;
  readonly feed: PriceFeed;
  readonly locale: string;
  readonly theme: ThemeInput | null;
  readonly minTradeSats: bigint;
  readonly minOrderShares: number;
  readonly priceFormat: PriceFormat;
  readonly events: SiteEvents;
  /** Increases on every configure(); components use it to know they must reload. */
  readonly version: number;
  /**
   * Increases on every resetSession(): the signed-in user changed. Components drop what they
   * showed for the previous user (balance, positions, orders, history, toasts) and read again.
   */
  readonly session: number;
}

let options: KitOptions = {};
let kit: Kit | null = null;
let version = 0;
let session = 0;
let sessionKey: unknown = undefined;
const listeners = new Set<(k: Kit) => void>();

function pageLocale(): string {
  const l = typeof document !== 'undefined' ? document.documentElement.lang : '';
  return l || 'en';
}

/** The options the current request layer was made from (kept while they do not change). */
let apiFrom: { api: KitOptions['api']; baseUrl: string } | null = null;

function build(o: KitOptions, previous: Kit | null): Kit {
  // Same request settings (another configure() for the stream, strings or theme, or the first
  // configure() naming the default base URL after an element already read with the defaults):
  // the same request layer, so reads already in flight are shared with the elements that reload
  // now instead of being sent again.
  const baseUrl = o.baseUrl ?? (o.api instanceof PredyxApi ? o.api.baseUrl : o.api?.baseUrl) ?? '/predyx';
  const same = !!previous && !!apiFrom && apiFrom.api === o.api && apiFrom.baseUrl === baseUrl;
  const api = same ? previous.api : o.api instanceof PredyxApi ? o.api : new PredyxApi({ ...(o.api ?? {}), baseUrl: o.baseUrl ?? (o.api as ApiOptions | undefined)?.baseUrl });
  apiFrom = { api: o.api, baseUrl };
  previous?.feed.close();
  previous?.events.close();
  return {
    api,
    unit: new Unit(o.unit),
    i18n: new I18n(o.strings),
    feed: new PriceFeed(api, o.stream),
    locale: o.locale ?? pageLocale(),
    theme: o.theme ?? null,
    minTradeSats: BigInt(Math.max(1, Math.floor(o.minTradeSats ?? 100))),
    minOrderShares: Math.max(1, Math.floor(o.minOrderShares ?? 100)),
    priceFormat: o.priceFormat === 'cents' ? 'cents' : 'percent',
    events: new SiteEvents(o.events === true ? `${api.baseUrl.replace(/\/+$/, '')}/events` : o.events && typeof o.events === 'object' ? o.events.url : null),
    version: ++version,
    session,
  };
}

/** Merges options into the current settings and refreshes every component. */
export function configure(next: KitOptions): Kit {
  options = {
    ...options,
    ...next,
    strings: next.strings ? { ...(options.strings ?? {}), ...next.strings } : options.strings,
  };
  kit = build(options, kit);
  listeners.forEach((fn) => fn(kit!));
  return kit;
}

/**
 * The signed-in user on the partner's site changed (sign-out, another sign-in). Forgets every
 * per-user read the kit holds (requests in flight are not shared with the new user), closes the
 * per-user event connection and opens it again (with the new user's cookie), and makes every
 * element on the page drop the previous user's data and load again. Public data (the price
 * stream, the unit rate, strings) is kept.
 *
 * `userKey` (optional): the new user's id, or any value that changes with the user (null when
 * signed out). It is recorded, and a call with the same key as the one recorded does nothing;
 * any other call resets. To tell the kit who is signed in on every render or route change
 * without a reset the first time, use `setSessionUser()`.
 */
export function resetSession(userKey?: unknown): Kit {
  const current = getKit();
  if (userKey !== undefined) {
    if (sessionKeySet && Object.is(sessionKey, userKey)) return current;
    sessionKey = userKey;
    sessionKeySet = true;
  }
  session++;
  current.events.close();
  kit = {
    ...current,
    // a fresh request layer: nothing in flight for the previous user is handed to the new one
    api: current.api.withBaseUrl(current.api.baseUrl),
    events: new SiteEvents(current.events.url),
    version: ++version,
    session,
  };
  listeners.forEach((fn) => fn(kit!));
  return kit;
}

/**
 * Who is signed in on the partner's site (their id or any value that changes with the user,
 * null when signed out), safe to call on every render or route change: the first call only
 * records the user, the same user again does nothing, another user resets the session (see
 * `resetSession()`). `<predyx-config user-key>` and the React provider's `userKey` use it.
 */
export function setSessionUser(userKey: unknown): Kit {
  if (!sessionKeySet) {
    sessionKey = userKey;
    sessionKeySet = true;
    return getKit();
  }
  return resetSession(userKey);
}
let sessionKeySet = false;

/** The current settings (built with defaults on first use). */
export function getKit(): Kit {
  if (!kit) kit = build(options, null);
  return kit;
}

export function onKitChange(fn: (k: Kit) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Test helper: back to defaults. */
export function resetKit(): void {
  kit?.feed.close();
  kit?.events.close();
  options = {};
  kit = null;
  apiFrom = null;
  sessionKey = undefined;
  sessionKeySet = false;
}
