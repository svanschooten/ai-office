/** The one way a command runs: its output, its errors and its exit code. */
import chalk from 'chalk';
import { Command } from 'commander';
import { CliEnvironment, CommandContext, GlobalOptions } from './context';
import { errorShape, EXIT, ExitCode, exitCodeOf, UsageError } from './errors';
import {
  escapeJson,
  terminalSafe,
} from '@svanschooten/ai-office-core/terminal';

export interface Outcome {
  /** What `--json` prints; its shape is part of the CLI's contract. */
  data: unknown;
  /** The same for a person; may be several lines. */
  text?: string | readonly string[] | undefined;
  /** For a command that did its work and found something wrong. */
  exitCode?: ExitCode | undefined;
}

export type Handler<A extends unknown[]> = (
  context: CommandContext,
  ...args: A
) => Promise<Outcome | void>;

export interface Runner {
  /**
   * A commander action. The handler gets the command's arguments and then its
   * options, global ones included; what it returns is printed.
   */
  action<A extends unknown[]>(
    handler: Handler<A>
  ): (...args: unknown[]) => Promise<void>;
  /** The exit code of the command that ran. */
  readonly exitCode: ExitCode;
}

/** Arguments that point at one thing; an empty one would reach all of them. */
const POINTERS = new Set([
  ...['id', 'ids', 'name', 'names', 'project'],
  ...['position', 'service', 'backup', 'check', 'test'],
  // An empty one would be taken for the current folder
  ...['folder', 'path'],
]);

/** Options that do the same; left out they mean another thing than empty. */
const POINTER_OPTIONS = [
  ...['position', 'project', 'question'],
  ...['dir', 'output', 'save'],
];

function refuseEmpty(command: Command): void {
  for (const option of POINTER_OPTIONS) {
    const given = [command.opts()[option] ?? []].flat() as unknown[];
    if (given.some(value => typeof value === 'string' && !value.trim())) {
      throw new UsageError(`--${option} is empty.`);
    }
  }
  command.registeredArguments.forEach((argument, index) => {
    const name = argument.name();
    if (!POINTERS.has(name)) return;
    const given = [command.processedArgs[index] ?? []].flat();
    if (given.every(value => String(value).trim() !== '')) return;
    throw new UsageError(
      `The ${name.replace(/s$/, '')} is empty. A variable that isn't set gives an empty one.`
    );
  });
}

export function createRunner(environment: CliEnvironment): Runner {
  let exitCode: ExitCode = EXIT.ok;
  const { io } = environment;

  return {
    get exitCode() {
      return exitCode;
    },
    action<A extends unknown[]>(handler: Handler<A>) {
      return async (...given: unknown[]) => {
        // Commander passes the arguments, the options and the command
        const command = given.at(-1) as Command;
        const options = command.optsWithGlobals();
        const args = [...given.slice(0, -2), options] as unknown as A;
        const context = new CommandContext(
          options as GlobalOptions,
          environment
        );
        try {
          refuseEmpty(command);
          const outcome = await handler(context, ...args);
          context.release();
          if (outcome === undefined) return;
          if (context.json) {
            const json = JSON.stringify(outcome.data ?? null, null, 2);
            io.out(`${escapeJson(json)}\n`);
          } else {
            const { text = [] } = outcome;
            for (const line of typeof text === 'string' ? [text] : text) {
              context.print(line);
            }
          }
          exitCode = outcome.exitCode ?? EXIT.ok;
        } catch (error) {
          exitCode = exitCodeOf(error);
          const shape = errorShape(error);
          io.err(
            context.json
              ? `${escapeJson(JSON.stringify(shape))}\n`
              : `${terminalSafe(chalk.red(`Error: ${shape.error.message}`))}\n`
          );
        }
      };
    },
  };
}
