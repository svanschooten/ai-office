import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';
import {
  ExecutionToolOptions,
  RunOutputSchema,
  sandboxRequest,
} from './codeTools';
import { commandWords } from '../command-line';

/**
 * The program to run and its arguments. Small models often give the whole line
 * as the command, `node --test a.test.js`, at times with the arguments in
 * `args` as well: that is taken apart, when its first word is allowed.
 */
function programAndArgs(
  command: string,
  args: string[],
  allowed: string[]
): { cmd: string; args: string[] } | { refused: string } {
  if (allowed.includes(command)) return { cmd: command, args };
  const words = commandWords(command);
  const [cmd = '', ...rest] = words ?? command.trim().split(/\s+/);
  if (!allowed.includes(cmd)) {
    return {
      refused: `Command ${command} is not allowed. Allowed commands: ${allowed.join(', ')}`,
    };
  }
  if (words === undefined) {
    return {
      refused: `Nothing ran: there is no shell here, so no pipes, redirects, variables or several commands in one. Give one program as command, such as ${cmd}, and each of its arguments in args.`,
    };
  }
  const twice =
    args.length > 0 && args.every((arg, i) => arg === rest.at(i - args.length));
  return { cmd, args: twice ? rest : [...rest, ...args] };
}

/**
 * Creates a tool that runs a command in an isolated sandbox. The allowlist
 * is policy; isolation comes from the runner, not from the allowlist.
 * @param allowedCommands Commands the position may run
 */
export const createExecuteCommandTool = (
  options: ExecutionToolOptions,
  allowedCommands: string[] = []
) => {
  const inputSchema = z.object({
    command: z
      .string()
      .describe(
        'The program to run, without its arguments (e.g., "ls", "git")'
      ),
    args: z
      .array(z.string())
      .optional()
      .describe('Its arguments, one per item (e.g., ["--test", "a.test.js"])'),
    cwd: z
      .string()
      .optional()
      .describe('Working directory relative to the project folder'),
  });

  return createTool({
    id: 'execute_command',
    description: `Run a command in an isolated sandbox with the project folder as /workspace. Allowed commands: ${allowedCommands.join(', ')}. \`.git\` and \`.ai-office\` are read-only here; write wiki pages with \`write_file\`.`,
    inputSchema,
    outputSchema: RunOutputSchema,
    execute: async (
      { command, args = [], cwd }: z.infer<typeof inputSchema>,
      context?: { abortSignal?: AbortSignal | undefined }
    ) => {
      const asked = programAndArgs(command, args, allowedCommands);
      // An error: nothing ran, so there is no outcome to remember
      if ('refused' in asked) throw new AIOfficeError(asked.refused);
      return options.runner.run({
        ...asked,
        ...sandboxRequest(options, context?.abortSignal),
        ...(cwd === undefined ? {} : { cwd }),
      });
    },
  });
};
