/**
 * How many pages are loaded at once: some in all, and few from one site, so
 * that a team that reads the same site doesn't look like an attack on it. A
 * page waits only for its own site or when all slots are taken, and leaves
 * the queue when its worker is interrupted. A site that asks the office to
 * slow down gets no page from anyone until the time it asked for is over.
 */
import { setTimeout as sleep } from 'node:timers/promises';

interface Waiting {
  host: string;
  start: () => void;
}

export class WebSlots {
  private total = 0;
  private readonly perHost = new Map<string, number>();
  /** In the order they came; one that can't start lets later ones pass. */
  private queue: Waiting[] = [];
  /** Until when each site that answered 429 gets nothing, in ms since 1970. */
  private readonly resting = new Map<string, number>();

  constructor(
    private readonly limits: { total: number; perHost: number } = {
      total: 8,
      perHost: 2,
    }
  ) {}

  /** Run `load` once `host` has a slot, and give the slot back after it. */
  async use<T>(
    host: string,
    signal: AbortSignal | undefined,
    load: () => Promise<T>
  ): Promise<T> {
    for (;;) {
      await this.rested(host, signal);
      await this.enter(host, signal);
      // It may have been told to slow down while this one waited for a slot
      if (this.restLeft(host) === 0) break;
      this.leave(host);
    }
    try {
      return await load();
    } finally {
      this.leave(host);
    }
  }

  /**
   * `host` gets no page for `ms` from now, from any worker: it answered that
   * it gets too many. A longer rest it is in already stays.
   */
  rest(host: string, ms: number): void {
    const until = Date.now() + ms;
    if (until > (this.resting.get(host) ?? 0)) this.resting.set(host, until);
  }

  /** How long `host` still rests, in ms. */
  private restLeft(host: string): number {
    const until = this.resting.get(host);
    if (until === undefined) return 0;
    const left = until - Date.now();
    if (left > 0) return left;
    this.resting.delete(host);
    return 0;
  }

  private async rested(
    host: string,
    signal: AbortSignal | undefined
  ): Promise<void> {
    for (let left = this.restLeft(host); left > 0; left = this.restLeft(host)) {
      await sleep(left, undefined, { signal });
    }
  }

  private async enter(
    host: string,
    signal: AbortSignal | undefined
  ): Promise<void> {
    signal?.throwIfAborted();
    if (this.hasRoom(host)) {
      this.take(host);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const waiting: Waiting = {
        host,
        start: () => {
          signal?.removeEventListener('abort', giveUp);
          resolve();
        },
      };
      const giveUp = () => {
        this.queue = this.queue.filter(w => w !== waiting);
        reject(signal?.reason as Error);
      };
      signal?.addEventListener('abort', giveUp, { once: true });
      this.queue.push(waiting);
    });
  }

  private leave(host: string): void {
    this.total--;
    const left = (this.perHost.get(host) ?? 1) - 1;
    if (left === 0) this.perHost.delete(host);
    else this.perHost.set(host, left);
    // One slot came free, so at most one can start
    const next = this.queue.find(w => this.hasRoom(w.host));
    if (next === undefined) return;
    this.queue = this.queue.filter(w => w !== next);
    // Taken here, before anyone who asks in the meantime
    this.take(next.host);
    next.start();
  }

  private hasRoom(host: string): boolean {
    return (
      this.total < this.limits.total &&
      (this.perHost.get(host) ?? 0) < this.limits.perHost
    );
  }

  private take(host: string): void {
    this.total++;
    this.perHost.set(host, (this.perHost.get(host) ?? 0) + 1);
  }
}
