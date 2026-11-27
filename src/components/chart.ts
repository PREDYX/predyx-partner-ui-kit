import { css, html, LitElement, nothing, svg } from 'lit';
import { formatPrice, type PriceFormat } from '../core/format.js';
import { define } from './base.js';

export interface ChartSeries {
  id: string;
  label: string;
  color: string;
  /** Unix seconds and price 0..1, oldest first. */
  points: Array<{ t: number; p: number }>;
}

const H = 220;
const PAD = { top: 12, right: 44, bottom: 24, left: 8 };

/**
 * `<predyx-chart>`: a small dependency-free SVG line chart for outcome prices. Focus it and use
 * the arrow keys (Home/End too) to read values; the pointer does the same. Used inside
 * `<predyx-market>`, also usable on its own with the `series` property.
 */
export class PredyxChart extends LitElement {
  static override properties = {
    series: { attribute: false },
    locale: { type: String },
    label: { type: String },
    emptyText: { type: String, attribute: 'empty-text' },
    priceFormat: { type: String, attribute: 'price-format' },
    width: { state: true },
    cursor: { state: true },
  };

  declare series: ChartSeries[];
  declare locale: string;
  declare label: string;
  declare emptyText: string;
  declare priceFormat: PriceFormat;
  declare width: number;
  declare cursor: number | null;
  private ro: ResizeObserver | null = null;

  constructor() {
    super();
    this.series = [];
    this.locale = 'en';
    this.label = '';
    this.emptyText = '';
    this.priceFormat = 'percent';
    this.width = 600;
    this.cursor = null;
  }

  static override styles = css`
    :host {
      display: block;
      position: relative;
    }
    svg {
      display: block;
      width: 100%;
      height: auto;
      overflow: visible;
      touch-action: pan-y;
    }
    svg:focus-visible {
      outline: 2px solid var(--p-focus, #2952e3);
      outline-offset: 2px;
      border-radius: 4px;
    }
    .grid {
      stroke: var(--p-border, #dfe3ea);
      stroke-width: 1;
    }
    .axis {
      fill: var(--p-muted, #5b6475);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
    }
    .cross {
      stroke: var(--p-muted, #5b6475);
      stroke-dasharray: 3 3;
    }
    .tip {
      position: absolute;
      top: 4px;
      pointer-events: none;
      background: var(--p-surface, #fff);
      border: 1px solid var(--p-border, #dfe3ea);
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 12px;
      box-shadow: 0 2px 8px rgb(0 0 0 / 0.12);
      white-space: nowrap;
      transform: translateX(-50%);
    }
    .tip b {
      font-variant-numeric: tabular-nums;
    }
    .sw {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      margin-right: 4px;
    }
    .empty {
      display: grid;
      place-items: center;
      height: ${H}px;
      color: var(--p-muted, #5b6475);
      font-size: 0.9em;
      border: 1px dashed var(--p-border, #dfe3ea);
      border-radius: 8px;
    }
  `;

  override connectedCallback(): void {
    super.connectedCallback();
    this.ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width ?? 0);
      if (w > 0 && Math.abs(w - this.width) > 2) this.width = w;
    });
    this.ro.observe(this);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.ro?.disconnect();
  }

  /** All distinct timestamps, sorted: the cursor moves over these. */
  private times(): number[] {
    const s = new Set<number>();
    for (const se of this.series) for (const pt of se.points) s.add(pt.t);
    return [...s].sort((a, b) => a - b);
  }

  private valueAt(se: ChartSeries, t: number): number | null {
    let v: number | null = null;
    for (const pt of se.points) {
      if (pt.t > t) break;
      v = pt.p;
    }
    return v;
  }

  override render() {
    const series = this.series.filter((s) => s.points.length > 0);
    if (!series.length) return html`<div class="empty" role="img" aria-label=${this.emptyText}>${this.emptyText}</div>`;
    const W = Math.max(240, this.width);
    const times = this.times();
    const t0 = times[0]!;
    const t1 = times.at(-1)!;
    let lo = 1;
    let hi = 0;
    for (const s of series) for (const p of s.points) {
      lo = Math.min(lo, p.p);
      hi = Math.max(hi, p.p);
    }
    // Pad the range and snap to 5% steps so lines do not touch the edges.
    lo = Math.max(0, Math.floor((lo - 0.05) * 20) / 20);
    hi = Math.min(1, Math.ceil((hi + 0.05) * 20) / 20);
    if (hi - lo < 0.1) {
      hi = Math.min(1, lo + 0.1);
      lo = Math.max(0, hi - 0.1);
    }
    const iw = W - PAD.left - PAD.right;
    const ih = H - PAD.top - PAD.bottom;
    const x = (t: number) => PAD.left + (t1 === t0 ? iw : ((t - t0) / (t1 - t0)) * iw);
    const y = (p: number) => PAD.top + (1 - (p - lo) / (hi - lo)) * ih;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (hi - lo) * f);
    const span = t1 - t0;
    const timeFmt = new Intl.DateTimeFormat(this.locale, span < 2 * 86_400 ? { hour: '2-digit', minute: '2-digit' } : span < 400 * 86_400 ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short' });
    const xTicks = span > 0 ? [0, 1 / 3, 2 / 3, 1].map((f) => t0 + span * f) : [t0];
    const ci = this.cursor;
    const ct = ci !== null ? times[Math.max(0, Math.min(times.length - 1, ci))] : undefined;
    const path = (s: ChartSeries) => {
      // Step line: a price holds until the next point.
      let d = '';
      s.points.forEach((pt, i) => {
        const px = x(pt.t).toFixed(1);
        const py = y(pt.p).toFixed(1);
        if (i === 0) d += `M${px},${py}`;
        else d += `H${px}V${py}`;
      });
      const last = s.points.at(-1)!;
      if (last.t < t1) d += `H${x(t1).toFixed(1)}`;
      return d;
    };
    return html`
      <svg
        viewBox="0 0 ${W} ${H}"
        role="img"
        tabindex="0"
        aria-label=${this.label}
        @pointermove=${(e: PointerEvent) => this.onPointer(e, W, times, x)}
        @pointerleave=${() => (this.cursor = null)}
        @keydown=${(e: KeyboardEvent) => this.onKey(e, times.length)}
        @blur=${() => (this.cursor = null)}
      >
        ${ticks.map(
          (v) => svg`<line class="grid" x1=${PAD.left} x2=${W - PAD.right} y1=${y(v)} y2=${y(v)}></line>
            <text class="axis" x=${W - PAD.right + 6} y=${y(v) + 4}>${formatPrice(v, this.locale, this.priceFormat)}</text>`,
        )}
        ${xTicks.map((t, i) => svg`<text class="axis" x=${x(t)} y=${H - 6} text-anchor=${i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>${timeFmt.format(new Date(t * 1000))}</text>`)}
        ${series.map((s) => svg`<path d=${path(s)} fill="none" stroke=${s.color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>`)}
        ${ct !== undefined
          ? svg`<line class="cross" x1=${x(ct)} x2=${x(ct)} y1=${PAD.top} y2=${H - PAD.bottom}></line>
            ${series.map((s) => {
              const v = this.valueAt(s, ct);
              return v === null ? nothing : svg`<circle cx=${x(ct)} cy=${y(v)} r="4" fill=${s.color} stroke="var(--p-surface, #fff)" stroke-width="2"></circle>`;
            })}`
          : nothing}
      </svg>
      ${ct !== undefined
        ? html`<div class="tip" style="left:${Math.min(Math.max(x(ct) / W, 0.15), 0.85) * 100}%" aria-live="polite">
            <div>${new Intl.DateTimeFormat(this.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ct * 1000))}</div>
            ${series.map((s) => html`<div><span class="sw" style="background:${s.color}"></span>${s.label} <b>${formatPrice(this.valueAt(s, ct), this.locale, this.priceFormat)}</b></div>`)}
          </div>`
        : nothing}
    `;
  }

  private onPointer(e: PointerEvent, W: number, times: number[], x: (t: number) => number): void {
    const svgEl = e.currentTarget as SVGSVGElement;
    const rect = svgEl.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let bestD = Infinity;
    times.forEach((t, i) => {
      const d = Math.abs(x(t) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    this.cursor = best;
  }

  private onKey(e: KeyboardEvent, n: number): void {
    if (!n) return;
    const cur = this.cursor ?? n - 1;
    const step = e.shiftKey ? Math.max(1, Math.round(n / 10)) : 1;
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = Math.max(0, cur - step);
    else if (e.key === 'ArrowRight') next = Math.min(n - 1, cur + step);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    else if (e.key === 'Escape') {
      this.cursor = null;
      return;
    }
    if (next !== null) {
      e.preventDefault();
      this.cursor = next;
    }
  }
}

define('predyx-chart', PredyxChart);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-chart': PredyxChart;
  }
}
