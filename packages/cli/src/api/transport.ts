/**
 * How the CLI reaches the daemon: the contract's `FetchApiClient`, connected
 * by undici over HTTP, HTTPS with a pinned certificate, or the local Unix
 * socket. Requests, errors and the event stream are the contract's.
 */
import { buildConnector, Agent, fetch as undiciFetch } from 'undici';
import type { TLSSocket } from 'tls';
import {
  Connection,
  FetchAnswer,
  FetchApiClient,
} from '@svanschooten/ai-office-contract';
import { DaemonClientOptions, resolveTarget, Target } from './target';

/**
 * Hands a connection over only once its certificate is the pinned one, so
 * that nothing, the token included, reaches anyone else.
 */
function pinned(fingerprint: string): buildConnector.connector {
  // The fingerprint is checked instead of a chain of authorities
  // nosemgrep: bypass-tls-verification
  const connect = buildConnector({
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
function agentFor({
  socketPath,
  fingerprint,
}: Pick<Target, 'socketPath' | 'fingerprint'>): Agent {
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

/** Get something from a server that isn't the daemon; sends no token. */
export function fetchFrom(
  url: string,
  fingerprint: string | undefined,
  timeoutMs: number
) {
  return undiciFetch(url, {
    dispatcher: agentFor({ fingerprint }),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function authorization(target: Target): Record<string, string> {
  return target.token === undefined
    ? {}
    : { authorization: `Bearer ${target.token}` };
}

function originOf(target: Target): string {
  // Over the Unix socket there is no port to name in the Host header
  if (target.socketPath !== undefined) return 'http://localhost';
  const host = target.host.includes(':') ? `[${target.host}]` : target.host;
  return `${target.secure ? 'https' : 'http'}://${host}:${target.port}`;
}

/** The contract's client over Node's `fetch`: HTTP, pinned HTTPS or the Unix socket. */
export class DaemonApiClient extends FetchApiClient {
  constructor(private readonly options: DaemonClientOptions = {}) {
    super();
  }

  /** Looked up for each request: a starting daemon records where it is. */
  target(): Target {
    return resolveTarget(this.options);
  }

  /** Whether the daemon runs on this machine. */
  get isLocal(): boolean {
    return this.target().local;
  }

  protected override connection(): Connection {
    const target = this.target();
    const dispatcher = agentFor(target);
    return {
      origin: originOf(target),
      headers: authorization(target),
      where: target.socketPath ?? `${target.host}:${target.port}`,
      fetch: (url, init) =>
        undiciFetch(url, { ...init, dispatcher }) as Promise<FetchAnswer>,
    };
  }
}
