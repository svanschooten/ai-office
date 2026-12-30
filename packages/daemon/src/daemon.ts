import * as fs from 'fs';
import { Logger } from '@svanschooten/ai-office-core/logger';
import {
  loadOfficeConfig,
  serverSettings,
  type OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import {
  ConflictError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import type { EventDataMap } from '@svanschooten/ai-office-core/events';
import { createOffice, CreateOfficeOptions, OfficeApp } from './composition';
import type { DaemonInterface } from './api/types';
import {
  previousConfig,
  saveLastSettings,
  type RefusedSettings,
} from './runtime/last-settings';
import {
  forgetProposal,
  proposalFor,
  restoreServer,
  serverBefore,
  TRIAL_MS,
} from './runtime/server-trial';
import { emitSafely } from './runtime/event-bus';
import { lockHome, type HomeLock } from './home-lock';

export interface DaemonOptions extends CreateOfficeOptions {
  /** Write the log where these settings say; called before each office is made. */
  openLog?: ((config: OfficeConfig) => void) | undefined;
  /** How long new server settings are on trial; two minutes by default. */
  trialMs?: number | undefined;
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

  /** The `server` settings on trial, and the timer once the office runs. */
  private trial:
    | {
        proposal: NonNullable<ReturnType<typeof proposalFor>>;
        until?: string;
        timer?: NodeJS.Timeout;
      }
    | undefined;
  /** Set while it restarts to undo a trial: why. */
  private undoing: 'asked' | 'expired' | undefined;
  /** Someone edited `server` in the file during the trial: that is used. */
  private edited = false;

  private create(
    config: OfficeConfig,
    refused: RefusedSettings | undefined
  ): OfficeApp {
    this.config = config;
    this.refused = refused;
    this.endTrial();
    const proposal = proposalFor(this.home, config.global?.server);
    this.trial = proposal === undefined ? undefined : { proposal };
    // Edited in the file since, so it isn't what a client proposed any more
    if (proposal === undefined && refused === undefined) {
      forgetProposal(this.home);
    }
    const { openLog, ...options } = this.options;
    openLog?.(config);
    return createOffice(config, {
      ...options,
      daemon: this,
      refused,
      serverUndone: this.undoing === 'expired' && !this.edited,
      serverOnTrial: this.trial !== undefined,
      // Until they are kept, the ones before are what to go back to
      running: global =>
        saveLastSettings(
          this.home,
          this.trial === undefined
            ? global
            : { ...global, server: serverBefore(this.trial.proposal) }
        ),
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
      this.beginTrial();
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

  private beginTrial(): void {
    if (this.trial === undefined) return;
    const ms = this.options.trialMs ?? TRIAL_MS;
    this.trial.until = new Date(Date.now() + ms).toISOString();
    this.trial.timer = setTimeout(() => this.undoTrial('expired'), ms);
    Logger.info('Daemon: New server settings are on trial', {
      until: this.trial.until,
    });
  }

  private endTrial(): void {
    clearTimeout(this.trial?.timer);
    this.trial = undefined;
  }

  serverTrial(): string | undefined {
    return this.trial?.until;
  }

  /** A client got through with the new server settings: they stay. */
  keepServer(): void {
    if (this.trial?.until === undefined || this.undoing !== undefined) {
      throw new ConflictError('No new server settings are on trial');
    }
    this.endTrial();
    forgetProposal(this.home);
    saveLastSettings(this.home, this.config.global);
    Logger.info('Daemon: Kept the new server settings');
    this.emitTrial({ state: 'kept' });
  }

  undoServer(): void {
    if (this.trial?.until === undefined || this.undoing !== undefined) {
      throw new ConflictError('No new server settings are on trial');
    }
    this.undoTrial('asked');
  }

  /** Put the previous server settings back in the file and restart with them. */
  private undoTrial(reason: 'asked' | 'expired'): void {
    // A restart that is past waiting starts a trial of its own
    if (
      this.trial === undefined ||
      this.stopping ||
      this.restarting?.phase === 'stopping'
    ) {
      return;
    }
    const { proposal, timer } = this.trial;
    clearTimeout(timer);
    this.undoing = reason;
    this.edited = false;
    Logger.warn('Daemon: Going back to the previous server settings', {
      reason,
    });
    try {
      this.edited = !restoreServer(this.config.paths.configFile, proposal);
      forgetProposal(this.home);
    } catch (error) {
      // It doesn't load: the restart then takes the last settings instead.
      // The proposal stays, so once the file loads it is a trial again
      Logger.warn('Daemon: Could not put the server settings back', {
        error: errorMessage(error),
      });
    }
    this.emitTrial({ state: 'undone', reason });
    if (this.restarting !== undefined) {
      this.restarting.cancelled = false;
      this.restarting.when = 'now';
      this.restarting.hurry();
    } else this.beginRestart('now');
  }

  private emitTrial(data: EventDataMap['server.trial']): void {
    emitSafely(this.app.events, {
      type: 'server.trial',
      actor:
        data.state === 'undone' && data.reason === 'expired' ? 'system' : 'api',
      data,
    });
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

    // Heard from here on: ending halfway a start would look like a crash to
    // the next one. Who asks twice doesn't want to wait for it
    let starting = true;
    let asked = false;
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      process.on(signal, () => {
        Logger.info(`Daemon: Received ${signal}`);
        if (!starting) void this.stop();
        else if (asked) process.exit(1);
        asked = true;
      });
    }

    try {
      await this.startApp();
      await this.app.events.emit({
        type: 'office.started',
        actor: 'system',
        data: { ...this.refusal(), trial_until: this.trial?.until },
      });
      Logger.info('Daemon: office started');
      this.checkBackends();
    } catch (error) {
      const message = errorMessage(error);
      Logger.error('Daemon: Failed to start the office', { error: message });
      // In full, for `ai-office start` to show: the log shortens long values,
      // and may only go to files
      process.stderr.write(`${message}\n`);
      this.cleanup();
      process.exit(1);
    }

    starting = false;
    if (asked) await this.stop();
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
    this.beginRestart(when);
  }

  private beginRestart(when: 'quiet' | 'now'): void {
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
        // Clients may be shut out: undoing a trial can't be called off
        if (this.undoing !== undefined && this.trial !== undefined) {
          const { proposal } = this.trial;
          const previous = previousConfig(this.home, error);
          state.phase = 'stopping';
          await this.replace(
            old,
            // Another file is wrong too: go on with what runs, but for `server`
            previous?.config ?? this.withServer(serverBefore(proposal)),
            previous?.refused
          );
          return;
        }
        await this.callOff(old, {
          reason: 'invalid_settings',
          error: errorMessage(error),
        });
        return;
      }
      state.phase = 'stopping';
    } catch (error) {
      // Nothing stopped yet: the office goes on as it was
      Logger.error('Daemon: Could not restart; going on as before', {
        error: errorMessage(error),
      });
      old.accept();
      this.restarting = undefined;
      this.undoing = undefined;
      return;
    }
    await this.replace(old, config);
  }

  /** What runs now, with other `server` settings; reads no file. */
  private withServer(server: OfficeConfig['global']['server']): OfficeConfig {
    const global = { ...this.config.global, server };
    return {
      ...this.config,
      global,
      server: serverSettings(global, this.home),
    };
  }

  /** Stop `old` and start an office with `config` in its place. */
  private async replace(
    old: OfficeApp,
    config: OfficeConfig,
    refused?: RefusedSettings
  ): Promise<void> {
    clearTimeout(this.trial?.timer);
    try {
      await old.stop();
      this.app = this.createOrGoBack(config, refused);
      await this.startApp();
      await this.app.events.emit({
        type: 'office.restarted',
        actor: 'system',
        data: { ...this.refusal(), trial_until: this.trial?.until },
      });
      Logger.info('Daemon: Restarted');
      this.checkBackends();
    } catch (error) {
      // Half stopped or half started, nothing serves: exit so a service
      // manager, or the user, starts it again
      Logger.error('Daemon: Failed to restart', {
        error: errorMessage(error),
      });
      this.cleanup();
      process.exit(1);
    } finally {
      this.restarting = undefined;
      this.undoing = undefined;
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
        error: errorMessage(error),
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
    clearTimeout(this.trial?.timer);
    // Callers (signal handlers, POST /office/stop) fire and forget this, so it
    // must never reject: always remove the PID file and exit.
    let exitCode = 0;
    try {
      await this.app.stop();
      Logger.info('Daemon: Stopped');
    } catch (error) {
      exitCode = 1;
      Logger.error('Daemon: Failed to stop cleanly', {
        error: errorMessage(error),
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
      message = errorMessage(error);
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
