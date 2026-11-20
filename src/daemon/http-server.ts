import express, { Express, NextFunction, Request, Response } from 'express';
import * as http from 'http';
import { CEOWorker } from '../orchestration/ceo/agent';
import { Office } from '../orchestration/office';
import { Logger } from '../shared/logger';
import { OfficeResource } from './resources/OfficeResource';
import { CeoResource } from './resources/CeoResource';
import { ProjectResource } from './resources/ProjectResource';
import { InboxResource } from './resources/InboxResource';
import { TeamResource } from './resources/TeamResource';
import { WorkerResource } from './resources/WorkerResource';
import type { DaemonInterface } from './types';
import { hostGuard, hostHeaderName, isLoopbackAddress } from './guards';
import type { BackendsStore } from '../config/backends';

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
    this.app.use(express.json({ limit: '256kb' }));
    this.app.get('/health', (_req: Request, res: Response) => {
      res.json({ status: 'ok' });
    });
  }

  /**
   * Set up API routes by mounting resource components.
   */
  private setupRoutes(): void {
    const { daemon, office, ceo, backends } = this.deps;
    const officeResource = new OfficeResource(daemon, ceo, backends);
    const ceoResource = new CeoResource(ceo);
    const projectResource = new ProjectResource(ceo, {
      roots: this.options.workspaceRoots,
      denied: this.options.deniedRoots ?? [],
    });
    const inboxResource = new InboxResource(ceo, office.getMessageBus());
    const teamResource = new TeamResource(ceo);
    const workerResource = new WorkerResource(office);

    // Mount resources
    this.app.use('/office', officeResource.getRouter());
    this.app.use('/ceo', ceoResource.getRouter());
    this.app.use('/projects', projectResource.getRouter());
    this.app.use('/inbox', inboxResource.getRouter());
    this.app.use('/teams', teamResource.getRouter());
    this.app.use('/workers', workerResource.getRouter());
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
            typeof err?.status === 'number' &&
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
  public close(): void {
    if (this.server) {
      this.server.close();
      Logger.info('API Server: Stopped');
    }
  }
}
