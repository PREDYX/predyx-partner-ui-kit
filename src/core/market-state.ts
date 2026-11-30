import type { Market, MarketStatus, OutcomePrice, Prices } from './types.js';

type StatusFields = Pick<Market, 'status'> & Partial<Pick<Market, 'winningOutcomeId'>>;

/**
 * A voided market: every stake refunded, no winner. The bridge is adding the status `voided`;
 * until then a resolved market without a winning outcome is a voided one (and a backend that
 * marks it `voided: true` on another status, such as the partner demo's simulator, is too).
 */
export function isVoided(m: StatusFields): boolean {
  return m.status === 'voided' || (m as { voided?: unknown }).voided === true || (m.status === 'resolved' && 'winningOutcomeId' in m && !m.winningOutcomeId);
}

/** Resolved with a winner (not voided). */
export function isResolved(m: StatusFields): boolean {
  return m.status === 'resolved' && !isVoided(m);
}

/** Settled for good: resolved with a winner, or voided. No trading and no live prices any more. */
export function isSettled(m: Pick<Market, 'status'>): boolean {
  return m.status === 'resolved' || m.status === 'voided' || (m as { voided?: unknown }).voided === true;
}

/** The winning outcome of a resolved market (null: not resolved, or voided). */
export function winnerOf<M extends Pick<Market, 'status' | 'winningOutcomeId' | 'outcomes'>>(m: M): M['outcomes'][number] | null {
  return isResolved(m) ? (m.outcomes.find((o) => o.outcomeId === m.winningOutcomeId) ?? null) : null;
}

/**
 * What winning shares pay at resolution: 1 sat each minus the market's win fee (`fees.winBps`,
 * rounded down), minus Predyx's fixed 1 sat per payout (the resolution service's rule); never
 * negative.
 */
export function winPayoutSats(m: Partial<Pick<Market, 'fees'>> | null | undefined, shares: number): bigint {
  const whole = Math.floor(Math.max(0, Number(shares) || 0));
  if (!whole) return 0n;
  const fee = Math.floor((whole * (m?.fees?.winBps ?? 0)) / 10_000);
  return BigInt(Math.max(0, whole - fee - 1));
}

/**
 * The status to show and trade by: an open market whose end time has passed is closed, even before
 * an event says so (no event is sent when a market reaches its end time); a resolved market
 * without a winner is voided.
 */
export function liveStatus(m: Pick<Market, 'status' | 'endTime'> & Partial<Pick<Market, 'winningOutcomeId'>>, now = Date.now()): MarketStatus {
  if (isVoided(m)) return 'voided';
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

/**
 * An outcome's price change in probability points (0.031 = 3.1 points): over the last day, else
 * the last hour.
 */
export function outcomeChange(row: Pick<OutcomePrice, 'change1d' | 'change1h'> | null | undefined): { value: number; period: '1d' | '1h' } | null {
  const norm = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const d = norm(row?.change1d);
  if (d !== null) return { value: d, period: '1d' };
  const h = norm(row?.change1h);
  return h !== null ? { value: h, period: '1h' } : null;
}

/** Volume and traders: live from the price stream when it carries them, else the market's figures. */
export function liveStats(m: Pick<Market, 'volumeSats' | 'traderCount'>, p: Prices | null | undefined): { volumeSats: string; traderCount: number } {
  return { volumeSats: p?.volumeSats ?? m.volumeSats, traderCount: p?.traderCount ?? m.traderCount };
}

/**
 * When a settled market was resolved or voided: `resolvedAt` when the bridge sends it, else its
 * end time once that has passed (a market resolved early has a later end time, which is no date
 * of the result). Null when unknown.
 */
export function settledAt(m: Partial<Pick<Market, 'resolvedAt' | 'endTime'>>, now = Date.now()): string | null {
  if (m.resolvedAt) return m.resolvedAt;
  const end = m.endTime ? new Date(m.endTime).getTime() : NaN;
  return Number.isFinite(end) && end <= now ? m.endTime! : null;
}
