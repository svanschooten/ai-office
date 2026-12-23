import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import type {
  ExecutionNetwork,
  ExecutionRunner,
} from '../../runtime/execution/types';

export const LANGUAGES = {
  javascript: { cmd: 'node', args: ['-'] },
  python: { cmd: 'python3', args: ['-'] },
  bash: { cmd: 'bash', args: ['-s'] },
} as const;

export type Language = keyof typeof LANGUAGES;

export interface ExecutionToolOptions {
  runner: ExecutionRunner;
  /** Host path of the project folder, mounted at /workspace. */
  workspace: string;
  timeoutMs: number;
  image?: string | undefined;
  network?: ExecutionNetwork | undefined;
  /** The position's `workspace.forbidden_paths`, hidden from the sandbox. */
  forbiddenPaths?: string[] | undefined;
}

/** The parts of a run request that come from the tool options. */
export function sandboxRequest(
  options: ExecutionToolOptions,
  signal?: AbortSignal
) {
  return {
    ...(signal === undefined ? {} : { signal }),
    workspace: options.workspace,
    timeoutMs: options.timeoutMs,
    ...(options.image === undefined ? {} : { image: options.image }),
    ...(options.network === undefined ? {} : { network: options.network }),
    ...(options.forbiddenPaths === undefined
      ? {}
      : { forbiddenPaths: options.forbiddenPaths }),
  };
}

export const RunOutputSchema = z.object({
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().nullable(),
  truncated: z.boolean(),
  timedOut: z.boolean(),
});

/**
 * Creates a tool that runs a script in an isolated sandbox. The script is
 * passed on standard input and runs with the project folder as /workspace.
 * @param languages Languages the position may use
 */
export const createExecuteCodeTool = (
  options: ExecutionToolOptions,
  languages: Language[] = ['javascript']
) => {
  const [first, ...rest] = languages;
  if (first === undefined) {
    throw new Error('execute_code needs at least one language');
  }
  const inputSchema = z.object({
    language: z.enum([first, ...rest]).describe('Language of the script'),
    code: z.string().describe('The script to run'),
  });

  return createTool({
    id: 'execute_code',
    description: `Run a script (${languages.join(', ')}) in an isolated sandbox. The project folder is the working directory (/workspace). Print results to stdout. \`.git\` and \`.ai-office\` are read-only here; write wiki pages with \`write_file\`.`,
    inputSchema,
    outputSchema: RunOutputSchema,
    execute: async (
      { language, code }: z.infer<typeof inputSchema>,
      context?: { abortSignal?: AbortSignal | undefined }
    ) => {
      const { cmd, args } = LANGUAGES[language];
      return options.runner.run({
        cmd,
        args: [...args],
        stdin: code,
        ...sandboxRequest(options, context?.abortSignal),
      });
    },
  });
};
