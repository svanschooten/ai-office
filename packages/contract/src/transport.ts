/**
 * What every client of the API shares, whatever carries its requests: the
 * request and error types, the stream parser and a base class the generated
 * client extends. A client supplies `request` and `stream`.
 */

/** The most items one page may hold. */
const PAGE_SIZE = 200;

export interface RequestOptions {
  timeoutMs?: number | undefined;
  /**
   * Cancels the request. Its reason is thrown as it is, so a caller that
   * gave up can tell that from a daemon that didn't answer.
   */
  signal?: AbortSignal | undefined;
  /** Refuse the change if the resource is no longer at this `ETag`. */
  ifMatch?: string | undefined;
  /**
   * Told the `ETag` of a successful answer, if it has one: the version to
   * pass as `ifMatch`, so that a change applies only to what was read.
   */
  onVersion?: ((etag: string | undefined) => void) | undefined;
}

export interface ApiRequest extends RequestOptions {
  query?: object | undefined;
  body?: unknown;
  /** The route as `openapi.json` names it, e.g. `/projects/{id}/plan`. */
  route?: string | undefined;
}

/** What an error is about: a field, or what still uses something. */
export interface ApiErrorDetail {
  path: string;
  message: string;
}

/** An error the daemon answered with. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The API's error code, e.g. `invalid_transition`. */
    readonly code?: string | undefined,
    /** What it is about, when the API says: e.g. the invalid fields. */
    readonly details: readonly ApiErrorDetail[] = []
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** An answer that came back, but isn't what the API promises. */
export class InvalidAnswerError extends Error {
  constructor(
    message: string,
    readonly method: string,
    readonly path: string,
    /** The route as `openapi.json` names it, if the request said. */
    readonly route: string | undefined,
    override readonly cause?: unknown
  ) {
    super(message);
    this.name = 'InvalidAnswerError';
  }
}

/** No answer: not running, not reachable, too slow or not who we expect. */
export class UnreachableError extends Error {
  constructor(
    message: string,
    override readonly cause?: unknown
  ) {
    super(message);
    this.name = 'UnreachableError';
  }
}

/** Why a `fetch` failed: its own message only says that it did. */
export function reasonFor(error: unknown): string {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) {
    current = current.cause;
  }
  if (!(current instanceof Error)) return String(current);
  return current.message !== ''
    ? current.message
    : ((current as { code?: string }).code ?? current.name);
}

/** The error an answer that is no success stands for. */
export function answerError(status: number, text: string): ApiRequestError {
  try {
    const { error } = JSON.parse(text) as {
      error?: { code?: string; message?: string; details?: unknown };
    };
    if (error?.message !== undefined) {
      const details = Array.isArray(error.details)
        ? error.details.flatMap((d: unknown) =>
            typeof d === 'object' &&
            d !== null &&
            typeof (d as ApiErrorDetail).path === 'string' &&
            typeof (d as ApiErrorDetail).message === 'string'
              ? [
                  {
                    path: (d as ApiErrorDetail).path,
                    message: (d as ApiErrorDetail).message,
                  },
                ]
              : []
          )
        : [];
      return new ApiRequestError(error.message, status, error.code, details);
    }
  } catch {
    // Not the API's answer: a proxy's, say
  }
  return new ApiRequestError(
    `HTTP ${status}, and not the API's answer: ${text.slice(0, 200)}`,
    status
  );
}

/** One block of the stream: an event, or just the place to resume from. */
export interface StreamFrame {
  id?: number | undefined;
  /** The event as JSON. */
  data?: string | undefined;
}

/** Cuts server-sent events out of text arriving in pieces. */
export class FrameParser {
  private rest = '';
  private frame: StreamFrame = {};

  push(text: string): StreamFrame[] {
    const lines = (this.rest + text).split('\n');
    this.rest = lines.pop()!;
    const frames: StreamFrame[] = [];
    for (const raw of lines) {
      const line = raw.replace(/\r$/, '');
      if (line === '') {
        if (this.frame.id !== undefined || this.frame.data !== undefined) {
          frames.push(this.frame);
        }
        this.frame = {};
      } else if (line.startsWith('id:')) {
        this.frame.id = Number(line.slice(3).trim());
      } else if (line.startsWith('data:')) {
        this.frame.data = line.slice(5).trimStart();
      }
    }
    return frames;
  }
}

interface Page<T> {
  items: T[];
  nextCursor?: string | undefined;
}

/** Every item of a list, page by page; with `max`, no more than that. */
export async function allPages<T>(
  page: (query: {
    limit: number;
    cursor?: string | undefined;
  }) => Promise<Page<T>>,
  options: {
    /** Stop once this many are in; the first `max` are returned. */
    max?: number | undefined;
  } = {}
): Promise<T[]> {
  const max = options.max ?? Infinity;
  if (max <= 0) return [];
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const limit = Math.min(PAGE_SIZE, max - items.length);
    const found = await page({ limit, cursor });
    items.push(...found.items);
    cursor = found.nextCursor;
  } while (cursor !== undefined && items.length < max);
  return items.slice(0, max);
}

/** The base of the generated client: how a request is made is left open. */
export abstract class ApiTransport {
  protected abstract request<T>(
    method: string,
    path: string,
    request?: ApiRequest
  ): Promise<T>;

  /** Follow the server-sent events of `GET /events` until `signal` aborts. */
  abstract stream(
    query: object,
    signal: AbortSignal
  ): AsyncGenerator<StreamFrame>;
}
