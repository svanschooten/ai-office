/** Which daemon the client talks to, and with what. */
import {
  contextToken,
  ContextStore,
  normalizeFingerprint,
} from '@svanschooten/ai-office-core/contexts';
import {
  credentialsFile,
  readCredentials,
} from '@svanschooten/ai-office-core/credentials';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
import { ConfigurationError } from '@svanschooten/ai-office-core/errors';

export interface DaemonClientOptions {
  /** The daemon's address, e.g. `https://host:5300`. */
  url?: string | undefined;
  /** Or just its host and port, over plain HTTP. */
  host?: string | undefined;
  port?: number | undefined;
  /** The access token to send, to whichever daemon is used. */
  token?: string | undefined;
  /**
   * The token the environment gives (`AI_OFFICE_TOKEN`): for an address the
   * environment gives, or this machine's daemon. Never sent to a context,
   * which names its own token: it may belong to another daemon.
   */
  envToken?: string | undefined;
  /** The TLS certificate to expect, instead of one a public CA signed. */
  fingerprint?: string | undefined;
  /** Talk to a local daemon over its Unix socket instead. */
  socketPath?: string | undefined;
  /** Where a local daemon's token is, if none is given. */
  credentialsFile?: string | undefined;
  /**
   * The office home: without an address, its current context and then the
   * running daemon's own record of where it listens are used.
   */
  home?: string | undefined;
  /** The context to use instead of the current one. */
  context?: string | undefined;
  /** Where a context's `token_env` is looked up. */
  env?: NodeJS.ProcessEnv | undefined;
}

export interface Target {
  secure: boolean;
  host: string;
  port: number;
  socketPath?: string | undefined;
  token?: string | undefined;
  fingerprint?: string | undefined;
  /** Whether the daemon runs on this machine. */
  local: boolean;
}

const LOOPBACK = /^(localhost|::1|127(\.\d{1,3}){3})$/;

function fromUrl(url: string): Pick<Target, 'secure' | 'host' | 'port'> {
  const parsed = URL.parse(url);
  if (parsed === null || !/^https?:$/.test(parsed.protocol)) {
    throw new ConfigurationError(`Not an http or https URL: ${url}`);
  }
  if (parsed.pathname !== '/' || parsed.username !== '') {
    throw new ConfigurationError(
      `The daemon's URL is only a scheme, host and port: ${url}`
    );
  }
  const secure = parsed.protocol === 'https:';
  return {
    secure,
    host: parsed.hostname.replace(/^\[|\]$/g, ''),
    port: parsed.port === '' ? (secure ? 443 : 80) : Number(parsed.port),
  };
}

export function resolveTarget(options: DaemonClientOptions): Target {
  const port = options.port ?? 5300;
  const givenToken = options.token ?? options.envToken;
  if (options.socketPath !== undefined) {
    return {
      secure: false,
      host: 'localhost',
      port,
      socketPath: options.socketPath,
      local: true,
    };
  }

  /** The token a daemon on this machine wrote: never for another one. */
  const ownToken = () =>
    readCredentials(options.credentialsFile ?? credentialsFile(options.home));
  const complete = (
    address: Pick<Target, 'secure' | 'host' | 'port'>,
    fingerprint: string | undefined,
    token: string | undefined,
    local = LOOPBACK.test(address.host)
  ): Target => {
    if (fingerprint !== undefined && !address.secure) {
      throw new ConfigurationError('Only an https URL has a fingerprint');
    }
    return {
      ...address,
      fingerprint:
        fingerprint === undefined
          ? undefined
          : normalizeFingerprint(fingerprint),
      token: token ?? (local ? ownToken() : undefined),
      local,
    };
  };

  if (options.url !== undefined) {
    return complete(fromUrl(options.url), options.fingerprint, givenToken);
  }
  if (options.host !== undefined) {
    const host = options.host.replace(/^\[|\]$/g, '');
    return complete(
      { secure: false, host, port },
      options.fingerprint,
      givenToken
    );
  }
  if (options.home !== undefined) {
    const store = new ContextStore(options.home);
    const context =
      options.context === undefined
        ? store.current()
        : store.get(options.context);
    if (context !== undefined) {
      // A context's token goes to its address and nowhere else
      const address = fromUrl(context.url);
      // Not `local`, even on a loopback address: it may be a tunnel
      return {
        ...complete(address, context.fingerprint, undefined, false),
        token: options.token ?? contextToken(context, options.env),
      };
    }
    const endpoint = readEndpoint(options.home);
    if (endpoint !== undefined) {
      const address = fromUrl(endpoint.url);
      // Our own daemon, if it proves it with its certificate or can only be
      // on this machine
      if (endpoint.fingerprint !== undefined || LOOPBACK.test(address.host)) {
        return complete(
          { ...address, port: options.port ?? address.port },
          endpoint.fingerprint,
          givenToken,
          true
        );
      }
    }
  }
  return complete(
    { secure: false, host: '127.0.0.1', port },
    options.fingerprint,
    givenToken
  );
}
