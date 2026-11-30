import { parseDecimal, toDecimalString, type Rounding, type Unit } from './units.js';

/**
 * Locale-aware formatting. Money is formatted from exact decimal strings (never through a float),
 * prices are probabilities (0..1) shown as percent.
 */

const nfCache = new Map<string, Intl.NumberFormat>();
function nf(locale: string, o: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(o)}`;
  let f = nfCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, o);
    nfCache.set(key, f);
  }
  return f;
}

function decimalSeparator(locale: string): string {
  return nf(locale).formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '.';
}

/**
 * "1234567.5" -> "1,234,567.50" (en) / "1.234.567,50" (tr). Grouping on the integer part via
 * BigInt, so large amounts stay exact. `minDecimals` pads, `maxDecimals` cuts (towards zero).
 */
export function formatDecimal(value: string, locale: string, o: { minDecimals?: number; maxDecimals?: number } = {}): string {
  const { n, scale } = parseDecimal(value);
  const max = o.maxDecimals ?? scale;
  let v = n;
  let sc = scale;
  if (sc > max) {
    v = v / 10n ** BigInt(sc - max);
    sc = max;
  }
  const plain = toDecimalString(v, sc);
  const neg = plain.startsWith('-');
  const [int = '0', fracRaw = ''] = (neg ? plain.slice(1) : plain).split('.');
  let frac = fracRaw.replace(/0+$/, '');
  const min = o.minDecimals ?? 0;
  if (frac.length < min) frac = frac.padEnd(min, '0');
  const grouped = nf(locale).format(BigInt(int));
  const isZero = /^0*$/.test(int) && /^0*$/.test(frac);
  return `${neg && !isZero ? '−' : ''}${grouped}${frac ? decimalSeparator(locale) + frac : ''}`;
}

export interface MoneyOptions {
  /** Show + for positive amounts (profit and loss). */
  signed?: boolean;
  /** Label for sats, from the strings (e.g. "sats"). */
  satsLabel?: string;
  /** Short form for large numbers (1.2K); approximate, for volume only. */
  compact?: boolean;
  /**
   * `down` (default) for what the user receives or holds, `up` for what the user pays or is
   * charged (stake, cost, fees): always in the platform's favour. 481 sats at 10 sats per TIDE:
   * "48 TIDE" down, "49 TIDE" up.
   */
  round?: Rounding;
}

/**
 * Sats -> "1,234 sats", "120 MANA", "$12.50" in the configured unit, with the unit's decimals
 * (default 0: whole units, no decimal point) and rounded in the platform's favour (`round`).
 */
export function formatMoney(sats: bigint | string | number, unit: Unit, locale: string, o: MoneyOptions = {}): string {
  const amount = unit.fromSats(sats, o.round ?? 'down');
  let num: string;
  if (o.compact && Math.abs(Number(amount)) >= 10_000) {
    num = nf(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(Number(amount));
  } else {
    num = formatDecimal(amount, locale, { minDecimals: unit.decimals, maxDecimals: unit.decimals });
  }
  const sign = o.signed && /[1-9]/.test(amount) && !amount.startsWith('-') ? '+' : '';
  if (unit.isSats) return `${sign}${num} ${o.satsLabel ?? 'sats'}`;
  const label = unit.symbol ?? unit.code;
  if (unit.position === 'prefix') {
    // Keep the minus sign in front of the symbol: −$12.50.
    const neg = num.startsWith('−');
    return `${neg ? '−' : sign}${label}${unit.symbol ? '' : ' '}${neg ? num.slice(1) : num}`;
  }
  return `${sign}${num} ${label}`;
}

/** How prices (0..1) are shown: as a chance ("62%") or as the price of a share in cents ("62¢"). */
export type PriceFormat = 'percent' | 'cents';

/** 0.623 -> "62%" (cents: "62¢"), 0.004 -> "0.4%"; null -> "—". One decimal only below 1 and above 99. */
export function formatPrice(p: number | null | undefined, locale: string, format: PriceFormat = 'percent'): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '—';
  const pct = p * 100;
  const digits = (pct > 0 && pct < 1) || (pct > 99 && pct < 100) ? 1 : 0;
  if (format === 'cents') return `${nf(locale, { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(pct)}¢`;
  return nf(locale, { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: digits }).format(p);
}

/**
 * Whole shares, as Predyx counts them: rounded down (a buy receives the floor of the quote; the
 * platform never rounds in the user's favour), with thousands separators. 2892.24 -> "2,892".
 */
export function wholeShares(n: number): number {
  if (!Number.isFinite(n)) return 0;
  // 1e-9 absorbs float noise such as 2892.9999999997 for a computed 2893
  return n >= 0 ? Math.floor(n + 1e-9) : -Math.floor(-n + 1e-9);
}

export function formatShares(n: number | null | undefined, locale: string): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return nf(locale, { maximumFractionDigits: 0 }).format(wholeShares(n));
}

export function formatDate(iso: string | null | undefined, locale: string, withTime = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(d);
}

/** "in 3 days", "2 hours ago". */
export function formatRelative(iso: string | null | undefined, locale: string, now = Date.now()): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '—';
  const diff = (t - now) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86_400 * 45) return rtf.format(Math.round(diff / 86_400), 'day');
  if (abs < 86_400 * 365) return rtf.format(Math.round(diff / (86_400 * 30)), 'month');
  return rtf.format(Math.round(diff / (86_400 * 365)), 'year');
}

/** "62.5" (percent input) -> 0.625, or null if not a valid price strictly between 0 and 1. */
export function percentToPrice(input: string): number | null {
  const s = input.trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(s)) return null;
  const p = Number(s) / 100;
  return p > 0 && p < 1 ? Math.round(p * 10_000) / 10_000 : null;
}
