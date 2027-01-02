/**
 * What a page needs to show photos and files: who gets them before they are
 * sent, and a file back afterwards.
 */
import { z } from 'zod';
import { route, type Route } from '../route';
import { GoesTo, projectOfUpload } from './attachments';
import { attachmentsOf, requireProject } from './common';
import type { ApiDeps } from './deps';

const tag = 'files';

const ModelsQuery = z.strictObject({
  /** What the files will be sent with. */
  for: z.enum(['project', 'job', 'change', 'answer', 'message']),
  project: z.string().min(1).optional(),
  /** Of a new small job. */
  position: z.string().min(1).optional(),
  /** Of a new small job, when chosen instead of the position's. */
  backend: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  ...GoesTo,
});

export function attachmentViewRoutes(deps: ApiDeps): Route[] {
  return [
    route({
      method: 'get',
      path: '/uploads/models',
      summary: 'Which models get what you send, and whether they see images',
      tag,
      access: 'interact',
      forProjects: ({ query }) => projectOfUpload(deps, query),
      query: ModelsQuery,
      response: z.object({
        items: z.array(
          z.object({ who: z.string(), model: z.string(), sees: z.boolean() })
        ),
      }),
      handler: async ({ query }) => {
        if (query.project !== undefined) requireProject(deps, query.project);
        return { items: (await deps.ceo.fileViewers?.(query)) ?? [] };
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/attachments/:fileId/content',
      summary: 'A photo or file that was sent to a project, to save or show',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: z.strictObject({
        id: z.string().min(1),
        fileId: z.string().min(1),
      }),
      query: z.strictObject({
        /** The smaller copy of a photo, where the office keeps one. */
        small: z.enum(['true', 'false']).optional(),
      }),
      download: true,
      response: z.unknown(),
      handler: ({ params, query }) => {
        requireProject(deps, params.id);
        return attachmentsOf(deps).content(
          params.id,
          params.fileId,
          query.small === 'true'
        );
      },
    }),
  ];
}
