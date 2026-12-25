import express, { Express, NextFunction, Request, Response } from 'express';
import * as http from 'http';
import * as https from 'https';
import type { AddressInfo } from 'net';
import { Logger } from '@ai-office/core/logger';
import { EventSink, NO_EVENTS } from '@ai-office/core/events';
import { BackendService } from '../runtime/backends/backend-service';
import { ApiError, errorBody, toApiError } from './errors';
import { hostGuard, hostHeaderName, isLoopbackAddress } from './guards';
import { buildOpenApi } from './openapi';
import { Audit, mountRoutes, Route } from './route';
import { apiRoutes, ApiDeps } from './routes';
import { cors, proxyOnly, securityHeaders, tokenThrottle } from './security';
import type { TlsMaterial } from './tls';
import { listenOnSocket } from './unix-socket';
import { ChangeSource, EventStreams, StreamOptions } from './stream/hub';
import { handleUpgrades } from './stream/upgrade';

/** Where every route lives. */
export const API_PREFIX = '/api/v1';

export interface HttpServerOptions {
  port?: number | undefined;
  /** Interface to bind; defaults to 127.0.0.1. */
  host?: string | undefined;
  /** Extra accepted Host header names. */
  allowedHosts?: readonly string[] | undefined;
  /** Folders a project's rootDirectory must be in; defaults to the home folder. */
  workspaceRoots?: readonly string[] | undefined;
  /** Folders a project may never be in, such as the office home; asked each time. */
  deniedRoots?: (() => readonly string[]) | undefined;
  /** A Unix socket to also listen on; whoever may open it is let in. */
  socketPath?: string | undefined;
  /** Addresses of a proxy that terminates TLS in front of the server. */
  trustedProxy?: readonly string[] | undefined;
  /**
   * Addresses whose `X-Forwarded-*` headers are believed, so that a client
   * is known by its own address; `trustedProxy` by default.
   */
  forwardedBy?: readonly string[] | undefined;
  /** Origins whose web pages may call the API. */
  corsOrigins?: readonly string[] | undefined;
  /** Most requests per token per minute; 0 for no limit. */
  rateLimitPerMinute?: number | undefined;
  /** How long a client may take to send a request. */
  requestTimeoutMs?: number | undefined;
}

/** The services the server is built on. */
export interface HttpServerDeps extends Omit<
  ApiDeps,
  'workspace' | 'events' | 'backendService' | 'streams' | 'corsOrigins'
> {
  /** Defaults to a service over `backends`. */
  backendService?: BackendService | undefined;
  /** Records api.mutation and config.updated; defaults to nowhere. */
  events?: EventSink | undefined;
  /** Announces new events to the live streams, which also look for them. */
  changes?: ChangeSource | undefined;
  /** How the live streams behave; the defaults suit a real office. */
  streaming?: Partial<StreamOptions> | undefined;
}

/**
 * Express-based HTTP server for the AI.Office daemon.
 * Provides an API for clients to interact with the office, projects, and workers.
 */
export class HttpServer {
  private app: Express;
  private server: http.Server | null = null;
  private socketServer: http.Server | null = null;
  private readonly streams: EventStreams;
  private port: number;
  private host: string;
  private options: HttpServerOptions;

  private deps: HttpServerDeps;

  constructor(deps: HttpServerDeps, options: HttpServerOptions = {}) {
    this.deps = deps;
    this.options = options;
    this.port = options.port ?? 5300;
    this.host = options.host ?? '127.0.0.1';
    this.app = express();
    this.streams = new EventStreams(
      deps.eventLog,
      deps.changes,
      deps.streaming
    );
    this.setupMiddleware();
    this.setupRoutes();
    this.setupErrorHandling();
  }

  /**
   * Set up Express middleware.
   */
  private setupMiddleware(): void {
    // Responses carry the version of their resource, where it has one
    this.app.set('etag', false);
    const proxies = this.options.trustedProxy ?? [];
    const forwarders = this.options.forwardedBy ?? proxies;
    if (forwarders.length > 0) this.app.set('trust proxy', [...forwarders]);
    this.app.disable('x-powered-by');
    const trusts = matcher(proxies);
    this.app.use(securityHeaders(trusts));
    if (proxies.length > 0) {
      this.app.use((req, res, next) =>
        // Over TLS of our own there is nothing to protect
        'encrypted' in req.socket ? next() : proxyOnly(trusts)(req, res, next)
      );
    }
    // The bound address is always an accepted name, so binding to a LAN IP works
    const bound = hostHeaderName(this.host);
    this.app.use(
      hostGuard(
        [
          ...(this.options.allowedHosts ?? []),
          ...(bound !== undefined ? [bound] : []),
        ],
        // The Host a proxy passes on names its own port, e.g. :8443
        req =>
          req.socket.remoteAddress !== undefined &&
          trusts(req.socket.remoteAddress, 0)
      )
    );
    this.app.use(cors(this.options.corsOrigins ?? []));
    this.app.get('/health', (_req: Request, res: Response) => {
      res.json({ status: 'ok' });
    });
  }

  /** Record a change asked for through the API as an `api.mutation` event. */
  private audit(): Audit {
    const events = this.deps.events ?? NO_EVENTS;
    return (change, projectId) => {
      events
        .emit({
          type: 'api.mutation',
          actor: 'api',
          ...(projectId === undefined ? {} : { projectId }),
          data: change,
        })
        .catch(error => {
          Logger.error('API Server: failed to record mutation', {
            error: error instanceof Error ? error.message : String(error),
          });
        });
    };
  }

  /**
   * Mount the declared routes under the API prefix.
   */
  private setupRoutes(): void {
    const { deps } = this;
    const { workspaceRoots, deniedRoots } = this.options;
    // Described on first request: the description never changes
    let description: unknown;
    const routes: Route[] = apiRoutes(
      {
        ...deps,
        streams: this.streams,
        corsOrigins: this.options.corsOrigins ?? [],
        backendService:
          deps.backendService ?? new BackendService(deps.backends),
        events: deps.events ?? NO_EVENTS,
        workspace: {
          roots: workspaceRoots,
          get denied() {
            return deniedRoots?.() ?? [];
          },
        },
      },
      () => (description ??= buildOpenApi(routes))
    );
    this.app.use(
      API_PREFIX,
      mountRoutes(routes, {
        auth: deps.auth,
        audit: this.audit(),
        throttle: tokenThrottle(this.options.rateLimitPerMinute ?? 0),
      })
    );
  }

  /**
   * Set up global error handling and 404 middleware.
   */
  private setupErrorHandling(): void {
    this.app.use((_req: Request, _res: Response, next: NextFunction) => {
      next(new ApiError('not_found', 'Not Found'));
    });

    this.app.use(
      (error: unknown, req: Request, res: Response, next: NextFunction) => {
        const answer = toApiError(error);
        Logger.error('API Server: Request error', {
          method: req.method,
          pathname: req.path,
          status: answer.status,
          error: error instanceof Error ? error.message : String(error),
        });
        if (res.headersSent) next(error);
        else res.status(answer.status).json(errorBody(answer));
      }
    );
  }

  /**
   * Get the Express application instance (mainly for testing).
   */
  public getApp(): Express {
    return this.app;
  }

  /**
   * Start listening for requests, over HTTPS when given a certificate.
   * Resolves with the port once it listens.
   */
  public listen(tls?: Pick<TlsMaterial, 'cert' | 'key'>): Promise<number> {
    const server =
      tls === undefined
        ? http.createServer(this.app)
        : https.createServer(
            { cert: tls.cert, key: tls.key, minVersion: 'TLSv1.2' },
            this.app
          );
    this.configure(server);
    if (
      tls === undefined &&
      !isLoopbackAddress(this.host) &&
      (this.options.trustedProxy?.length ?? 0) === 0
    ) {
      Logger.warn(
        `API Server: ${this.host} speaks plain HTTP: tokens and project content travel unencrypted.`
      );
    }
    this.server = server;
    if (this.options.socketPath !== undefined) {
      const local = http.createServer(this.app);
      this.configure(local);
      this.socketServer = listenOnSocket(
        local,
        this.options.socketPath,
        socket => this.deps.auth.trust(socket)
      );
    }
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port, this.host, () => {
        const { port } = server.address() as AddressInfo;
        Logger.info(
          `API Server: Listening on ${tls === undefined ? 'http' : 'https'}://${this.host}:${port}`
        );
        resolve(port);
      });
    });
  }

  /** Limits on how long a client may take. */
  private configure(server: http.Server): void {
    const timeout = this.options.requestTimeoutMs ?? 30_000;
    // The time to send a request; answers and streams may take longer
    server.requestTimeout = timeout;
    server.headersTimeout = Math.min(timeout, 10_000);
    handleUpgrades(server, this.app);
  }

  /**
   * Stop the server.
   */
  public async close(graceMs = 5000): Promise<void> {
    this.streams.close();
    const servers = [this.server, this.socketServer].filter(s => s !== null);
    if (servers.length === 0) return;
    this.server = null;
    this.socketServer = null;
    await Promise.all(servers.map(server => closeServer(server, graceMs)));
    Logger.info('API Server: Stopped');
  }
}

function closeServer(server: http.Server, graceMs: number): Promise<void> {
  return new Promise<void>(resolve => {
    // Requests under way get a moment; open streams are then cut
    const cut = setTimeout(() => server.closeAllConnections(), graceMs);
    server.close(() => {
      clearTimeout(cut);
      resolve();
    });
    server.closeIdleConnections();
  });
}

/** Whether an address is one of `proxies`, the way `trust proxy` reads them. */
function matcher(
  proxies: readonly string[]
): (address: string, hop: number) => boolean {
  if (proxies.length === 0) return () => false;
  return express()
    .set('trust proxy', [...proxies])
    .get('trust proxy fn') as (address: string, hop: number) => boolean;
}
