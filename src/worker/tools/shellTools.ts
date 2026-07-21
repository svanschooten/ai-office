import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { spawn } from 'node:child_process';

/**
 * Creates a shell command execution tool
 * @param allowedCommands List of allowed base commands
 * @param defaultTimeout Default timeout in milliseconds
 * @param defaultCwd Default working directory
 */
export const createExecuteCommandTool = (
  allowedCommands: string[] = [],
  defaultTimeout: number = 60000,
  defaultCwd?: string
) => {
  const inputSchema = z.object({
    command: z
      .string()
      .describe('The base command to execute (e.g., "ls", "git")'),
    args: z.array(z.string()).optional().describe('Arguments for the command'),
  });

  return createTool({
    id: 'execute_command',
    description: 'Execute a system command from an allowed list',
    inputSchema,
    outputSchema: z.object({
      stdout: z.string(),
      stderr: z.string(),
      exitCode: z.number().nullable(),
    }),
    execute: async ({
      command,
      args = [],
    }: z.infer<typeof inputSchema>) => {
      // Check if the base command is in the allowlist
      if (!allowedCommands.includes(command)) {
        return {
          stdout: '',
          stderr: `Command ${command} is not allowed. Allowed commands: ${allowedCommands.join(', ')}`,
          exitCode: 1,
        };
      }

      return new Promise<{
        stdout: string;
        stderr: string;
        exitCode: number | null;
      }>(resolve => {
        const child = spawn(command, args, {
          shell: false,
          cwd: defaultCwd || process.cwd(),
        });

        let stdout = '';
        let stderr = '';

        child.stdout.on('data', data => {
          stdout += data.toString();
        });

        child.stderr.on('data', data => {
          stderr += data.toString();
        });

        const timer = setTimeout(() => {
          child.kill();
          resolve({
            stdout,
            stderr: stderr + `\nCommand timed out after ${defaultTimeout}ms`,
            exitCode: null,
          });
        }, defaultTimeout);

        child.on('close', code => {
          clearTimeout(timer);
          resolve({
            stdout,
            stderr,
            exitCode: code,
          });
        });

        child.on('error', err => {
          clearTimeout(timer);
          resolve({
            stdout,
            stderr: stderr + err.message,
            exitCode: 1,
          });
        });
      });
    },
  });
};
