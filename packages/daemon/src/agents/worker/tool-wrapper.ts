/**
 * What happens around every tool a worker runs: it is refused once the
 * worker is terminated or its turn is stopped, its file writes are checked
 * and noted, it is logged and recorded as a `tool.call` event, and the turn
 * waits for it before it ends.
 */
import { Logger } from '@ai-office/core/logger';

/** What the wrapper asks of the worker whose tools it wraps. */
export interface ToolWrapperContext {
  /** The worker's name, for logs. */
  name(): string;
  terminated(): boolean;
  /** Aborted when the running turn must stop. */
  signal(): AbortSignal | undefined;
  /** Refuse a write that rewrites a file once too often this turn. */
  checkWrite(file: string): void;
  /** Remember a file a tool read or wrote, for the turn and the board. */
  noteFile(toolId: string, file: string, rewrite: boolean): Promise<void>;
  /** A tool is about to run: counted, so a model call knows it had effects. */
  started(): void;
  /** The run of a tool, which the turn waits for before it ends. */
  track<T>(run: Promise<T>): Promise<T>;
  /** Record the call as a `tool.call` event. */
  recordCall(data: {
    tool: string;
    durationMs: number;
    ok: boolean;
    error?: string;
  }): void;
}

/** The tools, each wrapped; their names and everything else stay. */
export function wrapTools(
  rawTools: Record<string, unknown>,
  ctx: ToolWrapperContext
) {
  const wrappedTools: Record<string, any> = {};
  for (const [toolId, tool] of Object.entries(rawTools)) {
    const originalExecute = (tool as any).execute;
    wrappedTools[toolId] = {
      ...(tool as object),
      execute: async (args: any, context: any) => {
        const name = ctx.name();
        Logger.info(`Worker ${name} is using tool: ${toolId}`);
        Logger.debug(`Worker ${name} tool ${toolId} arguments`, {
          args,
        });
        const started = Date.now();
        try {
          if (ctx.terminated()) {
            throw new Error(`Worker ${name} is terminated`);
          }
          const signal: AbortSignal | undefined =
            ctx.signal() ?? context?.abortSignal;
          signal?.throwIfAborted();
          if (!originalExecute) {
            throw new Error(`Tool ${toolId} has no execute function`);
          }
          const file: unknown = args?.path;
          // Appending adds to a file; replacing it again and again loops
          const rewrite = toolId === 'write_file' && args?.mode !== 'append';
          if (rewrite && typeof file === 'string') {
            ctx.checkWrite(file);
          }
          ctx.started();
          const result = await ctx.track(
            Promise.resolve(
              originalExecute(args, { ...context, abortSignal: signal })
            )
          );
          if (typeof file === 'string') {
            await ctx.noteFile(toolId, file, rewrite);
          }
          Logger.debug(`Worker ${name} tool ${toolId} completed successfully`);
          ctx.recordCall({
            tool: toolId,
            durationMs: Date.now() - started,
            ok: true,
          });
          return result;
        } catch (error: any) {
          ctx.recordCall({
            tool: toolId,
            durationMs: Date.now() - started,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
          const errorDetails: any = {
            message: error instanceof Error ? error.message : String(error),
            name: error instanceof Error ? error.name : 'Error',
          };

          if (error instanceof Error && error.stack) {
            errorDetails.stack = error.stack;
          }

          // Capture any other properties
          if (error && typeof error === 'object') {
            for (const key of Object.getOwnPropertyNames(error)) {
              if (!['message', 'stack', 'name'].includes(key)) {
                const value = error[key];
                if (value instanceof Error) {
                  errorDetails[key] = {
                    message: value.message,
                    name: value.name,
                    stack: value.stack,
                  };
                } else {
                  errorDetails[key] = value;
                }
              }
            }
          }

          Logger.error(`Worker ${name} tool ${toolId} failed`, {
            error: errorDetails,
          });
          throw error;
        }
      },
    };
  }
  return wrappedTools;
}
