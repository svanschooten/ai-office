import express, { Express, NextFunction, Request, Response } from 'express';
import * as http from 'http';
import { Logger } from '../core/logger';
import { EventSink, NO_EVENTS } from '../core/events';
import { BackendService } from '../runtime/backends/backend-service';
import { ApiError, errorBody, toApiError } from './errors';
import { hostGuard, hostHeaderName, isLoopbackAddress } from './guards';
import { buildOpenApi } from './openapi';
import { mountRoutes, Route } from './route';
import { apiRoutes, ApiDeps } from './routes';
import { listenOnSocket } from './unix-socket';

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
  /** Folders a project may never be in, such as the office home. */
  deniedRoots?: readonly string[] | undefined;
  /** A Unix socket to also listen on; whoever may open it is let in. */
  socketPath?: string | undefined;
}

/** The services the server is built on. */
export interface HttpServerDeps extends Omit<
  ApiDeps,
  'workspace' | 'events' | 'backendService'
> {
  /** Defaults to a service over `backends`. */
  backendService?: BackendService | undefined;
  /** Records api.mutation and config.updated; defaults to nowhere. */
  events?: EventSink | undefined;
}

/**
 * Express-based HTTP server for the AI.Office daemon.
 * Provides an API for clients to interact with the office, projects, and workers.
 */
export class HttpServer {
  private app: Express;
  private server: http.Server | null = null;
  private socketServer: http.Server | null = null;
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
    // The bound address is always an accepted name, so binding to a LAN IP works
    const bound = hostHeaderName(this.host);
    this.app.use(
      hostGuard([
        ...(this.options.allowedHosts ?? []),
        ...(bound !== undefined ? [bound] : []),
      ])
    );
    this.app.use(this.auditMutations());
    this.app.get('/health', (_req: Request, res: Response) => {
      res.json({ status: 'ok' });
    });
  }

  /**
   * Record every request that may change state as an `api.mutation` event,
   * once its response is sent.
   */
  private auditMutations() {
    const events = this.deps.events ?? NO_EVENTS;
    return (req: Request, res: Response, next: NextFunction): void => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        next();
        return;
      }
      // The path without the query string: queries may carry secrets later
      const path = req.originalUrl.split('?')[0] ?? req.originalUrl;
      res.on('finish', () => {
        events
          .emit({
            type: 'api.mutation',
            actor: 'api',
            data: { method: req.method, path, status: res.statusCode },
          })
          .catch(error => {
            Logger.error('API Server: failed to record mutation', {
              error: error instanceof Error ? error.message : String(error),
            });
          });
      });
      next();
    };
  }

  /**
   * Mount the declared routes under the API prefix.
   */
  private setupRoutes(): void {
    const { deps } = this;
    // Described on first request: the description never changes
    let description: unknown;
    const routes: Route[] = apiRoutes(
      {
        ...deps,
        backendService:
          deps.backendService ?? new BackendService(deps.backends),
        events: deps.events ?? NO_EVENTS,
        workspace: {
          roots: this.options.workspaceRoots,
          denied: this.options.deniedRoots ?? [],
        },
      },
      () => (description ??= buildOpenApi(routes))
    );
    this.app.use(API_PREFIX, mountRoutes(routes, deps.auth));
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
   * Start listening for requests.
   */
  public listen(): void {
    if (!isLoopbackAddress(this.host)) {
      Logger.warn(
        `API Server: binding to ${this.host}. The API speaks plain HTTP: tokens and project content travel unencrypted.`
      );
    }
    this.server = this.app.listen(this.port, this.host, () => {
      Logger.info(`API Server: Listening on ${this.host}:${this.port}`);
    });
    if (this.options.socketPath !== undefined) {
      this.socketServer = listenOnSocket(
        http.createServer(this.app),
        this.options.socketPath,
        socket => this.deps.auth.trust(socket)
      );
    }
  }

  /**
   * Stop the server.
   */
  public async close(graceMs = 5000): Promise<void> {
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
