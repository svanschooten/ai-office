/**
 * Photos and files (design/PHOTOS.md). A file goes to the office by itself
 * first, and what you send then names it by its id, as `files`.
 */
import { z } from 'zod';
import { MAX_ATTACHMENT_BYTES } from '@svanschooten/ai-office-core/attachments';
import { ApiError } from '../errors';
import { route, type Route } from '../route';
import { AttachmentResource, Success } from '../schemas/resources';
import { attachmentsOf, done, IdParams, requireProject } from './common';
import type { ApiDeps } from './deps';
import { projectOfSend, Recipient } from './messages';

const tag = 'files';

/** Of a message: who it goes to, so that what is said fits who gets it. */
export const GoesTo = {
  to: Recipient.optional(),
  intent: z.enum(['inform', 'request', 'delegate', 'response']).optional(),
};

const UploadQuery = z.strictObject({
  /** The name of the file, without folders. */
  name: z.string().min(1).max(255),
  /** What it will be sent with, which says who may upload it. */
  for: z.enum(['project', 'job', 'change', 'answer', 'message']),
  /** The project it will be sent to, when there is one. */
  project: z.string().min(1).optional(),
  /** The position of a new small job. */
  position: z.string().min(1).optional(),
  ...GoesTo,
});

/**
 * The project that a token must be allowed, to ask about files: with `to`,
 * as for sending the message, so that no other project's worker is named.
 */
export function projectOfUpload(
  deps: ApiDeps,
  { to, project }: { to?: string | undefined; project?: string | undefined }
) {
  return to === undefined
    ? project
    : projectOfSend(deps, { to, projectId: project });
}

/** What needs the `approve` scope to be sent needs it to be uploaded. */
const APPROVED = new Set(['project', 'job', 'change']);

const FileParams = z.strictObject({
  id: z.string().min(1),
  fileId: z.string().min(1),
});

export function attachmentRoutes(deps: ApiDeps): Route[] {
  return [
    route({
      method: 'post',
      path: '/uploads',
      summary:
        'Give the office a file to send with what follows; it goes after a day',
      tag,
      access: 'interact',
      forProjects: ({ query }) => projectOfUpload(deps, query),
      query: UploadQuery,
      raw: { maxBytes: MAX_ATTACHMENT_BYTES },
      status: 201,
      response: AttachmentResource.extend({
        /** What to know before you send it. */
        warnings: z.array(z.string()),
      }),
      handler: async ({ query, file: bytes, principal }) => {
        if (APPROVED.has(query.for) && !principal.scopes.includes('approve')) {
          throw new ApiError(
            'forbidden',
            'This needs a token with scope "approve"'
          );
        }
        if (query.project !== undefined) requireProject(deps, query.project);
        // Nobody at that address: said before the file is kept
        if (query.to !== undefined) await deps.ceo.fileViewers?.(query);
        const file = await attachmentsOf(deps).upload(
          query.name,
          bytes,
          principal.tokenId
        );
        const warnings = await deps.ceo.fileWarnings?.(file, query);
        return { ...file, warnings: warnings ?? [] };
      },
    }),
    route({
      method: 'delete',
      path: '/uploads/:id',
      summary: "Throw away an uploaded file that wasn't sent",
      tag,
      access: 'interact',
      forProjects: 'unrestricted',
      params: IdParams,
      response: Success,
      handler: async ({ params, principal }) => {
        await attachmentsOf(deps).discard(params.id, principal.tokenId);
        return done;
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/attachments',
      summary: 'The photos and files sent to a project',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: z.object({ items: z.array(AttachmentResource) }),
      handler: async ({ params }) => {
        requireProject(deps, params.id);
        return { items: await attachmentsOf(deps).list(params.id) };
      },
    }),
    route({
      method: 'delete',
      path: '/projects/:id/attachments/:fileId',
      summary: "Delete a photo or file from a project's folder",
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: FileParams,
      response: Success,
      handler: async ({ params }) => {
        requireProject(deps, params.id);
        await attachmentsOf(deps).remove(params.id, params.fileId);
        return done;
      },
    }),
  ];
}
