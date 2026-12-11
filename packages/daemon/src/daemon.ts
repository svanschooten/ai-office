import * as fs from 'fs';
import { Logger } from '@ai-office/core/logger';
import { loadOfficeConfig, type OfficeConfig } from '@ai-office/core/config';
import { ConflictError } from '@ai-office/core/errors';
import { createOffice, CreateOfficeOptions, OfficeApp } from './composition';
import type { DaemonInterface } from './api/types';

/**
 * The daemon process: owns the PID file and signal handling, and runs the
 * office built by the composition root.
 */
export class Daemon implements DaemonInterface {
  private app: OfficeApp;
  private pidFile: string;
  private dataDir: string;
  private readonly home: string;
  /** Set while a restart runs; resolving `hurry` makes it go now. */
  private restarting: { hurry: () => void; when: 'quiet' | 'now' } | undefined;

  constructor(
    config: OfficeConfig,
    private readonly options: CreateOfficeOptions = {}
  ) {
    this.pidFile = config.paths.pidFile;
    this.dataDir = config.paths.dataDir;
    this.home = config.paths.home;
    this.app = createOffice(config, { ...options, daemon: this });
  }

  /** The office running now; another one after a restart. */
  get office(): OfficeApp {
    return this.app;
  }

  /**
   * Start the daemon
   */
  public async start() {
    this.checkPID();
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.pidFile, process.pid.toString());

    try {
      await this.app.start();
      Logger.info('Daemon: office started');
      // In the background: a slow backend doesn't hold up the start
      void this.app.checkBackends().catch((error: unknown) => {
        Logger.warn('Daemon: Could not check the backends', {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      Logger.error('Daemon: Failed to start the office', { error: message });
      // In full, for `ai-office start` to show: the log shortens long values,
      // and may only go to files
      process.stderr.write(`${message}\n`);
      this.cleanup();
      process.exit(1);
    }

    process.on('SIGTERM', () => {
      Logger.info('Daemon: Received SIGTERM');
      void this.stop();
    });
    process.on('SIGINT', () => {
      Logger.info('Daemon: Received SIGINT');
      void this.stop();
    });
  }

  /**
   * Restart the office in this process with the settings as saved. The
   * settings are loaded first, so invalid ones are refused while the
   * office still runs. A second call with `now` makes a quiet restart go
   * now. Keeps the process, its PID file and its signal handlers, so it
   * works the same under `office start`, a service or a container.
   */
  restart(when: 'quiet' | 'now'): void {
    if (this.restarting !== undefined) {
      if (when === 'now') this.restarting.hurry();
      return;
    }
    if (this.stopping) throw new ConflictError('The office is stopping');
    const config = loadOfficeConfig({ home: this.home });
    let hurry!: () => void;
    const hurried = new Promise<void>(resolve => (hurry = resolve));
    if (when === 'now') hurry();
    this.restarting = { hurry, when };
    void this.runRestart(config, when, hurried);
  }

  private async runRestart(
    config: OfficeConfig,
    when: 'quiet' | 'now',
    hurried: Promise<void>
  ): Promise<void> {
    const old = this.app;
    try {
      // The answer to the request that asked goes out first
      await new Promise(resolve => setTimeout(resolve, 100));
      Logger.info('Daemon: Restarting', { when });
      await old.events.emit({
        type: 'office.restarting',
        actor: 'system',
        data: { when },
      });
      await old.quiesce(hurried);
      await old.stop();
      this.app = createOffice(config, { ...this.options, daemon: this });
      await this.app.start();
      await this.app.events.emit({
        type: 'office.restarted',
        actor: 'system',
        data: {},
      });
      Logger.info('Daemon: Restarted');
    } catch (error) {
      // Half stopped or half started, nothing serves: exit so a service
      // manager, or the user, starts it again
      Logger.error('Daemon: Failed to restart', {
        error: error instanceof Error ? error.message : String(error),
      });
      this.cleanup();
      process.exit(1);
    } finally {
      this.restarting = undefined;
    }
  }

  private stopping = false;

  /**
   * Stop the daemon
   */
  public async stop(): Promise<void> {
    Logger.info('Daemon: Stopping...');
    this.stopping = true;
    // Callers (signal handlers, POST /office/stop) fire and forget this, so it
    // must never reject: always remove the PID file and exit.
    let exitCode = 0;
    try {
      await this.app.stop();
      Logger.info('Daemon: Stopped');
    } catch (error) {
      exitCode = 1;
      Logger.error('Daemon: Failed to stop cleanly', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    this.cleanup();
    process.exit(exitCode);
  }

  private checkPID() {
    if (!fs.existsSync(this.pidFile)) return;
    const content = fs.readFileSync(this.pidFile, 'utf8').trim();
    if (!content) return;

    const pid = parseInt(content);
    if (isNaN(pid)) return;

    let running: boolean;
    try {
      // Check if process is still running
      process.kill(pid, 0);
      running = true;
    } catch {
      running = false;
    }

    if (running) {
      const message = `Daemon: Another instance is already running (PID: ${pid}).`;
      Logger.error(message);
      // The log may only go to files
      process.stderr.write(`${message}\n`);
      process.exit(1);
    } else {
      Logger.warn(`Daemon: Found stale PID file for PID ${pid}. Overwriting.`);
    }
  }

  private cleanup() {
    if (fs.existsSync(this.pidFile)) {
      fs.unlinkSync(this.pidFile);
    }
  }
}
