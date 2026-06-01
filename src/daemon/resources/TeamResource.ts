import { Router, Request, Response } from 'express';
import { Office } from '../../orchestration/office';

/**
 * Resource for team management and interaction.
 */
export class TeamResource {
  constructor(private office: Office) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /teams/approve:
     *   post:
     *     summary: Approve a team proposal
     */
    router.post('/approve', async (req: Request, res: Response) => {
      const { teamId } = req.body;
      if (typeof teamId !== 'string') {
        res.status(400).json({ error: 'Team ID must be a string' });
        return;
      }
      await this.office.approveTeam(teamId);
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
      await this.office.rejectTeam(teamId);
      res.json({ success: true });
    });

    return router;
  }
}
