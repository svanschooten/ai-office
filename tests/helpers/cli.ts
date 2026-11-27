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
    },
  });
  await program.parseAsync(args, { from: 'user' });
  return { code: runner.exitCode, out, err };
}
