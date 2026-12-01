# Changelog

`@predyx/partner-ui-kit` and `@predyx/partner-ui-kit-react`. Versions follow
[semantic versioning](https://semver.org/).

## 1.0.0 (unreleased)

First public release, together with Partner API 1.0.0 and `@predyx/partner-sdk` 1.0.0.

- Elements: `<predyx-markets>`, `<predyx-market-card>`, `<predyx-market>`, `<predyx-chart>`,
  `<predyx-trade>`, `<predyx-orders>`, `<predyx-portfolio>`, `<predyx-portfolio-summary>`,
  `<predyx-balance>`, `<predyx-transactions>`, `<predyx-categories>`, `<predyx-notifications>`,
  `<predyx-config>`.
- Live prices from the Predyx price stream with a publishable key; polling from your server
  when there is no key or the stream cannot be reached.
- React package: components, provider and hooks (React 18 and 19, SSR-safe).
