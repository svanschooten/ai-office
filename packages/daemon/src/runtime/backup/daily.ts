/** Makes a backup each day, once there is a folder for them (ADR-037). */
import {
  ConflictError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Backups } from './backups';
import { day } from './rotation';

/** Also how soon one that failed is tried again. */
const LOOK_EVERY_MS = 60 * 60_000;
/** Not while the office is starting. */
const FIRST_LOOK_MS = 60_000;

export interface DailyBackupsDeps {
  backups: Pick<Backups, 'list' | 'make'>;
  /** Tell the user that one could not be made, and that it works again. */
  failed: (why: string) => Promise<void>;
  works: () => Promise<void>;
  now?: () => Date;
}

export class DailyBackups {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  /** The user was told, and it hasn't worked since. */
  private told = false;

  constructor(private readonly deps: DailyBackupsDeps) {}

  start(): void {
    this.next(FIRST_LOOK_MS);
  }

  /** Stop, once a backup that is being made is done. */
  async close(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.running;
  }

  /** Make today's backup, unless there is one. Never throws. */
  look(): Promise<void> {
    this.running ??= this.makeTodays().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private next(after: number): void {
    this.timer = setTimeout(() => {
      void this.look().then(() => {
        if (this.timer !== undefined) this.next(LOOK_EVERY_MS);
      });
    }, after);
    this.timer.unref();
  }

  private async makeTodays(): Promise<void> {
    try {
      const { folder, items } = await this.deps.backups.list();
      if (folder === undefined) return;
      const today = day(this.deps.now?.() ?? new Date());
      if (!items.some(b => b.own && day(new Date(b.madeAt)) === today)) {
        const { name, removed } = await this.deps.backups.make();
        Logger.info('Made a backup', { name, removed });
      }
      this.told = false;
      await this.deps.works();
    } catch (error) {
      // The user is making one right now
      if (error instanceof ConflictError) return;
      const why = errorMessage(error);
      Logger.warn('No backup was made', { error: why });
      if (this.told) return;
      this.told = true;
      await this.deps.failed(why);
    }
  }
}
