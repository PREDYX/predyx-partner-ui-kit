import { describe, expect, it } from 'vitest';
import { liveStats, liveStatus, msUntilEnd } from '../src/core/market-state.ts';

describe('market state', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  it('an open market past its end time counts as closed (no event comes for that)', () => {
    expect(liveStatus({ status: 'open', endTime: '2026-11-30T11:59:59Z' }, now)).toBe('closed');
    expect(liveStatus({ status: 'open', endTime: '2026-11-30T12:00:01Z' }, now)).toBe('open');
    expect(liveStatus({ status: 'open', endTime: null }, now)).toBe('open');
    expect(liveStatus({ status: 'paused', endTime: '2026-11-30T11:00:00Z' }, now)).toBe('paused');
  });
  it('time to the end, for locking the trade panel on time', () => {
    expect(msUntilEnd({ status: 'open', endTime: '2026-11-30T12:00:05Z' }, now)).toBe(5_000);
    expect(msUntilEnd({ status: 'open', endTime: '2026-11-30T11:00:00Z' }, now)).toBeNull();
    expect(msUntilEnd({ status: 'resolved', endTime: '2026-11-30T13:00:00Z' }, now)).toBeNull();
  });
  it('volume and traders follow the live price when it carries them', () => {
    const m = { volumeSats: '100', traderCount: 2 };
    expect(liveStats(m, null)).toEqual({ volumeSats: '100', traderCount: 2 });
    expect(liveStats(m, { marketId: 'x', outcomes: [], updatedAt: null, volumeSats: '150', traderCount: 3 })).toEqual({ volumeSats: '150', traderCount: 3 });
    expect(liveStats(m, { marketId: 'x', outcomes: [], updatedAt: null })).toEqual({ volumeSats: '100', traderCount: 2 });
  });
});
