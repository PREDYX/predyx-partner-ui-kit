/**
 * Theming. Every component reads CSS custom properties, so a partner can theme with plain CSS on
 * any ancestor:
 *
 *   predyx-markets, predyx-market { --predyx-color-primary: #ff6a00; --predyx-radius: 4px; }
 *
 * or with a theme object (JS `configure({ theme })`, the `theme` property, or a JSON `theme`
 * attribute), which sets the same properties on the element. `theme="light" | "dark" | "auto"`
 * picks the built-in palette.
 */
export interface ThemeObject {
  /** Built-in palette underneath the overrides. Default light. */
  mode?: 'light' | 'dark' | 'auto';
  primary?: string;
  onPrimary?: string;
  background?: string;
  surface?: string;
  surfaceAlt?: string;
  text?: string;
  muted?: string;
  border?: string;
  positive?: string;
  negative?: string;
  warning?: string;
  focus?: string;
  /** Up to 8 series colours for outcomes. */
  chart?: string[];
  radius?: string;
  fontFamily?: string;
  /** Font for numbers (prices, amounts, shares). Default: the text font. */
  fontMono?: string;
  fontSize?: string;
  /** Spacing unit; paddings are multiples of it. */
  space?: string;
}

export type ThemeInput = 'light' | 'dark' | 'auto' | ThemeObject;

const VARS: Record<Exclude<keyof ThemeObject, 'mode' | 'chart'>, string> = {
  primary: '--predyx-color-primary',
  onPrimary: '--predyx-color-on-primary',
  background: '--predyx-color-bg',
  surface: '--predyx-color-surface',
  surfaceAlt: '--predyx-color-surface-alt',
  text: '--predyx-color-text',
  muted: '--predyx-color-muted',
  border: '--predyx-color-border',
  positive: '--predyx-color-positive',
  negative: '--predyx-color-negative',
  warning: '--predyx-color-warning',
  focus: '--predyx-color-focus',
  radius: '--predyx-radius',
  fontFamily: '--predyx-font-family',
  fontMono: '--predyx-font-mono',
  fontSize: '--predyx-font-size',
  space: '--predyx-space',
};

/** Parses the `theme` attribute: a mode name or a JSON object. */
export function parseTheme(v: string | null | undefined): ThemeInput | null {
  if (!v) return null;
  const s = v.trim();
  if (s === 'light' || s === 'dark' || s === 'auto') return s;
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s) as unknown;
      if (o && typeof o === 'object' && !Array.isArray(o)) return o as ThemeObject;
    } catch {
      console.warn('[predyx] theme attribute is not valid JSON');
    }
  }
  return null;
}

/** Only colours, lengths and font stacks: no url(), no expressions, no breaking out of the value. */
const SAFE = /^[#(),.%\w\s"'-]{1,200}$/;

/** CSS custom properties for a theme object, ready for `el.style.setProperty`. */
export function themeVars(t: ThemeObject): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, name] of Object.entries(VARS)) {
    const v = t[k as keyof typeof VARS];
    if (typeof v === 'string' && SAFE.test(v) && !/url\s*\(/i.test(v)) out[name] = v;
  }
  (t.chart ?? []).slice(0, 8).forEach((c, i) => {
    if (typeof c === 'string' && SAFE.test(c)) out[`--predyx-chart-${i + 1}`] = c;
  });
  return out;
}

export function modeOf(t: ThemeInput | null | undefined): 'light' | 'dark' | 'auto' {
  if (!t) return 'light';
  return typeof t === 'string' ? t : (t.mode ?? 'light');
}
