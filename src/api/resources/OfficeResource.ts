import { Router, Request, Response } from 'express';
import type { BackendsStore } from '../../config/backends';
import type { BackendService } from '../../runtime/backends/backend-service';
import type { ExecutionStatus } from '../../runtime/execution/service';
import type { EventSink } from '../../core/events';
import { Logger } from '../../core/logger';
import type { DaemonInterface } from '../types';
import type { Scheduler } from '../../runtime/scheduler';

/** Office status, as reported by the CEO. */
export interface OfficeStatusSource {
  getStatus(): unknown;
  getExecutionStatus(): Promise<ExecutionStatus>;
}

/**
 * Resource for general office operations, status, and backend management.
 */
export class OfficeResource {
  constructor(
    private daemon: DaemonInterface,
    private status: OfficeStatusSource,
    private backends: BackendsStore,
    private backendService: BackendService,
    private events: EventSink,
    private scheduler?: Pick<Scheduler, 'resumeBackend'> | undefined,
    private shutdownSeconds: () => number = () => 30
  ) {}

  /** Give the agents of a fixed backend turns again. */
  private async resume(id: string): Promise<boolean> {
    const resumed = this.scheduler?.resumeBackend(id) ?? false;
    if (resumed) {
      await this.events.emit({
        type: 'backend.resumed',
        actor: 'api',
        data: { backend: id },
      });
    }
    return resumed;
  }

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /office/status:
     *   get:
     *     summary: Get office status
     *     responses:
     *       200:
     *         description: Current status of the office and CEO
     */
    router.get('/status', (_req: Request, res: Response) => {
      const status = this.status.getStatus();
      res.json(status);
    });

    /**
     * @openapi
     * /office/execution:
     *   get:
     *     summary: Get the execution sandbox status
     *     responses:
     *       200:
     *         description: Which runner is used, or why execution is disabled
     */
    router.get('/execution', async (_req: Request, res: Response) => {
      res.json(await this.status.getExecutionStatus());
    });

    /**
     * @openapi
     * /office/stop:
     *   post:
     *     summary: Stop the daemon
     *     responses:
     *       200:
     *         description: Stopping message
     */
    router.post('/stop', (_req: Request, res: Response) => {
      Logger.info('API Server: Received stop request via HTTP');
      // The process to wait for, and about how long it may take
      res.json({
        message: 'Stopping daemon...',
        pid: process.pid,
        shutdownSeconds: this.shutdownSeconds(),
      });
      setTimeout(() => void this.daemon.stop(), 100);
    });

    /**
     * @openapi
     * /office/backends:
     *   get:
     *     summary: List configured backends
     *   post:
     *     summary: Add a new backend
     */
    router.get('/backends', (_req: Request, res: Response) => {
      res.json(this.backends.listRedacted());
    });

    router.post('/backends', async (req: Request, res: Response) => {
      const { id, ...config } = req.body;
      if (typeof id !== 'string') {
        res.status(400).json({ error: 'Backend ID must be a string' });
        return;
      }
      const added = this.backends.add(id, config);
      await this.events.emit({
        type: 'config.updated',
        actor: 'api',
        data: { file: 'backends.yaml', key: id, action: 'add' },
      });
      res.json(added);
    });

    /**
     * @openapi
     * /office/backends/{id}:
     *   get:
     *     summary: Get backend configuration
     *   patch:
     *     summary: Update backend configuration
     */
    router.get('/backends/:id', (req: Request, res: Response) => {
      res.json(this.backends.getRedacted(req.params.id as string));
    });

    router.patch('/backends/:id', async (req: Request, res: Response) => {
      const id = req.params.id as string;
      const updated = this.backends.update(id, req.body);
      await this.events.emit({
        type: 'config.updated',
        actor: 'api',
        // Field names only: values may be secrets
        data: { file: 'backends.yaml', key: id, action: 'update' },
      });
      await this.resume(id);
      res.json(updated);
    });

    /**
     * @openapi
     * /office/backends/{id}/models:
     *   get:
     *     summary: List the models a backend offers
     */
    router.get('/backends/:id/models', async (req: Request, res: Response) => {
      const id = req.params.id as string;
      if (this.backends.get(id) === undefined) {
        res.status(404).json({ error: `Backend not found: ${id}` });
        return;
      }
      try {
        res.json(await this.backendService.listModels(id));
      } catch (error) {
        res.status(502).json({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    /**
     * @openapi
     * /office/backends/{id}/resume:
     *   post:
     *     summary: Resume the agents paused because a backend could not be used
     */
    router.post('/backends/:id/resume', async (req: Request, res: Response) => {
      const id = req.params.id as string;
      if (this.backends.get(id) === undefined) {
        res.status(404).json({ error: `Backend not found: ${id}` });
        return;
      }
      res.json({ resumed: await this.resume(id) });
    });

    /**
     * @openapi
     * /office/backends/{id}/test:
     *   post:
     *     summary: Check that a backend answers
     */
    router.post('/backends/:id/test', async (req: Request, res: Response) => {
      const id = req.params.id as string;
      if (this.backends.get(id) === undefined) {
        res.status(404).json({ error: `Backend not found: ${id}` });
        return;
      }
      res.json(await this.backendService.test(id));
    });

    return router;
  }
}
