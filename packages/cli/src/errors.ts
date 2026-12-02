/** What a failed command exits with, and how it says why. */
import { ApiRequestError, UnreachableError } from './api/client';
import { ConflictError, NotFoundError } from '@ai-office/core/errors';

export const EXIT = {
  ok: 0,
  /** Wrong usage, and anything without a code of its own. */
  usage: 1,
  unreachable: 2,
  notFound: 3,
  notAllowed: 4,
  /** Conflict, or the resource is not in a state for this. */
  conflict: 5,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** The command was asked for in a way that can't work. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

const STATUS_EXITS: Record<number, ExitCode> = {
  401: EXIT.notAllowed,
  403: EXIT.notAllowed,
  404: EXIT.notFound,
  409: EXIT.conflict,
  412: EXIT.conflict,
  422: EXIT.conflict,
};

export function exitCodeOf(error: unknown): ExitCode {
  if (error instanceof UnreachableError) return EXIT.unreachable;
  if (error instanceof ApiRequestError) {
    return STATUS_EXITS[error.status] ?? EXIT.usage;
  }
  if (error instanceof NotFoundError) return EXIT.notFound;
  if (error instanceof ConflictError) return EXIT.conflict;
  return EXIT.usage;
}

/** The error as `--json` prints it: the shape the API answers with. */
export function errorShape(error: unknown): {
  error: { code: string; message: string; status?: number | undefined };
} {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof ApiRequestError) {
    return {
      error: {
        code: error.code ?? 'http_error',
        message,
        status: error.status,
      },
    };
  }
  const codes: [new (...args: never[]) => Error, string][] = [
    [UnreachableError as never, 'unreachable'],
    [NotFoundError as never, 'not_found'],
    [ConflictError as never, 'conflict'],
    [UsageError as never, 'usage'],
  ];
  const code = codes.find(([type]) => error instanceof type)?.[1] ?? 'error';
  return { error: { code, message } };
}
