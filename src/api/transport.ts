/**
 * How the generated client reaches the daemon: `fetch` with a deadline, over
 * HTTP, HTTPS with a pinned certificate, or the local Unix socket.
 */
import { buildConnector, Agent, fetch as undiciFetch } from 'undici';
import type { TLSSocket } from 'tls';
import { DaemonClientOptions, resolveTarget, Target } from './target';

const API = '/api/v1';

/** How long a request may take unless it says otherwise. */
export const DEFAULT_TIMEOUT_MS = 60_000;

/** The most items one page may hold. */
const PAGE_SIZE = 200;

export interface RequestOptions {
  timeoutMs?: number | undefined;
  /** Refuse the change if the resource is no longer at this `ETag`. */
  ifMatch?: string | undefined;
  /**
   * Told the `ETag` of a successful answer, if it has one: the version to
   * pass as `ifMatch`, so that a change applies only to what was read.
   */
  onVersion?: ((etag: string | undefined) => void) | undefined;
}

interface Request extends RequestOptions {
  query?: object | undefined;
  body?: unknown;
}

/** An error the daemon answered with. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The API's error code, e.g. `invalid_transition`. */
    readonly code?: string | undefined
  ) {
    super(message);
    this.name = 'ApiRequestError';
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
function reasonFor(error: unknown): string {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) {
    current = current.cause;
  }
  if (!(current instanceof Error)) return String(current);
  return current.message !== ''
    ? current.message
    : ((current as NodeJS.ErrnoException).code ?? current.name);
}

/**
 * Hands a connection over only once its certificate is the pinned one, so
 * that nothing, the token included, reaches anyone else.
 */
function pinned(fingerprint: string): buildConnector.connector {
  const connect = buildConnector({
    // The fingerprint is checked instead of a chain of authorities
    rejectUnauthorized: false,
    // A resumed session shows no certificate to check
    maxCachedSessions: 0,
  });
  return (options, callback) => {
    connect(options, (error, socket) => {
      if (error !== null) {
        callback(error, null);
        return;
      }
      const presented = (socket as TLSSocket).getPeerCertificate()
        .fingerprint256;
      if (presented === fingerprint) {
        callback(null, socket);
        return;
      }
      socket.destroy();
      callback(
        new Error(
          `The daemon's certificate is not the pinned one: its fingerprint is ${presented}`
        ),
        null
      );
    });
  };
}

const agents = new Map<string, Agent>();

/** One connection pool per way of connecting. */
function agentFor({ socketPath, fingerprint }: Target): Agent {
  const key = `${socketPath ?? ''}|${fingerprint ?? ''}`;
  let agent = agents.get(key);
  if (agent === undefined) {
    agent = new Agent({
      connect:
        socketPath !== undefined
          ? { socketPath }
          : fingerprint !== undefined
            ? pinned(fingerprint)
            : {},
    });
    agents.set(key, agent);
  }
  return agent;
}

function urlOf(target: Target, path: string, query: object = {}): string {
  const host = target.host.includes(':') ? `[${target.host}]` : target.host;
  // Over the Unix socket there is no port to name in the Host header
  const origin =
    target.socketPath === undefined
      ? `${target.secure ? 'https' : 'http'}://${host}:${target.port}`
      : 'http://localhost';
  const url = new URL(`${origin}${API}${path}`);
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(name, String(value));
  }
  return url.href;
}

export class Transport {
  constructor(private readonly options: DaemonClientOptions = {}) {}

  /** Looked up for each request: a starting daemon records where it is. */
  target(): Target {
    return resolveTarget(this.options);
  }

  /** Whether the daemon runs on this machine. */
  get isLocal(): boolean {
    return this.target().local;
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
    }: Request = {}
  ): Promise<T> {
    const target = this.target();
    let status: number;
    let text: string;
    let etag: string | undefined;
    try {
      const response = await undiciFetch(urlOf(target, path, query), {
        method,
        headers: {
          // Without it `/events` would answer with its endless stream
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(target.token === undefined
            ? {}
            : { authorization: `Bearer ${target.token}` }),
          ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // A redirect would take the token somewhere else
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        dispatcher: agentFor(target),
      });
      status = response.status;
      etag = response.headers.get('etag') ?? undefined;
      text = await response.text();
    } catch (error) {
      const where = target.socketPath ?? `${target.host}:${target.port}`;
      const reason =
        (error as Error).name === 'TimeoutError'
          ? `no answer within ${timeoutMs / 1000}s`
          : reasonFor(error);
      throw new UnreachableError(
        `Can't reach the daemon at ${where}: ${reason}`,
        error
      );
    }
    let data: unknown;
    try {
      data = JSON.parse(text === '' ? '{}' : text);
    } catch {
      throw new ApiRequestError(
        `HTTP ${status}, and not the API's answer: ${text.slice(0, 200)}`,
        status
      );
    }
    if (status >= 200 && status < 300) {
      onVersion?.(etag);
      return data as T;
    }
    const { error } = data as {
      error?: { code?: string; message?: string };
    };
    throw new ApiRequestError(
      error?.message ?? `HTTP ${status}`,
      status,
      error?.code
    );
  }
}

interface Page<T> {
  items: T[];
  nextCursor?: string | undefined;
}

/** Every item of a list, page by page. */
export async function allPages<T>(
  page: (query: {
    limit: number;
    cursor?: string | undefined;
  }) => Promise<Page<T>>
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const found = await page({ limit: PAGE_SIZE, cursor });
    items.push(...found.items);
    cursor = found.nextCursor;
  } while (cursor !== undefined);
  return items;
}
