import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { ApiOptions, IoLike, Kit, KitOptions, PriceFormat, SiteEventsOption, StringOverrides, ThemeInput, UnitConfig } from '@predyxcom/partner-ui-kit';
import { applyOptions, applyUserKey, isBrowser, kitIfLoaded, loadKit, setPendingOptions } from './kit.js';

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface PredyxProviderProps {
  /** Publishable key from the partner panel (`pub_` + 24 hex). Without it prices are polled. */
  publishableKey?: string;
  /** socket.io-client's `io`, for live prices: `import { io } from 'socket.io-client'`. */
  io?: IoLike;
  /** Price stream origin. Default `https://stream.predyx.com`; change it only for a local stand-in. */
  streamUrl?: string;
  /** Poll interval without a live stream, ms. Default 10000; 0 turns polling off. */
  pollMs?: number;
  /** Where your server mounted the SDK handler. Default `/predyx`. */
  baseUrl?: string;
  /** Request options (credentials, headers such as a CSRF token, timeouts). */
  api?: ApiOptions;
  /** How money is shown: your coin or currency, e.g. `{ code: 'TIDE', satsPerUnit: 10 }`. Whole units unless `decimals`. */
  unit?: UnitConfig;
  locale?: string;
  /** `percent` ("62%", default) or `cents` ("62¢"). */
  priceFormat?: PriceFormat;
  theme?: ThemeInput;
  /** Live account events from your server (`GET <baseUrl>/events`). */
  events?: SiteEventsOption;
  strings?: StringOverrides;
  minTradeSats?: number;
  /** Anything else `configure()` takes; the named props win. */
  options?: KitOptions;
  /**
   * The signed-in user on your site: their id, or any value that changes with the user (`null`
   * when signed out). When it changes, the kit forgets the previous user's reads, reopens the
   * per-user event connection, and every element and hook drops the previous user's balance,
   * positions, orders, transactions and notifications and loads again (see `resetSession()`).
   * No remount needed. Leave it out if your site reloads the page on sign-in and sign-out.
   */
  userKey?: string | number | null;
  children?: ReactNode;
}

export interface PredyxContextValue {
  /** The configured kit, once loaded in the browser; null on the server and while loading. */
  kit: Kit | null;
  /** Changes when the kit is reconfigured or its unit rate is read (hooks re-read then). */
  revision: number;
}

const Ctx = createContext<PredyxContextValue>({ kit: null, revision: 0 });

/** A key that changes when the options change (functions by identity). */
function optionsKey(o: unknown): string {
  return JSON.stringify(o, (_k, v: unknown) => (typeof v === 'function' ? `fn:${fnId(v as (...a: unknown[]) => unknown)}` : v));
}
const fnIds = new WeakMap<object, number>();
let fnCounter = 0;
function fnId(f: (...a: unknown[]) => unknown): number {
  let id = fnIds.get(f);
  if (id === undefined) fnIds.set(f, (id = ++fnCounter));
  return id;
}

/**
 * Configures the kit for everything inside it: calls `configure()` from `@predyxcom/partner-ui-kit`
 * in the browser (never on the server) and again when a prop changes. Keep object and function
 * props stable (module constants or useMemo / useCallback) so the kit is not reconfigured on
 * every render.
 */
export function PredyxProvider(props: PredyxProviderProps) {
  const { children, publishableKey, io, streamUrl, pollMs, baseUrl, api, unit, locale, priceFormat, theme, events, strings, minTradeSats, options, userKey } = props;
  const key = optionsKey([publishableKey, io, streamUrl, pollMs, baseUrl, api, unit, locale, priceFormat, theme, events, strings, minTradeSats, options]);
  const opts = useMemo<KitOptions>(() => {
    const stream = { ...(options?.stream ?? {}) };
    if (publishableKey !== undefined) stream.publishableKey = publishableKey;
    if (io !== undefined) stream.io = io;
    if (streamUrl !== undefined) stream.url = streamUrl;
    if (pollMs !== undefined) stream.pollMs = pollMs;
    const o: KitOptions = { ...(options ?? {}), stream };
    if (baseUrl !== undefined) o.baseUrl = baseUrl;
    if (api !== undefined) o.api = api;
    if (unit !== undefined) o.unit = unit;
    if (locale !== undefined) o.locale = locale;
    if (priceFormat !== undefined) o.priceFormat = priceFormat;
    if (theme !== undefined) o.theme = theme;
    if (events !== undefined) o.events = events;
    if (strings !== undefined) o.strings = strings;
    if (minTradeSats !== undefined) o.minTradeSats = minTradeSats;
    return o;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Before any element loads: the kit is configured with these options first (see kit.ts).
  // When the kit has loaded already (a provider mounted later), its children's elements connect
  // during this commit: the options are applied now, once per change (applyOptions is idempotent).
  if (isBrowser()) {
    setPendingOptions(opts, key);
    const loaded = kitIfLoaded();
    if (loaded) applyOptions(loaded, opts, key);
  }

  const [state, setState] = useState<PredyxContextValue>({ kit: null, revision: 0 });
  const setKit = (k: Kit) => setState((s) => ({ kit: k, revision: s.revision + 1 }));

  useEffect(() => {
    if (!isBrowser()) return;
    let off: (() => void) | null = null;
    let alive = true;
    void loadKit().then((m) => {
      if (!alive) return;
      off = m.onKitChange((k) => setKit(k));
      applyOptions(m, opts, key);
      const k = m.getKit();
      setKit(k);
      // a unit with a rate source: read the rate so money can be shown
      void k.unit.refresh().then(() => {
        if (alive) setKit(m.getKit());
      }, () => undefined);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [opts, key]);

  // The signed-in user. Before paint (a layout effect in the browser), so the previous user's
  // data is never shown for a frame; idempotent for the same key (StrictMode, re-renders).
  useIsoLayoutEffect(() => {
    if (isBrowser()) applyUserKey(userKey === undefined ? undefined : (userKey ?? null));
  }, [userKey]);

  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

/** The kit inside `<PredyxProvider>` (null on the server and until it has loaded). */
export function usePredyx(): PredyxContextValue {
  return useContext(Ctx);
}
