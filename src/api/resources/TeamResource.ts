import { Router, Request, Response } from 'express';
import type { HiringService } from '../../core/services';
import { parseBudget } from '../budget-body';

/**
 * Resource for team management and interaction.
 */
export class TeamResource {
  constructor(private hiring: HiringService) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /teams/approve:
     *   post:
     *     summary: Approve a team proposal
     */
    router.post('/approve', async (req: Request, res: Response) => {
      const { teamId, budget } = req.body;
      if (typeof teamId !== 'string') {
        res.status(400).json({ error: 'Team ID must be a string' });
        return;
      }
      if (budget === undefined) await this.hiring.approveTeam(teamId);
      else {
        await this.hiring.approveTeam(teamId, { budget: parseBudget(budget) });
      }
      res.json({ success: true });
    });

    /**
     * @openapi
     * /teams/reject:
     *   post:
     *     summary: Reject a team proposal
     */
    router.post('/reject', async (req: Request, res: Response) => {
      const { teamId } = req.body;
      if (typeof teamId !== 'string') {
        res.status(400).json({ error: 'Team ID must be a string' });
        return;
      }
      await this.hiring.rejectTeam(teamId);
      res.json({ success: true });
    });

    /**
     * @openapi
     * /teams/staff/{id}/{decision}:
     *   post:
     *     summary: Approve or reject staff proposed for a running team
     *     parameters:
     *       - { in: path, name: decision, schema: { enum: [approve, reject] } }
     */
    router.post('/staff/:id/approve', async (req: Request, res: Response) => {
      await this.hiring.approveStaff(req.params.id as string);
      res.json({ success: true });
    });

    router.post('/staff/:id/reject', async (req: Request, res: Response) => {
      await this.hiring.rejectStaff(req.params.id as string);
      res.json({ success: true });
    });

    return router;
  }
}
