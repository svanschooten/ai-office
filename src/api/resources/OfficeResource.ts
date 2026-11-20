import { Router, Request, Response } from 'express';
import type { BackendsStore } from '../../config/backends';
import type { ExecutionStatus } from '../../runtime/execution/service';
import type { EventSink } from '../../core/events';
import { Logger } from '../../core/logger';
import type { DaemonInterface } from '../types';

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
    private events: EventSink
  ) {}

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
      res.json({ message: 'Stopping daemon...' });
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
      res.json(updated);
    });

    return router;
  }
}
