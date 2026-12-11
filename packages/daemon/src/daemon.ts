import * as fs from 'fs';
import { Logger } from '@ai-office/core/logger';
import type { OfficeConfig } from '@ai-office/core/config';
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

  constructor(config: OfficeConfig, options: CreateOfficeOptions = {}) {
    this.pidFile = config.paths.pidFile;
    this.dataDir = config.paths.dataDir;
    this.app = createOffice(config, { ...options, daemon: this });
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
   * Stop the daemon
   */
  public async stop(): Promise<void> {
    Logger.info('Daemon: Stopping...');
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
