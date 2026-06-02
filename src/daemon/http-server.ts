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

/**
 * Interface that the Daemon must implement to be used by the HTTP server.
 */
export interface DaemonInterface {
  submitProject(params: {
    description: string;
    name?: string | undefined;
    rootDirectory: string;
  }): Promise<{ projectId: string; projectUrl: string }>;
  stop(): Promise<void>;
}

/**
 * Express-based HTTP server for the AI.Office daemon.
 * Provides an API for clients to interact with the office, projects, and workers.
 */
export class HttpServer {
  private app: Express;
  private server: http.Server | null = null;
  private port: number;

  constructor(
    private daemon: DaemonInterface,
    private office: Office,
    private ceoWorker: CEOWorker,
    port?: number
  ) {
    this.port = port || 5300;
    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
    this.setupErrorHandling();
  }

  /**
   * Set up Express middleware.
   */
  private setupMiddleware(): void {
    this.app.use(express.json());
  }

  /**
   * Set up API routes by mounting resource components.
   */
  private setupRoutes(): void {
    const officeResource = new OfficeResource(
      this.daemon,
      this.office,
      this.ceoWorker
    );
    const ceoResource = new CeoResource(this.ceoWorker);
    const projectResource = new ProjectResource(this.daemon, this.office);
    const inboxResource = new InboxResource(this.office);
    const teamResource = new TeamResource(this.office);
    const workerResource = new WorkerResource(this.office);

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
          res.status(500).json({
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
    this.server = this.app.listen(this.port, () => {
      Logger.info(`API Server: Listening on port ${this.port}`);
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
