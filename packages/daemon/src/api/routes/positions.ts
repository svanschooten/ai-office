import * as fs from 'fs';
import { z } from 'zod';
import {
  sandboxOf,
  type Template,
} from '@svanschooten/ai-office-core/config/positions';
import { parseTemplate } from '@svanschooten/ai-office-core/config/template-validation';
import {
  ConfigurationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import { requireYes } from '../../runtime/execution/own-network';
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

const ConfirmQuery = z.strictObject({
  /** `execution.network` once the user agreed that it reaches their own network: a refusal with `confirmation_required` says what that does. */
  confirm: z.string().optional(),
});

function described(template: Template) {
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
    ...(config.default_backend === undefined
      ? {}
      : { backend: config.default_backend }),
    ...(config.default_model === undefined
      ? {}
      : { model: config.default_model }),
    ...(template.kept === true ? { modelKept: true as const } : {}),
  };
}

/**
 * The file as text. With a model kept from before, that is in it too, so that
 * a copy keeps it.
 */
function textOf(template: Template): string {
  const source = fs.readFileSync(template.file, 'utf8');
  if (template.kept !== true) return source;
  const { default_backend, default_model } = template.config;
  return source.replace(
    /^(id:.*)$/m,
    `$1\ndefault_backend: ${default_backend}\ndefault_model: ${default_model}`
  );
}

/** A template from a client; refused, with what is wrong, if it is invalid. */
function read(source: string) {
  try {
    return parseTemplate(source).config;
  } catch (error) {
    if (!(error instanceof ConfigurationError)) throw error;
    throw new ValidationError('yaml', error.message, error.details);
  }
}

export function positionRoutes(deps: ApiDeps): Route[] {
  const tag = 'positions';
  const templates = () => deps.templates;
  const ownNetwork = () => deps.ceo.ownNetwork;

  const summary = (template: Template) => ({
    ...described(template),
    ...(ownNetwork().waiting(template)
      ? { ownNetworkWaits: true as const }
      : {}),
  });

  /**
   * Save a template. One that reaches the user's own network needs their yes,
   * unless what it replaces had it.
   */
  const save = async (
    yaml: string,
    { overwrite, confirm }: { overwrite: boolean; confirm: string | undefined }
  ): Promise<Template> => {
    const config = read(yaml);
    const own = sandboxOf(config).network === 'own_network';
    const before = templates().find(config.id);
    if (own && !(overwrite && ownNetwork().has(before?.version))) {
      requireYes(confirm);
    }
    const saved = templates().save(yaml, { overwrite });
    if (own) await ownNetwork().allow(saved);
    return saved;
  };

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
          yaml: textOf(template),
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
      query: ConfirmQuery,
      status: 201,
      response: PositionResource,
      handler: async ({ body, query }) =>
        summary(
          await save(body.yaml, {
            overwrite: body.overwrite === true,
            confirm: query.confirm,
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
      query: ConfirmQuery,
      body: z.strictObject({ yaml: Source }),
      response: PositionDetailResource,
      version: position,
      handler: async ({ params, body, query }) => {
        if (templates().find(params.id) === undefined) {
          throw new NotFoundError('Position', params.id);
        }
        if (read(body.yaml).id !== params.id) {
          const message = `its id must be "${params.id}"`;
          throw new ValidationError('yaml', message, [{ path: 'id', message }]);
        }
        await save(body.yaml, { overwrite: true, confirm: query.confirm });
        return detail(params.id, undefined);
      },
    }),
    route({
      method: 'post',
      path: '/positions/:id/own-network',
      summary: 'Let the workers of a template reach your own network',
      tag,
      access: 'admin',
      params: IdParams,
      query: ProjectQuery,
      body: z.strictObject({
        /** The version you looked at; another one needs a yes of its own. */
        version: z.string(),
      }),
      response: PositionResource,
      handler: async ({ params, query, body }) => {
        const template = templates().find(params.id, rootOf(query.project));
        if (template === undefined) {
          throw new NotFoundError('Position', params.id);
        }
        if (template.version !== body.version) {
          throw new ConflictError(
            'The position changed meanwhile. Look at it again.'
          );
        }
        if (sandboxOf(template.config).network !== 'own_network') {
          throw new ConflictError(
            'The position does not ask to reach your own network.'
          );
        }
        await ownNetwork().allow(template, rootOf(query.project));
        return summary(template);
      },
    }),
    route({
      method: 'delete',
      path: '/positions/:id/own-network',
      summary:
        'Take back that the workers of a template may reach your own network, also in its earlier versions',
      tag,
      access: 'admin',
      params: IdParams,
      query: ProjectQuery,
      response: PositionResource,
      handler: async ({ params, query }) => {
        const root = rootOf(query.project);
        const template = templates().find(params.id, root);
        if (template === undefined) {
          throw new NotFoundError('Position', params.id);
        }
        await ownNetwork().withdraw(template, root);
        return summary(template);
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
