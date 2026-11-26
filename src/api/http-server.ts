import { InvalidTransition } from '../core/lifecycle';
import {
  ValidationError,
  LimitExceededError,
  ConflictError,
  UnprocessableError,
  NotFoundError,
} from '../core/errors';
import express, { Express, NextFunction, Request, Response } from 'express';
import * as http from 'http';
import { CEOWorker } from '../agents/ceo/agent';
import { Office } from '../agents/office';
import { Logger } from '../core/logger';
import { OfficeResource } from './resources/OfficeResource';
import { CeoResource } from './resources/CeoResource';
import { ProjectResource } from './resources/ProjectResource';
import { InboxResource } from './resources/InboxResource';
import { TeamResource } from './resources/TeamResource';
import { WorkerResource } from './resources/WorkerResource';
import { UsageResource } from './resources/UsageResource';
import { PositionResource } from './resources/PositionResource';
import { TaskResource } from './resources/TaskResource';
import { ReportResource } from './resources/ReportResource';
import type { MessageRepository } from '../store/repositories/messages';
import { TeamProposalResource } from './resources/TeamProposalResource';
import type { TaskBoard } from '../core/tasks';
import type { TemplateRegistry } from '../config/template-registry';
import type { BudgetService } from '../runtime/budget-service';
import type { DaemonInterface } from './types';
import { hostGuard, hostHeaderName, isLoopbackAddress } from './guards';
import type { BackendsStore } from '../config/backends';
import { BackendService } from '../runtime/backends/backend-service';
import { EventSink, NO_EVENTS } from '../core/events';
import type { Scheduler } from '../runtime/scheduler';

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
}

/** The services the API is built on. */
export interface HttpServerDeps {
  daemon: DaemonInterface;
  office: Office;
  ceo: CEOWorker;
  backends: BackendsStore;
  /** Defaults to a service over `backends`. */
  backendService?: BackendService | undefined;
  /** Records api.mutation and config.updated; defaults to nowhere. */
  events?: EventSink | undefined;
  /** Resumes agents once a backend is fixed. */
  scheduler?: Pick<Scheduler, 'resumeBackend'> | undefined;
  /** Behind `/api/v1/positions`; without it there is none. */
  templates?: TemplateRegistry | undefined;
  /** How long stopping may wind down running turns, in seconds. */
  shutdownSeconds?: (() => number) | undefined;
  /** Behind `/api/v1/projects/:id/tasks`; without it there is none. */
  tasks?: Pick<TaskBoard, 'list'> | undefined;
  /** Behind `/api/v1/projects/:id/messages`; without it there is none. */
  messages?: Pick<MessageRepository, 'templated'> | undefined;
  /** Behind `/api/v1/usage`; without it there is none. */
  usage?: Pick<BudgetService, 'report'> | undefined;
}

/**
 * Express-based HTTP server for the AI.Office daemon.
 * Provides an API for clients to interact with the office, projects, and workers.
 */
export class HttpServer {
  private app: Express;
  private server: http.Server | null = null;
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
    // The bound address is always an accepted name, so binding to a LAN IP works
    const bound = hostHeaderName(this.host);
    this.app.use(
      hostGuard([
        ...(this.options.allowedHosts ?? []),
        ...(bound !== undefined ? [bound] : []),
      ])
    );
    this.app.use(this.auditMutations());
    this.app.use(express.json({ limit: '256kb' }));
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
   * Set up API routes by mounting resource components.
   */
  private setupRoutes(): void {
    const { daemon, office, ceo, backends, events } = this.deps;
    const officeResource = new OfficeResource(
      daemon,
      ceo,
      backends,
      this.deps.backendService ?? new BackendService(backends),
      events ?? NO_EVENTS,
      this.deps.scheduler,
      this.deps.shutdownSeconds
    );
    const ceoResource = new CeoResource(ceo);
    const projectResource = new ProjectResource(ceo, {
      roots: this.options.workspaceRoots,
      denied: this.options.deniedRoots ?? [],
    });
    const inboxResource = new InboxResource(ceo, office.getMessageBus());
    const teamResource = new TeamResource(ceo);
    const workerResource = new WorkerResource(office, ceo);

    // Mount resources
    this.app.use('/office', officeResource.getRouter());
    this.app.use('/ceo', ceoResource.getRouter());
    this.app.use('/projects', projectResource.getRouter());
    this.app.use('/inbox', inboxResource.getRouter());
    this.app.use('/teams', teamResource.getRouter());
    this.app.use('/workers', workerResource.getRouter());
    if (this.deps.templates !== undefined) {
      const positions = new PositionResource(this.deps.templates, office);
      this.app.use('/api/v1/positions', positions.getRouter());
    }
    const proposals = new TeamProposalResource(ceo);
    this.app.use('/api/v1/projects', proposals.getRouter());
    if (this.deps.tasks !== undefined) {
      const tasks = new TaskResource(this.deps.tasks, office);
      this.app.use('/api/v1/projects', tasks.getRouter());
    }
    if (this.deps.messages !== undefined) {
      const reports = new ReportResource(this.deps.messages, office);
      this.app.use('/api/v1/projects', reports.getRouter());
    }
    if (this.deps.usage !== undefined) {
      const usageResource = new UsageResource(this.deps.usage);
      this.app.use('/api/v1/usage', usageResource.getRouter());
    }
  }

  /**
   * Set up global error handling and 404 middleware.
   */
  private setupErrorHandling(): void {
    // 404 handler
    this.app.use((_req: Request, res: Response, next: NextFunction) => {
      // If no route matched, send 404
      if (!res.headersSent) {
        res.status(404).json({ error: 'Not Found' });
      } else {
        next();
      }
    });

    // Global error handler
    this.app.use(
      (err: any, req: Request, res: Response, _next: NextFunction) => {
        Logger.error('API Server: Request error', {
          method: req.method,
          pathname: req.path,
          error: err instanceof Error ? err.message : String(err),
        });

        if (!res.headersSent) {
          // body-parser errors (too large, malformed) carry a 4xx status
          const status =
            err instanceof NotFoundError
              ? 404
              : err instanceof InvalidTransition ||
                  err instanceof ConflictError ||
                  err instanceof LimitExceededError
                ? 409
                : err instanceof UnprocessableError
                  ? 422
                  : err instanceof ValidationError
                    ? 400
                    : typeof err?.status === 'number' &&
                        err.status >= 400 &&
                        err.status < 500
                      ? err.status
                      : 500;
          res.status(status).json({
            error: err instanceof Error ? err.message : 'Internal Server Error',
          });
        }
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
        `API Server: binding to ${this.host}. The API has NO authentication yet: anyone who can reach this address can control the office and run code.`
      );
    }
    this.server = this.app.listen(this.port, this.host, () => {
      Logger.info(`API Server: Listening on ${this.host}:${this.port}`);
    });
  }

  /**
   * Stop the server.
   */
  public async close(graceMs = 5000): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    await new Promise<void>(resolve => {
      // Requests under way get a moment; open streams are then cut
      const cut = setTimeout(() => server.closeAllConnections(), graceMs);
      server.close(() => {
        clearTimeout(cut);
        resolve();
      });
      server.closeIdleConnections();
    });
    Logger.info('API Server: Stopped');
  }
}
