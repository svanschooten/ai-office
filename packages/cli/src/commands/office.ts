import { Command, InvalidArgumentError } from 'commander';
import chalk from 'chalk';
import * as path from 'path';
import {
  ContextStore,
  LOCAL_CONTEXT,
} from '@svanschooten/ai-office-core/contexts';
import { unknownFieldsWarning } from '@svanschooten/ai-office-core/config/unknown-fields';
import { readLog } from '@svanschooten/ai-office-core/log-files';
import * as fs from 'fs';
import { ChildProcess, execFile, spawn } from 'child_process';
import { promisify } from 'util';
import {
  readEndpoint,
  readLogLocation,
} from '@svanschooten/ai-office-core/endpoint';
import {
  ApiClient,
  ApiRequestError,
  clientOptionsFromEnv,
  OfficeStatus,
  UnreachableError,
} from '../api/client';
import { getLogsDir } from '@svanschooten/ai-office-core/paths';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { doctor } from './doctor';
import { registerLogsCommand } from './logs';
import { installedServices, registerServiceCommand } from './service';
import { registerShortcutCommand } from './shortcut';
import { registerWatchCommand } from './watch';
import { daemonEntry } from '../daemon-entry';
import { UsageError } from '../errors';
import { stay } from '../stay';
import { startWeb, stopWeb, webState } from '../web-server';

interface StartOptions {
  foreground?: boolean;
  web?: boolean;
  stay?: boolean;
  timeout: number;
}

/** The last lines a daemon that failed left behind; its message is among them. */
function lastWords(file: string, from: number): string {
  const written = fs.readFileSync(file).subarray(from).toString().trim();
  return written.split('\n').slice(-100).join('\n');
}

/** Run the daemon as this command's own process, until it ends. */
function runInForeground(context: CommandContext): Promise<number> {
  const daemon = spawn(process.execPath, [daemonEntry()], {
    stdio: 'inherit',
    env: context.environment.env,
  });
  const forward = (signal: NodeJS.Signals) => daemon.kill(signal);
  process.on('SIGINT', forward).on('SIGTERM', forward);
  return new Promise((resolve, reject) => {
    daemon.once('error', reject);
    daemon.once('exit', code => {
      process.off('SIGINT', forward).off('SIGTERM', forward);
      resolve(code ?? 1);
    });
  });
}

/** Whether the daemon of this home folder runs and answers. */
export async function daemonRuns(context: CommandContext): Promise<boolean> {
  const endpoint = readEndpoint(context.home);
  if (endpoint === undefined || !processAlive(endpoint.pid)) return false;
  const local = new ApiClient(
    clientOptionsFromEnv(context.environment.env, LOCAL_CONTEXT)
  );
  return local.getHealth({ timeoutMs: 2000 }).then(
    () => true,
    () => false
  );
}

async function start(
  context: CommandContext,
  options: StartOptions
): Promise<Outcome | void> {
  const asked = context.options.context;
  if (asked !== undefined && asked !== LOCAL_CONTEXT) {
    throw new UsageError('`start` starts the daemon of this machine');
  }
  if (options.web !== true) {
    if (options.stay === true) throw new UsageError('--stay goes with --web');
    return startDaemon(context, options);
  }
  if (options.foreground === true) {
    throw new UsageError(
      'The web UI runs in the background: leave out --foreground, or run ai-office-web in a terminal of its own'
    );
  }
  const { data, text } = await startOffice(context, options.timeout);
  if (options.stay !== true) return { data, text };
  for (const line of text) context.info(line);
  await stayWith(context);
}

/** Stay until this machine's office stops. */
export async function stayWith(context: CommandContext): Promise<void> {
  context.info('Staying until the office stops, which keeps WSL running.');
  await stay(context.home, () => daemonRuns(context), context.interrupted);
}

const SERVICE_WAIT_MS = 15_000;
/** As long as the service gives its turns to wind down, and a bit. */
const SERVICE_STOP_MS = 130_000;

/**
 * Have an installed service start, or wait for it: it may be starting with the
 * machine right now, and an office started by hand would be in its way. What
 * then doesn't run is started by hand after all.
 */
async function startServices(context: CommandContext): Promise<void> {
  const { env } = context.environment;
  const found = installedServices(context.home, env);
  if (found === undefined) return;
  if (found.own) {
    try {
      await promisify(execFile)(
        'systemctl',
        ['--user', 'start', ...found.names],
        { env, timeout: SERVICE_WAIT_MS }
      );
    } catch {
      // The user's systemd may not run, as at times in WSL
      return;
    }
  }
  const up = async () =>
    (await daemonRuns(context)) &&
    (found.names.length === 1 ||
      (await webState(context.home))?.running === true);
  const deadline = Date.now() + SERVICE_WAIT_MS;
  while (!(await up()) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 200));
  }
}

/**
 * Stop the services of the user: systemd starts a daemon that fails again and
 * again, also while its files are being replaced.
 */
export async function stopServices(context: CommandContext): Promise<void> {
  const { env } = context.environment;
  const found = installedServices(context.home, env);
  if (found?.own !== true) return;
  await promisify(execFile)('systemctl', ['--user', 'stop', ...found.names], {
    env,
    timeout: SERVICE_STOP_MS,
  }).catch(() => undefined); // The user's systemd may not run
}

/** The daemon of this machine, by its service when there is one. */
export async function startThisDaemon(
  context: CommandContext,
  timeout = START_WAIT_SECONDS
): Promise<Outcome | void> {
  if (!(await daemonRuns(context))) await startServices(context);
  return (await daemonRuns(context))
    ? { data: { state: 'running' }, text: 'The daemon runs already.' }
    : startDaemon(context, { timeout });
}

/** The daemon and the web UI of this machine, started where they don't run. */
export async function startOffice(
  context: CommandContext,
  timeout = START_WAIT_SECONDS
): Promise<{ data: object; text: string[] }> {
  const daemon = await startThisDaemon(context, timeout);
  const { url, already } = await startWeb(
    context.home,
    context.environment.env,
    timeout * 1000
  );
  return {
    data: { ...(daemon?.data as object), web: { url } },
    text: [
      ...[daemon?.text ?? []].flat(),
      already ? `The web UI runs already, on ${url}` : `Web UI on ${url}`,
    ],
  };
}

async function startDaemon(
  context: CommandContext,
  options: StartOptions
): Promise<Outcome | void> {
  if (options.foreground === true) {
    const code = await runInForeground(context);
    return { data: { state: 'exited', code }, exitCode: code === 0 ? 0 : 1 };
  }
  context.info('Starting AI.Office daemon...');

  const logsDir = getLogsDir(context.home);
  fs.mkdirSync(logsDir, { recursive: true });
  // What the process prints before, and besides, its own log files
  const startupLog = path.join(logsDir, 'startup.log');
  const log = fs.openSync(startupLog, 'a', 0o600);
  const offset = fs.fstatSync(log).size;
  const subprocess = spawn(process.execPath, [daemonEntry()], {
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...context.environment.env, AI_OFFICE_DETACHED: '1' },
  });

  // This machine's daemon, whatever daemon the current context names
  const local = new ApiClient(
    clientOptionsFromEnv(context.environment.env, LOCAL_CONTEXT)
  );
  const outcome = await waitForStart(subprocess, context.home, {
    waitMs: options.timeout * 1000,
    healthy: () =>
      local.getHealth({ timeoutMs: 2000 }).then(
        () => true,
        () => false
      ),
  });
  subprocess.unref();
  fs.closeSync(log);

  if (outcome !== 'started') {
    const why =
      outcome === 'failed'
        ? 'The daemon did not start'
        : `The daemon did not answer within ${options.timeout}s (it still runs)`;
    const found = readLog(readLogLocation(context.home) ?? logsDir, {
      lines: 10,
    }).lines;
    const said = lastWords(startupLog, offset) || found.join('\n');
    const text = `${why}:\n${said}\nLogs: ${readLogLocation(context.home) ?? logsDir}`;
    throw outcome === 'failed' ? new Error(text) : new UnreachableError(text);
  }
  const endpoint = readEndpoint(context.home);
  const current = new ContextStore(context.home).read().current;
  const logs = readLogLocation(context.home) ?? logsDir;
  const unknown = unknownFieldsWarning(context.home);
  // A new office: say what to do before anything else fails for it
  const unchosen = await local.getCeo().then(
    ceo => ceo.backend === '',
    () => false
  );
  return {
    data: {
      state: outcome,
      url: endpoint?.url,
      warning: endpoint?.warning,
      serverTrial: endpoint?.trial,
      fingerprint: endpoint?.fingerprint,
      context: current ?? LOCAL_CONTEXT,
      unknownFields: unknown,
      logs,
    },
    text: [
      chalk.green('Daemon started in background.'),
      ...(endpoint === undefined ? [] : [`Listening on ${endpoint.url}`]),
      ...(endpoint?.warning === undefined
        ? []
        : [
            chalk.yellow(
              `It can't start with the saved settings, so it runs with the previous ones: ${endpoint.warning}`
            ),
          ]),
      ...(unknown === undefined ? [] : [chalk.yellow(unknown)]),
      ...(endpoint?.trial === true
        ? [
            chalk.yellow(
              'The new server settings are on trial for two minutes; then the previous ones come back. If you can reach the office, keep them: ai-office office keep'
            ),
          ]
        : []),
      ...(endpoint?.fingerprint === undefined
        ? []
        : [`Certificate fingerprint: ${endpoint.fingerprint}`]),
      current === undefined
        ? `Context: ${LOCAL_CONTEXT}`
        : chalk.yellow(
            `Context: ${current}, another daemon. Reach this one with --context ${LOCAL_CONTEXT}.`
          ),
      `Logs: ${logs} (ai-office office logs)`,
      ...(unchosen
        ? [
            chalk.yellow(
              'No model is connected yet, so nobody can work: ai-office backend connect <provider> (anthropic, openai, lmstudio, ollama or openai-compatible)'
            ),
          ]
        : []),
    ],
  };
}

/** How long `start` waits for the daemon to answer. */
const START_WAIT_SECONDS = 60;

export interface WaitOptions {
  waitMs?: number | undefined;
  pollMs?: number | undefined;
  /** Whether the daemon answers `/health`. */
  healthy: () => Promise<boolean>;
}

/**
 * Until the daemon records that it listens and answers, its process ends, or
 * the time is up.
 */
export function waitForStart(
  daemon: Pick<ChildProcess, 'pid' | 'once'>,
  home: string,
  { waitMs = START_WAIT_SECONDS * 1000, pollMs = 100, healthy }: WaitOptions
): Promise<'started' | 'failed' | 'timeout'> {
  return new Promise(resolve => {
    const deadline = Date.now() + waitMs;
    let done = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (outcome: 'started' | 'failed' | 'timeout') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(outcome);
    };
    const poll = async () => {
      if (readEndpoint(home)?.pid === daemon.pid && (await healthy())) {
        finish('started');
      } else if (Date.now() >= deadline) finish('timeout');
      else if (!done) timer = setTimeout(() => void poll(), pollMs);
    };
    daemon.once('exit', () => finish('failed'));
    daemon.once('error', () => finish('failed'));
    void poll();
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
function processAlive(pid: number): boolean {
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
  // First, as it goes on without a daemon that can't be reached. Only this
  // machine's: another machine's web UI is not the CLI's to end
  const web = client.isLocal && (await stopWeb(context.home));
  if (web) context.info(chalk.green('Web UI stopped.'));
  context.info('Stopping the daemon...');
  await stopDaemon(client, {
    isAlive: client.isLocal ? processAlive : undefined,
  });
  return {
    data: { state: 'stopped', ...(web ? { web: 'stopped' } : {}) },
    text: chalk.green('Daemon stopped.'),
  };
}

/** How a restart the CLI waited for ended, if it did. */
export type RestartOutcome =
  | { state: 'restarted'; trialUntil?: string | undefined }
  /** Restarted, but it could not start with the saved settings. */
  | { state: 'went_back'; settings: string[]; error: string }
  | { state: 'cancelled'; reason: string; error?: string | undefined }
  | { state: 'waiting' };

/**
 * Ask the daemon to restart and wait for its `office.restarted` event, or
 * `office.restart_cancelled`. The daemon doesn't answer for a moment in
 * between; that is expected.
 */
async function restartDaemon(
  client: Pick<ApiClient, 'postOfficeRestart' | 'getEvents'>,
  options: { now: boolean; waitMs: number; pollMs?: number }
): Promise<RestartOutcome> {
  const before = (await client.getEvents({ last: 1 })).items.at(-1)?.seq ?? 0;
  await client.postOfficeRestart({ when: options.now ? 'now' : 'quiet' });
  const deadline = Date.now() + options.waitMs;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, options.pollMs ?? 250));
    try {
      const { items } = await client.getEvents({
        types: 'office.restarted,office.restart_cancelled',
        since: before,
      });
      const ended = items.at(0);
      if (ended?.type === 'office.restarted') {
        const data = (ended.data ?? {}) as {
          refused?: string[];
          error?: string;
          trial_until?: string;
        };
        return data.error === undefined
          ? { state: 'restarted', trialUntil: data.trial_until }
          : {
              state: 'went_back',
              settings: data.refused ?? [],
              error: data.error,
            };
      }
      if (ended !== undefined) {
        const data = (ended.data ?? {}) as { reason?: string; error?: string };
        return {
          state: 'cancelled',
          reason: data.reason ?? 'asked',
          error: data.error,
        };
      }
    } catch {
      // Closed while it restarts
    }
  }
  return { state: 'waiting' };
}

async function restart(
  context: CommandContext,
  options: { now?: boolean; cancel?: boolean; wait: boolean; timeout: number }
): Promise<Outcome> {
  if (options.cancel === true) {
    if (options.now === true) {
      throw new UsageError('Give --now or --cancel, not both');
    }
    await context.client.deleteOfficeRestart();
    return {
      data: { state: 'cancelled' },
      text: chalk.green(
        'Restart called off; the office gives out turns again.'
      ),
    };
  }
  const now = options.now === true;
  context.info(
    now
      ? 'Restarting the office now...'
      : 'Restarting the office once no turn runs...'
  );
  if (!options.wait) {
    await context.client.postOfficeRestart({ when: now ? 'now' : 'quiet' });
    return {
      data: { state: 'restarting' },
      text: chalk.green('The office restarts.'),
    };
  }
  const outcome = await restartDaemon(context.client, {
    now,
    waitMs: options.timeout * 1000,
  });
  if (outcome.state === 'waiting') {
    throw new Error(
      `The office has not restarted within ${options.timeout}s; it still will. Run it with --now to stop waiting for turns, or with --cancel to call it off.`
    );
  }
  if (outcome.state === 'went_back') {
    throw new Error(
      `The office runs again, but with its previous settings: it can't start with what is saved for ${outcome.settings.join(', ')} (${outcome.error}). Correct that or change it back, then restart.`
    );
  }
  if (outcome.state === 'cancelled') {
    throw new Error(
      outcome.reason === 'invalid_settings'
        ? `The restart was called off: the settings saved meanwhile don't load (${outcome.error ?? 'unknown error'}). The office goes on as it was.`
        : 'The restart was called off; the office goes on as it was.'
    );
  }
  const { trialUntil } = outcome;
  return {
    data: {
      state: 'restarted',
      ...(trialUntil === undefined ? {} : { trialUntil }),
    },
    text: [
      chalk.green('Office restarted.'),
      ...(trialUntil === undefined
        ? []
        : [
            chalk.yellow(
              `The new server settings are on trial until ${new Date(trialUntil).toLocaleTimeString()}; then the previous ones come back. If you can reach the office, keep them: ai-office office keep`
            ),
          ]),
    ],
  };
}

async function keep(
  context: CommandContext,
  options: { undo?: boolean }
): Promise<Outcome> {
  if (options.undo === true) {
    await context.client.postSettingsServerUndo();
    return {
      data: { state: 'undone' },
      text: chalk.green(
        'The office restarts with its previous server settings.'
      ),
    };
  }
  await context.client.postSettingsServerKeep();
  return {
    data: { state: 'kept' },
    text: chalk.green('The new server settings stay.'),
  };
}

/** What the scheduler runs and what waits for capacity. */
function schedulerLines({ scheduler }: OfficeStatus): string[] {
  // A daemon before 0.3.0 doesn't tell which turns stand still
  const standing = scheduler.standing?.length ?? 0;
  return [
    `Turns running: ${scheduler.running.length - standing}, waiting for capacity: ${scheduler.waiting.length}${
      standing === 0
        ? ''
        : `, waiting part way for a sandbox or a slot: ${standing}`
    }`,
    ...scheduler.faults.map(fault =>
      chalk.red(
        `Backend ${fault.backend} can't be used (${fault.failure.reason}). Fix it, then: ai-office backend resume ${fault.backend}`
      )
    ),
    // A daemon before 0.8.0 doesn't tell
    ...(
      (scheduler.unreachable as typeof scheduler.unreachable | undefined) ?? []
    ).map(({ backend, since, error }) =>
      chalk.yellow(
        `Waiting for backend ${backend}, which can't be reached since ${new Date(since).toLocaleString()} (${error}). Its agents go on by themselves once it answers.`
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

/** The sandboxes on this PC, and what waits for room; that is no fault. */
function sandboxLines({ sandboxes }: OfficeStatus): string[] {
  // A daemon before 0.8.0 doesn't tell
  if ((sandboxes as typeof sandboxes | undefined) === undefined) return [];
  const { running, waiting, maxSandboxes, lacks } = sandboxes;
  const of = maxSandboxes === null ? '' : ` of ${maxSandboxes}`;
  const memory =
    lacks === 'memory'
      ? ` (${sandboxes.freeMemoryMb} MB of memory is free, ${sandboxes.neededMemoryMb} MB is needed)`
      : '';
  return [
    `Sandboxes running: ${running}${of}${
      waiting === 0 ? '' : `, waiting for room on this PC: ${waiting}${memory}`
    }`,
  ];
}

async function checkStatus(context: CommandContext): Promise<Outcome> {
  const { client } = context;
  // Unreachable is a failure here too, for scripts to tell
  await client.getHealth();
  // Health already answered; the details are optional
  const status = await client.getOfficeStatus().catch(() => undefined);
  // Optional like the rest: a token that is refused still gets the answer
  const projectId = await context.findProject().catch((error: unknown) => {
    if (!(error instanceof ApiRequestError)) throw error;
    context.notice(`Not showing this folder's project: ${error.message}`);
    return undefined;
  });
  const project =
    projectId === undefined
      ? undefined
      : await client.getProjectsById(projectId).catch(() => undefined);
  const web = client.isLocal ? await webState(context.home) : undefined;
  return {
    data: { running: true, status, project, web },
    text: [
      chalk.green('Daemon is running and responsive.'),
      ...(web === undefined
        ? []
        : web.running
          ? [`Web UI on ${web.url}`]
          : [
              chalk.yellow(
                `The web UI on ${web.url} does not answer. Start it: ai-office start --web`
              ),
            ]),
      ...(status === undefined
        ? []
        : [...schedulerLines(status), ...sandboxLines(status)]),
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

function seconds(value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw new InvalidArgumentError('must be a positive number of seconds');
  }
  return n;
}

function registerStart(parent: Command, run: Runner) {
  parent
    .command('start')
    .description('Start the daemon on this machine')
    .option('--web', 'Start the web UI beside it, also when it runs already')
    .option(
      '--foreground',
      'Run it in this terminal, as containers and systemd want it'
    )
    .option(
      '--stay',
      'With --web: stay until the office stops, which keeps WSL running'
    )
    .option(
      '--timeout <seconds>',
      'How long to wait for it to answer',
      seconds,
      START_WAIT_SECONDS
    )
    .action(run.action(start));
}

/** The commands also available without `office` in front. */
const SHORTCUTS = [
  ['stop', 'Stop the daemon, and the web UI beside it', stop],
  ['status', 'Whether the daemon answers and what it runs', checkStatus],
] as const;

export function registerOfficeCommands(program: Command, run: Runner) {
  const office = program
    .command('office')
    .description('Run and check the office');

  registerStart(office, run);
  for (const [name, description, handler] of SHORTCUTS) {
    office.command(name).description(description).action(run.action(handler));
  }
  office
    .command('restart')
    .description(
      'Restart the office with the settings as saved, once no turn runs'
    )
    .option('--now', 'Wind down running turns as stopping does, then restart')
    .option('--cancel', 'Call off a restart that still waits for turns')
    .option('--no-wait', 'Return without waiting for it to be back')
    .option(
      '--timeout <seconds>',
      'How long to wait for it to be back',
      seconds,
      600
    )
    .action(run.action(restart));
  office
    .command('keep')
    .description(
      'Keep new server settings (address, port, TLS) that are on trial after a restart'
    )
    .option('--undo', 'Go back to the previous ones now')
    .action(run.action(keep));
  registerWatchCommand(office, run);
  registerLogsCommand(office, run);
  registerServiceCommand(office, run);
  registerShortcutCommand(office, run);
  office
    .command('quad9')
    .description(
      'Show or choose who looks up names for code that may reach the internet only'
    )
    .argument(
      '[to]',
      "on: Quad9, a public service; off: this computer's own name server"
    )
    .action(run.action(quad9));
  office
    .command('doctor')
    .description('Check the system configuration and backends')
    .action(run.action(doctor));
}

const NAMES_LOOKED_UP = {
  on: "On: Quad9, a public service, looks up names for code that may reach the internet only, and sees them. Names of devices in your house don't work there.",
  off: "Off: the name server the office's computer uses itself looks up names for code that may reach the internet only, so your router or provider sees them. That code can look up the names of devices in your house, but not reach them.",
};

/** Who looks up names in a sandbox with the internet only, and a switch. */
async function quad9(
  context: CommandContext,
  to: string | undefined
): Promise<Outcome> {
  if (to !== undefined && to !== 'on' && to !== 'off') {
    throw new UsageError(`Unknown: ${to}. Choose on or off`);
  }
  const save = (confirm?: string) =>
    context.client.patchSettings(
      { execution: { quad9: to === 'on' } },
      { confirm }
    );
  if (to !== undefined) {
    try {
      await save();
    } catch (error) {
      if (
        !(error instanceof ApiRequestError) ||
        error.code !== 'confirmation_required'
      ) {
        throw error;
      }
      for (const { message } of error.details) context.info(message);
      if (!(await context.confirm('turn Quad9 off'))) {
        return { data: { cancelled: true }, text: 'Nothing was changed.' };
      }
      await save(error.details.map(({ path: setting }) => setting).join(','));
    }
  }
  const { settings, restart } = await context.client.getSettings();
  const on = settings.execution.quad9;
  const waits = restart.keys.includes('execution');
  return {
    data: { quad9: on, restart: waits },
    text: [
      on ? NAMES_LOOKED_UP.on : NAMES_LOOKED_UP.off,
      ...(waits
        ? [
            'Settings of the sandbox wait for a restart: ai-office office restart',
          ]
        : []),
    ],
  };
}

export function registerShortcuts(program: Command, run: Runner) {
  registerStart(program, run);
  for (const [name, description, handler] of SHORTCUTS) {
    program.command(name).description(description).action(run.action(handler));
  }
}
