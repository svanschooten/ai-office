/**
 * An office of its own for a while: a real daemon process in a temporary
 * home, driven with the CLI and the API. The benchmark and the evals do their
 * projects in one, and the end-to-end tests build on it.
 */
import { execFile } from 'child_process';
import { randomInt } from 'crypto';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import * as yaml from 'yaml';
import { packageRoot } from '@svanschooten/ai-office-core/config/defaults';
import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import { ApiClient } from '../api/client';
import type { Price } from './options';

/** The built command, also when this runs from src/. */
export const CLI = path.resolve(__dirname, '../../dist/index.js');
const CORE = packageRoot();
const run = promisify(execFile);

export interface RealModel {
  model: string;
  /** Another model for some positions, by position id (e.g. `ceo`). */
  models?: Record<string, string>;
  /** The backend, as an entry of `backends.yaml`. */
  backend: {
    type: string;
    url?: string | undefined;
    api_key_env?: string | undefined;
    limits?: Record<string, number | undefined> | undefined;
    pricing?: Record<string, Price> | undefined;
  };
}

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

export interface OfficeOptions {
  /** A real model for every agent. */
  model?: RealModel;
  /**
   * Instead of a model: fills the office's home folder, `backends.yaml`
   * included, and its environment.
   */
  prepare?: ((home: string, env: NodeJS.ProcessEnv) => void) | undefined;
  /** How long to wait for something to happen. */
  timeoutMs?: number;
  /** Merged over the test's `config.yaml`. */
  config?: Record<string, unknown>;
  /** More variables for the office, where it needs some of this machine. */
  env?: NodeJS.ProcessEnv;
}

export class TemporaryOffice {
  protected readonly dir: string;
  readonly home: string;
  /** Where projects live. */
  readonly work: string;
  protected readonly env: NodeJS.ProcessEnv;

  protected constructor(
    port: number,
    protected readonly timeoutMs = 20_000,
    prefix = 'ai-office-benchmark-'
  ) {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    this.home = path.join(this.dir, 'home');
    this.work = path.join(this.dir, 'work');
    // Nothing of the user's own office or keys reaches this one
    this.env = {
      PATH: process.env.PATH,
      HOME: this.dir,
      AI_OFFICE_HOME: this.home,
      AI_OFFICE_PORT: String(port),
    };
  }

  static async create(options: OfficeOptions): Promise<TemporaryOffice> {
    return this.launch(
      new TemporaryOffice(await freePort(), options.timeoutMs),
      options
    );
  }

  protected static async launch<T extends TemporaryOffice>(
    office: T,
    options: OfficeOptions
  ): Promise<T> {
    Object.assign(office.env, options.env);
    try {
      if (!fs.existsSync(CLI)) throw new Error('Run `npm run build` first');
      office.configure(options);
      await office.start();
    } catch (error) {
      await office.destroy();
      throw error;
    }
    return office;
  }

  protected configure({ prepare, model, config: own }: OfficeOptions): void {
    const config = path.join(this.home, 'config');
    fs.mkdirSync(config, { recursive: true });
    fs.mkdirSync(this.work);
    prepare?.(this.home, this.env);
    if (model !== undefined) {
      this.useModel(model);
      // The id the shipped positions and the CEO use
      write(path.join(config, 'backends.yaml'), {
        backends: { lmstudio: model.backend },
      });
    }
    fs.copyFileSync(
      path.join(CORE, 'config/names.txt'),
      path.join(config, 'names.txt')
    );
    write(path.join(config, 'config.yaml'), {
      default_backend: 'lmstudio',
      embedding_model: 'hash',
      workspace_roots: [this.work],
      execution: { runner: 'disabled' },
      server: { rate_limit_per_minute: 0 },
      model_calls: { backoff_base_ms: 20, backoff_max_ms: 100 },
      turns: { backoff_base_ms: 20, backoff_max_ms: 100 },
      shutdown: { timeout_seconds: 5 },
      stall: { minutes: 0 },
      logging: { level: 'info', format: 'json' },
      ...own,
    });
  }

  /**
   * Give every position the model, or its own, and the daemon the variable
   * its key is in.
   */
  private useModel({ model, models, backend }: RealModel): void {
    const key = backend.api_key_env;
    if (key !== undefined) this.env[key] = process.env[key];
    const positions = path.join(this.home, 'positions');
    fs.mkdirSync(positions, { recursive: true });
    for (const file of fs.readdirSync(path.join(CORE, 'positions'))) {
      const source = fs.readFileSync(
        path.join(CORE, 'positions', file),
        'utf8'
      );
      const doc = yaml.parseDocument(source);
      const own = models?.[path.parse(file).name] ?? model;
      if (file === 'ceo.yaml') {
        doc.set('backend', 'lmstudio');
        doc.set('model', own);
      } else {
        doc.set('default_backend', 'lmstudio');
        doc.set('default_model', own);
      }
      fs.writeFileSync(path.join(positions, file), doc.toString());
    }
  }

  /** Run a command; throws if it fails. Returns its `--json` result. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- whoever calls knows the command's result
  async cli<T = any>(...args: string[]): Promise<T> {
    const result = await this.runCli(args);
    if (result.code !== 0) {
      throw new Error(
        `ai-office ${args.join(' ')} exited with ${result.code}:\n${result.err}${result.out}`
      );
    }
    return JSON.parse(result.out) as T;
  }

  async runCli(
    args: string[],
    cwd = this.work,
    /** Over the office's own, e.g. another machine's home. */
    env: NodeJS.ProcessEnv = {},
    /** What is piped to the command. */
    input?: string
  ): Promise<CliResult> {
    try {
      const running = run(process.execPath, [CLI, ...args, '--json', '--yes'], {
        cwd,
        env: { ...this.env, ...env },
        timeout: 30_000,
      });
      if (input !== undefined) running.child.stdin?.end(input);
      const { stdout, stderr } = await running;
      return { code: 0, out: stdout, err: stderr };
    } catch (error) {
      const failed = error as { code?: number; stdout: string; stderr: string };
      return {
        code: failed.code ?? 1,
        out: failed.stdout,
        err: failed.stderr,
      };
    }
  }

  api(): ApiClient {
    return new ApiClient({ home: this.home });
  }

  start() {
    return this.cli('office', 'start', '--timeout', '30');
  }

  stop() {
    return this.cli('office', 'stop');
  }

  /**
   * Stop the daemon, however it is doing, and remove everything; with
   * `keep`, leave its home and projects to look into.
   */
  async destroy(keep = false): Promise<void> {
    const pid = this.pid();
    if (pid !== undefined && alive(pid)) {
      await this.runCli(['office', 'stop']);
      if (alive(pid)) process.kill(pid, 'SIGKILL');
    }
    if (!keep) fs.rmSync(this.dir, { recursive: true, force: true });
  }

  protected async until<T>(
    check: () => T | Promise<T>,
    what: string,
    detail: () => string = () => '',
    /** Why waiting longer is pointless, once it is. */
    hopeless: () => string | undefined = () => undefined
  ): Promise<NonNullable<T>> {
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      const value = await check();
      if (value !== undefined && value !== null && value !== false) {
        return value;
      }
      const reason = hopeless();
      if (reason !== undefined) {
        throw new Error(`Gave up waiting for ${what}: ${reason}. ${detail()}`);
      }
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for ${what}. ${detail()}`);
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }

  protected pid(): number | undefined {
    const file = path.join(this.home, 'daemon.pid');
    return fs.existsSync(file)
      ? Number(fs.readFileSync(file, 'utf8'))
      : undefined;
  }

  /** The whole event log. */
  async events(): Promise<OfficeEvent[]> {
    const api = this.api();
    const all: OfficeEvent[] = [];
    let cursor: string | undefined;
    do {
      const page = await api.getEventsLog({ cursor, limit: 200 });
      all.push(...(page.items as OfficeEvent[]));
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    return all;
  }

  /** Wait for an event of `type` whose data and scope include `like`. */
  async event(
    type: string,
    like: Record<string, unknown> = {},
    /** How many such events there must be. */
    count = 1,
    /** A project whose end makes waiting pointless. */
    forProject?: string
  ): Promise<OfficeEvent> {
    let seen: OfficeEvent[] = [];
    return this.until(
      async () => {
        seen = await this.events();
        return matching(seen, type, like)[count - 1];
      },
      `${count} ${type} ${JSON.stringify(like)}`,
      () =>
        `The log ends with:\n${seen
          .slice(-40)
          .map(e => `${e.seq} ${e.type} ${JSON.stringify(e.data)}`)
          .join('\n')}`,
      () => (forProject === undefined ? undefined : ended(seen, forProject))
    );
  }

  /** The folder `createProject` makes for a project of this name. */
  projectRoot(name: string): string {
    return path.join(this.work, name.toLowerCase());
  }

  /** Submit a project; resolves once its team is proposed. */
  async createProject(
    name = 'Blog',
    description = 'Write a short blog post about offices',
    /** Files in the project folder before the office sees the project. */
    seed: Record<string, string | Uint8Array> = {}
  ): Promise<{ id: string; root: string }> {
    const root = this.projectRoot(name);
    fs.mkdirSync(root);
    for (const [file, text] of Object.entries(seed)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    const { projectId } = await this.cli<{ projectId: string }>(
      'project',
      'create',
      description,
      '--name',
      name,
      '--dir',
      root,
      // The office files in the seed are ours
      '--yes'
    );
    await this.event('project.analyzed', { projectId }, 1, projectId);
    return { id: projectId, root };
  }

  /**
   * Wait until the project is completed and the lead's turn that completed
   * it has ended: a turn's usage is only saved when it ends.
   */
  async completed(projectId: string): Promise<void> {
    const completed = await this.status(projectId, 'completed');
    const lead = matching(await this.events(), 'turn.started', {
      actor: completed.actor,
    }).filter(e => e.seq < completed.seq);
    const { turnId } = lead.at(-1)!.data as { turnId: string };
    await this.event('turn.finished', { turnId });
  }

  /**
   * Wait until the project reaches a status; give up when it ends in
   * another, or is paused for its budget, as such a project won't go on by
   * itself.
   */
  status(projectId: string, to: string, count = 1): Promise<OfficeEvent> {
    return this.event(
      'project.status_changed',
      { projectId, to },
      count,
      ENDED.includes(to) || to === 'paused' ? undefined : projectId
    );
  }
}

/** Statuses a project doesn't leave by itself: nothing more happens to it. */
const ENDED = ['failed', 'cancelled', 'archived'];

/**
 * Why a project is over, if it is: the end status it reached, or a pause for
 * its budget that nobody lifts. A pause by the user is not an end: a test
 * may resume it.
 */
function ended(events: OfficeEvent[], projectId: string): string | undefined {
  const last = matching(events, 'project.status_changed', { projectId }).at(-1);
  const to = (last?.data as { to?: string } | undefined)?.to;
  if (to !== undefined && ENDED.includes(to)) {
    return `project ${projectId} is ${to}`;
  }
  if (to !== 'paused') return undefined;
  const resumed = matching(events, 'project.resumed', { projectId }).at(-1);
  const overBudget = matching(events, 'budget.exceeded', { projectId }).at(-1);
  return overBudget !== undefined && overBudget.seq > (resumed?.seq ?? 0)
    ? `project ${projectId} is paused: out of budget`
    : undefined;
}

/** The events of a type whose data, or scope, includes `like`. */
export function matching(
  events: OfficeEvent[],
  type: string,
  like: Record<string, unknown> = {}
): OfficeEvent[] {
  return events.filter(event => {
    if (event.type !== type) return false;
    const fields: Record<string, unknown> = {
      actor: event.actor,
      projectId: event.projectId,
      workerId: event.workerId,
      ...(event.data as Record<string, unknown>),
    };
    return Object.entries(like).every(([k, v]) => fields[k] === v);
  });
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function write(file: string, value: unknown): void {
  fs.writeFileSync(file, yaml.stringify(value));
}

/**
 * A port nothing listens on, below those that systems hand out themselves:
 * one of these could go to any connection before the office has started.
 */
export async function freePort(): Promise<number> {
  for (let tries = 0; tries < 50; tries++) {
    const port = randomInt(20_000, 32_000);
    if (await isFree(port)) return port;
  }
  throw new Error('No free port between 20000 and 32000');
}

function isFree(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}
