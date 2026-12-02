import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FeedMode, Kit, Market, Me, MoneyOptions, Position, Prices } from '@predyxcom/partner-ui-kit';
import { kitIfLoaded } from './kit.js';
import { usePredyx } from './provider.js';

export interface Resource<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  /** Reads again now. */
  refresh: () => void;
}

/**
 * Loads `read(kit)` once the kit is ready, again when `key` changes, and again after the user's
 * own orders and account events when `account` is set (soon, and once the fill has settled).
 */
function useKitResource<T>(read: ((kit: Kit) => Promise<T>) | null, key: string, account: boolean): Resource<T> {
  const { kit, revision } = usePredyx();
  // `session`: the kit session (signed-in user) the data was read for.
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: unknown; session?: number }>({ data: null, loading: !!read, error: null });
  const readRef = useRef(read);
  readRef.current = read;
  const seq = useRef(0);

  const run = useCallback(() => {
    const r = readRef.current;
    if (!kit || !r) return;
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    r(kit).then(
      (data) => mine === seq.current && setState({ data, loading: false, error: null, session: kit.session }),
      (error: unknown) => mine === seq.current && setState((s) => ({ data: s.data, loading: false, error })),
    );
  }, [kit]);

  useEffect(() => {
    if (read) run();
    else setState({ data: null, loading: false, error: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, key, revision]);

  useEffect(() => {
    const m = kitIfLoaded();
    if (!account || !kit || !m) return;
    const follow = new m.FollowUp(run);
    const onOrder = () => follow.run();
    document.addEventListener('predyx-order-placed', onOrder);
    document.addEventListener('predyx-order-cancelled', onOrder);
    const off = kit.events.on((e) => m.isAccountEvent(e) && run());
    return () => {
      follow.cancel();
      document.removeEventListener('predyx-order-placed', onOrder);
      document.removeEventListener('predyx-order-cancelled', onOrder);
      off();
    };
  }, [account, kit, run]);

  // Another user signed in (resetSession / the provider's userKey): the previous user's data is
  // never returned, from the very render the new session arrives in, not when the new read answers.
  if (kit && state.session !== undefined && state.session !== kit.session) return { data: null, loading: !!read, error: null, refresh: run };
  return { data: state.data, loading: state.loading, error: state.error, refresh: run };
}

/** A 401 from your server means "not signed in": data null, no error. */
const signedInOnly = async <T,>(p: Promise<T>): Promise<T | null> => {
  try {
    return await p;
  } catch (e) {
    if ((e as { isAuth?: boolean } | null)?.isAuth) return null;
    throw e;
  }
};

/**
 * Live prices of a market: from the public price stream when it is live, else polled from your
 * server (the same shared feed every kit element uses). null until the first price arrives.
 */
export function useLivePrices(marketId: string | null | undefined): Prices | null {
  const { kit } = usePredyx();
  const [prices, setPrices] = useState<Prices | null>(null);
  useEffect(() => {
    setPrices(marketId && kit ? kit.feed.peek(marketId) : null);
    if (!kit || !marketId) return;
    return kit.feed.subscribe(marketId, setPrices);
  }, [kit, marketId]);
  return prices;
}

/** One outcome's live price (0..1); the first outcome when `outcomeId` is left out. */
export function useOutcomePrice(marketId: string | null | undefined, outcomeId?: string): number | null {
  const p = useLivePrices(marketId);
  const row = outcomeId ? p?.outcomes.find((o) => o.outcomeId === outcomeId) : p?.outcomes[0];
  return row?.price ?? null;
}

/** Whether prices are `live` (stream), `polling` or `off`. */
export function useFeedMode(): FeedMode {
  const { kit } = usePredyx();
  const [mode, setMode] = useState<FeedMode>(kit?.feed.mode ?? 'off');
  useEffect(() => {
    if (!kit) return;
    setMode(kit.feed.mode);
    return kit.feed.onMode(setMode);
  }, [kit]);
  return mode;
}

/** A market (title, outcomes, status, volume …) from your server. */
export function useMarket(marketId: string | null | undefined): Resource<Market> {
  return useKitResource(marketId ? (k) => k.api.market(marketId) : null, marketId ?? '', false);
}

/**
 * The signed-in user: `data` is null when nobody is signed in on your site. Refreshed after the
 * user's own orders and on account events.
 */
export function useMe(): Resource<Me> & { signedIn: boolean | null } {
  const r = useKitResource((k) => signedInOnly(k.api.me()), 'me', true);
  return { ...(r as Resource<Me>), signedIn: r.loading && r.data === null ? null : r.data !== null };
}

/** The user's available balance in sats (string), or null; format it with useFormat().money. */
export function useBalance(): Resource<string> & { signedIn: boolean | null } {
  const me = useMe();
  return { ...me, data: me.data ? me.data.availableSats : null };
}

/** The user's positions (`open` by default). Refreshed after orders and account events. */
export function usePositions(status: 'open' | 'closed' | 'resoluted' | 'exited' | 'all' = 'open'): Resource<Position[]> {
  const r = useKitResource(async (k) => (await signedInOnly(k.api.positions({ status, limit: 100 })))?.positions ?? [], `positions:${status}`, true);
  return r as Resource<Position[]>;
}

export interface Format {
  /**
   * Sats in your display unit (whole units unless the unit has decimals), rounded in the
   * platform's favour: down by default, `{ round: 'up' }` for what the user pays.
   */
  money: (sats: bigint | string | number | null | undefined, o?: MoneyOptions) => string;
  /** 0..1 as a chance ("62%") or in cents ("62¢"), as configured. */
  price: (p: number | null | undefined) => string;
  /** Whole shares, rounded down. */
  shares: (n: number | null | undefined) => string;
}

/** Formatting with the kit's unit, locale and price format. Placeholders until the kit is ready. */
export function useFormat(): Format {
  const { kit, revision } = usePredyx();
  return useMemo<Format>(() => {
    const m = kitIfLoaded();
    if (!kit || !m) return { money: () => '…', price: () => '…', shares: () => '…' };
    return {
      money: (sats, o) => {
        if (sats === null || sats === undefined || sats === '') return '—';
        if (!kit.unit.ready) return '…';
        return m.formatMoney(sats, kit.unit, kit.locale, { satsLabel: kit.i18n.t(kit.locale, 'common.sats'), ...o });
      },
      price: (p) => m.formatPrice(p, kit.locale, kit.priceFormat),
      shares: (n) => m.formatShares(n, kit.locale),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit, revision]);
}
