import { css } from 'lit';

/**
 * Shared tokens and primitives. Public custom properties (`--predyx-*`) win when the partner sets
 * them on any ancestor or through a theme object; the `--_*` values are the built-in palettes.
 */
export const tokens = css`
  :host {
    --_bg: #ffffff;
    --_surface: #ffffff;
    --_surface-alt: #f4f6f9;
    --_text: #121722;
    --_muted: #5b6475;
    --_border: #dfe3ea;
    --_primary: #2952e3;
    --_on-primary: #ffffff;
    --_positive: #0f8a4f;
    --_negative: #c62f3a;
    --_warning: #9a6100;
    --_focus: #2952e3;
    --_c1: #2952e3;
    --_c2: #e0662b;
    --_c3: #0f8a4f;
    --_c4: #9b3fc6;
    --_c5: #c62f3a;
    --_c6: #0f7f99;
    --_c7: #8a6d00;
    --_c8: #5b6475;

    --p-bg: var(--predyx-color-bg, var(--_bg));
    --p-surface: var(--predyx-color-surface, var(--_surface));
    --p-surface-alt: var(--predyx-color-surface-alt, var(--_surface-alt));
    --p-text: var(--predyx-color-text, var(--_text));
    --p-muted: var(--predyx-color-muted, var(--_muted));
    --p-border: var(--predyx-color-border, var(--_border));
    --p-primary: var(--predyx-color-primary, var(--_primary));
    --p-on-primary: var(--predyx-color-on-primary, var(--_on-primary));
    --p-positive: var(--predyx-color-positive, var(--_positive));
    --p-negative: var(--predyx-color-negative, var(--_negative));
    --p-warning: var(--predyx-color-warning, var(--_warning));
    --p-focus: var(--predyx-color-focus, var(--_focus));
    --p-radius: var(--predyx-radius, 10px);
    --p-radius-sm: calc(var(--p-radius) * 0.6);
    --p-space: var(--predyx-space, 8px);
    --p-font: var(--predyx-font-family, inherit);
    --p-font-mono: var(--predyx-font-mono, inherit);
    --p-font-size: var(--predyx-font-size, 15px);

    display: block;
    container-type: inline-size;
    box-sizing: border-box;
    color: var(--p-text);
    font-family: var(--p-font);
    font-size: var(--p-font-size);
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }
  :host([hidden]) {
    display: none;
  }
  :host([theme='dark']),
  :host([data-mode='dark']) {
    --_bg: #0f131a;
    --_surface: #161b24;
    --_surface-alt: #1e2530;
    --_text: #e8ecf3;
    --_muted: #9aa4b5;
    --_border: #2c3441;
    --_primary: #7d9bff;
    --_on-primary: #0b1020;
    --_positive: #4cc98a;
    --_negative: #ff7a83;
    --_warning: #f0b44c;
    --_focus: #9db4ff;
    --_c1: #7d9bff;
    --_c2: #ff9a5f;
    --_c3: #4cc98a;
    --_c4: #c98cf0;
    --_c5: #ff7a83;
    --_c6: #4fc3dc;
    --_c7: #e3c45a;
    --_c8: #9aa4b5;
  }
  @media (prefers-color-scheme: dark) {
    :host([theme='auto']),
    :host([data-mode='auto']) {
      --_bg: #0f131a;
      --_surface: #161b24;
      --_surface-alt: #1e2530;
      --_text: #e8ecf3;
      --_muted: #9aa4b5;
      --_border: #2c3441;
      --_primary: #7d9bff;
      --_on-primary: #0b1020;
      --_positive: #4cc98a;
      --_negative: #ff7a83;
      --_warning: #f0b44c;
      --_focus: #9db4ff;
      --_c1: #7d9bff;
      --_c2: #ff9a5f;
      --_c3: #4cc98a;
      --_c4: #c98cf0;
      --_c5: #ff7a83;
      --_c6: #4fc3dc;
      --_c7: #e3c45a;
      --_c8: #9aa4b5;
    }
  }
  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }
`;

export const primitives = css`
  .card {
    background: var(--p-surface);
    border: 1px solid var(--p-border);
    border-radius: var(--p-radius);
    padding: calc(var(--p-space) * 2);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--p-space);
  }
  .between {
    justify-content: space-between;
  }
  .wrap {
    flex-wrap: wrap;
  }
  .muted {
    color: var(--p-muted);
  }
  .small {
    font-size: 0.86em;
  }
  .num {
    font-variant-numeric: tabular-nums;
    font-family: var(--p-font-mono);
  }
  .pos {
    color: var(--p-positive);
  }
  .neg {
    color: var(--p-negative);
  }
  h2,
  h3,
  h4 {
    margin: 0;
    line-height: 1.25;
  }
  h2 {
    font-size: 1.3em;
  }
  h3 {
    font-size: 1.08em;
  }
  h4 {
    font-size: 0.95em;
  }
  p {
    margin: 0;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  :focus-visible {
    outline: 2px solid var(--p-focus);
    outline-offset: 2px;
  }
  button,
  input,
  select {
    font: inherit;
    color: inherit;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--p-space) * 0.75);
    min-height: 40px;
    padding: 0 calc(var(--p-space) * 2);
    border-radius: var(--p-radius-sm);
    border: 1px solid var(--p-border);
    background: var(--p-surface);
    color: var(--p-text);
    cursor: pointer;
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }
  .btn:hover:not(:disabled) {
    background: var(--p-surface-alt);
  }
  .btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .btn.primary {
    background: var(--p-primary);
    border-color: var(--p-primary);
    color: var(--p-on-primary);
  }
  .btn.primary:hover:not(:disabled) {
    filter: brightness(1.08);
    background: var(--p-primary);
  }
  .btn.block {
    width: 100%;
  }
  .btn.sm {
    min-height: 32px;
    padding: 0 calc(var(--p-space) * 1.25);
    font-size: 0.9em;
  }
  .btn.danger {
    color: var(--p-negative);
  }
  .field {
    display: grid;
    gap: 4px;
  }
  .field label,
  .label {
    font-size: 0.86em;
    font-weight: 600;
    color: var(--p-muted);
  }
  .input {
    width: 100%;
    min-height: 40px;
    padding: 0 calc(var(--p-space) * 1.25);
    border-radius: var(--p-radius-sm);
    border: 1px solid var(--p-border);
    background: var(--p-bg);
  }
  .input[aria-invalid='true'] {
    border-color: var(--p-negative);
  }
  .hint {
    font-size: 0.82em;
    color: var(--p-muted);
  }
  .err {
    font-size: 0.82em;
    color: var(--p-negative);
  }
  .tabs {
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: var(--p-radius-sm);
    background: var(--p-surface-alt);
  }
  .tabs [role='tab'],
  .tabs button {
    flex: 1;
    min-height: 34px;
    border: 0;
    border-radius: calc(var(--p-radius-sm) * 0.8);
    background: transparent;
    cursor: pointer;
    font-weight: 600;
    color: var(--p-muted);
    padding: 0 var(--p-space);
  }
  .tabs [aria-selected='true'],
  .tabs [aria-pressed='true'] {
    background: var(--p-surface);
    color: var(--p-text);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 0.78em;
    font-weight: 600;
    background: var(--p-surface-alt);
    color: var(--p-muted);
    white-space: nowrap;
  }
  .badge.open {
    color: var(--p-positive);
  }
  .badge.resolved {
    color: var(--p-primary);
  }
  .badge.paused,
  .badge.closed {
    color: var(--p-warning);
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
  }
  .state {
    display: grid;
    justify-items: center;
    gap: var(--p-space);
    padding: calc(var(--p-space) * 4) calc(var(--p-space) * 2);
    text-align: center;
    color: var(--p-muted);
  }
  .skeleton {
    border-radius: var(--p-radius-sm);
    background: linear-gradient(90deg, var(--p-surface-alt) 25%, var(--p-border) 50%, var(--p-surface-alt) 75%);
    background-size: 200% 100%;
    animation: shimmer 1.4s infinite linear;
  }
  @keyframes shimmer {
    to {
      background-position: -200% 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .skeleton {
      animation: none;
    }
  }
  .notice {
    padding: var(--p-space) calc(var(--p-space) * 1.5);
    border-radius: var(--p-radius-sm);
    background: var(--p-surface-alt);
    font-size: 0.9em;
  }
  .notice.error {
    color: var(--p-negative);
  }
  .notice.ok {
    color: var(--p-positive);
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: left;
    padding: calc(var(--p-space) * 1) calc(var(--p-space) * 0.75);
    border-bottom: 1px solid var(--p-border);
    vertical-align: middle;
  }
  th {
    font-size: 0.8em;
    font-weight: 600;
    color: var(--p-muted);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  td.r,
  th.r {
    text-align: right;
  }
`;

/** Series colour for outcome i (0-based). */
export const seriesColor = (i: number): string => `var(--predyx-chart-${(i % 8) + 1}, var(--_c${(i % 8) + 1}))`;
