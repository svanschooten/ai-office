import { Router, Request, Response } from 'express';
import { CEOWorker } from '../../agents/ceo/agent';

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
    router.get('/queue', async (_req: Request, res: Response) => {
      res.json(await this.ceoWorker.getMessageQueue());
    });

    return router;
  }
}
