/**
 * @predyxcom/partner-ui-kit/core: settings, request layer, price feed, formatting and types, without
 * registering any element. Import it to configure the kit before the elements load (the React
 * package does), or in code that only needs the data layer.
 */
export { configure, getKit, onKitChange, resetKit, resetSession, setSessionUser, type Kit, type KitOptions } from './core/config.js';
export { PredyxApi, KitError, newIdempotencyKey, buildUrl, type ApiOptions } from './core/api.js';
export { Unit, SATS_PER_SHARE, type UnitConfig, type Rounding } from './core/units.js';
export { formatMoney, formatPrice, formatShares, wholeShares, formatDecimal, formatDate, formatRelative, percentToPrice, type PriceFormat, type MoneyOptions } from './core/format.js';
export { I18n, en, type StringKey, type Strings, type StringOverrides } from './core/i18n.js';
export { PriceFeed, DEFAULT_STREAM_URL, type StreamOptions, type IoLike, type SocketLike, type PublicTrade, type FeedMode } from './core/stream.js';
export { SiteEvents, isAccountEvent, marketOf, type SiteEvent, type SiteEventsOption, type EventSourceLike, type EventSourceFactory } from './core/site-events.js';
export { themeVars, parseTheme, type ThemeInput, type ThemeObject } from './core/theme.js';
export * from './core/types.js';
export { watchlist } from './core/watchlist.js';
export { FollowUp, FOLLOW_UP_MS, orderEventMarket } from './core/follow-up.js';
export { liveStatus, liveStats, outcomeChange } from './core/market-state.js';
