/**
 * Backends that can't be reached: a server that is off, or no network. Nobody
 * has to fix anything here, so their agents wait and go on by themselves once
 * the server answers again. A backend that refuses is a fault instead
 * (`BackendFaults`).
 *
 * What waits is kept, so a restart neither forgets since when nor tells the
 * user twice.
 */
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { ModelFailure } from './model-errors';

/** A backend that is waited for. */
export interface BackendWait {
  backend: string;
  since: string;
  /** What the last call said. */
  error: string;
}

interface Kept {
  waiting: BackendWait[];
  /** When the user was last told, per backend. */
  told: Record<string, string>;
}

export interface BackendWaitsDeps {
  /** Whether a server answers, whatever it says; costs nothing. */
  answers: (backend: string, signal: AbortSignal) => Promise<boolean>;
  load: () => Promise<string | undefined>;
  save: (kept: string) => Promise<void>;
  onWait: (wait: BackendWait) => void;
  onBack: (backend: string) => void;
  /** It lasts: time to say so. */
  tell: (wait: BackendWait) => Promise<void>;
  /** How long until each next look; the last one stays. */
  looksMs?: readonly number[] | undefined;
  /** How long it is waited for before the user is told. */
  tellAfterMs?: number | undefined;
}

const LOOKS_MS = [5_000, 10_000, 20_000, 40_000, 60_000];
/** A restart of a server is over by then. */
const TELL_AFTER_MS = 60_000;
/** For a server that comes and goes. */
const TELL_AGAIN_MS = 60 * 60_000;

export class BackendWaits {
  private readonly waiting = new Map<string, BackendWait>();
  private told: Record<string, string> = {};
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /**
   * Looks since the last call that worked: a server that answers a look and
   * then no call is not looked at more often again.
   */
  private readonly looks = new Map<string, number>();
  private readonly looking = new Set<string>();
  private readonly backAgain: Array<() => void> = [];
  private readonly stop = new AbortController();
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly deps: BackendWaitsDeps) {}

  /** Go on waiting for what was waited for before a restart. */
  async restore(): Promise<void> {
    try {
      const kept = JSON.parse((await this.deps.load()) ?? '{}') as Kept;
      this.told = kept.told ?? {};
      for (const wait of kept.waiting ?? []) {
        this.waiting.set(wait.backend, wait);
        this.lookIn(wait.backend, 0);
      }
    } catch (error) {
      Logger.warn('Could not read which backends are waited for', {
        error: errorMessage(error),
      });
    }
  }

  /**
   * A call failed for good. Whether that is because its server can't be
   * reached: then it is waited for from now on.
   */
  async isAway(
    backend: string,
    failure: ModelFailure,
    signal?: AbortSignal
  ): Promise<boolean> {
    if (this.waiting.has(backend)) return true;
    // One that took the call may just be slow, or have trouble with this one
    if (
      failure.unreached !== true &&
      (await this.deps.answers(
        backend,
        signal === undefined
          ? this.stop.signal
          : AbortSignal.any([this.stop.signal, signal])
      ))
    ) {
      return false;
    }
    if (signal?.aborted === true) return false;
    // The office stops: this waits for the next start
    if (this.waiting.has(backend) || this.stop.signal.aborted) return true;
    const wait: BackendWait = {
      backend,
      since: new Date().toISOString(),
      error: failure.message.slice(0, 300),
    };
    this.waiting.set(backend, wait);
    this.keep();
    Logger.warn(`Backend ${backend} can't be reached, waiting for it`, {
      error: wait.error,
    });
    this.deps.onWait(wait);
    this.lookLater(backend);
    return true;
  }

  /** A call to it worked. */
  worked(backend: string): void {
    this.looks.delete(backend);
    if (this.waiting.has(backend)) this.back(backend);
  }

  has(backend: string): boolean {
    return this.waiting.has(backend);
  }

  list(): BackendWait[] {
    return Array.from(this.waiting.values());
  }

  /** Call `then` whenever a backend answers again. */
  onBack(then: () => void): void {
    this.backAgain.push(then);
  }

  /** Something changed, such as its address: don't wait for the next look. */
  lookNow(backend: string): void {
    if (this.waiting.has(backend)) this.lookIn(backend, 0);
  }

  async close(): Promise<void> {
    this.stop.abort();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    await this.saving;
  }

  private lookLater(backend: string): void {
    const every = this.deps.looksMs ?? LOOKS_MS;
    const n = this.looks.get(backend) ?? 0;
    this.looks.set(backend, n + 1);
    this.lookIn(backend, every[Math.min(n, every.length - 1)]!);
  }

  private lookIn(backend: string, ms: number): void {
    if (this.stop.signal.aborted) return;
    clearTimeout(this.timers.get(backend));
    const timer = setTimeout(() => void this.look(backend), ms);
    timer.unref();
    this.timers.set(backend, timer);
  }

  private async look(backend: string): Promise<void> {
    if (this.looking.has(backend)) return;
    this.looking.add(backend);
    let answers = false;
    try {
      answers = await this.deps.answers(backend, this.stop.signal);
    } catch (error) {
      Logger.debug(`Could not look at backend ${backend}`, {
        error: errorMessage(error),
      });
    } finally {
      this.looking.delete(backend);
    }
    const wait = this.waiting.get(backend);
    if (wait === undefined || this.stop.signal.aborted) return;
    if (answers) return this.back(backend);
    this.lookLater(backend);
    await this.tellOnce(wait);
  }

  private back(backend: string): void {
    this.waiting.delete(backend);
    clearTimeout(this.timers.get(backend));
    this.timers.delete(backend);
    this.keep();
    Logger.info(`Backend ${backend} answers again`);
    this.deps.onBack(backend);
    for (const then of this.backAgain) then();
  }

  private async tellOnce(wait: BackendWait): Promise<void> {
    const now = Date.now();
    const after = this.deps.tellAfterMs ?? TELL_AFTER_MS;
    if (now - Date.parse(wait.since) < after) return;
    const told = this.told[wait.backend];
    if (
      told !== undefined &&
      (told >= wait.since || now - Date.parse(told) < TELL_AGAIN_MS)
    ) {
      return;
    }
    try {
      await this.deps.tell(wait);
    } catch (error) {
      Logger.warn('Could not tell the user that a backend is away', {
        error: errorMessage(error),
      });
      return; // Again at the next look
    }
    this.told[wait.backend] = new Date(now).toISOString();
    this.keep();
  }

  private keep(): void {
    const kept: Kept = { waiting: this.list(), told: this.told };
    this.saving = this.saving
      .then(() => this.deps.save(JSON.stringify(kept)))
      .catch((error: unknown) => {
        Logger.warn('Could not keep which backends are waited for', {
          error: errorMessage(error),
        });
      });
  }
}
