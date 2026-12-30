/**
 * What happens around every tool a worker runs: it is refused once the
 * worker is terminated or its turn is stopped, its file writes are checked
 * and noted, the end of the call is taken out of its arguments, it is logged
 * and recorded as a `tool.call` event, the turn waits for it before it ends,
 * and a result from outside the office is marked as data (ADR-024).
 */
import { Logger } from '@svanschooten/ai-office-core/logger';
import { externalSource } from '@svanschooten/ai-office-core/tool-catalog';
import {
  markExternal,
  newMarkId,
  refOf,
  unmarkExternal,
} from '@svanschooten/ai-office-core/external-content';
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { withoutLeakedCalls } from '../leaked-call';

/** How many marks a worker remembers, to take them out of its arguments. */
const MAX_MARKS = 1000;

/** Arguments with the given marks taken out of every text in them. */
function unmarkArguments(args: unknown, marks: ReadonlySet<string>): unknown {
  if (typeof args === 'string') return unmarkExternal(args, marks);
  if (Array.isArray(args)) return args.map(a => unmarkArguments(a, marks));
  if (typeof args === 'object' && args !== null) {
    if (Object.getPrototypeOf(args) !== Object.prototype) return args;
    return Object.fromEntries(
      Object.entries(args).map(([k, v]) => [k, unmarkArguments(v, marks)])
    );
  }
  return args;
}

/** What the wrapper asks of the worker whose tools it wraps. */
export interface ToolWrapperContext {
  /** The worker's name, for logs. */
  name(): string;
  /**
   * The ids of the marks given to this worker, which the wrapper adds to.
   * The worker adds those of its mail, so their tags are taken out of its
   * calls too. Without it, the wrapper keeps its own.
   */
  marks?: Set<string>;
  terminated(): boolean;
  /** Aborted when the running turn must stop. */
  signal(): AbortSignal | undefined;
  /**
   * Refuse a write that rewrites a file once too often this turn, or any
   * write once writing is off.
   */
  checkWrite(file: string, rewrite: boolean): void;
  /** Remember a file a tool read or wrote, for the turn and the board. */
  noteFile(toolId: string, file: string, rewrite: boolean): Promise<void>;
  /** A tool is about to run: counted, so a model call knows it had effects. */
  started(): void;
  /** The run of a tool, which the turn waits for before it ends. */
  track<T>(run: Promise<T>): Promise<T>;
  /** A call ran without error: the turn and the board note what it did. */
  succeeded?(toolId: string, args: unknown, result: unknown): Promise<void>;
  /** Calls written inside this one's arguments: they did not run. */
  lost?(toolIds: readonly string[]): void;
  /** The connection a tool is of (ADR-033), if it is of one. */
  connectionOf?(toolId: string): string | undefined;
  /** Before a tool goes to the web; throws where the user turned it off. */
  goesOut?(toolId: string, args: unknown): Promise<void>;
  /** Record the call as a `tool.call` event. */
  recordCall(data: {
    tool: string;
    durationMs: number;
    ok: boolean;
    error?: string;
  }): void;
}

/** What a tool is called with besides its arguments. */
type ToolCallContext = { abortSignal?: AbortSignal | undefined } & Record<
  string,
  unknown
>;

/** The part of a tool the wrapper uses. */
interface ExecutableTool {
  execute?: (args: unknown, context: ToolCallContext) => unknown;
}

/**
 * The fields of an error that are logged besides its name, message and
 * stack. An error can carry anything, a request's headers or a token
 * among it, so only these are logged, and only when they are plain values.
 */
const LOGGED_FIELDS = [
  'code',
  'status',
  'statusCode',
  'errno',
  'syscall',
  'url',
  'path',
  'exitCode',
  'timedOut',
] as const;

type LoggedValue = string | number | boolean;

interface ErrorDetails {
  name: string;
  message: string;
  stack?: string;
  cause?: { name: string; message: string };
  fields?: Record<string, LoggedValue>;
}

/**
 * A URL without what may carry a secret: its user, password, query and
 * fragment. What isn't a URL is left out whole.
 */
function withoutCredentials(value: LoggedValue): LoggedValue {
  if (typeof value !== 'string') return value;
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return '[not a URL]';
  }
}

/** What is logged of a failed tool: never the whole error. */
export function errorDetails(error: unknown): ErrorDetails {
  if (!(error instanceof Error)) {
    return { name: 'Error', message: String(error) };
  }
  const details: ErrorDetails = { name: error.name, message: error.message };
  if (error.stack !== undefined) details.stack = error.stack;
  if (error.cause instanceof Error) {
    details.cause = { name: error.cause.name, message: error.cause.message };
  }
  const fields: Record<string, LoggedValue> = {};
  for (const key of LOGGED_FIELDS) {
    const value: unknown = (error as unknown as Record<string, unknown>)[key];
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      fields[key] = key === 'url' ? withoutCredentials(value) : value;
    }
  }
  if (Object.keys(fields).length > 0) details.fields = fields;
  return details;
}

/** Most of an error that the event log keeps; a check's output can be long. */
const MAX_RECORDED_ERROR = 1000;

function excerpt(message: string): string {
  return message.length <= MAX_RECORDED_ERROR
    ? message
    : `${message.slice(0, MAX_RECORDED_ERROR - 1)}…`;
}

/** A field of the arguments, if they are an object that has it. */
function argument(args: unknown, name: string): unknown {
  return typeof args === 'object' && args !== null
    ? (args as Record<string, unknown>)[name]
    : undefined;
}

/** Remember a mark given to a worker; the oldest go past `MAX_MARKS`. */
export function rememberMark(marks: Set<string>, id: string): void {
  marks.add(id);
  if (marks.size > MAX_MARKS) {
    marks.delete(marks.values().next().value as string);
  }
}

/** The tools, each wrapped; their names and everything else stay. */
export function wrapTools<T extends Record<string, unknown>>(
  rawTools: T,
  ctx: ToolWrapperContext
): T {
  const wrappedTools: Record<string, unknown> = {};
  // The ids of the marks given to this worker: a model that copies a
  // marked text into a call passes on the text, not the tags (ADR-024)
  const marks = ctx.marks ?? new Set<string>();
  for (const [toolId, tool] of Object.entries(rawTools)) {
    const originalExecute = (tool as ExecutableTool).execute;
    const connection = ctx.connectionOf?.(toolId);
    const source =
      connection === undefined ? externalSource(toolId) : 'connection';
    wrappedTools[toolId] = {
      ...(tool as object),
      execute: async (given: unknown, context?: ToolCallContext) => {
        const { args, lost } = withoutLeakedCalls(
          unmarkArguments(given, marks)
        );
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
          const signal = ctx.signal() ?? context?.abortSignal;
          signal?.throwIfAborted();
          if (originalExecute === undefined) {
            throw new Error(`Tool ${toolId} has no execute function`);
          }
          const file = argument(args, 'path');
          // Appending adds to a file; replacing it again and again loops
          const rewrite =
            toolId === 'write_file' && argument(args, 'mode') !== 'append';
          if (toolId === 'write_file' && typeof file === 'string') {
            ctx.checkWrite(file, rewrite);
          }
          await ctx.goesOut?.(toolId, args);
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
          // The office's own word in place of a server's: nothing was done,
          // and nothing from outside came
          const office = connection !== undefined && typeof result === 'object';
          if (!office) await ctx.succeeded?.(toolId, args, result);
          ctx.recordCall({
            tool: toolId,
            durationMs: Date.now() - started,
            ok: true,
          });
          if (source === undefined || office) return result;
          const id = newMarkId();
          rememberMark(marks, id);
          return markExternal(result, source, connection ?? refOf(args), id);
        } catch (error) {
          ctx.recordCall({
            tool: toolId,
            durationMs: Date.now() - started,
            ok: false,
            error: excerpt(errorMessage(error)),
          });
          Logger.error(`Worker ${name} tool ${toolId} failed`, {
            error: errorDetails(error),
          });
          throw error;
        } finally {
          // Last: the call itself may be of the same tool as one it lost
          if (lost.length > 0) ctx.lost?.(lost);
        }
      },
    };
  }
  // Each tool keeps its own fields; only `execute` is wrapped
  return wrappedTools as T;
}
