/**
 * Refreshes after the user's own order or cancel. An accepted market order may still be settling
 * when the first read comes back, and the SDK handler serves market reads from a short cache
 * (2 s by default), so the data is read twice: soon, and again once both have passed.
 */
export const FOLLOW_UP_MS: readonly number[] = [700, 2_600];

export class FollowUp {
  private timers: Array<ReturnType<typeof setTimeout>> = [];

  constructor(
    private readonly fn: () => void,
    private readonly delays: readonly number[] = FOLLOW_UP_MS,
  ) {}

  /** Schedules the refreshes (again from now if some are still pending). */
  run(): void {
    this.cancel();
    this.timers = this.delays.map((d) => setTimeout(this.fn, d));
  }

  cancel(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
}

/** The market an order event is about (`predyx-order-placed` / `predyx-order-cancelled`), if it says. */
export function orderEventMarket(e: Event): string | null {
  const d = (e as CustomEvent<{ marketId?: unknown; order?: { marketId?: unknown } } | null>).detail;
  const id = d?.marketId ?? d?.order?.marketId;
  return typeof id === 'string' ? id : null;
}
