import { Router, Request, Response } from 'express';
import { ProposalPatchSchema, ProposalService } from '../../core/team-proposal';
import { ValidationError } from '../../core/errors';
import { parseBudget } from '../budget-body';

/** A project's team proposal: review, adjust, approve or send back. */
export class TeamProposalResource {
  constructor(private proposals: ProposalService) {}

  public getRouter(): Router {
    const router = Router();
    const id = (req: Request) => req.params.id as string;

    /**
     * @openapi
     * /api/v1/projects/{id}/team-proposal:
     *   get:
     *     summary: The team proposal, one slot per hire
     *   patch:
     *     summary: Adjust the proposal; all operations apply, or none
     */
    router.get('/:id/team-proposal', async (req: Request, res: Response) => {
      res.json(await this.proposals.getTeamProposal(id(req)));
    });

    router.patch('/:id/team-proposal', async (req: Request, res: Response) => {
      const body = ProposalPatchSchema.safeParse(req.body);
      if (!body.success) {
        const field = body.error.issues[0]?.path.join('.') ?? '';
        throw new ValidationError(
          field === '' ? 'body' : field,
          body.error.issues.map(i => i.message).join('; ')
        );
      }
      res.json(
        await this.proposals.changeTeamProposal(id(req), body.data.operations, {
          dryRun: body.data.dry_run,
        })
      );
    });

    /**
     * @openapi
     * /api/v1/projects/{id}/team-proposal/approve:
     *   post:
     *     summary: Hire the proposed team
     */
    router.post(
      '/:id/team-proposal/approve',
      async (req: Request, res: Response) => {
        const budget = (req.body as { budget?: unknown } | undefined)?.budget;
        await this.proposals.approveTeamProposal(id(req), {
          budget: budget === undefined ? undefined : parseBudget(budget),
        });
        res.json({ success: true });
      }
    );

    /**
     * @openapi
     * /api/v1/projects/{id}/team-proposal/reject:
     *   post:
     *     summary: Send the proposal back to the CEO with a reason
     */
    router.post(
      '/:id/team-proposal/reject',
      async (req: Request, res: Response) => {
        const reason = (req.body as { reason?: unknown } | undefined)?.reason;
        if (typeof reason !== 'string' || reason.trim() === '') {
          throw new ValidationError('reason', 'must say what to change');
        }
        await this.proposals.rejectTeamProposal(id(req), reason.trim());
        res.json({ success: true });
      }
    );

    return router;
  }
}
