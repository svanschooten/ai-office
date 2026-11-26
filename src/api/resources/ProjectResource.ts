import { Router, Request, Response } from 'express';
import {
  PATCHABLE_TEAM_FIELDS,
  type ProjectService,
} from '../../core/services';
import { WorkspaceRoots, validateRootDirectory } from '../guards';
import { parseBudget } from '../budget-body';

/** What PATCH /projects/:id may change. Status etc. go through lifecycle endpoints. */
const PATCHABLE_PROJECT_FIELDS = ['name', 'description', 'rootDirectory'];

/**
 * Resource for project management and coordination.
 */
export class ProjectResource {
  constructor(
    private projects: ProjectService,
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
      const result = await this.projects.submitProject({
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
      res.json(this.projects.listProjects());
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
      res.json(this.projects.getProject(req.params.id as string));
    });

    router.patch('/:id', async (req: Request, res: Response) => {
      const body: unknown = req.body;
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        res.status(400).json({ error: 'Body must be a JSON object' });
        return;
      }
      const fields = body as Record<string, unknown>;
      const unknownFields = Object.keys(fields).filter(
        k => !PATCHABLE_PROJECT_FIELDS.includes(k)
      );
      if (unknownFields.length > 0) {
        res.status(400).json({
          error: `Fields cannot be changed: ${unknownFields.join(', ')} (allowed: ${PATCHABLE_PROJECT_FIELDS.join(', ')})`,
        });
        return;
      }
      for (const key of ['name', 'description'] as const) {
        if (key in fields && typeof fields[key] !== 'string') {
          res.status(400).json({ error: `${key} must be a string` });
          return;
        }
      }
      const update: Record<string, unknown> = { ...fields };
      if ('rootDirectory' in fields) {
        try {
          update.rootDirectory = validateRootDirectory(
            fields.rootDirectory,
            this.workspace
          );
        } catch (error) {
          res.status(400).json({
            error: error instanceof Error ? error.message : String(error),
          });
          return;
        }
      }
      res.json(
        await this.projects.updateProject(req.params.id as string, update)
      );
    });

    router.delete('/:id', async (req: Request, res: Response) => {
      await this.projects.deleteProject(req.params.id as string);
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
      res.json(this.projects.getProjectTeam(req.params.id as string));
    });

    router.patch('/:id/team', async (req: Request, res: Response) => {
      const body: unknown = req.body;
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        res.status(400).json({ error: 'Body must be a JSON object' });
        return;
      }
      const allowed: readonly string[] = PATCHABLE_TEAM_FIELDS;
      const fields = body as Record<string, unknown>;
      const unknownFields = Object.keys(fields).filter(
        k => !allowed.includes(k)
      );
      if (unknownFields.length > 0) {
        res.status(400).json({
          error: `Fields cannot be changed: ${unknownFields.join(', ')} (allowed: ${allowed.join(', ')})`,
        });
        return;
      }
      for (const key of allowed) {
        if (
          key in fields &&
          (typeof fields[key] !== 'string' || fields[key] === '')
        ) {
          res.status(400).json({ error: `${key} must be a non-empty string` });
          return;
        }
      }
      res.json(
        await this.projects.updateProjectTeam(req.params.id as string, fields)
      );
    });

    /**
     * @openapi
     * /projects/{id}/pause:
     *   post:
     *     summary: Pause project
     */
    router.post('/:id/pause', async (req: Request, res: Response) => {
      res.json(await this.projects.pauseProject(req.params.id as string));
    });

    /**
     * @openapi
     * /projects/{id}/archive:
     *   post:
     *     summary: Archive a project that has ended; it becomes read-only
     */
    router.post('/:id/archive', async (req: Request, res: Response) => {
      res.json(await this.projects.archiveProject(req.params.id as string));
    });

    /**
     * @openapi
     * /projects/{id}/budget:
     *   put:
     *     summary: Change what a project may spend
     */
    router.put('/:id/budget', async (req: Request, res: Response) => {
      res.json(
        await this.projects.setProjectBudget(
          req.params.id as string,
          parseBudget(req.body)
        )
      );
    });

    /**
     * @openapi
     * /projects/{id}/resume:
     *   post:
     *     summary: Resume project
     */
    router.post('/:id/resume', async (req: Request, res: Response) => {
      await this.projects.resumeProject(req.params.id as string);
      res.json({ success: true });
    });

    /**
     * @openapi
     * /projects/{id}/re-evaluate:
     *   post:
     *     summary: Re-evaluate project description/document
     */
    router.post('/:id/re-evaluate', async (req: Request, res: Response) => {
      await this.projects.reEvaluateProject(req.params.id as string);
      res.json({ success: true });
    });

    /**
     * @openapi
     * /projects/{id}/approve-plan:
     *   post:
     *     summary: Approve project execution plan
     */
    router.post('/:id/approve-plan', async (req: Request, res: Response) => {
      await this.projects.approveProjectPlan(req.params.id as string);
      res.json({ success: true });
    });

    return router;
  }
}
