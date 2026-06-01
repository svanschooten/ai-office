import { Router, Request, Response } from 'express';
import { CEOWorker } from '../../orchestration/ceo/agent';

/**
 * Resource for team management and interaction.
 */
export class TeamResource {
  constructor(private ceoWorker: CEOWorker) {}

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
      await this.ceoWorker.approveTeam(teamId);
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
      await this.ceoWorker.rejectTeam(teamId);
      res.json({ success: true });
    });

    return router;
  }
}
