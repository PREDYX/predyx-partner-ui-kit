import { describe, expect, it } from 'vitest';
import { isAccountEvent, marketOf, SiteEvents, type EventSourceLike } from '../src/core/site-events.ts';

class FakeSource implements EventSourceLike {
  onerror: ((e: Event) => void) | null = null;
  closed = false;
  private fns: Array<(e: MessageEvent) => void> = [];
  constructor(readonly url: string) {}
  addEventListener(_type: string, fn: (e: MessageEvent) => void): void {
    this.fns.push(fn);
  }
  close(): void {
    this.closed = true;
  }
  send(data: unknown): void {
    for (const fn of this.fns) fn({ data: JSON.stringify(data) } as MessageEvent);
  }
}

describe('SiteEvents', () => {
  it('opens with the first listener, delivers events, closes after the last', () => {
    const made: FakeSource[] = [];
    const ev = new SiteEvents('/predyx/events', (u) => {
      const s = new FakeSource(u);
      made.push(s);
      return s;
    });
    expect(made).toHaveLength(0);
    const got: string[] = [];
    const off = ev.on((e) => got.push(e.type));
    expect(made[0]?.url).toBe('/predyx/events');
    made[0]!.send({ type: 'trade.filled', data: { externalUserId: 'u1', marketId: 'm1' } });
    made[0]!.send('not an event');
    expect(got).toEqual(['trade.filled']);
    off();
    expect(made[0]!.closed).toBe(true);
  });

  it('is off without a url; helpers classify events', () => {
    expect(new SiteEvents(null, () => new FakeSource('x')).enabled).toBe(false);
    expect(isAccountEvent({ type: 'balance.allocated', data: { externalUserId: 'u1' } })).toBe(true);
    expect(isAccountEvent({ type: 'market.resolved', data: { marketId: 'm1' } })).toBe(false);
    expect(marketOf({ type: 'market.resolved', data: { marketId: 'm1' } })).toBe('m1');
    expect(marketOf({ type: 'trade.filled', data: { marketId: 'm1' } })).toBeNull();
  });
});
