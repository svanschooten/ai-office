import { Router, Request, Response } from 'express';
import { Office } from '../../orchestration/office';
import type { DaemonInterface } from '../types';
import { WorkspaceRoots, validateRootDirectory } from '../guards';

/**
 * Resource for project management and coordination.
 */
export class ProjectResource {
  constructor(
    private daemon: DaemonInterface,
    private office: Office,
    private workspace: WorkspaceRoots
  ) {}

  public getRouter(): Router {
    const router = Router();

    const submitProject = async (req: Request, res: Response) => {
      const { description, name, rootDirectory } = req.body;
      if (typeof description !== 'string') {
        res.status(400).json({ error: 'Description must be a string' });
        return;
      }
      let safeRoot: string;
      try {
        safeRoot = validateRootDirectory(rootDirectory, this.workspace);
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      const result = await this.daemon.submitProject({
        description,
        name,
        rootDirectory: safeRoot,
      });
      res.json(result);
    };

    /**
     * @openapi
     * /projects:
     *   post:
     *     summary: Submit a new project
     *   get:
     *     summary: List all projects
     */
    router.post('/project', submitProject);
    router.post('/', submitProject);

    router.get('/', (_req: Request, res: Response) => {
      res.json(this.office.listProjects());
    });

    /**
     * @openapi
     * /projects/{id}:
     *   get:
     *     summary: Get project details
     *   patch:
     *     summary: Update project details
     *   delete:
     *     summary: Delete project
     */
    router.get('/:id', (req: Request, res: Response) => {
      res.json(this.office.getProject(req.params.id as string));
    });

    router.patch('/:id', async (req: Request, res: Response) => {
      res.json(
        await this.office.updateProject(req.params.id as string, req.body)
      );
    });

    router.delete('/:id', async (req: Request, res: Response) => {
      await this.office.deleteProject(req.params.id as string);
      res.json({ success: true });
    });

    /**
     * @openapi
     * /projects/{id}/team:
     *   get:
     *     summary: Get project team
     *   patch:
     *     summary: Update project team
     */
    router.get('/:id/team', (req: Request, res: Response) => {
      res.json(this.office.getProjectTeam(req.params.id as string));
    });

    router.patch('/:id/team', (req: Request, res: Response) => {
      res.json(
        this.office.updateProjectTeam(req.params.id as string, req.body)
      );
    });

    /**
     * @openapi
     * /projects/{id}/pause:
     *   post:
     *     summary: Pause project
     */
    router.post('/:id/pause', async (req: Request, res: Response) => {
      res.json(await this.office.pauseProject(req.params.id as string));
    });

    /**
     * @openapi
     * /projects/{id}/resume:
     *   post:
     *     summary: Resume project
     */
    router.post('/:id/resume', async (req: Request, res: Response) => {
      await this.office.resumeProject(req.params.id as string);
      res.json({ success: true });
    });

    /**
     * @openapi
     * /projects/{id}/re-evaluate:
     *   post:
     *     summary: Re-evaluate project description/document
     */
    router.post('/:id/re-evaluate', async (req: Request, res: Response) => {
      await this.office.reEvaluateProject(req.params.id as string);
      res.json({ success: true });
    });

    /**
     * @openapi
     * /projects/{id}/approve-plan:
     *   post:
     *     summary: Approve project execution plan
     */
    router.post('/:id/approve-plan', async (req: Request, res: Response) => {
      await this.office.approveProjectPlan(req.params.id as string);
      res.json({ success: true });
    });

    return router;
  }
}
