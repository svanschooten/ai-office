import { Router, Request, Response } from 'express';
import type { TemplateRegistry } from '../../config/template-registry';
import type { Template } from '../../config/positions';
import type { Project } from '../../core/types';
import { NotFoundError, ValidationError } from '../../core/errors';
import { roleOf } from '../../core/roles';
import * as fs from 'fs';

/** Position templates. Saving one needs the admin scope (ticket 052). */
export class PositionResource {
  constructor(
    private templates: TemplateRegistry,
    private projects: { getProject(id: string): Project | undefined }
  ) {}

  /** The folder of the project named by `?project=`, if any. */
  private projectRoot(req: Request): string | undefined {
    const id = req.query['project'];
    if (id === undefined) return undefined;
    const project =
      typeof id === 'string' ? this.projects.getProject(id) : undefined;
    if (project === undefined) throw new NotFoundError('Project', String(id));
    return project.rootDirectory;
  }

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /api/v1/positions:
     *   get:
     *     summary: List position templates, and the files that are invalid
     *     parameters:
     *       - { in: query, name: project, schema: { type: string } }
     *   post:
     *     summary: Validate a custom template and save it for the user (admin)
     */
    router.get('/', (req: Request, res: Response) => {
      const root = this.projectRoot(req);
      res.json({
        positions: this.templates.templates(root).map(summary),
        invalid: this.templates
          .invalidTemplates(root)
          .map(({ file, level, error }) => ({ file, level, error })),
      });
    });

    router.post('/', (req: Request, res: Response) => {
      const { yaml, overwrite } = (req.body ?? {}) as Record<string, unknown>;
      if (typeof yaml !== 'string' || yaml.trim() === '') {
        throw new ValidationError('yaml', 'must be the template as text');
      }
      const saved = this.templates.save(yaml, {
        overwrite: overwrite === true,
      });
      res.status(201).json(summary(saved));
    });

    /**
     * @openapi
     * /api/v1/positions/{id}:
     *   get:
     *     summary: A position template, with its source
     */
    router.get('/:id', (req: Request, res: Response) => {
      const id = req.params.id as string;
      const template = this.templates.find(id, this.projectRoot(req));
      if (template === undefined) throw new NotFoundError('Position', id);
      res.json({
        ...summary(template),
        config: template.config,
        yaml: fs.readFileSync(template.file, 'utf8'),
      });
    });

    return router;
  }
}

function summary(template: Template) {
  const { config, version, level, file, warnings } = template;
  return {
    id: config.id,
    name: config.name,
    description: config.description,
    role: roleOf(config),
    level,
    version,
    file,
    warnings,
  };
}
