import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { ExecutionToolOptions, RunOutputSchema } from './codeTools';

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
      .describe('The base command to execute (e.g., "ls", "git")'),
    args: z.array(z.string()).optional().describe('Arguments for the command'),
    cwd: z
      .string()
      .optional()
      .describe('Working directory relative to the project folder'),
  });

  return createTool({
    id: 'execute_command',
    description: `Run a command in an isolated sandbox with the project folder as /workspace. Allowed commands: ${allowedCommands.join(', ')}`,
    inputSchema,
    outputSchema: RunOutputSchema,
    execute: async ({
      command,
      args = [],
      cwd,
    }: z.infer<typeof inputSchema>) => {
      if (!allowedCommands.includes(command)) {
        return {
          stdout: '',
          stderr: `Command ${command} is not allowed. Allowed commands: ${allowedCommands.join(', ')}`,
          exitCode: 1,
          truncated: false,
          timedOut: false,
        };
      }
      return options.runner.run({
        cmd: command,
        args,
        workspace: options.workspace,
        timeoutMs: options.timeoutMs,
        ...(cwd === undefined ? {} : { cwd }),
        ...(options.image === undefined ? {} : { image: options.image }),
        ...(options.network === undefined ? {} : { network: options.network }),
      });
    },
  });
};
