import { z } from 'zod';
import { UnavailableError } from '@svanschooten/ai-office-core/errors';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import {
  FileChangesResource,
  FileDownloadResource,
  FileTextResource,
  FolderListingResource,
  RestoredResource,
  RestorePreviewResource,
  SavePointResource,
} from '../schemas/resources';
import { IdParams, requireProject } from './common';
import type { ApiDeps } from './deps';

const SavePointId = z.string().regex(/^S\d+$/i, 'is not a save point');
/** By its path in the project, with `/` between folders. */
const ProjectPath = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    value =>
      !value.includes('\0') &&
      value.split('/').every(part => !['', '.', '..'].includes(part)),
    'is not a path in the project'
  );
const FileQuery = z.strictObject({
  path: ProjectPath,
  /** The files as they are now when left out. */
  at: SavePointId.optional(),
});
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
      path: '/projects/:id/files',
      summary: 'What a folder of a project holds, now or at a save point',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: z.strictObject({
        /** The project's own when left out. */
        folder: ProjectPath.optional(),
        /** The files as they are now when left out. */
        at: SavePointId.optional(),
      }),
      response: FolderListingResource,
      handler: ({ params, query }) => {
        requireProject(deps, params.id);
        return savePoints().folder(params.id, query);
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/files/text',
      summary: "A project's file as text, unless it is too long or isn't text",
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: FileQuery,
      response: FileTextResource,
      handler: ({ params, query }) => {
        requireProject(deps, params.id);
        return savePoints().text(params.id, query);
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/files/download',
      summary: "A project's file, whatever is in it",
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: FileQuery,
      // In JSON: a page that a worker wrote is never one of the office's own
      response: FileDownloadResource,
      handler: ({ params, query }) => {
        requireProject(deps, params.id);
        return savePoints().download(params.id, query);
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/changes/download',
      summary: 'What changed in the files, as a patch for `git apply`',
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
      }),
      response: FileDownloadResource,
      handler: ({ params, query }) => {
        requireProject(deps, params.id);
        return savePoints().downloadChanges(params.id, query);
      },
    }),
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
