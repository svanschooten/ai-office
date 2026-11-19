import { Router, Request, Response } from 'express';
import { Office } from '../../orchestration/office';
import { CEOWorker } from '../../orchestration/ceo/agent';
import { Logger } from '../../shared/logger';
import type { DaemonInterface } from '../types';

/**
 * Resource for general office operations, status, and backend management.
 */
export class OfficeResource {
  constructor(
    private daemon: DaemonInterface,
    private office: Office,
    private ceoWorker: CEOWorker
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
      const status = this.ceoWorker.getStatus();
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
      res.json(await this.ceoWorker.getExecutionStatus());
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
      res.json(this.office.listBackends());
    });

    router.post('/backends', (req: Request, res: Response) => {
      const { id, ...config } = req.body;
      if (typeof id !== 'string') {
        res.status(400).json({ error: 'Backend ID must be a string' });
        return;
      }
      res.json(this.office.addBackend(id, config));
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
      res.json(this.office.getBackend(req.params.id as string));
    });

    router.patch('/backends/:id', (req: Request, res: Response) => {
      res.json(this.office.updateBackend(req.params.id as string, req.body));
    });

    return router;
  }
}
