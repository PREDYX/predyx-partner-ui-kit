import { css, html, nothing } from 'lit';
import type { Market } from '../core/types.js';
import { primitives, tokens } from '../styles/shared.js';
import { capitalize, define, KitElement, type Load } from './base.js';

interface Category {
  name: string;
  open: number;
  volume: bigint;
  titles: string[];
}

/**
 * `<predyx-categories>`: one tile per category of the open markets, with how many are open,
 * their volume and a few of their questions. Most markets first.
 *
 * `layout="chips"` shows them as one row of links instead (with an "All" link to `all-href`).
 *
 * Attributes: `href` (link template, `{category}`, e.g. `/markets?category={category}`; without
 * it tiles are buttons), `max` (tiles, default 6), `heading`, `no-header`.
 * Events: `predyx-category-select` { category } (cancelable when a link is followed).
 */
export class PredyxCategories extends KitElement {
  static override properties = {
    href: { type: String },
    max: { type: Number },
    heading: { type: String },
    noHeader: { type: Boolean, attribute: 'no-header' },
    layout: { type: String, reflect: true },
    allHref: { type: String, attribute: 'all-href' },
    current: { type: String },
    data: { state: true },
  };

  declare href: string | undefined;
  declare max: number;
  declare heading: string | undefined;
  declare noHeader: boolean;
  declare layout: 'tiles' | 'chips';
  declare allHref: string | undefined;
  /** The category shown as selected (chips). */
  declare current: string | undefined;
  declare data: Load<Category[]>;

  constructor() {
    super();
    this.max = 6;
    this.noHeader = false;
    this.layout = 'tiles';
    this.data = { state: 'idle' };
  }

  static override styles = [
    tokens,
    primitives,
    css`
      h2 {
        font-size: 1.2em;
        margin-bottom: calc(var(--p-space) * 1.5);
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: calc(var(--p-space) * 1.5);
        grid-template-columns: 1fr;
      }
      @container (min-width: 520px) {
        ul {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      @container (min-width: 860px) {
        ul {
          grid-template-columns: repeat(3, minmax(0, 1fr));
        }
      }
      li {
        min-width: 0;
      }
      .tile {
        all: unset;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: 4px;
        width: 100%;
        cursor: pointer;
        background: var(--p-surface);
        border: 1px solid var(--p-border);
        border-radius: var(--p-radius);
        padding: calc(var(--p-space) * 2.25);
        color: var(--p-text);
      }
      .tile:hover {
        border-color: color-mix(in srgb, var(--p-muted) 45%, var(--p-border));
      }
      .tile:focus-visible {
        outline: 2px solid var(--p-focus);
        outline-offset: 2px;
      }
      .row {
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .name {
        font-weight: 700;
        font-size: 1.08em;
      }
      .n {
        font-family: var(--p-font-mono);
        font-size: 0.78em;
        color: var(--p-positive);
        text-transform: uppercase;
      }
      .d {
        color: var(--p-muted);
        font-size: 0.88em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .strip {
        display: flex;
        gap: 6px;
        overflow-x: auto;
        scrollbar-width: thin;
        scrollbar-color: var(--p-border) transparent;
        padding-bottom: 4px;
      }
      .strip a,
      .strip button {
        all: unset;
        cursor: pointer;
        white-space: nowrap;
        padding: 6px 12px;
        border-radius: calc(var(--p-radius) * 0.75);
        border: 1px solid var(--p-border);
        background: var(--p-surface);
        font-size: 0.9em;
        font-weight: 600;
        color: var(--p-muted);
      }
      .strip a:hover,
      .strip button:hover {
        color: var(--p-text);
      }
      .strip [aria-current='true'] {
        color: var(--p-text);
        border-color: var(--p-muted);
      }
      .strip .n {
        font-family: var(--p-font-mono);
        font-weight: 400;
        margin-left: 6px;
        color: var(--p-muted);
      }
      .sk {
        height: 76px;
      }
    `,
  ];

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  protected override onKitChanged(): void {
    super.onKitChanged();
    void this.load();
  }

  async load(): Promise<void> {
    this.data = { state: 'loading' };
    try {
      // Every category with its open-market count from the server (not only those in one page),
      // and, from one page of the biggest open markets, a volume figure and two sample questions.
      const [cats, page] = await Promise.all([
        this.api.categories(),
        this.api.markets({ status: 'open', sort: 'volume', limit: 100 }).catch(() => ({ markets: [] as Market[], nextCursor: null })),
      ]);
      const by = new Map<string, Category>();
      for (const c of cats.categories ?? []) if (c.openMarketCount > 0) by.set(c.slug, { name: c.slug, open: c.openMarketCount, volume: 0n, titles: [] });
      for (const m of (page.markets ?? []) as Market[]) {
        if (m.status !== 'open') continue;
        for (const c of m.categories) {
          const x = by.get(c);
          if (!x) continue;
          x.volume += BigInt(m.volumeSats || '0');
          if (x.titles.length < 2) x.titles.push(m.title);
        }
      }
      this.data = { state: 'ready', data: [...by.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name)) };
    } catch (error) {
      this.data = { state: 'error', error };
    }
  }

  private select(e: Event, category: string): void {
    if (!this.emit('category-select', { category }, true)) e.preventDefault();
  }

  override render() {
    const head = this.noHeader ? nothing : html`<h2>${this.heading ?? this.t('categories.title')}</h2>`;
    if (this.data.state === 'idle' || this.data.state === 'loading') {
      return html`${head}<ul aria-hidden="true">${Array.from({ length: Math.min(this.max, 3) }, () => html`<li><div class="skeleton sk"></div></li>`)}</ul><span class="sr-only" role="status">${this.t('common.loading')}</span>`;
    }
    if (this.data.state === 'error') return html`${head}${this.renderError(this.data.error, () => void this.load())}`;
    const list = this.data.data.slice(0, Math.max(1, this.max));
    if (!list.length) return html`${head}<div class="state" part="empty"><p>${this.t('categories.empty')}</p></div>`;
    if (this.layout === 'chips') {
      const all = this.data.data;
      return html`${head}<nav class="strip" part="list" aria-label=${this.heading ?? this.t('categories.title')}>
        ${this.allHref ? html`<a href=${this.allHref} aria-current=${!this.current ? 'true' : 'false'}>${this.t('markets.allCategories')}</a>` : nothing}
        ${all.map((c) => {
          const url = this.href?.replace('{category}', encodeURIComponent(c.name));
          const body = html`${capitalize(c.name)}<span class="n">${c.open}</span>`;
          const cur = this.current === c.name ? 'true' : 'false';
          return url ? html`<a part="tile" href=${url} aria-current=${cur} @click=${(e: Event) => this.select(e, c.name)}>${body}</a>` : html`<button type="button" part="tile" aria-current=${cur} @click=${(e: Event) => this.select(e, c.name)}>${body}</button>`;
        })}
      </nav>`;
    }
    return html`${head}<ul part="list">
      ${list.map((c) => {
        const body = html`<span class="row"><span class="name">${capitalize(c.name)}</span><span class="n">${this.t('categories.open', { n: c.open })}</span></span>
          <span class="d">${this.t('categories.volume', { amount: this.money(c.volume, { compact: true }) })} · ${c.titles.join(' · ')}</span>`;
        const url = this.href?.replace('{category}', encodeURIComponent(c.name));
        return html`<li>${url
          ? html`<a class="tile" part="tile" href=${url} @click=${(e: Event) => this.select(e, c.name)}>${body}</a>`
          : html`<button type="button" class="tile" part="tile" @click=${(e: Event) => this.select(e, c.name)}>${body}</button>`}</li>`;
      })}
    </ul>`;
  }
}

define('predyx-categories', PredyxCategories);

declare global {
  interface HTMLElementTagNameMap {
    'predyx-categories': PredyxCategories;
  }
}
