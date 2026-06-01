import { Router, Request, Response } from 'express';
import { CEOWorker } from '../../orchestration/ceo/agent';

/**
 * Resource for managing the office inbox (questions, approvals, etc.).
 */
export class InboxResource {
  constructor(private ceoWorker: CEOWorker) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /inbox:
     *   get:
     *     summary: List all pending items in the inbox
     */
    router.get('/', async (_req: Request, res: Response) => {
      res.json(await this.ceoWorker.listInbox());
    });

    return router;
  }
}
