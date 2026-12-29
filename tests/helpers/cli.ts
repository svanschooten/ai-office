import { Command, CommanderError } from 'commander';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { buildCli } from '@svanschooten/ai-office-cli/program';

export interface CliRun {
  code: number;
  out: string;
  err: string;
}

/**
 * Without a daemon in its home, the CLI tries the usual port. The developer's
 * own office may listen there, so tests get one that nothing answers on.
 */
function unlessRunning(home: string): NodeJS.ProcessEnv {
  return readEndpoint(home) === undefined ? { AI_OFFICE_PORT: '1' } : {};
}

/** Run a command as `ai-office` would, collecting what it prints. */
export async function runCli(
  args: string[],
  options: {
    home: string;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    ask?: (question: string) => Promise<boolean>;
    read?: () => Promise<string>;
    /** What the user types. */
    lines?: () => AsyncIterable<string>;
    /** The lines end with Ctrl+C rather than running out. */
    linesInterrupted?: boolean;
    interrupted?: AbortSignal;
    /** The output is a terminal. */
    interactive?: boolean;
    /** Hears what drives the terminal. */
    control?: (sequence: string) => void;
    /** Hears what is printed while the command still runs. */
    onOutput?: (out: string) => void;
  }
): Promise<CliRun> {
  let out = '';
  let err = '';
  const { program, runner } = buildCli({
    env: {
      AI_OFFICE_HOME: options.home,
      ...unlessRunning(options.home),
      ...options.env,
    },
    cwd: options.cwd ?? options.home,
    interrupted: () => options.interrupted ?? new AbortController().signal,
    io: {
      out: text => {
        out += text;
        options.onOutput?.(out);
      },
      err: text => (err += text),
      ask: options.ask,
      read: options.read,
      interactive: options.interactive,
      control: options.control,
      lines:
        options.lines === undefined
          ? undefined
          : () => {
              const typed = options.lines!();
              return {
                [Symbol.asyncIterator]: () => typed[Symbol.asyncIterator](),
                prompt: () => {},
                close: () => {},
                interrupted: () => options.linesInterrupted === true,
              };
            },
    },
  });
  // Commander would end the process on wrong usage and after `--help`
  const stayAlive = (command: Command) => {
    command.exitOverride();
    command.commands.forEach(stayAlive);
  };
  stayAlive(program);
  try {
    await program.parseAsync(args, { from: 'user' });
  } catch (error) {
    if (!(error instanceof CommanderError)) throw error;
    return { code: error.exitCode, out, err };
  }
  return { code: runner.exitCode, out, err };
}
