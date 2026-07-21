import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import * as vm from 'node:vm';
import { RunningCodeOptions } from 'node:vm';

/**
 * Creates a sandboxed code execution tool
 * @param allowedModules List of built-in Node.js modules that can be required
 */
export const createExecuteCodeTool = (
  allowedModules: string[] = [],
  timeout: number = 5000
) => {
  const inputSchema = z.object({
    code: z.string().describe('The JavaScript code to execute'),
  });

  return createTool({
    id: 'execute_code',
    description: 'Execute JavaScript code in a sandboxed environment',
    inputSchema,
    outputSchema: z.object({
      result: z.string(),
      stdout: z.string(),
      stderr: z.string(),
    }),
    execute: async ({ code }: z.infer<typeof inputSchema>) => {
      let stdout = '';
      let stderr = '';

      const sandbox = {
        console: {
          log: (...args: unknown[]) => {
            stdout +=
              args
                .map(arg =>
                  typeof arg === 'object' && arg !== null
                    ? JSON.stringify(arg)
                    : String(arg)
                )
                .join(' ') + '\n';
          },
          error: (...args: unknown[]) => {
            stderr +=
              args
                .map(arg =>
                  typeof arg === 'object' && arg !== null
                    ? JSON.stringify(arg)
                    : String(arg)
                )
                .join(' ') + '\n';
          },
          warn: (...args: unknown[]) => {
            stdout +=
              args
                .map(arg =>
                  typeof arg === 'object' && arg !== null
                    ? JSON.stringify(arg)
                    : String(arg)
                )
                .join(' ') + '\n';
          },
          info: (...args: unknown[]) => {
            stdout +=
              args
                .map(arg =>
                  typeof arg === 'object' && arg !== null
                    ? JSON.stringify(arg)
                    : String(arg)
                )
                .join(' ') + '\n';
          },
        },
        require: (moduleName: string) => {
          if (allowedModules.includes(moduleName)) {
            try {
              // eslint-disable-next-line @typescript-eslint/no-require-imports
              return require(moduleName);
            } catch (err) {
              const errorMessage =
                err instanceof Error ? err.message : String(err);
              throw new Error(
                `Failed to require module ${moduleName}: ${errorMessage}`,
                { cause: err }
              );
            }
          }
          throw new Error(`Module ${moduleName} is not allowed`);
        },
        Buffer,
        URL,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        Math,
        JSON,
        process: {
          env: {},
          cwd: () => process.cwd(),
        },
      };

      const context = vm.createContext(sandbox);

      try {
        const result = vm.runInContext(code, context, {
          timeout,
          displayErrors: true,
        } as RunningCodeOptions);

        return {
          result: result !== undefined ? String(result) : 'undefined',
          stdout,
          stderr,
        };
      } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        return {
          result: 'Error',
          stdout,
          stderr: stderr + (err.stack ?? err.message),
        };
      }
    },
  });
};
