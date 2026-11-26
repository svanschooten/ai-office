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

/** How long a credential that worked is let past a blocked address. */
const KNOWN_MS = 24 * 60 * 60 * 1000;
const MAX_KNOWN = 1000;

/**
 * Credentials that recently worked, by their hash. Someone who shares an
 * address with a guesser (a NAT, a VPN exit, a proxy) keeps getting in with
 * one of these, while the guesser, who has none, stays blocked.
 */
export class KnownCredentials {
  private readonly known = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  has(hash: string): boolean {
    const until = this.known.get(hash);
    if (until === undefined) return false;
    if (until > this.now()) return true;
    this.known.delete(hash);
    return false;
  }

  add(hash: string): void {
    // Re-inserted, so that the least recently used goes first
    this.known.delete(hash);
    if (this.known.size >= MAX_KNOWN) {
      this.known.delete(this.known.keys().next().value!);
    }
    this.known.set(hash, this.now() + KNOWN_MS);
  }
}
