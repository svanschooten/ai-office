import { Router, Request, Response } from 'express';
import type { StoredMessage } from '../../core/message';
import type { Project } from '../../core/types';
import { NotFoundError } from '../../core/errors';

/** The templated messages of a project: reports, escalations, submissions. */
export class ReportResource {
  constructor(
    private messages: {
      templated(projectId: string, template?: string): Promise<StoredMessage[]>;
    },
    private projects: { getProject(id: string): Project | undefined }
  ) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /api/v1/projects/{id}/messages:
     *   get:
     *     summary: Templated messages, with their fields
     *     parameters:
     *       - { in: query, name: template, schema: { type: string } }
     */
    router.get('/:id/messages', async (req: Request, res: Response) => {
      const id = req.params.id as string;
      if (this.projects.getProject(id) === undefined) {
        throw new NotFoundError('Project', id);
      }
      const template = req.query['template'];
      const found = await this.messages.templated(
        id,
        typeof template === 'string' ? template : undefined
      );
      res.json(
        found.map(m => ({
          id: m.id,
          from: m.from,
          to: m.to,
          subject: m.subject,
          template: m.metadata?.['template'],
          fields: m.metadata?.['fields'],
          markdown: m.markdown,
          createdAt: m.createdAt,
        }))
      );
    });

    return router;
  }
}
