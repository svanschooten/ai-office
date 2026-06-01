import { Router, Request, Response } from 'express';
import { Office } from '../../orchestration/office';

/**
 * Resource for managing the office inbox (questions, approvals, etc.).
 */
export class InboxResource {
  constructor(private office: Office) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /inbox:
     *   get:
     *     summary: List all pending items in the inbox
     */
    router.get('/', async (_req: Request, res: Response) => {
      res.json(await this.office.listInbox());
    });

    return router;
  }
}
