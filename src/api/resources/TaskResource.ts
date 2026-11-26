import { Router, Request, Response } from 'express';
import type { TaskBoard } from '../../core/tasks';
import type { Project } from '../../core/types';
import { NotFoundError } from '../../core/errors';

/** A project's task board. */
export class TaskResource {
  constructor(
    private board: Pick<TaskBoard, 'list'>,
    private projects: { getProject(id: string): Project | undefined }
  ) {}

  public getRouter(): Router {
    const router = Router({ mergeParams: true });

    /**
     * @openapi
     * /api/v1/projects/{id}/tasks:
     *   get:
     *     summary: The project's task board
     */
    router.get('/:id/tasks', async (req: Request, res: Response) => {
      const id = req.params.id as string;
      if (this.projects.getProject(id) === undefined) {
        throw new NotFoundError('Project', id);
      }
      res.json(await this.board.list(id));
    });

    return router;
  }
}
