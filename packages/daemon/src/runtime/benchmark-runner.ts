/**
 * Runs of the benchmark for the clients: the daemon starts the same command
 * that a terminal has, as a process of its own, so that a run goes on when
 * the daemon restarts. It follows any run by its record, also one that was
 * started in a terminal.
 */
import { execFile, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import {
  type BenchmarkTest,
  getBenchmarksDir,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  ConflictError,
  NotFoundError,
  UnavailableError,
  UnprocessableError,
} from '@svanschooten/ai-office-core/errors';
import { isAtWork, listRuns, type RunRecord } from './benchmark-runs';

/** The newest, and the last of what each said. */
const SHOWN = 20;
const LINES = 30;

/** What a client can ask for; the command checks what it means. */
export interface RunRequest {
  /** One model for every position, from a backend of the office; else its own. */
  base?: { backend: string; model: string } | undefined;
  /** Another model for one position than in the run `against`. */
  swap?:
    | {
        position: string;
        model: string;
        against: string;
        /** Where the models are; with a base run of an own office, of the swap. */
        backend: string;
        /** Whether `against` had the configuration of an own office. */
        own: boolean;
      }
    | undefined;
  tests?: BenchmarkTest[] | undefined;
  rounds?: number | undefined;
  maxCost?: number | undefined;
  hardware?: string | undefined;
  contextTokens?: number | undefined;
  by?: string | undefined;
  note?: string | undefined;
  /** Go on with this one; only `maxCost` goes with it. */
  resume?: string | undefined;
}

const PreviewSchema = z.object({
  what: z.string(),
  done: z.string().optional(),
  uses: z.string(),
  time: z.string(),
  cost: z.string().optional(),
  maxCost: z.number().optional(),
  notes: z.array(z.string()),
});
export type RunPreview = z.infer<typeof PreviewSchema>;

export type RunState = 'running' | 'done' | 'stopped' | 'ended';
export type RunStatus = Omit<RunRecord, 'options' | 'pid'> & {
  /** `ended` by itself with projects left, and `problem` says why. */
  state: RunState;
  model?: string;
};

/** Each as `--name=value`, so that no value can be an option itself. */
export function argumentsOf(request: RunRequest): string[] {
  const { base, swap, resume } = request;
  const named: [string, string | number | undefined][] = [
    ['resume', resume],
    ['backend', base?.backend],
    ['model', base?.model],
    ['against', swap?.against],
    [
      'swap',
      swap &&
        `${swap.position}=${swap.own ? `${swap.backend}/` : ''}${swap.model}`,
    ],
    ['backend', swap?.own === false ? swap.backend : undefined],
    ['tests', request.tests?.join(',')],
    ['rounds', request.rounds],
    ['max-cost', request.maxCost],
    ['hardware', request.hardware],
    ['context-tokens', request.contextTokens],
    ['by', request.by],
    ['note', request.note],
  ];
  return [
    ...(base === undefined ? [] : ['--base']),
    ...named.flatMap(([name, value]) =>
      value === undefined || value === '' ? [] : [`--${name}=${value}`]
    ),
  ];
}

/** The CLI, which comes with the daemon in every package. */
function installedCli(): string | undefined {
  try {
    return require.resolve('@svanschooten/ai-office');
  } catch {
    return undefined;
  }
}

/** The reason a command gave with `--json`. */
function reasonIn(stderr: string): string {
  const last = stderr.trim().split('\n').at(-1) ?? '';
  try {
    return (JSON.parse(last) as { error: { message: string } }).error.message;
  } catch {
    return last === '' ? 'it gave no reason' : last.slice(0, 1000);
  }
}

export class BenchmarkRunner {
  /** Started here, and not yet with a record of its own. */
  private starting: { since: number; stop: () => void } | undefined;
  private failed: string | undefined;

  constructor(
    private readonly deps: {
      home: string;
      cli?: string | undefined;
      env?: NodeJS.ProcessEnv;
    }
  ) {}

  async list(): Promise<{
    runs: RunStatus[];
    starting: boolean;
    /** Why the last one that was started here never began. */
    failed?: string;
  }> {
    const { home } = this.deps;
    const runs = await Promise.all(
      listRuns(home)
        .slice(0, SHOWN)
        .map(async ({ options, pid: _, ...run }) => {
          const all = run.done >= run.projects;
          const state = all
            ? ('done' as const)
            : (await isAtWork(home, run.id))
              ? ('running' as const)
              : run.problem === undefined
                ? ('stopped' as const)
                : ('ended' as const);
          const { model } = options;
          const { now, ...rest } = run;
          return {
            ...rest,
            lines: rest.lines.slice(-LINES),
            state,
            // One that was killed still says what it was at
            ...(state === 'running' && now !== undefined ? { now } : {}),
            ...(typeof model === 'string' ? { model } : {}),
          };
        })
    );
    return {
      runs,
      starting: this.starting !== undefined,
      ...(this.failed === undefined ? {} : { failed: this.failed }),
    };
  }

  /** What a run would do, in sentences; runs nothing. */
  async preview(request: RunRequest): Promise<RunPreview> {
    const args = [...this.command(request), '--dry-run'];
    const out = await new Promise<string>((resolve, reject) => {
      execFile(
        process.execPath,
        args,
        { env: this.env(), cwd: this.deps.home, timeout: 30_000 },
        (error, stdout, stderr) =>
          error === null
            ? resolve(stdout)
            : reject(new UnprocessableError(reasonIn(stderr)))
      );
    });
    return PreviewSchema.parse(JSON.parse(out));
  }

  /** One at a time: two would slow each other down. */
  async start(request: RunRequest): Promise<void> {
    const args = this.command(request);
    const { runs } = await this.list();
    const busy = runs.find(({ state }) => state === 'running');
    if (this.starting !== undefined || busy !== undefined) {
      throw new ConflictError(
        `A benchmark is running already${busy === undefined ? '' : `: ${busy.id}`}`
      );
    }
    this.failed = undefined;
    const dir = getBenchmarksDir(this.deps.home);
    fs.mkdirSync(dir, { recursive: true });
    // A file, as a pipe would break when the daemon stops
    const errors = path.join(dir, 'last-start.txt');
    const file = fs.openSync(errors, 'w', 0o600);
    const child = spawn(process.execPath, args, {
      env: this.env(),
      cwd: this.deps.home,
      detached: true,
      stdio: ['ignore', 'ignore', file],
    });
    fs.closeSync(file);
    const { pid } = child;
    const known = new Set(
      runs.filter(({ id }) => id !== request.resume).map(({ id }) => id)
    );
    const begun = () =>
      listRuns(this.deps.home).some(
        run => !known.has(run.id) && run.pid === pid
      );
    const looking = setInterval(() => begun() && settle(), 500);
    looking.unref();
    const settle = () => {
      clearInterval(looking);
      this.starting = undefined;
    };
    let stopped = false;
    this.starting = {
      since: Date.now(),
      stop: () => {
        stopped = true;
        child.kill('SIGINT');
      },
    };
    child.once('error', error => {
      this.failed = error.message;
      settle();
    });
    child.once('exit', code => {
      // One with a record says there why it ended; 130 is a stop
      if (code !== 0 && code !== 130 && !stopped && !begun()) {
        this.failed = reasonIn(fs.readFileSync(errors, 'utf8'));
      }
      settle();
    });
    child.unref();
  }

  /** What it has done is kept; undefined for the one that is starting. */
  async stop(id: string | undefined): Promise<void> {
    const { home } = this.deps;
    if (id === undefined) {
      if (this.starting === undefined) {
        throw new ConflictError('No benchmark is starting');
      }
      this.starting.stop();
      return;
    }
    const record = listRuns(home).find(run => run.id === id);
    if (record === undefined) throw new NotFoundError('Benchmark run', id);
    // With the lock held, the process that wrote its number is still there
    if (record.pid === undefined || !(await isAtWork(home, id))) {
      throw new ConflictError(`${id} is not running`);
    }
    process.kill(record.pid, 'SIGINT');
  }

  private command(request: RunRequest): string[] {
    const cli = 'cli' in this.deps ? this.deps.cli : installedCli();
    if (cli === undefined || !fs.existsSync(cli)) {
      throw new UnavailableError(
        'The command ai-office, which runs the tests, is not installed with this daemon'
      );
    }
    return [
      cli,
      'benchmark',
      'run',
      ...argumentsOf(request),
      '--yes',
      '--json',
      '--quiet',
    ];
  }

  private env(): NodeJS.ProcessEnv {
    return {
      ...(this.deps.env ?? process.env),
      AI_OFFICE_HOME: this.deps.home,
    };
  }
}
