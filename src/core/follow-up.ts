/**
 * Refreshes after the user's own order or cancel: at once (the SDK handler drops the market's
 * cached reads after a trade, an order or a cancel), and once more shortly after, in case the
 * fill was still settling.
 */
export const FOLLOW_UP_MS: readonly number[] = [0, 1_500];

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
