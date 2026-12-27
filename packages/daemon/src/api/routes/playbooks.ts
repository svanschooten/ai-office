import { z } from 'zod';
import {
  missingPlaybooks,
  type PlaybookEntry,
} from '@svanschooten/ai-office-core/config/playbooks';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import {
  InvalidTemplateResource,
  MissingPlaybooksResource,
  PlaybookDetailResource,
  PlaybookResource,
} from '../schemas/resources';
import { IdParams, requireProject } from './common';
import type { ApiDeps } from './deps';

const ProjectQuery = z.strictObject({
  /** Include the playbooks of this project. */
  project: z.string().optional(),
});

function summary({ config, version, level, file }: PlaybookEntry) {
  const { id, title, when } = config;
  return { id, title, when, level, version, file };
}

export function playbookRoutes(deps: ApiDeps): Route[] {
  const tag = 'playbooks';

  const rootOf = (project: string | undefined) =>
    project === undefined
      ? undefined
      : requireProject(deps, project).rootDirectory;

  return [
    route({
      method: 'get',
      path: '/playbooks',
      summary:
        'Playbooks, the files that are invalid or not used, and the positions that name one there is not',
      tag,
      access: 'admin',
      query: PageQuery.extend(ProjectQuery.shape),
      response: pageOf(PlaybookResource).extend({
        invalid: z.array(InvalidTemplateResource),
        /** Valid files that another of the same folder overrides by id. */
        shadowed: z.array(InvalidTemplateResource),
        missing: z.array(MissingPlaybooksResource),
      }),
      handler: ({ query }) => {
        const root = rootOf(query.project);
        const { playbooks, templates } = deps;
        return {
          ...paginate(playbooks.entries(root).map(summary), query, p => p.id),
          invalid: playbooks.invalidFiles(root),
          shadowed: playbooks.shadowedFiles(root),
          missing: missingPlaybooks(templates.templates(root), playbooks, root),
        };
      },
    }),
    route({
      method: 'get',
      path: '/playbooks/:id',
      summary: 'A playbook, with the text a worker reads',
      tag,
      access: 'admin',
      params: IdParams,
      query: ProjectQuery,
      response: PlaybookDetailResource,
      handler: ({ params, query }) => {
        const found = deps.playbooks.find(params.id, rootOf(query.project));
        if (found === undefined) throw new NotFoundError('Playbook', params.id);
        return { ...summary(found), body: found.config.body };
      },
    }),
  ];
}
