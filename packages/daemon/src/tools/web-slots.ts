/**
 * How many pages are loaded at once: some in all, and few from one site, so
 * that a team that reads the same site doesn't look like an attack on it. A
 * page waits only for its own site or when all slots are taken, and leaves
 * the queue when its worker is interrupted.
 */

interface Waiting {
  host: string;
  start: () => void;
}

export class WebSlots {
  private total = 0;
  private readonly perHost = new Map<string, number>();
  /** In the order they came; one that can't start lets later ones pass. */
  private queue: Waiting[] = [];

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
    await this.enter(host, signal);
    try {
      return await load();
    } finally {
      this.leave(host);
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
