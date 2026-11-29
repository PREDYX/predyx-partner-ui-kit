import type { Market, MarketStatus, Prices } from './types.js';

/**
 * The status to show and trade by: an open market whose end time has passed is closed, even before
 * an event says so (no event is sent when a market reaches its end time).
 */
export function liveStatus(m: Pick<Market, 'status' | 'endTime'>, now = Date.now()): MarketStatus {
  if (m.status === 'open' && m.endTime) {
    const end = new Date(m.endTime).getTime();
    if (Number.isFinite(end) && end <= now) return 'closed';
  }
  return m.status;
}

/** Milliseconds until an open market reaches its end time (null: no end time, or already past). */
export function msUntilEnd(m: Pick<Market, 'status' | 'endTime'>, now = Date.now()): number | null {
  if (m.status !== 'open' || !m.endTime) return null;
  const end = new Date(m.endTime).getTime();
  return Number.isFinite(end) && end > now ? end - now : null;
}

/** Volume and traders: live from the price stream when it carries them, else the market's figures. */
export function liveStats(m: Pick<Market, 'volumeSats' | 'traderCount'>, p: Prices | null | undefined): { volumeSats: string; traderCount: number } {
  return { volumeSats: p?.volumeSats ?? m.volumeSats, traderCount: p?.traderCount ?? m.traderCount };
}
