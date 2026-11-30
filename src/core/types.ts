/**
 * Shapes of the answers the SDK handler (`createHandler`) sends to the browser. They mirror the
 * bridge contract (the partner API specification); test/sdk-compat.test.ts checks that they stay
 * assignable to the SDK's own types. Sat amounts are strings, prices are 0..1 numbers.
 */
export type Sats = string;

/**
 * `voided`: every stake refunded, no winner. Older bridges send `resolved` with
 * `winningOutcomeId: null` for it; the kit shows both as voided (see `isVoided`).
 */
export type MarketStatus = 'pending' | 'open' | 'paused' | 'closed' | 'resolved' | 'voided';

export interface Outcome {
  outcomeId: string;
  noOutcomeId?: string;
  title: string;
  imageUrl: string | null;
  frozen: boolean;
}

export interface Market {
  marketId: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  categories: string[];
  type: 'binary' | 'multiple';
  pricing: 'lmsr' | 'clob' | 'hybrid';
  status: MarketStatus;
  endTime: string | null;
  createdAt: string;
  outcomes: Outcome[];
  winningOutcomeId: string | null;
  /** When the market was resolved or voided, once the bridge sends it (else the end time is shown). */
  resolvedAt?: string | null;
  volumeSats: Sats;
  traderCount: number;
  fees: { buyBps: number; sellBps: number; winBps: number; limitBuyBps: number; limitSellBps: number };
}

export interface MarketPage {
  markets: Market[];
  nextCursor: string | null;
}

export interface OutcomePrice {
  outcomeId: string;
  price: number | null;
  noOutcomeId?: string;
  noPrice?: number | null;
  /** Price change over 1 h / 1 day (probability points, e.g. 0.031), and the day's range (REST only). */
  change1h?: number | null;
  change1d?: number | null;
  high1d?: number | null;
  low1d?: number | null;
}

export interface Prices {
  marketId: string;
  outcomes: OutcomePrice[];
  updatedAt: string | null;
  /** Market volume and traders as of this price (live on the stream). */
  volumeSats?: Sats;
  traderCount?: number;
}

export type MarketSort = 'newest' | 'trending' | 'volume' | 'traders' | 'ending';

export interface MarketQuery {
  status?: 'all' | 'open' | 'closed' | 'resolved';
  sort?: MarketSort;
  category?: string;
  type?: 'binary' | 'multiple';
  pricing?: 'lmsr' | 'clob' | 'hybrid';
  /** Search in titles. */
  q?: string;
  limit?: number;
  cursor?: string | null;
}

export interface Category {
  slug: string;
  marketCount: number;
  openMarketCount: number;
}

/** Server quote: buy by amount, sell by amount or by shares (shares only for "sell all"). */
export interface BuyQuote {
  side: 'buy';
  marketId: string;
  outcomeId: string;
  amountSats: Sats;
  shares: number;
  costSats: Sats;
  feeSats: Sats;
  totalSats: Sats;
  averagePrice: number | null;
  price: number | null;
  priceImpact: number | null;
  maxPayoutSats: Sats;
}
export interface SellQuote {
  side: 'sell';
  marketId: string;
  outcomeId: string;
  /** What the sale pays after fees. */
  amountSats: Sats;
  shares: number;
  grossSats: Sats;
  feeSats: Sats;
  averagePrice: number | null;
  price: number | null;
  priceImpact: number | null;
}
export type Quote = BuyQuote | SellQuote;

export type ChartPeriod = '15m' | '1d' | '1w' | '1m' | '1y' | 'all';

export interface ChartPoint {
  outcomeId: string;
  /** Unix seconds. */
  time: number;
  price: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
}

export interface Chart {
  marketId: string;
  period: ChartPeriod;
  points: ChartPoint[];
}

export interface BookLevel {
  price: number;
  shares: number;
}

export interface OrderBook {
  marketId: string;
  outcomeId: string;
  bids: BookLevel[];
  asks: BookLevel[];
  sequence: number | string;
}

export interface Me {
  externalUserId: string;
  displayName: string | null;
  status: 'ACTIVE' | 'FROZEN';
  availableSats: Sats;
  lockedSats: Sats;
  createdAt: string;
}

export interface Position {
  marketId: string;
  outcomeId: string | null;
  shares: number;
  costBasisSats?: Sats | null;
  averagePrice?: number | null;
  boughtSats?: Sats | null;
  soldSats?: Sats | null;
  marketResolved?: boolean;
  lastTradeAt?: string | null;
  /** Predyx's own valuation: the price now, what the shares are worth (LMSR: what selling them pays), P&L. */
  currentPrice?: number | null;
  valueSats?: Sats | null;
  pnlSats?: Sats | null;
  pnlPercent?: number | null;
  winner?: boolean | null;
}

export interface PositionPage {
  positions: Position[];
  page?: number;
  limit?: number;
  total?: number;
  hasMore?: boolean;
}

export interface Order {
  orderId: string;
  status: string;
  type: 'market' | 'limit' | 'stop';
  side: 'buy' | 'sell';
  marketId: string;
  outcomeId: string | null;
  shares: number | null;
  amountSats: Sats | null;
  price: number | null;
  stopPrice: number | null;
  stopType?: 'limit' | 'market' | null;
  timeInForce?: string | null;
  filledShares: number | null;
  averagePrice: number | null;
  proceedsSats: Sats | null;
  /** Total debited for a buy (cost plus fee), when the bridge reports it. Prefer it to amountSats. */
  stakeSats?: Sats | null;
  costSats?: Sats | null;
  feeSats?: Sats | null;
  /** A market buy's unspent surplus, returned to the user. */
  refundSats?: Sats | null;
  rejection: { code: string; message: string } | null;
  createdAt: string | null;
}

export interface TradeAccepted {
  accepted: boolean;
  order: Partial<Order> & { orderId?: string; status?: string };
}

export interface CancelResult {
  orderId: string;
  cancelled: boolean;
  refundSats: Sats | null;
}

/** One money movement of the user (allocation, trade, payout…). Shapes vary by backend; amounts are signed sats. */
export interface Transaction {
  transactionId?: string;
  type: string;
  amountSats: Sats;
  marketId?: string | null;
  outcomeId?: string | null;
  orderId?: string | null;
  /** For a trade: the total the user paid (cost plus fee), unsigned. Preferred over amountSats when present. */
  stakeSats?: Sats | null;
  feeSats?: Sats | null;
  /**
   * An order lock or release: the amount moved between the user's available and locked balance
   * (its `amountSats`, the balance change, is 0). Unsigned.
   */
  lockedSats?: Sats | null;
  createdAt: string;
}

export interface TransactionPage {
  transactions: Transaction[];
  nextCursor?: string | null;
}

/** Market order (`POST /trades`). The handler fills in the user. */
export type TradeInput =
  | { marketId: string; outcomeId: string; side: 'buy'; amountSats: Sats; maxSlippageBps?: number }
  /** Sell by amount: at least this much after fees (the server sizes it into whole shares). */
  | { marketId: string; outcomeId: string; side: 'sell'; amountSats: Sats; maxSlippageBps?: number }
  /** Sell a part or all of a holding (25 % / 50 % / all buttons). */
  | { marketId: string; outcomeId: string; side: 'sell'; shares: number; maxSlippageBps?: number };

export type TimeInForce = 'gtc' | 'ioc' | 'fok' | 'gtd';

/** Limit / stop order (`POST /orders`). */
export interface OrderInput {
  marketId: string;
  outcomeId: string;
  side: 'buy' | 'sell';
  type: 'limit' | 'stop';
  /** The order's size: amountSats (the server makes whole shares at the order's price) or shares. */
  amountSats?: Sats;
  shares?: number;
  price?: number;
  stopPrice?: number;
  stopType?: 'limit' | 'market';
  timeInForce?: TimeInForce;
  expiresAt?: string;
  postOnly?: boolean;
}

/** Order statuses that can still be cancelled. Core statuses are lower-cased by the bridge. */
const FINAL = new Set(['filled', 'cancelled', 'canceled', 'rejected', 'expired', 'failed', 'settled', 'completed']);
export const isOpenOrder = (o: Pick<Order, 'status' | 'type'>): boolean => o.type !== 'market' && !FINAL.has(o.status.toLowerCase());
