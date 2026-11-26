import { Command, CommanderError } from 'commander';
import { buildCli } from '../../src/cli/program';

export interface CliRun {
  code: number;
  out: string;
  err: string;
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
    interrupted?: AbortSignal;
    /** Hears what is printed while the command still runs. */
    onOutput?: (out: string) => void;
  }
): Promise<CliRun> {
  let out = '';
  let err = '';
  const { program, runner } = buildCli({
    env: { AI_OFFICE_HOME: options.home, ...options.env },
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
      lines:
        options.lines === undefined
          ? undefined
          : () => {
              const typed = options.lines!();
              return {
                [Symbol.asyncIterator]: () => typed[Symbol.asyncIterator](),
                prompt: () => {},
                close: () => {},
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
