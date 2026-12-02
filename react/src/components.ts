import type {
  CardVariant,
  Market,
  MarketSelectDetail,
  OrderKind,
  OrderPlacedDetail,
  OutcomeSelectDetail,
  PredyxBalance as BalanceEl,
  PredyxCategories as CategoriesEl,
  PredyxChart as ChartEl,
  PredyxMarket as MarketEl,
  PredyxMarketCard as MarketCardEl,
  PredyxMarkets as MarketsEl,
  PredyxNotifications as NotificationsEl,
  PredyxOrders as OrdersEl,
  PredyxPortfolio as PortfolioEl,
  PredyxPortfolioSummary as PortfolioSummaryEl,
  PredyxTrade as TradeEl,
  PredyxTransactions as TransactionsEl,
  ChartSeries,
  Prices,
} from '@predyxcom/partner-ui-kit';
import { createComponent } from './create-component.js';

/** A kit event: `event.detail` carries the data. */
export type KitEvent<T> = CustomEvent<T>;
type On<T> = (event: KitEvent<T>) => void;

export interface BookSelectDetail {
  marketId: string;
  outcomeId: string;
  price: number;
  side: 'buy' | 'sell';
}
export interface OrderCancelledDetail {
  orderId: string;
  marketId?: string;
  refundSats: string | null;
}
export interface OrderErrorDetail {
  error: unknown;
  code: string;
}

/** Events the trade panel sends (they bubble out of `<PredyxMarket>` and card dialogs too). */
export interface TradeEvents {
  onOrderPlaced?: On<OrderPlacedDetail>;
  onOrderError?: On<OrderErrorDetail>;
  onAuthRequired?: On<Record<string, never>>;
}
const TRADE_EVENTS = { onOrderPlaced: 'predyx-order-placed', onOrderError: 'predyx-order-error', onAuthRequired: 'predyx-auth-required' };

// ---------------------------------------------------------------------------------- markets

export interface PredyxMarketsProps {
  status?: 'open' | 'resolved' | 'all';
  sort?: 'trending' | 'newest' | 'ending' | 'volume';
  limit?: number;
  /** Link template such as `/markets/{id}`; without it cards are buttons (use onMarketSelect). */
  href?: string;
  heading?: string;
  noSearch?: boolean;
  noFilters?: boolean;
  noHeader?: boolean;
  /** grid (cards in columns) | list (one market per line) | strip | table | carousel. */
  layout?: 'grid' | 'list' | 'strip' | 'table' | 'carousel';
  /** Grid: cards per row on a wide screen (1-6). */
  columns?: number;
  noLayoutSwitch?: boolean;
  card?: CardVariant;
  type?: 'binary' | 'multiple';
  max?: number;
  moreHref?: string;
  /** Search text (attribute `q`). */
  query?: string;
  category?: string | null;
  /** Category chips, comma-separated slugs (attribute `categories`). */
  categories?: string;
  categoryLimit?: number;
  endsWithin?: number;
  minVolume?: number;
  watchlist?: boolean;
  exclude?: string;
  infinite?: boolean;
  autoplay?: number;
  quickTrade?: boolean;
  hideEmpty?: boolean;
  onMarketSelect?: On<MarketSelectDetail>;
  onLoadError?: On<{ source: string; error: unknown }>;
}
export const PredyxMarkets = createComponent<MarketsEl, PredyxMarketsProps & TradeEvents>({
  tag: 'predyx-markets',
  props: {
    status: 'status',
    sort: 'sort',
    limit: 'limit',
    href: 'href',
    heading: 'heading',
    noSearch: 'no-search',
    noFilters: 'no-filters',
    noHeader: 'no-header',
    layout: 'layout',
    columns: 'columns',
    noLayoutSwitch: 'no-layout-switch',
    card: 'card',
    type: 'type',
    max: 'max',
    moreHref: 'more-href',
    query: 'q',
    category: 'category',
    // the element's property is `topCategories`; the attribute is the public name
    categories: 'categories',
    categoryLimit: 'category-limit',
    endsWithin: 'ends-within',
    minVolume: 'min-volume',
    watchlist: 'watchlist',
    exclude: 'exclude',
    infinite: 'infinite',
    autoplay: 'autoplay',
    quickTrade: 'quick-trade',
    hideEmpty: 'hide-empty',
  },
  events: { onMarketSelect: 'predyx-market-select', onLoadError: 'predyx-error', ...TRADE_EVENTS },
  rename: { categories: 'topCategories' },
});

export interface PredyxMarketCardProps {
  marketId?: string;
  variant?: CardVariant;
  href?: string;
  outcomeHref?: string;
  quickTrade?: boolean;
  maxOutcomes?: number;
  noWatch?: boolean;
  noChange?: boolean;
  /** A market object you already have (skips a fetch). */
  market?: Market;
  /** Its prices (skips a fetch; live updates still arrive). */
  prices?: Prices;
  onMarketSelect?: On<MarketSelectDetail>;
  onOutcomeSelect?: On<OutcomeSelectDetail>;
}
export const PredyxMarketCard = createComponent<MarketCardEl, PredyxMarketCardProps & TradeEvents>({
  tag: 'predyx-market-card',
  props: { marketId: 'market-id', variant: 'variant', href: 'href', outcomeHref: 'outcome-href', quickTrade: 'quick-trade', maxOutcomes: 'max-outcomes', noWatch: 'no-watch', noChange: 'no-change', market: null, prices: null },
  events: { onMarketSelect: 'predyx-market-select', onOutcomeSelect: 'predyx-outcome-select', ...TRADE_EVENTS },
});

// ---------------------------------------------------------------------------------- market page

export interface PredyxMarketProps {
  marketId?: string;
  outcomeId?: string;
  period?: '15m' | '1d' | '1w' | '1m' | '1y' | 'all';
  noTrade?: boolean;
  noBook?: boolean;
  onOutcomeSelect?: On<OutcomeSelectDetail>;
  onMarketLoaded?: On<{ market: Market }>;
  /** A book level was picked (cancelable: preventDefault keeps the trade panel as it is). */
  onBookSelect?: On<BookSelectDetail>;
}
export const PredyxMarket = createComponent<MarketEl, PredyxMarketProps & TradeEvents>({
  tag: 'predyx-market',
  props: { marketId: 'market-id', outcomeId: 'outcome-id', period: 'period', noTrade: 'no-trade', noBook: 'no-book' },
  events: { onOutcomeSelect: 'predyx-outcome-select', onMarketLoaded: 'predyx-market-loaded', onBookSelect: 'predyx-book-select', ...TRADE_EVENTS },
});

export interface PredyxTradeProps {
  marketId?: string;
  outcomeId?: string;
  side?: 'buy' | 'sell';
  kind?: OrderKind;
  market?: Market;
  livePrices?: Prices | null;
  onOutcomeChange?: On<{ outcomeId: string }>;
}
export const PredyxTrade = createComponent<TradeEl, PredyxTradeProps & TradeEvents>({
  tag: 'predyx-trade',
  props: { marketId: 'market-id', outcomeId: 'outcome-id', side: 'side', kind: 'kind', market: null, livePrices: null },
  events: { onOutcomeChange: 'predyx-outcome-change', ...TRADE_EVENTS },
});

export interface PredyxChartProps {
  series?: ChartSeries[];
  label?: string;
  emptyText?: string;
  priceFormat?: 'percent' | 'cents';
}
export const PredyxChart = createComponent<ChartEl, PredyxChartProps>({
  tag: 'predyx-chart',
  props: { series: null, label: 'label', emptyText: 'empty-text', priceFormat: 'price-format' },
  events: {},
});

export interface PredyxOrdersProps {
  marketId?: string;
  heading?: string;
  noHeader?: boolean;
  max?: number;
  onOrderCancelled?: On<OrderCancelledDetail>;
}
export const PredyxOrders = createComponent<OrdersEl, PredyxOrdersProps>({
  tag: 'predyx-orders',
  props: { marketId: 'market-id', heading: 'heading', noHeader: 'no-header', max: 'max' },
  events: { onOrderCancelled: 'predyx-order-cancelled' },
});

// ---------------------------------------------------------------------------------- account

export interface PredyxPortfolioProps {
  tab?: 'positions' | 'orders';
  filter?: 'open' | 'resolved' | 'all';
  marketHref?: string;
  maxOrderMarkets?: number;
  onMarketSelect?: On<MarketSelectDetail>;
  onOrderCancelled?: On<OrderCancelledDetail>;
  onAuthRequired?: On<Record<string, never>>;
}
export const PredyxPortfolio = createComponent<PortfolioEl, PredyxPortfolioProps>({
  tag: 'predyx-portfolio',
  props: { tab: 'tab', filter: 'filter', marketHref: 'market-href', maxOrderMarkets: 'max-order-markets' },
  events: { onMarketSelect: 'predyx-market-select', onOrderCancelled: 'predyx-order-cancelled', onAuthRequired: 'predyx-auth-required' },
});

export interface PredyxPortfolioSummaryProps {
  href?: string;
  marketHref?: string;
  signInHref?: string;
  max?: number;
}
export const PredyxPortfolioSummary = createComponent<PortfolioSummaryEl, PredyxPortfolioSummaryProps>({
  tag: 'predyx-portfolio-summary',
  props: { href: 'href', marketHref: 'market-href', signInHref: 'sign-in-href', max: 'max' },
  events: {},
});

export interface PredyxBalanceProps {
  href?: string;
  signInHref?: string;
  /** Re-read every n ms (0: only after orders and events). */
  refreshMs?: number;
  label?: string;
}
export const PredyxBalance = createComponent<BalanceEl, PredyxBalanceProps>({
  tag: 'predyx-balance',
  props: { href: 'href', signInHref: 'sign-in-href', refreshMs: 'refresh-ms', label: 'label' },
  events: {},
});

export interface PredyxCategoriesProps {
  href?: string;
  max?: number;
  heading?: string;
  noHeader?: boolean;
  layout?: 'tiles' | 'chips';
  allHref?: string;
  current?: string;
  onCategorySelect?: On<{ category: string | null }>;
}
export const PredyxCategories = createComponent<CategoriesEl, PredyxCategoriesProps>({
  tag: 'predyx-categories',
  props: { href: 'href', max: 'max', heading: 'heading', noHeader: 'no-header', layout: 'layout', allHref: 'all-href', current: 'current' },
  events: { onCategorySelect: 'predyx-category-select' },
});

export interface PredyxTransactionsProps {
  limit?: number;
  marketHref?: string;
  heading?: string;
  noHeader?: boolean;
}
export const PredyxTransactions = createComponent<TransactionsEl, PredyxTransactionsProps>({
  tag: 'predyx-transactions',
  props: { limit: 'limit', marketHref: 'market-href', heading: 'heading', noHeader: 'no-header' },
  events: {},
});

export interface PredyxNotificationsProps {
  max?: number;
  /** ms a toast stays (0: until closed). */
  duration?: number;
  marketHref?: string;
  position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
}
export const PredyxNotifications = createComponent<NotificationsEl, PredyxNotificationsProps>({
  tag: 'predyx-notifications',
  props: { max: 'max', duration: 'duration', marketHref: 'market-href', position: 'position' },
  events: {},
});
