/** What every command gets: the daemon, the global flags and the terminal. */
import confirm from '@inquirer/confirm';
import * as readline from 'readline/promises';
import { Writable } from 'stream';
import { ApiClient, clientOptionsFromEnv } from './api/client';
import { getAIOfficeHome } from '@svanschooten/ai-office-core/paths';
import { UsageError } from './errors';
import type { Outcome } from './action';
import { findProject, FolderProject } from './project-folder';
import {
  escapeJson,
  terminalSafe,
} from '@svanschooten/ai-office-core/terminal';
import { printable } from './format';

/** The flags every command takes. */
export interface GlobalOptions {
  json?: boolean | undefined;
  project?: string | undefined;
  yes?: boolean | undefined;
  quiet?: boolean | undefined;
  context?: string | undefined;
}

/** Where the CLI reads from and writes to; the process's own by default. */
export interface CliIo {
  out: (text: string) => void;
  err: (text: string) => void;
  /** Ask a yes or no question; undefined when there is nobody to ask. */
  ask?: ((question: string) => Promise<boolean>) | undefined;
  /** Ask for a secret, not shown while it is typed. */
  askSecret?: ((question: string) => Promise<string>) | undefined;
  /** Ask for a line. */
  askLine?: ((question: string) => Promise<string>) | undefined;
  /** Everything piped in. */
  read?: (() => Promise<string>) | undefined;
  /** What the user types, line by line. */
  lines?: (() => LineSource) | undefined;
  /** Whether the output is a terminal, to redraw on. */
  interactive?: boolean | undefined;
  /** Writes a sequence that drives the terminal, past the output; undefined without a terminal. */
  control?: ((sequence: string) => void) | undefined;
}

export interface LineSource extends AsyncIterable<string> {
  /** Show that a line is expected. */
  prompt(): void;
  close(): void;
  /** Whether the user ended the input with Ctrl+C, rather than it running out. */
  interrupted?: (() => boolean) | undefined;
}

export interface CliEnvironment {
  env: NodeJS.ProcessEnv;
  cwd: string;
  io: CliIo;
  /** Aborted when the user interrupts; ends what would run on. */
  interrupted?: (() => AbortSignal) | undefined;
}

async function askOnTerminal(question: string): Promise<boolean> {
  try {
    return await confirm(
      { message: question, default: false },
      // Not stdout, which may be piped
      { input: process.stdin, output: process.stderr }
    );
  } catch (error) {
    // Ctrl+C at the prompt is a no
    if ((error as Error).name === 'ExitPromptError') return false;
    throw error;
  }
}

/** One line, on stderr as stdout may be piped; `hidden` shows none of it. */
function askLineOnTerminal(question: string, hidden = false): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk: Buffer, _encoding, done) {
      if (!muted) process.stderr.write(chunk);
      done();
    },
  });
  const input = readline.createInterface({
    input: process.stdin,
    output,
    terminal: true,
  });
  return new Promise<string>((resolve, reject) => {
    input.on('SIGINT', () => {
      input.close();
      reject(new UsageError('Stopped'));
    });
    void input.question(question).then(answer => {
      input.close();
      if (hidden) process.stderr.write('\n');
      resolve(answer.trim());
    }, reject);
    muted = hidden;
  });
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function terminalLines(): LineSource {
  const terminal = process.stdin.isTTY === true;
  const input = readline.createInterface({
    input: process.stdin,
    output: process.stderr,
    terminal,
    prompt: '> ',
  });
  // Collects from now on: what is piped in arrives while the command still
  // connects, and would be lost to an iterator made later
  const lines = input[Symbol.asyncIterator]();
  // On a terminal readline takes Ctrl+C itself: it leaves, as `/quit` does
  let interrupted = false;
  input.on('SIGINT', () => {
    interrupted = true;
    input.close();
  });
  return {
    [Symbol.asyncIterator]: () => lines,
    prompt: () => {
      if (terminal) input.prompt(true);
    },
    close: () => input.close(),
    interrupted: () => interrupted,
  };
}

/** The first interrupt ends the command in good order; the next, the process. */
function onInterrupt(): AbortSignal {
  const controller = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    process.once(name, () => controller.abort());
  }
  return controller.signal;
}

export function processEnvironment(): CliEnvironment {
  return {
    env: process.env,
    cwd: process.cwd(),
    interrupted: onInterrupt,
    io: {
      out: text => process.stdout.write(text),
      err: text => process.stderr.write(text),
      ask: process.stdin.isTTY === true ? askOnTerminal : undefined,
      read: readStdin,
      ...(process.stdin.isTTY === true
        ? {
            askLine: (q: string) => askLineOnTerminal(q),
            askSecret: (q: string) => askLineOnTerminal(q, true),
          }
        : {}),
      lines: terminalLines,
      interactive: process.stdout.isTTY === true,
      // Whichever of the two is not piped
      control: [process.stderr, process.stdout]
        .filter(stream => stream.isTTY)
        .map(stream => (sequence: string) => void stream.write(sequence))[0],
    },
  };
}

export class CommandContext {
  private made: ApiClient | undefined;
  private held: string[] = [];
  private signal: AbortSignal | undefined;
  /** The office home: contexts and the local daemon's records. */
  readonly home: string;

  constructor(
    readonly options: GlobalOptions,
    readonly environment: CliEnvironment
  ) {
    this.home = getAIOfficeHome(environment.env);
  }

  /** Made when first needed: not every command talks to a daemon. */
  get client(): ApiClient {
    this.made ??= new ApiClient(
      clientOptionsFromEnv(this.environment.env, this.options.context)
    );
    return this.made;
  }

  /** Aborted when the user wants a running command to end. */
  get interrupted(): AbortSignal {
    this.signal ??=
      this.environment.interrupted?.() ?? new AbortController().signal;
    return this.signal;
  }

  get json(): boolean {
    return this.options.json === true;
  }

  /** A line of the result, for a person to read. */
  print(line = ''): void {
    if (!this.json) this.environment.io.out(`${terminalSafe(line)}\n`);
  }

  /**
   * A whole file of a result, as is, so that it can be piped: no line is
   * added. Only a terminal is kept safe from it.
   */
  write(text: string): void {
    const { out, interactive } = this.environment.io;
    out(interactive === true ? terminalSafe(text) : text);
  }

  /** What is nice to know but not the result: left out by `--quiet`. */
  info(line: string): void {
    if (this.options.quiet !== true) this.print(line);
  }

  /** One line of a result that keeps coming: JSON takes one per line. */
  stream(data: unknown, text: string | readonly string[]): void {
    this.release();
    const lines = this.json
      ? [escapeJson(JSON.stringify(data))]
      : (typeof text === 'string' ? [text] : text).map(terminalSafe);
    for (const line of lines) this.environment.io.out(`${line}\n`);
  }

  /** About the command itself, kept out of its output. */
  notice(text: string): void {
    if (this.options.quiet !== true) {
      this.environment.io.err(`${terminalSafe(text)}\n`);
    }
  }

  /** Say what was held back until the command turned out to work. */
  release(): void {
    this.held.splice(0).forEach(line => this.notice(line));
  }

  /** The project asked for: the argument, `--project` or the folder's. */
  async findProject(argument?: string): Promise<string | undefined> {
    const asked = argument ?? this.options.project;
    if (asked !== undefined) return asked;
    const { found, unused } = await this.folderProject();
    unused.forEach(line => this.notice(line));
    return found?.id;
  }

  async requireProject(argument?: string): Promise<string> {
    let id = argument ?? this.options.project;
    if (id === undefined) {
      const { found, unused } = await this.folderProject();
      if (found === undefined && unused.length > 0) {
        throw new UsageError(
          [...unused, 'Name the project with --project.'].join('\n')
        );
      }
      unused.forEach(line => this.notice(line));
      id = found?.id;
    }
    if (id === undefined || id === '') {
      throw new UsageError(
        'Name a project (an id or --project), or run this in a project folder'
      );
    }
    return id;
  }

  /** The current folder's project; with a remote daemon, says which. */
  private async folderProject(): Promise<FolderProject> {
    const result = await findProject(this.environment.cwd, () => this.client);
    const { found } = result;
    if (found !== undefined && !this.client.isLocal) {
      const line = `Project ${found.id}, from ${printable(found.root)}`;
      // With `--json`, a failure leaves the error alone on stderr
      if (this.json) this.held.push(line);
      else this.notice(line);
    }
    return result;
  }

  /**
   * A text given as an argument, or read from stdin with `-`. Only asked
   * for: stdin that is open but never written to would wait forever.
   */
  async text(argument: string | undefined): Promise<string> {
    const { read } = this.environment.io;
    const piped = argument === '-';
    const text = piped ? await read?.() : argument;
    if (text === undefined || text.trim() === '') {
      throw new UsageError('Give the text, or - to read it from stdin');
    }
    return piped ? text.replace(/\n$/, '') : text;
  }

  /** Do something only if the user agrees to it. */
  async ifConfirmed(
    action: string,
    act: () => Promise<Outcome>
  ): Promise<Outcome> {
    return (await this.confirm(action))
      ? act()
      : { data: { cancelled: true }, text: 'Nothing was changed.' };
  }

  /**
   * Whether to go ahead: yes with `--yes`, else what the user answers.
   * Without anyone to ask, going ahead has to be said beforehand.
   */
  async confirm(question: string): Promise<boolean> {
    if (this.options.yes === true) return true;
    const { ask } = this.environment.io;
    if (ask === undefined || this.json) {
      throw new UsageError(`Pass --yes to ${question} without being asked`);
    }
    const capitalized = question.charAt(0).toUpperCase() + question.slice(1);
    return ask(terminalSafe(`${capitalized}?`));
  }
}
