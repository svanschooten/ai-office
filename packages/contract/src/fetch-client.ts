/**
 * The generated client carried by `fetch`: what every client that speaks
 * HTTP shares, in a browser or in Node. A client only says where the daemon
 * is and, if it must, how to connect to it.
 */
import { ApiClient } from './client';
import {
  ApiRequest,
  answerError,
  FrameParser,
  InvalidAnswerError,
  reasonFor,
  StreamFrame,
  UnreachableError,
} from './transport';

const API = '/api/v1';

/** How long a request may take unless it says otherwise. */
const DEFAULT_TIMEOUT_MS = 60_000;

/** The server pings every 15 seconds. */
const SILENCE_MS = 45_000;

/** What the client hands to `fetch`. */
export interface FetchInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  redirect: 'error';
  signal: AbortSignal;
}

/** What the client needs of an answer: the part of `Response` it reads. */
export interface FetchAnswer {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  body: {
    getReader(): {
      read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
      cancel(reason?: unknown): Promise<void>;
    };
  } | null;
}

/** Where one request goes, and how. */
export interface Connection {
  /** Scheme, host and port, e.g. `https://office:5300`; `''` for this page's own. */
  origin: string;
  /** Sent with every request, such as `authorization`. */
  headers?: Record<string, string> | undefined;
  /** The daemon as errors name it; the origin by default. */
  where?: string | undefined;
  /** `fetch` by default; Node passes one that pins a certificate, say. */
  fetch?: ((url: string, init: FetchInit) => Promise<FetchAnswer>) | undefined;
}

export interface FetchClientOptions {
  /** `''` (the default) for the origin the page came from. */
  baseUrl?: string | undefined;
  /**
   * Headers for each request. A browser signed in with the session cookie
   * sends `x-requested-with`; another client sends its token as
   * `authorization: Bearer …`.
   */
  headers?: (() => Record<string, string>) | undefined;
  /**
   * Checks each successful answer before it is returned, and throws if it
   * isn't what the request should give, say with a schema. What it throws
   * becomes the cause of an `InvalidAnswerError`. Nothing is checked
   * without it.
   */
  validate?: AnswerCheck | undefined;
}

/** Throws if `answer` isn't what `method` on `path` should give. */
export type AnswerCheck = (
  answer: unknown,
  request: { method: string; path: string }
) => void;

/**
 * The API over `fetch`. Override `connection` to choose where each request
 * goes and how it connects.
 */
export class FetchApiClient extends ApiClient {
  constructor(private readonly fetchOptions: FetchClientOptions = {}) {
    super();
  }

  /** Looked up once for each request. */
  protected connection(): Connection {
    return {
      origin: this.fetchOptions.baseUrl ?? '',
      headers: this.fetchOptions.headers?.(),
    };
  }

  /**
   * Follow the server-sent events of `GET /events` until the connection ends
   * or `signal` is aborted. A stream that says nothing for too long, not even
   * a ping, counts as lost.
   */
  async *stream(
    query: object,
    signal: AbortSignal,
    silenceMs = SILENCE_MS
  ): AsyncGenerator<StreamFrame> {
    const connection = this.connection();
    const silent = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () => silent.abort(new Error('the stream went silent')),
        silenceMs
      );
    };
    heard();
    try {
      let response: FetchAnswer;
      try {
        response = await send(connection, urlOf(connection, '/events', query), {
          method: 'GET',
          headers: {
            accept: 'text/event-stream',
            ...connection.headers,
          },
          redirect: 'error',
          signal: AbortSignal.any([signal, silent.signal]),
        });
      } catch (error) {
        throw unreachable(connection, reasonFor(error), error);
      }
      if (!response.ok || response.body === null) {
        throw answerError(response.status, await response.text());
      }
      const reader = response.body.getReader();
      try {
        const parser = new FrameParser();
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          heard();
          yield* parser.push(decoder.decode(value, { stream: true }));
        }
      } catch (error) {
        throw unreachable(connection, reasonFor(error), error);
      } finally {
        // Ends the connection when the caller stops listening early
        reader.cancel().catch(() => undefined);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  protected async request<T>(
    method: string,
    path: string,
    {
      query,
      body,
      timeoutMs = DEFAULT_TIMEOUT_MS,
      ifMatch,
      onVersion,
      signal,
    }: ApiRequest = {}
  ): Promise<T> {
    const connection = this.connection();
    let status: number;
    let text: string;
    let etag: string | undefined;
    try {
      const response = await send(connection, urlOf(connection, path, query), {
        method,
        headers: {
          // Without it `/events` would answer with its endless stream
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...connection.headers,
          ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // A redirect would take the token somewhere else
        redirect: 'error',
        signal:
          signal === undefined
            ? AbortSignal.timeout(timeoutMs)
            : AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
      status = response.status;
      etag = response.headers.get('etag') ?? undefined;
      text = await response.text();
    } catch (error) {
      // The caller gave up: not the daemon's doing
      if (signal?.aborted === true) throw signal.reason;
      const reason =
        (error as Error).name === 'TimeoutError'
          ? `no answer within ${timeoutMs / 1000}s`
          : reasonFor(error);
      throw unreachable(connection, reason, error);
    }
    if (status < 200 || status >= 300) throw answerError(status, text);
    let data: unknown;
    try {
      data = JSON.parse(text === '' ? '{}' : text);
    } catch {
      throw answerError(status, text);
    }
    this.check(data, method, path);
    onVersion?.(etag);
    return data as T;
  }

  /** Runs the `validate` option, if there is one, on a successful answer. */
  protected check(answer: unknown, method: string, path: string): void {
    const validate = this.fetchOptions.validate;
    if (validate === undefined) return;
    try {
      validate(answer, { method, path });
    } catch (error) {
      throw new InvalidAnswerError(
        `The daemon's answer to ${method} ${path} isn't what the API promises: ${reasonFor(error)}`,
        method,
        path,
        error
      );
    }
  }
}

function send(
  connection: Connection,
  url: string,
  init: FetchInit
): Promise<FetchAnswer> {
  return connection.fetch !== undefined
    ? connection.fetch(url, init)
    : fetch(url, init);
}

function urlOf(connection: Connection, path: string, query: object = {}) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) params.set(name, String(value));
  }
  const search = params.toString();
  return `${connection.origin}${API}${path}${search === '' ? '' : `?${search}`}`;
}

function unreachable(connection: Connection, reason: string, cause: unknown) {
  const where =
    connection.where ??
    (connection.origin === '' ? 'this origin' : connection.origin);
  return new UnreachableError(
    `Can't reach the daemon at ${where}: ${reason}`,
    cause
  );
}
