/**
 * A whole office for a test: a real daemon process in a temporary home, with
 * a `fake` backend that answers from a scenario (or a real model). Tests drive it with the CLI
 * and the API, and read what happened from the event log.
 */
import { execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import * as yaml from 'yaml';
import { ApiClient } from '@svanschooten/ai-office-cli/api/client';
import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import type { FakeCall } from '@svanschooten/ai-office-daemon/runtime/backends/fake/model';

const ROOT = path.resolve(__dirname, '../..');
const CLI = path.join(ROOT, 'packages/cli/dist/index.js');
const CORE = path.join(ROOT, 'packages/core');
const run = promisify(execFile);

type Worker = Awaited<ReturnType<ApiClient['getWorkersById']>>;
type InboxItem = Awaited<ReturnType<ApiClient['getInboxById']>>;

export interface RealModel {
  model: string;
  /** Another model for some positions, by position id (e.g. `ceo`). */
  models?: Record<string, string>;
  /** The backend, as an entry of `backends.yaml`. */
  backend: {
    type: string;
    url?: string;
    api_key_env?: string;
    limits?: Record<string, number>;
    pricing?: Record<string, Record<string, number>>;
  };
}

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

export interface OfficeOptions {
  /** Files in `scenarios/`; the rules of an earlier one come first. */
  scenario?: string[];
  /** Put into the scenarios where they say `%name%`. */
  values?: Record<string, string>;
  /** A real model for every agent, instead of the fake backend. */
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

export class TestOffice {
  private values: Record<string, string> = {};
  readonly home: string;
  /** Where projects live. */
  readonly work: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly script: string;
  private readonly record: string;

  private constructor(
    private readonly dir: string,
    port: number,
    private readonly timeoutMs = 20_000
  ) {
    this.home = path.join(dir, 'home');
    this.work = path.join(dir, 'work');
    this.script = path.join(dir, 'scenario.yaml');
    this.record = path.join(dir, 'calls.jsonl');
    // Nothing of the user's own office or keys reaches the test's
    this.env = {
      PATH: process.env.PATH,
      HOME: dir,
      AI_OFFICE_HOME: this.home,
      AI_OFFICE_PORT: String(port),
    };
  }

  static async create(options: OfficeOptions): Promise<TestOffice> {
    if (!fs.existsSync(CLI)) throw new Error('Run `npm run build` first');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-e2e-'));
    const office = new TestOffice(dir, await freePort(), options.timeoutMs);
    Object.assign(office.env, options.env);
    try {
      office.configure(options);
      await office.start();
    } catch (error) {
      await office.destroy();
      throw error;
    }
    return office;
  }

  private configure(options: OfficeOptions): void {
    const config = path.join(this.home, 'config');
    fs.mkdirSync(config, { recursive: true });
    fs.mkdirSync(this.work);
    if (options.prepare !== undefined) {
      options.prepare(this.home, this.env);
    } else if (options.model === undefined) {
      this.values = options.values ?? {};
      this.setScenario(...(options.scenario ?? []));
    } else {
      this.useModel(options.model);
    }
    fs.copyFileSync(
      path.join(CORE, 'config/names.txt'),
      path.join(config, 'names.txt')
    );
    if (options.prepare === undefined) {
      write(path.join(config, 'backends.yaml'), {
        // The id the shipped positions and the CEO use
        backends: {
          lmstudio: options.model?.backend ?? {
            type: 'fake',
            script: this.script,
            record: this.record,
          },
        },
      });
    }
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
      ...options.config,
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
      fs.writeFileSync(
        path.join(positions, file),
        source.replace(
          /^(default_model|model):.*$/m,
          `$1: ${JSON.stringify(models?.[path.parse(file).name] ?? model)}`
        )
      );
    }
  }

  /** The scenario the next start answers from. */
  setScenario(...names: string[]): void {
    const rules = names.flatMap(name => {
      const file = path.join(__dirname, 'scenarios', name);
      const source = fs
        .readFileSync(file, 'utf8')
        .replace(/%(\w+)%/g, (whole, key: string) => this.values[key] ?? whole);
      return (yaml.parse(source) as { rules: unknown[] }).rules;
    });
    write(this.script, { rules });
  }

  /** Run a command; fails the test if it fails. Returns its `--json` result. */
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

  /** The first line a command that runs until ended prints; then ends it. */
  firstLine(
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv = {}
  ): Promise<string> {
    const child = spawn(process.execPath, [CLI, ...args, '--json'], {
      cwd,
      env: { ...this.env, ...env },
    });
    return new Promise((resolve, reject) => {
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), this.timeoutMs);
      child.stderr.on('data', chunk => (err += chunk));
      child.stdout.on('data', chunk => {
        out += chunk;
        if (out.includes('\n')) child.kill('SIGINT');
      });
      child.on('exit', () => {
        clearTimeout(timer);
        const line = out.split('\n')[0];
        if (line) resolve(line);
        else reject(new Error(`${args.join(' ')} printed nothing: ${err}`));
      });
    });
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
   * Run a command as a reader types it: its output for people, not JSON.
   * `--yes` stands in for the reader's answer to a question.
   */
  async asWritten(args: string[], cwd = this.work): Promise<CliResult> {
    try {
      const { stdout, stderr } = await run(
        process.execPath,
        [CLI, ...args, '--yes'],
        { cwd, env: this.env, timeout: 30_000 }
      );
      return { code: 0, out: stdout, err: stderr };
    } catch (error) {
      const failed = error as { code?: number; stdout: string; stderr: string };
      return { code: failed.code ?? 1, out: failed.stdout, err: failed.stderr };
    }
  }

  /** End the daemon the way a crash would. */
  async crash(): Promise<void> {
    const pid = this.pid();
    if (pid === undefined) throw new Error('No daemon runs');
    process.kill(pid, 'SIGKILL');
    await this.until(() => !alive(pid), 'the daemon to die');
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

  private async until<T>(
    check: () => T | Promise<T>,
    what: string,
    detail: () => string = () => '',
    /** Why waiting longer is pointless, once it is. */
    hopeless: () => string | undefined = () => undefined
  ): Promise<NonNullable<T>> {
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      const value = await check();
      if (value) return value as NonNullable<T>;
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

  private pid(): number | undefined {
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

  /** Wait for the backend to get a call that `rule` answers. */
  called(rule: string, count = 1): Promise<FakeCall> {
    return this.until(
      () => this.calls().filter(c => c.rule === rule)[count - 1],
      `${count} calls answered by "${rule}"`,
      () =>
        `Calls: ${this.calls()
          .map(c => c.rule ?? `default (${c.last.slice(0, 80)})`)
          .join(', ')}`
    );
  }

  /** The calls the fake backend got. */
  calls(): FakeCall[] {
    if (!fs.existsSync(this.record)) return [];
    return fs
      .readFileSync(this.record, 'utf8')
      .split('\n')
      .filter(line => line !== '')
      .map(line => JSON.parse(line) as FakeCall);
  }

  /** The project's worker of a position. */
  async worker(position: string): Promise<Worker> {
    const workers = await this.cli<Worker[]>('worker', 'list');
    const found = workers.find(w => w.position === position);
    if (found === undefined) throw new Error(`No ${position} in the office`);
    return found;
  }

  /** Wait for an item in the user's inbox that mentions `text`. */
  inboxItem(text: string): Promise<InboxItem> {
    let items: InboxItem[] = [];
    return this.until(
      async () => {
        items = await this.cli<InboxItem[]>('inbox', 'list');
        return items.find(item => item.text.includes(text));
      },
      `an inbox item with "${text}"`,
      () => `The inbox holds: ${items.map(i => i.text).join(' | ')}`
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

  /** From a new project to one that executes. */
  async startProject(): Promise<{ id: string; root: string }> {
    const project = await this.createProject();
    await this.cli('approve', 'team', project.id);
    await this.status(project.id, 'awaiting_plan_approval');
    await this.cli('approve', 'plan', project.id);
    await this.status(project.id, 'executing');
    return project;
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

/** Statuses a project doesn't leave in a test: nothing more happens to it. */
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

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function write(file: string, value: unknown): void {
  fs.writeFileSync(file, yaml.stringify(value));
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}
