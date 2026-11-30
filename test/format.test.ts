import { describe, expect, it } from 'vitest';
import { DisplayUnit } from '../../partner-sdk/src/display-unit.ts';
import { formatDecimal, formatMoney, formatPrice, formatRelative, formatShares, percentToPrice } from '../src/core/format.ts';
import { Unit } from '../src/core/units.ts';

describe('formatDecimal', () => {
  it('groups and uses the locale separators, exactly for big numbers', () => {
    expect(formatDecimal('1234567.5', 'en', { minDecimals: 2 })).toBe('1,234,567.50');
    expect(formatDecimal('1234567.5', 'de', { minDecimals: 2 })).toBe('1.234.567,50');
    expect(formatDecimal('123456789012345678901234', 'en')).toBe('123,456,789,012,345,678,901,234');
  });
  it('cuts towards zero and keeps the sign, but never shows −0', () => {
    expect(formatDecimal('1.999', 'en', { maxDecimals: 2 })).toBe('1.99');
    expect(formatDecimal('-12.5', 'en')).toBe('−12.5');
    expect(formatDecimal('-0.001', 'en', { maxDecimals: 2 })).toBe('0');
  });
});

describe('formatMoney', () => {
  it('sats', () => {
    const u = new Unit();
    expect(formatMoney('1234', u, 'en')).toBe('1,234 sats');
    expect(formatMoney(1234n, u, 'de', { satsLabel: 'sat' })).toBe('1.234 sat');
    expect(formatMoney('250', u, 'en', { signed: true })).toBe('+250 sats');
    expect(formatMoney('0', u, 'en', { signed: true })).toBe('0 sats');
    expect(formatMoney('-250', u, 'en', { signed: true })).toBe('−250 sats');
  });
  it('a partner coin (suffix) and a currency symbol (prefix)', () => {
    const mana = new Unit({ code: 'mana', satsPerUnit: 10 });
    expect(formatMoney('1234', mana, 'en')).toBe('123 MANA');
    const usd = new Unit({ code: 'USD', decimals: 2, symbol: '$', satsPerUnit: '1050' });
    expect(formatMoney('105000', usd, 'en')).toBe('$100.00');
    expect(formatMoney('1049', usd, 'en')).toBe('$0.99'); // rounded down, never up
    expect(formatMoney('-1050', usd, 'en', { signed: true })).toBe('−$1.00');
    expect(formatMoney('1050', usd, 'en', { signed: true })).toBe('+$1.00');
  });
  it('compact form for volume', () => {
    expect(formatMoney('1250000', new Unit(), 'en', { compact: true })).toBe('1.3M sats');
  });
});

describe('Unit matches the SDK DisplayUnit', () => {
  it('fromSats and toSats agree with the SDK for a fixed rate', async () => {
    const cfg = { code: 'USD', decimals: 2, satsPerUnit: '1049.5' };
    const u = new Unit(cfg);
    const du = new DisplayUnit(cfg);
    // The kit pads to the unit's decimals for display; the SDK drops trailing zeros.
    const trim = (s: string) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);
    for (const sats of ['0', '1', '1049', '1050', '999999', '123456789']) expect(trim(u.fromSats(sats))).toBe(trim(await du.fromSats(sats)));
    for (const amount of ['0.01', '1', '12.34', '1000.5']) {
      expect(await u.toSats(amount)).toBe((await du.toSats(amount)).amountSats);
      expect(String(u.toSatsSync(amount))).toBe((await du.toSats(amount)).amountSats);
    }
  });
  it('a rate source must be refreshed before rendering', async () => {
    let rate = 100;
    const u = new Unit({ code: 'EUR', decimals: 2, satsPerUnit: async () => rate, cacheMs: 0 });
    expect(u.ready).toBe(false);
    expect(() => u.fromSats('1')).toThrow(/refresh/);
    expect(u.toSatsSync('1')).toBeNull();
    await u.refresh();
    expect(u.fromSats('250')).toBe('2.50');
    rate = 200;
    await u.refresh();
    expect(u.fromSats('250')).toBe('1.25');
  });
  it('sats input drops fractions; bad input is refused', async () => {
    const u = new Unit();
    expect(await u.toSats('12.9')).toBe('12');
    await expect(u.toSats('-1')).rejects.toThrow();
    expect(u.toSatsSync('1e3')).toBeNull();
  });
  it('share value is whole sats, rounded down', () => {
    expect(Unit.sharesValueSats(10, 0.55)).toBe(5n);
    expect(Unit.sharesValueSats(1000, 0.555)).toBe(555n);
    expect(Unit.sharesValueSats(-1, 0.5)).toBe(0n);
  });
});

describe('prices, shares, dates', () => {
  it('formatPrice', () => {
    expect(formatPrice(0.623, 'en')).toBe('62%');
    expect(formatPrice(0.004, 'en')).toBe('0.4%');
    expect(formatPrice(0.995, 'en')).toBe('99.5%');
    expect(formatPrice(null, 'en')).toBe('—');
    expect(formatPrice(0.5, 'de')).toMatch(/^50\s%$/);
  });
  it('formatPrice in cents (share price)', () => {
    expect(formatPrice(0.623, 'en', 'cents')).toBe('62¢');
    expect(formatPrice(0.004, 'en', 'cents')).toBe('0.4¢');
    expect(formatPrice(0.995, 'de', 'cents')).toBe('99,5¢');
    expect(formatPrice(1, 'en', 'cents')).toBe('100¢');
    expect(formatPrice(null, 'en', 'cents')).toBe('—');
    expect(formatPrice(0.623, 'en', 'percent')).toBe('62%');
  });
  it('formatShares', () => {
    // whole shares, rounded down as Predyx fills them, never up
    expect(formatShares(1234.567, 'en')).toBe('1,234');
    expect(formatShares(2892.24, 'en')).toBe('2,892');
    expect(formatShares(2892.999, 'en')).toBe('2,892');
    expect(formatShares(2893 - 1e-12, 'en')).toBe('2,893');
    expect(formatShares(0.4, 'en')).toBe('0');
    expect(formatShares(undefined, 'en')).toBe('—');
  });
  it('percentToPrice accepts both separators and only 0 < p < 1', () => {
    expect(percentToPrice('62.5')).toBe(0.625);
    expect(percentToPrice('62,5')).toBe(0.625);
    expect(percentToPrice('0')).toBeNull();
    expect(percentToPrice('100')).toBeNull();
    expect(percentToPrice('abc')).toBeNull();
  });
  it('formatRelative', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(formatRelative('2026-01-04T00:00:00Z', 'en', now)).toBe('in 3 days');
    expect(formatRelative('2025-12-31T22:00:00Z', 'en', now)).toBe('2 hours ago');
    expect(formatRelative('nope', 'en', now)).toBe('—');
  });
});
