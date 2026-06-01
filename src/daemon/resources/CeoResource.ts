import { Router, Request, Response } from 'express';
import { CEOWorker } from '../../orchestration/ceo/agent';

/**
 * Resource for CEO-specific interactions and worker management.
 */
export class CeoResource {
  constructor(private ceoWorker: CEOWorker) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /ceo/queue:
     *   get:
     *     summary: Get CEO message queue
     */
    router.get('/queue', (_req: Request, res: Response) => {
      res.json(this.ceoWorker.getMessageQueue());
    });

    return router;
  }
}
