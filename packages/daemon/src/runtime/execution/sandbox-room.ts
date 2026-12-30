import { freeMemoryMb } from './free-memory';

/** How often free memory is read again while a sandbox waits for it. */
export const MEMORY_CHECK_MS = 2_000;

/**
 * A program takes its memory only after its start. For this long a new
 * sandbox counts with all that it may take, so that several that start
 * together don't all count on the same free memory.
 */
export const SETTLE_MS = 10_000;

export interface RoomLimits {
  /** Most sandboxes at once, over all projects. */
  maxSandboxes: number;
  /** Another one starts only if this much stays free; 0 turns it off. */
  minFreeMemoryMb: number;
  /** What one sandbox may take. */
  sandboxMemoryMb: number;
}

/** For status reports. */
export interface RoomStatus {
  running: number;
  waiting: number;
  /** Null for no limit. */
  maxSandboxes: number | null;
  /** Null where it can't be read: then only the number counts. */
  freeMemoryMb: number | null;
  /** What has to be free for another one to start; 0 if that is off. */
  neededMemoryMb: number;
  /** What those that wait are short of. */
  lacks: 'number' | 'memory' | null;
}

/** The place in the line of one run. It keeps it until it has ended. */
export interface RoomPlace {
  readonly order: number;
  start?: (() => void) | undefined;
}

/**
 * The room on this PC for sandboxes, of the whole office. Who came first goes
 * first. One sandbox may always run, however little memory is free: the work
 * goes on, one at a time, and nothing waits for ever.
 */
export class SandboxRoom {
  private limits: RoomLimits = {
    maxSandboxes: Infinity,
    minFreeMemoryMb: 0,
    sandboxMemoryMb: 0,
  };
  /** With when each started. */
  private readonly running = new Map<RoomPlace, number>();
  /** In the order they came. */
  private readonly waiting: RoomPlace[] = [];
  private count = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly readFreeMemory: () => number | undefined = freeMemoryMb
  ) {}

  configure(limits: RoomLimits): void {
    this.limits = limits;
    this.startNext();
  }

  /** A place in the line, for `take`. It holds nobody up before that. */
  place(): RoomPlace {
    return { order: this.count++ };
  }

  /**
   * Resolves once `place` may run, with whether it had to wait; `onWait` is
   * called first if so. Rejects when `signal` aborts. Always `leave` after.
   */
  async take(
    place: RoomPlace,
    signal: AbortSignal | undefined,
    onWait: () => void
  ): Promise<boolean> {
    signal?.throwIfAborted();
    const next = this.waiting.findIndex(other => other.order > place.order);
    this.waiting.splice(next === -1 ? this.waiting.length : next, 0, place);
    this.startNext();
    if (this.running.has(place)) return false;
    onWait();
    await new Promise<void>((resolve, reject) => {
      const cancel = () => reject(signal!.reason as Error);
      place.start = () => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      };
      signal?.addEventListener('abort', cancel, { once: true });
    });
    return true;
  }

  /** It ended, or waits no longer. */
  leave(place: RoomPlace): void {
    const at = this.waiting.indexOf(place);
    if (at !== -1) this.waiting.splice(at, 1);
    place.start = undefined;
    this.running.delete(place);
    this.startNext();
  }

  status(): RoomStatus {
    const { maxSandboxes, minFreeMemoryMb, sandboxMemoryMb } = this.limits;
    return {
      running: this.running.size,
      waiting: this.waiting.length,
      maxSandboxes: Number.isFinite(maxSandboxes) ? maxSandboxes : null,
      freeMemoryMb: this.free() ?? null,
      neededMemoryMb:
        minFreeMemoryMb === 0 ? 0 : minFreeMemoryMb + sandboxMemoryMb,
      lacks: this.waiting.length === 0 ? null : (this.lacks() ?? null),
    };
  }

  /** Free memory, less what those that just started may still take. */
  private free(): number | undefined {
    const free = this.readFreeMemory();
    if (free === undefined) return undefined;
    const since = Date.now() - SETTLE_MS;
    const settling = [...this.running.values()].filter(at => at > since);
    return Math.max(0, free - settling.length * this.limits.sandboxMemoryMb);
  }

  private lacks(): 'number' | 'memory' | undefined {
    const { maxSandboxes, minFreeMemoryMb, sandboxMemoryMb } = this.limits;
    if (this.running.size === 0) return undefined;
    if (this.running.size >= maxSandboxes) return 'number';
    if (minFreeMemoryMb === 0) return undefined;
    const free = this.free();
    return free !== undefined && free < minFreeMemoryMb + sandboxMemoryMb
      ? 'memory'
      : undefined;
  }

  private startNext(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.waiting.length > 0) {
      const lacks = this.lacks();
      if (lacks !== undefined) {
        // One that ends says so; memory that comes free doesn't
        if (lacks === 'memory') {
          this.timer = setTimeout(() => this.startNext(), MEMORY_CHECK_MS);
          this.timer.unref();
        }
        return;
      }
      const place = this.waiting.shift()!;
      this.running.set(place, Date.now());
      place.start?.();
    }
  }
}
