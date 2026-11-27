/**
 * Live account and market events from the partner's own backend (server-sent events), for what
 * Predyx's public price stream does not carry: the signed-in user's balance moves, fills and
 * payouts, and market lifecycle changes (resolved, voided, paused, edited).
 *
 * The partner relays these from the SDK's partner event stream / feed / webhooks to
 * `GET <baseUrl>/events` (`text/event-stream`, event name `predyx`, data
 * `{ type, occurredAt, data }`), sending each browser only its own user's events plus market
 * events. Turned on with `configure({ events: true })` (or `{ url }`); without it components
 * refresh after their own actions and on timers, as before.
 */
export interface SiteEvent {
  type: string;
  occurredAt?: string;
  data: Record<string, unknown>;
}

export type SiteEventsOption = boolean | { url: string };

type Listener = (e: SiteEvent) => void;

/** Minimal EventSource surface (the browser's, or one passed in for tests). */
export interface EventSourceLike {
  addEventListener(type: string, fn: (e: MessageEvent) => void): void;
  close(): void;
  onerror: ((e: Event) => void) | null;
}
export type EventSourceFactory = (url: string) => EventSourceLike;

export class SiteEvents {
  readonly url: string | null;
  private readonly make: EventSourceFactory | null;
  private source: EventSourceLike | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(url: string | null, make?: EventSourceFactory) {
    this.url = url;
    const ES = (globalThis as { EventSource?: new (url: string, init?: { withCredentials?: boolean }) => EventSourceLike }).EventSource;
    this.make = make ?? (ES ? (u) => new ES(u, { withCredentials: true }) : null);
  }

  /** True when events are configured and the browser can receive them. */
  get enabled(): boolean {
    return !!this.url && !!this.make;
  }

  /** Listens; the connection opens with the first listener and closes after the last. */
  on(fn: Listener): () => void {
    this.listeners.add(fn);
    if (!this.source && this.enabled) this.open();
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0) this.close();
    };
  }

  /** Delivers an event as if it came from the server (tests, or a partner's own sources). */
  dispatch(e: SiteEvent): void {
    for (const fn of [...this.listeners]) {
      try {
        fn(e);
      } catch (err) {
        console.error('[predyx] event listener failed', err);
      }
    }
  }

  close(): void {
    this.source?.close();
    this.source = null;
  }

  private open(): void {
    // EventSource reconnects by itself after a drop.
    this.source = this.make!(this.url!);
    this.source.addEventListener('predyx', (m: MessageEvent) => {
      try {
        const e = JSON.parse(String(m.data)) as SiteEvent;
        if (e && typeof e.type === 'string') this.dispatch({ ...e, data: e.data ?? {} });
      } catch {
        // not ours
      }
    });
  }
}

/** Events that change the signed-in user's money or holdings. */
export const isAccountEvent = (e: SiteEvent): boolean => typeof e.data.externalUserId === 'string';

/** Events about one market's state (not its prices: those come on the price stream). */
export const marketOf = (e: SiteEvent): string | null => (e.type.startsWith('market.') && typeof e.data.marketId === 'string' ? e.data.marketId : null);
