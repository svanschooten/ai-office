import * as fs from 'fs';
import { z } from 'zod';
import type { Template } from '@svanschooten/ai-office-core/config/positions';
import { parseTemplate } from '@svanschooten/ai-office-core/config/template-validation';
import {
  ConfigurationError,
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import { roleOf } from '@svanschooten/ai-office-core/roles';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route, Versioned } from '../route';
import {
  InvalidTemplateResource,
  PositionDetailResource,
  PositionResource,
} from '../schemas/resources';
import { IdParams, requireProject } from './common';
import type { ApiDeps } from './deps';

const ProjectQuery = z.strictObject({
  /** Include the templates of this project. */
  project: z.string().optional(),
});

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

/** The id a template gives; refused, with what is wrong, if it is invalid. */
function idOf(source: string): string {
  try {
    return parseTemplate(source).config.id;
  } catch (error) {
    if (!(error instanceof ConfigurationError)) throw error;
    throw new ValidationError('yaml', error.message, error.details);
  }
}

export function positionRoutes(deps: ApiDeps): Route[] {
  const tag = 'positions';
  const templates = () => deps.templates;

  const rootOf = (project: string | undefined) =>
    project === undefined
      ? undefined
      : requireProject(deps, project).rootDirectory;

  const detail = (id: string, project: string | undefined) => {
    const template = templates().find(id, rootOf(project));
    return template === undefined
      ? undefined
      : {
          ...summary(template),
          config: template.config,
          yaml: fs.readFileSync(template.file, 'utf8'),
        };
  };

  const Source = z
    .string()
    .max(100_000)
    .refine(v => v.trim() !== '', 'must be the template as text');

  const position: Versioned<z.output<typeof IdParams>> = {
    schema: PositionDetailResource,
    key: ({ id }) => `position:${id}`,
    load: ({ id }, query) =>
      detail(id, (query as z.output<typeof ProjectQuery>).project),
  };

  return [
    route({
      method: 'get',
      path: '/positions',
      summary: 'Position templates, and the files that are invalid',
      tag,
      access: 'admin',
      query: PageQuery.extend(ProjectQuery.shape),
      response: pageOf(PositionResource).extend({
        invalid: z.array(InvalidTemplateResource),
      }),
      handler: ({ query }) => {
        const root = rootOf(query.project);
        return {
          ...paginate(
            templates().templates(root).map(summary),
            query,
            p => p.id
          ),
          invalid: templates().invalidTemplates(root),
        };
      },
    }),
    route({
      method: 'post',
      path: '/positions',
      summary: 'Validate a custom template and save it for the user',
      tag,
      access: 'admin',
      body: z.strictObject({
        yaml: Source,
        overwrite: z.boolean().optional(),
      }),
      status: 201,
      response: PositionResource,
      handler: ({ body }) =>
        summary(
          templates().save(body.yaml, {
            overwrite: body.overwrite === true,
          })
        ),
    }),
    route({
      method: 'put',
      path: '/positions/:id',
      summary: 'Replace your own copy of a template',
      tag,
      access: 'admin',
      params: IdParams,
      body: z.strictObject({ yaml: Source }),
      response: PositionDetailResource,
      version: position,
      handler: ({ params, body }) => {
        if (templates().find(params.id) === undefined) {
          throw new NotFoundError('Position', params.id);
        }
        if (idOf(body.yaml) !== params.id) {
          const message = `its id must be "${params.id}"`;
          throw new ValidationError('yaml', message, [{ path: 'id', message }]);
        }
        templates().save(body.yaml, { overwrite: true });
        return detail(params.id, undefined);
      },
    }),
    route({
      method: 'get',
      path: '/positions/:id',
      summary: 'A position template, with its source',
      tag,
      access: 'admin',
      params: IdParams,
      query: ProjectQuery,
      response: PositionDetailResource,
      version: position,
      handler: ({ params, query }) => {
        const found = detail(params.id, query.project);
        if (found === undefined) {
          throw new NotFoundError('Position', params.id);
        }
        return found;
      },
    }),
  ];
}
