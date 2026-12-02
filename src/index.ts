/**
 * @predyxcom/partner-ui-kit: drop-in Web Components for Predyx partner sites.
 * Importing this module registers every component: <predyx-markets>, <predyx-market-card>,
 * <predyx-market>, <predyx-trade>, <predyx-orders>, <predyx-portfolio>, <predyx-portfolio-summary>,
 * <predyx-balance>, <predyx-categories>, <predyx-transactions>, <predyx-notifications>, <predyx-chart>
 * and <predyx-config>.
 */
export * from './core.js';

export { PredyxMarkets, type MarketSelectDetail } from './components/markets.js';
export { PredyxMarket, type OutcomeSelectDetail } from './components/market.js';
export { PredyxTrade, type OrderKind, type OrderPlacedDetail } from './components/trade.js';
export { PredyxPortfolio } from './components/portfolio.js';
export { PredyxChart, type ChartSeries } from './components/chart.js';
export { PredyxConfig } from './components/config-element.js';
export { PredyxMarketCard, type CardVariant } from './components/market-card.js';
export { PredyxPortfolioSummary } from './components/portfolio-summary.js';
export { PredyxBalance } from './components/balance.js';
export { PredyxCategories } from './components/categories.js';
export { PredyxOrders } from './components/orders.js';
export { PredyxTransactions } from './components/transactions.js';
export { PredyxNotifications } from './components/notifications.js';
