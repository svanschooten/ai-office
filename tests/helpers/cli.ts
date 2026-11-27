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
  }
): Promise<CliRun> {
  let out = '';
  let err = '';
  const { program, runner } = buildCli({
    env: { AI_OFFICE_HOME: options.home, ...options.env },
    cwd: options.cwd ?? options.home,
    io: {
      out: text => (out += text),
      err: text => (err += text),
      ask: options.ask,
      read: options.read,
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
