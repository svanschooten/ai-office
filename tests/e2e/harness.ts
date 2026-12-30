/**
 * A whole office for a test: a temporary one with a `fake` backend that
 * answers from a scenario (or a real model). Tests drive it with the CLI
 * and the API, and read what happened from the event log.
 */
import { execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import * as yaml from 'yaml';
import type { ApiClient } from '@svanschooten/ai-office-cli/api/client';
import {
  alive,
  CLI,
  type CliResult,
  freePort,
  matching,
  type OfficeOptions,
  TemporaryOffice,
  write,
} from '@svanschooten/ai-office-cli/benchmark/office';
import type { FakeCall } from '@svanschooten/ai-office-daemon/runtime/backends/fake/model';

export { freePort, matching };

const run = promisify(execFile);

type Worker = Awaited<ReturnType<ApiClient['getWorkersById']>>;
type InboxItem = Awaited<ReturnType<ApiClient['getInboxById']>>;

export interface TestOfficeOptions extends OfficeOptions {
  /** Files in `scenarios/`; the rules of an earlier one come first. */
  scenario?: string[];
  /** Put into the scenarios where they say `%name%`. */
  values?: Record<string, string>;
}

/** The rules of these scenarios, in one file for the fake backend. */
function writeScenario(
  script: string,
  names: readonly string[],
  values: Record<string, string> = {}
): void {
  const rules = names.flatMap(name => {
    const file = path.join(__dirname, 'scenarios', name);
    const source = fs
      .readFileSync(file, 'utf8')
      .replace(/%(\w+)%/g, (whole, key: string) => values[key] ?? whole);
    return (yaml.parse(source) as { rules: unknown[] }).rules;
  });
  write(script, { rules });
}

/** Gives an office the `fake` backend instead of a model. */
export const fakeModel =
  (scenario: readonly string[]) =>
  (home: string): void => {
    const script = path.join(home, 'scenario.yaml');
    writeScenario(script, scenario);
    writeBackend(home, { script });
  };

function writeBackend(
  home: string,
  files: { script: string; record?: string }
): void {
  write(path.join(home, 'config/backends.yaml'), {
    // The id the shipped positions and the CEO use
    backends: { lmstudio: { type: 'fake', ...files } },
  });
}

export class TestOffice extends TemporaryOffice {
  private values: Record<string, string> = {};
  private readonly script = path.join(this.dir, 'scenario.yaml');
  private readonly record = path.join(this.dir, 'calls.jsonl');

  static override async create(
    options: TestOfficeOptions
  ): Promise<TestOffice> {
    return this.launch(
      new TestOffice(await freePort(), options.timeoutMs, 'ai-office-e2e-'),
      options
    );
  }

  protected override configure(options: TestOfficeOptions): void {
    if (options.prepare !== undefined || options.model !== undefined) {
      return super.configure(options);
    }
    this.values = options.values ?? {};
    this.setScenario(...(options.scenario ?? []));
    super.configure({
      ...options,
      prepare: home =>
        writeBackend(home, { script: this.script, record: this.record }),
    });
  }

  /** Where its API listens, on 127.0.0.1. */
  get port(): number {
    return Number(this.env.AI_OFFICE_PORT);
  }

  /** The scenario the next start answers from. */
  setScenario(...names: string[]): void {
    writeScenario(this.script, names, this.values);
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
    return (
      fs
        .readFileSync(this.record, 'utf8')
        .split('\n')
        // What follows the last newline is still being written
        .slice(0, -1)
        .map(line => JSON.parse(line) as FakeCall)
    );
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

  /** From a new project to one that executes. */
  async startProject(): Promise<{ id: string; root: string }> {
    const project = await this.createProject();
    await this.cli('approve', 'team', project.id);
    await this.status(project.id, 'awaiting_plan_approval');
    await this.cli('approve', 'plan', project.id);
    await this.status(project.id, 'executing');
    return project;
  }
}
