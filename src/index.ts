/**
 * @predyx/partner-ui-kit: drop-in Web Components for Predyx partner sites.
 * Importing this module registers <predyx-markets>, <predyx-market>, <predyx-trade>,
 * <predyx-portfolio>, <predyx-chart> and <predyx-config>.
 */
export { configure, getKit, onKitChange, resetKit, type Kit, type KitOptions } from './core/config.js';
export { PredyxApi, KitError, newIdempotencyKey, buildUrl, type ApiOptions } from './core/api.js';
export { Unit, SATS_PER_SHARE, type UnitConfig } from './core/units.js';
export { formatMoney, formatPrice, formatShares, formatDecimal, formatDate, formatRelative, percentToPrice, type PriceFormat } from './core/format.js';
export { I18n, en, tr, type StringKey, type Strings, type StringOverrides } from './core/i18n.js';
export { PriceFeed, DEFAULT_STREAM_URL, type StreamOptions, type IoLike, type SocketLike, type PublicTrade, type FeedMode } from './core/stream.js';
export { themeVars, parseTheme, type ThemeInput, type ThemeObject } from './core/theme.js';
export * from './core/types.js';

export { PredyxMarkets, type MarketSelectDetail } from './components/markets.js';
export { PredyxMarket, type OutcomeSelectDetail } from './components/market.js';
export { PredyxTrade, type OrderKind, type OrderPlacedDetail } from './components/trade.js';
export { PredyxPortfolio } from './components/portfolio.js';
export { PredyxChart, type ChartSeries } from './components/chart.js';
export { PredyxConfig } from './components/config-element.js';
