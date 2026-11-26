/** Slows down guessing: too many failed attempts from one address. */
const WINDOW_MS = 60_000;
const MAX_FAILURES = 20;
const MAX_ADDRESSES = 10_000;

export class FailureLimiter {
  private readonly failures = new Map<
    string,
    { count: number; until: number }
  >();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly max: number = MAX_FAILURES
  ) {}

  /** Seconds until `address` may try again; 0 when it may now. */
  retryAfter(address: string): number {
    const entry = this.failures.get(address);
    if (entry === undefined) return 0;
    const left = entry.until - this.now();
    if (left <= 0) {
      this.failures.delete(address);
      return 0;
    }
    return entry.count < this.max ? 0 : Math.ceil(left / 1000);
  }

  record(address: string): void {
    // Also forgets the entry if its window has passed
    this.retryAfter(address);
    const entry = this.failures.get(address);
    if (entry !== undefined) {
      entry.count++;
      return;
    }
    if (this.failures.size >= MAX_ADDRESSES) {
      this.failures.delete(this.failures.keys().next().value!);
    }
    this.failures.set(address, { count: 1, until: this.now() + WINDOW_MS });
  }
}
