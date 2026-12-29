import { z } from 'zod';
import { UnavailableError } from '@svanschooten/ai-office-core/errors';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import {
  FileChangesResource,
  RestoredResource,
  RestorePreviewResource,
  SavePointResource,
} from '../schemas/resources';
import { IdParams, requireProject } from './common';
import type { ApiDeps } from './deps';

const SavePointId = z.string().regex(/^S\d+$/i, 'is not a save point');
const SavePointParams = IdParams.extend({ savePoint: SavePointId });

export function savePointRoutes(deps: ApiDeps): Route[] {
  const tag = 'projects';
  const savePoints = () => {
    const found = deps.ceo.savePoints;
    if (found === undefined) {
      throw new UnavailableError('This office makes no save points');
    }
    return found;
  };

  return [
    route({
      method: 'get',
      path: '/projects/:id/save-points',
      summary: "A project's save points, oldest first",
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: PageQuery,
      response: pageOf(SavePointResource),
      handler: async ({ params, query }) => {
        requireProject(deps, params.id);
        const found = await savePoints().list(params.id);
        // S2 comes before S10
        return paginate(found, query, p => p.id.padStart(12, ' '));
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/changes',
      summary: 'What changed in the files between save points, or since one',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: z.strictObject({
        /** The first save point when left out. */
        from: SavePointId.optional(),
        /** The files as they are now when left out. */
        to: SavePointId.optional(),
        /** Only this file, by its path in the project. */
        file: z.string().min(1).max(4096).optional(),
        /** Give the changes as text too, unless that is too long. */
        patch: z.enum(['true', 'false']).optional(),
      }),
      response: FileChangesResource,
      handler: ({ params, query }) => {
        requireProject(deps, params.id);
        return savePoints().changes(params.id, {
          ...query,
          patch: query.patch === 'true',
        });
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/save-points/:savePoint/preview',
      summary: 'What going back to a save point would change',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: SavePointParams,
      response: RestorePreviewResource,
      handler: ({ params }) => {
        requireProject(deps, params.id);
        return savePoints().preview(params.id, params.savePoint);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/save-points/:savePoint/restore',
      summary:
        "Bring a paused project's files and tasks back to a save point, after making one of how it is now",
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: SavePointParams,
      body: z.strictObject({
        /** The `version` of the preview the user was shown. */
        version: z.string().min(1),
      }),
      response: RestoredResource,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return deps.ceo.projects.restoreProject(
          params.id,
          params.savePoint,
          body.version
        );
      },
    }),
  ];
}
