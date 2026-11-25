import { Router, Request, Response } from 'express';
import { Office } from '../../agents/office';

/**
 * Resource for worker management and status.
 */
export class WorkerResource {
  constructor(private office: Office) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /workers:
     *   get:
     *     summary: List all active workers
     */
    router.get('/', (_req: Request, res: Response) => {
      const workers = Array.from(this.office.getActiveWorkers().entries()).map(
        ([id, worker]) => ({
          id,
          config: worker.getConfig(),
        })
      );
      res.json(workers);
    });

    /**
     * @openapi
     * /workers/{id}:
     *   get:
     *     summary: Get worker configuration
     */
    router.get('/:id', (req: Request, res: Response) => {
      const worker = this.office
        .getActiveWorkers()
        .get(req.params.id as string);
      if (!worker) {
        res.status(404).json({ error: 'Worker not found' });
        return;
      }
      res.json(worker.getConfig());
    });

    /**
     * @openapi
     * /workers/{id}/queue:
     *   get:
     *     summary: Get worker message queue
     */
    router.get('/:id/queue', async (req: Request, res: Response) => {
      const worker = this.office
        .getActiveWorkers()
        .get(req.params.id as string);
      if (!worker) {
        res.status(404).json({ error: 'Worker not found' });
        return;
      }
      res.json(await worker.getMessageQueue());
    });

    return router;
  }
}
