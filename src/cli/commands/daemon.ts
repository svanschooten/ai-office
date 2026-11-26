import { Command } from 'commander';
import chalk from 'chalk';
import * as path from 'path';
import * as fs from 'fs';
import { ChildProcess, spawn } from 'child_process';
import { readEndpoint } from '../../core/endpoint';
import { DaemonClient } from '../../api/client';
import { getProjectIdFromCwd } from '../utils';
import { getAIOfficeHome, getLogsDir } from '../../core/paths';
import { packageRoot } from '../../config/defaults';

async function startDaemon() {
  console.log(chalk.blue('Starting AI.Office daemon...'));

  const logsDir = getLogsDir();
  if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
  }
  const logPath = path.join(logsDir, 'log.txt');
  const out = fs.openSync(logPath, 'a');
  const err = fs.openSync(logPath, 'a');

  // The built daemon entry point, also when the CLI runs from src/ with tsx
  const daemonPath = path.join(packageRoot(), 'dist', 'server.js');

  const offset = fs.fstatSync(out).size;
  const subprocess = spawn('node', [daemonPath], {
    detached: true,
    stdio: ['ignore', out, err],
  });

  const outcome = await waitForStart(subprocess, getAIOfficeHome());
  subprocess.unref();

  if (outcome === 'failed') {
    console.error(chalk.red('The daemon did not start:'));
    const written = fs.readFileSync(logPath).subarray(offset).toString();
    console.error(written.trim().split('\n').slice(-10).join('\n'));
    console.error(`Logs available at: ${logPath}`);
    process.exit(1);
  }
  console.log(
    chalk.green(
      outcome === 'started'
        ? 'Daemon started in background.'
        : 'Daemon is still starting in background.'
    )
  );
  const endpoint = readEndpoint(getAIOfficeHome());
  if (outcome === 'started' && endpoint !== undefined) {
    console.log(`Listening on ${endpoint.url}`);
    if (endpoint.fingerprint !== undefined) {
      console.log(`Certificate fingerprint: ${endpoint.fingerprint}`);
    }
  }
  console.log(`Logs available at: ${logPath}`);
}

/** How long `start` waits to hear that the daemon listens. */
const START_WAIT_MS = 60_000;

/** Until the daemon records that it listens, or its process ends. */
export function waitForStart(
  daemon: Pick<ChildProcess, 'pid' | 'once'>,
  home: string,
  waitMs = START_WAIT_MS,
  pollMs = 100
): Promise<'started' | 'failed' | 'starting'> {
  return new Promise(resolve => {
    const deadline = Date.now() + waitMs;
    const finish = (outcome: 'started' | 'failed' | 'starting') => {
      clearInterval(poll);
      resolve(outcome);
    };
    const poll = setInterval(() => {
      if (readEndpoint(home)?.pid === daemon.pid) finish('started');
      else if (Date.now() >= deadline) finish('starting');
    }, pollMs);
    daemon.once('exit', () => finish('failed'));
    daemon.once('error', () => finish('failed'));
  });
}

/** How long `stop` waits besides the daemon's own time for running turns. */
const STOP_MARGIN_MS = 30_000;

export interface StopOptions {
  /** Overrides the wait the daemon's shutdown timeout gives. */
  waitMs?: number | undefined;
  pollMs?: number | undefined;
  /** Whether a process on this machine still runs; unset for a remote daemon. */
  isAlive?: ((pid: number) => boolean) | undefined;
}

/** Whether a process on this machine runs. */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it runs, as another user
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Ask the daemon to stop and wait until it has: running turns are wound down
 * first, then its stores are closed and the process exits. A remote daemon
 * is waited for until it no longer answers.
 */
export async function stopDaemon(
  client: Pick<DaemonClient, 'stopDaemon' | 'getHealth'>,
  options: StopOptions = {}
): Promise<void> {
  const { pid, shutdownSeconds } = await client.stopDaemon();
  // Draining the turns, then unloading the workers, each up to the timeout
  const waitMs =
    options.waitMs ?? (shutdownSeconds ?? 30) * 2 * 1000 + STOP_MARGIN_MS;
  const pollMs = options.pollMs ?? 200;
  const stopped = async (): Promise<boolean> => {
    if (pid !== undefined && options.isAlive !== undefined) {
      return !options.isAlive(pid);
    }
    try {
      await client.getHealth();
      return false;
    } catch {
      return true;
    }
  };
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (await stopped()) return;
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
  throw new Error(`The daemon did not stop within ${waitMs / 1000}s`);
}

async function stop(client: DaemonClient) {
  try {
    console.log(chalk.blue('Stopping the daemon...'));
    await stopDaemon(client, {
      isAlive: client.isLocal ? processAlive : undefined,
    });
    console.log(chalk.green('Daemon stopped.'));
  } catch (error) {
    console.error(
      chalk.red(
        `Error: ${error instanceof Error ? error.message : String(error)}`
      )
    );
    process.exit(1);
  }
}

/** What the scheduler runs and what waits for capacity. */
async function printScheduler(client: DaemonClient) {
  try {
    const { scheduler } = await client.getStatus();
    if (scheduler === undefined) return;
    console.log(
      `Turns running: ${scheduler.running.length}, waiting for capacity: ${scheduler.waiting.length}`
    );
    for (const fault of scheduler.faults ?? []) {
      console.log(
        chalk.red(
          `Backend ${fault.backend} can't be used (${fault.failure.reason}). Fix it, then: ai-office backend resume ${fault.backend}`
        )
      );
    }
    if (scheduler.queuedProjects.length > 0) {
      console.log(
        chalk.yellow(
          `Queued for a team slot: ${scheduler.queuedProjects.join(', ')}`
        )
      );
    }
  } catch {
    // Health already answered; the details are optional
  }
}

async function checkStatus(client: DaemonClient, showProject: boolean = false) {
  let daemonRunning = false;
  try {
    await client.getHealth();
    console.log(chalk.green('Daemon is running and responsive.'));
    daemonRunning = true;
  } catch {
    console.log(chalk.red('Daemon is not running or not responsive.'));
  }

  if (daemonRunning) await printScheduler(client);

  if (showProject && daemonRunning) {
    const projectId = await getProjectIdFromCwd();
    if (projectId) {
      try {
        const projectData = await client.getProject(projectId);
        if (projectData?.id) {
          console.log(
            chalk.blue(`\nCurrent Project: ${projectData.name || 'Unnamed'}`)
          );
          console.log(`ID: ${projectData.id}`);
          console.log(`Status: ${chalk.cyan(projectData.status)}`);
        }
      } catch {
        // Silently ignore project errors if just checking global status
      }
    }
  }
}

export function registerDaemonCommands(program: Command, client: DaemonClient) {
  const daemon = program
    .command('daemon')
    .description('Manage AI.Office daemon');

  daemon
    .command('start')
    .description('Start the AI.Office daemon')
    .action(startDaemon);

  daemon
    .command('status')
    .description('Check daemon status')
    .action(() => checkStatus(client));

  daemon
    .command('stop')
    .description('Stop the AI.Office daemon')
    .action(() => stop(client));

  // Top-level aliases for convenience
  program
    .command('start')
    .description('Start the AI.Office daemon')
    .action(startDaemon);

  program
    .command('status')
    .description('Check AI.Office status')
    .action(() => checkStatus(client, true));

  program
    .command('stop')
    .description('Stop the AI.Office daemon')
    .action(() => stop(client));
}
