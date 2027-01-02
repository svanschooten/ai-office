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

/** A body that is sent as it is. */
const isFile = (body: unknown): body is Uint8Array<ArrayBuffer> | Blob =>
  body instanceof Uint8Array || body instanceof Blob;

/** How long a request may take unless it says otherwise. */
const DEFAULT_TIMEOUT_MS = 60_000;

/** The server pings every 15 seconds. */
const SILENCE_MS = 45_000;

/** What the client hands to `fetch`. */
export interface FetchInit {
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array<ArrayBuffer> | Blob;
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
   * becomes the cause of an `InvalidAnswerError`. What it returns, if not
   * `undefined`, is the answer the caller gets: a schema's parsed value,
   * with its defaults and transforms. Nothing is checked without it.
   */
  validate?: AnswerCheck | undefined;
}

/** The request an answer is checked for. */
export interface CheckedRequest {
  method: string;
  /** As sent, e.g. `/projects/p_1/plan`. */
  path: string;
  /**
   * As `openapi.json` names it, e.g. `/projects/{id}/plan`: the key to
   * look a schema up by. Every method of the generated client gives it.
   */
  route: string | undefined;
}

/**
 * Throws if `answer` isn't what the request should give; returns the answer
 * to use, or `undefined` to keep it as it came. An empty answer (a 204,
 * say) is `undefined`.
 */
export type AnswerCheck = (answer: unknown, request: CheckedRequest) => unknown;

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
    const ended = AbortSignal.any([signal, silent.signal]);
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
          signal: ended,
        });
      } catch (error) {
        // The caller stopped listening: not the daemon's doing
        if (signal.aborted) throw signal.reason;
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
          const { done, value } = await orAborted(ended, reader.read());
          if (done) break;
          heard();
          yield* parser.push(decoder.decode(value, { stream: true }));
        }
      } catch (error) {
        if (signal.aborted) throw signal.reason;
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
      route,
    }: ApiRequest = {}
  ): Promise<T> {
    const connection = this.connection();
    let status: number;
    let text: string;
    let etag: string | undefined;
    const limit =
      signal === undefined
        ? AbortSignal.timeout(timeoutMs)
        : AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    try {
      const response = await send(connection, urlOf(connection, path, query), {
        method,
        headers: {
          // Without it `/events` would answer with its endless stream
          accept: 'application/json',
          ...(body === undefined
            ? {}
            : {
                'content-type': isFile(body)
                  ? 'application/octet-stream'
                  : 'application/json',
              }),
          ...connection.headers,
          ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
        },
        ...(body === undefined
          ? {}
          : { body: isFile(body) ? body : JSON.stringify(body) }),
        // A redirect would take the token somewhere else
        redirect: 'error',
        signal: limit,
      });
      status = response.status;
      etag = response.headers.get('etag') ?? undefined;
      text = await orAborted(limit, response.text());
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
    if (text !== '') {
      try {
        data = JSON.parse(text);
      } catch {
        throw answerError(status, text);
      }
    }
    const checked = this.check(data, { method, path, route });
    onVersion?.(etag);
    // An empty answer is `{}` to a caller unless the check made it something
    return (text === '' && checked === undefined ? {} : checked) as T;
  }

  /**
   * Runs the `validate` option, if there is one, on a successful answer, and
   * gives the answer to return.
   */
  protected check(answer: unknown, request: CheckedRequest): unknown {
    const validate = this.fetchOptions.validate;
    if (validate === undefined) return answer;
    const { method, path, route } = request;
    let checked: unknown;
    try {
      checked = validate(answer, request);
    } catch (error) {
      throw new InvalidAnswerError(
        `The daemon's answer to ${method} ${path} isn't what the API promises: ${reasonFor(error)}`,
        method,
        path,
        route,
        error
      );
    }
    return checked === undefined ? answer : checked;
  }
}

/**
 * What is read of an answer, or the reason of `signal` once it aborts: Node's
 * own `fetch` can lose its signal when the headers are in.
 */
function orAborted<T>(signal: AbortSignal, reading: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason as Error);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    void reading
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', stop));
  });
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
