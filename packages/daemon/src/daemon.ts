import * as fs from 'fs';
import { Logger } from '@ai-office/core/logger';
import { loadOfficeConfig, type OfficeConfig } from '@ai-office/core/config';
import { ConflictError } from '@ai-office/core/errors';
import { createOffice, CreateOfficeOptions, OfficeApp } from './composition';
import type { DaemonInterface } from './api/types';
import {
  previousConfig,
  saveLastSettings,
  type RefusedSettings,
} from './runtime/last-settings';
import { lockHome, type HomeLock } from './home-lock';

export interface DaemonOptions extends CreateOfficeOptions {
  /** Write the log where these settings say; called before each office is made. */
  openLog?: ((config: OfficeConfig) => void) | undefined;
}

/**
 * The daemon process: owns the home folder's lock, the PID file and signal handling, and runs the
 * office built by the composition root.
 */
export class Daemon implements DaemonInterface {
  private app: OfficeApp;
  private pidFile: string;
  private readonly lockFile: string;
  private lock: HomeLock | undefined;
  private readonly home: string;
  /**
   * Set while a restart runs. `hurry` stops waiting for turns: to go now,
   * or, with `cancelled`, to call it off. Past `waiting`, it can't be.
   */
  private restarting:
    | {
        hurry: () => void;
        when: 'quiet' | 'now';
        phase: 'waiting' | 'stopping';
        cancelled: boolean;
      }
    | undefined;

  /** What `app` was made with, and the saved settings it can't start with. */
  private config: OfficeConfig;
  private refused: RefusedSettings | undefined;

  constructor(
    config: OfficeConfig,
    private readonly options: DaemonOptions = {}
  ) {
    this.pidFile = config.paths.pidFile;
    this.lockFile = config.paths.lockFile;
    this.home = config.paths.home;
    this.config = config;
    this.app = this.createOrGoBack(config, options.refused);
  }

  private create(
    config: OfficeConfig,
    refused: RefusedSettings | undefined
  ): OfficeApp {
    this.config = config;
    this.refused = refused;
    const { openLog, ...options } = this.options;
    openLog?.(config);
    return createOffice(config, {
      ...options,
      daemon: this,
      refused,
      running: global => saveLastSettings(this.home, global),
    });
  }

  /**
   * An office with the settings it last ran with, when `error` came of ones
   * saved since. Undefined when nothing changed that could explain it.
   */
  private goBack(error: unknown): OfficeApp | undefined {
    const previous = previousConfig(this.home, error, this.config);
    if (previous === undefined) return undefined;
    Logger.error(
      'Daemon: Can not start with the saved settings; going back to the previous ones',
      { settings: previous.refused.keys, error: previous.refused.error }
    );
    return this.create(previous.config, previous.refused);
  }

  /** Start the office; with its previous settings if it can't otherwise. */
  private async startApp(): Promise<void> {
    try {
      await this.app.start();
    } catch (error) {
      // What did start would be in the way of the next one
      await this.app.stop().catch((cause: unknown) => {
        Logger.warn('Daemon: Failed to stop cleanly', { error: cause });
      });
      const previous = this.goBack(error);
      if (previous === undefined) throw error;
      this.app = previous;
      await previous.start();
    }
  }

  private createOrGoBack(
    config: OfficeConfig,
    refused?: RefusedSettings
  ): OfficeApp {
    try {
      return this.create(config, refused);
    } catch (error) {
      const previous = this.goBack(error);
      if (previous === undefined) throw error;
      return previous;
    }
  }

  /** For the event of a start: what it could not use, if anything. */
  private refusal(): { refused?: string[]; error?: string } {
    return this.refused === undefined
      ? {}
      : { refused: this.refused.keys, error: this.refused.error };
  }

  /** The office running now; another one after a restart. */
  get office(): OfficeApp {
    return this.app;
  }

  /**
   * Start the daemon
   */
  public async start() {
    this.lock = await this.takeLock();
    fs.writeFileSync(this.pidFile, process.pid.toString());

    try {
      await this.startApp();
      await this.app.events.emit({
        type: 'office.started',
        actor: 'system',
        data: this.refusal(),
      });
      Logger.info('Daemon: office started');
      this.checkBackends();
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
    // Refused up front while the office runs; read again once it is quiet,
    // so what is saved meanwhile is what starts
    loadOfficeConfig({ home: this.home });
    let hurry!: () => void;
    const hurried = new Promise<void>(resolve => (hurry = resolve));
    if (when === 'now') hurry();
    const state = { hurry, when, phase: 'waiting' as const, cancelled: false };
    this.restarting = state;
    void this.runRestart(state, hurried);
  }

  /** Call off a restart that still waits for turns. */
  cancelRestart(): void {
    const state = this.restarting;
    if (state === undefined) {
      throw new ConflictError('No restart is waiting');
    }
    if (state.phase !== 'waiting' || state.when === 'now') {
      throw new ConflictError('The office is already restarting');
    }
    state.cancelled = true;
    state.hurry();
  }

  private async runRestart(
    state: NonNullable<Daemon['restarting']>,
    hurried: Promise<void>
  ): Promise<void> {
    const old = this.app;
    let config: OfficeConfig;
    try {
      // The answer to the request that asked goes out first
      await new Promise(resolve => setTimeout(resolve, 100));
      Logger.info('Daemon: Restarting', { when: state.when });
      await old.events.emit({
        type: 'office.restarting',
        actor: 'system',
        data: { when: state.when },
      });
      await old.quiesce(hurried);
      if (state.cancelled) {
        await this.callOff(old, { reason: 'asked' });
        return;
      }
      try {
        config = loadOfficeConfig({ home: this.home });
      } catch (error) {
        await this.callOff(old, {
          reason: 'invalid_settings',
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      state.phase = 'stopping';
    } catch (error) {
      // Nothing stopped yet: the office goes on as it was
      Logger.error('Daemon: Could not restart; going on as before', {
        error: error instanceof Error ? error.message : String(error),
      });
      old.accept();
      this.restarting = undefined;
      return;
    }
    try {
      await old.stop();
      this.app = this.createOrGoBack(config);
      await this.startApp();
      await this.app.events.emit({
        type: 'office.restarted',
        actor: 'system',
        data: this.refusal(),
      });
      Logger.info('Daemon: Restarted');
      this.checkBackends();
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

  /** Give out turns again, and say why the restart is off. */
  private async callOff(
    old: OfficeApp,
    data: { reason: 'asked' | 'invalid_settings'; error?: string }
  ): Promise<void> {
    old.accept();
    this.restarting = undefined;
    if (data.reason === 'asked') {
      Logger.info('Daemon: Restart called off');
    } else {
      Logger.warn(
        'Daemon: Restart called off; the saved settings do not load',
        {
          error: data.error,
        }
      );
    }
    await old.events.emit({
      type: 'office.restart_cancelled',
      actor: 'system',
      data,
    });
  }

  /**
   * Test the backends in the background, so a slow one doesn't hold up the
   * start: the "Connect a provider" notice follows what answers now.
   */
  private checkBackends(): void {
    void this.app.checkBackends().catch((error: unknown) => {
      Logger.warn('Daemon: Could not check the backends', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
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

  /** The lock on the home folder; ends the process when it can't be had. */
  private async takeLock(): Promise<HomeLock> {
    let message: string;
    try {
      const lock = await lockHome(this.lockFile);
      if (lock !== undefined) return lock;
      // Only to tell the user which one: the file itself proves nothing
      const pid = this.recordedPid();
      message = `Another instance is already running${pid === undefined ? '' : ` (PID: ${pid})`}.`;
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    Logger.error(`Daemon: ${message}`);
    // The log may only go to files
    process.stderr.write(`Daemon: ${message}\n`);
    process.exit(1);
  }

  private recordedPid(): string | undefined {
    try {
      return /^\d+$/.exec(fs.readFileSync(this.pidFile, 'utf8').trim())?.[0];
    } catch {
      return undefined;
    }
  }

  private cleanup() {
    if (fs.existsSync(this.pidFile)) {
      fs.unlinkSync(this.pidFile);
    }
    this.lock?.release();
    this.lock = undefined;
  }
}
