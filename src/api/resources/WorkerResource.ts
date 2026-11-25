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
     *     summary: List all active workers with their status
     */
    router.get('/', async (_req: Request, res: Response) => {
      const workers = await Promise.all(
        Array.from(this.office.getActiveWorkers().entries()).map(
          async ([id, worker]) => {
            const record = await this.office.getDatabase().workers.get(id);
            return {
              id,
              config: worker.getConfig(),
              status: record?.status,
              waitReason: record?.waitReason ?? null,
            };
          }
        )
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
