import { DisplayUnit } from '@predyx/partner-sdk';

/**
 * Display unit (design §20). Predyx counts sats only; the partner may show its users its own coin
 * or a fiat currency. The SDK's `DisplayUnit` is the source of truth for the rate (fixed or the
 * partner's own source, cached) and for turning a user's amount into sats before an order is
 * sent. Rendering needs synchronous conversion, so the kit snapshots the SDK's rate with
 * `refresh()` and converts with the same exact rules: whole sats and unit amounts are always
 * rounded towards zero, no floating point.
 */
export interface UnitConfig {
  /** `SAT` (default) or the partner's unit code: 1–10 letters or digits, e.g. `MANA`, `USD`. */
  code?: string;
  /** Decimals shown. Default 0 (2 is usual for USD/EUR). */
  decimals?: number;
  /** Sats per one unit. Fixed decimal, or a function returning the current rate. Ignored for SAT. */
  satsPerUnit?: string | number | (() => string | number | Promise<string | number>);
  /** Symbol shown instead of the code, e.g. `$`. */
  symbol?: string;
  /** Where the symbol or code goes. Default `prefix` for a symbol, `suffix` for a code. */
  position?: 'prefix' | 'suffix';
  /** How long a rate from a function is reused (ms). Default 30 s. */
  cacheMs?: number;
}

export const SATS_PER_SHARE = 1n; // design §20: a winning share pays 1 sat

const DEC = /^(-)?(\d+)(?:\.(\d+))?$/;

/** "12.345" -> { n: 12345n, scale: 3 }; sign kept on n. */
export function parseDecimal(v: string): { n: bigint; scale: number } {
  const m = DEC.exec(v.trim());
  if (!m) throw new Error(`not a decimal: ${v}`);
  const frac = m[3] ?? '';
  const n = BigInt((m[2] ?? '0') + frac);
  return { n: m[1] ? -n : n, scale: frac.length };
}

/** n at `scale` -> plain decimal string with exactly `scale` decimals. */
export function toDecimalString(n: bigint, scale: number): string {
  const neg = n < 0n;
  const digits = (neg ? -n : n).toString().padStart(scale + 1, '0');
  const int = digits.slice(0, digits.length - scale);
  const frac = scale ? `.${digits.slice(digits.length - scale)}` : '';
  return `${neg ? '-' : ''}${int}${frac}`;
}

export class Unit {
  readonly code: string;
  readonly decimals: number;
  readonly symbol: string | null;
  readonly position: 'prefix' | 'suffix';
  readonly isSats: boolean;
  private readonly du: DisplayUnit;
  private rateStr: string | null;

  constructor(c: UnitConfig = {}) {
    const code = (c.code ?? 'SAT').toUpperCase();
    this.isSats = code === 'SAT' || code === 'SATS';
    this.code = this.isSats ? 'SAT' : code;
    this.du = new DisplayUnit({
      code: this.code,
      decimals: this.isSats ? 0 : c.decimals,
      satsPerUnit: this.isSats ? 1 : (c.satsPerUnit ?? 1),
      cacheMs: c.cacheMs,
    });
    this.decimals = this.du.decimals;
    this.symbol = c.symbol ?? null;
    this.position = c.position ?? (c.symbol ? 'prefix' : 'suffix');
    // A fixed rate is usable at once (the SDK constructor has already validated it); a rate
    // source is read on refresh().
    const fixed = this.isSats ? 1 : c.satsPerUnit ?? 1;
    this.rateStr = typeof fixed === 'function' ? null : typeof fixed === 'number' ? fixed.toFixed(12).replace(/\.?0+$/, '') : fixed.trim();
  }

  /** The rate is known (fixed, or fetched with refresh()). */
  get ready(): boolean {
    return this.rateStr !== null;
  }

  /** Sats per unit currently used for display. */
  get rate(): string | null {
    return this.rateStr;
  }

  /** Reads the rate through the SDK (fixed or cached partner source). Call before rendering. */
  async refresh(): Promise<string> {
    this.rateStr = await this.du.rate();
    return this.rateStr;
  }

  /**
   * Sats -> unit amount as a plain decimal string with `decimals` places (rounded towards zero),
   * same result as the SDK's `DisplayUnit.fromSats` for non-negative amounts; negative amounts
   * (profit and loss) keep their sign.
   */
  fromSats(sats: bigint | string | number): string {
    const s = typeof sats === 'bigint' ? sats : BigInt(typeof sats === 'number' ? Math.trunc(sats) : sats);
    if (this.isSats) return s.toString();
    if (this.rateStr === null) throw new Error('unit rate not loaded: call refresh() first');
    const r = parseDecimal(this.rateStr);
    const neg = s < 0n;
    const scaled = ((neg ? -s : s) * 10n ** BigInt(r.scale + this.decimals)) / r.n;
    return toDecimalString(neg ? -scaled : scaled, this.decimals);
  }

  /**
   * Sats -> unit amount with up to 8 decimals (cut, trailing zeros dropped), for amounts shown
   * exactly (what the user paid). Whole sats stay whole sats.
   */
  fromSatsExact(sats: bigint | string | number): string {
    const s = typeof sats === 'bigint' ? sats : BigInt(typeof sats === 'number' ? Math.trunc(sats) : sats);
    if (this.isSats) return s.toString();
    if (this.rateStr === null) throw new Error('unit rate not loaded: call refresh() first');
    const r = parseDecimal(this.rateStr);
    const scale = 8;
    const neg = s < 0n;
    const scaled = ((neg ? -s : s) * 10n ** BigInt(r.scale + scale)) / r.n;
    const plain = toDecimalString(neg ? -scaled : scaled, scale);
    return plain.includes('.') ? plain.replace(/\.?0+$/, '') : plain;
  }

  /**
   * Same rule as toSats, synchronous, for live form validation and estimates. Null if the input
   * is not a non-negative decimal or the rate is not loaded. Orders use the SDK's toSats.
   */
  toSatsSync(amount: string): bigint | null {
    const clean = amount.trim();
    if (!/^\d+(\.\d+)?$/.test(clean) || this.rateStr === null) return null;
    const a = parseDecimal(clean);
    const r = parseDecimal(this.rateStr);
    return (a.n * r.n) / 10n ** BigInt(a.scale + r.scale);
  }

  /** A user's amount in the unit -> whole sats (rounded down), via the SDK. */
  async toSats(amount: string): Promise<string> {
    const clean = amount.trim();
    if (!/^\d+(\.\d+)?$/.test(clean)) throw new Error('invalid amount');
    if (this.isSats) return clean.split('.')[0] ?? '0';
    return (await this.du.toSats(clean)).amountSats;
  }

  /**
   * Shares (fractional) x price (0..1) -> whole sats, rounded down. Used for estimates: cost of a
   * limit buy, value of a position, payout if the outcome wins (price 1).
   */
  static sharesValueSats(shares: number, price = 1): bigint {
    if (!Number.isFinite(shares) || !Number.isFinite(price) || shares <= 0 || price <= 0) return 0n;
    // 1e6 fixed-point is far below the bridge's price tick and keeps the product exact enough.
    const micro = BigInt(Math.round(shares * 1e6)) * BigInt(Math.round(price * 1e6));
    return (micro * SATS_PER_SHARE) / 1_000_000_000_000n;
  }
}
