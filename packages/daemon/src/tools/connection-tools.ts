import { createTool } from '@mastra/core/tools';
import type { OfferedTool, OfficeAnswer } from '../runtime/connections';
import type { WorkerTool } from './registry';

/** A tool of a connection as a worker gets it; the office makes the call. */
export function createConnectionTool(
  { id, connection, definition }: OfferedTool,
  call: (
    args: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<string | OfficeAnswer>
): WorkerTool {
  return createTool({
    id,
    description: `(${connection}) ${definition.description}`,
    inputSchema: definition.inputSchema,
    execute: (args, context) =>
      call(args as Record<string, unknown>, context?.abortSignal),
  }) as unknown as WorkerTool;
}
