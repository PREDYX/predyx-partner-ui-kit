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
  readonly priceFormat: PriceFormat;
  readonly events: SiteEvents;
  /** Increases on every configure(); components use it to know they must reload. */
  readonly version: number;
}

let options: KitOptions = {};
let kit: Kit | null = null;
let version = 0;
const listeners = new Set<(k: Kit) => void>();

function pageLocale(): string {
  const l = typeof document !== 'undefined' ? document.documentElement.lang : '';
  return l || 'en';
}

function build(o: KitOptions, previous: Kit | null): Kit {
  const api = o.api instanceof PredyxApi ? o.api : new PredyxApi({ ...(o.api ?? {}), baseUrl: o.baseUrl ?? (o.api as ApiOptions | undefined)?.baseUrl });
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
    priceFormat: o.priceFormat === 'cents' ? 'cents' : 'percent',
    events: new SiteEvents(o.events === true ? `${api.baseUrl.replace(/\/+$/, '')}/events` : o.events && typeof o.events === 'object' ? o.events.url : null),
    version: ++version,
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
}
