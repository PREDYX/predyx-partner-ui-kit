/**
 * The visitor's watchlist: market ids kept in this browser (localStorage). The partner API has no
 * server-side watchlist, so it does not follow the user to another device. Components show a
 * bookmark button on cards and `<predyx-markets watchlist>` lists only watched markets; every
 * change is announced as `predyx-watchlist-change` { marketId, watched, ids } on `document`.
 */
const KEY = 'predyx-watchlist';
const EVENT = 'predyx-watchlist-change';

function read(): string[] {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const watchlist = {
  ids(): string[] {
    return read();
  },
  has(marketId: string): boolean {
    return read().includes(marketId);
  },
  /** Adds or removes a market; returns whether it is watched now. */
  toggle(marketId: string): boolean {
    const ids = read();
    const watched = !ids.includes(marketId);
    const next = watched ? [marketId, ...ids].slice(0, 500) : ids.filter((x) => x !== marketId);
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
    } catch {
      // private mode: the change lasts for this page only
    }
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent(EVENT, { detail: { marketId, watched, ids: next } }));
    return watched;
  },
  /** Listens for changes from any component on the page. */
  on(fn: () => void): () => void {
    if (typeof document === 'undefined') return () => {};
    document.addEventListener(EVENT, fn);
    return () => document.removeEventListener(EVENT, fn);
  },
};
