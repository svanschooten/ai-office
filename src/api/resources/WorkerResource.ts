import { Router, Request, Response } from 'express';
import { Office } from '../../agents/office';

/**
 * Resource for worker management and status.
 */
export class WorkerResource {
  constructor(
    private office: Office,
    private workers: {
      reloadWorker(
        target: string
      ): Promise<{ id: string; from: string | undefined; to: string }>;
    }
  ) {}

  /** An active worker by id, or else by name. */
  private find(target: string) {
    const workers = this.office.getActiveWorkers();
    return (
      workers.get(target) ??
      Array.from(workers.values()).find(
        w => w.getConfig().name.toLowerCase() === target.toLowerCase()
      )
    );
  }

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

    /**
     * @openapi
     * /workers/{id}/reload:
     *   post:
     *     summary: Move a worker to the latest version of its template
     */
    router.post('/:id/reload', async (req: Request, res: Response) => {
      res.json(await this.workers.reloadWorker(req.params.id as string));
    });

    /**
     * @openapi
     * /workers/{id}/{command}:
     *   post:
     *     summary: Pause, resume or terminate a worker, by id or name
     *     parameters:
     *       - { in: path, name: command, schema: { enum: [pause, resume, terminate] } }
     */
    for (const command of ['pause', 'resume', 'terminate'] as const) {
      router.post(`/:id/${command}`, async (req: Request, res: Response) => {
        const worker = this.find(req.params.id as string);
        if (!worker) {
          res.status(404).json({ error: 'Worker not found' });
          return;
        }
        await worker[command]();
        res.json({ success: true, id: worker.getConfig().id });
      });
    }

    return router;
  }
}
