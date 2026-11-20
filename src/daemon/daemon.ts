import * as fs from 'fs';
import { Logger } from '../shared/logger';
import type { OfficeConfig } from '../config';
import { createOffice, CreateOfficeOptions, OfficeApp } from '../composition';
import type { DaemonInterface } from './types';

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
    } catch (error) {
      Logger.error('Daemon: Failed to start the office', {
        error: error instanceof Error ? error.message : String(error),
      });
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
      Logger.error(
        `Daemon: Another instance is already running (PID: ${pid}).`
      );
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
