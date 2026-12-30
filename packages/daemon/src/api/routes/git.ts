/** A project's work in the user's own git (ADR-035). */
import { z } from 'zod';
import { MAX_COMMIT_MESSAGE } from '@svanschooten/ai-office-core/own-git';
import { route, type Route } from '../route';
import {
  CommitPreviewResource,
  ProjectCommitResource,
  PushPreviewResource,
} from '../schemas/resources';
import { IdParams, ProjectPath, requireProject } from './common';
import type { ApiDeps } from './deps';

const tag = 'projects';

const Choice = {
  /** The one of the last commit, or one named after the project, when unset. */
  branch: z.string().min(1).max(200).optional(),
  /** Only these, from the project's folder; all that changed when unset. */
  files: z.array(ProjectPath).min(1).max(10_000).optional(),
};
const CommitId = z.string().regex(/^C\d+$/i, 'is not a commit of the office');

export function gitRoutes(deps: ApiDeps): Route[] {
  const { git } = deps.ceo;
  return [
    route({
      method: 'get',
      path: '/projects/:id/commits',
      summary:
        "The commits the office made of a project's work in your own git, oldest first",
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      response: z.object({ items: z.array(ProjectCommitResource) }),
      handler: async ({ params }) => {
        requireProject(deps, params.id);
        return { items: await git.list(params.id) };
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/commits/preview',
      summary:
        "What a commit of a project's work in your own git would be; makes none",
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: z.strictObject(Choice),
      response: CommitPreviewResource,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return git.preview(params.id, body);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/commits',
      summary:
        "Commit a project's work to a branch of your own git, as the preview showed it",
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      body: z.strictObject({
        ...Choice,
        message: z.string().min(1).max(MAX_COMMIT_MESSAGE),
        /** The `version` of the preview the user was shown. */
        version: z.string().min(1),
      }),
      status: 201,
      response: ProjectCommitResource,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return git.commit(params.id, body);
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/commits/push',
      summary: 'What a push would send, and where it can go',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: z.strictObject({
        /** The last one when left out. */
        commit: CommitId.optional(),
      }),
      response: PushPreviewResource,
      handler: ({ params, query }) => {
        requireProject(deps, params.id);
        return git.previewPush(params.id, query.commit);
      },
    }),
    route({
      method: 'post',
      path: '/projects/:id/commits/:commit/push',
      summary: 'Push a commit and its branch to a remote, never with force',
      tag,
      access: 'approve',
      forProjects: ({ params }) => params.id,
      params: IdParams.extend({ commit: CommitId }),
      body: z.strictObject({
        remote: z.string().min(1).max(200),
        /** The address the user was shown for it. */
        url: z.string().min(1).max(2000),
      }),
      response: ProjectCommitResource,
      handler: ({ params, body }) => {
        requireProject(deps, params.id);
        return git.push(params.id, params.commit, body);
      },
    }),
  ];
}
