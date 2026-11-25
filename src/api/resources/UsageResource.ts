import { Router, Request, Response } from 'express';
import type { BudgetService } from '../../runtime/budget-service';

/** What model calls used and cost. */
export class UsageResource {
  constructor(private usage: Pick<BudgetService, 'report'>) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /api/v1/usage:
     *   get:
     *     summary: Token usage and estimated cost
     *     parameters:
     *       - { in: query, name: project, schema: { type: string } }
     *       - { in: query, name: since, schema: { type: string, format: date-time } }
     */
    router.get('/', async (req: Request, res: Response) => {
      const { project, since } = req.query;
      if (project !== undefined && typeof project !== 'string') {
        res.status(400).json({ error: 'project must be a string' });
        return;
      }
      let from: string | undefined;
      if (since !== undefined) {
        const time = typeof since === 'string' ? Date.parse(since) : NaN;
        if (Number.isNaN(time)) {
          res.status(400).json({ error: 'since must be a date' });
          return;
        }
        from = new Date(time).toISOString();
      }
      res.json(await this.usage.report({ projectId: project, since: from }));
    });

    return router;
  }
}
