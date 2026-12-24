/**
 * What each backend can take: a number of calls at once, and requests and
 * tokens per minute. The scheduler only starts a turn when its backend has
 * room, and every model call goes through the limiter.
 */
import type { BackendLimits } from './backends/backend-service';

/** What a finished (or refused) call tells about a backend's limits. */
export interface CallReport {
  /** Requests the call made, when more than one (an agent loop's steps). */
  requests?: number | undefined;
  /** Input and output tokens it used. */
  tokens?: number | undefined;
  /** Response headers, for `Retry-After` and `x-ratelimit-*`. */
  headers?: Record<string, string> | undefined;
  /** HTTP status of a failed call. */
  status?: number | undefined;
}

/** How long a 429 without `Retry-After` blocks a backend. */
const DEFAULT_BLOCK_MS = 1_000;

/** A budget that refills evenly over a minute. */
class TokenBucket {
  private level: number;
  private filledAt: number;

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number
  ) {
    this.level = perMinute;
    this.filledAt = now();
  }

  /** Spend `amount`; the level may go below zero, which delays the next call. */
  take(amount: number): void {
    this.refill();
    this.level -= amount;
  }

  /** The server says no more than `remaining` is left. */
  clamp(remaining: number): void {
    this.refill();
    this.level = Math.min(this.level, remaining);
  }

  /**
   * The same bucket at another rate: what was spent stays spent, and a
   * lower rate also lowers what is left.
   */
  withRate(perMinute: number): TokenBucket {
    this.refill();
    const bucket = new TokenBucket(perMinute, this.now);
    bucket.level = Math.min(perMinute, this.level);
    return bucket;
  }

  /** When at least one unit is available, in epoch milliseconds. */
  readyAt(): number {
    this.refill();
    const at = this.now();
    if (this.level >= 1) return at;
    return at + Math.ceil(((1 - this.level) * 60_000) / this.perMinute);
  }

  private refill(): void {
    const at = this.now();
    const gained = ((at - this.filledAt) * this.perMinute) / 60_000;
    this.level = Math.min(this.perMinute, this.level + gained);
    this.filledAt = at;
  }
}

/** A bucket for a new rate, keeping what the old one had spent. */
function rebucket(
  bucket: TokenBucket | undefined,
  perMinute: number | undefined,
  now: () => number
): TokenBucket | undefined {
  if (perMinute === undefined) return undefined;
  return bucket?.withRate(perMinute) ?? new TokenBucket(perMinute, now);
}

/** One of a backend's concurrent slots. */
export class Permit {
  private released = false;
  /** Its slot is lent to others. */
  private suspended = false;
  /** The wait to get it back: one, or the second would wait for the first. */
  private resuming: Promise<void> | undefined;
  /** Requests of the running call after its first, already counted. */
  private extraRequests = 0;
  /** Stops the running call. */
  private signal: AbortSignal | undefined;

  constructor(
    private readonly limiter: BackendLimiter,
    readonly backendId: string
  ) {}

  /**
   * Make one call in this slot: wait for the rate limits, then spend them.
   * `report` says what a result cost; a thrown error is read for its status
   * and headers.
   */
  async run<T>(
    call: () => Promise<T>,
    report: (result: T) => CallReport = () => ({}),
    signal?: AbortSignal
  ): Promise<T> {
    if (this.released) throw new Error('Permit already released');
    await this.limiter.startRequest(signal);
    this.extraRequests = 0;
    this.signal = signal;
    let result: T;
    try {
      result = await call();
    } catch (error) {
      this.limiter.observe(errorReport(error));
      throw error;
    }
    const used = report(result);
    // Requests made through `nextRequest` were counted when they started
    this.limiter.observe({
      ...used,
      requests:
        used.requests === undefined
          ? undefined
          : Math.max(1, used.requests - this.extraRequests),
    });
    return result;
  }

  /**
   * Wait for the rate limits before another request of the running call
   * (the next step of an agent loop), and count it. The wait ends when the
   * call is stopped.
   */
  async nextRequest(signal = this.signal): Promise<void> {
    if (this.released) throw new Error('Permit already released');
    await this.limiter.startRequest(signal);
    this.extraRequests++;
  }

  /** Let others use the slot, while no call runs in it. */
  suspend(): void {
    if (this.released || this.suspended) return;
    this.suspended = true;
    this.limiter.releaseSlot();
  }

  /** Take a slot again if one is free now. Returns whether it has one. */
  tryResume(): boolean {
    // Released: it needs no slot any more
    if (!this.suspended || this.released) return true;
    if (!this.limiter.takeSlot()) return false;
    this.suspended = false;
    return true;
  }

  /** Wait for a slot again, before the next request. */
  resume(signal?: AbortSignal): Promise<void> {
    if (this.tryResume()) return Promise.resolve();
    this.resuming ??= this.waitToResume(signal).finally(() => {
      this.resuming = undefined;
    });
    return this.resuming;
  }

  private async waitToResume(signal?: AbortSignal): Promise<void> {
    const slot = await this.limiter.acquire(signal);
    // Released meanwhile, or resumed by `tryResume`: not needed
    if (this.released || !this.suspended) slot.release();
    else this.suspended = false;
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    if (!this.suspended) this.limiter.releaseSlot();
  }
}

interface Waiter {
  resolve: (permit: Permit) => void;
}

/** The limits of one backend. */
export class BackendLimiter {
  private active = 0;
  private blockedUntil = 0;
  private readonly waiters: Waiter[] = [];
  private requests: TokenBucket | undefined;
  private tokens: TokenBucket | undefined;

  /** How many tokens one answer may have; unset means the model's own. */
  get maxTokensPerCall(): number | undefined {
    return this.limits.max_tokens_per_call;
  }

  constructor(
    readonly backendId: string,
    private limits: BackendLimits = {},
    private readonly now: () => number = Date.now,
    private readonly onRelease: () => void = () => undefined
  ) {
    this.reconfigure(limits);
  }

  /** Apply new limits; calls in flight keep their slots. */
  reconfigure(limits: BackendLimits): void {
    const previous = this.limits;
    this.limits = limits;
    // An unchanged rate keeps what was already spent
    if (this.requests === undefined || previous.rpm !== limits.rpm) {
      this.requests = rebucket(this.requests, limits.rpm, this.now);
    }
    if (this.tokens === undefined || previous.tpm !== limits.tpm) {
      this.tokens = rebucket(this.tokens, limits.tpm, this.now);
    }
    // More slots: let waiting calls in
    while (this.waiters.length > 0 && this.hasSlot()) {
      this.active++;
      this.waiters.shift()!.resolve(new Permit(this, this.backendId));
    }
  }

  /** Slots in use. */
  get inFlight(): number {
    return this.active;
  }

  /** When the rate limits next allow a call, in epoch milliseconds. */
  readyAt(): number {
    return Math.max(
      this.now(),
      this.blockedUntil,
      this.requests?.readyAt() ?? 0,
      this.tokens?.readyAt() ?? 0
    );
  }

  /** A slot, if one is free and the rate limits allow a call now. */
  tryAcquire(): Permit | undefined {
    if (this.waiters.length > 0 || !this.hasSlot()) return undefined;
    if (this.readyAt() > this.now()) return undefined;
    this.active++;
    return new Permit(this, this.backendId);
  }

  /** Take a slot, if one is free and nobody waits for it. */
  takeSlot(): boolean {
    if (this.waiters.length > 0 || !this.hasSlot()) return false;
    this.active++;
    return true;
  }

  /** Wait for a slot, first come first served. */
  acquire(signal?: AbortSignal): Promise<Permit> {
    signal?.throwIfAborted();
    if (this.takeSlot()) {
      return Promise.resolve(new Permit(this, this.backendId));
    }
    return new Promise((resolve, reject) => {
      const abort = () => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(signal!.reason);
      };
      const waiter: Waiter = {
        resolve: permit => {
          signal?.removeEventListener('abort', abort);
          resolve(permit);
        },
      };
      signal?.addEventListener('abort', abort, { once: true });
      this.waiters.push(waiter);
    });
  }

  /** Block calls for `ms`, as a server asked. */
  block(ms: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + ms);
  }

  /** Take what a call used into account, and what the server said. */
  observe(report: CallReport): void {
    if (report.requests !== undefined && report.requests > 1) {
      this.requests?.take(report.requests - 1);
    }
    if (report.tokens !== undefined) this.tokens?.take(report.tokens);
    const headers = lowerCased(report.headers);
    const retryAfter = retryAfterMs(headers, this.now());
    if (retryAfter !== undefined) this.block(retryAfter);
    else if (report.status === 429) this.block(DEFAULT_BLOCK_MS);
    this.applyRemaining(headers, 'requests', this.requests);
    this.applyRemaining(headers, 'tokens', this.tokens);
  }

  /** Wait until the rate limits allow a call, and count it. Used by permits. */
  async startRequest(signal?: AbortSignal): Promise<void> {
    for (;;) {
      signal?.throwIfAborted();
      const delay = this.readyAt() - this.now();
      if (delay <= 0) break;
      await sleep(delay, signal);
    }
    this.requests?.take(1);
  }

  /** Used by permits. */
  releaseSlot(): void {
    this.active--;
    const next = this.waiters.shift();
    if (next !== undefined) {
      this.active++;
      next.resolve(new Permit(this, this.backendId));
      return;
    }
    this.onRelease();
  }

  private hasSlot(): boolean {
    return (
      this.limits.max_concurrent === undefined ||
      this.active < this.limits.max_concurrent
    );
  }

  /** `x-ratelimit-remaining-*` (OpenAI) and `anthropic-ratelimit-*`. */
  private applyRemaining(
    headers: Record<string, string>,
    kind: 'requests' | 'tokens',
    bucket: TokenBucket | undefined
  ): void {
    const remaining = number(
      headers[`x-ratelimit-remaining-${kind}`] ??
        headers[`anthropic-ratelimit-${kind}-remaining`]
    );
    if (remaining === undefined) return;
    bucket?.clamp(remaining);
    if (remaining > 0) return;
    const reset = headers[`x-ratelimit-reset-${kind}`];
    const resetAt = headers[`anthropic-ratelimit-${kind}-reset`];
    const wait =
      reset !== undefined
        ? durationMs(reset)
        : resetAt !== undefined
          ? Date.parse(resetAt) - this.now()
          : undefined;
    if (wait !== undefined && wait > 0) this.block(wait);
  }
}

/** The limiter of each backend, made when first asked for. */
export class BackendLimiters {
  private readonly limiters = new Map<string, BackendLimiter>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly limits: (backendId: string) => BackendLimits = () => ({}),
    private readonly now: () => number = Date.now
  ) {}

  for(backendId: string): BackendLimiter {
    let limiter = this.limiters.get(backendId);
    if (limiter === undefined) {
      limiter = new BackendLimiter(
        backendId,
        this.limits(backendId),
        this.now,
        () => {
          for (const listener of this.listeners) listener();
        }
      );
      this.limiters.set(backendId, limiter);
    }
    return limiter;
  }

  /** A backend's limits changed. */
  reconfigure(backendId: string): void {
    this.limiters.get(backendId)?.reconfigure(this.limits(backendId));
    for (const listener of this.listeners) listener();
  }

  /** Calls in flight per backend used so far. */
  usage(): Record<string, number> {
    return Object.fromEntries(
      Array.from(this.limiters, ([id, l]) => [id, l.inFlight])
    );
  }

  /** Be told when a slot comes free. Returns a function that unsubscribes. */
  onRelease(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** Status and headers of a failed call, from the error or its causes. */
export function errorReport(error: unknown): CallReport {
  let current: unknown = error;
  for (let depth = 0; depth < 5; depth++) {
    if (typeof current !== 'object' || current === null) break;
    const e = current as {
      statusCode?: unknown;
      status?: unknown;
      responseHeaders?: unknown;
      cause?: unknown;
      lastError?: unknown;
    };
    const status = e.statusCode ?? e.status;
    if (typeof status === 'number' || isHeaders(e.responseHeaders)) {
      return {
        status: typeof status === 'number' ? status : undefined,
        headers: isHeaders(e.responseHeaders) ? e.responseHeaders : undefined,
      };
    }
    // The AI SDK's retry error keeps the last failure in `lastError`
    current = e.lastError ?? e.cause;
  }
  return {};
}

function isHeaders(value: unknown): value is Record<string, string> {
  return typeof value === 'object' && value !== null;
}

function lowerCased(
  headers: Record<string, string> | undefined
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
  );
}

/** How long `Retry-After` (seconds or a date) or `retry-after-ms` asks for. */
export function retryAfterMs(
  headers: Record<string, string>,
  now: number
): number | undefined {
  const ms = number(headers['retry-after-ms']);
  if (ms !== undefined) return ms;
  const value = headers['retry-after'];
  if (value === undefined) return undefined;
  const seconds = number(value);
  if (seconds !== undefined) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** A reset duration such as `20ms`, `1.5s`, `6m0s`, or plain seconds. */
export function durationMs(value: string): number | undefined {
  const seconds = number(value);
  if (seconds !== undefined) return seconds * 1000;
  if (!/^(\d+(\.\d+)?(ms|h|m|s))+$/.test(value)) return undefined;
  const unit = { h: 3_600_000, m: 60_000, s: 1000, ms: 1 } as const;
  let total = 0;
  for (const match of value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    total += Number(match[1]) * unit[match[2] as keyof typeof unit];
  }
  return Math.ceil(total);
}

function number(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(
      () => {
        signal?.removeEventListener('abort', abort);
        resolve();
      },
      Math.min(ms, 2 ** 31 - 1)
    );
    signal?.addEventListener('abort', abort, { once: true });
  });
}
