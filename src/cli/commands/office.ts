import { Command } from 'commander';
import chalk from 'chalk';
import * as path from 'path';
import { logFile } from '../../core/log-files';
import * as fs from 'fs';
import { ChildProcess, spawn } from 'child_process';
import { readEndpoint } from '../../core/endpoint';
import { ApiClient, OfficeStatus } from '../../api/client';
import { getLogsDir } from '../../core/paths';
import { packageRoot } from '../../config/defaults';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { doctor } from './doctor';
import { registerLogsCommand } from './logs';
import { registerWatchCommand } from './watch';

async function startDaemon(context: CommandContext): Promise<Outcome> {
  context.info('Starting AI.Office daemon...');

  const logsDir = getLogsDir(context.home);
  fs.mkdirSync(logsDir, { recursive: true });
  const logPath = logFile(logsDir);
  const log = fs.openSync(logPath, 'a');

  // The built daemon entry point, also when the CLI runs from src/ with tsx
  const daemonPath = path.join(packageRoot(), 'dist', 'server.js');

  const offset = fs.fstatSync(log).size;
  const subprocess = spawn('node', [daemonPath], {
    detached: true,
    stdio: ['ignore', log, log],
    env: context.environment.env,
  });

  const outcome = await waitForStart(subprocess, context.home);
  subprocess.unref();
  fs.closeSync(log);

  if (outcome === 'failed') {
    const written = fs.readFileSync(logPath).subarray(offset).toString();
    const last = written.trim().split('\n').slice(-10).join('\n');
    throw new Error(`The daemon did not start:\n${last}\nLogs: ${logPath}`);
  }
  const endpoint =
    outcome === 'started' ? readEndpoint(context.home) : undefined;
  return {
    data: {
      state: outcome,
      url: endpoint?.url,
      fingerprint: endpoint?.fingerprint,
      logs: logPath,
    },
    text: [
      chalk.green(
        outcome === 'started'
          ? 'Daemon started in background.'
          : 'Daemon is still starting in background.'
      ),
      ...(endpoint === undefined ? [] : [`Listening on ${endpoint.url}`]),
      ...(endpoint?.fingerprint === undefined
        ? []
        : [`Certificate fingerprint: ${endpoint.fingerprint}`]),
      `Logs available at: ${logPath}`,
    ],
  };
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
  client: Pick<ApiClient, 'postOfficeStop' | 'getHealth'>,
  options: StopOptions = {}
): Promise<void> {
  const { pid, shutdownSeconds } = await client.postOfficeStop();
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

async function stop(context: CommandContext): Promise<Outcome> {
  const { client } = context;
  context.info('Stopping the daemon...');
  await stopDaemon(client, {
    isAlive: client.isLocal ? processAlive : undefined,
  });
  return {
    data: { state: 'stopped' },
    text: chalk.green('Daemon stopped.'),
  };
}

/** What the scheduler runs and what waits for capacity. */
function schedulerLines({ scheduler }: OfficeStatus): string[] {
  return [
    `Turns running: ${scheduler.running.length}, waiting for capacity: ${scheduler.waiting.length}`,
    ...scheduler.faults.map(fault =>
      chalk.red(
        `Backend ${fault.backend} can't be used (${fault.failure.reason}). Fix it, then: ai-office backend resume ${fault.backend}`
      )
    ),
    ...(scheduler.queuedProjects.length === 0
      ? []
      : [
          chalk.yellow(
            `Queued for a team slot: ${scheduler.queuedProjects.join(', ')}`
          ),
        ]),
  ];
}

async function checkStatus(context: CommandContext): Promise<Outcome> {
  const { client } = context;
  // Unreachable is a failure here too, for scripts to tell
  await client.getHealth();
  // Health already answered; the details are optional
  const status = await client.getOfficeStatus().catch(() => undefined);
  const projectId = await context.findProject();
  const project =
    projectId === undefined
      ? undefined
      : await client.getProjectsById(projectId).catch(() => undefined);
  return {
    data: { running: true, status, project },
    text: [
      chalk.green('Daemon is running and responsive.'),
      ...(status === undefined ? [] : schedulerLines(status)),
      ...(project === undefined
        ? []
        : [
            '',
            chalk.blue(`Current Project: ${project.name ?? 'Unnamed'}`),
            `ID: ${project.id}`,
            `Status: ${chalk.cyan(project.status)}`,
          ]),
    ],
  };
}

/** The commands also available without `office` in front. */
const SHORTCUTS = [
  ['start', 'Start the daemon on this machine', startDaemon],
  ['stop', 'Stop the daemon', stop],
  ['status', 'Whether the daemon answers and what it runs', checkStatus],
] as const;

export function registerOfficeCommands(program: Command, run: Runner) {
  const office = program
    .command('office')
    .description('Run and check the office');

  for (const [name, description, handler] of SHORTCUTS) {
    office.command(name).description(description).action(run.action(handler));
  }
  registerWatchCommand(office, run);
  registerLogsCommand(office, run);
  office
    .command('doctor')
    .description('Check the system configuration and backends')
    .action(run.action(doctor));
}

export function registerShortcuts(program: Command, run: Runner) {
  for (const [name, description, handler] of SHORTCUTS) {
    program.command(name).description(description).action(run.action(handler));
  }
}
