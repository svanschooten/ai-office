/** What every command gets: the daemon, the global flags and the terminal. */
import confirm from '@inquirer/confirm';
import { ApiClient, clientOptionsFromEnv } from '../api/client';
import { getAIOfficeHome } from '../core/paths';
import { UsageError } from './errors';
import type { Outcome } from './action';
import { findProject } from './project-folder';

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
  /** Everything piped in. */
  read?: (() => Promise<string>) | undefined;
}

export interface CliEnvironment {
  env: NodeJS.ProcessEnv;
  cwd: string;
  io: CliIo;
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

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export function processEnvironment(): CliEnvironment {
  return {
    env: process.env,
    cwd: process.cwd(),
    io: {
      out: text => process.stdout.write(text),
      err: text => process.stderr.write(text),
      ask: process.stdin.isTTY === true ? askOnTerminal : undefined,
      read: readStdin,
    },
  };
}

export class CommandContext {
  private made: ApiClient | undefined;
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

  get json(): boolean {
    return this.options.json === true;
  }

  /** A line of the result, for a person to read. */
  print(line = ''): void {
    if (!this.json) this.environment.io.out(`${line}\n`);
  }

  /** What is nice to know but not the result: left out by `--quiet`. */
  info(line: string): void {
    if (this.options.quiet !== true) this.print(line);
  }

  /** The project asked for: the argument, `--project` or the folder's. */
  async findProject(argument?: string): Promise<string | undefined> {
    return (
      argument ??
      this.options.project ??
      (await findProject(this.environment.cwd))?.id
    );
  }

  async requireProject(argument?: string): Promise<string> {
    const found = await this.findProject(argument);
    if (found === undefined || found === '') {
      throw new UsageError(
        'Name a project (an id or --project), or run this in a project folder'
      );
    }
    return found;
  }

  /**
   * A text given as an argument, or piped in: `-`, or nothing when no
   * terminal is attached.
   */
  async text(argument: string | undefined): Promise<string> {
    const { ask, read } = this.environment.io;
    const piped =
      argument === '-' || (argument === undefined && ask === undefined);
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
    return ask(`${capitalized}?`);
  }
}
